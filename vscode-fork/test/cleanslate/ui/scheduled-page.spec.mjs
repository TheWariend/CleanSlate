import { test, expect, expectUsable } from './fixtures.mjs';

// Scheduled is a page over the chat area, opened from its own sidebar row like
// Plugins. These tests build the real sidebar and mount the real page.
async function mount(page, tasks) {
	await page.evaluate(async tasks => {
		await import('/qa/browser-fixtures.mjs');
		const { CleanSlateScheduledTasksView } = await import('/vs/workbench/contrib/cleanSlate/browser/agentManager/cleanSlateScheduledTasksView.js');
		const { CleanSlateAgentManagerShellView } = await import('/vs/workbench/contrib/cleanSlate/browser/agentManager/cleanSlateAgentManagerShellView.js');
		const { DisposableStore } = await import('/vs/base/common/lifecycle.js');
		const root = document.getElementById('fixture');
		root.className = 'cleanSlate-agent-manager-surface integrated-titlebar';
		root.style.cssText = 'height:100vh;--cleanSlate-agent-manager-nav-width:260px;--cleanSlate-agent-manager-active-bg:rgba(128,128,128,.18);--cleanSlate-agent-manager-text:var(--vscode-foreground)';
		globalThis.calls = [];
		const record = name => (task, run) => calls.push([name, task?.id, run?.id].filter(Boolean).join(' '));
		const shell = new CleanSlateAgentManagerShellView().build(root, {
			integratedTitlebar: true, disposables: new DisposableStore(), isLeftNavVisible: () => true,
			onToggleLeftNav() {}, onNewChat() {}, onNewThread() {}, onNewBrowserTab() {}, onSearchInput() {}, onOpenSettings() {},
			onOpenPlugins: record('plugins'), onOpenScheduled: record('scheduled'), onSignIn: async () => {}, onSignOut: async () => {}, onExitToEditor() {}, onToggleRightPane() {}
		});
		shell.startupLoadingOverlay.remove();
		const host = document.createElement('div');
		host.style.cssText = 'position:absolute;inset:0;z-index:55';
		shell.main.append(host);
		const view = new CleanSlateScheduledTasksView(host, {
			onCreateTask: record('create'), onRunNow: record('run'), onTogglePause: record('pause'),
			onEdit: record('edit'), onDelete: record('delete'), onOpenRun: record('open')
		});
		const now = Date.now();
		const base = { version: 1, prompt: 'Do it.', projectId: 'project', projectName: 'musclememory', permissionMode: 'read-only', createdAt: 1, updatedAt: 1, isRunning: false, paused: false };
		globalThis.savedTasks = [
			{ ...base, id: 'task-1', title: 'Nightly tests', scheduleLabel: 'Every day at 02:00', nextRunAt: now + 3_600_000, lastRun: { id: 'run-1', taskId: 'task-1', status: 'completed' } },
			{ ...base, id: 'task-2', title: 'Weekly report', scheduleLabel: 'Every Monday at 09:00', paused: true, lastRun: { id: 'run-2', taskId: 'task-2', status: 'missed' } },
			{ ...base, id: 'task-3', title: 'Check dependencies', scheduleLabel: 'Every 15 minutes', nextRunAt: now + 900_000 }
		];
		globalThis.view = view;
		if (tasks !== 'loading') { view.render(tasks === 'none' ? [] : savedTasks); }
	}, tasks);
}

test('Scheduled is a sidebar row under Plugins and has no section of its own there', async ({ page }) => {
	await mount(page);
	const nav = page.locator('.cleanSlate-agent-manager-nav');
	await expect(nav.locator('> button')).toHaveText(['New chat', 'Plugins', 'Scheduled']);
	const row = nav.getByRole('button', { name: 'Scheduled' });
	await expectUsable(row);
	await row.click();
	expect(await page.evaluate(() => calls)).toEqual(['scheduled']);
	await expect(nav.locator('.cleanSlate-scheduled-task')).toHaveCount(0);
});

