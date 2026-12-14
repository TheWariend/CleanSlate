/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs';
import * as path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { CancellationToken } from '../core/cancellation.js';
import { CLEANSLATE_API_TOOL_PREFIX, type CleanSlatePluginToolClient } from '../protocol/cleanSlatePluginTools.js';
import {
	IMCPClientService,
	MCPServerConfiguration,
	MCPTool
} from '../protocol/cleanSlateAI.js';

interface IDefinition extends MCPServerConfiguration {
	name: string;
}

interface IConnection {
	definition: IDefinition;
	client: Client;
	transport: StdioClientTransport;
	tools: MCPTool[];
}

export class CleanSlateNodeMcpClient implements IMCPClientService {
	declare readonly _serviceBrand: undefined;
	private static readonly DISCOVERY_TIMEOUT_MS = 4000;
	private static readonly SHUTDOWN_TIMEOUT_MS = 5000;
	private readonly connections = new Map<string, IConnection>();
	private readonly connecting = new Map<string, Promise<void>>();
	/** Servers that failed discovery and are still shutting down; `dispose` waits for them so their processes do not outlive the client. */
	private readonly closing = new Set<Promise<void>>();

	constructor(
		private readonly rootPath: string,
		private readonly configured: unknown = [],
		private readonly connectedPlugins?: () => CleanSlatePluginToolClient | undefined
	) { }

	async getTools(token: CancellationToken = CancellationToken.None): Promise<MCPTool[]> {
		if (token.isCancellationRequested) {
			throw new Error('MCP discovery cancelled.');
		}
		const [local, managed] = await Promise.allSettled([
			this.getLocalTools(token),
			this.connectedPlugins?.()?.getTools(token) ?? []
		]);
		if (token.isCancellationRequested) { throw new Error('MCP discovery cancelled.'); }
		const tools = [...Array.from(this.connections.values()).flatMap(connection => connection.tools),
			...(managed.status === 'fulfilled' ? managed.value : [])];
		if (!tools.length) {
			if (managed.status === 'rejected') { throw managed.reason; }
			if (local.status === 'rejected') { throw local.reason; }
		}
		return tools;
	}

	private async getLocalTools(token: CancellationToken): Promise<void> {
		const results = await Promise.allSettled(this.definitions().map(definition => {
			if (this.connections.has(definition.name)) { return; }
			let connection = this.connecting.get(definition.name);
			if (!connection) {
				connection = this.connect(definition, token).finally(() => this.connecting.delete(definition.name));
				this.connecting.set(definition.name, connection);
			}
			return connection;
		}));
		const failure = results.find(result => result.status === 'rejected');
		if (failure) { throw failure.reason; }
	}

	async getTool(toolName: string, token: CancellationToken = CancellationToken.None): Promise<MCPTool | undefined> {
		if (token.isCancellationRequested) { throw new Error('MCP discovery cancelled.'); }
		const plugins = this.connectedPlugins?.();
		const cached = this.findTool(toolName)?.tool ?? plugins?.getKnownTool(toolName);
		if (cached) { return cached; }
		if (toolName.startsWith(CLEANSLATE_API_TOOL_PREFIX)) {
			await plugins?.getTools(token);
			return plugins?.getKnownTool(toolName);
		}
		const tools = await this.getTools(token);
		return tools.find(tool => tool.name === toolName || tool.originalName === toolName);
	}

	async executeTool(toolName: string, input: any, token: CancellationToken = CancellationToken.None): Promise<any> {
		if (toolName.startsWith(CLEANSLATE_API_TOOL_PREFIX)) {
			const plugins = this.connectedPlugins?.();
			if (!plugins) { throw new Error('Sign in to CleanSlate to use connected plugin tools.'); }
			return plugins.executeTool(toolName, input ?? {}, token);
		}
		let match = this.findTool(toolName);
		if (!match) {
			await this.getTools(token);
			match = this.findTool(toolName);
		}
		if (!match) {
			throw new Error(`MCP tool "${toolName}" was not found.`);
		}
		if (token.isCancellationRequested) {
			throw new Error('MCP tool call cancelled.');
		}
		return match.connection.client.callTool({
			name: match.tool.originalName ?? match.tool.name,
			arguments: input ?? {}
		});
	}

	async refreshServers(token: CancellationToken = CancellationToken.None): Promise<MCPTool[]> {
		await this.dispose();
		return this.getTools(token);
	}

	async dispose(): Promise<void> {
		await Promise.allSettled(this.connecting.values());
		await Promise.allSettled(this.closing);
		const connections = [...this.connections.values()];
		this.connections.clear();
		await Promise.all(connections.map(async connection => {
			try {
				await connection.client.close();
			} catch {
				await connection.transport.close().catch(() => undefined);
			}
		}));
	}

