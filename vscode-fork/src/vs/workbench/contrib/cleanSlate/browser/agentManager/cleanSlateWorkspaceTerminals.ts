/*---------------------------------------------------------------------------------------------
 *  Copyright (c) CleanSlate. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as dom from '../../../../../base/browser/dom.js';
import { Direction, Grid, IView, Sizing } from '../../../../../base/browser/ui/grid/grid.js';
import { Codicon } from '../../../../../base/common/codicons.js';
import { Emitter, Event } from '../../../../../base/common/event.js';
import { Disposable, DisposableStore, IDisposable, MutableDisposable, toDisposable } from '../../../../../base/common/lifecycle.js';
import { extUri } from '../../../../../base/common/resources.js';
import { ThemeIcon } from '../../../../../base/common/themables.js';
import { URI } from '../../../../../base/common/uri.js';
import { generateUuid } from '../../../../../base/common/uuid.js';
import { localize } from '../../../../../nls.js';
import { FileOperationResult, IFileService, toFileOperationResult } from '../../../../../platform/files/common/files.js';
import { ILabelService } from '../../../../../platform/label/common/label.js';
import { ICommandDetectionCapability, ICwdDetectionCapability, TerminalCapability } from '../../../../../platform/terminal/common/capabilities/capabilities.js';
import { ITerminalInstance, ITerminalService } from '../../../terminal/browser/terminal.js';
import { CleanSlateAgentManagerThreadTabsView } from './cleanSlateAgentManagerThreadTabsView.js';
import { renderTerminalMark, terminalAgentFromCommand, terminalAgentFromTitle, terminalAgentLabel, terminalAgentSessionTitle, type TerminalAgent } from './cleanSlateTerminalIdentity.js';

interface ITerminalProject {
	readonly key: string;
	readonly label: string;
	readonly resolveCwd: () => Promise<URI | undefined>;
}

export interface IWorkspaceTerminalTabEntry {
	readonly id: string;
	readonly title: string;
	readonly paneCount: number;
	readonly selected: boolean;
	readonly agent?: TerminalAgent;
}

interface ITerminalProjectState extends ITerminalProject {
	readonly tabs: ITerminalTab[];
	nextTabId: number;
	activeTab: ITerminalTab | undefined;
}

interface ITerminalTab {
	readonly id: string;
	readonly number: number;
	readonly grid: Grid<TerminalPane>;
	readonly panes: Set<TerminalPane>;
	activePane: TerminalPane;
}

interface ITerminalPaneActions {
	readonly activate: () => void;
	readonly close: () => void;
	readonly split: (direction: Direction) => void;
	readonly toggleMaximized: () => void;
	readonly presentationChanged: () => void;
}

function addTerminalAction(parent: HTMLElement, icon: ThemeIcon, label: string): HTMLButtonElement {
	const button = dom.append(parent, dom.$<HTMLButtonElement>('button.cleanSlate-workspace-terminal-action'));
	button.type = 'button';
	button.title = label;
	button.setAttribute('aria-label', label);
	dom.append(button, dom.$(`span${ThemeIcon.asCSSSelector(icon)}`)).setAttribute('aria-hidden', 'true');
	return button;
}

async function findGitHead(files: IFileService, directory: URI): Promise<URI | undefined> {
	for (let current = directory; ;) {
		const git = URI.joinPath(current, '.git');
		try {
			if ((await files.stat(git)).isDirectory) {
				return URI.joinPath(git, 'HEAD');
			}
			// Linked worktrees and submodules keep their Git directory outside the checkout.
			const pointer = await files.readFile(git, { limits: { size: 8192 } });
			const path = /^gitdir: (.+)$/m.exec(pointer.value.toString())?.[1];
			return path ? URI.joinPath(extUri.resolvePath(current, path), 'HEAD') : undefined;
		} catch (error) {
			if (toFileOperationResult(error) !== FileOperationResult.FILE_NOT_FOUND) { return undefined; }
		}
		const parent = extUri.dirname(current);
		if (extUri.isEqual(parent, current)) { return undefined; }
		current = parent;
	}
}

function watchTerminalBranch(files: IFileService, directory: URI, onChange: (branch: string) => void): IDisposable {
	const store = new DisposableStore();
	void findGitHead(files, directory).then(head => {
		if (!head || store.isDisposed) { return; }
		// Watch the directory because Git replaces HEAD atomically when switching branches.
		const watcher = store.add(files.createWatcher(extUri.dirname(head), { recursive: false, excludes: [] }));
		let revision = 0;
		const update = async () => {
			const request = ++revision;
			const content = await files.readFile(head, { limits: { size: 8192 } }).catch(() => undefined);
			if (store.isDisposed || request !== revision) { return; }
			const value = content?.value.toString().trim() ?? '';
			const branch = /^ref: refs\/heads\/(.+)$/.exec(value)?.[1];
			const detached = /^[\da-f]{40}(?:[\da-f]{24})?$/i.test(value);
			onChange(branch ?? (detached ? localize('cleanSlate.workspaceTerminal.detachedHead', 'Detached HEAD') : ''));
		};
		store.add(watcher.onDidChange(event => {
			if (event.contains(head)) { void update(); }
		}));
		void update();
	}).catch(() => undefined);
	return store;
}

class TerminalPane extends Disposable implements IView {
	readonly element = dom.$('section.cleanSlate-workspace-terminal-pane');
	readonly minimumWidth = 140;
	readonly minimumHeight = 100;
	readonly maximumWidth = Number.POSITIVE_INFINITY;
	readonly maximumHeight = Number.POSITIVE_INFINITY;
	readonly onDidChange = Event.None;

	private readonly mark: HTMLElement;
	private readonly title: HTMLElement;
	private readonly directoryLabel: HTMLElement;
	private readonly branchLabel: HTMLElement;
	private readonly splitRightButton: HTMLButtonElement;
	private readonly splitDownButton: HTMLButtonElement;
	private readonly maximizeButton: HTMLButtonElement;
	private readonly closeButton: HTMLButtonElement;
	private readonly host: HTMLElement;
	private readonly status: HTMLElement;
	private terminal: ITerminalInstance | undefined;
	private visible = false;
	private focusOnAttach = false;
	private _agent: TerminalAgent | undefined;
	private _sessionTitle: string | undefined;

	get agent(): TerminalAgent | undefined { return this._agent; }
	get sessionTitle(): string | undefined { return this._sessionTitle; }

	constructor() {
		super();
		const header = dom.append(this.element, dom.$('.cleanSlate-workspace-terminal-pane-header'));
		this.mark = dom.append(header, dom.$('span.cleanSlate-terminal-mark'));
		this.mark.setAttribute('aria-hidden', 'true');
		renderTerminalMark(this.mark, undefined);
		this.title = dom.append(header, dom.$('span.cleanSlate-workspace-terminal-pane-title'));
		this.title.textContent = localize('cleanSlate.workspaceTerminal.shell', 'Shell');
		const context = dom.append(header, dom.$('.cleanSlate-workspace-terminal-pane-context'));
		const directory = dom.append(context, dom.$('span.cleanSlate-workspace-terminal-pane-directory'));
		this.directoryLabel = dom.append(directory, dom.$('bdi', { dir: 'ltr' }));
		this.branchLabel = dom.append(context, dom.$('bdi.cleanSlate-workspace-terminal-pane-branch', { dir: 'ltr' }));
		const actions = dom.append(header, dom.$('.cleanSlate-workspace-terminal-pane-actions'));
		this.splitRightButton = addTerminalAction(actions, Codicon.splitHorizontal, localize('cleanSlate.workspaceTerminal.splitRight', 'Split right'));
		this.splitDownButton = addTerminalAction(actions, Codicon.splitVertical, localize('cleanSlate.workspaceTerminal.splitDown', 'Split down'));
		this.maximizeButton = addTerminalAction(actions, Codicon.screenFull, localize('cleanSlate.workspaceTerminal.maximizePane', 'Maximize pane'));
		this.maximizeButton.hidden = true;
		this.closeButton = addTerminalAction(actions, Codicon.close, localize('cleanSlate.workspaceTerminal.closePane', 'Close pane'));
		this.host = dom.append(this.element, dom.$('.cleanSlate-workspace-terminal-host.terminal-editor'));
		this.status = dom.append(this.host, dom.$('.cleanSlate-workspace-terminal-status'));
		this.status.setAttribute('role', 'status');
		this.status.textContent = localize('cleanSlate.workspaceTerminal.starting', 'Starting terminal…');
	}

	async start(terminalService: ITerminalService, project: ITerminalProject, labels: ILabelService, files: IFileService, actions: ITerminalPaneActions): Promise<void> {
		this._register(dom.addDisposableListener(this.element, 'pointerdown', actions.activate));
		this._register(dom.addDisposableListener(this.splitRightButton, 'click', () => actions.split(Direction.Right)));
		this._register(dom.addDisposableListener(this.splitDownButton, 'click', () => actions.split(Direction.Down)));
		this._register(dom.addDisposableListener(this.maximizeButton, 'click', actions.toggleMaximized));
		this._register(dom.addDisposableListener(this.closeButton, 'click', actions.close));
		try {
			const cwd = await project.resolveCwd();
			if (this._store.isDisposed) {
				return;
			}
			const terminal = await terminalService.createTerminal({
				cwd,
				config: { hideFromUser: true, isFeatureTerminal: true, forceShellIntegration: true, useShellEnvironment: true }
			});
			if (this._store.isDisposed) {
				terminal.dispose();
				return;
			}
			if (terminal.isDisposed) {
				actions.close();
				return;
			}
			this._register(terminal.onDisposed(actions.close));
			this._register(terminal.onDidFocus(actions.activate));
			this.terminal = this._register(terminal);
			this.bindTitle(terminal, actions.presentationChanged);
			this.bindDirectory(terminal, cwd, labels, files);
			this.status.remove();
			this.attach();
		} catch (error) {
			if (!this._store.isDisposed) {
				this.status.textContent = localize('cleanSlate.workspaceTerminal.startFailed', 'Could not start the terminal.');
				this.status.title = error instanceof Error ? error.message : String(error);
			}
		}
	}

	private bindTitle(terminal: ITerminalInstance, onChange: () => void): void {
		const commands = this._register(new MutableDisposable<DisposableStore>());
		let commandAgent: TerminalAgent | undefined;
		let sequence = terminal.sequence?.trim() ?? '';
		const updateTitle = () => {
			const agent = commandAgent ?? terminalAgentFromTitle(sequence)
				?? (commands.value ? undefined : terminalAgentFromCommand(terminal.processName));
			const sessionTitle = agent && terminalAgentSessionTitle(agent, sequence);
			if (this._agent === agent && this._sessionTitle === sessionTitle) { return; }
			this._agent = agent;
			this._sessionTitle = sessionTitle;
			renderTerminalMark(this.mark, agent);
			this.title.textContent = agent ? terminalAgentLabel(agent) : localize('cleanSlate.workspaceTerminal.shell', 'Shell');
			onChange();
		};
		this._register(terminal.onTitleChanged(updateTitle));
		void terminal.xtermReadyPromise.then(xterm => {
			if (!xterm || this._store.isDisposed) { return; }
			this._register(xterm.raw.onTitleChange(title => {
				sequence = title.replace(/[\r\n\t]/g, ' ').trim();
				updateTitle();
			}));
		});
		const bindCommands = (capability: ICommandDetectionCapability) => {
			const listeners = new DisposableStore();
			listeners.add(capability.onCommandExecuted(command => {
				commandAgent = terminalAgentFromCommand(command.command);
				if (commandAgent) { sequence = ''; }
				updateTitle();
			}));
			listeners.add(capability.onCommandFinished(() => {
				if (commandAgent) { sequence = ''; }
				commandAgent = undefined;
				updateTitle();
			}));
			commands.value = listeners;
			commandAgent = terminalAgentFromCommand(capability.executingCommand);
			updateTitle();
		};
		this._register(terminal.capabilities.onDidAddCommandDetectionCapability(bindCommands));
		this._register(terminal.capabilities.onDidRemoveCommandDetectionCapability(() => {
			commands.clear();
			commandAgent = undefined;
			updateTitle();
		}));
		const commandDetection = terminal.capabilities.get(TerminalCapability.CommandDetection);
		if (commandDetection) { bindCommands(commandDetection); }
		else { updateTitle(); }
	}

	private bindDirectory(terminal: ITerminalInstance, initialCwd: URI | undefined, labels: ILabelService, files: IFileService): void {
		let directory: URI | undefined;
		const branch = this._register(new MutableDisposable<IDisposable>());
		const setDirectory = (resource: URI) => {
			if (extUri.isEqual(resource, directory)) { return; }
			directory = resource;
			const label = labels.getUriLabel(resource);
			this.directoryLabel.textContent = label;
			this.directoryLabel.title = label;
			this.branchLabel.textContent = '';
			this.branchLabel.title = '';
			branch.value = watchTerminalBranch(files, resource, name => {
				this.branchLabel.textContent = name;
				this.branchLabel.title = name;
			});
		};
		if (initialCwd) {
			setDirectory(initialCwd);
		} else if (!terminal.remoteAuthority) {
			void terminal.processReady.then(() => terminal.getInitialCwd()).then(path => {
				if (path && !directory && !this._store.isDisposed) { setDirectory(URI.file(path)); }
			}).catch(() => undefined);
		}
		let revision = 0;
		const refreshDirectory = () => {
			const request = ++revision;
			void terminal.getCwdResource().then(resource => {
				if (resource && !this._store.isDisposed && request === revision) { setDirectory(resource); }
			}).catch(() => undefined);
		};
		const cwd = this._register(new MutableDisposable<IDisposable>());
		const bindCwd = (capability: ICwdDetectionCapability) => {
			cwd.value = capability.onDidChangeCwd(refreshDirectory);
			refreshDirectory();
		};
		this._register(terminal.capabilities.onDidAddCwdDetectionCapability(bindCwd));
		this._register(terminal.capabilities.onDidRemoveCwdDetectionCapability(() => cwd.clear()));
		const cwdDetection = terminal.capabilities.get(TerminalCapability.CwdDetection);
		if (cwdDetection) { bindCwd(cwdDetection); }
		else { refreshDirectory(); }
	}

	setActive(active: boolean): void {
		this.element.classList.toggle('active', active);
		if (!active) {
			this.focusOnAttach = false;
		}
	}

	setMaximized(canMaximize: boolean, maximized: boolean): void {
		const label = maximized
			? localize('cleanSlate.workspaceTerminal.restorePane', 'Restore pane')
			: localize('cleanSlate.workspaceTerminal.maximizePane', 'Maximize pane');
		this.maximizeButton.hidden = !canMaximize;
		this.maximizeButton.title = label;
		this.maximizeButton.setAttribute('aria-label', label);
		this.maximizeButton.firstElementChild!.className = ThemeIcon.asClassName(maximized ? Codicon.screenNormal : Codicon.screenFull);
	}

	setDisplayed(visible: boolean): void {
		if (this.visible === visible) {
			return;
		}
		this.visible = visible;
		if (visible) {
			this.attach();
		} else {
			this.focusOnAttach = false;
			if (this.terminal && !this.terminal.isDisposed) {
				this.terminal.setVisible(false);
				this.terminal.detachFromElement();
			}
		}
	}

	private attach(): void {
		if (!this.visible || !this.terminal || !this.host.isConnected) {
			return;
		}
		this.terminal.attachToElement(this.host);
		this.terminal.setVisible(true);
		this.layout();
		if (this.focusOnAttach) {
			this.focusOnAttach = false;
			this.terminal.focus();
		}
	}

	layout(): void {
		const { clientWidth, clientHeight } = this.host;
		if (this.visible && clientWidth > 0 && clientHeight > 0) {
			this.terminal?.layout({ width: clientWidth, height: clientHeight });
		}
	}

	focus(): void {
		if (this.terminal) {
			this.terminal.focus();
		} else {
			this.focusOnAttach = true;
		}
	}

	override dispose(): void {
		this.setDisplayed(false);
		this.element.remove();
		super.dispose();
	}
}

/** Keeps each project's terminal instances and split geometry independent of the mounted view. */
export class CleanSlateWorkspaceTerminals extends Disposable {
	private readonly element = dom.$('section.cleanSlate-workspace-terminals');
	private readonly toolbar = dom.$('.cleanSlate-workspace-terminal-toolbar');
	private readonly projectButton: HTMLButtonElement;
	private readonly projectTitle: HTMLElement;
	private readonly tabs: HTMLElement;
	private readonly viewport: HTMLElement;
	private readonly empty: HTMLElement;
	private readonly newTabButton: HTMLButtonElement;
	private readonly tabsView = new CleanSlateAgentManagerThreadTabsView();
	private readonly projects = new Map<string, ITerminalProjectState>();
	private readonly onDidChangeTabsEmitter = this._register(new Emitter<void>());
	readonly onDidChangeTabs = this.onDidChangeTabsEmitter.event;
	private project: ITerminalProjectState | undefined;
	private renderedTab: ITerminalTab | undefined;

