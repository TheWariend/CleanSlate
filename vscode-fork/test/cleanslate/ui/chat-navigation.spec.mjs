import { test, expect, expectUsable } from './fixtures.mjs';

async function mountWorkspaceHistory(page) {
	await page.evaluate(async () => {
		await import('/qa/browser-fixtures.mjs');
		const { DisposableStore } = await import('/vs/base/common/lifecycle.js');
		const { CleanSlateAgentWorkspaceOverlay } = await import('/vs/workbench/contrib/cleanSlate/browser/agentManager/cleanSlateAgentWorkspaceOverlay.js');
		const { CleanSlateAgentManagerShellView } = await import('/vs/workbench/contrib/cleanSlate/browser/agentManager/cleanSlateAgentManagerShellView.js');
		const { CleanSlateAgentManagerThreadTabsView } = await import('/vs/workbench/contrib/cleanSlate/browser/agentManager/cleanSlateAgentManagerThreadTabsView.js');
		const { CleanSlateWorkspaceTerminals } = await import('/vs/workbench/contrib/cleanSlate/browser/agentManager/cleanSlateWorkspaceTerminals.js');
		const root = document.getElementById('fixture');
		root.className = 'cleanSlate-agent-manager-surface integrated-titlebar';
		const projects = [{ id: 'app', label: 'App' }, { id: 'docs', label: 'Docs' }];
		const sessions = ['First chat', 'Second chat', 'Third chat'].map((title, index) => ({
			id: `chat-${index}`, title, workspace: projects[index % 2], savedAt: 1, history: [{ role: 'user', content: title }]
		}));
		let current = sessions[0];
		const errors = [];
		const browserTabs = new Map();
		const manager = Object.create(CleanSlateAgentWorkspaceOverlay.prototype);
		const shell = new CleanSlateAgentManagerShellView().build(root, {
			integratedTitlebar: true, disposables: new DisposableStore(),
			isLeftNavVisible: () => !root.classList.contains('nav-collapsed'),
			onToggleLeftNav: () => root.classList.toggle('nav-collapsed'),
			onNavigateHistory: direction => manager.navigateWorkspaceHistory(direction),
			onOpenTerminalWorkspace: () => manager.showWorkspaceTerminalTab(),
			onOpenPlugins: () => manager.showCustomizePage(), onOpenScheduled: () => manager.showScheduledPage(),
			onNewBrowserTab: () => {
				browserTabs.set('browser-tab', { id: 'browser-tab', browser: true, running: false });
				manager.showWorkspaceBrowserTab('browser-tab');
			},
			onNewChat: () => manager.showNewChatAgentPicker(), onNewThread: () => manager.startNewChat(), onSearchInput() {}, onOpenSettings() {},
			onSignIn: async () => {}, onSignOut: async () => {}, onExitToEditor() {}, onToggleRightPane() {},
		});
		const workspaceTerminals = new CleanSlateWorkspaceTerminals({}, {}, {}, () => {}, () => {});
		const pendingCwd = new Promise(() => {});
		workspaceTerminals.mount(shell.main, shell.terminalToolbarHost);
		Object.assign(manager, {
			root, targetWindow: window, historyNavigation: shell.historyNavigation, workspaceHistory: [], workspaceHistoryIndex: -1,
			pageButtons: { plugins: shell.pluginsButton, scheduled: shell.scheduledButton }, scheduledTasks: [],
			workspaceSelectionRequest: 0, projectTreeRenderRequest: 0, workspaceTerminalsActive: false, threadTabsElement: shell.threadTabs,
			threadTabsView: new CleanSlateAgentManagerThreadTabsView(), threadContentId: shell.main.id = 'history-content',
			workspaceEntries: projects, selectedWorkspaceEntry: projects[0], sessionCache: new Map(sessions.map(session => [session.id, session])),
			openWorkspaceTabIds: sessions.map(session => session.id), deletedSessionIds: new Set(),
			projectProvider: { getWorkspaceEntryForSession: session => session.workspace, getWorkspaceEntryKey: project => project.id },
			sidebarViewModel: { getActiveSessionId: () => current.id, isSessionRunning: () => false,
				runWithRestoringSession: run => run(), restoreSession: session => { current = session; }, getTranscriptHistory: () => [] },
			workspaceBrowser: {
				getTabs: () => [...browserTabs.values()], hasTab: id => browserTabs.has(id), closeTab: id => browserTabs.delete(id),
				activate(id) { this.activeTabId = id; }, setVisible() {},
			},
			browserAutomationService: { setOpenBrowserVisible: async () => {} },
			instantiationService: { invokeFunction: () => undefined }, cleanSlateMainService: { discoverExternalAgentPlugins: async () => ({ entries: [], warnings: [] }) },
			storageService: { getBoolean: (_key, _scope, fallback) => fallback, getNumber: (_key, _scope, fallback) => fallback },
			workspaceTerminals, composerView: { focus() {} },
			composerDraftController: { persistDraft() {}, switchToActiveSession() {} }, historyProvider: { archiveSessionIfChanged() {} },
			notificationService: { error: message => errors.push(message) }, hydrateSession: async session => session,
			isDeletedSession: session => manager.deletedSessionIds.has(session.id), rememberActiveThread: () => current,
			dismissAgentPicker() {}, rememberSessions() {}, rememberActiveSessionForWorkspace() {}, hideWorkspaceSelector() {},
			cancelBrowserPaneLayout() {}, invalidateWorkspaceDataCache() {}, saveRightPaneStateForActiveSession() {},
			restoreRightPaneStateForActiveSession() {}, restoreCurrentSessionView() {}, adoptVisibleIdeBrowserForActiveSessionIfNeeded() {},
			updateComposerWorkspaceLabel() {}, updateProjectTreeActiveState() {}, updateRightPaneChrome() {}, layoutRightPane() {}, renderSessions() {},
			setRightPaneWidth() {}, hideBrowserChatPopups() {}, maybeShowBrowserImport: async () => {},
			updateWorkspaceTerminalView: () => {
				if (!manager.workspaceTerminalsActive) { return; }
				const project = manager.selectedWorkspaceEntry;
				shell.main.dataset.terminalProject = project.id;
				workspaceTerminals.show({ key: project.id, label: project.label, resolveCwd: () => pendingCwd });
			},
			refreshChrome: () => manager.renderThreadTabs()
		});
		manager.renderThreadTabs();
		manager.recordWorkspaceLocation();
		globalThis.workspaceHistoryQA = { manager, projects, sessions, errors };
	});
}

