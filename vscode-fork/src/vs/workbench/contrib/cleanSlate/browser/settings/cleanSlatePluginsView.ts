/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as dom from '../../../../../base/browser/dom.js';
import type { ILocalMemoryRequest, ILocalMemoryResponse, ILocalMemoryStatus } from '@cleanslate/sdk/agent/cleanSlateLocalMemoryTypes.js';
import { Codicon } from '../../../../../base/common/codicons.js';
import { defaultGenerator } from '../../../../../base/common/idGenerator.js';
import { ThemeIcon } from '../../../../../base/common/themables.js';
import { FileAccess } from '../../../../../base/common/network.js';
import { normalizeAgentPluginQuery, type IAgentPluginDiscovery, type IAgentPluginEntry, type IAgentPluginQuery } from '@cleanslate/sdk/externalAgents/externalAgentPlugins.js';
import { CLEANSLATE_PLUGINS_STYLES } from './cleanSlatePluginsStyles.js';

export interface ICleanSlateConnector {
	readonly id: string;
	readonly name: string;
	readonly description: string;
	readonly url?: string;
	readonly state: 'connected' | 'configured' | 'error';
	readonly error?: string;
	readonly toolCount: number;
}
export interface ICleanSlatePluginsServices {
	readonly getQuery?: () => IAgentPluginQuery;
	readonly discoverLocal?: (query: IAgentPluginQuery) => Promise<IAgentPluginDiscovery>;
	readonly onBack?: () => void;
	readonly openPath: (path: string) => Promise<void>;
	readonly openDocs: () => Promise<void>;
	/** MuscleMemory on this computer. */
	readonly memory?: (action: ILocalMemoryRequest['action']) => Promise<ILocalMemoryResponse>;
	readonly openMemoryDashboard?: (url: string) => Promise<void>;
	readonly openWebMemory?: () => Promise<void>;
	readonly getConnectors: () => Promise<readonly ICleanSlateConnector[]>;
	readonly getCatalog: () => Promise<readonly ICleanSlateCatalogPlugin[]>;
	readonly getPluginDetails: (plugin: ICleanSlateCatalogPlugin) => Promise<ICleanSlatePluginDetails | undefined>;
	readonly getPluginTools?: (plugin: ICleanSlateCatalogPlugin) => Promise<readonly ICleanSlatePluginTool[]>;
	readonly openGithubRepository: (name: string) => Promise<void>;
	readonly authorizePlugin: (plugin: ICleanSlateCatalogPlugin, shop?: string) => Promise<void>;
	readonly disconnectPlugin: (plugin: ICleanSlateCatalogPlugin) => Promise<void>;
	readonly connect: (input: { name: string; url: string; useToken: boolean }) => Promise<void>;
	readonly disconnect: (id: string) => Promise<void>;
	readonly removeConnector: (id: string) => Promise<void>;
	readonly createSkill: (input: { name: string; description: string; instructions: string }) => Promise<void>;
}

export interface ICleanSlateCatalogPlugin {
	readonly id: string;
	readonly name: string;
	readonly description: string;
	readonly status: 'connected' | 'available';
	readonly capabilities: readonly string[];
	readonly authorization_path?: string | null;
	readonly disconnect_path?: string | null;
	readonly connection_type?: 'oauth' | 'local_mcp';
	readonly endpoint?: string;
	readonly requires_shop?: boolean;
}

export interface ICleanSlatePluginDetails {
	readonly connected: boolean;
	readonly account?: string;
	readonly summary?: string;
	readonly permissions?: Readonly<Record<string, string>>;
	readonly repositories?: readonly {
		readonly full_name: string;
		readonly default_branch: string;
		readonly private: boolean;
	}[];
}

export interface ICleanSlatePluginTool {
	readonly name: string;
	readonly description: string;
	readonly readOnly: boolean;
}

interface PluginItem {
	readonly id: string;
	readonly name: string;
	readonly description: string;
	readonly endpoint?: string;
	readonly entry?: IAgentPluginEntry;
	readonly connector?: ICleanSlateConnector;
	readonly cloud?: ICleanSlateCatalogPlugin;
}
const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/mcpserver$|mcp$/, '');
const agentName = (source: string) => source === 'codex' ? 'Codex' : source === 'claude' ? 'Claude' : 'CleanSlate';

/** Dedicated Customize page. Local agent discovery and live MCP connections share one library. */
export class CleanSlatePluginsView {
	private disposed = false;
	private generation = 0;
	private data: IAgentPluginDiscovery = { entries: [], warnings: [] };
	private connectors: readonly ICleanSlateConnector[] = [];
	private catalog: readonly ICleanSlateCatalogPlugin[] = [];
	private tab: 'plugins' | 'skills' = 'plugins';
	private source = 'all';
	private search = '';
	private loading = false;
	private discoveryError: unknown;
	private connectorError: unknown;
	private catalogError: unknown;
	private readonly root: HTMLElement;
	private readonly main: HTMLElement;
	private readonly library: HTMLElement;
	private readonly content: HTMLElement;
	private readonly status: HTMLElement;
	private readonly searchInput: HTMLInputElement;
	private readonly heading: HTMLElement;
	private readonly subtitle: HTMLElement;
	private readonly refresh: HTMLButtonElement;
	private readonly toolbar: HTMLElement;
	private pluginDetail: HTMLElement | undefined;
	private modal: HTMLElement | undefined;
	private menu: HTMLElement | undefined;
	private previousFocus: HTMLElement | undefined;
	private readonly keyListener: (event: KeyboardEvent) => void;

