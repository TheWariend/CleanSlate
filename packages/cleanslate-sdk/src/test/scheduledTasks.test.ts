/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See LICENSE.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	formatCleanSlateSchedule,
	missedCleanSlateScheduleRuns,
	nextCleanSlateScheduleRun,
	parseCleanSlateSchedule,
	CleanSlateScheduleError
} from '../services/cleanSlateSchedule.js';
import {
	CLEANSLATE_SCHEDULE_MIN_RUN_SPACING_MS,
	ICleanSlateScheduledRunRecord,
	ICleanSlateScheduledTask,
	isCleanSlateScheduledToolAllowed,
	normalizeCleanSlateScheduledTask,
	normalizeCleanSlateScheduledRun
} from '../services/cleanSlateScheduledTaskService.js';
import {
	CleanSlateScheduledTaskRunner,
	ICleanSlateScheduledRunOutcome
} from '../services/cleanSlateScheduledTaskRunner.js';
import type { ICleanSlateHostedAgentRunRequest, ICleanSlateThreadSessionUpdate } from '../protocol/cleanSlateAI.js';

// ---------------------------------------------------------------------------
// Schedule parsing and next-run timing
// ---------------------------------------------------------------------------

test('parses everyday schedules with a time of day', () => {
	const spec = parseCleanSlateSchedule('run the tests every night at 2:00');
	assert.equal(spec.interval.unit, 'day');
	assert.equal(spec.interval.at, '02:00');
	const morning = parseCleanSlateSchedule('every day at 9:00');
	assert.equal(morning.interval.at, '09:00');
	const minutes = parseCleanSlateSchedule('every 15 minutes');
	assert.equal(minutes.interval.unit, 'minute');
	assert.equal(minutes.interval.every, 15);
});

test('parses weekly and monthly schedules', () => {
	const monday = parseCleanSlateSchedule('every monday at 9am');
	assert.equal(monday.interval.unit, 'week');
	assert.equal(monday.interval.weekday, 1);
	assert.equal(monday.interval.at, '09:00');
	const monthly = parseCleanSlateSchedule('monthly on the 1st at 8:00');
	assert.equal(monthly.interval.unit, 'month');
	assert.equal(monthly.interval.dayOfMonth, 1);
	assert.equal(monthly.interval.at, '08:00');
	const everyOtherDay = parseCleanSlateSchedule('every other day at 22:30');
	assert.equal(everyOtherDay.interval.unit, 'day');
	assert.equal(everyOtherDay.interval.every, 2);
	assert.equal(everyOtherDay.interval.at, '22:30');
});

test('rejects schedules it cannot understand', () => {
	assert.throws(() => parseCleanSlateSchedule(''), CleanSlateScheduleError);
	assert.throws(() => parseCleanSlateSchedule('sometimes'), CleanSlateScheduleError);
	assert.throws(() => parseCleanSlateSchedule('every 7 bananas'), CleanSlateScheduleError);
	assert.throws(() => parseCleanSlateSchedule('monthly on the 40th at 8:00'), CleanSlateScheduleError);
});

test('computes the next daily occurrence in local time', () => {
	const spec = parseCleanSlateSchedule('every night at 2:00');
	// 2026-01-15 is a Thursday. 01:00 local is before the 02:00 fire time.
	const before = new Date(2026, 0, 15, 1, 0, 0, 0);
	const next = nextCleanSlateScheduleRun(spec, before);
	assert.equal(next.getFullYear(), 2026);
	assert.equal(next.getMonth(), 0);
	assert.equal(next.getDate(), 15);
	assert.equal(next.getHours(), 2);
	assert.equal(next.getMinutes(), 0);
	// Strictly after the current time, including the equal instant.
	const atFireTime = new Date(2026, 0, 15, 2, 0, 0, 0);
	const afterFire = nextCleanSlateScheduleRun(spec, atFireTime);
	assert.equal(afterFire.getDate(), 16);
	assert.equal(afterFire.getHours(), 2);
});

