/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import type { ICleanSlateConfigurationService, ICleanSlateMainService, MCPTool } from './cleanSlateAI.js';
import { CancellationToken, CancellationTokenSource } from '../core/cancellation.js';

export type CleanSlatePluginApiRequest = (path: string, method?: 'GET' | 'POST' | 'DELETE', body?: object, token?: CancellationToken) => Promise<unknown>;
export function createCleanSlatePluginApiRequest(configuration: ICleanSlateConfigurationService, main: ICleanSlateMainService): CleanSlatePluginApiRequest {
	return async (path, method = 'GET', body, token = CancellationToken.None): Promise<unknown> => {
		if (!/^\/(?:agent\/plugins(?:\/tools|\/call)?|integrations\/[a-z-]+(?:\/authorization-url)?|github\/(?:installations(?:\/url)?|repositories))$/.test(path)) { throw new Error('Unsupported CleanSlate plugin API operation.'); }
		const cancellationError = () => new Error('CleanSlate plugin request cancelled.');
		if (token.isCancellationRequested) { throw cancellationError(); }
		const timeout = method === 'GET' ? 8000 : 15000;
		const source = new CancellationTokenSource(token);
		const request = async () => {
			const config = await configuration.getResolvedConfiguration();
			let credential = config.providers?.cleanslate?.apiKey;
			if (!credential) { throw new Error('Sign in to CleanSlate to discover plugins from your account.'); }
			const runtime = await main.getRuntimeConfig();
			const send = () => {
				if (source.token.isCancellationRequested) { throw cancellationError(); }
				return main.proxyRequest({
					url: runtime.apiBaseUrl.replace(/\/$/, '') + path, type: method, timeout,
					headers: { Authorization: 'Bearer ' + credential, Accept: 'application/json', 'Content-Type': 'application/json' },
					...(body ? { data: JSON.stringify(body) } : {})
				}, source.token);
			};
			let response = await send();
			if (response.res.statusCode === 401) {
				if (source.token.isCancellationRequested) { throw cancellationError(); }
				credential = await configuration.refreshManagedToken(credential);
				response = await send();
			}
			const status = response.res.statusCode ?? 0;
			if (status === 204) { return undefined; }
			let json: { data?: unknown; message?: string };
			try { json = JSON.parse(response.data); } catch { throw Object.assign(new Error('The CleanSlate plugin API returned an invalid response.'), { status }); }
			if (status < 200 || status >= 300) { throw Object.assign(new Error(json.message || 'Unable to use CleanSlate plugins (' + status + ').'), { status }); }
			return json.data;
		};
		let rejectWait!: (error: Error) => void;
		const wait = new Promise<never>((_resolve, reject) => { rejectWait = reject; });
		const timer = setTimeout(() => {
			rejectWait(new Error('CleanSlate plugin request timed out.'));
			source.cancel();
		}, timeout);
		const cancellation = token.onCancellationRequested(() => rejectWait(cancellationError()));
		try {
			return await Promise.race([request(), wait]);
		} finally {
			clearTimeout(timer);
			cancellation.dispose();
			source.dispose();
		}
	};
}

export const CLEANSLATE_API_TOOL_PREFIX = 'mcp__cleanslate_api__';

export function getCleanSlatePluginToolLabel(toolName: string, input?: { toolName?: unknown }): string | undefined {
	if (toolName === 'mcp_list_tools') { return 'Discover plugin tools'; }
	if (!toolName.startsWith('mcp_')) { return undefined; }
	const name = toolName === 'mcp_call_tool' ? input?.toolName : toolName;
	if (typeof name !== 'string') { return 'Plugin tool'; }
	const label = name.replace(CLEANSLATE_API_TOOL_PREFIX, '').replace(/^mcp_+/, '').replace(/[_-]+/g, ' ')
		.trim().slice(0, 160).replace(/^github\b/i, 'GitHub').replace(/^\w/, letter => letter.toUpperCase());
	return label ? 'Plugin · ' + label : 'Plugin tool';
}

/** Public client protocol only. Connector code and provider credentials stay on the API server. */
export class CleanSlatePluginToolClient {
	private static readonly LOOKUP_CACHE_MS = 60_000;
	private readonly tools = new Map<string, MCPTool>();
	private catalogExpiresAt = 0;
	private legacyGithub = false;
	constructor(private readonly request: CleanSlatePluginApiRequest) { }

	getKnownTool(name: string): MCPTool | undefined {
		if (Date.now() >= this.catalogExpiresAt) { return undefined; }
		return this.tools.get(name) ?? [...this.tools.values()].find(tool => tool.originalName === name);
	}

	async getTools(token?: CancellationToken): Promise<MCPTool[]> {
		let data: unknown;
		let legacyGithub = false;
		try { data = await this.request('/agent/plugins/tools', 'GET', undefined, token); }
		catch (error) {
			if ((error as { status?: number }).status !== 404 || token?.isCancellationRequested) { throw error; }
			const installations = await this.request('/github/installations', 'GET', undefined, token);
			if (!Array.isArray(installations)) { throw new Error('The GitHub installation list is invalid.'); }
			legacyGithub = installations.some(installation => installation?.account_login && !installation.suspended_at);
			data = legacyGithub ? [{
				name: 'github_list_repositories',
				description: 'List repositories visible through the connected GitHub installation.',
				inputSchema: { type: 'object', properties: {}, additionalProperties: false },
				annotations: { readOnlyHint: true, openWorldHint: false }
			}] : [];
		}
		if (!Array.isArray(data)) { throw new Error('The CleanSlate plugin tool catalog is invalid.'); }
		const tools: MCPTool[] = [];
		for (const definition of data) {
			if (!definition || typeof definition.name !== 'string' || !/^[a-zA-Z0-9_]{1,100}$/.test(definition.name) || !definition.inputSchema || definition.inputSchema.type !== 'object') { throw new Error('The CleanSlate plugin tool definition is invalid.'); }
			tools.push({ name: `${CLEANSLATE_API_TOOL_PREFIX}${definition.name}`, originalName: definition.name,
				description: typeof definition.description === 'string' ? definition.description : '', inputSchema: definition.inputSchema,
				serverName: 'CleanSlate plugins', readOnlyHint: definition.annotations?.readOnlyHint === true, openWorldHint: definition.annotations?.openWorldHint !== false });
		}
		this.legacyGithub = legacyGithub;
		this.tools.clear(); for (const tool of tools) { this.tools.set(tool.name, tool); }
		this.catalogExpiresAt = Date.now() + CleanSlatePluginToolClient.LOOKUP_CACHE_MS;
		return tools;
	}

	async executeTool(name: string, input: unknown, token?: CancellationToken): Promise<unknown> {
		if (!this.tools.has(name)) { await this.getTools(token); }
		const tool = this.tools.get(name);
		if (!tool) { throw new Error('This CleanSlate plugin tool is unavailable.'); }
		if (!input || typeof input !== 'object' || Array.isArray(input)) { throw new Error('Plugin tool arguments must be an object.'); }
		if (this.legacyGithub) {
			const repositories = await this.request('/github/repositories', 'GET', undefined, token);
			if (!Array.isArray(repositories)) { throw new Error('The GitHub repository list is invalid.'); }
			return { repositories };
		}
		return this.request('/agent/plugins/call', 'POST', { name: tool.originalName, arguments: input }, token);
	}
}