	constructor(private readonly parent: HTMLElement, private readonly discover: (query: IAgentPluginQuery) => Promise<IAgentPluginDiscovery>, private readonly services?: ICleanSlatePluginsServices) {
		parent.classList.add('cleanSlate-plugins');
		dom.append(parent, dom.$('style')).textContent = CLEANSLATE_PLUGINS_STYLES;
		this.root = dom.append(parent, dom.$('.cleanSlate-customize'));
		this.main = dom.append(this.root, dom.$('main.cleanSlate-customize-main'));
		this.library = dom.append(this.main, dom.$('div'));
		const header = dom.append(this.library, dom.$('header.cleanSlate-plugins-header'));
		this.heading = dom.append(header, dom.$('h1'));
		this.toolbar = dom.append(header, dom.$('.cleanSlate-plugins-toolbar'));
		const search = dom.append(this.toolbar, dom.$('label.cleanSlate-plugin-search'));
		this.icon(search, Codicon.search);
		this.searchInput = dom.append(search, dom.$('input')) as HTMLInputElement;
		this.searchInput.type = 'search';
		this.searchInput.oninput = () => { this.search = this.searchInput.value; this.renderContent(); };
		this.refresh = this.iconButton(this.toolbar, 'Refresh plugins and skills', Codicon.refresh, () => this.load());
		this.iconButton(this.toolbar, 'Library options', Codicon.settingsGear, () => this.showMenu('options'));
		const add = this.button(this.toolbar, 'Add', 'cleanSlate-plugin-add', () => this.showMenu('add'));
		this.icon(add, Codicon.chevronDown);
		this.subtitle = dom.append(this.library, dom.$('p.cleanSlate-plugins-subtitle'));
		this.status = dom.append(this.library, dom.$('.cleanSlate-plugins-status'));
		this.status.setAttribute('role', 'status');
		this.content = dom.append(this.library, dom.$('div'));
		this.keyListener = event => {
			if (event.key === 'Escape') { if (this.modal) { this.closeModal(); } else { this.closeMenu(); } }
			if (event.key === 'Tab' && this.modal) {
				const controls = [...this.modal.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),textarea')];
				const first = controls[0], last = controls[controls.length - 1];
				if (event.shiftKey && this.parent.ownerDocument.activeElement === first) { event.preventDefault(); last?.focus(); }
				else if (!event.shiftKey && this.parent.ownerDocument.activeElement === last) { event.preventDefault(); first?.focus(); }
			}
		};
		this.parent.ownerDocument.addEventListener('keydown', this.keyListener);
		this.render();
		void this.load();
	}

	dispose(): void {
		this.disposed = true; this.generation++;
		this.parent.ownerDocument.removeEventListener('keydown', this.keyListener);
		this.modal?.remove(); this.menu?.remove();
	}

	private icon(parent: HTMLElement, icon: ThemeIcon): HTMLElement { const element = dom.append(parent, dom.$(`span${ThemeIcon.asCSSSelector(icon)}`)); element.setAttribute('aria-hidden', 'true'); return element; }
	private button(parent: HTMLElement, label: string, className: string, action: () => void | Promise<void>): HTMLButtonElement {
		const button = dom.append(parent, dom.$(`button.${className}`)) as HTMLButtonElement;
		button.type = 'button'; button.textContent = label;
		button.onclick = async () => {
			button.disabled = true;
			try { await action(); } catch (error) { this.showError(error); }
			finally { if (!this.disposed) { button.disabled = false; } }
		};
		return button;
	}
	private iconButton(parent: HTMLElement, label: string, icon: ThemeIcon, action: () => void | Promise<void>): HTMLButtonElement {
		const button = this.button(parent, '', 'cleanSlate-plugin-icon-button', action);
		button.setAttribute('aria-label', label); button.title = label; this.icon(button, icon); return button;
	}
	private showError(error: unknown): void {
		if (this.disposed) { return; }
		const message = error instanceof Error ? error.message : 'Unable to complete this action.';
		const alert = (this.modal ?? this.pluginDetail)?.querySelector<HTMLElement>('[role="alert"]');
		if (alert) { alert.textContent = message; }
		else { this.status.textContent = message; this.status.classList.add('error'); }
	}
	private setTab(tab: 'plugins' | 'skills'): void { this.tab = tab; this.search = ''; this.searchInput.value = ''; this.closeMenu(); this.render(); }
	private async load(): Promise<void> {
		const generation = ++this.generation;
		this.loading = true;
		this.root.setAttribute('aria-busy', 'true'); this.refresh.disabled = true;
		this.render();
		const discovery = Promise.resolve().then(async () => {
			const query = normalizeAgentPluginQuery(this.services?.getQuery?.() ?? {});
			try { return await this.discover(query); }
			catch (error) {
				if (this.services?.discoverLocal && /(?:Call|command) not found.*discoverExternalAgentPlugins/i.test(String(error))) { return this.services.discoverLocal(query); }
				throw error;
			}
		});
		const [plugins, connectors, catalog] = await Promise.allSettled([discovery,
			Promise.resolve().then(() => this.services?.getConnectors() ?? []),
			Promise.resolve().then(() => this.services?.getCatalog() ?? [])]);
		if (this.disposed || generation !== this.generation) { return; }
		this.loading = false;
		this.discoveryError = plugins.status === 'rejected' ? plugins.reason : undefined;
		this.connectorError = connectors.status === 'rejected' ? connectors.reason : undefined;
		this.catalogError = catalog.status === 'rejected' ? catalog.reason : undefined;
		if (plugins.status === 'fulfilled') { this.data = plugins.value; }
		if (connectors.status === 'fulfilled') { this.connectors = connectors.value; }
		if (catalog.status === 'fulfilled') { this.catalog = catalog.value; }
		this.render();
		this.root.setAttribute('aria-busy', 'false'); this.refresh.disabled = false;
	}

	private renderStatus(): void {
		const messages: string[] = [];
		const describe = (error: unknown) => error instanceof Error ? error.message : String(error);
		if (this.discoveryError !== undefined) { messages.push(`Local skills and plugins could not be loaded: ${describe(this.discoveryError)}`); }
		if (this.tab === 'plugins') {
			if (this.catalogError !== undefined) { messages.push(describe(this.catalogError)); }
			if (this.connectorError !== undefined) { messages.push(`Local connector status could not be loaded: ${describe(this.connectorError)}`); }
		}
		this.status.classList.toggle('is-loading', this.loading);
		this.status.classList.toggle('error', !this.loading && messages.length > 0);
		this.status.textContent = this.loading ? (this.tab === 'skills' ? 'Finding installed skills…' : 'Finding your plugins and skills…')
			: messages.length ? messages.join('\n') : this.data.warnings.length ? 'Some local plugin metadata could not be read. Refresh to try again.' : '';
	}

	private items(): PluginItem[] {
		const items = new Map<string, PluginItem>(this.catalog.map(cloud => [normalize(cloud.name), { id: cloud.id, name: cloud.name, description: cloud.description, endpoint: cloud.connection_type === 'local_mcp' ? cloud.endpoint : undefined, cloud }]));
		if (!items.has('musclememory')) { items.set('musclememory', { id: 'musclememory', name: 'MuscleMemory', description: 'Learn verified skills and reuse them in later chats', endpoint: 'http://127.0.0.1:8080/mcp' }); }
		for (const entry of this.data.entries.filter(entry => entry.kind === 'plugin' && entry.id !== 'cleanslate-musclememory')) {
			const key = normalize(entry.name), previous = items.get(key);
			if (!previous?.entry || entry.status === 'enabled') { items.set(key, { ...previous, id: previous?.id ?? entry.id, name: previous?.name ?? entry.name, description: previous?.description ?? entry.description, entry }); }
		}
		for (const connector of this.connectors) {
			const previous = [...items.values()].find(item => normalize(item.name) === normalize(connector.name) || item.endpoint && item.endpoint.replace(/\/$/, '') === connector.url?.replace(/\/$/, ''));
			const key = normalize(previous?.name ?? connector.name);
			items.set(key, { ...previous, id: previous?.id ?? `connector-${connector.id}`, name: previous?.name ?? connector.name, description: previous?.description ?? connector.description, connector, endpoint: connector.url ?? previous?.endpoint });
		}
		return [...items.values()];
	}

