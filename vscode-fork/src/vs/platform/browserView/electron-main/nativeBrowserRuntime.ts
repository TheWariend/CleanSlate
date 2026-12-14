/*---------------------------------------------------------------------------------------------
 *  Copyright (c) CleanSlate. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { spawn, ChildProcessWithoutNullStreams } from 'child_process';
import { promises as fs } from 'fs';
import { createInterface } from 'readline';
import { setTimeout as nativeSetTimeout } from 'timers';
import { chromium, Browser, Page } from 'playwright-core';
import { Sequencer } from '../../../base/common/async.js';
import { dirname, join, resolve } from '../../../base/common/path.js';
import { Emitter } from '../../../base/common/event.js';
import { Disposable } from '../../../base/common/lifecycle.js';
import { resolveBrowserDebugPort } from '../node/browserDebugging.js';
import { browserPasswordOrigin, IBrowserPassword } from '../node/browserPasswords.js';
import { importNativeBrowserPasswords } from './nativeBrowserPasswords.js';

export interface INativeBrowserTab {
	id: string;
	url: string;
	title: string;
	loading: boolean;
	canGoBack: boolean;
	canGoForward: boolean;
	private: boolean;
	windowVisible: boolean;
}

/** Owns the bundled CEF process. Only the workspace main process can write its IPC pipe. */
export class NativeBrowserRuntime extends Disposable {
	private child: ChildProcessWithoutNullStreams | undefined;
	private starting: Promise<void> | undefined;
	private nextRequest = 1;
	private readonly requests = new Map<number, { resolve(value: unknown): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }>();
	private readonly tabs = new Map<string, INativeBrowserTab>();
	private readonly aliases = new Map<string, string>();
	private readonly changed = this._register(new Emitter<{ type: 'created' | 'changed' | 'closed'; tab: INativeBrowserTab }>());
	readonly onDidChange = this.changed.event;
	private readonly workspace = this._register(new Emitter<string | undefined>());
	readonly onDidRequestWorkspace = this.workspace.event;
	private readonly connections = new Map<string, Promise<Browser>>();
	private port: number | undefined;
	private opening: Promise<unknown> = Promise.resolve();
	private passwordImport: Promise<unknown> = Promise.resolve();
	private passwordManagerTab: INativeBrowserTab | undefined;
	private readonly endpointPath: string;
	private readonly endpointUpdates = new Sequencer();
	private disposed = false;

	constructor(userDataPath: string, private readonly appRoot: string) {
		super();
		this.endpointPath = join(userDataPath, 'Native Browser', 'automation.json');
	}

	private async executable(): Promise<string | undefined> {
		// The experimental host owns a separate window. Never select it merely
		// because its development binary is present beside the workspace.
		if (process.env['CLEANSLATE_BROWSER_ENGINE'] !== 'cef') { return undefined; }
		if (process.platform !== 'darwin' || process.arch !== 'arm64') { return undefined; }
		const relative = ['CleanSlate Browser.app', 'Contents', 'MacOS', 'CleanSlate Browser'];
		const paths = [
			process.env['CLEANSLATE_CEF_EXECUTABLE'],
			join(dirname(process.execPath), '..', 'Frameworks', ...relative),
			resolve(this.appRoot, '..', 'browser', '.cache', 'build', ...relative)
		];
		for (const candidate of paths) {
			if (candidate && await fs.stat(candidate).then(stat => stat.isFile(), () => false)) { return candidate; }
		}
		return undefined;
	}

	async available(): Promise<boolean> { return !!await this.executable(); }
	getTabs(): readonly INativeBrowserTab[] { return [...this.tabs.values()]; }
	resolveId(id: string): string { return this.aliases.get(id) ?? id; }
	has(id: string): boolean { return this.tabs.has(this.resolveId(id)); }
	get(id: string): INativeBrowserTab | undefined { return this.tabs.get(this.resolveId(id)); }

	async open(url = 'chrome://newtab', alias?: string, context?: { privateSession?: string; profile?: string }, background = false): Promise<INativeBrowserTab> {
		const operation = this.opening.then(async () => {
			await this.start();
			const child = this.child;
			const browserId = await this.request('open', { url, background, ...context });
			if (typeof browserId !== 'number' || !Number.isSafeInteger(browserId) || browserId <= 0) {
				throw new Error('The native browser did not return a valid tab ID.');
			}
			const id = `cef:${browserId}`;
			const deadline = Date.now() + 15_000;
			while (Date.now() < deadline && this.child === child) {
				const tab = this.tabs.get(id);
				if (tab?.url) {
					if (tab.private !== !!context?.privateSession) {
						throw new Error('The native browser created the tab in an unexpected browsing context.');
					}
					if (alias) { this.aliases.set(alias, id); await this.publishEndpoint(); }
					return tab;
				}
				await new Promise(resolve => setTimeout(resolve, 50));
			}
			throw new Error('The native browser did not create the requested tab.');
		});
		this.opening = operation.catch(() => undefined);
		return operation;
	}