	constructor(
		private readonly terminalService: ITerminalService,
		private readonly labels: ILabelService,
		private readonly files: IFileService,
		openProjects: (anchor: HTMLElement) => void,
		openChats: () => void
	) {
		super();
		this.element.hidden = true;
		this.toolbar.hidden = true;
		this.element.setAttribute('aria-label', localize('cleanSlate.workspaceTerminal.region', 'Project terminals'));
		this.projectButton = dom.append(this.toolbar, dom.$<HTMLButtonElement>('button.cleanSlate-workspace-terminal-project'));
		this.projectButton.type = 'button';
		this.projectButton.setAttribute('aria-haspopup', 'dialog');
		dom.append(this.projectButton, dom.$(`span${ThemeIcon.asCSSSelector(Codicon.repo)}`)).setAttribute('aria-hidden', 'true');
		this.projectTitle = dom.append(this.projectButton, dom.$('span.cleanSlate-workspace-terminal-project-title'));
		dom.append(this.projectButton, dom.$(`span${ThemeIcon.asCSSSelector(Codicon.chevronDown)}`)).setAttribute('aria-hidden', 'true');
		this._register(dom.addDisposableListener(this.projectButton, 'click', () => openProjects(this.projectButton)));
		this.tabs = dom.append(this.toolbar, dom.$('.cleanSlate-agent-manager-thread-tabs.cleanSlate-workspace-terminal-tabs'));
		this.tabs.setAttribute('role', 'tablist');
		this.tabs.setAttribute('aria-label', localize('cleanSlate.workspaceTerminal.tabs', 'Terminal tabs'));
		this.newTabButton = addTerminalAction(this.toolbar, Codicon.add, localize('cleanSlate.workspaceTerminal.newTab', 'New terminal tab'));
		this._register(dom.addDisposableListener(this.newTabButton, 'click', () => this.newTab()?.focus()));
		const actions = dom.append(this.toolbar, dom.$('.cleanSlate-workspace-terminal-actions'));
		const chats = addTerminalAction(actions, Codicon.commentDiscussion, localize('cleanSlate.workspaceTerminal.backToChats', 'Back to chats'));
		this._register(dom.addDisposableListener(chats, 'click', openChats));
		this.viewport = dom.append(this.element, dom.$('.cleanSlate-workspace-terminal-viewport'));
		this.viewport.id = `cleanslate-terminal-panes-${generateUuid()}`;
		this.viewport.setAttribute('role', 'tabpanel');
		this.viewport.setAttribute('aria-label', localize('cleanSlate.workspaceTerminal.panes', 'Terminal panes'));
		this.empty = dom.$('.cleanSlate-workspace-terminal-status');
		this.empty.textContent = localize('cleanSlate.workspaceTerminal.empty', 'No terminals in this project');
		const observer = new ResizeObserver(() => this.layout());
		observer.observe(this.viewport);
		this._register(toDisposable(() => observer.disconnect()));
	}