	private render(): void {
		this.heading.textContent = this.tab === 'plugins' ? 'Plugins' : 'Skills';
		this.subtitle.textContent = this.tab === 'plugins' ? 'Connect plugins to let CleanSlate work across your tools' : 'Reusable skills from Claude, Codex, and your projects';
		this.searchInput.placeholder = this.tab === 'plugins' ? 'Search plugins' : 'Search skills';
		this.searchInput.setAttribute('aria-label', this.searchInput.placeholder);
		this.renderStatus();
		this.renderContent();
	}

	private renderContent(): void {
		dom.clearNode(this.content);
		const navigation = dom.append(this.content, dom.$('.cleanSlate-plugins-tabs.cleanSlate-plugins-navigation'));
		for (const [tab, label] of [['plugins', 'Plugins'], ['skills', 'Skills']] as const) {
			const button = this.button(navigation, label, 'cleanSlate-plugins-tab', () => this.setTab(tab));
			button.setAttribute('aria-pressed', String(this.tab === tab));
			button.setAttribute('aria-selected', String(this.tab === tab));
		}
		if (this.tab === 'plugins') {
			if (this.loading) { this.renderLoading(); return; }
			const items = this.items().filter(item => (this.source === 'all' || item.entry?.source === this.source || this.source === 'cleanslate' && item.endpoint)
				&& `${item.name} ${item.description}`.toLowerCase().includes(this.search.toLowerCase()));
			if (!items.length) { this.empty('No plugins found', 'Try another search or add your own connector.'); return; }
			const primary = items.filter(item => item.cloud || item.id === 'musclememory');
			const others = items.filter(item => !primary.includes(item));
			this.pluginSection('Available', primary);
			this.pluginSection(primary.length ? 'From your agents' : 'Plugins', others);
		} else {
			const filters = dom.append(this.content, dom.$('.cleanSlate-plugins-tabs'));
			for (const [value, label] of [['all', 'All skills'], ['claude', 'Claude'], ['codex', 'Codex']] as const) {
				const button = this.button(filters, label, 'cleanSlate-plugins-tab', () => { this.source = value; this.renderContent(); });
				button.setAttribute('aria-pressed', String(this.source === value));
				button.setAttribute('aria-selected', String(this.source === value));
			}
			if (this.loading) { this.renderLoading(); return; }
			const discoveredSkills = this.data.entries.filter(entry => entry.kind === 'skill');
			if (!discoveredSkills.length && this.discoveryError !== undefined) { this.empty('Could not load skills', 'Refresh to try again.'); return; }
			const skills = discoveredSkills.filter(entry => (this.source === 'all' || entry.source === this.source)
				&& `${entry.name} ${entry.description}`.toLowerCase().includes(this.search.toLowerCase()));
			if (!skills.length) { this.empty('No skills found', this.search ? 'Try a different search.' : 'Installed Claude and Codex skills appear automatically. Create a skill to add your own workflow.'); return; }
			for (const [label, entries] of [['Project skills', skills.filter(entry => entry.scope === 'project')], ['Your skills', skills.filter(entry => entry.scope !== 'project')]] as const) {
				if (!entries.length) { continue; }
				const grid = this.section(label);
				for (const skill of entries) { this.row(grid, { id: skill.id, name: skill.name, description: skill.description, entry: skill }, () => this.openSkill(skill)); }
			}
		}
	}
	private renderLoading(): void {
		const grid = this.section(this.tab === 'skills' ? 'Your skills' : 'Available');
		grid.parentElement?.setAttribute('aria-hidden', 'true');
		for (let index = 0; index < 6; index++) {
			const row = dom.append(grid, dom.$('.cleanSlate-plugin-row.cleanSlate-plugin-skeleton-row'));
			dom.append(row, dom.$('span.cleanSlate-plugin-skeleton.cleanSlate-plugin-skeleton-icon'));
			const copy = dom.append(row, dom.$('span.cleanSlate-plugin-skeleton-copy'));
			dom.append(copy, dom.$('span.cleanSlate-plugin-skeleton.cleanSlate-plugin-skeleton-title'));
			dom.append(copy, dom.$('span.cleanSlate-plugin-skeleton.cleanSlate-plugin-skeleton-description'));
		}
	}
	private empty(title: string, description: string): void { const empty = dom.append(this.content, dom.$('.cleanSlate-plugins-empty')); dom.append(empty, dom.$('strong')).textContent = title; dom.append(empty, dom.$('div')).textContent = description; }
	private section(title: string): HTMLElement {
		const section = dom.append(this.content, dom.$('section.cleanSlate-plugins-section'));
		dom.append(section, dom.$('h2')).textContent = title;
		return dom.append(section, dom.$('.cleanSlate-plugins-grid'));
	}
	private pluginSection(title: string, items: readonly PluginItem[]): void {
		if (!items.length) { return; }
		const grid = this.section(title); for (const item of items) { this.row(grid, item, () => this.openPlugin(item)); }
	}
	private row(parent: HTMLElement, item: PluginItem, open: () => void): void {
		const row = dom.append(parent, dom.$('.cleanSlate-plugin-row'));
		const info = this.button(row, '', 'cleanSlate-plugin-info', open); info.setAttribute('aria-label', `Open ${item.name}`);
		this.logo(info, item.entry?.kind === 'skill' ? 'skill' : item.name);
		const copy = dom.append(info, dom.$('span.cleanSlate-plugin-copy'));
		dom.append(copy, dom.$('strong')).textContent = item.name;
		const description = dom.append(copy, dom.$('small')); description.textContent = item.description; description.title = item.description;
		if (item.connector?.state === 'connected' || item.cloud?.status === 'connected') {
			dom.append(info, dom.$('span.connection-dot', { 'aria-hidden': 'true', title: 'Connected' }));
			info.setAttribute('aria-description', 'Connected');
		}
	}
	private logo(parent: HTMLElement, name: string): void {
		const host = dom.append(parent, dom.$('span.cleanSlate-plugin-logo')); host.setAttribute('aria-hidden', 'true');
		const key = normalize(name);
		const asset = ['github', 'notion', 'linear', 'slack', 'musclememory', 'google', 'zoho', 'shopify', 'autodesk', 'revit'].find(known => key.includes(known));
		if (asset) {
			const img = dom.append(host, dom.$('img')) as HTMLImageElement;
			img.alt = ''; img.src = FileAccess.asBrowserUri(`vs/workbench/contrib/cleanSlate/browser/media/plugins/${asset}.${['musclememory', 'google'].includes(asset) ? 'png' : 'svg'}`).toString(true);
			if (asset === 'github') { host.classList.add('brand-monochrome'); }
		} else if (key === 'skill') { this.icon(host, Codicon.package); }
		else { this.icon(host, key.includes('mail') ? Codicon.mail : key.includes('drive') ? Codicon.cloud : Codicon.plug); }
	}

