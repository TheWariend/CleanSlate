/*---------------------------------------------------------------------------------------------
 *  Copyright (c) CleanSlate. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as dom from '../../../../../base/browser/dom.js';
import { Disposable } from '../../../../../base/common/lifecycle.js';
import { localize } from '../../../../../nls.js';
import { CLEANSLATE_ACTION_BUTTON_STYLES, createCleanSlateActionButton } from '../cleanSlateActionButton.js';
import { ICleanSlateScheduledTaskView, ICreateScheduledTaskInput } from '../../../../services/cleanSlate/common/core/cleanSlateScheduledTaskProtocol.js';
import { CleanSlateScheduledPermissionMode } from '@cleanslate/sdk/services/cleanSlateScheduledTaskService.js';
import {
	formatCleanSlateSchedule,
	nextCleanSlateScheduleRun,
	parseCleanSlateSchedule
} from '@cleanslate/sdk/services/cleanSlateSchedule.js';

export interface IScheduledTaskFormProjectOption {
	readonly id: string;
	readonly label: string;
	readonly folderPath?: string;
}

export interface IScheduledTaskFormModelOption {
	readonly provider?: string;
	readonly model: string;
	readonly label?: string;
}

export interface ICleanSlateScheduledTaskFormOptions {
	/** Filled-in task when editing; omitted when creating. */
	readonly task?: ICleanSlateScheduledTaskView;
	readonly projects: readonly IScheduledTaskFormProjectOption[];
	readonly models: readonly IScheduledTaskFormModelOption[];
	/** Provider/model used right now, offered as the default choice. */
	readonly currentProvider?: string;
	readonly currentModel?: string;
	readonly onSubmit: (input: IScheduledTaskFormSubmission) => Promise<void> | void;
	readonly onClose: () => void;
}

/**
 * What the form hands back. `provider` and `model` are `null` — never
 * `undefined` — when the person chose "Current default", because the IPC
 * channel serializes as JSON and would drop an undefined key, leaving the
 * previously pinned model in place.
 */
export type IScheduledTaskFormSubmission = Omit<ICreateScheduledTaskInput, 'provider' | 'model'> & {
	readonly provider: string | null;
	readonly model: string | null;
};

const PERMISSION_MODES: readonly { mode: CleanSlateScheduledPermissionMode; label: string; description: string }[] = [
	{ mode: 'read-only', label: localize('cleanSlate.scheduled.permissions.readOnly', 'Read only'), description: localize('cleanSlate.scheduled.permissions.readOnlyDetail', 'Inspect and report. No file edits or commands.') },
	{ mode: 'default', label: localize('cleanSlate.scheduled.permissions.approvals', 'Ask for approvals'), description: localize('cleanSlate.scheduled.permissions.approvalsDetail', 'Apply edits and commands once you approve them.') },
	{ mode: 'full', label: localize('cleanSlate.scheduled.permissions.full', 'Full access'), description: localize('cleanSlate.scheduled.permissions.fullDetail', 'Run without asking. Use only for tasks you trust.') }
];

const SCHEDULE_EXAMPLES = [
	localize('cleanSlate.scheduled.examples.nightly', 'e.g. "every night at 2:00"'),
	localize('cleanSlate.scheduled.examples.weekly', '"every monday at 9am"'),
	localize('cleanSlate.scheduled.examples.minutes', '"every 15 minutes"')
];

/**
 * New task / edit task form for scheduled agent runs. Mirrors the browser
 * import dialog's structure so it reads as the same application.
 */
export class CleanSlateScheduledTaskFormDialog extends Disposable {

	private readonly dialog: HTMLDialogElement;
	private promptInput: HTMLTextAreaElement | undefined;
	private disposed = false;

	constructor(parent: HTMLElement, private readonly options: ICleanSlateScheduledTaskFormOptions) {
		super();
		this.dialog = dom.append(parent, dom.$('dialog.cleanSlate-scheduled-task-dialog')) as HTMLDialogElement;
		this.dialog.setAttribute('aria-label', options.task
			? localize('cleanSlate.scheduled.editTask', 'Edit scheduled task')
			: localize('cleanSlate.scheduled.newTaskTitle', 'New scheduled task'));
		dom.append(this.dialog, dom.$('style')).textContent = formStyles;
		this.render();
		this.registerDisposables(this.dialog);
		this.dialog.showModal();
		// showModal() focuses the first focusable element in the dialog. The
		// prompt is what the person came here to write, so start there.
		this.promptInput?.focus();
	}