test('titlebar arrows revisit chats and terminal projects through workspace history', async ({ page }) => {
	await mountWorkspaceHistory(page);
	const history = page.getByRole('group', { name: 'Workspace history' });
	const back = history.getByRole('button', { name: 'Back', exact: true });
	const forward = history.getByRole('button', { name: 'Forward', exact: true });
	const firstChat = page.getByRole('tab', { name: 'First chat' });
	const secondChat = page.getByRole('tab', { name: 'Second chat' });
	const terminalLauncher = page.getByRole('button', { name: 'Open project terminals' });
	const projectPicker = page.getByRole('button', { name: /^Switch project from / });
	await expect(back).toBeDisabled();
	await expect(forward).toBeDisabled();
	const sidebar = await page.locator('.cleanSlate-agent-manager-nav').boundingBox();
	const group = await history.boundingBox();
	expect(sidebar.x + sidebar.width - group.x - group.width).toBeCloseTo(10, 0);

	await secondChat.click();
	await expect(secondChat).toHaveAttribute('aria-selected', 'true');
	await expectUsable(back);
	await back.press('Enter');
	await expect(firstChat).toHaveAttribute('aria-selected', 'true');
	await expect(back).toBeDisabled();
	await forward.click();
	await expect(secondChat).toHaveAttribute('aria-selected', 'true');

	await terminalLauncher.click();
	const main = page.locator('.cleanSlate-agent-manager-main');
	await expect(main).toHaveAttribute('data-terminal-project', 'docs');
	expect(await history.boundingBox()).toEqual(group);
	await expectUsable(projectPicker);
	expect((await projectPicker.boundingBox()).x).toBeGreaterThan(group.x + group.width);
	await page.evaluate(() => workspaceHistoryQA.manager.selectWorkspace(workspaceHistoryQA.projects[0]));
	await expect(main).toHaveAttribute('data-terminal-project', 'app');
	await back.click();
	await expect(main).toHaveAttribute('data-terminal-project', 'docs');
	await back.click();
	await expect(secondChat).toHaveAttribute('aria-selected', 'true');
	await expect(page.locator('.cleanSlate-agent-manager-surface')).not.toHaveClass(/terminal-mode/);
	expect(await history.boundingBox()).toEqual(group);

	await page.getByRole('tab', { name: 'Third chat' }).click();
	await expect(forward).toBeDisabled();
	await page.setViewportSize({ width: 680, height: 760 });
	await expectUsable(back);
	const compactGroup = await history.boundingBox();
	const tabs = await page.getByRole('tablist', { name: 'Threads' }).boundingBox();
	expect(compactGroup.x + compactGroup.width).toBeLessThan(tabs.x);
	await terminalLauncher.click();
	await expectUsable(projectPicker);
	expect(await history.boundingBox()).toEqual(compactGroup);
	expect((await projectPicker.boundingBox()).x).toBeGreaterThan(compactGroup.x + compactGroup.width);
});

