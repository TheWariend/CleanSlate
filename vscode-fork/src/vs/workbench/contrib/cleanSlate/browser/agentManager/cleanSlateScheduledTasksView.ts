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
import { CLEANSLATE_PLUGINS_STYLES } from '../settings/cleanSlatePluginsStyles.js';

type ScheduledTaskFilter = 'all' | 'active' | 'paused';

export interface ICleanSlateScheduledPageActions {
	readonly onCreateTask: () => void;
	readonly onRunNow: (task: ICleanSlateScheduledTaskView) => void;
	readonly onTogglePause: (task: ICleanSlateScheduledTaskView) => void;
	readonly onEdit: (task: ICleanSlateScheduledTaskView) => void;
	readonly onDelete: (task: ICleanSlateScheduledTaskView) => void;
	readonly onOpenRun: (task: ICleanSlateScheduledTaskView, run: ICleanSlateScheduledRunRecord) => void;
}


function formatNextRun(at: number): string {
	const date = new Date(at);
	const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
	const today = new Date();
	if (date.toDateString() === today.toDateString()) {
		return localize('cleanSlate.scheduled.todayAt', 'Today at {0}', time);
	}
	const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
	if (date.toDateString() === tomorrow.toDateString()) {
		return localize('cleanSlate.scheduled.tomorrowAt', 'Tomorrow at {0}', time);
	}
	const day = date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
	return localize('cleanSlate.scheduled.dayAt', '{0} at {1}', day, time);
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
 * The "Scheduled" page of the Agent Manager: one row per saved task with its
 * name, last result, schedule and next run, plus run now, pause, edit and
 * delete actions. It shares the Plugins page's header, search and tabs.
 *
 * Every control is a real `<button>` and no button is nested inside another,
 * so the whole page is reachable and operable from the keyboard.
 */
export class CleanSlateScheduledTasksView extends Disposable {

	private readonly taskElements = new Map<string, HTMLElement>();
	private readonly tabButtons = new Map<ScheduledTaskFilter, HTMLButtonElement>();
	private readonly page: HTMLElement;
	private readonly searchInput: HTMLInputElement;
	private readonly list: HTMLElement;
	private readonly empty: HTMLElement;
	private readonly emptyTitle: HTMLElement;
	private readonly emptyDetail: HTMLElement;
	private tasks: readonly ICleanSlateScheduledTaskView[] | undefined;
	private filter: ScheduledTaskFilter = 'all';

	constructor(container: HTMLElement, private readonly actions: ICleanSlateScheduledPageActions) {
		super();
		container.classList.add('cleanSlate-plugins', 'cleanSlate-scheduled-page');
		dom.append(container, dom.$('style')).textContent = CLEANSLATE_PLUGINS_STYLES;
		this.page = dom.append(container, dom.$('.cleanSlate-customize'));
		const main = dom.append(this.page, dom.$('section.cleanSlate-customize-main'));
		const title = localize('cleanSlate.agentManager.scheduled', 'Scheduled');
		main.setAttribute('aria-label', title);

		const header = dom.append(main, dom.$('header.cleanSlate-plugins-header'));
		dom.append(header, dom.$('h1')).textContent = title;
		const toolbar = dom.append(header, dom.$('.cleanSlate-plugins-toolbar'));
		const search = dom.append(toolbar, dom.$('label.cleanSlate-plugin-search'));
		dom.append(search, dom.$(`span${ThemeIcon.asCSSSelector(Codicon.search)}`, { 'aria-hidden': 'true' }));
		this.searchInput = dom.append(search, dom.$('input')) as HTMLInputElement;
		this.searchInput.type = 'search';
		this.searchInput.placeholder = localize('cleanSlate.scheduled.search', 'Search tasks');
		this.searchInput.setAttribute('aria-label', this.searchInput.placeholder);
		this.searchInput.oninput = () => this.renderList();
		const newTask = dom.append(toolbar, dom.$<HTMLButtonElement>('button.cleanSlate-plugin-add.cleanSlate-scheduled-new-task'));
		newTask.type = 'button';
		newTask.textContent = localize('cleanSlate.scheduled.newTask', 'New task');
		newTask.onclick = () => this.actions.onCreateTask();

		dom.append(main, dom.$('p.cleanSlate-plugins-subtitle')).textContent = localize('cleanSlate.scheduled.subtitle', 'Tasks CleanSlate runs for you while it is open');

		const tabs = dom.append(main, dom.$('.cleanSlate-plugins-tabs', {
			role: 'group', 'aria-label': localize('cleanSlate.scheduled.filter', 'Filter tasks')
		}));
		for (const [filter, label] of [
			['all', localize('cleanSlate.scheduled.filterAll', 'All')],
			['active', localize('cleanSlate.scheduled.filterActive', 'Active')],
			['paused', localize('cleanSlate.scheduled.paused', 'Paused')]
		] as const) {
			const tab = dom.append(tabs, dom.$<HTMLButtonElement>('button.cleanSlate-plugins-tab'));
			tab.type = 'button';
			tab.textContent = label;
			tab.onclick = () => { this.filter = filter; this.renderList(); };
			this.tabButtons.set(filter, tab);
		}

		this.list = dom.append(main, dom.$('.cleanSlate-scheduled-tasks'));
		this.empty = dom.append(main, dom.$('.cleanSlate-plugins-empty.cleanSlate-scheduled-empty'));
		this.emptyTitle = dom.append(this.empty, dom.$('strong'));
		this.emptyDetail = dom.append(this.empty, dom.$('span'));
		this.renderList();
	}

	/** Pass `undefined` while the saved tasks are still loading. */
	render(tasks: readonly ICleanSlateScheduledTaskView[] | undefined): void {
		this.tasks = tasks;
		this.renderList();
	}

	private renderList(): void {
		for (const [filter, tab] of this.tabButtons) {
			tab.setAttribute('aria-pressed', String(filter === this.filter));
		}
		const tasks = this.tasks ?? [];
		const taskIds = new Set(tasks.map(task => task.id));
		for (const id of this.taskElements.keys()) {
			if (!taskIds.has(id)) {
				this.taskElements.delete(id);
			}
		}
		const query = this.searchInput.value.trim().toLowerCase();
		const visible = tasks.filter(task => (this.filter === 'all' || task.paused === (this.filter === 'paused'))
			&& `${task.title} ${task.prompt} ${task.projectName ?? ''}`.toLowerCase().includes(query));
		this.reconcile(this.list, visible.map(task => this.renderTask(task)));

		this.page.setAttribute('aria-busy', String(!this.tasks));
		this.empty.classList.toggle('hidden', !this.tasks || visible.length > 0);
		this.emptyTitle.textContent = tasks.length
			? localize('cleanSlate.scheduled.noMatches', 'No matching tasks')
			: localize('cleanSlate.scheduled.empty', 'No scheduled tasks');
		this.emptyDetail.textContent = tasks.length
			? localize('cleanSlate.scheduled.noMatchesDetail', 'Try another search or filter.')
			: localize('cleanSlate.scheduled.emptyDetail', 'Create a task to run a prompt every night, every Monday or every 15 minutes.');
	}

	private renderTask(task: ICleanSlateScheduledTaskView): HTMLElement {
		// A div, not a button: the row holds its own buttons, and nesting them
		// would make the actions unreachable.
		let row = this.taskElements.get(task.id);
		if (!row) {
			row = this.createRow();
			row.dataset.taskId = task.id;
			this.taskElements.set(task.id, row);
		}
		row.classList.toggle('paused', task.paused);
		const find = <T extends HTMLElement>(selector: string) => row.querySelector<T>(selector)!;

		const open = find<HTMLButtonElement>('.cleanSlate-scheduled-open');
		open.title = task.lastRun
			? localize('cleanSlate.scheduled.openRun', 'Open the last run')
			: localize('cleanSlate.scheduled.noRunToOpen', 'No run to open yet');
		open.disabled = !task.lastRun;
		open.onclick = () => {
			if (task.lastRun) {
				this.actions.onOpenRun(task, task.lastRun);
			}
		};
		find('.cleanSlate-scheduled-title').textContent = task.title;

		const result = find('.cleanSlate-scheduled-result');
		result.className = `cleanSlate-scheduled-result ${statusClass(task.lastRun)}`;
		result.textContent = lastResultLabel(task.lastRun);
		const detail = task.lastRun?.error ?? task.lastRun?.summary;
		if (detail) {
			result.title = detail;
		} else {
			result.removeAttribute('title');
		}
		const when = find('.cleanSlate-scheduled-when');
		when.textContent = [task.scheduleLabel, task.projectName].filter(Boolean).join(' · ');
		when.title = when.textContent;
		find('.cleanSlate-scheduled-next').textContent = task.paused || !task.nextRunAt
			? localize('cleanSlate.scheduled.paused', 'Paused')
			: localize('cleanSlate.scheduled.nextRun', 'Next: {0}', formatNextRun(task.nextRunAt));

		const [runNow, togglePause, edit, remove] = row.querySelectorAll<HTMLButtonElement>('.cleanSlate-scheduled-action');
		this.updateAction(runNow, Codicon.play, localize('cleanSlate.scheduled.runNow', 'Run now'), () => this.actions.onRunNow(task));
		this.updateAction(togglePause, task.paused ? Codicon.debugContinue : Codicon.debugPause, task.paused
			? localize('cleanSlate.scheduled.resume', 'Resume')
			: localize('cleanSlate.scheduled.pause', 'Pause'), () => this.actions.onTogglePause(task));
		this.updateAction(edit, Codicon.edit, localize('cleanSlate.scheduled.edit', 'Edit'), () => this.actions.onEdit(task));
		this.updateAction(remove, Codicon.trash, localize('cleanSlate.scheduled.delete', 'Delete'), () => this.actions.onDelete(task));
		return row;
	}

	/** Rows and their buttons are reused, so a redraw never drops keyboard focus. */
	private createRow(): HTMLElement {
		const row = dom.$('.cleanSlate-scheduled-task');
		const open = dom.append(row, dom.$<HTMLButtonElement>('button.cleanSlate-scheduled-open'));
		open.type = 'button';
		dom.append(open, dom.$('span.cleanSlate-scheduled-title'));
		const meta = dom.append(open, dom.$('span.cleanSlate-scheduled-meta'));
		dom.append(meta, dom.$('span.cleanSlate-scheduled-result'));
		dom.append(meta, dom.$('span.cleanSlate-scheduled-when'));
		const side = dom.append(row, dom.$('.cleanSlate-scheduled-side'));
		dom.append(side, dom.$('span.cleanSlate-scheduled-next'));
		const controls = dom.append(side, dom.$('.cleanSlate-scheduled-actions'));
		for (let index = 0; index < 4; index++) {
			const action = dom.append(controls, dom.$<HTMLButtonElement>('button.cleanSlate-plugin-icon-button.cleanSlate-scheduled-action'));
			action.type = 'button';
			dom.append(action, dom.$('span', { 'aria-hidden': 'true' }));
		}
		return row;
	}

	private updateAction(button: HTMLButtonElement, icon: ThemeIcon, label: string, handler: () => void): void {
		button.title = label;
		button.setAttribute('aria-label', label);
		button.firstElementChild!.className = ThemeIcon.asClassName(icon);
		button.onclick = handler;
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
