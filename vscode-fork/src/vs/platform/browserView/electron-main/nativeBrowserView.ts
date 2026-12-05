/*---------------------------------------------------------------------------------------------
 *  Copyright (c) CleanSlate. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Emitter, Event } from '../../../base/common/event.js';
import { Disposable, toDisposable } from '../../../base/common/lifecycle.js';
import type { ConsoleMessage, Page, Request } from 'playwright-core';
import { BrowserWindow } from 'electron';
import { VSBuffer } from '../../../base/common/buffer.js';
import { BrowserViewStorageScope, IBrowserViewBounds, IBrowserViewCaptureScreenshotOptions, IBrowserViewDiagnostics, IBrowserViewFindInPageOptions, IBrowserViewFindInPageResult, IBrowserViewKeyDownEvent, IBrowserViewMouseEvent, IBrowserViewState } from '../common/browserView.js';
import { NativeBrowserRuntime, INativeBrowserTab } from './nativeBrowserRuntime.js';

/** Browser-model adapter for a CEF-owned window; pages are never rendered as workspace overlays. */
export class NativeBrowserView extends Disposable {
	private tab: INativeBrowserTab;
	private readonly navigate = this._register(new Emitter<{ url: string; canGoBack: boolean; canGoForward: boolean }>());
	readonly onDidNavigate = this.navigate.event;
	private readonly loading = this._register(new Emitter<{ loading: boolean }>());
	readonly onDidChangeLoadingState = this.loading.event;
	private readonly title = this._register(new Emitter<{ title: string }>());
	readonly onDidChangeTitle = this.title.event;
	private readonly closed = this._register(new Emitter<void>());
	readonly onDidClose = this.closed.event;
	readonly onDidChangeFocus = Event.None;
	private readonly visibility = this._register(new Emitter<{ visible: boolean }>());
	readonly onDidChangeVisibility = this.visibility.event;
	readonly onDidChangeDevToolsState = Event.None;
	readonly onDidKeyCommand = Event.None;
	readonly onDidChangeFavicon = Event.None;
	readonly onDidChangeBackgroundColor = Event.None;
	readonly onDidRequestNewPage = Event.None;
	readonly onDidFindInPage: Event<IBrowserViewFindInPageResult> = Event.None;
	private _ownerWindow: BrowserWindow | undefined;
	get ownerWindow(): BrowserWindow | undefined { return this._ownerWindow?.isDestroyed() ? undefined : this._ownerWindow; }
	private readonly diagnostics: IBrowserViewDiagnostics = { console: [], network: [], downloads: [] };
	private monitoring: Promise<Page> | undefined;
	private nextNetworkId = 1;
	private visible = false;

	constructor(readonly id: string, private readonly runtime: NativeBrowserRuntime, tab: INativeBrowserTab, private readonly scope: BrowserViewStorageScope = BrowserViewStorageScope.Global) {
		super();
		this.tab = tab;
		this._register(runtime.onDidChange(event => {
			if (event.tab.id !== this.runtime.resolveId(id)) { return; }
			if (event.type === 'closed') { this.closed.fire(); return; }
			const previous = this.tab;
			this.tab = event.tab;
			if (previous.url !== this.tab.url || previous.canGoBack !== this.tab.canGoBack || previous.canGoForward !== this.tab.canGoForward) {
				this.navigate.fire({ url: this.tab.url, canGoBack: this.tab.canGoBack, canGoForward: this.tab.canGoForward });
			}
			if (previous.loading !== this.tab.loading) { this.loading.fire({ loading: this.tab.loading }); }
			if (previous.title !== this.tab.title) { this.title.fire({ title: this.tab.title }); }
		}));
		void this.monitor().catch(() => undefined);
	}

	private monitor(): Promise<Page> {
		return this.monitoring ??= this.runtime.page(this.id, true).then(page => {
			const requests = new WeakMap<Request, IBrowserViewDiagnostics['network'][number]>();
			const consoleListener = (message: ConsoleMessage) => {
				const level = message.type();
				const location = message.location();
				this.diagnostics.console.push({ level: level === 'error' ? 'error' : level === 'warning' ? 'warning' : level === 'debug' ? 'debug' : 'info',
					message: message.text().slice(0, 16_384), sourceId: location.url, lineNumber: location.lineNumber, timestamp: Date.now() });
				if (this.diagnostics.console.length > 200) { this.diagnostics.console.shift(); }
			};
			const start = (request: Request) => {
				const entry = { id: this.nextNetworkId++, url: request.url(), method: request.method(), resourceType: request.resourceType(), startedAt: Date.now() };
				requests.set(request, entry);
				this.diagnostics.network.push(entry);
				if (this.diagnostics.network.length > 200) { this.diagnostics.network.shift(); }
			};
			const finish = (request: Request) => {
				const entry = requests.get(request);
				if (!entry) { return; }
				entry.completedAt = Date.now();
				entry.durationMs = entry.completedAt - entry.startedAt;
				entry.error = request.failure()?.errorText;
				void request.response().then(response => { if (response) { entry.statusCode = response.status(); } });
			};
			page.on('console', consoleListener);
			page.on('request', start);
			page.on('requestfinished', finish);
			page.on('requestfailed', finish);
			this._register(toDisposable(() => {
				page.off('console', consoleListener);
				page.off('request', start);
				page.off('requestfinished', finish);
				page.off('requestfailed', finish);
			}));
			return page;
		}).catch(error => { this.monitoring = undefined; throw error; });
	}