test('new chat reuses one unsent thread per project and preserves its draft when changing agents', async ({ page }) => {
	await mountWorkspaceHistory(page);
	await page.evaluate(async () => {
		const { URI } = await import('/vs/base/common/uri.js');
		const { DisposableStore } = await import('/vs/base/common/lifecycle.js');
		const { CleanSlateAgentManagerProjectProvider } = await import('/vs/workbench/contrib/cleanSlate/browser/agentManager/cleanSlateAgentManagerProjectProvider.js');
		const { CleanSlateAgentManagerSessionMapper } = await import('/vs/workbench/contrib/cleanSlate/browser/agentManager/cleanSlateAgentManagerSessionMapper.js');
		const { CleanSlateAgentManagerComposerDraftController } = await import('/vs/workbench/contrib/cleanSlate/browser/agentManager/cleanSlateAgentManagerComposerDraftController.js');
		const { CleanSlateChatComposerProvider } = await import('/vs/workbench/contrib/cleanSlate/browser/chat/providers/cleanSlateChatComposerProvider.js');
		const { manager } = workspaceHistoryQA;
		const methods = Object.getPrototypeOf(manager);
		const projects = ['one', 'two'].map(name => {
			const folderUri = URI.file(`/qa/${name}/workspace`);
			return { id: folderUri.toString(), label: 'workspace', folderUri, current: name === 'one' };
		});
		const main = document.getElementById('history-content');
		const bottomHost = main.appendChild(document.createElement('div'));
		bottomHost.style.cssText = 'position:relative;margin:auto 20px 20px';
		const input = bottomHost.appendChild(document.createElement('textarea'));
		input.setAttribute('aria-label', 'Draft message');
		const sessionMapper = new CleanSlateAgentManagerSessionMapper();
		const composerProvider = new CleanSlateChatComposerProvider();
		const viewModel = manager.sidebarViewModel;
		let count = 0;
		let current;
		const createThread = metadata => viewModel.restoreSession({ id: `new-${++count}`, title: 'New thread', savedAt: Date.now(), history: [], ...metadata });
		const composerView = { focus: () => input.focus(), getValue: () => input.value, setValue: value => { input.value = value; }, setGenerating() {} };
		Object.assign(manager, {
			projectProvider: new CleanSlateAgentManagerProjectProvider(), sessionMapper, selectedWorkspaceEntry: projects[0], workspaceEntries: projects,
			sessionCache: new Map(), openWorkspaceTabIds: [], workspaceHistory: [], workspaceHistoryIndex: -1,
			instantiationService: { invokeFunction: async () => true },
			rememberActiveThread: methods.rememberActiveThread,
			rememberSessions: sessions => sessions.forEach(session => manager.sessionCache.set(session.id, session)),
			historyProvider: { ...manager.historyProvider, getWorkspaceName: () => 'workspace' },
			cleanSlateMainService: { listExternalAgents: async () => [{ id: 'example', name: 'Example agent', available: true }] },
			sessionProvider: { hasCurrentSessionContent: () => sessionMapper.hasVisibleSessionContent(current), buildCurrentSessionSummary: () => current },
			composerView, composerDraftController: new CleanSlateAgentManagerComposerDraftController(viewModel, () => composerView),
			chatSurface: main, bottomHost, dismissAgentPicker: methods.dismissAgentPicker, agentPickerRequest: 0, agentPickerDisposables: new DisposableStore(),
			externalAgentDescriptors: new Map(), externalModelRequests: new Map(), externalModelNames: new Map(), externalControls: new Map(),
			transcriptView: { clear() {} }, planPanelView: { clear() {} }, planningQuestionView: { clear() {} },
			planApprovalView: { resetDismissed() {}, hide() {} }, commandApprovalView: { hide() {} },
			syncComposerWithCurrentSession() {}, renderImagePreviews() {}, renderSelectionReferences() {}
		});
		Object.assign(viewModel, {
			getActiveSessionId: () => current.id, getCurrentSessionSnapshot: () => current,
			restoreSession: session => { current = session; composerProvider.setActiveSession(session.id); },
			getIsGenerating: () => false, startNewChat: createThread,
			clearPendingImages: () => composerProvider.clearPendingImages(), clearPendingSelectionReferences: () => composerProvider.clearPendingSelectionReferences()
		});
		createThread(manager.toSessionWorkspaceMetadata(projects[0]));
		composerProvider.addPendingImage('data:image/png;base64,AA==');
		manager.composerDraftController.switchToActiveSession();
		manager.renderThreadTabs();
		Object.assign(workspaceHistoryQA, { draftProjects: projects, composerProvider });
	});
	const tabs = page.getByRole('tablist', { name: 'Threads', exact: true }).getByRole('tab');
	const draft = page.getByRole('textbox', { name: 'Draft message' });
	const newThread = page.getByRole('button', { name: 'New thread', exact: true });
	await draft.fill('Draft for project one');
	await newThread.click();
	await expect(tabs).toHaveCount(1);
	await expect(draft).toHaveValue('Draft for project one');

	await page.evaluate(() => workspaceHistoryQA.manager.startNewChatInProject(workspaceHistoryQA.draftProjects[1]));
	await expect(tabs).toHaveCount(2);
	await expect(draft).toHaveValue('');
	await draft.fill('Draft for project two');
	await page.evaluate(() => workspaceHistoryQA.manager.startNewChatInProject(workspaceHistoryQA.draftProjects[0]));
	await expect(tabs).toHaveCount(2);
	await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
	await expect(draft).toHaveValue('Draft for project one');

	await page.getByRole('button', { name: 'New chat', exact: true }).click();
	await page.getByRole('tab', { name: 'Example agent', exact: true }).click();
	await expect(tabs).toHaveCount(2);
	await expect(draft).toHaveValue('Draft for project one');
	expect(await page.evaluate(() => workspaceHistoryQA.manager.sidebarViewModel.getCurrentSessionSnapshot().externalAgent?.agentId)).toBe('example');
	expect(await page.evaluate(() => workspaceHistoryQA.composerProvider.getPendingImages())).toEqual(['data:image/png;base64,AA==']);
	await page.evaluate(() => {
		const { manager } = workspaceHistoryQA;
		const current = manager.sidebarViewModel.getCurrentSessionSnapshot();
		manager.sidebarViewModel.restoreSession({ ...current, history: [{ role: 'user', content: 'Sent message' }] });
		manager.renderThreadTabs();
	});
	await newThread.click();
	await expect(tabs).toHaveCount(3);
	await expect(draft).toHaveValue('');
	await tabs.nth(1).click();
	await newThread.click();
	await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
	await expect(draft).toHaveValue('Draft for project two');
});

