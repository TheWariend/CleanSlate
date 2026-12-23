/*---------------------------------------------------------------------------------------------
 *  Copyright (c) CleanSlate. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as dom from '../../../../../base/browser/dom.js';
import { Codicon } from '../../../../../base/common/codicons.js';
import { Disposable } from '../../../../../base/common/lifecycle.js';
import { ThemeIcon } from '../../../../../base/common/themables.js';
import { localize } from '../../../../../nls.js';
import type { ICleanSlateScheduledTaskView } from '../../../../services/cleanSlate/common/core/cleanSlateScheduledTaskProtocol.js';
import type { ICleanSlateScheduledRunRecord } from '@cleanslate/sdk/services/cleanSlateScheduledTaskService.js';

export interface ICleanSlateScheduledSectionActions {
	readonly onCreateTask: () => void;
	readonly onRunNow: (task: ICleanSlateScheduledTaskView) => void;
	readonly onTogglePause: (task: ICleanSlateScheduledTaskView) => void;
	readonly onEdit: (task: ICleanSlateScheduledTaskView) => void;
	readonly onDelete: (task: ICleanSlateScheduledTaskView) => void;
	readonly onOpenRun: (task: ICleanSlateScheduledTaskView, run: ICleanSlateScheduledRunRecord) => void;
}

export interface ICleanSlateScheduledSectionRenderOptions {
	readonly tasks: readonly ICleanSlateScheduledTaskView[];
	readonly actions: ICleanSlateScheduledSectionActions;
}

function formatNextRun(at: number | undefined): string {
	if (!at) {
		return localize('cleanSlate.scheduled.noNextRun', 'Paused');
	}
	const date = new Date(at);
	const sameDay = new Date().toDateString() === date.toDateString();
	const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
	if (sameDay) {
		return localize('cleanSlate.scheduled.todayAt', 'Today at {0}', time);
	}
	return date.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' + time;
}

function lastResultLabel(run: ICleanSlateScheduledRunRecord | undefined): string {
	if (!run) {
		return localize('cleanSlate.scheduled.notRunYet', 'Not run yet');
	}
	switch (run.status) {
		case 'running': return localize('cleanSlate.scheduled.running', 'Running…');
		case 'completed': return localize('cleanSlate.scheduled.completed', 'Finished');
		case 'failed': return localize('cleanSlate.scheduled.failed', 'Failed');
		case 'missed': return localize('cleanSlate.scheduled.missed', 'Missed');
		case 'awaiting-approval': return localize('cleanSlate.scheduled.awaitingApproval', 'Waiting for approval');
		case 'interrupted': return localize('cleanSlate.scheduled.interrupted', 'Interrupted');
		case 'cancelled': return localize('cleanSlate.scheduled.cancelled', 'Cancelled');
	}
}

function statusClass(run: ICleanSlateScheduledRunRecord | undefined): string {
	if (!run) {
		return '';
	}
	switch (run.status) {
		case 'completed': return 'scheduled-ok';
		case 'failed': return 'scheduled-error';
		case 'missed': return 'scheduled-warning';
		case 'running': return 'scheduled-running';
		case 'awaiting-approval': return 'scheduled-warning';
		case 'interrupted': return 'scheduled-warning';
		case 'cancelled': return 'scheduled-error';
	}
}

/**
 * The "Scheduled" section of the Agent Manager sidebar: one row per saved
 * task with its name, next run and last result, plus run now, pause, edit
 * and delete actions.
 *
 * Every control is a real `<button>` and no button is nested inside another,
 * so the whole section is reachable and operable from the keyboard.
 */
export class CleanSlateScheduledTasksView extends Disposable {

	private readonly taskElements = new Map<string, HTMLElement>();
	private newTaskButton: HTMLButtonElement | undefined;

	constructor(private readonly container: HTMLElement) {
		super();
	}

	render(options: ICleanSlateScheduledSectionRenderOptions): void {
		const section = this.ensureSection(options.actions);
		const taskIds = new Set(options.tasks.map(task => task.id));
		for (const id of this.taskElements.keys()) {
			if (!taskIds.has(id)) {
				this.taskElements.delete(id);
			}
		}
		const rows: HTMLElement[] = [];
		for (const task of options.tasks) {
			rows.push(this.renderTask(task, options.actions));
		}
		if (!rows.length) {
			const empty = dom.$('.cleanSlate-agent-manager-empty');
			empty.textContent = localize('cleanSlate.scheduled.empty', 'No scheduled tasks');
			rows.push(empty);
		}
		this.reconcile(section.querySelector<HTMLElement>('.cleanSlate-scheduled-tasks') ?? this.appendTasksHost(section), rows);
	}

