/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See LICENSE.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { ICleanSlateScheduleSpec, normalizeCleanSlateSchedule } from './cleanSlateSchedule.js';

/**
 * Permission modes for unattended scheduled runs. Read-only is the default:
 * a run started while nobody is looking must never mutate a workspace, and it
 * must never approve an action on its own. `default` defers every edit and
 * command to the person watching; `full` only ever applies to tasks whose
 * owner explicitly opted in.
 */
export const CLEANSLATE_SCHEDULED_PERMISSION_MODES = ['read-only', 'default', 'full'] as const;

export type CleanSlateScheduledPermissionMode = typeof CLEANSLATE_SCHEDULED_PERMISSION_MODES[number];

export function isCleanSlateScheduledPermissionMode(value: unknown): value is CleanSlateScheduledPermissionMode {
	return typeof value === 'string' && (CLEANSLATE_SCHEDULED_PERMISSION_MODES as readonly string[]).includes(value);
}

/** A saved scheduled task. Each occurrence runs as an ordinary chat session. */
export interface ICleanSlateScheduledTask {
	readonly version: 1;
	readonly id: string;
	/** Human label shown in the sidebar. */
	readonly title: string;
	/** The prompt the scheduled agent run executes. */
	readonly prompt: string;
	/** Project identifier; the fork resolves this to a workspace entry. */
	readonly projectId: string;
	/** Project display name captured at save time so the list stays readable. */
	readonly projectName?: string;
	/** Project folder path used as the run's working directory. */
	readonly projectRoot?: string;
	readonly schedule: ICleanSlateScheduleSpec;
	/** Free-form schedule text the user typed, shown back verbatim in the form. */
	readonly scheduleText?: string;
	/** Provider + model the task pins, when set. Unset means "use my current default". */
	readonly provider?: string;
	readonly model?: string;
	readonly permissionMode: CleanSlateScheduledPermissionMode;
	/** A paused task keeps its definition but never fires. */
	readonly paused: boolean;
	readonly createdAt: number;
	readonly updatedAt: number;
	/**
	 * Last due moment the scheduler already accounted for. Occurrences before
	 * this instant are either started, recorded as missed, or intentionally
	 * skipped; the scheduler never back-fills them.
	 */
	readonly lastDueAt?: number;
	/** Id of the most recent run record, so the sidebar can show its result. */
	readonly lastRunId?: string;
}

/**
 * `interrupted` is what a run becomes when the app quits while it is still
 * running: the process that owned it is gone, so it can never settle.
 */
export const CLEANSLATE_SCHEDULED_RUN_STATUSES = ['running', 'completed', 'failed', 'missed', 'awaiting-approval', 'cancelled', 'interrupted'] as const;

export type CleanSlateScheduledRunStatus = typeof CLEANSLATE_SCHEDULED_RUN_STATUSES[number];

export function isCleanSlateScheduledRunStatus(value: unknown): value is CleanSlateScheduledRunStatus {
	return typeof value === 'string' && (CLEANSLATE_SCHEDULED_RUN_STATUSES as readonly string[]).includes(value);
}

/** Outcome of one scheduled occurrence. */
export interface ICleanSlateScheduledRunRecord {
	readonly version: 1;
	readonly id: string;
	readonly taskId: string;
	readonly dueAt: number;
	readonly startedAt?: number;
	readonly finishedAt?: number;
	readonly status: CleanSlateScheduledRunStatus;
	/** Chat session id the run was saved as, once it exists. */
	readonly sessionId?: string;
	/** Human-readable summary for the sidebar and the notification. */
	readonly summary?: string;
	/** Set when the run failed or was recorded as missed. */
	readonly error?: string;
	/** `manual` for Run now, `scheduled` for a timer firing. */
	readonly trigger: 'scheduled' | 'manual';
}

export interface ICleanSlateScheduledTaskChange {
	readonly tasks: readonly ICleanSlateScheduledTask[];
	/** Task ids whose state changed in this event, when known. */
	readonly taskIds?: readonly string[];
}

export function normalizeCleanSlateScheduledTask(value: unknown): ICleanSlateScheduledTask | undefined {
	const task = value as Partial<ICleanSlateScheduledTask> | undefined;
	if (!task || typeof task.id !== 'string' || typeof task.prompt !== 'string' || !task.prompt.trim()) {
		return undefined;
	}
	const createdAt = typeof task.createdAt === 'number' ? task.createdAt : Date.now();
	const updatedAt = typeof task.updatedAt === 'number' ? task.updatedAt : createdAt;
	return {
		version: 1,
		id: task.id,
		title: typeof task.title === 'string' && task.title.trim() ? task.title.trim() : task.prompt.trim().slice(0, 60),
		prompt: task.prompt,
		projectId: typeof task.projectId === 'string' ? task.projectId : '',
		projectName: typeof task.projectName === 'string' ? task.projectName : undefined,
		projectRoot: typeof task.projectRoot === 'string' ? task.projectRoot : undefined,
		schedule: normalizeCleanSlateSchedule(task.schedule as ICleanSlateScheduleSpec | undefined),
		scheduleText: typeof task.scheduleText === 'string' ? task.scheduleText : undefined,
		provider: typeof task.provider === 'string' && task.provider.trim() ? task.provider : undefined,
		model: typeof task.model === 'string' && task.model.trim() ? task.model : undefined,
		permissionMode: isCleanSlateScheduledPermissionMode(task.permissionMode) ? task.permissionMode : 'read-only',
		paused: !!task.paused,
		createdAt,
		updatedAt,
		lastDueAt: typeof task.lastDueAt === 'number' ? task.lastDueAt : undefined,
		lastRunId: typeof task.lastRunId === 'string' ? task.lastRunId : undefined
	};
}

