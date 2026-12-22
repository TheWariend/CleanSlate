/*---------------------------------------------------------------------------------------------
 *  Copyright (c) CleanSlate. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import type { CleanSlateScheduledPermissionMode, ICleanSlateScheduledRunRecord, ICleanSlateScheduledTask } from '@cleanslate/sdk/services/cleanSlateScheduledTaskService.js';
import type { ICleanSlateScheduledRunOutcome } from '@cleanslate/sdk/services/cleanSlateScheduledTaskRunner.js';

/**
 * Renderer-facing shape of one scheduled task: the saved definition plus the
 * scheduler state the sidebar displays (next run, last result, running flag).
 */
export interface ICleanSlateScheduledTaskView extends ICleanSlateScheduledTask {
	readonly scheduleLabel: string;
	readonly nextRunAt?: number;
	readonly lastRun?: ICleanSlateScheduledRunRecord;
	readonly isRunning: boolean;
}

export type ICreateScheduledTaskInput = {
	title: string;
	prompt: string;
	projectId: string;
	projectName?: string;
	projectRoot?: string;
	scheduleText: string;
	provider?: string;
	model?: string;
	permissionMode: CleanSlateScheduledPermissionMode;
};

export type IUpdateScheduledTaskInput = Partial<{
	title: string;
	prompt: string;
	projectId: string;
	projectName?: string;
	projectRoot?: string;
	scheduleText: string;
	provider?: string;
	model?: string;
	permissionMode: CleanSlateScheduledPermissionMode;
	paused: boolean;
}>;

/** Broadcast whenever a task or its run outcome changes. */
export interface ICleanSlateScheduledTaskChangePayload {
	readonly tasks: readonly ICleanSlateScheduledTaskView[];
	readonly taskIds?: readonly string[];
}

/** A run finished, failed, was missed, or is waiting for approval. */
export interface ICleanSlateScheduledRunEventPayload {
	readonly task: ICleanSlateScheduledTaskView;
	readonly run: ICleanSlateScheduledRunRecord;
	readonly outcome: ICleanSlateScheduledRunOutcome;
}
