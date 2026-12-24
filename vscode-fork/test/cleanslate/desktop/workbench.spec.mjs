import { test as base, expect, _electron } from '@playwright/test';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { finishProjectSetup } from './projectSetup.mjs';

/**
 * Reads one value from the running app's state database. The app may hold a
 * write transaction, so SQLite contention returns `undefined` for the caller's
 * poll to retry; malformed data and other database failures still throw.
 * A missing key returns `null`.
 */
function readStateValue(profile, key) {
	const database = new DatabaseSync(join(profile, 'User/globalStorage/state.vscdb'), { readOnly: true });
	try {
		database.exec('PRAGMA busy_timeout = 1000');
		const row = database.prepare('SELECT value FROM ItemTable WHERE key = ?').get(key);
		return row ? String(row.value) : null;
	} catch (error) {
		if (error.errcode === 5) { return undefined; } // SQLITE_BUSY
		throw error;
	} finally { database.close(); }
}

const browserFavicon = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#1ba89b"/><circle cx="16" cy="16" r="8" fill="white"/><!--${'x'.repeat(26_000)}--></svg>`;

function browserSessionFixture(url) {
	const ints = (...values) => { const buffer = Buffer.alloc(values.length * 4); values.forEach((value, index) => buffer.writeInt32LE(value, index * 4)); return buffer; };
	const string = (value, utf16 = false) => { const data = Buffer.from(value, utf16 ? 'utf16le' : 'utf8'); const padded = Buffer.alloc((data.length + 3) & ~3); data.copy(padded); return Buffer.concat([ints(utf16 ? value.length : data.length), padded]); };
	const command = (id, payload) => { const prefix = Buffer.alloc(3); prefix.writeUInt16LE(payload.length + 1); prefix[2] = id; return Buffer.concat([prefix, payload]); };
	const navigation = Buffer.concat([ints(10, 0), string(url), string('Imported session', true), string(''), ints(0)]);
	return Buffer.concat([Buffer.from('SNSS'), ints(3), command(0, ints(1, 10)), command(6, Buffer.concat([ints(navigation.length), navigation])), command(7, ints(10, 0))]);
}

const fork = fileURLToPath(new URL('../../../', import.meta.url));
const product = JSON.parse(await (await import('node:fs/promises')).readFile(join(fork, 'product.json'), 'utf8'));
const executablePath = process.env.CLEANSLATE_ELECTRON_PATH ?? join(fork, '.build/electron', process.platform === 'darwin'
	? `${product.nameLong}.app/Contents/MacOS/${product.nameShort}`
	: process.platform === 'win32' ? `${product.nameShort}.exe` : product.applicationName);

