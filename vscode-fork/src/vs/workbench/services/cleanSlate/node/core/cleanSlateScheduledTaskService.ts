/*---------------------------------------------------------------------------------------------
 *  Copyright (c) CleanSlate. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import { dirname } from 'path';
import { randomUUID } from 'crypto';
import { Emitter, Event } from '../../../../../base/common/event.js';
import { Disposable } from '../../../../../base/common/lifecycle.js';
import { joinPath } from '../../../../../base/common/resources.js';
import { URI } from '../../../../../base/common/uri.js';
import { IEnvironmentService } from '../../../../../platform/environment/common/environment.js';
import { ILogService } from '../../../../../platform/log/common/log.js';
import {
	CleanSlateScheduledTaskRunner,
	ICleanSlateScheduledRunOutcome
} from '@cleanslate/sdk/services/cleanSlateScheduledTaskRunner.js';
import {
	CleanSlateScheduledPermissionMode,
	CLEANSLATE_SCHEDULED_PERMISSION_MODES,
	ICleanSlateScheduledRunRecord,
	ICleanSlateScheduledTask,
	cleanSlateScheduledSessionId,
	normalizeCleanSlateScheduledRun,
	normalizeCleanSlateScheduledTask
} from '@cleanslate/sdk/services/cleanSlateScheduledTaskService.js';
import {
	formatCleanSlateSchedule,
	nextCleanSlateScheduleRun,
	parseCleanSlateSchedule
} from '@cleanslate/sdk/services/cleanSlateSchedule.js';
import type { ICleanSlateHostedAgentRunRequest, ICleanSlateThreadSessionUpdate } from '../../common/core/cleanSlateAI.js';

/** One saved task, decorated with scheduler state for display. */
export type ICleanSlateScheduledTaskView = import('../../common/core/cleanSlateScheduledTaskProtocol.js').ICleanSlateScheduledTaskView;

export interface ICleanSlateScheduledTaskService {
	readonly _serviceBrand: undefined;
	readonly onDidChangeTasks: Event<import('../../common/core/cleanSlateScheduledTaskProtocol.js').ICleanSlateScheduledTaskChangePayload>;
	readonly onDidRunStart: Event<{ readonly task: ICleanSlateScheduledTaskView; readonly run: ICleanSlateScheduledRunRecord }>;
	readonly onDidRunFinish: Event<{ readonly task: ICleanSlateScheduledTaskView; readonly run: ICleanSlateScheduledRunRecord; readonly outcome: ICleanSlateScheduledRunOutcome }>;

	listTasks(): Promise<ICleanSlateScheduledTaskView[]>;
	createTask(input: {
		title: string;
		prompt: string;
		projectId: string;
		projectName?: string;
		projectRoot?: string;
		scheduleText: string;
		provider?: string;
		model?: string;
		permissionMode: CleanSlateScheduledPermissionMode;
	}): Promise<ICleanSlateScheduledTaskView>;
	updateTask(taskId: string, input: Partial<{
		title: string;
		prompt: string;
		projectId: string;
		projectName?: string;
		projectRoot?: string;
		scheduleText: string;
		/** `null` clears the pinned provider/model back to "Current default". */
		provider?: string | null;
		model?: string | null;
		permissionMode: CleanSlateScheduledPermissionMode;
		paused: boolean;
	}>): Promise<ICleanSlateScheduledTaskView | undefined>;
	deleteTask(taskId: string): Promise<boolean>;
	setPaused(taskId: string, paused: boolean): Promise<ICleanSlateScheduledTaskView | undefined>;
	runNow(taskId: string): Promise<void>;
	listRuns(taskId: string): Promise<ICleanSlateScheduledRunRecord[]>;
}

interface IScheduledTaskStoreFile {
	version: 1;
	tasks: unknown[];
	runs: unknown[];
}

/** Task + run records, persisted to user data as one JSON file. */
class CleanSlateScheduledTaskFileStore {
	constructor(private readonly filePath: string) { }

	load(): { tasks: ICleanSlateScheduledTask[]; runs: ICleanSlateScheduledRunRecord[] } {
		try {
			const value = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<IScheduledTaskStoreFile>;
			return {
				tasks: (Array.isArray(value.tasks) ? value.tasks : []).map(normalizeCleanSlateScheduledTask).filter((task): task is ICleanSlateScheduledTask => !!task),
				runs: (Array.isArray(value.runs) ? value.runs : []).map(normalizeCleanSlateScheduledRun).filter((run): run is ICleanSlateScheduledRunRecord => !!run)
			};
		} catch {
			return { tasks: [], runs: [] };
		}
	}