	private showMenu(kind: 'add' | 'options'): void {
		if (this.menu) { this.closeMenu(); return; }
		this.menu = dom.append(this.toolbar, dom.$('.cleanSlate-plugin-menu')); this.menu.setAttribute('role', 'menu');
		const option = (label: string, action: () => void) => { const button = this.button(this.menu!, label, 'cleanSlate-plugin-menu-item', () => { this.closeMenu(); action(); }); button.setAttribute('role', 'menuitem'); };
		if (kind === 'add') { option('Add connector', () => this.connectorForm()); option('Create skill', () => this.skillForm()); }
		else {
			for (const [source, label] of [['all', 'All agents'], ['claude', 'Claude'], ['codex', 'Codex'], ['cleanslate', 'CleanSlate']] as const) { option(label, () => { this.source = source; this.renderContent(); }); }
		}
		this.menu.querySelector<HTMLButtonElement>('button')?.focus();
	}
	private closeMenu(): void { this.menu?.remove(); this.menu = undefined; }
	private dialog(title: string, name?: string): HTMLElement {
		this.closeMenu(); this.closeModal();
		this.previousFocus = this.parent.ownerDocument.activeElement as HTMLElement;
		if (this.previousFocus === this.parent.ownerDocument.body) { this.previousFocus = this.toolbar.querySelector<HTMLElement>('.cleanSlate-plugin-add') ?? this.previousFocus; }
		this.modal = dom.append(this.root, dom.$('.cleanSlate-plugin-dialog-backdrop'));
		const dialog = dom.append(this.modal, dom.$('section.cleanSlate-plugin-dialog'));
		dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', 'true'); dialog.setAttribute('aria-label', title);
		const header = dom.append(dialog, dom.$('.cleanSlate-plugin-dialog-header'));
		this.logo(header, name ?? 'connector');
		dom.append(header, dom.$('h2')).textContent = title;
		this.iconButton(header, 'Close', Codicon.close, () => this.closeModal());
		this.modal.onpointerdown = event => { if (event.target === this.modal) { this.closeModal(); } };
		dialog.querySelector<HTMLButtonElement>('button')?.focus();
		return dialog;
	}
	private closeModal(): void { this.modal?.remove(); this.modal = undefined; this.previousFocus?.focus(); }
	private alert(parent: HTMLElement): HTMLElement { const alert = dom.append(parent, dom.$('div')); alert.setAttribute('role', 'alert'); return alert; }
	private field(parent: HTMLElement, label: string, value = '', multiline = false): HTMLInputElement | HTMLTextAreaElement {
		const field = dom.append(parent, dom.$('label.cleanSlate-plugin-field')); dom.append(field, dom.$('span')).textContent = label;
		const input = dom.append(field, dom.$(multiline ? 'textarea' : 'input')) as HTMLInputElement | HTMLTextAreaElement;
		input.value = value; input.setAttribute('aria-label', label); return input;
	}
	private async afterChange(): Promise<void> { await this.load(); }
	private connectorForm(item?: PluginItem, refresh = () => this.afterChange()): void {
		const dialog = this.dialog(item ? `Connect ${item.name}` : 'Add connector', item?.name);
		dom.append(dialog, dom.$('p')).textContent = item?.id === 'musclememory' ? 'Reuse skills across your agents with MuscleMemory. You’ll enter your access token when you connect.' : 'Connect your tools to CleanSlate. You’ll sign in if the service requires it.';
		const form = dom.append(dialog, dom.$('form.cleanSlate-plugin-form')) as HTMLFormElement;
		const name = this.field(form, 'Name', item?.name ?? '');
		const url = this.field(form, 'Server URL', item?.endpoint ?? '');
		name.placeholder = 'e.g., Team tools';
		url.placeholder = 'https://example.com/mcp';
		(url as HTMLInputElement).type = 'url';
		const checkbox = dom.append(form, dom.$('label.cleanSlate-plugin-checkbox'));
		const token = dom.append(checkbox, dom.$('input')) as HTMLInputElement; token.type = 'checkbox'; token.checked = item?.id === 'musclememory';
		dom.append(checkbox, dom.$('span')).textContent = 'Authenticate with an access token';
		const alert = this.alert(form);
		const actions = dom.append(form, dom.$('.cleanSlate-plugin-dialog-actions'));
		this.button(actions, 'Cancel', 'cleanSlate-plugin-secondary', () => this.closeModal());
		const connect = this.button(actions, 'Connect', 'cleanSlate-plugin-add', async () => {
			alert.textContent = '';
			if (!this.services) { throw new Error('Connections are unavailable on this host.'); }
			try { await this.services.connect({ name: name.value, url: url.value, useToken: token.checked }); }
			catch (error) { await refresh(); throw error; }
			this.closeModal(); await refresh();
		});
		form.onsubmit = event => { event.preventDefault(); if (!connect.disabled) { connect.click(); } };
		name.focus();
	}
	private openPlugin(item: PluginItem): void {
		const { detail, header, controls, feedback, content, error, close } = this.openPluginDetail(item);
		const isOpen = () => !this.disposed && this.pluginDetail === detail;
		let renderGeneration = 0;
		let clearLoading: (() => void) | undefined;
		const refresh = async () => {
			await this.afterChange();
			if (!isOpen()) { return; }
			const updated = this.items().find(entry => entry.id === item.id);
			if (!updated) { close(); return; }
			await render(updated);
			const document = detail.ownerDocument;
			if (isOpen() && !this.modal && document.activeElement === document.body) {
				const nextAction = controls.querySelector<HTMLElement>('.cleanSlate-plugin-detail-button') ?? detail.querySelector('h1');
				nextAction?.focus({ preventScroll: true });
			}
		};
		const render = async (plugin: PluginItem) => {
			const generation = ++renderGeneration;
			const isCurrent = () => isOpen() && generation === renderGeneration;
			clearLoading?.();
			clearLoading = undefined;
			const cloud = plugin.cloud;
			const services = this.services;
			error.textContent = '';
			let provider: ICleanSlatePluginDetails | undefined;
			let tools: readonly ICleanSlatePluginTool[] | undefined;
			if (cloud && services) {
				const finishLoading = clearLoading = this.renderPluginDetailLoading(detail, header, plugin.name);
				try {
					const currentTools = cloud.status === 'connected' ? this.loadPluginTools(cloud) : undefined;
					provider = await Promise.resolve().then(() => services.getPluginDetails(cloud)).catch(cause => {
						if (isCurrent()) { this.showError(cause); }
						return undefined;
					});
					if (isCurrent() && (provider?.connected ?? cloud.status === 'connected')) {
						tools = await (currentTools ?? this.loadPluginTools(cloud));
					}
				} finally {
					finishLoading();
					if (clearLoading === finishLoading) { clearLoading = undefined; }
				}
			}
			if (!isCurrent()) { return; }
			detail.setAttribute('aria-busy', 'false');
			this.renderPluginSections(content, plugin, provider, tools);
			this.renderPluginControls(controls, content, feedback, plugin, refresh, provider);
			if (this.managesMemory(plugin)) { await this.renderMemory(controls, content, isCurrent); }
		};
		void render(item);
	}

