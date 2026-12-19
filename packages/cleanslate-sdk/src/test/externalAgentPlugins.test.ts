/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { discoverExternalAgentPlugins } from '../node/externalAgents/externalAgentPlugins.js';
import { codexPluginSettings, normalizeAgentPluginQuery } from '../externalAgents/externalAgentPlugins.js';

async function fixture() {
	const root = await mkdtemp(join(tmpdir(), 'cleanslate-plugins-'));
	const put = async (file: string, value: string | object) => { await mkdir(dirname(file), { recursive: true }); await writeFile(file, typeof value === 'string' ? value : JSON.stringify(value)); };
	return { root, put, home: join(root, 'account'), project: join(root, 'project') };
}
const skill = (name: string) => `---\nname: ${name}\ndescription: >\n  A reusable workflow\n  for this project.\n---\nInstructions.\n`;

test('persisted file URI project roots discover the same skills as filesystem paths', async () => {
	const f = await fixture();
	try {
		const project = join(f.root, 'project with spaces #π');
		await f.put(join(project, '.claude/skills/project/SKILL.md'), skill('Project workflow'));
		await f.put(join(f.home, 'skills/account/SKILL.md'), skill('Account workflow'));
		const expected = await discoverExternalAgentPlugins({ source: 'claude', dataHome: f.home, projectRoot: project }, {});
		const query = { source: 'claude' as const, dataHome: pathToFileURL(f.home).href, projectRoot: pathToFileURL(project).href,
			accounts: [{ source: 'claude' as const, dataHome: pathToFileURL(f.home).href }] };
		assert.deepEqual(await discoverExternalAgentPlugins(query, {}), expected);
		assert.equal(normalizeAgentPluginQuery(query).projectRoot, project);
		assert.equal(normalizeAgentPluginQuery(query).accounts?.[0].dataHome, f.home);
		assert.ok(expected.entries.some(entry => entry.name === 'Project workflow' && entry.scope === 'project'));
	} finally { await rm(f.root, { recursive: true, force: true }); }
});

test('file URI project roots keep the drive letter casing', () => {
	const root = normalizeAgentPluginQuery({ projectRoot: 'file:///C:/Users/dev/project' }).projectRoot!;
	assert.match(root, /^C:[\\/]Users[\\/]dev[\\/]project$/);
});

test('Claude inventory respects project enablement, installed scope, bundled skills and source files', async () => {
	const f = await fixture();
	try {
		const plugin = join(f.home, 'plugins/cache/team/review/1.0');
		await f.put(join(plugin, '.claude-plugin/plugin.json'), { name: 'review', description: 'Review changes.', version: '1.0' });
		await f.put(join(plugin, 'skills/inspect/SKILL.md'), skill('Inspect'));
		await f.put(join(f.home, 'skills/.system/plan/SKILL.md'), skill('Plan'));
		await f.put(join(f.project, '.claude/skills/build/SKILL.md'), skill('Build'));
		await f.put(join(f.home, 'settings.json'), { enabledPlugins: { 'review@team': true } });
		await f.put(join(f.project, '.claude/settings.local.json'), { enabledPlugins: { 'review@team': false } });
		const registry = join(f.home, 'plugins/installed_plugins.json');
		await f.put(registry, { version: 2, plugins: { 'review@team': [{ installPath: plugin, scope: 'user' }], 'other@team': [{ installPath: plugin, scope: 'project', projectPath: join(f.root, 'other') }] } });
		const original = await readFile(registry, 'utf8');
		const found = await discoverExternalAgentPlugins({ source: 'claude', dataHome: f.home, projectRoot: f.project }, {});
		assert.deepEqual(found.warnings, []);
		assert.equal(found.entries.find(entry => entry.name === 'review')?.status, 'disabled');
		assert.equal(found.entries.find(entry => entry.name === 'Inspect')?.status, 'disabled');
		assert.equal(found.entries.find(entry => entry.name === 'Inspect')?.pluginId, found.entries.find(entry => entry.name === 'review')?.id);
		assert.equal(found.entries.find(entry => entry.name === 'Build')?.scope, 'project');
		assert.equal(found.entries.find(entry => entry.name === 'Plan')?.description, 'A reusable workflow for this project.');
		assert.equal(found.entries.filter(entry => entry.name === 'review').length, 1);
		assert.equal(await readFile(registry, 'utf8'), original);
	} finally { await rm(f.root, { recursive: true, force: true }); }
});