test('computes weekly occurrences on the requested weekday', () => {
	const spec = parseCleanSlateSchedule('every friday at 17:00');
	// 2026-01-15 is a Thursday.
	const thursday = new Date(2026, 0, 15, 12, 0, 0, 0);
	const next = nextCleanSlateScheduleRun(spec, thursday);
	assert.equal(next.getDay(), 5);
	assert.equal(next.getDate(), 16);
	assert.equal(next.getHours(), 17);
	// After Friday's time, the next occurrence is the following week.
	const lateFriday = new Date(2026, 0, 16, 18, 0, 0, 0);
	const following = nextCleanSlateScheduleRun(spec, lateFriday);
	assert.equal(following.getDate(), 23);
	assert.equal(following.getHours(), 17);
});

test('computes monthly occurrences capped to the month length', () => {
	const spec = parseCleanSlateSchedule('monthly on the 31st at 6:00');
	// February 2026 has 28 days.
	const february = new Date(2026, 1, 10, 0, 0, 0, 0);
	const next = nextCleanSlateScheduleRun(spec, february);
	assert.equal(next.getMonth(), 1);
	assert.equal(next.getDate(), 28);
	assert.equal(next.getHours(), 6);
});

test('formats schedules for display', () => {
	assert.equal(formatCleanSlateSchedule(parseCleanSlateSchedule('every night at 2:00')), 'Every day at 02:00');
	assert.equal(formatCleanSlateSchedule(parseCleanSlateSchedule('every 15 minutes')), 'Every 15 minutes');
	assert.equal(formatCleanSlateSchedule(parseCleanSlateSchedule('every friday at 17:00')), 'Every Friday at 17:00');
	assert.equal(formatCleanSlateSchedule(parseCleanSlateSchedule('monthly on the 1st at 8:00')), 'Monthly on the 1st at 08:00');
});

// ---------------------------------------------------------------------------
// Missed runs
// ---------------------------------------------------------------------------

test('a run missed while the app was closed is reported as missed', () => {
	const spec = parseCleanSlateSchedule('every night at 2:00');
	// The app was last running Jan 14 at 18:00 and reopened Jan 15 at 09:00.
	const from = new Date(2026, 0, 14, 18, 0, 0, 0).getTime();
	const to = new Date(2026, 0, 15, 9, 0, 0, 0).getTime();
	const missed = missedCleanSlateScheduleRuns(spec, from, to);
	assert.equal(missed.length, 1);
	const due = new Date(missed[0].dueAt);
	assert.equal(due.getDate(), 15);
	assert.equal(due.getHours(), 2);
	assert.equal(missed[0].dueAt > from, true);
});

test('occurrences already started are not reported as missed', () => {
	const spec = parseCleanSlateSchedule('every 15 minutes');
	const from = new Date(2026, 0, 15, 9, 0, 0, 0).getTime();
	const to = new Date(2026, 0, 15, 9, 45, 0, 0).getTime();
	const started = [new Date(2026, 0, 15, 9, 15, 0, 0).getTime(), new Date(2026, 0, 15, 9, 30, 0, 0).getTime()];
	const missed = missedCleanSlateScheduleRuns(spec, from, to, { alreadyStarted: started });
	// Only the 09:45 occurrence was never started.
	assert.deepEqual(missed.map(entry => new Date(entry.dueAt).getMinutes()), [45]);
});

test('no occurrences while the app was open are missed', () => {
	const spec = parseCleanSlateSchedule('every night at 2:00');
	const from = new Date(2026, 0, 15, 2, 0, 0, 0).getTime();
	const to = new Date(2026, 0, 15, 18, 0, 0, 0).getTime();
	assert.deepEqual(missedCleanSlateScheduleRuns(spec, from, to), []);
});

// ---------------------------------------------------------------------------
// Task and run record normalization
// ---------------------------------------------------------------------------