	private async loadPluginTools(plugin: ICleanSlateCatalogPlugin): Promise<readonly ICleanSlatePluginTool[] | undefined> {
		if (plugin.connection_type === 'local_mcp') { return undefined; }
		try {
			return await this.services?.getPluginTools?.(plugin);
		} catch {
			// Keep the catalog capabilities if the optional tool list is unavailable.
			return undefined;
		}
	}

	private renderPluginSections(content: HTMLElement, item: PluginItem, provider?: ICleanSlatePluginDetails, tools?: readonly ICleanSlatePluginTool[]): void {
		dom.clearNode(content);
		const section = (heading: string) => {
			const container = dom.append(content, dom.$('section.cleanSlate-plugin-detail-section'));
			dom.append(container, dom.$('h2')).textContent = heading;
			return container;
		};
		if (provider?.connected && provider.repositories) {
			const repositories = section('Repositories');
			if (provider.summary) { dom.append(repositories, dom.$('p')).textContent = provider.summary; }
			if (!provider.repositories.length) { dom.append(repositories, dom.$('p')).textContent = 'No repositories are currently available.'; }
			for (const repository of provider.repositories) {
				const row = this.button(repositories, '', 'cleanSlate-plugin-detail-row', () => this.services?.openGithubRepository(repository.full_name));
				this.icon(row, Codicon.repo);
				const copy = dom.append(row, dom.$('span.cleanSlate-plugin-detail-row-copy'));
				dom.append(copy, dom.$('span')).textContent = repository.full_name;
				dom.append(copy, dom.$('small')).textContent = `Default branch ${repository.default_branch}`;
				dom.append(row, dom.$('small')).textContent = repository.private ? 'Private' : 'Public';
				this.icon(row, Codicon.linkExternal);
			}
		}
		if (tools?.length) {
			this.renderPluginTools(section('Available tools'), tools);
		} else if (item.cloud?.capabilities?.length) {
			const capabilities = dom.append(content, dom.$('section.cleanSlate-plugin-detail-section'));
			dom.append(capabilities, dom.$('h2.cleanSlate-plugin-detail-capabilities-heading')).textContent = 'Capabilities';
			const list = dom.append(capabilities, dom.$('ul.cleanSlate-plugin-detail-capabilities', { role: 'list' }));
			for (const capability of item.cloud.capabilities) {
				dom.append(list, dom.$('li')).textContent = this.pluginDetailLabel(capability);
			}
		}
		const granted = Object.entries(provider?.permissions ?? {});
		if (granted.length) {
			const permissions = dom.append(section('Permissions'), dom.$('dl'));
			for (const [name, level] of granted) {
				const row = dom.append(permissions, dom.$('.cleanSlate-plugin-detail-row'));
				dom.append(row, dom.$('dt')).textContent = this.pluginDetailLabel(name);
				dom.append(row, dom.$('dd')).textContent = this.pluginDetailLabel(level);
			}
		}
		if (!this.managesMemory(item) && (item.endpoint || item.connector?.error || item.id === 'musclememory')) {
			const server = section('Connector');
			if (item.endpoint) { dom.append(server, dom.$('p')).textContent = item.endpoint; }
			if (item.connector?.error) { dom.append(server, dom.$('p.cleanSlate-plugin-detail-error')).textContent = item.connector.error; }
			if (item.id === 'musclememory') {
				const docs = this.button(server, 'About MuscleMemory', 'cleanSlate-plugin-detail-link.cleanSlate-plugin-detail-docs', () => this.services?.openDocs());
				this.icon(docs, Codicon.linkExternal);
			}
		}
		if (item.entry) {
			const entry = item.entry;
			const integration = section('Agent integration');
			const row = dom.append(integration, dom.$('.cleanSlate-plugin-detail-row'));
			const copy = dom.append(row, dom.$('span.cleanSlate-plugin-detail-row-copy'));
			dom.append(copy, dom.$('span')).textContent = agentName(entry.source);
			const state = entry.status === 'enabled' ? 'Enabled' : entry.status === 'disabled' ? 'Disabled' : 'Found on disk';
			dom.append(copy, dom.$('small')).textContent = entry.version ? state + ' · ' + entry.version : state;
			if (entry.path) { this.button(row, 'Open plugin', 'cleanSlate-plugin-detail-link', () => this.services?.openPath(entry.path!)); }
			const bundled = this.data.entries.filter(skill => skill.kind === 'skill' && skill.pluginId === entry.id);
			if (bundled.length) {
				const skills = section('Included skills');
				for (const skill of bundled) {
					this.row(skills, { id: skill.id, name: skill.name, description: skill.description, entry: skill }, () => this.openSkill(skill));
				}
			}
		}
	}