test('Codex reads portable and compatibility plugins, project overrides, symlinked skills and unknown activation', async () => {
	const f = await fixture();
	try {
		await f.put(join(f.home, 'plugins/cache/team/docs/1/plugin.json'), { name: 'docs', extensions: { 'com.openai': { interface: { displayName: 'Documents' }, skills: './workflows' } } });
		await f.put(join(f.home, 'plugins/cache/team/docs/1/workflows/write/SKILL.md'), skill('Write'));
		await f.put(join(f.home, 'plugins/cache/team/extra/1/.codex-plugin/plugin.json'), { name: 'extra' });
		await f.put(join(f.home, 'config.toml'), '[plugins."docs@team"]\nenabled = true\n[unrelated]\nenabled = false\n');
		await f.put(join(f.project, '.codex/config.toml'), "[plugins.'docs@team']\nenabled = false # project choice\n");
		await f.put(join(f.root, 'shared/SKILL.md'), skill('Shared'));
		await mkdir(join(f.home, 'skills'), { recursive: true });
		await symlink(join(f.root, 'shared'), join(f.home, 'skills/shared'), 'dir');
		await symlink(join(f.home, 'skills'), join(f.home, 'skills/cycle'), 'dir');
		const found = await discoverExternalAgentPlugins({ source: 'codex', dataHome: f.home, projectRoot: f.project }, {});
		assert.deepEqual(found.warnings, []);
		assert.equal(found.entries.find(entry => entry.name === 'Documents')?.status, 'disabled');
		assert.equal(found.entries.find(entry => entry.name === 'Write')?.status, 'disabled');
		assert.equal(found.entries.find(entry => entry.name === 'extra')?.status, 'installed');
		assert.equal(found.entries.filter(entry => entry.name === 'Shared').length, 1);
	} finally { await rm(f.root, { recursive: true, force: true }); }
});

+test('Codex plugin settings decode TOML basic keys and skip malformed sections', () => {
	const settings = codexPluginSettings(String.raw`[plugins."docs\u0040team"]
enabled = true
[plugins."invalid\U00110000"]
enabled = false
[plugins."bad\q"]
enabled = true
[plugins."emoji-\U0001F680"]
enabled = false
[plugins."literal-\\U00000041"]
enabled = true`);
	assert.deepEqual([...settings], [['docs@team', true], ['emoji-🚀', false], ['literal-\\U00000041', true]]);
});

test('missing accounts still discover project skills; malformed metadata warns and memory needs host configuration', async () => {
	const f = await fixture();
	try {
		await f.put(join(f.project, '.agents/skills/project/SKILL.md'), skill('Project only'));
		const query = { source: 'claude' as const, dataHome: f.home, projectRoot: f.project };
		let found = await discoverExternalAgentPlugins(query, {});
		assert.ok(found.entries.some(entry => entry.name === 'Project only'));
		assert.equal(found.entries.find(entry => entry.id === 'cleanslate-musclememory')?.status, 'available');
		await f.put(join(f.home, 'plugins/installed_plugins.json'), '{broken');
		await f.put(join(f.root, 'host.json'), { api_key: 'private-never-return-this' });
		found = await discoverExternalAgentPlugins(query, { CLEANSLATE_MUSCLEMEMORY_CONFIG: join(f.root, 'host.json') });
		assert.equal(found.warnings.length, 1);
		assert.equal(found.entries.find(entry => entry.id === 'cleanslate-musclememory')?.status, 'configured');
		assert.ok(!JSON.stringify(found).includes('private-never-return-this'));
		await assert.rejects(discoverExternalAgentPlugins({ source: 'codex', dataHome: 'relative' }, {}));
	} finally { await rm(f.root, { recursive: true, force: true }); }
});
