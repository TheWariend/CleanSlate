/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { CleanSlateAgentExecutionSupport } from '../agent/cleanSlateAgentExecutionSupport.js';
import { CleanSlateAgentParsingSupport } from '../agent/cleanSlateAgentParsing.js';
import { CleanSlateAgentSession } from '../agent/cleanSlateAgentSession.js';
import { CleanSlateAgentExtensionHost, type CleanSlateAgentRunEntryPoint, type ICleanSlateAgentExtensionHostOptions, type ICleanSlateAgentExtensionRun, type ICleanSlateAgentExtensionV1 } from '../agent/cleanSlateAgentExtensions.js';
import { CleanSlateStreamPart } from '../agent/cleanSlateAgentTypes.js';
import { CleanSlateExecutionBudget } from '../agent/cleanSlateExecutionBudget.js';
import { AgentPhase, parseSlashCommand } from '../agent/cleanSlatePrompts.js';
import { CleanSlateQueryRunner } from '../agent/cleanSlateQueryRunner.js';
import { Event } from '../core/event.js';
import {
	AIProvider,
	CleanSlateEmbeddingProvider,
	ICleanSlateConfiguration,
	ICleanSlateConfigurationService,
	ICleanSlateAgentRuntimeSnapshot,
	ICleanSlateLogger,
	ICleanSlateMainService,
	ICleanSlateManagedAccount,
	ICleanSlateManagedEntitlements,
	ICleanSlatePendingAgentInteraction,
	ICleanSlateSteeringMessage,
	IChatMessagePart
} from '../protocol/cleanSlateAI.js';
import { getCleanSlateContextDefaults } from '../protocol/cleanSlateModelCapabilities.js';
import { CleanSlateService } from '../protocol/cleanSlateService.js';
import { CleanSlateManagedTokenCoordinator, type ICleanSlateManagedTokenRefreshResponse } from '../protocol/cleanSlateManagedTokenCoordinator.js';
import { CleanSlateTaskSessionService, ICleanSlateTaskSessionSnapshot } from '../services/cleanSlateTaskSessionService.js';
import { ICleanSlateThreadMessage } from '../services/cleanSlateThreadService.js';
import { CleanSlateTaskKind, CleanSlateWorkspaceShape } from '../services/cleanSlateTaskState.js';
import { CleanSlateThreadService } from '../services/cleanSlateThreadService.js';
import { CleanSlateAgentCoordinator, formatCleanSlateChildAgentNotification, formatCleanSlateWorktreeInstructions, type ICleanSlateChildAgentWorktree, type ICleanSlateSpawnAgentRequest } from '../services/cleanSlateAgentCoordinator.js';
import { ALL_TOOLS } from '../tools/registry.js';
import type { CleanSlateTool } from '../tools/types.js';
import type { ICleanSlateDomainProfile } from '../agent/cleanSlateDomainProfile.js';
import type { AgentDefinition } from '../composer/registry/agentSchema.js';
import type { CleanSlateInteractionMode } from '../agent/cleanSlateChatMode.js';
import { CleanSlatePluginToolClient, createCleanSlatePluginApiRequest } from '../protocol/cleanSlatePluginTools.js';
import { CleanSlateVisibleText } from '../agent/cleanSlateVisibleText.js';
import type { ICleanSlateWorktreeHost } from '../services/cleanSlateWorktreeTypes.js';
import { spawnIsolatedWorkerTool, spawnWorkerTool } from '../tools/SpawnWorkerTool.js';
import { CleanSlateSteeringInbox } from '../agent/cleanSlateSteering.js';
import { CleanSlateHeadlessRuntime } from './cleanSlateHeadlessRunner.js';
import { NodeCleanSlateMainService } from './cleanSlateNodeMainService.js';

