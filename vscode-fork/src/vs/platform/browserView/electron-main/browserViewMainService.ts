/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { session } from 'electron';
import { createHash } from 'crypto';
import { Disposable, DisposableMap } from '../../../base/common/lifecycle.js';
import { Event } from '../../../base/common/event.js';
import { VSBuffer } from '../../../base/common/buffer.js';
import { IBrowserViewBounds, IBrowserViewDiagnostics, IBrowserViewKeyDownEvent, IBrowserViewState, IBrowserViewService, BrowserViewStorageScope, IBrowserViewCaptureScreenshotOptions, IBrowserViewFindInPageOptions, IBrowserViewMouseEvent } from '../common/browserView.js';
import { joinPath } from '../../../base/common/resources.js';
import { IEnvironmentMainService } from '../../environment/electron-main/environmentMainService.js';
import { createDecorator, IInstantiationService } from '../../instantiation/common/instantiation.js';
import { BrowserView } from './browserView.js';
import { generateUuid } from '../../../base/common/uuid.js';
import { browserViewUserAgent } from '../common/browserViewCompatibility.js';
import { BrowserViewSignIn } from './browserViewSignIn.js';
import { NativeBrowserRuntime } from './nativeBrowserRuntime.js';
import { NativeBrowserView } from './nativeBrowserView.js';
import type { IBrowserPassword } from '../node/browserPasswords.js';

export const IBrowserViewMainService = createDecorator<IBrowserViewMainService>('browserViewMainService');

export interface IBrowserViewMainService extends IBrowserViewService {
	tryGetBrowserView(id: string): BrowserView | undefined;
	retainAgentBrowserView(id: string): void;
	createAgentBrowserView(id: string, sessionId: string): Promise<void>;
	presentAgentPointer(id: string, x: number, y: number, click: boolean): Promise<void>;
	releaseAgentBrowserView(id: string): Promise<void>;
	importSavedPasswords(passwords: readonly IBrowserPassword[]): Promise<{ imported: number; skipped: number }>;
}

// Same as webviews
const allowedPermissions = new Set([
	'pointerLock',
	'notifications',
	'clipboard-read',
	'clipboard-sanitized-write'
]);

export class BrowserViewMainService extends Disposable implements IBrowserViewMainService {
	declare readonly _serviceBrand: undefined;

	/**
	 * Check if a webContents belongs to an integrated browser view
	*/
	private static readonly knownSessions = new WeakSet<Electron.Session>();
	static isBrowserViewWebContents(contents: Electron.WebContents): boolean {
		return BrowserViewMainService.knownSessions.has(contents.session);
	}

	private readonly browserViews = this._register(new DisposableMap<string, BrowserView>());
	private readonly nativeViews = this._register(new DisposableMap<string, NativeBrowserView>());
	private readonly nativeRuntime: NativeBrowserRuntime;
	private readonly browserViewsByWebContentsId = new Map<number, BrowserView>();
	private readonly configuredSessions = new WeakSet<Electron.Session>();
	private readonly agentOwnedViews = new Set<string>();
	private signIn: BrowserViewSignIn | undefined;

	private getSignIn(): BrowserViewSignIn {
		return this.signIn ??= new BrowserViewSignIn(this.environmentMainService.userDataPath);
	}

	constructor(
		@IEnvironmentMainService private readonly environmentMainService: IEnvironmentMainService,
		@IInstantiationService private readonly instantiationService: IInstantiationService
	) {
		super();
		this.nativeRuntime = this._register(new NativeBrowserRuntime(this.environmentMainService.userDataPath, this.environmentMainService.appRoot));
	}

	async getNativeBrowserTabs(): Promise<readonly { id: string; url: string; title: string; loading: boolean }[]> {
		return this.nativeRuntime.getTabs().filter(tab => /^(https?:|about:blank$)/i.test(tab.url));
	}

	async importSavedPasswords(passwords: readonly IBrowserPassword[]): Promise<{ imported: number; skipped: number }> {
		if (await this.nativeRuntime.available()) { return this.nativeRuntime.importSavedPasswords(passwords); }
		const imported = await this.getSignIn().importSavedPasswords(passwords);
		return { imported, skipped: passwords.length - imported };
	}