test('each task shows its name, last result, schedule, project and next run', async ({ page }) => {
	await mount(page);
	const first = page.locator('[data-task-id="task-1"]');
	await expect(first.locator('.cleanSlate-scheduled-title')).toHaveText('Nightly tests');
	await expect(first.locator('.cleanSlate-scheduled-result')).toHaveText('Finished');
	await expect(first.locator('.cleanSlate-scheduled-when')).toHaveText('Every day at 02:00 · musclememory');
	await expect(first.locator('.cleanSlate-scheduled-next')).toContainText(/^Next: (Today|Tomorrow) at/);

	const second = page.locator('[data-task-id="task-2"]');
	await expect(second.locator('.cleanSlate-scheduled-result')).toHaveText('Missed');
	await expect(second.locator('.cleanSlate-scheduled-next')).toHaveText('Paused');

	// A task that has never run says so and has nothing to open.
	const third = page.locator('[data-task-id="task-3"]');
	await expect(third.locator('.cleanSlate-scheduled-result')).toHaveText('Not run yet');
	await expect(third.locator('.cleanSlate-scheduled-open')).toBeDisabled();
});

test('search and filters narrow the list and explain an empty result', async ({ page }) => {
	await mount(page);
	const titles = page.locator('.cleanSlate-scheduled-title');
	const empty = page.locator('.cleanSlate-scheduled-empty');
	await expect(titles).toHaveCount(3);
	await expect(empty).toBeHidden();

	await page.getByRole('button', { name: 'Paused', exact: true }).click();
	await expect(titles).toHaveText(['Weekly report']);
	await page.getByRole('button', { name: 'Active', exact: true }).click();
	await expect(titles).toHaveText(['Nightly tests', 'Check dependencies']);

	await page.getByRole('searchbox', { name: 'Search tasks' }).fill('weekly');
	await expect(titles).toHaveCount(0);
	await expect(empty).toContainText('No matching tasks');
	await page.getByRole('button', { name: 'All', exact: true }).click();
	await expect(titles).toHaveText(['Weekly report']);
});

test('the list says it is empty only once tasks have loaded', async ({ page }) => {
	await mount(page, 'loading');
	const empty = page.locator('.cleanSlate-scheduled-empty');
	await expect(empty).toBeHidden();
	await page.evaluate(() => view.render([]));
	await expect(empty).toContainText('No scheduled tasks');
	await expectUsable(page.getByRole('button', { name: 'New task' }));
});

test('the controls are real buttons, keyboard reachable and keep focus on a redraw', async ({ page }) => {
	await mount(page);
	const newTask = page.getByRole('button', { name: 'New task' });
	await expectUsable(newTask);
	await newTask.click();

	expect(await page.evaluate(() => document.querySelectorAll('button button').length), 'no button may be nested inside another button').toBe(0);

	const row = page.locator('[data-task-id="task-1"]');
	// Hidden actions cannot be pressed by a tap on the next run in front of them.
	expect(await row.getByRole('button', { name: 'Delete' }).evaluate(button => {
		const { x, y, width, height } = button.getBoundingClientRect();
		return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
	})).toBe(false);
	await row.locator('.cleanSlate-scheduled-open').focus();
	await page.keyboard.press('Enter');
	for (const label of ['Run now', 'Pause', 'Edit', 'Delete']) {
		await page.keyboard.press('Tab');
		const action = row.getByRole('button', { name: label });
		await expect(action).toBeFocused();
		// Reaching an action with the keyboard also reveals it.
		await expectUsable(action);
		await page.evaluate(() => view.render(savedTasks));
		await expect(action).toBeFocused();
		await page.keyboard.press('Enter');
	}
	expect(await page.evaluate(() => calls)).toEqual(['create', 'open task-1 run-1', 'run task-1', 'pause task-1', 'edit task-1', 'delete task-1']);
	await expect(page.locator('[data-task-id="task-2"]').getByRole('button', { name: 'Resume' })).toHaveCount(1);
});