export interface ICleanSlateNodeAgentRuntimeOptions {
	rootPath: string;
	/** A desktop host can reuse its authenticated transport and runtime endpoints. */
	mainService?: ICleanSlateMainService;
	/** Private host directory for per-workspace state such as edit recovery history. */
	workspaceStorageHome?: string;
	configuration: ICleanSlateConfiguration;
	/** Domain semantics used by the shared execution loop. Defaults to coding. */
	domainProfile?: ICleanSlateDomainProfile;
	/** Optional user-created persona merged into the SDK's system prompt. */
	agentDefinition?: AgentDefinition;
	/** Native tools exposed to this agent. Defaults to the complete SDK registry. */
	tools?: readonly CleanSlateTool[];
	/** Agent-specific operating instructions supplied by the host. */
	instructions?: string | ((task: string) => string | Promise<string>);
	/**
	 * Whether the agent reports progress in its own words while it works. Defaults to true.
	 * Turn it off for runs nobody watches, to save output tokens.
	 */
	progressUpdates?: boolean;
	/** Whether browser automation should run without a visible browser window. */
	browserHeadless?: boolean;
	browserAutomationService?: import('../host/browserAutomation.js').ICleanSlateBrowserAutomationService;
	/** Child runtimes share the parent's desktop browser without owning its lifetime. */
	disposeBrowserAutomationService?: boolean;
	approveCommand?: (request: import('../tools/types.js').ICleanSlateCommandApprovalInput) => Promise<boolean>;
	/** Asks a person to approve a file mutation. Inherited by worker agents. */
	approveToolEdit?: (request: { description: string; reason?: string; paths?: readonly string[] }) => Promise<boolean>;
	onProgress?: (event: { type: string; [key: string]: any }) => void;
	/** Desktop hosts present artifacts in their own views instead of an external viewer. */
	onArtifact?: (artifact: { id: string; type: string; content: string; metadata?: any }) => void;
	onManagedTokenRefresh?: (token: string) => void | Promise<void>;
	/** Shared authority for hosted conversations, workers and account settings. */
	managedTokenCoordinator?: CleanSlateManagedTokenCoordinator;
	/** Surface-specific recovery copy. CLI hosts default to the setup command. */
	managedSessionExpiredMessage?: string;
	fetcher?: typeof fetch;
	logger?: Partial<ICleanSlateLogger>;
	sessionId?: string;
	/** Deterministic host context such as project instructions and @mentioned files. `rootPath` is the worktree of an isolated worker. */
	additionalContext?: string | ((task: string, rootPath: string) => string | Promise<string>);
	/** Trusted in-process extensions. Each requested capability also requires an explicit host grant. */
	extensions?: readonly ICleanSlateAgentExtensionV1[];
	extensionHostOptions?: ICleanSlateAgentExtensionHostOptions;
	/** Host-owned permission policy evaluated before every native tool. */
	approveTool?: (request: { toolName: string; category?: string; input: unknown; /** Set when a worker runs in its own worktree. */ rootPath?: string }) => boolean | Promise<boolean>;
	/** Multimodal parts explicitly attached by the host for a user turn. */
	resolveAttachments?: (task: string, rootPath: string) => IChatMessagePart[] | Promise<IChatMessagePart[]>;
	/** Maximum child agents owned by this runtime at once. */
	maxConcurrentAgents?: number;
	/**
	 * Lets child agents run in their own Git worktree. Only set it on hosts where
	 * a person can later review, merge or discard that work.
	 */
	worktrees?: ICleanSlateWorktreeHost;
	/** Receives portable child-agent lifecycle events for a host UI or logger. */
	onAgentEvent?: (event: { type: string; [key: string]: any }) => void;
	/** @internal Prevents recursive worker trees. */
	workerDepth?: number;
}

export interface ICleanSlateNodeAgentSessionSnapshot {
	version: 1;
	sessionId: string;
	agent?: ICleanSlateAgentRuntimeSnapshot;
	task?: ICleanSlateTaskSessionSnapshot;
	threadHistory: ICleanSlateThreadMessage[];
}

export interface ICleanSlateNodeSideChat {
	id: string;
	title: string;
	createdAt: number;
	runtime: CleanSlateNodeAgentRuntime;
}

class NodeConfigurationService implements ICleanSlateConfigurationService {
	declare readonly _serviceBrand: undefined;
	readonly onDidChangeConfiguration = Event.None;
	private managedAccount: ICleanSlateManagedAccount | undefined;
	readonly managedTokenCoordinator: CleanSlateManagedTokenCoordinator;

	constructor(
		private configuration: ICleanSlateConfiguration,
		private readonly mainService: ICleanSlateMainService,
		private readonly onManagedTokenRefresh?: (token: string) => void | Promise<void>,
		private readonly managedSessionExpiredMessage = 'Your CleanSlate session expired. Run cleanslate --setup to sign in again.',
		private readonly fetcher: typeof fetch = fetch,
		managedTokenCoordinator?: CleanSlateManagedTokenCoordinator
	) {
		this.managedTokenCoordinator = managedTokenCoordinator ?? new CleanSlateManagedTokenCoordinator(token => this.rotateManagedToken(token));
	}

	getConfiguration(): ICleanSlateConfiguration {
		const token = this.configuration.providers?.cleanslate?.apiKey;
		const resolved = token ? this.managedTokenCoordinator.resolve(token) : token;
		if (resolved !== token) {
			this.configuration = {
				...this.configuration,
				providers: {
					...this.configuration.providers,
					cleanslate: { ...this.configuration.providers?.cleanslate, apiKey: resolved }
				}
			};
		}
		return this.configuration;
	}
	getResolvedConfiguration(): Promise<ICleanSlateConfiguration> {
		return Promise.resolve(this.getConfiguration());
	}
	updateConfiguration(config: Partial<ICleanSlateConfiguration>): Promise<void> {
		const incomingManagedToken = config.providers?.cleanslate?.apiKey;
		this.configuration = {
			...this.configuration,
			...config,
			providers: config.providers ? {
				...config.providers,
				cleanslate: config.providers.cleanslate ? {
					...config.providers.cleanslate,
					apiKey: incomingManagedToken ? this.managedTokenCoordinator.resolve(incomingManagedToken) : incomingManagedToken
				} : config.providers.cleanslate
			} : this.configuration.providers
		};
		return Promise.resolve();
	}
	async refreshManagedToken(rejectedToken?: string): Promise<string> {
		const current = this.getConfiguration().providers?.cleanslate?.apiKey;
		if (!current) {
			throw new Error('Sign in to CleanSlate again.');
		}
		if (rejectedToken && current !== rejectedToken) {
			return current;
		}
		const response = await this.managedTokenCoordinator.refresh(current);
		return response.token;
	}

