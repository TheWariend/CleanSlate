/*---------------------------------------------------------------------------------------------
 *  Copyright (c) CleanSlate. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { promises as fs } from 'fs';
import { randomUUID } from 'crypto';
import { dirname } from '../../../base/common/path.js';

export interface IBrowserPassword {
	readonly origin: string;
	readonly username: string;
	readonly password: string;
}

export interface IBrowserPasswordEncryption {
	isAvailable(): boolean;
	encrypt(value: string): Buffer;
	decrypt(value: Buffer): string;
}

const passwordLimit = 10_000;
export const browserPasswordFileLimit = 10 * 1024 * 1024;

export function browserPasswordOrigin(value: string): string | undefined {
	try {
		const url = new URL(value);
		return url.protocol === 'https:' && !url.username && !url.password ? url.origin : undefined;
	} catch { return undefined; }
}

/** Chrome and Apple Passwords both export CSV, including quoted commas/newlines. */
export function parseBrowserPasswordsCSV(contents: string): { passwords: IBrowserPassword[]; skipped: number } {
	if (Buffer.byteLength(contents, 'utf8') > browserPasswordFileLimit) { throw new Error('Choose a password CSV smaller than 10 MB.'); }
	contents = contents.replace(/^\uFEFF/, '');
	const rows: string[][] = [];
	let row: string[] = [];
	let field = '';
	let quoted = false;
	let closedQuote = false;
	const endField = () => { row.push(field); field = ''; closedQuote = false; };
	const endRow = () => {
		endField();
		if (row.some(value => value.length)) { rows.push(row); }
		row = [];
		if (rows.length > passwordLimit + 1) { throw new Error('Import up to 10,000 passwords at a time.'); }
	};
	for (let index = 0; index < contents.length; index++) {
		const char = contents[index];
		if (quoted) {
			if (char === '"' && contents[index + 1] === '"') { field += '"'; index++; }
			else if (char === '"') { quoted = false; closedQuote = true; }
			else { field += char; }
		} else if (char === ',') { endField(); }
		else if (char === '\r' || char === '\n') { if (char === '\r' && contents[index + 1] === '\n') { index++; } endRow(); }
		else if (char === '"' && !field && !closedQuote) { quoted = true; }
		else if (char === '"' || closedQuote) { throw new Error('The password CSV has invalid quoting. Export it again from your password manager.'); }
		else { field += char; }
	}
	if (quoted) { throw new Error('The password CSV is incomplete. Export it again from your password manager.'); }
	if (field || row.length || closedQuote) { endRow(); }
	const headers = (rows.shift() ?? []).map(value => value.replace(/^\uFEFF/, '').trim().toLowerCase());
	const urlIndex = headers.indexOf('url');
	const usernameIndex = headers.indexOf('username');
	const passwordIndex = headers.indexOf('password');
	if ([urlIndex, usernameIndex, passwordIndex].some(index => index < 0)) { throw new Error('Choose a Chrome or Apple Passwords CSV with URL, Username and Password columns.'); }
	const passwords = new Map<string, IBrowserPassword>();
	let skipped = 0;
	for (const values of rows) {
		const origin = browserPasswordOrigin(values[urlIndex] ?? '');
		const username = values[usernameIndex];
		const password = values[passwordIndex];
		if (!origin || typeof username !== 'string' || !password || username.length > 4096 || password.length > 16_384) { skipped++; continue; }
		const key = JSON.stringify([origin, username]);
		if (passwords.has(key)) { skipped++; }
		passwords.set(key, { origin, username, password });
	}
	return { passwords: [...passwords.values()], skipped };
}

/** Main-process-only vault. Password values never cross workbench IPC or settings sync. */
export class BrowserPasswordStore {
	private pending: Promise<unknown> = Promise.resolve();

	constructor(private readonly path: string, private readonly encryption: IBrowserPasswordEncryption) { }

	private requireEncryption(): void {
		if (!this.encryption.isAvailable()) { throw new Error('Unlock your operating system password store before using saved passwords.'); }
	}

