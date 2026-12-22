/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See LICENSE.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { randomUUID } from 'crypto';
import type { ICleanSlateHostedAgentRunRequest, ICleanSlatePersistedSession, ICleanSlateThreadSessionUpdate } from '../protocol/cleanSlateAI.js';
import {
	CLEANSLATE_SCHEDULE_MIN_RUN_SPACING_MS,
	ICleanSlateScheduledRunRecord,
	ICleanSlateScheduledTask
} from './cleanSlateScheduledTaskService.js';
import { formatCleanSlateSchedule, missedCleanSlateScheduleRuns, nextCleanSlateScheduleRun } from './cleanSlateSchedule.js';

/** How a run request is shaped before being handed to the hosted agent host. */
export interface ICleanSlateScheduledRunRequestFactory {
	/**
	 * Builds the hosted run request for one occurrence. The scheduler owns
	 * timing and bookkeeping; the host owns configuration and session shape,
	 * including the per-task permission policy.
	 */
	(task: ICleanSlateScheduledTask, dueAt: number): Promise<ICleanSlateHostedAgentRunRequest> | ICleanSlateHostedAgentRunRequest;
}

/** Outcome observation for a run the scheduler started. */
export interface ICleanSlateScheduledRunObserver {
	/** Called once when the hosted run starts; the host's accepted snapshot. */
	readonly onStarted?: (task: ICleanSlateScheduledTask, run: ICleanSlateScheduledRunRecord, update: ICleanSlateThreadSessionUpdate) => void;
	/**
	 * Called when a run settles or is recorded as missed/failed before start.
	 * `outcome.awaitingApproval` marks a run that paused for a person; the
	 * scheduler never resolves that approval itself.
	 */
	readonly onSettled?: (task: ICleanSlateScheduledTask, run: ICleanSlateScheduledRunRecord, outcome: ICleanSlateScheduledRunOutcome) => void;
}

export interface ICleanSlateScheduledRunOutcome {
	readonly failed: boolean;
	readonly awaitingApproval: boolean;
	readonly summary?: string;
	readonly error?: string;
}

/** Read-only state of one in-flight occurrence. */
export interface ICleanSlateScheduledActiveRun {
	readonly taskId: string;
	readonly run: ICleanSlateScheduledRunRecord;
	readonly sessionId?: string;
}

export interface ICleanSlateScheduledTaskRunnerOptions {
	/** All reads of "now" go through here, so tests can drive the clock. */
	readonly now?: () => number;
	/** Timer functions, injectable for tests. */
	readonly setTimeoutFn?: typeof setTimeout;
	readonly clearTimeoutFn?: typeof clearTimeout;
	/**
	 * How long a scheduled run waits for a person to answer an approval before
	 * it is recorded as failed. A scheduled run never approves itself.
	 */
	readonly approvalTimeoutMs?: number;
	/** Builds the hosted run request for an occurrence. */
	readonly runRequestFactory: ICleanSlateScheduledRunRequestFactory;
	/** Starts the hosted run; returns the host's accepted snapshot. */
	readonly startHostedRun: (request: ICleanSlateHostedAgentRunRequest) => Promise<ICleanSlateThreadSessionUpdate>;
	/** Resolves when the run's execution settles. */
	readonly whenRunSettled?: (sessionId: string) => Promise<void>;
	/** Latest known snapshot for a session, used to detect waiting approvals. */
	readonly getRunSnapshot?: (sessionId: string) => ICleanSlateThreadSessionUpdate | undefined;
	readonly observer?: ICleanSlateScheduledRunObserver;
	readonly logger?: { info(message: string): void; warn(message: string): void };
	/** Run bookkeeping owned by the host process. */
	readonly records: {
		append(run: ICleanSlateScheduledRunRecord): void;
		update(run: ICleanSlateScheduledRunRecord): void;
		listForTask(taskId: string): readonly ICleanSlateScheduledRunRecord[];
	};
}