	private async rotateManagedToken(current: string): Promise<ICleanSlateManagedTokenRefreshResponse> {
		const runtimeConfig = await this.mainService.getRuntimeConfig();
		const response = await this.fetcher(`${runtimeConfig.apiBaseUrl}/auth/refresh`, {
			method: 'POST',
			headers: { Authorization: `Bearer ${current}`, Accept: 'application/json' }
		});
		const body = await this.readJson(response);
		if (response.status === 401) {
			throw new Error(this.managedSessionExpiredMessage);
		}
		if (!response.ok || typeof body?.token !== 'string' || !body.token) {
			throw new Error(body?.message || `Unable to refresh the CleanSlate session (${response.status}).`);
		}
		const token = body.token;
		await this.onManagedTokenRefresh?.(token);
		return {
			token,
			expires_at: typeof body.expires_at === 'string' ? body.expires_at : undefined,
			expires_in: typeof body.expires_in === 'number' || typeof body.expires_in === 'string' ? body.expires_in : undefined
		};
	}
	async getManagedEntitlements(): Promise<ICleanSlateManagedEntitlements> {
		let token = this.getConfiguration().providers?.cleanslate?.apiKey;
		if (!token) {
			throw new Error('Sign in to CleanSlate to view your managed models.');
		}
		const runtimeConfig = await this.mainService.getRuntimeConfig();
		const request = () => this.fetcher(`${runtimeConfig.managedAIBaseUrl}/entitlements`, {
			headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
		});
		let response = await request();
		if (response.status === 401) {
			token = await this.refreshManagedToken(token);
			response = await request();
		}
		const body = await this.readJson(response);
		if (!response.ok || !body?.data) {
			throw new Error(body?.message || `Unable to load CleanSlate entitlements (${response.status}).`);
		}
		const entitlements = body.data as ICleanSlateManagedEntitlements;
		if (entitlements.account) {
			this.managedAccount = {
				email: entitlements.account.email,
				name: entitlements.account.name,
				profileImageUrl: entitlements.account.avatar_url
			};
		}
		return entitlements;
	}
	getManagedAccount(): ICleanSlateManagedAccount | undefined {
		return this.managedAccount;
	}

	private async readJson(response: Response): Promise<any> {
		try {
			return await response.json();
		} catch {
			return {};
		}
	}
}

function createLogger(overrides: Partial<ICleanSlateLogger> = {}): ICleanSlateLogger {
	const noop = () => undefined;
	return {
		_serviceBrand: undefined,
		info: overrides.info ?? noop,
		warn: overrides.warn ?? noop,
		error: overrides.error ?? noop,
		debug: overrides.debug ?? noop,
		trace: overrides.trace ?? noop
	};
}

/**
 * Wires CleanSlate's existing execution loop to the Node host and complete tool registry.
 */
export class CleanSlateNodeAgentRuntime {
	private readonly rootPath: string;
	private readonly mainService: ICleanSlateMainService;
	private readonly configService: NodeConfigurationService;
	private readonly managedTokenCoordinator: CleanSlateManagedTokenCoordinator;
	private readonly headlessRuntime: CleanSlateHeadlessRuntime;
	private readonly queryRunner: CleanSlateQueryRunner;
	private readonly cleanSlateService: CleanSlateService;
	private readonly agentSession = new CleanSlateAgentSession();
	private readonly threadService = new CleanSlateThreadService();
	private readonly taskSessionService = new CleanSlateTaskSessionService();
	private readonly agentCoordinator: CleanSlateAgentCoordinator;
	private readonly sideChats = new Map<string, ICleanSlateNodeSideChat>();
	private readonly sessionId: string;
	private readonly extensionHost: CleanSlateAgentExtensionHost | undefined;
	private readonly steering = new CleanSlateSteeringInbox();
	private activeExtensionRun: ICleanSlateAgentExtensionRun | undefined;
	private readonly contextService = {
		_serviceBrand: undefined,
		getContext: async () => ({ activeFile: undefined, openFiles: [] })
	};

