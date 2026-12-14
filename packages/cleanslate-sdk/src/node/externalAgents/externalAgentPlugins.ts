/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { createHash } from 'node:crypto';
import { open, readdir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import * as path from 'node:path';
import { codexPluginSettings, normalizeAgentPluginQuery, skillMetadata, type IAgentPluginDiscovery, type IAgentPluginEntry, type IAgentPluginQuery } from '../../externalAgents/externalAgentPlugins.js';

type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue => value && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : {};
const string = (value: unknown): string => typeof value === 'string' ? value : '';
const id = (source: string, file: string): string => `${source}-${createHash('sha256').update(file).digest('hex').slice(0, 24)}`;
const missing = (error: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '');

/** Bounded metadata reads only: never imports plugin code, hooks, or MCP configuration. */
async function read(file: string): Promise<string> {
	const handle = await open(file, 'r');
	try {
		const info = await handle.stat();
		if (!info.isFile() || info.size > 1024 * 1024) { throw new Error('Metadata file is too large.'); }
		return await handle.readFile('utf8');
	} finally { await handle.close(); }
}

async function json(file: string): Promise<RecordValue> {
	try { return record(JSON.parse(await read(file))); }
	catch (error) { if (missing(error)) { return {}; } throw error; }
}

export async function discoverExternalAgentPlugins(query: IAgentPluginQuery = {}, env: NodeJS.ProcessEnv = process.env): Promise<IAgentPluginDiscovery> {
	query = normalizeAgentPluginQuery(query);
	if (query.source && !['claude', 'codex'].includes(query.source)) { throw new Error('Choose Claude or Codex.'); }
	if (query.dataHome && (!query.source || !path.isAbsolute(query.dataHome))) { throw new Error('Choose an agent and an absolute account folder.'); }
	if (query.projectRoot && !path.isAbsolute(query.projectRoot)) { throw new Error('Choose an absolute local project folder.'); }
	const entries: IAgentPluginEntry[] = [];
	const warnings = new Set<string>();
	const seen = new Set<string>();
	const warn = (file: string) => warnings.add(`Could not read plugin or skill metadata in ${file}.`);
	const optionalText = async (file: string): Promise<string> => {
		try { return await read(file); } catch (error) { if (!missing(error)) { warn(file); } return ''; }
	};
	const optionalJson = async (file: string): Promise<RecordValue> => {
		try { return await json(file); } catch { warn(file); return {}; }
	};
	const directories = async (folder: string): Promise<string[]> => {
		try {
			const children = await readdir(folder, { withFileTypes: true });
			const folders: string[] = [];
			for (const child of children) {
				if (child.isDirectory() || child.isSymbolicLink() && (await stat(path.join(folder, child.name)).catch(() => undefined))?.isDirectory()) { folders.push(path.join(folder, child.name)); }
			}
			return folders.sort();
		} catch (error) { if (!missing(error)) { warn(folder); } return []; }
	};
	const skills = async (folder: string, base: Omit<IAgentPluginEntry, 'id' | 'name' | 'description' | 'kind' | 'path'>, depth = 0, visited = new Set<string>()): Promise<void> => {
		if (depth > 5) { return; }
		const canonical = await realpath(folder).catch(() => undefined);
		if (!canonical || visited.has(canonical)) { return; }
		visited.add(canonical);
		const file = path.join(canonical, 'SKILL.md');
		const text = await optionalText(file);
		if (text) {
			const key = `${base.source}:${base.dataHome}:${base.scope}:${base.pluginId ?? ''}:${file}`;
			if (!seen.has(key)) { seen.add(key); entries.push({ ...base, ...skillMetadata(text, path.basename(folder)), id: id(base.source, key), kind: 'skill', path: file }); }
			return;
		}
		for (const child of await directories(folder)) { await skills(child, base, depth + 1, visited); }
	};
	for (const source of query.source ? [query.source] : ['claude', 'codex'] as const) {
		const configuredHome = source === 'claude' ? env.CLAUDE_CONFIG_DIR : env.CODEX_HOME;
		const profiles = query.dataHome ? [] : (await directories(homedir())).filter(folder => new RegExp(`^\\.${source}[-_](?:account|profile)[-_]?[a-z0-9_-]+$`, 'i').test(path.basename(folder)));
		const accounts = (query.accounts ?? []).filter(account => account.source === source && path.isAbsolute(account.dataHome)).map(account => account.dataHome);
		const homes = query.dataHome ? [query.dataHome] : [...new Set([configuredHome || path.join(homedir(), `.${source}`), path.join(homedir(), `.${source}`), ...profiles, ...accounts])];
		const canonicalHomes = new Set<string>();
		for (const home of homes) {
			const dataHome = await realpath(home).catch(() => path.resolve(home));
			if (canonicalHomes.has(dataHome)) { continue; }
			canonicalHomes.add(dataHome);
			const base = { source, dataHome, scope: 'user' as const, status: 'enabled' as const };
			await skills(path.join(dataHome, 'skills'), base);
			if (source === 'codex' && canonicalHomes.size === 1) { await skills(path.join(homedir(), '.agents', 'skills'), base); }
			const userSettings = source === 'claude' ? record((await optionalJson(path.join(dataHome, 'settings.json'))).enabledPlugins) : {};
			const codexSettings = codexPluginSettings(await optionalText(path.join(dataHome, 'config.toml')));
			if (query.projectRoot) {
				if (canonicalHomes.size === 1) {
					await skills(path.join(query.projectRoot, `.${source}`, 'skills'), { ...base, scope: 'project' });
					let folder = path.resolve(query.projectRoot);
					for (let depth = 0; depth < 32; depth++) {
						await skills(path.join(folder, '.agents', 'skills'), { ...base, scope: 'project' });
						if (source === 'claude' || await stat(path.join(folder, '.git')).catch(() => undefined) || path.dirname(folder) === folder || folder === homedir()) { break; }
						folder = path.dirname(folder);
					}
				}
				if (source === 'claude') {
					for (const name of ['settings.json', 'settings.local.json']) { Object.assign(userSettings, record((await optionalJson(path.join(query.projectRoot, '.claude', name))).enabledPlugins)); }
				} else {
					for (const [key, value] of codexPluginSettings(await optionalText(path.join(query.projectRoot, '.codex', 'config.toml')))) { codexSettings.set(key, value); }
				}
			}
			const plugins = record((await optionalJson(path.join(dataHome, 'plugins', 'installed_plugins.json'))).plugins);
			const installedPaths = new Set<string>();
			const addPlugin = async (folder: string, key?: string, installation: RecordValue = {}) => {
				if (installation.projectPath && path.resolve(string(installation.projectPath)) !== path.resolve(query.projectRoot ?? '')) { return; }
				const canonical = await realpath(folder).catch(() => undefined);
				if (!canonical || installedPaths.has(canonical)) { return; }
				installedPaths.add(canonical);
				let manifest: RecordValue = {};
				for (const file of ['plugin.json', `.${source}-plugin/plugin.json`, '.claude-plugin/plugin.json']) {
					manifest = await optionalJson(path.join(canonical, file));
					if (Object.keys(manifest).length) { break; }
				}
				const name = string(manifest.name) || key?.split('@')[0] || path.basename(path.dirname(folder));
				const marketplace = path.basename(path.dirname(path.dirname(folder)));
				const pluginKey = key ?? `${name}@${marketplace}`;
				const enabled = source === 'claude' ? userSettings[pluginKey] : codexSettings.get(pluginKey);
				const status = enabled === false ? 'disabled' : enabled === true ? 'enabled' : 'installed';
				const pluginId = id(source, `${dataHome}:${canonical}`);
				const scope = installation.scope === 'project' || installation.scope === 'local' ? 'project' : 'user';
				const overlay = record(record(manifest.extensions)['com.openai']);
				const presentation = record(overlay.interface ?? manifest.interface);
				entries.push({ id: pluginId, kind: 'plugin', source, scope, dataHome, status, path: canonical,
					name: string(manifest.displayName) || string(presentation.displayName) || name,
					description: string(manifest.description) || string(presentation.shortDescription) || 'Installed agent plugin.',
					version: string(manifest.version) || string(installation.version) || undefined });
				const declared = overlay.skills ?? manifest.skills;
				const locations = new Set(['./skills', ...(Array.isArray(declared) ? declared.filter((value): value is string => typeof value === 'string') : typeof declared === 'string' ? [declared] : [])]);
				for (const location of locations) {
					const target = path.resolve(canonical, location);
					const relative = path.relative(canonical, await realpath(target).catch(() => target));
					if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) { continue; }
					await skills(target, { source, scope, dataHome, status, pluginId });
				}
			};
			for (const [key, values] of Object.entries(plugins)) {
				for (const value of Array.isArray(values) ? values : [values]) {
					const installation = record(value);
					if (path.isAbsolute(string(installation.installPath))) { await addPlugin(string(installation.installPath), key, installation); }
				}
			}
			// Cached versions without an installation record remain visible as Installed, never assumed enabled.
			for (const marketplace of await directories(path.join(dataHome, 'plugins', 'cache'))) {
				for (const plugin of await directories(marketplace)) {
					for (const version of await directories(plugin)) {
						if (plugins[`${path.basename(plugin)}@${path.basename(marketplace)}`]) { continue; }
						if ((await stat(path.join(version, 'plugin.json')).catch(() => undefined))?.isFile()
							|| (await stat(path.join(version, `.${source}-plugin`, 'plugin.json')).catch(() => undefined))?.isFile()) { await addPlugin(version); }
					}
				}
			}
		}
	}
	const config = env.CLEANSLATE_MUSCLEMEMORY_CONFIG;
	const configured = !!config && (await stat(config).catch(() => undefined))?.isFile();
	entries.push({ id: 'cleanslate-musclememory', name: 'MuscleMemory', kind: 'plugin', source: 'cleanslate', scope: 'user',
		status: configured ? 'configured' : 'available', description: 'Learn verified procedures and share reusable skills across CleanSlate, Claude, and Codex.' });
	return { entries: entries.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)), warnings: [...warnings] };
}
