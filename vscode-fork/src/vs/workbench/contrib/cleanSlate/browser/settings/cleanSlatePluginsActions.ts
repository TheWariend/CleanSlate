/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { URI } from '../../../../../base/common/uri.js';
import { VSBuffer } from '../../../../../base/common/buffer.js';
import { joinPath } from '../../../../../base/common/resources.js';
import { ServicesAccessor } from '../../../../../platform/instantiation/common/instantiation.js';
import { IOpenerService } from '../../../../../platform/opener/common/opener.js';
import { IWorkspaceContextService } from '../../../../../platform/workspace/common/workspace.js';
import { IFileService } from '../../../../../platform/files/common/files.js';
import { IPathService } from '../../../../services/path/common/pathService.js';
import { IWorkbenchMcpManagementService } from '../../../../services/mcp/common/mcpWorkbenchManagementService.js';
import { IMcpService, McpConnectionState } from '../../../mcp/common/mcpTypes.js';
import { McpServerType, McpServerVariableType } from '../../../../../platform/mcp/common/mcpPlatformTypes.js';
import { ICleanSlateConfigurationService, ICleanSlateMainService } from '../../../../services/cleanSlate/common/core/cleanSlateAI.js';
import type { IAgentPluginQuery } from '@cleanslate/sdk/externalAgents/externalAgentPlugins.js';
import { CleanSlatePluginToolClient } from '@cleanslate/sdk/protocol/cleanSlatePluginTools.js';
import type { ICleanSlateCatalogPlugin, ICleanSlateConnector, ICleanSlatePluginDetails, ICleanSlatePluginsServices } from './cleanSlatePluginsView.js';
import { discoverLocalAgentPlugins } from './cleanSlateLocalPluginDiscovery.js';
import { createCleanSlatePluginApiRequest } from '../../../../services/cleanSlate/browser/mcp/cleanSlatePluginApi.js';