	save(tasks: readonly ICleanSlateScheduledTask[], runs: readonly ICleanSlateScheduledRunRecord[]): void {
		mkdirSync(dirname(this.filePath), { recursive: true });
		const temporary = `${this.filePath}.${process.pid}.tmp`;
		writeFileSync(temporary, JSON.stringify({ version: 1, tasks, runs }, null, 2));
		renameSync(temporary, this.filePath);
	}
}

/**
 * Owns scheduled agent runs for the whole application. The scheduler only
 * fires while the app is open; each occurrence reuses the hosted agent host
 * (the same path an interactive chat takes), so runs appear as normal chats.
 * Read-only is the default permission mode and no run ever approves itself.
 */
export class CleanSlateScheduledTaskService extends Disposable implements ICleanSlateScheduledTaskService {

	declare readonly _serviceBrand: undefined;

	private readonly store: CleanSlateScheduledTaskFileStore;
	private tasks: ICleanSlateScheduledTask[] = [];
	private runs: ICleanSlateScheduledRunRecord[] = [];
	private readonly runner: CleanSlateScheduledTaskRunner;
	private readonly _onDidChangeTasks = this._register(new Emitter<import('../../common/core/cleanSlateScheduledTaskProtocol.js').ICleanSlateScheduledTaskChangePayload>());
	readonly onDidChangeTasks = this._onDidChangeTasks.event;
	private readonly _onDidRunStart = this._register(new Emitter<{ task: ICleanSlateScheduledTaskView; run: ICleanSlateScheduledRunRecord }>());
	readonly onDidRunStart = this._onDidRunStart.event;
	private readonly _onDidRunFinish = this._register(new Emitter<{ task: ICleanSlateScheduledTaskView; run: ICleanSlateScheduledRunRecord; outcome: ICleanSlateScheduledRunOutcome }>());
	readonly onDidRunFinish = this._onDidRunFinish.event;

	constructor(
		@IEnvironmentService environmentService: IEnvironmentService,
		@ILogService private readonly logService: ILogService,
		/** Starts a hosted run in the main process, exactly as the editor does. */
		private readonly startHostedRun: (request: ICleanSlateHostedAgentRunRequest) => Promise<ICleanSlateThreadSessionUpdate>,
		/** Resolves the configuration a hosted run should use. */
		private readonly resolveRunConfiguration: (task: ICleanSlateScheduledTask) => Promise<Record<string, unknown>>,
		/** Latest hosted snapshot for a session, used to detect pending approvals. */
		private readonly getHostedSnapshot: (sessionId: string) => ICleanSlateThreadSessionUpdate | undefined,
		/** Resolves when a hosted run settles. */
		private readonly whenHostedSettled: (sessionId: string) => Promise<void>,
		/** Stops a hosted run whose approval budget ran out. */
		private readonly stopHostedRun: (sessionId: string) => void
	) {
		super();
		this.store = new CleanSlateScheduledTaskFileStore(
			joinPath(environmentService.userRoamingDataHome, 'cleanSlate.scheduledTasks.v1.json').fsPath
		);
		const loaded = this.store.load();
		this.tasks = loaded.tasks;
		this.runs = loaded.runs;
		// A run still marked running belongs to a process that is gone.
		this.markInterruptedRuns();

		this.runner = this._register(new CleanSlateScheduledTaskRunner({
			runRequestFactory: task => this.buildRunRequest(task),
			startHostedRun: request => this.startHostedRun(request),
			whenRunSettled: sessionId => this.whenHostedSettled(sessionId),
			getRunSnapshot: sessionId => this.getHostedSnapshot(sessionId),
			stopHostedRun: sessionId => this.stopHostedRun(sessionId),
			approvalTimeoutMs: 10 * 60_000,
			logger: { info: message => this.logService.info(`[CleanSlate scheduled] ${message}`), warn: message => this.logService.warn(`[CleanSlate scheduled] ${message}`) },
			observer: {
				onStarted: (task, run) => this._onDidRunStart.fire({ task: this.toView(task), run }),
				onSettled: (task, run, outcome) => {
					this.rememberRunSettled(task.id, run);
					this._onDidRunFinish.fire({ task: this.toView(task), run, outcome });
				}
			},
			records: {
				append: run => this.appendRun(run),
				update: run => this.updateRun(run),
				listForTask: taskId => this.runs.filter(run => run.taskId === taskId)
			}
		}));

		// Runs missed while the app was closed (or asleep) are surfaced, never run.
		const missed = this.runner.reconcile(this.tasks);
		if (missed.length > 0) {
			this.logService.info(`[CleanSlate scheduled] recorded ${missed.length} missed run(s) while the app was closed.`);
			this._onDidChangeTasks.fire({ tasks: this.tasks.map(task => this.toView(task)) });
		}
		this.runner.scheduleTasks(this.tasks);
	}

