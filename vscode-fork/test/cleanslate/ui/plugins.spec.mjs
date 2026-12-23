import { test, expect, expectUsable } from './fixtures.mjs';

test.beforeEach(async ({ page }) => {
	await page.evaluate(async () => {
		await import('/qa/browser-fixtures.mjs');
		const { CleanSlatePluginsView } = await import('/vs/workbench/contrib/cleanSlate/browser/settings/cleanSlatePluginsView.js');
		const { CleanSlateAgentManagerShellView } = await import('/vs/workbench/contrib/cleanSlate/browser/agentManager/cleanSlateAgentManagerShellView.js');
		const { DisposableStore } = await import('/vs/base/common/lifecycle.js');
		const root = document.getElementById('fixture'); root.className = 'cleanSlate-agent-manager-surface';
		qa.shell = new CleanSlateAgentManagerShellView().build(root, {
			integratedTitlebar: false, disposables: new DisposableStore(), isLeftNavVisible: () => true,
			onToggleLeftNav() {}, onNewChat() {}, onNewThread() {}, onNewBrowserTab() {}, onSearchInput() {},
			onOpenSettings() {}, onOpenPlugins() {}, onSignIn: async () => {}, onSignOut: async () => {}, onExitToEditor() {}, onToggleRightPane() {},
		});
		qa.shell.workspaceList.textContent = 'CleanSlate';
		const host = qa.shell.main.appendChild(document.createElement('div'));
		host.style.cssText = 'position:absolute;inset:0;min-width:0;min-height:0';
		qa.entries = [
			{ id: 'claude-review', name: 'Review', source: 'claude', scope: 'user', kind: 'plugin', status: 'enabled', description: 'Review changes and inspect repositories.', path: '/tmp/claude/plugins/review', dataHome: '/tmp/claude' },
			{ id: 'claude-inspect', pluginId: 'claude-review', name: 'Inspect', source: 'claude', scope: 'user', kind: 'skill', status: 'enabled', description: 'Inspect a repository.', path: '/tmp/claude/plugins/review/skills/inspect/SKILL.md' },
			{ id: 'codex-documents', name: 'Documents', source: 'codex', scope: 'user', kind: 'plugin', status: 'disabled', description: 'Create and edit documents.' },
			{ id: 'codex-write', pluginId: 'codex-documents', name: 'Write', source: 'codex', scope: 'user', kind: 'skill', status: 'disabled', description: 'Write a document.' },
			{ id: 'project-build', name: 'Build', source: 'codex', scope: 'project', kind: 'skill', status: 'enabled', description: 'Build the current project.' },
		];
		qa.catalog = [
			{ id: 'musclememory', name: 'MuscleMemory', description: 'Learn verified skills and share them across your agents', status: 'available', connection_type: 'local_mcp', endpoint: 'http://127.0.0.1:8080/mcp', capabilities: ['recall', 'observe', 'learn', 'evaluate', 'inspect'] },
			{ id: 'github', name: 'GitHub', description: 'Repositories, issues, and pull requests', status: 'connected', authorization_path: '/github/installations/url', capabilities: [] },
			{ id: 'notion', name: 'Notion', description: 'Pages, databases, and search', status: 'available', authorization_path: '/integrations/notion/authorization-url', disconnect_path: '/integrations/notion', capabilities: ['search_pages'] },
			{ id: 'zoho', name: 'Zoho', description: 'Manage customer records', status: 'available', authorization_path: '/integrations/zoho/authorization-url', capabilities: [] },
		];
		qa.connectors = [];
		qa.discover = async query => { qa.query = query; return { entries: qa.entries, warnings: [] }; };
		qa.pluginServices = {
			getQuery: () => ({ projectRoot: '/tmp/project' }), getCatalog: async () => qa.catalog, getConnectors: async () => qa.connectors,
			getPluginDetails: async plugin => plugin.id === 'github' ? {
				connected: true, account: 'example-org', summary: '1 repository · Selected repositories', permissions: { pull_requests: 'write' },
				repositories: [{ full_name: 'example-org/project', default_branch: 'main', private: true }],
			} : undefined,
			openGithubRepository: async name => { qa.openedRepository = name; },
			authorizePlugin: async plugin => { qa.authorized = plugin.id; }, disconnectPlugin: async plugin => { qa.disconnectedCloud = plugin.id; },
			openPath: async path => { qa.opened = path; }, openDocs: async () => { qa.docsOpened = true; },
			connect: async input => { qa.connection = input; qa.connectors = [{ id: 'memory', name: input.name, url: input.url, description: 'Procedural memory', state: 'connected', toolCount: 5 }]; },
			disconnect: async id => { qa.stopped = id; qa.connectors = qa.connectors.map(item => ({ ...item, state: 'configured' })); },
			removeConnector: async id => { qa.removed = id; qa.connectors = []; },
			createSkill: async input => { qa.createdSkill = input; qa.entries.push({ id: 'new-skill', ...input, kind: 'skill', source: 'codex', scope: 'user', status: 'enabled' }); },
		};
		qa.plugins = new CleanSlatePluginsView(host, query => qa.discover(query), qa.pluginServices);
	});
	await expect(page.locator('.cleanSlate-customize[aria-busy="false"]')).toBeVisible();
});

test('API catalog and installed agent plugins render without copied navigation or invented services', async ({ page }) => {
	const rows = page.locator('.cleanSlate-plugin-row');
	await expect(rows).toHaveCount(6);
	await expect(rows.getByRole('button')).toHaveCount(6);
	await expect(page.locator('.cleanSlate-plugins-section h2 .codicon-chevron-right')).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Open MuscleMemory', exact: true })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Open GitHub', exact: true })).toHaveAccessibleDescription('Connected');
	await expect(page.getByText('Supabase', { exact: true })).toHaveCount(0);
	await expect(page.locator('.cleanSlate-customize-sidebar,.cleanSlate-customize-rail,.cleanSlate-settings-nav')).toHaveCount(0);
	await expect(page.locator('input[type="file"]')).toHaveCount(0);
	await expect(page.getByRole('button', { name: /account folder/i })).toHaveCount(0);
	await expect(page.locator('.cleanSlate-agent-manager-nav')).toBeVisible();
	await page.getByRole('searchbox', { name: 'Search plugins' }).fill('Notion');
	await expect(page.locator('.cleanSlate-plugin-row')).toHaveCount(1);
	await page.getByRole('searchbox', { name: 'Search plugins' }).fill('nothing');
	await expect(page.getByText('No plugins found', { exact: true })).toBeVisible();
});