test('rows stay inside a narrow page', async ({ page }) => {
	await page.setViewportSize({ width: 720, height: 700 });
	await mount(page);
	const main = page.locator('.cleanSlate-scheduled-page .cleanSlate-customize-main');
	expect(await main.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
	for (const id of ['task-1', 'task-2', 'task-3']) {
		const row = page.locator(`[data-task-id="${id}"]`);
		const copy = await row.locator('.cleanSlate-scheduled-open').boundingBox();
		const side = await row.locator('.cleanSlate-scheduled-side').boundingBox();
		expect(copy.width).toBeGreaterThan(100);
		expect(copy.x + copy.width, 'the name does not run under the next run').toBeLessThanOrEqual(side.x);
	}
});

test('the New task form focuses Prompt, has one Cancel, and previews the schedule', async ({ page }) => {
	await page.evaluate(async () => {
		await import('/qa/browser-fixtures.mjs');
		const { CleanSlateScheduledTaskFormDialog } = await import('/vs/workbench/contrib/cleanSlate/browser/agentManager/cleanSlateScheduledTaskForm.js');
		const root = document.getElementById('fixture');
		root.style.cssText = 'width:900px;height:700px;background:var(--vscode-editor-background);--vscode-errorForeground:#f14c4c;--vscode-focusBorder:#3989ff;--vscode-input-background:#282828;--vscode-input-foreground:#dedede;--vscode-descriptionForeground:#aaa;--vscode-button-background:#1768cb;--vscode-button-foreground:#fff';
		globalThis.formSubmissions = [];
		globalThis.formDialog = new CleanSlateScheduledTaskFormDialog(root, {
			projects: [{ id: 'project', label: 'musclememory', folderPath: '/tmp/musclememory' }],
			models: [{ provider: 'openai', model: 'gpt-5', label: 'GPT-5' }],
			currentProvider: 'openai',
			currentModel: 'gpt-5',
			onSubmit: input => { globalThis.formSubmissions.push(input); },
			onClose() { globalThis.formClosed = true; }
		});
	});

	const dialog = page.locator('dialog.cleanSlate-scheduled-task-dialog');
	await expect(dialog).toBeVisible();

	// Prompt is focused on open, not Cancel.
	const prompt = dialog.locator('textarea');
	await expect(prompt).toBeFocused();

	// Exactly one Cancel button.
	await expect(dialog.getByRole('button', { name: 'Cancel' })).toHaveCount(1);

	// The understood schedule and next run appear before saving.
	const schedule = dialog.locator('input[type=text]');
	await schedule.fill('every monday and wednesday at 9am');
	const understood = dialog.locator('.cs-scheduled-understood');
	await expect(understood).toContainText('Every Monday and Wednesday at 09:00');
	await expect(understood).toContainText('next run');

	// Several times of day are one task, and both times are shown.
	await schedule.fill('every day at 9am and 5pm');
	await expect(understood).not.toHaveClass(/cs-scheduled-understood-error/);
	await expect(understood).toContainText('Every day at 09:00 and 17:00');

	// "except" removes a day instead of being read as the excluded day.
	await schedule.fill('every day except sunday at 9am');
	await expect(understood).not.toHaveClass(/cs-scheduled-understood-error/);
	await expect(understood).toContainText('Every Monday, Tuesday, Wednesday, Thursday, Friday and Saturday at 09:00');

	// A schedule CleanSlate cannot read is explained, not silently accepted.
	await schedule.fill('first monday of the month at 9am');
	await expect(understood).toHaveClass(/cs-scheduled-understood-error/);
	await expect(understood).toContainText(/first monday/i);

	// Read-only is preselected.
	await expect(dialog.locator('button.cs-scheduled-permission[data-mode="read-only"]')).toHaveAttribute('aria-pressed', 'true');

	// Submitting a valid schedule sends the understood values.
	await prompt.fill('Run the tests.');
	await schedule.fill('every night at 2:00');
	await dialog.locator('[data-testid="scheduled-task-submit"]').click();
	await expect.poll(() => page.evaluate(() => globalThis.formSubmissions.length)).toBe(1);
	const submitted = await page.evaluate(() => globalThis.formSubmissions[0]);
	expect(submitted.scheduleText).toBe('every night at 2:00');
	expect(submitted.permissionMode).toBe('read-only');
	expect(submitted.prompt).toBe('Run the tests.');
});