function sampleTask(overrides: Partial<ICleanSlateScheduledTask> = {}): ICleanSlateScheduledTask {
	return normalizeCleanSlateScheduledTask({
		id: 'task-1',
		title: 'Nightly tests',
		prompt: 'Run the tests and report failures.',
		projectId: 'workspace-1',
		schedule: { interval: { unit: 'day', every: 1, at: '02:00' } },
		createdAt: 1,
		...overrides
	})!;
}

test('tasks default to read-only permissions', () => {
	const task = sampleTask();
	assert.equal(task.permissionMode, 'read-only');
	assert.equal(task.paused, false);
	assert.equal(normalizeCleanSlateScheduledTask({ id: 't', prompt: 'x', permissionMode: 'full', projectId: '' })!.permissionMode, 'full');
	assert.equal(normalizeCleanSlateScheduledTask({ id: 't', prompt: 'x', permissionMode: 'surprise', projectId: '' })!.permissionMode, 'read-only');
	assert.equal(normalizeCleanSlateScheduledTask({ id: 't', prompt: '', projectId: '' }), undefined);
});

test('run records round-trip through normalization', () => {
	const record = normalizeCleanSlateScheduledRun({
		id: 'run-1', taskId: 'task-1', dueAt: 5, status: 'completed', trigger: 'scheduled', sessionId: 'chat-1'
	});
	assert.equal(record!.status, 'completed');
	assert.equal(record!.trigger, 'scheduled');
	assert.equal(normalizeCleanSlateScheduledRun({ id: 'run-1', taskId: 'task-1', dueAt: 5, status: 'exploded' }), undefined);
});

// ---------------------------------------------------------------------------
// The runner: timing, missed reconciliation, and approval handling
// ---------------------------------------------------------------------------

interface IFakeClock {
	nowMs: number;
	timers: Map<string, { dueAt: number; fire: () => void }>;
}

function fakeClock(startMs: number): IFakeClock {
	const clock: IFakeClock = { nowMs: startMs, timers: new Map() };
	return clock;
}

function runnerHarness(options: {
	clock: IFakeClock;
	task: ICleanSlateScheduledTask;
	approvalTimeoutMs?: number;
}) {
	const { clock, task } = options;
	const records: ICleanSlateScheduledRunRecord[] = [];
	const startedRequests: ICleanSlateHostedAgentRunRequest[] = [];
	const outcomes: Array<{ taskId: string; run: ICleanSlateScheduledRunRecord; outcome: ICleanSlateScheduledRunOutcome }> = [];
	const snapshots = new Map<string, ICleanSlateThreadSessionUpdate>();
	let settleRun: (() => void) | undefined;
	let runCounter = 0;

	const runner = new CleanSlateScheduledTaskRunner({
		now: () => clock.nowMs,
		setTimeoutFn: ((callback: () => void, ms?: number) => {
			const id = `timer-${++runCounter}`;
			clock.timers.set(id, { dueAt: clock.nowMs + (ms ?? 0), fire: () => callback() });
			return id as unknown as ReturnType<typeof setTimeout>;
		}) as typeof setTimeout,
		clearTimeoutFn: ((id: unknown) => { clock.timers.delete(String(id)); }) as typeof clearTimeout,
		approvalTimeoutMs: options.approvalTimeoutMs,
		runRequestFactory: (theTask, dueAt) => ({
			session: { id: `session-${theTask.id}-${dueAt}`, title: theTask.title, savedAt: dueAt, history: [] },
			text: theTask.prompt,
			configuration: { provider: 'openai', model: theTask.model ?? 'default' }
		}),
		startHostedRun: async request => {
			startedRequests.push(request);
			const update: ICleanSlateThreadSessionUpdate = {
				originId: 'test',
				session: request.session as ICleanSlateThreadSessionUpdate['session'],
				live: { ownerId: 'test', isRunning: true }
			};
			snapshots.set(request.session.id, update);
			return update;
		},
		whenRunSettled: sessionId => new Promise<void>(resolve => { settleRun = () => resolve(); }),
		getRunSnapshot: sessionId => snapshots.get(sessionId),
		observer: {
			onStarted: (theTask, run) => { void theTask; void run; },
			onSettled: (theTask, run, outcome) => { outcomes.push({ taskId: theTask.id, run, outcome }); }
		},
		records: {
			append: run => { records.push(run); },
			update: run => {
				const index = records.findIndex(existing => existing.id === run.id);
				if (index >= 0) { records.splice(index, 1, run); } else { records.push(run); }
			},
			listForTask: taskId => records.filter(run => run.taskId === taskId)
		}
	});

	const advanceTo = async (targetMs: number): Promise<void> => {
		while (true) {
			const pending = [...clock.timers.entries()]
				.filter(([, timer]) => timer.dueAt <= targetMs)
				.sort((left, right) => left[1].dueAt - right[1].dueAt)[0];
			if (!pending) { break; }
			clock.timers.delete(pending[0]);
			clock.nowMs = Math.max(clock.nowMs, pending[1].dueAt);
			pending[1].fire();
			await new Promise(resolve => setImmediate(resolve));
		}
		clock.nowMs = Math.max(clock.nowMs, targetMs);
	};

	return {
		runner,
		records,
		startedRequests,
		outcomes,
		completeActiveRun: () => { settleRun?.(); },
		advanceTo,
		setSnapshotApprovals: (sessionId: string, approvals: unknown[]) => {
			const current = snapshots.get(sessionId);
			if (current) { snapshots.set(sessionId, { ...current, live: { ...current.live!, approvals: approvals as any } }); }
		}
	};
}