export function normalizeCleanSlateScheduledRun(value: unknown): ICleanSlateScheduledRunRecord | undefined {
	const run = value as Partial<ICleanSlateScheduledRunRecord> | undefined;
	if (!run || typeof run.id !== 'string' || typeof run.taskId !== 'string' || typeof run.dueAt !== 'number' || !isCleanSlateScheduledRunStatus(run.status)) {
		return undefined;
	}
	return {
		version: 1,
		id: run.id,
		taskId: run.taskId,
		dueAt: run.dueAt,
		startedAt: typeof run.startedAt === 'number' ? run.startedAt : undefined,
		finishedAt: typeof run.finishedAt === 'number' ? run.finishedAt : undefined,
		status: run.status,
		sessionId: typeof run.sessionId === 'string' ? run.sessionId : undefined,
		summary: typeof run.summary === 'string' ? run.summary : undefined,
		error: typeof run.error === 'string' ? run.error : undefined,
		trigger: run.trigger === 'manual' ? 'manual' : 'scheduled'
	};
}

/** Minimum delay between two runs of the same task, regardless of schedule. */
export const CLEANSLATE_SCHEDULE_MIN_RUN_SPACING_MS = 30_000;

/**
 * Session ids of scheduled runs carry the task id, so the host can recover a
 * task's permission mode for a follow-up message in that chat even after a
 * restart, when the in-memory run bookkeeping is gone.
 */
export const CLEANSLATE_SCHEDULED_SESSION_PREFIX = 'scheduled-';

export function cleanSlateScheduledSessionId(taskId: string, runId: string): string {
	return `${CLEANSLATE_SCHEDULED_SESSION_PREFIX}${taskId}-${runId}`;
}

export function isCleanSlateScheduledSessionId(sessionId: string | undefined): boolean {
	return typeof sessionId === 'string' && sessionId.startsWith(CLEANSLATE_SCHEDULED_SESSION_PREFIX);
}

export function scheduledTaskIdFromSessionId(sessionId: string | undefined): string | undefined {
	if (!isCleanSlateScheduledSessionId(sessionId)) {
		return undefined;
	}
	const rest = sessionId!.slice(CLEANSLATE_SCHEDULED_SESSION_PREFIX.length);
	// The run id is a UUID, so the last hyphen-separated segment is not the
	// boundary; the task id is everything before the final 36-character UUID.
	const separator = rest.length - 37;
	return separator > 0 && rest[separator] === '-' ? rest.slice(0, separator) : undefined;
}

/**
 * Tools a read-only scheduled run may use. Everything else — edits, file
 * creation, command execution, MCP calls, browser interaction — is refused
 * before it runs, so an unattended run cannot change the workspace.
 */
const READ_ONLY_SCHEDULED_TOOLS = new Set([
	'read_file',
	'read_file_range',
	'list_dir',
	'find_by_name',
	'grep_search',
	'search_workspace',
	'semantic_search',
	'search_codebase',
	'get_open_files',
	'read_lints',
	'read_symbols',
	'get_definitions',
	'find_references',
	'read_reference',
	'list_skills',
	'update_todo',
	'submit_artifact',
	'ask_question',
	'browser_get_url',
	'browser_tabs',
	'browser_snapshot',
	'browser_screenshot',
	'browser_diagnostics',
	'browser_list_annotations'
]);

const READ_ONLY_SCHEDULED_CATEGORIES = new Set(['discovery', 'context', 'read']);

/**
 * Whether a scheduled run in `mode` may use this tool. Read-only is the
 * default and the only mode that is enforced at the tool gate; `default` and
 * `full` defer to the host's normal approval flow.
 */
export function isCleanSlateScheduledToolAllowed(
	mode: CleanSlateScheduledPermissionMode,
	request: { readonly toolName: string; readonly category?: string }
): boolean {
	if (mode !== 'read-only') {
		return true;
	}
	if (request.category && READ_ONLY_SCHEDULED_CATEGORIES.has(request.category)) {
		return true;
	}
	return READ_ONLY_SCHEDULED_TOOLS.has(request.toolName);
}
