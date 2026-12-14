import { test, expect, expectUsable } from './fixtures.mjs';

async function mount(page) {
	await page.evaluate(async () => {
		const { CleanSlateBrowserImportDialog } = await import('/vs/workbench/contrib/cleanSlate/browser/settings/cleanSlateBrowserImportDialog.js');
		globalThis.importDialog = new CleanSlateBrowserImportDialog(document.getElementById('fixture'), {
			nativeHost: { getBrowserImportSources: async () => [], chooseBrowserImportFolder: async () => undefined }, storage: {},
		}, () => {}, { sources: [] });
	});
	await expect(page.getByRole('heading', { name: 'Import browser data' })).toBeFocused();
	await page.locator('dialog').evaluate(async element => { await Promise.all(element.getAnimations().map(animation => animation.finished)); });
}

test('import help and rescans keep the dialog and footer in place', async ({ page }) => {
	await mount(page);
	const dialog = page.locator('dialog');
	const footer = page.locator('.cs-import-footer');
	const before = await dialog.boundingBox();
	const footerBefore = await footer.boundingBox();
	await page.getByText('Browser compatibility', { exact: true }).click();
	await expect(page.getByText(/Chrome, Edge and other Chromium/)).toBeVisible();
	await expect.poll(() => dialog.boundingBox()).toEqual(before);
	await expect.poll(() => footer.boundingBox()).toEqual(footerBefore);
	await page.getByRole('button', { name: /Choose a profile folder/ }).click();
	await expect(page.getByText('Browser compatibility', { exact: true })).toBeVisible();
	await expect.poll(() => dialog.boundingBox()).toEqual(before);
	await expect.poll(() => footer.boundingBox()).toEqual(footerBefore);
	await expectUsable(page.getByRole('button', { name: 'Done', exact: true }));
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
});

test('small windows keep actions visible while the body scrolls', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 420 });
	await mount(page);
	await page.getByText('Browser compatibility', { exact: true }).click();
	await expectUsable(page.getByRole('button', { name: 'Done', exact: true }));
	await expectUsable(page.getByRole('button', { name: 'Close import', exact: true }));
	const bounds = await page.locator('dialog').boundingBox();
	expect(bounds.x).toBeGreaterThanOrEqual(0);
	expect(bounds.y).toBeGreaterThanOrEqual(0);
	expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
	expect(bounds.y + bounds.height).toBeLessThanOrEqual(420);
});

test('browser cards edit profiles without moving the import frame', async ({ page }, testInfo) => {
	await page.evaluate(async () => {
		const { CleanSlateBrowserImportDialog } = await import('/vs/workbench/contrib/cleanSlate/browser/settings/cleanSlateBrowserImportDialog.js');
		const sources = ['Personal', 'Work'].map((profile, index) => ({ id: `chrome-${index}`, browserId: 'chrome', browser: 'Chrome', profile, available: { tabs: true, bookmarks: true, history: true } }));
		globalThis.importDialog = new CleanSlateBrowserImportDialog(document.getElementById('fixture'), { nativeHost: {}, storage: {} }, () => {}, { sources });
	});
	await page.locator('dialog').evaluate(async element => { await Promise.all(element.getAnimations().map(animation => animation.finished)); });
	const frame = await page.locator('dialog').boundingBox();
	await page.screenshot({ path: testInfo.outputPath('browser-cards.png') });
	await expect(page.getByRole('button', { name: 'Continue', exact: true })).toBeEnabled();
	await page.getByRole('button', { name: 'Edit Chrome profiles' }).click();
	await expect(page.getByRole('checkbox', { name: 'Work', exact: true })).toBeChecked();
	await page.screenshot({ path: testInfo.outputPath('profile-editor.png') });
	await page.getByRole('checkbox', { name: 'Work', exact: true }).uncheck();
	await page.getByRole('button', { name: 'Done', exact: true }).click();
	await expect.poll(() => page.locator('dialog').boundingBox()).toEqual(frame);
	await page.getByRole('button', { name: 'Continue', exact: true }).click();
	await expect(page.getByRole('button', { name: /1 profile selected/ })).toBeVisible();
	await page.getByRole('button', { name: /1 profile selected/ }).click();
	await expect(page.getByRole('checkbox', { name: 'Work', exact: true })).not.toBeChecked();
	await page.keyboard.press('Escape');
	await expect(page.locator('.cs-import-profile-editor')).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeEnabled();
});