test('opening the library shows shimmer until discovery finishes and respects reduced motion', async ({ page }) => {
	await page.evaluate(async () => {
		const { CleanSlatePluginsView } = await import('/vs/workbench/contrib/cleanSlate/browser/settings/cleanSlatePluginsView.js');
		const host = qa.plugins.parent;
		qa.plugins.dispose(); host.replaceChildren();
		qa.discover = () => new Promise(resolve => { qa.finishDiscovery = () => resolve({ entries: qa.entries, warnings: [] }); });
		qa.plugins = new CleanSlatePluginsView(host, query => qa.discover(query), qa.pluginServices);
	});
	await expect(page.locator('.cleanSlate-customize')).toHaveAttribute('aria-busy', 'true');
	const skeleton = page.locator('.cleanSlate-plugin-skeleton').first();
	await expect(skeleton).toBeVisible();
	await expect(page.getByRole('button', { name: 'Open GitHub', exact: true })).toHaveCount(0);
	await expect(page.getByText('No plugins found', { exact: true })).toHaveCount(0);
	expect(await skeleton.evaluate(element => getComputedStyle(element, '::after').animationName)).toBe('cleanSlatePluginShimmer');
	await page.emulateMedia({ reducedMotion: 'reduce' });
	expect(await skeleton.evaluate(element => getComputedStyle(element, '::after').animationName)).toBe('none');
	await page.getByRole('button', { name: 'Skills', exact: true }).click();
	await expect(skeleton).toBeVisible();
	await page.evaluate(() => qa.finishDiscovery());
	await expect(page.locator('.cleanSlate-customize')).toHaveAttribute('aria-busy', 'false');
	await expect(page.locator('.cleanSlate-plugin-skeleton')).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Open Inspect', exact: true })).toBeVisible();
});

