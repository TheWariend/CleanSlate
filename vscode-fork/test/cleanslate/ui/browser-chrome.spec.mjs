import { test, expect, expectUsable } from './fixtures.mjs';

test.beforeEach(async ({ page }) => {
	await page.mouse.move(1000, 500);
	await page.evaluate(async () => {
		const { mountBrowserChat } = await import('/qa/browser-fixtures.mjs');
		await mountBrowserChat();
		const { CleanSlateAgentManagerShellView } = await import('/vs/workbench/contrib/cleanSlate/browser/agentManager/cleanSlateAgentManagerShellView.js');
		const { CleanSlateAgentManagerThreadTabsView } = await import('/vs/workbench/contrib/cleanSlate/browser/agentManager/cleanSlateAgentManagerThreadTabsView.js');
		const { CleanSlateBrowserChromeController } = await import('/vs/workbench/contrib/cleanSlate/browser/agentManager/cleanSlateBrowserChromeController.js');
		const { DisposableStore } = await import('/vs/base/common/lifecycle.js');
		const root = qa.browserParts.root;
		root.id = 'browser-chrome-fixture';
		root.replaceChildren();
		root.style.cssText = '';
		root.classList.add('integrated-titlebar');
		const disposables = new DisposableStore();
		const shell = new CleanSlateAgentManagerShellView().build(root, {
			integratedTitlebar: true, disposables,
			isLeftNavVisible: () => !root.classList.contains('nav-collapsed'),
			onToggleLeftNav: () => root.classList.toggle('nav-collapsed'),
			onNewChat() {}, onNewThread() {}, onNewBrowserTab() {}, onSearchInput() {},
			onOpenSettings() {}, onSignIn: async () => {}, onSignOut: async () => {}, onExitToEditor() {}, onToggleRightPane() {},
		});
		new CleanSlateAgentManagerThreadTabsView().render(shell.threadTabs, [
			{ id: 'thread', title: 'Example thread', running: false },
			{ id: 'browser', title: 'Browser', running: false, browser: true },
		], 'browser', { contentId: 'content', onSelect() {}, onClose() {} });
		qa.browser.mount(shell.main, shell.leftNav);
		qa.browser.setVisible(true);
		// An iframe models the native page's separate document and focus boundary.
		const frame = shell.main.querySelector('.cleanSlate-workspace-browser-viewport').appendChild(document.createElement('iframe'));
		frame.title = 'Native page';
		frame.style.cssText = 'width:100%;height:100%;border:0';
		frame.srcdoc = '<button style="margin:150px">Page content</button>';
		qa.chromeChanges = [];
		disposables.add(new CleanSlateBrowserChromeController(root, hidden => {
			qa.chromeChanges.push(hidden);
			qa.browser.layout();
		}));
		qa.chromeDisposables = disposables;
	});
});

test.afterEach(async ({ page }) => {
	await page.evaluate(() => { qa.chromeDisposables.dispose(); qa.disposeBrowserChat(); });
});

test('only a browser with its left panel closed hides the tab strip and the address bar always stays usable', async ({ page }) => {
	const root = page.locator('.cleanSlate-agent-manager-surface');
	const address = root.getByRole('textbox', { name: 'Search or enter address' });
	const tab = root.getByRole('tab', { name: 'Browser', exact: true });
	await expectUsable(address);
	await expectUsable(tab);
	for (const browser of [false, true]) {
		for (const closed of [false, true]) {
			await page.mouse.move(1000, 500);
			await root.evaluate((element, { browser, closed }) => {
				element.classList.toggle('browser-mode', browser);
				element.classList.toggle('nav-collapsed', closed);
			}, { browser, closed });
			if (browser && closed) {
				await expect(root).toHaveClass(/browser-chrome-hidden/);
				await expect(tab).toBeHidden();
			} else {
				await expect(root).not.toHaveClass(/browser-chrome-hidden/);
				await expectUsable(address);
				await expectUsable(tab);
			}
			await expectUsable(address);
		}
	}
	// Settings restores the normal titlebar even while the browser state is retained.
	await root.evaluate(element => element.classList.add('settings-panel-open'));
	await expect(root).not.toHaveClass(/browser-chrome-hidden/);
	await expectUsable(tab);
});