	private async read(): Promise<IBrowserPassword[]> {
		this.requireEncryption();
		let encrypted: Buffer;
		try {
			const handle = await fs.open(this.path, 'r');
			try {
				if ((await handle.stat()).size > browserPasswordFileLimit * 4) { throw new Error('Password store is too large.'); }
				encrypted = await handle.readFile();
			} finally { await handle.close(); }
		} catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') { return []; } throw new Error('Could not read the saved password store.'); }
		try {
			const data = JSON.parse(this.encryption.decrypt(encrypted));
			if (data?.version !== 1 || !Array.isArray(data.passwords) || data.passwords.length > passwordLimit) { throw new Error(); }
			return data.passwords.filter((entry: IBrowserPassword) => entry && typeof entry.origin === 'string' && browserPasswordOrigin(entry.origin) === entry.origin && typeof entry.username === 'string' && typeof entry.password === 'string');
		} catch { throw new Error('Could not unlock the saved password store. Your existing passwords have been preserved.'); }
	}

	private serialize<T>(operation: () => Promise<T>): Promise<T> {
		const result = this.pending.then(operation);
		this.pending = result.catch(() => undefined);
		return result;
	}

	matching(url: string): Promise<IBrowserPassword[]> {
		return this.serialize(async () => {
			const origin = browserPasswordOrigin(url);
			return origin ? (await this.read()).filter(entry => entry.origin === origin) : [];
		});
	}

	private async merge(passwords: readonly IBrowserPassword[], overwrite = true): Promise<number> {
		this.requireEncryption();
		const entries = new Map((await this.read()).map(entry => [JSON.stringify([entry.origin, entry.username]), entry]));
		let imported = 0;
		for (const entry of passwords) {
			if (browserPasswordOrigin(entry.origin) !== entry.origin || typeof entry.username !== 'string' || entry.username.length > 4096 || typeof entry.password !== 'string' || !entry.password || entry.password.length > 16_384) { throw new Error('This login cannot be saved.'); }
			const key = JSON.stringify([entry.origin, entry.username]);
			if (!overwrite && entries.has(key)) { continue; }
			entries.set(key, entry); imported++;
		}
		if (!imported) { return 0; }
		if (entries.size > passwordLimit) { throw new Error('The saved password limit is 10,000. Remove unused entries before importing more.'); }
		const encrypted = this.encryption.encrypt(JSON.stringify({ version: 1, passwords: [...entries.values()] }));
		if (encrypted.length > browserPasswordFileLimit * 4) { throw new Error('The saved password store is too large.'); }
		await fs.mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
		const temporary = `${this.path}.${randomUUID()}.tmp`;
		try {
			await fs.writeFile(temporary, encrypted, { mode: 0o600, flag: 'wx' });
			await fs.rename(temporary, this.path);
		} finally { await fs.rm(temporary, { force: true }); }
		return imported;
	}

	importPasswords(passwords: readonly IBrowserPassword[]): Promise<number> { return this.serialize(() => this.merge(passwords, false)); }

	save(password: IBrowserPassword): Promise<void> { return this.serialize(async () => { await this.merge([password]); }); }

	importCSV(contents: string): Promise<{ imported: number; skipped: number }> {
		return this.serialize(async () => {
			this.requireEncryption();
			const parsed = parseBrowserPasswordsCSV(contents);
			if (!parsed.passwords.length) { throw new Error('No HTTPS website passwords were found in this export.'); }
			const imported = await this.merge(parsed.passwords, false);
			return { imported, skipped: parsed.skipped + parsed.passwords.length - imported };
		});
	}

	clear(): Promise<void> { return this.serialize(() => fs.rm(this.path, { force: true })); }
}

