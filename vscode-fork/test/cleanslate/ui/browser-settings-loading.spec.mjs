import { test, expect, expectUsable } from './fixtures.mjs';

async function mountPending(page) {
	await page.evaluate(async () => {
		const { CleanSlateBrowserSettingsView } = await import('/vs/workbench/contrib/cleanSlate/browser/settings/cleanSlateBrowserSettingsView.js');
		globalThis.browserSettings = new CleanSlateBrowserSettingsView(document.getElementById('fixture'), {
			nativeHost: {
				getDefaultBrowserState: async () => ({ isDefault: false, canSetDefault: true }),
				getBrowserImportSources: () => new Promise((resolve, reject) => { globalThis.finishScan = resolve; globalThis.failScan = reject; }),
			}, storage: {},
		});
	});
}

test('browser discovery shows stable placeholders and clears loading after success', async ({ page }) => {
	await mountPending(page);
	await expect(page.locator('.cs-browser-source-grid')).toHaveAttribute('aria-busy', 'true');
	await expect(page.locator('.cs-browser-source-skeleton')).toHaveCount(4);
	await expect(page.getByRole('status').filter({ hasText: 'Looking for browser profiles' })).toBeVisible();
	const before = await page.locator('.cs-browser-alternatives').boundingBox();
	await page.evaluate(() => finishScan(['Browser One', 'Browser Two', 'Browser Three', 'Browser Four'].map(browser => ({ id: browser, browserId: browser, browser, profile: 'Personal', available: { tabs: true, bookmarks: true, history: true } }))));
	await expect(page.locator('.cs-browser-source')).toHaveCount(4);
	await expect(page.locator('.cs-browser-source-skeleton')).toHaveCount(0);
	await expect(page.locator('.cs-browser-source-grid')).not.toHaveAttribute('aria-busy', 'true');
	await expect(page.locator('.cs-browser-scan-status')).toHaveText('');
	await expect.poll(() => page.locator('.cs-browser-alternatives').boundingBox()).toEqual(before);
	await expectUsable(page.getByRole('button', { name: 'Set as Default', exact: true }));
});

test('discovery failure leaves a usable retry and recovers without a stuck spinner', async ({ page }) => {
	await mountPending(page);
	await page.evaluate(() => failScan(new Error('test failure')));
	await expect(page.locator('.cs-browser-source-skeleton')).toHaveCount(0);
	await expectUsable(page.getByRole('button', { name: 'Retry', exact: true }));
	await page.getByRole('button', { name: 'Retry', exact: true }).click();
	await expect(page.locator('.cs-browser-source-grid')).toHaveAttribute('aria-busy', 'true');
	await page.evaluate(() => finishScan([]));
	await expect(page.locator('.cs-browser-source-grid')).not.toHaveAttribute('aria-busy', 'true');
	await expect(page.getByText(/No supported profiles found/)).toBeVisible();
	await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeHidden();
});

test('opening the existing data importer also completes the one-time setup offer', async ({ page }) => {
	await page.evaluate(async () => {
		const { CleanSlateBrowserSettingsView } = await import('/vs/workbench/contrib/cleanSlate/browser/settings/cleanSlateBrowserSettingsView.js');
		const { cleanSlateBrowserSetupKey } = await import('/vs/workbench/contrib/cleanSlate/browser/agentManager/cleanSlateBrowserData.js');
		const { StorageScope } = await import('/vs/platform/storage/common/storage.js');
		const source = { id: 'chrome', browserId: 'chrome', browser: 'Chrome', profile: 'Personal', available: { tabs: false, bookmarks: true, history: false, passwords: true } };
		globalThis.manualSetupValues = new Map();
		globalThis.manualSetupOffered = () => globalThis.manualSetupValues.get(`${StorageScope.APPLICATION}:${cleanSlateBrowserSetupKey}`);
		globalThis.browserSettings = new CleanSlateBrowserSettingsView(document.getElementById('fixture'), {
			nativeHost: { getDefaultBrowserState: async () => ({ isDefault: false, canSetDefault: true }), getBrowserImportSources: async () => [source] },
			storage: { store: (key, value, scope) => globalThis.manualSetupValues.set(`${scope}:${key}`, value) }
		});
	});
	await page.locator('.cs-browser-source').click();
	await expect(page.getByRole('heading', { name: 'Import from Chrome', exact: true })).toBeVisible();
	await expect(page.getByRole('checkbox', { name: 'Saved passwords', exact: true })).toBeChecked();
	expect(await page.evaluate(() => globalThis.manualSetupOffered())).toBe(true);
	await page.getByRole('button', { name: 'Close import', exact: true }).click();
	await expect(page.locator('dialog')).toHaveCount(0);
});

test('password settings expose file import and the native password manager with result and error feedback', async ({ page }) => {
	await page.evaluate(async () => {
		const { CleanSlateBrowserSettingsView } = await import('/vs/workbench/contrib/cleanSlate/browser/settings/cleanSlateBrowserSettingsView.js');
		globalThis.passwordImportCalls = 0;
		globalThis.passwordManagerCalls = 0;
		globalThis.passwordImportResult = { imported: 3, skipped: 1, unsupported: 2 };
		globalThis.browserSettings = new CleanSlateBrowserSettingsView(document.getElementById('fixture'), {
			nativeHost: {
				getDefaultBrowserState: async () => ({ isDefault: false, canSetDefault: true }),
				getBrowserImportSources: async () => [],
				importBrowserPasswordsCSV: async () => {
					globalThis.passwordImportCalls++;
					if (globalThis.passwordImportError) { throw new Error('Fixture import failure'); }
					return globalThis.passwordImportResult;
				}
			},
			storage: {},
			managePasswords: async () => { globalThis.passwordManagerCalls++; }
		});
	});
	const importPasswords = page.getByRole('button', { name: 'Import passwords from a file…', exact: true });
	await expectUsable(importPasswords);
	await importPasswords.click();
	await expect(page.locator('.cs-browser-password-status')).toHaveText('3 passwords imported. 3 entries skipped.');
	expect(await page.evaluate(() => passwordImportCalls)).toBe(1);
	await page.evaluate(() => { globalThis.passwordImportResult = undefined; });
	await importPasswords.click();
	await expect(page.locator('.cs-browser-password-status')).toHaveText('');
	await page.evaluate(() => { globalThis.passwordImportError = true; });
	await importPasswords.click();
	await expect(page.locator('.cs-browser-password-status')).toContainText('Couldn’t import passwords.');
	await expect(importPasswords).toBeEnabled();
	const manage = page.getByRole('button', { name: 'Manage passwords…', exact: true });
	await expectUsable(manage);
	await manage.click();
	expect(await page.evaluate(() => passwordManagerCalls)).toBe(1);
});