	getState(): IBrowserViewState {
		return { url: this.tab.url, title: this.tab.title, canGoBack: this.tab.canGoBack, canGoForward: this.tab.canGoForward,
			loading: this.tab.loading, focused: false, visible: this.visible, isDevToolsOpen: false, lastScreenshot: undefined,
			lastFavicon: undefined, lastError: undefined, storageScope: this.tab.private ? BrowserViewStorageScope.Ephemeral : this.scope, nativeWindow: true };
	}

	layout(bounds: IBrowserViewBounds): void { this._ownerWindow = BrowserWindow.fromId(bounds.windowId) ?? undefined; }
	async setVisible(visible: boolean): Promise<void> {
		if (this.visible === visible) { return; }
		this.visible = visible;
		if (visible) { await this.focus(); }
		this.visibility.fire({ visible });
	}
	async bringToFront(): Promise<void> { await this.focus(); }
	async loadURL(url: string): Promise<void> { await this.monitor(); await this.runtime.command(this.id, 'navigate', { url }); }
	async getURL(): Promise<string> { return this.tab.url; }
	async goBack(): Promise<void> { await this.runtime.command(this.id, 'back'); }
	async goForward(): Promise<void> { await this.runtime.command(this.id, 'forward'); }
	async reload(): Promise<void> { await this.runtime.command(this.id, 'reload'); }
	async toggleDevTools(): Promise<void> { await this.runtime.command(this.id, 'devtools'); }
	async canGoBack(): Promise<boolean> { return this.tab.canGoBack; }
	async canGoForward(): Promise<boolean> { return this.tab.canGoForward; }
	async focus(): Promise<void> { await this.runtime.command(this.id, 'activate'); }
	async presentAutomationPointer(x: number, y: number, _click: boolean): Promise<void> { await this.moveMouse(x, y); }
	async executeJavaScript(code: string): Promise<unknown> { return (await this.runtime.page(this.id)).evaluate(code); }
	async captureScreenshot(options?: IBrowserViewCaptureScreenshotOptions): Promise<VSBuffer> {
		return VSBuffer.wrap(await (await this.runtime.page(this.id)).screenshot({ type: 'jpeg', quality: options?.quality ?? 85, clip: options?.rect }));
	}
	async dispatchKeyEvent(event: IBrowserViewKeyDownEvent): Promise<void> {
		const key = [event.ctrlKey ? 'Control' : '', event.metaKey ? 'Meta' : '', event.altKey ? 'Alt' : '', event.shiftKey ? 'Shift' : '', event.key].filter(Boolean).join('+');
		await (await this.runtime.page(this.id)).keyboard.press(key);
	}
	async dispatchMouseEvent(event: IBrowserViewMouseEvent): Promise<void> {
		const page = await this.runtime.page(this.id);
		await page.mouse.move(event.x, event.y);
		if (event.type === 'mouseDown') { await page.mouse.down({ button: event.button, clickCount: event.clickCount }); }
		else if (event.type === 'mouseUp') { await page.mouse.up({ button: event.button, clickCount: event.clickCount }); }
		else if (event.type === 'mouseWheel') { await page.mouse.wheel(event.deltaX ?? 0, event.deltaY ?? 0); }
	}
	async moveMouse(x: number, y: number): Promise<void> { await (await this.runtime.page(this.id)).mouse.move(x, y); }
	async typeText(text: string): Promise<void> { await (await this.runtime.page(this.id)).keyboard.insertText(text); }
	async getDiagnostics(clear?: boolean): Promise<IBrowserViewDiagnostics> {
		await this.monitor();
		const result = { console: this.diagnostics.console.map(entry => ({ ...entry })), network: this.diagnostics.network.map(entry => ({ ...entry })), downloads: this.diagnostics.downloads.map(entry => ({ ...entry })) };
		if (clear) { this.diagnostics.console.length = this.diagnostics.network.length = this.diagnostics.downloads.length = 0; }
		return result;
	}
	async setFileInputFiles(selector: string, files: string[]): Promise<void> { await (await this.runtime.page(this.id)).locator(selector).setInputFiles(files); }
	async handleJavaScriptDialog(accept: boolean, promptText?: string): Promise<void> {
		const page = await this.runtime.page(this.id);
		const session = await page.context().newCDPSession(page);
		try { await session.send('Page.handleJavaScriptDialog', { accept, promptText }); }
		finally { await session.detach(); }
	}
	async setZoomFactor(zoomFactor: number): Promise<void> { await this.runtime.command(this.id, 'zoom', { zoomFactor }); }
	async findInPage(text: string, options?: IBrowserViewFindInPageOptions): Promise<void> {
		await this.runtime.command(this.id, 'find', { text, forward: options?.forward !== false, matchCase: options?.matchCase === true });
	}
	async stopFindInPage(keepSelection?: boolean): Promise<void> { await this.runtime.command(this.id, 'stopFind', { keepSelection: keepSelection === true }); }
	async getSelectedText(): Promise<string> { return String(await this.executeJavaScript('window.getSelection()?.toString() ?? ""')); }
	async clearStorage(): Promise<void> {
		const page = await this.runtime.page(this.id);
		const origin = new URL(page.url()).origin;
		const session = await page.context().newCDPSession(page);
		try { await session.send('Storage.clearDataForOrigin', { origin, storageTypes: 'all' }); }
		finally { await session.detach(); }
	}
	async close(): Promise<void> { if (this.runtime.has(this.id)) { await this.runtime.command(this.id, 'close'); } }
}