	private render(): void {
		const header = dom.append(this.dialog, dom.$('.cs-scheduled-header'));
		const heading = dom.append(header, dom.$('h2'));
		heading.textContent = this.options.task
			? localize('cleanSlate.scheduled.editTask', 'Edit scheduled task')
			: localize('cleanSlate.scheduled.newTaskTitle', 'New scheduled task');

		const content = dom.append(this.dialog, dom.$('.cs-scheduled-content'));

		// Prompt -------------------------------------------------------------
		const promptLabel = dom.append(content, dom.$('label.cs-scheduled-field'));
		promptLabel.textContent = localize('cleanSlate.scheduled.promptLabel', 'Prompt');
		const prompt = dom.append(promptLabel, dom.$('textarea')) as HTMLTextAreaElement;
		prompt.rows = 3;
		prompt.value = this.options.task?.prompt ?? '';
		prompt.placeholder = localize('cleanSlate.scheduled.promptPlaceholder', 'Run the tests and summarize failures.');
		prompt.required = true;
		this.promptInput = prompt;

		// Schedule -----------------------------------------------------------
		const scheduleLabel = dom.append(content, dom.$('label.cs-scheduled-field'));
		scheduleLabel.textContent = localize('cleanSlate.scheduled.scheduleLabel', 'Schedule');
		const schedule = dom.append(scheduleLabel, dom.$('input')) as HTMLInputElement;
		schedule.type = 'text';
		// The label also holds the hint and the understood-schedule note, so name
		// the field explicitly instead of letting them run together.
		schedule.setAttribute('aria-label', localize('cleanSlate.scheduled.scheduleLabel', 'Schedule'));
		schedule.value = this.options.task?.scheduleText ?? '';
		schedule.placeholder = SCHEDULE_EXAMPLES.join(' · ');
		schedule.required = true;
		// Shows what CleanSlate understood and when it will next run, before
		// anything is saved, so a misread schedule is visible immediately.
		const understood = dom.append(scheduleLabel, dom.$('small.cs-scheduled-understood'));
		understood.setAttribute('role', 'status');
		const hint = dom.append(scheduleLabel, dom.$('small'));
		hint.textContent = localize('cleanSlate.scheduled.scheduleHint', 'Runs only while CleanSlate is open. Missed runs are not run late.');

		const describeSchedule = (): boolean => {
			const text = schedule.value.trim();
			if (!text) {
				understood.textContent = '';
				understood.classList.remove('cs-scheduled-understood-error');
				return false;
			}
			try {
				const spec = parseCleanSlateSchedule(text);
				const next = nextCleanSlateScheduleRun(spec, new Date());
				understood.textContent = localize(
					'cleanSlate.scheduled.understood',
					'{0} · next run {1}',
					formatCleanSlateSchedule(spec),
					next.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
				);
				understood.classList.remove('cs-scheduled-understood-error');
				return true;
			} catch (error) {
				understood.textContent = error instanceof Error ? error.message : String(error);
				understood.classList.add('cs-scheduled-understood-error');
				return false;
			}
		};
		schedule.oninput = () => { describeSchedule(); };
		describeSchedule();

		// Project ------------------------------------------------------------
		const target = dom.append(content, dom.$('.cs-scheduled-columns'));
		const projectLabel = dom.append(target, dom.$('label.cs-scheduled-field'));
		projectLabel.textContent = localize('cleanSlate.scheduled.projectLabel', 'Project');
		const project = dom.append(dom.append(projectLabel, dom.$('span.cs-scheduled-select')), dom.$('select')) as HTMLSelectElement;
		const projects = this.options.projects.length ? this.options.projects : [{ id: '', label: localize('cleanSlate.scheduled.noProject', 'No project') }];
		for (const option of projects) {
			const element = dom.append(project, dom.$('option')) as HTMLOptionElement;
			element.value = option.id;
			element.textContent = option.label;
			element.selected = this.options.task ? this.options.task.projectId === option.id : option.id === projects[0].id;
		}

		// Model --------------------------------------------------------------
		const modelLabel = dom.append(target, dom.$('label.cs-scheduled-field'));
		modelLabel.textContent = localize('cleanSlate.scheduled.modelLabel', 'Model');
		const model = dom.append(dom.append(modelLabel, dom.$('span.cs-scheduled-select')), dom.$('select')) as HTMLSelectElement;
		const useCurrent = dom.append(model, dom.$('option')) as HTMLOptionElement;
		useCurrent.value = '';
		useCurrent.textContent = localize('cleanSlate.scheduled.currentModel', 'Current default ({0})', this.options.currentModel ?? this.options.currentProvider ?? 'managed');
		useCurrent.selected = !this.options.task?.model;
		for (const option of this.options.models) {
			const element = dom.append(model, dom.$('option')) as HTMLOptionElement;
			element.value = option.model;
			element.textContent = option.label ?? option.model;
			element.selected = !!this.options.task && this.options.task.model === option.model;
		}

		// Permissions --------------------------------------------------------
		const permissionsLabel = dom.append(content, dom.$('.cs-scheduled-field'));
		permissionsLabel.textContent = localize('cleanSlate.scheduled.permissionsLabel', 'Permissions');
		const permissions = dom.append(content, dom.$('.cs-scheduled-permissions'));
		let permissionMode: CleanSlateScheduledPermissionMode = this.options.task?.permissionMode ?? 'read-only';
		for (const candidate of PERMISSION_MODES) {
			const row = dom.append(permissions, dom.$('button.cs-scheduled-permission')) as HTMLButtonElement;
			row.type = 'button';
			row.dataset.mode = candidate.mode;
			row.setAttribute('aria-pressed', String(permissionMode === candidate.mode));
			const copy = dom.append(row, dom.$('.cs-scheduled-permission-copy'));
			dom.append(copy, dom.$('strong')).textContent = candidate.label;
			dom.append(copy, dom.$('small')).textContent = candidate.description;
			dom.append(row, dom.$('span.cs-scheduled-radio'));
			row.onclick = () => {
				permissionMode = candidate.mode;
				for (const sibling of permissions.querySelectorAll('button.cs-scheduled-permission')) {
					sibling.setAttribute('aria-pressed', String(sibling === row));
				}
			};
		}

		// Footer -------------------------------------------------------------
		const footer = dom.append(this.dialog, dom.$('.cs-scheduled-footer'));
		const status = dom.append(footer, dom.$('small.cs-scheduled-status'));
		status.textContent = '';
		// The only Cancel in the dialog: the header used to carry a second one.
		createCleanSlateActionButton(footer, {
			label: localize('cleanSlate.scheduled.cancel', 'Cancel'),
			action: () => this.close(),
			variant: 'secondary'
		});
		const submit = createCleanSlateActionButton(footer, {
			label: this.options.task
				? localize('cleanSlate.scheduled.save', 'Save task')
				: localize('cleanSlate.scheduled.create', 'Create task'),
			action: async () => {
				const promptValue = prompt.value.trim();
				const scheduleValue = schedule.value.trim();
				if (!promptValue || !scheduleValue) {
					status.textContent = localize('cleanSlate.scheduled.needPromptAndSchedule', 'A prompt and a schedule are required.');
					return;
				}
				if (!describeSchedule()) {
					status.textContent = localize('cleanSlate.scheduled.fixSchedule', 'CleanSlate could not read that schedule. See the note under the field.');
					return;
				}
				const selectedProject = projects.find(option => option.id === project.value);
				const selectedModel = this.options.models.find(option => option.model === model.value);
				status.textContent = localize('cleanSlate.scheduled.saving', 'Saving…');
				try {
					await this.options.onSubmit({
						title: promptValue.length <= 60 ? promptValue : promptValue.slice(0, 57) + '…',
						prompt: promptValue,
						projectId: project.value,
						projectName: selectedProject?.label,
						projectRoot: selectedProject?.folderPath,
						scheduleText: scheduleValue,
						// Both keys are always present, and "Current default"
						// sends null rather than undefined: the IPC channel
						// serializes as JSON, which drops undefined keys, so an
						// undefined model would arrive as "no change" and the
						// old pinned model would silently survive.
						provider: selectedModel?.provider ?? null,
						model: selectedModel?.model ?? null,
						permissionMode
					});
					this.close();
				} catch (error) {
					status.textContent = error instanceof Error ? error.message : String(error);
				}
			},
			variant: 'primary'
		});
		submit.setAttribute('data-testid', 'scheduled-task-submit');
	}