	private renderPluginTools(section: HTMLElement, tools: readonly ICleanSlatePluginTool[]): void {
		const list = dom.append(section, dom.$('ul.cleanSlate-plugin-detail-tools', { role: 'list' }));
		for (const tool of tools) {
			const row = dom.append(list, dom.$('li.cleanSlate-plugin-detail-row'));
			const copy = dom.append(row, dom.$('div.cleanSlate-plugin-detail-row-copy'));
			dom.append(copy, dom.$('span')).textContent = this.pluginDetailLabel(tool.name);
			if (tool.description) { dom.append(copy, dom.$('p')).textContent = tool.description; }
			if (tool.readOnly) { dom.append(row, dom.$('small')).textContent = 'Read only'; }
		}
	}

	private renderPluginDetailLoading(detail: HTMLElement, header: HTMLElement, name: string): () => void {
		detail.setAttribute('aria-busy', 'true');
		const status = dom.append(detail, dom.$('.cleanSlate-plugins-status.is-loading', { role: 'status' }));
		status.textContent = `Loading ${name}…`;
		const headerLoading = dom.append(header, dom.$('.cleanSlate-plugin-detail-header-loading', { 'aria-hidden': 'true' }));
		dom.append(headerLoading, dom.$('span.cleanSlate-plugin-skeleton.cleanSlate-plugin-detail-skeleton-status'));
		dom.append(headerLoading, dom.$('span.cleanSlate-plugin-skeleton.cleanSlate-plugin-detail-skeleton-button'));
		const loading = dom.append(detail, dom.$('.cleanSlate-plugin-detail-loading', { 'aria-hidden': 'true' }));
		dom.append(loading, dom.$('span.cleanSlate-plugin-skeleton.cleanSlate-plugin-detail-skeleton-heading'));
		for (let index = 0; index < 3; index++) {
			const row = dom.append(loading, dom.$('.cleanSlate-plugin-detail-row'));
			const copy = dom.append(row, dom.$('span.cleanSlate-plugin-skeleton-copy'));
			dom.append(copy, dom.$('span.cleanSlate-plugin-skeleton.cleanSlate-plugin-skeleton-title'));
			dom.append(copy, dom.$('span.cleanSlate-plugin-skeleton.cleanSlate-plugin-skeleton-description'));
		}
		return () => { headerLoading.remove(); loading.remove(); status.remove(); };
	}

	private pluginDetailLabel(value: string): string {
		return value.replace(/[_-]+/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase()).replace(/\b(?:Crm|Api|Url|Mcp)\b/g, word => word.toUpperCase());
	}

	private renderPluginControls(host: HTMLElement, content: HTMLElement, feedback: HTMLElement, item: PluginItem, refresh: () => Promise<void>, provider?: ICleanSlatePluginDetails): void {
		dom.clearNode(host);
		const notices = feedback.parentElement!;
		content.before(notices);
		if (this.managesMemory(item)) { return; }
		const { cloud, connector, endpoint } = item;
		const isLocal = !!(connector || endpoint || cloud?.connection_type === 'local_mcp');
		if (!isLocal && !cloud) { return; }
		const connected = isLocal ? connector?.state === 'connected' : provider?.connected ?? cloud?.status === 'connected';
		if (connected) { dom.clearNode(feedback); }
		const state = dom.append(host, dom.$('.cleanSlate-plugin-detail-state'));
		const status = dom.append(state, dom.$('span.cleanSlate-plugin-detail-status'));
		const dot = dom.append(status, dom.$('span.cleanSlate-plugin-detail-dot', { 'aria-hidden': 'true' }));
		dot.classList.toggle('connected', connected);
		dot.classList.toggle('error', connector?.state === 'error');
		const label = connected ? 'Connected' : connector?.state === 'error' ? 'Connection failed' : connector ? 'Configured' : 'Not connected';
		const toolCount = connected && connector ? ` · ${connector.toolCount} ${connector.toolCount === 1 ? 'tool' : 'tools'}` : '';
		const text = dom.append(status, dom.$('span'));
		if (!isLocal && connected && provider?.account) {
			text.textContent = 'Connected as ';
			dom.append(text, dom.$('span.cleanSlate-plugin-detail-account')).textContent = provider.account;
		} else {
			text.textContent = label + toolCount;
		}
		if (provider?.summary && !provider.repositories) { dom.append(state, dom.$('small')).textContent = provider.summary; }

		const actions = dom.append(host, dom.$('.cleanSlate-plugin-detail-actions'));
		if (isLocal) {
			if (connector?.state === 'connected') {
				this.button(actions, 'Disconnect', 'cleanSlate-plugin-detail-button', async () => {
					await this.services?.disconnect(connector.id);
					await refresh();
				});
			} else if (endpoint) {
				this.button(actions, 'Connect', 'cleanSlate-plugin-detail-button.is-primary', () => this.connectorForm(item, refresh));
			}
			if (connector) {
				this.button(actions, 'Remove connector', 'cleanSlate-plugin-detail-link', async () => {
					await this.services?.removeConnector(connector.id);
					await refresh();
				});
			}
			return;
		}
		if (!cloud) { return; }
		if (connected && cloud.disconnect_path) {
			this.button(actions, 'Disconnect', 'cleanSlate-plugin-detail-button', async () => {
				await this.services?.disconnectPlugin(cloud);
				await refresh();
			});
		} else if (cloud.authorization_path) {
			let form: HTMLFormElement | undefined;
			if (!connected && cloud.requires_shop) {
				const connection = dom.$('section.cleanSlate-plugin-detail-section.cleanSlate-plugin-detail-connection');
				content.prepend(connection);
				dom.append(connection, dom.$('h2')).textContent = 'Connect your store';
				form = dom.append(connection, dom.$('form.cleanSlate-plugin-detail-shop'));
				connection.append(notices);
			}
			const shop = form ? this.field(form, 'Shop domain') : undefined;
			const button = this.button(form ?? actions, connected ? 'Manage connection' : 'Connect', connected ? 'cleanSlate-plugin-detail-button' : 'cleanSlate-plugin-detail-button.is-primary', async () => {
				await this.services?.authorizePlugin(cloud, shop?.value);
				if (!connected && actions.isConnected) {
					dom.clearNode(feedback);
					const notice = dom.append(feedback, dom.$('p', { role: 'status' }));
					notice.textContent = 'Finish connecting in your browser.';
					this.button(feedback, 'Refresh connection', 'cleanSlate-plugin-detail-link', refresh);
				}
			});
			if (connected) { this.icon(button, Codicon.linkExternal); }
			if (form && shop) {
				shop.placeholder = 'your-store.myshopify.com';
				const hint = dom.append(form, dom.$('small.cleanSlate-plugin-detail-shop-hint', { id: defaultGenerator.nextId() }));
				hint.textContent = 'Find it under Settings → Domains in Shopify admin.';
				shop.setAttribute('aria-describedby', hint.id);
				form.onsubmit = event => { event.preventDefault(); button.click(); };
			}
		}
	}