	constructor(private readonly options: ICleanSlateNodeAgentRuntimeOptions) {
		this.rootPath = path.resolve(options.rootPath);
		this.sessionId = options.sessionId?.trim() || `cli-${process.pid}-${Date.now()}`;
		this.extensionHost = options.extensions?.length
			? new CleanSlateAgentExtensionHost(options.extensions, options.extensionHostOptions ?? { grantedPermissions: {} })
			: undefined;
		this.mainService = options.mainService ?? new NodeCleanSlateMainService(this.rootPath);
		this.configService = new NodeConfigurationService(options.configuration, this.mainService, options.onManagedTokenRefresh, options.managedSessionExpiredMessage, options.fetcher, options.managedTokenCoordinator);
		this.managedTokenCoordinator = this.configService.managedTokenCoordinator;
		const cleanSlateService = new CleanSlateService(this.configService, this.mainService, createLogger(options.logger));
		this.cleanSlateService = cleanSlateService;
		this.agentCoordinator = new CleanSlateAgentCoordinator(
			(request, context) => this.runChildAgent(request, context.id, context.signal, context.emitStreamPart, context.worktree),
			{
				maxConcurrentAgents: options.maxConcurrentAgents,
				worktrees: options.worktrees && { host: options.worktrees, cwd: () => this.rootPath }
			}
		);
		this.agentCoordinator.onDidChangeAgent(event => {
			options.onAgentEvent?.({
				type: 'child_agent',
				eventType: event.type,
				agent: event.agent,
				delta: event.delta,
				streamPart: event.streamPart
			});
			if (event.agent.parentAgentId === this.sessionId
				&& (event.agent.status === 'completed' || event.agent.status === 'failed' || event.agent.status === 'cancelled')) {
				this.agentSession.appendNotice(formatCleanSlateChildAgentNotification(event.agent));
			}
		});
		const pluginTools = new CleanSlatePluginToolClient(createCleanSlatePluginApiRequest(this.configService, this.mainService));
		this.headlessRuntime = new CleanSlateHeadlessRuntime({
			rootPath: this.rootPath,
			workspaceStorageHome: options.workspaceStorageHome,
			configuration: options.configuration,
			connectedPluginTools: () => this.configService.getConfiguration().providers?.cleanslate?.apiKey ? pluginTools : undefined,
			browserHeadless: options.browserHeadless,
			browserAutomationService: options.browserAutomationService,
			fetcher: options.fetcher,
			tools: options.worktrees
				? (options.tools ?? ALL_TOOLS).map(tool => tool === spawnWorkerTool ? spawnIsolatedWorkerTool : tool)
				: options.tools ?? ALL_TOOLS,
			cleanSlateService,
			contextService: this.contextService,
			approveCommand: options.approveCommand,
			approveToolEdit: options.approveToolEdit,
			approveTool: options.approveTool,
			onProgress: options.onProgress
		});
		const toolContext = this.headlessRuntime.getToolContext();
		// Tools (including spawn_worker) must use the same owner as model calls.
		toolContext.sessionId = this.sessionId;
		if (options.onArtifact) {
			toolContext.artifactPresentationHost = { openArtifact: async () => { } };
			toolContext.artifactService.onDidArtifactChange(options.onArtifact);
		}
		toolContext.cleanSlateMainService = this.mainService;
		toolContext.contextService = this.contextService;
		toolContext.agentCoordinator = this.agentCoordinator;
		const parsingSupport = new CleanSlateAgentParsingSupport(this.configService);
		const executionSupport = new CleanSlateAgentExecutionSupport(
			toolContext.workspaceContextService,
			toolContext.markerService,
			this.contextService
		);
		this.queryRunner = new CleanSlateQueryRunner({
			domainProfile: options.domainProfile,
			cleanSlateService,
			cleanSlateContextService: this.contextService,
			parsingSupport,
			executionSupport,
			toolContext,
			recentFocusLines: toolContext.recentFocusLines,
			referenceBuffer: new Map(),
			getTools: () => this.headlessRuntime.getTools(),
			getSessionId: () => this.sessionId,
			getToolCategory: toolName => this.headlessRuntime.getToolCategory(toolName),
			buildPromptContext: async () => this.buildPromptContext(),
			buildPromptContextForMode: async () => this.buildPromptContext(),
			checkCrossFileReferences: async () => [],
			executeTool: (toolName, input, toolCallId, signal) => this.headlessRuntime.executeTool(toolName, input, toolCallId, signal),
			onQuestionPaused: (toolCall, result) => this.agentSession.pauseForQuestion(toolCall, result),
			getToolDescriptions: () => this.getToolDescriptions()
		});
	}

	async *run(task: string, signal?: AbortSignal): AsyncIterable<CleanSlateStreamPart> {
		yield* this.runWithExtensions('run', task, signal, () => this.runInPhase(task, AgentPhase.EXECUTION, signal));
	}

	/** Conversational turn with read tools only; run() retains the existing agent behavior. */
	async *chat(message: string, signal?: AbortSignal): AsyncIterable<CleanSlateStreamPart> {
		yield* this.runWithExtensions('chat', message, signal, () => this.runInPhase(message, AgentPhase.EXECUTION, signal, 'chat'));
	}

	/**
	 * Passes a message to the running agent, which reads it before its next model turn. The run
	 * reports that with a `user_message` part. A message the run ends without reading is dropped,
	 * so the host should send it as a new turn.
	 */
	steer(message: ICleanSlateSteeringMessage): void {
		this.steering.add(message);
	}

	/** Takes back a message the agent has not read yet. Returns false once it has. */
	cancelSteer(id: string): boolean {
		return this.steering.remove(id);
	}