export function createCleanSlatePluginsServices(accessor: ServicesAccessor, getQuery?: () => IAgentPluginQuery, onBack?: () => void, openInBrowserTab?: (url: string) => Promise<void>): ICleanSlatePluginsServices {
	const files = accessor.get(IFileService);
	const paths = accessor.get(IPathService);
	const opener = accessor.get(IOpenerService);
	const workspace = accessor.get(IWorkspaceContextService);
	const management = accessor.get(IWorkbenchMcpManagementService);
	const runtime = accessor.get(IMcpService);
	const main = accessor.get(ICleanSlateMainService);
	const configuration = accessor.get(ICleanSlateConfigurationService);
	const request = createCleanSlatePluginApiRequest(configuration, main);
	const pluginTools = new CleanSlatePluginToolClient(request);
	const findRuntime = (name: string) => runtime.servers.get().find(server => server.definition.label === name);
	return {
		getQuery: getQuery ?? (() => ({ projectRoot: workspace.getWorkspace().folders.find(folder => folder.uri.scheme === 'file')?.uri.fsPath })),
		onBack,
		discoverLocal: async query => discoverLocalAgentPlugins(files, await paths.userHome(), query),
		getCatalog: async () => {
			let data: unknown;
			try { data = await request('/agent/plugins'); }
			catch (error) {
				if ((error as { status?: number }).status !== 404) { throw error; }
				// Older API releases expose discovery per integration. Only successful API responses become catalog entries.
				const integrations = [['github', 'GitHub'], ['google-workspace', 'Google Workspace'], ['zoho', 'Zoho'], ['notion', 'Notion'], ['linear', 'Linear'], ['slack', 'Slack'], ['shopify', 'Shopify'], ['autodesk', 'Autodesk']] as const;
				const results = await Promise.allSettled(integrations.map(async ([id, name]): Promise<ICleanSlateCatalogPlugin> => {
					const connection = await request(id === 'github' ? '/github/installations' : `/integrations/${id}`);
					const connected = id === 'github' ? Array.isArray(connection) && connection.some(installation => !installation.suspended_at) : !!connection;
					return { id, name, status: connected ? 'connected' : 'available', description: `Connect ${name} to your CleanSlate workspace`, capabilities: [], connection_type: 'oauth',
						authorization_path: id === 'github' ? '/github/installations/url' : `/integrations/${id}/authorization-url`, disconnect_path: id === 'github' ? null : `/integrations/${id}`, requires_shop: id === 'shopify' };
				}));
				data = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
				if (!(data as unknown[]).length) { throw new Error('CleanSlate plugin discovery is temporarily unavailable.'); }
			}
			if (!Array.isArray(data) || data.some(plugin => !plugin || typeof plugin.id !== 'string' || typeof plugin.name !== 'string' || !['available', 'connected'].includes(plugin.status))) { throw new Error('The CleanSlate plugin catalog is invalid.'); }
			return data as ICleanSlateCatalogPlugin[];
		},
		getPluginDetails: async plugin => {
			if (plugin.id !== 'github') { return undefined; }
			const [installations, repositories] = await Promise.all([request('/github/installations'), request('/github/repositories')]);
			if (!Array.isArray(installations) || !Array.isArray(repositories)) { throw new Error('The GitHub connection details are unavailable.'); }
			const installation = installations.find(candidate => candidate && !candidate.suspended_at);
			const count = installation?.repositories_count ?? repositories.length;
			const selection = installation?.repository_selection === 'all' ? 'All repositories' : 'Selected repositories';
			return {
				connected: !!installation,
				account: installation?.account_login,
				summary: installation ? count + ' repositories · ' + selection : undefined,
				permissions: installation?.permissions ?? {},
				repositories,
			} satisfies ICleanSlatePluginDetails;
		},
		getPluginTools: async plugin => {
			const prefix = `${plugin.id.replace(/-/g, '_')}_`;
			return (await pluginTools.getTools()).flatMap(tool => {
				const name = tool.originalName;
				if (!name?.startsWith(prefix) || name.length === prefix.length) { return []; }
				return [{ name: name.slice(prefix.length), description: tool.description, readOnly: tool.readOnlyHint === true }];
			});
		},
		openGithubRepository: async name => {
			if (!/^[a-z\d-]+\/[a-z\d_.-]+$/i.test(name) || name.endsWith('/.') || name.endsWith('/..')) { throw new Error('The GitHub repository name is invalid.'); }
			await opener.open(URI.parse('https://github.com/' + name), { openExternal: true });
		},
		authorizePlugin: async (plugin, shop) => {
			const path = plugin.authorization_path ?? (plugin.id === 'github' ? '/github/installations/url' : undefined);
			if (!path || !/^\/(?:integrations\/[a-z-]+\/authorization-url|github\/installations\/url)$/.test(path)) { throw new Error('This plugin does not expose a connection flow.'); }
			if (plugin.requires_shop && (!shop || !/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i.test(shop.trim()))) { throw new Error('Enter your store’s myshopify.com domain.'); }
			const result = await request(path, 'POST', shop ? { shop: shop.trim() } : {}) as { url?: string };
			if (!result?.url || new URL(result.url).protocol !== 'https:') { throw new Error('The plugin returned an invalid authorization URL.'); }
			await opener.open(URI.parse(result.url), { openExternal: true });
		},
		disconnectPlugin: async plugin => {
			if (!plugin.disconnect_path || !/^\/integrations\/[a-z-]+$/.test(plugin.disconnect_path)) { throw new Error('Manage this connection in its provider account.'); }
			await request(plugin.disconnect_path, 'DELETE');
		},
		openPath: async path => { await opener.open(URI.file(path)); },
		openDocs: async () => { await opener.open(URI.parse('https://github.com/TheWariend/MuscleMemory#quick-start')); },
		memory: action => main.localMemory({ action }),
		openWebMemory: async () => { await opener.open(URI.parse('https://thewariend.com/musclememory/dashboard')); },
		openMemoryDashboard: async url => { if (openInBrowserTab) { await openInBrowserTab(url); } else { await opener.open(URI.parse(url)); } },
		getConnectors: async (): Promise<ICleanSlateConnector[]> => {
			await runtime.activateCollections();
			return (await management.getInstalled()).map(local => {
				const server = findRuntime(local.name);
				const state = server?.connectionState.get();
				return { id: local.id, name: local.name, description: local.description ?? 'Your connected tools and services.',
					url: local.config.type === McpServerType.REMOTE ? local.config.url : undefined,
					state: state?.state === McpConnectionState.Kind.Running ? 'connected' : state?.state === McpConnectionState.Kind.Error ? 'error' : 'configured',
					error: state?.state === McpConnectionState.Kind.Error ? state.message : undefined,
					toolCount: server?.tools.get().length ?? 0 };
			});
		},
		connect: async input => {
			const url = new URL(input.url);
			if (url.username || url.password || url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) { throw new Error('Use an HTTPS server URL, or HTTP for a local server.'); }
			const name = input.name.trim();
			if (!name || name.length > 100 || /[\r\n]/.test(name)) { throw new Error('Enter a connector name.'); }
			const existing = (await management.getInstalled()).find(server => server.name.toLowerCase() === name.toLowerCase());
			if (!existing) {
				const tokenId = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-token`;
				await management.install({ name, config: { type: McpServerType.REMOTE, url: url.href,
					...(input.useToken ? { headers: { Authorization: `Bearer \${input:${tokenId}}` } } : {}) },
					...(input.useToken ? { inputs: [{ id: tokenId, type: McpServerVariableType.PROMPT, description: `${name} access token`, password: true }] } : {}) });
			} else if (existing.config.type !== McpServerType.REMOTE || existing.config.url !== url.href) {
				throw new Error('A connector with this name already exists. Use a different name.');
			}
			await runtime.activateCollections();
			const server = findRuntime(existing?.name ?? name);
			if (!server) { throw new Error('The connector was saved. Refresh and try connecting again.'); }
			const state = await server.start({ promptType: 'all-untrusted' });
			if (state.state === McpConnectionState.Kind.Error) { throw new Error(state.message); }
			if (state.state !== McpConnectionState.Kind.Running) { throw new Error('The connector is saved. Finish sign-in or start the server, then reconnect.'); }
		},
		disconnect: async id => {
			const local = (await management.getInstalled()).find(server => server.id === id);
			if (local) { await findRuntime(local.name)?.stop(); }
		},
		removeConnector: async id => {
			const local = (await management.getInstalled()).find(server => server.id === id);
			if (local) { await findRuntime(local.name)?.stop(); await management.uninstall(local); }
		},
		createSkill: async input => {
			const name = input.name.trim();
			if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || name.length > 64) { throw new Error('Use a skill name with lowercase letters, numbers, and hyphens.'); }
			if (!input.description.trim() || !input.instructions.trim()) { throw new Error('Add a description and instructions.'); }
			const folder = joinPath(await paths.userHome(), '.agents', 'skills', name);
			const file = joinPath(folder, 'SKILL.md');
			if (await files.exists(file)) { throw new Error('A skill with this name already exists.'); }
			await files.createFolder(folder);
			await files.createFile(file, VSBuffer.fromString(`---\nname: ${name}\ndescription: ${JSON.stringify(input.description.trim())}\n---\n\n${input.instructions.trim()}\n`), { overwrite: false });
		}
	};
}
