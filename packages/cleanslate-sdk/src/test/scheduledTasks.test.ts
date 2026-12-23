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
	cleanSlateScheduledSessionId,
	isCleanSlateScheduledSessionId,
	isCleanSlateScheduledToolAllowed,
	normalizeCleanSlateScheduledTask,
	normalizeCleanSlateScheduledRun,
	scheduledTaskIdFromSessionId
} from '../services/cleanSlateScheduledTaskService.js';
import {
	CLEANSLATE_SCHEDULE_LATE_TOLERANCE_MS,
	CLEANSLATE_SCHEDULE_MAX_TIMER_DELAY_MS,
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

test('parses a weekday set instead of silently keeping only the first day', () => {
	const weekdays = parseCleanSlateSchedule('every weekday at 9am');
	assert.equal(weekdays.interval.unit, 'week');
	assert.deepEqual(weekdays.interval.weekdays, [1, 2, 3, 4, 5]);
	const weekend = parseCleanSlateSchedule('every weekend at 10:00');
	assert.deepEqual(weekend.interval.weekdays, [0, 6]);
});

test('parses several named weekdays instead of silently keeping only the first', () => {
	const spec = parseCleanSlateSchedule('every monday and wednesday at 9am');
	assert.equal(spec.interval.unit, 'week');
	assert.deepEqual(spec.interval.weekdays, [1, 3]);
	assert.equal(spec.interval.at, '09:00');
	// A single named day keeps the single-day shape.
	const single = parseCleanSlateSchedule('every monday at 9am');
	assert.equal(single.interval.weekday, 1);
	assert.equal(single.interval.weekdays, undefined);
});

test('keeps every time of day instead of silently keeping only the first', () => {
	const spec = parseCleanSlateSchedule('every day at 9am and 5pm');
	assert.equal(spec.interval.unit, 'day');
	assert.deepEqual(spec.interval.times, ['09:00', '17:00']);
	// `at` still carries the first time so older readers keep working.
	assert.equal(spec.interval.at, '09:00');
	const weekly = parseCleanSlateSchedule('every monday at 9:00 and 17:00');
	assert.deepEqual(weekly.interval.times, ['09:00', '17:00']);
	assert.equal(weekly.interval.weekday, 1);
	// One time keeps the single-time shape.
	const single = parseCleanSlateSchedule('every day at 9am');
	assert.equal(single.interval.times, undefined);
	assert.equal(single.interval.at, '09:00');
});

test('fires at every time of day in one schedule', () => {
	const spec = parseCleanSlateSchedule('every day at 9am and 5pm');
	const morning = new Date(2026, 0, 15, 8, 0, 0, 0);
	const first = nextCleanSlateScheduleRun(spec, morning);
	assert.equal(first.getDate(), 15);
	assert.equal(first.getHours(), 9);
	const afterMorning = nextCleanSlateScheduleRun(spec, first);
	assert.equal(afterMorning.getDate(), 15);
	assert.equal(afterMorning.getHours(), 17);
	const afterEvening = nextCleanSlateScheduleRun(spec, afterMorning);
	assert.equal(afterEvening.getDate(), 16);
	assert.equal(afterEvening.getHours(), 9);
});

test('honours "except" instead of turning it into the excluded day', () => {
	const exceptSunday = parseCleanSlateSchedule('every day except sunday at 9am');
	assert.equal(exceptSunday.interval.unit, 'week');
	assert.deepEqual(exceptSunday.interval.weekdays, [1, 2, 3, 4, 5, 6]);
	assert.equal(exceptSunday.interval.at, '09:00');
	// The reported bug: this used to become "every Sunday".
	assert.ok(!exceptSunday.interval.weekdays?.includes(0));

	const exceptFriday = parseCleanSlateSchedule('every weekday except friday at 9am');
	assert.deepEqual(exceptFriday.interval.weekdays, [1, 2, 3, 4]);

	const excluding = parseCleanSlateSchedule('every day excluding saturday and sunday at 8:00');
	assert.deepEqual(excluding.interval.weekdays, [1, 2, 3, 4, 5]);

	assert.throws(() => parseCleanSlateSchedule('every day except every day at 9am'), CleanSlateScheduleError);
});

test('unions a weekday keyword with named days', () => {
	const withSaturday = parseCleanSlateSchedule('every weekday and saturday at 9am');
	assert.deepEqual(withSaturday.interval.weekdays, [1, 2, 3, 4, 5, 6]);
	const weekendAndMonday = parseCleanSlateSchedule('every weekend and monday at 10:00');
	assert.deepEqual(weekendAndMonday.interval.weekdays, [0, 1, 6]);
});

test('keeps every day of the month instead of silently keeping only the first', () => {
	const spec = parseCleanSlateSchedule('every 1st and 15th at 8:00');
	assert.equal(spec.interval.unit, 'month');
	assert.deepEqual(spec.interval.daysOfMonth, [1, 15]);
	assert.equal(spec.interval.at, '08:00');
	const single = parseCleanSlateSchedule('monthly on the 1st at 8:00');
	assert.equal(single.interval.dayOfMonth, 1);
	assert.equal(single.interval.daysOfMonth, undefined);
});

test('rejects an nth weekday with a clear message instead of running every week', () => {
	assert.throws(() => parseCleanSlateSchedule('first monday of the month at 9am'), (error: unknown) => {
		assert.ok(error instanceof CleanSlateScheduleError);
		assert.match(error.message, /first monday/i);
		assert.match(error.message, /day of the month/i);
		return true;
	});
	assert.throws(() => parseCleanSlateSchedule('last friday of the month at 17:00'), CleanSlateScheduleError);
});

test('honours "every N weeks" for a multi-weekday schedule', () => {
	const spec = parseCleanSlateSchedule('every 2 weeks on monday and friday at 9am');
	assert.equal(spec.interval.unit, 'week');
	assert.equal(spec.interval.every, 2);
	assert.deepEqual(spec.interval.weekdays, [1, 5]);
	// 2026-01-15 is a Thursday. Both days of the following week are in the
	// skipped cycle, so the first run is Monday the 19th.
	const thursday = new Date(2026, 0, 15, 12, 0, 0, 0);
	const monday = nextCleanSlateScheduleRun(spec, thursday);
	assert.equal(monday.getDay(), 1);
	assert.equal(monday.getDate(), 19);
	// Friday of the same cycle still fires: the cycle is two weeks, not one day.
	const friday = nextCleanSlateScheduleRun(spec, monday);
	assert.equal(friday.getDay(), 5);
	assert.equal(friday.getDate(), 23);
	// The whole next week is skipped, so the run after that is two weeks on.
	const afterFriday = nextCleanSlateScheduleRun(spec, friday);
	assert.equal(afterFriday.getDay(), 1);
	assert.equal(afterFriday.getDate(), 2);
	assert.equal(afterFriday.getMonth(), 1);
	// The reported bug: a weekly schedule would have fired on the 26th.
	assert.notEqual(afterFriday.getDate(), 26);
});

test('rejects schedules it cannot understand', () => {
	assert.throws(() => parseCleanSlateSchedule(''), CleanSlateScheduleError);
	assert.throws(() => parseCleanSlateSchedule('sometimes'), CleanSlateScheduleError);
	assert.throws(() => parseCleanSlateSchedule('every 7 bananas'), CleanSlateScheduleError);
	assert.throws(() => parseCleanSlateSchedule('monthly on the 40th at 8:00'), CleanSlateScheduleError);
	// An "every …" clause it cannot read must not fall through to daily.
	assert.throws(() => parseCleanSlateSchedule('every blue moon at 9am'), CleanSlateScheduleError);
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

test('computes the next occurrence across a weekday set', () => {
	const spec = parseCleanSlateSchedule('every monday and wednesday at 9am');
	// 2026-01-15 is a Thursday, so the next listed day is Monday the 19th.
	const thursday = new Date(2026, 0, 15, 12, 0, 0, 0);
	const monday = nextCleanSlateScheduleRun(spec, thursday);
	assert.equal(monday.getDay(), 1);
	assert.equal(monday.getDate(), 19);
	assert.equal(monday.getHours(), 9);
	// From Monday after 09:00 the next listed day is Wednesday.
	const wednesday = nextCleanSlateScheduleRun(spec, new Date(2026, 0, 19, 10, 0, 0, 0));
	assert.equal(wednesday.getDay(), 3);
	assert.equal(wednesday.getDate(), 21);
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
	assert.equal(
		formatCleanSlateSchedule(parseCleanSlateSchedule('every monday and wednesday at 9am')),
		'Every Monday and Wednesday at 09:00'
	);
	// Several times of day are shown together, not just the first.
	assert.equal(
		formatCleanSlateSchedule(parseCleanSlateSchedule('every day at 9am and 5pm')),
		'Every day at 09:00 and 17:00'
	);
	assert.equal(
		formatCleanSlateSchedule(parseCleanSlateSchedule('every 2 weeks on monday and friday at 9am')),
		'Every 2 weeks on Monday and Friday at 09:00'
	);
	assert.equal(
		formatCleanSlateSchedule(parseCleanSlateSchedule('every 1st and 15th at 8:00')),
		'Monthly on the 1st and 15th at 08:00'
	);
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
	// A run left running by a process that quit is recorded as interrupted.
	assert.equal(normalizeCleanSlateScheduledRun({ id: 'run-2', taskId: 'task-1', dueAt: 5, status: 'interrupted' })!.status, 'interrupted');
});

test('scheduled session ids carry the task id so the mode survives a restart', () => {
	const sessionId = cleanSlateScheduledSessionId('task-abc', '11111111-2222-3333-4444-555555555555');
	assert.equal(isCleanSlateScheduledSessionId(sessionId), true);
	assert.equal(scheduledTaskIdFromSessionId(sessionId), 'task-abc');
	assert.equal(isCleanSlateScheduledSessionId('chat-1'), false);
	assert.equal(scheduledTaskIdFromSessionId('chat-1'), undefined);
});

// ---------------------------------------------------------------------------
// The runner: timing, missed reconciliation, and approval handling
// ---------------------------------------------------------------------------

interface IFakeClock {
	nowMs: number;
	timers: Map<string, { dueAt: number; fire: () => void }>;
}

function fakeClock(startMs: number): IFakeClock {
	return { nowMs: startMs, timers: new Map() };
}

function runnerHarness(options: {
	clock: IFakeClock;
	task: ICleanSlateScheduledTask;
	approvalTimeoutMs?: number;
	approvalPollMs?: number;
}) {
	const { clock, task } = options;
	const records: ICleanSlateScheduledRunRecord[] = [];
	const startedRequests: ICleanSlateHostedAgentRunRequest[] = [];
	const stoppedSessions: string[] = [];
	const outcomes: Array<{ taskId: string; run: ICleanSlateScheduledRunRecord; outcome: ICleanSlateScheduledRunOutcome }> = [];
	const snapshots = new Map<string, ICleanSlateThreadSessionUpdate>();
	const settleResolvers: Array<() => void> = [];
	let timerCounter = 0;

	const runner = new CleanSlateScheduledTaskRunner({
		now: () => clock.nowMs,
		setTimeoutFn: ((callback: () => void, ms?: number) => {
			const id = `timer-${++timerCounter}`;
			clock.timers.set(id, { dueAt: clock.nowMs + (ms ?? 0), fire: () => callback() });
			return id as unknown as ReturnType<typeof setTimeout>;
		}) as typeof setTimeout,
		clearTimeoutFn: ((id: unknown) => { clock.timers.delete(String(id)); }) as typeof clearTimeout,
		approvalTimeoutMs: options.approvalTimeoutMs,
		approvalPollMs: options.approvalPollMs,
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
		whenRunSettled: () => new Promise<void>(resolve => { settleResolvers.push(resolve); }),
		getRunSnapshot: sessionId => snapshots.get(sessionId),
		stopHostedRun: sessionId => { stoppedSessions.push(sessionId); },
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
		stoppedSessions,
		outcomes,
		/** Resolves every pending settle promise, as the host does when a turn ends. */
		completeActiveRun: () => { for (const resolve of settleResolvers.splice(0)) { resolve(); } },
		advanceTo,
		latest: () => records.at(-1)!,
		setSnapshotApprovals: (sessionId: string, approvals: unknown[]) => {
			const current = snapshots.get(sessionId);
			if (current) { snapshots.set(sessionId, { ...current, live: { ...current.live!, approvals: approvals as any } }); }
		},
		setSnapshotError: (sessionId: string, error: string | undefined) => {
			const current = snapshots.get(sessionId);
			if (current) { snapshots.set(sessionId, { ...current, live: { ...current.live!, error } }); }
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
		assert.equal(harness.latest().status, 'running');
		assert.equal(harness.latest().trigger, 'scheduled');
		harness.completeActiveRun();
		await new Promise(resolve => setImmediate(resolve));
		assert.equal(harness.latest().status, 'completed');
	} finally { harness.runner.dispose(); }
});

test('a repeating task arms the next occurrence after every run', async () => {
	const clock = fakeClock(new Date(2026, 0, 15, 9, 0, 0, 0).getTime());
	const task = sampleTask();
	const harness = runnerHarness({ clock, task });
	try {
		harness.runner.scheduleTasks([task]);
		await harness.advanceTo(new Date(2026, 0, 16, 2, 0, 0, 0).getTime());
		assert.equal(harness.startedRequests.length, 1);
		harness.completeActiveRun();
		await new Promise(resolve => setImmediate(resolve));
		assert.equal(harness.latest().status, 'completed');
		// The next night's occurrence must still be armed.
		await harness.advanceTo(new Date(2026, 0, 17, 2, 0, 0, 0).getTime());
		assert.equal(harness.startedRequests.length, 2, 'the task ran again the next night');
		harness.completeActiveRun();
		await new Promise(resolve => setImmediate(resolve));
		assert.equal(harness.latest().status, 'completed');
		// And a third time, so the re-arm is not a one-off.
		await harness.advanceTo(new Date(2026, 0, 18, 2, 0, 0, 0).getTime());
		assert.equal(harness.startedRequests.length, 3);
	} finally { harness.runner.dispose(); }
});

test('a repeating task arms the next occurrence after a failed run', async () => {
	const clock = fakeClock(new Date(2026, 0, 15, 9, 0, 0, 0).getTime());
	const task = sampleTask();
	const harness = runnerHarness({ clock, task });
	try {
		harness.runner.scheduleTasks([task]);
		await harness.advanceTo(new Date(2026, 0, 16, 2, 0, 0, 0).getTime());
		const sessionId = harness.latest().sessionId!;
		harness.setSnapshotError(sessionId, 'API key is missing.');
		harness.completeActiveRun();
		await new Promise(resolve => setImmediate(resolve));
		assert.equal(harness.latest().status, 'failed');
		await harness.advanceTo(new Date(2026, 0, 17, 2, 0, 0, 0).getTime());
		assert.equal(harness.startedRequests.length, 2, 'a failed run does not stop the schedule');
	} finally { harness.runner.dispose(); }
});

test('a monthly task does not fire immediately when the wait overflows a Node timer', async () => {
	// 2026-01-02 09:00; the next monthly occurrence is 2026-02-01 08:00, about
	// 30 days out, which is past the ~24.8 day Node timer limit.
	const clock = fakeClock(new Date(2026, 0, 2, 9, 0, 0, 0).getTime());
	const monthly = normalizeCleanSlateScheduledTask({
		id: 'task-monthly',
		title: 'Monthly report',
		prompt: 'Write the monthly report.',
		projectId: 'workspace-1',
		schedule: { interval: { unit: 'month', every: 1, at: '08:00', dayOfMonth: 1 } },
		createdAt: 1
	})!;
	const harness = runnerHarness({ clock, task: monthly });
	try {
		harness.runner.scheduleTasks([monthly]);
		// The armed timer is capped, so it cannot overflow and fire at once.
		const armed = [...clock.timers.values()];
		assert.equal(armed.length, 1);
		assert.ok(armed[0].dueAt - clock.nowMs <= CLEANSLATE_SCHEDULE_MAX_TIMER_DELAY_MS);
		// Firing the capped timer early must not start the run.
		await harness.advanceTo(armed[0].dueAt);
		assert.equal(harness.startedRequests.length, 0, 'the capped timer re-checks instead of running');
		// The real occurrence still fires on the 1st.
		await harness.advanceTo(new Date(2026, 1, 1, 8, 0, 0, 0).getTime());
		assert.equal(harness.startedRequests.length, 1);
		assert.equal(new Date(harness.latest().dueAt).getDate(), 1);
		assert.equal(new Date(harness.latest().dueAt).getMonth(), 1);
	} finally { harness.runner.dispose(); }
});

test('a long run that never asks for approval is not failed by the approval budget', async () => {
	const clock = fakeClock(new Date(2026, 0, 15, 9, 0, 0, 0).getTime());
	const task = sampleTask();
	const harness = runnerHarness({ clock, task, approvalTimeoutMs: 60_000, approvalPollMs: 1_000 });
	try {
		await harness.runner.runNow(task);
		// Eleven minutes pass with no approval pending: the run is still going.
		await harness.advanceTo(clock.nowMs + 11 * 60_000);
		assert.equal(harness.latest().status, 'running');
		assert.equal(harness.stoppedSessions.length, 0, 'a long run is never stopped by the budget');
		harness.completeActiveRun();
		await new Promise(resolve => setImmediate(resolve));
		assert.equal(harness.latest().status, 'completed');
	} finally { harness.runner.dispose(); }
});

test('a run due during sleep is recorded as missed instead of running late', async () => {
	const clock = fakeClock(new Date(2026, 0, 15, 9, 0, 0, 0).getTime());
	const task = sampleTask();
	const harness = runnerHarness({ clock, task });
	try {
		harness.runner.scheduleTasks([task]);
		const armed = [...clock.timers.values()];
		assert.equal(armed.length, 1);
		// The machine slept through the 02:00 occurrence and woke at 09:00.
		clock.nowMs = new Date(2026, 0, 16, 9, 0, 0, 0).getTime();
		assert.ok(clock.nowMs - armed[0].dueAt > CLEANSLATE_SCHEDULE_LATE_TOLERANCE_MS);
		armed[0].fire();
		await new Promise(resolve => setImmediate(resolve));
		assert.equal(harness.startedRequests.length, 0, 'the slept-through occurrence is never started');
		assert.equal(harness.latest().status, 'missed');
		assert.match(harness.latest().error ?? '', /asleep/i);
		// The next occurrence is still armed.
		await harness.advanceTo(new Date(2026, 0, 17, 2, 0, 0, 0).getTime());
		assert.equal(harness.startedRequests.length, 1);
	} finally { harness.runner.dispose(); }
});

test('run now starts immediately with a manual trigger', async () => {
	const clock = fakeClock(new Date(2026, 0, 15, 9, 0, 0, 0).getTime());
	const task = sampleTask();
	const harness = runnerHarness({ clock, task });
	try {
		await harness.runner.runNow(task);
		assert.equal(harness.startedRequests.length, 1);
		assert.equal(harness.latest().trigger, 'manual');
		harness.completeActiveRun();
		await new Promise(resolve => setImmediate(resolve));
		assert.equal(harness.latest().status, 'completed');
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
	const harness = runnerHarness({ clock, task, approvalTimeoutMs: 60_000, approvalPollMs: 1_000 });
	try {
		await harness.runner.runNow(task);
		const sessionId = harness.latest().sessionId!;
		// The run's turn completes but a command still needs a person.
		harness.setSnapshotApprovals(sessionId, [{ id: 'approval-1', sessionId, command: 'npm test', createdAt: clock.nowMs }]);
		harness.completeActiveRun();
		await new Promise(resolve => setImmediate(resolve));
		assert.equal(harness.latest().status, 'awaiting-approval');
		assert.equal(harness.outcomes.at(-1)!.outcome.awaitingApproval, true);
		// Nobody answers within the wait budget: the run fails clearly and the
		// agent is actually stopped, not left running behind a failed record.
		await harness.advanceTo(clock.nowMs + 61_000);
		assert.equal(harness.latest().status, 'failed', `expected the timed-out run to be failed, got ${harness.latest().status}`);
		assert.match(harness.latest().error ?? '', /approval/i);
		assert.deepEqual(harness.stoppedSessions, [sessionId], 'the agent is stopped when the budget runs out');
		assert.equal(harness.runner.isRunning(task.id), false);
	} finally { harness.runner.dispose(); }
});

test('the scheduler never decides an approval: a person answering is not the scheduler acting', async () => {
	const clock = fakeClock(new Date(2026, 0, 15, 9, 0, 0, 0).getTime());
	const task = sampleTask();
	const harness = runnerHarness({ clock, task, approvalTimeoutMs: 60_000, approvalPollMs: 1_000 });
	try {
		await harness.runner.runNow(task);
		const sessionId = harness.latest().sessionId!;
		// The run's turn ends with a command waiting for a person.
		harness.setSnapshotApprovals(sessionId, [{ id: 'approval-1', sessionId, command: 'npm test', createdAt: clock.nowMs }]);
		harness.completeActiveRun();
		await new Promise(resolve => setImmediate(resolve));
		assert.equal(harness.latest().status, 'awaiting-approval');
		// The scheduler takes no action on the pending approval; only a person
		// can, through the normal approval surface, before the timeout.
		const decisions = harness.outcomes.filter(entry => entry.outcome.awaitingApproval === false && entry.run.status === 'completed');
		assert.equal(decisions.length, 0, 'the scheduler must not resolve the approval');
		// The runner stays active while the wait budget is unspent.
		assert.equal(harness.runner.isRunning(task.id), true);
	} finally { harness.runner.dispose(); }
});

test('a run resumes and finishes once a person answers the approval', async () => {
	const clock = fakeClock(new Date(2026, 0, 15, 9, 0, 0, 0).getTime());
	const task = sampleTask({ permissionMode: 'default' });
	const harness = runnerHarness({ clock, task, approvalTimeoutMs: 60_000, approvalPollMs: 1_000 });
	try {
		await harness.runner.runNow(task);
		const sessionId = harness.latest().sessionId!;
		harness.setSnapshotApprovals(sessionId, [{ id: 'approval-1', sessionId, command: 'npm test', createdAt: clock.nowMs }]);
		harness.completeActiveRun();
		await new Promise(resolve => setImmediate(resolve));
		assert.equal(harness.latest().status, 'awaiting-approval');
		// A person answers: the approval disappears and the agent resumes.
		harness.setSnapshotApprovals(sessionId, []);
		await harness.advanceTo(clock.nowMs + 2_000);
		assert.equal(harness.latest().status, 'running', 'the answered run is watched again');
		harness.completeActiveRun();
		await new Promise(resolve => setImmediate(resolve));
		assert.equal(harness.latest().status, 'completed');
		assert.equal(harness.stoppedSessions.length, 0);
	} finally { harness.runner.dispose(); }
});

test('a provider error is recorded as failed with its reason, not as completed', async () => {
	const clock = fakeClock(new Date(2026, 0, 15, 9, 0, 0, 0).getTime());
	const task = sampleTask();
	const harness = runnerHarness({ clock, task });
	try {
		await harness.runner.runNow(task);
		harness.setSnapshotError(harness.latest().sessionId!, 'Sign in to continue.');
		harness.completeActiveRun();
		await new Promise(resolve => setImmediate(resolve));
		assert.equal(harness.latest().status, 'failed');
		assert.equal(harness.latest().error, 'Sign in to continue.');
		assert.equal(harness.outcomes.at(-1)!.outcome.failed, true);
	} finally { harness.runner.dispose(); }
});

test('a run that cannot start is recorded as failed with the reason', async () => {
	const clock = fakeClock(new Date(2026, 0, 15, 9, 0, 0, 0).getTime());
	const task = sampleTask();
	const records: ICleanSlateScheduledRunRecord[] = [];
	const runner = new CleanSlateScheduledTaskRunner({
		now: () => clock.nowMs,
		setTimeoutFn: ((callback: () => void, ms?: number) => {
			const id = `timer-${Math.random()}`;
			clock.timers.set(id, { dueAt: clock.nowMs + (ms ?? 0), fire: () => callback() });
			return id as unknown as ReturnType<typeof setTimeout>;
		}) as typeof setTimeout,
		clearTimeoutFn: ((id: unknown) => { clock.timers.delete(String(id)); }) as typeof clearTimeout,
		runRequestFactory: () => { throw new Error('No configuration is available for scheduled runs.'); },
		startHostedRun: () => { throw new Error('unreachable'); },
		records: {
			append: run => { records.push(run); },
			update: run => { records.push(run); },
			listForTask: () => records
		}
	});
	try {
		await runner.runNow(task);
		assert.equal(records.at(-1)!.status, 'failed');
		assert.match(records.at(-1)!.error ?? '', /No configuration is available/);
	} finally { runner.dispose(); }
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