	async configureRun(configuration: ICleanSlateConfiguration, agentDefinition?: AgentDefinition): Promise<void> {
		this.options.agentDefinition = agentDefinition;
		await this.configService.updateConfiguration(configuration);
		this.options.configuration = this.configService.getConfiguration();
	}

	async *plan(task: string, signal?: AbortSignal): AsyncIterable<CleanSlateStreamPart> {
		yield* this.runWithExtensions('plan', task, signal, () => this.runInPhase(task, AgentPhase.PLANNING, signal));
	}

	private async *runInPhase(task: string, phase: AgentPhase, signal?: AbortSignal, interactionMode: CleanSlateInteractionMode = 'agent'): AsyncIterable<CleanSlateStreamPart> {
		const objective = task.trim();
		if (!objective) {
			throw new Error('Task must not be empty.');
		}
		const mode = interactionMode === 'chat' ? 'Chat' : phase === AgentPhase.PLANNING ? 'Planning' : 'Execution';
		const parsed = parseSlashCommand(objective, mode, this.options.agentDefinition, undefined, undefined, this.options.domainProfile?.id, this.options.progressUpdates);
		const promptText = `[CONTEXT]\n${await this.buildPromptContext(objective)}\n\nUser Request: ${parsed.userMessage}`;
		const attachments = await this.options.resolveAttachments?.(objective, this.rootPath) ?? [];
		const userContent = attachments.length > 0
			? [{ type: 'text' as const, text: promptText }, ...attachments]
			: promptText;
		const seedMessages = [
			{ role: 'system' as const, content: parsed.systemInstruction },
			{ role: 'user' as const, content: userContent }
		];
		const messages = this.agentSession.hasMessages()
			? this.agentSession.continueWithTurn(seedMessages, { objective, mode, phase })
			: this.agentSession.start(seedMessages, { objective, mode, phase });
		this.threadService.addMessage('user', objective);
		this.taskSessionService.startNewTask(
			CleanSlateTaskKind.MODIFY_EXISTING,
			this.workspaceIsEmpty() ? CleanSlateWorkspaceShape.EMPTY : CleanSlateWorkspaceShape.EXISTING,
			objective
		);
		this.taskSessionService.setPhase(phase);
		yield* this.runMessages(messages, objective, phase, signal, interactionMode);
	}

	async *resumePendingQuestion(answer: string, signal?: AbortSignal): AsyncIterable<CleanSlateStreamPart> {
		const objective = this.agentSession.getSnapshot()?.objective?.trim() || 'Continue the current task.';
		yield* this.runWithExtensions('resumePendingQuestion', objective, signal, () => this.resumePendingQuestionCore(answer, objective, signal));
	}

	private async *resumePendingQuestionCore(answer: string, objective: string, signal?: AbortSignal): AsyncIterable<CleanSlateStreamPart> {
		const pending = this.agentSession.resumePendingQuestion(answer);
		if (!pending) {
			throw new Error('There is no pending agent question to resume.');
		}
		this.threadService.addMessage('user', answer);
		this.taskSessionService.resumeCurrentTask();
		const phase = pending.phase === AgentPhase.PLANNING ? AgentPhase.PLANNING : AgentPhase.EXECUTION;
		this.taskSessionService.setPhase(phase);
		yield* this.runMessages(this.agentSession.getMutableMessages(), objective, phase, signal);
	}

	async *approvePlan(signal?: AbortSignal): AsyncIterable<CleanSlateStreamPart> {
		const objective = this.agentSession.getSnapshot()?.objective?.trim() || 'Continue the current task.';
		yield* this.runWithExtensions('approvePlan', objective, signal, () => this.approvePlanCore(objective, signal));
	}

	private async *approvePlanCore(objective: string, signal?: AbortSignal): AsyncIterable<CleanSlateStreamPart> {
		if (!this.taskSessionService.isAwaitingApproval()) {
			throw new Error('There is no pending plan to approve.');
		}
		this.taskSessionService.approvePlan();
		const approvalMessages = this.agentSession.continueWithLatestUserMessage([
			{
				role: 'user',
				content: 'The implementation plan is approved. Continue with execution. Do not call submit_artifact again unless the user asks for a new or revised artifact.'
			}
		], { objective, mode: 'Execution', phase: AgentPhase.EXECUTION });
		yield* this.runMessages(approvalMessages, objective, AgentPhase.EXECUTION, signal);
	}

	getPendingQuestion(): ICleanSlatePendingAgentInteraction | undefined {
		return this.agentSession.getSnapshot()?.pendingInteraction;
	}

	rejectPlan(): void {
		this.taskSessionService.setAwaitingApproval(false);
		this.taskSessionService.setPhase(AgentPhase.PLANNING);
	}

	getSessionSnapshot(): ICleanSlateNodeAgentSessionSnapshot {
		return {
			version: 1,
			sessionId: this.sessionId,
			agent: this.agentSession.getSnapshot(),
			task: this.taskSessionService.getStateSnapshot(),
			threadHistory: this.threadService.getHistory()
		};
	}

