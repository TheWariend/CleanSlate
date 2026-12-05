/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { URI } from '../../../../../base/common/uri.js';
import { joinPath, basename } from '../../../../../base/common/resources.js';
import { IFileService } from '../../../../../platform/files/common/files.js';
import { codexPluginSettings, normalizeAgentPluginQuery, skillMetadata, type IAgentPluginDiscovery, type IAgentPluginEntry, type IAgentPluginQuery } from '@cleanslate/sdk/externalAgents/externalAgentPlugins.js';

/** File-service compatibility for an already running main process predating the discovery IPC. */
export async function discoverLocalAgentPlugins(files: IFileService, home: URI, query: IAgentPluginQuery): Promise<IAgentPluginDiscovery> {
	query = normalizeAgentPluginQuery(query);
	const entries: IAgentPluginEntry[] = [];
	const seen = new Set<string>();
	const read = async (file: URI): Promise<string> => {
		try { const stat = await files.stat(file); return stat.size <= 1024 * 1024 ? (await files.readFile(file)).value.toString() : ''; } catch { return ''; }
	};
	const json = async (file: URI): Promise<Record<string, any>> => { try { return JSON.parse(await read(file)) ?? {}; } catch { return {}; } };
	const folders = async (folder: URI): Promise<URI[]> => { try { return (await files.resolve(folder)).children?.filter(child => child.isDirectory).map(child => child.resource) ?? []; } catch { return []; } };
	const skills = async (folder: URI, base: Pick<IAgentPluginEntry, 'source' | 'scope' | 'status' | 'dataHome' | 'pluginId'>, depth = 0): Promise<void> => {
		if (depth > 5) { return; }
		const file = joinPath(folder, 'SKILL.md'), text = await read(file);
		if (text) {
			const id = `${base.source}:${base.pluginId ?? ''}:${file.toString()}`;
			if (!seen.has(id)) { seen.add(id); entries.push({ ...base, ...skillMetadata(text, basename(folder)), kind: 'skill', id, path: file.fsPath }); }
			return;
		}
		for (const child of await folders(folder)) { await skills(child, base, depth + 1); }
	};
	const profiles = await folders(home);
	for (const source of query.source ? [query.source] : ['claude', 'codex'] as const) {
		const accounts = query.dataHome ? [URI.file(query.dataHome)] : [joinPath(home, `.${source}`), ...profiles.filter(profile => new RegExp(`^\\.${source}[-_](?:account|profile)[-_]?[a-z0-9_-]+$`, 'i').test(basename(profile))), ...(query.accounts ?? []).filter(account => account.source === source).map(account => URI.file(account.dataHome))];
		for (const account of new Map(accounts.map(account => [account.toString(), account])).values()) {
			const base = { source, scope: 'user' as const, status: 'enabled' as const, dataHome: account.fsPath };
			await skills(joinPath(account, 'skills'), base);
			if (source === 'codex') { await skills(joinPath(home, '.agents', 'skills'), base); }
			const enabled: Record<string, unknown> = { ...(await json(joinPath(account, 'settings.json'))).enabledPlugins };
			const codex = codexPluginSettings(await read(joinPath(account, 'config.toml')));
			if (query.projectRoot) {
				const project = URI.file(query.projectRoot);
				await skills(joinPath(project, `.${source}`, 'skills'), { ...base, scope: 'project' });
				await skills(joinPath(project, '.agents', 'skills'), { ...base, scope: 'project' });
				for (const name of ['settings.json', 'settings.local.json']) { Object.assign(enabled, (await json(joinPath(project, '.claude', name))).enabledPlugins); }
				for (const [key, value] of codexPluginSettings(await read(joinPath(project, '.codex', 'config.toml')))) { codex.set(key, value); }
			}
			const registry = (await json(joinPath(account, 'plugins', 'installed_plugins.json'))).plugins ?? {};
			const paths = new Set<string>();
			const addPlugin = async (root: URI, key?: string, installation: Record<string, any> = {}) => {
				if (paths.has(root.toString()) || installation.projectPath && installation.projectPath !== query.projectRoot) { return; }
				paths.add(root.toString());
				let manifest: Record<string, any> = {};
				for (const file of ['plugin.json', `.${source}-plugin/plugin.json`, '.claude-plugin/plugin.json']) { manifest = await json(joinPath(root, file)); if (Object.keys(manifest).length) { break; } }
				if (!Object.keys(manifest).length) { return; }
				const overlay = manifest.extensions?.['com.openai'] ?? manifest;
				const name = manifest.name || basename(root);
				const parts = root.path.split('/');
				const pluginKey = key ?? `${name}@${parts[parts.length - 3]}`;
				const active = source === 'claude' ? enabled[pluginKey] : codex.get(pluginKey);
				const status = active === true ? 'enabled' : active === false ? 'disabled' : 'installed';
				const id = `${source}:${root.toString()}`;
				const scope = installation.scope === 'project' || installation.scope === 'local' ? 'project' : 'user';
				entries.push({ id, source, scope, status, dataHome: account.fsPath, kind: 'plugin', name: overlay.interface?.displayName || manifest.displayName || name, description: manifest.description || overlay.interface?.shortDescription || 'Installed agent plugin.', version: manifest.version, path: root.fsPath });
				for (const location of new Set(['skills', ...(typeof overlay.skills === 'string' ? [overlay.skills] : Array.isArray(overlay.skills) ? overlay.skills.filter((value: unknown) => typeof value === 'string') : [])])) {
					if (location.split(/[\\/]/).includes('..') || location.startsWith('/')) { continue; }
					await skills(joinPath(root, location), { source, scope, status, dataHome: account.fsPath, pluginId: id });
				}
			};
			for (const [key, values] of Object.entries(registry)) { for (const value of Array.isArray(values) ? values : [values]) { if (value?.installPath) { await addPlugin(URI.file(value.installPath), key, value); } } }
			for (const marketplace of await folders(joinPath(account, 'plugins', 'cache'))) { for (const plugin of await folders(marketplace)) { if (registry[`${basename(plugin)}@${basename(marketplace)}`]) { continue; } for (const version of await folders(plugin)) { await addPlugin(version); } } }
		}
	}
	return { entries, warnings: [] };
}
