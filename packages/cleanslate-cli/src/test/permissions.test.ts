/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CleanSlateCommandRuleStore } from '@cleanslate/sdk/node';
import { CliPermissionPolicy, runRulesCommand } from '../permissions.js';
import { commandApprovalOptions, editsProtectedPath, restoresUnknownFile } from '../tui.js';

function withRules(run: (store: CleanSlateCommandRuleStore, root: string) => void): void {
	const root = mkdtempSync(join(tmpdir(), 'cleanslate-cli-rules-'));
	try { run(new CleanSlateCommandRuleStore(join(root, 'state')), root); } finally { rmSync(root, { recursive: true, force: true }); }
}

test('read-only mode blocks mutations while retaining discovery', () => {
	const policy = new CliPermissionPolicy('read-only');
	assert.equal(policy.allowsTool({ toolName: 'read_file', category: 'discovery' }), true);
	assert.equal(policy.allowsTool({ toolName: 'browser_snapshot', category: 'browser' }), true);
	assert.equal(policy.allowsTool({ toolName: 'apply_edit', category: 'edit' }), false);
	assert.equal(policy.allowsTool({ toolName: 'execute_command', category: 'execution' }), false);
	assert.equal(policy.allowsTool({ toolName: 'mcp_call_tool', category: 'system' }), false);
});

test('full mode permits tools and commands without an interactive prompt', () => {
	const policy = new CliPermissionPolicy('full');
	assert.equal(policy.allowsTool({ toolName: 'apply_edit', category: 'edit' }), true);
	withRules((store, root) => assert.equal(new CliPermissionPolicy('full', store).decideCommand({ command: 'rm -rf build' }, root).action, 'allow'));
	assert.equal(policy.requiresToolApproval({ category: 'edit' }), false);
});

test('default mode asks before mutations but not reads', () => {
	const policy = new CliPermissionPolicy('default');
	assert.equal(policy.requiresToolApproval({ category: 'edit' }), true);
	assert.equal(policy.requiresToolApproval({ category: 'creation' }), true);
	assert.equal(policy.requiresToolApproval({ category: 'discovery' }), false);
});

test('commands ask by risk, and auto mode adds everyday project work', () => withRules((store, root) => {
	const policy = new CliPermissionPolicy('default', store);
	const action = (command: string, auto = false) => policy.decideCommand({ command, cwd: root, toolName: 'execute_command' }, root, auto).action;
	assert.equal(action(process.platform === 'win32' ? 'dir' : 'git status'), 'allow');
	assert.equal(action('npm test'), 'ask');
	assert.equal(action('npm test', true), 'allow');
	assert.equal(action('unknown-tool', true), 'ask');
	assert.equal(action('rm -rf build', true), 'ask');
	assert.match(policy.decideCommand({ command: 'rm -rf build', cwd: root }, root).reason, /Deletes files/);
}));

test('a worker in its own worktree may only treat that folder as its project', () => withRules((store, root) => {
	const project = join(root, 'project');
	const worktree = join(root, 'worktree');
	store.save(project, 'block', ['npm publish']);
	const action = (command: string) => new CliPermissionPolicy('default', store)
		.decideCommand({ command, cwd: worktree, rootPath: worktree, toolName: 'execute_command' }, project, true).action;
	assert.equal(action('npm test'), 'allow');
	assert.equal(action(`mkdir '${join(worktree, 'src')}'`), 'allow');
	assert.equal(action(`mkdir '${join(project, 'src')}'`), 'ask');
	assert.equal(action('npm publish'), 'block');
}));

test('/rules saves, lists and removes rules that commands then follow', () => withRules((store, root) => {
	const decide = (command: string, mode: 'default' | 'full' = 'default') => new CliPermissionPolicy(mode, store).decideCommand({ command, cwd: root }, root).action;
	assert.match(runRulesCommand('', root, store), /No command rules/);
	runRulesCommand(' allow npm test', root, store);
	runRulesCommand('block git push', root, store);
	assert.equal(runRulesCommand('', root, store), 'allow  npm test\nblock  git push');
	assert.equal(decide('npm test'), 'allow');
	assert.equal(decide('git push origin main', 'full'), 'block');
	assert.match(runRulesCommand('remove npm   test', root, store), /Removed rule/);
	assert.equal(decide('npm test'), 'ask');
	assert.match(runRulesCommand('remove npm test', root, store), /No rule matches/);
	assert.match(runRulesCommand('allow', root, store), /Use \/rules/);
	assert.throws(() => runRulesCommand('allow npm test && rm a', root, store), /one plain command/);
	writeFileSync(store.filePath, '{');
	assert.throws(() => runRulesCommand('', root, store), /could not be read/);
	assert.equal(decide('unknown-tool', 'full'), 'ask');
}));

test('project answers are offered only when a rule can describe the command', () => {
	assert.deepEqual(commandApprovalOptions({ command: 'npm test', suggestedRules: ['npm test'] }).map(option => option.key), ['y', 'a', 'p', 'n', 'b']);
	assert.deepEqual(commandApprovalOptions({ command: 'echo $(x)', suggestedRules: [] }).map(option => option.key), ['y', 'a', 'n']);
});

test('auto mode still asks before edits that control Git or permissions', () => {
	assert.equal(editsProtectedPath({ file_path: '/app/.git/config', content: 'x' }), true);
	assert.equal(editsProtectedPath({ files: [{ file_path: '/app/a.ts' }, { path: '/app/.git/hooks/pre-commit' }] }), true);
	assert.equal(editsProtectedPath({ file_path: '/app/a.ts', content: '/app/.git/config' }), false);
	assert.equal(restoresUnknownFile({ historyEntryId: '1' }), true);
	assert.equal(restoresUnknownFile({ historyEntryId: '1', path: '/app/a.ts' }), false);
});