test('failed history restoration keeps the current view and deleted chats are skipped', async ({ page }) => {
	await mountWorkspaceHistory(page);
	const history = page.getByRole('group', { name: 'Workspace history' });
	const back = history.getByRole('button', { name: 'Back', exact: true });
	const forward = history.getByRole('button', { name: 'Forward', exact: true });
	const secondChat = page.getByRole('tab', { name: 'Second chat' });
	await secondChat.click();
	await expect(secondChat).toHaveAttribute('aria-selected', 'true');
	await page.evaluate(() => {
		const { manager } = workspaceHistoryQA;
		manager.hydrateSession = () => new Promise((_resolve, reject) => { workspaceHistoryQA.rejectNavigation = reject; });
	});
	await back.click();
	await expect(back).toBeDisabled();
	await expect(forward).toBeDisabled();
	await page.evaluate(() => workspaceHistoryQA.rejectNavigation(new Error('Test load failure')));
	await expect(back).toBeEnabled();
	await expect(secondChat).toHaveAttribute('aria-selected', 'true');
	expect(await page.evaluate(() => workspaceHistoryQA.errors)).toEqual(['Could not open chat: Test load failure']);
	await page.evaluate(() => {
		const { manager, sessions } = workspaceHistoryQA;
		manager.deletedSessionIds.add(sessions[0].id);
		manager.renderThreadTabs();
	});
	await expect(back).toBeDisabled();
});

