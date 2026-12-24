/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/** A Git worktree created by CleanSlate so one agent can edit files on its own. */
export interface ICleanSlateWorktree {
	/** Top folder of the worktree. */
	path: string;
	/** Folder the agent works in: the counterpart of the project folder inside the worktree. */
	workspacePath: string;
	branch: string;
	/** What the worktree is for, such as a worker's task label. */
	description: string;
	/** Checkout the worktree was created from and is merged back into. */
	basePath: string;
	/** Branch checked out in the base folder now, or undefined when it is detached. */
	baseBranch?: string;
	createdAt: number;
	/** Files with uncommitted changes, relative to `path`. */
	changedFiles: string[];
	/** Commits the base folder does not have yet. */
	unmergedCommits: number;
	/** Last commit shared with the base folder. Everything after it is this worktree's work. */
	mergeBase: string;
	/** Files left with merge conflicts to resolve in the worktree. */
	conflicts: string[];
	/** An agent is still working in it. */
	busy: boolean;
}

export interface ICleanSlateCreateWorktreeResult {
	worktree: ICleanSlateWorktree;
	/** Uncommitted files in the base folder, which the new worktree does not contain. */
	uncommittedBaseFiles: number;
}

export type CleanSlateWorktreeMergeResult =
	| { status: 'merged'; branch: string; into: string }
	| { status: 'nothing-to-merge'; branch: string; into: string }
	/** The base folder was left exactly as it was. */
	| { status: 'conflicts'; branch: string; into: string; files: string[]; inWorktree: boolean };

export type CleanSlateWorktreeRemoveResult =
	| { removed: true }
	/** Nothing was deleted: the caller must ask before repeating with `discardUnsaved`. */
	| { removed: false; changedFiles: string[]; unsavedCommits: number; ignoredFiles: boolean };

/** Host operations on CleanSlate worktrees. Every failure rejects with a readable message. */
export interface ICleanSlateWorktreeHost {
	/** Resolves to undefined when `cwd` is not in a Git repository. */
	create(options: { cwd: string; description: string; busy?: boolean }): Promise<ICleanSlateCreateWorktreeResult | undefined>;
	list(cwd: string): Promise<ICleanSlateWorktree[]>;
	/** Marks the agent as finished. Removes the worktree, and returns undefined, when nothing was added to it. */
	finish(path: string): Promise<ICleanSlateWorktree | undefined>;
	/** `keepConflicts` leaves conflicts in the worktree so they can be resolved there. `message` names the commit made for uncommitted changes. */
	merge(path: string, options?: { keepConflicts?: boolean; message?: string }): Promise<CleanSlateWorktreeMergeResult>;
	remove(path: string, options?: { discardUnsaved?: boolean }): Promise<CleanSlateWorktreeRemoveResult>;
}

/** One serializable call for hosts that reach Git through another process. */
export type CleanSlateWorktreeRequest =
	| { type: 'create'; cwd: string; description: string; busy?: boolean }
	| { type: 'list'; cwd: string }
	| { type: 'finish'; path: string }
	| { type: 'merge'; path: string; keepConflicts?: boolean; message?: string }
	| { type: 'remove'; path: string; discardUnsaved?: boolean };

export function handleCleanSlateWorktreeRequest(host: ICleanSlateWorktreeHost, request: CleanSlateWorktreeRequest): Promise<unknown> {
	switch (request.type) {
		case 'create': return host.create(request);
		case 'list': return host.list(request.cwd);
		case 'finish': return host.finish(request.path);
		case 'merge': return host.merge(request.path, request);
		case 'remove': return host.remove(request.path, request);
	}
}

/** The caller's side of {@link handleCleanSlateWorktreeRequest}. */
export function createCleanSlateWorktreeClient(send: (request: CleanSlateWorktreeRequest) => Promise<unknown>): ICleanSlateWorktreeHost {
	const call = <T>(request: CleanSlateWorktreeRequest) => send(request) as Promise<T>;
	return {
		create: options => call({ type: 'create', ...options }),
		list: cwd => call({ type: 'list', cwd }),
		finish: path => call({ type: 'finish', path }),
		merge: (path, options) => call({ type: 'merge', path, ...options }),
		remove: (path, options) => call({ type: 'remove', path, ...options })
	};
}