	/**
	 * Get the session for a browser view based on data storage setting and workspace
	 */
	private getSession(requestedScope: BrowserViewStorageScope, viewId?: string, workspaceId?: string, sessionGroupId?: string): {
		session: Electron.Session;
		resolvedScope: BrowserViewStorageScope;
	} {
		switch (requestedScope) {
			case 'global':
				return { session: session.fromPartition('persist:vscode-browser'), resolvedScope: BrowserViewStorageScope.Global };
			case 'workspace':
				if (workspaceId) {
					const storage = joinPath(this.environmentMainService.workspaceStorageHome, workspaceId, 'browserStorage');
					return { session: session.fromPath(storage.fsPath), resolvedScope: BrowserViewStorageScope.Workspace };
				}
			// fallthrough
			case 'ephemeral':
			default:
					return { session: session.fromPartition(`vscode-browser-${sessionGroupId ?? viewId ?? generateUuid()}`), resolvedScope: BrowserViewStorageScope.Ephemeral };
		}
	}

	private configureSession(viewSession: Electron.Session): void {
		if (this.configuredSessions.has(viewSession)) {
			return;
		}
		this.configuredSessions.add(viewSession);
		// Configure before WebContents creation so navigations, popups and session
		// requests all use the same actual Chromium identity.
		viewSession.setUserAgent(browserViewUserAgent(viewSession.getUserAgent()));
		viewSession.setPermissionRequestHandler((_webContents, permission, callback) => {
			return callback(allowedPermissions.has(permission));
		});
		viewSession.setPermissionCheckHandler((_webContents, permission, _origin) => {
			return allowedPermissions.has(permission);
		});
		viewSession.webRequest.onBeforeRequest((details, callback) => {
			if (typeof details.webContentsId === 'number') {
				this.browserViewsByWebContentsId.get(details.webContentsId)?.recordNetworkStart(details);
			}
			callback({});
		});
		viewSession.webRequest.onCompleted(details => {
			if (typeof details.webContentsId === 'number') {
				this.browserViewsByWebContentsId.get(details.webContentsId)?.recordNetworkComplete(details);
			}
		});
		viewSession.webRequest.onErrorOccurred(details => {
			if (typeof details.webContentsId === 'number') {
				this.browserViewsByWebContentsId.get(details.webContentsId)?.recordNetworkError(details);
			}
		});
		viewSession.on('will-download', (_event, item, webContents) => {
			if (webContents) {
				this.browserViewsByWebContentsId.get(webContents.id)?.recordDownload(item);
			}
		});
	}

	/**
	 * Create a child browser view (used by window.open handler)
	 */
	private createBrowserView(id: string, session: Electron.Session, scope: BrowserViewStorageScope, options?: Electron.WebContentsViewConstructorOptions): BrowserView {
		if (this.browserViews.has(id)) {
			throw new Error(`Browser view with id ${id} already exists`);
		}

		const view = this.instantiationService.createInstance(
			BrowserView,
			id,
			session,
			scope,
			// Recursive factory for nested windows
			(options) => this.createBrowserView(generateUuid(), session, scope, options),
			options
		);
		this.browserViews.set(id, view);
		const webContentsId = view.webContents.id;
		this.browserViewsByWebContentsId.set(webContentsId, view);
		Event.once(view.onDidClose)(() => this.browserViewsByWebContentsId.delete(webContentsId));
		view.onDidRequestPassword(request => {
			const credentials = this.getSignIn();
			void credentials.handleRequest(view.webContents, view.ownerWindow, request.kind, request.login).catch(() => undefined);
		});
		return view;
	}

	async getOrCreateBrowserView(id: string, scope: BrowserViewStorageScope, workspaceId?: string, sessionGroupId?: string): Promise<IBrowserViewState> {
		let native = this.nativeViews.get(id);
		if (native) { return native.getState(); }
		if (!this.browserViews.has(id) && await this.nativeRuntime.available()) {
			const context = scope === BrowserViewStorageScope.Ephemeral ? { privateSession: sessionGroupId ?? id }
				: scope === BrowserViewStorageScope.Workspace ? { profile: createHash('sha256').update(workspaceId ?? id).digest('hex') } : undefined;
			const tab = this.nativeRuntime.get(id) ?? await this.nativeRuntime.open(id.startsWith('cleanslate.workspace.browser.') ? 'chrome://newtab' : 'about:blank', id, context);
			native = new NativeBrowserView(id, this.nativeRuntime, tab, scope);
			this.nativeViews.set(id, native);
			Event.once(native.onDidClose)(() => this.nativeViews.deleteAndDispose(id));
			return native.getState();
		}
		if (this.browserViews.has(id)) {
			// Note: scope will be ignored if the view already exists.
			// Browser views cannot be moved between sessions after creation.
			const view = this.browserViews.get(id)!;
			return view.getState();
		}

		const { session, resolvedScope } = this.getSession(scope, id, workspaceId, sessionGroupId);
		this.configureSession(session);
		BrowserViewMainService.knownSessions.add(session);

		const view = this.createBrowserView(id, session, resolvedScope);

		return view.getState();
	}