	private publishEndpoint(): Promise<void> {
		return this.endpointUpdates.queue(async () => {
			if (!this.child?.pid || !this.port || this.disposed) { return; }
			const contents = JSON.stringify({ pid: this.child.pid, port: this.port, views: Object.fromEntries(this.aliases) });
			await fs.writeFile(this.endpointPath, contents, { mode: 0o600 });
		});
	}

	private async start(): Promise<void> {
		if (this.disposed) { throw new Error('The native browser has shut down.'); }
		if (this.starting) { return this.starting; }
		if (this.child) { return; }
		this.starting = this.doStart().finally(() => { this.starting = undefined; });
		return this.starting;
	}

	private async doStart(): Promise<void> {
		const executable = await this.executable();
		if (!executable) { throw new Error('The experimental native browser is disabled or not bundled.'); }
		const home = dirname(this.endpointPath);
		await fs.mkdir(home, { recursive: true, mode: 0o700 });
		await fs.chmod(home, 0o700);
		const port = await resolveBrowserDebugPort();
		if (this.disposed) { throw new Error('The native browser has shut down.'); }
		this.port = port;
		const profile = join(home, 'Profile');
		const child = this.child = spawn(executable, [
			'--cleanslate-ipc', `--user-data-dir=${profile}`, `--log-file=${join(home, 'browser.log')}`,
			`--remote-debugging-port=${this.port}`, '--remote-debugging-address=127.0.0.1'
		], { stdio: ['pipe', 'pipe', 'pipe'] });
		let recentError = '';
		child.stderr.on('data', data => { recentError = (recentError + data.toString()).slice(-3000); });
		await new Promise<void>((resolve, reject) => {
			const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
			const close = (error: Error) => {
				clearTimeout(timeout);
				lines.close();
				if (this.child !== child) { return; }
				this.child = undefined;
				this.port = undefined;
				this.closeConnections();
				this.aliases.clear();
				for (const tab of this.tabs.values()) { this.changed.fire({ type: 'closed', tab }); }
				this.tabs.clear();
				for (const pending of this.requests.values()) { clearTimeout(pending.timer); pending.reject(error); }
				this.requests.clear();
				void this.endpointUpdates.queue(() => fs.rm(this.endpointPath, { force: true })).catch(() => undefined);
				reject(error);
			};
			const timeout = setTimeout(() => {
				close(new Error('The native browser did not start.'));
				child.kill();
			}, 20_000);
			lines.on('line', line => {
				if (line.length > 1024 * 1024) { return; }
				let value: Record<string, unknown>;
				try { value = JSON.parse(line); } catch { return; }
				if (!value || typeof value !== 'object') { return; }
				if (value['event'] === 'ready') { clearTimeout(timeout); resolve(); }
				this.receive(value);
			});
			child.on('error', close);
			child.once('exit', (code, signal) => {
				close(new Error(`The native browser exited (${code ?? signal}). ${recentError.slice(-1200)}`));
			});
		});
		await this.publishEndpoint();
	}

	private receive(value: Record<string, unknown>): void {
		if (value['event'] === undefined && typeof value['id'] === 'number' && this.requests.has(value['id'])) {
			const request = this.requests.get(value['id'])!;
			this.requests.delete(value['id']);
			clearTimeout(request.timer);
			if (typeof value['error'] === 'string') { request.reject(new Error(value['error'])); }
			else { request.resolve(value['result']); }
			return;
		}
		if (value['event'] === 'workspace') { this.workspace.fire(typeof value['tabId'] === 'number' ? `cef:${value['tabId']}` : undefined); return; }
		if (value['event'] === 'closed' && typeof value['id'] === 'number') {
			const id = `cef:${value['id']}`;
			this.closeConnection(id);
			const tab = this.tabs.get(id);
			this.tabs.delete(id);
			if (tab) { this.changed.fire({ type: 'closed', tab }); }
			for (const [alias, tabId] of this.aliases) { if (tabId === id) { this.aliases.delete(alias); } }
			void this.publishEndpoint().catch(() => undefined);
			return;
		}
		const candidate = value['tab'] as Record<string, unknown> | undefined;
		if ((value['event'] === 'created' || value['event'] === 'changed') && candidate && typeof candidate['id'] === 'number' && typeof candidate['url'] === 'string') {
			const tab: INativeBrowserTab = { id: `cef:${candidate['id']}`, url: candidate['url'], title: typeof candidate['title'] === 'string' ? candidate['title'] : '',
				loading: candidate['loading'] === true, canGoBack: candidate['canGoBack'] === true, canGoForward: candidate['canGoForward'] === true, private: candidate['private'] === true, windowVisible: candidate['windowVisible'] === true };
			this.tabs.set(tab.id, tab);
			this.changed.fire({ type: value['event'], tab });
		}
	}

