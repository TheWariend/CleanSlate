/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { CleanSlateNodeWorktrees } from '@cleanslate/sdk/node';
import { parseArguments } from '../argv.js';
import { CliWorktrees } from '../worktrees.js';

describe('CLI worktrees', () => {
	let root: string;
	let repo: string;
	let host: CleanSlateNodeWorktrees;
	let commands: CliWorktrees;
	const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
	const add = async (description: string, text?: string) => {
		const { worktree } = (await host.create({ cwd: repo, description }))!;
		if (text) { writeFileSync(join(worktree.path, 'shared.txt'), text); }
		return worktree;
	};

	beforeEach(() => {
		root = realpathSync.native(mkdtempSync(join(tmpdir(), 'cleanslate-cli-worktrees-')));
		repo = join(root, 'project');
		mkdirSync(repo);
		git(repo, 'init', '-q', '-b', 'main');
		git(repo, 'config', 'user.name', 'Fixture');
		git(repo, 'config', 'user.email', 'fixture@example.test');
		git(repo, 'config', 'commit.gpgsign', 'false');
		writeFileSync(join(repo, 'shared.txt'), 'original\n');
		git(repo, 'add', '.');
		git(repo, 'commit', '-qm', 'Initial');
		host = new CleanSlateNodeWorktrees(join(root, 'home'));
		commands = new CliWorktrees(host, repo);
	});
	afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

	test('lists branches, reviews committed and new files, then merges and cleans up', async () => {
		assert.match((await commands.run('')).text!, /No agent worktrees/);
		const worktree = await add('Fix login', 'agent\n');
		git(worktree.path, 'commit', '-qam', 'Agent edit');
		writeFileSync(join(worktree.path, 'new.txt'), 'new\n');
		await assert.rejects(commands.run('merge 1'), /Choose a number/);
		const list = (await commands.run('')).text!;
		assert.match(list, /1\. Fix login/);
		assert.ok(list.includes(worktree.branch) && list.includes(worktree.path));
		assert.match(list, /1 changed file · 1 commit to merge/);
		assert.deepEqual((await commands.run('review 1')).review?.files.map(file => file.path), ['shared.txt', 'new.txt']);
		assert.match((await commands.run('merge 1')).text!, /Merged .* into main\. Its worktree was removed\./);
		assert.equal(readFileSync(join(repo, 'new.txt'), 'utf8').trim(), 'new');
		assert.equal(readFileSync(join(repo, 'shared.txt'), 'utf8').trim(), 'agent');
		assert.equal(existsSync(worktree.path), false);
	});

	test('discard needs --force for unsaved work and never moves on to another worktree', async () => {
		const first = await add('First', 'first\n');
		const second = await add('Second', 'second\n');
		await commands.run('');
		assert.match((await commands.run('discard 1')).text!, /Nothing was deleted[\s\S]*1 uncommitted file[\s\S]*--force/);
		assert.ok(existsSync(first.path));
		assert.match((await commands.run('discard 1 --force')).text!, /Removed/);
		await assert.rejects(commands.run('discard 1 --force'), /no longer exists/);
		assert.ok(existsSync(second.path));
		await assert.rejects(commands.run('merge 2 --force'), /Use \/worktrees/);
	});

	test('shows conflicting files and protects the session\'s own worktree', async () => {
		const worktree = await add('Conflict', 'agent\n');
		writeFileSync(join(repo, 'shared.txt'), 'person\n');
		git(repo, 'commit', '-qam', 'Person');
		await commands.run('');
		assert.match((await commands.run('merge 1')).text!, /conflicts with main in:\n {2}shared\.txt\nNothing was merged/);
		assert.match((await commands.run('resolve 1')).text!, /run git add on those files/);
		assert.match((await commands.run('')).text!, /Conflicts to fix: shared\.txt/);
		const inside = new CliWorktrees(host, worktree.workspacePath);
		assert.match((await inside.run('')).text!, /\(this session\)/);
		await assert.rejects(inside.run('discard 1 --force'), /running in that worktree/);
	});

	test('--worktree starts a new session only', () => {
		assert.equal(parseArguments(['--worktree', 'Fix it'], {}).worktree, true);
		assert.throws(() => parseArguments(['--worktree', '--resume'], {}), /starts a new session/);
	});
});