	tryGetBrowserView(id: string): BrowserView | undefined {
		return this.browserViews.get(id);
	}

	/**
	 * Get a browser view or throw if not found
	 */
	private _getBrowserView(id: string): BrowserView | NativeBrowserView {
		const view = this.nativeViews.get(id) ?? this.browserViews.get(id);
		if (!view) {
			throw new Error(`Browser view ${id} not found`);
		}
		return view;
	}

	onDynamicDidNavigate(id: string) {
		return this._getBrowserView(id).onDidNavigate;
	}

	onDynamicDidChangeLoadingState(id: string) {
		return this._getBrowserView(id).onDidChangeLoadingState;
	}

	onDynamicDidChangeFocus(id: string) {
		return this._getBrowserView(id).onDidChangeFocus;
	}

	onDynamicDidChangeVisibility(id: string) {
		return this._getBrowserView(id).onDidChangeVisibility;
	}

	onDynamicDidChangeDevToolsState(id: string) {
		return this._getBrowserView(id).onDidChangeDevToolsState;
	}

	onDynamicDidKeyCommand(id: string) {
		return this._getBrowserView(id).onDidKeyCommand;
	}

	onDynamicDidChangeTitle(id: string) {
		return this._getBrowserView(id).onDidChangeTitle;
	}

	onDynamicDidChangeFavicon(id: string) {
		return this._getBrowserView(id).onDidChangeFavicon;
	}

	onDynamicDidChangeBackgroundColor(id: string) {
		return this._getBrowserView(id).onDidChangeBackgroundColor;
	}

	onDynamicDidRequestNewPage(id: string) {
		return this._getBrowserView(id).onDidRequestNewPage;
	}

	onDynamicDidFindInPage(id: string) {
		return this._getBrowserView(id).onDidFindInPage;
	}

	onDynamicDidClose(id: string) {
		return this._getBrowserView(id).onDidClose;
	}

	async destroyBrowserView(id: string): Promise<void> {
		if (this.agentOwnedViews.has(id)) {
			await this.browserViews.get(id)?.setVisible(false);
			return;
		}
		const native = this.nativeViews.get(id);
		if (native) { await native.close(); this.nativeViews.deleteAndDispose(id); return; }
		this.browserViews.deleteAndDispose(id);
	}

	retainAgentBrowserView(id: string): void {
		this.agentOwnedViews.add(id);
	}

	async releaseAgentBrowserView(id: string): Promise<void> {
		this.agentOwnedViews.delete(id);
		await this.destroyBrowserView(id);
	}

	async layout(id: string, bounds: IBrowserViewBounds): Promise<void> {
		this._getBrowserView(id).layout(bounds);
	}

	async setVisible(id: string, visible: boolean): Promise<void> {
		await this._getBrowserView(id).setVisible(visible);
	}

	async bringToFront(id: string): Promise<void> {
		return this._getBrowserView(id).bringToFront();
	}

	async loadURL(id: string, url: string): Promise<void> {
		return this._getBrowserView(id).loadURL(url);
	}

	async showPasswords(id: string): Promise<void> {
		const view = this._getBrowserView(id);
		if (view instanceof NativeBrowserView) {
			const tab = await this.nativeRuntime.open('chrome://password-manager/passwords');
			await this.nativeRuntime.command(tab.id, 'activate');
			return;
		}
		await this.getSignIn().show(view.webContents, view.ownerWindow);
	}

