// Production fill code in a real isolated world; local fixture accounts only.
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { browserPasswordFillScript } from '../../out/vs/platform/browserView/node/browserPasswords.js';

const browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL });
try {
	const page = await browser.newPage();
	await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<form><input autocomplete="username"><input type="password" autocomplete="current-password"><button>Sign in</button></form><iframe srcdoc="<input type=password>"></iframe>' }));
	await page.goto('https://login.test/');
	const client = await page.context().newCDPSession(page);
	const entry = { origin: 'https://login.test', username: 'alice@example.test', password: 'a,"quoted"password' };
	const world = async () => {
		const { frameTree } = await client.send('Page.getFrameTree');
		return (await client.send('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'password-test' })).executionContextId;
	};
	const evaluate = async expression => {
		const result = await client.send('Runtime.evaluate', { expression, contextId: await world(), returnByValue: true });
		assert.equal(result.exceptionDetails, undefined);
		return result.result.value;
	};
	await page.evaluate(() => {
		window.submitted = false;
		document.querySelector('form').onsubmit = event => { event.preventDefault(); window.submitted = true; };
		window.inputs = 0;
		document.addEventListener('input', () => window.inputs++);
		// Page code must not intercept the native DOM setter in the isolated world.
		Object.defineProperty(HTMLInputElement.prototype, 'value', { set() { throw new Error('page setter'); }, configurable: true });
	});
	await evaluate('globalThis.__cleanSlatePasswordDocument = "first-document"');
	assert.equal(await evaluate(browserPasswordFillScript(entry, 'first-document')), true);
	assert.equal(await page.locator('[autocomplete=username]').inputValue(), entry.username);
	assert.equal(await page.locator('[type=password]').inputValue(), entry.password);
	assert.equal(await page.evaluate(() => window.inputs), 2);
	assert.equal(await page.evaluate(() => window.submitted), false);
	assert.equal(await page.frames()[1].locator('input').inputValue(), '', 'Must not fill iframe fields');
	assert.equal(await evaluate(browserPasswordFillScript({ ...entry, origin: 'https://other.test' }, 'first-document')), false);
	await page.reload();
	assert.equal(await evaluate(browserPasswordFillScript(entry, 'first-document')), false, 'A menu opened on an earlier document cannot fill after navigation');
	await evaluate('globalThis.__cleanSlatePasswordDocument = "next-document"');
	await page.locator('form').evaluate(form => { form.action = 'https://other.test/steal'; });
	assert.equal(await evaluate(browserPasswordFillScript(entry, 'next-document')), false);
	await page.locator('form').evaluate(form => { form.action = '/login'; });
	await page.locator('[type=password]').evaluate(input => { input.autocomplete = 'section-account new-password'; });
	assert.equal(await evaluate(browserPasswordFillScript(entry, 'next-document')), false, 'Must not insert an existing password into a registration form');
	await page.locator('[type=password]').evaluate(input => input.remove());
	assert.equal(await evaluate(browserPasswordFillScript(entry, 'next-document')), true, 'Supports username-first login flows');
	await page.locator('form').evaluate(form => { form.innerHTML = '<input id="email-first" type="email" autocomplete="off">'; });
	await page.locator('#email-first').focus();
	assert.equal(await evaluate(browserPasswordFillScript(entry, 'next-document')), true, 'Email-first pages need no autocomplete=username annotation');
	assert.equal(await page.locator('#email-first').inputValue(), entry.username);
	await page.locator('form').evaluate(form => { form.innerHTML = '<input id="identifierId" type="text" autocomplete="off">'; });
	await page.locator('#identifierId').focus();
	assert.equal(await evaluate(browserPasswordFillScript(entry, 'next-document')), true, 'Recognizes a Google-style identifier field before the password stage');
	assert.equal(await page.locator('#identifierId').inputValue(), entry.username);
	await page.locator('body').evaluate(body => { body.innerHTML = '<form><input id="first" type="email"></form><form><input id="other" type="email"><input id="other-password" type="password"></form>'; });
	await page.locator('#first').focus();
	assert.equal(await evaluate(browserPasswordFillScript(entry, 'next-document')), true);
	assert.equal(await page.locator('#first').inputValue(), entry.username);
	assert.equal(await page.locator('#other').inputValue(), '', 'Leave a different form’s username alone');
	assert.equal(await page.locator('#other-password').inputValue(), '', 'Never fill another form’s password on an email-first page');
	await page.goto('http://login.test/');
	await evaluate('globalThis.__cleanSlatePasswordDocument = "http-document"');
	assert.equal(await evaluate(browserPasswordFillScript({ ...entry, origin: 'http://login.test' }, 'http-document')), false);
	console.log('Passed: isolated-world filling, email/identifier-first fields, focused-form isolation, framework events, no submit, exact origin, navigation, registration, iframe and insecure-page guards.');

	// Load the actual preload with a fixture IPC boundary, then use trusted
	// browser clicks. Synthetic focus events must never request credentials.
	const preload = (await readFile(new URL('../../out/vs/platform/browserView/electron-browser/preload-browserView.js', import.meta.url), 'utf8')).replace(/^\/\/# sourceMappingURL=.*$/gm, '');
	const suggestionPage = await browser.newPage();
	const preloadErrors = [];
	suggestionPage.on('pageerror', error => preloadErrors.push(error.message));
	let html = '';
	await suggestionPage.route('**/*', route => route.fulfill({ contentType: 'text/html', body: html }));
	await suggestionPage.addInitScript({ content: `
		globalThis.process = { isMainFrame: window.top === window };
		globalThis.fixturePasswordRequests = [];
		globalThis.require = name => {
			if (name !== 'electron') throw new Error('Unexpected preload dependency');
			return { contextBridge: { exposeInIsolatedWorld() {} }, webFrame: { insertCSS() {} },
				ipcRenderer: { send(channel, kind) { if (channel === 'vscode:browser-password') globalThis.fixturePasswordRequests.push(kind); } } };
		};
		${preload}
	` });
	for (const fixture of [
		{ body: '<input id="target" type="email" autocomplete="off">', offer: true },
		{ body: '<input id="identifierId" type="text" autocomplete="off">', selector: '#identifierId', offer: true },
		{ body: '<input id="target" autocomplete="section-signin USERNAME WEBAUTHN">', offer: true },
		{ body: '<input id="target" type="email" autofocus>', offer: true },
		{ body: '<form><input id="target" type="email"><input type="password" autocomplete="section-signup NEW-PASSWORD"></form>', offer: false },
		{ body: '<input id="target" autocomplete="one-time-code">', offer: false },
		{ body: '<input id="target" type="password" autocomplete="new-password">', offer: false },
		{ body: '<input id="target" type="search" name="q">', offer: false },
		{ body: '<input id="target" type="email" readonly>', offer: false },
		{ body: '<form><input id="target" type="email"><input type="password" style="display:none" autocomplete="new-password"></form>', offer: true }
	]) {
		html = fixture.body;
		await suggestionPage.goto('https://login.test/');
		await suggestionPage.evaluate(() => { globalThis.fixturePasswordRequests = []; });
		await suggestionPage.locator(fixture.selector ?? '#target').click();
		const requests = await suggestionPage.evaluate(() => globalThis.fixturePasswordRequests);
		assert.equal(requests.includes('fill'), fixture.offer, fixture.body);
	}
	html = '<input id="target" type="email">';
	await suggestionPage.goto('https://login.test/');
	await suggestionPage.evaluate(() => {
		globalThis.fixturePasswordRequests = [];
		document.querySelector('#target').dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
	});
	assert.deepEqual(await suggestionPage.evaluate(() => globalThis.fixturePasswordRequests), [], 'Ignore website-generated focus events');
	await suggestionPage.goto('http://login.test/');
	await suggestionPage.locator('#target').click();
	assert.deepEqual(await suggestionPage.evaluate(() => globalThis.fixturePasswordRequests), [], 'Ignore insecure login pages');
	assert.deepEqual(preloadErrors, [], 'The production preload must run without errors');
	console.log('Passed: production preload requests for trusted email/identifier focus and already-focused clicks; registration, OTP, search, readonly, forged-focus and HTTP exclusions.');
} finally { await browser.close(); }