const test = base.extend({
	browserPins: [[], { option: true }],
	browserHistory: [[], { option: true }],
	browserBookmarks: [[], { option: true }],
	browserSetup: [false, { option: true }],
	openBrowserAtStartup: [false, { option: true }],
	additionalTerminalProject: [false, { option: true }],
	terminalShell: ['/bin/sh', { option: true }],
	app: async ({ browserPins, browserHistory, browserBookmarks, browserSetup, openBrowserAtStartup, additionalTerminalProject, terminalShell }, use, testInfo) => {
		const root = await mkdtemp(join(tmpdir(), 'cleanslate-qa-'));
		const importHome = join(root, 'browser-home');
		const importServer = browserSetup ? createServer((request, response) => {
			if (request.url === '/favicon.ico') { response.writeHead(200, { 'Content-Type': 'image/svg+xml' }); response.end(browserFavicon); return; }
			response.writeHead(200, { 'Content-Type': 'text/html' });
			response.end('<title>Imported guide</title><h1>Imported bookmark page</h1>');
		}) : undefined;
		if (importServer) { await new Promise(resolve => importServer.listen(0, '127.0.0.1', resolve)); }
		const importOrigin = importServer ? `http://127.0.0.1:${importServer.address().port}` : '';
		const bookmarkHTML = join(root, 'bookmarks.html');
		if (browserSetup) {
			await mkdir(importHome, { recursive: true });
		}
		const customProfile = join(root, 'custom-profile');
		await mkdir(customProfile);
		await writeFile(join(customProfile, 'Bookmarks'), JSON.stringify({ roots: { other: { type: 'folder', name: 'Custom folder', children: [{ type: 'url', name: 'Custom page', url: 'https://custom.example.test/' }] } } }));
		if (browserSetup && browserSetup !== 'empty') {
			for (const parts of [['Library', 'Application Support', 'Example Navigator', 'User Data'], ['.config', 'Example Navigator', 'User Data'], ['AppData', 'Local', 'Example Navigator', 'User Data']]) {
				const profile = join(importHome, ...parts);
				await mkdir(join(profile, 'Default', 'Sessions'), { recursive: true });
				await writeFile(join(profile, 'Default', 'Preferences'), '{}');
				await writeFile(join(profile, 'Default', 'Sessions', 'Session_100'), browserSessionFixture(`${importOrigin}/session`));
				const history = new DatabaseSync(join(profile, 'Default', 'History'));
				history.exec("CREATE TABLE urls (url TEXT, title TEXT, last_visit_time INTEGER, visit_count INTEGER)");
				history.prepare('INSERT INTO urls VALUES (?, ?, ?, ?)').run(`${importOrigin}/visited`, 'Previously visited page', 13300000000000000, 3);
				history.close();
				await writeFile(join(profile, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Research profile' } } } }));
				await writeFile(join(profile, 'Default/Bookmarks'), JSON.stringify({ roots: { bookmark_bar: { type: 'folder', name: 'Work', children: [
					{ type: 'url', name: 'Imported guide', url: `${importOrigin}/guide` }, { type: 'url', name: 'Unsupported', url: 'javascript:alert(1)' }
				] } } }));
				if (browserSetup === 'mixed') {
					await mkdir(join(profile, 'Personal', 'Sessions'), { recursive: true });
					await writeFile(join(profile, 'Personal', 'Preferences'), '{}');
				}
			}
			if (process.platform === 'darwin') {
				const bundle = join(importHome, 'Applications', 'Example Navigator.app', 'Contents');
				await mkdir(join(bundle, 'Resources'), { recursive: true });
				await writeFile(join(bundle, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
	<key>CFBundleName</key><string>Example Navigator</string>
	<key>CFBundleIdentifier</key><string>org.example.navigator</string>
	<key>CFBundleIconFile</key><string>Brand.png</string>
	<key>CFBundleURLTypes</key><array><dict>
		<key>CFBundleURLSchemes</key><array><string>http</string><string>https</string></array>
	</dict></array>
	<key>CFBundleDocumentTypes</key><array><dict>
		<key>CFBundleTypeRole</key><string>Viewer</string>
		<key>LSItemContentTypes</key><array><string>public.html</string></array>
	</dict></array>
</dict>
</plist>`);
				await writeFile(join(bundle, 'Resources', 'Brand.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5S8AAAAASUVORK5CYII=', 'base64'));
			}
			await writeFile(bookmarkHTML, `<DL><DT><H3>References</H3><DL><DT><A HREF="${importOrigin}/guide">Imported guide</A><DT><A HREF="${importOrigin}/reference">Imported reference</A></DL></DL>`);
		}
		await mkdir(join(root, 'profile/User'), { recursive: true });
		await mkdir(join(root, 'workspace'));
		await writeFile(join(root, 'workspace/qa.txt'), 'Existing editor functionality must keep working.\n');
		const otherProject = join(root, 'terminal-other-project', 'workspace');
		if (additionalTerminalProject) { await mkdir(otherProject, { recursive: true }); }
		await writeFile(join(root, 'profile/User/settings.json'), JSON.stringify({
			'workbench.startupEditor': 'none', 'workbench.colorTheme': 'Default Dark Modern',
			'update.mode': 'none', 'telemetry.telemetryLevel': 'off', 'security.workspace.trust.enabled': false,
			...(additionalTerminalProject ? {
				'terminal.integrated.profiles.linux': { 'Test shell': { path: terminalShell, env: { HOME: root } } },
				'terminal.integrated.profiles.osx': { 'Test shell': { path: terminalShell, env: { HOME: root } } },
				'terminal.integrated.defaultProfile.linux': 'Test shell',
				'terminal.integrated.defaultProfile.osx': 'Test shell',
			} : {}),
		}));
		if (!browserSetup || browserPins.length || browserHistory.length || browserBookmarks.length || additionalTerminalProject) {
			await mkdir(join(root, 'profile/User/globalStorage'), { recursive: true });
			const database = new DatabaseSync(join(root, 'profile/User/globalStorage/state.vscdb'));
			try {
				database.exec('CREATE TABLE ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)');
				database.prepare('INSERT INTO ItemTable VALUES (?, ?)').run('cleanSlate.browser.pinnedSites', JSON.stringify(browserPins));
				database.prepare('INSERT INTO ItemTable VALUES (?, ?)').run('cleanSlate.browser.history', JSON.stringify(browserHistory));
				database.prepare('INSERT INTO ItemTable VALUES (?, ?)').run('cleanSlate.browser.bookmarks', JSON.stringify(browserBookmarks));
				database.prepare('INSERT INTO ItemTable VALUES (?, ?)').run('__$__isNewStorageMarker', 'false');
				database.prepare('INSERT INTO ItemTable VALUES (?, ?)').run('__$__targetStorageMarker', JSON.stringify({ 'cleanSlate.browser.pinnedSites': 1, 'cleanSlate.browser.history': 1, 'cleanSlate.browser.bookmarks': 1 }));
				if (!browserSetup) {
					database.prepare('INSERT INTO ItemTable VALUES (?, ?)').run('cleanSlate.browser.setupOffered', 'true');
				}
				if (additionalTerminalProject) {
					database.prepare('INSERT INTO ItemTable VALUES (?, ?)').run('history.recentlyOpenedPathsList', JSON.stringify({
						entries: [{ folderUri: pathToFileURL(otherProject).href, label: 'workspace' }]
					}));
				}
			} finally { database.close(); }
		}
		const app = await _electron.launch({
			executablePath, args: [fork, join(root, 'workspace'), `--user-data-dir=${join(root, 'profile')}`, `--extensions-dir=${join(root, 'extensions')}`,
				'--disable-extensions', '--skip-welcome', '--skip-release-notes', '--disable-workspace-trust', '--no-sandbox', '--password-store=basic',
				...(openBrowserAtStartup ? ['--open-url', '--', `${importOrigin}/startup?windowId=_blank&continueOn=keep`] : [])],
			env: { ...process.env, ...(browserSetup ? { XDG_CONFIG_HOME: join(importHome, '.config'), LOCALAPPDATA: join(importHome, 'AppData/Local'), APPDATA: join(importHome, 'AppData/Roaming') } : {}), CLEANSLATE_HOME: join(root, 'cleanslate-home'), ELECTRON_RUN_AS_NODE: '', NODE_OPTIONS: '', VSCODE_DEV: '1', VSCODE_CLI: '1', NODE_ENV: 'development' },
			timeout: 60_000,
		});
		// Wait for the main process bootstrap to settle before evaluating fixtures.
		const window = await app.firstWindow();
		await expect(window.locator('.monaco-workbench')).toBeVisible({ timeout: 60_000 });
		if (browserSetup) {
			await app.evaluate(({ app, dialog }, setup) => {
				app.setPath('home', setup.home);
				globalThis.browserImportFixtureOrigin = setup.origin;
				globalThis.cancelBrowserImport = false;
				dialog.showOpenDialog = async (...args) => ({ canceled: globalThis.cancelBrowserImport, filePaths: globalThis.cancelBrowserImport ? [] : [args.at(-1).properties?.includes('openDirectory') ? setup.folder : setup.file] });
				if (process.platform === 'darwin') {
					globalThis.defaultBrowserSchemes = [];
					app.isDefaultProtocolClient = scheme => globalThis.defaultBrowserSchemes.includes(scheme);
					app.setAsDefaultProtocolClient = scheme => { globalThis.defaultBrowserSchemes.push(scheme); return true; };
				}
			}, { home: importHome, origin: importOrigin, file: bookmarkHTML, folder: customProfile });
		}
		let logs = '';
		for (const stream of [app.process().stdout, app.process().stderr]) { stream?.on('data', chunk => { logs = (logs + chunk.toString()).slice(-1_000_000); }); }
		app.on('window', page => {
			page.on('pageerror', error => { logs += `\nRenderer error: ${error.stack}`; });
		});
		await app.context().tracing.start({ screenshots: true, snapshots: true });
		try { await use(app); }
		finally {
			for (const [index, window] of app.windows().entries()) {
				if (!window.isClosed()) { await testInfo.attach(`desktop-${index}`, { body: await window.screenshot(), contentType: 'image/png' }).catch(() => {}); }
			}
			const trace = testInfo.outputPath('trace.zip');
			try {
				await app.context().tracing.stop({ path: trace });
				await testInfo.attach('trace', { path: trace, contentType: 'application/zip' });
			} finally {
				await writeFile(testInfo.outputPath('app.log'), logs);
				await testInfo.attach('app-log', { path: testInfo.outputPath('app.log'), contentType: 'text/plain' });
				await app.close();
				if (importServer) { importServer.closeAllConnections(); await new Promise(resolve => importServer.close(resolve)); }
				await rm(root, { recursive: true, force: true });
			}
		}
	},
	page: async ({ app, openBrowserAtStartup }, use) => {
		const page = await app.firstWindow();
		await expect(page.locator('.monaco-workbench')).toBeVisible({ timeout: 60_000 });
		// --open-url launches a browser window without an active project.
		if (!openBrowserAtStartup) { await finishProjectSetup(page); }
		await app.evaluate(({ BrowserWindow, app }) => {
			app.focus({ steal: true });
			BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('workbench'))?.focus();
		});
		await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some(window => window.webContents.getURL().includes('workbench') && window.isFocused()))).toBe(true);
		await use(page);
	},
});

async function command(page, title) {
	await page.keyboard.press('F1');
	const input = page.locator('.quick-input-widget input');
	await expect(input).toBeVisible();
	await input.fill(`>${title}`);
	await expect(page.locator('.quick-input-list .monaco-list-row').first()).toContainText(title);
	await input.press('Enter');
	await expect(input).toBeHidden();
}

async function openManager(page) {
	const manager = page.locator('.cleanSlate-agent-manager-surface');
	if (!await manager.isVisible()) { await command(page, 'Open Agent Manager'); }
	await expect(manager).toBeVisible();
	await expect(manager.locator('textarea.cleanSlate-chat-input').first()).toBeVisible();
	return manager;
}

async function useCustomProvider(page, manager, model, port) {
	await manager.getByRole('button', { name: 'Settings', exact: true }).click();
	await page.locator('.cleanSlate-settings-nav-item[data-section="models"]').click();
	await page.locator('.cleanSlate-settings-row').filter({ hasText: /^Provider/ }).locator('.cleanSlate-select').click();
	await page.locator('.cleanSlate-select-option').filter({ hasText: 'Custom API' }).click();
	const saveSetting = (input, value) => input.evaluate(async (element, setting) => {
		element.value = setting;
		await element.onchange(new Event('change'));
	}, value);
	await saveSetting(page.getByPlaceholder('model-name', { exact: true }), model);
	await saveSetting(page.getByPlaceholder('http://localhost:11434/v1', { exact: true }), `http://127.0.0.1:${port}/v1`);
	await page.locator('.cleanSlate-settings-nav-item[data-section="apiKeys"]').click();
	await saveSetting(page.getByPlaceholder('Optional API key', { exact: true }), 'qa-fake-key');
	await page.locator('.cleanSlate-settings-nav-item[data-section="models"]').click();
	await expect(page.getByPlaceholder('model-name', { exact: true })).toHaveValue(model);
	await page.getByRole('button', { name: 'Back to app', exact: true }).click();
}

/** Turns the fixture's project folder into a Git repository with one commit. */
async function initRepository(app) {
	const root = dirname(await app.evaluate(({ app }) => app.getPath('userData')));
	const workspace = join(root, 'workspace');
	const run = promisify(execFile);
	const git = async (cwd, ...args) => (await run('git', ['-C', cwd, ...args], { env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1' } })).stdout.trim();
	await git(workspace, 'init', '--template=', '-b', 'main');
	await git(workspace, 'config', 'user.name', 'Fixture');
	await git(workspace, 'config', 'user.email', 'fixture@example.test');
	await git(workspace, 'config', 'commit.gpgsign', 'false');
	await git(workspace, 'add', '.');
	await git(workspace, 'commit', '-m', 'Initial commit');
	return { workspace, git };
}

async function sendTerminalInput(page, pane, text) {
	const input = pane.locator('textarea.xterm-helper-textarea');
	await expect(input).toBeAttached();
	await input.focus();
	await expect(input).toBeFocused();
	await page.keyboard.insertText(text);
	await page.keyboard.press('Enter');
}

test.describe('project terminals', () => {
	test.use({ additionalTerminalProject: true });

	test('terminal sidebar distinguishes same-named projects and preserves their live shells and splits', async ({ page, app }) => {
		test.skip(process.platform === 'win32', 'This fixture sends commands to a POSIX shell.');
		await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setSize(1440, 900); });
		const manager = await openManager(page);
		await expect(manager.locator('.cleanSlate-agent-manager-startup-loading')).toBeHidden();
		const root = dirname(await app.evaluate(({ app }) => app.getPath('userData')));
		const workspace = join(root, 'workspace');
		const otherProject = join(root, 'terminal-other-project', 'workspace');
		const readMarker = path => readFile(path, 'utf8').catch(() => '');
		const sidebar = manager.locator('.cleanSlate-agent-manager-nav');
		const projectRow = label => page.locator('button.cleanSlate-agent-manager-project').filter({ hasText: label });
		const launcher = manager.getByRole('button', { name: 'Open project terminals', exact: true });
		const composer = manager.locator('textarea.cleanSlate-chat-input').first();
		const send = (pane, text) => sendTerminalInput(page, pane, text);

		await expect(sidebar.getByRole('button', { name: 'Terminals', exact: true })).toHaveCount(0);
		await composer.fill('Draft from the original project');
		await launcher.click();
		const originalProject = sidebar.locator('.cleanSlate-agent-manager-project-group')
			.filter({ has: projectRow(`workspace (${basename(root)})`) });
		const otherProjectRow = sidebar.locator('button.cleanSlate-agent-manager-project').filter({ hasText: 'workspace (terminal-other-project)' });
		await expect(originalProject).toHaveCount(1);
		await expect(otherProjectRow).toHaveCount(1);
		const view = manager.getByRole('region', { name: 'Project terminals' });
		const toolbar = manager.locator('.cleanSlate-agent-manager-header.in-window-titlebar .cleanSlate-workspace-terminal-toolbar');
		const picker = toolbar.getByRole('button', { name: 'Switch project from workspace', exact: true });
		const tabs = toolbar.getByRole('tablist', { name: 'Terminal tabs' });
		const panes = view.locator('.cleanSlate-workspace-terminal-pane');
		const firstTab = tabs.locator('[data-session-id="1"]').getByRole('tab');
		const originalTab = originalProject.locator('button[data-terminal-tab-id="1"]');
		await expect(firstTab).toHaveAccessibleName('Terminal 1');
		await expect(firstTab).toHaveAttribute('aria-selected', 'true');
		await expect(picker).toBeVisible();
		await expect(launcher).toBeHidden();
		await expect(panes).toHaveCount(1);
		await expect(panes.first().locator('.cleanSlate-workspace-terminal-pane-header')).toBeVisible();
		await expect(panes.first().locator('.cleanSlate-workspace-terminal-pane-directory')).toContainText('/workspace');
		await expect(panes.first().getByRole('button', { name: 'Maximize pane' })).toHaveCount(0);
		await send(panes.first(), 'printf "\\033]0;✳ Review test fixtures\\007"');
		await expect(firstTab).toHaveAccessibleName('Review test fixtures');
		await expect(originalTab).toHaveAccessibleName('Review test fixtures');
		await expect(originalTab).toHaveAttribute('aria-description', 'Claude Code');
		await expect(firstTab.locator('.cleanSlate-terminal-mark')).toHaveAttribute('data-terminal-agent', 'claude');
		await expect(panes.first().locator('.cleanSlate-terminal-mark')).toHaveAttribute('data-terminal-agent', 'claude');
		await panes.first().getByRole('button', { name: 'Split right', exact: true }).click();
		await expect(panes).toHaveCount(2);
		const width = () => panes.first().evaluate(element => element.clientWidth);
		const initialWidth = await width();
		const sash = await view.locator('.monaco-sash.vertical').first().boundingBox();
		if (!sash) { throw new Error('The terminal split has no resize handle'); }
		await page.mouse.move(sash.x + sash.width / 2, sash.y + sash.height / 2);
		await page.mouse.down();
		await page.mouse.move(sash.x + sash.width / 2 + 90, sash.y + sash.height / 2, { steps: 8 });
		await page.mouse.up();
		await expect.poll(width).toBeGreaterThan(initialWidth + 50);
		const resizedWidth = await width();

		await panes.nth(1).getByRole('button', { name: 'Split down', exact: true }).click();
		await expect(panes).toHaveCount(3);
		await expect(panes.first().locator('.cleanSlate-workspace-terminal-pane-header')).toBeVisible();
		const upper = await panes.nth(1).boundingBox();
		const lower = await panes.nth(2).boundingBox();
		expect(upper?.x).toBe(lower?.x);
		expect(lower?.y).toBeGreaterThan(upper?.y);
		await send(panes.nth(1), 'printf "\\033]0;Codex: Update documentation\\007"');
		await expect(firstTab).toHaveAccessibleName('Update documentation');
		await expect(originalTab).toHaveAttribute('aria-description', 'Codex');
		await expect(firstTab.locator('.cleanSlate-terminal-mark')).toHaveAttribute('data-terminal-agent', 'codex');
		await panes.nth(1).getByRole('button', { name: 'Maximize pane' }).click();
		const visiblePanes = view.locator('.cleanSlate-workspace-terminal-pane:visible');
		await expect(visiblePanes).toHaveCount(1);
		await visiblePanes.getByRole('button', { name: 'Restore pane' }).click();
		await expect(visiblePanes).toHaveCount(3);
		await expect.poll(width).toBe(resizedWidth);

		await send(panes.first(), 'printf "%s" "$$" > .terminal-pid');
		await expect.poll(() => readMarker(join(workspace, '.terminal-pid'))).toMatch(/^\d+$/);
		const pid = await readMarker(join(workspace, '.terminal-pid'));
		await send(panes.first(), '(until test -f .terminal-continue; do sleep 0.2; done; printf alive > .terminal-background) &');
		await toolbar.getByRole('button', { name: 'New terminal tab', exact: true }).click();
		await expect(tabs.getByRole('tab', { name: 'Terminal 2', exact: true })).toHaveAttribute('aria-selected', 'true');
		await expect(originalProject.getByRole('button', { name: 'Terminal 2', exact: true })).toHaveAttribute('aria-current', 'true');
		await expect(panes).toHaveCount(1);

		await picker.click();
		const projects = manager.getByRole('dialog', { name: 'Switch project' });
		await projects.getByRole('button', { name: /workspace \(terminal-other-project\)/ }).click();
		await finishProjectSetup(page);
		const otherProjectGroup = sidebar.locator('.cleanSlate-agent-manager-project-group')
			.filter({ has: projectRow('workspace (terminal-other-project)') });
		await expect(otherProjectGroup.getByRole('button', { name: 'Terminal 1', exact: true })).toHaveAttribute('aria-current', 'true');
		await expect(tabs.getByRole('tab')).toHaveCount(1);
		await send(panes.first(), 'printf other > .terminal-project');
		await expect.poll(() => readMarker(join(otherProject, '.terminal-project'))).toBe('other');
		await writeFile(join(workspace, '.terminal-continue'), '');
		await expect.poll(() => readMarker(join(workspace, '.terminal-background'))).toBe('alive');

		await originalTab.click();
		await expect(originalTab).toHaveAttribute('aria-current', 'true');
		await expect(firstTab).toHaveAttribute('aria-selected', 'true');
		await expect(panes).toHaveCount(3);
		await expect.poll(width).toBe(resizedWidth);
		await send(panes.first(), 'printf "%s" "$$" > .terminal-returned-pid');
		await expect.poll(() => readMarker(join(workspace, '.terminal-returned-pid'))).toBe(pid);
		await toolbar.getByRole('button', { name: 'Back to chats', exact: true }).click();
		await expect(composer).toHaveValue('Draft from the original project');
		await launcher.click();
		await expect(panes).toHaveCount(3);
		await expect.poll(width).toBe(resizedWidth);

		const addedProject = join(root, 'added-terminal-project');
		await mkdir(addedProject);
		await app.evaluate(({ dialog }, folder) => {
			dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
		}, addedProject);
		await sidebar.getByRole('button', { name: 'Add project', exact: true }).click();
		await finishProjectSetup(page);
		const addedProjectRow = sidebar.locator('button.cleanSlate-agent-manager-project').filter({ hasText: 'added-terminal-project' });
		await expect(addedProjectRow).toHaveClass(/\bactive\b/);
		await send(panes.first(), 'printf added > .terminal-project');
		await expect.poll(() => readMarker(join(addedProject, '.terminal-project'))).toBe('added');
		await originalTab.click();
		await expect(panes).toHaveCount(3);
		await panes.nth(2).getByRole('button', { name: 'Close pane' }).click();
		await expect(panes).toHaveCount(2);
		await send(panes.first(), 'printf "%s" "$$" > .terminal-surviving-pid');
		await expect.poll(() => readMarker(join(workspace, '.terminal-surviving-pid'))).toBe(pid);
	});

	test.describe('session titles and repository context', () => {
		test.use({ terminalShell: '/bin/bash' });

		test('keeps the agent in the pane header and updates its tab title and Git context live', async ({ page, app }, testInfo) => {
			test.skip(process.platform === 'win32', 'This fixture uses Bash and POSIX shell integration.');
			const root = dirname(await app.evaluate(({ app }) => app.getPath('userData')));
			const workspace = join(root, 'workspace');
			const linked = join(root, 'linked checkout');
			const run = promisify(execFile);
			const git = (...args) => run('git', ['-C', workspace, ...args], {
				env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1' }
			});
			await git('init', '--template=', '-b', 'qa/base');
			await git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '--allow-empty', '-m', 'Initial commit');
			await git('worktree', 'add', '-b', 'qa/linked', linked);
			await writeFile(join(linked, 'claude'), [
				'#!/bin/sh',
				'printf "\\033]0;2.1.0\\007"',
				'while IFS= read -r name; do',
				'  [ "$name" = exit ] && break',
				'  printf "\\033]0;%s\\007" "$name"',
				'done', ''
			].join('\n'), { mode: 0o755 });

			const manager = await openManager(page);
			const titlebar = manager.locator('.cleanSlate-agent-manager-integrated-titlebar-main, .cleanSlate-agent-manager-header').first();
			const titlebarBackground = await titlebar.evaluate(element => getComputedStyle(element).backgroundColor);
			await manager.getByRole('button', { name: 'Open project terminals', exact: true }).click();
			const tab = manager.getByRole('tablist', { name: 'Terminal tabs' }).getByRole('tab');
			const pane = manager.locator('.cleanSlate-workspace-terminal-pane');
			const title = pane.locator('.cleanSlate-workspace-terminal-pane-title');
			const directory = pane.locator('.cleanSlate-workspace-terminal-pane-directory');
			const branch = pane.locator('.cleanSlate-workspace-terminal-pane-branch');
			const send = text => sendTerminalInput(page, pane, text);
			await expect(title).toHaveText('Shell');
			await expect(branch).toHaveText('qa/base');
			await expect(titlebar).toHaveCSS('background-color', titlebarBackground);
			await git('switch', '-c', 'qa/review');
			await expect(branch).toHaveText('qa/review');
			await send('cd "../linked checkout"');
			await expect(directory).toContainText('/linked checkout');
			await expect(branch).toHaveText('qa/linked');

			await send('./claude');
			await expect(tab).toHaveAccessibleName('Claude Code');
			const sessionTitle = 'Review release packaging across every supported platform before the next build';
			await send(sessionTitle);
			await expect(tab).toHaveText(sessionTitle);
			await expect(tab).toHaveAttribute('title', sessionTitle);
			await expect(tab).toHaveAccessibleName(sessionTitle);
			await expect(tab).toHaveAccessibleDescription('Claude Code');
			await expect(title).toHaveText('Claude Code');
			await expect(branch).toHaveText('qa/linked');
			const tabBounds = await tab.boundingBox();
			const plusBounds = await manager.getByRole('button', { name: 'New terminal tab', exact: true }).boundingBox();
			if (!tabBounds || !plusBounds) { throw new Error('The tab and new tab button must be visible.'); }
			const gap = plusBounds.x - (tabBounds.x + tabBounds.width);
			expect(gap).toBeGreaterThanOrEqual(0);
			expect(gap).toBeLessThan(36);
			const label = tab.locator('.cleanSlate-agent-manager-thread-label');
			expect(await label.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true);
			await testInfo.attach('terminal session title', { body: await page.screenshot(), contentType: 'image/png' });

			await send('Confirm package manifest');
			await expect(tab).toHaveAccessibleName('Confirm package manifest');
			await expect(title).toHaveText('Claude Code');
			await send('exit');
			await expect(tab).toHaveAccessibleName('Terminal 1');
			await expect(title).toHaveText('Shell');
			await send('cd ..');
			await expect(directory).not.toContainText('/linked checkout');
			await expect(branch).toBeHidden();
		});
	});
});

test('first launch, settings navigation and returning to the chat retain the composer', async ({ page }) => {
	const manager = await openManager(page);
	const input = manager.locator('textarea.cleanSlate-chat-input').first();
	await input.fill('Draft that must survive settings');
	await manager.getByRole('button', { name: 'Settings', exact: true }).click();
	for (const name of ['General', 'Models', 'API Keys', 'Verification', 'Indexing & Docs']) {
		await page.locator('.cleanSlate-settings-nav-item').filter({ hasText: name }).click();
		await expect(page.locator('.cleanSlate-settings-page-section-title')).toHaveText(name);
	}
	await page.locator('.cleanSlate-settings-back, .cleanSlate-settings-panel-close').first().click();
	await expect(input).toBeVisible();
	await expect(input).toHaveValue('Draft that must survive settings');
});

test('macOS sidebar exposes native material through theme changes and keeps the canvas opaque', async ({ page, app }) => {
	test.skip(process.platform !== 'darwin', 'Native sidebar material is macOS-specific.');
	const manager = await openManager(page);
	await expect(manager.locator('.cleanSlate-agent-manager-startup-loading')).toBeHidden();
	const nativeBackground = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
		.find(window => window.webContents.getURL().includes('workbench'))?.getBackgroundColor());
	const layerAlphas = () => page.evaluate(() => {
		const canvas = document.createElement('canvas');
		canvas.width = canvas.height = 1;
		const context = canvas.getContext('2d');
		return Object.fromEntries(Object.entries({
			body: 'body', workbench: '.monaco-workbench', surface: '.cleanSlate-agent-manager-surface',
			sidebar: '.cleanSlate-agent-manager-nav', canvas: '.cleanSlate-agent-manager-main',
		}).map(([name, selector]) => {
			context.clearRect(0, 0, 1, 1);
			context.fillStyle = getComputedStyle(document.querySelector(selector)).backgroundColor;
			context.fillRect(0, 0, 1, 1);
			return [name, context.getImageData(0, 0, 1, 1).data[3]];
		}));
	});
	const expectNativeSidebar = async () => {
		// Electron omits alpha here; renderer layers below verify their transparency.
		await expect.poll(nativeBackground).toBe('#000000');
		await expect.poll(layerAlphas).toEqual({ body: 0, workbench: 0, surface: 0, sidebar: 51, canvas: 255 });
	};
	await expectNativeSidebar();
	const settingsPath = join(await app.evaluate(({ app }) => app.getPath('userData')), 'User/settings.json');
	const settings = JSON.parse(await (await import('node:fs/promises')).readFile(settingsPath, 'utf8'));
	await writeFile(settingsPath, JSON.stringify({ ...settings, 'workbench.colorTheme': 'Default Light Modern' }));
	await expect(page.locator('.monaco-workbench')).toHaveClass(/(?:^|\s)vs(?:\s|$)/);
	await expectNativeSidebar();
	await page.reload();
	await openManager(page);
	await expect(manager.locator('.cleanSlate-agent-manager-startup-loading')).toBeHidden();
	await expectNativeSidebar();
});

test('native workbench and Agent Manager surfaces follow light, dark and high contrast themes', async ({ page, app }) => {
	test.skip(process.platform === 'darwin', 'macOS keeps native sidebar material, covered above.');
	const settingsPath = join(await app.evaluate(({ app }) => app.getPath('userData')), 'User/settings.json');
	const settings = JSON.parse(await (await import('node:fs/promises')).readFile(settingsPath, 'utf8'));
	const token = id => page.locator('.monaco-workbench').evaluate((element, id) => {
		const probe = element.appendChild(document.createElement('span'));
		probe.style.color = `var(--vscode-${id.replaceAll('.', '-')})`;
		const color = getComputedStyle(probe).color;
		probe.remove();
		return color;
	}, id);
	// The kind class alone cannot show the new theme applied (the starting theme
	// is dark too), so wait for each theme's own side bar color before comparing.
	for (const [name, kind, sidebar] of [
		['Default Dark Modern', 'vs-dark', 'rgb(24, 24, 24)'], ['Default Light Modern', 'vs', 'rgb(248, 248, 248)'],
		['Default High Contrast', 'hc-black', 'rgb(0, 0, 0)'], ['Default High Contrast Light', 'hc-light', 'rgb(255, 255, 255)'],
	]) {
		await writeFile(settingsPath, JSON.stringify({ ...settings, 'workbench.colorTheme': name }));
		await expect(page.locator('.monaco-workbench')).toHaveClass(new RegExp(`(?:^|\\s)${kind}(?:\\s|$)`));
		await expect.poll(() => token('sideBar.background')).toBe(sidebar);
		const manager = await openManager(page);
		await expect(manager.locator('.cleanSlate-agent-manager-startup-loading')).toBeHidden();
		await expect(manager.locator('.cleanSlate-agent-manager-nav')).toHaveCSS('background-color', await token('sideBar.background'));
		await expect(manager.locator('.cleanSlate-agent-manager-main')).toHaveCSS('background-color', await token('editor.background'));
		await page.locator('.cleanSlate-agent-manager-exit').click();
		await expect(manager).toBeHidden();
		await expect(page.locator('.part.sidebar')).toHaveCSS('background-color', await token('sideBar.background'));
		await expect(page.locator('.part.activitybar')).toHaveCSS('background-color', await token('activityBar.background'));
	}
});

test('Agent Manager can return to the editor, open a file, and come back', async ({ page }, testInfo) => {
	const manager = await openManager(page);
	const sidebarColor = await manager.locator('.cleanSlate-agent-manager-nav').evaluate(element => getComputedStyle(element).backgroundColor);
	await page.locator('.cleanSlate-agent-manager-exit').click();
	await expect(manager).toBeHidden();
	await expect(page.locator('.part.sidebar')).toHaveCSS('background-color', sidebarColor);
	await page.getByRole('treeitem', { name: 'qa.txt', exact: true }).dblclick();
	await expect(page.locator('.monaco-editor').filter({ has: page.locator('.view-lines') }).first()).toBeVisible();
	await testInfo.attach('ide-shared-sidebar', { body: await page.screenshot(), contentType: 'image/png' });
	await openManager(page);
	await expect(manager.locator('.cleanSlate-agent-manager-new-chat')).toBeVisible();
});

test('New thread reuses the project draft and retains its workspace pane', async ({ page, app }) => {
	await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setSize(1440, 900); });
	const manager = await openManager(page);
	await expect(manager.locator('.cleanSlate-agent-manager-startup-loading')).toBeHidden();
	const tabs = manager.getByRole('tablist', { name: 'Threads', exact: true });
	const threads = tabs.getByRole('tab');
	const newThread = manager.getByRole('button', { name: 'New thread', exact: true });
	const input = manager.locator('textarea.cleanSlate-chat-input').first();
	const sidebarThreads = manager.locator('button.cleanSlate-agent-manager-session');
	await expect(threads).toHaveCount(1);
	await expect(sidebarThreads).toHaveCount(0);
	await input.fill('Project draft');
	await manager.getByRole('button', { name: 'Toggle workspace pane', exact: true }).click();
	await newThread.click();
	await expect(threads).toHaveCount(1);
	await expect(threads).toHaveAttribute('aria-selected', 'true');
	await expect(input).toHaveValue('Project draft');
	await expect(input).toBeFocused();
	await expect(manager.locator('.cleanSlate-agent-manager-right-pane')).toBeVisible();
	await expect(sidebarThreads).toHaveCount(0);
	await tabs.locator('.cleanSlate-agent-manager-thread-tab').hover();
	await tabs.locator('.cleanSlate-agent-manager-thread-close').click();
	await expect(threads).toHaveCount(1);
	await expect(input).toHaveValue('');
	await manager.getByRole('button', { name: 'Hide history', exact: true }).click();
	await expect(tabs).toBeVisible();
	await newThread.click();
	await expect(threads).toHaveCount(1);
	await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setSize(800, 720); });
	await expect(newThread).toBeInViewport();
	await expect(threads).toBeInViewport();
});

test('browser tab strip reveals on hover with the left panel closed while its address bar stays visible', async ({ app }, testInfo) => {
	const page = await app.firstWindow();
	await expect(page.locator('.monaco-workbench')).toBeVisible({ timeout: 60_000 });
	await app.evaluate(({ app, BrowserWindow }) => { app.focus({ steal: true }); BrowserWindow.getAllWindows()[0].focus(); });
	const trust = page.getByRole('button', { name: 'Trust Folder & Continue', exact: true });
	if (await trust.waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false)) {
		await trust.click();
		const indexing = page.getByRole('button', { name: 'Not now', exact: true });
		if (await indexing.waitFor({ state: 'visible', timeout: 2000 }).then(() => true, () => false)) { await indexing.click(); }
	}
	const server = createServer((_request, response) => {
		response.writeHead(200, { 'Content-Type': 'text/html' });
		response.end('<title>Hover controls page</title><style>html,body{margin:0;min-height:100%;background:#000;color:white}</style><h1>Browser page</h1><input autofocus>');
	});
	await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
	const origin = `http://127.0.0.1:${server.address().port}`;
	try {
		const manager = await openManager(page);
		await expect(manager.locator('.cleanSlate-agent-manager-startup-loading')).toBeHidden();
		await app.evaluate(({ BrowserWindow }) => {
			const window = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('workbench'));
			window.setSize(1280, 800);
			globalThis.browserChromeWindowButtons = [];
			if (process.platform === 'darwin') {
				const setVisible = window.setWindowButtonVisibility.bind(window);
				window.setWindowButtonVisibility = visible => { globalThis.browserChromeWindowButtons.push(visible); setVisible(visible); };
			}
		});
		const buttonsVisible = () => app.evaluate(() => globalThis.browserChromeWindowButtons.at(-1));
		const viewport = manager.locator('.cleanSlate-workspace-browser-viewport');
		const nativeBounds = () => app.evaluate(({ BrowserWindow }, origin) => BrowserWindow.getAllWindows()
			.flatMap(window => window.contentView.children).find(view => view.webContents?.getURL().startsWith(origin))?.getBounds(), origin);
		const pageBackground = () => app.evaluate(({ webContents }, origin) => webContents.getAllWebContents()
			.find(contents => contents.getURL().startsWith(origin))?.executeJavaScript('getComputedStyle(document.body).backgroundColor'), origin);
		const browser = manager.locator('.cleanSlate-workspace-browser');
		const browserChrome = () => browser.evaluate(element => ({
			background: getComputedStyle(element).backgroundColor,
			windowBackground: getComputedStyle(element.closest('.cleanSlate-agent-manager-surface')).backgroundColor,
			text: getComputedStyle(element.querySelector('.cleanSlate-workspace-browser-address input')).color,
		}));
		await manager.getByRole('button', { name: 'New browser tab', exact: true }).click();
		const search = manager.getByRole('combobox', { name: 'Search the web or enter a URL', exact: true });
		await expect(search).toBeVisible();
		const themeChrome = await browserChrome();
		await search.fill(origin);
		await search.press('Enter');
		await expect(manager.getByRole('tab', { name: 'Hover controls page', exact: true })).toBeVisible();
		const expanded = await viewport.boundingBox();
		await manager.getByRole('button', { name: 'Hide history', exact: true }).click();
		await page.mouse.move(900, 500);
		await expect(manager).toHaveClass(/browser-chrome-hidden/);
		await expect.poll(async () => (await viewport.boundingBox()).height - expanded.height).toBe(28);
		await expect.poll(async () => (await nativeBounds())?.y).toBe(Math.round((await viewport.boundingBox()).y));
		const address = manager.getByRole('textbox', { name: 'Search or enter address', exact: true });
		await expect(address).toBeVisible();
		if (process.platform === 'darwin') { await expect.poll(buttonsVisible).toBe(false); }
		await expect.poll(pageBackground).toBe('rgb(0, 0, 0)');
		await expect.poll(browserChrome).toEqual(themeChrome);
		await page.bringToFront();
		await page.screenshot({ path: testInfo.outputPath('browser-compact.png') });
		await app.evaluate(async ({ webContents }, origin) => {
			const contents = webContents.getAllWebContents().find(contents => contents.getURL().startsWith(origin));
			await contents.executeJavaScript('document.documentElement.style.backgroundColor = "#fff"; document.body.style.backgroundColor = "#fff";');
		}, origin);
		await expect.poll(pageBackground).toBe('rgb(255, 255, 255)');
		await expect.poll(browserChrome).toEqual(themeChrome);
		await testInfo.attach('browser-controls-hidden', { body: await page.screenshot(), contentType: 'image/png' });
		await expect(manager.getByRole('button', { name: 'Show tabs', exact: true })).toHaveCount(0);
		await page.mouse.move(600, 2);
		await expect(manager).not.toHaveClass(/browser-chrome-hidden/);
		if (process.platform === 'darwin') { await expect.poll(buttonsVisible).toBe(true); }
		await expect(address).toBeVisible();
		await expect.poll(browserChrome).toEqual(themeChrome);
		await page.bringToFront();
		await page.screenshot({ path: testInfo.outputPath('browser-titlebar.png'), clip: { x: 0, y: 0, width: 1200, height: 90 } });
		await address.click();
		await page.mouse.move(900, 500);
		await expect(address).toBeFocused();
		await expect(manager).toHaveClass(/browser-chrome-hidden/);
		await page.mouse.move(600, 2);
		await manager.getByRole('button', { name: 'Show history', exact: true }).click();
		await page.mouse.move(900, 500);
		await expect(manager).not.toHaveClass(/browser-chrome-hidden/);
		await expect(address).toBeVisible();
		await expect.poll(browserChrome).toEqual(themeChrome);
		await manager.getByRole('tab', { name: 'New thread', exact: true }).click();
		await manager.getByRole('button', { name: 'Hide history', exact: true }).click();
		await page.mouse.move(900, 500);
		await expect(manager).not.toHaveClass(/browser-chrome-hidden/);
		await expect(manager.getByRole('tab', { name: 'New thread', exact: true })).toBeVisible();
	} finally {
		server.closeAllConnections();
		await new Promise(resolve => server.close(resolve));
	}
});

test('browser tabs navigate native pages and preserve the thread and other browser tabs', async ({ page, app }, testInfo) => {
	let releaseFavicon;
	const faviconReady = new Promise(resolve => { releaseFavicon = resolve; });
	const server = createServer((request, response) => {
		if (request.url === '/icons/page.svg') {
			void faviconReady.then(() => { response.writeHead(200, { 'Content-Type': 'image/svg+xml' }); response.end(browserFavicon); });
			return;
		}
		if (request.url === '/favicon.ico') { response.writeHead(404); response.end(); return; }
		const name = request.url === '/two' ? 'Second browser page' : 'First browser page';
		response.writeHead(200, { 'Content-Type': 'text/html' });
		response.end(`<title>${name}</title><link rel="icon" href="/icons/page.svg" type="image/svg+xml"><h1>${name}</h1><input id="draft"><a href="/two">Next page</a>`);
	});
	await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
	const origin = `http://127.0.0.1:${server.address().port}`;
	const nativePages = () => app.evaluate(({ BrowserWindow, webContents }, origin) => {
		const views = BrowserWindow.getAllWindows().flatMap(window => window.contentView.children);
		return webContents.getAllWebContents().filter(contents => contents.getURL().startsWith(origin)).map(contents => {
			const view = views.find(view => view.webContents?.id === contents.id);
			return { id: contents.id, title: contents.getTitle(), url: contents.getURL(), visible: view?.getVisible(), bounds: view?.getBounds() };
		});
	}, origin);
	try {
		await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setSize(1440, 900); });
		const manager = await openManager(page);
		await expect(manager.locator('.cleanSlate-agent-manager-startup-loading')).toBeHidden();
		const sidebarColor = await manager.locator('.cleanSlate-agent-manager-nav').evaluate(element => getComputedStyle(element).backgroundColor);
		const input = manager.locator('textarea.cleanSlate-chat-input').first();
		await input.fill('Thread draft alongside browser tabs');
		const tabs = manager.getByRole('tablist', { name: 'Threads', exact: true });
		const browserTabs = manager.getByRole('tablist', { name: 'Browser tabs', exact: true });
		const nav = manager.locator('.cleanSlate-agent-manager-nav');
		const main = manager.locator('.cleanSlate-agent-manager-main');
		const layout = async () => ({ sidebar: (await nav.boundingBox()).width, canvas: await main.boundingBox(), firstTab: await tabs.getByRole('tab').first().boundingBox() });
		const threadLayout = await layout();
		await manager.getByRole('button', { name: 'New browser tab', exact: true }).click();
		const search = manager.getByRole('combobox', { name: 'Search the web or enter a URL', exact: true });
		const address = manager.getByRole('textbox', { name: 'Search or enter address', exact: true });
		await expect(search).toBeFocused();
		await expect.poll(layout).toEqual(threadLayout);
		for (const selector of ['.cleanSlate-agent-manager-exit', '.cleanSlate-agent-manager-pane-toggle', '[aria-label="Environment"]']) {
			await expect(manager.locator(selector)).toBeHidden();
		}
		const resize = manager.getByRole('separator', { name: 'Resize sidebar', exact: true });
		await resize.focus();
		await resize.press('ArrowRight');
		const sharedWidth = threadLayout.sidebar + 16;
		await expect.poll(async () => (await nav.boundingBox()).width).toBe(sharedWidth);
		await tabs.getByRole('tab', { name: 'New thread', exact: true }).click();
		await expect.poll(async () => (await nav.boundingBox()).width).toBe(sharedWidth);
		await expect(manager.locator('.cleanSlate-agent-manager-exit')).toBeVisible();
		await expect(manager.getByRole('button', { name: 'Environment', exact: true })).toBeVisible();
		await manager.getByRole('button', { name: 'Toggle workspace pane', exact: true }).click();
		await expect(manager.locator('.cleanSlate-agent-manager-right-pane')).toBeVisible();
		await tabs.getByRole('tab', { name: 'Browser', exact: true }).click();
		await expect(manager.locator('.cleanSlate-agent-manager-right-pane')).toBeHidden();
		await expect.poll(async () => (await nav.boundingBox()).width).toBe(sharedWidth);
		await tabs.getByRole('tab', { name: 'New thread', exact: true }).click();
		await expect(manager.locator('.cleanSlate-agent-manager-right-pane')).toBeVisible();
		await manager.getByRole('button', { name: 'Toggle workspace pane', exact: true }).click();
		await tabs.getByRole('tab', { name: 'Browser', exact: true }).click();
		await expect(manager.locator('.cleanSlate-agent-manager-nav')).toHaveCSS('background-color', sidebarColor);
		await testInfo.attach('browser-start-page', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
		const cardBounds = await manager.locator('.cleanSlate-browser-start-search').boundingBox();
		await testInfo.attach('browser-home-detail', {
			body: await page.screenshot({ animations: 'disabled', clip: { x: cardBounds.x - 40, y: cardBounds.y - 40, width: cardBounds.width + 80, height: cardBounds.height + 80 } }),
			contentType: 'image/png'
		});
		await search.fill(`${origin.replace('http://', '')}/one`);
		await search.press('Enter');
		await expect(browserTabs.getByRole('tab', { name: 'First browser page', exact: true })).toBeVisible();
		await expect.poll(async () => (await nativePages()).some(view => view.visible && view.bounds.width > 900)).toBe(true);
		await manager.getByRole('button', { name: 'Pin current page', exact: true }).click();
		const pinnedPage = manager.getByRole('button', { name: 'Open pinned site: First browser page', exact: true });
		await expect(pinnedPage).toBeVisible();
		await expect(pinnedPage.locator('img')).toHaveCount(0);
		releaseFavicon();
		await expect(pinnedPage.locator('img')).toHaveAttribute('src', /^data:image\/svg\+xml;base64,/);
		await expect.poll(() => pinnedPage.locator('img').evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true);
		await expect(browserTabs.getByRole('tab', { name: 'First browser page', exact: true }).locator('img')).toHaveAttribute('src', /^data:image\/svg\+xml;base64,/);
		const profile = await app.evaluate(({ app }) => app.getPath('userData'));
		await expect.poll(() => {
			const pins = readStateValue(profile, 'cleanSlate.browser.pinnedSites');
			return pins === undefined ? undefined : pins && JSON.parse(pins)[0]?.favicon;
		}).toBe(`data:image/svg+xml;base64,${Buffer.from(browserFavicon).toString('base64')}`);
		await testInfo.attach('browser-page', { body: await page.screenshot(), contentType: 'image/png' });
		await address.fill(`${origin}/two`);
		await address.press('Enter');
		await expect(browserTabs.getByRole('tab', { name: 'Second browser page', exact: true })).toBeVisible();
		await manager.getByRole('button', { name: 'Go back', exact: true }).click();
		await expect(browserTabs.getByRole('tab', { name: 'First browser page', exact: true })).toBeVisible();
		await manager.getByRole('button', { name: 'Go forward', exact: true }).click();
		await expect(browserTabs.getByRole('tab', { name: 'Second browser page', exact: true })).toBeVisible();
		await manager.getByRole('button', { name: 'Reload page', exact: true }).click();
		await expect.poll(async () => (await nativePages()).find(view => view.visible)?.title).toBe('Second browser page');
		await manager.getByRole('button', { name: 'New browser tab', exact: true }).click();
		await expect(search).toHaveValue('');
		await search.fill(`${origin}/one`);
		await search.press('Enter');
		await expect(browserTabs.getByRole('tab')).toHaveCount(2);
		await expect(browserTabs.getByRole('tab', { name: 'First browser page', exact: true })).toHaveAttribute('aria-selected', 'true');
		const tabSearch = manager.getByRole('textbox', { name: 'Search tabs and bookmarks', exact: true });
		await tabSearch.fill('Second browser');
		await expect(browserTabs.getByRole('tab')).toHaveCount(1);
		await expect(browserTabs.getByRole('tab', { name: 'Second browser page', exact: true })).toBeVisible();
		await tabSearch.fill('not-a-real-tab');
		await expect(browserTabs).toContainText('No matching tabs');
		await tabSearch.press('Escape');
		await expect(browserTabs.getByRole('tab')).toHaveCount(2);
		await browserTabs.getByRole('tab', { name: 'Second browser page', exact: true }).click();
		await expect.poll(async () => (await nativePages()).filter(view => view.visible).map(view => view.title)).toEqual(['Second browser page']);
		await manager.getByRole('button', { name: 'Settings', exact: true }).click();
		await expect.poll(async () => (await nativePages()).some(view => view.visible)).toBe(false);
		await page.getByRole('button', { name: 'Back to app', exact: true }).click();
		await expect.poll(async () => (await nativePages()).some(view => view.visible)).toBe(true);
		await tabs.getByRole('tab', { name: 'New thread', exact: true }).click();
		await expect(input).toHaveValue('Thread draft alongside browser tabs');
		await expect.poll(async () => (await nativePages()).some(view => view.visible)).toBe(false);
		await tabs.getByRole('tab', { name: 'Browser', exact: true }).click();
		await browserTabs.getByRole('button', { name: 'Close Second browser page', exact: true }).click();
		await expect(tabs.getByRole('tab')).toHaveCount(2);
		await expect.poll(async () => (await nativePages()).length).toBe(1);
		await expect(browserTabs.getByRole('tab', { name: 'First browser page', exact: true })).toHaveAttribute('aria-selected', 'true');
		await manager.getByRole('button', { name: 'New browser tab', exact: true }).click();
		await expect(search).toBeFocused();
		await expect(manager.getByRole('option').filter({ hasText: 'First browser page' }).locator('img')).toHaveAttribute('src', /^data:image\/svg\+xml;base64,/);
		await testInfo.attach('browser-home-with-sites', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
		await search.fill('First browser');
		await expect(manager.getByRole('option').filter({ hasText: 'First browser page' })).toBeVisible();
		await search.press('ArrowDown');
		await search.press('Enter');
		await expect(browserTabs.getByRole('tab', { name: 'First browser page', exact: true })).toHaveAttribute('aria-selected', 'true');
		await expect(browserTabs.getByRole('tab')).toHaveCount(2);
		await manager.getByRole('button', { name: 'Open pinned site: First browser page', exact: true }).click();
		await expect(browserTabs.getByRole('tab')).toHaveCount(2);
		await manager.getByRole('button', { name: 'Open pinned site: First browser page', exact: true }).hover();
		await manager.getByRole('button', { name: 'Unpin First browser page', exact: true }).click();
		await expect(manager.getByRole('button', { name: 'Open pinned site: First browser page', exact: true })).toHaveCount(0);
		await manager.getByRole('button', { name: 'New thread', exact: true }).click();
		await expect(input).toBeVisible();
		// New thread returns to the project's unsent draft instead of opening an empty thread.
		await expect(input).toHaveValue('Thread draft alongside browser tabs');
		await expect.poll(async () => (await nativePages()).some(view => view.visible)).toBe(false);
	} finally {
		releaseFavicon();
		server.closeAllConnections();
		await new Promise(resolve => server.close(resolve));
	}
});

test.describe('saved browser favicons', () => {
	test.use({ browserPins: [[
		{ url: 'https://icons.example.test/docs', title: 'Saved documentation' },
		{ url: 'https://offline.example.test/', title: 'Offline bookmark' },
		{ url: 'https://saved.example.test/', title: 'Cached bookmark', favicon: `data:image/svg+xml;base64,${Buffer.from(browserFavicon).toString('base64')}` },
	], { scope: 'test' }] });

	test('older pins recover site icons and cached icons work without a network request', async ({ page, app }, testInfo) => {
		const profile = await app.evaluate(({ app }) => app.getPath('userData'));
		await expect.poll(() => {
			const pins = readStateValue(profile, 'cleanSlate.browser.pinnedSites');
			return pins === undefined ? undefined : pins && JSON.parse(pins).length;
		}, { timeout: 10_000 }).toBe(3);
		await app.evaluate(({ BrowserWindow }, icon) => {
			globalThis.faviconRequests = [];
			const session = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('workbench')).webContents.session;
			session.protocol.handle('https', request => {
				globalThis.faviconRequests.push({ url: request.url, referrer: request.referrer });
				return request.url === 'https://icons.example.test/favicon.ico'
					? new Response(icon, { headers: { 'Content-Type': 'image/svg+xml' } }) : Response.error();
			});
		}, browserFavicon);
		await Promise.all([page.waitForEvent('domcontentloaded'), command(page, 'Developer: Reload Window')]);
		await expect(page.locator('.cleanSlate-agent-manager-surface')).toBeAttached({ timeout: 60_000 });
		const manager = await openManager(page);
		await manager.getByRole('button', { name: 'New browser tab', exact: true }).click();
		for (const title of ['Saved documentation', 'Cached bookmark']) {
			const pin = manager.getByRole('button', { name: `Open pinned site: ${title}`, exact: true });
			const suggestion = manager.getByRole('option').filter({ hasText: title });
			for (const site of [pin, suggestion]) {
				await expect.poll(() => site.locator('img').evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true);
			}
		}
		const recovered = manager.getByRole('button', { name: 'Open pinned site: Saved documentation', exact: true }).locator('img');
		await expect(recovered).toHaveAttribute('src', 'https://icons.example.test/favicon.ico');
		const offline = manager.getByRole('button', { name: 'Open pinned site: Offline bookmark', exact: true });
		await expect(offline.locator('img')).toHaveCount(0);
		await expect(offline.locator('.cleanSlate-browser-site-icon')).toHaveText('O');
		const requests = await app.evaluate(() => globalThis.faviconRequests);
		expect(requests.some(request => request.url.includes('saved.example.test'))).toBe(false);
		expect(requests.every(request => !request.referrer)).toBe(true);
		await testInfo.attach('browser-favicons', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
	});
});

test('browser home shows real search controls, keyboard shortcuts and a narrow light layout', async ({ page, app }, testInfo) => {
	const manager = await openManager(page);
	await expect(manager.locator('.cleanSlate-agent-manager-startup-loading')).toBeHidden();
	await manager.getByRole('button', { name: 'New browser tab', exact: true }).click();
	await expect(manager.locator('.cleanSlate-browser-start-results')).toBeHidden();
	await expect(manager.locator('.cleanSlate-browser-start').getByRole('button')).toHaveCount(1);
	await expect(manager.locator('.cleanSlate-browser-start select')).toHaveCount(0);
	expect((await manager.locator('.cleanSlate-browser-start-search').boundingBox()).height).toBeLessThan(160);
	const search = manager.getByRole('combobox', { name: 'Search the web or enter a URL', exact: true });
	await page.keyboard.press(process.platform === 'darwin' ? 'Meta+l' : 'Control+l');
	await expect(search).toBeFocused();
	await search.press(process.platform === 'darwin' ? 'Meta+Shift+p' : 'Control+Shift+p');
	let picker = page.locator('.quick-input-widget input');
	await expect(picker).toBeVisible();
	await picker.fill('>Preferences: Color Theme');
	await page.getByRole('option', { name: /^Preferences: Color Theme,/ }).click();
	await expect(page.locator('.quick-input-list')).toContainText('Light Modern');
	picker = page.locator('.quick-input-widget input');
	await picker.fill('Light Modern');
	await page.locator('.quick-input-list .monaco-list-row').filter({ hasText: 'Light Modern' }).first().click();
	await expect(picker).toBeHidden();
	await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setSize(900, 720); });
	await expect(search).toBeVisible();
	await expect(search).toBeInViewport();
	await expect(manager.getByRole('button', { name: 'New browser tab', exact: true })).toBeInViewport();
	await expect(manager.getByRole('textbox', { name: 'Search tabs and bookmarks', exact: true })).toBeInViewport();
	await testInfo.attach('browser-light-narrow', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
});