test('opening GitHub shows a shimmer loading screen until account and repositories arrive', async ({ page }, testInfo) => {
	await page.evaluate(() => {
		const getDetails = qa.pluginServices.getPluginDetails;
		qa.pluginServices.getPluginDetails = async plugin => {
			const details = await getDetails(plugin);
			return new Promise(resolve => { qa.finishDetails = () => resolve(details); });
		};
	});
	await page.getByRole('button', { name: 'Open GitHub', exact: true }).click();
	await expect(page.locator('.cleanSlate-plugin-detail')).toHaveAttribute('aria-busy', 'true');
	await expect(page.locator('.cleanSlate-plugin-detail-loading')).toBeVisible();
	await expect(page.getByRole('status')).toHaveText('Loading GitHub…');
	await expect(page.getByRole('heading', { name: 'GitHub', exact: true })).toBeFocused();
	await expectUsable(page.getByRole('button', { name: 'Plugins', exact: true }));
	await expect(page.getByRole('button', { name: 'Manage connection', exact: true })).toHaveCount(0);
	await page.locator('#fixture').screenshot({ path: testInfo.outputPath('plugin-detail-loading.png') });
	await page.evaluate(() => qa.finishDetails());
	await expect(page.locator('.cleanSlate-plugin-detail')).toHaveAttribute('aria-busy', 'false');
	await expect(page.locator('.cleanSlate-plugin-detail-loading')).toHaveCount(0);
	await expect(page.getByText('example-org', { exact: true })).toBeVisible();
	await expect(page.getByRole('button', { name: /example-org\/project/ })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Manage connection', exact: true })).toBeVisible();
});

test('Zoho shows a full detail shimmer until its tool list settles', async ({ page }) => {
	await page.evaluate(() => {
		qa.catalog = qa.catalog.map(plugin => plugin.id === 'zoho'
			? { ...plugin, status: 'connected', capabilities: ['crm_records'] }
			: plugin);
		qa.pluginServices.getPluginTools = () => new Promise((resolve, reject) => {
			qa.finishTools = resolve;
			qa.failTools = () => reject(new Error('Plugin tool catalog unavailable'));
		});
	});
	await page.getByRole('button', { name: 'Refresh plugins and skills' }).click();
	const openZoho = page.getByRole('button', { name: 'Open Zoho', exact: true });
	await openZoho.click();
	const detail = page.locator('.cleanSlate-plugin-detail');
	const headerLoading = detail.locator('.cleanSlate-plugin-detail-header-loading');
	const bodyLoading = detail.locator('.cleanSlate-plugin-detail-loading');
	const skeleton = bodyLoading.locator('.cleanSlate-plugin-skeleton').first();
	await expect(detail).toHaveAttribute('aria-busy', 'true');
	await expect(detail.getByRole('status')).toHaveText('Loading Zoho…');
	await expect(headerLoading).toBeVisible();
	await expect(skeleton).toBeVisible();
	await expect(detail.getByRole('button', { name: 'Manage connection' })).toHaveCount(0);
	await expect(detail.getByRole('heading', { name: 'Capabilities' })).toHaveCount(0);
	expect(await skeleton.evaluate(element => getComputedStyle(element, '::after').animationName)).toBe('cleanSlatePluginShimmer');
	await page.emulateMedia({ reducedMotion: 'reduce' });
	expect(await skeleton.evaluate(element => getComputedStyle(element, '::after').animationName)).toBe('none');
	await page.evaluate(() => qa.finishTools([{ name: 'list_records', description: 'List CRM records.', readOnly: true }]));
	await expect(detail).toHaveAttribute('aria-busy', 'false');
	await expect(headerLoading).toHaveCount(0);
	await expect(bodyLoading).toHaveCount(0);
	await expect(detail.getByRole('heading', { name: 'Available tools' })).toBeVisible();
	await expect(detail.getByText('List CRM records.', { exact: true })).toBeVisible();
	await expectUsable(detail.getByRole('button', { name: 'Manage connection' }));

	await detail.getByRole('button', { name: 'Plugins', exact: true }).click();
	await openZoho.click();
	await expect(bodyLoading).toBeVisible();
	await page.evaluate(() => qa.failTools());
	await expect(detail).toHaveAttribute('aria-busy', 'false');
	await expect(bodyLoading).toHaveCount(0);
	await expect(detail.getByRole('heading', { name: 'Capabilities' })).toBeVisible();
	await expect(detail.getByRole('listitem')).toHaveText('CRM Records');
});

test('detail loading clears after empty responses or failures and opening again retries', async ({ page }) => {
	await page.evaluate(() => {
		qa.getDetails = qa.pluginServices.getPluginDetails;
		qa.pluginServices.getPluginDetails = () => new Promise((resolve, reject) => { qa.failDetails = () => reject(new Error('GitHub is temporarily unavailable')); });
	});
	await page.getByRole('button', { name: 'Open GitHub', exact: true }).click();
	await expect(page.locator('.cleanSlate-plugin-detail-loading')).toBeVisible();
	await page.evaluate(() => qa.failDetails());
	await expect(page.locator('.cleanSlate-plugin-detail')).toHaveAttribute('aria-busy', 'false');
	await expect(page.locator('.cleanSlate-plugin-detail-loading')).toHaveCount(0);
	await expect(page.getByRole('alert')).toHaveText('GitHub is temporarily unavailable');
	await expect(page.getByRole('button', { name: 'Manage connection', exact: true })).toBeVisible();
	await page.getByRole('button', { name: 'Plugins', exact: true }).click();
	await page.evaluate(() => { qa.pluginServices.getPluginDetails = async () => undefined; });
	await page.getByRole('button', { name: 'Open GitHub', exact: true }).click();
	await expect(page.locator('.cleanSlate-plugin-detail')).toHaveAttribute('aria-busy', 'false');
	await expect(page.locator('.cleanSlate-plugin-detail-loading')).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Manage connection', exact: true })).toBeVisible();
	await page.getByRole('button', { name: 'Plugins', exact: true }).click();
	await page.evaluate(() => { qa.pluginServices.getPluginDetails = qa.getDetails; });
	await page.getByRole('button', { name: 'Open GitHub', exact: true }).click();
	await expect(page.getByText('example-org', { exact: true })).toBeVisible();
});

test('leaving a loading detail page prevents its response from changing the next page', async ({ page }) => {
	await page.evaluate(() => {
		const getDetails = qa.pluginServices.getPluginDetails;
		qa.pluginServices.getPluginDetails = async plugin => {
			const details = await getDetails(plugin);
			return new Promise(resolve => {
				if (plugin.id === 'github') { qa.finishGithub = () => resolve(details); }
				else { qa.finishNotion = () => resolve(details); }
			});
		};
	});
	await page.getByRole('button', { name: 'Open GitHub', exact: true }).click();
	await expect(page.locator('.cleanSlate-plugin-detail-loading')).toBeVisible();
	await page.getByRole('button', { name: 'Plugins', exact: true }).click();
	await page.getByRole('button', { name: 'Open Notion', exact: true }).click();
	await expect(page.getByRole('status')).toHaveText('Loading Notion…');
	await page.evaluate(() => qa.finishGithub());
	await expect(page.locator('.cleanSlate-plugin-detail')).toHaveAttribute('aria-busy', 'true');
	await expect(page.locator('.cleanSlate-plugin-detail-loading')).toBeVisible();
	await expect(page.getByText('example-org', { exact: true })).toHaveCount(0);
	await page.evaluate(() => qa.finishNotion());
	await expect(page.locator('.cleanSlate-plugin-detail')).toHaveAttribute('aria-busy', 'false');
	await expect(page.locator('.cleanSlate-plugin-detail-loading')).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Connect', exact: true })).toBeVisible();
});

test('skills are separate, searchable, filterable and open the discovered skill', async ({ page }) => {
	await page.getByRole('button', { name: 'Skills', exact: true }).click();
	await expect(page.locator('.cleanSlate-plugin-row')).toHaveCount(3);
	await page.getByRole('button', { name: 'Claude', exact: true }).click();
	await expect(page.locator('.cleanSlate-plugin-row')).toHaveCount(1);
	await page.getByRole('button', { name: 'Open Inspect', exact: true }).click();
	await page.getByRole('button', { name: 'Open skill', exact: true }).click();
	expect(await page.evaluate(() => qa.opened)).toContain('SKILL.md');
	await page.keyboard.press('Escape');
	await page.getByRole('button', { name: 'All skills', exact: true }).click();
	await page.getByRole('searchbox', { name: 'Search skills' }).fill('Build');
	await expect(page.locator('.cleanSlate-plugin-row')).toHaveCount(1);
});

test('cloud connection action uses the discovered API descriptor', async ({ page }) => {
	await page.getByRole('button', { name: 'Open Notion', exact: true }).click();
	const detail = page.locator('.cleanSlate-plugin-detail');
	const header = detail.locator('header');
	await expect(header.getByRole('heading', { name: 'Notion', exact: true })).toBeVisible();
	await expect(header.locator('img')).toHaveAttribute('src', /\/notion\.svg$/);
	await expect(header.getByText('Not connected', { exact: true })).toBeVisible();
	await expect(detail.getByRole('listitem').getByText('Search Pages', { exact: true })).toBeVisible();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await header.getByRole('button', { name: 'Connect', exact: true }).click();
	expect(await page.evaluate(() => qa.authorized)).toBe('notion');
	await expect(page.getByText('Finish connecting in your browser.')).toBeVisible();
	await page.evaluate(() => {
		qa.catalog = qa.catalog.map(plugin => plugin.id === 'notion' ? { ...plugin, status: 'connected' } : plugin);
		qa.pluginServices.getPluginTools = plugin => new Promise(resolve => {
			qa.requestedTools = plugin.id;
			qa.finishTools = () => resolve([{ name: 'search', description: 'Search across connected pages.', readOnly: true }]);
		});
	});
	await detail.getByRole('button', { name: 'Refresh connection', exact: true }).click();
	await expect(detail).toHaveAttribute('aria-busy', 'true');
	await expect(detail.getByRole('status')).toHaveText('Loading Notion…');
	await expect(detail.locator('.cleanSlate-plugin-detail-loading')).toBeVisible();
	expect(await page.evaluate(() => qa.requestedTools)).toBe('notion');
	await page.evaluate(() => qa.finishTools());
	await expect(header.getByRole('button', { name: 'Disconnect', exact: true })).toBeVisible();
	await expect(header.getByText('Connected', { exact: true })).toBeVisible();
	await expect(detail.getByText(/^(Connected|Connected to CleanSlate)$/)).toHaveCount(1);
	await expect(detail.getByRole('button', { name: 'Refresh connection', exact: true })).toHaveCount(0);
	await expect(detail.getByRole('heading', { name: 'Available tools' })).toBeVisible();
	await expect(detail.getByRole('listitem')).toContainText('Search across connected pages.');
	await expect(detail.getByText('Read only', { exact: true })).toBeVisible();
	await expect(detail.getByRole('heading', { name: 'Capabilities' })).toHaveCount(0);
});

test('plugin connection controls stay aligned with a long description', async ({ page }) => {
	await page.evaluate(() => {
		qa.catalog = qa.catalog.map(plugin => plugin.id === 'zoho' ? {
			...plugin,
			status: 'connected',
			description: 'Read and update contacts, manage accounts and deals, search CRM records, and keep sales information organized across your teams, workflows, and customer accounts.',
			disconnect_path: '/integrations/zoho',
		} : plugin);
	});
	await page.getByRole('button', { name: 'Refresh plugins and skills' }).click();
	await page.getByRole('button', { name: 'Open Zoho', exact: true }).click();
	const header = page.locator('.cleanSlate-plugin-detail-header');
	const status = header.getByText('Connected', { exact: true });
	const disconnect = header.getByRole('button', { name: 'Disconnect', exact: true });
	await expect(status).toBeVisible();
	for (const width of [1040, 420]) {
		await page.setViewportSize({ width, height: 760 });
		await expectUsable(disconnect);
		const [statusBox, buttonBox] = await Promise.all([status.boundingBox(), disconnect.boundingBox()]);
		expect(Math.abs(statusBox.y + statusBox.height / 2 - buttonBox.y - buttonBox.height / 2)).toBeLessThan(2);
		expect(statusBox.x + statusBox.width).toBeLessThan(buttonBox.x);
	}
});

test('Shopify shows where to find the shop domain before connecting', async ({ page }) => {
	await page.evaluate(() => {
		qa.catalog.push({
			id: 'shopify', name: 'Shopify',
			description: 'Shop info, products, create products, update products, draft orders, inventory adjustments, orders',
			status: 'available', capabilities: ['shop_info', 'products', 'create_products', 'update_products', 'draft_orders', 'inventory_adjustments', 'orders'],
			requires_shop: true, authorization_path: '/integrations/shopify/authorization-url',
		});
		qa.pluginServices.authorizePlugin = async (plugin, shop) => { qa.authorizedShop = { id: plugin.id, shop }; };
	});
	await page.getByRole('button', { name: 'Refresh plugins and skills' }).click();
	await page.getByRole('button', { name: 'Open Shopify', exact: true }).click();
	const detail = page.locator('.cleanSlate-plugin-detail');
	const header = detail.locator('header');
	const connection = detail.locator('section').filter({ has: page.getByRole('heading', { name: 'Connect your store' }) });
	const shop = connection.getByRole('textbox', { name: 'Shop domain' });
	const connect = connection.getByRole('button', { name: 'Connect', exact: true });
	const hintText = 'Find it under Settings → Domains in Shopify admin.';
	const hint = connection.getByText(hintText, { exact: true });
	await expect(shop).toHaveAttribute('placeholder', 'your-store.myshopify.com');
	await expect(shop).toHaveValue('');
	await expect(shop).toHaveAccessibleDescription(hintText);
	await expect(hint).toBeVisible();
	await expect(header.getByText('Not connected', { exact: true })).toBeVisible();
	await expect(header.getByRole('textbox', { name: 'Shop domain' })).toHaveCount(0);
	await expect(header.locator('.cleanSlate-plugin-detail-intro p')).toHaveCount(0);
	const [headerBox, inputBox, buttonBox, hintBox] = await Promise.all([
		header.boundingBox(), shop.boundingBox(), connect.boundingBox(), hint.boundingBox(),
	]);
	expect(headerBox.x).toBeCloseTo(inputBox.x, 0);
	expect(inputBox.y).toBeGreaterThan(headerBox.y + headerBox.height);
	expect(inputBox.y + inputBox.height).toBeCloseTo(buttonBox.y + buttonBox.height, 0);
	expect(hintBox.x).toBeCloseTo(inputBox.x, 0);
	expect(hintBox.y).toBeGreaterThan(inputBox.y + inputBox.height);
	await shop.fill('example-shop.myshopify.com');
	await connect.click();
	expect(await page.evaluate(() => qa.authorizedShop)).toEqual({ id: 'shopify', shop: 'example-shop.myshopify.com' });
	await expect(connection.getByRole('status')).toHaveText('Finish connecting in your browser.');
});

test('opens the shared plugin detail page with GitHub account data', async ({ page }) => {
	await page.addStyleTag({ content: '.cleanSlate-plugin-detail h1:focus { outline: 1px solid gray; }' });
	await page.evaluate(() => {
		qa.entries.push({ id: 'local-github', name: 'GitHub', kind: 'plugin', source: 'codex', scope: 'user', status: 'enabled', dataHome: '/tmp/codex' });
	});
	await page.getByRole('button', { name: 'Refresh plugins and skills' }).click();
	await page.getByRole('button', { name: 'Open GitHub', exact: true }).click();
	const heading = page.getByRole('heading', { name: 'GitHub', exact: true });
	await expect(heading).toBeFocused();
	await expect(heading).toHaveCSS('outline-style', 'none');
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(page.locator('.cleanSlate-plugin-detail-status')).toHaveText('Connected as example-org');
	await expect(page.getByText('Pull Requests', { exact: true })).toBeVisible();
	await page.getByRole('button', { name: /example-org\/project/ }).click();
	expect(await page.evaluate(() => qa.openedRepository)).toBe('example-org/project');
	await page.getByRole('button', { name: 'Manage connection', exact: true }).click();
	expect(await page.evaluate(() => qa.authorized)).toBe('github');
	await page.getByRole('button', { name: 'Plugins', exact: true }).click();
	await expect(page.getByRole('button', { name: 'Open GitHub', exact: true })).toBeFocused();
});

test('a discovered local plugin uses the same page and exposes its bundled skills', async ({ page }) => {
	await page.getByRole('button', { name: 'Open Review', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Review', exact: true })).toBeVisible();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(page.getByRole('heading', { name: 'Agent integration' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Open Inspect', exact: true })).toBeVisible();
});