	listTasks(): Promise<ICleanSlateScheduledTaskView[]> {
		return Promise.resolve(this.tasks.map(task => this.toView(task)));
	}

	async createTask(input: Parameters<ICleanSlateScheduledTaskService['createTask']>[0]): Promise<ICleanSlateScheduledTaskView> {
		const schedule = parseScheduleOrThrow(input.scheduleText);
		const now = Date.now();
		const task = normalizeCleanSlateScheduledTask({
			version: 1,
			id: randomUUID(),
			title: input.title,
			prompt: input.prompt,
			projectId: input.projectId,
			projectName: input.projectName,
			projectRoot: input.projectRoot,
			schedule,
			scheduleText: input.scheduleText,
			provider: input.provider,
			model: input.model,
			// Read-only unless the owner explicitly asked for more.
			permissionMode: CLEANSLATE_SCHEDULED_PERMISSION_MODES.includes(input.permissionMode) ? input.permissionMode : 'read-only',
			paused: false,
			createdAt: now,
			updatedAt: now
		});
		if (!task) {
			throw new Error('A scheduled task needs a prompt and a schedule.');
		}
		this.tasks = [...this.tasks, task];
		this.persistAndPublish([], task.id);
		this.runner.scheduleTasks(this.tasks);
		return this.toView(task);
	}

	async updateTask(taskId: string, input: Partial<{
		title: string; prompt: string; projectId: string; projectName?: string; projectRoot?: string;
		scheduleText: string; provider?: string | null; model?: string | null; permissionMode: CleanSlateScheduledPermissionMode; paused: boolean;
	}>): Promise<ICleanSlateScheduledTaskView | undefined> {
		const existing = this.tasks.find(task => task.id === taskId);
		if (!existing) {
			return undefined;
		}
		const schedule = input.scheduleText !== undefined ? parseScheduleOrThrow(input.scheduleText) : existing.schedule;
		const updated = normalizeCleanSlateScheduledTask({
			...existing,
			title: input.title ?? existing.title,
			prompt: input.prompt ?? existing.prompt,
			projectId: input.projectId ?? existing.projectId,
			projectName: input.projectName ?? existing.projectName,
			projectRoot: input.projectRoot ?? existing.projectRoot,
			schedule,
			scheduleText: input.scheduleText ?? existing.scheduleText,
			// `in` rather than `??`: choosing "Current default" sends an
			// explicit null, which must clear the pinned model instead of
			// silently keeping the old one. Null rather than undefined because
			// the IPC channel serializes as JSON and drops undefined keys.
			provider: 'provider' in input ? input.provider ?? undefined : existing.provider,
			model: 'model' in input ? input.model ?? undefined : existing.model,
			permissionMode: input.permissionMode ?? existing.permissionMode,
			paused: input.paused ?? existing.paused,
			updatedAt: Date.now()
		});
		if (!updated) {
			throw new Error('The scheduled task is no longer valid.');
		}
		this.tasks = this.tasks.map(task => task.id === taskId ? updated : task);
		this.persistAndPublish([], taskId);
		this.runner.scheduleTasks(this.tasks);
		return this.toView(updated);
	}

	async deleteTask(taskId: string): Promise<boolean> {
		const exists = this.tasks.some(task => task.id === taskId);
		if (!exists) {
			return false;
		}
		this.tasks = this.tasks.filter(task => task.id !== taskId);
		this.runs = this.runs.filter(run => run.taskId !== taskId);
		this.persistAndPublish([], taskId);
		this.runner.scheduleTasks(this.tasks);
		return true;
	}

	async setPaused(taskId: string, paused: boolean): Promise<ICleanSlateScheduledTaskView | undefined> {
		return this.updateTask(taskId, { paused });
	}

	async runNow(taskId: string): Promise<void> {
		const task = this.tasks.find(candidate => candidate.id === taskId);
		if (!task) {
			throw new Error('This scheduled task no longer exists.');
		}
		await this.runner.runNow(task);
	}

	listRuns(taskId: string): Promise<ICleanSlateScheduledRunRecord[]> {
		return Promise.resolve(
			this.runs.filter(run => run.taskId === taskId).sort((left, right) => right.dueAt - left.dueAt).slice(0, 20)
		);
	}

	// --- internals ---------------------------------------------------------