/** The first browser tab offers to import from discovered browsers; dismiss that welcome so tests can open the import dialog themselves. */
async function skipBrowserOnboarding(page) {
	const welcome = page.getByRole('dialog', { name: 'Import browser data', exact: true });
	await welcome.getByRole('button', { name: 'Skip for now', exact: true }).click();
	await expect(welcome).toHaveCount(0);
}

test.describe('browser integration', () => {
	test.use({ browserSetup: true });

	test('migrates a dynamically discovered browser, restores tabs and history, and deduplicates imports', async ({ page, app }, testInfo) => {
		const manager = await openManager(page);
		await manager.getByRole('button', { name: 'New browser tab', exact: true }).click();
		await skipBrowserOnboarding(page);
		await manager.getByRole('button', { name: 'Import browser data…', exact: true }).click();
		const dialog = page.getByRole('dialog', { name: 'Import browser data', exact: true });
		await expect(dialog.getByRole('button', { name: 'Example Navigator', exact: true })).toBeVisible();
		if (process.platform === 'darwin') { await expect.poll(() => dialog.getByRole('button', { name: 'Example Navigator', exact: true }).locator('img').evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true); }
		await testInfo.attach('import-browser-picker', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
		await dialog.getByRole('button', { name: 'Example Navigator', exact: true }).click();
		await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
		const profiles = dialog.getByRole('dialog', { name: 'Import from Example Navigator', exact: true });
		await dialog.getByRole('button', { name: '1 profile selected', exact: true }).click();
		await expect(profiles.getByRole('checkbox', { name: 'Research profile', exact: true })).toBeChecked();
		await profiles.getByRole('button', { name: 'Done', exact: true }).click();
		await expect(dialog.getByRole('checkbox', { name: /^Open tabs/ })).toBeChecked();
		await expect(dialog.getByRole('checkbox', { name: /^Browsing history/ })).toBeChecked();
		await expect(dialog.getByRole('checkbox', { name: /password|extension/i })).toHaveCount(0);
		await dialog.getByRole('button', { name: '1 profile selected', exact: true }).click();
		await profiles.getByRole('checkbox', { name: 'Research profile', exact: true }).uncheck();
		await profiles.getByRole('button', { name: 'Done', exact: true }).click();
		await expect(dialog.getByRole('button', { name: 'Import', exact: true })).toBeDisabled();
		await dialog.getByRole('button', { name: '0 profiles selected', exact: true }).click();
		await profiles.getByRole('checkbox', { name: 'Research profile', exact: true }).check();
		await profiles.getByRole('button', { name: 'Done', exact: true }).click();
		await testInfo.attach('import-data-selection', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
		await dialog.getByRole('button', { name: 'Import', exact: true }).click();
		await expect(dialog.getByRole('heading', { name: 'Your data is ready', exact: true })).toBeVisible();
		await expect(dialog.locator('.cs-import-result')).toHaveCount(3);
		for (const row of await dialog.locator('.cs-import-result').all()) { await expect(row).toContainText('1 imported'); }
		await testInfo.attach('import-complete', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
		await dialog.getByRole('button', { name: 'Import another', exact: true }).click();
		await dialog.getByRole('button', { name: 'Example Navigator', exact: true }).click();
		await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
		await dialog.getByRole('button', { name: 'Import', exact: true }).click();
		await expect(dialog).toContainText('Duplicate entries skipped (3). Other entries skipped (1).');
		await dialog.getByRole('button', { name: 'Import another', exact: true }).click();
		// With browsers found, the HTML import sits in the collapsed compatibility section.
		await dialog.getByText('Browser compatibility', { exact: true }).click();
		await dialog.getByRole('button', { name: 'From a bookmarks HTML file…', exact: true }).click();
		await expect(dialog).toContainText('1 imported');
		await expect(dialog).toContainText('Duplicate entries skipped (1).');
		await dialog.getByRole('button', { name: 'Import another', exact: true }).click();
		await app.evaluate(() => { globalThis.cancelBrowserImport = true; });
		// With browsers found, the HTML import sits in the collapsed compatibility section.
		await dialog.getByText('Browser compatibility', { exact: true }).click();
		await dialog.getByRole('button', { name: 'From a bookmarks HTML file…', exact: true }).click();
		await expect(dialog.getByRole('heading', { name: 'Import browser data', exact: true })).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(dialog).toHaveCount(0);
		await expect(manager.getByRole('tab', { name: 'Imported session', exact: true })).toBeVisible();
		await manager.getByRole('tab', { name: 'Imported session', exact: true }).click();
		const origin = await app.evaluate(() => globalThis.browserImportFixtureOrigin);
		await expect(manager.getByRole('textbox', { name: 'Search or enter address', exact: true })).toHaveValue(`${origin}/session`);
		await expect(manager.getByRole('tab', { name: 'Imported guide', exact: true })).toBeVisible();
		await manager.getByRole('button', { name: 'New browser tab', exact: true }).click();
		const search = manager.getByRole('combobox', { name: 'Search the web or enter a URL', exact: true });
		await search.fill('Previously visited');
		await expect(manager.getByRole('option').filter({ hasText: 'Previously visited page' })).toContainText('History');
		await command(page, 'Developer: Reload Window');
		await expect(manager).toBeVisible({ timeout: 60_000 });
		await expect(manager.locator('.cleanSlate-agent-manager-startup-loading')).toBeHidden();
		await manager.getByRole('button', { name: 'New browser tab', exact: true }).click();
		await expect(manager.locator('.cleanSlate-browser-bookmarks summary').first()).toContainText('Bookmarks (2)');
		await expect(manager.getByRole('tab', { name: 'Imported guide', exact: true })).toBeVisible();
		await manager.getByRole('button', { name: 'Close Imported guide', exact: true }).click();
		await expect(manager.getByRole('tab', { name: 'Imported guide', exact: true })).toHaveCount(0);
		await command(page, 'Developer: Reload Window');
		await expect(manager).toBeVisible({ timeout: 60_000 });
		await expect(manager.locator('.cleanSlate-agent-manager-startup-loading')).toBeHidden();
		await manager.getByRole('button', { name: 'New browser tab', exact: true }).click();
		await expect(manager.getByRole('tab', { name: 'Imported guide', exact: true })).toHaveCount(0);
	});

	test('requests default-browser registration and verifies both web schemes', async ({ page, app }) => {
		test.skip(process.platform !== 'darwin', 'macOS protocol registration flow');
		const manager = await openManager(page);
		await manager.getByRole('button', { name: 'New browser tab', exact: true }).click();
		await manager.getByRole('button', { name: 'Import browser data…', exact: true }).click();
		const dialog = page.getByRole('dialog', { name: 'Import browser data', exact: true });
		await expect(dialog.getByRole('button', { name: 'Continue', exact: true })).toBeEnabled();
		await dialog.getByRole('button', { name: 'Close import', exact: true }).click();
		await expect(dialog).toHaveCount(0);
		await manager.getByRole('button', { name: 'Settings', exact: true }).click();
		await page.locator('.cleanSlate-settings-nav-item[data-section=browser]').click();
		const settings = page.locator('.cleanSlate-browser-settings');
		await expect(settings).toContainText('CleanSlate works best as your default browser.');
		await settings.getByRole('button', { name: 'Set as Default', exact: true }).click();
		await expect(settings).toContainText('CleanSlate is your default browser.');
		expect(await app.evaluate(() => globalThis.defaultBrowserSchemes)).toEqual(['http', 'https']);
		await expect(settings.getByRole('button', { name: 'Set as Default', exact: true })).toBeHidden();
	});

	test('opens external web links in browser tabs without treating web query parameters as app commands', async ({ page, app }) => {
		const manager = await openManager(page);
		const origin = await app.evaluate(() => globalThis.browserImportFixtureOrigin);
		const url = `${origin}/external?windowId=_blank&continueOn=keep#reference`;
		await app.evaluate(({ app }, url) => { app.emit('open-url', { preventDefault() {} }, url); }, url);
		await expect(manager.getByRole('textbox', { name: 'Search or enter address', exact: true })).toHaveValue(url);
		await expect(manager.getByRole('tablist', { name: 'Browser tabs', exact: true }).getByRole('tab', { name: 'Imported guide', exact: true })).toBeVisible();
		expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter(window => window.webContents.getURL().includes('workbench')).length)).toBe(1);
	});
});

test.describe('browser cold startup', () => {
	test.use({ browserSetup: true, openBrowserAtStartup: true });
	test('opens an operating-system web link when launching the application', async ({ page, app }) => {
		const manager = page.locator('.cleanSlate-agent-manager-surface');
		const origin = await app.evaluate(() => globalThis.browserImportFixtureOrigin);
		await expect(manager.getByRole('textbox', { name: 'Search or enter address', exact: true })).toHaveValue(`${origin}/startup?windowId=_blank&continueOn=keep`);
		await expect(manager.getByRole('tablist', { name: 'Browser tabs', exact: true }).getByRole('tab', { name: 'Imported guide', exact: true })).toBeVisible();
	});
});

test('search, empty results, window resize and navigation toggles keep core controls reachable', async ({ page, app }) => {
	const manager = await openManager(page);
	const search = manager.getByPlaceholder('Search', { exact: true });
	await search.fill('no-such-chat-qa');
	await expect(manager).toContainText('No chats match');
	await search.fill('');
	await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setSize(1000, 720); });
	await expect(manager.locator('textarea.cleanSlate-chat-input').first()).toBeVisible();
	await manager.getByRole('button', { name: 'Toggle workspace pane', exact: true }).click();
	await manager.getByRole('button', { name: 'Toggle workspace pane', exact: true }).click();
	await expect(manager.getByRole('button', { name: 'Settings', exact: true })).toBeVisible();
	await expect(page.locator('.cleanSlate-agent-manager-exit')).toBeVisible();
});