test('rounds the MuscleMemory logo and keeps the overflowing scroll track transparent', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 460 });
	await page.locator('.cleanSlate-plugins').evaluate(host => host.style.setProperty('--vscode-scrollbarSlider-background', '#777'));
	const main = page.locator('.cleanSlate-customize-main');
	expect(await main.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
	await expect(main).toHaveCSS('scrollbar-color', 'rgb(119, 119, 119) rgba(0, 0, 0, 0)');
	const logo = page.getByRole('button', { name: 'Open MuscleMemory', exact: true }).locator('img');
	await expect(logo).toHaveCSS('border-top-left-radius', '7px');
});

test('the transcript shows named plugin activity from start to completion', async ({ page }) => {
	await page.evaluate(async () => {
		const { CleanSlateTranscriptRenderer } = await import('/vs/workbench/contrib/cleanSlate/browser/chat/renderers/cleanSlateTranscriptRenderer.js');
		const { getCleanSlatePluginToolLabel } = await import('/sdk/protocol/cleanSlatePluginTools.js');
		const messages = document.body.appendChild(document.createElement('div'));
		const target = messages.appendChild(document.createElement('div'));
		target.className = 'cleanSlate-chat-message cleanSlate';
		const renderer = new CleanSlateTranscriptRenderer({ read: () => [] }, {}, {}, {});
		const input = { toolName: 'mcp__cleanslate_api__github_list_repositories' };
		const content = getCleanSlatePluginToolLabel('mcp_call_tool', input);
		qa.renderPluginActivity = (status) => renderer.renderJSONResponse({
			timeline: [{ id: 'plugin-call', type: 'tool', toolName: 'mcp_call_tool', content, toolStatus: status, isStreaming: status === 'running' }],
		}, status === 'running', messages, target);
		qa.renderPluginActivity('running');
	});
	const call = page.locator('.cleanSlate-tool-activity-row').filter({ hasText: 'Plugin · GitHub list repositories' });
	await expect(call).toBeVisible();
	await expect(call).toContainText('Running');
	await expect(call.locator('.codicon-github')).toBeVisible();
	await page.evaluate(() => qa.renderPluginActivity('completed'));
	await expect(call).toBeVisible();
	await expect(call).toContainText('Done');
	await expect(call.locator('.codicon-github')).toBeVisible();
	await page.evaluate(() => qa.renderPluginActivity('failed'));
	await expect(call).toContainText('Failed');
});

