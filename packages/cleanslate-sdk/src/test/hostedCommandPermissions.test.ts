/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CleanSlateCommandRuleStore } from '../node/cleanSlateCommandRuleStore.js';
import { CleanSlateHostedAgentRuntime, type HostedAgentRuntime, type IHostedAgentHooks } from '../node/cleanSlateHostedAgentRuntime.js';
import { executeCommandTool, startBackgroundCommandTool } from '../tools/ExecuteCommandTool.js';
import type { CleanSlateEditMode, ICleanSlateHostedAgentRunRequest } from '../protocol/cleanSlateAI.js';

/** A run that stays open, so approvals can be requested as a tool would. */
async function openRun(editMode: CleanSlateEditMode | undefined, options: { project?: boolean; scheduled?: 'default' | 'full' } = {}) {
	const root = await mkdtemp(join(tmpdir(), 'cleanslate-permissions-'));
	const store = new CleanSlateCommandRuleStore(join(root, 'home'));
	let hooks!: IHostedAgentHooks;
	let finish!: () => void;
	const finished = new Promise<void>(resolve => { finish = resolve; });
	const runtime = {
		configureRun: async () => { }, restoreSessionSnapshot() { }, getPendingQuestion() { }, dispose() { },
		getSessionSnapshot: () => ({ version: 1, threadHistory: [] }), async *run() { await finished; }
	} as unknown as HostedAgentRuntime;
	const host = new CleanSlateHostedAgentRuntime((_request, callbacks) => { hooks = callbacks; return runtime; }, () => { }, {
		getRoot: () => options.project === false ? undefined : root,
		read: project => store.read(project),
		save: (project, effect, rules) => { store.save(project, effect, rules); }
	});
	const session = { id: 'task', title: 'Task', savedAt: 1, history: [], workDir: root };
	await host.start({
		session, text: 'Work', configuration: { editMode },
		...(options.scheduled ? { scheduledRun: { permissionMode: options.scheduled } } : {})
	} as unknown as ICleanSlateHostedAgentRunRequest);
	return {
		root, store, hooks,
		pending: () => host.getSnapshot('task')!.live!.approvals ?? [],
		answer: (request: 'approve' | 'reject', rememberRule?: 'allow' | 'block') =>
			host.handleRequest({ originId: 'view', session, request, approvalId: host.getSnapshot('task')!.live!.approvals![0].id, rememberRule }),
		ask: (command: string, onBlocked?: (reason: string) => void) =>
			hooks.approveCommand({ command, cwd: root, toolName: 'execute_command', onBlocked }),
		close: async () => { finish(); await host.whenSettled('task'); host.dispose(); await rm(root, { recursive: true, force: true }); }
	};
}

test('reading runs without a prompt, while risky and unclear commands wait with an explanation', async () => {
	for (const mode of [undefined, 'manual', 'accept-edits', 'auto'] as const) {
		const run = await openRun(mode);
		try {
			assert.equal(await run.ask(process.platform === 'win32' ? 'dir' : 'ls -la'), true);
			assert.equal(run.pending().length, 0);
			for (const command of ['rm -rf build', 'git push --force', 'some-unknown-tool --now', 'echo hi && rm -rf build']) {
				const answer = run.ask(command);
				assert.equal(run.pending().length, 1, `${mode}: ${command}`);
				assert.ok(run.pending()[0].explanation, command);
				run.answer('reject');
				assert.equal(await answer, false);
			}
		} finally { await run.close(); }
	}
});

test('a remembered answer saves the rule the host suggested and settles the next request', async () => {
	const run = await openRun('accept-edits');
	try {
		const first = run.ask('npm test');
		assert.deepEqual(run.pending()[0].suggestedRules, ['npm test']);
		run.answer('approve', 'allow');
		assert.equal(await first, true);
		assert.deepEqual(run.store.read(run.root).allow, ['npm test']);
		assert.equal(await run.ask('npm test'), true);
		assert.equal(run.pending().length, 0);

		const chained = run.ask('npm test && rm -rf build');
		assert.equal(run.pending().length, 1, 'a rule covers only its own part of a chain');
		run.answer('reject', 'block');
		assert.equal(await chained, false);
		assert.deepEqual(run.store.read(run.root), { allow: ['npm test'], block: ['rm -rf build'] });
	} finally { await run.close(); }
});

test('a block rule stops a command in full access and says why', async () => {
	const run = await openRun('full');
	try {
		assert.equal(await run.ask('git push --force'), true);
		run.store.save(run.root, 'block', ['git push']);
		let reason = '';
		assert.equal(await run.ask('git push --force', text => { reason = text; }), false);
		assert.match(reason, /git push/);
		assert.equal(run.pending().length, 0);
	} finally { await run.close(); }
});

test('a chat without a project still asks but offers nothing to save', async () => {
	const run = await openRun('accept-edits', { project: false });
	try {
		const answer = run.ask('npm test');
		assert.deepEqual(run.pending()[0].suggestedRules, []);
		run.answer('approve', 'allow');
		assert.equal(await answer, true);
		assert.deepEqual(run.store.read(run.root), { allow: [], block: [] });
	} finally { await run.close(); }
});

test('edits apply without a prompt except where they would control Git or permissions', async () => {
	const run = await openRun('auto');
	try {
		assert.equal(await run.hooks.approveToolEdit({ description: 'Edit', paths: [join(run.root, 'src/app.ts')] }), true);
		const answer = run.hooks.approveToolEdit({ description: 'Edit', paths: [join(run.root, '.git/hooks/pre-commit')] });
		assert.equal(run.pending().length, 1);
		assert.match(run.pending()[0].explanation ?? '', /Git/);
		run.answer('reject');
		assert.equal(await answer, false);
		// Restoring a history entry names no file.
		const unknown = run.hooks.approveToolEdit({ description: 'Restore history entry 1' });
		assert.equal(run.pending().length, 1);
		run.answer('reject');
		assert.equal(await unknown, false);
	} finally { await run.close(); }
});

test('a scheduled run asks unless its owner chose full access', async () => {
	const asking = await openRun('manual', { scheduled: 'default' });
	const full = await openRun('full', { scheduled: 'full' });
	try {
		const answer = asking.ask('rm -rf build');
		assert.equal(asking.pending().length, 1);
		asking.answer('reject');
		assert.equal(await answer, false);
		assert.equal(await full.ask('rm -rf build'), true);
	} finally { await asking.close(); await full.close(); }
});

test('the agent is told that a blocked command was refused by a rule', async () => {
	for (const tool of [executeCommandTool, startBackgroundCommandTool]) {
		const context = {
			workspaceContextService: { getWorkspace: () => ({ id: 'w', folders: [] }) },
			requestCommandApproval: async (request: { onBlocked?: (reason: string) => void }) => { request.onBlocked?.('A rule blocks this.'); return false; }
		};
		const result = await tool.run({ command: 'git push' }, context as never) as { code?: string; error?: string };
		assert.equal(result.code, 'command_blocked');
		assert.equal(result.error, 'A rule blocks this.');
	}
});