test('a chat gets its own worktree, and its changes are reviewed, merged or discarded without losing work', async ({ page, app }, testInfo) => {
	const { workspace, git } = await initRepository(app);
	const mainText = await readFile(join(workspace, 'qa.txt'), 'utf8');
	const worktrees = async () => (await git(workspace, 'worktree', 'list', '--porcelain')).split('\n').filter(line => line.startsWith('worktree ')).slice(1).map(line => line.slice(9));

	const manager = await openManager(page);
	const environment = manager.locator('.cleanSlate-environment-host');
	const toggle = manager.getByRole('button', { name: 'Environment', exact: true });
	const reopen = async kind => {
		if (await environment.isVisible()) { await toggle.click(); }
		await toggle.click();
		await environment.getByRole('button', { name: kind }).click();
	};
	const screenshot = async name => testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });

	await reopen(/Local workspace/);
	await environment.getByRole('button', { name: 'New chat in a worktree' }).click();
	await expect.poll(worktrees).toHaveLength(1);
	const [first] = await worktrees();
	const branch = await git(first, 'branch', '--show-current');
	expect(branch).toMatch(/^cleanslate\//);
	// Opening the chat runs many Git commands, which takes a while on a busy machine.
	await expect(environment).toContainText(branch, { timeout: 20_000 });
	await expect(environment.getByRole('button', { name: /Worktree/ })).toBeVisible();
	await expect(environment.getByRole('button', { name: branch }).first()).toBeVisible();

	// Edits in the worktree stay out of the main folder until they are merged.
	await writeFile(join(first, 'qa.txt'), 'Written in the worktree.\n');
	expect(await readFile(join(workspace, 'qa.txt'), 'utf8')).toBe(mainText);
	await reopen(/Worktree/);
	await expect(environment).toContainText('1 changed file');
	// A change on disk refreshes the panel, which keeps the section open.
	// The Git extension ignores changes made while it reads the status, so write until one is noticed.
	await expect(async () => {
		await writeFile(join(first, 'second.txt'), 'Another file.\n');
		await expect(environment).toContainText('2 changed files', { timeout: 8_000 });
	}).toPass({ timeout: 40_000 });
	await rm(join(first, 'second.txt'));
	await reopen(/Worktree/);
	await expect(environment).toContainText('1 changed file');
	await screenshot('worktree in Environment');
	await environment.getByRole('button', { name: /Review$/ }).click();
	await expect(manager.locator('.cleanSlate-agent-manager-right-pane')).toContainText('qa.txt');

	// A conflict is shown and leaves the main folder exactly as it was.
	await writeFile(join(workspace, 'qa.txt'), 'Written in the main folder.\n');
	await git(workspace, 'commit', '-am', 'Main change');
	const mainHead = await git(workspace, 'rev-parse', 'HEAD');
	await reopen(/Worktree/);
	await environment.getByRole('button', { name: /Merge$/ }).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('button', { name: 'Merge', exact: true }).click();
	await expect(dialog).toContainText('conflicts with main');
	await expect(dialog).toContainText('qa.txt');
	await screenshot('merge conflict');
	expect(await git(workspace, 'rev-parse', 'HEAD')).toBe(mainHead);
	expect(await git(workspace, 'status', '--porcelain')).toBe('');
	await dialog.getByRole('button', { name: 'Resolve in Worktree', exact: true }).click();
	await expect.poll(() => readFile(join(first, 'qa.txt'), 'utf8')).toContain('<<<<<<<');
	expect(await git(workspace, 'status', '--porcelain')).toBe('');
	await writeFile(join(first, 'qa.txt'), 'Both changes.\n');
	await git(first, 'add', 'qa.txt');
	await reopen(/Worktree/);
	await environment.getByRole('button', { name: /Merge$/ }).click();
	await dialog.getByRole('button', { name: 'Merge', exact: true }).click();
	await expect.poll(() => readFile(join(workspace, 'qa.txt'), 'utf8')).toBe('Both changes.\n');

	// Discarding asks before unsaved work is deleted.
	await writeFile(join(first, 'unsaved.txt'), 'Only copy.\n');
	await reopen(/Worktree/);
	await environment.getByRole('button', { name: /Discard$/ }).click();
	await expect(dialog).toContainText('unsaved.txt');
	await screenshot('discard unsaved work');
	await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
	expect(await readFile(join(first, 'unsaved.txt'), 'utf8')).toBe('Only copy.\n');
	await environment.getByRole('button', { name: /Discard$/ }).click();
	await dialog.getByRole('button', { name: 'Delete Work', exact: true }).click();
	await expect.poll(worktrees).toHaveLength(0);
	await expect(environment.getByRole('button', { name: /Local workspace/ })).toBeVisible();
	expect(await git(workspace, 'branch', '--list', 'cleanslate/*')).toBe('');
	await expect(manager.getByRole('tab')).toHaveCount(1);
	await expect(manager.getByText('workspace · chat-')).toHaveCount(0);
});

