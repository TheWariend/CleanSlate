import { test, expect, expectUsable } from './fixtures.mjs';

test('keeps sign-in pages inside CleanSlate without a handoff overlay or manual password toolbar', async ({ page }) => {
	await page.evaluate(async () => (await import('/qa/browser-fixtures.mjs')).mountBrowserChat());
	const passwords = page.getByRole('button', { name: 'Passwords: import or fill a saved account', exact: true });
	await page.evaluate(async () => {
		const model = qa.browser.getActiveBrowserModel();
		model.title = 'Just a moment...';
		await model.loadURL('https://login.test/');
	});
	await expect(passwords).toHaveCount(0);
	await expect(page.locator('.cleanSlate-browser-verification-hint')).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Open in browser', exact: true })).toHaveCount(0);
	expect(await page.evaluate(() => qa.browser.getActiveBrowserModel().url)).toBe('https://login.test/');
	await page.setViewportSize({ width: 760, height: 650 });
	await expect(passwords).toHaveCount(0);
	await page.evaluate(async () => {
		const model = qa.browser.getActiveBrowserModel();
		model.title = 'Signed in';
		await model.loadURL('https://login.test/account');
	});
	await expect(page.locator('.cleanSlate-browser-verification-hint')).toHaveCount(0);
	await page.evaluate(() => qa.disposeBrowserChat());
});

test('keeps the transcript readable above the composer while scrolled away from the bottom', async ({ page }) => {
	await page.evaluate(async () => {
		const { CleanSlateTranscriptView } = await import('/vs/workbench/contrib/cleanSlate/browser/chat/view/sections/cleanSlateTranscriptView.js');
		await import('/qa/browser-fixtures.mjs');
		const host = document.getElementById('fixture');
		host.className = 'cleanSlate-chat-view';
		host.style.cssText = 'display:flex;flex-direction:column;height:480px;background:#242424;';
		// Deliberately different sidebar/panel colors reproduce the grey-block regression.
		host.style.setProperty('--vscode-sideBar-background', '#57534e');
		const view = qa.transcript = new CleanSlateTranscriptView(host, { disposeMarkdownRenders() {} }, () => {});
		view.restore(Array.from({ length: 30 }, (_, index) => ({ role: 'user', content: `Message ${index}\nA readable line of chat content.` })));
		view.scrollToBottom(true);
	});
	await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
	await page.locator('.cleanSlate-chat-messages').hover();
	await page.mouse.wheel(0, -400);
	const scroll = page.getByRole('button', { name: 'Scroll to bottom', exact: true });
	await expectUsable(scroll);
	await expect(page.locator('.cleanSlate-transcript-bottom-fade')).toHaveCount(0);
	await scroll.click();
	await expect.poll(() => page.locator('.cleanSlate-chat-messages').evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(3);
	await expect(scroll).toBeHidden();
	await page.evaluate(() => qa.transcript.dispose());
});