	/** CleanSlate runs MuscleMemory itself, unless the person connected a server of their own. */
	private managesMemory(item: PluginItem): boolean {
		return item.id === 'musclememory' && !item.connector && !!this.services?.memory;
	}

	private async renderMemory(host: HTMLElement, content: HTMLElement, isCurrent: () => boolean): Promise<void> {
		const about = dom.append(content, dom.$('section.cleanSlate-plugin-detail-section'));
		dom.append(about, dom.$('h2')).textContent = 'On this computer';
		dom.append(about, dom.$('p')).textContent = 'CleanSlate learns from sessions whose tests pass, and reuses what worked. A new skill is used after two more passing sessions and your approval in the dashboard. Each project keeps its own skills. They stay on this computer unless you turn on the web dashboard.';
		const space = dom.append(about, dom.$('p'));
		const aboutActions = dom.append(about, dom.$('.cleanSlate-plugin-detail-actions'));
		aboutActions.style.justifyContent = 'flex-start';
		const docs = this.button(aboutActions, 'About MuscleMemory', 'cleanSlate-plugin-detail-link', () => this.services?.openDocs());
		this.icon(docs, Codicon.linkExternal);

		const web = dom.append(content, dom.$('section.cleanSlate-plugin-detail-section'));
		dom.append(web, dom.$('h2')).textContent = 'Web dashboard';
		const webText = dom.append(web, dom.$('p', { role: 'status' }));
		const webActions = dom.append(web, dom.$('.cleanSlate-plugin-detail-actions'));
		webActions.style.justifyContent = 'flex-start';
		web.hidden = true;

		const state = dom.append(host, dom.$('.cleanSlate-plugin-detail-state'));
		const line = dom.append(state, dom.$('span.cleanSlate-plugin-detail-status', { role: 'status' }));
		const dot = dom.append(line, dom.$('span.cleanSlate-plugin-detail-dot', { 'aria-hidden': 'true' }));
		const text = dom.append(line, dom.$('span'));
		const actions = dom.append(host, dom.$('.cleanSlate-plugin-detail-actions'));
		const request = async (action: ILocalMemoryRequest['action']) => {
			const response = await this.services!.memory!(action);
			if (isCurrent()) { show(response.status); }
			return response;
		};
		let shown: string | undefined;
		let shownOnline: string | undefined;
		let remove: HTMLButtonElement | undefined;
		const showOnline = ({ state, online }: ILocalMemoryStatus) => {
			web.hidden = state !== 'on' && online.state !== 'on';
			const label = online.state === 'waiting'
				? online.code ? `Answer in your browser. It should show this code: ${online.code}${online.link ? `. If it did not open, go to ${online.link}` : ''}` : 'Opening your browser…'
				: online.state === 'on'
					? `Learned skills from this computer are saved to ${online.account ?? 'your account'}.${online.error ? ` ${online.error}. CleanSlate will try again.` : ''}`
					: online.error ?? 'See your skills from any browser. This uploads learned skills from every project on this computer, including the small pieces of code in them. Recorded sessions and your messages stay here. Your browser asks first.';
			if (webText.textContent !== label) { webText.textContent = label; }
			if (shownOnline === online.state) { return; }
			const focused = webActions.contains(webActions.ownerDocument.activeElement);
			shownOnline = online.state;
			dom.clearNode(webActions);
			if (online.state === 'on') {
				const open = this.button(webActions, 'Open web dashboard', 'cleanSlate-plugin-detail-button', () => this.services?.openWebMemory?.());
				this.icon(open, Codicon.linkExternal);
				this.button(webActions, 'Turn off web dashboard', 'cleanSlate-plugin-detail-link', () => this.confirmOnlineOff(async deleteCopy => { await request(deleteCopy ? 'onlineDelete' : 'onlineOff'); }));
			} else if (online.state === 'waiting') {
				this.button(webActions, 'Cancel sign-in', 'cleanSlate-plugin-detail-button', async () => { await request('onlineOff'); });
			} else {
				this.button(webActions, 'Turn on web dashboard', 'cleanSlate-plugin-detail-button', async () => { await request('onlineOn'); });
			}
			if (focused) { webActions.querySelector<HTMLButtonElement>('button')?.focus(); }
		};
		const show = (status: ILocalMemoryStatus) => {
			showOnline(status);
			const busy = status.state === 'installing' || status.state === 'starting';
			dot.classList.toggle('connected', status.state === 'on');
			dot.classList.toggle('error', status.state === 'error');
			const label = busy ? `${status.step ?? 'Starting'}…` : status.state === 'on' ? 'On' : status.state === 'error' ? status.error ?? 'Memory is not running.' : status.installed ? 'Off' : 'Not installed';
			if (text.textContent !== label) { text.textContent = label; }
			space.textContent = status.installed ? `Uses ${Math.max(1, Math.round(status.bytes / 1_000_000))} MB.` : 'Installing it downloads about 500 MB once.';
			if (busy || status.online.state === 'waiting') { setTimeout(() => { if (isCurrent()) { request('status').catch(error => { if (isCurrent()) { this.showError(error); } }); } }, 1000); }
			// Rebuilding the buttons only on a change keeps keyboard focus while progress updates.
			const view = `${status.state} ${status.installed} ${status.enabled} ${status.online.state === 'on'}`;
			if (shown === view) { return; }
			const focused = actions.contains(actions.ownerDocument.activeElement);
			shown = view;
			dom.clearNode(actions);
			if (status.state === 'on') {
				this.button(actions, 'Open dashboard', 'cleanSlate-plugin-detail-button.is-primary', async () => {
					const { dashboard } = await request('dashboard');
					if (dashboard) { await this.services?.openMemoryDashboard?.(dashboard); }
				});
			} else if (status.state === 'error') {
				this.button(actions, 'Try again', 'cleanSlate-plugin-detail-button.is-primary', async () => { await request(status.enabled ? 'enable' : 'install'); });
			}
			if (busy || status.enabled) {
				this.button(actions, busy ? 'Cancel' : 'Turn off', 'cleanSlate-plugin-detail-button', async () => { await request('disable'); });
			} else if (status.installed) {
				this.button(actions, 'Turn on', 'cleanSlate-plugin-detail-button.is-primary', async () => { await request('enable'); });
			} else if (status.state === 'off') {
				this.button(actions, 'Install', 'cleanSlate-plugin-detail-button.is-primary', async () => { await request('install'); });
			}
			if (status.installed && !busy) {
				this.button(actions, 'Uninstall', 'cleanSlate-plugin-detail-link', async () => { await request('uninstall'); });
			}
			if (focused) { actions.querySelector<HTMLButtonElement>('button')?.focus(); }
			remove?.remove();
			// Uninstalling keeps what was learned, so it can still be deleted afterwards.
			remove = !busy && (status.installed || status.bytes) ? this.button(aboutActions, 'Delete all memory', 'cleanSlate-plugin-detail-link', () => this.confirmDeleteMemory(status.online.state === 'on', async () => { await request('deleteAll'); })) : undefined;
		};
		await request('status');
	}

