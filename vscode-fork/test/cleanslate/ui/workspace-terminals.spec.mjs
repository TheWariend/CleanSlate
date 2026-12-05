import { test, expect } from './fixtures.mjs';

test('terminal copy and paste target the focused workspace split', async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { BrowserFeatures } = await import('/vs/base/browser/canIUse.js');
		const { Event } = await import('/vs/base/common/event.js');
		const { CommandsRegistry } = await import('/vs/platform/commands/common/commands.js');
		const { ITerminalService } = await import('/vs/workbench/contrib/terminal/browser/terminal.js');
		const { TerminalService } = await import('/vs/workbench/contrib/terminal/browser/terminalService.js');
		const { TerminalCommandId } = await import('/vs/workbench/contrib/terminal/common/terminal.js');
		BrowserFeatures.clipboard.readText = true;
		BrowserFeatures.clipboard.writeText = true;
		const { TerminalClipboardContribution } = await import('/vs/workbench/contrib/terminalContrib/clipboard/browser/terminal.clipboard.contribution.js');

		let clipboardText = '';
		const makeTerminal = text => {
			const input = document.getElementById('fixture').appendChild(document.createElement('textarea'));
			input.value = text;
			const received = [];
			const xterm = {
				copySelection: () => { clipboardText = input.value.slice(input.selectionStart, input.selectionEnd); },
				onDidRequestCopyAsHtml: Event.None,
				raw: { modes: { bracketedPasteMode: true }, onSelectionChange: Event.None, paste: value => received.push(value) },
			};
			const instance = {
				xterm,
				get hasFocus() { return input === document.activeElement; },
				focus: () => input.focus(),
				getContribution: id => id === TerminalClipboardContribution.ID ? contribution : null,
			};
			const contribution = new TerminalClipboardContribution({ instance }, { readText: async () => clipboardText }, {}, {
				invokeFunction: (fn, ...args) => fn({ get: () => undefined }, ...args),
			}, {}, {});
			contribution.xtermReady(xterm);
			return { input, instance, received };
		};
		const editor = makeTerminal('editor text');
		const left = makeTerminal('left split text');
		const right = makeTerminal('right split text');
		const service = Object.create(TerminalService.prototype);
		Object.assign(service, {
			_hostActiveTerminals: new Map([[{}, editor.instance]]), _activeInstance: editor.instance,
			_backgroundedTerminalInstances: [{ instance: left.instance }, { instance: right.instance }],
			_detachedXterms: new Set(),
		});
		const run = command => CommandsRegistry.getCommand(command).handler({ get: id => id === ITerminalService ? service : undefined });

		left.input.focus();
		left.input.select();
		await run(TerminalCommandId.CopySelection);
		right.input.focus();
		await run(TerminalCommandId.Paste);
		const rightStayedFocused = right.instance.hasFocus;

		editor.input.focus();
		await run(TerminalCommandId.Paste);
		editor.input.blur();
		return { left: left.received, right: right.received, editor: editor.received, rightStayedFocused, fallback: service.activeInstance === editor.instance };
	});
	expect(result).toEqual({ left: [], right: ['left split text'], editor: ['left split text'], rightStayedFocused: true, fallback: true });
});