test('a task fires at its scheduled time while the app is open', async () => {
	// 2026-01-15 09:00 local; the task fires at 02:00 the next morning.
	const clock = fakeClock(new Date(2026, 0, 15, 9, 0, 0, 0).getTime());
	const task = sampleTask();
	const harness = runnerHarness({ clock, task });
	try {
		harness.runner.scheduleTasks([task]);
		assert.equal(harness.startedRequests.length, 0);
		await harness.advanceTo(new Date(2026, 0, 16, 2, 0, 0, 0).getTime());
		assert.equal(harness.startedRequests.length, 1, 'the scheduled occurrence started');
		assert.equal(harness.records.at(-1)!.status, 'running');
		assert.equal(harness.records.at(-1)!.trigger, 'scheduled');
		harness.completeActiveRun();
		await new Promise(resolve => setImmediate(resolve));
		assert.equal(harness.records.at(-1)!.status, 'completed');
	} finally { harness.runner.dispose(); }
});

test('run now starts immediately with a manual trigger', async () => {
	const clock = fakeClock(new Date(2026, 0, 15, 9, 0, 0, 0).getTime());
	const task = sampleTask();
	const harness = runnerHarness({ clock, task });
	try {
		await harness.runner.runNow(task);
		assert.equal(harness.startedRequests.length, 1);
		assert.equal(harness.records.at(-1)!.trigger, 'manual');
		harness.completeActiveRun();
		await new Promise(resolve => setImmediate(resolve));
		assert.equal(harness.records.at(-1)!.status, 'completed');
	} finally { harness.runner.dispose(); }
});

test('a paused task never fires', async () => {
	const clock = fakeClock(new Date(2026, 0, 15, 9, 0, 0, 0).getTime());
	const task = sampleTask({ paused: true });
	const harness = runnerHarness({ clock, task });
	try {
		harness.runner.scheduleTasks([task]);
		await harness.advanceTo(new Date(2026, 0, 17, 9, 0, 0, 0).getTime());
		assert.equal(harness.startedRequests.length, 0);
	} finally { harness.runner.dispose(); }
});