	private confirmOnlineOff(turnOff: (deleteCopy: boolean) => Promise<void>): void {
		const dialog = this.dialog('Turn off the web dashboard?', 'MuscleMemory');
		dom.append(dialog, dom.$('p')).textContent = 'This computer stops uploading. The skills on it stay here.';
		const label = dom.append(dialog, dom.$('label'));
		const box = dom.append(label, dom.$('input', { type: 'checkbox' })) as HTMLInputElement;
		label.append(' Also delete the skills it saved online');
		this.alert(dialog);
		const actions = dom.append(dialog, dom.$('.cleanSlate-plugin-dialog-actions'));
		this.button(actions, 'Cancel', 'cleanSlate-plugin-secondary', () => this.closeModal());
		this.button(actions, 'Turn off', 'cleanSlate-plugin-add', async () => { await turnOff(box.checked); this.closeModal(); });
	}

	private confirmDeleteMemory(online: boolean, remove: () => Promise<void>): void {
		const dialog = this.dialog('Delete all memory?', 'MuscleMemory');
		dom.append(dialog, dom.$('p')).textContent = 'This deletes every learned skill and recorded session on this computer, for all projects, and turns memory off. It can’t be undone.' + (online ? ' Skills saved online stay there until you delete them in the web dashboard.' : '');
		this.alert(dialog);
		const actions = dom.append(dialog, dom.$('.cleanSlate-plugin-dialog-actions'));
		this.button(actions, 'Cancel', 'cleanSlate-plugin-secondary', () => this.closeModal());
		this.button(actions, 'Delete', 'cleanSlate-plugin-add', async () => { await remove(); this.closeModal(); });
	}

	private openPluginDetail(item: PluginItem) {
		this.closeMenu();
		const scrollTop = this.main.scrollTop;
		const focused = this.parent.ownerDocument.activeElement;
		const openerLabel = (this.library.contains(focused) ? focused?.getAttribute('aria-label') : undefined) ?? `Open ${item.name}`;
		this.library.hidden = true;
		const detail = this.pluginDetail = dom.append(this.main, dom.$('.cleanSlate-plugin-detail'));
		detail.setAttribute('aria-busy', 'false');
		this.main.scrollTop = 0;
		const close = () => {
			this.pluginDetail = undefined;
			detail.remove();
			this.library.hidden = false;
			this.main.scrollTop = scrollTop;
			const opener = this.library.querySelector<HTMLElement>(`button[aria-label="${CSS.escape(openerLabel)}"]`);
			(opener ?? this.searchInput).focus({ preventScroll: true });
		};
		const back = this.button(detail, '', 'cleanSlate-plugin-detail-back', close);
		this.icon(back, Codicon.arrowLeft);
		dom.append(back, dom.$('span')).textContent = 'Plugins';

		const header = dom.append(detail, dom.$('header.cleanSlate-plugin-detail-header'));
		const identity = dom.append(header, dom.$('.cleanSlate-plugin-detail-identity'));
		this.logo(identity, item.name);
		const intro = dom.append(identity, dom.$('.cleanSlate-plugin-detail-intro'));
		const title = dom.append(intro, dom.$('h1'));
		title.textContent = item.name;
		title.tabIndex = -1;
		const capabilitySummary = item.cloud?.capabilities?.map(capability => this.pluginDetailLabel(capability)).join(', ');
		if (item.description && item.description.trim().toLowerCase() !== capabilitySummary?.toLowerCase()) {
			dom.append(intro, dom.$('p')).textContent = item.description;
		}
		const controls = dom.append(header, dom.$('.cleanSlate-plugin-detail-controls'));
		const notices = dom.append(detail, dom.$('div'));
		const feedback = dom.append(notices, dom.$('.cleanSlate-plugin-detail-feedback'));
		const error = this.alert(notices);
		const content = dom.append(detail, dom.$('.cleanSlate-plugin-detail-content'));
		title.focus();
		return { detail, header, controls, feedback, content, error, close };
	}
	private openSkill(skill: IAgentPluginEntry): void {
		const dialog = this.dialog(skill.name, 'skill');
		dom.append(dialog, dom.$('p')).textContent = skill.description;
		dom.append(dialog, dom.$('span.cleanSlate-plugin-state')).textContent = `${agentName(skill.source)} · ${skill.scope === 'project' ? 'Project' : 'Personal'} · ${skill.status === 'disabled' ? 'Disabled' : 'Available'}`;
		const actions = dom.append(dialog, dom.$('.cleanSlate-plugin-dialog-actions'));
		if (skill.path) { this.button(actions, 'Open skill', 'cleanSlate-plugin-add', () => this.services?.openPath(skill.path!)); }
		this.alert(dialog);
	}
	private skillForm(): void {
		const dialog = this.dialog('Create skill', 'skill');
		dom.append(dialog, dom.$('p')).textContent = 'Save instructions your agents can reuse in new chats.';
		const form = dom.append(dialog, dom.$('form.cleanSlate-plugin-form')) as HTMLFormElement;
		const name = this.field(form, 'Name'); const description = this.field(form, 'Description'); const instructions = this.field(form, 'Instructions', '', true);
		name.placeholder = 'e.g., Review a pull request';
		description.placeholder = 'When should this skill be used?';
		instructions.placeholder = 'Describe the steps your agent should follow…';
		this.alert(form);
		const actions = dom.append(form, dom.$('.cleanSlate-plugin-dialog-actions'));
		this.button(actions, 'Cancel', 'cleanSlate-plugin-secondary', () => this.closeModal());
		const create = this.button(actions, 'Create skill', 'cleanSlate-plugin-add', async () => {
			if (!this.services) { throw new Error('Skills are unavailable on this host.'); }
			await this.services.createSkill({ name: name.value, description: description.value, instructions: instructions.value });
			this.closeModal(); this.tab = 'skills'; this.source = 'all'; await this.afterChange();
		});
		form.onsubmit = event => { event.preventDefault(); if (!create.disabled) { create.click(); } };
		name.focus();
	}
}