async function withMemory(page, status) {
	await page.evaluate(status => {
		qa.memory = { installed: false, bytes: 0, enabled: false, state: 'off', online: { state: 'off' }, ...status };
		qa.memoryActions = [];
		qa.pluginServices.memory = async action => {
			if (action !== 'status') { qa.memoryActions.push(action); }
			const { installed, online } = qa.memory;
			if (action === 'install') { qa.memory = { installed, enabled: false, state: 'installing', step: 'Downloading the memory engine', bytes: 1_000_000 }; }
			if (action === 'uninstall') { qa.memory = { installed: false, enabled: false, state: 'off', bytes: 2_000_000 }; }
			if (action === 'enable') { qa.memory = { installed, enabled: true, state: 'starting', step: 'Starting', bytes: 480_000_000 }; }
			if (action === 'disable') { qa.memory = { installed, enabled: false, state: 'off', bytes: installed ? 480_000_000 : 0 }; }
			if (action === 'deleteAll') { qa.memory = { installed, enabled: false, state: 'off', bytes: installed ? 470_000_000 : 0 }; }
			if (action === 'onlineOn') { qa.memory = { ...qa.memory, online: { state: 'waiting' } }; }
			if (action === 'onlineOff' || action === 'onlineDelete') { qa.memory = { ...qa.memory, online: { state: 'off' } }; }
			qa.memory.online ??= online;
			return { status: qa.memory, ...(action === 'dashboard' ? { dashboard: 'http://127.0.0.1:8123/dashboard/#/sign-in/once' } : {}) };
		};
		qa.pluginServices.openWebMemory = async () => { qa.webOpened = true; };
		qa.pluginServices.openMemoryDashboard = async url => { qa.dashboardOpened = url; };
	}, status);
	await page.getByRole('button', { name: 'Open MuscleMemory', exact: true }).click();
}

test('MuscleMemory installs first, then turns on, opens its dashboard, turns off and uninstalls', async ({ page }) => {
	await withMemory(page);
	const status = page.locator('.cleanSlate-plugin-detail-status');
	const button = name => page.getByRole('button', { name, exact: true });
	await expect(status).toHaveText('Not installed');
	await expect(page.getByText('downloads about 500 MB once')).toBeVisible();
	for (const name of ['Connect', 'Turn on', 'Open dashboard', 'Delete all memory', 'Uninstall']) { await expect(button(name)).toHaveCount(0); }
	await expectUsable(button('Install'));
	await button('Install').click();
	await expect(status).toHaveText('Downloading the memory engine…');
	await button('Cancel').click();
	await expect(status).toHaveText('Not installed');
	await button('Install').click();
	await expect(status).toHaveText('Downloading the memory engine…');
	await page.evaluate(() => { qa.memory = { installed: true, enabled: false, state: 'off', bytes: 470_000_000, online: { state: 'off' } }; });
	await expect(status).toHaveText('Off');
	await expect(button('Delete all memory')).toBeVisible();
	await expect(button('Open dashboard')).toHaveCount(0);
	await expectUsable(button('Turn on'));
	await button('Turn on').click();
	await expect(status).toHaveText('Starting…');
	await page.evaluate(() => { qa.memory = { installed: true, enabled: true, state: 'on', bytes: 480_000_000, online: { state: 'off' } }; });
	await expect(status).toHaveText('On');
	await expect(page.getByText('Uses 480 MB.')).toBeVisible();
	await page.getByRole('button', { name: 'Open dashboard', exact: true }).click();
	await expect.poll(() => page.evaluate(() => qa.dashboardOpened)).toBe('http://127.0.0.1:8123/dashboard/#/sign-in/once');
	await page.getByRole('button', { name: 'Turn off', exact: true }).click();
	await expect(status).toHaveText('Off');
	await button('Uninstall').click();
	await expect(status).toHaveText('Not installed');
	await expect(button('Turn on')).toHaveCount(0);
	expect(await page.evaluate(() => qa.memoryActions)).toEqual(['install', 'disable', 'install', 'enable', 'dashboard', 'disable', 'uninstall']);
});