	private async connect(definition: IDefinition, token: CancellationToken): Promise<void> {
		if (token.isCancellationRequested) {
			throw new Error('MCP connection cancelled.');
		}
		const transport = new StdioClientTransport({
			command: definition.command,
			args: definition.args,
			cwd: definition.cwd ? path.resolve(this.rootPath, definition.cwd) : this.rootPath,
			env: {
				...this.safeEnvironment(),
				...definition.env
			},
			stderr: 'pipe'
		});
		const client = new Client({ name: 'cleanslate-cli', version: '0.1.0' }, { capabilities: {} });
		// Resolves once the server process has exited. The client owns the transport's callbacks
		// and reports the transport closing through its own `onclose`.
		let processExited!: () => void;
		const exited = new Promise<void>(resolve => processExited = resolve);
		client.onclose = () => processExited();
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(new Error(`MCP discovery timed out for "${definition.name}".`)), CleanSlateNodeMcpClient.DISCOVERY_TIMEOUT_MS);
		const cancellation = token.onCancellationRequested(() => controller.abort(new Error('MCP connection cancelled.')));
		try {
			await client.connect(transport, { signal: controller.signal });
			const listed = await client.listTools(undefined, { signal: controller.signal });
			controller.signal.throwIfAborted();
			const tools: MCPTool[] = listed.tools.map(tool => ({
				name: this.canonicalName(definition.name, tool.name),
				originalName: tool.name,
				serverName: definition.name,
				description: tool.description ?? '',
				inputSchema: tool.inputSchema,
				readOnlyHint: tool.annotations?.readOnlyHint,
				openWorldHint: tool.annotations?.openWorldHint
			}));
			this.connections.set(definition.name, { definition, client, transport, tools });
		} catch (error) {
			// A failed `connect` already starts closing the transport without waiting, so our close can return
			// before the process exits. Wait for the exit itself (bounded) so `dispose` can rely on it.
			const closing = client.close().catch(() => transport.close().catch(() => undefined))
				.then(() => Promise.race([exited, new Promise<void>(resolve => setTimeout(resolve, CleanSlateNodeMcpClient.SHUTDOWN_TIMEOUT_MS).unref())]));
			this.closing.add(closing);
			void closing.finally(() => this.closing.delete(closing));
			throw controller.signal.reason ?? error;
		} finally {
			clearTimeout(timer);
			cancellation.dispose();
		}
	}

	private definitions(): IDefinition[] {
		const values = this.configuredValues(this.configured);
		const workspaceConfig = path.join(this.rootPath, '.mcp.json');
		try {
			const parsed = JSON.parse(fs.readFileSync(workspaceConfig, 'utf8'));
			values.push(...this.configuredValues(parsed));
		} catch { /* workspace MCP config is optional */ }

		const definitions: IDefinition[] = [];
		for (let index = 0; index < values.length; index++) {
			const value = values[index];
			if (typeof value === 'string') {
				const [command, ...args] = this.parseCommandLine(value);
				if (command) {
					definitions.push({ name: `server-${index + 1}`, command, args });
				}
				continue;
			}
			if (!value || typeof value !== 'object') {
				continue;
			}
			const entry = value as MCPServerConfiguration;
			if (typeof entry.command !== 'string' || !entry.command.trim()) {
				continue;
			}
			definitions.push({
				name: (typeof entry.name === 'string' && entry.name.trim()) || `server-${index + 1}`,
				command: entry.command.trim(),
				args: Array.isArray(entry.args) ? entry.args.filter(arg => typeof arg === 'string') : [],
				cwd: entry.cwd,
				env: entry.env
			});
		}
		return [...new Map(definitions.map(definition => [definition.name, definition])).values()];
	}

	private configuredValues(value: unknown): unknown[] {
		if (Array.isArray(value)) { return [...value]; }
		if (!value || typeof value !== 'object') { return []; }
		const config = value as { mcpServers?: unknown; servers?: unknown };
		const map = config.mcpServers ?? config.servers ?? value;
		if (!map || typeof map !== 'object' || Array.isArray(map)) { return []; }
		return Object.entries(map).map(([name, definition]) => definition && typeof definition === 'object'
			? { ...definition, name }
			: definition);
	}

	private findTool(name: string): { connection: IConnection; tool: MCPTool } | undefined {
		const originalMatches: Array<{ connection: IConnection; tool: MCPTool }> = [];
		for (const connection of this.connections.values()) {
			for (const tool of connection.tools) {
				if (tool.name === name) {
					return { connection, tool };
				}
				if (tool.originalName === name) {
					originalMatches.push({ connection, tool });
				}
			}
		}
		return originalMatches.length === 1 ? originalMatches[0] : undefined;
	}

	private canonicalName(server: string, tool: string): string {
		return `mcp_${server}_${tool}`.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 64);
	}

	private parseCommandLine(value: string): string[] {
		const parts: string[] = [];
		let current = '';
		let quote = '';
		let escaped = false;
		for (const character of value.trim()) {
			if (escaped) {
				current += character;
				escaped = false;
			} else if (character === '\\') {
				escaped = true;
			} else if (quote) {
				character === quote ? quote = '' : current += character;
			} else if (character === '"' || character === "'") {
				quote = character;
			} else if (/\s/.test(character)) {
				if (current) {
					parts.push(current);
					current = '';
				}
			} else {
				current += character;
			}
		}
		if (current) {
			parts.push(current);
		}
		return parts;
	}

	private safeEnvironment(): Record<string, string> {
		const allowed = ['PATH', 'HOME', 'USER', 'SHELL', 'TMPDIR', 'TEMP', 'TMP', 'SystemRoot', 'ComSpec', 'PATHEXT'];
		return Object.fromEntries(allowed.flatMap(key => process.env[key] ? [[key, process.env[key]!]] : []));
	}
}
