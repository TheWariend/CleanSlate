/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/* eslint-disable no-restricted-globals */

/**
 * Preload script for pages loaded in Integrated Browser
 *
 * It runs in an isolated context that Electron calls an "isolated world".
 * Specifically the isolated world with worldId 999, which shows in DevTools as "Electron Isolated Context".
 * Despite being isolated, it still runs on the same page as the JS from the actual loaded website
 * which runs on the so-called "main world" (worldId 0. In DevTools as "top").
 *
 * Learn more: see Electron docs for Security, contextBridge, and Context Isolation.
 */
(function () {

	const { contextBridge, webFrame, ipcRenderer } = require('electron');

	// This private channel goes only to this page's main-process owner. Submitted
	// values are captured before navigation; they never pass through the workbench.
	if (process.isMainFrame) {
		// Match compact browser chrome to the surface touching the page's top edge.
		// Changes are coalesced, and only a changed opaque color crosses IPC.
		const observePageBackground = () => {
			const canvas = document.createElement('canvas');
			canvas.width = canvas.height = 1;
			const context = canvas.getContext('2d', { willReadFrequently: true });
			if (!context) { return; }
			let timer: number | undefined;
			let previous: string | undefined;
			const publish = () => {
				timer = undefined;
				const scheme = getComputedStyle(document.documentElement).colorScheme;
				const dark = scheme.includes('dark') && (!scheme.includes('light') || matchMedia('(prefers-color-scheme: dark)').matches);
				const colors = [0.5, 0.25, 0.75].map(fraction => {
					const ancestors: Element[] = [];
					for (let element: Element | null = document.elementFromPoint(Math.floor(innerWidth * fraction), 1) ?? document.documentElement; element; element = element.parentElement) {
						ancestors.unshift(element);
					}
					context.fillStyle = dark ? '#121212' : '#ffffff';
					context.fillRect(0, 0, 1, 1);
					for (const element of ancestors) {
						context.fillStyle = getComputedStyle(element).backgroundColor;
						context.fillRect(0, 0, 1, 1);
					}
					return '#' + Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3).map(value => value.toString(16).padStart(2, '0')).join('');
				});
				const color = colors.find(color => colors.filter(candidate => candidate === color).length >= 2) ?? colors[0];
				if (color !== previous) {
					previous = color;
					ipcRenderer.send('vscode:browser-background', color);
				}
			};
			const schedule = () => {
				if (timer === undefined && !document.hidden) { timer = window.setTimeout(publish, 80); }
			};
			new MutationObserver(schedule).observe(document.documentElement, {
				subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style', 'media', 'disabled']
			});
			document.addEventListener('visibilitychange', schedule);
			document.addEventListener('scroll', schedule, { capture: true, passive: true });
			document.addEventListener('transitionend', schedule, true);
			window.addEventListener('resize', schedule, { passive: true });
			window.addEventListener('load', schedule, { once: true });
			matchMedia('(prefers-color-scheme: dark)').addEventListener('change', schedule);
			schedule();
		};
		if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', observePageBackground, { once: true }); }
		else { observePageBackground(); }

		const visibleInput = (input: HTMLInputElement) => !input.disabled && !input.readOnly && !!input.getClientRects().length && getComputedStyle(input).visibility !== 'hidden';
		const requestSavedAccount = (event: Event) => {
			const input = event.target;
			if (!event.isTrusted || !(input instanceof HTMLInputElement) || location.protocol !== 'https:'
				|| !visibleInput(input)) { return; }
			const tokens = input.autocomplete.toLowerCase().split(/\s+/);
			if (tokens.some(token => ['new-password', 'one-time-code'].includes(token))) { return; }
			if (input.type === 'password') { ipcRenderer.send('vscode:browser-password', 'fill'); return; }
			if (!['email', 'text'].includes(input.type)) { return; }
			const passwords = Array.from((input.form ?? document).querySelectorAll<HTMLInputElement>('input[type=password]')).filter(visibleInput);
			if (passwords.length && !passwords.some(password => !password.autocomplete.toLowerCase().split(/\s+/).some(token => ['new-password', 'one-time-code'].includes(token)))) { return; }
			// Multi-step sign-in pages may have no password field yet and omit
			// autocomplete=username. Recognize their email/identifier field too.
			const identifier = /^(identifier|identifierid|email|e-mail|login|loginid|username|user_name|userid)$/i;
			if (passwords.length || tokens.includes('username') || input.type === 'email' || identifier.test(input.name) || identifier.test(input.id)) {
				ipcRenderer.send('vscode:browser-password', 'fill');
			}
		};
		document.addEventListener('focusin', requestSavedAccount, true);
		// Login sites often autofocus their first field before there is a user
		// gesture. Clicking that already-focused field must still offer accounts.
		document.addEventListener('pointerdown', event => {
			if (event.isPrimary && event.button === 0 && document.activeElement === event.target) { requestSavedAccount(event); }
		}, true);
		document.addEventListener('submit', event => {
			if (event.isTrusted && event.target instanceof HTMLFormElement && location.protocol === 'https:') {
				const form = event.target;
				if (new URL(form.action || location.href, location.href).origin !== location.origin) { return; }
				const inputs = Array.from(form.elements).filter((input): input is HTMLInputElement => input instanceof HTMLInputElement && !input.disabled && !!input.getClientRects().length && getComputedStyle(input).visibility !== 'hidden');
				const passwords = inputs.filter(input => input.type === 'password' && input.value && !input.autocomplete.toLowerCase().split(/\s+/).includes('one-time-code'));
				const newPasswords = passwords.filter(input => input.autocomplete.toLowerCase().split(/\s+/).includes('new-password'));
				const candidates = newPasswords.length ? newPasswords : passwords;
				if (!candidates.length || new Set(candidates.map(input => input.value)).size !== 1) { return; }
				const password = candidates[0];
				const users = inputs.filter(input => ['text', 'email'].includes(input.type) && !!(input.compareDocumentPosition(password) & Node.DOCUMENT_POSITION_FOLLOWING));
				const username = users.find(input => input.autocomplete.toLowerCase().split(/\s+/).includes('username')) || users.find(input => input.type === 'email') || users.at(-1);
				if (username?.value && username.value.length <= 4096 && password.value.length <= 16_384) {
					ipcRenderer.send('vscode:browser-password', 'save', { origin: location.origin, username: username.value, password: password.value });
				}
			}
		}, true);
	}

	// Website titlebars can declare native window-drag regions (including invisible
	// headers over buttons). Electron then consumes pointer input before the page
	// receives it. Only the workbench chrome should be able to drag this window.
	// User-origin !important also overrides inline/dynamically added author styles.
	const DISABLE_PAGE_DRAG_CSS = '*, *::before, *::after { -webkit-app-region: no-drag !important; }';
	try {
		webFrame.insertCSS(DISABLE_PAGE_DRAG_CSS, { cssOrigin: 'user' });
	} catch (error) {
		console.error(error);
	}

	// Pages that style themselves dark but never declare `color-scheme` still get
	// Chromium's default light scrollbar, which reads as a bright seam against the
	// browser pane. Default the viewport scrollbar to dark instead.
	//
	// `scrollbar-color` rather than `::-webkit-scrollbar`: the standard property tints
	// the native scrollbar, while the pseudo-element swaps in a custom one, which on
	// macOS turns overlay scrollbars into classic ones and steals layout width from
	// every page. Injected without `!important` so a page that styles its own
	// scrollbars — or opts into `color-scheme` — still wins.
	//
	// The thumb is a neutral mid grey over a transparent track: this applies to every
	// page in the pane, including light ones, and a white-ish thumb would vanish there.
	const DEFAULT_DARK_SCROLLBAR_CSS = ':root { scrollbar-color: rgba(135, 135, 135, 0.55) transparent; }';

	try {
		webFrame.insertCSS(DEFAULT_DARK_SCROLLBAR_CSS);
	} catch (error) {
		console.error(error);
	}

	// #######################################################################
	// ###                                                                 ###
	// ###       !!! DO NOT USE GET/SET PROPERTIES ANYWHERE HERE !!!       ###
	// ###       !!!  UNLESS THE ACCESS IS WITHOUT SIDE EFFECTS  !!!       ###
	// ###       (https://github.com/electron/electron/issues/25516)       ###
	// ###                                                                 ###
	// #######################################################################
	const globals = {
		/**
		 * Get the currently selected text in the page.
		 */
		getSelectedText(): string {
			try {
				// Even if the page has overridden window.getSelection, our call here will still reach the original
				// implementation. That's because Electron proxies functions, such as getSelectedText here, that are
				// exposed to a different context via exposeInIsolatedWorld or exposeInMainWorld.
				return window.getSelection()?.toString() ?? '';
			} catch {
				return '';
			}
		}
	};

	try {
		// Use `contextBridge` APIs to expose globals to the same isolated world where this preload script runs (worldId 999).
		// The globals object will be recursively frozen (and for functions also proxied) by Electron to prevent
		// modification within the given context.
		contextBridge.exposeInIsolatedWorld(999, 'browserViewAPI', globals);
	} catch (error) {
		console.error(error);
	}
}());
