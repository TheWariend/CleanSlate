import { test, expect, expectUsable } from './fixtures.mjs';

// The Scheduled section lives in its own container beside the chat list. The
// chat list reconciles the children it owns, so a section rendered into the
// shared list was removed on every redraw and could even be reused as the
// Projects heading. These tests redraw the chat list and check the section
// survives, keeps its own heading, and stays keyboard reachable.
async function mount(page) {
	await page.evaluate(async () => {
		await import('/qa/browser-fixtures.mjs');
		const { CleanSlateScheduledTasksView } = await import('/vs/workbench/contrib/cleanSlate/browser/agentManager/cleanSlateScheduledTasksView.js');
		const { CleanSlateAgentManagerSidebarView } = await import('/vs/workbench/contrib/cleanSlate/browser/agentManager/cleanSlateAgentManagerSidebarView.js');
		const root = document.getElementById('fixture');
		root.style.cssText = 'width:280px;padding:12px;background:var(--vscode-sideBar-background);--cleanSlate-agent-manager-active-bg:rgba(128,128,128,.18);--cleanSlate-agent-manager-text:var(--vscode-foreground);--cleanSlate-agent-manager-row-radius:6px';
		// The shell's left nav: the chat list and the scheduled list are siblings.
		const leftNav = document.createElement('div');
		leftNav.className = 'cleanSlate-agent-manager-left-nav';
		const workspaceList = document.createElement('div');
		workspaceList.className = 'cleanSlate-agent-manager-projects';
		const scheduledList = document.createElement('div');
		scheduledList.className = 'cleanSlate-agent-manager-scheduled';
		leftNav.append(workspaceList, scheduledList);
		root.append(leftNav);

		const entry = { id: 'project', label: 'musclememory' };
		const sessions = [{ id: 'chat-1', title: 'Clean up agent memory', savedAt: 1, history: [] }];
		const sidebar = new CleanSlateAgentManagerSidebarView(workspaceList);
		const renderChats = () => sidebar.render({
			groups: [{ key: 'project', label: 'musclememory', entry, sessions }], filter: '', activeSessionId: 'chat-1', selectedWorkspaceKey: 'project',
			getGroupEntry: () => entry, getWorkspaceEntryKey: () => 'project', isRunningSession: () => false,
			onSelectWorkspace() {}, onNewChatForWorkspace() {}, onRestoreSession() {}, onDeleteSession() {}, onShowProjectActions() {}, onPrefetchSessions() {}
		});
		renderChats();

		const actions = {
			onCreateTask() { globalThis.createdTask = (globalThis.createdTask ?? 0) + 1; },
			onRunNow(task) { globalThis.ranTask = task.id; },
			onTogglePause(task) { globalThis.pausedTask = task.id; },
			onEdit(task) { globalThis.editedTask = task.id; },
			onDelete(task) { globalThis.deletedTask = task.id; },
			onOpenRun(task, run) { globalThis.openedRun = run.id; }
		};
		const scheduled = new CleanSlateScheduledTasksView(scheduledList);
		const tasks = [
			{
				version: 1, id: 'task-1', title: 'Nightly tests', prompt: 'Run the tests.', projectId: 'project',
				schedule: { interval: { unit: 'day', every: 1, at: '02:00' } }, scheduleText: 'every night at 2:00',
				permissionMode: 'read-only', paused: false, createdAt: 1, updatedAt: 1,
				scheduleLabel: 'Every day at 02:00', nextRunAt: Date.now() + 3_600_000, isRunning: false,
				lastRun: { version: 1, id: 'run-1', taskId: 'task-1', dueAt: Date.now() - 3_600_000, status: 'completed', trigger: 'scheduled' }
			},
			{
				version: 1, id: 'task-2', title: 'Weekly report', prompt: 'Write the report.', projectId: 'project',
				schedule: { interval: { unit: 'week', every: 1, weekday: 1, at: '09:00' } }, scheduleText: 'every monday at 9am',
				permissionMode: 'default', paused: true, createdAt: 1, updatedAt: 1,
				scheduleLabel: 'Every Monday at 09:00', nextRunAt: undefined, isRunning: false,
				lastRun: { version: 1, id: 'run-2', taskId: 'task-2', dueAt: Date.now() - 7_200_000, status: 'missed', trigger: 'scheduled' }
			}
		];
		const renderScheduled = () => scheduled.render({ tasks, actions });
		renderScheduled();

		globalThis.qa = { renderChats, renderScheduled, sidebar, scheduled, workspaceList, scheduledList };
	});
}