	mount(parent: HTMLElement, titlebar: HTMLElement): void {
		parent.appendChild(this.element);
		titlebar.appendChild(this.toolbar);
	}

	getProjectTabs(key: string): readonly IWorkspaceTerminalTabEntry[] {
		const project = this.projects.get(key);
		return project?.tabs.map(tab => ({
			id: tab.id,
			title: tab.activePane.sessionTitle ?? localize('cleanSlate.workspaceTerminal.tabTitle', 'Terminal {0}', tab.number),
			paneCount: tab.panes.size,
			selected: this.project === project && project.activeTab === tab,
			agent: tab.activePane.agent
		})) ?? [];
	}

	show(project: ITerminalProject, tabId?: string): void {
		const previous = this.project;
		const wasHidden = this.element.hidden;
		this.element.hidden = false;
		this.toolbar.hidden = false;
		this.projectTitle.textContent = project.label;
		this.projectButton.title = localize('cleanSlate.workspaceTerminal.switchProject', 'Switch project from {0}', project.label);
		this.projectButton.setAttribute('aria-label', this.projectButton.title);
		this.project = this.projects.get(project.key);
		if (!this.project) {
			this.project = { ...project, tabs: [], nextTabId: 1, activeTab: undefined };
			this.projects.set(project.key, this.project);
			this.newTab();
		} else {
			const tab = tabId === undefined ? this.project.activeTab : this.project.tabs.find(candidate => candidate.id === tabId);
			const tabChanged = !!tab && this.project.activeTab !== tab;
			if (tabChanged) {
				this.project.activeTab = tab;
			}
			if (wasHidden || previous !== this.project || tabChanged) {
				this.render();
			}
		}
	}

