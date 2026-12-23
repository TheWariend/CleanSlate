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

/**
 * Node timers overflow past 2^31-1 ms (about 24.8 days) and fire immediately,
 * which would make a monthly task run the moment it is saved. Long waits are
 * therefore capped and re-checked when the timer fires.
 */
export const CLEANSLATE_SCHEDULE_MAX_TIMER_DELAY_MS = 24 * 60 * 60 * 1000;

/**
 * How late a timer may fire and still count as on time. A timer that fires
 * much later than it was armed for means the machine was asleep, so the
 * occurrence is recorded as missed instead of being run late.
 */
export const CLEANSLATE_SCHEDULE_LATE_TOLERANCE_MS = 60_000;

/** How often a waiting run re-checks whether an approval is pending. */
export const CLEANSLATE_SCHEDULE_APPROVAL_POLL_MS = 1_000;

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
	 * it is recorded as failed. A scheduled run never approves itself. The
	 * budget only runs while an approval is actually pending, so a long run
	 * that never asks for anything is not failed by it.
	 */
	readonly approvalTimeoutMs?: number;
	/** How often a waiting run re-checks for a pending approval. */
	readonly approvalPollMs?: number;
	/** Builds the hosted run request for an occurrence. */
	readonly runRequestFactory: ICleanSlateScheduledRunRequestFactory;
	/** Starts the hosted run; returns the host's accepted snapshot. */
	readonly startHostedRun: (request: ICleanSlateHostedAgentRunRequest) => Promise<ICleanSlateThreadSessionUpdate>;
	/** Resolves when the run's execution settles. */
	readonly whenRunSettled?: (sessionId: string) => Promise<void>;
	/** Latest known snapshot for a session, used to detect waiting approvals. */
	readonly getRunSnapshot?: (sessionId: string) => ICleanSlateThreadSessionUpdate | undefined;
	/**
	 * Stops a run that spent its approval budget. Without this the agent would
	 * keep running after the run was recorded as failed.
	 */
	readonly stopHostedRun?: (sessionId: string) => void;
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
	private readonly approvalPollMs: number;
	private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
	private readonly activeRuns = new Map<string, IActiveRunState>();
	private disposed = false;
	private lastTasks: readonly ICleanSlateScheduledTask[] = [];

	constructor(private readonly options: ICleanSlateScheduledTaskRunnerOptions) {
		this.now = options.now ?? Date.now;
		this.setTimeoutFn = options.setTimeoutFn ?? setTimeout;
		this.clearTimeoutFn = options.clearTimeoutFn ?? clearTimeout;
		this.approvalTimeoutMs = options.approvalTimeoutMs ?? 10 * 60_000;
		this.approvalPollMs = options.approvalPollMs ?? CLEANSLATE_SCHEDULE_APPROVAL_POLL_MS;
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

	/** The newest definition of a task this runner knows about. */
	private currentTask(task: ICleanSlateScheduledTask): ICleanSlateScheduledTask {
		return this.lastTasks.find(candidate => candidate.id === task.id && candidate.updatedAt > task.updatedAt) ?? task;
	}

	/** The newest definition of a task, looked up by id. */
	private taskById(taskId: string): ICleanSlateScheduledTask | undefined {
		return this.lastTasks.find(candidate => candidate.id === taskId);
	}

	private scheduleTask(task: ICleanSlateScheduledTask): void {
		const previous = this.timers.get(task.id);
		if (previous !== undefined) {
			this.clearTimeoutFn(previous);
			this.timers.delete(task.id);
		}
		if (task.paused || this.disposed) {
			return;
		}
		const nowMs = this.now();
		// Occurrences already accounted for (lastDueAt) are never re-run.
		const reference = Math.max(nowMs, (task.lastDueAt ?? 0) + 1);
		const dueAt = nextCleanSlateScheduleRun(task.schedule, new Date(reference)).getTime();
		if (dueAt <= nowMs) {
			return;
		}
		const delay = Math.min(Math.max(0, dueAt - nowMs), CLEANSLATE_SCHEDULE_MAX_TIMER_DELAY_MS);
		const timer = this.setTimeoutFn(() => {
			this.timers.delete(task.id);
			const firedAt = this.now();
			if (firedAt < dueAt) {
				// The wait was capped; the occurrence is not due yet.
				this.scheduleTask(this.currentTask(task));
				return;
			}
			if (firedAt - dueAt > CLEANSLATE_SCHEDULE_LATE_TOLERANCE_MS) {
				// The machine slept through the occurrence. Record it as missed
				// rather than running it late, then arm the next one.
				this.recordLateMiss(this.currentTask(task), dueAt, firedAt);
				return;
			}
			void this.fire(this.currentTask(task), dueAt, 'scheduled');
		}, delay);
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
			this.clearApprovalWatch(active);
		}
		this.activeRuns.clear();
	}

	/**
	 * A timer fired far later than it was armed for: the machine was asleep.
	 * The occurrence is recorded as missed and the next one is armed.
	 */
	private recordLateMiss(task: ICleanSlateScheduledTask, dueAt: number, firedAt: number): void {
		const record = this.appendRecord(task, dueAt, 'scheduled', {
			status: 'missed',
			finishedAt: firedAt,
			error: `Missed run: the computer was asleep at ${new Date(dueAt).toLocaleString()}.`
		});
		this.options.observer?.onSettled?.(task, record, { failed: false, awaitingApproval: false, error: record.error });
		this.scheduleTask(this.currentTask(task));
	}

	private async fire(task: ICleanSlateScheduledTask, dueAt: number, trigger: 'scheduled' | 'manual'): Promise<void> {
		if (this.disposed) {
			return;
		}
		// A newer definition may have replaced the one the caller held.
		const currentTask = this.currentTask(task);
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
			this.scheduleTask(this.currentTask(currentTask));
			return;
		}
		if (trigger === 'scheduled') {
			const lastRuns = this.options.records.listForTask(currentTask.id);
			const mostRecentStart = Math.max(0, ...lastRuns.map(run => run.startedAt ?? 0));
			if (mostRecentStart > 0 && this.now() - mostRecentStart < CLEANSLATE_SCHEDULE_MIN_RUN_SPACING_MS) {
				// Too soon after the previous run; the next occurrence still has
				// to be armed or the task would never fire again.
				this.scheduleTask(this.currentTask(currentTask));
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
			task: currentTask,
			run,
			sessionId,
			onApprovalTimeout: () => this.expireApproval(currentTask, active)
		};
		this.activeRuns.set(currentTask.id, active);
		this.options.observer?.onStarted?.(currentTask, run, accepted);

		// The approval budget is armed by the poll below, and only once an
		// approval is actually pending: a long run that never asks for
		// anything must not be failed by it.
		this.watchApprovals(active);
		void this.whenSettled(currentTask, active);
	}

	/**
	 * Watches a live run for a pending approval. The wait budget starts when
	 * the approval appears and is cleared as soon as it is answered.
	 */
	private watchApprovals(active: IActiveRunState): void {
		const poll = () => {
			if (this.activeRuns.get(active.taskId) !== active || this.disposed) {
				return;
			}
			const pending = this.pendingApprovals(active);
			if (pending.length) {
				if (active.approvalTimer === undefined) {
					active.approvalTimer = this.setTimeoutFn(() => active.onApprovalTimeout(), this.approvalTimeoutMs);
				}
				if (active.run.status !== 'awaiting-approval') {
					active.run = { ...active.run, status: 'awaiting-approval' };
					this.options.records.update(active.run);
					this.options.observer?.onSettled?.(this.taskById(active.taskId) ?? active.task, active.run, {
						failed: false,
						awaitingApproval: true,
						error: 'The scheduled run is waiting for approval.'
					});
				}
			} else {
				if (active.approvalTimer !== undefined) {
					// Answered: the budget stops counting.
					this.clearTimeoutFn(active.approvalTimer);
					active.approvalTimer = undefined;
				}
				if (active.run.status === 'awaiting-approval') {
					// A person answered and the agent resumed in a new turn, so
					// the run has to be watched for its ending again.
					active.run = { ...active.run, status: 'running' };
					this.options.records.update(active.run);
					void this.whenSettled(this.taskById(active.taskId) ?? active.task, active);
				}
			}
			active.approvalWatch = this.setTimeoutFn(poll, this.approvalPollMs);
		};
		active.approvalWatch = this.setTimeoutFn(poll, this.approvalPollMs);
	}

	private pendingApprovals(active: IActiveRunState): readonly unknown[] {
		if (!active.sessionId) {
			return [];
		}
		return this.options.getRunSnapshot?.(active.sessionId)?.live?.approvals ?? [];
	}

	private clearApprovalWatch(active: IActiveRunState): void {
		if (active.approvalTimer !== undefined) {
			this.clearTimeoutFn(active.approvalTimer);
			active.approvalTimer = undefined;
		}
		if (active.approvalWatch !== undefined) {
			this.clearTimeoutFn(active.approvalWatch);
			active.approvalWatch = undefined;
		}
	}

	/**
	 * The approval budget ran out. The run is recorded as failed and the agent
	 * is stopped, so it cannot keep working after the record says it failed.
	 */
	private expireApproval(task: ICleanSlateScheduledTask, active: IActiveRunState): void {
		if (this.activeRuns.get(task.id) !== active) {
			return;
		}
		if (active.sessionId) {
			try {
				this.options.stopHostedRun?.(active.sessionId);
			} catch (error) {
				this.options.logger?.warn(`Unable to stop the scheduled run: ${errorMessage(error)}`);
			}
		}
		this.settleRun(task, active, {
			failed: true,
			awaitingApproval: false,
			status: 'failed',
			error: 'Failed run: the scheduled run needed approval and nobody answered in time.'
		});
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
			// The run finished its turn but an approval still needs a person.
			// The record shows it is waiting; the approval budget decides the
			// ending, so the run stays active.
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
		// A provider error or a missing credential surfaces on the live view.
		// Without this the host's catch would settle the run as completed.
		const failure = snapshot?.live?.error;
		if (failure) {
			this.settleRun(task, active, {
				failed: true,
				awaitingApproval: false,
				status: 'failed',
				error: failure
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
			this.clearApprovalWatch(active);
			this.activeRuns.delete(task.id);
		}
		const finalRun: ICleanSlateScheduledRunRecord = {
			...active.run,
			status: outcome.status,
			finishedAt: this.now(),
			summary: outcome.summary,
			error: outcome.error
		};
		active.run = finalRun;
		this.options.records.update(finalRun);
		this.options.observer?.onSettled?.(task, finalRun, outcome);
		if (!outcome.keepActive) {
			// Every ending re-arms the next occurrence, including a failed or
			// skipped one, or the task would only ever run once.
			this.scheduleTask(this.currentTask(task));
		}
	}

	private failBeforeStart(task: ICleanSlateScheduledTask, dueAt: number, trigger: 'scheduled' | 'manual', message: string): void {
		const record = this.appendRecord(task, dueAt, trigger, {
			status: 'failed',
			startedAt: this.now(),
			finishedAt: this.now(),
			error: message
		});
		this.options.observer?.onSettled?.(task, record, { failed: true, awaitingApproval: false, error: message });
		this.scheduleTask(this.currentTask(task));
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
	/** The definition the run started from, used when the task is gone. */
	readonly task: ICleanSlateScheduledTask;
	run: ICleanSlateScheduledRunRecord;
	readonly sessionId?: string;
	/** Armed only while an approval is pending. */
	approvalTimer?: ReturnType<typeof setTimeout>;
	/** Re-checks whether an approval is pending. */
	approvalWatch?: ReturnType<typeof setTimeout>;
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