/**
 * Drives scheduled occurrences of saved tasks while the app is open.
 *
 * Every occurrence reuses the host's existing agent execution path: it is
 * started through the same hosted-run entry point as an interactive chat, so
 * the run lands in normal chat history with the host's own permission modes.
 * The scheduler never approves anything: a run that needs a person waits, and
 * fails clearly once its wait budget is spent.
 */
export class CleanSlateScheduledTaskRunner {

	private readonly now: () => number;
	private readonly setTimeoutFn: typeof setTimeout;
	private readonly clearTimeoutFn: typeof clearTimeout;
	private readonly approvalTimeoutMs: number;
	private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
	private readonly activeRuns = new Map<string, IActiveRunState>();
	private disposed = false;
	private lastTasks: readonly ICleanSlateScheduledTask[] = [];

	constructor(private readonly options: ICleanSlateScheduledTaskRunnerOptions) {
		this.now = options.now ?? Date.now;
		this.setTimeoutFn = options.setTimeoutFn ?? setTimeout;
		this.clearTimeoutFn = options.clearTimeoutFn ?? clearTimeout;
		this.approvalTimeoutMs = options.approvalTimeoutMs ?? 10 * 60_000;
	}

	/**
	 * Re-evaluates timing after any task change. Called with the full current
	 * task list so timer callbacks can resolve their task later.
	 */
	scheduleTasks(tasks: readonly ICleanSlateScheduledTask[]): void {
		this.lastTasks = tasks;
		for (const [taskId, timer] of this.timers) {
			if (!tasks.some(task => task.id === taskId)) {
				this.clearTimeoutFn(timer);
				this.timers.delete(taskId);
			}
		}
		for (const task of tasks) {
			this.scheduleTask(task);
		}
	}

	private scheduleTask(task: ICleanSlateScheduledTask): void {
		const previous = this.timers.get(task.id);
		if (previous !== undefined) {
			this.clearTimeoutFn(previous);
			this.timers.delete(task.id);
		}
		if (task.paused) {
			return;
		}
		const nowMs = this.now();
		// Occurrences already accounted for (lastDueAt) are never re-run.
		const reference = Math.max(nowMs, (task.lastDueAt ?? 0) + 1);
		const dueAt = nextCleanSlateScheduleRun(task.schedule, new Date(reference)).getTime();
		if (dueAt <= nowMs) {
			return;
		}
		const timer = this.setTimeoutFn(() => {
			this.timers.delete(task.id);
			void this.fire(task, dueAt, 'scheduled');
		}, Math.max(0, dueAt - nowMs));
		this.timers.set(task.id, timer);
	}

	/** Starts a task immediately. Used by the Run now action. */
	runNow(task: ICleanSlateScheduledTask, dueAt = this.now()): Promise<void> {
		this.rememberTask(task);
		return this.fire(task, dueAt, 'manual');
	}

	private rememberTask(task: ICleanSlateScheduledTask): void {
		const index = this.lastTasks.findIndex(candidate => candidate.id === task.id);
		if (index >= 0 && this.lastTasks[index].updatedAt > task.updatedAt) {
			return;
		}
		this.lastTasks = index >= 0
			? this.lastTasks.map(candidate => candidate.id === task.id ? task : candidate)
			: [...this.lastTasks, task];
	}

	/**
	 * Records occurrences that came due while the scheduler was not running
	 * (app closed, machine asleep). They are shown as missed, never run, and
	 * the task's horizon moves past them. Returns the missed records so the
	 * host can persist and surface them.
	 */
	reconcile(tasks: readonly ICleanSlateScheduledTask[]): ICleanSlateScheduledRunRecord[] {
		this.lastTasks = tasks;
		const missed: ICleanSlateScheduledRunRecord[] = [];
		const nowMs = this.now();
		for (const task of tasks) {
			if (task.paused) {
				continue;
			}
			const horizon = task.lastDueAt ?? task.createdAt;
			if (horizon >= nowMs) {
				continue;
			}
			const alreadyStarted = this.options.records.listForTask(task.id).map(run => run.dueAt);
			const occurrences = missedCleanSlateScheduleRuns(task.schedule, horizon, nowMs, { alreadyStarted });
			for (const occurrence of occurrences) {
				const record: ICleanSlateScheduledRunRecord = {
					version: 1,
					id: randomUUID(),
					taskId: task.id,
					dueAt: occurrence.dueAt,
					status: 'missed',
					trigger: 'scheduled',
					finishedAt: nowMs,
					error: `Missed run: CleanSlate was not running at ${new Date(occurrence.dueAt).toLocaleString()}.`
				};
				this.options.records.append(record);
				missed.push(record);
				this.options.observer?.onSettled?.(task, record, { failed: false, awaitingApproval: false, error: record.error });
			}
		}
		return missed;
	}