	private toView(task: ICleanSlateScheduledTask): ICleanSlateScheduledTaskView {
		const lastRun = this.runs
			.filter(run => run.taskId === task.id)
			.sort((left, right) => right.dueAt - left.dueAt)[0];
		const nextRunAt = task.paused ? undefined : nextCleanSlateScheduleRun(task.schedule, new Date()).getTime();
		return {
			...task,
			scheduleLabel: formatCleanSlateSchedule(task.schedule),
			nextRunAt,
			lastRun,
			isRunning: this.runner.isRunning(task.id)
		};
	}

	private async buildRunRequest(task: ICleanSlateScheduledTask, dueAt?: number): Promise<ICleanSlateHostedAgentRunRequest> {
		void dueAt;
		const configuration = await this.resolveRunConfiguration(task);
		const sessionTitle = task.title;
		// The task id is part of the session id so the host can recover the
		// task's permission mode for a follow-up message after a restart.
		const sessionId = cleanSlateScheduledSessionId(task.id, randomUUID());
		const projectRoot = task.projectRoot ? URI.file(task.projectRoot).toString() : undefined;
		return {
			surface: 'agentManager',
			session: {
				id: sessionId,
				title: sessionTitle,
				savedAt: Date.now(),
				createdAt: Date.now(),
				workspaceName: task.projectName,
				projectRoot,
				workDir: projectRoot,
				workspaceId: task.projectId,
				history: [],
				transcript: [],
				transcriptVersion: 1,
				planMode: false,
				reasoningLevel: (configuration['reasoningLevel'] as ICleanSlateHostedAgentRunRequest['session']['reasoningLevel']) ?? 'minimal'
			},
			text: task.prompt,
			configuration: configuration as unknown as ICleanSlateHostedAgentRunRequest['configuration'],
			// Carried on the request so the host arms the tool gate before the
			// runtime exists, rather than after the run has already started.
			scheduledRun: { permissionMode: task.permissionMode }
		};
	}

	/**
	 * A run still marked running was owned by a process that is gone, so it can
	 * never settle. Recording it as interrupted stops the sidebar from showing
	 * "Running…" forever after a restart.
	 */
	private markInterruptedRuns(): void {
		let changed = false;
		this.runs = this.runs.map(run => {
			if (run.status !== 'running' && run.status !== 'awaiting-approval') {
				return run;
			}
			changed = true;
			return {
				...run,
				status: 'interrupted' as const,
				finishedAt: run.finishedAt ?? Date.now(),
				error: 'Interrupted: CleanSlate quit while this run was still going.'
			};
		});
		if (changed) {
			this.persist();
		}
	}

	private appendRun(run: ICleanSlateScheduledRunRecord): void {
		this.runs = [...this.runs, run];
		this.persist();
		this._onDidChangeTasks.fire({ tasks: this.tasks.map(task => this.toView(task)) });
	}

	private updateRun(run: ICleanSlateScheduledRunRecord): void {
		const index = this.runs.findIndex(existing => existing.id === run.id);
		if (index >= 0) {
			this.runs = [...this.runs.slice(0, index), run, ...this.runs.slice(index + 1)];
		} else {
			this.runs = [...this.runs, run];
		}
		this.persist();
		this._onDidChangeTasks.fire({ tasks: this.tasks.map(task => this.toView(task)) });
	}

	private rememberRunSettled(taskId: string, run: ICleanSlateScheduledRunRecord): void {
		const taskIndex = this.tasks.findIndex(task => task.id === taskId);
		if (taskIndex < 0) {
			return;
		}
		this.tasks = this.tasks.map(task => task.id === taskId ? { ...task, lastRunId: run.id, lastDueAt: run.dueAt } : task);
		this.persist();
	}

	private persistAndPublish(_runs: readonly ICleanSlateScheduledRunRecord[], ...taskIds: string[]): void {
		this.persist();
		this._onDidChangeTasks.fire({ tasks: this.tasks.map(task => this.toView(task)), taskIds });
	}

	private persist(): void {
		// Keep the run history bounded: the recent record per task carries the
		// sidebar's "last result"; older ones are pruned.
		const recent = new Map<string, ICleanSlateScheduledRunRecord>();
		for (const run of this.runs) {
			const current = recent.get(run.taskId);
			if (!current || run.dueAt >= current.dueAt) {
				recent.set(run.taskId, run);
			}
		}
		const taskIds = new Set(this.tasks.map(task => task.id));
		const runsToKeep = this.runs.filter(run => taskIds.has(run.taskId)).slice(-200);
		this.runs = runsToKeep;
		this.store.save(this.tasks, runsToKeep);
		void recent;
	}
}

function parseScheduleOrThrow(scheduleText: string): { interval: { unit: 'minute' | 'hour' | 'day' | 'week' | 'month'; every: number; at?: string; weekday?: number; dayOfMonth?: number } } {
	return parseCleanSlateSchedule(scheduleText);
}