test('deleting all MuscleMemory data asks first', async ({ page }) => {
	await withMemory(page, { installed: true, enabled: true, state: 'on', bytes: 480_000_000 });
	const remove = page.getByRole('button', { name: 'Delete all memory', exact: true });
	await remove.click();
	const dialog = page.getByRole('dialog', { name: 'Delete all memory?', exact: true });
	await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
	expect(await page.evaluate(() => qa.memoryActions)).toEqual([]);
	await remove.click();
	await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
	await expect(dialog).toHaveCount(0);
	await expect(page.locator('.cleanSlate-plugin-detail-status')).toHaveText('Off');
	expect(await page.evaluate(() => qa.memoryActions)).toEqual(['deleteAll']);
	await expect(page.getByRole('button', { name: 'Turn on', exact: true })).toBeVisible();
});

test('the web dashboard is off until it is turned on, and says that code is uploaded', async ({ page }) => {
	await withMemory(page, { installed: true, enabled: true, state: 'on', bytes: 480_000_000 });
	const button = name => page.getByRole('button', { name, exact: true });
	await expect(page.getByText('including the small pieces of code in them')).toBeVisible();
	await expectUsable(button('Turn on web dashboard'));
	await button('Turn on web dashboard').click();
	await expect(page.getByText('Opening your browser…')).toBeVisible();
	await button('Cancel sign-in').click();
	await button('Turn on web dashboard').click();
	await page.evaluate(() => { qa.memory = { ...qa.memory, online: { state: 'waiting', code: 'ABCD-1234', link: 'https://example.com/connect' } }; });
	await expect(page.getByText('It should show this code: ABCD-1234')).toBeVisible();
	await page.evaluate(() => { qa.memory = { ...qa.memory, online: { state: 'on', account: 'sam@example.com' } }; });
	await expect(page.getByText('saved to sam@example.com')).toBeVisible();
	await button('Open web dashboard').click();
	expect(await page.evaluate(() => qa.webOpened)).toBe(true);
	await button('Delete all memory').click();
	await expect(page.getByRole('dialog')).toContainText('Skills saved online stay there');
	await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
	await button('Turn off web dashboard').click();
	await page.getByRole('checkbox', { name: 'Also delete the skills it saved online' }).check();
	await page.getByRole('dialog').getByRole('button', { name: 'Turn off', exact: true }).click();
	await expect(button('Turn on web dashboard')).toBeVisible();
	expect(await page.evaluate(() => qa.memoryActions)).toEqual(['onlineOn', 'onlineOff', 'onlineOn', 'onlineDelete']);
});

test('a failed MuscleMemory setup says why and can be tried again', async ({ page }) => {
	await withMemory(page, { state: 'error', error: 'Could not download the memory engine (HTTP 503).', bytes: 10 });
	await expect(page.locator('.cleanSlate-plugin-detail-status')).toHaveText('Could not download the memory engine (HTTP 503).');
	await page.getByRole('button', { name: 'Try again', exact: true }).click();
	await expect(page.locator('.cleanSlate-plugin-detail-status')).toHaveText('Downloading the memory engine…');
});

test('a MuscleMemory server the person connected keeps its disconnect and remove flow', async ({ page }) => {
	await page.evaluate(() => { qa.connectors = [{ id: 'memory', name: 'MuscleMemory', description: '', url: 'http://127.0.0.1:8080/mcp', state: 'connected', toolCount: 5 }]; });
	await page.getByRole('button', { name: 'Refresh plugins and skills', exact: true }).click();
	await withMemory(page);
	await expect(page.getByText('Connected · 5 tools')).toBeVisible();
	await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
	expect(await page.evaluate(() => qa.stopped)).toBe('memory');
	await page.getByRole('button', { name: 'Remove connector', exact: true }).click();
	expect(await page.evaluate(() => qa.removed)).toBe('memory');
	await expect(page.locator('.cleanSlate-plugin-detail-status')).toHaveText('Not installed');
});

test('Add creates a shared skill without opening a file picker', async ({ page }) => {
	await page.getByRole('button', { name: 'Add', exact: true }).click();
	await page.getByRole('menuitem', { name: 'Create skill', exact: true }).click();
	await page.getByLabel('Name', { exact: true }).fill('review-changes');
	await page.getByLabel('Description', { exact: true }).fill('Review a change');
	await page.getByLabel('Instructions', { exact: true }).fill('Read the diff and explain any bugs.');
	await page.getByRole('dialog').getByRole('button', { name: 'Create skill', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Skills', exact: true })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Open review-changes', exact: true })).toBeVisible();
	expect(await page.evaluate(() => qa.createdSkill.name)).toBe('review-changes');
});

test('connector form connects entered tools and returns focus when dismissed', async ({ page }) => {
	const add = page.getByRole('button', { name: 'Add', exact: true });
	await add.click();
	await page.getByRole('menuitem', { name: 'Add connector', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'Add connector', exact: true });
	await expect(dialog.getByLabel('Name', { exact: true })).toBeFocused();
	await dialog.getByLabel('Name', { exact: true }).fill('Team tools');
	await dialog.getByLabel('Server URL', { exact: true }).fill('https://example.test/mcp');
	await dialog.getByRole('checkbox').check();
	await dialog.getByRole('button', { name: 'Connect', exact: true }).click();
	await expect(dialog).toBeHidden();
	expect(await page.evaluate(() => qa.connection)).toEqual({ name: 'Team tools', url: 'https://example.test/mcp', useToken: true });
	await add.click();
	await page.getByRole('menuitem', { name: 'Add connector', exact: true }).click();
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
	await expect(add).toBeFocused();
});