	private request(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
		const child = this.child;
		if (!child || child.exitCode !== null || !child.stdin.writable) { return Promise.reject(new Error('The native browser is closed.')); }
		const id = this.nextRequest++;
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => { this.requests.delete(id); reject(new Error(`The native browser did not respond to ${method}.`)); }, 15_000);
			this.requests.set(id, { resolve, reject, timer });
			child.stdin.write(JSON.stringify({ id, method, params }) + '\n', error => {
				if (error) { clearTimeout(timer); this.requests.delete(id); reject(error); }
			});
		});
	}

	async command(id: string, method: string, params: Record<string, unknown> = {}): Promise<void> {
		const nativeId = this.resolveId(id);
		if (!/^cef:\d+$/.test(nativeId) || !this.tabs.has(nativeId)) { throw new Error('The native browser tab is closed.'); }
		await this.request(method, { ...params, tabId: Number(nativeId.slice(4)) });
	}

	/** A trusted migration operation. Only counts leave the main process. */
	async importSavedPasswords(entries: readonly IBrowserPassword[]): Promise<{ imported: number; skipped: number }> {
		if (entries.length > 10_000 || entries.some(entry => browserPasswordOrigin(entry.origin) !== entry.origin || typeof entry.username !== 'string' || entry.username.length > 4096 || typeof entry.password !== 'string' || !entry.password || entry.password.length > 16_384)) {
			throw new Error('The password import contains unsupported entries.');
		}
		if (!entries.length) { return { imported: 0, skipped: 0 }; }
		const operation = this.passwordImport.then(async () => {
			// Keep one unshown trusted manager for the profile lifetime. Reusing it
			// avoids tearing down Chrome's last window between migration batches.
			// It has no workspace alias and is excluded from website automation.
			const tab = this.passwordManagerTab && this.has(this.passwordManagerTab.id) ? this.passwordManagerTab
				: this.passwordManagerTab = await this.open('chrome://password-manager/passwords', undefined, undefined, true);
			const page = await this.page(tab.id, true);
			await page.waitForFunction('!!globalThis.chrome?.passwordsPrivate', undefined, { timeout: 10_000 });
			return page.evaluate(importNativeBrowserPasswords, entries);
		});
		this.passwordImport = operation.catch(() => undefined);
		return operation;
	}

	async page(id: string, internal = false): Promise<Page> {
		await this.start();
		const url = this.get(id)?.url;
		if (!internal && url && !/^(https?:|about:blank$)/i.test(url)) { throw new Error('This browser page is unavailable for website automation.'); }
		const nativeId = this.resolveId(id);
		// CEF creates independent Chrome windows rather than Chrome tab-strip
		// tabs. A connection made before a new window can miss its target. Keep
		// one connection per native view so existing automation remains attached.
		let connection = this.connections.get(nativeId);
		if (!connection) {
			connection = chromium.connectOverCDP(`http://127.0.0.1:${this.port}`, { timeout: 10_000 });
			this.connections.set(nativeId, connection);
			void connection.then(browser => browser.once('disconnected', () => {
				if (this.connections.get(nativeId) === connection) { this.connections.delete(nativeId); }
			}), () => { if (this.connections.get(nativeId) === connection) { this.connections.delete(nativeId); } });
		}
		const browser = await connection;
		const deadline = Date.now() + 8000;
		while (Date.now() < deadline && browser.isConnected()) {
			for (const page of browser.contexts().flatMap(context => context.pages())) {
				if (!internal && !/^(https?:|about:blank$)/i.test(page.url())) { continue; }
				if (await page.evaluate('globalThis.__cleanSlateBrowserViewId').catch(() => undefined) === nativeId) { return page; }
			}
			await new Promise(resolve => setTimeout(resolve, 50));
		}
		throw new Error('This browser page is unavailable for website automation.');
	}

	private closeConnection(id: string): void {
		const connection = this.connections.get(id);
		this.connections.delete(id);
		void connection?.then(browser => browser.close()).catch(() => undefined);
	}

	private closeConnections(): void {
		for (const id of this.connections.keys()) { this.closeConnection(id); }
	}

	override dispose(): void {
		this.disposed = true;
		this.closeConnections();
		const child = this.child;
		if (child && child.exitCode === null) {
			void this.request('quit').catch(() => undefined);
			const timeout = nativeSetTimeout(() => { if (child.exitCode === null) { child.kill('SIGTERM'); } }, 5000);
			child.once('exit', () => clearTimeout(timeout));
		}
		super.dispose();
	}
}