	hide(): void {
		this.setRenderedTab(undefined);
		this.element.hidden = true;
		this.toolbar.hidden = true;
	}

	focus(): void {
		if (this.renderedTab) {
			this.renderedTab.activePane.focus();
		} else if (!this.element.hidden) {
			this.newTabButton.focus();
		}
	}

	private newTab(): TerminalPane | undefined {
		const project = this.project;
		if (!project) {
			return undefined;
		}
		const usedNumbers = new Set(project.tabs.map(tab => tab.number));
		let number = 1;
		while (usedNumbers.has(number)) {
			number++;
		}
		const pane = new TerminalPane();
		const tab: ITerminalTab = {
			id: String(project.nextTabId++),
			number,
			grid: new Grid(pane),
			panes: new Set([pane]),
			activePane: pane
		};
		pane.setActive(true);
		project.tabs.push(tab);
		project.activeTab = tab;
		this.render();
		this.startPane(project, tab, pane);
		return pane;
	}

	private splitPane(project: ITerminalProjectState, tab: ITerminalTab, reference: TerminalPane, direction: Direction): void {
		tab.grid.exitMaximizedView();
		const pane = new TerminalPane();
		tab.grid.addView(pane, Sizing.Split, reference, direction);
		tab.panes.add(pane);
		this.activatePane(tab, pane);
		this.layout();
		this.updatePaneVisibility(tab);
		this.startPane(project, tab, pane);
		pane.focus();
	}