test('workspace history returns to Plugins and skips a closed browser tab', async ({ page }) => {
	await mountWorkspaceHistory(page);
	const history = page.getByRole('group', { name: 'Workspace history' });
	const back = history.getByRole('button', { name: 'Back', exact: true });
	const forward = history.getByRole('button', { name: 'Forward', exact: true });
	const pluginHeading = page.getByRole('heading', { name: 'Plugins', exact: true });
	const browserTab = page.getByRole('tab', { name: 'Browser', exact: true });
	const firstChat = page.getByRole('tab', { name: 'First chat' });
	await page.getByRole('button', { name: /Plugins$/ }).click();
	await expect(pluginHeading).toBeVisible();
	await page.getByRole('button', { name: 'New browser tab', exact: true }).click();
	await expect(pluginHeading).toHaveCount(0);
	await expect(browserTab).toHaveAttribute('aria-selected', 'true');
	await back.click();
	await expect(pluginHeading).toBeVisible();
	await back.click();
	await expect(pluginHeading).toHaveCount(0);
	await expect(firstChat).toHaveAttribute('aria-selected', 'true');
	await page.evaluate(() => workspaceHistoryQA.manager.closeThreadTab('browser-tab'));
	await forward.click();
	await expect(pluginHeading).toBeVisible();
	await expect(forward).toBeDisabled();
});

test('Plugins and Scheduled replace each other, mark their sidebar row and share the history', async ({ page }) => {
	await mountWorkspaceHistory(page);
	const nav = page.locator('.cleanSlate-agent-manager-nav');
	const plugins = nav.getByRole('button', { name: 'Plugins' });
	const scheduled = nav.getByRole('button', { name: 'Scheduled' });
	const heading = page.locator('.cleanSlate-agent-manager-main h1');
	const back = page.getByRole('button', { name: 'Back', exact: true });

	await scheduled.click();
	await expect(heading).toHaveText(['Scheduled']);
	await expect(page.getByText('No scheduled tasks')).toBeVisible();
	await expect(scheduled).toHaveAttribute('aria-current', 'page');
	await plugins.click();
	await expect(heading).toHaveText(['Plugins']);
	await expect(plugins).toHaveAttribute('aria-current', 'page');
	await expect(scheduled).not.toHaveAttribute('aria-current');

	await back.click();
	await expect(heading).toHaveText(['Scheduled']);
	await page.getByRole('tab', { name: 'Second chat' }).click();
	await expect(heading).toHaveCount(0);
	await expect(scheduled).not.toHaveAttribute('aria-current');
	expect(await page.evaluate(() => workspaceHistoryQA.errors)).toEqual([]);
});

async function mountHistory(page) {
	return page.evaluate(async () => {
		await import('/qa/browser-fixtures.mjs');
		const { CleanSlateTranscriptView } = await import('/vs/workbench/contrib/cleanSlate/browser/chat/view/sections/cleanSlateTranscriptView.js');
		const root = document.getElementById('fixture');
		root.className = 'cleanSlate-chat-view';
		root.style.cssText = 'display:flex;flex-direction:column;height:600px';
		// Plain user messages keep the check focused on navigation/windowing rather
		// than a mocked markdown implementation. The real transcript DOM is used.
		const view = new CleanSlateTranscriptView(root, { disposeMarkdownRenders() {} }, () => {});
		const history = Array.from({ length: 1000 }, (_, index) => ({ id: `message-${index}`, role: 'user', content: `Message ${index} with enough text to be a full visible row` }));
		globalThis.navigationQA = { view, history };
		view.restore(history, undefined, false, 'large-chat');
		await new Promise(requestAnimationFrame);
		return { stored: history.length, visible: view.element.querySelectorAll('[data-clean-slate-transcript-id]').length };
	});
}

