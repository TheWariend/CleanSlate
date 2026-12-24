/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { spawn } from 'child_process';
import { URI } from '../core/uri.js';
import { Emitter } from '../core/event.js';
import { IWorkspaceFolder } from '../host/workspace.js';
import { CleanSlateNodeFileService, CleanSlateNodeModelService, CleanSlateNodeTextFileService } from './cleanSlateNodeFileServices.js';
import { CleanSlateNodeCommandService } from './cleanSlateNodeCommandService.js';
import { CleanSlateNodeBrowserAutomation } from './cleanSlateNodeBrowserAutomation.js';
import type { ICleanSlateBrowserAutomationService } from '../host/browserAutomation.js';
import { CleanSlateNodeIndexService, ICleanSlateEmbeddingRequest } from './cleanSlateNodeIndexService.js';
import { CleanSlateNodeMcpClient } from './cleanSlateNodeMcpClient.js';
import { CleanSlateNodeLanguageCommands } from './cleanSlateNodeLanguageCommands.js';
import { CleanSlateNodeSearchService } from './cleanSlateNodeSearchService.js';

/**
 * A single-folder workspace rooted at the directory the run was pointed at.
 * `getWorkspaceFolder` doubles as the containment check the tools use to refuse
 * paths outside the repository, so it returns undefined rather than clamping.
 */
export class CleanSlateNodeWorkspaceService {

	private readonly folder: { uri: URI; name: string; index: number; toResource: (relative: string) => URI };
	private readonly id: string;

	constructor(rootPath: string) {
		const root = URI.file(path.resolve(rootPath));
		this.id = `node-${createHash('sha256').update(root.fsPath).digest('hex').slice(0, 32)}`;
		this.folder = {
			uri: root,
			name: path.basename(root.fsPath),
			index: 0,
			toResource: (relative: string) => URI.file(path.resolve(root.fsPath, relative))
		};
	}

	getWorkspace(): { folders: IWorkspaceFolder[] } {
		return { id: this.id, folders: [this.folder] } as any;
	}

	getWorkspaceFolder(resource: URI): IWorkspaceFolder | undefined {
		const root = this.folder.uri.fsPath;
		const target = resource.fsPath;
		const relative = path.relative(root, target);
		const inside = relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
		return inside ? this.folder : undefined;
	}
}

export interface ICleanSlateNodeRuntimeOptions {
	/** Directory the agent may read and write. */
	rootPath: string;
	/** Private host directory for per-workspace state such as edit recovery history. */
	workspaceStorageHome?: string;
	/** Provider settings, returned verbatim by `configService.getConfiguration`. */
	configuration: Record<string, any>;
	connectedPluginTools?: () => import('../protocol/cleanSlatePluginTools.js').CleanSlatePluginToolClient | undefined;
	/** Whether browser automation should run without a visible browser window. */
	browserHeadless?: boolean;
	browserAutomationService?: ICleanSlateBrowserAutomationService;
	/** Host fetch implementation used only by the terminal embedding transport. */
	fetcher?: typeof fetch;
	/**
	 * Decides whether a command may run. Defaults to refusing everything, so a
	 * host that forgets to supply a policy fails safe rather than executing
	 * whatever the model asks for.
	 */
	approveCommand?: (request: import('../tools/types.js').ICleanSlateCommandApprovalInput) => Promise<boolean>;
	/**
	 * Decides whether a file mutation may run. Defaults to allowing it, which
	 * matches a host with no approval surface; a host that gates commands
	 * should gate edits too.
	 */
	approveToolEdit?: (request: { description: string; reason?: string; paths?: readonly string[] }) => Promise<boolean>;
	onProgress?: (event: { type: string;[key: string]: any }) => void;
}

async function fetchEmbeddingRequest(request: ICleanSlateEmbeddingRequest, fetcher: typeof fetch = fetch): Promise<{ statusCode: number; data: string }> {
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), request.timeoutMs);
	try {
		const response = await fetcher(request.url, {
			method: request.method,
			headers: request.headers,
			body: request.body,
			signal: controller.signal
		});
		return { statusCode: response.status, data: await response.text() };
	} finally {
		clearTimeout(timeout);
	}
}

function getArtifactWorkspacePath(rootPath: string, workspaceStorageHome: string | undefined, artifactId: string, filename: string): string {
	const artifactRoot = workspaceStorageHome
		? path.join(path.resolve(workspaceStorageHome), 'artifacts')
		: path.join(rootPath, '.cleanslate', 'artifacts');
	fs.mkdirSync(artifactRoot, { recursive: true, mode: 0o700 });
	return path.join(artifactRoot, `${artifactId}-${filename}`);
}

function getViewerCommand(targetPath: string): { command: string; args: string[] } {
	if (process.platform === 'darwin') {
		return { command: '/usr/bin/open', args: [targetPath] };
	}
	if (process.platform === 'win32') {
		return { command: 'cmd', args: ['/c', 'start', '', targetPath] };
	}
	return { command: 'xdg-open', args: [targetPath] };
}