test('one-time browser migration includes passwords without exposing credentials in the UI', async ({ page }) => {
	await page.evaluate(async () => {
		const { CleanSlateBrowserImportDialog } = await import('/vs/workbench/contrib/cleanSlate/browser/settings/cleanSlateBrowserImportDialog.js');
		const source = { id: 'chrome-personal', browserId: 'chrome', browser: 'Chrome', profile: 'Personal', available: { tabs: false, bookmarks: true, history: false, passwords: true } };
		globalThis.importCalls = [];
		globalThis.importDialog = new CleanSlateBrowserImportDialog(document.getElementById('fixture'), {
			nativeHost: { importBrowserData: async (ids, kinds) => { globalThis.importCalls.push({ ids, kinds }); return [{ source, passwords: { imported: 2, skipped: 1, unsupported: 0 }, issues: [] }]; } },
			storage: { get: (_key, _scope, fallback) => fallback, flush: async () => {} }
		}, () => {}, { sources: [source], browserId: 'chrome' });
	});
	await expect(page.getByRole('checkbox', { name: 'Saved passwords', exact: true })).toBeChecked();
	await page.getByRole('button', { name: 'Import', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Your data is ready' })).toBeVisible();
	await expect(page.getByText('2 imported', { exact: true })).toBeVisible();
	await expect(page.getByText(/Saved accounts appear when you focus a login field/)).toBeVisible();
	expect(await page.evaluate(() => globalThis.importCalls)).toEqual([{ ids: ['chrome-personal'], kinds: ['bookmarks', 'passwords'] }]);
});

test('Dia password import names its own browser and clearly reports pages imported without passwords', async ({ page }) => {
	await page.evaluate(async () => {
		const { CleanSlateBrowserImportDialog } = await import('/vs/workbench/contrib/cleanSlate/browser/settings/cleanSlateBrowserImportDialog.js');
		const source = { id: 'dia-personal', browserId: 'dia', browser: 'Dia', profile: 'Personal', available: { tabs: true, bookmarks: false, history: false, passwords: true } };
		globalThis.importCalls = [];
		globalThis.importDialog = new CleanSlateBrowserImportDialog(document.getElementById('fixture'), {
			nativeHost: { importBrowserData: async (ids, kinds) => {
				globalThis.importCalls.push({ ids, kinds });
				return [{ source, tabs: [{ url: 'https://saved.test/', title: 'Saved page', pinned: false }], passwords: { imported: 0, skipped: 0, unsupported: 0 }, issues: [] }];
			} },
			storage: { get: (_key, _scope, fallback) => fallback, store: () => {}, flush: async () => {} }
		}, () => {}, { sources: [source], browserId: 'dia' });
	});
	await expect(page.getByRole('checkbox', { name: 'Saved passwords', exact: true })).toBeChecked();
	await expect(page.getByText(/allow access to Dia’s saved passwords/)).toBeVisible();
	await page.getByRole('button', { name: 'Import', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Pages imported; no new passwords' })).toBeVisible();
	await expect(page.getByText('No new passwords were imported. Review the results below.')).toBeVisible();
	await expect(page.getByText(/Saved accounts appear when you focus/)).toHaveCount(0);
	await expect(page.locator('.cs-import-result').filter({ hasText: 'Saved passwords' })).toContainText('0 imported');
	expect(await page.evaluate(() => globalThis.importCalls)).toEqual([{ ids: ['dia-personal'], kinds: ['tabs', 'passwords'] }]);
});

test('password migration can be unchecked and denied access preserves other imported data', async ({ page }) => {
	await page.evaluate(async () => {
		const { CleanSlateBrowserImportDialog } = await import('/vs/workbench/contrib/cleanSlate/browser/settings/cleanSlateBrowserImportDialog.js');
		const source = { id: 'chrome-personal', browserId: 'chrome', browser: 'Chrome', profile: 'Personal', available: { tabs: false, bookmarks: true, history: false, passwords: true } };
		globalThis.importCalls = [];
		globalThis.importDialog = new CleanSlateBrowserImportDialog(document.getElementById('fixture'), {
			nativeHost: { importBrowserData: async (ids, kinds) => { globalThis.importCalls.push({ ids, kinds }); return [{ source, issues: kinds.includes('passwords') ? [{ kind: 'passwords', message: 'Allow macOS password access and retry.' }] : [] }]; } },
			storage: { get: (_key, _scope, fallback) => fallback, flush: async () => {} }
		}, () => {}, { sources: [source], browserId: 'chrome' });
	});
	await page.getByRole('checkbox', { name: 'Saved passwords', exact: true }).uncheck();
	await page.getByRole('button', { name: 'Import', exact: true }).click();
	expect(await page.evaluate(() => globalThis.importCalls)).toEqual([{ ids: ['chrome-personal'], kinds: ['bookmarks'] }]);
	await page.getByRole('button', { name: 'Import another', exact: true }).click();
	await page.getByRole('button', { name: 'Continue', exact: true }).click();
	await page.getByRole('checkbox', { name: 'Saved passwords', exact: true }).check();
	await page.getByRole('button', { name: 'Import', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Import finished with issues' })).toBeVisible();
	await expect(page.getByText(/Saved accounts appear when you focus/)).toHaveCount(0);
	await expect(page.getByRole('alert')).toContainText('Allow macOS password access');
	await expectUsable(page.getByRole('button', { name: 'Done', exact: true }));
});

test('password export fallback uses a native picker and handles cancel or completion', async ({ page }) => {
	await page.evaluate(async () => {
		const { CleanSlateBrowserImportDialog } = await import('/vs/workbench/contrib/cleanSlate/browser/settings/cleanSlateBrowserImportDialog.js');
		globalThis.csvCalls = 0;
		globalThis.importDialog = new CleanSlateBrowserImportDialog(document.getElementById('fixture'), {
			nativeHost: { importBrowserPasswordsCSV: async () => ++globalThis.csvCalls === 1 ? undefined : { imported: 3, skipped: 0, unsupported: 0 } }, storage: {}
		}, () => {}, { sources: [] });
	});
	await page.getByText('Browser compatibility', { exact: true }).click();
	await page.getByRole('button', { name: 'Use a password CSV export…', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Import browser data' })).toBeVisible();
	await page.getByText('Browser compatibility', { exact: true }).click();
	await page.getByRole('button', { name: 'Use a password CSV export…', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Your data is ready' })).toBeVisible();
	await expect(page.getByText('3 imported', { exact: true })).toBeVisible();
	await expect(page.getByText(/original CSV still contains readable passwords/)).toBeVisible();
});

test('first browser launch offers migration once and respects skip across restarts', async ({ page }) => {
	await page.evaluate(async () => {
		const { CleanSlateAgentWorkspaceOverlay } = await import('/vs/workbench/contrib/cleanSlate/browser/agentManager/cleanSlateAgentWorkspaceOverlay.js');
		const { MutableDisposable } = await import('/vs/base/common/lifecycle.js');
		const { StorageScope } = await import('/vs/platform/storage/common/storage.js');
		const { cleanSlateBrowserSetupKey } = await import('/vs/workbench/contrib/cleanSlate/browser/agentManager/cleanSlateBrowserData.js');
		globalThis.setupScans = 0; globalThis.modalStates = [];
		const storage = { getBoolean: (key, scope, fallback) => localStorage.getItem(`${scope}:${key}`) === null ? fallback : localStorage.getItem(`${scope}:${key}`) === 'true', store: (key, value, scope) => localStorage.setItem(`${scope}:${key}`, String(value)) };
		globalThis.makeBrowserSetup = () => {
			const manager = Object.create(CleanSlateAgentWorkspaceOverlay.prototype);
			Object.assign(manager, { root: document.getElementById('fixture'), activeWorkspaceBrowserTabId: 'new-tab', browserSetupPending: false, browserImportDialog: new MutableDisposable(), storageService: storage,
				workspaceBrowser: { setModalActive: value => globalThis.modalStates.push(value) }, nativeHostService: { getBrowserImportSources: async () => { globalThis.setupScans++; return [{ id: 'chrome', browserId: 'chrome', browser: 'Chrome', profile: 'Personal', available: { tabs: false, bookmarks: true, history: false, passwords: true } }]; } } });
			return manager;
		};
		globalThis.setupManager = globalThis.makeBrowserSetup();
		await Promise.all([globalThis.setupManager.maybeShowBrowserImport(), globalThis.setupManager.maybeShowBrowserImport()]);
		globalThis.setupStored = () => storage.getBoolean(cleanSlateBrowserSetupKey, StorageScope.APPLICATION, false);
	});
	await expect(page.getByRole('heading', { name: 'Make CleanSlate feel like home' })).toBeVisible();
	expect(await page.evaluate(() => globalThis.setupScans)).toBe(1);
	await page.getByRole('button', { name: 'Skip for now', exact: true }).click();
	await expect(page.locator('dialog')).toHaveCount(0);
	expect(await page.evaluate(() => globalThis.setupStored())).toBe(true);
	expect(await page.evaluate(() => globalThis.modalStates)).toEqual([true, false]);
	await page.evaluate(async () => { globalThis.setupManager = globalThis.makeBrowserSetup(); await globalThis.setupManager.maybeShowBrowserImport(); });
	await expect(page.locator('dialog')).toHaveCount(0);
	expect(await page.evaluate(() => globalThis.setupScans)).toBe(1);
});

test('Chrome selection retries direct import without forcing a folder picker', async ({ page }, testInfo) => {
	await page.evaluate(async () => {
		const { CleanSlateBrowserImportDialog } = await import('/vs/workbench/contrib/cleanSlate/browser/settings/cleanSlateBrowserImportDialog.js');
		const blocked = { id: 'chrome-access', browserId: 'chrome', browser: 'Google Chrome', profile: '', requiresAccess: true, available: { tabs: false, bookmarks: false, history: false, passwords: false } };
		globalThis.folderRequests = [];
		globalThis.directScans = 0;
		globalThis.importDialog = new CleanSlateBrowserImportDialog(document.getElementById('fixture'), {
			nativeHost: {
				chooseBrowserImportFolder: async () => { globalThis.folderRequests.push(true); return undefined; },
				getBrowserImportSources: async () => {
					if (++globalThis.directScans === 1) { return [blocked]; }
					return [{ ...blocked, id: 'chrome-personal', requiresAccess: false, profile: 'Personal', available: { tabs: false, bookmarks: true, history: false, passwords: true } }];
				}
			}, storage: {}
		}, () => {}, { sources: [blocked], browserId: 'chrome' });
	});
	await expect(page.getByText('Google Chrome', { exact: true })).toBeVisible();
	await expect(page.getByRole('button', { name: /Allow access/ })).toHaveCount(0);
	await expect(page.getByRole('button', { name: /Choose a profile folder/ })).toBeHidden();
	await expect(page.getByRole('button', { name: 'Continue', exact: true })).toBeEnabled();
	await page.screenshot({ path: testInfo.outputPath('chrome-direct-import.png') });
	await page.getByRole('button', { name: 'Continue', exact: true }).click();
	await expect(page.getByRole('alert')).toContainText('Check privacy permissions for CleanSlate');
	await expect(page.getByRole('button', { name: 'Continue', exact: true })).toBeEnabled();
	await page.getByRole('button', { name: 'Continue', exact: true }).click();
	await expect(page.getByRole('checkbox', { name: 'Saved passwords', exact: true })).toBeChecked();
	expect(await page.evaluate(() => folderRequests)).toEqual([]);
	expect(await page.evaluate(() => directScans)).toBe(2);
});