	/** True while an occurrence of the task is executing or awaiting approval. */
	isRunning(taskId: string): boolean {
		return this.activeRuns.has(taskId);
	}

	listActiveRuns(): readonly ICleanSlateScheduledActiveRun[] {
		return [...this.activeRuns.values()].map(active => ({ taskId: active.taskId, run: active.run, sessionId: active.sessionId }));
	}

	describeTask(task: ICleanSlateScheduledTask): string {
		return formatCleanSlateSchedule(task.schedule);
	}

	dispose(): void {
		this.disposed = true;
		for (const timer of this.timers.values()) {
			this.clearTimeoutFn(timer);
		}
		this.timers.clear();
		for (const active of this.activeRuns.values()) {
			this.clearTimeoutFn(active.approvalTimer);
		}
		this.activeRuns.clear();
	}

	private async fire(task: ICleanSlateScheduledTask, dueAt: number, trigger: 'scheduled' | 'manual'): Promise<void> {
		if (this.disposed) {
			return;
		}
		// A newer definition may have replaced the one the caller held.
		const currentTask = this.lastTasks.find(candidate => candidate.id === task.id && candidate.updatedAt > task.updatedAt) ?? task;
		if (trigger === 'scheduled' && currentTask.paused) {
			return;
		}
		if (this.activeRuns.has(currentTask.id)) {
			const record = this.appendRecord(currentTask, dueAt, trigger, {
				status: 'missed',
				finishedAt: this.now(),
				error: 'Missed run: the previous run of this task was still in progress.'
			});
			this.options.observer?.onSettled?.(currentTask, record, { failed: false, awaitingApproval: false, error: record.error });
			return;
		}
		if (trigger === 'scheduled') {
			const lastRuns = this.options.records.listForTask(currentTask.id);
			const mostRecentStart = Math.max(0, ...lastRuns.map(run => run.startedAt ?? 0));
			if (mostRecentStart > 0 && this.now() - mostRecentStart < CLEANSLATE_SCHEDULE_MIN_RUN_SPACING_MS) {
				return;
			}
		}

		let request: ICleanSlateHostedAgentRunRequest;
		try {
			request = await this.options.runRequestFactory(currentTask, dueAt);
		} catch (error) {
			this.failBeforeStart(currentTask, dueAt, trigger, `Unable to start the scheduled run: ${errorMessage(error)}`);
			return;
		}
		if (this.disposed) {
			return;
		}

		let accepted: ICleanSlateThreadSessionUpdate;
		try {
			accepted = await this.options.startHostedRun(request);
		} catch (error) {
			this.failBeforeStart(currentTask, dueAt, trigger, `The scheduled run could not start: ${errorMessage(error)}`);
			return;
		}
		if (this.disposed) {
			return;
		}

		const sessionId = accepted.session.id;
		const run = this.appendRecord(currentTask, dueAt, trigger, { status: 'running', sessionId });
		const active: IActiveRunState = {
			taskId: currentTask.id,
			run,
			sessionId,
			onApprovalTimeout: () => this.settleRun(currentTask, active, { failed: true, awaitingApproval: false, status: 'failed', error: 'Failed run: the scheduled run needed approval and nobody answered in time.' })
		};
		active.approvalTimer = this.setTimeoutFn(() => active.onApprovalTimeout(), this.approvalTimeoutMs);
		this.activeRuns.set(currentTask.id, active);
		this.options.observer?.onStarted?.(currentTask, run, accepted);

		// The approval timer stays armed across the run: a scheduled run never
		// approves itself, so waiting is only bounded by this timeout.
		void this.whenSettled(currentTask, active);
	}