test('tab strip slides at the top edge while the address bar remains visible and native bounds follow the animation', async ({ page }) => {
	const root = page.locator('.cleanSlate-agent-manager-surface');
	const tab = root.getByRole('tab', { name: 'Browser', exact: true });
	const toolbar = root.locator('.cleanSlate-workspace-browser-toolbar');
	const viewport = root.locator('.cleanSlate-workspace-browser-viewport');
	const address = root.getByRole('textbox', { name: 'Search or enter address' });
	const expanded = await viewport.boundingBox();
	await page.evaluate(() => { qa.nativeLayouts.length = 0; });
	await root.evaluate(element => element.classList.add('nav-collapsed'));
	await expect(root).toHaveClass(/browser-chrome-hidden/);
	await expect.poll(async () => (await toolbar.boundingBox()).y).toBe(12);
	const compact = await viewport.boundingBox();
	expect(compact.height - expanded.height).toBeCloseTo(28, 0);
	await expect.poll(() => page.evaluate(() => qa.nativeLayouts.at(-1)?.y)).toBe(Math.round(compact.y));
	expect(await page.evaluate(() => new Set(qa.nativeLayouts.map(bounds => bounds.y)).size)).toBeGreaterThan(2);
	await expectUsable(address);
	await address.hover();
	await expect(root).toHaveClass(/browser-chrome-hidden/);
	await page.mouse.move(600, 2);
	await expect(root).not.toHaveClass(/browser-chrome-hidden/);
	await expectUsable(tab);
	await expectUsable(address);
	await tab.hover();
	await expect(root).not.toHaveClass(/browser-chrome-hidden/);
	await address.hover();
	await expect(root).not.toHaveClass(/browser-chrome-hidden/);
	await page.frameLocator('iframe[title="Native page"]').getByRole('button').click();
	await expect(root).toHaveClass(/browser-chrome-hidden/);
	// Cmd/Ctrl+L from the native page calls this same production method.
	await page.evaluate(() => qa.browser.focusAddress());
	await expect(address).toBeFocused();
	await expect(root).toHaveClass(/browser-chrome-hidden/);
	await page.mouse.move(1000, 500);
	await address.fill('https://example.test/editing');
	await expect(root).toHaveClass(/browser-chrome-hidden/);
	await page.frameLocator('iframe[title="Native page"]').getByRole('button').click();
	await expect(root).toHaveClass(/browser-chrome-hidden/);
	await page.mouse.move(600, 2);
	await root.locator('.cleanSlate-agent-manager-nav-toggle-inline').click();
	await page.mouse.move(1000, 500);
	await expect(root).not.toHaveClass(/browser-chrome-hidden/);
	await expectUsable(tab);
	await expectUsable(address);
});

test('reduced motion disables the tab strip slide', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	const root = page.locator('.cleanSlate-agent-manager-surface');
	await root.evaluate(element => element.classList.add('nav-collapsed'));
	await expect(root).toHaveCSS('transition-duration', '0s');
	await expect(root.locator('.cleanSlate-agent-manager-integrated-titlebar-main')).toHaveCSS('transition-duration', '0s');
	await expectUsable(root.getByRole('textbox', { name: 'Search or enter address' }));
});