test('a thousand-message chat opens with a bounded transcript and can load older messages', async ({ page }) => {
	expect(await mountHistory(page)).toEqual({ stored: 1000, visible: 60 });
	await expect(page.locator('[data-clean-slate-transcript-id="message-999"]')).toBeVisible();
	await expect(page.locator('[data-clean-slate-transcript-id="message-0"]')).toHaveCount(0);
	await page.evaluate(() => { navigationQA.view.element.scrollTop = 0; });
	await page.getByRole('button', { name: 'Show earlier messages (940)', exact: true }).click();
	await expect(page.locator('[data-clean-slate-transcript-id]')).toHaveCount(120);
	await expect(page.locator('[data-clean-slate-transcript-id="message-940"]')).toBeInViewport();
	await page.evaluate(() => {
		const { view, history } = navigationQA;
		view.restore(history, undefined, false, 'large-chat');
	});
	await expect(page.locator('[data-clean-slate-transcript-id]')).toHaveCount(120);
	await page.evaluate(() => navigationQA.view.restore(navigationQA.history, undefined, false, 'other-chat'));
	await expect(page.locator('[data-clean-slate-transcript-id]')).toHaveCount(60);
	await page.evaluate(() => {
		const { view, history } = navigationQA;
		view.restore(history, undefined, false, 'large-chat');
		while (view.element.querySelector('.cleanSlate-load-earlier-messages')) {
			view.element.querySelector('.cleanSlate-load-earlier-messages').click();
		}
	});
	await expect(page.locator('[data-clean-slate-transcript-id]')).toHaveCount(1000);
});

test('moving across sidebar rows cancels speculative loads and hovering warms only one chat', async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { CleanSlateAgentManagerSidebarView } = await import('/vs/workbench/contrib/cleanSlate/browser/agentManager/cleanSlateAgentManagerSidebarView.js');
		const root = document.getElementById('fixture');
		const view = new CleanSlateAgentManagerSidebarView(root);
		const sessions = Array.from({ length: 250 }, (_, index) => ({ id: `chat-${index}`, title: `Chat ${index}`, savedAt: index, history: [{ role: 'user', content: 'Hello' }] }));
		const entry = { id: 'project', label: 'Project' };
		const prefetched = [];
		view.render({ groups: [{ key: 'project', label: 'Project', entry, sessions }], filter: '', activeSessionId: 'chat-0', selectedWorkspaceKey: 'project',
			getGroupEntry: () => entry, getWorkspaceEntryKey: () => 'project', isRunningSession: () => false,
			onSelectWorkspace() {}, onNewChatForWorkspace() {}, onRestoreSession() {}, onDeleteSession() {}, onShowProjectActions() {},
			onPrefetchSessions: sessions => prefetched.push(sessions.map(session => session.id)) });
		const rows = [...root.querySelectorAll('.cleanSlate-agent-manager-session')];
		for (const row of rows.slice(0, 40)) { row.dispatchEvent(new PointerEvent('pointerenter')); row.dispatchEvent(new PointerEvent('pointerleave')); }
		await new Promise(resolve => setTimeout(resolve, 160));
		const afterSweep = [...prefetched];
		rows[42].dispatchEvent(new PointerEvent('pointerenter'));
		await new Promise(resolve => setTimeout(resolve, 160));
		return { afterSweep, prefetched };
	});
	expect(result.afterSweep).toEqual([]);
	expect(result.prefetched).toEqual([['chat-42']]);
});

test('transcript cache detects edits and returns independent copies with stable message ids', async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { CleanSlateChatSessionSnapshotCodec } = await import('/vs/workbench/contrib/cleanSlate/browser/chat/providers/cleanSlateChatSessionSnapshotCodec.js');
		const codec = new CleanSlateChatSessionSnapshotCodec();
		const history = [{ role: 'user', content: 'Original', images: ['image-a'] }];
		const first = codec.cloneTranscript(history);
		const second = codec.cloneTranscript(history);
		second[0].content = 'Changed returned copy';
		second[0].images.push('image-b');
		const third = codec.cloneTranscript(history);
		history[0].content = 'Edited source';
		const edited = codec.cloneTranscript(history);
		history.push({ role: 'assistant', content: 'Response' });
		return { stableId: first[0].id === third[0].id, untouched: third[0].content, images: third[0].images, edited: edited[0].content, count: codec.cloneTranscript(history).length };
	});
	expect(result).toEqual({ stableId: true, untouched: 'Original', images: ['image-a'], edited: 'Edited source', count: 2 });
});