test('popup forms keep fields and actions usable in a smaller window', async ({ page }) => {
	await page.setViewportSize({ width: 760, height: 620 });
	for (const title of ['Add connector', 'Create skill']) {
		const add = page.getByRole('button', { name: 'Add', exact: true });
		await add.click();
		await page.getByRole('menuitem', { name: title, exact: true }).click();
		const dialog = page.getByRole('dialog', { name: title, exact: true });
		await expectUsable(dialog.getByLabel('Name', { exact: true }));
		await expectUsable(dialog.getByRole('button', { name: title === 'Create skill' ? 'Create skill' : 'Connect', exact: true }));
		await expect(dialog.getByRole('alert')).toBeHidden();
		await dialog.getByRole('button', { name: 'Close', exact: true }).focus();
		await page.keyboard.press('Shift+Tab');
		await expect(dialog.getByRole('button', { name: title === 'Create skill' ? 'Create skill' : 'Connect', exact: true })).toBeFocused();
		await page.keyboard.press('Tab');
		await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
		await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
		await expect(dialog).toBeHidden();
		await expect(add).toBeFocused();
	}
});

test('connector and skill popup appearance @visual', async ({ page }) => {
	for (const [title, screenshot] of [['Add connector', 'connector-dialog.png'], ['Create skill', 'skill-dialog.png']]) {
		await page.getByRole('button', { name: 'Add', exact: true }).click();
		await page.getByRole('menuitem', { name: title, exact: true }).click();
		await expect(page.getByRole('dialog', { name: title, exact: true })).toHaveScreenshot(screenshot);
		await page.keyboard.press('Escape');
	}
});

test('an already running older host falls back to file-service discovery', async ({ page }) => {
	await page.evaluate(() => {
		qa.discover = async () => { throw new Error('Call not found: discoverExternalAgentPlugins'); };
		qa.pluginServices.discoverLocal = async query => { qa.fallbackQuery = query; return { entries: qa.entries, warnings: [] }; };
	});
	await page.getByRole('button', { name: 'Refresh plugins and skills' }).click();
	await expect(page.locator('.cleanSlate-plugins-status.error')).toHaveCount(0);
	expect(await page.evaluate(() => qa.fallbackQuery)).toEqual({ projectRoot: '/tmp/project' });
	await page.getByRole('button', { name: 'Skills', exact: true }).click();
	await expect(page.locator('.cleanSlate-plugin-row')).toHaveCount(3);
});

test('saved chat file URLs are converted before calling local discovery', async ({ page }) => {
	await page.evaluate(() => {
		qa.pluginServices.getQuery = () => ({ projectRoot: 'file:///tmp/project%20with%20spaces' });
		qa.discover = async query => {
			qa.query = query;
			if (query.projectRoot.startsWith('file:')) { throw new Error('Choose an absolute local project folder.'); }
			return { entries: qa.entries, warnings: [] };
		};
	});
	await page.getByRole('button', { name: 'Refresh plugins and skills' }).click();
	expect(await page.evaluate(() => qa.query.projectRoot)).toBe('/tmp/project with spaces');
	await page.getByRole('button', { name: 'Skills', exact: true }).click();
	await expect(page.locator('.cleanSlate-plugin-row')).toHaveCount(3);
	await expect(page.locator('.cleanSlate-plugins-status.error')).toHaveCount(0);
});

test('connector failures do not block skills or produce a skills error', async ({ page }) => {
	await page.evaluate(() => { qa.pluginServices.getConnectors = () => { throw new Error('Connector service unavailable'); }; });
	await page.getByRole('button', { name: 'Refresh plugins and skills' }).click();
	await expect(page.getByRole('status')).toContainText('Local connector status could not be loaded');
	await page.getByRole('button', { name: 'Skills', exact: true }).click();
	await expect(page.locator('.cleanSlate-plugin-row')).toHaveCount(3);
	await expect(page.locator('.cleanSlate-plugins-status.error')).toHaveCount(0);
});

test('failed discovery shows a loading failure instead of an empty skills library', async ({ page }) => {
	await page.evaluate(() => {
		qa.plugins.dispose(); qa.plugins.parent.replaceChildren();
		qa.discover = async () => { throw new Error('Discovery service unavailable'); };
	});
	await page.evaluate(async () => {
		const { CleanSlatePluginsView } = await import('/vs/workbench/contrib/cleanSlate/browser/settings/cleanSlatePluginsView.js');
		qa.plugins = new CleanSlatePluginsView(qa.plugins.parent, query => qa.discover(query), qa.pluginServices);
	});
	await expect(page.locator('.cleanSlate-customize[aria-busy="false"]')).toBeVisible();
	await page.getByRole('button', { name: 'Skills', exact: true }).click();
	await expect(page.getByText('Could not load skills', { exact: true })).toBeVisible();
	await expect(page.getByText('No skills found', { exact: true })).toHaveCount(0);
	await expect(page.getByRole('status')).toContainText('Discovery service unavailable');
});

test('failed catalog requests preserve local skills and retry successfully', async ({ page }) => {
	await page.evaluate(() => { qa.pluginServices.getCatalog = async () => { throw new Error('API unavailable'); }; });
	await page.getByRole('button', { name: 'Refresh plugins and skills' }).click();
	await expect(page.getByRole('status')).toHaveText('API unavailable');
	await page.getByRole('button', { name: 'Skills', exact: true }).click();
	await expect(page.locator('.cleanSlate-plugin-row')).toHaveCount(3);
	await page.evaluate(() => { qa.pluginServices.getCatalog = async () => qa.catalog; });
	await page.getByRole('button', { name: 'Refresh plugins and skills' }).click();
	await expect(page.locator('.cleanSlate-plugins-status.error')).toHaveCount(0);
});