test('two agents edit the same file at the same time, each in its own worktree', async ({ page, app }, testInfo) => {
	const model = 'gpt-4o-mini';
	const waiting = new Map();
	let mainText = '';
	const server = createServer(async (request, response) => {
		let body = '';
		for await (const chunk of request) { body += chunk; }
		if (!request.url.endsWith('/chat/completions')) {
			response.writeHead(200, { 'Content-Type': 'application/json' });
			response.end(JSON.stringify({ data: [{ id: model, object: 'model' }] }));
			return;
		}
		const { messages, tools } = JSON.parse(body);
		const send = (delta, finish_reason) => {
			response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
			response.end(`data: ${JSON.stringify({ id: 'qa-turn', object: 'chat.completion.chunk', model, choices: [{ index: 0, delta, finish_reason }] })}\n\ndata: [DONE]\n\n`);
		};
		const agent = JSON.stringify(messages).match(/Write as (FIRST|SECOND)/)?.[1];
		const call = (name, input) => send({ tool_calls: [{ index: 0, id: `${name}-${agent}`, type: 'function', function: { name, arguments: JSON.stringify(input) } }] }, 'tool_calls');
		const results = messages.filter(message => message.role === 'tool').length;
		if (!agent || !tools?.length || results > 1) { send({ content: `Finished ${agent}.` }, 'stop'); return; }
		if (results === 0) { call('read_file', { path: 'qa.txt' }); return; }
		// Neither agent may write until both are running.
		waiting.set(agent, () => call('write_file', { file_path: 'qa.txt', content: `${mainText}${agent}\n` }));
		if (waiting.size === 2) { for (const reply of waiting.values()) { reply(); } }
	});
	await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
	try {
		const { workspace, git } = await initRepository(app);
		mainText = await readFile(join(workspace, 'qa.txt'), 'utf8');
		const manager = await openManager(page);
		await useCustomProvider(page, manager, model, server.address().port);
		const environment = manager.locator('.cleanSlate-environment-host');
		await manager.getByRole('button', { name: 'Environment', exact: true }).click();
		const branches = [];
		for (const agent of ['FIRST', 'SECOND']) {
			await environment.getByRole('button', { name: /Local workspace|Worktree/ }).click();
			await environment.getByRole('button', { name: 'New chat in a worktree' }).click();
			await expect.poll(async () => (await git(workspace, 'branch', '--list', 'cleanslate/*', '--format=%(refname:short)')).split('\n').filter(Boolean).length).toBe(branches.length + 1);
			const branch = (await git(workspace, 'branch', '--list', 'cleanslate/*', '--format=%(refname:short)')).split('\n').find(name => !branches.includes(name));
			branches.push(branch);
			await expect(environment).toContainText(branch, { timeout: 20_000 });
			await expect(environment.getByRole('button', { name: branch }).first()).toBeVisible();
			await manager.locator('textarea.cleanSlate-chat-input').first().fill(`Write as ${agent} in qa.txt.`);
			await manager.getByRole('button', { name: 'Send message', exact: true }).click();
			await expect.poll(() => waiting.has(agent)).toBe(true);
		}
		const text = async branch => {
			const list = (await git(workspace, 'worktree', 'list', '--porcelain')).split('\n\n').find(entry => entry.endsWith(`refs/heads/${branch}`));
			return readFile(join(list.split('\n')[0].slice(9), 'qa.txt'), 'utf8');
		};
		await expect.poll(() => text(branches[0]), { timeout: 20_000 }).toBe(`${mainText}FIRST\n`);
		await expect.poll(() => text(branches[1]), { timeout: 20_000 }).toBe(`${mainText}SECOND\n`);
		expect(await readFile(join(workspace, 'qa.txt'), 'utf8')).toBe(mainText);
		expect(await git(workspace, 'status', '--porcelain')).toBe('');
		await expect(manager.locator('.cleanSlate-chat-messages')).toContainText('Finished SECOND.', { timeout: 20_000 });
		await environment.getByRole('button', { name: /Worktree/ }).click();
		await expect(environment.getByText('1 changed file')).toHaveCount(2);
		await testInfo.attach('two agents', { body: await page.screenshot(), contentType: 'image/png' });

		// The second chat was started from the first one, and still merges into the project.
		await environment.getByRole('group', { name: branches[1] }).getByRole('button', { name: /Merge$/ }).click();
		await expect(page.getByRole('dialog')).toContainText(`Merge ${branches[1]} into main?`);
		await page.getByRole('dialog').getByRole('button', { name: 'Merge', exact: true }).click();
		await expect.poll(() => readFile(join(workspace, 'qa.txt'), 'utf8')).toBe(`${mainText}SECOND\n`);
		expect(await text(branches[0])).toBe(`${mainText}FIRST\n`);
	} finally {
		server.closeAllConnections();
		await new Promise(resolve => server.close(resolve));
	}
});