	private async whenSettled(task: ICleanSlateScheduledTask, active: IActiveRunState): Promise<void> {
		try {
			await (this.options.whenRunSettled?.(active.sessionId!) ?? Promise.resolve());
		} catch (error) {
			this.options.logger?.warn(`Scheduled run settled with an error: ${errorMessage(error)}`);
		}
		if (this.activeRuns.get(task.id) !== active) {
			// The approval timeout already settled this run.
			return;
		}
		const snapshot = this.options.getRunSnapshot?.(active.sessionId!);
		const awaitingApproval = (snapshot?.live?.approvals?.length ?? 0) > 0;
		if (awaitingApproval) {
			// The run finished its turn but a command still needs a person. The
			// record shows it is waiting; the approval timer decides the ending.
			this.settleRun(task, active, {
				failed: false,
				awaitingApproval: true,
				status: 'awaiting-approval',
				summary: summarizeSnapshot(snapshot),
				error: 'The scheduled run is waiting for approval.',
				keepActive: true
			});
			return;
		}
		this.settleRun(task, active, {
			failed: false,
			awaitingApproval: false,
			status: 'completed',
			summary: summarizeSnapshot(snapshot)
		});
	}

	private settleRun(task: ICleanSlateScheduledTask, active: IActiveRunState, outcome: {
		failed: boolean;
		awaitingApproval: boolean;
		status: ICleanSlateScheduledRunRecord['status'];
		summary?: string;
		error?: string;
		/** Keep the run active while it waits for a person's approval. */
		keepActive?: boolean;
	}): void {
		if (!outcome.keepActive) {
			this.clearTimeoutFn(active.approvalTimer);
			this.activeRuns.delete(task.id);
		}
		const finalRun: ICleanSlateScheduledRunRecord = {
			...active.run,
			status: outcome.status,
			finishedAt: this.now(),
			summary: outcome.summary,
			error: outcome.error
		};
		this.options.records.update(finalRun);
		this.options.observer?.onSettled?.(task, finalRun, outcome);
	}

	private failBeforeStart(task: ICleanSlateScheduledTask, dueAt: number, trigger: 'scheduled' | 'manual', message: string): void {
		const record = this.appendRecord(task, dueAt, trigger, {
			status: 'failed',
			startedAt: this.now(),
			finishedAt: this.now(),
			error: message
		});
		this.options.observer?.onSettled?.(task, record, { failed: true, awaitingApproval: false, error: message });
	}

	private appendRecord(
		task: ICleanSlateScheduledTask,
		dueAt: number,
		trigger: 'scheduled' | 'manual',
		fields: Partial<ICleanSlateScheduledRunRecord> & { status: ICleanSlateScheduledRunRecord['status'] }
	): ICleanSlateScheduledRunRecord {
		const record: ICleanSlateScheduledRunRecord = {
			version: 1,
			id: randomUUID(),
			taskId: task.id,
			dueAt,
			status: fields.status,
			trigger,
			startedAt: fields.startedAt,
			finishedAt: fields.finishedAt,
			sessionId: fields.sessionId,
			summary: fields.summary,
			error: fields.error
		};
		this.options.records.append(record);
		return record;
	}
}

interface IActiveRunState {
	readonly taskId: string;
	readonly run: ICleanSlateScheduledRunRecord;
	readonly sessionId?: string;
	approvalTimer?: ReturnType<typeof setTimeout>;
	onApprovalTimeout: () => void;
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function summarizeSnapshot(snapshot: ICleanSlateThreadSessionUpdate | undefined): string | undefined {
	const session = snapshot?.session as ICleanSlatePersistedSession | undefined;
	if (!session) {
		return undefined;
	}
	const lastAssistant = [...(session.transcript ?? session.history ?? [])]
		.reverse()
		.find(message => message.role === 'assistant' && !!message.content?.trim());
	if (lastAssistant) {
		return lastAssistant.content.trim().slice(0, 200);
	}
	return session.title;
}