	restoreSessionSnapshot(snapshot: ICleanSlateNodeAgentSessionSnapshot | undefined): void {
		if (!snapshot || snapshot.version !== 1) {
			return;
		}
		this.agentSession.restore(snapshot.agent);
		this.taskSessionService.restoreStateSnapshot(snapshot.task);
		this.threadService.setHistory(Array.isArray(snapshot.threadHistory) ? snapshot.threadHistory : []);
	}

	clearConversation(): void {
		this.agentSession.clear();
		this.taskSessionService.reset();
		this.threadService.clearHistory();
	}

	/** Creates an independent conversational runtime attached to this session. */
	createSideChat(options: { id?: string; title?: string; inheritContext?: boolean } = {}): ICleanSlateNodeSideChat {
		const id = options.id?.trim() || `${this.sessionId}-side-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
		if (this.sideChats.has(id)) {
			throw new Error(`Side chat already exists: ${id}`);
		}
		const inheritedHistory = options.inheritContext === false
			? ''
			: this.threadService.getActiveTaskHistory()
				.filter(message => !message.isInternalState && (message.role === 'user' || message.role === 'assistant'))
				.slice(-8)
				.map(message => `${message.role}: ${message.content}`)
				.join('\n\n');
		const parentAdditionalContext = this.options.additionalContext;
		const runtime = new CleanSlateNodeAgentRuntime({
			...this.options,
			configuration: this.configService.getConfiguration(),
			managedTokenCoordinator: this.managedTokenCoordinator,
			sessionId: id,
			disposeBrowserAutomationService: !this.options.browserAutomationService,
			additionalContext: async (task, rootPath) => {
				const base = typeof parentAdditionalContext === 'function'
					? await parentAdditionalContext(task, rootPath)
					: parentAdditionalContext;
				return [
					base?.trim(),
					inheritedHistory ? `Parent conversation context (read-only):\n${inheritedHistory}` : ''
				].filter(Boolean).join('\n\n');
			}
		});
		const sideChat = { id, title: options.title?.trim() || 'Side chat', createdAt: Date.now(), runtime };
		this.sideChats.set(id, sideChat);
		return sideChat;
	}

	listSideChats(): Array<Omit<ICleanSlateNodeSideChat, 'runtime'>> {
		return Array.from(this.sideChats.values()).map(({ id, title, createdAt }) => ({ id, title, createdAt }));
	}

	getSideChat(id: string): ICleanSlateNodeSideChat | undefined {
		return this.sideChats.get(id);
	}

	closeSideChat(id: string): boolean {
		const sideChat = this.sideChats.get(id);
		if (!sideChat) {
			return false;
		}
		sideChat.runtime.dispose();
		this.sideChats.delete(id);
		return true;
	}

	getModels(): Promise<string[]> {
		return this.cleanSlateService.getModels();
	}

	getManagedEntitlements(): Promise<ICleanSlateManagedEntitlements> {
		return this.configService.getManagedEntitlements();
	}

	private async *runWithExtensions(
		entryPoint: CleanSlateAgentRunEntryPoint,
		task: string,
		signal: AbortSignal | undefined,
		streamFactory: () => AsyncIterable<CleanSlateStreamPart>
	): AsyncIterable<CleanSlateStreamPart> {
		const run: ICleanSlateAgentExtensionRun = {
			sessionId: this.sessionId,
			runId: randomUUID(),
			entryPoint,
			task,
			startedAt: Date.now()
		};
		this.activeExtensionRun = run;
		let error: unknown;
		await this.extensionHost?.start(run);
		try {
			for await (const part of streamFactory()) {
				await this.extensionHost?.stream(run, part);
				yield part;
			}
		} catch (caught) {
			error = caught;
			throw caught;
		} finally {
			this.activeExtensionRun = undefined;
			this.steering.clear();
			await this.extensionHost?.end(run, {
				status: signal?.aborted ? 'cancelled' : error ? 'failed' : 'completed',
				endedAt: Date.now(),
				error: error instanceof Error ? error.message : error === undefined ? undefined : String(error)
			});
		}
	}

	private async *runMessages(
		messages: ReturnType<CleanSlateAgentSession['getMutableMessages']>,
		objective: string,
		phase: AgentPhase,
		signal?: AbortSignal,
		interactionMode: CleanSlateInteractionMode = 'agent'
	): AsyncIterable<CleanSlateStreamPart> {
		const parsingSupport = new CleanSlateAgentParsingSupport(this.configService);
		const budget = new CleanSlateExecutionBudget(parsingSupport.getExecutionLoopSettings().maxTurns);
		let assistantText = new CleanSlateVisibleText();
		const recordAssistantText = () => {
			if (assistantText.toString().trim()) {
				this.threadService.addMessage('assistant', assistantText.toString());
			}
			assistantText = new CleanSlateVisibleText();
		};
		for await (const part of this.queryRunner.run(
			messages,
			objective,
			interactionMode === 'chat' ? 'Chat' : phase === AgentPhase.PLANNING ? 'Planning' : 'Execution',
			await this.contextService.getContext(),
			'',
			this.threadService,
			this.taskSessionService,
			signal,
			{
				interactionMode,
				executionFlow: phase === AgentPhase.PLANNING ? 'planning' : 'normal',
				executionBudget: budget,
				progressUpdates: this.options.progressUpdates,
				takeSteeringMessages: () => this.steering.take()
			}
		)) {
			if (part.type === 'user_message') {
				// Keep the saved conversation in the order it happened.
				recordAssistantText();
				this.threadService.addMessage('user', part.message.text, false, part.message.images);
				this.taskSessionService.recordUserTurn(part.message.text);
			} else if (part.type !== 'text') {
				assistantText.append(part);
			}
			yield part;
		}
		recordAssistantText();
	}

	getAvailableToolCount(): number {
		return this.headlessRuntime.getTools().length;
	}

	getResult() {
		return this.headlessRuntime.getResult();
	}

	dispose(): void {
		for (const sideChat of this.sideChats.values()) {
			sideChat.runtime.dispose();
		}
		this.sideChats.clear();
		const context = this.headlessRuntime.getToolContext();
		(context.commandExecutionService as { dispose?: () => void }).dispose?.();
		if (this.options.disposeBrowserAutomationService !== false) {
			void (context.browserAutomationService as { dispose?: () => Promise<void> }).dispose?.();
		}
		void (context.mcpClientService as { dispose?: () => Promise<void> }).dispose?.();
		if (!this.options.managedTokenCoordinator) {
			this.managedTokenCoordinator.clear();
		}
	}

	listChildAgents() {
		return this.agentCoordinator.listAgents(this.sessionId);
	}

	cancelChildAgent(agentId: string): boolean {
		return this.agentCoordinator.cancelAgent(agentId);
	}

	private async runChildAgent(
		request: Readonly<ICleanSlateSpawnAgentRequest>,
		agentId: string,
		signal: AbortSignal,
		emitStreamPart: (part: CleanSlateStreamPart) => void,
		worktree?: ICleanSlateChildAgentWorktree
	): Promise<string> {
		const workerDepth = this.options.workerDepth ?? 0;
		if (workerDepth >= 1) {
			throw new Error('Nested child agents are disabled. Return the work to the parent agent instead.');
		}
		const { approveTool, approveCommand } = this.options;
		const child = new CleanSlateNodeAgentRuntime({
			...this.options,
			configuration: this.configService.getConfiguration(),
			managedTokenCoordinator: this.managedTokenCoordinator,
			sessionId: agentId,
			workerDepth: workerDepth + 1,
			worktrees: undefined,
			...(worktree ? {
				rootPath: worktree.workspacePath,
				approveTool: approveTool && (tool => approveTool({ ...tool, rootPath: worktree.workspacePath })),
				approveCommand: approveCommand && (command => approveCommand({ ...command, rootPath: worktree.workspacePath }))
			} : {}),
			// Only the parent agent reads a child's text.
			progressUpdates: false,
			disposeBrowserAutomationService: !this.options.browserAutomationService,
			// A child receives the same capabilities, but not delegation authority.
			tools: (this.options.tools ?? ALL_TOOLS).filter(tool =>
				tool.name !== 'spawn_worker'
				&& tool.name !== 'wait_worker'
				&& tool.name !== 'list_workers'
				&& tool.name !== 'cancel_worker'
			),
			instructions: async task => {
				const base = typeof this.options.instructions === 'function'
					? await this.options.instructions(task)
					: this.options.instructions;
				return [
					base?.trim(),
					`You are a ${request.kind ?? 'worker'} child agent. Complete only this bounded assignment and return a concise, evidence-backed result to the parent.`,
					`Assignment label: ${request.description}`,
					worktree ? formatCleanSlateWorktreeInstructions(this.rootPath, worktree) : ''
				].filter(Boolean).join('\n\n');
			},
			onProgress: event => this.options.onProgress?.({ ...event, agentId }),
			onAgentEvent: event => this.options.onAgentEvent?.(event)
		});
		const output = new CleanSlateVisibleText();
		try {
			for await (const part of child.run(request.prompt, signal)) {
				emitStreamPart(part);
				output.append(part);
			}
			return output.toString().trim();
		} finally {
			child.dispose();
		}
	}

	private async buildPromptContext(task = ''): Promise<string> {
		const instructions = typeof this.options.instructions === 'function'
			? await this.options.instructions(task)
			: this.options.instructions;
		const additional = typeof this.options.additionalContext === 'function'
			? await this.options.additionalContext(task, this.rootPath)
			: this.options.additionalContext;
		const extensionContext = this.activeExtensionRun
			? await this.extensionHost?.provideContext(this.activeExtensionRun)
			: '';
		return [
			`Workspace root: ${this.rootPath}`,
			instructions?.trim() ? `Agent instructions:\n${instructions.trim()}` : '',
			additional?.trim(),
			extensionContext?.trim()
		].filter(Boolean).join('\n\n');
	}

	private workspaceIsEmpty(): boolean {
		try {
			return fs.readdirSync(this.rootPath).filter(name => name !== '.git').length === 0;
		} catch {
			return false;
		}
	}

	private getToolDescriptions(): string {
		return `\n\nAvailable native tools:\n${this.headlessRuntime.getTools().map(tool => {
			const schema = tool.parametersSchema ? `\n  Parameters: ${JSON.stringify(tool.parametersSchema)}` : '';
			return `- ${tool.name}: ${tool.description}${schema}`;
		}).join('\n')}\n`;
	}
}

export function createNodeProviderConfiguration(options: {
	provider: AIProvider;
	model: string;
	apiKey?: string;
	baseUrl?: string;
	reasoningLevel?: ICleanSlateConfiguration['reasoningLevel'];
	maxTurns?: number;
	bedrockRegion?: string;
	bedrockCredentialMode?: 'default' | 'profile' | 'accessKey';
	bedrockProfile?: string;
	bedrockAccessKeyId?: string;
	bedrockSecretAccessKey?: string;
	bedrockSessionToken?: string;
	azureEndpoint?: string;
	azureApiVersion?: string;
	azureDeploymentName?: string;
	embeddingProvider?: CleanSlateEmbeddingProvider;
	embeddingModel?: string;
	embeddingApiKey?: string;
	embeddingBaseUrl?: string;
	azureEmbeddingEndpoint?: string;
	azureEmbeddingApiVersion?: string;
	azureEmbeddingDeploymentName?: string;
}): ICleanSlateConfiguration {
	const provider = options.provider;
	const reasoningLevel = options.reasoningLevel ?? 'low';
	const contextDefaults = getCleanSlateContextDefaults({
		provider,
		model: options.model,
		planMode: false,
		reasoningLevel
	});
	const common = { model: options.model, apiKey: options.apiKey, baseUrl: options.baseUrl };
	const embeddingProvider = options.embeddingProvider
		?? (provider === 'openai' || provider === 'gemini' ? provider : undefined)
		?? (provider === 'azureOpenAI' && options.azureEmbeddingDeploymentName ? 'azureOpenAI' : undefined);
	const embeddingModel = options.embeddingModel || (embeddingProvider === 'gemini'
		? 'gemini-embedding-001'
		: embeddingProvider ? 'text-embedding-3-small' : undefined);
	const embeddingApiKey = options.embeddingApiKey ?? (embeddingProvider === provider ? options.apiKey : undefined);
	return {
		provider,
		model: options.model,
		embeddingProvider,
		embeddingModel,
		ragEnabled: !!embeddingProvider,
		contextWindow: contextDefaults.contextWindowTokens,
		modelContextWindow: contextDefaults.modelContextWindowTokens,
		modelMaxOutputTokens: contextDefaults.modelMaxOutputTokens,
		maxInputTokens: contextDefaults.maxInputTokens,
		autoCompactReserveTokens: contextDefaults.autoCompactReserveTokens,
		fileTruncation: contextDefaults.fileTruncationChars,
		globalContextBudget: contextDefaults.globalContextBudgetChars,
		reasoningLevel,
		planMode: false,
		maxTurns: options.maxTurns,
		providers: {
			...(provider === 'cleanslate' ? { cleanslate: common } : {}),
			...(provider === 'openai' ? { openai: common } : {}),
			...(embeddingProvider === 'openai' && provider !== 'openai' ? {
				openai: { apiKey: embeddingApiKey, baseUrl: options.embeddingBaseUrl }
			} : {}),
			...(provider === 'azureOpenAI' ? {
				azureOpenAI: {
					apiKey: options.apiKey,
					endpoint: options.azureEndpoint,
					apiVersion: options.azureApiVersion,
					deploymentName: options.azureDeploymentName ?? options.model,
					embeddingDeploymentName: options.azureEmbeddingDeploymentName
				}
			} : {}),
			...(embeddingProvider === 'azureOpenAI' && provider !== 'azureOpenAI' ? {
				azureOpenAI: {
					apiKey: embeddingApiKey,
					endpoint: options.azureEmbeddingEndpoint,
					apiVersion: options.azureEmbeddingApiVersion,
					embeddingDeploymentName: options.azureEmbeddingDeploymentName
				}
			} : {}),
			...(provider === 'anthropic' ? { anthropic: common } : {}),
			...(provider === 'gemini' ? { gemini: { model: options.model, apiKey: options.apiKey } } : {}),
			...(embeddingProvider === 'gemini' && provider !== 'gemini' ? { gemini: { apiKey: embeddingApiKey } } : {}),
			...(provider === 'grok' ? { grok: common } : {}),
			...(provider === 'nvidia' ? { nvidia: common } : {}),
			...(provider === 'openrouter' ? { openrouter: common } : {}),
			...(provider === 'custom' ? { custom: common } : {}),
			...(provider === 'bedrock' ? {
				bedrock: {
					modelId: options.model,
					region: options.bedrockRegion,
					credentialMode: options.bedrockCredentialMode ?? 'default',
					profile: options.bedrockProfile,
					accessKeyId: options.bedrockAccessKeyId,
					secretAccessKey: options.bedrockSecretAccessKey,
					sessionToken: options.bedrockSessionToken
				}
			} : {})
		}
	};
}