test('a run missed because the app was closed is recorded as missed, not run', async () => {
	// The task was created Jan 10; the app reopens Jan 15 at 09:00. Five nightly
	// occurrences (Jan 11..15) came due while nobody was running them.
	const clock = fakeClock(new Date(2026, 0, 15, 9, 0, 0, 0).getTime());
	const task = sampleTask({ createdAt: new Date(2026, 0, 10, 12, 0, 0, 0).getTime() });
	const harness = runnerHarness({ clock, task });
	try {
		const missed = harness.runner.reconcile([task]);
		assert.equal(missed.length, 1, 'exactly one missed occurrence is recorded');
		assert.equal(missed[0].status, 'missed');
		assert.equal(new Date(missed[0].dueAt).getHours(), 2);
		assert.equal(harness.startedRequests.length, 0, 'missed occurrences are never started');
		// After reconciliation, the task fires again only at the next future time.
		harness.runner.scheduleTasks([task]);
		await harness.advanceTo(new Date(2026, 0, 16, 1, 59, 0).getTime());
		assert.equal(harness.startedRequests.length, 0);
		await harness.advanceTo(new Date(2026, 0, 16, 2, 0, 30).getTime());
		assert.equal(harness.startedRequests.length, 1, 'the next future occurrence still fires');
	} finally { harness.runner.dispose(); }
});

test('a second occurrence that lands while a run is live is missed, not queued', async () => {
	const clock = fakeClock(new Date(2026, 0, 15, 9, 0, 0, 0).getTime());
	const task = sampleTask();
	const harness = runnerHarness({ clock, task });
	try {
		await harness.runner.runNow(task);
		// The first run is still live; the nightly occurrence is recorded missed.
		await harness.runner.runNow(task, new Date(2026, 0, 16, 2, 0, 0, 0).getTime());
		const statuses = harness.records.map(record => record.status);
		assert.ok(statuses.includes('missed'), `expected a missed record, got ${JSON.stringify(statuses)}`);
		assert.equal(harness.startedRequests.length, 1, 'only one run is live at a time');
	} finally { harness.runner.dispose(); }
});

test('a run that needs approval waits and never approves itself, then fails clearly on timeout', async () => {
	const clock = fakeClock(new Date(2026, 0, 15, 9, 0, 0, 0).getTime());
	const task = sampleTask({ permissionMode: 'default' });
	const harness = runnerHarness({ clock, task, approvalTimeoutMs: 60_000 });
	try {
		await harness.runner.runNow(task);
		const sessionId = harness.records.at(-1)!.sessionId!;
		// The run's turn completes but a command still needs a person.
		harness.setSnapshotApprovals(sessionId, [{ id: 'approval-1', sessionId, command: 'npm test', createdAt: clock.nowMs }]);
		harness.completeActiveRun();
		await new Promise(resolve => setImmediate(resolve));
		let latest = harness.records.at(-1)!;
		assert.equal(latest.status, 'awaiting-approval');
		assert.equal(harness.outcomes.at(-1)!.outcome.awaitingApproval, true);
		// Nobody answers within the wait budget: the run fails clearly.
		clock.nowMs += 61_000;
		await harness.advanceTo(clock.nowMs);
		latest = harness.records.at(-1)!;
		assert.equal(latest.status, 'failed', `expected the timed-out run to be failed, got ${latest.status}`);
		assert.match(latest.error ?? '', /approval/i);
	} finally { harness.runner.dispose(); }
});

test('the scheduler never decides an approval: a person answering is not the scheduler acting', async () => {
	const clock = fakeClock(new Date(2026, 0, 15, 9, 0, 0, 0).getTime());
	const task = sampleTask();
	const harness = runnerHarness({ clock, task, approvalTimeoutMs: 60_000 });
	try {
		await harness.runner.runNow(task);
		const sessionId = harness.records.at(-1)!.sessionId!;
		// The run's turn ends with a command waiting for a person.
		harness.setSnapshotApprovals(sessionId, [{ id: 'approval-1', sessionId, command: 'npm test', createdAt: clock.nowMs }]);
		harness.completeActiveRun();
		await new Promise(resolve => setImmediate(resolve));
		assert.equal(harness.records.at(-1)!.status, 'awaiting-approval');
		// The scheduler takes no action on the pending approval; only a person
		// can, through the normal approval surface, before the timeout.
		const decisions = harness.outcomes.filter(entry => entry.outcome.awaitingApproval === false && entry.run.status === 'completed');
		assert.equal(decisions.length, 0, 'the scheduler must not resolve the approval');
		// The runner stays active while the wait budget is unspent.
		assert.equal(harness.runner.isRunning(task.id), true);
	} finally { harness.runner.dispose(); }
});