test('switching away from an unchanged stopped chat avoids rewriting the archive', async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { CleanSlateChatHistoryProvider } = await import('/vs/workbench/contrib/cleanSlate/browser/chat/providers/cleanSlateChatHistoryProvider.js');
		const stored = new Map();
		let stores = 0, archives = 0;
		const provider = new CleanSlateChatHistoryProvider({ get: key => stored.get(key), getObject: () => undefined, store: (key, value) => { stores++; stored.set(key, value); } },
			{ getWorkspace: () => ({ id: 'project', folders: [] }) },
			{ listArchivedThreadSessions: async () => [], archiveThreadSession: async () => { archives++; } });
		await provider.whenReady();
		let snapshot = { id: 'chat', title: 'Chat', savedAt: 1, updatedAt: 1, status: 'detached', history: [{ role: 'user', content: 'Original' }], transcript: [{ id: 'm1', role: 'user', content: 'Original' }] };
		provider.upsertArchivedSession(snapshot);
		await provider.persistenceQueue;
		stores = 0; archives = 0;
		const sessionProvider = { buildCurrentSessionSnapshot: () => ({ ...snapshot, savedAt: Date.now(), updatedAt: Date.now() }) };
		for (let index = 0; index < 30; index++) { provider.archiveCurrentSession(sessionProvider); }
		await provider.persistenceQueue;
		const unchanged = { stores, archives };
		snapshot = { ...snapshot, history: [...snapshot.history, { role: 'user', content: 'Follow-up' }], transcript: [...snapshot.transcript, { id: 'm2', role: 'user', content: 'Follow-up' }] };
		provider.archiveCurrentSession(sessionProvider);
		await provider.persistenceQueue;
		return { unchanged, changed: { stores, archives } };
	});
	expect(result.unchanged).toEqual({ stores: 0, archives: 0 });
	expect(result.changed).toEqual({ stores: 1, archives: 1 });
});

test('Agent Manager shares loads, preserves hydrated content, bounds its cache, and batches sidebar renders', async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { CleanSlateAgentWorkspaceOverlay } = await import('/vs/workbench/contrib/cleanSlate/browser/agentManager/cleanSlateAgentWorkspaceOverlay.js');
		const { CleanSlateAgentManagerSessionMapper } = await import('/vs/workbench/contrib/cleanSlate/browser/agentManager/cleanSlateAgentManagerSessionMapper.js');
		const manager = Object.create(CleanSlateAgentWorkspaceOverlay.prototype);
		Object.assign(manager, {
			sessionMapper: new CleanSlateAgentManagerSessionMapper(), sessionCache: new Map(), hydratedSessionIds: new Set(), warmSessionOrder: new Set(),
			sessionHydrationPromises: new Map(), openWorkspaceTabIds: [], targetWindow: window, root: document.getElementById('fixture'),
			workspaceDataVersion: 0, globalThreadSessionsUnavailable: false, projectTreeRendering: false, projectTreeRenderPending: false,
			sidebarViewModel: { getActiveSessionId: () => 'active', isSessionRunning: () => false }, isDeletedSession: () => false,
			withKnownWorkspaceEntries: entries => entries, historyProvider: { getArchivedSessions: () => [] },
			projectProvider: { preservePersistedWorkspaceIdentity: (_summary, hydrated) => hydrated }
		});
		const summary = { id: 'chat', title: 'Chat', savedAt: 1, updatedAt: 1, history: [{ role: 'user', content: 'Chat' }] };
		const full = { ...summary, transcript: [{ id: 'm1', role: 'user', content: 'Original' }, { id: 'm2', role: 'assistant', content: 'Full response' }], history: [{ role: 'user', content: 'Original' }, { role: 'assistant', content: 'Full response' }] };
		let loads = 0, release;
		manager.cleanSlateMainService = { loadThreadSession: () => { loads++; return new Promise(resolve => { release = resolve; }); } };
		const first = manager.hydrateSession(summary), second = manager.hydrateSession(summary);
		const shared = first === second;
		release(full);
		await first;
		manager.rememberSessions([{ ...summary, title: 'Renamed', updatedAt: 2 }]);
		const retained = manager.sessionCache.get('chat');
		const preserved = retained.transcript.at(-1).content;
		for (let index = 0; index < 40; index++) { manager.rememberSessions([{ ...full, id: `warm-${index}` }]); }
		const warmCount = manager.warmSessionOrder.size;
		const evicted = !manager.hydratedSessionIds.has('chat') && manager.sessionCache.get('chat').transcript === undefined;
		let listings = 0, finishListing;
		manager.sessionRepository = { load: () => { listings++; return new Promise(resolve => { finishListing = resolve; }); } };
		const listOne = manager.getWorkspaceSessions(), listTwo = manager.getWorkspaceSessions();
		finishListing({ sessions: [full], globalListingUnavailable: false });
		const listed = await listOne;
		await listTwo;
		let renders = 0, finishRender;
		manager.renderProjectTree = () => { renders++; return new Promise(resolve => { finishRender = resolve; }); };
		for (let index = 0; index < 100; index++) { manager.renderSessions(); }
		await new Promise(requestAnimationFrame);
		const initialRenders = renders;
		for (let index = 0; index < 100; index++) { manager.renderSessions(); }
		finishRender();
		await new Promise(resolve => setTimeout(resolve, 40));
		const coalescedRenders = renders;
		finishRender();
		await Promise.resolve();
		return { shared, loads, preserved, title: retained.title, warmCount, evicted, listings, metadataOnly: listed[0].transcript === undefined,
			initialRenders, coalescedRenders };
	});
	expect(result).toEqual({ shared: true, loads: 1, preserved: 'Full response', title: 'Renamed', warmCount: 24, evicted: true, listings: 1, metadataOnly: true, initialRenders: 1, coalescedRenders: 2 });
});

