/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { Emitter } from '../core/event.js';
import { CleanSlateNodeAgentRuntime, createNodeProviderConfiguration } from '../node/cleanSlateNodeAgentRuntime.js';
import { NodeCleanSlateMainService } from '../node/cleanSlateNodeMainService.js';
import { CleanSlateCommandRuleStore } from '../node/cleanSlateCommandRuleStore.js';
import { CleanSlateNodeWorktrees } from '../node/cleanSlateNodeWorktrees.js';
import { CleanSlateAgentCoordinator, formatCleanSlateChildAgentNotification } from '../services/cleanSlateAgentCoordinator.js';
import { spawnIsolatedWorkerTool, waitWorkerTool } from '../tools/SpawnWorkerTool.js';

describe('CleanSlate worktrees', () => {
	let root: string;
	let repo: string;
	let worktrees: CleanSlateNodeWorktrees;
	const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
	const read = (...parts: string[]) => readFileSync(join(...parts), 'utf8').replace(/\r\n/g, '\n');
	const create = async (description = 'Fix login', cwd = repo) => {
		const created = await worktrees.create({ cwd, description });
		assert.ok(created);
		return created.worktree;
	};

	beforeEach(() => {
		root = realpathSync.native(mkdtempSync(join(tmpdir(), 'cleanslate worktrees-')));
		repo = join(root, 'my project');
		mkdirSync(repo);
		git(repo, 'init', '-q', '-b', 'main');
		git(repo, 'config', 'user.name', 'Fixture');
		git(repo, 'config', 'user.email', 'fixture@example.test');
		git(repo, 'config', 'commit.gpgsign', 'false');
		writeFileSync(join(repo, 'shared.txt'), 'original\n');
		writeFileSync(join(repo, '.gitignore'), '*.log\n');
		git(repo, 'add', '.');
		git(repo, 'commit', '-qm', 'Initial');
		worktrees = new CleanSlateNodeWorktrees(join(root, 'home'));
	});
	afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

	test('two worktrees and the main folder keep separate copies of the same file', async () => {
		const [one, two] = await Promise.all([create('Fix login'), create('Fix login')]);
		assert.notEqual(one.path, two.path);
		const current = await worktrees.list(repo);
		for (const created of [one, two]) {
			assert.equal(created.basePath, repo);
			assert.deepEqual(current.find(item => item.branch === created.branch), created);
		}
		assert.notEqual(one.branch, two.branch);
		assert.match(one.branch, /^cleanslate\/fix-login-[0-9a-f]{6}$/);
		assert.equal(git(one.path, 'branch', '--show-current'), one.branch);
		writeFileSync(join(one.path, 'shared.txt'), 'one\n');
		writeFileSync(join(two.path, 'shared.txt'), 'two\n');
		assert.equal(read(one.path, 'shared.txt'), 'one\n');
		assert.equal(read(two.path, 'shared.txt'), 'two\n');
		assert.equal(read(repo, 'shared.txt'), 'original\n');
		assert.equal(git(repo, 'status', '--porcelain'), '');

		const listed = await worktrees.list(one.path);
		assert.equal(listed.length, 2);
		assert.ok(listed.every(item => item.baseBranch === 'main' && item.changedFiles[0] === 'shared.txt'));
	});

	test('folders outside Git are left alone, and an empty repository explains itself', async () => {
		const plain = join(root, 'plain');
		mkdirSync(plain);
		assert.equal(await worktrees.create({ cwd: plain, description: 'x' }), undefined);
		assert.deepEqual(await worktrees.list(plain), []);
		git(plain, 'init', '-q');
		await assert.rejects(worktrees.create({ cwd: plain, description: 'x' }), /no commits yet/);
	});

	test('a project in a subfolder opens at the same subfolder, and uncommitted files are reported', async () => {
		mkdirSync(join(repo, 'packages', 'app'), { recursive: true });
		writeFileSync(join(repo, 'packages', 'app', 'a.txt'), 'a\n');
		git(repo, 'add', '.');
		git(repo, 'commit', '-qm', 'App');
		writeFileSync(join(repo, 'shared.txt'), 'not committed\n');
		const created = await worktrees.create({ cwd: join(repo, 'packages', 'app'), description: 'App' });
		assert.equal(created?.uncommittedBaseFiles, 1);
		assert.equal(created?.worktree.workspacePath, join(created!.worktree.path, 'packages', 'app'));
		assert.equal(read(created!.worktree.path, 'shared.txt'), 'original\n');
	});

	test('an existing branch called cleanslate does not block new worktrees', async () => {
		git(repo, 'branch', 'cleanslate');
		assert.match((await create()).branch, /^cleanslate-fix-login-/);
	});

	test('merge commits the changes, keeps unrelated local edits, and then cleans up', async () => {
		const worktree = await create();
		writeFileSync(join(worktree.path, 'shared.txt'), 'agent\n');
		writeFileSync(join(worktree.path, 'new.txt'), 'new\n');
		writeFileSync(join(repo, 'mine.txt'), 'untracked and mine\n');
		assert.deepEqual(await worktrees.merge(worktree.path), { status: 'merged', branch: worktree.branch, into: 'main' });
		assert.equal(read(repo, 'shared.txt'), 'agent\n');
		assert.equal(read(repo, 'new.txt'), 'new\n');
		assert.equal(read(repo, 'mine.txt'), 'untracked and mine\n');
		assert.equal((await worktrees.merge(worktree.path)).status, 'nothing-to-merge');
		assert.deepEqual(await worktrees.remove(worktree.path), { removed: true });
		assert.equal(existsSync(worktree.path), false);
		assert.equal(git(repo, 'branch', '--list', worktree.branch), '');
		assert.deepEqual(await worktrees.list(repo), []);
	});

	test('conflicts are reported without touching the main folder, and can be resolved in the worktree', async () => {
		// A remembered resolution must not be reused silently.
		git(repo, 'config', 'rerere.enabled', 'true');
		git(repo, 'config', 'rerere.autoupdate', 'true');
		const worktree = await create();
		writeFileSync(join(worktree.path, 'shared.txt'), 'agent\n');
		writeFileSync(join(repo, 'shared.txt'), 'person\n');
		git(repo, 'commit', '-qam', 'Person edit');
		const head = git(repo, 'rev-parse', 'HEAD');
		const expected = { status: 'conflicts', branch: worktree.branch, into: 'main', files: ['shared.txt'] };
		assert.deepEqual(await worktrees.merge(worktree.path), { ...expected, inWorktree: false });
		assert.equal(git(repo, 'rev-parse', 'HEAD'), head);
		assert.equal(git(repo, 'status', '--porcelain'), '');
		assert.equal(read(worktree.path, 'shared.txt'), 'agent\n');

		assert.deepEqual(await worktrees.merge(worktree.path, { keepConflicts: true }), { ...expected, inWorktree: true });
		assert.match(read(worktree.path, 'shared.txt'), /<<<<<<< /);
		assert.deepEqual((await worktrees.list(repo))[0].conflicts, ['shared.txt']);
		// Neither an unresolved file nor one staged with its markers is accepted.
		assert.deepEqual(await worktrees.merge(worktree.path), { ...expected, inWorktree: true });
		git(worktree.path, 'add', 'shared.txt');
		assert.deepEqual(await worktrees.merge(worktree.path), { ...expected, inWorktree: true });
		assert.equal((await worktrees.remove(worktree.path)).removed, false);
		assert.equal(read(repo, 'shared.txt'), 'person\n');

		writeFileSync(join(worktree.path, 'shared.txt'), 'both\n');
		git(worktree.path, 'add', 'shared.txt');
		assert.equal((await worktrees.merge(worktree.path)).status, 'merged');
		assert.equal(read(repo, 'shared.txt'), 'both\n');
	});

	test('a merge that would overwrite local edits is refused and changes nothing', async () => {
		const worktree = await create();
		writeFileSync(join(worktree.path, 'shared.txt'), 'agent\n');
		writeFileSync(join(repo, 'shared.txt'), 'unsaved person edit\n');
		await assert.rejects(worktrees.merge(worktree.path), /would be overwritten/);
		assert.equal(read(repo, 'shared.txt'), 'unsaved person edit\n');
		assert.equal(git(repo, 'status', '--porcelain'), 'M shared.txt');
		assert.equal(read(worktree.path, 'shared.txt'), 'agent\n');
	});

	test('a merge stopped by a hook is not left half done in the main folder', { skip: process.platform === 'win32' }, async () => {
		const worktree = await create();
		writeFileSync(join(worktree.path, 'shared.txt'), 'agent\n');
		git(worktree.path, 'commit', '-qam', 'Agent edit');
		writeFileSync(join(repo, '.git', 'hooks', 'pre-merge-commit'), '#!/bin/sh\necho blocked by hook >&2\nexit 1\n', { mode: 0o755 });
		await assert.rejects(worktrees.merge(worktree.path), /blocked by hook/);
		assert.equal(git(repo, 'status', '--porcelain'), '');
		assert.equal(read(repo, 'shared.txt'), 'original\n');
	});

	test('unsaved files and commits are only deleted after an explicit yes', async () => {
		const worktree = await create();
		writeFileSync(join(worktree.path, 'new.txt'), 'work\n');
		assert.deepEqual(await worktrees.remove(worktree.path), { removed: false, changedFiles: ['new.txt'], unsavedCommits: 0, ignoredFiles: false });
		git(worktree.path, 'add', '.');
		git(worktree.path, 'commit', '-qm', 'Work');
		assert.deepEqual(await worktrees.remove(worktree.path), { removed: false, changedFiles: [], unsavedCommits: 1, ignoredFiles: false });
		assert.equal(read(worktree.path, 'new.txt'), 'work\n');

		git(worktree.path, 'switch', '-q', '--detach');
		writeFileSync(join(worktree.path, 'new.txt'), 'detached\n');
		git(worktree.path, 'commit', '-qam', 'Detached work');
		assert.deepEqual(await worktrees.remove(worktree.path), { removed: false, changedFiles: [], unsavedCommits: 2, ignoredFiles: false });
		assert.deepEqual(await worktrees.remove(worktree.path, { discardUnsaved: true }), { removed: true });
		assert.equal(git(repo, 'branch', '--list', worktree.branch), '');
	});

	test('a branch the user made inside the worktree survives cleanup', async () => {
		const worktree = await create();
		git(worktree.path, 'switch', '-qc', 'keep-me');
		writeFileSync(join(worktree.path, 'shared.txt'), 'kept\n');
		git(worktree.path, 'commit', '-qam', 'Kept');
		assert.deepEqual(await worktrees.remove(worktree.path), { removed: true });
		assert.equal(git(repo, 'show', 'keep-me:shared.txt'), 'kept');
	});

	test('worktrees CleanSlate did not create are never listed, merged or removed', async () => {
		const own = join(root, 'own');
		git(repo, 'worktree', 'add', '-qb', 'own', own);
		assert.deepEqual(await worktrees.list(repo), []);
		for (const target of [own, repo]) {
			await assert.rejects(worktrees.merge(target), /not a worktree created by CleanSlate/);
			await assert.rejects(worktrees.remove(target, { discardUnsaved: true }), /not a worktree created by CleanSlate/);
		}
		assert.ok(existsSync(own));
	});

	test('a finished agent leaves its work, and an untouched worktree is cleaned up', async () => {
		const busy = async (description: string) => (await worktrees.create({ cwd: repo, description, busy: true }))!.worktree;
		const [untouched, edited, ignored] = [await busy('Nothing'), await busy('Edits'), await busy('Log only')];
		await assert.rejects(worktrees.remove(edited.path, { discardUnsaved: true }), /still working/);
		await assert.rejects(worktrees.merge(edited.path), /still working/);
		writeFileSync(join(edited.path, 'shared.txt'), 'agent\n');
		writeFileSync(join(ignored.path, 'result.log'), 'agent output\n');
		assert.equal(await worktrees.finish(untouched.path), undefined);
		assert.equal(existsSync(untouched.path), false);
		assert.deepEqual((await worktrees.finish(edited.path))?.changedFiles, ['shared.txt']);
		assert.ok(await worktrees.finish(ignored.path));
		assert.ok(existsSync(join(ignored.path, 'result.log')));
		assert.deepEqual(await worktrees.remove(ignored.path), { removed: false, changedFiles: [], unsavedCommits: 0, ignoredFiles: true });
		assert.ok(existsSync(join(ignored.path, 'result.log')));
		assert.deepEqual(await worktrees.remove(ignored.path, { discardUnsaved: true }), { removed: true });
	});

	test('another process leaves a worktree alone while its agent runs', async () => {
		const { worktree } = (await worktrees.create({ cwd: repo, description: 'Busy', busy: true }))!;
		const other = new CleanSlateNodeWorktrees(join(root, 'home'));
		assert.equal((await other.list(repo))[0].busy, true);
		await assert.rejects(other.merge(worktree.path), /still working/);
		await assert.rejects(other.remove(worktree.path, { discardUnsaved: true }), /still working/);
		// A process that crashed does not hold its worktree forever.
		const ended = spawnSync(process.execPath, ['-e', '']).pid;
		writeFileSync(join(git(worktree.path, 'rev-parse', '--absolute-git-dir'), 'cleanslate-agent.pid'), String(ended));
		assert.equal((await other.list(repo))[0].busy, false);
		assert.deepEqual(await other.remove(worktree.path), { removed: true });
	});

	test('a worktree stays while another one still merges into it', async () => {
		const parent = await create('Parent');
		const child = await create('Child', parent.path);
		writeFileSync(join(child.path, 'shared.txt'), 'child\n');
		assert.ok(await worktrees.finish(parent.path));
		await assert.rejects(worktrees.remove(parent.path, { discardUnsaved: true }), /Another worktree started from this one/);
		assert.equal((await worktrees.merge(child.path)).status, 'merged');
		assert.equal(read(parent.path, 'shared.txt'), 'child\n');
		assert.deepEqual(await worktrees.remove(child.path), { removed: true });
		assert.deepEqual(await worktrees.remove(parent.path, { discardUnsaved: true }), { removed: true });
	});

	test('saved command rules of a project also apply in its worktrees', async () => {
		const home = join(root, 'home');
		const nested = new CleanSlateNodeWorktrees(join(home, 'worktrees'));
		mkdirSync(join(repo, 'app'));
		writeFileSync(join(repo, 'app', 'file.txt'), 'x\n');
		git(repo, 'add', '.');
		git(repo, 'commit', '-qm', 'App');
		const store = new CleanSlateCommandRuleStore(home);
		store.save(repo, 'block', ['npm publish']);
		store.save(join(repo, 'app'), 'block', ['make deploy']);
		const { worktree } = (await nested.create({ cwd: repo, description: 'One' }))!;
		const child = (await nested.create({ cwd: join(worktree.path, 'app'), description: 'Two' }))!.worktree;
		assert.deepEqual(store.read(worktree.path).block, ['npm publish']);
		assert.deepEqual(store.read(child.workspacePath).block, ['make deploy']);
		store.save(worktree.path, 'allow', ['npm test']);
		assert.deepEqual(store.read(repo).allow, ['npm test']);

		// A project elsewhere cannot borrow rules by pretending to be a worktree.
		const fake = join(root, 'fake');
		mkdirSync(fake);
		writeFileSync(join(fake, '.git'), readFileSync(join(worktree.path, '.git'), 'utf8'));
		assert.deepEqual(store.read(fake), { allow: [], block: [] });
	});

	test('a failed creation leaves no worktree or branch behind', async () => {
		const write = fs.promises.writeFile;
		fs.promises.writeFile = async () => { throw new Error('disk full'); };
		try { await assert.rejects(create('Broken'), /disk full/); } finally { fs.promises.writeFile = write; }
		assert.equal(git(repo, 'branch', '--list', 'cleanslate/*'), '');
		assert.equal(git(repo, 'worktree', 'list').split('\n').length, 1);
	});

	test('the worker tool runs isolated workers in their folder and reports what they changed', async () => {
		const folders: string[] = [];
		const coordinator = new CleanSlateAgentCoordinator(async (request, context) => {
			const folder = context.worktree?.workspacePath ?? repo;
			folders.push(folder);
			if (request.prompt !== 'read') { writeFileSync(join(folder, 'shared.txt'), request.prompt); }
			return 'done';
		}, { worktrees: { host: worktrees, cwd: () => repo } });
		const context = { agentCoordinator: coordinator, sessionId: 'parent' } as any;
		const run = async (prompt: string) => {
			const spawned = await spawnIsolatedWorkerTool.run({ description: `Write ${prompt}`, prompt, isolation: 'worktree' }, context);
			return { spawned, waited: await waitWorkerTool.run({ agent_id: spawned.agentId }, context) };
		};
		const results = await Promise.all([run('one'), run('two')]);
		assert.equal(new Set(folders).size, 2);
		assert.equal(read(repo, 'shared.txt'), 'original\n');
		for (const { spawned, waited } of results) {
			assert.match(spawned.message, /worktree branch cleanslate\/write-/);
			assert.deepEqual(waited.worktree.changedFiles, ['shared.txt']);
			assert.equal(waited.worktree.branch, spawned.worktree.branch);
		}
		assert.match(formatCleanSlateChildAgentNotification(coordinator.listAgents()[0]), /"changedFiles":\["shared.txt"\]/);
		assert.equal((await run('read')).waited.worktree.removed, true);
		await assert.rejects(spawnIsolatedWorkerTool.run({ description: 'Typo', prompt: 'x', isolation: 'work-tree' }, context), /Unsupported child agent isolation/);
		const crowded = { ...coordinator.listAgents()[0], worktree: { ...coordinator.listAgents()[0].worktree!, changedFiles: Array.from({ length: 60 }, (_, index) => `${'long/'.repeat(80)}${index}`) } };
		const envelope = formatCleanSlateChildAgentNotification(crowded).replace(/<\/?child_agent_notification>/g, '');
		assert.equal(JSON.parse(envelope).worktree.changedFileCount, 60);

		const plain = join(root, 'plain');
		mkdirSync(plain);
		let isolated: unknown = 'unset';
		const shared = new CleanSlateAgentCoordinator(async (_request, child) => { isolated = child.worktree; return 'done'; }, { worktrees: { host: worktrees, cwd: () => plain } });
		const fallback = await spawnIsolatedWorkerTool.run({ description: 'Plain', prompt: 'x', isolation: 'worktree' }, { agentCoordinator: shared, sessionId: 'parent' } as any);
		assert.equal(fallback.success, true);
		assert.match(fallback.note, /not a Git repository/);
		assert.equal(isolated, undefined);
	});

	test('cancelling a worker keeps the work it already did', async () => {
		let started!: () => void;
		const running = new Promise<void>(resolve => { started = resolve; });
		const coordinator = new CleanSlateAgentCoordinator(async (_request, context) => {
			writeFileSync(join(context.worktree!.path, 'shared.txt'), 'partial\n');
			started();
			await new Promise((_resolve, reject) => context.signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true }));
			return '';
		}, { worktrees: { host: worktrees, cwd: () => repo } });
		const agent = await coordinator.spawnAgent({ description: 'Partial', prompt: 'x', isolation: 'worktree' });
		await running;
		coordinator.cancelAgent(agent.id);
		await coordinator.waitForAgent(agent.id);
		assert.equal(coordinator.getAgent(agent.id)?.status, 'cancelled');
		assert.deepEqual(coordinator.getAgent(agent.id)?.worktree?.changedFiles, ['shared.txt']);
		assert.equal(read(agent.worktree!.path, 'shared.txt'), 'partial\n');
	});

	test('a real worker runtime edits its worktree and cannot write to the main folder', { timeout: 60_000 }, async () => {
		const configuration = createNodeProviderConfiguration({ provider: 'openai', model: 'gpt-4o', apiKey: 'test' });
		const mainService = new NodeCleanSlateMainService(repo);
		const turns = new Map<string, number>();
		let childId = '';
		let childPrompt = '';
		const roots: (string | undefined)[] = [];
		const commandRoots: (string | undefined)[] = [];
		(mainService as any).openAICompatibleChatStream = (options: any) => {
			const emitter = new Emitter<any>();
			const id = options.options?.sessionId as string;
			const turn = (turns.get(id) ?? 0) + 1;
			turns.set(id, turn);
			const call = (toolName: string, input: unknown) => ({ type: 'tool_call', call: { id: `${id}-${turn}`, toolName, input } });
			const text = (content: string) => ({ type: 'text', content, phase: 'final_answer' });
			if (id === childId) { childPrompt = JSON.stringify(options); }
			const reply = id === childId
				? turn === 1 ? call('write_file', { path: join(repo, 'outside.txt'), content: 'wrong folder\n' })
					: turn === 2 ? call('write_file', { path: 'inside.txt', content: 'from worker\n' })
						: turn === 3 ? call('execute_command', { command: 'npm test', reason: 'Check', intent: 'verification', writesToWorkspace: false }) : text('Worker done.')
				: turn === 1 ? call('spawn_worker', { description: 'Add file', prompt: 'Add inside.txt', isolation: 'worktree' })
					: turn === 2 ? call('wait_worker', { agent_id: childId }) : text('Parent done.');
			setTimeout(() => { emitter.fire(`data: ${JSON.stringify(reply)}\n\n`); emitter.fire(null); }, 0);
			return emitter.event;
		};
		const runtime = new CleanSlateNodeAgentRuntime({
			rootPath: repo, sessionId: 'parent', mainService, configuration, worktrees, workspaceStorageHome: join(root, 'storage'),
			approveTool: request => { if (request.toolName === 'write_file') { roots.push(request.rootPath); } return true; },
			approveCommand: async request => { commandRoots.push(request.rootPath); return false; },
			onAgentEvent: event => { if (event.eventType === 'created') { childId = event.agent.id; } }
		});
		try {
			for await (const _part of runtime.run('Add a file with a separate worker.')) { /* drain */ }
			const [agent] = runtime.listChildAgents();
			assert.equal(agent.status, 'completed', agent.error);
			assert.deepEqual(agent.worktree?.changedFiles, ['inside.txt']);
			assert.equal(read(agent.worktree!.path, 'inside.txt'), 'from worker\n');
			assert.equal(git(repo, 'status', '--porcelain'), '');
			assert.ok(roots.length && roots.every(folder => folder === agent.worktree!.workspacePath));
			assert.deepEqual(commandRoots, [agent.worktree!.workspacePath]);
			assert.match(childPrompt, /You work in your own Git worktree/);
		} finally { runtime.dispose(); }
	});
});