	private startPane(project: ITerminalProjectState, tab: ITerminalTab, pane: TerminalPane): void {
		void pane.start(this.terminalService, project, this.labels, this.files, {
			activate: () => this.activatePane(tab, pane),
			close: () => this.closePane(project, tab, pane),
			split: direction => this.splitPane(project, tab, pane, direction),
			toggleMaximized: () => this.toggleMaximized(tab, pane),
			presentationChanged: () => {
				if (tab.activePane === pane) { this.updateTabPresentation(tab); }
			}
		});
	}

	private toggleMaximized(tab: ITerminalTab, pane: TerminalPane): void {
		if (tab.panes.size < 2) { return; }
		if (tab.grid.isViewMaximized(pane)) { tab.grid.exitMaximizedView(); }
		else { tab.grid.maximizeView(pane); }
		this.activatePane(tab, pane);
		this.layout();
		this.updatePaneVisibility(tab);
		pane.focus();
	}

	private updatePaneVisibility(tab: ITerminalTab): void {
		for (const pane of tab.panes) {
			pane.setMaximized(tab.panes.size > 1, tab.grid.isViewMaximized(pane));
			pane.setDisplayed(this.renderedTab === tab && tab.grid.isViewVisible(pane));
		}
	}

	private updateTabPresentation(tab: ITerminalTab): void {
		if (this.renderedTab === tab) { this.render(); }
		else { this.onDidChangeTabsEmitter.fire(); }
	}

