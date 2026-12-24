/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { execFile } from 'child_process';
import { createHash, randomBytes } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type {
	CleanSlateWorktreeMergeResult,
	CleanSlateWorktreeRemoveResult,
	ICleanSlateCreateWorktreeResult,
	ICleanSlateWorktree,
	ICleanSlateWorktreeHost
} from '../services/cleanSlateWorktreeTypes.js';

/** Kept in the worktree's private Git directory, so Git deletes it together with the worktree. */
const RECORD_FILE = 'cleanslate.json';
/** Holds the id of the process whose agent works in the worktree, so other CleanSlate processes leave it alone. */
const OWNER_FILE = 'cleanslate-agent.pid';

interface IWorktreeRecord {
	version: 1;
	branch: string;
	description: string;
	basePath: string;
	baseCommit: string;
	/** Project folder relative to the top of the repository. */
	prefix: string;
	createdAt: number;
}

interface IGitResult {
	code: number;
	stdout: string;
	stderr: string;
}

interface IWorktreeStatus {
	changedFiles: string[];
	conflicts: string[];
	ignored: boolean;
	merging: boolean;
}

export function getCleanSlateWorktreesHome(env: NodeJS.ProcessEnv = process.env): string {
	const home = env['CLEANSLATE_HOME']?.trim();
	return path.join(home ? path.resolve(home) : path.join(os.homedir(), '.cleanslate'), 'worktrees');
}

/**
 * The project folder a CleanSlate worktree was made from, or undefined for any other folder.
 * Only folders below CleanSlate's own worktree home count, so a downloaded project cannot claim to be one.
 */
export function findCleanSlateWorktreeProject(folder: string, home: string = getCleanSlateWorktreesHome()): string | undefined {
	const real = (target: string) => { try { return fs.realpathSync.native(target); } catch { return path.resolve(target); } };
	const realHome = real(home);
	let current = real(folder);
	let project: string | undefined;
	// A worktree can be based on another one.
	for (let depth = 0; depth < 20; depth++) {
		const [repository, name] = path.relative(realHome, current).split(path.sep);
		if (!name || repository === '..' || path.isAbsolute(repository)) { break; }
		const root = path.join(realHome, repository, name);
		try {
			const gitDir = /^gitdir: (.+)$/m.exec(fs.readFileSync(path.join(root, '.git'), 'utf8'))![1].trim();
			const record = JSON.parse(fs.readFileSync(path.join(path.resolve(root, gitDir), RECORD_FILE), 'utf8')) as IWorktreeRecord;
			current = real(path.join(record.basePath, path.relative(root, current)));
			project = current;
		} catch { break; }
	}
	return project;
}

/**
 * Creates, merges and removes the Git worktrees agents work in.
 *
 * The base folder only changes when a merge is known to succeed: the merge is
 * tried inside the worktree first, so conflicts never reach the user's checkout.
 */
export class CleanSlateNodeWorktrees implements ICleanSlateWorktreeHost {
	private readonly operations = new Map<string, Promise<unknown>>();

	constructor(private readonly home: string = getCleanSlateWorktreesHome()) { }