	async createAgentBrowserView(id: string, sessionId: string): Promise<void> {
		await this.getOrCreateBrowserView(id, BrowserViewStorageScope.Ephemeral, undefined, sessionId);
		this.retainAgentBrowserView(id);
		// A newly constructed WebContents has no page for CDP to attach to yet.
		// Initialize it before the agent searches for its automation identity.
		try {
			await this.loadURL(id, 'about:blank');
		} catch (error) {
			await this.releaseAgentBrowserView(id);
			throw error;
		}
	}

	async presentAgentPointer(id: string, x: number, y: number, click: boolean): Promise<void> {
		await this._getBrowserView(id).presentAutomationPointer(x, y, click);
	}

	async getURL(id: string): Promise<string> {
		return this._getBrowserView(id).getURL();
	}

	async goBack(id: string): Promise<void> {
		return this._getBrowserView(id).goBack();
	}

	async goForward(id: string): Promise<void> {
		return this._getBrowserView(id).goForward();
	}

	async reload(id: string): Promise<void> {
		return this._getBrowserView(id).reload();
	}

	async toggleDevTools(id: string): Promise<void> {
		return this._getBrowserView(id).toggleDevTools();
	}

	async canGoBack(id: string): Promise<boolean> {
		return this._getBrowserView(id).canGoBack();
	}

	async canGoForward(id: string): Promise<boolean> {
		return this._getBrowserView(id).canGoForward();
	}

	async captureScreenshot(id: string, options?: IBrowserViewCaptureScreenshotOptions): Promise<VSBuffer> {
		return this._getBrowserView(id).captureScreenshot(options);
	}

	async dispatchKeyEvent(id: string, keyEvent: IBrowserViewKeyDownEvent): Promise<void> {
		return this._getBrowserView(id).dispatchKeyEvent(keyEvent);
	}

	async dispatchMouseEvent(id: string, mouseEvent: IBrowserViewMouseEvent): Promise<void> {
		return this._getBrowserView(id).dispatchMouseEvent(mouseEvent);
	}

	async moveMouse(id: string, x: number, y: number): Promise<void> {
		return this._getBrowserView(id).moveMouse(x, y);
	}

	async typeText(id: string, text: string): Promise<void> {
		return this._getBrowserView(id).typeText(text);
	}

	async executeJavaScript(id: string, code: string): Promise<unknown> {
		return this._getBrowserView(id).executeJavaScript(code);
	}

	async getDiagnostics(id: string, clear?: boolean): Promise<IBrowserViewDiagnostics> {
		return this._getBrowserView(id).getDiagnostics(clear);
	}

	async setFileInputFiles(id: string, selector: string, files: string[]): Promise<void> {
		return this._getBrowserView(id).setFileInputFiles(selector, files);
	}

	async handleJavaScriptDialog(id: string, accept: boolean, promptText?: string): Promise<void> {
		return this._getBrowserView(id).handleJavaScriptDialog(accept, promptText);
	}

	async setZoomFactor(id: string, zoomFactor: number): Promise<void> {
		return this._getBrowserView(id).setZoomFactor(zoomFactor);
	}

	async focus(id: string): Promise<void> {
		return this._getBrowserView(id).focus();
	}

	async findInPage(id: string, text: string, options?: IBrowserViewFindInPageOptions): Promise<void> {
		return this._getBrowserView(id).findInPage(text, options);
	}

	async stopFindInPage(id: string, keepSelection?: boolean): Promise<void> {
		return this._getBrowserView(id).stopFindInPage(keepSelection);
	}

	async getSelectedText(id: string): Promise<string> {
		return this._getBrowserView(id).getSelectedText();
	}

	async clearStorage(id: string): Promise<void> {
		return this._getBrowserView(id).clearStorage();
	}

	async clearGlobalStorage(): Promise<void> {
		const { session, resolvedScope } = this.getSession(BrowserViewStorageScope.Global);
		if (resolvedScope !== BrowserViewStorageScope.Global) {
			throw new Error('Failed to resolve global storage session');
		}
		await session.clearData();
	}

	async clearWorkspaceStorage(workspaceId: string): Promise<void> {
		const { session, resolvedScope } = this.getSession(BrowserViewStorageScope.Workspace, undefined, workspaceId);
		if (resolvedScope !== BrowserViewStorageScope.Workspace) {
			throw new Error('Failed to resolve workspace storage session');
		}
		await session.clearData();
	}
}