	private activatePane(tab: ITerminalTab, pane: TerminalPane): void {
		if (tab.activePane !== pane) {
			tab.activePane.setActive(false);
			tab.activePane = pane;
			pane.setActive(true);
			this.updateTabPresentation(tab);
		}
	}

	private closePane(project: ITerminalProjectState, tab: ITerminalTab, pane: TerminalPane): void {
		if (!tab.panes.has(pane) || !project.tabs.includes(tab)) {
			return;
		}
		const restoreFocus = pane.element.contains(pane.element.ownerDocument.activeElement);
		if (tab.panes.size === 1) {
			this.closeTab(project, tab);
		} else {
			tab.grid.exitMaximizedView();
			tab.grid.removeView(pane, Sizing.Auto);
			tab.panes.delete(pane);
			if (tab.activePane === pane) {
				this.activatePane(tab, Array.from(tab.panes)[0]);
			}
			pane.dispose();
			this.layout();
			this.updatePaneVisibility(tab);
			this.onDidChangeTabsEmitter.fire();
		}
		if (restoreFocus) {
			this.focus();
		}
	}

	private closeTab(project: ITerminalProjectState, tab: ITerminalTab): void {
		const index = project.tabs.indexOf(tab);
		if (index < 0) {
			return;
		}
		project.tabs.splice(index, 1);
		if (project.activeTab === tab) {
			project.activeTab = project.tabs[index] ?? project.tabs[index - 1];
		}
		if (this.project === project && !this.element.hidden) {
			this.render();
		} else {
			this.onDidChangeTabsEmitter.fire();
		}
		this.disposeTab(tab);
	}

