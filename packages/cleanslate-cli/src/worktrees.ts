/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as path from 'path';
import type { ICleanSlateWorktree, ICleanSlateWorktreeHost } from '@cleanslate/sdk/node';
import { CliWorkspaceReview, type ICliDiffReview } from './workspaceReview.js';

const USAGE = 'Use /worktrees, or /worktrees review|merge|resolve|discard <number>.';

export interface ICliWorktreeCommandResult {
	text?: string;
	review?: ICliDiffReview;
}

/** Lists the worktrees agents used, and merges or discards the one the user picks. */
export class CliWorktrees {
	/** Numbers always refer to the list the user last saw, even when worktrees changed since. */
	private shown: string[] = [];

	constructor(
		private readonly host: ICleanSlateWorktreeHost,
		private readonly cwd: string
	) { }

	async run(argument: string): Promise<ICliWorktreeCommandResult> {
		const [action, number, option, ...rest] = argument.split(/\s+/).filter(Boolean);
		if (!action) { return { text: await this.list() }; }
		if (!['review', 'merge', 'resolve', 'discard'].includes(action) || rest.length || (option && !(action === 'discard' && option === '--force'))) {
			throw new Error(USAGE);
		}
		const target = /^\d+$/.test(number ?? '') ? this.shown[Number(number) - 1] : undefined;
		if (!target) { throw new Error('Choose a number from /worktrees.'); }
		const worktree = (await this.host.list(this.cwd)).find(item => item.path === target);
		if (!worktree) { throw new Error('That worktree no longer exists. Run /worktrees again.'); }
		switch (action) {
			case 'review': return this.review(worktree);
			case 'discard': return { text: await this.discard(worktree, number, option === '--force') };
			default: return { text: await this.merge(worktree, number, action === 'resolve') };
		}
	}

	private async list(): Promise<string> {
		const worktrees = await this.host.list(this.cwd);
		this.shown = worktrees.map(worktree => worktree.path);
		if (!worktrees.length) {
			return 'No agent worktrees in this project. Ask for workers in separate worktrees, or start with cleanslate --worktree.';
		}
		return [
			...worktrees.map((worktree, index) => [
				`${index + 1}. ${worktree.description}${this.isCurrent(worktree) ? ' (this session)' : ''}`,
				`   Branch: ${worktree.branch}`,
				`   Folder: ${worktree.path}`,
				`   ${describeState(worktree)}`
			].join('\n')),
			'/worktrees review <number> · merge <number> · resolve <number> · discard <number>'
		].join('\n\n');
	}

	private review(worktree: ICleanSlateWorktree): ICliWorktreeCommandResult {
		const review = new CliWorkspaceReview(worktree.path).reviewSince(worktree.mergeBase, worktree.description);
		return review.files.length ? { review } : { text: `${worktree.branch} has no changes to review.` };
	}

	private async merge(worktree: ICleanSlateWorktree, number: string, keepConflicts: boolean): Promise<string> {
		const result = await this.host.merge(worktree.path, { keepConflicts });
		if (result.status === 'conflicts') {
			return [
				`${result.branch} conflicts with ${result.into} in:`,
				...result.files.map(file => `  ${file}`),
				`Nothing was merged and ${worktree.basePath} was not changed.`,
				result.inWorktree
					? `Fix the marked conflicts in ${worktree.path}, run git add on those files, then run /worktrees merge ${number}.`
					: `Run /worktrees resolve ${number} to put the conflicts in the worktree and fix them there.`
			].join('\n');
		}
		const outcome = result.status === 'merged' ? `Merged ${result.branch} into ${result.into}.` : `${result.into} already has everything from ${result.branch}.`;
		if (this.isCurrent(worktree)) { return outcome; }
		const cleaned = await this.host.remove(worktree.path).catch(error => ({ removed: false, error }));
		return cleaned.removed ? `${outcome} Its worktree was removed.` : `${outcome} Its worktree is still at ${worktree.path}.`;
	}

	private async discard(worktree: ICleanSlateWorktree, number: string, discardUnsaved: boolean): Promise<string> {
		if (this.isCurrent(worktree)) {
			throw new Error(`This session is running in that worktree. Open CleanSlate in ${worktree.basePath} to discard it.`);
		}
		const result = await this.host.remove(worktree.path, { discardUnsaved });
		if (result.removed) { return `Removed ${worktree.branch} and its worktree.`; }
		return [
			`Nothing was deleted. ${worktree.branch} has work that is not saved anywhere else: ${count(result.changedFiles.length, 'uncommitted file')} and ${count(result.unsavedCommits, 'commit')}${result.ignoredFiles ? ', plus files that Git ignores' : ''}.`,
			...result.changedFiles.slice(0, 20).map(file => `  ${file}`),
			`To delete it for good, run /worktrees discard ${number} --force.`
		].join('\n');
	}

	private isCurrent(worktree: ICleanSlateWorktree): boolean {
		const relative = path.relative(worktree.path, this.cwd);
		return !relative.startsWith('..') && !path.isAbsolute(relative);
	}
}

export function describeState(worktree: ICleanSlateWorktree): string {
	if (worktree.busy) { return 'Agent working'; }
	if (worktree.conflicts.length) { return `Conflicts to fix: ${worktree.conflicts.join(', ')}`; }
	const parts = [
		...(worktree.changedFiles.length ? [count(worktree.changedFiles.length, 'changed file')] : []),
		...(worktree.unmergedCommits ? [`${count(worktree.unmergedCommits, 'commit')} to merge`] : [])
	];
	return parts.join(' · ') || 'No changes';
}

function count(value: number, noun: string): string {
	return `${value} ${noun}${value === 1 ? '' : 's'}`;
}