test('the Scheduled section survives a chat list redraw', async ({ page }) => {
	await mount(page);

	const section = page.locator('.cleanSlate-agent-manager-scheduled .cleanSlate-scheduled-section');
	await expect(section).toHaveCount(1);
	await expect(section.locator('.cleanSlate-agent-manager-section-title')).toHaveText('Scheduled');
	await expect(page.locator('.cleanSlate-scheduled-task')).toHaveCount(2);

	// Redraw the chat list several times, including the empty state that
	// replaces every child it owns.
	for (const filter of ['', 'nomatch', '', 'nomatch', '']) {
		await page.evaluate(filter => {
			qa.sidebar.render({
				groups: filter ? [] : [{ key: 'project', label: 'musclememory', entry: { id: 'project', label: 'musclememory' }, sessions: [{ id: 'chat-1', title: 'Clean up agent memory', savedAt: 1, history: [] }] }],
				filter, activeSessionId: 'chat-1', selectedWorkspaceKey: 'project',
				getGroupEntry: () => ({ id: 'project', label: 'musclememory' }), getWorkspaceEntryKey: () => 'project', isRunningSession: () => false,
				onSelectWorkspace() {}, onNewChatForWorkspace() {}, onRestoreSession() {}, onDeleteSession() {}, onShowProjectActions() {}, onPrefetchSessions() {}
			});
		}, filter);
		await expect(section, `the Scheduled section is still there after a redraw with filter "${filter}"`).toHaveCount(1);
		await expect(section.locator('.cleanSlate-agent-manager-section-title')).toHaveText('Scheduled');
		await expect(page.locator('.cleanSlate-scheduled-task')).toHaveCount(2);
	}

	// The Projects heading is the chat list's own, never the Scheduled one.
	await expect(page.locator('.cleanSlate-agent-manager-projects .cleanSlate-agent-manager-section-title').first()).toHaveText('Projects');
	await expect(page.locator('.cleanSlate-agent-manager-projects .cleanSlate-scheduled-section')).toHaveCount(0);
});

test('each task shows its name, next run and last result', async ({ page }) => {
	await mount(page);

	const first = page.locator('[data-task-id="task-1"]');
	await expect(first.locator('.session-title')).toHaveText('Nightly tests');
	await expect(first.locator('.cleanSlate-scheduled-next')).toContainText('Next:');
	await expect(first.locator('.cleanSlate-scheduled-result')).toHaveText('Finished');

	const second = page.locator('[data-task-id="task-2"]');
	await expect(second.locator('.session-title')).toHaveText('Weekly report');
	await expect(second.locator('.cleanSlate-scheduled-next')).toHaveText('Paused');
	await expect(second.locator('.cleanSlate-scheduled-result')).toHaveText('Missed');
});

test('the Scheduled controls are real buttons, keyboard reachable and not nested', async ({ page }) => {
	await mount(page);

	// "New task" is visible without hovering and is a button.
	const newTask = page.locator('.cleanSlate-scheduled-new-task');
	await expectUsable(newTask);
	await expect(newTask).toHaveJSProperty('tagName', 'BUTTON');
	await newTask.click();
	expect(await page.evaluate(() => globalThis.createdTask)).toBe(1);

	// Row actions are buttons, and no button is nested inside another button.
	const nested = await page.evaluate(() => document.querySelectorAll('button button').length);
	expect(nested, 'no button may be nested inside another button').toBe(0);

	const row = page.locator('[data-task-id="task-1"]');
	await expect(row).toHaveJSProperty('tagName', 'DIV');
	for (const label of ['Run now', 'Pause', 'Edit', 'Delete']) {
		const action = row.locator(`button[aria-label="${label}"]`);
		await expect(action).toHaveCount(1);
		await expect(action).toHaveJSProperty('tagName', 'BUTTON');
	}

	// Every control can be reached and activated from the keyboard.
	await page.evaluate(() => document.querySelector('.cleanSlate-scheduled-new-task').focus());
	await expect(newTask).toBeFocused();
	await page.keyboard.press('Tab');
	const focused = await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.className);
	expect(focused, 'Tab moves into the task rows').toBeTruthy();

	await row.locator('button[aria-label="Run now"]').focus();
	await page.keyboard.press('Enter');
	expect(await page.evaluate(() => globalThis.ranTask)).toBe('task-1');
	await row.locator('button[aria-label="Edit"]').focus();
	await page.keyboard.press('Enter');
	expect(await page.evaluate(() => globalThis.editedTask)).toBe('task-1');
});

test('next run and last result are not cut off at the default sidebar width', async ({ page }) => {
	await mount(page);

	for (const taskId of ['task-1', 'task-2']) {
		const row = page.locator(`[data-task-id="${taskId}"]`);
		const rowBox = await row.boundingBox();
		for (const selector of ['.cleanSlate-scheduled-next', '.cleanSlate-scheduled-result']) {
			const box = await row.locator(selector).boundingBox();
			expect(box, `${selector} is laid out`).toBeTruthy();
			expect(box.x + box.width, `${selector} fits inside the row`).toBeLessThanOrEqual(rowBox.x + rowBox.width + 1);
			expect(box.width, `${selector} is not collapsed`).toBeGreaterThan(20);
		}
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