/** Read a submitted login in the isolated world without passing it through workbench IPC. */
export const browserPasswordCaptureScript = `(() => {
	if (!isSecureContext || location.protocol !== 'https:') return undefined;
	const form = globalThis.__cleanSlateSubmittedPasswordForm;
	if (!(form instanceof HTMLFormElement) || new URL(form.action || location.href, location.href).origin !== location.origin) return undefined;
	const visible = input => input instanceof HTMLInputElement && !input.disabled && input.getClientRects().length && getComputedStyle(input).visibility !== 'hidden';
	const inputs = [...form.elements].filter(visible);
	const passwords = inputs.filter(input => input.type === 'password' && input.value && !input.autocomplete.toLowerCase().split(/\\s+/).includes('one-time-code'));
	if (!passwords.length) return undefined;
	const newPasswords = passwords.filter(input => input.autocomplete.toLowerCase().split(/\\s+/).includes('new-password'));
	const candidates = newPasswords.length ? newPasswords : passwords;
	if (new Set(candidates.map(input => input.value)).size !== 1) return undefined;
	const password = candidates[0];
	const users = inputs.filter(input => ['text', 'email'].includes(input.type) && !!(input.compareDocumentPosition(password) & Node.DOCUMENT_POSITION_FOLLOWING));
	const username = users.find(input => input.autocomplete.toLowerCase().split(/\\s+/).includes('username')) || users.find(input => input.type === 'email') || users.at(-1);
	if (!username?.value || username.value.length > 4096 || password.value.length > 16384) return undefined;
	return { origin: location.origin, username: username.value, password: password.value };
})()`;

/** Runs only after an account is chosen in native chrome, in the top frame's isolated world. */
export function browserPasswordFillScript(entry: IBrowserPassword, documentToken: string): string {
	return `(() => {
		if (location.origin !== ${JSON.stringify(entry.origin)} || !isSecureContext || globalThis.__cleanSlatePasswordDocument !== ${JSON.stringify(documentToken)}) return false;
		const visible = input => !input.disabled && !input.readOnly && input.getClientRects().length > 0 && getComputedStyle(input).visibility !== 'hidden';
		const inputs = [...document.querySelectorAll('input')].filter(visible);
		const isLoginField = input => !input.autocomplete.toLowerCase().split(/\\s+/).some(token => ['new-password', 'one-time-code'].includes(token));
		const active = document.activeElement;
		const activeForm = active instanceof HTMLInputElement ? active.form : undefined;
		const scoped = activeForm ? inputs.filter(input => input.form === activeForm) : inputs;
		const candidates = scoped.filter(input => input.type === 'password' && isLoginField(input));
		if (!candidates.length && scoped.some(input => input.type === 'password')) return false;
		const password = candidates.includes(active) ? active : candidates.length === 1 ? candidates[0] : candidates.find(input => active?.form && input.form === active.form);
		if (candidates.length && !password) return false;
		const form = password?.form ?? activeForm;
		if (form && new URL(form.action || location.href, location.href).origin !== location.origin) return false;
		const users = inputs.filter(input => (!form || input.form === form) && ['text', 'email'].includes(input.type) && isLoginField(input) && (!password || !!(input.compareDocumentPosition(password) & Node.DOCUMENT_POSITION_FOLLOWING)));
		const identifier = /^(identifier|identifierid|email|e-mail|login|loginid|username|user_name|userid)$/i;
		const identified = users.filter(input => input.autocomplete.toLowerCase().split(/\\s+/).includes('username') || input.type === 'email' || identifier.test(input.name) || identifier.test(input.id));
		const username = identified.includes(active) ? active : identified.length === 1 ? identified[0] : password ? users.at(-1) : undefined;
		if (!password && !username) return false;
		if (username?.form && new URL(username.form.action || location.href, location.href).origin !== location.origin) return false;
		const set = (input, value) => {
			Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
			input.dispatchEvent(new Event('input', { bubbles: true }));
			input.dispatchEvent(new Event('change', { bubbles: true }));
		};
		if (username) set(username, ${JSON.stringify(entry.username)});
		if (password) set(password, ${JSON.stringify(entry.password)});
		(password || username).focus();
		return true;
	})()`;
}