test('uses the CleanSlate CLI logo in the terminal tab, project sidebar and pane', async ({ page }) => {
	await page.evaluate(async () => {
		await import('/qa/browser-fixtures.mjs');
		const { Emitter, Event } = await import('/vs/base/common/event.js');
		const { TerminalCapability } = await import('/vs/platform/terminal/common/capabilities/capabilities.js');
		const { TerminalCapabilityStore } = await import('/vs/platform/terminal/common/capabilities/terminalCapabilityStore.js');
		const { CleanSlateWorkspaceTerminals } = await import('/vs/workbench/contrib/cleanSlate/browser/agentManager/cleanSlateWorkspaceTerminals.js');
		const { CleanSlateAgentManagerSidebarView } = await import('/vs/workbench/contrib/cleanSlate/browser/agentManager/cleanSlateAgentManagerSidebarView.js');
		const executed = new Emitter();
		const finished = new Emitter();
		const titleChanged = new Emitter();
		const capabilities = new TerminalCapabilityStore();
		capabilities.add(TerminalCapability.CommandDetection, {
			onCommandExecuted: executed.event,
			onCommandFinished: finished.event,
		});
		const terminal = {
			sequence: 'CleanSlate', processName: 'zsh', capabilities,
			onDisposed: Event.None, onDidFocus: Event.None, onTitleChanged: Event.None,
			xtermReadyPromise: Promise.resolve({ raw: { onTitleChange: titleChanged.event } }),
			processReady: Promise.resolve(), getInitialCwd: async () => '', getCwdResource: async () => undefined,
			attachToElement() {}, detachFromElement() {}, setVisible() {}, layout() {}, focus() {}, dispose() {},
		};
		const root = document.getElementById('fixture');
		root.className = 'cleanSlate-agent-manager-surface terminal-mode';
		const sidebarHost = root.appendChild(document.createElement('aside'));
		sidebarHost.className = 'cleanSlate-agent-manager-nav';
		const sidebar = new CleanSlateAgentManagerSidebarView(sidebarHost);
		const main = root.appendChild(document.createElement('main'));
		main.className = 'cleanSlate-agent-manager-main';
		const terminalToolbar = main.appendChild(document.createElement('header'));
		const workspace = { id: 'project', label: 'CleanSlate' };
		const terminals = new CleanSlateWorkspaceTerminals({ createTerminal: async () => terminal }, {}, {}, () => {}, () => {});
		terminals.onDidChangeTabs(() => sidebar.render({
			groups: [{ ...workspace, entry: workspace, sessions: [] }], filter: '', selectedWorkspaceKey: workspace.id, activeSessionId: '',
			getGroupEntry: group => group.entry, getWorkspaceEntryKey: entry => entry.id, isRunningSession: () => false,
			onSelectWorkspace() {}, onNewChatForWorkspace() {}, onPrefetchSessions() {}, onRestoreSession() {}, onDeleteSession() {}, onShowProjectActions() {},
			terminals: { getTabs: key => terminals.getProjectTabs(key), onOpenTab() {}, onAddProject() {} },
		}));
		terminals.mount(main, terminalToolbar);
		terminals.show({ key: workspace.id, label: workspace.label, resolveCwd: async () => undefined });
		globalThis.terminalIdentityQA = { executed, finished, titleChanged };
	});
	const tab = page.getByRole('tablist', { name: 'Terminal tabs' }).getByRole('tab');
	const paneTitle = page.locator('.cleanSlate-workspace-terminal-pane-title');
	const logo = page.locator('.cleanSlate-terminal-mark[data-terminal-agent="cleanslate"]');
	await expect(page.getByRole('status')).toHaveCount(0);
	await expect(tab).toHaveAccessibleName('Terminal 1');
	await expect(paneTitle).toHaveText('Shell');
	await expect(logo).toHaveCount(0);

	for (const command of ['cleanslate', 'npx --yes "@cleanslate/cli@latest"']) {
		await page.evaluate(command => terminalIdentityQA.executed.fire({ command }), command);
		await expect(tab).toHaveAccessibleName('CleanSlate');
		await expect(paneTitle).toHaveText('CleanSlate');
		await expect(page.locator('.cleanSlate-terminal-sidebar-tab')).toHaveText('CleanSlate');
		await expect(logo).toHaveCount(3);
		for (const mark of await logo.all()) { await expect(mark).toBeVisible(); }
		await expect(logo.first()).toHaveCSS('mask-image', /logo(?:@|%40)2x\.png/);
		await page.evaluate(() => terminalIdentityQA.finished.fire({ exitCode: 0 }));
		await expect(tab).toHaveAccessibleName('Terminal 1');
		await expect(logo).toHaveCount(0);
	}

	await page.evaluate(() => terminalIdentityQA.titleChanged.fire('CleanSlate CLI: Review the diff'));
	await expect(tab).toHaveAccessibleName('Review the diff');
	await expect(logo).toHaveCount(3);
	await page.evaluate(() => terminalIdentityQA.titleChanged.fire('CleanSlate'));
	await expect(tab).toHaveAccessibleName('Terminal 1');
	await expect(logo).toHaveCount(0);
});

test('reuses closed terminal numbers without renumbering open tabs', async ({ page }) => {
	await page.evaluate(async () => {
		const { CleanSlateWorkspaceTerminals } = await import('/vs/workbench/contrib/cleanSlate/browser/agentManager/cleanSlateWorkspaceTerminals.js');
		const host = document.getElementById('fixture');
		const terminals = new CleanSlateWorkspaceTerminals({}, {}, {}, () => {}, () => {});
		const pendingCwd = new Promise(() => {});
		terminals.mount(host, host);
		terminals.show({ key: 'example-project', label: 'Example project', resolveCwd: () => pendingCwd });
	});
	const tabs = page.getByRole('tablist', { name: 'Terminal tabs' });
	const newTab = page.getByRole('button', { name: 'New terminal tab', exact: true });
	await expect(tabs.getByRole('tab')).toHaveText(['Terminal 1']);
	const firstId = await tabs.getByRole('tab').locator('..').getAttribute('data-session-id');
	await newTab.click();
	await expect(tabs.getByRole('tab')).toHaveText(['Terminal 1', 'Terminal 2']);
	await tabs.getByRole('button', { name: 'Close Terminal 1', exact: true }).click();
	await expect(tabs.getByRole('tab')).toHaveText(['Terminal 2']);
	await newTab.click();
	await expect(tabs.getByRole('tab')).toHaveText(['Terminal 2', 'Terminal 1']);
	await expect(tabs.getByRole('tab', { name: 'Terminal 1', exact: true }).locator('..')).not.toHaveAttribute('data-session-id', firstId);

	await tabs.getByRole('button', { name: 'Close Terminal 1', exact: true }).click();
	await tabs.getByRole('button', { name: 'Close Terminal 2', exact: true }).click();
	await expect(tabs.getByRole('tab')).toHaveCount(0);
	await newTab.click();
	await expect(tabs.getByRole('tab')).toHaveText(['Terminal 1']);
});