	async create(options: { cwd: string; description: string; busy?: boolean }): Promise<ICleanSlateCreateWorktreeResult | undefined> {
		const inside = await this.git(options.cwd, ['rev-parse', '--is-inside-work-tree'], true);
		if (inside.code !== 0) {
			if (/not a git repository/i.test(inside.stderr)) { return undefined; }
			throw new Error(inside.stderr.trim() || 'Could not read the Git repository.');
		}
		if (inside.stdout.trim() !== 'true') { return undefined; }
		const basePath = await this.line(options.cwd, ['rev-parse', '--show-toplevel']);
		const prefix = await this.line(options.cwd, ['rev-parse', '--show-prefix']);
		const head = await this.git(basePath, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], true);
		if (head.code !== 0) {
			throw new Error('This repository has no commits yet. Make a first commit before using a worktree.');
		}
		const baseCommit = head.stdout.trim();
		const description = options.description.trim() || 'Agent';
		const slug = description.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-+|-+$/g, '') || 'agent';
		const name = `${slug}-${randomBytes(3).toString('hex')}`;
		// Git cannot hold both a branch called "cleanslate" and one below it.
		const namespaceTaken = (await this.git(basePath, ['show-ref', '--verify', '--quiet', 'refs/heads/cleanslate'], true)).code === 0;
		const branch = `cleanslate${namespaceTaken ? '-' : '/'}${name}`;
		const commonDir = await this.commonDir(basePath);
		const repositoryName = path.basename(path.basename(commonDir) === '.git' ? path.dirname(commonDir) : commonDir).replace(/[^\w.-]+/g, '-');
		const repositoryId = createHash('sha256').update(commonDir).digest('hex').slice(0, 8);
		const parent = path.join(this.home, `${repositoryName}-${repositoryId}`);
		const target = path.join(parent, name);
		await fs.promises.mkdir(parent, { recursive: true });
		await this.git(basePath, ['worktree', 'add', '--no-track', '-b', branch, target, baseCommit]);

		const record: IWorktreeRecord = { version: 1, branch, description, basePath, baseCommit, prefix, createdAt: Date.now() };
		let worktreePath: string;
		try {
			worktreePath = await this.line(target, ['rev-parse', '--show-toplevel']);
			const gitDir = await this.line(target, ['rev-parse', '--absolute-git-dir']);
			if (options.busy) { await fs.promises.writeFile(path.join(gitDir, OWNER_FILE), String(process.pid)); }
			await fs.promises.writeFile(path.join(gitDir, RECORD_FILE), JSON.stringify(record));
		} catch (error) {
			// Without its record nothing could list or remove this new, still unused worktree.
			await this.git(basePath, ['worktree', 'remove', '--force', target], true);
			await this.git(basePath, ['update-ref', '-d', `refs/heads/${branch}`, baseCommit], true);
			throw error;
		}
		return {
			worktree: await this.describe(worktreePath, record),
			uncommittedBaseFiles: (await this.status(basePath)).changedFiles.length
		};
	}

	async list(cwd: string): Promise<ICleanSlateWorktree[]> {
		const inside = await this.git(cwd, ['rev-parse', '--git-common-dir'], true);
		if (inside.code !== 0) {
			if (/not a git repository/i.test(inside.stderr)) { return []; }
			throw new Error(inside.stderr.trim() || 'Could not read the Git repository.');
		}
		const directory = path.join(await this.commonDir(cwd), 'worktrees');
		const entries = await fs.promises.readdir(directory).catch(() => [] as string[]);
		const worktrees = await Promise.all(entries.map(async entry => {
			const record = await this.readRecord(path.join(directory, entry));
			const gitFile = record && await fs.promises.readFile(path.join(directory, entry, 'gitdir'), 'utf8').catch(() => undefined);
			if (!record || !gitFile) { return undefined; }
			const worktreePath = path.dirname(path.resolve(directory, entry, gitFile.trim()));
			// The folder may have been deleted by hand; Git prunes its entry later.
			return fs.existsSync(worktreePath) ? this.describe(worktreePath, record) : undefined;
		}));
		return worktrees
			.filter((worktree): worktree is ICleanSlateWorktree => !!worktree)
			.sort((left, right) => left.createdAt - right.createdAt);
	}

	async finish(worktreePath: string): Promise<ICleanSlateWorktree | undefined> {
		const { root, record } = await this.open(worktreePath);
		await fs.promises.rm(await this.ownerFile(root), { force: true });
		return this.exclusive(record.basePath, async () => {
			const [status, head] = await Promise.all([this.status(root), this.line(root, ['rev-parse', 'HEAD'])]);
			const untouched = head === record.baseCommit && !status.changedFiles.length && !status.ignored && !status.merging
				&& (await this.currentBranch(root)) === record.branch && !(await this.isBase(root));
			if (untouched && (await this.removeWorktree(root, record, false)).removed) { return undefined; }
			return this.describe(root, record);
		});
	}

	async merge(worktreePath: string, options: { keepConflicts?: boolean; message?: string } = {}): Promise<CleanSlateWorktreeMergeResult> {
		const { root, record } = await this.open(worktreePath);
		await this.assertIdle(root);
		return this.exclusive(record.basePath, async () => {
			const base = record.basePath;
			const into = await this.currentBranch(base).catch(() => { throw new Error(`The original folder is no longer available: ${base}`); });
			if (!into) { throw new Error(`Switch ${base} to a branch before merging.`); }
			const branch = await this.currentBranch(root);
			if (!branch) { throw new Error('This worktree is not on a branch. Switch it to a branch before merging.'); }
			const baseStatus = await this.status(base);
			if (baseStatus.merging || baseStatus.conflicts.length) {
				throw new Error(`Finish or abort the merge already in progress in ${base} first.`);
			}

			// Unresolved files stay unresolved until a person or agent stages them.
			const status = await this.status(root);
			if (status.conflicts.length) {
				return { status: 'conflicts', branch, into, files: status.conflicts, inWorktree: true };
			}
			if (status.changedFiles.length || status.merging) {
				await this.git(root, ['add', '--all']);
				const leftover = status.merging ? await this.conflictMarkers(root) : [];
				if (leftover.length) {
					return { status: 'conflicts', branch, into, files: leftover, inWorktree: true };
				}
				await this.git(root, status.merging ? ['commit', '--no-edit'] : ['commit', '-m', options.message?.trim() || record.description]);
			}

			const baseHead = await this.line(base, ['rev-parse', 'HEAD']);
			if ((await this.git(base, ['merge-base', '--is-ancestor', branch, baseHead], true)).code === 0) {
				return { status: 'nothing-to-merge', branch, into };
			}
			// Try the merge in the worktree, which is clean now and safe to reset.
			const trial = await this.git(root, ['merge', '--no-ff', '--no-commit', baseHead], true);
			const trialStatus = await this.status(root);
			const conflicted = trialStatus.conflicts.length > 0;
			if (trialStatus.merging && !(conflicted && options.keepConflicts)) { await this.git(root, ['merge', '--abort']); }
			if (conflicted) {
				return { status: 'conflicts', branch, into, files: trialStatus.conflicts, inWorktree: !!options.keepConflicts };
			}
			if (trial.code !== 0) { throw new Error(this.message(trial)); }

			if (await this.currentBranch(base) !== into) { throw new Error('The branch in the original folder changed. Try again.'); }
			const merged = await this.git(base, ['merge', '--no-ff', '-m', `Merge ${branch}`, branch], true);
			if (merged.code !== 0) {
				// Git refuses before starting when local edits are in the way. A hook can
				// also stop it halfway, and then this merge must not be left behind.
				const after = await this.status(base);
				if (after.merging) { await this.git(base, ['merge', '--abort']); }
				if (after.conflicts.length) { return { status: 'conflicts', branch, into, files: after.conflicts, inWorktree: false }; }
				throw new Error(this.message(merged));
			}
			return { status: 'merged', branch, into };
		});
	}

	async remove(worktreePath: string, options: { discardUnsaved?: boolean } = {}): Promise<CleanSlateWorktreeRemoveResult> {
		const { root, record } = await this.open(worktreePath);
		await this.assertIdle(root);
		return this.exclusive(record.basePath, () => this.removeWorktree(root, record, !!options.discardUnsaved));
	}

	private async removeWorktree(root: string, record: IWorktreeRecord, discardUnsaved: boolean): Promise<CleanSlateWorktreeRemoveResult> {
		if (await this.isBase(root)) {
			throw new Error('Another worktree started from this one. Merge or discard that one first.');
		}
		// Only the branch made for this worktree is deleted. Any other branch checked out here is kept.
		const ref = `refs/heads/${record.branch}`;
		const created = await this.git(root, ['rev-parse', '--verify', '--quiet', ref], true);
		const branchCommit = created.code === 0 ? created.stdout.trim() : undefined;
		const detached = !(await this.currentBranch(root));
		const tips = [...(branchCommit ? [branchCommit] : []), ...(detached ? [await this.line(root, ['rev-parse', 'HEAD'])] : [])];
		const unsavedCommits = tips.length
			? Number(await this.line(root, ['rev-list', '--count', ...tips, '--not', `--exclude=${record.branch}`, '--branches', '--remotes', '--tags']))
			: 0;
		const status = await this.status(root);
		// Git itself would delete ignored files, such as local settings, without a word.
		if (!discardUnsaved && (status.changedFiles.length || status.ignored || status.merging || unsavedCommits)) {
			return { removed: false, changedFiles: status.changedFiles, unsavedCommits, ignoredFiles: status.ignored };
		}
		const cwd = await this.commonDir(root);
		// Without --force Git checks for new changes once more before deleting.
		await this.git(cwd, ['worktree', 'remove', ...(discardUnsaved ? ['--force'] : []), root]);
		if (branchCommit) { await this.git(cwd, ['update-ref', '-d', ref, branchCommit]); }
		return { removed: true };
	}

	/** Whether another worktree merges into this one. */
	private async isBase(root: string): Promise<boolean> {
		return (await this.list(root)).some(worktree => this.key(worktree.basePath) === this.key(root));
	}

	private async describe(root: string, record: IWorktreeRecord): Promise<ICleanSlateWorktree> {
		const [status, branch, baseBranch, baseHead] = await Promise.all([
			this.status(root),
			this.currentBranch(root),
			this.currentBranch(record.basePath).catch(() => undefined),
			this.line(record.basePath, ['rev-parse', 'HEAD']).catch(() => record.baseCommit)
		]);
		const workspacePath = path.join(root, record.prefix);
		// Git prints forward slashes on Windows. Callers always get native paths.
		const nativeRoot = path.resolve(root);
		return {
			path: nativeRoot,
			workspacePath: fs.existsSync(workspacePath) ? path.resolve(workspacePath) : nativeRoot,
			branch: branch ?? 'Detached HEAD',
			description: record.description,
			basePath: path.resolve(record.basePath),
			baseBranch,
			createdAt: record.createdAt,
			changedFiles: status.changedFiles,
			unmergedCommits: Number(await this.line(root, ['rev-list', '--count', 'HEAD', '--not', baseHead])),
			mergeBase: await this.line(root, ['merge-base', 'HEAD', baseHead]).catch(() => record.baseCommit),
			conflicts: status.conflicts,
			busy: await this.isBusy(root)
		};
	}

	private async open(worktreePath: string): Promise<{ root: string; record: IWorktreeRecord }> {
		const root = await this.line(worktreePath, ['rev-parse', '--show-toplevel']);
		const record = await this.readRecord(await this.line(root, ['rev-parse', '--absolute-git-dir']));
		if (!record) { throw new Error('This folder is not a worktree created by CleanSlate.'); }
		return { root, record };
	}

	private async readRecord(gitDir: string): Promise<IWorktreeRecord | undefined> {
		try {
			const record = JSON.parse(await fs.promises.readFile(path.join(gitDir, RECORD_FILE), 'utf8')) as IWorktreeRecord;
			return record.version === 1 && typeof record.branch === 'string' && typeof record.basePath === 'string' ? record : undefined;
		} catch {
			return undefined;
		}
	}

	private async status(cwd: string): Promise<IWorktreeStatus> {
		const { stdout } = await this.git(cwd, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignored=traditional']);
		const entries = stdout.split('\0');
		const changedFiles: string[] = [];
		const conflicts: string[] = [];
		let ignored = false;
		for (let index = 0; index < entries.length; index++) {
			const entry = entries[index];
			if (entry.length < 4) { continue; }
			const code = entry.slice(0, 2);
			if (code === '!!') { ignored = true; continue; }
			changedFiles.push(entry.slice(3));
			if (code.includes('U') || code === 'AA' || code === 'DD') { conflicts.push(entry.slice(3)); }
			// A rename is followed by its original path.
			if (/[RC]/.test(code)) { index++; }
		}
		const merging = (await this.git(cwd, ['rev-parse', '--verify', '--quiet', 'MERGE_HEAD'], true)).code === 0;
		return { changedFiles, conflicts, ignored, merging };
	}

	/** Staged files that still contain conflict markers. */
	private async conflictMarkers(cwd: string): Promise<string[]> {
		const { stdout } = await this.git(cwd, ['-c', 'core.quotePath=false', 'diff', '--cached', '--check'], true);
		return [...new Set(stdout.split('\n').flatMap(line => /^(.+):\d+: leftover conflict marker$/.exec(line)?.[1] ?? []))];
	}

	private async currentBranch(cwd: string): Promise<string | undefined> {
		const result = await this.git(cwd, ['symbolic-ref', '--quiet', '--short', 'HEAD'], true);
		if (result.code > 1) { throw new Error(this.message(result)); }
		return result.stdout.trim() || undefined;
	}

	private async commonDir(cwd: string): Promise<string> {
		return fs.promises.realpath(path.resolve(cwd, await this.line(cwd, ['rev-parse', '--git-common-dir'])));
	}

	private async ownerFile(root: string): Promise<string> {
		return path.join(await this.line(root, ['rev-parse', '--absolute-git-dir']), OWNER_FILE);
	}

	/** A process that ended without finishing its worktree no longer holds it. */
	private async isBusy(root: string): Promise<boolean> {
		const owner = Number(await fs.promises.readFile(await this.ownerFile(root), 'utf8').catch(() => ''));
		if (!Number.isInteger(owner) || owner <= 0) { return false; }
		try {
			process.kill(owner, 0);
			return true;
		} catch (error) {
			return (error as NodeJS.ErrnoException).code === 'EPERM';
		}
	}

	private async assertIdle(root: string): Promise<void> {
		if (await this.isBusy(root)) { throw new Error('An agent is still working in this worktree. Stop it or wait for it to finish.'); }
	}

	private key(value: string): string {
		return path.resolve(value);
	}

	/** Merges and removals for one base folder run one after another. */
	private exclusive<T>(basePath: string, operation: () => Promise<T>): Promise<T> {
		const key = this.key(basePath);
		const next = (this.operations.get(key) ?? Promise.resolve()).then(operation, operation);
		const settled = next.catch(() => undefined).then(() => {
			if (this.operations.get(key) === settled) { this.operations.delete(key); }
		});
		this.operations.set(key, settled);
		return next;
	}

	private async line(cwd: string, args: string[]): Promise<string> {
		return (await this.git(cwd, args)).stdout.replace(/\r?\n$/, '');
	}

	private message(result: IGitResult): string {
		return result.stderr.trim() || result.stdout.trim() || 'Git command failed.';
	}

	private async git(cwd: string, args: string[], allowFailure = false): Promise<IGitResult> {
		const env: NodeJS.ProcessEnv = { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true' };
		// These would redirect every command to a different repository.
		for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_PREFIX']) { delete env[name]; }
		const result = await new Promise<IGitResult>((resolve, reject) => {
			// A remembered resolution must not settle a conflict without anyone seeing it.
			execFile('git', ['-c', 'rerere.enabled=false', ...args], { cwd, env, timeout: 300_000, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
				if (error && typeof error.code !== 'number') { reject(error); return; }
				resolve({ code: typeof error?.code === 'number' ? error.code : 0, stdout, stderr });
			});
		});
		if (result.code !== 0 && !allowFailure) { throw new Error(this.message(result)); }
		return result;
	}
}