async function openArtifactInViewer(rootPath: string, workspaceStorageHome: string | undefined, artifact: { id: string; content: string; metadata?: any }, fallbackName: string): Promise<void> {
	const filename = typeof artifact.metadata?.filename === 'string' && artifact.metadata.filename.trim().length > 0
		? path.basename(artifact.metadata.filename)
		: fallbackName;
	const artifactPath = getArtifactWorkspacePath(rootPath, workspaceStorageHome, artifact.id, filename);
	fs.writeFileSync(artifactPath, artifact.content, 'utf8');

	await new Promise<void>((resolve, reject) => {
		const { command, args } = getViewerCommand(artifactPath);
		const child = spawn(command, args, { stdio: 'ignore', detached: true });
		child.once('error', reject);
		child.once('spawn', () => {
			child.unref();
			resolve();
		});
		child.once('exit', code => {
			if (code && code !== 0) {
				reject(new Error(`Viewer exited with code ${code}`));
			}
		});
	});
}

/**
 * Assembles the tool context for a headless run.
 *
 * Members that only exist to move the editor's UI — revealing a file,
 * decorating a diff, opening an editor — are present but inert. The tools
 * already treat them as optional or ignore their return, so a run behaves the
 * same minus the visuals.
 */
export function createCleanSlateNodeToolContext(options: ICleanSlateNodeRuntimeOptions): any {
	const fileService = new CleanSlateNodeFileService();
	const textFileService = new CleanSlateNodeTextFileService(fileService);
	const modelService = new CleanSlateNodeModelService(textFileService);
	const workspaceContextService = new CleanSlateNodeWorkspaceService(options.rootPath);
	const commandExecutionService = new CleanSlateNodeCommandService(path.resolve(options.rootPath));
	const browserAutomationService = options.browserAutomationService ?? new CleanSlateNodeBrowserAutomation({ headless: options.browserHeadless });
	const indexService = new CleanSlateNodeIndexService(path.resolve(options.rootPath), {
		configuration: options.configuration as any,
		embeddingTransport: { request: request => fetchEmbeddingRequest(request, options.fetcher) }
	});
	const mcpClientService = new CleanSlateNodeMcpClient(path.resolve(options.rootPath), options.configuration.mcpServers, options.connectedPluginTools);
	const commandService = new CleanSlateNodeLanguageCommands(path.resolve(options.rootPath));
	const searchService = new CleanSlateNodeSearchService(path.resolve(options.rootPath));
	const artifacts = new Map<string, any>();
	const artifactEmitter = new Emitter<any>();
	let nextArtifactId = 1;
	const saveArtifact = (type: string, content: string, metadata?: any) => {
		const artifact = { id: `artifact-${nextArtifactId++}`, type, content, timestamp: Date.now(), metadata };
		artifacts.set(artifact.id, artifact);
		artifactEmitter.fire(artifact);
		return artifact;
	};

	const noEditorOpen = {
		getActiveCodeEditor: () => null,
		openCodeEditor: async () => null
	};
	const artifactPresentationHost = {
		openArtifact: async (_resource: URI, artifactId: string) => {
			const artifact = artifacts.get(artifactId);
			if (!artifact) {
				return;
			}
			const fallbackName = typeof artifact.type === 'string' && artifact.type === 'analysis'
				? 'analysis.md'
				: typeof artifact.type === 'string' && artifact.type === 'walkthrough'
					? 'walkthrough.md'
					: 'implementation_plan.md';
			await openArtifactInViewer(options.rootPath, options.workspaceStorageHome, artifact, fallbackName);
		}
	};

	return {
		surface: 'headless',
		fileService,
		textFileService,
		modelService,
		workspaceContextService,
		searchService,
		environmentService: options.workspaceStorageHome
			? { workspaceStorageHome: URI.file(path.resolve(options.workspaceStorageHome)) }
			: undefined,
		commandExecutionService,
		browserAutomationService,
		codeEditorService: noEditorOpen,
		configService: {
			getConfiguration: () => options.configuration,
			getResolvedConfiguration: async () => options.configuration
		},
		// No language server headlessly, so nothing reports markers. Diagnostics
		// come from running the project's own compiler or linter as a command.
		markerService: {
			read: () => [],
			onMarkerChanged: () => ({ dispose: () => { } })
		},
		editorService: {
			activeEditor: undefined,
			visibleEditors: [],
			getEditors: () => [],
			openEditor: async () => undefined,
			closeEditor: async () => undefined
		},
		instantiationService: {
			createInstance: (Ctor: any, ...args: any[]) => new Ctor(...args)
		},
		artifactPresentationHost,
		artifactService: {
			_serviceBrand: undefined,
			onDidArtifactChange: artifactEmitter.event,
			createArtifact: saveArtifact,
			saveArtifact,
			getArtifact: (id: string) => artifacts.get(id),
			getArtifactsByType: (type: string, lookup?: { sessionId?: string }) => Array.from(artifacts.values()).filter(artifact =>
				artifact.type === type && (!lookup?.sessionId || artifact.metadata?.sessionId === lookup.sessionId)
			),
			getLatestArtifactByType(type: string, lookup?: { sessionId?: string }) {
				return this.getArtifactsByType(type, lookup).at(-1);
			},
			deleteArtifact: (id: string) => { artifacts.delete(id); },
			clear: () => { artifacts.clear(); }
		},
		contextService: {
			getContext: async () => ({ activeFile: undefined, openFiles: [] })
		},
		indexService,
		mcpClientService,
		commandService,
		requestCommandApproval: options.approveCommand
			?? (async () => false),
		requestToolApproval: options.approveToolEdit,
		onProgress: options.onProgress,
		recentFocusLines: new Map(),
		readFileState: new Map()
	};
}