test('provider setup, streaming, cancellation and provider error recovery work together', async ({ page }) => {
	const model = 'gpt-4o-mini';
	let hold = false;
	let reject = false;
	let requests = 0;
	let lastBody = '';
	const server = createServer(async (request, response) => {
		let body = '';
		for await (const chunk of request) { body += chunk; }
		if (!request.url.endsWith('/chat/completions')) {
			response.writeHead(200, { 'Content-Type': 'application/json' });
			response.end(JSON.stringify({ data: [{ id: model, object: 'model' }] }));
			return;
		}
		requests++;
		lastBody = body;
		if (reject) {
			response.writeHead(401, { 'Content-Type': 'application/json' });
			response.end(JSON.stringify({ error: { message: 'QA authentication rejected.' } }));
			return;
		}
		response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
		const chunk = (content, finish_reason = null) => `data: ${JSON.stringify({ id: 'qa-turn', object: 'chat.completion.chunk', model, choices: [{ index: 0, delta: { content }, finish_reason }] })}\n\n`;
		response.write(chunk(hold ? 'QA cancellable turn.' : 'QA canary response.'));
		if (!hold) { response.end(chunk('', 'stop') + 'data: [DONE]\n\n'); }
	});
	await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
	try {
		const manager = await openManager(page);
		await useCustomProvider(page, manager, model, server.address().port);
		const input = manager.locator('textarea.cleanSlate-chat-input').first();
		const sidebarThreads = manager.locator('button.cleanSlate-agent-manager-session');
		await expect(sidebarThreads).toHaveCount(0);
		await input.fill('Say exactly QA canary response without tools.');
		await manager.getByRole('button', { name: 'Send message', exact: true }).click();
		await expect(manager.locator('.cleanSlate-chat-messages')).toContainText('QA canary response.', { timeout: 20_000 });
		await expect(sidebarThreads).toHaveCount(1);
		await expect(sidebarThreads.first()).toContainText('Say exactly QA canary response');
		await expect(manager.getByRole('button', { name: 'Send message', exact: true })).toBeVisible({ timeout: 20_000 });
		expect(requests).toBeGreaterThan(0);
		hold = true;
		await input.fill('Start another response.');
		await manager.getByRole('button', { name: 'Send message', exact: true }).click();
		await expect(manager.locator('.cleanSlate-chat-messages')).toContainText('QA cancellable turn.', { timeout: 20_000 });
		// Enter during a run queues. Stopping keeps the message until it is sent.
		const beforeQueue = requests;
		const queued = manager.getByRole('list', { name: 'Queued messages' }).getByRole('listitem');
		await input.fill('Queued during the run.');
		await input.press('Enter');
		await expect(queued).toHaveCount(1);
		await expect(manager.getByRole('button', { name: 'Stop generation', exact: true })).toBeVisible();
		expect(requests).toBe(beforeQueue);
		await manager.getByRole('button', { name: 'Stop generation', exact: true }).click();
		await expect(manager.getByRole('button', { name: 'Send message', exact: true })).toBeVisible();
		await expect(queued).toHaveCount(1);
		hold = false;
		await queued.getByRole('button', { name: 'Send now', exact: true }).click();
		await expect.poll(() => requests).toBeGreaterThan(beforeQueue);
		expect(JSON.stringify(JSON.parse(lastBody).messages.filter(message => message.role === 'user').at(-1))).toContain('Queued during the run.');
		await expect(queued).toHaveCount(0);
		await expect(manager.locator('.cleanSlate-chat-messages')).toContainText('Queued during the run.');
		await expect(manager.getByRole('button', { name: 'Send message', exact: true })).toBeVisible({ timeout: 20_000 });
		const before = requests;
		await input.fill('Reply again after cancellation.');
		await manager.getByRole('button', { name: 'Send message', exact: true }).click();
		await expect.poll(() => requests).toBeGreaterThan(before);
		await expect(manager.getByRole('button', { name: 'Send message', exact: true })).toBeVisible({ timeout: 20_000 });
		reject = true;
		await input.fill('Exercise a provider failure.');
		await manager.getByRole('button', { name: 'Send message', exact: true }).click();
		await expect(manager.locator('.cleanSlate-chat-messages')).toContainText('QA authentication rejected.', { timeout: 20_000 });
		await expect(manager.getByRole('button', { name: 'Send message', exact: true })).toBeVisible();
		reject = false;
		const failedRequests = requests;
		await input.fill('Retry after provider recovery.');
		await manager.getByRole('button', { name: 'Send message', exact: true }).click();
		await expect.poll(() => requests).toBeGreaterThan(failedRequests);
		await expect(manager.getByRole('button', { name: 'Send message', exact: true })).toBeVisible({ timeout: 20_000 });
	} finally {
		server.closeAllConnections();
		await new Promise(resolve => server.close(resolve));
	}
});