test('narrow plugin layout keeps controls usable', async ({ page }) => {
	await page.setViewportSize({ width: 420, height: 760 });
	const account = 'exampleteam'.repeat(12);
	await page.evaluate(account => {
		const getDetails = qa.pluginServices.getPluginDetails;
		qa.pluginServices.getPluginDetails = async plugin => {
			const details = await getDetails(plugin);
			return details && { ...details, account };
		};
	}, account);
	await expectUsable(page.getByRole('button', { name: 'Open MuscleMemory', exact: true }));
	await expectUsable(page.getByRole('button', { name: 'Add', exact: true }));
	await expectUsable(page.getByRole('searchbox', { name: 'Search plugins' }));
	await page.getByRole('button', { name: 'Open GitHub', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'GitHub', exact: true })).toBeFocused();
	await expect(page.locator('.cleanSlate-plugin-detail-header')).toHaveCSS('flex-direction', 'column');
	const status = page.locator('.cleanSlate-plugin-detail-status');
	await expect(status).toHaveText(`Connected as ${account}`);
	await expect.poll(() => status.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
	const manage = page.getByRole('button', { name: 'Manage connection', exact: true });
	await expect(manage).toBeVisible();
	await page.keyboard.press('Tab');
	await expect(manage).toBeFocused();
	await expect(manage).toHaveCSS('outline-style', 'solid');
	await expectUsable(page.getByRole('button', { name: 'Plugins', exact: true }));
	await expectUsable(manage);
	await expectUsable(page.getByRole('button', { name: /example-org\/project/ }));
});

test('short capability labels form a compact list and wrap in a narrow window', async ({ page }) => {
	await page.getByRole('button', { name: 'Open MuscleMemory', exact: true }).click();
	const list = page.locator('.cleanSlate-plugin-detail').getByRole('list');
	await expect(list.getByRole('listitem')).toHaveText(['Recall', 'Observe', 'Learn', 'Evaluate', 'Inspect']);
	const layout = () => list.evaluate(element => {
		const bounds = element.getBoundingClientRect();
		const labels = [...element.children].map(child => child.getBoundingClientRect());
		return {
			rows: new Set(labels.map(label => label.top)).size,
			fits: labels.every(label => label.left >= bounds.left && label.right <= bounds.right),
		};
	});
	await expect.poll(layout).toEqual({ rows: 1, fits: true });
	await page.setViewportSize({ width: 330, height: 760 });
	await expect.poll(async () => (await layout()).rows).toBeGreaterThan(1);
	await expect.poll(async () => (await layout()).fits).toBe(true);
});

test('plugins appearance @visual', async ({ page }) => {
	await expect(page.locator('#fixture')).toHaveScreenshot('plugins.png');
});

test('local file discovery reads real skill and plugin metadata without the new main-process IPC', async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { discoverLocalAgentPlugins } = await import('/vs/workbench/contrib/cleanSlate/browser/settings/cleanSlateLocalPluginDiscovery.js');
		const { URI } = await import('/vs/base/common/uri.js');
		const contents = new Map([
			['/home/test/.claude/skills/review/SKILL.md', '---\nname: Review code\ndescription: Inspect code changes\n---\nRead the diff.'],
			['/work/project with spaces/.agents/skills/local/SKILL.md', '---\nname: Project workflow\ndescription: Work in this project\n---\nCheck the project.'],
			['/home/test/.codex-account2/plugins/cache/team/docs/1/plugin.json', JSON.stringify({ name: 'docs', description: 'Documents' })],
			['/home/test/.codex-account2/plugins/cache/team/docs/1/skills/write/SKILL.md', '---\nname: Write\ndescription: Write a document\n---\nWrite.'],
			['/home/test/.codex-account2/config.toml', '[plugins."docs@team"]\nenabled = false\n'],
		]);
		const directories = new Set();
		for (const file of contents.keys()) { let parent = file.slice(0, file.lastIndexOf('/')); while (parent) { directories.add(parent); parent = parent.slice(0, parent.lastIndexOf('/')); } }
		const files = {
			stat: async uri => { if (!contents.has(uri.path)) { throw new Error('missing'); } return { size: contents.get(uri.path).length }; },
			readFile: async uri => ({ value: { toString: () => contents.get(uri.path) } }),
			resolve: async uri => ({ children: [...directories].filter(folder => folder.slice(0, folder.lastIndexOf('/')) === uri.path).map(folder => ({ isDirectory: true, resource: URI.file(folder) })) }),
		};
		return discoverLocalAgentPlugins(files, URI.file('/home/test'), { projectRoot: 'file:///work/project%20with%20spaces' });
	});
	expect(result.entries.find(entry => entry.name === 'Review code')?.source).toBe('claude');
	expect(result.entries.find(entry => entry.name === 'Write')?.status).toBe('disabled');
	expect(result.entries.find(entry => entry.name === 'docs')?.dataHome).toBe('/home/test/.codex-account2');
	expect(result.entries.find(entry => entry.name === 'Project workflow')?.path).toBe('/work/project with spaces/.agents/skills/local/SKILL.md');
});

test('agent tool execution uses the authenticated closed API and refreshes expired account tokens', async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { createCleanSlatePluginApiRequest } = await import('/vs/workbench/services/cleanSlate/browser/mcp/cleanSlatePluginApi.js');
		const { CleanSlatePluginToolClient } = await import('/sdk/protocol/cleanSlatePluginTools.js');
		const calls = [];
		const client = new CleanSlatePluginToolClient(createCleanSlatePluginApiRequest({
			getResolvedConfiguration: async () => ({ providers: { cleanslate: { apiKey: 'qa-expired' } } }), refreshManagedToken: async () => 'qa-refreshed',
		}, {
			getRuntimeConfig: async () => ({ apiBaseUrl: 'https://private-api.example.test/api' }),
			proxyRequest: async request => {
				calls.push({ url: request.url, method: request.type, body: request.data });
				if (request.headers.Authorization === 'Bearer qa-expired') { return { res: { statusCode: 401 }, data: '{}' }; }
				const data = request.url.endsWith('/tools') ? [{ name: 'notion_search', description: 'Search Notion', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }] : { results: ['Connected workspace'] };
				return { res: { statusCode: 200 }, data: JSON.stringify({ data }) };
			},
		}));
		const [tool] = await client.getTools();
		return { result: await client.executeTool(tool.name, { query: 'Notes' }), calls };
	});
	expect(result.result).toEqual({ results: ['Connected workspace'] });
	expect(result.calls.at(-1)).toEqual({ url: 'https://private-api.example.test/api/agent/plugins/call', method: 'POST', body: JSON.stringify({ name: 'notion_search', arguments: { query: 'Notes' } }) });
});