test('a larger top target and the Tabs button reliably reveal the strip without covering the address field', async ({ page }) => {
	const root = page.locator('.cleanSlate-agent-manager-surface');
	const address = root.getByRole('textbox', { name: 'Search or enter address' });
	const tabs = root.getByRole('button', { name: 'Show tabs', exact: true });
	await expect(tabs).toBeHidden();
	await root.evaluate(element => element.classList.add('nav-collapsed'));
	await expect(root).toHaveClass(/browser-chrome-hidden/);
	await expectUsable(tabs);
	await expect(tabs).toHaveAttribute('aria-expanded', 'false');
	const edge = root.locator('.cleanSlate-browser-chrome-reveal');
	await expect(edge).toHaveCSS('height', '14px');
	await expect.poll(() => edge.evaluate(element => getComputedStyle(element, '::after').opacity)).toBe('0.55');
	await expectUsable(address);
	// This position misses the old six-pixel target.
	await page.mouse.move(600, 13);
	await expect(root).not.toHaveClass(/browser-chrome-hidden/);
	await address.hover();
	await page.waitForTimeout(650);
	await expect(root).not.toHaveClass(/browser-chrome-hidden/);
	await page.frameLocator('iframe[title="Native page"]').getByRole('button').click();
	await expect(root).toHaveClass(/browser-chrome-hidden/);
	await tabs.click();
	await expect(root).not.toHaveClass(/browser-chrome-hidden/);
	await expect(tabs).toHaveAttribute('aria-expanded', 'true');
	await expectUsable(root.getByRole('tab', { name: 'Browser', exact: true }));
	await page.frameLocator('iframe[title="Native page"]').getByRole('button').click();
	await expect(root).toHaveClass(/browser-chrome-hidden/);
	await tabs.focus();
	await tabs.press('Enter');
	await expect(root).not.toHaveClass(/browser-chrome-hidden/);
	await expect(root.getByRole('tab', { name: 'Browser', exact: true })).toBeFocused();
	await page.frameLocator('iframe[title="Native page"]').getByRole('button').click();
	await expect(root).toHaveClass(/browser-chrome-hidden/);
});

test('browser controls blend with the page and preserve rounded canvas corners', async ({ page }) => {
	const root = page.locator('.cleanSlate-agent-manager-surface');
	await root.evaluate(element => {
		const host = document.createElement('div');
		host.className = 'monaco-workbench mac cleanSlate-agent-manager-host-active';
		element.replaceWith(host);
		host.append(element);
	});
	const browser = root.locator('.cleanSlate-workspace-browser');
	const canvas = root.locator('.cleanSlate-agent-manager-main');
	const address = root.getByRole('textbox', { name: 'Search or enter address' });
	for (const [color, expected, foreground] of [
		['#000000', 'rgb(0, 0, 0)', 'rgb(243, 243, 243)'],
		['#ffffff', 'rgb(255, 255, 255)', 'rgb(23, 23, 23)'],
		['#124b36', 'rgb(18, 75, 54)', 'rgb(243, 243, 243)'],
	]) {
		await page.evaluate(color => qa.browser.getActiveBrowserModel().setPageBackgroundColor(color), color);
		await root.evaluate(element => element.classList.remove('nav-collapsed'));
		await expect(root).not.toHaveClass(/browser-chrome-hidden/);
		await expect(browser).toHaveCSS('background-color', expected);
		await expect(canvas).toHaveCSS('border-top-left-radius', '12px');
		await expect(address).toHaveCSS('color', foreground);
		await expect(root.locator('.cleanSlate-workspace-browser-address')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
		await expectUsable(address);
		await root.evaluate(element => element.classList.add('nav-collapsed'));
		await expect(root).toHaveClass(/browser-chrome-hidden/);
		await expect(root).toHaveCSS('background-color', expected);
		await expect(browser).toHaveCSS('background-color', expected);
		await expect(root.locator('.cleanSlate-agent-manager-main')).toHaveCSS('background-color', expected);
		await expect(address).toHaveCSS('color', foreground);
		await expect(root.locator('.cleanSlate-workspace-browser-address')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
		await expectUsable(address);
	}
	// Background pages must not recolor the active page's toolbar.
	await page.evaluate(async () => {
		const tab = await qa.browser.openTab('https://other.example.test', true);
		tab.setPageBackgroundColor('#ffffff');
	});
	await expect(browser).toHaveCSS('background-color', 'rgb(18, 75, 54)');
	await page.evaluate(() => qa.browser.activate(qa.browser.getBrowserModels().at(-1).id));
	await expect(browser).toHaveCSS('background-color', 'rgb(255, 255, 255)');
	await page.mouse.move(600, 2);
	await expect(root).not.toHaveClass(/browser-chrome-hidden/);
	await expect(browser).toHaveCSS('background-color', 'rgb(255, 255, 255)');
	await expect(address).toHaveCSS('color', 'rgb(23, 23, 23)');
});