test.describe('browser import discovery', () => {
	test.use({ browserSetup: 'empty' });
	test('offers a working custom profile picker without an empty selector or a browser whitelist', async ({ page, app }, testInfo) => {
		const manager = await openManager(page);
		await manager.getByRole('button', { name: 'New browser tab', exact: true }).click();
		await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 720));
		await manager.getByRole('button', { name: 'Import browser data…', exact: true }).click();
		const dialog = page.getByRole('dialog', { name: 'Import browser data', exact: true });
		await expect(dialog).toContainText('No browser profiles found');
		await expect(dialog.getByRole('combobox')).toHaveCount(0);
		await expect(dialog.getByRole('button', { name: 'Choose a profile folder…' })).toBeInViewport();
		await expect(dialog.getByRole('button', { name: 'Continue', exact: true })).toHaveCount(0);
		await testInfo.attach('import-empty-narrow', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
		await dialog.getByRole('button', { name: 'Choose a profile folder…' }).click();
		const source = dialog.locator('.cs-import-source');
		await expect(source).toHaveCount(1);
		await source.click();
		await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
		await expect(dialog.getByRole('checkbox', { name: /^Bookmarks and folders/ })).toBeChecked();
		await expect(dialog).toContainText('Open tabs');
		await expect(dialog.getByRole('checkbox', { name: /^Open tabs/ })).toHaveCount(0);
		await dialog.getByRole('button', { name: 'Import', exact: true }).click();
		await expect(dialog).toContainText('1 imported');
	});
});

test.describe('browser profiles with missing categories', () => {
	test.use({ browserSetup: 'mixed' });
	test('imports available data and reports a repeated import without false errors', async ({ page }) => {
		const manager = await openManager(page);
		await manager.getByRole('button', { name: 'New browser tab', exact: true }).click();
		await skipBrowserOnboarding(page);
		await manager.getByRole('button', { name: 'Import browser data…', exact: true }).click();
		const dialog = page.getByRole('dialog', { name: 'Import browser data', exact: true });
		for (const heading of ['Your data is ready', 'No new entries imported']) {
			await dialog.getByRole('button', { name: 'Example Navigator', exact: true }).click();
			await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
			await dialog.getByRole('button', { name: '2 profiles selected', exact: true }).click();
			const profiles = dialog.getByRole('dialog', { name: 'Import from Example Navigator', exact: true });
			await expect(profiles.getByRole('checkbox', { name: 'Personal', exact: true })).toBeChecked();
			await profiles.getByRole('button', { name: 'Done', exact: true }).click();
			await expect(dialog).toContainText('Available in 1 of 2 selected profiles.');
			await dialog.getByRole('button', { name: 'Import', exact: true }).click();
			await expect(dialog.getByRole('heading', { name: heading, exact: true })).toBeVisible();
			await expect(dialog.getByRole('alert')).toHaveCount(0);
			if (heading === 'Your data is ready') { await dialog.getByRole('button', { name: 'Import another', exact: true }).click(); }
		}
	});
});

