/*---------------------------------------------------------------------------------------------
 *  Copyright (c) CleanSlate. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'assert';
import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { randomBytes, createCipheriv, createDecipheriv } from 'crypto';
import { join } from '../../../../../base/common/path.js';
import { BrowserPasswordStore, browserPasswordOrigin, parseBrowserPasswordsCSV } from '../../../../../platform/browserView/node/browserPasswords.js';
import { browserViewUserAgent } from '../../../../../platform/browserView/common/browserViewCompatibility.js';
import { chromiumPasswordSource, decryptChromePassword, readChromePasswords } from '../../../../../platform/browserView/node/browserPasswordImport.js';
import { resolveBrowserDebugPort } from '../../../../../platform/browserView/node/browserDebugging.js';

suite('CleanSlate browser sign-in', () => {
	test('imports Chrome and BOM-prefixed Apple exports without damaging quoted passwords', () => {
		assert.deepStrictEqual(parseBrowserPasswordsCSV('name,url,username,password,note\r\nExample,https://example.test/login,me,"a,b""c\nnext",note').passwords,
			[{ origin: 'https://example.test', username: 'me', password: 'a,b"c\nnext' }]);
		assert.deepStrictEqual(parseBrowserPasswordsCSV('\uFEFF"Title","URL","Username","Password","Notes","OTPAuth"\nExample,https://example.test:8443/path,me, secret ,note,').passwords,
			[{ origin: 'https://example.test:8443', username: 'me', password: ' secret ' }]);
		assert.throws(() => parseBrowserPasswordsCSV('URL,Username\nhttps://example.test,me'), /columns/);
		assert.throws(() => parseBrowserPasswordsCSV('url,username,password\nhttps://example.test,me,"incomplete'), /incomplete/);
		assert.throws(() => parseBrowserPasswordsCSV('url,username,password\nhttps://example.test,me,"a"trailing'), /quoting/);
	});

	test('limits filling to exact HTTPS origins and rejects unsafe or missing credentials', () => {
		assert.strictEqual(browserPasswordOrigin('https://EXAMPLE.test:8443/login'), 'https://example.test:8443');
		for (const url of ['http://example.test', 'file:///tmp/login', 'javascript:alert(1)', 'https://user:secret@example.test']) { assert.strictEqual(browserPasswordOrigin(url), undefined); }
		const result = parseBrowserPasswordsCSV('url,username,password\nhttp://example.test,me,secret\nhttps://example.test,me,\nhttps://example.test,me,old\nhttps://example.test,me,new');
		assert.strictEqual(result.skipped, 3);
		assert.strictEqual(result.passwords[0].password, 'new');
	});

	test('persists only ciphertext, serializes imports, reloads, matches origins and preserves a damaged vault', async () => {
		const root = await fs.mkdtemp(join(tmpdir(), 'cleanslate-password-test-'));
		const path = join(root, 'vault', 'passwords.enc');
		const key = randomBytes(32);
		const encryption = {
			isAvailable: () => true,
			encrypt(value: string) { const iv = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', key, iv); const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]); return Buffer.concat([iv, cipher.getAuthTag(), data]); },
			decrypt(value: Buffer) { const decipher = createDecipheriv('aes-256-gcm', key, value.subarray(0, 12)); decipher.setAuthTag(value.subarray(12, 28)); return Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]).toString('utf8'); }
		};
		try {
			const store = new BrowserPasswordStore(path, encryption);
			await Promise.all([
				store.importCSV('url,username,password\nhttps://example.test/login,alice,unique-password-a'),
				store.importCSV('url,username,password\nhttps://other.test,bob,unique-password-b')
			]);
			const disk = await fs.readFile(path);
			for (const secret of ['unique-password-a', 'unique-password-b', 'alice', 'https://example.test']) { assert.strictEqual(disk.includes(Buffer.from(secret)), false); }
			if (process.platform !== 'win32') { assert.strictEqual((await fs.stat(path)).mode & 0o777, 0o600); }
			const reloaded = new BrowserPasswordStore(path, encryption);
			assert.strictEqual((await reloaded.matching('https://example.test/another'))[0].password, 'unique-password-a');
			assert.deepStrictEqual(await reloaded.matching('https://example.test.evil.test'), []);
			assert.deepStrictEqual(await reloaded.matching('https://example.test:8443'), []);
			assert.deepStrictEqual(await reloaded.matching('http://example.test'), []);
			await reloaded.save({ origin: 'https://example.test', username: 'alice', password: 'updated-password' });
			assert.strictEqual((await reloaded.matching('https://example.test'))[0].password, 'updated-password');
			assert.strictEqual((await reloaded.matching('https://other.test'))[0].password, 'unique-password-b');
			const beforeRepeat = await fs.readFile(path);
			assert.strictEqual(await reloaded.importPasswords([{ origin: 'https://example.test', username: 'alice', password: 'older-chrome-password' }]), 0);
			assert.deepStrictEqual(await reloaded.importCSV('url,username,password\nhttps://other.test,bob,older-password'), { imported: 0, skipped: 1 });
			assert.deepStrictEqual(await fs.readFile(path), beforeRepeat);
			assert.strictEqual((await reloaded.matching('https://example.test'))[0].password, 'updated-password');
			const beforeInvalid = await fs.readFile(path);
			await assert.rejects(reloaded.save({ origin: 'http://example.test', username: 'alice', password: 'unsafe' }));
			assert.deepStrictEqual(await fs.readFile(path), beforeInvalid);
			await fs.writeFile(path, 'damaged');
			await assert.rejects(reloaded.importCSV('url,username,password\nhttps://new.test,me,new'), /preserved/);
			assert.strictEqual(await fs.readFile(path, 'utf8'), 'damaged');
			await reloaded.clear();
			assert.deepStrictEqual(await reloaded.matching('https://example.test'), []);
			const locked = new BrowserPasswordStore(path, { ...encryption, isAvailable: () => false });
			await assert.rejects(locked.importCSV('url,username,password\nhttps://example.test,me,secret'), /operating system/);
			await assert.rejects(fs.access(path));
		} finally { await fs.rm(root, { recursive: true, force: true }); }
	});

	test('decrypts supported Chrome formats and rejects damaged or newer formats', () => {
		const key = randomBytes(16);
		for (const version of ['v10', 'v11']) {
			const cipher = createCipheriv('aes-128-cbc', key, Buffer.alloc(16, 0x20));
			const encrypted = Buffer.concat([Buffer.from(version), cipher.update('unicode 🔑 عربى'), cipher.final()]);
			assert.strictEqual(decryptChromePassword(encrypted, key), 'unicode 🔑 عربى');
			assert.throws(() => decryptChromePassword(encrypted.subarray(0, -1), key), /Unsupported/);
		}
		assert.throws(() => decryptChromePassword(Buffer.from('v20unsupported'), key), /Unsupported/);
	});

	test('keeps actual engine/OS identity and allocates a concrete debugging port', async () => {
		assert.strictEqual(browserViewUserAgent('Mozilla/5.0 (Macintosh) Chrome/142.0.7444.265 CleanSlate/1.0 Electron/39.3.0 Safari/537.36'), 'Mozilla/5.0 (Macintosh) Chrome/142.0.7444.265 Safari/537.36');
		const port = await resolveBrowserDebugPort();
		assert.ok(port > 0 && port <= 65535);
	});

	test('uses Dia’s own encryption key and preserves both source databases', async () => {
		const home = await fs.mkdtemp(join(tmpdir(), 'dia-password-decryption-'));
		const profile = join(home, 'Library', 'Application Support', 'Dia', 'User Data', 'Default');
		const key = randomBytes(16);
		const { default: sqlite } = await import('@vscode/sqlite3');
		try {
			assert.deepStrictEqual(chromiumPasswordSource(profile, home, 'darwin'), { browser: 'Dia', service: 'Dia Safe Storage', account: 'Dia' });
			assert.deepStrictEqual(chromiumPasswordSource(join(home, 'Library', 'Application Support', 'Google', 'Chrome', 'Default'), home, 'darwin'), { browser: 'Chrome', service: 'Chrome Safe Storage', account: 'Chrome' });
			assert.strictEqual(chromiumPasswordSource(profile, home, 'linux'), undefined);
			assert.strictEqual(chromiumPasswordSource(join(home, 'Library', 'Application Support', 'Dia-backup', 'User Data', 'Default'), home, 'darwin'), undefined);
			await fs.mkdir(profile, { recursive: true });
			const originals = new Map<string, Buffer>();
			for (const [index, name] of ['Login Data', 'Login Data For Account'].entries()) {
				const file = join(profile, name);
				const cipher = createCipheriv('aes-128-cbc', key, Buffer.alloc(16, 0x20));
				const encrypted = Buffer.concat([Buffer.from('v10'), cipher.update(`dia-fixture-secret-${index}`, 'utf8'), cipher.final()]);
				const database = await new Promise<import('@vscode/sqlite3').Database>((resolve, reject) => { const db = new sqlite.Database(file, error => error ? reject(error) : resolve(db)); });
				try {
					await new Promise<void>((resolve, reject) => database.exec('CREATE TABLE logins (origin_url TEXT, username_value TEXT, password_value BLOB, blacklisted_by_user INTEGER)', error => error ? reject(error) : resolve()));
					await new Promise<void>((resolve, reject) => database.run('INSERT INTO logins VALUES (?, ?, ?, 0)', ['https://saved.test', `dia-user-${index}`, encrypted], error => error ? reject(error) : resolve()));
				} finally { await new Promise<void>((resolve, reject) => database.close(error => error ? reject(error) : resolve())); }
				originals.set(file, await fs.readFile(file));
			}
			let keyRequests = 0;
			const imported = await readChromePasswords(profile, async () => { keyRequests++; return Buffer.from(key); });
			assert.strictEqual(keyRequests, 1);
			assert.deepStrictEqual(imported, { passwords: [
				{ origin: 'https://saved.test', username: 'dia-user-0', password: 'dia-fixture-secret-0' },
				{ origin: 'https://saved.test', username: 'dia-user-1', password: 'dia-fixture-secret-1' }
			], skipped: 0, unsupported: 0 });
			await assert.rejects(readChromePasswords(profile, async () => { throw new Error('Keychain access denied'); }), /Keychain access denied/);
			for (const [file, contents] of originals) { assert.deepStrictEqual(await fs.readFile(file), contents); }
		} finally { key.fill(0); await fs.rm(home, { recursive: true, force: true }); }
	});

	test('reports missing or unreadable password databases without claiming an empty successful import', async function () {
		const profile = await fs.mkdtemp(join(tmpdir(), 'password-database-access-'));
		const file = join(profile, 'Login Data');
		const keyProvider = async () => { throw new Error('Keychain access must not be requested'); };
		try {
			await assert.rejects(readChromePasswords(profile, keyProvider), /no longer available/);
			if (process.platform !== 'win32') {
				await fs.writeFile(file, 'unreadable fixture', { mode: 0 });
				await assert.rejects(readChromePasswords(profile, keyProvider), { code: 'EACCES' });
			}
		} finally { await fs.chmod(file, 0o600).catch(() => undefined); await fs.rm(profile, { recursive: true, force: true }); }
	});

	test('does not request OS password access when only unsupported or insecure logins exist', async () => {
		const profile = await fs.mkdtemp(join(tmpdir(), 'password-protection-'));
		const { default: sqlite } = await import('@vscode/sqlite3');
		try {
			const database = await new Promise<import('@vscode/sqlite3').Database>((resolve, reject) => { const db = new sqlite.Database(join(profile, 'Login Data'), error => error ? reject(error) : resolve(db)); });
			try {
				await new Promise<void>((resolve, reject) => database.exec("CREATE TABLE logins (origin_url TEXT, username_value TEXT, password_value BLOB, blacklisted_by_user INTEGER); INSERT INTO logins VALUES ('https://protected.test', 'me', X'76323070726f746563746564', 0), ('http://insecure.test', 'me', X'763130', 0);", error => error ? reject(error) : resolve()));
			} finally { await new Promise<void>((resolve, reject) => database.close(error => error ? reject(error) : resolve())); }
			assert.deepStrictEqual(await readChromePasswords(profile, async () => { throw new Error('OS access must not be requested'); }), { passwords: [], skipped: 1, unsupported: 1 });
		} finally { await fs.rm(profile, { recursive: true, force: true }); }
	});
});
