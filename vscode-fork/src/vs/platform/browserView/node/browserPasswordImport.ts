/*---------------------------------------------------------------------------------------------
 *  Copyright (c) CleanSlate. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { createDecipheriv, pbkdf2Sync } from 'crypto';
import { execFile } from 'child_process';
import { promises as fs } from 'fs';
import { homedir, tmpdir } from 'os';
import { promisify } from 'util';
import { dirname, join } from '../../../base/common/path.js';
import { browserPasswordOrigin, IBrowserPassword } from './browserPasswords.js';

export interface IChromiumPasswordSource {
	readonly browser: string;
	readonly service: string;
	readonly account: string;
}

/** Resolve the browser's own key; never use Chrome's key for another browser. */
export function chromiumPasswordSource(profile: string, home = homedir(), platform = process.platform): IChromiumPasswordSource | undefined {
	if (platform !== 'darwin') { return undefined; }
	const root = dirname(profile);
	const support = join(home, 'Library', 'Application Support');
	if (root === join(support, 'Google', 'Chrome')) { return { browser: 'Chrome', service: 'Chrome Safe Storage', account: 'Chrome' }; }
	if (root === join(support, 'Dia', 'User Data')) { return { browser: 'Dia', service: 'Dia Safe Storage', account: 'Dia' }; }
	return undefined;
}

export function decryptChromePassword(value: Buffer, key: Buffer): string {
	if (!['v10', 'v11'].includes(value.subarray(0, 3).toString('ascii')) || value.length < 19 || (value.length - 3) % 16 !== 0) { throw new Error('Unsupported Chrome password encryption.'); }
	const decipher = createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, 0x20));
	const decrypted = Buffer.concat([decipher.update(value.subarray(3)), decipher.final()]);
	try { return decrypted.toString('utf8'); } finally { decrypted.fill(0); }
}

/** Main-process-only access, mediated by macOS's Keychain approval. */
export async function chromePasswordKey(): Promise<Buffer> {
	return chromiumPasswordKey({ browser: 'Chrome', service: 'Chrome Safe Storage', account: 'Chrome' });
}

export async function chromiumPasswordKey(source: IChromiumPasswordSource): Promise<Buffer> {
	if (process.platform !== 'darwin') { throw new Error('Direct browser password import currently requires macOS. Use a password export on this platform.'); }
	let secret: Buffer;
	try {
		const result = await promisify(execFile)('/usr/bin/security', ['find-generic-password', '-s', source.service, '-a', source.account, '-w'], { encoding: 'buffer', timeout: 120_000, maxBuffer: 8192 });
		secret = result.stdout;
	} catch { throw new Error(`${source.browser} password access was not granted. Allow access in the macOS Keychain prompt and try again.`); }
	try {
		const length = secret.length - (secret.at(-1) === 10 ? 1 : 0);
		return pbkdf2Sync(secret.subarray(0, length), 'saltysalt', 1003, 16, 'sha1');
	} finally { secret.fill(0); }
}

async function loginRows(path: string): Promise<{ origin_url: string; username_value: string; password_value: Buffer }[]> {
	const { default: sqlite } = await import('@vscode/sqlite3');
	const db = await new Promise<import('@vscode/sqlite3').Database>((resolve, reject) => {
		const connection = new sqlite.Database(path, sqlite.OPEN_READWRITE, error => error ? reject(error) : resolve(connection));
	});
	try {
		return await new Promise((resolve, reject) => db.all('SELECT origin_url, username_value, password_value FROM logins WHERE blacklisted_by_user = 0 LIMIT 10001', (error: Error | null, rows: { origin_url: string; username_value: string; password_value: Buffer }[]) => error ? reject(new Error('The selected Chrome password database could not be read.')) : resolve(rows)));
	} finally { await new Promise<void>((resolve, reject) => db.close(error => error ? reject(error) : resolve())); }
}

/** Work only on a stable private copy, including Chrome's WAL. Never modify the source profile. */
export async function readChromePasswords(profile: string, keyProvider: () => Promise<Buffer> = chromePasswordKey): Promise<{ passwords: IBrowserPassword[]; skipped: number; unsupported: number }> {
	const directory = await fs.mkdtemp(join(tmpdir(), 'cleanslate-password-import-'));
	let key: Buffer | undefined;
	try {
		const rows: Awaited<ReturnType<typeof loginRows>> = [];
		let databases = 0;
		for (const name of ['Login Data', 'Login Data For Account']) {
			const original = join(profile, name);
			try { await fs.access(original, fs.constants.R_OK); }
			catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') { continue; } throw error; }
			databases++;
			const suffixes = ['', '-wal', '-journal'];
			const state = async () => Promise.all(suffixes.map(async suffix => {
				try { const stat = await fs.stat(original + suffix, { bigint: true }); if (!stat.isFile() || stat.size > 100n * 1024n * 1024n) { throw new Error('The Chrome password database is too large.'); } return `${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`; }
				catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') { return ''; } throw error; }
			}));
			let copied = false;
			const target = join(directory, name);
			for (let attempt = 0; attempt < 3; attempt++) {
				const before = await state();
				for (const [index, suffix] of suffixes.entries()) {
					await fs.rm(target + suffix, { force: true });
					if (before[index]) { await fs.copyFile(original + suffix, target + suffix); await fs.chmod(target + suffix, 0o600); }
				}
				if (JSON.stringify(before) === JSON.stringify(await state())) { copied = true; break; }
			}
			if (!copied) { throw new Error('Chrome passwords changed during import. Close Chrome and try again.'); }
			rows.push(...await loginRows(target));
		}
		if (!databases) { throw new Error('The selected browser password database is no longer available.'); }
		if (!rows.length) { return { passwords: [], skipped: 0, unsupported: 0 }; }
		if (rows.length > 10_000) { throw new Error('Import up to 10,000 passwords at a time.'); }
		const passwords = new Map<string, IBrowserPassword>();
		let skipped = 0;
		let unsupported = 0;
		for (const row of rows) {
			const origin = browserPasswordOrigin(row.origin_url);
			if (!origin || typeof row.username_value !== 'string' || row.username_value.length > 4096 || !Buffer.isBuffer(row.password_value) || !row.password_value.length) { skipped++; continue; }
			if (!['v10', 'v11'].includes(row.password_value.subarray(0, 3).toString('ascii'))) { unsupported++; continue; }
			// Request OS access only if there is an eligible encrypted login.
			// A denied request must propagate, rather than becoming an unsupported
			// format count that hides the need for the user's permission.
			key ??= await keyProvider();
			try {
				const password = decryptChromePassword(row.password_value, key);
				if (!password || password.length > 16_384) { skipped++; continue; }
				passwords.set(JSON.stringify([origin, row.username_value]), { origin, username: row.username_value, password });
			} catch { unsupported++; }
		}
		return { passwords: [...passwords.values()], skipped, unsupported };
	} finally { key?.fill(0); await fs.rm(directory, { recursive: true, force: true }); }
}