	private registerDisposables(dialog: HTMLDialogElement): void {
		dialog.addEventListener('close', () => this.options.onClose());
		dialog.addEventListener('cancel', event => {
			event.preventDefault();
			this.close();
		});
		dialog.addEventListener('keydown', event => {
			if ((event as KeyboardEvent).key === 'Escape') {
				this.close();
			}
		});
	}

	close(): void {
		if (this.disposed) {
			return;
		}
		this.dispose();
	}

	override dispose(): void {
		if (this.disposed) {
			return;
		}
		this.disposed = true;
		this.dialog.remove();
		super.dispose();
	}
}

const formStyles = `
	${CLEANSLATE_ACTION_BUTTON_STYLES}
	.cleanSlate-scheduled-task-dialog { --muted:var(--vscode-descriptionForeground); --line:var(--vscode-contrastBorder,color-mix(in srgb,var(--vscode-foreground) 12%,transparent)); --fill:color-mix(in srgb,var(--vscode-foreground) 4%,transparent); box-sizing:border-box; width:min(560px,calc(100vw - 32px)); max-height:calc(100dvh - 48px); overflow:hidden; padding:0; border:1px solid var(--line); border-radius:16px; background:var(--cleanSlate-agent-manager-panel-bg,var(--vscode-editor-background)); color:var(--vscode-foreground); box-shadow:0 30px 100px #0006; font:13px var(--vscode-font-family); }
	.cleanSlate-scheduled-task-dialog[open] { display:grid; grid-template-rows:auto minmax(0,1fr) auto; animation:cs-scheduled-enter 160ms ease-out; }
	.cleanSlate-scheduled-task-dialog:focus { outline:none; }
	@keyframes cs-scheduled-enter { from { opacity:0; transform:translateY(6px); } to { opacity:1; transform:translateY(0); } }
	.cleanSlate-scheduled-task-dialog::backdrop { background:#0007; backdrop-filter:blur(8px); }
	.cleanSlate-scheduled-task-dialog .cs-scheduled-header { display:flex; align-items:center; gap:12px; padding:24px 24px 18px; }
	.cleanSlate-scheduled-task-dialog .cs-scheduled-header h2 { margin:0; font-size:20px; line-height:28px; letter-spacing:-.025em; font-weight:550; flex:1; }
	.cleanSlate-scheduled-task-dialog .cs-scheduled-content { box-sizing:border-box; padding:2px 24px 20px; min-height:0; overflow-y:auto; overscroll-behavior:contain; display:grid; gap:18px; }
	.cleanSlate-scheduled-task-dialog .cs-scheduled-field { display:grid; align-content:start; gap:6px; min-width:0; font-size:12px; line-height:18px; font-weight:500; color:var(--vscode-foreground); }
	.cleanSlate-scheduled-task-dialog textarea, .cleanSlate-scheduled-task-dialog input, .cleanSlate-scheduled-task-dialog select { box-sizing:border-box; width:100%; min-height:38px; padding:9px 11px; border:1px solid var(--line); border-radius:9px; background:var(--vscode-input-background); color:var(--vscode-input-foreground); font:400 13px/18px var(--vscode-font-family); }
	.cleanSlate-scheduled-task-dialog textarea:focus-visible, .cleanSlate-scheduled-task-dialog input:focus-visible, .cleanSlate-scheduled-task-dialog select:focus-visible { outline:none; border-color:var(--vscode-focusBorder); box-shadow:0 0 0 2px color-mix(in srgb,var(--vscode-focusBorder) 14%,transparent); }
	.cleanSlate-scheduled-task-dialog textarea { min-height:84px; resize:vertical; }
	.cleanSlate-scheduled-task-dialog .cs-scheduled-columns { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:14px; }
	.cleanSlate-scheduled-task-dialog .cs-scheduled-select { position:relative; display:block; }
	.cleanSlate-scheduled-task-dialog .cs-scheduled-select::after { content:''; position:absolute; right:14px; top:14px; width:6px; height:6px; border:solid var(--muted); border-width:0 1.5px 1.5px 0; transform:rotate(45deg); pointer-events:none; }
	.cleanSlate-scheduled-task-dialog select { appearance:none; padding-right:32px; text-overflow:ellipsis; cursor:pointer; }
	.cleanSlate-scheduled-task-dialog small { font-size:12px; line-height:18px; font-weight:400; color:var(--muted); }
	.cleanSlate-scheduled-task-dialog .cs-scheduled-understood:not(:empty) { color:var(--vscode-foreground); }
	.cleanSlate-scheduled-task-dialog .cs-scheduled-understood-error:not(:empty) { color:var(--vscode-errorForeground); }
	.cleanSlate-scheduled-task-dialog .cs-scheduled-permissions { display:grid; gap:8px; margin-top:-12px; }
	.cleanSlate-scheduled-task-dialog .cs-scheduled-permission { display:flex; align-items:center; gap:12px; width:100%; padding:12px 14px; border:1px solid var(--line); border-radius:10px; background:transparent; color:inherit; cursor:pointer; text-align:left; font:inherit; }
	.cleanSlate-scheduled-task-dialog .cs-scheduled-permission:hover { background:var(--fill); }
	.cleanSlate-scheduled-task-dialog .cs-scheduled-permission[aria-pressed=true] { border-color:color-mix(in srgb,var(--vscode-foreground) 65%,transparent); background:var(--fill); }
	.cleanSlate-scheduled-task-dialog .cs-scheduled-permission-copy { display:grid; gap:3px; flex:1; min-width:0; }
	.cleanSlate-scheduled-task-dialog .cs-scheduled-permission-copy strong { font-size:13px; font-weight:500; }
	.cleanSlate-scheduled-task-dialog .cs-scheduled-permission-copy small { margin:0; }
	.cleanSlate-scheduled-task-dialog .cs-scheduled-radio { box-sizing:border-box; width:18px; height:18px; border-radius:50%; border:1.5px solid color-mix(in srgb,var(--vscode-foreground) 28%,transparent); flex-shrink:0; }
	.cleanSlate-scheduled-task-dialog .cs-scheduled-permission[aria-pressed=true] .cs-scheduled-radio { border-color:var(--vscode-foreground); box-shadow:inset 0 0 0 3px var(--vscode-editor-background); background:var(--vscode-foreground); }
	.cleanSlate-scheduled-task-dialog .cs-scheduled-footer { display:flex; align-items:center; justify-content:flex-end; gap:10px; padding:16px 24px; border-top:1px solid var(--line); background:var(--cleanSlate-agent-manager-panel-bg,var(--vscode-editor-background)); }
	.cleanSlate-scheduled-task-dialog .cleanSlate-action-button { min-height:36px; padding:0 15px; border-radius:999px; font-size:13px; }
	.cleanSlate-scheduled-task-dialog .cleanSlate-action-button.primary { background:var(--vscode-foreground); color:var(--vscode-editor-background); }
	.cleanSlate-scheduled-task-dialog .cleanSlate-action-button.primary:hover:not(:disabled) { background:color-mix(in srgb,var(--vscode-foreground) 88%,var(--vscode-editor-background)); }
	@media (max-width:480px) { .cleanSlate-scheduled-task-dialog .cs-scheduled-columns { grid-template-columns:minmax(0,1fr); } }
	.cleanSlate-scheduled-task-dialog .cs-scheduled-status { flex:1; text-align:left; color:var(--muted); }
	.cleanSlate-scheduled-task-dialog .cs-scheduled-status:not(:empty) { color:var(--vscode-errorForeground); }
`;
