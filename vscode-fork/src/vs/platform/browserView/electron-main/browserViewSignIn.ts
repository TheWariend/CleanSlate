/*---------------------------------------------------------------------------------------------
 *  Copyright (c) CleanSlate. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { dialog, Menu, safeStorage } from 'electron';
import { randomUUID } from 'crypto';
import { join } from '../../../base/common/path.js';
import { BrowserPasswordStore, browserPasswordFillScript, browserPasswordCaptureScript, browserPasswordOrigin, IBrowserPassword } from '../node/browserPasswords.js';
import { browserViewIsolatedWorldId } from '../common/browserView.js';

/** Native UI only: neither website JS nor model tools receive a password API. */
export class BrowserViewSignIn {
	private readonly store: BrowserPasswordStore;
	private readonly pending = new WeakSet<Electron.WebContents>();
	private readonly suppressFillUntil = new WeakMap<Electron.WebContents, { until: number; document: string }>();

	constructor(userDataPath: string) {
		this.store = new BrowserPasswordStore(join(userDataPath, 'Browser Passwords', 'passwords.enc'), {
			isAvailable: () => safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'),
			encrypt: value => safeStorage.encryptString(value),
			decrypt: value => safeStorage.decryptString(value)
		});
	}

	/** Called by the native browser migration flow; credentials never cross workbench IPC. */
	async importSavedPasswords(passwords: readonly IBrowserPassword[]): Promise<number> {
		return this.store.importPasswords(passwords);
	}

	async handleRequest(contents: Electron.WebContents, owner: Electron.BaseWindow | undefined, kind: 'fill' | 'save', submitted?: IBrowserPassword): Promise<void> {
		if (contents.isDestroyed() || this.pending.has(contents)) { return; }
		this.pending.add(contents);
		try {
			if (kind === 'fill') {
				const suppression = this.suppressFillUntil.get(contents);
				if (suppression && suppression.until > Date.now()) {
					const document = await contents.executeJavaScriptInIsolatedWorld(browserViewIsolatedWorldId, [{ code: 'globalThis.__cleanSlatePasswordDocument' }]).catch(() => undefined);
					if (document === suppression.document) { return; }
				}
				await this.show(contents, owner, true);
				return;
			}
			const candidate: unknown = submitted ?? await contents.executeJavaScriptInIsolatedWorld(browserViewIsolatedWorldId, [{ code: browserPasswordCaptureScript }]);
			if (!candidate || typeof candidate !== 'object') { return; }
			const entry = candidate as IBrowserPassword;
			if (browserPasswordOrigin(entry.origin) !== entry.origin || typeof entry.username !== 'string' || typeof entry.password !== 'string') { return; }
			const existing = (await this.store.matching(entry.origin)).find(saved => saved.username === entry.username);
			if (existing?.password === entry.password) { return; }
			await new Promise(resolve => setTimeout(resolve, 350));
			if (contents.isDestroyed() || !contents.isFocused()) { return; }
			const options: Electron.MessageBoxOptions = { type: 'question', message: existing ? 'Update this saved password?' : 'Save this password in CleanSlate?', detail: `${new URL(entry.origin).host}\n${entry.username.slice(0, 160)}`, buttons: ['Not now', existing ? 'Update password' : 'Save password'], defaultId: 0, cancelId: 0 };
			const result = await (owner ? dialog.showMessageBox(owner, options) : dialog.showMessageBox(options));
			if (result.response === 1) { await this.store.save(entry); }
		} finally { this.pending.delete(contents); }
	}

	async show(contents: Electron.WebContents, owner: Electron.BaseWindow | undefined, automatic = false): Promise<void> {
		const url = contents.getURL();
		const template: Electron.MenuItemConstructorOptions[] = [];
		const act = (operation: () => Promise<void>) => () => { void operation().catch(error => dialog.showErrorBox('Browser sign-in', error instanceof Error ? error.message : 'Could not complete this action. Please try again.')); };
		const token = randomUUID();
		const origin = browserPasswordOrigin(url);
		let entries: IBrowserPassword[] = [];
		let unavailable = '';
		try { entries = await this.store.matching(url); }
		catch { unavailable = 'Unlock your system password store to use saved passwords'; }
		if (automatic && !entries.length && !unavailable) { return; }
		if (origin && !contents.isDestroyed()) {
			await contents.executeJavaScriptInIsolatedWorld(browserViewIsolatedWorldId, [{ code: `globalThis.__cleanSlatePasswordDocument = ${JSON.stringify(token)}` }]);
		}
		template.push({ label: unavailable || (entries.length ? `Fill a saved account for ${new URL(url).host}` : 'No saved passwords for this site'), enabled: false });
		for (const entry of entries) {
			template.push({ label: (entry.username || '(no username)').replace(/&/g, '&&'), click: act(async () => {
				if (contents.isDestroyed() || browserPasswordOrigin(contents.getURL()) !== entry.origin) { return; }
				this.suppressFillUntil.set(contents, { until: Date.now() + 1000, document: token });
				const filled = await contents.executeJavaScriptInIsolatedWorld(browserViewIsolatedWorldId, [{ code: browserPasswordFillScript(entry, token) }]);
				if (!filled) { await dialog.showMessageBox({ type: 'info', message: 'Select the login form, then choose your saved account again.', detail: 'Passwords fill only visible HTTPS login fields in the main page. Open an embedded login form directly in a browser tab if needed.' }); }
			}) });
		}
		if (!automatic) {
			template.push({ type: 'separator' });
			template.push({ label: 'Remove all CleanSlate passwords…', click: act(() => this.clearPasswords(owner)) });
		}
		if (contents.isDestroyed()) { return; }
		await new Promise<void>(resolve => Menu.buildFromTemplate(template).popup({ window: owner, callback: resolve }));
	}

	private async clearPasswords(owner: Electron.BaseWindow | undefined): Promise<void> {
		const options: Electron.MessageBoxOptions = { type: 'question', message: 'Remove all passwords saved in CleanSlate?', detail: 'This removes the copies stored by CleanSlate.', buttons: ['Cancel', 'Remove saved passwords'], defaultId: 0, cancelId: 0 };
		const result = await (owner ? dialog.showMessageBox(owner, options) : dialog.showMessageBox(options));
		if (result.response === 1) { await this.store.clear(); }
	}
}