	private ensureSection(actions: ICleanSlateScheduledSectionActions): HTMLElement {
		let section = this.container.querySelector<HTMLElement>('.cleanSlate-scheduled-section');
		if (!section) {
			section = dom.$('.cleanSlate-scheduled-section');
			const label = dom.append(section, dom.$('.cleanSlate-agent-manager-section-label'));
			const title = dom.append(label, dom.$('span.cleanSlate-agent-manager-section-title'));
			title.textContent = localize('cleanSlate.agentManager.scheduled', 'Scheduled');
			const newTask = dom.append(label, dom.$<HTMLButtonElement>('button.cleanSlate-scheduled-new-task'));
			newTask.type = 'button';
			newTask.title = localize('cleanSlate.scheduled.newTask', 'New task');
			newTask.setAttribute('aria-label', newTask.title);
			dom.append(newTask, dom.$(`span${ThemeIcon.asCSSSelector(Codicon.plus)}`));
			this.newTaskButton = newTask;
			this.container.appendChild(section);
		}
		if (this.newTaskButton) {
			this.newTaskButton.onclick = () => actions.onCreateTask();
		}
		return section;
	}

	private appendTasksHost(section: HTMLElement): HTMLElement {
		const host = dom.append(section, dom.$('.cleanSlate-scheduled-tasks'));
		return host;
	}

	private renderTask(task: ICleanSlateScheduledTaskView, actions: ICleanSlateScheduledSectionActions): HTMLElement {
		// A div, not a button: the row holds its own buttons, and nesting them
		// would make the actions unreachable.
		const row = this.taskElements.get(task.id) ?? dom.$('.cleanSlate-agent-manager-session.cleanSlate-scheduled-task');
		this.taskElements.set(task.id, row);
		row.dataset.taskId = task.id;
		row.classList.toggle('running', task.isRunning);
		row.classList.toggle('paused', task.paused);
		const open = row.querySelector<HTMLButtonElement>('.cleanSlate-scheduled-open')
			?? dom.append(row, dom.$<HTMLButtonElement>('button.cleanSlate-scheduled-open'));
		open.type = 'button';
		open.title = task.lastRun
			? localize('cleanSlate.scheduled.openRun', 'Open the last run')
			: localize('cleanSlate.scheduled.noRunToOpen', 'No run to open yet');
		open.disabled = !task.lastRun;
		open.onclick = () => {
			if (task.lastRun) {
				actions.onOpenRun(task, task.lastRun);
			}
		};
		const copy = open.querySelector<HTMLElement>('.session-copy') ?? dom.append(open, dom.$('.session-copy'));
		const title = copy.querySelector<HTMLElement>('.session-title') ?? dom.append(copy, dom.$('.session-title'));
		title.textContent = task.title;
		const meta = copy.querySelector<HTMLElement>('.cleanSlate-scheduled-meta') ?? dom.append(copy, dom.$('.cleanSlate-scheduled-meta'));
		const next = meta.querySelector<HTMLElement>('.cleanSlate-scheduled-next') ?? dom.append(meta, dom.$('.cleanSlate-scheduled-next'));
		next.textContent = task.paused
			? localize('cleanSlate.scheduled.paused', 'Paused')
			: localize('cleanSlate.scheduled.nextRun', 'Next: {0}', formatNextRun(task.nextRunAt));
		const result = meta.querySelector<HTMLElement>('.cleanSlate-scheduled-result') ?? dom.append(meta, dom.$('.cleanSlate-scheduled-result'));
		result.className = `cleanSlate-scheduled-result ${statusClass(task.lastRun)}`;
		result.textContent = lastResultLabel(task.lastRun);
		if (task.lastRun?.error) {
			result.title = task.lastRun.error;
		} else if (task.lastRun?.summary) {
			result.title = task.lastRun.summary;
		} else {
			result.removeAttribute('title');
		}
		const controls = row.querySelector<HTMLElement>('.cleanSlate-scheduled-actions') ?? dom.append(row, dom.$('.cleanSlate-scheduled-actions'));
		dom.clearNode(controls);
		const addAction = (icon: ThemeIcon, label: string, handler: () => void) => {
			const action = dom.append(controls, dom.$<HTMLButtonElement>('button.cleanSlate-scheduled-action'));
			action.type = 'button';
			action.title = label;
			action.setAttribute('aria-label', label);
			dom.append(action, dom.$(`span${ThemeIcon.asCSSSelector(icon)}`));
			action.onclick = event => {
				event.preventDefault();
				event.stopPropagation();
				handler();
			};
		};
		addAction(Codicon.play, localize('cleanSlate.scheduled.runNow', 'Run now'), () => actions.onRunNow(task));
		addAction(task.paused ? Codicon.debugStart : Codicon.debugPause, task.paused
			? localize('cleanSlate.scheduled.resume', 'Resume')
			: localize('cleanSlate.scheduled.pause', 'Pause'), () => actions.onTogglePause(task));
		addAction(Codicon.edit, localize('cleanSlate.scheduled.edit', 'Edit'), () => actions.onEdit(task));
		addAction(Codicon.trash, localize('cleanSlate.scheduled.delete', 'Delete'), () => actions.onDelete(task));
		return row;
	}

	private reconcile(container: HTMLElement, children: readonly HTMLElement[]): void {
		const retained = new Set(children);
		for (const child of Array.from(container.children)) {
			if (!retained.has(child as HTMLElement)) {
				child.remove();
			}
		}
		let next = container.firstElementChild;
		for (const child of children) {
			if (child !== next) {
				container.insertBefore(child, next);
			}
			next = child.nextElementSibling;
		}
	}
}
