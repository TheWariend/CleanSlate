/*---------------------------------------------------------------------------------------------
 *  Copyright (c) CleanSlate. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as dom from '../../../../../base/browser/dom.js';
import { ToolBar } from '../../../../../base/browser/ui/toolbar/toolbar.js';
import { mainWindow } from '../../../../../base/browser/window.js';
import { FileAccess } from '../../../../../base/common/network.js';
import { Action } from '../../../../../base/common/actions.js';
import { renderCleanSlateEnvironment } from './cleanSlateEnvironmentView.js';
import { readCleanSlateEnvironmentGit, runCleanSlateEnvironmentGitAction, openCleanSlateEnvironmentUrl, formatCleanSlateEnvironmentUsage } from './cleanSlateEnvironmentModel.js';
import { Codicon } from '../../../../../base/common/codicons.js';
import { hash } from '../../../../../base/common/hash.js';
import * as json from '../../../../../base/common/json.js';
import { Disposable, DisposableStore, IDisposable, IReference, MutableDisposable, toDisposable } from '../../../../../base/common/lifecycle.js';
import { basename, dirname, extUri, extUriBiasedIgnorePathCase, isEqualOrParent, joinPath, relativePath } from '../../../../../base/common/resources.js';
import { ThemeIcon } from '../../../../../base/common/themables.js';
import { URI } from '../../../../../base/common/uri.js';
import { generateUuid } from '../../../../../base/common/uuid.js';
import { isMacintosh } from '../../../../../base/common/platform.js';
import { ICodeEditor } from '../../../../../editor/browser/editorBrowser.js';
import { ICodeEditorService } from '../../../../../editor/browser/services/codeEditorService.js';
import { localize } from '../../../../../nls.js';
import { IContextMenuService, IContextViewService } from '../../../../../platform/contextview/browser/contextView.js';
import { IClipboardService } from '../../../../../platform/clipboard/common/clipboardService.js';
import { IDialogService, IFileDialogService } from '../../../../../platform/dialogs/common/dialogs.js';
import { IFileService } from '../../../../../platform/files/common/files.js';
import { IInstantiationService } from '../../../../../platform/instantiation/common/instantiation.js';
import { ILabelService } from '../../../../../platform/label/common/label.js';
import { showCleanSlateChatImport } from '../settings/cleanSlateChatImport.js';
import { createCleanSlatePluginsServices } from '../settings/cleanSlatePluginsActions.js';
import { CleanSlatePluginsView } from '../settings/cleanSlatePluginsView.js';
import { createCleanSlateWorktreeClient, type ICleanSlateWorktree, type ICleanSlateWorktreeHost } from '@cleanslate/sdk/services/cleanSlateWorktreeTypes.js';
import { prepareCleanSlateProject, prepareCleanSlateWorktree } from '../settings/cleanSlateProjectOpen.js';
import { IMarkdownRendererService } from '../../../../../platform/markdown/browser/markdownRenderer.js';
import { IMarkerService } from '../../../../../platform/markers/common/markers.js';
import { INotificationService, Severity } from '../../../../../platform/notification/common/notification.js';
import { IBrowserIntegrationHost } from '../../../../../platform/native/common/browserIntegration.js';
import { IOpenerService } from '../../../../../platform/opener/common/opener.js';
import { IStorageService, StorageScope, StorageTarget } from '../../../../../platform/storage/common/storage.js';
import { ISecretStorageService } from '../../../../../platform/secrets/common/secrets.js';
import { DisablementReason, IUpdateService, State as UpdateState, StateType } from '../../../../../platform/update/common/update.js';
import { IWorkspaceContextService, WorkbenchState } from '../../../../../platform/workspace/common/workspace.js';
import { CodeEditorWidget } from '../../../../../editor/browser/widget/codeEditor/codeEditorWidget.js';
import { EditorExtensionsRegistry } from '../../../../../editor/browser/editorExtensions.js';
import { ITextModelService, IResolvedTextEditorModel } from '../../../../../editor/common/services/resolverService.js';
import { registerCleanSlateEditorChatTarget } from '../editor/cleanSlateSelectionAddToChat.js';
import { IWorkspacesService, isRecentFolder, isRecentWorkspace, isStoredWorkspaceFolder, toWorkspaceFolders } from '../../../../../platform/workspaces/common/workspaces.js';

import { IWorkbenchLayoutService, Parts } from '../../../../services/layout/browser/layoutService.js';
import { IHostService } from '../../../../services/host/browser/host.js';
import { IWorkingCopyService } from '../../../../services/workingCopy/common/workingCopyService.js';
import { IEditorService } from '../../../../services/editor/common/editorService.js';
import { ISCMService } from '../../../scm/common/scm.js';
import { ITerminalService, type ITerminalInstance } from '../../../terminal/browser/terminal.js';
import { IBrowserViewWorkbenchService } from '../../../browserView/common/browserView.js';
import { IWebWorkerService } from '../../../../../platform/webWorker/browser/webWorkerService.js';
import {
	ICleanSlateArtifactService,
	ICleanSlateConfigurationService,
	ICleanSlateContextService,
	ICleanSlateEditCodeService,
	ICleanSlateIndexService,
	ICleanSlateMainService,
	ICleanSlateService,
	formatCleanSlateReasoningLevel,
	type IArtifact,
	type ICleanSlatePersistedSession,
	type ICleanSlateTransportStatus
} from '../../../../services/cleanSlate/common/core/cleanSlateAI.js';
import { ICleanSlateBrowserAutomationService, type CleanSlateBrowserSurface, type ICleanSlateBrowserAnnotation, type ICleanSlateBrowserState } from '../core/cleanSlateBrowserAutomationService.js';
import { ICleanSlateCommandApprovalService } from '../core/cleanSlateCommandApprovalService.js';
import { CleanSlateChatComposerProvider, type ICleanSlateEditorSelectionReference } from '../chat/providers/cleanSlateChatComposerProvider.js';
import {
	isCleanSlateSessionDeletedByGlobalCutoff,
	forgetCleanSlateDeletedSessionId,
	isCleanSlateSessionDeletedByProjectCutoff,
	loadCleanSlateDeletedBefore,
	loadCleanSlateDeletedProjectCutoffs,
	loadCleanSlateDeletedSessionIds,
	rememberCleanSlateDeletedBefore,
	rememberCleanSlateDeletedProjectCutoff,
	rememberCleanSlateDeletedSessionId
} from '../chat/providers/cleanSlateChatDeletionStore.js';
import { CleanSlateChatHistoryProvider } from '../chat/providers/cleanSlateChatHistoryProvider.js';
import { CleanSlateChatModelProvider } from '../chat/providers/cleanSlateChatModelProvider.js';
import { CleanSlateChatSessionProvider, type ICleanSlateSessionWorkspaceMetadata } from '../chat/providers/cleanSlateChatSessionProvider.js';
import { CleanSlateChatSettingsProvider } from '../chat/providers/cleanSlateChatSettingsProvider.js';
import { CleanSlateTranscriptRenderer } from '../chat/renderers/cleanSlateTranscriptRenderer.js';
import { CleanSlatePendingEditsRenderer } from '../chat/renderers/cleanSlatePendingEditsRenderer.js';
import { collectGitReviewChanges, collectSCMReviewChanges, mergeCleanSlateReviewChanges, type CleanSlateReviewDisplayScopeMode, type ICleanSlateReviewChange } from '../chat/renderers/cleanSlateReviewModel.js';
import { CleanSlateModelSelectorRenderer } from '../chat/renderers/cleanSlateModelSelectorRenderer.js';
import { CleanSlateAgentSelectorRenderer } from '../chat/renderers/cleanSlateAgentSelectorRenderer.js';
import { CleanSlateHistoryOverlayRenderer } from '../chat/renderers/cleanSlateHistoryOverlayRenderer.js';
import { CleanSlateReasoningSelectorRenderer } from '../chat/renderers/cleanSlateModeSelectorRenderer.js';
import { CleanSlateEditModeSelectorRenderer } from '../chat/renderers/cleanSlateEditModeSelectorRenderer.js';
import { normalizeChatResponse } from '../chat/runtime/cleanSlateChatResponseNormalizer.js';
import { toPersistableCleanSlateTranscriptPayload } from '../chat/runtime/cleanSlateTranscriptPersistence.js';
import { ensureCleanSlateChatStyles } from '../chat/styles/cleanSlateChatStyles.js';
import type { ChatResponse, CleanSlateUserSelectionDisplay, IResponseRenderer } from '../chat/types/cleanSlateChatTypes.js';
import { deriveCleanSlateTranscriptFromHistory, stringifyCleanSlatePlanningAnswerPayload, type ICleanSlateSessionSnapshot, type ICleanSlateTranscriptMessage } from '../chat/types/cleanSlateChatSessionTypes.js';
import { CleanSlateChatSidebarViewModel } from '../chat/viewModel/cleanSlateChatSidebarViewModel.js';
import { CleanSlateAnnotationController } from '../chat/viewModel/cleanSlateAnnotationController.js';
import { CleanSlateMessageSubmitController } from '../chat/viewModel/cleanSlateMessageSubmitController.js';
import { CleanSlatePlanApprovalController } from '../chat/viewModel/cleanSlatePlanApprovalController.js';
import { CleanSlateCommandApprovalView } from '../chat/view/sections/cleanSlateCommandApprovalView.js';
import { CleanSlateComposerView } from '../chat/view/sections/cleanSlateComposerView.js';
import { createCleanSlateMessageQueueHandlers } from '../chat/view/sections/cleanSlateMessageQueueView.js';
import { CleanSlateChatViewBody } from '../chat/view/cleanSlateChatViewBody.js';
import { CleanSlatePendingEditsBarView } from '../chat/view/sections/cleanSlatePendingEditsBarView.js';
import { CleanSlatePlanApprovalView } from '../chat/view/sections/cleanSlatePlanApprovalView.js';
import { CleanSlatePlanningQuestionView, type ICleanSlatePlanningQuestionSubmission } from '../chat/view/sections/cleanSlatePlanningQuestionView.js';
import { CleanSlatePlanPanelView } from '../chat/view/sections/cleanSlatePlanPanelView.js';
import { CleanSlateTranscriptView } from '../chat/view/sections/cleanSlateTranscriptView.js';
import './cleanSlateAgentManagerStyles.js';
import { CleanSlateBrowserChromeController } from './cleanSlateBrowserChromeController.js';
import { CleanSlateAgentManagerComposerDraftController } from './cleanSlateAgentManagerComposerDraftController.js';
import { CleanSlateAgentManagerProjectProvider } from './cleanSlateAgentManagerProjectProvider.js';
import { CleanSlateAgentManagerRightPaneView } from './cleanSlateAgentManagerRightPaneView.js';
import { CleanSlateAgentManagerSessionMapper } from './cleanSlateAgentManagerSessionMapper.js';
import { CleanSlateAgentManagerShellView, type ICleanSlateAgentManagerShellParts } from './cleanSlateAgentManagerShellView.js';
import { CleanSlateAgentManagerThreadTabsView } from './cleanSlateAgentManagerThreadTabsView.js';
import { CleanSlateBrowserImportDialog } from '../settings/cleanSlateBrowserImportDialog.js';
import { cleanSlateBrowserSetupKey } from './cleanSlateBrowserData.js';
import type { IBrowserImportSource } from '../../../../../platform/native/common/browserIntegration.js';
import { CleanSlateWorkspaceBrowser } from './cleanSlateWorkspaceBrowser.js';
import { CleanSlateWorkspaceTerminals } from './cleanSlateWorkspaceTerminals.js';
import { CleanSlateAgentManagerSidebarView } from './cleanSlateAgentManagerSidebarView.js';
import { CleanSlateScheduledTasksView } from './cleanSlateScheduledTasksView.js';
import { CleanSlateScheduledTaskFormDialog, type IScheduledTaskFormModelOption, type IScheduledTaskFormProjectOption } from './cleanSlateScheduledTaskForm.js';
import type { ICleanSlateScheduledTaskView } from '../../../../services/cleanSlate/common/core/cleanSlateScheduledTaskProtocol.js';
import type { ICleanSlateScheduledRunRecord } from '@cleanslate/sdk/services/cleanSlateScheduledTaskService.js';
import { CleanSlateAgentManagerStartupLoadingView } from './cleanSlateAgentManagerStartupLoadingView.js';
import { CleanSlateAgentManagerWorkspacePickerView } from './cleanSlateAgentManagerWorkspacePickerView.js';
import { CleanSlateAgentManagerSessionRepository } from './cleanSlateAgentManagerSessionRepository.js';
import { CleanSlateSettingsPanel } from '../settings/cleanSlateSettingsPanel.js';
import { CLEANSLATE_AUTH_ACCOUNT_STORAGE_KEY, clearCleanSlateAuthAccount, openCleanSlateAccount, openCleanSlateProCheckout, openCleanSlateSignIn, readCleanSlateAuthAccount } from '../auth/cleanSlateAuth.contribution.js';
import type { CleanSlateAgentManagerRightTab, ICleanSlateProjectThreadGroup, ICleanSlateWorkspaceEntry } from './cleanSlateAgentManagerTypes.js';

interface ICleanSlateAgentWorkspaceMountOptions {
	readonly targetWindow?: Window;
	readonly titlebarToggleHost?: HTMLElement;
	readonly titlebarHeaderHost?: HTMLElement;
	readonly integratedTitlebar?: boolean;
	readonly onExit?: () => void;
	readonly workbenchMode?: boolean;
}

type CleanSlateWorkspaceHistoryEntry =
	| { readonly kind: 'chat' | 'browser' | 'plugins' | 'scheduled'; readonly id: string }
	| { readonly kind: 'terminal'; readonly id: string; readonly workspace: ICleanSlateWorkspaceEntry };

interface ICleanSlateAgentManagerRightPaneSessionState {
	readonly visible: boolean;
	readonly activeTab: CleanSlateAgentManagerRightTab | undefined;
	readonly openTabs?: readonly CleanSlateAgentManagerRightTab[];
	readonly latestBrowserState: ICleanSlateBrowserState | undefined;
	readonly artifacts: ReadonlyMap<CleanSlateAgentManagerArtifactKind, IArtifact>;
}

type CleanSlateAgentManagerArtifactKind = 'plan' | 'notes';

// One-shot marker: set when the IDE button opens a different project, consumed
// by the startup contribution so that launch lands in the editor instead of the
// Agent-Manager-by-default surface. Application scope — it must survive the
// workspace switch.
export const CLEANSLATE_AGENT_MANAGER_IDE_HANDOFF_KEY = 'cleanSlate.agentManager.ideHandoffTarget';

const CLEANSLATE_AGENT_MANAGER_NAV_WIDTH_STORAGE_KEY = 'cleanSlate.agentManager.navWidth';
const CLEANSLATE_AGENT_MANAGER_NAV_WIDTH_DEFAULT = 320;
const CLEANSLATE_AGENT_MANAGER_NAV_WIDTH_MIN = 240;
const CLEANSLATE_AGENT_MANAGER_NAV_WIDTH_MAX = 360;
const CLEANSLATE_AGENT_MANAGER_MAIN_WIDTH_MIN = 560;
const CLEANSLATE_WORKSPACE_HISTORY_LIMIT = 50;
const CLEANSLATE_AGENT_MANAGER_RIGHT_WIDTH_STORAGE_KEY = 'cleanSlate.agentManager.rightWidth.v2';
const CLEANSLATE_BROWSER_CHAT_WIDTH_STORAGE_KEY = 'cleanSlate.browserChat.width';
const CLEANSLATE_BROWSER_CHAT_VISIBLE_STORAGE_KEY = 'cleanSlate.browserChat.visible';
const CLEANSLATE_AGENT_MANAGER_RIGHT_WIDTH_DEFAULT = 440;
const CLEANSLATE_AGENT_MANAGER_RIGHT_WIDTH_MIN = 440;
const CLEANSLATE_AGENT_MANAGER_RIGHT_WIDTH_MAX = 840;

export class CleanSlateAgentWorkspaceOverlay extends Disposable implements IResponseRenderer {

	private static readonly agentManagerHiddenParts: readonly Parts[] = [
		Parts.BANNER_PART,
		Parts.ACTIVITYBAR_PART,
		Parts.SIDEBAR_PART,
		Parts.PANEL_PART,
		Parts.AUXILIARYBAR_PART,
		Parts.STATUSBAR_PART
	];

	private root: HTMLElement | undefined;
	private surfaceHost: HTMLElement | undefined;
	private savedWorkbenchVisibility: Map<Parts, boolean> | undefined;
	private readonly shellDisposables = this._register(new DisposableStore());
	private targetWindow: Window = mainWindow;
	private titlebarToggleHost: HTMLElement | undefined;
	private titlebarHeaderHost: HTMLElement | undefined;
	private integratedTitlebar = false;
	private onExit: (() => void) | undefined;
	private workbenchMode = false;
	private leftNav!: HTMLElement;
	private newChatButton!: HTMLButtonElement;
	private agentPicker: HTMLElement | undefined;
	private readonly agentPickerDisposables = this._register(new DisposableStore());
	private agentPickerRequest = 0;

	private dismissAgentPicker(): void {
		this.agentPickerRequest++;
		this.agentPickerDisposables.clear();
		this.agentPicker?.remove();
		this.agentPicker = undefined;
	}
	private readonly externalAgentDescriptors = new Map<string, import('../../../../services/cleanSlate/common/externalAgents/externalAgentTypes.js').IExternalAgentDescriptor>();
	private readonly externalModelNames = new Map<string, string>();
	private readonly externalControls = new Map<string, NonNullable<import('../../../../services/cleanSlate/common/externalAgents/externalAgentTypes.js').IExternalAgentSessionInfo['controls']>>();
	private readonly externalModelRequests = new Map<string, Promise<import('../../../../services/cleanSlate/common/externalAgents/externalAgentTypes.js').IExternalAgentSessionInfo>>();
	private leftNavToggleButton: HTMLButtonElement | undefined;
	private workspaceList!: HTMLElement;
	private projectSidebarView: CleanSlateAgentManagerSidebarView | undefined;
	private scheduledTasks: ICleanSlateScheduledTaskView[] | undefined;
	private scheduledTaskForm: CleanSlateScheduledTaskFormDialog | undefined;
	private searchInput!: HTMLInputElement;
	private threadTabsElement: HTMLElement | undefined;
	private historyNavigation: ICleanSlateAgentManagerShellParts['historyNavigation'];
	private readonly workspaceHistory: CleanSlateWorkspaceHistoryEntry[] = [];
	private workspaceHistoryIndex = -1;
	private pendingWorkspaceHistoryEntry: CleanSlateWorkspaceHistoryEntry | undefined;
	private openWorkspaceTabIds: string[] = [];
	private activeWorkspaceBrowserTabId: string | undefined;
	private readonly workspaceBrowser: CleanSlateWorkspaceBrowser;
	private readonly workspaceTerminals: CleanSlateWorkspaceTerminals;
	private workspaceTerminalsActive = false;
	private readonly nativeHostService: IBrowserIntegrationHost;
	private readonly threadContentId = `cleanSlate-thread-${generateUuid()}`;
	private chatSurface!: HTMLElement;
	private bottomHost!: HTMLElement;
	private progressList!: HTMLElement;
	private startupLoadingOverlay: HTMLElement | undefined;
	private rightPaneToggleButton: HTMLButtonElement | undefined;
	private environmentHost: HTMLElement | undefined;
	private environmentToggle: HTMLButtonElement | undefined;
	private environmentVisible = false;
	private rightResizeHandle: HTMLElement | undefined;
	private rightPane: HTMLElement | undefined;
	private rightPaneTitle: HTMLElement | undefined;
	private rightPaneBody: HTMLElement | undefined;
	private browserPaneViewport: HTMLElement | undefined;
	private terminalPaneContainer: HTMLElement | undefined;
	private activeRightPaneTerminal: ITerminalInstance | undefined;
	private terminalPaneRenderRequest = 0;
	private readonly rightPaneTerminalsBySession = new Map<string, ITerminalInstance>();
	private readonly rightPaneTerminalPromisesBySession = new Map<string, Promise<ITerminalInstance>>();
	private readonly invalidatedRightPaneTerminalSessionKeys = new Set<string>();
	private readonly rightPaneMarkdownDisposables = this._register(new DisposableStore());
	private fileEditor: CodeEditorWidget | undefined;
	private fileModelRef: IReference<IResolvedTextEditorModel> | undefined;
	private fileEditorPlaceholder: HTMLElement | undefined;
	private fileLayoutEl: HTMLElement | undefined;
	private fileTreeEl: HTMLElement | undefined;
	private fileTreeRootsKey: string | undefined;
	private fileTreeToken = 0;
	private fileTreeWidth = 260;
	private rightPaneTabsEl: HTMLElement | undefined;
	private rightPaneOpenTabs: CleanSlateAgentManagerRightTab[] = [];
	private reviewScopeMode: CleanSlateReviewDisplayScopeMode = 'working';
	private readonly rightPaneArtifacts = new Map<CleanSlateAgentManagerArtifactKind, IArtifact>();
	private readonly sideChatSessionByParent = new Map<string, string>();
	private readonly pendingSideChatImages = new Map<string, string[]>();
	private sideChatComposerView: CleanSlateComposerView | undefined;
	private browserChatPaneVisible = false;
	private browserChatHistoryRenderer: CleanSlateHistoryOverlayRenderer | undefined;
	private browserChatAgentSelector: CleanSlateAgentSelectorRenderer | undefined;
	private sideChatTranscriptSessionId: string | undefined;
	private readonly browserChatBindings = new Map<string, MutableDisposable<IDisposable>>();
	private workspaceEntries: readonly ICleanSlateWorkspaceEntry[] = [];
	private selectedWorkspaceEntry: ICleanSlateWorkspaceEntry | undefined;
	private projectTreeRenderRequest = 0;
	private workspaceSelectionRequest = 0;
	private readonly sessionCache = new Map<string, ICleanSlateSessionSnapshot>();
	private readonly hydratedSessionIds = new Set<string>();
	private readonly requestedSidebarLiveSessions = new Set<string>();
	private readonly sessionHydrationPromises = new Map<string, Promise<ICleanSlateSessionSnapshot>>();
	private readonly warmSessionOrder = new Set<string>();
	private projectTreeRenderFrame: number | undefined;
	private projectTreeRendering = false;
	private projectTreeRenderPending = false;
	private workspaceDataVersion = 0;
	private workspaceSessionsLoad: Promise<ICleanSlateSessionSnapshot[]> | undefined;
	private readonly activeSessionByWorkspaceKey = new Map<string, string>();
	private readonly deletedSessionIds = new Set<string>();
	private readonly deletedProjectCutoffs: Map<string, number>;
	private deletedBefore = 0;
	private initialWorkspaceSessionHydrated = false;
	private suppressProjectTreeRender = false;
	private globalThreadSessionsUnavailable = false;
	private leftNavVisible = true;
	private rightPaneVisible = false;
	private rightPaneActiveTab: CleanSlateAgentManagerRightTab | undefined;
	private latestBrowserState: ICleanSlateBrowserState | undefined;
	private rightPaneStateSessionId: string | undefined;
	private readonly rightPaneStateBySession = new Map<string, ICleanSlateAgentManagerRightPaneSessionState>();
	private browserPaneActive = false;
	private browserPaneLayoutFrame: number | undefined;
	private browserPaneLayoutSettleTimeout: number | undefined;
	private ideBrowserHiddenForAgentManager = false;
	private ideBrowserAdoptionRequest = 0;
	private reviewRenderRequest = 0;
	private reviewRenderedSignature: number | undefined;
	private startupLoadingTimer: number | undefined;
	private startupLoadingVisible = false;
	private startupHydrationRequest = 0;
	private settingsOverlay: HTMLElement | undefined;
	private settingsPanelVisible = false;
	/** The page open over the chat area: Plugins or Scheduled. */
	private customizePage: CleanSlatePluginsView | CleanSlateScheduledTasksView | undefined;
	private pageButtons: { readonly plugins?: HTMLButtonElement; readonly scheduled?: HTMLButtonElement } = {};
	private customizeHost: HTMLElement | undefined;
	private settingsPanel: CleanSlateSettingsPanel | undefined;
	private readonly browserImportDialog = this._register(new MutableDisposable<CleanSlateBrowserImportDialog>());
	private browserSetupPending = false;
	private cachedWorkspaceEntries: readonly ICleanSlateWorkspaceEntry[] | undefined;
	private cachedWorkspaceSessions: readonly ICleanSlateSessionSnapshot[] | undefined;

	private readonly historyProvider: CleanSlateChatHistoryProvider;
	private readonly sessionProvider: CleanSlateChatSessionProvider;
	private readonly composerProvider: CleanSlateChatComposerProvider;
	private readonly settingsProvider: CleanSlateChatSettingsProvider;
	private readonly modelProvider: CleanSlateChatModelProvider;
	private readonly sidebarViewModel: CleanSlateChatSidebarViewModel;
	private readonly transcriptRenderer: CleanSlateTranscriptRenderer;
	private readonly composerDraftController: CleanSlateAgentManagerComposerDraftController;
	private readonly pendingEditsRenderer: CleanSlatePendingEditsRenderer;
	private readonly modelSelectorRenderer: CleanSlateModelSelectorRenderer;
	private readonly agentSelectorRenderer: CleanSlateAgentSelectorRenderer;
	private readonly reasoningSelectorRenderer: CleanSlateReasoningSelectorRenderer;
	private readonly editModeSelectorRenderer: CleanSlateEditModeSelectorRenderer;
	private readonly planApprovalController: CleanSlatePlanApprovalController;
	private readonly annotationController: CleanSlateAnnotationController;
	private readonly messageSubmitController: CleanSlateMessageSubmitController;
	private readonly projectProvider = new CleanSlateAgentManagerProjectProvider();
	private readonly rightPaneView: CleanSlateAgentManagerRightPaneView;
	private readonly sessionMapper = new CleanSlateAgentManagerSessionMapper();
	private readonly sessionRepository: CleanSlateAgentManagerSessionRepository;
	private readonly shellView = new CleanSlateAgentManagerShellView();
	private readonly threadTabsView = new CleanSlateAgentManagerThreadTabsView();
	private readonly startupLoadingView = new CleanSlateAgentManagerStartupLoadingView();
	private readonly workspacePickerView = this._register(new CleanSlateAgentManagerWorkspacePickerView());

	private transcriptView!: CleanSlateTranscriptView;
	private composerView!: CleanSlateComposerView;
	private planPanelView!: CleanSlatePlanPanelView;
	private planningQuestionView!: CleanSlatePlanningQuestionView;
	private externalQuestionVisible = false;
	private planApprovalView!: CleanSlatePlanApprovalView;
	private commandApprovalView!: CleanSlateCommandApprovalView;
	private pendingEditsBarView!: CleanSlatePendingEditsBarView;

	constructor(
		@IContextMenuService private readonly contextMenuService: IContextMenuService,
		@IContextViewService private readonly contextViewService: IContextViewService,
		@IClipboardService private readonly clipboardService: IClipboardService,
		@ICodeEditorService private readonly codeEditorService: ICodeEditorService,
		@ICleanSlateService private readonly cleanSlateService: ICleanSlateService,
		@ICleanSlateContextService private readonly cleanSlateContextService: ICleanSlateContextService,
		@ICleanSlateEditCodeService editCodeService: ICleanSlateEditCodeService,
		@ICleanSlateConfigurationService private readonly cleanSlateConfigService: ICleanSlateConfigurationService,
		@ICleanSlateIndexService private readonly indexService: ICleanSlateIndexService,
		@ICleanSlateArtifactService private readonly artifactService: ICleanSlateArtifactService,
		@ICleanSlateBrowserAutomationService private readonly browserAutomationService: ICleanSlateBrowserAutomationService,
		@ICleanSlateMainService private readonly cleanSlateMainService: ICleanSlateMainService,
		@ICleanSlateCommandApprovalService private readonly commandApprovalService: ICleanSlateCommandApprovalService,
		@IMarkdownRendererService private readonly markdownRenderer: IMarkdownRendererService,
		@IMarkerService markerService: IMarkerService,
		@INotificationService private readonly notificationService: INotificationService,
		@IOpenerService private readonly openerService: IOpenerService,
		@IFileDialogService private readonly fileDialogService: IFileDialogService,
		@IDialogService private readonly dialogService: IDialogService,
		@IFileService private readonly fileService: IFileService,
		@ISCMService private readonly scmService: ISCMService,
		@IStorageService private readonly storageService: IStorageService,
		@ISecretStorageService private readonly secretStorageService: ISecretStorageService,
		@IWorkspaceContextService private readonly workspaceContextService: IWorkspaceContextService,
		@IWorkspacesService private readonly workspacesService: IWorkspacesService,
		@ITerminalService private readonly terminalService: ITerminalService,
		@ILabelService labelService: ILabelService,
		@IWorkbenchLayoutService private readonly layoutService: IWorkbenchLayoutService,
		@IHostService private readonly hostService: IHostService,
		@IUpdateService private readonly updateService: IUpdateService,
		@IInstantiationService private readonly instantiationService: IInstantiationService,
		@ITextModelService private readonly textModelService: ITextModelService,
		@IBrowserViewWorkbenchService browserViewWorkbenchService: IBrowserViewWorkbenchService,
		@IWebWorkerService webWorkerService: IWebWorkerService,
	) {
		super();
		this.nativeHostService = browserViewWorkbenchService.browserIntegration;
		this.workspaceBrowser = this._register(new CleanSlateWorkspaceBrowser(browserViewWorkbenchService, this.storageService, webWorkerService));
		this.workspaceTerminals = this._register(new CleanSlateWorkspaceTerminals(
			terminalService,
			labelService,
			fileService,
			anchor => void this.showTerminalProjectPicker(anchor),
			() => void this.openChatsFromTerminals()
		));
		this._register(this.workspaceTerminals.onDidChangeTabs(() => {
			if (this.root && this.workspaceTerminalsActive) { this.renderSessions(); }
		}));
		this._register(this.workspaceBrowser.onDidOpenTab(({ id, background }) => {
			if (!this.openWorkspaceTabIds.includes(id)) { this.openWorkspaceTabIds.push(id); }
			if (!background) { this.showWorkspaceBrowserTab(id); }
			else { this.renderThreadTabs(); }
		}));
		this._register(this.workspaceBrowser.onDidChange(() => this.onWorkspaceBrowserChanged()));
		this._register(this.workspaceBrowser.onDidRequestSettings(() => this.showBrowserImport()));
		this._register(this.workspaceBrowser.onDidRequestCloseTab(id => void this.closeThreadTab(id)));
		this._register(this.workspaceBrowser.onDidRequestChat(() => {
			if (this.rightPaneVisible && this.rightPaneActiveTab === 'browserChat') {
				this.setRightPaneVisible(false);
			} else {
				this.selectRightPaneTab('browserChat', true);
				this.sideChatComposerView?.focus();
			}
		}));
		this._register(this.workspaceBrowser.onDidRequestShowThread(() => {
			this.workspaceSelectionRequest++;
			this.projectSidebarView?.setLoadingSession(undefined);
			this.showThreadContent();
			this.renderThreadTabs();
			this.recordWorkspaceLocation();
			this.composerView?.focus();
		}));
		this.worktreeHost = cleanSlateMainService.worktree ? createCleanSlateWorktreeClient(request => cleanSlateMainService.worktree!(request)) : undefined;
		this.sessionRepository = new CleanSlateAgentManagerSessionRepository(cleanSlateMainService, this.sessionMapper, this.projectProvider);

		for (const sessionId of loadCleanSlateDeletedSessionIds(this.storageService)) {
			this.deletedSessionIds.add(sessionId);
		}
		this.deletedProjectCutoffs = loadCleanSlateDeletedProjectCutoffs(this.storageService);
		this.deletedBefore = loadCleanSlateDeletedBefore(this.storageService);
		this.historyProvider = new CleanSlateChatHistoryProvider(this.storageService, workspaceContextService, cleanSlateMainService, true);
		this.sessionProvider = new CleanSlateChatSessionProvider(
			this.instantiationService,
			this.codeEditorService,
			editCodeService,
			this.notificationService,
			this.storageService,
			this.workspaceContextService,
			this.cleanSlateContextService,
			cleanSlateMainService,
			commandApprovalService,
			session => this.historyProvider.upsertArchivedSession(session),
			'agentManager'
		);
		this._register(this.sessionProvider);
		this._register(cleanSlateMainService.onDidEmitExternalAgentEvent(event => {
			if (event.type !== 'controls') { return; }
			this.externalControls.set(event.cleanSlateSessionId, event.controls);
			if (event.models) { this.externalModelNames.set(event.cleanSlateSessionId, event.models.options.find(option => option.value === event.models?.current)?.name ?? event.models.current); }
			else { this.externalModelNames.delete(event.cleanSlateSessionId); }
			if (this.sidebarViewModel?.getActiveSessionId() === event.cleanSlateSessionId) { this.updateModelDropdownState(); }
		}));
		this.composerProvider = new CleanSlateChatComposerProvider();
		this.settingsProvider = new CleanSlateChatSettingsProvider(cleanSlateConfigService);
		this.modelProvider = new CleanSlateChatModelProvider(cleanSlateService, cleanSlateConfigService, cleanSlateMainService);
		this._register(this.settingsProvider);
		this._register(this.modelProvider);
		this.sidebarViewModel = new CleanSlateChatSidebarViewModel(
			this.sessionProvider,
			this.historyProvider,
			this.composerProvider,
			this.settingsProvider,
			this.modelProvider
		);
		this._register(this.sessionProvider.onDidChangeChildAgent(change => {
			if (change.parentSessionId !== this.sidebarViewModel.getActiveSessionId()) {
				return;
			}
			// Task workers stay in their auxiliary session; they never open Browser chat.
			if (change.event.type === 'created') {
				this.selectRightPaneTab('sideChat', true);
			}
			const sideChatSessionId = change.sideChatSessionId;
			if (sideChatSessionId && sideChatSessionId === this.sideChatTranscriptSessionId && this.rightPaneActiveTab === 'sideChat') {
				this.sideChatComposerView?.setGenerating(this.sessionProvider.isSideChatGenerating(sideChatSessionId));
			}
		}));
		this.composerDraftController = new CleanSlateAgentManagerComposerDraftController(this.sidebarViewModel, () => this.composerView);
		this.transcriptRenderer = this.instantiationService.createInstance(CleanSlateTranscriptRenderer);
		// File references clicked inside the agent manager open in its own embedded
		// editor, not the IDE. (In the IDE chat view this override is unset, so those
		// clicks fall through to the normal editor.)
		this.transcriptRenderer.openFileOverride = (resource, options) => {
			this.openFileFromAgent(resource, options?.selection);
			return true;
		};
		this.rightPaneView = new CleanSlateAgentManagerRightPaneView(this.markdownRenderer, text => this.clipboardService.writeText(text));
		this.pendingEditsRenderer = new CleanSlatePendingEditsRenderer(markerService);
		this.modelSelectorRenderer = new CleanSlateModelSelectorRenderer(this.modelProvider, () => {
			this.openSettingsFromAgentManager();
		}, () => {
			void openCleanSlateProCheckout(this.openerService, this.notificationService, this.cleanSlateMainService);
		});
		this.agentSelectorRenderer = new CleanSlateAgentSelectorRenderer(
			() => this.sidebarViewModel.getCurrentSessionSnapshot().externalAgent?.agentId ?? 'native',
			async () => {
				const agents = await this.cleanSlateMainService.listExternalAgents();
				agents.forEach(agent => this.externalAgentDescriptors.set(agent.id, agent));
				return [{ id: 'native', name: 'CleanSlate', available: true }, ...agents];
			},
			async agentId => {
				const sessionId = this.sidebarViewModel.getActiveSessionId();
				const name = agentId === 'native' ? 'CleanSlate' : this.externalAgentDescriptors.get(agentId)?.name ?? agentId;
				await this.sessionProvider.handoffAgent(agentId === 'native' ? undefined : { transport: 'acp', agentId }, name);
				this.externalModelNames.delete(sessionId ?? '');
				this.externalControls.delete(sessionId ?? '');
				if (this.sidebarViewModel.getActiveSessionId() === sessionId) {
					this.restoreCurrentSessionView();
					this.updateModelDropdownState();
					if (this.environmentVisible) { this.renderEnvironment(); }
				}
			}
		);
		this.reasoningSelectorRenderer = new CleanSlateReasoningSelectorRenderer(this.settingsProvider, this.modelProvider);
		this.editModeSelectorRenderer = new CleanSlateEditModeSelectorRenderer(this.settingsProvider, () => this.sessionProvider.commandRules());
		this.planApprovalController = new CleanSlatePlanApprovalController(this.sidebarViewModel, this.artifactService);
		this.annotationController = new CleanSlateAnnotationController(
			this.browserAutomationService,
			this.notificationService,
			() => this.composerView,
			() => this.updatePlaceholder(),
			() => this.getActiveAgentManagerBrowserSurface()
		);
		this.messageSubmitController = new CleanSlateMessageSubmitController(
			this.sidebarViewModel,
			this.browserAutomationService,
			{
				getComposerView: () => this.composerView,
				getRenderer: () => this,
				onBeforeSend: () => {
					this.planningQuestionView.clear();
					this.updateAnnotationReferences([]);
				},
				onUpdateTitle: () => this.refreshChrome(),
				onAnnotationsChanged: () => {
					this.updateAnnotationReferences(this.browserAutomationService.listCachedAnnotations(this.getActiveAgentManagerBrowserSurface()));
				},
				getImplicitSelectionReference: () => this.getCurrentEditorSelectionReference()
			},
			() => this.getActiveAgentManagerBrowserSurface()
		);

		this.transcriptRenderer.onDidUpdateToDo = _steps => {
			this.planPanelView?.clear();
			this.hideProgress();
		};

		this._register(this.sessionProvider.onDidChangeState(() => {
			// restoreSession refreshes the complete surface once after activation.
			if (this.suppressProjectTreeRender) {
				return;
			}
			this.syncRightPaneStateWithActiveSession();
			if (this.sideChatTranscriptSessionId) {
				const usage = this.sessionProvider.getExternalContextUsage(this.sideChatTranscriptSessionId);
				if (usage !== undefined) {
					this.sideChatComposerView?.updateContextWindowUsage(usage ? { ...usage, percent: usage.usedTokens / usage.maxTokens * 100, isGenerating: this.sessionProvider.isSideChatGenerating(this.sideChatTranscriptSessionId) } : null);
				}
			}
			if (this.sidebarViewModel.consumeExternalActiveSessionRefresh()) {
				this.restoreCurrentSessionView();
			}
			this.syncComposerWithCurrentSession();
			this.syncLiveThinkingIndicator();
			this.updatePlaceholder();
			this.updateApproveButtonVisibility();
			this.updateCommandApprovalVisibility();
			this.refreshChrome();
			this.updateProjectTreeActiveState();
		}));
		this._register(this.historyProvider.onDidChangeState(() => {
			this.invalidateWorkspaceDataCache();
			this.renderSessions();
		}));
		this._register(cleanSlateMainService.onDidPublishThreadSession(update => {
			if (update.originId === 'external-history-import') { forgetCleanSlateDeletedSessionId(this.storageService, this.deletedSessionIds, update.session.id); }
			if (update.request) {
				return;
			}
			this.rememberPublishedSession(update.session);
			if (update.originId !== 'agentManager:handoff' || update.makeActive !== true || !this.isVisible()) {
				return;
			}
			const snapshot = this.sessionMapper.toSessionSnapshot(update.session);
			const sessionUri = snapshot ? this.projectProvider.getSessionWorkspaceUri(snapshot) : undefined;
			if (!sessionUri) {
				return;
			}
			const target = sessionUri.path.toLowerCase().endsWith('.code-workspace')
				? { workspaceUri: sessionUri }
				: { folderUri: sessionUri };
			if (this.isOpenTargetCurrentWorkspace(target)) {
				this.closeAgentManagerSurface();
			}
		}));
		this._register(this.sessionProvider.onDidPendingEditsChange(() => this.updatePendingEdits()));
		const onRepositoryChanged = () => {
			this.updatePendingEdits();
			if (this.environmentVisible) { this.renderEnvironment(); }
		};
		this._register(this.scmService.onDidAddRepository(repository => {
			this._register(repository.provider.onDidChangeResources(onRepositoryChanged));
			onRepositoryChanged();
		}));
		this._register(this.scmService.onDidRemoveRepository(onRepositoryChanged));
		for (const repository of this.scmService.repositories) {
			this._register(repository.provider.onDidChangeResources(onRepositoryChanged));
		}
		this._register(this.composerProvider.onDidChangeState(() => {
			this.renderImagePreviews();
			this.renderSelectionReferences();
			this.composerDraftController.updateContextWindowUsage();
		}));
		this._register(this.modelProvider.onDidChangeState(() => {
			this.updateModelDropdownState();
			this.updateReasoningDropdownState();
		}));
		this._register(this.settingsProvider.onDidChangeState(() => {
			this.sidebarViewModel.syncExecutionStateFromSettings();
			this.updateReasoningDropdownState();
			this.updatePlanModeState();
			this.updateEditModeState();
			this.composerDraftController.updateContextWindowUsage();
		}));
		this._register(this.browserAutomationService.onDidChangeAnnotations(event => {
			if (this.isActiveAgentManagerBrowserSurface(event.surface)) {
				this.updateAnnotationReferences(event.annotations);
			}
		}));
		this._register(this.browserAutomationService.onDidOpenBrowser(state => {
			if (this.browserAutomationService.isWorkspaceBrowserBound(state.surface)) { return; }
			if (this.isActiveAgentManagerBrowserSurface(state.surface)) {
				this.openBrowserInRightPane(state);
				return;
			}
			this.cacheBrowserStateForSurface(state);
		}));
		this._register(this.artifactService.onDidArtifactChange((artifact: IArtifact) => {
			if (!this.isArtifactForActiveSession(artifact)) {
				this.cacheRightPaneArtifactForSession(artifact);
				return;
			}
			if (artifact.type === 'implementation_plan') {
				this.planApprovalView?.resetDismissed();
				this.updateApproveButtonVisibility();
			}
			if (this.isPlanningPaneArtifact(artifact)) {
				this.openArtifactInRightPane(artifact);
			}
			if (artifact.id === 'task' && !this.sidebarViewModel.getState().isRestoringSession) {
				this.refreshLastAssistantMessageFromHistory();
			}
		}));
		this._register(this.indexService.onDidStatusChange(() => this.updateIndexingState()));
	}

	show(): void {
		// Agent Manager is global, but entering it from the IDE should always begin
		// in the invoking window's workspace rather than retain another window's
		// previously selected project.
		this.workspaceSelectionRequest++;
		this.selectedWorkspaceEntry = this.getCurrentWorkspaceEntry();
		this.mount(this.enterAgentManagerMode(), {
			targetWindow: mainWindow,
			workbenchMode: true,
			integratedTitlebar: true
		});
	}

	async openBrowserURL(url: string): Promise<void> {
		if (!this.isVisible()) { this.show(); }
		if (this.settingsPanelVisible) { this.closeSettingsPanel(); }
		await this.workspaceBrowser.openTab(url);
	}

	mount(parent: HTMLElement, options: ICleanSlateAgentWorkspaceMountOptions = {}): void {
		this.targetWindow = options.targetWindow ?? mainWindow;
		this.titlebarToggleHost = options.titlebarToggleHost;
		this.titlebarHeaderHost = options.titlebarHeaderHost;
		this.integratedTitlebar = options.integratedTitlebar ?? false;
		this.onExit = options.onExit;
		this.workbenchMode = options.workbenchMode ?? false;
		if (!this.root) {
			this.root = dom.append(parent, dom.$('.cleanSlate-agent-manager-surface'));
		} else if (this.root.parentElement !== parent) {
			parent.appendChild(this.root);
		}

		this.composerDraftController.persistDraft();
		this.annotationController.dispose(this.root);
		this.shellDisposables.clear();
		this.rightPaneMarkdownDisposables.clear();
		this.deactivateRightPaneTerminal();
		this.hideWorkspaceSelector();
		this.workspaceTerminals.hide();
		this.transcriptRenderer.disposeMarkdownRenders();
		this.browserPaneActive = false;
		this.hideStartupLoadingState();
		this.initialWorkspaceSessionHydrated = false;
		this.ideBrowserHiddenForAgentManager = false;
		this.settingsPanelVisible = false;
		this.settingsPanel?.dispose();
		this.disposeCustomizePage();
		this.settingsPanel = undefined;
		this.settingsOverlay = undefined;
		this.root.classList.remove('settings-panel-open');
		void this.browserAutomationService.setOpenBrowserVisible(false, this.getActiveAgentManagerBrowserSurface());
		dom.clearNode(this.root);
		if (this.titlebarHeaderHost) {
			dom.clearNode(this.titlebarHeaderHost);
		}
		ensureCleanSlateChatStyles(this.root);
		this.buildShell(this.root);
		if (this.activeWorkspaceBrowserTabId) { this.showWorkspaceBrowserTab(this.activeWorkspaceBrowserTabId); }
		else if (this.workspaceTerminalsActive) { this.updateWorkspaceChrome(); }
		// Cover the freshly rebuilt shell before it is revealed. The active session
		// can still belong to the previously viewed project until hydration finishes.
		this.showStartupLoadingState();
		this.root.classList.remove('hidden');
		this.updateWorkspaceTerminalView();
		this.adoptVisibleIdeBrowserForActiveSessionIfNeeded();
		void this.sidebarViewModel.whenReady().then(() => {
			this.scheduleStartupHydration();
		});
		this.scheduleStartupPaint();
	}

	layout(): void {
		this.syncTitlebarHeaderOffset();
		this.layoutRightPane();
		this.scheduleBrowserPaneLayout();
		this.layoutTerminalPane();
		this.workspaceBrowser.layout();
	}

	focus(): void {
		if (this.activeWorkspaceBrowserTabId) { this.workspaceBrowser.focusAddress(); }
		else if (this.workspaceTerminalsActive) { this.workspaceTerminals.focus(); }
		else { this.composerView?.focus(); }
	}

	isVisible(): boolean {
		return !!this.root;
	}

	acceptAllChanges(): void {
		this.sidebarViewModel.acceptAll();
		this.updatePendingEdits();
	}

	rejectAllChanges(): void {
		this.sidebarViewModel.rejectAll();
		this.updatePendingEdits();
	}

	hide(): void {
		this.settingsPanel?.dispose();
		this.disposeCustomizePage();
		this.workspaceBrowser.setVisible(false);
		this.hideWorkspaceSelector();
		this.workspaceTerminals.hide();
		this.saveRightPaneStateForActiveSession();
		this.composerDraftController.persistDraft();
		this.annotationController.dispose(this.root);
		this.shellDisposables.clear();
		this.rightPaneMarkdownDisposables.clear();
		this.transcriptRenderer.disposeMarkdownRenders();
		this.hideStartupLoadingState();
		this.startupHydrationRequest++;
		this.workspaceSelectionRequest++;
		this.cancelBrowserPaneLayout();
		this.deactivateRightPaneTerminal();
		this.browserPaneActive = false;
		this.settingsPanelVisible = false;
		this.settingsPanel = undefined;
		this.settingsOverlay = undefined;
		void this.browserAutomationService.setOpenBrowserVisible(false, this.getActiveAgentManagerBrowserSurface());
		this.restoreIdeBrowserAfterAgentManagerClose();
		this.root?.remove();
		this.root = undefined;
		if (this.titlebarHeaderHost) {
			dom.clearNode(this.titlebarHeaderHost);
		}
		if (this.workbenchMode) {
			this.exitAgentManagerMode();
		}
		this.workbenchMode = false;
	}

	override dispose(): void {
		if (this.projectTreeRenderFrame !== undefined) { this.targetWindow.cancelAnimationFrame(this.projectTreeRenderFrame); }
		this.settingsPanel?.dispose();
		this.disposeCustomizePage();
		this.workspaceBrowser.setVisible(false);
		this.saveRightPaneStateForActiveSession();
		this.annotationController.dispose(this.root);
		this.shellDisposables.clear();
		this.rightPaneMarkdownDisposables.clear();
		this.transcriptRenderer.disposeMarkdownRenders();
		this.hideStartupLoadingState();
		this.startupHydrationRequest++;
		this.workspaceSelectionRequest++;
		this.cancelBrowserPaneLayout();
		this.deactivateRightPaneTerminal();
		for (const terminal of this.rightPaneTerminalsBySession.values()) {
			terminal.dispose();
		}
		this.rightPaneTerminalsBySession.clear();
		this.rightPaneTerminalPromisesBySession.clear();
		this.settingsPanelVisible = false;
		this.settingsPanel = undefined;
		this.settingsOverlay = undefined;
		void this.browserAutomationService.setOpenBrowserVisible(false, this.getActiveAgentManagerBrowserSurface());
		this.restoreIdeBrowserAfterAgentManagerClose();
		this.root?.remove();
		this.root = undefined;
		if (this.titlebarHeaderHost) {
			dom.clearNode(this.titlebarHeaderHost);
		}
		if (this.workbenchMode) {
			this.exitAgentManagerMode();
		}
		this.workbenchMode = false;
		super.dispose();
	}

	private enterAgentManagerMode(): HTMLElement {
		const agentManagerHost = this.layoutService.getContainer(mainWindow);
		if (!this.savedWorkbenchVisibility) {
			this.savedWorkbenchVisibility = new Map();
			for (const part of CleanSlateAgentWorkspaceOverlay.agentManagerHiddenParts) {
				this.savedWorkbenchVisibility.set(part, this.layoutService.isVisible(part, mainWindow));
			}
		}
		for (const part of CleanSlateAgentWorkspaceOverlay.agentManagerHiddenParts) {
			this.layoutService.setPartHidden(true, part);
		}
		this.surfaceHost?.classList.remove('cleanSlate-agent-manager-host-active');
		this.surfaceHost = agentManagerHost;
		this.surfaceHost.classList.add('cleanSlate-agent-manager-host-active');
		this.layoutService.focusPart(Parts.EDITOR_PART, mainWindow);
		return agentManagerHost;
	}

	private exitAgentManagerMode(): void {
		this.surfaceHost?.classList.remove('cleanSlate-agent-manager-host-active');
		this.surfaceHost = undefined;
		const savedVisibility = this.savedWorkbenchVisibility;
		this.savedWorkbenchVisibility = undefined;
		if (savedVisibility) {
			for (const [part, visible] of savedVisibility) {
				this.layoutService.setPartHidden(!visible, part);
			}
		}
		this.layoutService.focusPart(Parts.EDITOR_PART, mainWindow);
	}

	private buildShell(root: HTMLElement): void {
		this.shellDisposables.clear();
		root.tabIndex = -1;
		root.classList.toggle('integrated-titlebar', this.integratedTitlebar);
		this.applyStoredNavWidth();
		this.leftNavVisible = true;
		const shell = this.shellView.build(root, {
			integratedTitlebar: this.integratedTitlebar,
			titlebarToggleHost: this.titlebarToggleHost,
			titlebarHeaderHost: this.titlebarHeaderHost,
			disposables: this.shellDisposables,
			isLeftNavVisible: () => this.leftNavVisible,
			onToggleLeftNav: () => this.setLeftNavVisible(!this.leftNavVisible),
			onNavigateHistory: direction => void this.navigateWorkspaceHistory(direction).catch(error => this.notificationService.error(String(error))),
			onNewChat: () => void this.showNewChatAgentPicker(),
			onNewThread: () => void this.startNewChat(),
			onNewBrowserTab: () => void this.workspaceBrowser.openTab().catch(error => this.notificationService.error(String(error))),
			onOpenTerminalWorkspace: () => this.showWorkspaceTerminalTab(),
			onSearchInput: () => void this.renderProjectTree(),
			onOpenSettings: () => this.openSettingsFromAgentManager(),
			onOpenPlugins: () => this.showCustomizePage(),
			onOpenScheduled: () => this.showScheduledPage(),
			onSignIn: () => openCleanSlateSignIn(this.openerService, this.notificationService),
			onSignOut: () => clearCleanSlateAuthAccount(this.secretStorageService, this.storageService),
			onExitToEditor: () => void this.exitToEditor(),
			onToggleRightPane: () => this.setRightPaneVisible(!this.rightPaneVisible)
		});
		const updateAccount = () => {
			this.shellView.updateAccount(shell, readCleanSlateAuthAccount(this.storageService));
			if (this.settingsPanelVisible) {
				void this.settingsPanel?.render({ preserveScroll: true });
			}
		};
		updateAccount();
		this.shellDisposables.add(this.storageService.onDidChangeValue(StorageScope.APPLICATION, CLEANSLATE_AUTH_ACCOUNT_STORAGE_KEY, this.shellDisposables)(updateAccount));
		this.leftNav = shell.leftNav;
		this.newChatButton = shell.newChatButton;
		this.leftNavToggleButton = shell.leftNavToggleButton;
		this.historyNavigation = shell.historyNavigation;
		this.shellDisposables.add(toDisposable(() => { this.historyNavigation = undefined; }));
		this.searchInput = shell.searchInput;
		this.workspaceList = shell.workspaceList;
		this.projectSidebarView = new CleanSlateAgentManagerSidebarView(this.workspaceList);
		this.pageButtons = { plugins: shell.pluginsButton, scheduled: shell.scheduledButton };
		this.shellDisposables.add(this.cleanSlateMainService.onDidChangeScheduledTasks(change => {
			this.scheduledTasks = [...change.tasks];
			this.renderScheduledTasks();
		}));
		this.shellDisposables.add(this.cleanSlateMainService.onDidFinishScheduledRun(event => this.notifyScheduledRunFinished(event)));
		// Signing in or changing provider settings must reach the next run too.
		this.shellDisposables.add(this.cleanSlateConfigService.onDidChangeConfiguration(() => void this.pushScheduledRunConfiguration()));
		// Changes made while this surface was closed were not heard, so an older
		// list must not show until the current one arrives.
		this.scheduledTasks = undefined;
		void this.loadScheduledTasks();
		this.threadTabsElement = shell.threadTabs;
		this.bindUpdateButton(shell.updateButton);
		this.bindUpdateMenuItem(shell.updateMenuItem, shell.updateBadge);
		this.rightPaneToggleButton = shell.rightPaneToggleButton;
		this.environmentToggle = dom.$('button.cleanSlate-agent-manager-right-tab-add') as HTMLButtonElement;
		this.environmentToggle.type = 'button';
		this.environmentToggle.title = 'Environment';
		this.environmentToggle.setAttribute('aria-label', 'Environment');
		this.environmentToggle.setAttribute('aria-pressed', 'false');
		dom.append(this.environmentToggle, dom.$(`span${ThemeIcon.asCSSSelector(Codicon.settings)}`));
		this.rightPaneToggleButton.before(this.environmentToggle);
		const environmentToggle = this.environmentToggle;
		this.shellDisposables.add(toDisposable(() => environmentToggle.remove()));
		this.environmentToggle.onclick = () => {
			this.environmentVisible = !this.environmentVisible;
			this.environmentExpanded = undefined;
			this.renderEnvironment();
		};
		this.bindNavResize(shell.navResizeHandle);
		shell.main.id = this.threadContentId;
		shell.main.setAttribute('role', 'tabpanel');
		this.buildMain(shell.main);
		this.workspaceBrowser.mount(shell.main, shell.leftNav);
		this.workspaceTerminals.mount(shell.main, shell.terminalToolbarHost);
		this.shellDisposables.add(new CleanSlateBrowserChromeController(root, hidden => {
			if (isMacintosh && this.integratedTitlebar) {
				void this.nativeHostService.updateWindowControls?.({ targetWindowId: dom.getWindow(root).vscodeWindowId, windowButtonsVisible: !hidden });
			}
			this.layout();
		}));
		this.shellDisposables.add(toDisposable(() => this.browserImportDialog.clear()));
		this.environmentHost = dom.append(shell.main, dom.$('aside.cleanSlate-environment-host'));
		this.environmentHost.hidden = true;
		this.environmentVisible = false;
		this.rightResizeHandle = shell.rightResizeHandle;
		this.bindRightPaneResize(this.rightResizeHandle);
		this.rightPane = shell.rightPane;
		this.buildRightPane(this.rightPane);
		this.startupLoadingOverlay = shell.startupLoadingOverlay;
		this.settingsOverlay = shell.settingsOverlay;
		this.applyStoredRightPaneWidth();
		this.updateLeftNavChrome();
		this.restoreRightPaneStateForActiveSession();
		this.shellDisposables.add(dom.addDisposableListener(this.targetWindow, 'resize', () => this.layout()));
	}

	private bindUpdateButton(button: HTMLButtonElement): void {
		const render = (state: UpdateState = this.updateService.state) => {
			let label: string | undefined;
			let icon = Codicon.arrowCircleUp;
			let enabled = true;

			switch (state.type) {
				case StateType.AvailableForDownload:
					label = localize('cleanSlate.agentManager.updateAvailable', 'Update available');
					break;
				case StateType.Downloading:
				case StateType.Overwriting:
					label = localize('cleanSlate.agentManager.updateDownloading', 'Downloading update');
					icon = Codicon.sync;
					enabled = false;
					break;
				case StateType.Downloaded:
					label = localize('cleanSlate.agentManager.updateInstall', 'Install update');
					break;
				case StateType.Updating:
					label = localize('cleanSlate.agentManager.updateInstalling', 'Installing update');
					icon = Codicon.sync;
					enabled = false;
					break;
				case StateType.Ready:
					label = localize('cleanSlate.agentManager.updateRestart', 'Restart to update');
					break;
			}

			button.classList.toggle('hidden', !label);
			button.disabled = !enabled;
			dom.clearNode(button);
			if (!label) {
				button.onclick = null;
				return;
			}
			const iconElement = dom.append(button, dom.$(`span${ThemeIcon.asCSSSelector(icon)}`));
			if (icon === Codicon.sync) {
				iconElement.classList.add('codicon-modifier-spin');
			}
			dom.append(button, dom.$('span')).textContent = label;
			button.title = state.type === StateType.AvailableForDownload || state.type === StateType.Downloaded || state.type === StateType.Ready
				? `${label}${state.update.productVersion ? ` ${state.update.productVersion}` : ''}`
				: label;
			button.setAttribute('aria-label', button.title);
			button.onclick = enabled ? () => void this.runUpdateAction(state) : null;
		};

		render();
		this.shellDisposables.add(this.updateService.onStateChange(render));
	}

	/**
	 * The header pill only appears once an update is actually pending, so Agent Manager
	 * had no way to *start* a check — on macOS Squirrel auto-downloads and there is no
	 * AvailableForDownload step, leaving the hourly timer or the IDE window as the only
	 * triggers. This account-menu row is that trigger, and reports progress in place.
	 */
	private bindUpdateMenuItem(item: HTMLButtonElement, badge: HTMLElement): void {
		let checkOutcome: { readonly message: string; readonly failed: boolean } | undefined;
		let outcomeTimer: number | undefined;
		let awaitingExplicitCheck = false;

		const reportOutcome = (message: string, failed: boolean) => {
			checkOutcome = { message, failed };
			if (outcomeTimer !== undefined) {
				this.targetWindow.clearTimeout(outcomeTimer);
			}
			outcomeTimer = this.targetWindow.setTimeout(() => {
				checkOutcome = undefined;
				outcomeTimer = undefined;
				render();
			}, 4000);
			render();
		};
		this.shellDisposables.add(toDisposable(() => {
			if (outcomeTimer !== undefined) {
				this.targetWindow.clearTimeout(outcomeTimer);
			}
		}));

		const render = (state: UpdateState = this.updateService.state) => {
			let label: string;
			let icon = Codicon.arrowCircleUp;
			let spinning = false;
			let enabled = true;
			let detail: string | undefined;

			switch (state.type) {
				case StateType.CheckingForUpdates:
					label = localize('cleanSlate.agentManager.updateChecking', 'Checking for updates...');
					icon = Codicon.sync;
					spinning = true;
					enabled = false;
					break;
				case StateType.AvailableForDownload:
					label = localize('cleanSlate.agentManager.updateDownload', 'Download update');
					detail = state.update.productVersion;
					break;
				case StateType.Downloading:
				case StateType.Overwriting:
					label = localize('cleanSlate.agentManager.updateDownloading', 'Downloading update');
					icon = Codicon.sync;
					spinning = true;
					enabled = false;
					break;
				case StateType.Downloaded:
					label = localize('cleanSlate.agentManager.updateInstall', 'Install update');
					detail = state.update.productVersion;
					break;
				case StateType.Updating:
					label = localize('cleanSlate.agentManager.updateInstalling', 'Installing update');
					icon = Codicon.sync;
					spinning = true;
					enabled = false;
					break;
				case StateType.Ready:
					label = localize('cleanSlate.agentManager.updateRestart', 'Restart to update');
					detail = state.update.productVersion;
					break;
				case StateType.Disabled:
					// Reads the same as Idle, and a click no-ops exactly like the workbench
					// command does in a build where the update service is switched off. Why
					// it is off stays in the tooltip rather than shouting from the row.
					label = localize('cleanSlate.agentManager.updateCheck', 'Check for updates');
					icon = Codicon.refresh;
					detail = this.describeUpdateDisablement(state.reason);
					break;
				case StateType.Uninitialized:
					label = localize('cleanSlate.agentManager.updateCheck', 'Check for updates');
					icon = Codicon.refresh;
					enabled = false;
					break;
				default:
					label = localize('cleanSlate.agentManager.updateCheck', 'Check for updates');
					icon = Codicon.refresh;
					detail = state.type === StateType.Idle ? state.error : undefined;
					break;
			}

			// The workbench announces "no updates available" with a modal dialog, which the
			// Agent Manager overlay sits on top of. Report the outcome in the row instead.
			if (checkOutcome) {
				label = checkOutcome.message;
				icon = checkOutcome.failed ? Codicon.warning : Codicon.check;
				spinning = false;
				enabled = false;
				detail = undefined;
			}

			// The dot means "there is an action waiting for you in here", so it tracks
			// actionable states only — not a check in flight, and not a download that
			// will finish on its own.
			const pending = state.type === StateType.AvailableForDownload
				|| state.type === StateType.Downloaded
				|| state.type === StateType.Ready;
			badge.classList.toggle('hidden', !pending);

			item.disabled = !enabled;
			dom.clearNode(item);
			const iconElement = dom.append(item, dom.$(`span${ThemeIcon.asCSSSelector(icon)}`));
			if (spinning) {
				iconElement.classList.add('codicon-modifier-spin');
			}
			dom.append(item, dom.$('span')).textContent = label;
			item.title = detail ? `${label} — ${detail}` : label;
			item.setAttribute('aria-label', item.title);
			item.onclick = !enabled
				? null
				: () => {
					if (state.type === StateType.Idle) {
						awaitingExplicitCheck = true;
					}
					void this.runUpdateAction(state);
				};
		};

		render();
		this.shellDisposables.add(this.updateService.onStateChange(state => {
			// Same signal the workbench uses for its dialog: an explicit check that lands
			// back on Idle found nothing. Any other landing state speaks for itself.
			if (state.type === StateType.CheckingForUpdates) {
				awaitingExplicitCheck = awaitingExplicitCheck || state.explicit;
			} else if (state.type === StateType.Idle && awaitingExplicitCheck) {
				awaitingExplicitCheck = false;
				reportOutcome(
					state.error ?? localize('cleanSlate.agentManager.updateUpToDate', 'No new updates'),
					!!state.error
				);
				return;
			} else {
				awaitingExplicitCheck = false;
			}
			render(state);
		}));
	}

	private describeUpdateDisablement(reason: DisablementReason): string {
		switch (reason) {
			case DisablementReason.NotBuilt:
				return localize('cleanSlate.agentManager.updateNotBuilt', 'Not available when running from source');
			case DisablementReason.DisabledByEnvironment:
				return localize('cleanSlate.agentManager.updateDisabledEnv', 'Disabled by the environment');
			case DisablementReason.ManuallyDisabled:
				return localize('cleanSlate.agentManager.updateDisabledSetting', 'Turned off by the update.mode setting');
			case DisablementReason.MissingConfiguration:
			case DisablementReason.InvalidConfiguration:
				return localize('cleanSlate.agentManager.updateMisconfigured', 'This build is not configured for updates');
			case DisablementReason.RunningAsAdmin:
				return localize('cleanSlate.agentManager.updateAdmin', 'Not available while running as administrator');
		}
	}

	private async runUpdateAction(state: UpdateState): Promise<void> {
		switch (state.type) {
			case StateType.Idle:
				await this.updateService.checkForUpdates(true);
				break;
			case StateType.AvailableForDownload:
				await this.updateService.downloadUpdate();
				break;
			case StateType.Downloaded:
				await this.updateService.applyUpdate();
				break;
			case StateType.Ready:
				await this.updateService.quitAndInstall();
				break;
		}
	}

	private applyStoredNavWidth(): void {
		const raw = this.storageService.get(CLEANSLATE_AGENT_MANAGER_NAV_WIDTH_STORAGE_KEY, StorageScope.PROFILE);
		const width = raw ? Number(raw) : CLEANSLATE_AGENT_MANAGER_NAV_WIDTH_DEFAULT;
		this.setNavWidth(width, false);
	}

	private setLeftNavVisible(visible: boolean): void {
		this.leftNavVisible = visible;
		this.updateLeftNavChrome();
		this.layoutRightPane();
	}

	private updateLeftNavChrome(): void {
		this.root?.classList.toggle('nav-collapsed', !this.leftNavVisible);
		this.syncTitlebarHeaderOffset();
		if (!this.leftNavToggleButton) {
			return;
		}
		this.leftNavToggleButton.classList.toggle('active', this.leftNavVisible);
		this.leftNavToggleButton.setAttribute('aria-pressed', String(this.leftNavVisible));
		this.leftNavToggleButton.title = this.leftNavVisible
			? localize('cleanSlate.agentManager.hideHistory', 'Hide history')
			: localize('cleanSlate.agentManager.showHistory', 'Show history');
		this.leftNavToggleButton.setAttribute('aria-label', this.leftNavToggleButton.title);
	}

	private setNavWidth(width: number, persist: boolean): number {
		const next = this.clampNavWidth(width);
		this.root?.style.setProperty('--cleanSlate-agent-manager-nav-width', `${next}px`);
		this.syncTitlebarHeaderOffset(next);
		if (persist) {
			this.storageService.store(CLEANSLATE_AGENT_MANAGER_NAV_WIDTH_STORAGE_KEY, String(next), StorageScope.PROFILE, StorageTarget.USER);
		}
		this.layoutRightPane();
		return next;
	}

	private syncTitlebarHeaderOffset(navWidth = CLEANSLATE_AGENT_MANAGER_NAV_WIDTH_DEFAULT): void {
		const titlebar = this.titlebarHeaderHost?.parentElement;
		if (!this.titlebarHeaderHost || !titlebar) {
			return;
		}
		let width = 0;
		if (this.leftNavVisible) {
			width = this.leftNav?.getBoundingClientRect().width ?? navWidth;
		}
		titlebar.style.setProperty('--cleanSlate-agent-manager-nav-width', `${Math.max(0, Math.round(width))}px`);
	}

	private clampNavWidth(width: number): number {
		const rootWidth = this.root?.clientWidth ?? 0;
		const min = CLEANSLATE_AGENT_MANAGER_NAV_WIDTH_MIN;
		const maxByRoot = rootWidth > 0
			? Math.max(min, rootWidth - CLEANSLATE_AGENT_MANAGER_MAIN_WIDTH_MIN)
			: CLEANSLATE_AGENT_MANAGER_NAV_WIDTH_MAX;
		const max = Math.min(CLEANSLATE_AGENT_MANAGER_NAV_WIDTH_MAX, maxByRoot);
		return Math.max(min, Math.min(max, Math.round(width)));
	}

	private bindNavResize(handle: HTMLElement): void {
		handle.tabIndex = 0;
		handle.setAttribute('role', 'separator');
		handle.setAttribute('aria-orientation', 'vertical');
		handle.setAttribute('aria-label', localize('cleanSlate.agentManager.resizeSidebar', 'Resize sidebar'));
		handle.title = handle.getAttribute('aria-label') ?? '';
		const dragDisposables = this.shellDisposables.add(new DisposableStore());
		const stopResize = (persistWidth?: number): void => {
			dragDisposables.clear();
			this.root?.classList.remove('resizing-nav');
			if (typeof persistWidth === 'number') {
				this.setNavWidth(persistWidth, true);
			}
		};
		this.shellDisposables.add(dom.addDisposableListener(handle, 'mousedown', event => {
			const mouseEvent = event as MouseEvent;
			if (mouseEvent.button !== 0) {
				return;
			}
			mouseEvent.preventDefault();
			const root = this.root;
			if (!root) {
				return;
			}
			this.hideWorkspaceSelector();
			root.classList.add('resizing-nav');
			const rootLeft = root.getBoundingClientRect().left;
			let latestWidth = this.clampNavWidth(mouseEvent.clientX - rootLeft);
			this.setNavWidth(latestWidth, false);
			dragDisposables.clear();
			dragDisposables.add(dom.addDisposableListener(this.targetWindow, 'mousemove', moveEvent => {
				const nextMouseEvent = moveEvent as MouseEvent;
				latestWidth = this.setNavWidth(nextMouseEvent.clientX - rootLeft, false);
			}));
			dragDisposables.add(dom.addDisposableListener(this.targetWindow, 'mouseup', () => stopResize(latestWidth)));
		}));
		this.shellDisposables.add(dom.addDisposableListener(handle, 'keydown', event => {
			const keyboardEvent = event as KeyboardEvent;
			const current = this.clampNavWidth(this.leftNav?.getBoundingClientRect().width ?? CLEANSLATE_AGENT_MANAGER_NAV_WIDTH_DEFAULT);
			if (keyboardEvent.key === 'ArrowLeft') {
				keyboardEvent.preventDefault();
				this.setNavWidth(current - 16, true);
			} else if (keyboardEvent.key === 'ArrowRight') {
				keyboardEvent.preventDefault();
				this.setNavWidth(current + 16, true);
			}
		}));
	}

	private buildRightPane(parent: HTMLElement): void {
		const parts = this.rightPaneView.build(parent);
		this.rightPaneTitle = parts.title;
		this.rightPaneBody = parts.body;
		this.rightPaneTabsEl = parts.tabs;
	}

	private environmentRenderVersion = 0;
	private readonly worktreeHost: ICleanSlateWorktreeHost | undefined;
	private environmentGitBusy = false;
	private environmentExpanded: { sessionId: string; sections: Set<string> } | undefined;
	private renderEnvironment(): void {
		const version = ++this.environmentRenderVersion;
		const host = this.environmentHost;
		if (!host) { return; }
		const visible = this.environmentVisible && !this.activeWorkspaceBrowserTabId && !this.workspaceTerminalsActive;
		host.hidden = !visible;
		host.parentElement?.classList.toggle('environment-visible', visible);
		this.environmentToggle?.setAttribute('aria-pressed', String(this.environmentVisible));
		if (!visible) { return; }
		const snapshot = this.sidebarViewModel.getCurrentSessionSnapshot();
		const sessionId = snapshot.id;
		const root = snapshot.workDir || snapshot.projectRoot || this.selectedWorkspaceEntry?.folderUri?.fsPath;
		const cwd = root?.startsWith('file:') ? URI.parse(root).fsPath : root;
		const current = () => this.environmentRenderVersion === version && this.sidebarViewModel.getActiveSessionId() === sessionId;
		const externalId = snapshot.externalAgent?.agentId;
		const externalDescriptor = externalId ? this.externalAgentDescriptors.get(externalId) : undefined;
		const previous = this.environmentExpanded;
		const expanded = previous && previous.sessionId === sessionId ? previous : { sessionId, sections: new Set<string>() };
		this.environmentExpanded = expanded;
		// A refresh while an action runs replaces its row, so its error cannot be shown there.
		const act = async (action: () => Promise<void>) => {
			try { await action(); } catch (error) { this.notificationService.error(error instanceof Error ? error.message : String(error)); }
		};
		renderCleanSlateEnvironment(host, {
			cwd,
			expanded: expanded.sections,
			agent: externalId ? externalDescriptor?.name ?? externalId : 'CleanSlate',
			agentIconUrl: FileAccess.asBrowserUri((externalDescriptor?.iconPath ?? 'vs/workbench/contrib/cleanSlate/browser/media/logo.png') as Parameters<typeof FileAccess.asBrowserUri>[0]).toString(true),
			agentIconMonochrome: externalDescriptor?.monochromeIcon,
			loadGit: () => cwd ? readCleanSlateEnvironmentGit(this.cleanSlateMainService, cwd) : Promise.resolve(undefined),
			loadChanges: async () => {
				const roots = cwd ? [URI.file(cwd)] : [];
				let failure: unknown;
				// The shared review reader tolerates unavailable Git commands. A summary
				// must distinguish that from a repository with no changes.
				const service = new Proxy(this.cleanSlateMainService, {
					get: (target, property, receiver) => property === 'executeCommand'
						? async (options: Parameters<ICleanSlateMainService['executeCommand']>[0]) => {
							try {
								const result = await target.executeCommand(options);
								const expectedAbsence = /not a git repository|bad revision 'HEAD'|ambiguous argument 'HEAD'/i.test(result.stderr);
								if (!result.success && !expectedAbsence) { failure = new Error(result.stderr || 'Could not read changes.'); }
								return result;
							} catch (error) { failure = error; throw error; }
						}
						: Reflect.get(target, property, receiver)
				});
				const changes = roots.length ? await collectGitReviewChanges(service, this.fileService, { roots, mode: 'working' }) : [];
				if (failure) { throw failure; }
				return { count: changes.length, added: changes.reduce((n, change) => n + change.added, 0), deleted: changes.reduce((n, change) => n + change.deleted, 0) };
			},
			loadUsage: async () => {
				if (externalId) { return this.cleanSlateMainService.getExternalAgentUsage(externalId); }
				const result = await this.cleanSlateConfigService.getManagedEntitlements();
				return formatCleanSlateEnvironmentUsage(result);
			},
			loadServers: async () => (await this.cleanSlateMainService.listBackgroundCommands())
				.filter(process => (process.sessionId === sessionId || (!!cwd && process.cwd === cwd)) && ['ready', 'running'].includes(process.status) && !!process.url)
				.map(process => ({ label: process.url ?? process.command, url: process.url })),
			loadPullRequest: async () => {
				if (!cwd || !current()) { throw new Error('The active task changed. Reopen Environment.'); }
				const result = await this.cleanSlateMainService.executeCommand({ command: 'gh pr view --json title,url,state', cwd, timeoutMs: 20000 });
				if (!result.success) {
					if (/no pull requests? found/i.test(result.stderr)) { return undefined; }
					throw new Error(result.stderr || 'Unable to check pull requests. Check GitHub CLI sign-in.');
				}
				const raw = result.stdout;
				const pr: unknown = JSON.parse(raw);
				if (typeof pr !== 'object' || !pr) { return undefined; }
				const value = pr as Record<string, unknown>;
				return typeof value.title === 'string' && typeof value.url === 'string' && typeof value.state === 'string'
					? { title: value.title, url: value.url, state: value.state } : undefined;
			},
			onGit: async (action, value) => {
				if (!cwd) { throw new Error('Select a project first.'); }
				if (this.environmentGitBusy) { throw new Error('A Git operation is already running.'); }
				this.environmentGitBusy = true;
				try { await runCleanSlateEnvironmentGitAction(this.cleanSlateMainService, cwd, current, action, value); }
				finally { this.environmentGitBusy = false; }
				if (current()) { this.renderEnvironment(); this.updatePendingEdits(); }
			},
			onWorktree: async path => {
				if (!current() || !cwd) { return; }
				const managed = (await this.worktreeHost?.list(cwd))?.find(worktree => extUriBiasedIgnorePathCase.isEqual(URI.file(worktree.path), URI.file(path)));
				if (managed) { await this.openWorktree(cwd, managed); }
				else { await this.startNewChatInProject({ id: URI.file(path).toString(), label: basename(URI.file(path)), folderUri: URI.file(path), description: path }); }
				this.renderEnvironment();
			},
			worktrees: this.worktreeHost && cwd ? {
				load: () => this.listWorktrees(cwd),
				onCreate: () => act(async () => { if (current()) { await this.startNewChatInWorktree(cwd); this.renderEnvironment(); } }),
				onReview: worktree => act(async () => { if (current()) { await this.reviewWorktree(cwd, worktree); this.renderEnvironment(); } }),
				onMerge: worktree => act(async () => { if (current() && await this.mergeWorktree(cwd, worktree)) { this.renderEnvironment(); this.updatePendingEdits(); } }),
				onDiscard: worktree => act(async () => { if (current() && await this.discardWorktree(worktree)) { this.renderEnvironment(); } })
			} : undefined,
			onChanges: () => { if (current()) { this.setReviewScopeMode('working'); this.selectRightPaneTab('review', true); } },
			onOpenUrl: url => openCleanSlateEnvironmentUrl(url, href => this.openerService.open(URI.parse(href), {
				openExternal: true, allowContributedOpeners: false, fromUserGesture: true, fromWorkspace: true
			}))
		});
	}

	/** The host's worktrees, described by the chat that works in them when there is one. */
	private async listWorktrees(cwd: string): Promise<ICleanSlateWorktree[]> {
		const [worktrees, sessions] = await Promise.all([this.worktreeHost!.list(cwd), this.getWorkspaceSessions()]);
		return worktrees.map(worktree => {
			const chats = sessions.filter(session => this.isSessionInWorktree(session, worktree));
			const titled = chats.find(session => this.sessionMapper.hasVisibleSessionContent(session));
			return { ...worktree, description: titled?.title || worktree.description, busy: worktree.busy || chats.some(session => this.isRunningSession(session)) };
		});
	}

	private isSessionInWorktree(session: ICleanSlateSessionSnapshot, worktree: ICleanSlateWorktree): boolean {
		const uri = this.projectProvider.getSessionWorkspaceUri(session);
		return !!uri && extUriBiasedIgnorePathCase.isEqualOrParent(uri, URI.file(worktree.path));
	}

	private async startNewChatInWorktree(cwd: string): Promise<void> {
		const request = this.workspaceSelectionRequest;
		// A chat started from another worktree still belongs to the project, not to that worktree's branch.
		const current = (await this.worktreeHost!.list(cwd)).find(worktree => extUriBiasedIgnorePathCase.isEqualOrParent(URI.file(cwd), URI.file(worktree.path)));
		if (current) {
			cwd = joinPath(URI.file(current.basePath), relativePath(URI.file(current.path), URI.file(cwd)) ?? '').fsPath;
		}
		// Declining to trust the project must not leave an unused worktree behind.
		if (!await this.instantiationService.invokeFunction(prepareCleanSlateProject, URI.file(cwd)) || request !== this.workspaceSelectionRequest) { return; }
		const created = await this.worktreeHost!.create({ cwd, description: localize('cleanSlate.agentManager.worktreeChat', 'Chat') });
		if (!created) { throw new Error(localize('cleanSlate.agentManager.worktreeNoGit', 'This project is not a Git repository.')); }
		// The user moved on to another chat or project meanwhile.
		if (request !== this.workspaceSelectionRequest) {
			if (!(await this.worktreeHost!.remove(created.worktree.path)).removed) {
				this.notificationService.info(localize('cleanSlate.agentManager.unusedWorktreeKept', 'The unused worktree {0} was kept because it has files that are not in Git.', created.worktree.path));
			}
			return;
		}
		await this.openWorktree(cwd, created.worktree);
		if (created.uncommittedBaseFiles > 0) {
			this.notificationService.info(localize('cleanSlate.agentManager.worktreeUncommitted', 'The new worktree starts from your last commit. {0} uncommitted file(s) stay in {1}.', created.uncommittedBaseFiles, created.worktree.basePath));
		}
	}

	/** False when the user stopped it or moved on to something else. */
	private async openWorktree(cwd: string, worktree: ICleanSlateWorktree): Promise<boolean> {
		const folderUri = URI.file(worktree.workspacePath);
		const request = ++this.workspaceSelectionRequest;
		if (!await this.instantiationService.invokeFunction(prepareCleanSlateWorktree, URI.file(cwd), folderUri) || request !== this.workspaceSelectionRequest) { return false; }
		const project = worktree.workspacePath === worktree.path ? worktree.basePath : worktree.workspacePath;
		await this.startNewChat({
			id: folderUri.toString(),
			label: `${basename(URI.file(project))} · ${basename(URI.file(worktree.path))}`,
			description: `${worktree.branch}\n${folderUri.fsPath}`,
			folderUri
		});
		return this.isSessionInWorktree(this.sidebarViewModel.getCurrentSessionSnapshot(), worktree);
	}

	private async reviewWorktree(cwd: string, worktree: ICleanSlateWorktree): Promise<void> {
		const active = this.sidebarViewModel.getCurrentSessionSnapshot();
		if (!this.isSessionInWorktree(active, worktree) && !await this.openWorktree(cwd, worktree)) { return; }
		// Commits are only visible when compared with where the branch started.
		this.setReviewScopeMode(worktree.unmergedCommits > 0 ? 'branch' : 'working');
		this.selectRightPaneTab('review', true);
	}

	private async mergeWorktree(cwd: string, worktree: ICleanSlateWorktree): Promise<boolean> {
		const { confirmed } = await this.dialogService.confirm({
			message: localize('cleanSlate.agentManager.mergeWorktree', 'Merge {0} into {1}?', worktree.branch, worktree.baseBranch ?? worktree.basePath),
			detail: localize('cleanSlate.agentManager.mergeWorktreeDetail', 'Uncommitted changes in the worktree are committed first. The merge goes into {0}.', worktree.basePath),
			primaryButton: localize('cleanSlate.agentManager.merge', 'Merge')
		});
		if (!confirmed) { return false; }
		let result = await this.worktreeHost!.merge(worktree.path, { message: worktree.description });
		if (result.status === 'conflicts') {
			const files = result.files.join('\n');
			if (result.inWorktree) {
				await this.dialogService.warn(
					localize('cleanSlate.agentManager.conflictsLeft', 'Some conflicts are not resolved yet'),
					localize('cleanSlate.agentManager.conflictsLeftDetail', '{0}\n\nFix them in {1}, stage the files, then merge again. Nothing was merged.', files, worktree.path));
				return true;
			}
			const { confirmed: resolve } = await this.dialogService.confirm({
				type: 'warning',
				message: localize('cleanSlate.agentManager.mergeConflicts', '{0} conflicts with {1}', result.branch, result.into),
				detail: localize('cleanSlate.agentManager.mergeConflictsDetail', '{0}\n\nNothing was merged and your main folder was not changed. You can put the conflicts in the worktree and fix them there.', files),
				primaryButton: localize('cleanSlate.agentManager.resolveInWorktree', 'Resolve in Worktree')
			});
			if (!resolve) { return true; }
			result = await this.worktreeHost!.merge(worktree.path, { keepConflicts: true });
			if (result.status === 'conflicts') {
				if (!await this.openWorktree(cwd, worktree)) { return true; }
				this.setReviewScopeMode('working');
				this.selectRightPaneTab('review', true);
				return true;
			}
		}
		// The open chat keeps its folder. Any other finished worktree is cleaned up.
		if (!this.isSessionInWorktree(this.sidebarViewModel.getCurrentSessionSnapshot(), worktree)) {
			try {
				if ((await this.worktreeHost!.remove(worktree.path)).removed) { await this.forgetWorktree(worktree); }
				else { this.notificationService.info(localize('cleanSlate.agentManager.worktreeKept', 'The worktree of {0} was kept because it still has files that are not in Git.', result.branch)); }
			} catch (error) { this.notificationService.warn(error instanceof Error ? error.message : String(error)); }
		}
		this.notificationService.info(localize('cleanSlate.agentManager.worktreeMerged', 'Merged {0} into {1}.', result.branch, result.into));
		return true;
	}

	private async discardWorktree(worktree: ICleanSlateWorktree): Promise<boolean> {
		const result = await this.worktreeHost!.remove(worktree.path);
		if (!result.removed) {
			const files = result.changedFiles.slice(0, 10).join('\n') + (result.changedFiles.length > 10 ? '\n…' : '');
			const { confirmed } = await this.dialogService.confirm({
				type: 'warning',
				message: localize('cleanSlate.agentManager.discardWorktree', 'Delete the unsaved work in {0}?', worktree.branch),
				detail: localize('cleanSlate.agentManager.discardWorktreeDetail', '{0} uncommitted file(s) and {1} commit(s) exist only in this worktree. This cannot be undone.\n\n{2}', result.changedFiles.length, result.unsavedCommits,
					[files, result.ignoredFiles ? localize('cleanSlate.agentManager.discardIgnored', 'Files that Git ignores, such as local settings or installed packages, are deleted too.') : ''].filter(Boolean).join('\n\n')),
				primaryButton: localize('cleanSlate.agentManager.discardWork', 'Delete Work')
			});
			if (!confirmed) { return false; }
			await this.worktreeHost!.remove(worktree.path, { discardUnsaved: true });
		}
		if (this.isSessionInWorktree(this.sidebarViewModel.getCurrentSessionSnapshot(), worktree)) {
			const folderUri = URI.file(worktree.basePath);
			await this.startNewChatInProject({ id: folderUri.toString(), label: basename(folderUri), folderUri, description: folderUri.fsPath });
		}
		await this.forgetWorktree(worktree);
		return true;
	}

	/** Drops the project entry and unused chats of a removed worktree. Conversations stay in history. */
	private async forgetWorktree(worktree: ICleanSlateWorktree): Promise<void> {
		const sessions = new Map((await this.getWorkspaceSessions()).map(session => [session.id, session]));
		// A chat without messages is only known to its tab.
		for (const id of this.openWorkspaceTabIds) {
			const session = this.sessionCache.get(id);
			if (session) { sessions.set(id, session); }
		}
		const unused = [...sessions.values()].filter(session => this.isSessionInWorktree(session, worktree) && !this.sessionMapper.hasVisibleSessionContent(session));
		await this.deleteSessions(unused);
		await this.removeWorkspaceEntry({ id: worktree.workspacePath, label: worktree.branch, folderUri: URI.file(worktree.workspacePath) });
	}

	private openRightPaneTab(tab: CleanSlateAgentManagerRightTab): void {
		if (!this.rightPaneOpenTabs.includes(tab)) {
			this.rightPaneOpenTabs = [...this.rightPaneOpenTabs, tab];
		}
	}

	private closeRightPaneTab(tab: CleanSlateAgentManagerRightTab): void {
		this.rightPaneOpenTabs = this.rightPaneOpenTabs.filter(openTab => openTab !== tab);
		if (this.rightPaneActiveTab === tab) {
			const fallback = this.rightPaneOpenTabs[this.rightPaneOpenTabs.length - 1];
			if (fallback) {
				this.selectRightPaneTab(fallback, false);
				return;
			}
			this.showRightPaneLauncher();
			return;
		}
		this.updateRightPaneChrome();
		this.saveRightPaneStateForActiveSession();
	}

	private showRightPaneLauncher(): void {
		this.rightPaneActiveTab = undefined;
		this.renderActiveRightPaneTab();
		this.updateRightPaneChrome();
		this.layoutRightPane();
		this.saveRightPaneStateForActiveSession();
	}

	private renderLauncherInRightPane(): void {
		if (!this.rightPaneBody || !this.rightPaneTitle) {
			return;
		}
		this.rightPaneMarkdownDisposables.clear();
		this.deactivateRightPaneTerminal();
		this.browserPaneActive = false;
		this.browserPaneViewport = undefined;
		void this.browserAutomationService.setOpenBrowserVisible(false, this.getActiveAgentManagerBrowserSurface());
		this.rightPaneTitle.textContent = localize('cleanSlate.agentManager.rightPaneTitle', 'Workspace');
		this.rightPaneBody.classList.remove('browser', 'terminal', 'review', 'file', 'side-chat');
		this.rightPaneBody.classList.add('launcher');
		this.rightPaneView.renderLauncher(
			this.rightPaneBody,
			['review', 'terminal', 'browser', 'artifacts', 'file', 'sideChat'],
			tab => this.selectRightPaneTab(tab, true)
		);
	}

	private applyStoredRightPaneWidth(): void {
		const raw = this.storageService.get(CLEANSLATE_AGENT_MANAGER_RIGHT_WIDTH_STORAGE_KEY, StorageScope.PROFILE);
		const width = raw ? Number(raw) : CLEANSLATE_AGENT_MANAGER_RIGHT_WIDTH_DEFAULT;
		this.setRightPaneWidth(width, false);
	}

	private setRightPaneWidth(width: number, persist: boolean): number {
		const next = this.clampRightPaneWidth(width);
		this.root?.style.setProperty('--cleanSlate-agent-manager-right-width', `${next}px`);
		if (persist) {
			this.storageService.store(this.activeWorkspaceBrowserTabId ? CLEANSLATE_BROWSER_CHAT_WIDTH_STORAGE_KEY : CLEANSLATE_AGENT_MANAGER_RIGHT_WIDTH_STORAGE_KEY, String(next), StorageScope.PROFILE, StorageTarget.USER);
		}
		this.scheduleBrowserPaneLayout();
		this.workspaceBrowser.layout();
		this.layoutTerminalPane();
		return next;
	}

	private clampRightPaneWidth(width: number): number {
		const minimum = this.rightPaneActiveTab === 'browserChat' ? 300 : CLEANSLATE_AGENT_MANAGER_RIGHT_WIDTH_MIN;
		const rootWidth = this.root?.clientWidth ?? 0;
		const navWidth = this.leftNavVisible ? (this.leftNav?.getBoundingClientRect().width ?? CLEANSLATE_AGENT_MANAGER_NAV_WIDTH_DEFAULT) : 0;
		const available = Math.max(0, rootWidth - navWidth);
		const maxByRoot = available > 0
			? Math.max(minimum, available - (this.activeWorkspaceBrowserTabId ? 240 : CLEANSLATE_AGENT_MANAGER_MAIN_WIDTH_MIN))
			: CLEANSLATE_AGENT_MANAGER_RIGHT_WIDTH_MAX;
		const max = Math.min(CLEANSLATE_AGENT_MANAGER_RIGHT_WIDTH_MAX, maxByRoot);
		return Math.max(minimum, Math.min(max, Math.round(width)));
	}

	private getCurrentRightPaneWidth(): number {
		return this.clampRightPaneWidth(this.rightPane?.getBoundingClientRect().width || CLEANSLATE_AGENT_MANAGER_RIGHT_WIDTH_DEFAULT);
	}

	private bindRightPaneResize(handle: HTMLElement): void {
		handle.tabIndex = 0;
		handle.setAttribute('role', 'separator');
		handle.setAttribute('aria-orientation', 'vertical');
		handle.setAttribute('aria-label', localize('cleanSlate.agentManager.resizeRightPane', 'Resize right pane'));
		handle.title = handle.getAttribute('aria-label') ?? '';
		const dragDisposables = this.shellDisposables.add(new DisposableStore());
		let frame: number | undefined;
		let latestWidth: number | undefined;
		const stopResize = (): void => {
			dragDisposables.clear();
			if (frame !== undefined) { this.targetWindow.cancelAnimationFrame(frame); frame = undefined; }
			this.root?.classList.remove('resizing-right');
			if (latestWidth !== undefined) { this.setRightPaneWidth(latestWidth, true); latestWidth = undefined; }
		};
		this.shellDisposables.add(toDisposable(stopResize));
		this.shellDisposables.add(dom.addDisposableListener(handle, 'mousedown', event => {
			const mouseEvent = event as MouseEvent;
			if (mouseEvent.button !== 0 || !this.root) { return; }
			mouseEvent.preventDefault();
			stopResize();
			// A visible separator already belongs to an open pane. Never remount
			// its transcript/composer just to start dragging it.
			this.hideWorkspaceSelector();
			this.root.classList.add('resizing-right');
			const rootRight = this.root.getBoundingClientRect().right;
			latestWidth = this.getCurrentRightPaneWidth();
			dragDisposables.add(dom.addDisposableListener(this.targetWindow, 'mousemove', moveEvent => {
				latestWidth = rootRight - (moveEvent as MouseEvent).clientX;
				if (frame !== undefined) { return; }
				frame = this.targetWindow.requestAnimationFrame(() => {
					frame = undefined;
					if (latestWidth !== undefined) { this.setRightPaneWidth(latestWidth, false); }
				});
			}));
			dragDisposables.add(dom.addDisposableListener(this.targetWindow, 'mouseup', stopResize));
			dragDisposables.add(dom.addDisposableListener(this.targetWindow, 'blur', stopResize));
		}));
		this.shellDisposables.add(dom.addDisposableListener(handle, 'keydown', event => {
			const keyboardEvent = event as KeyboardEvent;
			const current = this.getCurrentRightPaneWidth();
			if (keyboardEvent.key === 'ArrowLeft') {
				keyboardEvent.preventDefault();
				this.setRightPaneWidth(current + 16, true);
			} else if (keyboardEvent.key === 'ArrowRight') {
				keyboardEvent.preventDefault();
				this.setRightPaneWidth(current - 16, true);
			}
		}));
	}

	// TEMP DIAGNOSTIC (cross-workspace file leak on IDE handoff): log what is open /
	// dirty in this window right before the reload, so a repro captures whether the
	// leaked tabs arrive as dirty hot-exit backups or as clean editor-memento carryover.
	private logIdeHandoffDiagnostics(target: { readonly folderUri: URI } | { readonly workspaceUri: URI } | undefined): void {
		try {
			this.instantiationService.invokeFunction(accessor => {
				const workingCopyService = accessor.get(IWorkingCopyService);
				const editorService = accessor.get(IEditorService);
				const targetUri = target ? ('workspaceUri' in target ? target.workspaceUri : target.folderUri).toString() : '(none)';
				const currentFolders = this.workspaceContextService.getWorkspace().folders.map(f => f.uri.toString());
				const dirty = workingCopyService.dirtyWorkingCopies.map(wc => wc.resource.toString());
				const openEditors = editorService.editors.map(e => e.resource?.toString()).filter(Boolean);
				// eslint-disable-next-line no-console
				console.log('[CleanSlate][ide-handoff]', JSON.stringify({
					target: targetUri,
					currentWorkspace: currentFolders,
					dirtyWorkingCopies: dirty,
					openEditors
				}, null, 2));
			});
		} catch (error) {
			console.warn('[CleanSlate][ide-handoff] diagnostic failed', error);
		}
	}

	private async exitToEditor(): Promise<void> {
		// Capture the target before publishing the handoff. Publishing can update the
		// IDE's active chat and must not be allowed to change which project we open.
		const target = this.getActiveWorkspaceOpenTarget();
		this.logIdeHandoffDiagnostics(target);
		if (!target) {
			// "No project" is a valid selection, not a failure: the IDE button should
			// open (or reveal) an empty editor window rather than report an error.
			if (this.isActiveSelectionNoProject()) {
				await this.exitToEmptyEditor();
			} else {
				this.notificationService.error(localize('cleanSlate.agentManager.openIdeNoProject', 'Unable to open the IDE because the selected project location could not be resolved.'));
			}
			return;
		}
		await this.publishActiveSessionForIdeHandoff();
		if (this.isOpenTargetCurrentWorkspace(target)) {
			this.closeAgentManagerSurface();
			return;
		}
		// Opening a different project reloads the window, which re-runs the
		// Agent-Manager-by-default startup contribution. Leave a one-shot marker
		// so that specific launch lands in the editor instead of back here.
		await this.markIdeHandoffTarget(target);
		if (await this.openSelectedWorkspaceInIde(target)) {
			this.closeAgentManagerSurface();
		}
	}

	// The IDE button when "No project" is selected: reveal the bare editor. If the
	// current window is already empty there is nothing to reload, so just close the
	// surface; otherwise reload into an empty window and mark the handoff so that
	// launch lands in the editor instead of back in Agent Manager.
	private async exitToEmptyEditor(): Promise<void> {
		await this.publishActiveSessionForIdeHandoff();
		if (this.workspaceContextService.getWorkbenchState() === WorkbenchState.EMPTY) {
			this.closeAgentManagerSurface();
			return;
		}
		await this.markEmptyIdeHandoff();
		if (await this.openEmptyWindowInIde()) {
			this.closeAgentManagerSurface();
		}
	}

	// Whether the active Agent Manager selection is the "No project" entry. Mirrors
	// the resolution order in getActiveWorkspaceOpenTarget so the two stay in sync.
	private isActiveSelectionNoProject(): boolean {
		const snapshot = this.sidebarViewModel.getCurrentSessionSnapshot();
		const sessionEntry = this.projectProvider.getWorkspaceEntryForSession(snapshot, this.workspaceEntries);
		const entry = this.selectedWorkspaceEntry ?? sessionEntry;
		if (entry) {
			return this.projectProvider.isNoProjectEntry(entry);
		}
		// No entry and no session workspace URI means there is no project to open.
		return !this.projectProvider.getSessionWorkspaceUri(snapshot);
	}

	private async openEmptyWindowInIde(): Promise<boolean> {
		try {
			await this.hostService.openWindow({ forceReuseWindow: true });
			return true;
		} catch (error) {
			console.warn('[CleanSlate] Failed to open an empty Agent Manager window in IDE:', error);
			this.notificationService.error(localize('cleanSlate.agentManager.openIdeFailed', 'Unable to open the selected project in the IDE.'));
			return false;
		}
	}

	private async markEmptyIdeHandoff(): Promise<void> {
		this.storageService.store(
			CLEANSLATE_AGENT_MANAGER_IDE_HANDOFF_KEY,
			JSON.stringify({ empty: true, at: Date.now() }),
			StorageScope.APPLICATION,
			StorageTarget.MACHINE
		);
		// The window is about to be replaced; make sure the marker hits disk first.
		await this.storageService.flush();
	}

	private async markIdeHandoffTarget(target: { readonly folderUri: URI } | { readonly workspaceUri: URI }): Promise<void> {
		const uri = 'workspaceUri' in target ? target.workspaceUri : target.folderUri;
		this.storageService.store(
			CLEANSLATE_AGENT_MANAGER_IDE_HANDOFF_KEY,
			JSON.stringify({ uri: uri.toString(), at: Date.now() }),
			StorageScope.APPLICATION,
			StorageTarget.MACHINE
		);
		// The window is about to be replaced; make sure the marker hits disk first.
		await this.storageService.flush();
	}

	private closeAgentManagerSurface(): void {
		if (this.onExit) {
			this.onExit();
			return;
		}
		this.hide();
	}

	private async openSelectedWorkspaceInIde(target: { readonly folderUri: URI } | { readonly workspaceUri: URI }): Promise<boolean> {
		try {
			await this.hostService.openWindow([target], { forceReuseWindow: true });
			return true;
		} catch (error) {
			console.warn('[CleanSlate] Failed to open selected Agent Manager workspace in IDE:', error);
			this.notificationService.error(localize('cleanSlate.agentManager.openIdeFailed', 'Unable to open the selected project in the IDE.'));
			return false;
		}
	}

	private getActiveWorkspaceOpenTarget(): { readonly folderUri: URI } | { readonly workspaceUri: URI } | undefined {
		const snapshot = this.sidebarViewModel.getCurrentSessionSnapshot();
		const sessionEntry = this.projectProvider.getWorkspaceEntryForSession(snapshot, this.workspaceEntries);
		// The project highlighted in Agent Manager is the user's explicit choice.
		// Session metadata is only a fallback for startup/restoration races.
		const entry = this.selectedWorkspaceEntry ?? sessionEntry;
		if (entry && !this.projectProvider.isNoProjectEntry(entry)) {
			if (entry.workspaceUri) {
				return { workspaceUri: entry.workspaceUri };
			}
			if (entry.folderUri) {
				return { folderUri: entry.folderUri };
			}
		}
		const sessionUri = this.projectProvider.getSessionWorkspaceUri(snapshot);
		if (!sessionUri) {
			return undefined;
		}
		return sessionUri.path.toLowerCase().endsWith('.code-workspace')
			? { workspaceUri: sessionUri }
			: { folderUri: sessionUri };
	}

	private isOpenTargetCurrentWorkspace(target: { readonly folderUri: URI } | { readonly workspaceUri: URI }): boolean {
		const workspace = this.workspaceContextService.getWorkspace();
		if ('workspaceUri' in target) {
			return workspace.configuration?.toString() === target.workspaceUri.toString();
		}
		return workspace.folders.some(folder => folder.uri.toString() === target.folderUri.toString());
	}

	private async getActiveReviewScopeRoots(target = this.getActiveWorkspaceOpenTarget()): Promise<URI[]> {
		if (!target) {
			return [];
		}
		if ('folderUri' in target) {
			return [target.folderUri];
		}
		if (this.isOpenTargetCurrentWorkspace(target)) {
			return this.workspaceContextService.getWorkspace().folders.map(folder => folder.uri);
		}
		return this.resolveWorkspaceFileRoots(target.workspaceUri);
	}

	private async resolveWorkspaceFileRoots(workspaceUri: URI): Promise<URI[]> {
		try {
			const content = (await this.fileService.readFile(workspaceUri)).value.toString();
			const parsed = json.parse(content);
			const folders = Array.isArray(parsed?.folders)
				? parsed.folders.filter(isStoredWorkspaceFolder)
				: [];
			return toWorkspaceFolders(folders, workspaceUri, extUri).map(folder => folder.uri);
		} catch (error) {
			console.warn('[CleanSlate] Failed to resolve Agent Manager review workspace roots:', error);
			return [];
		}
	}

	private openSettingsFromAgentManager(): void {
		if (this.customizePage) { this.closeSettingsPanel(); this.showSettingsPanel(); return; }
		if (this.settingsPanelVisible) {
			this.closeSettingsPanel();
			this.recordWorkspaceLocation();
		} else {
			this.showSettingsPanel();
		}
	}

	private async maybeShowBrowserImport(): Promise<void> {
		if (this.browserSetupPending || !this.root?.isConnected || !this.activeWorkspaceBrowserTabId || this.settingsPanelVisible || this.browserImportDialog.value || this.storageService.getBoolean(cleanSlateBrowserSetupKey, StorageScope.APPLICATION, false)) { return; }
		this.browserSetupPending = true;
		try {
			// Discovery reads availability only. Password access begins after the
			// user explicitly confirms the selected migration categories.
			const sources = await this.nativeHostService.getBrowserImportSources();
			if (!this.root?.isConnected || !this.activeWorkspaceBrowserTabId || this.settingsPanelVisible || this.storageService.getBoolean(cleanSlateBrowserSetupKey, StorageScope.APPLICATION, false)) { return; }
			if (sources.length) { this.showBrowserImport(sources, true); }
			else { this.storageService.store(cleanSlateBrowserSetupKey, true, StorageScope.APPLICATION, StorageTarget.MACHINE); }
		} catch { /* Browsing remains available if profile discovery fails. */ }
		finally { this.browserSetupPending = false; }
	}

	private showBrowserImport(sources?: readonly IBrowserImportSource[], onboarding = false): void {
		if (!this.root || this.browserImportDialog.value) { return; }
		this.workspaceBrowser.setModalActive(true);
		this.browserImportDialog.value = new CleanSlateBrowserImportDialog(this.root, {
			nativeHost: this.nativeHostService, storage: this.storageService,
			startBrowsing: () => {
				const tab = this.workspaceBrowser.getTabs().find(tab => tab.title !== localize('cleanSlate.browser.newTab', 'New browser tab'));
				if (tab) { this.showWorkspaceBrowserTab(tab.id); }
				else { this.workspaceBrowser.focusAddress(); }
			}
		}, () => { this.browserImportDialog.clear(); this.workspaceBrowser.setModalActive(false); }, { sources, onboarding });
		this.storageService.store(cleanSlateBrowserSetupKey, true, StorageScope.APPLICATION, StorageTarget.MACHINE);
	}

	/** Opens an empty page over the chat area, replacing the other page if it is open. */
	private openCustomizeHost(): HTMLElement | undefined {
		const main = this.root?.querySelector<HTMLElement>('.cleanSlate-agent-manager-main');
		if (!main) { return undefined; }
		if (this.customizePage) { this.closeSettingsPanel(); }
		if (this.settingsPanelVisible) { return undefined; }
		this.workspaceSelectionRequest++;
		this.projectSidebarView?.setLoadingSession(undefined);
		if (this.activeWorkspaceBrowserTabId) {
			this.showThreadContent();
			this.renderThreadTabs();
		}
		this.settingsPanelVisible = true;
		this.workspaceBrowser.setVisible(false);
		if (this.workspaceTerminalsActive) { this.workspaceTerminals.hide(); }
		this.cancelBrowserPaneLayout();
		void this.browserAutomationService.setOpenBrowserVisible(false, this.getActiveAgentManagerBrowserSurface());
		this.customizeHost = dom.append(main, dom.$('.cleanSlate-agent-manager-customize-page'));
		this.customizeHost.style.cssText = 'position:absolute;inset:0;z-index:55;background:var(--vscode-editor-background);min-width:0;min-height:0';
		return this.customizeHost;
	}

	private disposeCustomizePage(): void {
		this.customizePage?.dispose();
		this.customizePage = undefined;
		this.customizeHost?.remove();
		this.customizeHost = undefined;
		this.updatePageButtons();
	}

	private updatePageButtons(): void {
		const kind = this.customizePage && this.getWorkspaceHistoryEntry().kind;
		this.root?.classList.toggle('page-open', !!this.customizePage);
		for (const [page, button] of Object.entries(this.pageButtons)) {
			button?.classList.toggle('active', page === kind);
			if (page === kind) { button?.setAttribute('aria-current', 'page'); } else { button?.removeAttribute('aria-current'); }
		}
	}

	private showScheduledPage(): void {
		if (this.customizePage instanceof CleanSlateScheduledTasksView) { return; }
		const host = this.openCustomizeHost();
		if (!host) { return; }
		this.customizePage = new CleanSlateScheduledTasksView(host, {
			onCreateTask: () => this.showScheduledTaskForm(),
			onRunNow: task => void this.runScheduledTaskNow(task),
			onTogglePause: task => void this.toggleScheduledTaskPaused(task),
			onEdit: task => this.showScheduledTaskForm(task),
			onDelete: task => void this.deleteScheduledTask(task),
			onOpenRun: (task, run) => void this.openScheduledRun(task, run)
		});
		this.renderScheduledTasks();
		this.updatePageButtons();
		this.recordWorkspaceLocation();
	}

	private showCustomizePage(): void {
		if (this.customizePage instanceof CleanSlatePluginsView) { return; }
		const host = this.openCustomizeHost();
		if (!host) { return; }
		const services = this.instantiationService.invokeFunction(createCleanSlatePluginsServices, () => {
			const snapshot = this.sidebarViewModel.getCurrentSessionSnapshot();
			const agentId = snapshot.externalAgent?.agentId;
			return { projectRoot: snapshot.projectRoot ?? this.workspaceContextService.getWorkspace().folders.find(folder => folder.uri.scheme === 'file')?.uri.fsPath,
				...(snapshot.externalAgent?.dataHome && (agentId === 'claude' || agentId === 'codex') ? { accounts: [{ source: agentId, dataHome: snapshot.externalAgent.dataHome }] } : {}) };
		}, () => this.closeSettingsPanel(), async url => {
			this.closeSettingsPanel();
			await this.workspaceBrowser.openTab(url);
		});
		this.customizePage = new CleanSlatePluginsView(host, query => this.cleanSlateMainService.discoverExternalAgentPlugins(query), services);
		this.updatePageButtons();
		this.recordWorkspaceLocation();
	}

	private showSettingsPanel(section: 'general' | 'browser' = 'general', openBrowserImport = false): void {
		if (!this.settingsOverlay || this.settingsPanelVisible) {
			return;
		}
		this.settingsPanelVisible = true;
		this.workspaceBrowser.setVisible(false);
		if (this.workspaceTerminalsActive) { this.workspaceTerminals.hide(); }
		this.cancelBrowserPaneLayout();
		void this.browserAutomationService.setOpenBrowserVisible(false, this.getActiveAgentManagerBrowserSurface());
		this.root?.classList.add('settings-panel-open');
		dom.clearNode(this.settingsOverlay);
		this.settingsOverlay.classList.add('visible');

		const panel = this.settingsPanel = new CleanSlateSettingsPanel(this.cleanSlateConfigService, this.cleanSlateService, {
			signIn: () => openCleanSlateSignIn(this.openerService, this.notificationService, this.cleanSlateMainService),
			upgradeToPro: () => openCleanSlateProCheckout(this.openerService, this.notificationService, this.cleanSlateMainService),
			signOut: () => clearCleanSlateAuthAccount(this.secretStorageService, this.storageService),
			manageAccount: () => openCleanSlateAccount(this.openerService, this.notificationService, this.cleanSlateMainService)
		}, this.cleanSlateMainService, { nativeHost: this.nativeHostService, storage: this.storageService, startBrowsing: () => {
			this.closeSettingsPanel();
			const first = this.workspaceBrowser.getTabs()[0];
			if (first) { this.showWorkspaceBrowserTab(first.id); }
			else { void this.workspaceBrowser.openTab().catch(error => this.notificationService.error(String(error))); }
		}, managePasswords: async () => {
			this.closeSettingsPanel();
			try {
				const model = this.workspaceBrowser.getActiveBrowserModel() ?? await this.workspaceBrowser.openTab();
				await model?.showPasswords();
			} catch (error) { this.notificationService.error(String(error)); }
		} }, () => this.instantiationService.invokeFunction(showCleanSlateChatImport));
		panel.mount(this.settingsOverlay, {
			initialSection: section,
			openBrowserImport,
			sidebarHeader: parent => {
				const back = dom.append(parent, dom.$('button.cleanSlate-settings-back')) as HTMLButtonElement;
				back.type = 'button';
				back.setAttribute('aria-label', localize('cleanSlate.agentManager.settingsBackToApp', 'Back to app'));
				dom.append(back, dom.$(`span${ThemeIcon.asCSSSelector(Codicon.arrowLeft)}`));
				dom.append(back, dom.$('span')).textContent = localize('cleanSlate.agentManager.settingsBackToApp', 'Back to app');
				back.onclick = () => {
					this.closeSettingsPanel();
					this.recordWorkspaceLocation();
				};
			}
		});
	}

	private closeSettingsPanel(): void {
		if (!this.settingsPanelVisible) {
			return;
		}
		this.settingsPanelVisible = false;
		this.settingsPanel?.dispose();
		this.disposeCustomizePage();
		this.settingsPanel = undefined;
		this.root?.classList.remove('settings-panel-open');
		if (this.settingsOverlay) {
			this.settingsOverlay.classList.remove('visible');
			dom.clearNode(this.settingsOverlay);
		}
		this.layoutRightPane();
		if (this.activeWorkspaceBrowserTabId) { this.workspaceBrowser.setVisible(true); }
		this.updateWorkspaceTerminalView();
	}

	private async publishActiveSessionForIdeHandoff(): Promise<void> {
		await this.sessionProvider.whenHostedRunsAccepted();
		try {
			const snapshot = this.sidebarViewModel.getCurrentSessionSnapshot();
			if (!this.sessionMapper.hasVisibleSessionContent(snapshot)) {
				await this.cleanSlateMainService.clearActiveThreadSession(this.getSnapshotWorkspaceId(snapshot));
				return;
			}
			await this.sessionProvider.publishActiveSessionForIdeHandoff();
		} catch (error) {
			console.warn('[CleanSlate] Failed to hand off Agent Manager session to IDE chat:', error);
		}
	}

	private buildMain(parent: HTMLElement): void {
		this.chatSurface = dom.append(parent, dom.$('.cleanSlate-agent-manager-chat.cleanSlate-chat-view'));
		const transcriptHost = dom.append(this.chatSurface, dom.$('.cleanSlate-agent-manager-transcript'));
		const bottomHost = this.bottomHost = dom.append(this.chatSurface, dom.$('.cleanSlate-agent-manager-bottom'));
		this.progressList = dom.append(bottomHost, dom.$('.cleanSlate-agent-manager-progress'));

		this.transcriptView = new CleanSlateTranscriptView(
			transcriptHost,
			this.transcriptRenderer,
			question => {
				this.planningQuestionView.show(question);
				this.planApprovalView?.hide();
			}
		);

		this.pendingEditsBarView = new CleanSlatePendingEditsBarView(
			bottomHost,
			this.pendingEditsRenderer,
			() => this.sidebarViewModel.acceptAll(),
			() => this.sidebarViewModel.rejectAll()
		);
		this.planPanelView = new CleanSlatePlanPanelView(bottomHost);

		this.composerView = new CleanSlateComposerView(bottomHost, {
			workspaceName: this.getSelectedWorkspaceLabel(),
			onWorkspaceSelector: anchor => void this.showWorkspaceSelector(anchor),
			imageDropTarget: this.chatSurface,
			mountPanels: inputBox => {
				this.planningQuestionView = new CleanSlatePlanningQuestionView(
					inputBox,
					() => this.composerView?.getInputElement(),
					() => {
						this.updatePlaceholder();
						this.updateApproveButtonVisibility();
					},
					() => this.sidebarViewModel.cancelExternalQuestion()
				);
				this.shellDisposables.add(dom.addDisposableListener(inputBox, 'cleanslate-planning-question-submit', (event: Event) => {
					const submission = (event as CustomEvent<ICleanSlatePlanningQuestionSubmission>).detail;
					void this.messageSubmitController.send(submission.message, submission.displayText, {
						userRenderPayload: stringifyCleanSlatePlanningAnswerPayload(submission.question)
					});
				}));
				this.planApprovalView = new CleanSlatePlanApprovalView(inputBox, {
					getInputValue: () => this.composerView?.getValue() ?? '',
					focusInput: () => this.composerView?.focus(),
					onApprove: () => void this.approvePlan(),
					onRevise: direction => {
						const revisionMessage = /^revise plan\b/i.test(direction) ? direction : `revise plan: ${direction}`;
						void this.messageSubmitController.send(revisionMessage, direction);
					},
					onDidChange: () => this.updatePlaceholder()
				});
				this.commandApprovalView = new CleanSlateCommandApprovalView(inputBox, {
					focusInput: () => this.composerView?.focus(),
					onApprove: blockId => {
						this.sidebarViewModel.approveCommand(blockId);
						this.updateCommandApprovalVisibility();
					},
					onApproveForSession: blockId => {
						this.sidebarViewModel.approveCommandForSession(blockId);
						this.updateCommandApprovalVisibility();
					},
					onRemember: (blockId, effect) => {
						this.sidebarViewModel.rememberCommand(blockId, effect);
						this.updateCommandApprovalVisibility();
					},
					onCancel: blockId => {
						this.sidebarViewModel.rejectCommand(blockId);
						this.updateCommandApprovalVisibility();
					},
					onDidChange: () => this.updatePlaceholder()
				});
			},
			onSubmit: () => this.handleComposerSubmit(),
			onStop: () => this.sidebarViewModel.abortGeneration(this),
			queue: createCleanSlateMessageQueueHandlers(this.sessionProvider),
			onImageAdded: imageDataUrl => this.sidebarViewModel.addPendingImage(imageDataUrl),
			onImageRemoved: index => this.sidebarViewModel.removePendingImage(index),
			onReasoningSelector: anchor => void this.reasoningSelectorRenderer.toggle(this.root ?? this.chatSurface, anchor),
			onInteractionModeChange: mode => this.sidebarViewModel.updateInteractionMode(mode),
			onPlanModeCommand: () => void this.sidebarViewModel.updatePlanMode(true),
			onPlanModeDisabled: () => void this.sidebarViewModel.updatePlanMode(false),
			onEditModeSelector: anchor => this.editModeSelectorRenderer.toggle(this.root ?? this.chatSurface, anchor),
			onModelSelector: anchor => void this.modelSelectorRenderer.toggle(this.root ?? this.chatSurface, anchor),
			onAgentSelector: anchor => void this.agentSelectorRenderer.toggle(this.root ?? this.chatSurface, anchor),
			onDeleteAnnotations: annotations => void this.annotationController.deleteVisible(annotations),
			onRemoveSelectionReference: index => this.sidebarViewModel.removePendingSelectionReference(index),
			onDidInputChange: () => this.composerDraftController.handleInputChange(),
			onKeyDown: event => {
				if (this.planningQuestionView.isVisible()) {
					return this.planningQuestionView.handleKeyDown(event);
				}
				if (this.commandApprovalView.isVisible()) {
					return this.commandApprovalView.handleKeyDown(event);
				}
				return false;
			},
			onEscape: () => {
				if (this.planningQuestionView.isVisible()) {
					this.planningQuestionView.dismiss();
					return true;
				}
				if (this.planApprovalView.isVisible()) {
					this.planApprovalView.dismiss(true);
					return true;
				}
				if (this.commandApprovalView.isVisible()) {
					this.commandApprovalView.cancel();
					return true;
				}
				return false;
			}
		});
		this.updateComposerWorkspaceSelectorState();

		this.updateModelDropdownState();
		this.updateReasoningDropdownState();
		this.updatePlanModeState();
		this.updateEditModeState();
		this.composerDraftController.updateContextWindowUsage();
		this.updateApproveButtonVisibility();
		this.updateCommandApprovalVisibility();
		this.updateAnnotationReferences(this.browserAutomationService.listCachedAnnotations(this.getActiveAgentManagerBrowserSurface()));
		this.updateIndexingState();
	}

	private setRightPaneVisible(visible: boolean): void {
		if (visible && !this.activeWorkspaceBrowserTabId && this.rightPaneActiveTab === 'browserChat') {
			this.rightPaneActiveTab = undefined;
			this.rightPaneOpenTabs = this.rightPaneOpenTabs.filter(tab => tab !== 'browserChat');
		}
		// A fresh pane opens on the launcher unless the session already has an
		// active surface to return to.
		if (visible && !this.rightPaneVisible && this.rightPaneActiveTab && !this.rightPaneOpenTabs.includes(this.rightPaneActiveTab)) {
			this.openRightPaneTab(this.rightPaneActiveTab);
		}

		this.rightPaneVisible = visible;
		if (!visible) {
			this.hideBrowserChatPopups();
			this.browserPaneActive = false;
			this.cancelBrowserPaneLayout();
			this.deactivateRightPaneTerminal();
			void this.browserAutomationService.setOpenBrowserVisible(false, this.getActiveAgentManagerBrowserSurface());
		} else {
			this.renderActiveRightPaneTab();
		}
		this.updateRightPaneChrome();
		this.layoutRightPane();
		this.saveRightPaneStateForActiveSession();
	}

	private syncRightPaneStateWithActiveSession(): void {
		if (this.activeWorkspaceBrowserTabId) { return; }
		const activeSessionId = this.sidebarViewModel.getActiveSessionId();
		if (this.rightPaneStateSessionId === activeSessionId) {
			return;
		}
		const previousSessionId = this.rightPaneStateSessionId;
		this.saveRightPaneStateForSession(previousSessionId);
		void this.browserAutomationService.setOpenBrowserVisible(false, this.getAgentManagerBrowserSurfaceForSession(previousSessionId));
		this.restoreRightPaneStateForSession(activeSessionId);
		if (this.environmentVisible) { this.renderEnvironment(); }
		this.adoptVisibleIdeBrowserForActiveSessionIfNeeded();
	}

	private getActiveAgentManagerBrowserSurface(): CleanSlateBrowserSurface {
		return this.getAgentManagerBrowserSurfaceForSession(this.sidebarViewModel.getActiveSessionId());
	}

	private getAgentManagerBrowserSurfaceForSession(sessionId: string | undefined): CleanSlateBrowserSurface {
		return sessionId ? `agentManager:${sessionId}` : 'agentManager';
	}

	private isActiveAgentManagerBrowserSurface(surface: CleanSlateBrowserSurface): boolean {
		return surface === this.getActiveAgentManagerBrowserSurface();
	}

	private getSessionIdForAgentManagerBrowserSurface(surface: CleanSlateBrowserSurface): string | undefined {
		return surface.startsWith('agentManager:') ? surface.slice('agentManager:'.length) : undefined;
	}

	private cacheBrowserStateForSurface(state: ICleanSlateBrowserState): void {
		const sessionId = this.getSessionIdForAgentManagerBrowserSurface(state.surface);
		if (!sessionId) {
			return;
		}
		const current = this.rightPaneStateBySession.get(sessionId);
		const openTabs = current?.openTabs?.includes('browser')
			? current.openTabs
			: [...(current?.openTabs ?? []), 'browser' as const];
		this.rightPaneStateBySession.set(sessionId, {
			visible: current?.visible ?? true,
			activeTab: current?.activeTab ?? 'browser',
			openTabs,
			latestBrowserState: state,
			artifacts: new Map(current?.artifacts)
		});
	}

	private saveRightPaneStateForActiveSession(): void {
		if (this.activeWorkspaceBrowserTabId) {
			this.browserChatPaneVisible = this.rightPaneVisible && this.rightPaneActiveTab === 'browserChat';
			this.storageService.store(CLEANSLATE_BROWSER_CHAT_VISIBLE_STORAGE_KEY, this.browserChatPaneVisible, StorageScope.PROFILE, StorageTarget.MACHINE);
			return;
		}
		this.saveRightPaneStateForSession(this.rightPaneStateSessionId ?? this.sidebarViewModel.getActiveSessionId());
	}

	private saveRightPaneStateForSession(sessionId: string | undefined): void {
		// Browser conversation chrome never belongs to a project thread.
		if (this.activeWorkspaceBrowserTabId || this.rightPaneActiveTab === 'browserChat') { return; }
		if (!sessionId) {
			return;
		}
		this.rightPaneStateBySession.set(sessionId, {
			visible: this.rightPaneVisible,
			activeTab: this.rightPaneActiveTab,
			openTabs: [...this.rightPaneOpenTabs],
			latestBrowserState: this.latestBrowserState,
			artifacts: new Map(this.rightPaneArtifacts)
		});
	}

	private restoreRightPaneStateForActiveSession(): void {
		this.restoreRightPaneStateForSession(this.sidebarViewModel.getActiveSessionId());
	}

	private restoreRightPaneStateForSession(sessionId: string | undefined): void {
		const previousSessionId = this.rightPaneStateSessionId;
		if (previousSessionId && previousSessionId !== sessionId) {
			void this.browserAutomationService.setOpenBrowserVisible(false, this.getAgentManagerBrowserSurfaceForSession(previousSessionId));
		}
		this.rightPaneStateSessionId = sessionId;
		const state = sessionId ? this.rightPaneStateBySession.get(sessionId) : undefined;
		this.rightPaneVisible = state?.activeTab === 'browserChat' ? false : state?.visible ?? false;
		this.rightPaneActiveTab = state?.activeTab === 'browserChat' ? undefined : state?.activeTab ?? (this.rightPaneVisible ? 'review' : undefined);
		this.rightPaneOpenTabs = state?.openTabs
			? state.openTabs.filter(tab => tab !== 'browserChat')
			: (this.rightPaneActiveTab ? [this.rightPaneActiveTab] : []);
		if (this.rightPaneActiveTab && !this.rightPaneOpenTabs.includes(this.rightPaneActiveTab)) {
			this.rightPaneOpenTabs = [...this.rightPaneOpenTabs, this.rightPaneActiveTab];
		}
		this.latestBrowserState = state?.latestBrowserState;
		this.rightPaneArtifacts.clear();
		if (state) {
			for (const [tab, artifact] of state.artifacts) {
				if (this.isArtifactForActiveSession(artifact)) {
					this.rightPaneArtifacts.set(tab, artifact);
				}
			}
		}

		if (!this.root || !this.rightPaneBody) {
			return;
		}

		if (!this.rightPaneVisible) {
			this.deactivateRightPaneTerminal();
			this.browserPaneActive = false;
			this.cancelBrowserPaneLayout();
			void this.browserAutomationService.setOpenBrowserVisible(false, this.getAgentManagerBrowserSurfaceForSession(sessionId));
		} else {
			this.renderActiveRightPaneTab();
		}
		this.updateRightPaneChrome();
		this.layoutRightPane();
		this.restoreBrowserPaneForSession(sessionId);
		if (this.environmentVisible) { this.renderEnvironment(); }
	}

	private restoreBrowserPaneForSession(sessionId: string | undefined): void {
		const state = this.latestBrowserState;
		if (!sessionId || !this.rightPaneVisible || this.rightPaneActiveTab !== 'browser' || !state?.url) {
			return;
		}
		void this.browserAutomationService.openInAgentManager(state.url, this.getAgentManagerBrowserSurfaceForSession(sessionId)).then(nextState => {
			if (this.rightPaneStateSessionId === sessionId && this.rightPaneActiveTab === 'browser') {
				this.openBrowserInRightPane(nextState);
			}
		}).catch(error => this.handleBrowserPaneActionError('restore browser', error));
	}

	private adoptVisibleIdeBrowserForActiveSessionIfNeeded(): void {
		const sessionId = this.sidebarViewModel.getActiveSessionId();
		if (!sessionId || this.rightPaneStateBySession.has(sessionId)) {
			return;
		}
		if (this.rightPaneVisible && this.rightPaneActiveTab === 'browser' && this.latestBrowserState?.url) {
			return;
		}

		const request = ++this.ideBrowserAdoptionRequest;
		void this.browserAutomationService.revealOpenBrowser('ide').then(async state => {
			if (request !== this.ideBrowserAdoptionRequest
				|| !state?.url
				|| !state.visible
				|| !this.root
				|| this.root.classList.contains('hidden')
				|| this.sidebarViewModel.getActiveSessionId() !== sessionId
				|| this.rightPaneStateBySession.has(sessionId)
				|| this.ideBrowserHiddenForAgentManager
			) {
				return;
			}

			await this.browserAutomationService.setOpenBrowserVisible(false, 'ide');
			if (request !== this.ideBrowserAdoptionRequest
				|| !this.root
				|| this.root.classList.contains('hidden')
				|| this.sidebarViewModel.getActiveSessionId() !== sessionId
			) {
				void this.browserAutomationService.setOpenBrowserVisible(true, 'ide')
					.catch(error => console.warn('[CleanSlateAgentWorkspaceOverlay] Failed to restore IDE browser visibility:', error));
				return;
			}

			const nextState = await this.browserAutomationService.openInAgentManager(state.url, this.getAgentManagerBrowserSurfaceForSession(sessionId));
			if (request !== this.ideBrowserAdoptionRequest || this.sidebarViewModel.getActiveSessionId() !== sessionId) {
				void this.browserAutomationService.setOpenBrowserVisible(true, 'ide')
					.catch(error => console.warn('[CleanSlateAgentWorkspaceOverlay] Failed to restore IDE browser visibility:', error));
				return;
			}

			this.ideBrowserHiddenForAgentManager = true;
			this.openBrowserInRightPane(nextState);
		}).catch(error => this.handleBrowserPaneActionError('adopt IDE browser', error));
	}

	private restoreIdeBrowserAfterAgentManagerClose(): void {
		this.ideBrowserAdoptionRequest++;
		if (!this.ideBrowserHiddenForAgentManager) {
			return;
		}
		this.ideBrowserHiddenForAgentManager = false;
		if (this.root && !this.root.classList.contains('hidden')) {
			return;
		}
		void this.browserAutomationService.setOpenBrowserVisible(true, 'ide')
			.catch(error => console.warn('[CleanSlateAgentWorkspaceOverlay] Failed to restore IDE browser visibility:', error));
	}

	private updateRightPaneChrome(): void {
		const browserChat = this.rightPaneActiveTab === 'browserChat';
		const visible = this.rightPaneVisible && (browserChat ? !!this.activeWorkspaceBrowserTabId && this.workspaceBrowser.hasActivePage() : !this.activeWorkspaceBrowserTabId);
		if (!visible && browserChat) { this.hideBrowserChatPopups(); }
		this.workspaceBrowser.setChatVisible(visible && !!this.activeWorkspaceBrowserTabId && this.rightPaneActiveTab === 'browserChat');
		this.root?.classList.toggle('right-pane-visible', visible);
		this.rightPane?.classList.toggle('visible', visible);
		this.rightPane?.classList.toggle('launcher', this.rightPaneActiveTab === undefined);
		this.rightPane?.classList.toggle('browser-chat', this.rightPaneActiveTab === 'browserChat');
		this.rightResizeHandle?.classList.toggle('visible', visible);
		if (this.rightPaneTabsEl) {
			this.rightPaneView.renderTabStrip(this.rightPaneTabsEl, this.rightPaneOpenTabs, this.rightPaneActiveTab, {
				onSelect: tab => this.selectRightPaneTab(tab, true),
				onCloseTab: tab => this.closeRightPaneTab(tab),
				onAdd: () => this.showRightPaneLauncher()
			});
		}
		if (!this.rightPaneToggleButton) {
			return;
		}
		this.rightPaneToggleButton.classList.toggle('active', visible);
		this.rightPaneToggleButton.setAttribute('aria-pressed', String(visible));
	}

	private onWorkspaceBrowserChanged(): void {
		this.renderThreadTabs();
		if (this.activeWorkspaceBrowserTabId) {
			this.updateRightPaneChrome();
			this.workspaceBrowser.layout();
		}
	}

	private layoutRightPane(): void {
		if (!this.root) {
			return;
		}
		this.setRightPaneWidth(this.getCurrentRightPaneWidth(), false);
		this.scheduleBrowserPaneLayout();
		this.layoutTerminalPane();
		this.workspaceBrowser.layout();
	}

	private scheduleBrowserPaneLayout(): void {
		if (this.activeWorkspaceBrowserTabId || this.settingsPanelVisible || !this.browserPaneActive || !this.rightPaneVisible || !this.rightPaneBody || !this.root || this.root.classList.contains('hidden')) {
			return;
		}
		if (typeof this.browserPaneLayoutFrame === 'number') {
			this.targetWindow.cancelAnimationFrame(this.browserPaneLayoutFrame);
		}
		this.browserPaneLayoutFrame = this.targetWindow.requestAnimationFrame(() => {
			this.browserPaneLayoutFrame = undefined;
			this.layoutBrowserPane();
			this.targetWindow.requestAnimationFrame(() => this.layoutBrowserPane());
		});
		this.scheduleBrowserPaneSettledLayout();
	}

	private scheduleBrowserPaneSettledLayout(): void {
		if (typeof this.browserPaneLayoutSettleTimeout === 'number') {
			this.targetWindow.clearTimeout(this.browserPaneLayoutSettleTimeout);
		}
		this.browserPaneLayoutSettleTimeout = this.targetWindow.setTimeout(() => {
			this.browserPaneLayoutSettleTimeout = undefined;
			this.layoutBrowserPane(false);
		}, 240);
	}

	private cancelBrowserPaneLayout(): void {
		if (typeof this.browserPaneLayoutFrame === 'number') {
			this.targetWindow.cancelAnimationFrame(this.browserPaneLayoutFrame);
			this.browserPaneLayoutFrame = undefined;
		}
		if (typeof this.browserPaneLayoutSettleTimeout === 'number') {
			this.targetWindow.clearTimeout(this.browserPaneLayoutSettleTimeout);
			this.browserPaneLayoutSettleTimeout = undefined;
		}
	}

	private layoutBrowserPane(retryOnInvalid = true): void {
		if (this.activeWorkspaceBrowserTabId || this.settingsPanelVisible || !this.browserPaneActive || !this.rightPaneVisible || !this.rightPaneBody || !this.root) {
			return;
		}
		const rect = (this.browserPaneViewport ?? this.rightPaneBody).getBoundingClientRect();
		const paneRect = this.rightPaneBody.getBoundingClientRect();
		const rootRect = this.root.getBoundingClientRect();
		const clippedLeft = Math.max(rect.left, paneRect.left, rootRect.left);
		const clippedTop = Math.max(rect.top, paneRect.top, rootRect.top);
		const clippedRight = Math.min(rect.right, paneRect.right, rootRect.right);
		const clippedBottom = Math.min(rect.bottom, paneRect.bottom, rootRect.bottom);
		const width = clippedRight - clippedLeft;
		const height = clippedBottom - clippedTop;
		const isPaneStillEntering = rect.left > rootRect.right - 240 || width < Math.min(240, rect.width * 0.5);
		if (rect.width <= 0 || rect.height <= 0 || width <= 0 || height <= 0 || isPaneStillEntering) {
			void this.browserAutomationService.setOpenBrowserVisible(false, this.getActiveAgentManagerBrowserSurface());
			if (retryOnInvalid) {
				this.scheduleBrowserPaneSettledLayout();
			}
			return;
		}
		void this.browserAutomationService.layoutOpenBrowser({
			x: clippedLeft,
			y: clippedTop,
			width,
			height
		}, this.getActiveAgentManagerBrowserSurface()).then(() => {
			// The screen may have switched while the asynchronous native layout
			// request was in flight. Settings owns the full Agent Manager surface,
			// so a late right-pane composition must not cross that route boundary.
			if (this.settingsPanelVisible || this.activeWorkspaceBrowserTabId) {
				return this.browserAutomationService.setOpenBrowserVisible(false, this.getActiveAgentManagerBrowserSurface());
			}
			return undefined;
		});
	}

	private openBrowserInRightPane(state: ICleanSlateBrowserState): void {
		if (!this.isActiveAgentManagerBrowserSurface(state.surface)) {
			return;
		}
		if (!this.root || this.root.classList.contains('hidden') || !this.rightPaneBody) {
			return;
		}
		this.latestBrowserState = state;
		this.selectRightPaneTab('browser', true);
		this.saveRightPaneStateForActiveSession();
	}

	private isPlanningPaneArtifact(artifact: IArtifact): boolean {
		return artifact.type === 'implementation_plan' || artifact.type === 'analysis' || artifact.type === 'walkthrough';
	}

	private openArtifactInRightPane(artifact: IArtifact): void {
		if (!this.root || this.root.classList.contains('hidden') || !this.rightPaneBody) {
			return;
		}
		const tab = this.getRightPaneTabForArtifact(artifact);
		this.rightPaneArtifacts.set(tab, artifact);
		this.selectRightPaneTab('artifacts', true);
		this.saveRightPaneStateForActiveSession();
	}

	private cacheRightPaneArtifactForSession(artifact: IArtifact): void {
		if (!this.isPlanningPaneArtifact(artifact)) {
			return;
		}
		const sessionId = this.getArtifactSessionId(artifact);
		if (!sessionId) {
			return;
		}
		const tab = this.getRightPaneTabForArtifact(artifact);
		const current = this.rightPaneStateBySession.get(sessionId);
		const artifacts = new Map(current?.artifacts);
		artifacts.set(tab, artifact);
		this.rightPaneStateBySession.set(sessionId, {
			visible: true,
			activeTab: 'artifacts',
			latestBrowserState: current?.latestBrowserState,
			artifacts
		});
	}

	private selectRightPaneTab(tab: CleanSlateAgentManagerRightTab, reveal: boolean): void {
		this.rightPaneActiveTab = tab;
		this.openRightPaneTab(tab);
		if (reveal) {
			this.rightPaneVisible = true;
		}
		this.renderActiveRightPaneTab();
		this.updateRightPaneChrome();
		this.layoutRightPane();
		this.saveRightPaneStateForActiveSession();
	}

	private renderFileInRightPane(): void {
		if (!this.rightPaneBody || !this.rightPaneTitle) {
			return;
		}
		this.rightPaneTitle.textContent = localize('cleanSlate.agentManager.fileTitle', 'Files');
		this.rightPaneBody.classList.remove('browser', 'terminal', 'review', 'launcher');
		this.rightPaneBody.classList.add('file');

		// If the file view is already mounted, keep it. Rebuilding would dispose the
		// editor and drop the open file — which happens on incidental re-renders such
		// as dragging the outer right-pane boundary. The tree still re-resolves its
		// roots, so switching to a session in another project reloads the listing.
		if (this.fileEditor && this.fileLayoutEl && this.rightPaneBody.contains(this.fileLayoutEl)) {
			void this.refreshFileTreeRoots();
			return;
		}

		this.rightPaneMarkdownDisposables.clear();
		this.deactivateRightPaneTerminal();
		this.browserPaneActive = false;
		this.browserPaneViewport = undefined;
		void this.browserAutomationService.setOpenBrowserVisible(false, this.getActiveAgentManagerBrowserSurface());
		dom.clearNode(this.rightPaneBody);

		const layout = dom.append(this.rightPaneBody, dom.$('.cleanSlate-agent-manager-file'));
		this.fileLayoutEl = layout;
		const editorHost = dom.append(layout, dom.$('.cleanSlate-agent-manager-file-editor'));
		const resizer = dom.append(layout, dom.$('.cleanSlate-agent-manager-file-resizer'));
		resizer.setAttribute('role', 'separator');
		resizer.setAttribute('aria-orientation', 'vertical');
		resizer.title = localize('cleanSlate.agentManager.fileResize', 'Resize file tree');
		const tree = dom.append(layout, dom.$('.cleanSlate-agent-manager-file-tree'));
		this.fileTreeEl = tree;
		this.fileTreeRootsKey = undefined;
		tree.style.flexBasis = `${this.fileTreeWidth}px`;

		this.rightPaneMarkdownDisposables.add(dom.addDisposableListener(resizer, 'mousedown', event => {
			const mouseEvent = event as MouseEvent;
			if (mouseEvent.button !== 0) {
				return;
			}
			mouseEvent.preventDefault();
			const layoutRect = layout.getBoundingClientRect();
			resizer.classList.add('resizing');
			const dragDisposables = new DisposableStore();
			const applyWidth = (clientX: number) => {
				const width = Math.min(Math.max(layoutRect.right - clientX, 160), Math.max(220, layoutRect.width - 260));
				this.fileTreeWidth = Math.round(width);
				tree.style.flexBasis = `${this.fileTreeWidth}px`;
			};
			dragDisposables.add(dom.addDisposableListener(this.targetWindow, 'mousemove', moveEvent => applyWidth((moveEvent as MouseEvent).clientX)));
			dragDisposables.add(dom.addDisposableListener(this.targetWindow, 'mouseup', () => {
				resizer.classList.remove('resizing');
				dragDisposables.dispose();
			}));
		}));

		const editor = this.instantiationService.createInstance(
			CodeEditorWidget,
			editorHost,
			{
				automaticLayout: true,
				readOnly: false,
				scrollBeyondLastLine: false,
				minimap: { enabled: false },
				overviewRulerLanes: 0,
				lineNumbersMinChars: 3,
				padding: { top: 10, bottom: 10 }
			},
			{ contributions: EditorExtensionsRegistry.getEditorContributions() }
		);
		this.fileEditor = editor;
		this.rightPaneMarkdownDisposables.add(toDisposable(() => {
			this.fileModelRef?.dispose();
			this.fileModelRef = undefined;
			editor.dispose();
			if (this.fileEditor === editor) {
				this.fileEditor = undefined;
			}
			this.fileLayoutEl = undefined;
			this.fileTreeEl = undefined;
			this.fileTreeRootsKey = undefined;
			this.fileEditorPlaceholder = undefined;
		}));
		// "Add to Chat" inside this embedded editor targets the agent manager
		// composer, not the IDE chat view.
		this.rightPaneMarkdownDisposables.add(registerCleanSlateEditorChatTarget(editor, reference => {
			this.sidebarViewModel.addPendingSelectionReference(reference);
			this.renderSelectionReferences();
		}));

		const placeholder = dom.append(editorHost, dom.$('.cleanSlate-agent-manager-file-placeholder'));
		placeholder.textContent = localize('cleanSlate.agentManager.filePlaceholder', 'Select a file to view.');
		this.fileEditorPlaceholder = placeholder;

		void this.refreshFileTreeRoots();
	}

	/**
	 * The tree lists the project the inspected session belongs to, not whatever
	 * folder the host IDE window happens to have open.
	 */
	private async refreshFileTreeRoots(): Promise<void> {
		const token = ++this.fileTreeToken;
		const roots = await this.getActiveReviewScopeRoots();
		const tree = this.fileTreeEl;
		if (token !== this.fileTreeToken || this.rightPaneActiveTab !== 'file' || !tree || !tree.isConnected) {
			return;
		}
		const rootsKey = roots.map(root => root.toString()).join('\n');
		if (this.fileTreeRootsKey === rootsKey) {
			return;
		}
		const hadRoots = this.fileTreeRootsKey !== undefined;
		this.fileTreeRootsKey = rootsKey;
		dom.clearNode(tree);
		if (hadRoots) {
			// The previously opened file belongs to the project we just navigated away from.
			this.clearEmbeddedFile();
		}
		if (!roots.length) {
			dom.append(tree, dom.$('.cleanSlate-agent-manager-file-empty')).textContent = localize('cleanSlate.agentManager.fileNoWorkspace', 'No folder is open.');
			return;
		}
		for (const root of roots) {
			void this.renderFileTreeChildren(tree, root, 0, token);
		}
	}

	private clearEmbeddedFile(): void {
		this.fileModelRef?.dispose();
		this.fileModelRef = undefined;
		this.fileEditor?.setModel(null);
		this.fileEditorPlaceholder?.classList.remove('hidden');
	}

	private openFileFromAgent(resource: URI, selection?: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number }): void {
		if (!this.rightPaneVisible) {
			this.setRightPaneVisible(true);
		}
		if (this.rightPaneActiveTab !== 'file') {
			this.selectRightPaneTab('file', true);
		}
		void this.openFileInEmbeddedEditor(resource, selection);
	}

	private async openFileInEmbeddedEditor(uri: URI, selection?: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number }): Promise<void> {
		const editor = this.fileEditor;
		if (!editor) {
			return;
		}
		let ref: IReference<IResolvedTextEditorModel>;
		try {
			ref = await this.textModelService.createModelReference(uri);
		} catch {
			return;
		}
		if (this.rightPaneActiveTab !== 'file' || this.fileEditor !== editor) {
			ref.dispose();
			return;
		}
		this.fileModelRef?.dispose();
		this.fileModelRef = ref;
		this.fileEditorPlaceholder?.classList.add('hidden');
		editor.setModel(ref.object.textEditorModel);
		if (selection) {
			editor.setSelection(selection);
			editor.revealRangeInCenter(selection);
		}
		editor.focus();
	}

	private async renderFileTreeChildren(parent: HTMLElement, dir: URI, depth: number, token: number): Promise<void> {
		let children;
		try {
			const stat = await this.fileService.resolve(dir);
			children = stat.children ?? [];
		} catch {
			return;
		}
		if (token !== this.fileTreeToken || this.rightPaneActiveTab !== 'file' || !parent.isConnected) {
			return;
		}
		const sorted = [...children].sort((a, b) =>
			a.isDirectory === b.isDirectory ? a.name.localeCompare(b.name) : (a.isDirectory ? -1 : 1));
		for (const child of sorted) {
			const row = dom.append(parent, dom.$('button.cleanSlate-agent-manager-file-row')) as HTMLButtonElement;
			row.type = 'button';
			row.style.paddingLeft = `${8 + depth * 14}px`;
			const iconEl = dom.append(row, dom.$(`span.cleanSlate-agent-manager-file-icon${ThemeIcon.asCSSSelector(child.isDirectory ? Codicon.chevronRight : Codicon.file)}`));
			dom.append(row, dom.$('span.cleanSlate-agent-manager-file-name')).textContent = child.name;
			if (child.isDirectory) {
				let childrenHost: HTMLElement | undefined;
				row.onclick = async () => {
					if (childrenHost) {
						childrenHost.remove();
						childrenHost = undefined;
						iconEl.classList.remove('expanded');
						return;
					}
					iconEl.classList.add('expanded');
					childrenHost = dom.$('.cleanSlate-agent-manager-file-children');
					row.after(childrenHost);
					await this.renderFileTreeChildren(childrenHost, child.resource, depth + 1, token);
				};
			} else {
				row.onclick = () => {
					for (const active of parent.ownerDocument.querySelectorAll('.cleanSlate-agent-manager-file-row.active')) {
						active.classList.remove('active');
					}
					row.classList.add('active');
					void this.openFileInEmbeddedEditor(child.resource);
				};
			}
		}
	}

	private renderActiveRightPaneTab(): void {
		if (this.rightPaneActiveTab === 'browserChat' && this.sideChatComposerView
			&& this.sideChatTranscriptSessionId === this.sessionProvider.getBrowserChatId()
			&& this.rightPaneBody?.querySelector('.cleanSlate-browser-chat-body')) {
			this.rightPaneBody.classList.remove('browser', 'review', 'terminal', 'launcher', 'file', 'side-chat');
			this.rightPaneBody.classList.add('editor-chat');
			return;
		}
		this.hideBrowserChatPopups();
		if (this.sideChatTranscriptSessionId) {
			this.sessionProvider.detachSideChatRenderer(this.sideChatTranscriptSessionId);
		}
		this.sideChatComposerView = undefined;
		this.sideChatTranscriptSessionId = undefined;
		this.rightPaneBody?.classList.remove('launcher', 'file', 'editor-chat');
		switch (this.rightPaneActiveTab) {
			case 'review':
				this.renderReviewInRightPane();
				return;
			case 'browser':
				this.renderBrowserInRightPane();
				return;
			case 'terminal':
				this.renderTerminalInRightPane();
				return;
			case 'file':
				this.renderFileInRightPane();
				return;
			case 'artifacts':
				this.renderArtifactInRightPane(this.getLatestRightPaneArtifact());
				return;
			case 'sideChat':
				this.renderSideChatInRightPane(false);
				return;
			case 'browserChat':
				this.renderSideChatInRightPane(true);
				return;
			default:
				this.renderLauncherInRightPane();
				return;
		}
	}

	private renderSideChatInRightPane(browserChat: boolean): void {
		if (!this.rightPaneBody || !this.rightPaneTitle) {
			return;
		}
		this.rightPaneMarkdownDisposables.clear();
		this.deactivateRightPaneTerminal();
		this.browserPaneActive = false;
		this.browserPaneViewport = undefined;
		void this.browserAutomationService.setOpenBrowserVisible(false, this.getActiveAgentManagerBrowserSurface());
		const parentId = this.sidebarViewModel.getActiveSessionId();
		if (!browserChat && !parentId) {
			dom.clearNode(this.rightPaneBody);
			this.rightPaneView.renderEmptyState(this.rightPaneBody, Codicon.commentDiscussion,
				localize('cleanSlate.agentManager.sideChatUnavailable', 'Side chat unavailable'),
				localize('cleanSlate.agentManager.sideChatNeedsTask', 'Open a task before starting a side conversation.'));
			return;
		}
		let activeSideChatId: string;
		if (browserChat) {
			activeSideChatId = this.sessionProvider.getBrowserChatId();
		} else {
			activeSideChatId = this.sideChatSessionByParent.get(parentId!) ?? this.sessionProvider.createSideChat();
			this.sideChatSessionByParent.set(parentId!, activeSideChatId);
		}
		this.rightPaneTitle.textContent = browserChat ? localize('cleanSlate.agentManager.browserChat', 'Browser chat') : localize('cleanSlate.agentManager.sideChat', 'Side chat');
		dom.clearNode(this.rightPaneBody);
		this.rightPaneBody.classList.remove('browser', 'review', 'terminal', 'launcher', 'file', 'side-chat', 'editor-chat');
		this.rightPaneBody.classList.add(browserChat ? 'editor-chat' : 'side-chat');

		const transcriptRenderer = this.instantiationService.createInstance(CleanSlateTranscriptRenderer);
		transcriptRenderer.openFileOverride = this.transcriptRenderer.openFileOverride;
		// Browser chat uses the editor's body and full composer. Task Side chat
		// retains its compact presentation and parent-task context.
		const chatBody = browserChat ? new CleanSlateChatViewBody(this.rightPaneBody, transcriptRenderer, () => undefined) : undefined;
		const chatSurface = chatBody?.element ?? dom.append(this.rightPaneBody, dom.$('.cleanSlate-agent-manager-chat.cleanSlate-chat-view.cleanSlate-agent-manager-side-chat-host'));
		chatSurface.classList.toggle('cleanSlate-browser-chat-body', browserChat);
		const transcriptHost = chatBody ? chatSurface : dom.append(chatSurface, dom.$('.cleanSlate-agent-manager-transcript'));
		const bottomHost = chatBody ? chatSurface : dom.append(chatSurface, dom.$('.cleanSlate-agent-manager-bottom'));
		if (browserChat) { this.renderBrowserChatTitle(chatSurface, activeSideChatId); }
		const selectorContainer = browserChat ? chatSurface : this.root ?? chatSurface;
		if (browserChat) {
			// Native page views cover DOM popups outside the chat bounds. Dismiss
			// anchored editor pickers when resizing rather than leaving them behind.
			const resizeObserver = new ResizeObserver(() => this.hideBrowserChatPopups());
			resizeObserver.observe(chatSurface);
			this.rightPaneMarkdownDisposables.add(toDisposable(() => resizeObserver.disconnect()));
		}
		const draft = browserChat ? this.sessionProvider.getBrowserChatDraft(activeSideChatId) : { draft: '', images: [] };
		let binding = this.browserChatBindings.get(activeSideChatId);
		if (browserChat && !binding) {
			binding = this._register(new MutableDisposable<IDisposable>());
			this.browserChatBindings.set(activeSideChatId, binding);
			this.bindBrowserChat(activeSideChatId);
		}
		const transcriptView = chatBody?.transcript ?? new CleanSlateTranscriptView(transcriptHost, transcriptRenderer, () => undefined);
		this.rightPaneMarkdownDisposables.add(toDisposable(() => transcriptView.dispose()));
		transcriptView.restore(this.sessionProvider.getSideChatTranscript(activeSideChatId), undefined, false, activeSideChatId);
		this.sideChatTranscriptSessionId = activeSideChatId;
		const renderer = this.createSideChatRenderer(transcriptView);
		this.sessionProvider.attachSideChatRenderer(activeSideChatId, renderer);
		const pendingImages = this.pendingSideChatImages.get(activeSideChatId) ?? draft.images;
		this.pendingSideChatImages.set(activeSideChatId, pendingImages);

		let composer!: CleanSlateComposerView;
		const saveDraft = () => {
			if (browserChat) { this.sessionProvider.setBrowserChatDraft(activeSideChatId, composer?.getValue() ?? '', pendingImages); }
		};
		const agentSelector = browserChat ? new CleanSlateAgentSelectorRenderer(
			() => this.sessionProvider.getSideChatExternalRequest(activeSideChatId)?.config.agentId ?? 'native',
			async () => {
				const agents = await this.cleanSlateMainService.listExternalAgents();
				agents.forEach(agent => this.externalAgentDescriptors.set(agent.id, agent));
				return [{ id: 'native', name: 'CleanSlate', available: true }, ...agents];
			},
			async id => {
				try {
					await this.sessionProvider.handoffBrowserChat(activeSideChatId, id === 'native' ? undefined : { transport: 'acp', agentId: id }, this.externalAgentDescriptors.get(id)?.name ?? 'CleanSlate');
					if (this.sideChatTranscriptSessionId === activeSideChatId) {
						this.sideChatComposerView = undefined;
						this.renderActiveRightPaneTab();
					}
				} catch (error) { this.notificationService.error(String(error)); }
			}
		) : undefined;
		if (agentSelector) {
			this.browserChatAgentSelector = agentSelector;
			this.rightPaneMarkdownDisposables.add(toDisposable(() => { agentSelector.hide(); this.browserChatAgentSelector = undefined; }));
		}
		let approvalView: CleanSlateCommandApprovalView | undefined;
		const submit = (): void => {
			if (approvalView?.isVisible()) { approvalView.submit(); return; }
			const text = composer.getValue().trim();
			if (!text && pendingImages.length === 0) {
				return;
			}
			const sentImages = pendingImages.splice(0);
			composer.clearValue();
			composer.renderImagePreviews(pendingImages);
			saveDraft();
			if (this.sessionProvider.isSessionRunning(activeSideChatId)) {
				this.sessionProvider.queueMessage({ text, images: sentImages }, renderer, activeSideChatId);
				return;
			}
			composer.setGenerating(true);
			void this.sessionProvider.sendSideChatMessage(activeSideChatId, text, renderer, generating => {
				composer.setGenerating(generating);
			}, sentImages)
				.catch(error => {
					if (!composer.getValue()) {
						composer.setValue(text);
						pendingImages.unshift(...sentImages);
						composer.renderImagePreviews(pendingImages);
						saveDraft();
					}
					this.notificationService.error(browserChat ? localize('cleanSlate.agentManager.browserChatFailed', 'Browser chat failed: {0}', String(error)) : localize('cleanSlate.agentManager.sideChatFailed', 'Side chat failed: {0}', String(error)));
				})
				.finally(() => {
					const generating = this.sessionProvider.isSideChatGenerating(activeSideChatId);
					composer.setGenerating(generating);
				});
		};
		const composerOptions = {
			workspaceName: browserChat ? '' : this.getSelectedWorkspaceLabel(),
			imageDropTarget: chatSurface,
			mountPanels: inputBox => {
				approvalView = new CleanSlateCommandApprovalView(inputBox, {
					focusInput: () => composer?.focus(),
					onApprove: id => this.commandApprovalService.approve(id),
					onApproveForSession: id => this.commandApprovalService.approveForSession(id),
					onCancel: id => this.commandApprovalService.reject(id),
					onRemember: (id, effect) => this.commandApprovalService.remember(id, effect),
					onDidChange: () => undefined
				});
				const update = () => {
					const request = this.commandApprovalService.getPendingApproval(activeSideChatId);
					approvalView?.update(request);
					composer?.setCommandApprovalPending(!!request);
				};
				this.rightPaneMarkdownDisposables.add(this.commandApprovalService.onDidChangeApprovalRequests(update));
				update();
			},
			onSubmit: submit,
			onStop: () => {
				this.sessionProvider.abortSideChat(activeSideChatId, renderer);
				composer.setGenerating(this.sessionProvider.isSideChatGenerating(activeSideChatId));
			},
			queue: createCleanSlateMessageQueueHandlers(this.sessionProvider),
			onImageAdded: imageDataUrl => {
				pendingImages.push(imageDataUrl);
				composer.renderImagePreviews(pendingImages);
				saveDraft();
			},
			onImageRemoved: index => {
				pendingImages.splice(index, 1);
				composer.renderImagePreviews(pendingImages);
				saveDraft();
			},
			onReasoningSelector: anchor => void this.reasoningSelectorRenderer.toggle(selectorContainer, anchor),
			onPlanModeCommand: () => undefined,
			onPlanModeDisabled: () => undefined,
			onEditModeSelector: browserChat ? undefined : anchor => this.editModeSelectorRenderer.toggle(selectorContainer, anchor),
			onModelSelector: anchor => void this.modelSelectorRenderer.toggle(selectorContainer, anchor),
			onAgentSelector: agentSelector ? anchor => void agentSelector.toggle(selectorContainer, anchor) : undefined,
			onDeleteAnnotations: () => undefined,
			onRemoveSelectionReference: () => undefined,
			onKeyDown: event => approvalView?.handleKeyDown(event) ?? false,
			onDidInputChange: saveDraft
		} satisfies ConstructorParameters<typeof CleanSlateComposerView>[1];
		composer = chatBody ? chatBody.createComposer(composerOptions) : new CleanSlateComposerView(bottomHost, { ...composerOptions, compact: true });
		composer.setValue(draft.draft);
		this.sideChatComposerView = composer;
		composer.setWorkspaceSelectorEnabled(false);
		if (agentSelector) {
			const agentId = this.sessionProvider.getSideChatExternalRequest(activeSideChatId)?.config.agentId;
			const agent = agentId ? this.externalAgentDescriptors.get(agentId) : undefined;
			composer.updateAgent(agent?.name ?? agentId ?? 'CleanSlate', agent?.iconPath as Parameters<typeof FileAccess.asBrowserUri>[0] | undefined, agent?.monochromeIcon);
		}
		composer.setPlaceholder(localize('cleanSlate.agentManager.sideChatPlaceholder', 'Ask anything'));
		composer.renderImagePreviews(pendingImages);
		const syncRun = () => {
			composer.setGenerating(this.sessionProvider.isSideChatGenerating(activeSideChatId));
			composer.updateQueuedMessages(this.sessionProvider.getMessageQueue(activeSideChatId));
		};
		this.rightPaneMarkdownDisposables.add(this.sessionProvider.onDidChangeState(syncRun));
		syncRun();
		composer.setCommandApprovalPending(!!this.commandApprovalService.getPendingApproval(activeSideChatId));
		const model = this.sidebarViewModel.getState().model;
		composer.updateModel(model.label, model.warning, model.provider, model.model);
		composer.updateReasoning(formatCleanSlateReasoningLevel(this.sidebarViewModel.getState().settings.reasoningLevel));
		composer.updatePlanMode(false);
		if (!browserChat) { composer.updateEditMode(this.sidebarViewModel.getState().settings.editMode); }
		composer.updateContextWindowUsage({
			usedTokens: 0,
			maxTokens: this.sidebarViewModel.getState().settings.contextWindow,
			percent: 0,
			isGenerating: this.sessionProvider.isSideChatGenerating(activeSideChatId)
		});
		const externalRequest = this.sessionProvider.getSideChatExternalRequest(activeSideChatId);
		if (externalRequest) {
			let descriptor = this.externalAgentDescriptors.get(externalRequest.config.agentId);
			let name = descriptor?.name ?? externalRequest.config.agentId;
			const current = () => this.sideChatComposerView === composer && this.sideChatTranscriptSessionId === activeSideChatId;
			const configure = async (configId: string, value: string) => {
				if (!current() || this.sessionProvider.isSideChatGenerating(activeSideChatId)) { throw new Error('Stop the side-chat response before changing its settings.'); }
				const info = await this.cleanSlateMainService.startExternalAgentSession({ ...externalRequest, modelSelection: { configId, value } });
				apply(info);
			};
			const apply = (info: Awaited<ReturnType<ICleanSlateMainService['startExternalAgentSession']>>) => {
				if (!current()) { return; }
				composer.setExternalRuntime(info.models?.options.find(option => option.value === info.models?.current)?.name ?? name, descriptor?.iconPath as Parameters<typeof FileAccess.asBrowserUri>[0] | undefined,
					anchor => void this.modelSelectorRenderer.toggleExternal(selectorContainer, anchor, name, async () => info.models ?? { current: '', options: [] }, async value => {
						if (info.models) { await configure(info.models.configId, value); }
					}), descriptor?.monochromeIcon);
				composer.setExternalControls(info.controls ?? [], (anchor, configId) => {
					const control = info.controls?.find(item => item.configId === configId);
					if (!control) { return; }
					if (control.category === 'thought_level') {
						this.reasoningSelectorRenderer.toggleAgentChoices(selectorContainer, anchor, control, info.controls ?? [], configure);
					} else {
						this.editModeSelectorRenderer.toggleChoices(selectorContainer, anchor, control, value => configure(configId, value));
					}
				});
			};
			composer.setExternalRuntime(name, descriptor?.iconPath as Parameters<typeof FileAccess.asBrowserUri>[0] | undefined, undefined, descriptor?.monochromeIcon);
			composer.updateContextWindowUsage(null);
			const loadDescriptor = descriptor ? Promise.resolve(descriptor) : this.cleanSlateMainService.listExternalAgents().then(agents => {
				agents.forEach(agent => this.externalAgentDescriptors.set(agent.id, agent));
				return this.externalAgentDescriptors.get(externalRequest.config.agentId);
			}).catch(() => undefined);
			void Promise.all([this.cleanSlateMainService.startExternalAgentSession(externalRequest), loadDescriptor]).then(([info, agent]) => {
				descriptor = agent;
				name = agent?.name ?? externalRequest.config.agentId;
				if (browserChat && current()) { composer.updateAgent(name, agent?.iconPath as Parameters<typeof FileAccess.asBrowserUri>[0] | undefined, agent?.monochromeIcon); }
				apply(info);
			}).catch(error => {
				if (current()) { composer.setPlaceholder(error instanceof Error ? error.message : 'Agent unavailable'); }
			});
		}
	}

	private renderBrowserChatTitle(parent: HTMLElement, sessionId: string): void {
		const header = dom.$('.cleanSlate-chat-view-title');
		parent.prepend(header);
		const title = dom.append(header, dom.$('span.cleanSlate-chat-view-title-label'));
		const updateTitle = () => {
			title.textContent = this.sessionProvider.getBrowserChatTitle(sessionId);
			title.title = title.textContent;
		};
		updateTitle();
		this.rightPaneMarkdownDisposables.add(this.sessionProvider.onDidChangeState(updateTitle));
		const history = new CleanSlateHistoryOverlayRenderer(this.contextViewService);
		this.browserChatHistoryRenderer = history;
		this.rightPaneMarkdownDisposables.add(toDisposable(() => { history.hide(); this.browserChatHistoryRenderer = undefined; }));
		const historyData = () => ({ activeSessionId: this.sessionProvider.getBrowserChatId(), sessions: this.sessionProvider.getBrowserChatSnapshots().reverse(), workspaceName: '' });
		const toolbar = this.rightPaneMarkdownDisposables.add(new ToolBar(dom.append(header, dom.$('.title-actions')), this.contextMenuService, {
			ariaLabel: localize('cleanSlate.browser.chatActions', 'Browser chat actions')
		}));
		const actions = [
			new Action('cleanSlate.browser.newChat', localize('cleanSlate.newChat', 'New Chat'), ThemeIcon.asClassName(Codicon.plus), true, () => {
				this.sessionProvider.newBrowserChat();
				this.renderActiveRightPaneTab();
				this.sideChatComposerView?.focus();
			}),
			new Action('cleanSlate.browser.history', localize('cleanSlate.history', 'History'), ThemeIcon.asClassName(Codicon.history), true, () => {
				if (history.isVisible()) { history.hide(); return; }
				history.show(parent, historyData(), {
					onRestore: session => {
						history.hide();
						this.sessionProvider.selectBrowserChat(session.id);
						this.renderActiveRightPaneTab();
						this.sideChatComposerView?.focus();
					},
					onRemove: id => void this.deleteBrowserConversation(id).then(() => history.refresh(historyData()))
				});
			}),
			new Action('cleanSlate.browser.deleteChat', localize('cleanSlate.browser.deleteChat', 'Delete chat'), ThemeIcon.asClassName(Codicon.trash), true, () => this.deleteBrowserConversation(sessionId)),
			new Action('cleanSlate.browser.closeChat', localize('cleanSlate.browser.closeChat', 'Close browser chat'), ThemeIcon.asClassName(Codicon.close), true, () => this.setRightPaneVisible(false))
		];
		actions.forEach(action => this.rightPaneMarkdownDisposables.add(action));
		toolbar.setActions(actions);
	}

	private async deleteBrowserConversation(sessionId: string): Promise<void> {
		this.hideBrowserChatPopups();
		const { confirmed } = await this.dialogService.confirm({
			type: 'warning',
			message: localize('cleanSlate.browser.confirmDelete', 'Delete this browser conversation?'),
			detail: localize('cleanSlate.browser.deleteWarning', 'This will permanently delete its messages and draft.'),
			primaryButton: localize('cleanSlate.browser.deleteChat', 'Delete chat')
		});
		if (!confirmed) { return; }
		this.sessionProvider.deleteBrowserChat(sessionId);
		this.browserChatBindings.get(sessionId)?.dispose();
		this.browserChatBindings.delete(sessionId);
		this.pendingSideChatImages.delete(sessionId);
		if (this.sideChatTranscriptSessionId === sessionId && this.rightPaneActiveTab === 'browserChat') {
			this.sideChatComposerView = undefined;
			this.renderActiveRightPaneTab();
		}
	}

	private hideBrowserChatPopups(): void {
		this.browserChatHistoryRenderer?.hide();
		this.browserChatAgentSelector?.hide();
		if (this.rightPaneActiveTab === 'browserChat' || this.rightPaneBody?.classList.contains('editor-chat')) {
			this.reasoningSelectorRenderer.hide();
			this.modelSelectorRenderer.hide();
			this.editModeSelectorRenderer.hide();
		}
	}

	private bindBrowserChat(sessionId: string): void {
		const binding = this.browserChatBindings.get(sessionId);
		if (!binding || binding.value) { return; }
		// Capture the current page on every send. Keep tools on that tab for the
		// response even if the user switches to another workspace tab.
		binding.value = this.browserAutomationService.bindWorkspaceBrowser(this.getAgentManagerBrowserSurfaceForSession(sessionId), {
			onDidChange: this.workspaceBrowser.onDidChange,
			getActiveTab: () => this.workspaceBrowser.getActiveBrowserModel(),
			getTabs: () => this.workspaceBrowser.getBrowserModels(),
			openTab: (url, background) => this.workspaceBrowser.openTab(url, background),
			selectTab: id => this.showWorkspaceBrowserTab(id),
			closeTab: id => this.closeThreadTab(id)
		});
	}

	private createSideChatRenderer(transcript: CleanSlateTranscriptView): IResponseRenderer {
		return {
			addMessage: (text, role, images) => transcript.addMessage(text, role, images),
			addUserSelectionMessage: (display, images) => transcript.addUserSelectionMessage(display, images),
			addSystemConfirmation: (title, message, icon) => transcript.addSystemConfirmation(title, message, icon),
			showTransportRetry: status => transcript.showTransportRetry(status),
			clearTransportRetry: () => transcript.clearTransportRetry(),
			addModelTerminated: (message, onContinue) => transcript.addModelTerminated(message, onContinue),
			renderJSONResponse: (data, isStreaming, target) => transcript.renderJSONResponse(data, isStreaming, target),
			scrollToBottom: () => transcript.scrollToBottom(),
			removeStreamingPlaceholders: () => transcript.removeStreamingPlaceholders(),
			findTranscriptMessageElement: (transcriptId: string) => Array.from(
				transcript.element.querySelectorAll<HTMLElement>('[data-clean-slate-transcript-id]')
			).find(element => element.dataset.cleanSlateTranscriptId === transcriptId)
		} as IResponseRenderer;
	}

	private renderReviewInRightPane(): void {
		if (!this.rightPaneBody || !this.rightPaneTitle) {
			return;
		}
		const request = ++this.reviewRenderRequest;
		this.rightPaneMarkdownDisposables.clear();
		this.deactivateRightPaneTerminal();
		this.browserPaneActive = false;
		this.browserPaneViewport = undefined;
		void this.browserAutomationService.setOpenBrowserVisible(false, this.getActiveAgentManagerBrowserSurface());
		this.rightPaneTitle.textContent = localize('cleanSlate.agentManager.review', 'Review');
		this.rightPaneBody.classList.remove('browser', 'terminal');
		this.rightPaneBody.classList.add('review');
		// Refresh in the background when Review is already populated. Clearing the
		// pane here made every duplicate pending-edit/SCM notification flash a
		// loading state and discard the user's filter/expanded rows even when the
		// working-tree diff had not changed.
		if (!this.hasRenderedReview()) {
			dom.clearNode(this.rightPaneBody);
			this.renderReviewLoadingState(this.rightPaneBody);
		}
		void Promise.all([this.collectReviewChanges(), this.getActiveReviewScopeRoots()]).then(([changes, rootUris]) => {
			if (request !== this.reviewRenderRequest || this.rightPaneActiveTab !== 'review' || !this.rightPaneBody || !this.rightPaneTitle) {
				return;
			}
			const signature = this.getReviewRenderSignature(changes, rootUris);
			if (this.hasRenderedReview() && signature === this.reviewRenderedSignature) {
				return;
			}
			this.rightPaneView.renderReview(this.rightPaneBody, this.rightPaneTitle, {
				pendingEdits: changes,
				scopeMode: this.reviewScopeMode,
				onScopeModeChange: mode => this.setReviewScopeMode(mode),
				rootUris,
				onAcceptAll: () => {
					this.sidebarViewModel.acceptAll();
					this.updatePendingEdits();
				},
				onRejectAll: () => {
					this.sidebarViewModel.rejectAll();
					this.updatePendingEdits();
				}
			});
			this.reviewRenderedSignature = signature;
		}).catch(error => {
			console.warn('[CleanSlateAgentWorkspaceOverlay] Failed to collect review changes:', error);
			if (request !== this.reviewRenderRequest || this.rightPaneActiveTab !== 'review' || !this.rightPaneBody || !this.rightPaneTitle) {
				return;
			}
			// A transient Git/SCM read failure is not a workspace change. Preserve a
			// previously rendered review rather than replacing it with partial data.
			if (this.hasRenderedReview()) {
				return;
			}
			const fallbackChanges = this.sidebarViewModel.getPendingEditsDiffs();
			const signature = this.getReviewRenderSignature(fallbackChanges, []);
			this.rightPaneView.renderReview(this.rightPaneBody, this.rightPaneTitle, {
				pendingEdits: fallbackChanges,
				scopeMode: this.reviewScopeMode,
				onScopeModeChange: mode => this.setReviewScopeMode(mode),
				onAcceptAll: () => this.sidebarViewModel.acceptAll(),
				onRejectAll: () => this.sidebarViewModel.rejectAll()
			});
			this.reviewRenderedSignature = signature;
		});
	}

	private hasRenderedReview(): boolean {
		return !!this.rightPaneBody?.querySelector('.cleanSlate-review');
	}

	private getReviewRenderSignature(changes: readonly ICleanSlateReviewChange[], rootUris: readonly URI[]): number {
		const roots = rootUris.map(uri => uri.toString()).sort();
		const changeEntries = changes.map(change => [
			change.uri.toString(),
			change.added,
			change.deleted,
			change.diff,
			change.beforeContent,
			change.afterContent
		]).sort((left, right) => String(left[0]).localeCompare(String(right[0])));
		return hash([
			this.reviewScopeMode,
			roots,
			changeEntries
		]);
	}

	private setReviewScopeMode(mode: CleanSlateReviewDisplayScopeMode): void {
		if (this.reviewScopeMode === mode) {
			return;
		}
		this.reviewScopeMode = mode;
		if (this.rightPaneActiveTab === 'review') {
			this.renderReviewInRightPane();
		}
	}

	private renderReviewLoadingState(container: HTMLElement): void {
		const loading = dom.append(container, dom.$('.cleanSlate-review-empty.cleanSlate-agent-manager-review-loading'));
		const loadingContainer = dom.append(loading, dom.$('.cleanSlate-agent-manager-loading-container'));
		const dotsContainer = dom.append(loadingContainer, dom.$('.cleanSlate-agent-manager-loading-dots'));
		dom.append(dotsContainer, dom.$('.cleanSlate-agent-manager-loading-dot'));
		dom.append(dotsContainer, dom.$('.cleanSlate-agent-manager-loading-dot'));
		dom.append(dotsContainer, dom.$('.cleanSlate-agent-manager-loading-dot'));
		dom.append(loadingContainer, dom.$('.cleanSlate-agent-manager-loading-text')).textContent = localize('cleanSlate.agentManager.reviewLoading', 'Loading changes');
	}

	private async collectReviewChanges(): Promise<ICleanSlateReviewChange[]> {
		const mode = this.reviewScopeMode;
		const cleanSlateChanges = this.sidebarViewModel.getPendingEditsDiffs();
		// 'Last Turn' shows only the agent session's own edits.
		if (mode === 'turn') {
			return cleanSlateChanges;
		}
		const reviewScopeRoots = await this.getActiveReviewScopeRoots();
		const branchBase = mode === 'branch' && reviewScopeRoots.length === 1 && reviewScopeRoots[0].scheme === 'file'
			? (await this.worktreeHost?.list(reviewScopeRoots[0].fsPath).catch(() => []))
				?.find(worktree => extUriBiasedIgnorePathCase.isEqualOrParent(reviewScopeRoots[0], URI.file(worktree.path)))?.mergeBase
			: undefined;
		const gitChanges = reviewScopeRoots.length > 0
			? await collectGitReviewChanges(this.cleanSlateMainService, this.fileService, { roots: reviewScopeRoots, mode, branchBase })
			: [];
		// The staged/unstaged/branch scopes are precise git comparisons — mixing
		// in SCM-provider or session edits would break their meaning.
		if (mode !== 'working') {
			return gitChanges;
		}
		const scmChanges = reviewScopeRoots.length > 0
			? await collectSCMReviewChanges(this.scmService, this.fileService, { roots: reviewScopeRoots })
			: [];
		// Prefer the direct Git diff so an active SCM provider cannot report different
		// line counts from the background-project review path for the same working tree.
		return mergeCleanSlateReviewChanges(cleanSlateChanges, mergeCleanSlateReviewChanges(gitChanges, scmChanges));
	}

	private renderBrowserInRightPane(): void {
		if (!this.rightPaneBody || !this.rightPaneTitle) {
			return;
		}
		this.rightPaneMarkdownDisposables.clear();
		this.deactivateRightPaneTerminal();
		const state = this.latestBrowserState;
		this.browserPaneViewport = undefined;
		if (!state) {
			void this.browserAutomationService.setOpenBrowserVisible(false, this.getActiveAgentManagerBrowserSurface());
		}
		const result = this.rightPaneView.renderBrowser(this.rightPaneBody, this.rightPaneTitle, {
			state,
			rightPaneVisible: this.rightPaneVisible,
			onBack: () => this.runBrowserPaneAction('back', () => this.browserAutomationService.navigateBack(this.getActiveAgentManagerBrowserSurface())),
			onForward: () => this.runBrowserPaneAction('forward', () => this.browserAutomationService.navigateForward(this.getActiveAgentManagerBrowserSurface())),
			onReload: () => this.runBrowserPaneAction('reload', () => this.browserAutomationService.reload(this.getActiveAgentManagerBrowserSurface())),
			onOpenAddress: url => this.runBrowserPaneAction('open address', () => this.browserAutomationService.openInAgentManager(url, this.getActiveAgentManagerBrowserSurface())),
			onToggleAnnotation: () => this.toggleBrowserAnnotation(),
			onShowActions: anchor => this.showBrowserActions(anchor),
			onViewport: viewport => this.observeBrowserPaneViewport(viewport)
		});
		this.browserPaneActive = result.browserActive;
		this.browserPaneViewport = result.viewport;
		if (this.browserPaneViewport && this.rightPaneVisible) {
			this.scheduleBrowserPaneLayout();
		}
	}

	private renderTerminalInRightPane(): void {
		if (!this.rightPaneBody || !this.rightPaneTitle) {
			return;
		}
		this.rightPaneMarkdownDisposables.clear();
		this.deactivateRightPaneTerminal();
		this.browserPaneActive = false;
		this.browserPaneViewport = undefined;
		void this.browserAutomationService.setOpenBrowserVisible(false, this.getActiveAgentManagerBrowserSurface());
		this.rightPaneTitle.textContent = localize('cleanSlate.agentManager.terminal', 'Terminal');
		this.rightPaneBody.classList.remove('browser', 'review');
		this.rightPaneBody.classList.add('terminal');
		dom.clearNode(this.rightPaneBody);

		const container = dom.append(this.rightPaneBody, dom.$('.cleanSlate-agent-manager-terminal-container.terminal-editor'));
		this.terminalPaneContainer = container;
		const sessionKey = this.getRightPaneTerminalSessionKey();
		const request = ++this.terminalPaneRenderRequest;
		void this.getOrCreateRightPaneTerminal(sessionKey).then(terminal => {
			if (terminal.isDisposed
				|| request !== this.terminalPaneRenderRequest
				|| this.rightPaneActiveTab !== 'terminal'
				|| !this.rightPaneVisible
				|| this.terminalPaneContainer !== container
				|| !container.isConnected) {
				return;
			}
			this.activeRightPaneTerminal = terminal;
			terminal.attachToElement(container);
			terminal.setVisible(true);
			this.layoutTerminalPane();
			this.targetWindow.requestAnimationFrame(() => this.layoutTerminalPane());
			const ResizeObserverCtor = (this.targetWindow as Window & {
				ResizeObserver?: new (callback: () => void) => { observe(target: Element): void; disconnect(): void };
			}).ResizeObserver;
			if (typeof ResizeObserverCtor === 'function') {
				const resizeObserver = new ResizeObserverCtor(() => this.layoutTerminalPane());
				resizeObserver.observe(container);
				this.rightPaneMarkdownDisposables.add(toDisposable(() => resizeObserver.disconnect()));
			}
		}).catch(error => {
			if (this._store.isDisposed || request !== this.terminalPaneRenderRequest) {
				return;
			}
			console.warn('[CleanSlateAgentWorkspaceOverlay] Failed to create Agent Manager terminal:', error);
			if (request === this.terminalPaneRenderRequest && this.terminalPaneContainer === container) {
				dom.clearNode(container);
				this.rightPaneView.renderEmptyState(
					container,
					Codicon.terminal,
					localize('cleanSlate.agentManager.terminalUnavailable', 'Terminal unavailable'),
					localize('cleanSlate.agentManager.terminalUnavailableDescription', 'The terminal could not be started for this project.')
				);
			}
		});
	}

	private getRightPaneTerminalSessionKey(): string {
		return this.sidebarViewModel.getActiveSessionId()
			?? this.projectProvider.getWorkspaceEntryKey(this.selectedWorkspaceEntry ?? this.getCurrentWorkspaceEntry());
	}

	private getOrCreateRightPaneTerminal(sessionKey: string): Promise<ITerminalInstance> {
		const existing = this.rightPaneTerminalsBySession.get(sessionKey);
		if (existing && !existing.isDisposed) {
			return Promise.resolve(existing);
		}
		const pending = this.rightPaneTerminalPromisesBySession.get(sessionKey);
		if (pending) {
			return pending;
		}
		const creation = this.getActiveReviewScopeRoots().then(roots => this.terminalService.createTerminal({
			cwd: roots[0],
			config: {
				name: localize('cleanSlate.agentManager.terminalName', 'Agent Manager'),
				hideFromUser: true,
				isFeatureTerminal: true,
				useShellEnvironment: true
			}
		})).then(terminal => {
			if (this.rightPaneTerminalPromisesBySession.get(sessionKey) === creation) {
				this.rightPaneTerminalPromisesBySession.delete(sessionKey);
			}
			if (this._store.isDisposed || this.invalidatedRightPaneTerminalSessionKeys.has(sessionKey)) {
				terminal.dispose();
				return terminal;
			}
			this.rightPaneTerminalsBySession.set(sessionKey, terminal);
			this._register(terminal.onDisposed(() => {
				if (this.rightPaneTerminalsBySession.get(sessionKey) === terminal) {
					this.rightPaneTerminalsBySession.delete(sessionKey);
				}
				if (this.activeRightPaneTerminal === terminal) {
					this.activeRightPaneTerminal = undefined;
				}
			}));
			return terminal;
		}, error => {
			if (this.rightPaneTerminalPromisesBySession.get(sessionKey) === creation) {
				this.rightPaneTerminalPromisesBySession.delete(sessionKey);
			}
			throw error;
		});
		this.rightPaneTerminalPromisesBySession.set(sessionKey, creation);
		return creation;
	}

	private deactivateRightPaneTerminal(): void {
		this.terminalPaneRenderRequest++;
		this.terminalPaneContainer = undefined;
		if (!this.activeRightPaneTerminal) {
			return;
		}
		this.activeRightPaneTerminal.setVisible(false);
		this.activeRightPaneTerminal.detachFromElement();
		this.activeRightPaneTerminal = undefined;
	}

	private layoutTerminalPane(): void {
		if (!this.rightPaneVisible || this.rightPaneActiveTab !== 'terminal' || !this.activeRightPaneTerminal || !this.terminalPaneContainer?.isConnected) {
			return;
		}
		const rect = this.terminalPaneContainer.getBoundingClientRect();
		if (rect.width <= 0 || rect.height <= 0) {
			return;
		}
		this.activeRightPaneTerminal.layout({ width: rect.width, height: rect.height });
	}

	private observeBrowserPaneViewport(viewport: HTMLElement): void {
		const ResizeObserverCtor = (this.targetWindow as Window & {
			ResizeObserver?: new (callback: () => void) => { observe(target: Element): void; disconnect(): void };
		}).ResizeObserver;
		if (typeof ResizeObserverCtor === 'function') {
			const resizeObserver = new ResizeObserverCtor(() => this.scheduleBrowserPaneLayout());
			resizeObserver.observe(viewport);
			this.rightPaneMarkdownDisposables.add(toDisposable(() => resizeObserver.disconnect()));
		}
		if (this.root) {
			this.rightPaneMarkdownDisposables.add(dom.addDisposableListener(this.root, 'transitionend', event => {
				const propertyName = (event as TransitionEvent).propertyName;
				if (propertyName === 'grid-template-columns' || propertyName === 'transform' || propertyName === 'opacity') {
					this.scheduleBrowserPaneLayout();
				}
			}));
		}
	}

	private toggleBrowserAnnotation(): void {
		const annotationActive = this.latestBrowserState?.annotationActive ?? false;
		this.runBrowserPaneAction(
			annotationActive ? 'stop annotation' : 'start annotation',
			async () => {
				const surface = this.getActiveAgentManagerBrowserSurface();
				if (annotationActive) {
					const nextState = await this.browserAutomationService.stopAnnotation(surface);
					this.updateAnnotationReferences(nextState.annotations);
					return nextState;
				}
				return this.browserAutomationService.startAnnotation(surface);
			}
		);
	}

	private showBrowserActions(anchor: HTMLElement): void {
		if (!this.latestBrowserState) {
			return;
		}
		const surface = this.getActiveAgentManagerBrowserSurface();
		const annotationActive = this.latestBrowserState.annotationActive;
		const hasAnnotations = this.browserAutomationService.listCachedAnnotations(surface).length > 0;
		this.contextMenuService.showContextMenu({
			getAnchor: () => anchor,
			getActions: () => [
				new Action(
					'cleanSlate.agentManager.browser.toggleAnnotation',
					annotationActive
						? localize('cleanSlate.agentManager.browserStopAnnotating', 'Stop Annotating')
						: localize('cleanSlate.agentManager.browserAnnotatePage', 'Annotate Page'),
					ThemeIcon.asClassName(Codicon.add),
					true,
					() => this.toggleBrowserAnnotation()
				),
				new Action(
					'cleanSlate.agentManager.browser.reload',
					localize('cleanSlate.agentManager.browserReload', 'Reload'),
					ThemeIcon.asClassName(Codicon.refresh),
					true,
					() => this.runBrowserPaneAction('reload', () => this.browserAutomationService.reload(surface))
				),
				new Action(
					'cleanSlate.agentManager.browser.clearAnnotations',
					localize('cleanSlate.agentManager.browserClearAnnotations', 'Clear Annotations'),
					ThemeIcon.asClassName(Codicon.clearAll),
					hasAnnotations,
					() => this.runBrowserPaneAction('clear annotations', () => this.browserAutomationService.clearAnnotations(surface))
				)
			]
		});
	}

	private runBrowserPaneAction(source: string, action: () => Promise<ICleanSlateBrowserState | undefined>): void {
		void action()
			.then(state => {
				if (state) {
					this.openBrowserInRightPane(state);
				}
			})
			.catch(error => this.handleBrowserPaneActionError(source, error));
	}

	private handleBrowserPaneActionError(source: string, error: unknown): void {
		const message = error instanceof Error && error.message ? error.message : String(error);
		console.warn(`[CleanSlateAgentWorkspaceOverlay] Browser ${source} failed:`, error);
		this.notificationService.warn(localize('cleanSlate.agentManager.browserActionFailed', 'Browser action failed: {0}', message));
	}

	private renderArtifactInRightPane(artifact: IArtifact | undefined): void {
		if (!this.rightPaneBody || !this.rightPaneTitle) {
			return;
		}
		this.rightPaneMarkdownDisposables.clear();
		this.deactivateRightPaneTerminal();
		this.browserPaneActive = false;
		this.browserPaneViewport = undefined;
		void this.browserAutomationService.setOpenBrowserVisible(false, this.getActiveAgentManagerBrowserSurface());
		this.rightPaneView.renderArtifact(
			this.rightPaneBody,
			this.rightPaneTitle,
			artifact,
			value => this.getArtifactKindLabel(value),
			value => this.getArtifactFilename(value),
			this.rightPaneMarkdownDisposables
		);
	}

	private getRightPaneTabForArtifact(artifact: IArtifact): CleanSlateAgentManagerArtifactKind {
		return artifact.type === 'implementation_plan' ? 'plan' : 'notes';
	}

	private getLatestRightPaneArtifact(): IArtifact | undefined {
		const artifacts = [
			this.getCachedRightPaneArtifact('plan') ?? this.getLatestArtifactByTypeForActiveSession('implementation_plan'),
			this.getCachedRightPaneArtifact('notes') ?? this.getLatestNotesArtifact()
		].filter((artifact): artifact is IArtifact => !!artifact);
		return artifacts.sort((a, b) => b.timestamp - a.timestamp)[0];
	}

	private getLatestNotesArtifact(): IArtifact | undefined {
		const artifacts = [
			this.getLatestArtifactByTypeForActiveSession('analysis'),
			this.getLatestArtifactByTypeForActiveSession('walkthrough')
		].filter((artifact): artifact is IArtifact => !!artifact);
		return artifacts.sort((a, b) => b.timestamp - a.timestamp)[0];
	}

	private getLatestArtifactByTypeForActiveSession(type: string): IArtifact | undefined {
		const activeSessionId = this.sidebarViewModel.getActiveSessionId();
		if (!activeSessionId) {
			return undefined;
		}
		return this.artifactService
			.getArtifactsByType(type, { sessionId: activeSessionId })
			.sort((a, b) => b.timestamp - a.timestamp)[0];
	}

	private getCachedRightPaneArtifact(tab: CleanSlateAgentManagerArtifactKind): IArtifact | undefined {
		const artifact = this.rightPaneArtifacts.get(tab);
		return artifact && this.isArtifactForActiveSession(artifact) ? artifact : undefined;
	}

	private isArtifactForActiveSession(artifact: IArtifact): boolean {
		const activeSessionId = this.sidebarViewModel.getActiveSessionId();
		const artifactSessionId = this.getArtifactSessionId(artifact);
		return !!activeSessionId && artifactSessionId === activeSessionId;
	}

	private getArtifactSessionId(artifact: IArtifact): string | undefined {
		const value = artifact.metadata && typeof artifact.metadata === 'object' ? artifact.metadata.sessionId : undefined;
		return typeof value === 'string' && value.length > 0 ? value : undefined;
	}

	private getArtifactKindLabel(artifact: IArtifact): string {
		if (artifact.type === 'implementation_plan') {
			return localize('cleanSlate.agentManager.implementationPlan', 'Implementation Plan');
		}
		if (artifact.type === 'walkthrough') {
			return localize('cleanSlate.agentManager.walkthrough', 'Walkthrough');
		}
		return localize('cleanSlate.agentManager.analysis', 'Analysis');
	}

	private getArtifactFilename(artifact: IArtifact): string {
		const filename = typeof artifact.metadata?.filename === 'string'
			? artifact.metadata.filename.trim().replace(/^\/+/, '')
			: '';
		if (filename) {
			return filename;
		}
		if (artifact.type === 'analysis') {
			return 'analysis.md';
		}
		if (artifact.type === 'walkthrough') {
			return 'walkthrough.md';
		}
		return 'implementation_plan.md';
	}

	private async startNewChat(entry = this.selectedWorkspaceEntry ?? this.getCurrentWorkspaceEntry(), excludedSessionId?: string): Promise<void> {
		if (this.customizePage) { this.closeSettingsPanel(); }
		this.dismissAgentPicker();
		this.rememberActiveThread();
		const existing = this.getOpenNewThread(entry, excludedSessionId);
		if (existing) {
			await this.restoreSession(existing, entry, 'selection');
			return;
		}
		this.showThreadContent();
		this.workspaceSelectionRequest++;
		this.invalidateWorkspaceDataCache();
		this.saveRightPaneStateForActiveSession();
		this.composerDraftController.persistDraft();
		this.selectedWorkspaceEntry = entry;
		this.sidebarViewModel.startNewChat(this.toSessionWorkspaceMetadata(entry));
		this.restoreRightPaneStateForActiveSession();
		this.rememberActiveSessionForWorkspace(entry, this.sidebarViewModel.getActiveSessionId());
		this.composerDraftController.switchToActiveSession(true);
		this.sidebarViewModel.clearPendingImages();
		this.sidebarViewModel.clearPendingSelectionReferences();
		this.renderImagePreviews();
		this.renderSelectionReferences();
		this.transcriptView.clear(true);
		this.planPanelView.clear();
		this.planApprovalView.resetDismissed();
		this.planningQuestionView.clear();
		this.planApprovalView.hide();
		this.commandApprovalView.hide();
		this.composerView.setGenerating(false);
		this.updateComposerWorkspaceLabel();
		this.syncComposerWithCurrentSession();
		this.refreshChrome();
		this.recordWorkspaceLocation();
		this.renderSessions();
		this.composerView.focus();
	}

	private getOpenNewThread(entry: ICleanSlateWorkspaceEntry, excludedSessionId?: string): ICleanSlateSessionSnapshot | undefined {
		const projectUri = this.projectProvider.getWorkspaceEntryUri(entry);
		for (const id of [this.sidebarViewModel.getActiveSessionId(), ...this.openWorkspaceTabIds]) {
			const session = this.sessionCache.get(id);
			if (!session || id === excludedSessionId || this.isDeletedSession(session)
				|| this.isRunningSession(session) || this.sessionMapper.hasVisibleSessionContent(session)) {
				continue;
			}
			const sessionUri = this.projectProvider.getSessionWorkspaceUri(session);
			const matchesProject = projectUri || sessionUri
				? extUri.isEqual(projectUri, sessionUri)
				: this.projectProvider.isSessionInWorkspaceEntry(session, entry);
			if (matchesProject) { return session; }
		}
		return undefined;
	}

	private async showNewChatAgentPicker(): Promise<void> {
		await this.startNewChat();
		const request = this.agentPickerRequest;
		const sessionId = this.sidebarViewModel.getActiveSessionId();
		const external = await this.cleanSlateMainService.listExternalAgents();
		if (request !== this.agentPickerRequest || sessionId !== this.sidebarViewModel.getActiveSessionId() || !this.isNewChatActive()) { return; }
		external.forEach(agent => this.externalAgentDescriptors.set(agent.id, agent));
		const entries = [
			{ id: 'native', label: localize('cleanSlate.agentManager.builtInAgent', 'CleanSlate'), available: true, unavailableReason: undefined },
			...external.map(agent => ({ id: agent.id, label: agent.name, available: agent.available, unavailableReason: agent.unavailableReason }))
		];
		if (!this.chatSurface) { return; }
		const picker = dom.append(this.bottomHost, dom.$('.cleanSlate-agent-manager-agent-carousel'));
		this.agentPicker = picker;
		this.agentPickerDisposables.add(dom.addDisposableListener(picker.ownerDocument, 'pointerdown', event => {
			if (!picker.contains(event.target as Node)) { this.dismissAgentPicker(); }
		}, true));
		this.agentPickerDisposables.add(dom.addDisposableListener(picker.ownerDocument, 'focusin', event => {
			if (!picker.contains(event.target as Node)) { this.dismissAgentPicker(); }
		}));
		const hint = dom.append(picker, dom.$('.agent-carousel-hint'));
		hint.textContent = localize('cleanSlate.agentManager.swipeAgent', 'Swipe to choose an agent');
		const viewport = dom.append(picker, dom.$('.agent-carousel-viewport'));
		viewport.setAttribute('role', 'tablist');
		viewport.setAttribute('aria-label', localize('cleanSlate.agentManager.chooseAgent', 'Choose an agent'));
		const name = dom.append(picker, dom.$('.agent-carousel-name'));
		let selectedIndex = 0;
		const buttons: HTMLButtonElement[] = [];
		const updateSelection = (index: number, scroll = false) => {
			selectedIndex = Math.max(0, Math.min(entries.length - 1, index));
			buttons.forEach((button, buttonIndex) => button.setAttribute('aria-selected', String(buttonIndex === selectedIndex)));
			name.textContent = entries[selectedIndex].label;
			if (scroll) { buttons[selectedIndex].scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' }); }
		};
		for (const [index, entry] of entries.entries()) {
			const item = dom.append(viewport, dom.$('button.agent-carousel-item')) as HTMLButtonElement;
			item.type = 'button';
			item.disabled = !entry.available;
			item.setAttribute('role', 'tab');
			item.setAttribute('aria-label', entry.available ? entry.label : `${entry.label}: ${entry.unavailableReason}`);
			item.title = entry.available ? entry.label : entry.unavailableReason ?? entry.label;
			const mark = dom.append(item, dom.$(`span.agent-carousel-mark.agent-${entry.id}`));
			if (entry.id === 'native') {
				const image = dom.append(mark, dom.$('img')) as HTMLImageElement;
				image.src = FileAccess.asBrowserUri('vs/workbench/contrib/cleanSlate/browser/media/logo@2x.png').toString(true);
				image.alt = '';
			} else {
				const descriptor = this.externalAgentDescriptors.get(entry.id);
				if (descriptor?.iconPath && descriptor.monochromeIcon) {
					mark.classList.add('agent-mark-monochrome');
					mark.style.maskImage = `url(${FileAccess.asBrowserUri(descriptor.iconPath as Parameters<typeof FileAccess.asBrowserUri>[0]).toString(true)})`;
					mark.style.webkitMaskImage = mark.style.maskImage;
				} else if (descriptor?.iconPath) {
					mark.classList.add('agent-mark-image');
					const image = dom.append(mark, dom.$('img')) as HTMLImageElement;
					image.src = FileAccess.asBrowserUri(descriptor.iconPath as Parameters<typeof FileAccess.asBrowserUri>[0]).toString(true);
					image.alt = '';
				}
			}
			buttons.push(item);
			item.onfocus = () => updateSelection(index);
			item.onclick = () => {
				this.dismissAgentPicker();
				this.selectNewThreadAgent(entry.id);
			};
		}
		let settleHandle: number | undefined;
		this.agentPickerDisposables.add(toDisposable(() => { if (settleHandle !== undefined) { this.targetWindow.clearTimeout(settleHandle); } }));
		viewport.onscroll = () => {
			if (settleHandle !== undefined) { this.targetWindow.clearTimeout(settleHandle); }
			settleHandle = this.targetWindow.setTimeout(() => {
				const viewportCenter = viewport.getBoundingClientRect().left + viewport.clientWidth / 2;
				let closest = selectedIndex;
				let distance = Number.POSITIVE_INFINITY;
				for (const [index, button] of buttons.entries()) {
					const rect = button.getBoundingClientRect();
					const nextDistance = Math.abs(rect.left + rect.width / 2 - viewportCenter);
					if (nextDistance < distance) { closest = index; distance = nextDistance; }
				}
				updateSelection(closest);
			}, 90);
		};
		picker.onkeydown = event => {
			if (event.key === 'Escape') { this.dismissAgentPicker(); this.newChatButton.focus(); }
			if (event.key === 'ArrowLeft') { event.preventDefault(); updateSelection(selectedIndex - 1, true); buttons[selectedIndex].focus(); }
			if (event.key === 'ArrowRight') { event.preventDefault(); updateSelection(selectedIndex + 1, true); buttons[selectedIndex].focus(); }
		};
		const activeAgentId = this.sidebarViewModel.getCurrentSessionSnapshot().externalAgent?.agentId ?? 'native';
		updateSelection(entries.findIndex(entry => entry.id === activeAgentId));
		buttons[selectedIndex]?.focus();
	}

	private selectNewThreadAgent(agentId: string): void {
		const session = this.sidebarViewModel.getCurrentSessionSnapshot();
		if (this.isNewChatActive() && agentId !== (session.externalAgent?.agentId ?? 'native')) {
			const externalAgent = agentId === 'native' ? undefined : { transport: 'acp' as const, agentId };
			this.externalModelRequests.delete(session.id);
			this.externalModelNames.delete(session.id);
			this.externalControls.delete(session.id);
			if (!externalAgent && session.externalAgent) {
				void this.cleanSlateMainService.closeExternalAgentSession(session.id).catch(() => undefined);
			}
			this.sidebarViewModel.restoreSession({ ...session, runtime: externalAgent ? 'external' : 'native', externalAgent, externalAgentSessionId: undefined });
		}
		this.composerView.focus();
	}

	private async restoreSession(session: ICleanSlateSessionSnapshot, entry?: ICleanSlateWorkspaceEntry, navigation?: 'selection' | 'history'): Promise<void> {
		const openChat = !this.workspaceTerminalsActive || navigation !== undefined;
		const showDestination = () => {
			if (this.customizePage) { this.closeSettingsPanel(); }
			if (openChat) { this.showThreadContent(); }
		};
		if (navigation !== 'history') { showDestination(); }
		const terminalProject = openChat ? undefined : this.selectedWorkspaceEntry;
		const request = ++this.workspaceSelectionRequest;
		if (navigation && session.id === this.sidebarViewModel.getActiveSessionId()) {
			if (navigation === 'history') { showDestination(); }
			this.selectedWorkspaceEntry = this.projectProvider.getWorkspaceEntryForSession(session, this.workspaceEntries, entry);
			this.rememberActiveSessionForWorkspace(this.selectedWorkspaceEntry, session.id);
			this.refreshChrome();
			this.recordWorkspaceLocation();
			this.updateProjectTreeActiveState();
			this.updateComposerWorkspaceLabel();
			this.composerView.focus();
			return;
		}
		const outgoingSession = this.rememberActiveThread(true);
		// A navigation gesture must acknowledge immediately. Hydration can finish in
		// parallel while the previous transcript remains stable for a few milliseconds.
		this.cancelBrowserPaneLayout();
		const hidingBrowser = this.browserPaneActive
			? this.browserAutomationService.setOpenBrowserVisible(false, this.getActiveAgentManagerBrowserSurface())
			: Promise.resolve();
		const provisionalEntry = terminalProject ?? this.projectProvider.getWorkspaceEntryForSession(session, this.workspaceEntries, entry);
		const previousEntry = this.selectedWorkspaceEntry;
		if (navigation !== 'history') {
			this.selectedWorkspaceEntry = provisionalEntry;
			this.rememberActiveSessionForWorkspace(provisionalEntry, session.id);
			this.projectSidebarView?.updateActiveState(
				session.id,
				terminalProject ? this.getTerminalProjectKey(terminalProject) : this.projectProvider.getWorkspaceEntryKey(provisionalEntry),
				sessionId => sessionId === session.id
					? this.isRunningSession(session)
					: this.sidebarViewModel.isSessionRunning(sessionId)
			);
		}
		const hydration = this.hydrateSession(session);
		this.projectSidebarView?.setLoadingSession(session.id);
		try {
			const [, hydrated] = await Promise.all([hidingBrowser, hydration]);
			session = hydrated;
		} catch (error) {
			if (request === this.workspaceSelectionRequest) {
				this.selectedWorkspaceEntry = previousEntry;
				this.updateProjectTreeActiveState();
				this.updateWorkspaceTerminalView();
				this.notificationService.error(localize('cleanSlate.agentManager.openChatFailed', 'Could not open chat: {0}', error instanceof Error ? error.message : String(error)));
			}
			return;
		} finally {
			if (request === this.workspaceSelectionRequest) { this.projectSidebarView?.setLoadingSession(undefined); }
		}
		if (request !== this.workspaceSelectionRequest) {
			return;
		}
		const targetEntry = terminalProject ?? this.projectProvider.getWorkspaceEntryForSession(session, this.workspaceEntries, entry);
		if (this.deletedSessionIds.has(session.id)) {
			return;
		}
		if (navigation === 'history') { showDestination(); }
		this.invalidateWorkspaceDataCache();
		this.saveRightPaneStateForActiveSession();
		this.composerDraftController.persistDraft();
		this.suppressProjectTreeRender = true;
		this.projectTreeRenderRequest++;
		try {
			this.rememberSessions([session]);
			this.selectedWorkspaceEntry = targetEntry;
			this.rememberActiveSessionForWorkspace(this.selectedWorkspaceEntry, session.id);
			if (outgoingSession.isGenerating) { this.sidebarViewModel.archiveCurrentSession(); }
			else { this.historyProvider.archiveSessionIfChanged(outgoingSession); }
			this.sidebarViewModel.runWithRestoringSession(() => {
				this.sidebarViewModel.restoreSession(session);
				this.composerDraftController.switchToActiveSession();
				const restoredHistory = this.sidebarViewModel.getTranscriptHistory();
				const fallbackAssistantTurn = session.taskState?.lastAssistantTurn ?? session.threadState?.lastAssistantTurn;
				this.restoreCurrentSessionView(
					restoredHistory.length > 0 ? restoredHistory : (session.transcript?.length ? session.transcript : deriveCleanSlateTranscriptFromHistory(session.history)),
					fallbackAssistantTurn
				);
			});
		} finally {
			this.suppressProjectTreeRender = false;
		}
		this.restoreRightPaneStateForActiveSession();
		this.adoptVisibleIdeBrowserForActiveSessionIfNeeded();
		this.updateComposerWorkspaceLabel();
		this.refreshChrome();
		this.recordWorkspaceLocation();
		this.updateProjectTreeActiveState();
		if (!this.workspaceTerminalsActive) { this.composerView.focus(); }
	}

	private prefetchSessions(sessions: readonly ICleanSlateSessionSnapshot[]): void {
		// Hover is speculative. Keep capacity available for the chat the user clicks.
		if (this.sessionHydrationPromises.size >= 2) { return; }
		const session = sessions[0];
		if (session) { void this.hydrateSession(session).catch(() => undefined); }
	}

	private hydrateSession(summary: ICleanSlateSessionSnapshot): Promise<ICleanSlateSessionSnapshot> {
		const cached = this.sessionCache.get(summary.id);
		if (cached && (this.hydratedSessionIds.has(summary.id) || this.sessionMapper.hasHydratedConversationContent(cached))) {
			this.hydratedSessionIds.add(summary.id);
			this.touchWarmSession(summary.id);
			return Promise.resolve(this.sessionMapper.mergeSessionTitle(cached, summary));
		}
		if (cached && this.openWorkspaceTabIds.includes(summary.id) && !this.sessionMapper.hasVisibleSessionContent(cached)) {
			return Promise.resolve(cached);
		}
		const pending = this.sessionHydrationPromises.get(summary.id);
		if (pending) {
			return pending;
		}

		const hydration = this.cleanSlateMainService.loadThreadSession(summary.id).then(persisted => {
			const hydrated = this.sessionMapper.toSessionSnapshot(persisted);
			if (!hydrated) {
				if (cached && !this.sessionMapper.hasVisibleSessionContent(cached)) { return cached; }
				throw new Error(localize('cleanSlate.agentManager.chatUnavailable', 'This chat is no longer available.'));
			}
			const merged = this.projectProvider.preservePersistedWorkspaceIdentity(summary, hydrated);
			if (this.isDeletedSession(merged)) { return merged; }
			const latest = this.sessionCache.get(merged.id);
			if (latest && this.hydratedSessionIds.has(merged.id)
				&& (latest.updatedAt ?? latest.savedAt) > (merged.updatedAt ?? merged.savedAt)) { return latest; }
			this.sessionCache.set(merged.id, merged);
			this.hydratedSessionIds.add(merged.id);
			this.touchWarmSession(merged.id);
			return merged;
		}, error => {
			if (!this.isMissingMainChannelCall(error, 'loadThreadSession')) {
				console.warn('[CleanSlate] Failed to hydrate Agent Manager session:', error);
				throw error;
			}
			return cached ?? summary;
		}).finally(() => {
			this.sessionHydrationPromises.delete(summary.id);
		});
		this.sessionHydrationPromises.set(summary.id, hydration);
		return hydration;
	}

	private restoreCurrentSessionView(historyOverride?: readonly ICleanSlateTranscriptMessage[], fallbackAssistantContent?: string): void {
		if (!this.transcriptView) {
			return;
		}
		this.planningQuestionView?.clear();
		this.updateReasoningDropdownState();
		this.updatePlanModeState();
		const history = historyOverride ?? this.sidebarViewModel.getTranscriptHistory();
		const assistantFallback = fallbackAssistantContent?.trim() ? fallbackAssistantContent : this.sidebarViewModel.getLastAssistantTurn();
		this.transcriptView.restore(history, assistantFallback, this.sidebarViewModel.getIsGenerating(), this.sidebarViewModel.getActiveSessionId());
		this.restorePlanPanelFromHistory(history.length > 0 ? history : this.sidebarViewModel.getRawHistoryReference());
		this.planApprovalView?.resetDismissed();
		this.syncComposerWithCurrentSession();
		this.syncLiveThinkingIndicator();
		this.selectedWorkspaceEntry ??= this.projectProvider.getWorkspaceEntryForSession(this.sidebarViewModel.getCurrentSessionSnapshot(), this.workspaceEntries);
		this.updateComposerWorkspaceLabel();
		this.updateApproveButtonVisibility();
		this.updateCommandApprovalVisibility();
	}

	private syncLiveThinkingIndicator(): void {
		this.transcriptView?.setLiveThinkingIndicator(this.sidebarViewModel.getIsGenerating());
		const transport = this.sessionProvider.getHostedTransportStatus();
		if (transport?.state === 'retrying') { this.transcriptView?.showTransportRetry(transport); }
		else if (transport !== null) { this.transcriptView?.clearTransportRetry(); }
	}

	private restorePlanPanelFromHistory(_history: readonly { role: string; content: string; isInternalState?: boolean; renderPayload?: string }[]): void {
		this.planPanelView?.clear();
		this.hideProgress();
	}

	private handleComposerSubmit(): void {
		if (this.planningQuestionView.isVisible()) {
			const submission = this.planningQuestionView.consumeSubmission();
			if (submission) {
				void this.messageSubmitController.send(submission.message, submission.displayText, {
					userRenderPayload: stringifyCleanSlatePlanningAnswerPayload(submission.question)
				});
			}
			return;
		}
		if (this.planApprovalView.isVisible()) {
			this.planApprovalView.submit();
			return;
		}
		if (this.commandApprovalView.isVisible()) {
			this.commandApprovalView.submit();
			return;
		}
		this.dismissAgentPicker();
		void this.messageSubmitController.send();
	}

	private async approvePlan(): Promise<void> {
		if (!this.planApprovalController.canApprove()) {
			return;
		}
		this.planApprovalView.resetDismissed();
		this.planApprovalView.hide();
		this.updatePlaceholder();
		await this.planApprovalController.approve(this, isGenerating => {
			this.composerView?.setGenerating(isGenerating);
			this.updateApproveButtonVisibility();
			this.refreshChrome();
			this.composerDraftController.updateContextWindowUsage();
		});
	}

	private refreshChrome(): void {
		if (!this.root) {
			return;
		}
		this.renderThreadTabs();
		this.updateWorkspaceTerminalView();
		this.hideProgress();
		this.updatePendingEdits();
		this.updateComposerWorkspaceSelectorState();
	}

	private rememberActiveThread(includeConversation = false): ICleanSlateSessionSnapshot {
		const session = includeConversation ? this.sidebarViewModel.getCurrentSessionSnapshot()
			: this.sessionProvider.buildCurrentSessionSummary(this.historyProvider.getWorkspaceName());
		if (this.isDeletedSession(session)) {
			return session;
		}
		this.rememberSessions([session]);
		if (!this.activeWorkspaceBrowserTabId && !this.workspaceTerminalsActive && !this.openWorkspaceTabIds.includes(session.id)) {
			this.openWorkspaceTabIds.push(session.id);
		}
		return session;
	}

	private renderThreadTabs(): void {
		if (!this.threadTabsElement || !this.root) {
			return;
		}
		this.rememberActiveThread();
		const browserTabs = this.workspaceBrowser.getTabs();
		const tabs = this.openWorkspaceTabIds.flatMap(id => {
			const browser = browserTabs.find(tab => tab.id === id);
			if (browser) {
				return id === this.workspaceBrowser.activeTabId ? [{ ...browser, title: localize('cleanSlate.browser.workspaceTitle', 'Browser'), closable: false }] : [];
			}
			const session = this.sessionCache.get(id);
			return session ? [{
				id,
				title: session.history.length || session.transcript?.length
					? session.title || localize('cleanSlate.agentManager.newThread', 'New thread')
					: localize('cleanSlate.agentManager.newThread', 'New thread'),
				running: this.sidebarViewModel.isSessionRunning(id)
			}] : [];
		});
		this.threadTabsView.render(this.threadTabsElement, tabs, this.getActiveWorkspaceTabId(), {
			contentId: this.threadContentId,
			onSelect: id => this.selectThreadTab(id),
			onClose: id => void this.closeThreadTab(id)
		});
		this.updateWorkspaceHistoryButtons();
	}

	private getActiveWorkspaceTabId(): string {
		return this.activeWorkspaceBrowserTabId ?? this.sidebarViewModel.getActiveSessionId();
	}

	private getWorkspaceHistoryEntry(): CleanSlateWorkspaceHistoryEntry {
		if (this.customizePage) {
			const kind = this.customizePage instanceof CleanSlateScheduledTasksView ? 'scheduled' : 'plugins';
			return { kind, id: kind };
		}
		if (this.workspaceTerminalsActive) {
			const workspace = this.selectedWorkspaceEntry ?? this.getCurrentWorkspaceEntry();
			return { kind: 'terminal', id: this.getTerminalProjectKey(workspace), workspace };
		}
		if (this.activeWorkspaceBrowserTabId) {
			return { kind: 'browser', id: this.activeWorkspaceBrowserTabId };
		}
		return { kind: 'chat', id: this.sidebarViewModel.getActiveSessionId() };
	}

	private recordWorkspaceLocation(): void {
		if (!this.historyNavigation || this.startupLoadingVisible || (this.settingsPanelVisible && !this.customizePage)) {
			return;
		}
		const entry = this.getWorkspaceHistoryEntry();
		const pending = this.pendingWorkspaceHistoryEntry;
		const pendingIndex = pending?.kind === entry.kind && pending.id === entry.id ? this.workspaceHistory.indexOf(pending) : -1;
		const current = this.workspaceHistory[this.workspaceHistoryIndex];
		if (pendingIndex >= 0) {
			this.workspaceHistoryIndex = pendingIndex;
		} else if (current?.kind !== entry.kind || current.id !== entry.id) {
			this.workspaceHistory.splice(this.workspaceHistoryIndex + 1, this.workspaceHistory.length, entry);
			if (this.workspaceHistory.length > CLEANSLATE_WORKSPACE_HISTORY_LIMIT) {
				this.workspaceHistory.shift();
			}
			this.workspaceHistoryIndex = this.workspaceHistory.length - 1;
		}
		this.updateWorkspaceHistoryButtons();
	}

	private getWorkspaceHistoryTarget(direction: -1 | 1): CleanSlateWorkspaceHistoryEntry | undefined {
		const current = this.workspaceHistory[this.workspaceHistoryIndex];
		for (let index = this.workspaceHistoryIndex + direction; index >= 0 && index < this.workspaceHistory.length; index += direction) {
			const entry = this.workspaceHistory[index];
			if (entry.kind === current?.kind && entry.id === current.id) { continue; }
			if (entry.kind === 'chat') {
				const session = this.sessionCache.get(entry.id);
				if (!session || this.isDeletedSession(session)) { continue; }
			}
			if (entry.kind === 'browser' && !this.workspaceBrowser.hasTab(entry.id)) { continue; }
			return entry;
		}
		return undefined;
	}

	private updateWorkspaceHistoryButtons(): void {
		if (this.historyNavigation) {
			const pending = Boolean(this.pendingWorkspaceHistoryEntry);
			this.historyNavigation.back.disabled = pending || !this.getWorkspaceHistoryTarget(-1);
			this.historyNavigation.forward.disabled = pending || !this.getWorkspaceHistoryTarget(1);
		}
	}

	private async navigateWorkspaceHistory(direction: -1 | 1): Promise<void> {
		if (this.pendingWorkspaceHistoryEntry) { return; }
		const entry = this.getWorkspaceHistoryTarget(direction);
		if (!entry) { return; }
		this.pendingWorkspaceHistoryEntry = entry;
		this.updateWorkspaceHistoryButtons();
		try {
			switch (entry.kind) {
				case 'chat': {
					const session = this.sessionCache.get(entry.id);
					if (session) { await this.restoreSession(session, undefined, 'history'); }
					break;
				}
				case 'browser': await this.selectThreadTab(entry.id); break;
				case 'terminal': await this.selectWorkspace(entry.workspace, undefined, true); break;
				case 'plugins': this.showCustomizePage(); break;
				case 'scheduled': this.showScheduledPage(); break;
			}
		} finally {
			this.pendingWorkspaceHistoryEntry = undefined;
			this.updateWorkspaceHistoryButtons();
		}
	}

	private async selectThreadTab(id: string): Promise<void> {
		if (this.customizePage) { this.closeSettingsPanel(); }
		if (this.workspaceBrowser.hasTab(id)) { this.showWorkspaceBrowserTab(id); return; }
		const session = this.sessionCache.get(id);
		if (session && this.openWorkspaceTabIds.includes(id)) {
			this.dismissAgentPicker();
			await this.restoreSession(session, undefined, 'selection');
		}
	}

	private async closeThreadTab(id: string): Promise<void> {
		const index = this.openWorkspaceTabIds.indexOf(id);
		if (index < 0) {
			if (this.workspaceBrowser.hasTab(id)) { this.workspaceBrowser.closeTab(id); this.renderThreadTabs(); }
			return;
		}
		const active = id === this.getActiveWorkspaceTabId();
		if (active) {
			const fallback = this.openWorkspaceTabIds[index + 1] ?? this.openWorkspaceTabIds[index - 1];
			if (fallback) {
				await this.selectThreadTab(fallback);
			} else {
				await this.startNewChat(undefined, id);
			}
			if (id === this.getActiveWorkspaceTabId()) {
				return;
			}
		}
		// Closing a tab leaves the conversation and any live run in session history.
		this.openWorkspaceTabIds = this.openWorkspaceTabIds.filter(sessionId => sessionId !== id);
		this.workspaceBrowser.closeTab(id);
		this.renderThreadTabs();
		if (active) {
			this.threadTabsElement?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
		}
	}

	private showWorkspaceTerminalTab(entry?: ICleanSlateWorkspaceEntry): void {
		if (this.settingsPanelVisible) { this.closeSettingsPanel(); }
		if (this.activeWorkspaceBrowserTabId) { this.showThreadContent(); }
		this.dismissAgentPicker();
		this.composerDraftController.persistDraft();
		if (!this.workspaceTerminalsActive) { this.workspaceSelectionRequest++; }
		if (entry) {
			this.selectedWorkspaceEntry = entry;
			this.updateComposerWorkspaceLabel();
		}
		this.workspaceTerminalsActive = true;
		this.updateWorkspaceChrome();
		this.updateWorkspaceTerminalView();
		this.recordWorkspaceLocation();
		this.workspaceTerminals.focus();
	}

	private async showTerminalProjectPicker(anchor: HTMLElement): Promise<void> {
		const entries = await this.getWorkspaceEntries();
		if (!this.root || !this.workspaceTerminalsActive || this.settingsPanelVisible || !anchor.isConnected) {
			return;
		}
		this.workspacePickerView.show({
			targetWindow: this.targetWindow,
			root: this.root,
			anchor,
			entries: this.buildTerminalProjectGroups(entries).flatMap(group => group.entry ? [{ ...group.entry, label: group.label }] : []),
			selectedEntry: this.selectedWorkspaceEntry ?? this.getCurrentWorkspaceEntry(),
			projectProvider: this.projectProvider,
			getWorkspaceEntryKey: entry => this.getTerminalProjectKey(entry),
			onSelectWorkspace: entry => void this.selectWorkspace(entry),
			onAddProject: () => void this.addNewProject()
		});
	}

	private async openChatsFromTerminals(): Promise<void> {
		const entry = this.selectedWorkspaceEntry ?? this.getCurrentWorkspaceEntry();
		this.showThreadContent();
		await this.selectWorkspace(entry);
		if (!this.workspaceTerminalsActive && !this.activeWorkspaceBrowserTabId && !this.settingsPanelVisible) {
			this.recordWorkspaceLocation();
			this.composerView?.focus();
		}
	}

	private getTerminalProjectKey(entry: ICleanSlateWorkspaceEntry): string {
		const resource = entry.folderUri ?? entry.workspaceUri;
		return resource ? extUri.getComparisonKey(resource) : this.projectProvider.getWorkspaceEntryKey(entry);
	}

	private updateWorkspaceTerminalView(tabId?: string): void {
		if (!this.workspaceTerminalsActive || !this.root || this.settingsPanelVisible) {
			return;
		}
		const entry = this.selectedWorkspaceEntry ?? this.getCurrentWorkspaceEntry();
		if (this.chatSurface) { this.chatSurface.hidden = true; }
		this.workspaceTerminals.show({
			key: this.getTerminalProjectKey(entry),
			label: this.projectProvider.getWorkspaceEntryLabel(entry),
			resolveCwd: async () => {
				if (entry.folderUri || !entry.workspaceUri) { return entry.folderUri; }
				const [cwd] = await this.getActiveReviewScopeRoots({ workspaceUri: entry.workspaceUri });
				if (!cwd) {
					throw new Error(localize('cleanSlate.workspaceTerminal.missingProjectFolder', 'This workspace has no available folder for the terminal.'));
				}
				return cwd;
			}
		}, tabId);
	}

	private hideWorkspaceTerminalView(): void {
		if (this.workspaceTerminalsActive) {
			this.workspaceTerminalsActive = false;
			this.hideWorkspaceSelector();
			this.workspaceTerminals.hide();
			this.renderSessions();
		}
	}

	private showWorkspaceBrowserTab(id: string): void {
		if (this.customizePage) { this.closeSettingsPanel(); }
		this.hideWorkspaceTerminalView();
		const enteringBrowser = !this.activeWorkspaceBrowserTabId;
		if (enteringBrowser) { this.saveRightPaneStateForActiveSession(); }
		if (!this.openWorkspaceTabIds.includes(id)) { this.openWorkspaceTabIds.push(id); }
		this.workspaceSelectionRequest++;
		this.dismissAgentPicker();
		this.composerDraftController.persistDraft();
		this.activeWorkspaceBrowserTabId = id;
		if (enteringBrowser) {
			this.rightPaneActiveTab = 'browserChat';
			this.rightPaneOpenTabs = ['browserChat'];
			this.rightPaneVisible = this.storageService.getBoolean(CLEANSLATE_BROWSER_CHAT_VISIBLE_STORAGE_KEY, StorageScope.PROFILE, this.browserChatPaneVisible);
			this.setRightPaneWidth(this.storageService.getNumber(CLEANSLATE_BROWSER_CHAT_WIDTH_STORAGE_KEY, StorageScope.PROFILE, CLEANSLATE_AGENT_MANAGER_RIGHT_WIDTH_DEFAULT), false);
			if (this.rightPaneVisible) { this.renderActiveRightPaneTab(); }
		}
		this.root?.classList.remove('returning-to-thread');
		this.root?.classList.add('browser-mode');
		this.cancelBrowserPaneLayout();
		void this.browserAutomationService.setOpenBrowserVisible(false, this.getActiveAgentManagerBrowserSurface());
		this.updateWorkspaceChrome();
		if (this.chatSurface) { this.chatSurface.hidden = true; }
		this.workspaceBrowser.activate(id);
		this.workspaceBrowser.setVisible(!!this.root && !this.settingsPanelVisible);
		this.renderThreadTabs();
		this.recordWorkspaceLocation();
		void this.maybeShowBrowserImport();
	}

	private showThreadContent(): void {
		this.hideWorkspaceTerminalView();
		const leavingBrowser = !!this.activeWorkspaceBrowserTabId;
		if (leavingBrowser) {
			this.saveRightPaneStateForActiveSession();
			this.hideBrowserChatPopups();
			this.root?.classList.add('returning-to-thread');
			this.setLeftNavVisible(true);
		}
		this.activeWorkspaceBrowserTabId = undefined;
		if (leavingBrowser) {
			this.restoreRightPaneStateForActiveSession();
			this.rightPaneBody?.classList.remove('editor-chat');
			this.setRightPaneWidth(this.storageService.getNumber(CLEANSLATE_AGENT_MANAGER_RIGHT_WIDTH_STORAGE_KEY, StorageScope.PROFILE, CLEANSLATE_AGENT_MANAGER_RIGHT_WIDTH_DEFAULT), false);
		}
		this.root?.classList.remove('browser-mode');
		this.workspaceBrowser.setVisible(false);
		if (this.chatSurface) { this.chatSurface.hidden = false; }
		this.updateWorkspaceChrome();
		this.layoutRightPane();
	}

	private updateWorkspaceChrome(): void {
		const browser = !!this.activeWorkspaceBrowserTabId;
		this.root?.classList.toggle('terminal-mode', this.workspaceTerminalsActive);
		if (this.searchInput) {
			this.searchInput.placeholder = this.workspaceTerminalsActive
				? localize('cleanSlate.workspaceTerminal.filterProjects', 'Filter projects')
				: localize('cleanSlate.agentManager.search', 'Search');
		}
		const actions = this.rightPaneToggleButton?.parentElement;
		if (actions) {
			actions.classList.toggle('browser-controls-hidden', browser);
			actions.inert = browser;
		}
		if (this.environmentHost) {
			const visible = !browser && !this.workspaceTerminalsActive && this.environmentVisible;
			this.environmentHost.hidden = !visible;
			this.environmentHost.parentElement?.classList.toggle('environment-visible', visible);
		}
		this.updateRightPaneChrome();
	}

	private refreshLastAssistantMessageFromHistory(): void {
		const history = this.sidebarViewModel.getHistory();
		if (!this.transcriptView || history.length === 0) {
			return;
		}
		const messages = this.transcriptView.element.querySelectorAll('.cleanSlate-chat-message.cleanSlate');
		const lastMessage = messages[messages.length - 1] as HTMLElement | undefined;
		const lastAssistantMsg = history.filter(message => message.role === 'assistant').at(-1);
		if (!lastMessage || !lastAssistantMsg) {
			return;
		}
		try {
			const lastResponse = normalizeChatResponse(JSON.parse(lastAssistantMsg.content) as ChatResponse);
			this.renderJSONResponse(lastResponse, false, lastMessage);
		} catch {
			// Plain text turns do not carry refreshable task state.
		}
	}

	private hideProgress(): void {
		if (!this.progressList) {
			return;
		}
		dom.clearNode(this.progressList);
		this.progressList.classList.remove('visible');
	}

	private invalidateWorkspaceDataCache(): void {
		this.workspaceDataVersion++;
		this.cachedWorkspaceEntries = undefined;
		this.cachedWorkspaceSessions = undefined;
	}

	private scheduleStartupPaint(): void {
		this.targetWindow.requestAnimationFrame(() => {
			if (!this.root) {
				return;
			}
			this.refreshChrome();
			this.annotationController.start(this.root);
			this.composerView.focus();
		});
	}

	private scheduleStartupHydration(): void {
		const request = ++this.startupHydrationRequest;
		this.targetWindow.requestAnimationFrame(() => {
			void this.runStartupHydration(request);
		});
	}

	private async runStartupHydration(request: number): Promise<void> {
		try {
			await this.renderProjectTree();
			if (request !== this.startupHydrationRequest) {
				return;
			}
			await this.hydrateInitialWorkspaceSession();
			if (request !== this.startupHydrationRequest) {
				return;
			}
			// Hydration can change the active project/session. Wait for the sidebar to
			// render that final state before removing the full-surface loading cover.
			await this.renderProjectTree();
			if (request !== this.startupHydrationRequest) {
				return;
			}
			// Render only after the invoking workspace's session is selected. Restoring
			// before hydration briefly exposed the previous project's transcript.
			this.restoreCurrentSessionView();
			this.adoptVisibleIdeBrowserForActiveSessionIfNeeded();
		} finally {
			if (request === this.startupHydrationRequest) {
				this.hideStartupLoadingState();
				this.recordWorkspaceLocation();
			}
		}
	}

	private showStartupLoadingState(): void {
		if (this.startupLoadingVisible || !this.root || !this.startupLoadingOverlay) {
			return;
		}
		this.startupLoadingVisible = true;
		this.startupLoadingView.show(this.root, this.startupLoadingOverlay);
	}

	private hideStartupLoadingState(): void {
		if (this.startupLoadingTimer !== undefined) {
			this.targetWindow.clearTimeout(this.startupLoadingTimer);
			this.startupLoadingTimer = undefined;
		}
		if (!this.startupLoadingVisible && !this.root) {
			return;
		}
		this.startupLoadingVisible = false;
		this.startupLoadingView.hide(this.root, this.startupLoadingOverlay);
	}

	private renderSessions(): void {
		if (this.suppressProjectTreeRender) {
			return;
		}
		this.projectTreeRenderPending = true;
		if (this.projectTreeRendering || this.projectTreeRenderFrame !== undefined) { return; }
		this.projectTreeRenderFrame = this.targetWindow.requestAnimationFrame(() => {
			this.projectTreeRenderFrame = undefined;
			this.projectTreeRenderPending = false;
			this.projectTreeRendering = true;
			void this.renderProjectTree().finally(() => {
				this.projectTreeRendering = false;
				if (this.projectTreeRenderPending && this.root) { this.renderSessions(); }
			});
		});
	}

	private readonly pullRequestChecks = new Map<string, number>();

	private async refreshSessionPullRequest(session: ICleanSlateSessionSnapshot): Promise<void> {
		const key = `cleanSlate.chatPullRequest.${session.id}`;
		const saved = this.storageService.getObject<{ cwd: string; url: string; state: string }>(key, StorageScope.PROFILE);
		if (saved) { this.projectSidebarView?.updatePullRequest(session.id, saved.state); }
		if (Date.now() - (this.pullRequestChecks.get(session.id) ?? 0) < 60000) { return; }
		// Discover only for the active chat; never assign the current branch's PR to other chats.
		if (!saved && this.sidebarViewModel.getActiveSessionId() !== session.id) { return; }
		const root = session.workDir || session.projectRoot;
		if (!root) { return; }
		const cwd = root.startsWith('file:') ? URI.parse(root).fsPath : root;
		if (saved && saved.cwd !== cwd) { return; }
		this.pullRequestChecks.set(session.id, Date.now());
		try {
			const target = saved?.url && /^https:\/\//.test(saved.url) ? ` '${saved.url.replace(/'/g, `'\\''`)}'` : '';
			const result = await this.cleanSlateMainService.executeCommand({ command: `gh pr view${target} --json url,state`, cwd, timeoutMs: 10000 });
			if (!result.success || (!saved && this.sidebarViewModel.getActiveSessionId() !== session.id)) { return; }
			const pr = JSON.parse(result.stdout) as { url?: unknown; state?: unknown };
			if (typeof pr.url !== 'string' || !pr.url.startsWith('https://') || typeof pr.state !== 'string' || !['OPEN', 'CLOSED', 'MERGED'].includes(pr.state)) { return; }
			this.storageService.store(key, { cwd, url: pr.url, state: pr.state }, StorageScope.PROFILE, StorageTarget.MACHINE);
			this.projectSidebarView?.updatePullRequest(session.id, pr.state);
		} catch { /* Missing CLI, authentication, or PR must not disrupt navigation. */ }
	}

	private async renderProjectTree(): Promise<void> {
		if (!this.projectSidebarView) {
			return;
		}
		const request = ++this.projectTreeRenderRequest;
		const terminalNavigation = this.workspaceTerminalsActive;
		const workspaceEntries = await this.getWorkspaceEntries();
		const baseEntries = terminalNavigation ? workspaceEntries : this.withSelectedWorkspaceEntry(workspaceEntries);
		const sessions = terminalNavigation ? [] : await this.getWorkspaceSessions(baseEntries);
		if (request !== this.projectTreeRenderRequest || terminalNavigation !== this.workspaceTerminalsActive) {
			return;
		}
		let projectGroups: ICleanSlateProjectThreadGroup[];
		if (terminalNavigation) {
			projectGroups = this.buildTerminalProjectGroups(baseEntries);
		} else {
			this.workspaceEntries = this.projectProvider.getWorkspaceEntriesForSessions(baseEntries, sessions);
			const entriesForGroups = this.projectProvider.mergeWorkspaceEntries([
				...this.workspaceEntries,
				this.projectProvider.createNoProjectWorkspaceEntry()
			]);
			projectGroups = this.projectProvider.buildProjectThreadGroups(entriesForGroups, sessions);
		}
		const filter = this.searchInput?.value.trim().toLowerCase() ?? '';
		const groups = this.projectProvider.filterProjectThreadGroups(projectGroups, filter);
		const activeSessionId = this.sidebarViewModel.getActiveSessionId();
		const activeSessionRunning = this.sidebarViewModel.isSessionRunning(activeSessionId);
		const getWorkspaceEntryKey = (entry: ICleanSlateWorkspaceEntry) => terminalNavigation
			? this.getTerminalProjectKey(entry)
			: this.projectProvider.getWorkspaceEntryKey(entry);
		const selectedWorkspaceKey = getWorkspaceEntryKey(this.selectedWorkspaceEntry ?? this.getCurrentWorkspaceEntry());
		this.projectSidebarView.render({
			groups,
			filter,
			activeSessionId,
			selectedWorkspaceKey,
			getGroupEntry: group => group.entry ?? this.projectProvider.createWorkspaceEntryFromSession(group.sessions[0]),
			getWorkspaceEntryKey,
			isRunningSession: session => session.id === activeSessionId ? activeSessionRunning : this.isRunningSession(session),
			onSelectWorkspace: entry => void this.selectWorkspace(entry),
			onNewChatForWorkspace: entry => void this.startNewChatInProject(entry),
			onPrefetchSessions: sessions => this.prefetchSessions(sessions),
			onRestoreSession: (session, entry) => void this.restoreSession(session, entry, 'selection'),
			onDeleteSession: session => this.deleteSession(session),
			onShowProjectActions: (group, anchor) => this.showProjectActions(group, anchor),
			terminals: terminalNavigation ? {
				getTabs: key => this.workspaceTerminals.getProjectTabs(key),
				onOpenTab: (entry, tabId) => void this.selectWorkspace(entry, tabId),
				onAddProject: () => void this.addNewProject()
			} : undefined
		});
		if (terminalNavigation) {
			return;
		}
		const visibleSessions = groups.flatMap(group => group.sessions);
		for (const session of visibleSessions) { void this.refreshSessionPullRequest(session); }
		for (const session of visibleSessions) {
			if (this.requestedSidebarLiveSessions.has(session.id)) { continue; }
			this.requestedSidebarLiveSessions.add(session.id);
			void this.cleanSlateMainService.publishThreadSession({
				originId: 'agentManager:sidebar-status', request: 'sync',
				session: this.sessionMapper.toPersistedSession(this.toSidebarSummary(session))
			}).catch(() => this.requestedSidebarLiveSessions.delete(session.id));
		}
	}

	private buildTerminalProjectGroups(entries: readonly ICleanSlateWorkspaceEntry[]): ICleanSlateProjectThreadGroup[] {
		const byKey = new Map<string, ICleanSlateWorkspaceEntry>();
		for (const entry of [
			...entries,
			...this.workspaceEntries,
			this.selectedWorkspaceEntry ?? this.getCurrentWorkspaceEntry(),
			this.projectProvider.createNoProjectWorkspaceEntry()
		]) {
			const key = this.getTerminalProjectKey(entry);
			if (!byKey.has(key)) { byKey.set(key, entry); }
		}
		const labelCounts = new Map<string, number>();
		for (const entry of byKey.values()) {
			const name = entry.label.toLowerCase();
			labelCounts.set(name, (labelCounts.get(name) ?? 0) + 1);
		}
		return Array.from(byKey, ([id, entry]) => {
			const location = entry.folderUri ?? entry.workspaceUri;
			const label = location && (labelCounts.get(entry.label.toLowerCase()) ?? 0) > 1
				? localize('cleanSlate.workspaceTerminal.distinguishProject', '{0} ({1})', entry.label, basename(dirname(location)))
				: this.projectProvider.getWorkspaceEntryLabel(entry);
			return { id, label, entry, description: entry.description, current: entry.current, sessions: [] };
		});
	}

	private isRunningSession(session: ICleanSlateSessionSnapshot): boolean {
		// A serialized `running` flag is only a crash/relaunch snapshot and can be
		// stale. Sidebar activity must come from a live run owned by this provider.
		return this.sidebarViewModel.isSessionRunning(session.id);
	}

	private updateProjectTreeActiveState(): void {
		if (!this.projectSidebarView) {
			return;
		}
		const activeSessionId = this.sidebarViewModel.getActiveSessionId();
		const entry = this.selectedWorkspaceEntry ?? this.getCurrentWorkspaceEntry();
		const selectedWorkspaceKey = this.workspaceTerminalsActive ? this.getTerminalProjectKey(entry) : this.projectProvider.getWorkspaceEntryKey(entry);
		this.projectSidebarView.updateActiveState(
			activeSessionId,
			selectedWorkspaceKey,
			sessionId => this.sidebarViewModel.isSessionRunning(sessionId)
		);
	}

	private async getWorkspaceEntries(): Promise<ICleanSlateWorkspaceEntry[]> {
		if (this.cachedWorkspaceEntries) {
			return [...this.cachedWorkspaceEntries];
		}
		const entries: ICleanSlateWorkspaceEntry[] = [];
		const workspace = this.workspaceContextService.getWorkspace();
		for (const folder of workspace.folders) {
			entries.push({
				id: folder.uri.toString(),
				label: folder.name,
				description: folder.uri.fsPath,
				current: true,
				folderUri: folder.uri,
				workspaceId: workspace.id
			});
		}
		try {
			const recentlyOpened = await this.workspacesService.getRecentlyOpened();
			for (const recent of recentlyOpened.workspaces) {
				const folderUri = isRecentFolder(recent) ? recent.folderUri : undefined;
				const workspaceUri = isRecentWorkspace(recent) ? recent.workspace.configPath : undefined;
				const uri = folderUri ?? workspaceUri;
				if (!uri || entries.some(entry => this.getTerminalProjectKey(entry) === extUri.getComparisonKey(uri))) {
					continue;
				}
				entries.push({
					id: uri.toString(),
					label: recent.label ?? basename(uri),
					description: uri.fsPath || uri.toString(),
					folderUri,
					workspaceUri,
					workspaceId: isRecentWorkspace(recent) ? recent.workspace.id : undefined
				});
			}
		} catch {
			// Recently opened workspaces are non-critical shell context.
		}
		this.cachedWorkspaceEntries = entries;
		return [...entries];
	}

	private async getWorkspaceSessions(entries: readonly ICleanSlateWorkspaceEntry[] = []): Promise<ICleanSlateSessionSnapshot[]> {
		if (this.cachedWorkspaceSessions) {
			return [...this.cachedWorkspaceSessions];
		}
		if (this.workspaceSessionsLoad) { return this.workspaceSessionsLoad; }
		const version = this.workspaceDataVersion;
		const load = this.sessionRepository.load(
			this.withKnownWorkspaceEntries(entries),
			this.sessionCache.values(),
			this.historyProvider.getArchivedSessions(),
			session => this.isDeletedSession(session),
			this.globalThreadSessionsUnavailable
		).then(result => {
			this.globalThreadSessionsUnavailable = result.globalListingUnavailable;
			const summaries = result.sessions.map(session => this.toSidebarSummary(session));
			if (version === this.workspaceDataVersion) {
				this.rememberSessions(summaries);
				this.cachedWorkspaceSessions = summaries;
			}
			return summaries;
		}).finally(() => {
			if (this.workspaceSessionsLoad === load) { this.workspaceSessionsLoad = undefined; }
		});
		this.workspaceSessionsLoad = load;
		return load;
	}

	private rememberPublishedSession(session: ICleanSlatePersistedSession): void {
		this.invalidateWorkspaceDataCache();
		const retainTranscript = this.hydratedSessionIds.has(session.id)
			|| this.openWorkspaceTabIds.includes(session.id) || session.id === this.sidebarViewModel.getActiveSessionId();
		const snapshot = this.sessionMapper.toSessionSnapshot(retainTranscript ? session : {
			...session, history: [{ role: 'user', content: session.title }], transcript: undefined,
			taskState: undefined, threadState: undefined, agentRuntimeState: undefined, agent: undefined
		});
		if (!snapshot || this.isDeletedSession(snapshot)) {
			return;
		}
		this.rememberSessions([snapshot]);
		this.renderThreadTabs();
		const workspaceEntry = snapshot.id === this.sidebarViewModel.getActiveSessionId()
			? this.projectProvider.getWorkspaceEntryForSession(snapshot, this.workspaceEntries)
			: undefined;
		if (workspaceEntry) {
			this.rememberActiveSessionForWorkspace(workspaceEntry, snapshot.id);
		}
		this.renderSessions();
	}

	private async hydrateInitialWorkspaceSession(): Promise<void> {
		if (this.initialWorkspaceSessionHydrated) {
			return;
		}
		this.initialWorkspaceSessionHydrated = true;

		const request = this.workspaceSelectionRequest;
		const currentSession = this.sidebarViewModel.getCurrentSessionSnapshot();
		const currentEntry = this.selectedWorkspaceEntry ?? this.getCurrentWorkspaceEntry();
		if ((this.hydratedSessionIds.has(currentSession.id) || this.sessionMapper.hasHydratedConversationContent(currentSession))
			&& this.projectProvider.isSessionInWorkspaceEntry(currentSession, currentEntry)) {
			this.hydratedSessionIds.add(currentSession.id);
			this.rememberActiveSessionForWorkspace(currentEntry, currentSession.id);
			return;
		}

		const knownEntries = this.workspaceEntries.length ? this.workspaceEntries : await this.getWorkspaceEntries();
		if (request !== this.workspaceSelectionRequest) {
			return;
		}
		const entries = this.projectProvider.containsWorkspaceEntry(knownEntries, currentEntry)
			? knownEntries
			: [...knownEntries, currentEntry];
		const sessions = await this.getWorkspaceSessions(entries);
		if (request !== this.workspaceSelectionRequest) {
			return;
		}

		const activeSession = await this.loadActiveSessionForWorkspaceEntry(currentEntry);
		if (request !== this.workspaceSelectionRequest) {
			return;
		}

		const session = this.projectProvider.getRememberedSessionForWorkspace(sessions, currentEntry, this.activeSessionByWorkspaceKey)
			?? activeSession
			?? this.projectProvider.getMostRecentSessionForWorkspace(sessions, currentEntry);
		if (session) {
			await this.restoreSession(session, currentEntry);
		}
	}

	private rememberSessions(sessions: readonly ICleanSlateSessionSnapshot[]): void {
		for (const session of sessions) {
			if (this.isDeletedSession(session)) {
				continue;
			}
			const existing = this.sessionCache.get(session.id);
			const hydrated = this.sessionMapper.hasHydratedConversationContent(session);
			if (existing && this.hydratedSessionIds.has(session.id) && !hydrated) {
				this.sessionCache.set(session.id, this.sessionMapper.mergeSessionTitle(existing, session));
			} else if (!existing || (session.updatedAt ?? session.savedAt ?? 0) >= (existing.updatedAt ?? existing.savedAt ?? 0)) {
				this.sessionCache.set(session.id, existing ? this.sessionMapper.mergeSessionTitle(session, existing) : session);
			} else {
				this.sessionCache.set(session.id, this.sessionMapper.mergeSessionTitle(existing, session));
			}
			if (hydrated) {
				this.hydratedSessionIds.add(session.id);
				this.touchWarmSession(session.id);
			}
		}
	}

	private toSidebarSummary(session: ICleanSlateSessionSnapshot): ICleanSlateSessionSnapshot {
		return { ...session, history: [{ role: 'user', content: session.title }], transcript: undefined,
			taskState: undefined, threadState: undefined, agentRuntimeState: undefined, agent: undefined };
	}

	private touchWarmSession(id: string): void {
		this.warmSessionOrder.delete(id);
		this.warmSessionOrder.add(id);
		for (const candidate of this.warmSessionOrder) {
			if (this.warmSessionOrder.size <= 24) { break; }
			if (candidate === id || candidate === this.sidebarViewModel.getActiveSessionId()
				|| this.sidebarViewModel.isSessionRunning(candidate)) { continue; }
			const session = this.sessionCache.get(candidate);
			if (session) { this.sessionCache.set(candidate, this.toSidebarSummary(session)); }
			this.hydratedSessionIds.delete(candidate);
			this.warmSessionOrder.delete(candidate);
		}
	}

	private withSelectedWorkspaceEntry(entries: readonly ICleanSlateWorkspaceEntry[]): ICleanSlateWorkspaceEntry[] {
		return this.projectProvider.mergeWorkspaceEntries([
			...entries,
			...(this.selectedWorkspaceEntry ? [this.selectedWorkspaceEntry] : [])
		]);
	}

	private withKnownWorkspaceEntries(entries: readonly ICleanSlateWorkspaceEntry[]): ICleanSlateWorkspaceEntry[] {
		return this.projectProvider.mergeWorkspaceEntries([
			...entries,
			...this.workspaceEntries,
			...(this.selectedWorkspaceEntry ? [this.selectedWorkspaceEntry] : [])
		]);
	}

	private isMissingMainChannelCall(error: unknown, command: string): boolean {
		const message = error instanceof Error ? error.message : String(error);
		return message.includes(`Call not found: ${command}`);
	}

	private async loadActiveSessionForWorkspaceEntry(entry: ICleanSlateWorkspaceEntry): Promise<ICleanSlateSessionSnapshot | undefined> {
		const active = await this.sessionRepository.loadActive(entry, session => this.isDeletedSession(session));
		if (active) {
			this.rememberSessions([active]);
		}
		return active;
	}

	private getWorkspaceEntryLookupKeys(entry: ICleanSlateWorkspaceEntry): string[] {
		return this.sessionRepository.getWorkspaceEntryLookupKeys(entry);
	}

	private getProjectGroupEntry(group: ICleanSlateProjectThreadGroup): ICleanSlateWorkspaceEntry | undefined {
		return group.entry ?? (group.sessions[0] ? this.projectProvider.createWorkspaceEntryFromSession(group.sessions[0]) : undefined);
	}

	private rememberDeletedProject(entry: ICleanSlateWorkspaceEntry, sessions: readonly ICleanSlateSessionSnapshot[], deletedAt: number): void {
		rememberCleanSlateDeletedProjectCutoff(this.storageService, this.deletedProjectCutoffs, [
			...this.getWorkspaceEntryLookupKeys(entry),
			...sessions.flatMap(session => this.getSessionProjectValues(session))
		], deletedAt);
	}

	private async rememberGlobalClearIfNoKnownSessionsRemain(deletedAt: number): Promise<void> {
		try {
			for (const persisted of await this.cleanSlateMainService.listThreadSessions()) {
				const session = this.sessionMapper.toSessionSnapshot(persisted);
				if (session && !this.isDeletedSession(session)) {
					return;
				}
			}
		} catch {
			return;
		}
		this.deletedBefore = rememberCleanSlateDeletedBefore(this.storageService, deletedAt);
		this.cachedWorkspaceSessions = undefined;
	}

	private isDeletedSession(session: ICleanSlateSessionSnapshot): boolean {
		const sessionTime = session.updatedAt ?? session.savedAt ?? session.createdAt;
		return this.deletedSessionIds.has(session.id)
			|| isCleanSlateSessionDeletedByGlobalCutoff(this.deletedBefore, sessionTime)
			|| isCleanSlateSessionDeletedByProjectCutoff(this.deletedProjectCutoffs, this.getSessionProjectValues(session), sessionTime);
	}

	private getSessionProjectValues(session: ICleanSlateSessionSnapshot): string[] {
		return [
			session.projectRoot,
			session.workDir,
			session.workspaceId,
			session.workspaceName
		].filter((value): value is string => !!value?.trim());
	}

	private async showWorkspaceSelector(anchor: HTMLElement): Promise<void> {
		const root = this.root;
		if (!root || !this.isNewChatActive()) {
			return;
		}
		const selected = this.selectedWorkspaceEntry ?? this.getCurrentWorkspaceEntry();
		const cwd = selected.folderUri?.scheme === 'file' ? selected.folderUri.fsPath : undefined;
		const [entries, canUseWorktree] = await Promise.all([
			this.getSelectableWorkspaceEntries(),
			!!this.worktreeHost && !!cwd && this.cleanSlateMainService.executeCommand({ command: 'git rev-parse --verify HEAD', cwd, timeoutMs: 8000 }).then(result => result.success, () => false)
		]);
		this.workspacePickerView.show({
			targetWindow: this.targetWindow,
			root,
			anchor,
			entries,
			selectedEntry: this.selectedWorkspaceEntry ?? this.getCurrentWorkspaceEntry(),
			projectProvider: this.projectProvider,
			onSelectWorkspace: entry => void this.startNewChatInProject(entry),
			onNewWorktree: canUseWorktree
				? () => void this.startNewChatInWorktree(cwd!).catch(error => this.notificationService.error(error instanceof Error ? error.message : String(error)))
				: undefined,
			onAddProject: () => void this.addNewProject()
		});
	}

	private hideWorkspaceSelector(): void {
		this.workspacePickerView.hide();
	}

	private async getSelectableWorkspaceEntries(): Promise<ICleanSlateWorkspaceEntry[]> {
		const entries = [...(this.workspaceEntries.length ? this.workspaceEntries : await this.getWorkspaceEntries())];
		const sessions = await this.getWorkspaceSessions(entries);
		for (const session of sessions) {
			const entry = this.projectProvider.createWorkspaceEntryFromSession(session);
			if (entry) {
				entries.push(entry);
			}
		}
		return this.projectProvider.mergeWorkspaceEntries(entries).filter(entry => !this.projectProvider.isNoProjectEntry(entry)).sort((a, b) => {
			if (!!a.current !== !!b.current) {
				return a.current ? -1 : 1;
			}
			return a.label.localeCompare(b.label);
		});
	}

	private async addNewProject(): Promise<void> {
		this.hideWorkspaceSelector();
		const selected = await this.fileDialogService.showOpenDialog({
			title: localize('cleanSlate.agentManager.selectProjectFolder', 'Select project folder'),
			canSelectFiles: false,
			canSelectFolders: true,
			canSelectMany: false,
			openLabel: localize('cleanSlate.agentManager.addProject', 'Add Project')
		});
		const folderUri = selected?.[0];
		if (!folderUri) {
			return;
		}

		const entry: ICleanSlateWorkspaceEntry = {
			id: folderUri.toString(),
			label: basename(folderUri),
			description: folderUri.fsPath || folderUri.toString(),
			folderUri
		};
		const entries = await this.getWorkspaceEntries();
		if (!entries.some(candidate => this.getTerminalProjectKey(candidate) === this.getTerminalProjectKey(entry))) {
			this.cachedWorkspaceEntries = [...entries, entry];
		}
		if (this.workspaceTerminalsActive) {
			await this.selectWorkspace(entry);
			if (this.selectedWorkspaceEntry === entry) {
				await this.workspacesService.addRecentlyOpened([{ folderUri }]);
			}
		} else {
			this.workspaceEntries = this.projectProvider.mergeWorkspaceEntries([...this.workspaceEntries, entry]);
			await this.startNewChatInProject(entry);
		}
	}

	private async startNewChatInProject(entry: ICleanSlateWorkspaceEntry): Promise<void> {
		this.hideWorkspaceSelector();
		const request = ++this.workspaceSelectionRequest;
		if (entry.folderUri && !await this.instantiationService.invokeFunction(prepareCleanSlateProject, entry.folderUri)) { return; }
		if (request === this.workspaceSelectionRequest) { await this.startNewChat(entry); }
	}

	private async selectWorkspace(entry: ICleanSlateWorkspaceEntry, terminalTabId?: string, openTerminals = false): Promise<void> {
		if (this.customizePage && !openTerminals) { this.closeSettingsPanel(); }
		this.hideWorkspaceSelector();
		const request = ++this.workspaceSelectionRequest;
		if (entry.folderUri && !await this.instantiationService.invokeFunction(prepareCleanSlateProject, entry.folderUri)) { return; }
		if (request !== this.workspaceSelectionRequest) { return; }
		if (openTerminals) { this.showWorkspaceTerminalTab(entry); return; }
		this.hideWorkspaceSelector();
		this.composerDraftController.persistDraft();
		this.selectedWorkspaceEntry = entry;
		this.updateComposerWorkspaceLabel();
		this.updateProjectTreeActiveState();
		if (this.workspaceTerminalsActive) {
			this.updateWorkspaceTerminalView(terminalTabId);
			this.recordWorkspaceLocation();
			this.workspaceTerminals.focus();
			this.renderSessions();
			return;
		}

		const knownEntries = this.workspaceEntries.length ? this.workspaceEntries : await this.getWorkspaceEntries();
		if (request !== this.workspaceSelectionRequest) {
			return;
		}
		const entries = this.projectProvider.containsWorkspaceEntry(knownEntries, entry)
			? knownEntries
			: [...knownEntries, entry];
		const sessions = await this.getWorkspaceSessions(entries);
		if (request !== this.workspaceSelectionRequest) {
			return;
		}
		const rememberedSession = this.projectProvider.getRememberedSessionForWorkspace(sessions, entry, this.activeSessionByWorkspaceKey);
		if (rememberedSession) {
			await this.restoreSession(rememberedSession, entry);
			return;
		}

		const activeWorkspaceSession = await this.loadActiveSessionForWorkspaceEntry(entry);
		if (request !== this.workspaceSelectionRequest) {
			return;
		}
		if (activeWorkspaceSession) {
			await this.restoreSession(activeWorkspaceSession, entry);
			return;
		}

		const mostRecentSession = this.projectProvider.getMostRecentSessionForWorkspace(sessions, entry);
		if (mostRecentSession) {
			await this.restoreSession(mostRecentSession, entry);
			return;
		}

		const activeSession = this.sidebarViewModel.getCurrentSessionSnapshot();
		if (!this.projectProvider.isSessionInWorkspaceEntry(activeSession, entry)) {
			await this.startNewChat(entry);
			return;
		}

		this.updateProjectTreeActiveState();
		this.updateComposerWorkspaceLabel();
	}

	private rememberActiveSessionForWorkspace(entry: ICleanSlateWorkspaceEntry | undefined, sessionId: string | undefined): void {
		if (!entry || !sessionId) {
			return;
		}
		this.activeSessionByWorkspaceKey.set(this.projectProvider.getWorkspaceEntryKey(entry), sessionId);
	}

	private getSelectedWorkspaceLabel(): string | undefined {
		return this.projectProvider.getWorkspaceEntryLabel(this.selectedWorkspaceEntry ?? this.getCurrentWorkspaceEntry());
	}

	private updateComposerWorkspaceLabel(): void {
		this.composerView?.updateWorkspaceLabel(this.getSelectedWorkspaceLabel());
		this.updateComposerWorkspaceSelectorState();
	}

	private updateComposerWorkspaceSelectorState(): void {
		this.composerView?.setWorkspaceSelectorEnabled(this.isNewChatActive());
	}

	private isNewChatActive(): boolean {
		return !this.sidebarViewModel.getIsGenerating()
			&& !this.sessionProvider.hasCurrentSessionContent();
	}

	private getCurrentWorkspaceEntry(): ICleanSlateWorkspaceEntry {
		const workspace = this.workspaceContextService.getWorkspace();
		const folder = workspace.folders[0];
		if (folder) {
			return {
				id: folder.uri.toString(),
				label: folder.name,
				description: folder.uri.fsPath,
				current: true,
				folderUri: folder.uri,
				workspaceId: workspace.id
			};
		}
		return {
			...this.projectProvider.createNoProjectWorkspaceEntry(),
			current: true
		};
	}

	private toSessionWorkspaceMetadata(entry: ICleanSlateWorkspaceEntry | undefined): ICleanSlateSessionWorkspaceMetadata {
		const workspaceEntry = entry ?? this.getCurrentWorkspaceEntry();
		const uri = workspaceEntry.folderUri ?? workspaceEntry.workspaceUri;
		const workspaceKey = this.projectProvider.isNoProjectEntry(workspaceEntry)
			? 'no-project'
			: uri?.toString() ?? workspaceEntry.workspaceId ?? workspaceEntry.id;
		const workspaceName = this.projectProvider.getWorkspaceEntryLabel(workspaceEntry);
		if (!uri) {
			return {
				workspaceId: workspaceKey,
				workspaceName
			};
		}
		return {
			workspaceId: workspaceKey,
			projectRoot: uri.toString(),
			workDir: uri.fsPath || workspaceEntry.description,
			workspaceName
		};
	}

	private getSnapshotWorkspaceId(snapshot: ICleanSlateSessionSnapshot): string {
		return snapshot.projectRoot?.trim()
			|| snapshot.workDir?.trim()
			|| snapshot.workspaceId?.trim()
			|| this.projectProvider.getWorkspaceEntryKey(this.selectedWorkspaceEntry ?? this.getCurrentWorkspaceEntry());
	}

	private deleteSession(session: ICleanSlateSessionSnapshot): void {
		void this.deleteSessions([session]);
	}

	private async deleteSessions(sessions: readonly ICleanSlateSessionSnapshot[], projectEntry?: ICleanSlateWorkspaceEntry): Promise<void> {
		if (!sessions.length) {
			if (projectEntry) {
				this.rememberDeletedProject(projectEntry, [], Date.now());
			}
			return;
		}
		this.invalidateWorkspaceDataCache();
		const deletedAt = Date.now();
		if (projectEntry) {
			this.rememberDeletedProject(projectEntry, sessions, deletedAt);
		}
		const activeSessionId = this.sidebarViewModel.getActiveSessionId();
		let deletedActiveSession = false;
		for (const session of sessions) {
			rememberCleanSlateDeletedSessionId(this.storageService, this.deletedSessionIds, session.id);
			this.sessionProvider.markSessionDeleted(session.id);
			if (session.id === activeSessionId) {
				deletedActiveSession = true;
			}
			this.sidebarViewModel.removeArchivedSession(session.id);
			await this.cleanSlateMainService.removeThreadSession(session.id);
			this.composerDraftController.clearDraft(session.id);
			this.rightPaneStateBySession.delete(session.id);
			this.invalidatedRightPaneTerminalSessionKeys.add(session.id);
			this.rightPaneTerminalPromisesBySession.delete(session.id);
			this.rightPaneTerminalsBySession.get(session.id)?.dispose();
			this.rightPaneTerminalsBySession.delete(session.id);
			this.sessionCache.delete(session.id);
			this.openWorkspaceTabIds = this.openWorkspaceTabIds.filter(id => id !== session.id);
			for (const [workspaceKey, activeSessionId] of this.activeSessionByWorkspaceKey) {
				if (activeSessionId === session.id) {
					this.activeSessionByWorkspaceKey.delete(workspaceKey);
				}
			}
		}
		await this.rememberGlobalClearIfNoKnownSessionsRemain(deletedAt);
		if (!deletedActiveSession || this.sidebarViewModel.getActiveSessionId() !== activeSessionId) {
			this.renderThreadTabs();
			this.renderSessions();
			return;
		}
		const entry = this.selectedWorkspaceEntry ?? this.getCurrentWorkspaceEntry();
		const existing = this.getOpenNewThread(entry);
		if (existing) {
			await this.restoreSession(existing, entry);
			return;
		}
		const reasoningLevel = this.sidebarViewModel.getState().reasoningLevel;
		this.sessionProvider.startNewChat(false, reasoningLevel, this.toSessionWorkspaceMetadata(entry));
		this.composerProvider.setActiveSession(this.sessionProvider.getActiveSessionId(), true);
		this.restoreRightPaneStateForActiveSession();
		void this.settingsProvider.updatePlanMode(false);
		this.sidebarViewModel.clearPendingImages();
		this.sidebarViewModel.clearPendingSelectionReferences();
		this.composerDraftController.resetActiveSession();
		this.transcriptView.clear(true);
		this.planPanelView.clear();
		this.planningQuestionView.clear();
		this.planApprovalView.hide();
		this.commandApprovalView.hide();
		this.composerView.setValue('');
		this.composerView.setGenerating(false);
		this.updateComposerWorkspaceLabel();
		this.renderImagePreviews();
		this.renderSelectionReferences();
		this.refreshChrome();
		this.recordWorkspaceLocation();
		this.composerView.focus();
	}

	// --- Scheduled agent runs ------------------------------------------------

	private async loadScheduledTasks(): Promise<void> {
		await this.pushScheduledRunConfiguration();
		try {
			this.scheduledTasks = [...await this.cleanSlateMainService.listScheduledTasks()];
		} catch (error) {
			console.warn('[CleanSlate] Unable to load scheduled tasks.', error);
			this.scheduledTasks = [];
		}
		this.renderScheduledTasks();
	}

	/**
	 * Hands the main process the same resolved provider configuration an
	 * interactive chat uses. Settings and secrets live in the renderer, so a
	 * scheduled run would otherwise start with no credentials and fail with
	 * "Sign in" or "API key is missing". The main process keeps it in memory.
	 */
	private async pushScheduledRunConfiguration(): Promise<void> {
		try {
			const configuration = await this.cleanSlateConfigService.getResolvedConfiguration();
			await this.cleanSlateMainService.setScheduledRunConfiguration(configuration);
		} catch (error) {
			console.warn('[CleanSlate] Unable to share provider settings with scheduled runs.', error);
		}
	}

	private renderScheduledTasks(): void {
		if (this.customizePage instanceof CleanSlateScheduledTasksView) {
			this.customizePage.render(this.scheduledTasks);
		}
	}

	private scheduledTaskFormProjects(): IScheduledTaskFormProjectOption[] {
		const entries = this.workspaceEntries.length ? this.workspaceEntries : [this.getCurrentWorkspaceEntry()];
		return entries
			.filter(entry => !!entry)
			.map(entry => ({
				id: this.projectProvider.getWorkspaceEntryKey(entry),
				label: entry.label,
				folderPath: entry.folderUri?.fsPath
			}));
	}

	private scheduledTaskFormModels(): IScheduledTaskFormModelOption[] {
		const model = this.modelProvider.getState();
		const selector = this.modelProvider.getCachedSelectorState(model.provider);
		const models = selector?.models ?? [];
		return models.map(id => ({ provider: model.provider, model: id, label: id }));
	}

	private showScheduledTaskForm(task?: ICleanSlateScheduledTaskView): void {
		if (this.scheduledTaskForm) {
			this.scheduledTaskForm.dispose();
			this.scheduledTaskForm = undefined;
		}
		const model = this.modelProvider.getState();
		const form = new CleanSlateScheduledTaskFormDialog(this.root ?? mainWindow.document.body, {
			task,
			projects: this.scheduledTaskFormProjects(),
			models: this.scheduledTaskFormModels(),
			currentProvider: model.provider,
			currentModel: model.model,
			onSubmit: async input => {
				if (task) {
					// `null` is meaningful here: it clears a pinned model back
					// to "Current default". It survives the IPC boundary where
					// `undefined` would not.
					await this.cleanSlateMainService.updateScheduledTask(task.id, input);
				} else {
					await this.cleanSlateMainService.createScheduledTask({
						...input,
						provider: input.provider ?? undefined,
						model: input.model ?? undefined
					});
				}
				await this.loadScheduledTasks();
			},
			onClose: () => {
				if (this.scheduledTaskForm === form) {
					this.scheduledTaskForm = undefined;
				}
			}
		});
		this.scheduledTaskForm = form;
	}

	private async runScheduledTaskNow(task: ICleanSlateScheduledTaskView): Promise<void> {
		try {
			await this.cleanSlateMainService.runScheduledTaskNow(task.id);
			this.notificationService.info(localize('cleanSlate.scheduled.started', 'Started “{0}”. The run opens as a chat when it finishes.', task.title));
		} catch (error) {
			this.notificationService.error(error instanceof Error ? error.message : String(error));
		}
	}

	private async toggleScheduledTaskPaused(task: ICleanSlateScheduledTaskView): Promise<void> {
		try {
			await this.cleanSlateMainService.updateScheduledTask(task.id, { paused: !task.paused });
			await this.loadScheduledTasks();
		} catch (error) {
			this.notificationService.error(error instanceof Error ? error.message : String(error));
		}
	}

	private async deleteScheduledTask(task: ICleanSlateScheduledTaskView): Promise<void> {
		const confirmed = await this.dialogService.confirm({
			type: 'warning',
			message: localize('cleanSlate.scheduled.deleteConfirm', 'Delete the scheduled task “{0}”?', task.title),
			detail: localize('cleanSlate.scheduled.deleteDetail', 'Its saved runs stay in your chat history.'),
			primaryButton: localize('cleanSlate.scheduled.delete', 'Delete')
		});
		if (!confirmed.confirmed) {
			return;
		}
		try {
			await this.cleanSlateMainService.deleteScheduledTask(task.id);
			await this.loadScheduledTasks();
		} catch (error) {
			this.notificationService.error(error instanceof Error ? error.message : String(error));
		}
	}

	/** Opens a finished run as a normal chat, exactly like any other session. */
	private async openScheduledRun(task: ICleanSlateScheduledTaskView, run: ICleanSlateScheduledRunRecord): Promise<void> {
		if (!run.sessionId) {
			this.notificationService.info(run.error ?? localize('cleanSlate.scheduled.noChat', 'This run has no chat to open.'));
			return;
		}
		try {
			const session = await this.cleanSlateMainService.loadThreadSession(run.sessionId);
			if (!session) {
				this.notificationService.warn(localize('cleanSlate.scheduled.chatMissing', 'The chat for this run is no longer available.'));
				return;
			}
			const snapshot = this.sessionMapper.toSessionSnapshot(session);
			if (!snapshot) {
				return;
			}
			await this.restoreSession(snapshot, this.selectedWorkspaceEntry ?? this.getCurrentWorkspaceEntry(), 'selection');
		} catch (error) {
			this.notificationService.error(error instanceof Error ? error.message : String(error));
		}
	}

	/** Notifies on every finished, failed, missed or waiting scheduled run. */
	private notifyScheduledRunFinished(event: import('../../../../services/cleanSlate/common/core/cleanSlateScheduledTaskProtocol.js').ICleanSlateScheduledRunEventPayload): void {
		const { task, run, outcome } = event;
		const openAction = () => new Action(
			'cleanSlate.scheduled.openChat',
			localize('cleanSlate.scheduled.openChat', 'Open chat'),
			undefined,
			true,
			() => this.openScheduledRun(task, run)
		);
		if (run.status === 'missed') {
			this.notificationService.warn(localize('cleanSlate.scheduled.missedNotice', '“{0}” was missed because CleanSlate was not running.', task.title));
			return;
		}
		if (run.status === 'awaiting-approval') {
			this.notificationService.warn(localize('cleanSlate.scheduled.approvalNotice', '“{0}” is waiting for your approval.', task.title));
			return;
		}
		if (outcome.failed || run.status === 'failed') {
			this.notificationService.notify({
				severity: Severity.Error,
				message: run.error
					? localize('cleanSlate.scheduled.failedNoticeWithReason', 'Scheduled task “{0}” failed: {1}', task.title, run.error)
					: localize('cleanSlate.scheduled.failedNotice', 'Scheduled task “{0}” failed.', task.title),
				actions: { primary: [openAction()] }
			});
			return;
		}
		this.notificationService.notify({
			severity: Severity.Info,
			message: run.summary
				? localize('cleanSlate.scheduled.finishedNoticeWithSummary', 'Scheduled task “{0}” finished: {1}', task.title, run.summary)
				: localize('cleanSlate.scheduled.finishedNotice', 'Scheduled task “{0}” finished.', task.title),
			actions: { primary: [openAction()] }
		});
	}

	private showProjectActions(group: ICleanSlateProjectThreadGroup, anchor: HTMLElement): void {
		const actions: Action[] = [];
		if (group.sessions.length > 0) {
			actions.push(new Action(
				'cleanSlate.agentManager.deleteProjectChats',
				localize('cleanSlate.agentManager.deleteProjectChats', 'Delete chats'),
				ThemeIcon.asClassName(Codicon.trash),
				true,
				() => this.deleteProjectSessions(group)
			));
		}
		if (group.entry && !group.current && !this.projectProvider.isNoProjectEntry(group.entry)) {
			actions.push(new Action(
				'cleanSlate.agentManager.removeProject',
				localize('cleanSlate.agentManager.removeProject', 'Remove project'),
				ThemeIcon.asClassName(Codicon.close),
				true,
				() => this.removeProject(group)
			));
		}
		if (!actions.length) {
			return;
		}
		this.contextMenuService.showContextMenu({ getAnchor: () => anchor, getActions: () => actions });
	}

	private async deleteProjectSessions(group: ICleanSlateProjectThreadGroup): Promise<void> {
		await this.deleteSessions(group.sessions, this.getProjectGroupEntry(group));
	}

	private async removeProject(group: ICleanSlateProjectThreadGroup): Promise<void> {
		if (!group.entry || this.projectProvider.isNoProjectEntry(group.entry)) {
			return;
		}
		// "Remove project" fully removes the project: delete its chats from storage AND drop it
		// from the recent list. Deleting only the recent entry left the sessions behind, so the
		// project (and its chats) re-derived from the surviving sessions and reappeared.
		await this.deleteSessions(group.sessions, group.entry);
		await this.removeWorkspaceEntry(group.entry);
	}

	private async removeWorkspaceEntry(entry: ICleanSlateWorkspaceEntry | undefined): Promise<void> {
		const uri = entry?.folderUri ?? entry?.workspaceUri;
		if (!uri) {
			return;
		}
		await this.workspacesService.removeRecentlyOpened([uri]);
		// Drop the cached recently-opened entries so the tree re-reads the updated list; otherwise
		// renderProjectTree renders the stale cache and the removed project lingers until the next
		// project switch refreshes it.
		this.invalidateWorkspaceDataCache();
		await this.renderProjectTree();
	}

	private updatePlaceholder(): void {
		const hasAnnotations = this.browserAutomationService.listCachedAnnotations(this.getActiveAgentManagerBrowserSurface()).length > 0;
		const hasSelectionReferences = this.sidebarViewModel.getPendingSelectionReferences().length > 0;
		const placeholder = this.planningQuestionView?.isVisible()
			? this.planningQuestionView.getPlaceholder()
			: this.commandApprovalView?.isVisible()
			? 'Use the command prompt above'
			: this.planApprovalView?.isVisible() && this.planApprovalView.getChoice() === 'revise'
			? 'What should change?'
			: hasSelectionReferences
			? 'Ask about the selected code'
			: hasAnnotations
			? 'Ask for follow-up changes'
			: this.sidebarViewModel.getIsGenerating()
			? 'Queue a message for after this run'
			: 'Ask anything';
		this.composerView?.setPlaceholder(placeholder);
	}

	private updateModelDropdownState(): void {
		const snapshot = this.sidebarViewModel.getCurrentSessionSnapshot();
		const externalAgent = snapshot.externalAgent;
		if (externalAgent) {
			const descriptor = this.externalAgentDescriptors.get(externalAgent.agentId);
			const name = descriptor?.name ?? externalAgent.agentId;
			this.composerView?.updateAgent(name, descriptor?.iconPath as Parameters<CleanSlateComposerView['updateAgent']>[1], descriptor?.monochromeIcon);
			this.composerView?.setExternalRuntime(
				this.externalModelNames.get(snapshot.id) ?? name,
				descriptor?.iconPath as Parameters<typeof FileAccess.asBrowserUri>[0] | undefined,
				anchor => void this.showExternalModelPicker(anchor),
				descriptor?.monochromeIcon
			);
			this.composerView?.setExternalControls(this.externalControls.get(snapshot.id) ?? [], (anchor, configId) => {
				const control = this.externalControls.get(snapshot.id)?.find(candidate => candidate.configId === configId);
				if (!control) { return; }
				const configure = async (configId: string, value: string) => {
				if (this.sidebarViewModel.getActiveSessionId() !== snapshot.id || this.isRunningSession(this.sidebarViewModel.getCurrentSessionSnapshot())) { throw new Error('Stop the current response before changing agent settings.'); }
				const updated = await this.cleanSlateMainService.startExternalAgentSession({ cleanSlateSessionId: snapshot.id, config: externalAgent, cwd: snapshot.workDir || snapshot.projectRoot, modelSelection: { configId, value } });
				this.externalControls.set(snapshot.id, updated.controls ?? []);
				if (updated.models) { this.externalModelNames.set(snapshot.id, updated.models.options.find(option => option.value === updated.models?.current)?.name ?? updated.models.current); }
				if (this.sidebarViewModel.getActiveSessionId() === snapshot.id) { this.updateModelDropdownState(); }
				};
				if (control.category === 'thought_level') {
					this.reasoningSelectorRenderer.toggleAgentChoices(this.root ?? this.chatSurface, anchor, control, this.externalControls.get(snapshot.id) ?? [], configure);
				} else {
					this.editModeSelectorRenderer.toggleChoices(this.root ?? this.chatSurface, anchor, control, value => configure(configId, value));
				}
			});
			if (!descriptor || !this.externalControls.has(snapshot.id)) {
				this.hydrateExternalRuntimeState();
			}
			return;
		}
		this.composerView?.updateAgent('CleanSlate');
		this.composerView?.setExternalRuntime(undefined);
		this.updateReasoningDropdownState();
		this.updateEditModeState();
		const state = this.sidebarViewModel.getState().model;
		this.composerView?.updateModel(state.label, state.warning, state.provider, state.model);
		if (!this.sideChatTranscriptSessionId || !this.sessionProvider.getSideChatExternalRequest(this.sideChatTranscriptSessionId)) {
			this.sideChatComposerView?.updateModel(state.label, state.warning, state.provider, state.model);
		}
	}

	private hydrateExternalRuntimeState(): void {
		const snapshot = this.sidebarViewModel.getCurrentSessionSnapshot();
		if (!snapshot.externalAgent) { return; }
		if (!this.externalAgentDescriptors.has(snapshot.externalAgent.agentId)) {
			void this.cleanSlateMainService.listExternalAgents().then(agents => {
				agents.forEach(agent => this.externalAgentDescriptors.set(agent.id, agent));
				if (this.sidebarViewModel.getActiveSessionId() === snapshot.id) { this.updateModelDropdownState(); }
			});
		}
		if (this.externalControls.has(snapshot.id) || this.externalModelRequests.has(snapshot.id)) { return; }
		const request = { cleanSlateSessionId: snapshot.id, config: snapshot.externalAgent, cwd: snapshot.workDir || snapshot.projectRoot, externalSessionId: snapshot.externalAgentSessionId };
		const pending = this.cleanSlateMainService.startExternalAgentSession(request);
		this.externalModelRequests.set(snapshot.id, pending);
		void pending.then(info => {
			if (this.externalModelRequests.get(snapshot.id) !== pending) { return; }
			this.externalControls.set(snapshot.id, info.controls ?? []);
			if (info.models) {
				this.externalModelNames.set(snapshot.id, info.models.options.find(option => option.value === info.models?.current)?.name ?? info.models.current);
			}
			if (this.sidebarViewModel.getActiveSessionId() === snapshot.id) { this.updateModelDropdownState(); }
		}).catch(() => {
			if (this.externalModelRequests.get(snapshot.id) === pending) { this.externalControls.set(snapshot.id, []); }
		}).finally(() => {
			if (this.externalModelRequests.get(snapshot.id) === pending) { this.externalModelRequests.delete(snapshot.id); }
		});
	}

	private async showExternalModelPicker(anchor: HTMLElement): Promise<void> {
		const snapshot = this.sidebarViewModel.getCurrentSessionSnapshot();
		if (!snapshot.externalAgent) { return; }
		const cwd = snapshot.workDir || snapshot.projectRoot;
		const request = { cleanSlateSessionId: snapshot.id, config: snapshot.externalAgent, cwd, externalSessionId: snapshot.externalAgentSessionId };
		const agentName = this.externalAgentDescriptors.get(snapshot.externalAgent.agentId)?.name ?? snapshot.externalAgent.agentId;
		await this.modelSelectorRenderer.toggleExternal(
			this.root ?? this.chatSurface,
			anchor,
			agentName,
			async () => {
				let pending = this.externalModelRequests.get(snapshot.id);
				if (!pending) {
					pending = this.cleanSlateMainService.startExternalAgentSession(request);
					this.externalModelRequests.set(snapshot.id, pending);
				}
				try {
					const info = await pending;
					const models = info.models;
					if (!models) {
						return { current: '', options: [] };
					}
					this.externalModelNames.set(snapshot.id, models.options.find(option => option.value === models.current)?.name ?? models.current);
					this.updateModelDropdownState();
					return models;
				} finally {
					this.externalModelRequests.delete(snapshot.id);
				}
			},
			async value => {
				const pending = await this.cleanSlateMainService.startExternalAgentSession(request);
				if (!pending.models) {
					throw new Error('This agent did not provide model choices for the current session.');
				}
				const updated = await this.cleanSlateMainService.startExternalAgentSession({ ...request, modelSelection: { configId: pending.models.configId, value } });
				this.externalControls.set(snapshot.id, updated.controls ?? []);
				const current = updated.models;
				if (current) {
					this.externalModelNames.set(snapshot.id, current.options.find(option => option.value === current.current)?.name ?? current.current);
				}
				this.updateModelDropdownState();
			}
		);
	}

	private updateReasoningDropdownState(): void {
		const state = this.sidebarViewModel.getState().settings;
		const reasoningState = this.modelProvider.getReasoningSelectorState();
		const activeOption = reasoningState.options.find(option => option.level === state.reasoningLevel);
		const effectiveLevel = activeOption?.enabled ? state.reasoningLevel : reasoningState.options.find(option => option.enabled)?.level ?? 'none';
		if (effectiveLevel !== state.reasoningLevel) {
			void this.sidebarViewModel.updateReasoningLevel(effectiveLevel);
		}
		this.composerView?.updateReasoning(formatCleanSlateReasoningLevel(effectiveLevel));
		this.sideChatComposerView?.updateReasoning(formatCleanSlateReasoningLevel(effectiveLevel));
	}

	private updatePlanModeState(): void {
		this.composerView?.updateInteractionMode(this.sidebarViewModel.getState().settings.interactionMode);
		this.composerView?.updatePlanMode(this.sidebarViewModel.getState().settings.planMode);
	}

	private updateEditModeState(): void {
		this.composerView?.updateEditMode(this.sidebarViewModel.getState().settings.editMode);
		this.sideChatComposerView?.updateEditMode(this.sidebarViewModel.getState().settings.editMode);
	}

	private syncComposerWithCurrentSession(): void {
		this.composerDraftController.switchToActiveSession();
		this.composerView?.setGenerating(this.sidebarViewModel.getIsGenerating());
		this.composerView?.updateQueuedMessages(this.sessionProvider.getMessageQueue());
		this.updateReasoningDropdownState();
		this.updatePlanModeState();
		this.updateEditModeState();
		this.updateModelDropdownState();
		this.composerDraftController.updateContextWindowUsage();
	}

	private updateApproveButtonVisibility(): void {
		if (!this.planApprovalView) {
			return;
		}
		const shouldShow = this.planApprovalController.shouldShow(this.planApprovalView.isDismissed(), this.planningQuestionView.isVisible()) && !this.sidebarViewModel.hasPendingCommandApproval();
		const becameVisible = this.planApprovalView.updateVisibility(shouldShow);
		if (becameVisible) {
			this.scrollToBottom();
		}
	}

	private updateCommandApprovalVisibility(): void {
		if (!this.commandApprovalView) {
			return;
		}
		const pendingApproval = this.sidebarViewModel.getPendingCommandApproval();
		const externalQuestion = this.sidebarViewModel.getPendingExternalQuestion();
		if (externalQuestion) { this.planningQuestionView.show(externalQuestion); }
		else if (this.externalQuestionVisible) { this.externalQuestionVisible = false; this.planningQuestionView.clear(); }
		this.externalQuestionVisible = !!externalQuestion;
		const becameVisible = this.commandApprovalView.update(pendingApproval);
		this.composerView?.setCommandApprovalPending(!!pendingApproval);
		this.updatePlaceholder();
		if (becameVisible) {
			this.scrollToBottom();
		}
	}

	private renderImagePreviews(): void {
		this.composerView?.renderImagePreviews([...this.sidebarViewModel.getPendingImages()]);
	}

	private renderSelectionReferences(): void {
		this.composerView?.updateSelectionReferences([...this.sidebarViewModel.getPendingSelectionReferences()]);
		this.updatePlaceholder();
	}

	private updateAnnotationReferences(annotations: readonly ICleanSlateBrowserAnnotation[]): void {
		this.annotationController.update(annotations);
	}

	private updatePendingEdits(): void {
		this.pendingEditsBarView?.render(this.sidebarViewModel.getPendingEditsInfo());
		if (this.rightPaneVisible && this.rightPaneActiveTab === 'review') {
			this.renderReviewInRightPane();
		}
	}

	private updateIndexingState(): void {
		this.root?.classList.toggle('is-indexing', this.indexService.isIndexing);
	}

	private getCurrentEditorSelectionReference(): ICleanSlateEditorSelectionReference | undefined {
		const candidates = [this.codeEditorService.getFocusedCodeEditor(), this.codeEditorService.getActiveCodeEditor(), ...this.codeEditorService.listCodeEditors()];
		const seen = new Set<string>();
		for (const editor of candidates) {
			if (!editor || seen.has(editor.getId()) || !editor.hasModel()) {
				continue;
			}
			seen.add(editor.getId());
			const reference = this.createSelectionReference(editor);
			if (reference) {
				return reference;
			}
		}
		return undefined;
	}

	private createSelectionReference(editor: ICodeEditor): ICleanSlateEditorSelectionReference | undefined {
		const model = editor.getModel();
		const selection = editor.getSelection();
		if (!model || !this.isResourceInActiveThreadWorkspace(model.uri) || !selection || selection.isEmpty()) {
			return undefined;
		}
		const selectedText = model.getValueInRange(selection);
		if (selectedText.trim().length === 0) {
			return undefined;
		}
		return {
			uri: model.uri,
			languageId: model.getLanguageId(),
			selectedText,
			modelVersionId: model.getVersionId(),
			range: {
				startLineNumber: selection.startLineNumber,
				startColumn: selection.startColumn,
				endLineNumber: selection.endLineNumber,
				endColumn: selection.endColumn
			}
		};
	}

	private isResourceInActiveThreadWorkspace(resource: URI): boolean {
		const target = this.getActiveWorkspaceOpenTarget();
		if (!target) {
			return false;
		}
		if ('folderUri' in target) {
			return isEqualOrParent(resource, target.folderUri);
		}
		if (!this.isOpenTargetCurrentWorkspace(target)) {
			// Resolving a different .code-workspace file is asynchronous. Implicit
			// editor context must fail closed rather than attach the current IDE file.
			return false;
		}
		return this.workspaceContextService.getWorkspace().folders.some(folder => isEqualOrParent(resource, folder.uri));
	}

	addMessage(text: string, role: 'user' | 'cleanSlate', images?: string[]): HTMLElement {
		return this.transcriptView.addMessage(text, role, images);
	}

	addUserSelectionMessage(display: CleanSlateUserSelectionDisplay, images?: string[]): HTMLElement {
		return this.transcriptView.addUserSelectionMessage(display, images);
	}

	addSystemConfirmation(title: string, message: string, icon: string = 'check'): HTMLElement {
		return this.transcriptView.addSystemConfirmation(title, message, icon);
	}

	showTransportRetry(status: ICleanSlateTransportStatus): void {
		this.transcriptView.showTransportRetry(status);
	}

	clearTransportRetry(): void {
		this.transcriptView.clearTransportRetry();
	}

	addModelTerminated(message: string, onContinue: () => void): HTMLElement {
		return this.transcriptView.addModelTerminated(message, onContinue);
	}

	removeStreamingPlaceholders(): void {
		this.transcriptView.removeStreamingPlaceholders();
	}

	scrollToBottom(): void {
		this.transcriptView.scrollToBottom();
	}

	renderJSONResponse(data: ChatResponse, isStreaming: boolean, targetMessage?: HTMLElement): void {
		const renderData = isStreaming ? data : toPersistableCleanSlateTranscriptPayload(normalizeChatResponse(data), false);
		this.transcriptView.renderJSONResponse(renderData, isStreaming, targetMessage);
		this.refreshChrome();
	}

	findTranscriptMessageElement(transcriptId: string): HTMLElement | undefined {
		return this.transcriptView.element.querySelector<HTMLElement>(`[data-clean-slate-transcript-id="${transcriptId}"]`) ?? undefined;
	}
}