	private disposeTab(tab: ITerminalTab): void {
		tab.grid.dispose();
		for (const pane of tab.panes) {
			pane.dispose();
		}
		tab.panes.clear();
	}

	private render(): void {
		const project = this.project;
		if (!project) {
			return;
		}
		const findTab = (id: string) => project.tabs.find(tab => tab.id === id);
		this.tabsView.render(this.tabs, this.getProjectTabs(project.key).map(tab => ({
			id: tab.id,
			title: tab.title,
			running: false,
			terminal: { agent: tab.agent }
		})), project.activeTab?.id ?? '', {
			contentId: this.viewport.id,
			onSelect: id => {
				project.activeTab = findTab(id);
				this.render();
			},
			onClose: id => {
				const tab = findTab(id);
				if (tab) {
					this.closeTab(project, tab);
					this.focus();
				}
			}
		});
		this.setRenderedTab(project.activeTab);
		this.onDidChangeTabsEmitter.fire();
	}

	private setRenderedTab(tab: ITerminalTab | undefined): void {
		if (this.renderedTab === tab && this.viewport.firstChild) {
			return;
		}
		this.renderedTab?.panes.forEach(pane => pane.setDisplayed(false));
		this.renderedTab = tab;
		this.viewport.replaceChildren(tab?.grid.element ?? this.empty);
		this.layout();
		if (tab) { this.updatePaneVisibility(tab); }
	}

	private layout(): void {
		const grid = this.renderedTab?.grid;
		const { clientWidth, clientHeight } = this.viewport;
		if (grid && clientWidth > 0 && clientHeight > 0) {
			grid.layout(Math.max(clientWidth, grid.minimumWidth), Math.max(clientHeight, grid.minimumHeight));
		}
	}

	override dispose(): void {
		this.hide();
		for (const project of this.projects.values()) {
			const tabs = project.tabs.splice(0);
			tabs.forEach(tab => this.disposeTab(tab));
		}
		this.projects.clear();
		this.element.remove();
		this.toolbar.remove();
		super.dispose();
	}
}