test('browser pages keep readable default colors and preserve website dark backgrounds', async ({ page, app }) => {
	const server = createServer((request, response) => {
		if (request.url === '/favicon.ico') { response.writeHead(204); response.end(); return; }
		const styles = request.url === '/dark' ? 'html{background:#181818;color:#eee}'
			: request.url === '/dark-body' ? 'body{background:#181818;color:#eee}'
				: request.url === '/scheme' ? 'html{color-scheme:dark}' : '';
		response.writeHead(200, { 'Content-Type': 'text/html' });
		response.end(`<title>Page colors</title><style>${styles}</style><h1>Readable text</h1>`);
	});
	await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
	const origin = `http://127.0.0.1:${server.address().port}`;
	const canvasPixel = () => app.evaluate(async ({ webContents }, origin) => {
		const contents = webContents.getAllWebContents().find(contents => contents.getURL().startsWith(origin));
		return Array.from((await contents.capturePage({ x: 100, y: 200, width: 1, height: 1 })).toBitmap().subarray(0, 3));
	}, origin);
	try {
		const manager = await openManager(page);
		await manager.getByRole('button', { name: 'New browser tab', exact: true }).click();
		const address = manager.getByRole('combobox', { name: 'Search the web or enter a URL', exact: true });
		await address.fill(origin);
		await address.press('Enter');
		await expect(manager.getByRole('tab', { name: 'Page colors', exact: true })).toBeVisible();
		const nativePage = app.context().pages().find(page => page.url().startsWith(origin));
		await expect.poll(canvasPixel).toEqual([255, 255, 255]);
		await expect(nativePage.locator('h1')).toHaveCSS('color', 'rgb(0, 0, 0)');
		for (const path of ['/dark', '/dark-body']) {
			await nativePage.goto(`${origin}${path}`);
			// Native capture can round a channel by one during color conversion.
			await expect.poll(async () => (await canvasPixel()).every(value => Math.abs(value - 24) <= 2)).toBe(true);
			await expect(nativePage.locator('h1')).toHaveCSS('color', 'rgb(238, 238, 238)');
		}
		await nativePage.goto(`${origin}/scheme`);
		await expect.poll(async () => (await canvasPixel()).every(value => value < 80)).toBe(true);
		const textColor = await nativePage.locator('h1').evaluate(element => getComputedStyle(element).color);
		expect(textColor.match(/\d+/g).slice(0, 3).every(value => Number(value) > 200)).toBe(true);
		await nativePage.goto(origin);
		await expect.poll(canvasPixel).toEqual([255, 255, 255]);
	} finally {
		server.closeAllConnections();
		await new Promise(resolve => server.close(resolve));
	}
});

test('browser pages cannot swallow pointer input with window-drag styles', async ({ page, app }) => {
	const server = createServer((request, response) => {
		if (request.url === '/favicon.ico') { response.writeHead(204); response.end(); return; }
		response.writeHead(200, { 'Content-Type': 'text/html' });
		response.end(`<title>Page drag regions</title>
			<style>
				header { position:fixed; inset:0 0 auto; height:60px; pointer-events:none; z-index:10; -webkit-app-region:drag !important; }
				button { position:absolute; top:8px; left:296px; padding:12px; -webkit-app-region:no-drag; }
				button:hover { background:rgb(0, 180, 120); }
				body::before { content:''; -webkit-app-region:drag !important; }
			</style>
			<header style="-webkit-app-region:drag !important"></header>
			<button onclick="this.textContent='Clicked'">Sidebar toggle</button>`);
	});
	await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
	const origin = `http://127.0.0.1:${server.address().port}`;
	try {
		const manager = await openManager(page);
		await manager.getByRole('button', { name: 'New browser tab', exact: true }).click();
		const address = manager.getByRole('combobox', { name: 'Search the web or enter a URL', exact: true });
		await address.fill(origin);
		await address.press('Enter');
		await expect(manager.getByRole('tab', { name: 'Page drag regions', exact: true })).toBeVisible();
		const nativePage = app.context().pages().find(page => page.url().startsWith(origin));
		const assertNoDrag = async () => {
			await expect(nativePage.locator('header')).toHaveCSS('-webkit-app-region', 'no-drag');
			expect(await nativePage.evaluate(() => getComputedStyle(document.body, '::before').webkitAppRegion)).toBe('no-drag');
		};
		await assertNoDrag();
		await nativePage.evaluate(() => {
			const header = document.createElement('header');
			header.style.setProperty('-webkit-app-region', 'drag', 'important');
			document.body.appendChild(header);
		});
		await expect(nativePage.locator('header').last()).toHaveCSS('-webkit-app-region', 'no-drag');
		await nativePage.getByRole('button', { name: 'Sidebar toggle', exact: true }).hover();
		await expect(nativePage.locator('button')).toHaveCSS('background-color', 'rgb(0, 180, 120)');
		await nativePage.locator('button').click();
		await expect(nativePage.locator('button')).toHaveText('Clicked');
		await nativePage.goto(`${origin}/next`);
		await assertNoDrag();
		await nativePage.reload();
		await assertNoDrag();
	} finally {
		server.closeAllConnections();
		await new Promise(resolve => server.close(resolve));
	}
});

test.describe('browser responsiveness', () => {
	test.use({
		browserHistory: [Array.from({ length: 50_000 }, (_, index) => ({ url: `http://history.example.test/${index}`, title: `History ${index}`, lastVisit: 100_000 - index, visits: 1 })), { scope: 'test' }],
		browserBookmarks: [{ url: 'http://bookmarks.example.test/', title: 'Saved reference', folders: [] }],
	});

	test('preserves clicks during title updates, avoids native relayout, and yields to overlays with large history', async ({ page, app }) => {
		const server = createServer((request, response) => {
			if (request.url === '/favicon.ico') { response.writeHead(204); response.end(); return; }
			response.writeHead(200, { 'Content-Type': 'text/html' });
			response.end('<title>Responsive page</title><style>button{margin:40px;padding:20px}button:hover{background:rgb(0, 180, 120)}</style><button onmouseenter="window.enters=(window.enters||0)+1" onclick="window.clicks=(window.clicks||0)+1">Page button</button>');
		});
		await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
		const origin = `http://127.0.0.1:${server.address().port}`;
		const nativeVisible = () => app.evaluate(({ BrowserWindow }, origin) => BrowserWindow.getAllWindows().flatMap(window => window.contentView.children).some(view => view.webContents?.getURL().startsWith(origin) && view.getVisible()), origin);
		const title = value => app.evaluate(async ({ webContents }, { origin, value }) => {
			await webContents.getAllWebContents().find(contents => contents.getURL().startsWith(origin)).executeJavaScript(`document.title = ${JSON.stringify(value)}`);
		}, { origin, value });

		const pointerState = () => app.evaluate(async ({ webContents }, origin) => webContents.getAllWebContents().find(contents => contents.getURL().startsWith(origin)).executeJavaScript('({ color: getComputedStyle(document.querySelector("button")).backgroundColor, clicks: window.clicks || 0, enters: window.enters || 0 })'), origin);
		try {
			const manager = await openManager(page);
			await manager.getByRole('button', { name: 'New browser tab', exact: true }).click();
			await expect(manager.locator('summary').filter({ hasText: /^History \(/ })).toHaveText('History (50000)');
			const search = manager.getByRole('combobox', { name: 'Search the web or enter a URL', exact: true });
			await search.fill(origin);
			await search.press('Enter');
			const tabs = manager.getByRole('tablist', { name: 'Browser tabs', exact: true });
			await expect(tabs.getByRole('tab', { name: 'Responsive page', exact: true })).toBeVisible();
			await expect.poll(nativeVisible).toBe(true);
			await manager.getByRole('button', { name: 'Pin current page', exact: true }).click();
			const bookmarks = manager.locator('summary').filter({ hasText: /^Bookmarks \(/ });
			const history = manager.locator('summary').filter({ hasText: /^History \(/ });
			await bookmarks.click();
			await expect(manager.getByRole('button', { name: 'Saved reference', exact: true })).toBeVisible();
			await page.evaluate(() => {
				globalThis.browserStableControls = [...document.querySelectorAll('.cleanSlate-browser-bookmarks summary, .cleanSlate-browser-pin, .cleanSlate-browser-bookmark')];
			});
			await app.evaluate(({ BrowserWindow }, origin) => {
				const window = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('workbench'));
				const view = window.contentView.children.find(view => view.webContents?.getURL().startsWith(origin));
				globalThis.browserNativeUpdates = 0;
				for (const [object, key] of [[window.contentView, 'addChildView'], [window.contentView, 'removeChildView'], [view, 'setBounds'], [view.webContents, 'setZoomFactor']]) {
					const original = object[key];
					object[key] = function (...args) { globalThis.browserNativeUpdates++; return original.apply(this, args); };
				}
			}, origin);
			await expect.poll(nativeVisible).toBe(true);
			const nativePage = app.context().pages().find(page => page.url().startsWith(origin));
			await nativePage.getByRole('button', { name: 'Page button', exact: true }).hover();
			await expect.poll(async () => (await pointerState()).color).toBe('rgb(0, 180, 120)');
			await nativePage.mouse.down();
			for (let index = 0; index < 8; index++) {
				await title(`Title ${index}`);
				await expect(tabs.getByRole('tab', { name: `Title ${index}`, exact: true })).toBeVisible();
			}
			await nativePage.mouse.up();
			await expect.poll(async () => (await pointerState()).clicks).toBe(1);
			expect((await pointerState()).color).toBe('rgb(0, 180, 120)');
			await expect.poll(() => app.evaluate(() => globalThis.browserNativeUpdates)).toBe(0);
			expect(await page.evaluate(() => globalThis.browserStableControls.every(control => control.isConnected))).toBe(true);
			await expect.poll(async () => (await Promise.all(page.workers().map(worker => worker.evaluate(() => self.name)))).includes('CleanSlateBrowserHistory')).toBe(true);
			await manager.getByRole('button', { name: 'Open pinned site: Title 7', exact: true }).hover();
			await expect(manager.getByRole('button', { name: 'Unpin Title 7', exact: true })).toHaveCSS('opacity', '1');
			await title('Title after hover');
			await expect(manager.getByRole('button', { name: 'Unpin Title after hover', exact: true })).toHaveCSS('opacity', '1');

			const box = await history.boundingBox();
			await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
			await page.mouse.down();
			await title('Title during click');
			await expect(tabs.getByRole('tab', { name: 'Title during click', exact: true })).toBeVisible();
			await page.mouse.up();
			await expect(history.locator('..')).toHaveAttribute('open', '');

			await page.keyboard.press('F1');
			await expect(page.locator('.quick-input-widget')).toBeVisible();
			await expect.poll(nativeVisible).toBe(false);
			await page.keyboard.press('Escape');
			await expect.poll(nativeVisible).toBe(true);

			await manager.getByRole('textbox', { name: 'Search tabs and bookmarks', exact: true }).fill('History 49998');
			await expect(manager.getByRole('button', { name: 'History 49998', exact: true })).toBeVisible();
			await manager.getByRole('textbox', { name: 'Search tabs and bookmarks', exact: true }).press('Escape');
			await manager.getByRole('button', { name: 'New browser tab', exact: true }).click();
			await search.fill('Title during click');
			const suggestion = manager.getByRole('option').filter({ hasText: 'Title during click' });
			const option = await suggestion.elementHandle();
			const suggestionBox = await suggestion.boundingBox();
			await page.mouse.move(suggestionBox.x + suggestionBox.width / 2, suggestionBox.y + suggestionBox.height / 2);
			await page.mouse.down();
			await title('Title during click updated');
			await expect(suggestion).toContainText('Title during click updated');
			expect(await option.evaluate(element => element.isConnected)).toBe(true);
			await page.mouse.up();
			await expect(tabs.getByRole('tab', { name: 'Title during click updated', exact: true })).toHaveAttribute('aria-selected', 'true');
			await expect.poll(nativeVisible).toBe(true);
		} finally {
			server.closeAllConnections();
			await new Promise(resolve => server.close(resolve));
		}
	});
});