test('Agent Manager loads a metadata index and persists only the changed chat to SQLite', async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { CleanSlateChatHistoryProvider } = await import('/vs/workbench/contrib/cleanSlate/browser/chat/providers/cleanSlateChatHistoryProvider.js');
		let listings = 0, archives = 0, legacyReads = 0, stores = 0;
		const writes = [];
		const provider = new CleanSlateChatHistoryProvider({ get: key => { if (key === 'cleanSlate.chat.archivedSessions') { legacyReads++; } }, getObject: () => undefined, store: () => { stores++; } },
			{ getWorkspace: () => ({ id: 'project', folders: [] }) }, {
				listThreadSessions: async () => { listings++; return []; },
				listArchivedThreadSessions: async () => { throw new Error('Must not eagerly hydrate archived chats'); },
				archiveThreadSession: async (_workspace, session) => { archives++; writes.push(session); }
			}, true);
		await provider.whenReady();
		const snapshot = { id: 'chat', title: 'Chat', savedAt: 1, updatedAt: 1, status: 'detached', planMode: false, reasoningLevel: 'medium',
			history: [{ role: 'user', content: 'Original' }, { role: 'assistant', content: 'Full response' }],
			transcript: [{ id: 'm1', role: 'user', content: 'Original' }, { id: 'm2', role: 'assistant', content: 'Full response' }] };
		provider.upsertArchivedSession(snapshot);
		await provider.persistenceQueue;
		provider.archiveSessionIfChanged(snapshot);
		await provider.persistenceQueue;
		const index = provider.archivedSessions[0];
		return { listings, archives, legacyReads, stores, indexHasTranscript: !!index.transcript, storedResponse: writes[0].transcript.at(-1).content };
	});
	expect(result).toEqual({ listings: 1, archives: 1, legacyReads: 0, stores: 0, indexHasTranscript: false, storedResponse: 'Full response' });
});

test('tab summaries and sync requests avoid copying the runtime or the full transcript', async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { CleanSlateChatSessionProvider } = await import('/vs/workbench/contrib/cleanSlate/browser/chat/providers/cleanSlateChatSessionProvider.js');
		const provider = Object.create(CleanSlateChatSessionProvider.prototype);
		const messages = Array.from({ length: 1000 }, (_, index) => ({ role: 'user', content: `Message ${index}` }));
		const session = { id: 'chat', title: 'Chat', createdAt: 1, workspaceId: 'project', projectRoot: '/projects/app', status: 'detached', planMode: false, reasoningLevel: 'medium',
			threadService: { getRawHistoryReference: () => messages }, transcriptHistory: messages,
			controller: { getHistory: () => { throw new Error('Summary cloned the history'); } },
			agent: { getRuntimeSnapshot: () => { throw new Error('Summary copied the agent runtime'); } } };
		provider.sessions = new Map([['chat', session]]); provider.activeSessionId = 'chat';
		provider.isLiveSessionRunning = () => false;
		const summary = provider.buildCurrentSessionSummary();
		return { id: summary.id, historyCount: summary.history.length, hasTranscript: !!summary.transcript, hasRuntime: !!summary.agentRuntimeState };
	});
	expect(result).toEqual({ id: 'chat', historyCount: 1, hasTranscript: false, hasRuntime: false });
});