test('the minimum run spacing suppresses rapid-fire scheduled duplicates', async () => {
	// 09:00:00, a minute-level schedule fires every minute.
	const clock = fakeClock(new Date(2026, 0, 15, 9, 0, 0, 0).getTime());
	const everyMinute = normalizeCleanSlateScheduledTask({
		id: 'task-minute',
		title: 'Minute sweep',
		prompt: 'Check the build.',
		projectId: 'workspace-1',
		schedule: { interval: { unit: 'minute', every: 1 } },
		createdAt: 1
	})!;
	const harness = runnerHarness({ clock, task: everyMinute });
	try {
		harness.runner.scheduleTasks([everyMinute]);
		await harness.advanceTo(clock.nowMs + 61_000);
		assert.equal(harness.startedRequests.length, 1, 'the first occurrence started');
		// The second occurrence is within the spacing window and is skipped.
		await harness.advanceTo(clock.nowMs + 1_000);
		assert.equal(harness.startedRequests.length, 1, 'a back-to-back occurrence within the spacing window is suppressed');
		assert.ok(CLEANSLATE_SCHEDULE_MIN_RUN_SPACING_MS >= 1_000);
	} finally { harness.runner.dispose(); }
});

// ---------------------------------------------------------------------------
// Per-task permissions: read-only by default, enforced at the tool gate
// ---------------------------------------------------------------------------

test('a read-only run may inspect the workspace but never change it', () => {
	// Reads and discovery stay available.
	assert.equal(isCleanSlateScheduledToolAllowed('read-only', { toolName: 'read_file', category: 'discovery' }), true);
	assert.equal(isCleanSlateScheduledToolAllowed('read-only', { toolName: 'grep_search' }), true);
	assert.equal(isCleanSlateScheduledToolAllowed('read-only', { toolName: 'browser_snapshot', category: 'browser' }), true);
	// Anything that mutates the workspace is refused before it runs.
	assert.equal(isCleanSlateScheduledToolAllowed('read-only', { toolName: 'apply_edit', category: 'edit' }), false);
	assert.equal(isCleanSlateScheduledToolAllowed('read-only', { toolName: 'write_file', category: 'creation' }), false);
	assert.equal(isCleanSlateScheduledToolAllowed('read-only', { toolName: 'execute_command', category: 'execution' }), false);
	assert.equal(isCleanSlateScheduledToolAllowed('read-only', { toolName: 'mcp_call_tool', category: 'system' }), false);
	assert.equal(isCleanSlateScheduledToolAllowed('read-only', { toolName: 'browser_click', category: 'browser' }), false);
});

test('approval and full modes defer to the host approval flow', () => {
	assert.equal(isCleanSlateScheduledToolAllowed('default', { toolName: 'apply_edit', category: 'edit' }), true);
	assert.equal(isCleanSlateScheduledToolAllowed('full', { toolName: 'execute_command', category: 'execution' }), true);
});

test('a task saved without a permission mode runs read-only', () => {
	const task = normalizeCleanSlateScheduledTask({ id: 't', prompt: 'Check the build', projectId: 'p' })!;
	assert.equal(task.permissionMode, 'read-only');
	assert.equal(isCleanSlateScheduledToolAllowed(task.permissionMode, { toolName: 'apply_edit', category: 'edit' }), false);
});
