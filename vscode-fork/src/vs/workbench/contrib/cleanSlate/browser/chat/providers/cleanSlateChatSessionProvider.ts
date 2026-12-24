/*---------------------------------------------------------------------------------------------
 *  Copyright (c) CleanSlate. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Emitter, Event } from '../../../../../../base/common/event.js';
import { CleanSlateProviderSchemaNormalizer } from '@cleanslate/sdk/node/cleanSlateProviderSchemaNormalizer.js';
import { normalizePlanningQuestion } from '../runtime/cleanSlateChatResponseNormalizer.js';
import { Disposable, DisposableStore, IDisposable, toDisposable } from '../../../../../../base/common/lifecycle.js';
import { basename, isEqualOrParent, joinPath } from '../../../../../../base/common/resources.js';
import { generateUuid } from '../../../../../../base/common/uuid.js';
import { IInstantiationService } from '../../../../../../platform/instantiation/common/instantiation.js';
import { SyncDescriptor } from '../../../../../../platform/instantiation/common/descriptors.js';
import { ServiceCollection } from '../../../../../../platform/instantiation/common/serviceCollection.js';
import { ICodeEditorService } from '../../../../../../editor/browser/services/codeEditorService.js';
import { INotificationService } from '../../../../../../platform/notification/common/notification.js';
import { IQuickInputService } from '../../../../../../platform/quickinput/common/quickInput.js';
import { CleanSlateReasoningLevel, ICleanSlateContextService, ICleanSlateEditCodeService, ICleanSlateIndexService, ICleanSlateMainService, ICleanSlatePersistedSession, ICleanSlateThreadSessionUpdate, normalizeCleanSlateExecutionState, type ICleanSlateContext } from '../../../../../services/cleanSlate/common/core/cleanSlateAI.js';
import { CleanSlateIndexServiceProxy } from '../../../../../services/cleanSlate/browser/indexing/cleanSlateIndexServiceProxy.js';
import { URI } from '../../../../../../base/common/uri.js';
import { IStorageService, StorageScope, StorageTarget } from '../../../../../../platform/storage/common/storage.js';
import { IWorkspaceContextService, WorkbenchState, type IWorkspace, type IWorkspaceFolder, type IWorkspaceFoldersChangeEvent, type IWorkspaceFoldersWillChangeEvent, type IWorkspaceIdentifier, type ISingleFolderWorkspaceIdentifier } from '../../../../../../platform/workspace/common/workspace.js';
import { AgentDefinition } from '@cleanslate/sdk/composer/registry/agentSchema.js';
import { CleanSlateAgent } from '../../agent/cleanSlateAgent.js';
import { CleanSlateChatController } from '../runtime/cleanSlateChatController.js';
import { type ChatResponse, type InteractionBlock, IResponseRenderer } from '../types/cleanSlateChatTypes.js';
import { stringifyCleanSlateTranscriptRenderPayload } from '../runtime/cleanSlateTranscriptPersistence.js';
import { getCleanSlateVisibleUserRequestText, normalizeCleanSlateVisibleWhitespace } from '../runtime/cleanSlateVisibleText.js';
import { stringifyCleanSlateUserSelectionDisplay } from '../viewModel/cleanSlateChatViewHelpers.js';
import {
    isCleanSlateSessionDeletedByGlobalCutoff,
	forgetCleanSlateDeletedSessionId,
    isCleanSlateSessionDeletedByProjectCutoff,
    loadCleanSlateDeletedBefore,
    loadCleanSlateDeletedProjectCutoffs,
    loadCleanSlateDeletedSessionIds,
    rememberCleanSlateDeletedSessionId
} from './cleanSlateChatDeletionStore.js';
import type { CleanSlateCommandRuleEffect } from '@cleanslate/sdk/agent/cleanSlateCommandPermissions.js';
import type { ICleanSlateCommandRuleSource } from '../renderers/cleanSlateEditModeSelectorRenderer.js';
import type { ICleanSlateCommandApprovalRequest } from '../../core/cleanSlateCommandApprovalService.js';
import { ICleanSlateCommandApprovalService } from '../../core/cleanSlateCommandApprovalService.js';
import {
    CLEANSLATE_BROWSER_CHAT_WORKSPACE_ID,
    CleanSlateSessionState,
    deriveCleanSlateTranscriptFromHistory,
    ICleanSlateSessionSnapshot,
    ICleanSlateTranscriptMessage,
    isCleanSlateBrowserChatSession,
    isCleanSlateSessionState,
    normalizeCleanSlateSessionExecutionState
} from '../types/cleanSlateChatSessionTypes.js';
import { CleanSlateThreadService } from '@cleanslate/sdk/services/cleanSlateThreadService.js';
import { CleanSlateTaskLifecycleStatus } from '@cleanslate/sdk/services/cleanSlateTaskState.js';
import { CleanSlateTaskSessionService, ICleanSlateRunSummary } from '@cleanslate/sdk/services/cleanSlateTaskSessionService.js';
import type { CleanSlateToolSurface } from '@cleanslate/sdk/services/cleanSlateTools.js';
import type { ICleanSlateChildAgentEvent, ICleanSlateChildAgentSnapshot } from '@cleanslate/sdk/services/cleanSlateAgentCoordinator.js';
import { AsyncQueue, type CleanSlateStreamPart } from '@cleanslate/sdk/agent/cleanSlateAgentTypes.js';
import { CleanSlateMessageQueue, composeCleanSlateQueuedText, type ICleanSlateMessageQueueState, type ICleanSlateQueuedMessage, type ICleanSlateQueuedMessageContent } from './cleanSlateMessageQueue.js';
import { CleanSlateChatSessionRunState, CleanSlateSessionAlreadyRunningError, type CleanSlateSessionRunStatus } from './cleanSlateChatSessionRunState.js';
import { CleanSlateChatSessionSnapshotCodec } from './cleanSlateChatSessionSnapshotCodec.js';
import { CLEANSLATE_HOSTED_AGENT_OWNER, type CleanSlateRunOutcome } from '@cleanslate/sdk/protocol/cleanSlateAI.js';
import { ICleanSlateBrowserAutomationService } from '../../core/cleanSlateBrowserAutomationService.js';
import { CLEANSLATE_BROWSER_CHAT_INSTRUCTION } from '../../core/cleanSlateBrowserPageContext.js';
import { IExternalAgentConfig, IExternalAgentEvent, IExternalAgentStartRequest } from '../../../../../services/cleanSlate/common/externalAgents/externalAgentTypes.js';
import { externalAgentDisplayText } from '@cleanslate/sdk/externalAgents/externalAgentPresentation.js';
import { createExternalAgentHandoffPrompt, createExternalAgentHostPrompt } from '@cleanslate/sdk/externalAgents/handoff.js';
import { CleanSlateDiffService } from '@cleanslate/sdk/services/cleanSlateDiffService.js';
import { CleanSlateFilesModifiedService, type ICleanSlateFileChange } from '@cleanslate/sdk/agent/cleanSlateFilesModifiedService.js';

const CLEANSLATE_BROWSER_CHATS_STORAGE_KEY = 'cleanSlate.browserChat.conversations.v1';

interface ICleanSlateBrowserConversation {
	snapshot: ICleanSlateSessionSnapshot;
	draft: string;
	images: string[];
}

const CLEANSLATE_ACTIVE_SESSION_STORAGE_KEY = 'cleanSlate.chat.activeSession';
const CLEANSLATE_ACTIVE_SESSION_SAVE_DEBOUNCE_MS = 250;
const CLEANSLATE_STREAMING_TRANSCRIPT_SAVE_INTERVAL_MS = 250;

export interface ICleanSlateSessionWorkspaceMetadata {
    readonly workspaceId?: string;
    readonly projectRoot?: string;
    readonly workDir?: string;
    readonly workspaceName?: string;
}

/**
 * A child-agent conversation update projected onto the task's existing side-chat
 * surface. It never enters task history or the parent model's conversation.
 */
export interface ICleanSlateChildAgentSurfaceEvent {
    readonly parentSessionId: string;
    readonly sideChatSessionId?: string;
    readonly event: ICleanSlateChildAgentEvent;
}

interface ICleanSlateChildAgentPresentation {
	readonly parent: ICleanSlateLiveSession;
	readonly sideChat: ICleanSlateLiveSession;
	readonly queue: AsyncQueue<CleanSlateStreamPart>;
	readonly runId: string;
}

interface ICleanSlateLiveSession {
    readonly id: string;
    readonly parentSessionId?: string;
    readonly createdAt: number;
    readonly workspaceId: string;
    readonly projectRoot?: string;
    readonly workDir?: string;
    readonly workspaceName?: string;
    readonly threadService: CleanSlateThreadService;
    readonly taskSessionService: CleanSlateTaskSessionService;
    readonly controller: CleanSlateChatController;
    readonly agent: CleanSlateAgent;
    readonly instantiationStore: DisposableStore;
    readonly threadHistoryListener: IDisposable;
    readonly controllerStateListener: IDisposable;
    title?: string;
    planMode: boolean;
    reasoningLevel: CleanSlateReasoningLevel;
    agentDefinition?: AgentDefinition;
    transcriptHistory: ICleanSlateTranscriptMessage[];
    status: CleanSlateSessionState;
    /** This surface is displaying a run owned by another provider. */
    liveOwnerId?: string;
    transportStatus?: NonNullable<ICleanSlateThreadSessionUpdate['live']>['transportStatus'];
	runtime: 'native' | 'external';
	sideChatKind?: 'task' | 'browser';
	externalAgent?: IExternalAgentConfig;
	externalAgentSessionId?: string;
}

export class CleanSlateChatSessionProvider extends Disposable {
	private readonly externalHostCalls = new Map<string, AbortController>();
	private readonly externalQuestions = new Map<string, { question: NonNullable<ReturnType<typeof normalizePlanningQuestion>>; resolve: (answer: string) => void; cancel: () => void }>();
	cancelExternalQuestion(): void { this.externalQuestions.get(this.activeSessionId)?.cancel(); }

	getPendingExternalQuestion() { return this.externalQuestions.get(this.activeSessionId)?.question; }
	answerExternalQuestion(answer: string, beforeResume?: () => void): boolean {
		const pending = this.externalQuestions.get(this.activeSessionId);
		if (!pending || !answer.trim()) { return false; }
		beforeResume?.();
		const run = this.externalRuns.get(this.activeSessionId);
		if (run) {
			run.resumeAfterQuestion = true;
		}
		this.externalQuestions.delete(this.activeSessionId);
		pending.resolve(answer);
		this._onDidChangeState.fire();
		return true;
	}
	private readonly externalHostToolNames = new Set([
		'cleanslate_context', 'execute_command', 'start_background_command', 'read_background_command', 'stop_background_command',
		'web_search', 'web_fetch', 'mcp_call_tool',
		'submit_artifact', 'ask_question', 'spawn_worker', 'wait_worker', 'list_workers', 'cancel_worker',
		'get_open_files', 'read_lints', 'read_symbols', 'get_definitions', 'find_references',
		'read_file', 'read_file_range', 'list_dir', 'find_by_name', 'grep_search', 'search_workspace', 'search_codebase', 'semantic_search',
		'list_skills', 'mcp_list_tools',
		'browser_open', 'browser_get_url', 'browser_snapshot', 'browser_screenshot', 'browser_diagnostics',
		'browser_tabs', 'browser_new_tab', 'browser_select_tab', 'browser_close_tab', 'browser_wait',
		'browser_click', 'browser_hover', 'browser_fill', 'browser_check', 'browser_select', 'browser_type', 'browser_key', 'browser_scroll'
	]);
    private readonly providerId = generateUuid();
    private readonly snapshotCodec = new CleanSlateChatSessionSnapshotCodec();
    private readonly sessions = new Map<string, ICleanSlateLiveSession>();
	/** Auxiliary conversations belong to a task surface, never to task history. */
	private readonly sideChats = new Map<string, ICleanSlateLiveSession>();
	private readonly browserChats = new Map<string, ICleanSlateLiveSession>();
	private readonly browserConversations = new Map<string, ICleanSlateBrowserConversation>();
	private activeBrowserChatId: string | undefined;
	private readonly sideChatRenderers = new Map<string, IResponseRenderer>();
	private readonly childAgentPresentations = new Map<string, ICleanSlateChildAgentPresentation>();
	private readonly hostedChildSequences = new Map<string, number>();
	private readonly hostedChildren = new Map<string, ICleanSlateChildAgentSnapshot>();
    private activeSessionId!: string;
    private activeSessionRevision = 0;
    private persistenceQueue: Promise<void> = Promise.resolve();
    private liveSyncQueue: Promise<void> = Promise.resolve();
    private pendingActiveSessionSave: ICleanSlateSessionSnapshot | undefined;
    private readonly pendingLiveSyncSessions = new Map<string, ICleanSlateLiveSession>();
    private readonly deletedSessionIds = new Set<string>();
    private readonly deletedProjectCutoffs: Map<string, number>;
    private readonly deletedBefore: number;
    private activeSessionSaveScheduled = false;
    private liveSyncScheduled = false;
    private applyingPublishedSession = false;
    private externalActiveSessionRefreshPending = false;
    private disposeAfterRuns = false;
    private readonly pendingHostedSubmissions = new Map<string, Promise<void>>();
	private readonly externalFilesModifiedService = new CleanSlateFilesModifiedService();
	private readonly externalRuns = new Map<string, { renderer: IResponseRenderer; target?: HTMLElement; text: string; timeline: InteractionBlock[]; fileChanges: Map<string, ICleanSlateFileChange>; resumeAfterQuestion?: boolean; resolve: (status: 'completed' | 'cancelled') => void; reject: (error: Error) => void }>();
    private readonly publishedRunningSessions = new Map<string, boolean>();
    private readonly hostedApprovals = new Map<string, string>();
    private readonly hostedUpdateVersions = new Map<string, number>();
    private readonly messageQueue = new CleanSlateMessageQueue();
    private readonly queueRenderers = new Map<string, IResponseRenderer>();
    /** The last hosted run whose end was handled, so a repeated snapshot never sends twice. */
    private readonly settledHostedRuns = new Map<string, string>();
    private readonly runState = this._register(new CleanSlateChatSessionRunState());
    private readonly readyPromise: Promise<void>;
	private readonly _onDidChangeState = new Emitter<void>();
	readonly onDidChangeState: Event<void> = this._onDidChangeState.event;
	private readonly _onDidChangeChildAgent = new Emitter<ICleanSlateChildAgentSurfaceEvent>();
	readonly onDidChangeChildAgent: Event<ICleanSlateChildAgentSurfaceEvent> = this._onDidChangeChildAgent.event;
    readonly onDidPendingEditsChange: Event<void>;

    constructor(
        private readonly instantiationService: IInstantiationService,
        private readonly codeEditorService: ICodeEditorService,
        private readonly editCodeService: ICleanSlateEditCodeService,
        private readonly notificationService: INotificationService,
        private readonly storageService: IStorageService,
        private readonly workspaceContextService: IWorkspaceContextService,
        private readonly cleanSlateContextService: ICleanSlateContextService,
        private readonly cleanSlateMainService: ICleanSlateMainService,
        @ICleanSlateCommandApprovalService private readonly commandApprovalService: ICleanSlateCommandApprovalService,
        private readonly onDidUpdateInactiveSession?: (session: ICleanSlateSessionSnapshot) => void,
        private readonly surface: CleanSlateToolSurface = 'ide'
    ) {
        super();
        this._register(this._onDidChangeState);
        this._register(this._onDidChangeChildAgent);
        this.onDidPendingEditsChange = this.editCodeService.onDidPendingEditsChange;
        this._register(this.commandApprovalService.onDidChangeApprovalRequests(() => {
            this._onDidChangeState.fire();
        }));
        this._register(this.runState.onDidChangeStatus(state => {
            this._onDidChangeState.fire();
            if (state.status !== 'running') {
                // Let the run's own promise chain finish before starting the next one.
                setTimeout(() => this.settleOwnedRun(state.sessionId), 0);
            }
        }));
        this._register(this.cleanSlateMainService.onDidPublishThreadSession(update => this.applyPublishedThreadSession(update)));
		this._register(this.cleanSlateMainService.onDidEmitExternalAgentEvent(event => this.handleExternalAgentEvent(event)));
        for (const sessionId of loadCleanSlateDeletedSessionIds(this.storageService)) {
            this.deletedSessionIds.add(sessionId);
        }
        this.deletedProjectCutoffs = loadCleanSlateDeletedProjectCutoffs(this.storageService);
        this.deletedBefore = loadCleanSlateDeletedBefore(this.storageService);
        const activeSession = this.surface === 'agentManager' ? undefined : this.loadActiveSessionSnapshot();
        if (activeSession) {
            const restored = this.createLiveSessionFromSnapshot(activeSession);
            this.registerSession(restored);
            this.activeSessionId = restored.id;
        } else {
            const fresh = this.createLiveSession();
            this.registerSession(fresh);
            this.activeSessionId = fresh.id;
        }
        if (this.surface === 'agentManager') { this.loadBrowserConversations(); }
        this._register(toDisposable(() => {
            this.persistBrowserConversations();
            for (const session of this.browserChats.values()) { this.disposeBrowserChatSession(session); }
            this.browserChats.clear();
        }));
        this._register(this.storageService.onWillSaveState(() => this.persistBrowserConversations()));
        this.readyPromise = this.surface === 'agentManager'
            ? Promise.resolve()
            : this.initializePersistentActiveSession(activeSession);
        void this.readyPromise.then(() => this.requestLiveSessionSync()).catch(error => {
            console.warn('[CleanSlate] Failed to request live session state:', error);
        });
    }

    whenReady(): Promise<void> {
        return this.readyPromise;
    }

    override dispose(): void {
		for (const call of this.externalHostCalls.values()) { call.abort(); }
        this.hostedApprovals.clear();
        // An editor/auxiliary view can close during IDE handoff. Keep execution
        // ownership and the live-control subscription until its runs settle.
        if (this.hasOwnedRunningSessions()) {
            this.disposeAfterRuns = true;
            return;
        }
        super.dispose();
    }

    getActiveSessionId(): string {
        return this.activeSessionId;
    }

    getHostedTransportStatus(): ICleanSlateLiveSession['transportStatus'] | null {
        return this.activeSession.liveOwnerId === CLEANSLATE_HOSTED_AGENT_OWNER ? this.activeSession.transportStatus : null;
    }

    hasOwnedRunningSessions(): boolean {
        return [...this.sessions.values(), ...this.sideChats.values(), ...this.browserChats.values()].some(session => this.runState.isRunning(session.id));
    }

    private requestLiveSessionSync(): Promise<void> {
        return this.cleanSlateMainService.publishThreadSession({
            originId: this.providerId,
            session: this.toPersistedSession(this.buildCurrentSessionSummary()),
            request: 'sync',
            surface: this.surface === 'agentManager' ? 'agentManager' : 'ide'
        });
    }

    async publishActiveSessionForIdeHandoff(): Promise<void> {
        await this.whenHostedRunsAccepted();
        const session = this.activeSession;
        const snapshot = this.buildSessionSnapshot(session);
        const persisted = this.toPersistedSession(snapshot);
        await this.cleanSlateMainService.saveActiveThreadSession(this.getSnapshotWorkspaceId(snapshot), persisted);
        await this.cleanSlateMainService.publishThreadSession({
            originId: 'agentManager:handoff',
            session: persisted,
            makeActive: true,
            live: { ownerId: session.liveOwnerId ?? this.providerId, isRunning: this.isLiveSessionRunning(session) }
        });
    }

    async whenHostedRunsAccepted(): Promise<void> {
        // A rejected submission has no renderer-owned work to protect and must
        // not prevent the user from opening the IDE.
        await Promise.allSettled(this.pendingHostedSubmissions.values());
    }

    consumeExternalActiveSessionRefresh(): boolean {
        const shouldRefresh = this.externalActiveSessionRefreshPending;
        this.externalActiveSessionRefreshPending = false;
        return shouldRefresh;
    }

    getHistory(): { role: string; content: string }[] {
        return this.activeSession.controller.getHistory();
    }

    getRawHistoryReference(): { role: string; content: string; isInternalState?: boolean; renderPayload?: string; images?: string[] }[] {
        return this.activeSession.threadService.getRawHistoryReference();
    }

    getTranscriptHistory(): ICleanSlateTranscriptMessage[] {
        return this.snapshotCodec.cloneTranscript(this.getEffectiveTranscriptHistory(this.activeSession));
    }

    recordTranscriptMessage(message: Omit<ICleanSlateTranscriptMessage, 'id'> & { id?: string }): string | undefined {
        return this.recordTranscriptMessageForSession(this.activeSession, message);
    }

    private recordTranscriptMessageForSession(session: ICleanSlateLiveSession, message: Omit<ICleanSlateTranscriptMessage, 'id'> & { id?: string }): string | undefined {
        const role = typeof message.role === 'string' ? message.role : '';
        const content = typeof message.content === 'string' ? message.content : '';
        const renderPayload = typeof message.renderPayload === 'string' ? message.renderPayload : undefined;
        const hasImages = Array.isArray(message.images) && message.images.length > 0;
        if (!role || (!content.trim() && !renderPayload?.trim() && !hasImages)) {
            return undefined;
        }

        const id = message.id || this.createTranscriptMessageId();
        session.transcriptHistory.push({
            id,
            role,
            content,
            isInternalState: message.isInternalState,
            renderPayload,
            images: hasImages
                ? message.images?.filter((image): image is string => typeof image === 'string')
                : undefined
        });
        this.notifySessionChanged(session);
        return id;
    }

    updateTranscriptMessage(
        id: string | undefined,
        update: Partial<Omit<ICleanSlateTranscriptMessage, 'id' | 'role'>>
    ): void {
        this.updateTranscriptMessageForSession(this.activeSession, id, update);
    }

    private updateTranscriptMessageForSession(
        session: ICleanSlateLiveSession,
        id: string | undefined,
        update: Partial<Omit<ICleanSlateTranscriptMessage, 'id' | 'role'>>,
        emitStateChange = true
    ): void {
        if (!id) {
            return;
        }

        const index = session.transcriptHistory.findIndex(message => message.id === id);
        if (index === -1) {
            return;
        }

        const existing = session.transcriptHistory[index];
        const next = {
            ...existing,
            content: typeof update.content === 'string' ? update.content : existing.content,
            isInternalState: update.isInternalState ?? existing.isInternalState,
            renderPayload: typeof update.renderPayload === 'string' ? update.renderPayload : existing.renderPayload,
            images: Array.isArray(update.images)
                ? update.images.filter((image): image is string => typeof image === 'string')
                : existing.images
        };
        if (next.content === existing.content
            && next.isInternalState === existing.isInternalState
            && next.renderPayload === existing.renderPayload
            && this.snapshotCodec.areStringArraysEqual(next.images, existing.images)
        ) {
            return;
        }

        session.transcriptHistory[index] = next;
        if (emitStateChange) {
            this.notifySessionChanged(session);
        } else {
            this.persistTranscriptContent(session);
        }
    }

    getPhase(): string {
        return this.activeSession.taskSessionService.getPhase();
    }

    getRunSummary(): ICleanSlateRunSummary {
        return this.activeSession.taskSessionService.getRunSummary();
    }

    getCurrentWorkItem(): string | undefined {
        return this.activeSession.taskSessionService.getCurrentWorkItem();
    }

    getLastAssistantTurn(): string | undefined {
        return this.activeSession.taskSessionService.getLastAssistantTurn();
    }

    getCurrentPlanMode(): boolean {
        return this.activeSession.planMode;
    }

    getCurrentReasoningLevel(): CleanSlateReasoningLevel {
        return this.activeSession.reasoningLevel;
    }

    setExecutionState(planMode: boolean, reasoningLevel: CleanSlateReasoningLevel): void {
        this.activeSession.planMode = planMode;
        this.activeSession.reasoningLevel = reasoningLevel;
    }

    getCurrentAgent(): AgentDefinition | undefined {
        return this.activeSession.agentDefinition;
    }

	private readonly externalContextUsage = new Map<string, { usedTokens: number; maxTokens: number }>();

	getExternalContextUsage(sessionId = this.activeSessionId): { usedTokens: number; maxTokens: number } | null | undefined {
		const session = this.sessions.get(sessionId) ?? this.getAuxiliaryChat(sessionId);
		if (session?.runtime !== 'external') { return undefined; }
		const cached = this.externalContextUsage.get(sessionId);
		if (cached) { return cached; }
		try {
			const saved = JSON.parse(this.storageService.get(`cleanSlate.acp.context.${sessionId}`, StorageScope.PROFILE, 'null'));
			if (saved && saved.remoteSessionId === session.externalAgentSessionId
				&& saved.agentId === session.externalAgent?.agentId
				&& Number.isFinite(saved.usedTokens) && saved.usedTokens >= 0
				&& Number.isFinite(saved.maxTokens) && saved.maxTokens > 0) {
				return { usedTokens: saved.usedTokens, maxTokens: saved.maxTokens };
			}
		} catch { /* Invalid cached usage is replaced by the next agent update. */ }
		return null;
	}

    getIsGenerating(): boolean {
        return this.isLiveSessionRunning(this.activeSession);
    }

    isSessionRunning(sessionId: string | undefined): boolean {
        if (!sessionId) {
            return false;
        }
        const session = this.sessions.get(sessionId) ?? this.getAuxiliaryChat(sessionId);
        return session ? this.runState.isRunning(sessionId) || session.controller.getIsGenerating() === true
            : this.publishedRunningSessions.get(sessionId) === true;
    }

    getMessageQueue(sessionId: string = this.activeSessionId): ICleanSlateMessageQueueState {
        const session = this.findSession(sessionId);
        return {
            sessionId,
            messages: this.messageQueue.getMessages(sessionId),
            paused: this.messageQueue.isPaused(sessionId),
            editingId: this.messageQueue.getEditingId(sessionId),
            canSendNow: !!session && (!this.isLiveSessionRunning(session) || this.canSteer(session))
        };
    }

    /** Keeps a message until the current run finishes. */
    queueMessage(content: ICleanSlateQueuedMessageContent, renderer: IResponseRenderer, sessionId: string = this.activeSessionId): void {
        const session = this.findSession(sessionId);
        if (!session) {
            return;
        }
        this.queueRenderers.set(sessionId, renderer);
        this.messageQueue.add(sessionId, content);
        this._onDidChangeState.fire();
        // The run can end between the caller's check and this call.
        this.flushMessageQueue(session);
    }

    /** Hands a queued message to the running agent, or starts a run with it when idle. */
    async sendQueuedMessageNow(sessionId: string, id: string): Promise<void> {
        const session = this.findSession(sessionId);
        const message = this.messageQueue.find(sessionId, id);
        if (!session || !message || message.sending) {
            return;
        }
        if (!this.isLiveSessionRunning(session)) {
            this.deliverQueuedMessage(session, message);
            return;
        }
        if (!this.canSteer(session)) {
            return;
        }
        this.messageQueue.markSending(sessionId, id);
        this._onDidChangeState.fire();
        try {
            await this.pendingHostedSubmissions.get(sessionId);
            const current = this.messageQueue.find(sessionId, id);
            if (!current?.sending || !this.isLiveSessionRunning(session)) {
                return;
            }
            const presentation = current.present?.(current.text);
            await this.cleanSlateMainService.publishThreadSession({
                originId: this.providerId, session: this.toPersistedSession(this.buildSessionSnapshot(session)), request: 'steer',
                steeringMessage: {
                    id, text: composeCleanSlateQueuedText(current), displayText: presentation?.content ?? current.text,
                    renderPayload: presentation?.renderPayload, images: current.images
                }
            });
        } catch (error) {
            console.warn('[CleanSlate] Failed to send a message to the running agent:', error);
            this.messageQueue.markWaiting(sessionId, id);
            this._onDidChangeState.fire();
        }
    }

    removeQueuedMessage(sessionId: string, id: string): void {
        this.takeBackSteering(sessionId, id);
        this.messageQueue.remove(sessionId, id);
        this.continueMessageQueue(sessionId);
    }

    /** The message is not sent while it is being edited. `openText` saves the edit that was open before. */
    editQueuedMessage(sessionId: string, id: string, openText?: string): void {
        this.takeBackSteering(sessionId, id);
        this.saveQueuedMessageEdit(sessionId, openText);
        this.messageQueue.setEditing(sessionId, id);
        this.continueMessageQueue(sessionId);
    }

    finishQueuedMessageEdit(sessionId: string, text?: string): void {
        this.saveQueuedMessageEdit(sessionId, text);
        this.messageQueue.setEditing(sessionId, undefined);
        this.continueMessageQueue(sessionId);
    }

    private saveQueuedMessageEdit(sessionId: string, text: string | undefined): void {
        const id = this.messageQueue.getEditingId(sessionId);
        const message = id ? this.messageQueue.find(sessionId, id) : undefined;
        if (message && text !== undefined) {
            if (text.trim() || message.context || message.images?.length) {
                this.messageQueue.setText(sessionId, message.id, text.trim());
            } else {
                this.messageQueue.remove(sessionId, message.id);
            }
        }
    }

    private findSession(sessionId: string): ICleanSlateLiveSession | undefined {
        return this.sessions.get(sessionId) ?? this.getAuxiliaryChat(sessionId);
    }

    private canSteer(session: ICleanSlateLiveSession): boolean {
        return session.runtime === 'native' && session.liveOwnerId === CLEANSLATE_HOSTED_AGENT_OWNER;
    }

    private takeBackSteering(sessionId: string, id: string): void {
        const session = this.findSession(sessionId);
        if (!session || !this.messageQueue.find(sessionId, id)?.sending) {
            return;
        }
        this.messageQueue.markWaiting(sessionId, id);
        void this.cleanSlateMainService.publishThreadSession({
            originId: this.providerId, session: this.toPersistedSession(this.buildSessionSnapshot(session)),
            request: 'cancelSteer', steeringMessageId: id
        }).catch(error => console.warn('[CleanSlate] Failed to take back a queued message:', error));
    }

    private continueMessageQueue(sessionId: string): void {
        this._onDidChangeState.fire();
        const session = this.findSession(sessionId);
        if (session) {
            this.flushMessageQueue(session);
        }
    }

    private forgetMessageQueue(sessionId: string): void {
        this.messageQueue.clear(sessionId);
        this.queueRenderers.delete(sessionId);
        this.settledHostedRuns.delete(sessionId);
    }

    private getOwnedRunOutcome(session: ICleanSlateLiveSession): CleanSlateRunOutcome | undefined {
        const status = this.runState.get(session.id)?.status;
        if (status === undefined || status === 'idle' || status === 'running') {
            return undefined;
        }
        if (status !== 'completed') {
            return status === 'failed' ? 'failed' : 'cancelled';
        }
        if (session.runtime === 'native') {
            // The controller shows errors in the chat instead of rejecting.
            const taskStatus = session.taskSessionService.getStatus();
            if (taskStatus === CleanSlateTaskLifecycleStatus.FAILED || taskStatus === CleanSlateTaskLifecycleStatus.INTERRUPTED) {
                return 'failed';
            }
            if (session.taskSessionService.isAwaitingApproval() || session.agent.getRuntimeSnapshot()?.pendingInteraction) {
                return 'needs_input';
            }
        }
        return 'completed';
    }

    private settleOwnedRun(sessionId: string): void {
        const session = this.findSession(sessionId);
        if (session) {
            this.settleMessageQueue(session, this.getOwnedRunOutcome(session));
        }
    }

    /** Follows a run that another process or window executes. */
    private syncMessageQueue(session: ICleanSlateLiveSession, live: ICleanSlateThreadSessionUpdate['live'], wasRunning: boolean): void {
        const waiting = this.messageQueue.getMessages(session.id);
        if (waiting.length > 0) {
            // The agent read these: the run's transcript has them now.
            const recorded = new Set(session.transcriptHistory.map(message => message.id));
            waiting.filter(message => recorded.has(message.id)).forEach(message => this.messageQueue.remove(session.id, message.id));
        }
        if (!live || live.isRunning) {
            return;
        }
        if (live.runId ? this.settledHostedRuns.get(session.id) === live.runId : !wasRunning) {
            return;
        }
        if (live.runId) {
            this.settledHostedRuns.set(session.id, live.runId);
        }
        setTimeout(() => this.settleMessageQueue(session, live.outcome), 0);
    }

    private settleMessageQueue(session: ICleanSlateLiveSession, outcome: CleanSlateRunOutcome | undefined): void {
        if (this._store.isDisposed || this.isLiveSessionRunning(session) || this.messageQueue.getMessages(session.id).length === 0) {
            return;
        }
        for (const message of this.messageQueue.getMessages(session.id)) {
            this.messageQueue.markWaiting(session.id, message.id);
        }
        if (outcome !== 'completed') {
            this.messageQueue.setPaused(session.id, true);
        }
        this.continueMessageQueue(session.id);
    }

    private flushMessageQueue(session: ICleanSlateLiveSession): void {
        const pending = this.pendingHostedSubmissions.get(session.id);
        if (pending) {
            const retry = () => this.flushMessageQueue(session);
            pending.then(retry, retry);
            return;
        }
        if (this._store.isDisposed || this.findSession(session.id) !== session || this.isLiveSessionRunning(session) || this.messageQueue.isPaused(session.id)) {
            return;
        }
        const next = this.messageQueue.peek(session.id);
        if (next) {
            this.deliverQueuedMessage(session, next);
        }
    }

    private deliverQueuedMessage(session: ICleanSlateLiveSession, message: ICleanSlateQueuedMessage): void {
        this.messageQueue.remove(session.id, message.id);
        const text = composeCleanSlateQueuedText(message);
        const images = [...message.images ?? []];
        const isSideChat = this.getAuxiliaryChat(session.id) === session;
        const turnsBefore = session.threadService.getRawHistoryReference().length;
        if (!isSideChat) {
            const presentation = message.present?.(message.text);
            // The view redraws from the transcript, which now ends with this message.
            this.externalActiveSessionRefreshPending ||= this.isActiveSession(session);
            this.recordTranscriptMessageForSession(session, {
                id: message.id, role: 'user', content: presentation?.content ?? message.text, renderPayload: presentation?.renderPayload, images
            });
        }
        const renderer = isSideChat ? this.createLiveSideChatRenderer(session.id) : this.queueRenderers.get(session.id) ?? this.createLiveSideChatRenderer(session.id);
        this.sendSessionMessage(session, text, renderer, undefined, images, isSideChat, isSideChat).catch(error => {
            console.warn('[CleanSlate] Failed to send a queued message:', error);
            if (session.threadService.getRawHistoryReference().length !== turnsBefore) {
                return;
            }
            // The run never started, so the message goes back to the queue.
            session.transcriptHistory = session.transcriptHistory.filter(entry => entry.id !== message.id);
            this.messageQueue.restore(session.id, message);
            this.externalActiveSessionRefreshPending ||= this.isActiveSession(session);
            this.notifySessionChanged(session);
            this.notificationService.error(`Could not send the queued message: ${error instanceof Error ? error.message : String(error)}`);
        });
    }

    canApprovePlan(): boolean {
        return this.activeSession.controller.canApprovePlan();
    }

    getCurrentTitle(): string {
        return this.ensureSessionTitle(this.activeSession);
    }

    hasCurrentSessionContent(): boolean {
        const session = this.activeSession;
        return this.hasVisibleSessionContent({
            history: session.threadService.getRawHistoryReference(),
            transcript: session.transcriptHistory
        });
    }

    getPendingEditsInfo(): { uri: URI; added: number; deleted: number }[] {
        return this.activeSession.controller.getPendingEditsInfo();
    }

    getPendingEditsDiffs(): { uri: URI; added: number; deleted: number; diff: string; beforeContent: string; afterContent: string }[] {
        return this.activeSession.controller.getPendingEditsDiffs();
    }

    startNewChat(
        planMode = false,
        reasoningLevel: CleanSlateReasoningLevel = this.getCurrentReasoningLevel(),
        workspaceMetadata: ICleanSlateSessionWorkspaceMetadata = {},
		externalAgent?: IExternalAgentConfig
    ): void {
        const session = this.createLiveSession(undefined, planMode, reasoningLevel, workspaceMetadata, externalAgent);
        this.registerSession(session);
        this.activeSessionId = session.id;
        this.activeSessionRevision++;
        this.clearActiveSessionSnapshot();
        this._onDidChangeState.fire();
    }

	private getAuxiliaryChat(id: string): ICleanSlateLiveSession | undefined {
		return this.browserChats.get(id) ?? this.sideChats.get(id);
	}

	getBrowserChatId(): string {
		if (!this.activeBrowserChatId || !this.browserConversations.has(this.activeBrowserChatId)) { return this.newBrowserChat(); }
		this.materializeBrowserChat(this.activeBrowserChatId);
		return this.activeBrowserChatId;
	}

	newBrowserChat(): string {
		const active = this.activeBrowserChatId ? this.browserConversations.get(this.activeBrowserChatId) : undefined;
		if (active && !this.hasBrowserConversationContent(active) && !active.snapshot.externalAgent) {
			return this.activeBrowserChatId!;
		}
		const session = this.createLiveSession(undefined, false, 'low', {
			workspaceId: CLEANSLATE_BROWSER_CHAT_WORKSPACE_ID, projectRoot: '', workDir: '', workspaceName: '', title: 'Browser chat'
		}, undefined, true);
		session.sideChatKind = 'browser';
		this.browserChats.set(session.id, session);
		this.browserConversations.set(session.id, { snapshot: this.buildSessionSnapshot(session), draft: '', images: [] });
		this.activeBrowserChatId = session.id;
		this.persistBrowserConversations();
		return session.id;
	}

	selectBrowserChat(id: string): void {
		if (!this.browserConversations.has(id)) { return; }
		this.activeBrowserChatId = id;
		this.materializeBrowserChat(id);
		this.persistBrowserConversations();
	}

	listBrowserChats(): { id: string; title: string }[] {
		return [...this.browserConversations].map(([id, value]) => ({ id, title: value.snapshot.title }));
	}

	getBrowserChatSnapshots(): ICleanSlateSessionSnapshot[] {
		return [...this.browserConversations].filter(([, value]) => this.hasBrowserConversationContent(value)).map(([id, value]) => {
			const session = this.browserChats.get(id);
			return session ? this.buildSessionSnapshot(session) : value.snapshot;
		});
	}

	getBrowserChatTitle(id: string): string {
		return this.browserChats.get(id)?.title ?? this.browserConversations.get(id)?.snapshot.title ?? 'Browser chat';
	}

	private hasBrowserConversationContent(value: ICleanSlateBrowserConversation): boolean {
		return !!value.draft.trim() || value.images.length > 0
			|| value.snapshot.history.some(message => message.role === 'user' && !message.isInternalState)
			|| (value.snapshot.transcript ?? []).some(message => message.role === 'user' && !message.isInternalState);
	}

	getBrowserChatDraft(id: string): { draft: string; images: string[] } {
		const value = this.browserConversations.get(id);
		return { draft: value?.draft ?? '', images: [...value?.images ?? []] };
	}

	setBrowserChatDraft(id: string, draft: string, images: string[]): void {
		const value = this.browserConversations.get(id);
		if (!value) { return; }
		Object.assign(value, { draft, images: [...images] });
		this.persistBrowserConversations();
	}

	deleteBrowserChat(id: string): void {
		const session = this.browserChats.get(id);
		if (session) {
			this.abortSideChat(id, this.createLiveSideChatRenderer(id));
			this.disposeBrowserChatSession(session);
		}
		this.browserChats.delete(id);
		this.forgetMessageQueue(id);
		this.browserConversations.delete(id);
		this.sideChatRenderers.delete(id);
		void this.cleanSlateMainService.closeExternalAgentSession(id).catch(() => undefined);
		if (this.activeBrowserChatId === id) { this.activeBrowserChatId = [...this.browserConversations.keys()].at(-1); }
		this.persistBrowserConversations();
	}

	private disposeBrowserChatSession(session: ICleanSlateLiveSession): void {
		session.agent.releaseAttachedBrowserPageContext();
		session.threadHistoryListener.dispose();
		session.controllerStateListener.dispose();
		session.controller.dispose();
		session.instantiationStore.dispose();
	}

	private materializeBrowserChat(id: string): void {
		if (this.browserChats.has(id)) { return; }
		const snapshot = this.browserConversations.get(id)!.snapshot;
		const session = this.createLiveSession(id, false, snapshot.reasoningLevel, {
			workspaceId: CLEANSLATE_BROWSER_CHAT_WORKSPACE_ID, projectRoot: '', workDir: '', workspaceName: '', title: snapshot.title, createdAt: snapshot.createdAt
		}, snapshot.externalAgent, true);
		session.sideChatKind = 'browser';
		// Restore only this browser conversation. Never use project snapshot fallbacks.
		session.externalAgentSessionId = snapshot.externalAgentSessionId;
		session.threadService.setHistory(this.snapshotCodec.cloneHistory(snapshot.history));
		session.transcriptHistory = this.snapshotCodec.cloneTranscript(snapshot.transcript ?? []);
		session.agent.restoreRuntimeSnapshot(this.snapshotCodec.cloneObject(snapshot.agentRuntimeState));
		this.browserChats.set(id, session);
	}

	private loadBrowserConversations(): void {
		try {
			const saved = JSON.parse(this.storageService.get(CLEANSLATE_BROWSER_CHATS_STORAGE_KEY, StorageScope.PROFILE, '{}'));
			for (const value of saved.conversations ?? []) {
				if (typeof value?.snapshot?.id !== 'string' || !Array.isArray(value.snapshot.history) || !Array.isArray(value.snapshot.transcript)) { continue; }
				this.browserConversations.set(value.snapshot.id, {
					snapshot: value.snapshot, draft: typeof value.draft === 'string' ? value.draft : '',
					images: Array.isArray(value.images) ? value.images.filter((image: unknown) => typeof image === 'string') : []
				});
			}
			this.activeBrowserChatId = saved.activeId;
		} catch (error) { console.warn('[CleanSlate] Failed to restore browser conversations:', error); }
	}

	private persistBrowserConversations(): void {
		if (this.surface !== 'agentManager') { return; }
		for (const [id, session] of this.browserChats) {
			const value = this.browserConversations.get(id);
			if (value) { value.snapshot = this.buildSessionSnapshot(session); }
		}
		this.storageService.store(CLEANSLATE_BROWSER_CHATS_STORAGE_KEY, JSON.stringify({
			activeId: this.activeBrowserChatId, conversations: [...this.browserConversations.values()].filter(value => this.hasBrowserConversationContent(value))
		}), StorageScope.PROFILE, StorageTarget.MACHINE);
	}

	/**
	 * Creates a conversation attached to the current task without replacing the
	 * main composer. The side chat receives a read-only context seed, then owns
	 * an independent runtime, transcript and cancellation boundary.
	 */
	createSideChat(title = 'Side chat', kind: 'task' | 'browser' = 'task'): string {
		if (kind === 'browser') { return this.getBrowserChatId(); }
		const parent = this.activeSession;
		const existing = Array.from(this.sideChats.values()).find(candidate => candidate.parentSessionId === parent.id && (candidate.sideChatKind ?? 'task') === kind);
		if (existing) {
			return existing.id;
		}
		return this.createSideChatForParent(parent, title, kind).id;
	}

	getSideChatExternalRequest(sessionId: string) {
		const session = this.getAuxiliaryChat(sessionId);
		if (!session?.externalAgent) { return undefined; }
		return session.sideChatKind === 'browser' ? this.getExternalSessionRequest(session)
			: { cleanSlateSessionId: session.id, config: session.externalAgent, cwd: session.workDir || session.projectRoot, externalSessionId: session.externalAgentSessionId };
	}

	private getExternalSessionRequest(session: ICleanSlateLiveSession): IExternalAgentStartRequest {
		const browserChat = session.sideChatKind === 'browser';
		return {
			cleanSlateSessionId: session.id, config: session.externalAgent!,
			// An empty cwd starts ACP in its own temporary directory, away from the project.
			cwd: browserChat ? undefined : session.workDir || session.projectRoot,
			externalSessionId: session.externalAgentSessionId,
			hostTools: {
				ownerId: this.providerId,
				tools: [{ name: 'cleanslate_context', description: browserChat ? 'Identify this browser conversation and its available browser tools.' : 'Identify the current CleanSlate chat, workspace, surface and available IDE tools.', inputSchema: { type: 'object', properties: {} } },
					...session.agent.getTools().filter(tool => this.externalHostToolNames.has(tool.name)).map(tool => ({
						name: tool.name, description: `Runs through the current CleanSlate ${browserChat ? 'browser' : 'IDE'} chat. ${tool.name === 'spawn_worker' ? 'Starts a CleanSlate-managed worker using the configured CleanSlate provider, not another instance of this external agent. ' : ''}${tool.description}`,
						inputSchema: new CleanSlateProviderSchemaNormalizer().normalizeJsonObjectSchema(tool.parametersSchema)
					}))]
			}
		};
	}

	private createSideChatForParent(parent: ICleanSlateLiveSession, title = 'Side chat', kind: 'task' | 'browser' = 'task'): ICleanSlateLiveSession {
		const side = this.createLiveSession(undefined, false, parent.reasoningLevel, {
			parentSessionId: parent.id,
			workspaceId: parent.workspaceId,
			projectRoot: parent.projectRoot,
			workDir: parent.workDir,
			workspaceName: parent.workspaceName,
			title
		}, parent.externalAgent ? { ...parent.externalAgent } : undefined);
		// Register in the auxiliary layer before seeding context because the thread
		// history listener fires synchronously. This keeps even the initial seed out
		// of persistence, publishing, archives and sidebar history.
		this.sideChats.set(side.id, side);
		side.sideChatKind = kind;
		side.agent.setBrowserChatMode(kind === 'browser');
		const context = parent.threadService.getActiveTaskHistory()
			.filter(message => !message.isInternalState && (message.role === 'user' || message.role === 'assistant'))
			.slice(-8)
			.map(message => `${message.role}: ${message.content}`)
			.join('\n\n');
		if (context && kind === 'task') {
			side.threadService.addMessage('system', [
				'This is a side conversation attached to another task.',
				'Use the following prior discussion only as context. Do not claim you performed the parent task.',
				context
			].join('\n\n'), true);
		}
		this.notifySessionChanged(side);
		return side;
	}

	attachSideChatRenderer(sessionId: string, renderer: IResponseRenderer): void {
		if (this.getAuxiliaryChat(sessionId)) {
			this.sideChatRenderers.set(sessionId, renderer);
		}
	}

	detachSideChatRenderer(sessionId: string): void {
		this.sideChatRenderers.delete(sessionId);
	}

	getSideChatTranscript(sessionId: string): ICleanSlateTranscriptMessage[] {
		const session = this.getAuxiliaryChat(sessionId);
		return session ? this.snapshotCodec.cloneTranscript(this.getEffectiveTranscriptHistory(session)) : [];
	}

	isSideChatGenerating(sessionId: string): boolean {
		if (this.isSessionRunning(sessionId)) {
			return true;
		}
		const sideChat = this.getAuxiliaryChat(sessionId);
		if (!sideChat) {
			return false;
		}
		const parent = sideChat.parentSessionId ? this.sessions.get(sideChat.parentSessionId) : undefined;
		return (parent?.agent.listChildAgents(parent.id) ?? [])
			.some(agent => agent.status === 'queued' || agent.status === 'running');
	}

	sendSideChatMessage(sessionId: string, text: string, renderer: IResponseRenderer, onGeneratingChange?: (isGenerating: boolean) => void, images?: string[]): Promise<void> {
		const session = this.getAuxiliaryChat(sessionId);
		if (!session) {
			return Promise.reject(new Error('Side chat is no longer available.'));
		}
		this.attachSideChatRenderer(sessionId, renderer);
		return this.sendSessionMessage(session, text, this.createLiveSideChatRenderer(sessionId), onGeneratingChange, images, true, true);
	}

	abortSideChat(sessionId: string, renderer: IResponseRenderer): void {
		const session = this.getAuxiliaryChat(sessionId);
		if (!session) {
			return;
		}
		this.messageQueue.setPaused(sessionId, true);
		if (session.runtime === 'external') {
			void this.cleanSlateMainService.cancelExternalAgentSession(session.id);
			return;
		}
		session.controller.abortGeneration(renderer);
		// Clear both sources of composer state synchronously. Child cancellation
		// below may still need a moment to terminate an OS process, but the Side
		// Chat must accept the user's next message immediately.
		this.runState.cancel(session.id, 'User cancelled the side chat.');
		session.controller.setExternalGeneratingState(false);
		const parent = session.parentSessionId ? this.sessions.get(session.parentSessionId) : undefined;
		for (const worker of parent?.agent.listChildAgents(parent.id) ?? []) {
			if (worker.status === 'queued' || worker.status === 'running') {
				parent?.agent.cancelChildAgent(worker.id);
			}
		}
		session.status = 'stopped';
		this.notifySessionChanged(session);
	}

	private createLiveSideChatRenderer(sessionId: string): IResponseRenderer {
		const getRenderer = () => this.sideChatRenderers.get(sessionId);
		return {
			addMessage: (text, role, images) => getRenderer()?.addMessage(text, role, images) ?? this.createDetachedMessageElement(role),
			addUserSelectionMessage: (display, images) => getRenderer()?.addUserSelectionMessage?.(display, images) ?? this.createDetachedMessageElement('user'),
			addSystemConfirmation: (title, message, icon) => getRenderer()?.addSystemConfirmation(title, message, icon) ?? document.createElement('div'),
			showTransportRetry: status => getRenderer()?.showTransportRetry(status),
			clearTransportRetry: () => getRenderer()?.clearTransportRetry(),
			addModelTerminated: (message, onContinue) => getRenderer()?.addModelTerminated(message, onContinue) ?? document.createElement('div'),
			renderJSONResponse: (data, isStreaming, target) => getRenderer()?.renderJSONResponse(data, isStreaming, target),
			scrollToBottom: () => getRenderer()?.scrollToBottom(),
			removeStreamingPlaceholders: () => getRenderer()?.removeStreamingPlaceholders(),
			findTranscriptMessageElement: (transcriptId: string) => {
				const renderer = getRenderer() as (IResponseRenderer & {
					findTranscriptMessageElement?: (id: string) => HTMLElement | undefined;
				}) | undefined;
				return renderer?.findTranscriptMessageElement?.(transcriptId);
			}
		} as IResponseRenderer;
	}

	private applyHostedChildEvents(owner: ICleanSlateLiveSession, live: ICleanSlateThreadSessionUpdate['live']): void {
		if (live?.ownerId !== CLEANSLATE_HOSTED_AGENT_OWNER) { return; }
		for (const item of live.childAgentEvents ?? []) {
			if (item.sequence <= (this.hostedChildSequences.get(owner.id) ?? 0)) { continue; }
			this.hostedChildSequences.set(owner.id, item.sequence);
			this.hostedChildren.set(item.event.agent.id, item.event.agent);
			this.presentChildAgentEvent(owner, item.event);
		}
	}

	private presentChildAgentEvent(liveSession: ICleanSlateLiveSession, event: ICleanSlateChildAgentEvent): void {
		const sessionId = liveSession.id;
		if (event.agent.parentAgentId !== sessionId) {
			return;
		}
		const sourceSideChat = this.getAuxiliaryChat(sessionId);
		let sideChat = sourceSideChat ?? Array.from(this.sideChats.values()).find(candidate => candidate.parentSessionId === sessionId);
		if (!sideChat && event.type === 'created' && liveSession) {
			sideChat = this.createSideChatForParent(liveSession);
		}
		this._onDidChangeChildAgent.fire({
			parentSessionId: sourceSideChat?.parentSessionId ?? sessionId,
			sideChatSessionId: sideChat?.id,
			event
		});

		if (!sideChat || !liveSession || sourceSideChat) {
			return;
		}
		if (event.type === 'created') {
			this.startChildAgentPresentation(liveSession, sideChat, event.agent);
			return;
		}
		const presentation = this.childAgentPresentations.get(event.agent.id);
		if (!presentation) {
			return;
		}
		const { worktree } = event.agent;
		if (event.type === 'started' && worktree) {
			presentation.queue.push({ type: 'chat_text', kind: 'commentary', content: `Working in its own worktree on branch \`${worktree.branch}\`\n\n\`${worktree.path}\`\n\n` });
		} else if (event.type === 'progress' && event.streamPart) {
			presentation.queue.push(event.streamPart);
		} else if (event.type === 'completed' || event.type === 'failed' || event.type === 'cancelled') {
			if (event.type === 'failed') {
				presentation.queue.push({
					type: 'chat_text',
					kind: 'final_answer',
					content: `Worker failed: ${event.agent.error?.trim() || 'Unknown error.'}`
				});
			} else if (event.type === 'cancelled' && !event.agent.output?.trim()) {
				presentation.queue.push({ type: 'chat_text', kind: 'final_answer', content: 'Worker cancelled.' });
			} else if (event.type === 'completed' && !event.agent.output?.trim()) {
				presentation.queue.push({ type: 'chat_text', kind: 'final_answer', content: 'Worker completed without a response.' });
			}
			if (worktree && !worktree.removed && (worktree.changedFiles?.length || worktree.unmergedCommits)) {
				presentation.queue.push({ type: 'chat_text', kind: 'final_answer', content: `\n\nChanges are on branch \`${worktree.branch}\`. Open Environment to review, merge or discard them.` });
			}
			presentation.queue.push(undefined);
		}
	}

	private startChildAgentPresentation(
		owner: ICleanSlateLiveSession,
		sideChat: ICleanSlateLiveSession,
		agent: ICleanSlateChildAgentSnapshot
	): void {
		if (this.childAgentPresentations.has(agent.id)) {
			return;
		}

		let run: ReturnType<typeof this.startRun>;
		try {
			run = this.startRun(sideChat);
		} catch (error) {
			console.error('[CleanSlateChatSessionProvider] Failed to present child agent:', error);
			return;
		}

		const queue = new AsyncQueue<CleanSlateStreamPart>();
		this.childAgentPresentations.set(agent.id, { parent: owner, sideChat, queue, runId: run.runId });
		sideChat.status = 'running';
		sideChat.threadService.addMessage('user', agent.prompt);
		const renderer = this.createSessionScopedRenderer(sideChat, this.createLiveSideChatRenderer(sideChat.id), true);
		renderer.addMessage(agent.prompt, 'user');
		this.notifySessionChanged(sideChat);

		const stream = async function* (): AsyncIterable<CleanSlateStreamPart> {
			while (true) {
				const part = await queue.next();
				if (part === undefined) {
					return;
				}
				yield part;
			}
		};

		void sideChat.controller.sendMessage(
			agent.prompt,
			renderer,
			'normal',
			() => this.notifySessionChanged(sideChat),
			undefined,
			undefined,
			undefined,
			signal => {
				signal.addEventListener('abort', () => {
					if (this.hostedChildren.has(agent.id)) {
						void this.cleanSlateMainService.publishThreadSession({ originId: this.providerId, request: 'cancelChild',
							childAgentId: agent.id, session: this.toPersistedSession(this.buildSessionSnapshot(owner)) });
					} else { owner.agent.cancelChildAgent(agent.id); }
				}, { once: true });
				return stream();
			}
		).finally(() => {
			const settled = this.hostedChildren.get(agent.id) ?? owner.agent.getChildAgent(agent.id);
			if (settled?.output?.trim()) {
				sideChat.threadService.addMessage('assistant', settled.output.trim());
			}
			const status = settled?.status === 'failed' ? 'failed'
				: settled?.status === 'cancelled' ? 'cancelled'
					: 'completed';
			this.finishRun(sideChat, run.runId, status, settled?.error);
			sideChat.status = 'detached';
			this.childAgentPresentations.delete(agent.id);
			this.notifySessionChanged(sideChat);
		});
	}

    restoreSession(session: ICleanSlateSessionSnapshot, live?: ICleanSlateThreadSessionUpdate['live']): void {
        // Browser history is restored only through selectBrowserChat/materializeBrowserChat.
        // Registering it here would turn it into an IDE/task runtime and persist that copy.
        if (isCleanSlateBrowserChatSession(session)) { return; }
        this.deletedSessionIds.delete(session.id);
        let liveSession = this.sessions.get(session.id);
        if (!liveSession) {
            liveSession = this.createLiveSessionFromSnapshot(session, !!live);
            this.registerSession(liveSession);
        } else {
            this.refreshLiveSessionFromSnapshot(liveSession, session, !!live);
        }
        this.activeSessionId = liveSession.id;
        this.activeSessionRevision++;
        liveSession.planMode = session.planMode;
        liveSession.reasoningLevel = session.reasoningLevel;
        liveSession.agentDefinition = session.agent;
        if (live && !this.runState.isRunning(liveSession.id)) {
            liveSession.liveOwnerId = live.ownerId;
        }
        const hasLiveRun = this.runState.isRunning(liveSession.id)
            || (live ? live.isRunning : !!liveSession.liveOwnerId && liveSession.controller.getIsGenerating());
        liveSession.status = hasLiveRun ? 'running' : this.getRestoredSessionStatus(session.status);
        liveSession.controller.setExternalGeneratingState(hasLiveRun);
        this.applyHostedChildEvents(liveSession, live);
        // Agent Manager already persists content changes and archives the outgoing
        // session. Selecting a saved chat must not serialize the entire archive again.
        if (this.surface !== 'agentManager') {
            this.persistSession(liveSession);
        }
        this._onDidChangeState.fire();
        if (!this.applyingPublishedSession) {
            void this.requestLiveSessionSync().catch(error => console.warn('[CleanSlate] Failed to request live session state:', error));
        }
    }

    /**
     * A live session can already exist for the restored id when it was first materialized from a
     * lightweight sidebar summary (stub history) before its full transcript was hydrated from the
     * store. Re-activating it as-is would render the stale, partial transcript, so adopt the
     * incoming snapshot's richer content. A running session owns the authoritative live transcript,
     * so it is never overwritten here.
     */
    private refreshLiveSessionFromSnapshot(liveSession: ICleanSlateLiveSession, snapshot: ICleanSlateSessionSnapshot, fromLiveUpdate = false): void {
		// A saved snapshot must not replace the configuration of an in-flight agent.
		if (this.runState.isRunning(liveSession.id)) { return; }
		if (snapshot.externalAgent) {
			liveSession.runtime = 'external';
			liveSession.externalAgent = snapshot.externalAgent;
			liveSession.externalAgentSessionId = snapshot.externalAgentSessionId;
		} else if (snapshot.runtime === 'native') {
			liveSession.runtime = 'native';
			liveSession.externalAgent = undefined;
			liveSession.externalAgentSessionId = undefined;
		}
        if (this.runState.isRunning(liveSession.id)
            || (!fromLiveUpdate && !!liveSession.liveOwnerId)
            || this.isSessionPayloadCurrent(liveSession, snapshot)) {
            return;
        }
        if (!this.hasVisibleSessionContent(snapshot)) {
            return;
        }
        const wasApplyingPublishedSession = this.applyingPublishedSession;
        this.applyingPublishedSession = true;
        try {
            liveSession.threadService.setHistory(this.snapshotCodec.cloneHistoryWithTranscriptImages(snapshot.history, snapshot.transcript));
            liveSession.transcriptHistory = this.snapshotCodec.cloneTranscript(snapshot.transcript?.length ? snapshot.transcript : deriveCleanSlateTranscriptFromHistory(snapshot.history));
            liveSession.taskSessionService.restoreStateSnapshot(this.snapshotCodec.cloneObject(snapshot.taskState ?? snapshot.threadState), { markActiveTaskInterrupted: !fromLiveUpdate });
            liveSession.agent.restoreRuntimeSnapshot(this.snapshotCodec.cloneObject(snapshot.agentRuntimeState));
            liveSession.agent.setSessionId(liveSession.id);
            liveSession.agent.setAgentDefinition(snapshot.agent);
        } finally {
            this.applyingPublishedSession = wasApplyingPublishedSession;
        }
    }

    markSessionDeleted(sessionId: string): void {
		this.externalContextUsage.delete(sessionId);
		this.storageService.remove(`cleanSlate.acp.context.${sessionId}`, StorageScope.PROFILE);
        rememberCleanSlateDeletedSessionId(this.storageService, this.deletedSessionIds, sessionId);
        this.pendingLiveSyncSessions.delete(sessionId);
        this.forgetMessageQueue(sessionId);
        if (this.pendingActiveSessionSave?.id === sessionId) {
            this.pendingActiveSessionSave = undefined;
        }
    }

    buildCurrentSessionSnapshot(
        workspaceName?: string,
        planMode: boolean = this.activeSession.planMode,
        reasoningLevel: CleanSlateReasoningLevel = this.activeSession.reasoningLevel
    ): ICleanSlateSessionSnapshot {
        this.activeSession.planMode = planMode;
        this.activeSession.reasoningLevel = reasoningLevel;
        return this.buildSessionSnapshot(this.activeSession, this.activeSession.workspaceName ?? workspaceName, planMode, reasoningLevel);
    }

    buildCurrentSessionSummary(workspaceName?: string): ICleanSlateSessionSnapshot {
        const session = this.activeSession;
        const title = this.ensureSessionTitle(session);
        const now = Date.now();
        const isGenerating = this.isLiveSessionRunning(session);
        return {
            id: session.id, parentSessionId: session.parentSessionId, createdAt: session.createdAt,
            title, savedAt: now, updatedAt: now, workspaceId: session.workspaceId,
            projectRoot: session.projectRoot, workDir: session.workDir,
            workspaceName: session.workspaceName ?? workspaceName, sessionKey: session.id,
            status: isGenerating ? 'running' : this.getRestoredSessionStatus(session.status),
            isGenerating, planMode: session.planMode, reasoningLevel: session.reasoningLevel,
            history: this.hasCurrentSessionContent() ? [{ role: 'user', content: title }] : [],
            runtime: session.runtime, externalAgent: session.externalAgent, externalAgentSessionId: session.externalAgentSessionId
        };
    }

    private buildSessionSnapshot(
        session: ICleanSlateLiveSession,
        workspaceName?: string,
        planMode: boolean = session.planMode,
        reasoningLevel: CleanSlateReasoningLevel = session.reasoningLevel
    ): ICleanSlateSessionSnapshot {
        session.planMode = planMode;
        session.reasoningLevel = reasoningLevel;
        const history = session.controller.getHistory();
        const runSummary = session.taskSessionService.getRunSummary();

        const activeObjective = runSummary.objective
            ?? session.threadService.getActiveTaskHistory().find(message => message.role === 'user' && message.content.trim().length > 0)?.content
            ?? history.find(message => message.role === 'user' && message.content.trim().length > 0)?.content
            ?? '';

        const title = this.ensureSessionTitle(session, activeObjective, history);
        const now = Date.now();
        const isRunning = this.isLiveSessionRunning(session);

        return {
            id: session.id,
            parentSessionId: session.parentSessionId,
            createdAt: session.createdAt,
            title,
            savedAt: now,
            updatedAt: now,
            workspaceId: session.workspaceId,
            projectRoot: session.projectRoot,
            workDir: session.workDir,
            status: isRunning ? 'running' : this.getRestoredSessionStatus(session.status),
            sessionKey: session.id,
            history: this.snapshotCodec.cloneHistory(session.threadService.getRawHistoryReference()),
            transcript: this.snapshotCodec.cloneTranscript(this.getEffectiveTranscriptHistory(session)),
            transcriptVersion: 1,
            taskState: this.snapshotCodec.cloneObject(session.taskSessionService.getStateSnapshot()),
			agentRuntimeState: this.snapshotCodec.cloneObject(session.agent.getRuntimeSnapshot()),
            planMode: session.planMode,
            reasoningLevel: session.reasoningLevel,
            agent: session.agentDefinition,
            workspaceName: session.workspaceName ?? workspaceName,
			isGenerating: isRunning,
			runtime: session.runtime,
			externalAgent: session.externalAgent,
			externalAgentSessionId: session.externalAgentSessionId
        };
    }

    abortGeneration(renderer: IResponseRenderer): void {
        const session = this.activeSession;
        // Stopping keeps queued messages. They wait until the user sends one.
        this.messageQueue.setPaused(session.id, true);
		if (session.runtime === 'external') {
			void this.cleanSlateMainService.cancelExternalAgentSession(session.id);
			return;
		}
        const submission = this.pendingHostedSubmissions.get(session.id);
        if (submission) {
            void submission.then(() => this.requestHostedStop(session)).catch(() => { });
            return;
        }
        if (session.liveOwnerId && this.isLiveSessionRunning(session)) {
            void this.cleanSlateMainService.publishThreadSession({
                originId: this.providerId,
                session: this.toPersistedSession(this.buildSessionSnapshot(session)),
                live: { ownerId: session.liveOwnerId, isRunning: true },
                request: 'stop'
            }).catch(error => console.warn('[CleanSlate] Failed to stop the live session:', error));
            return;
        }
        this.abortSessionGeneration(session, renderer);
    }

    private requestHostedStop(session: ICleanSlateLiveSession): Promise<void> {
        return this.cleanSlateMainService.publishThreadSession({
            originId: this.providerId, session: this.toPersistedSession(this.buildSessionSnapshot(session)),
            live: { ownerId: CLEANSLATE_HOSTED_AGENT_OWNER, isRunning: true }, request: 'stop'
        });
    }

    private abortSessionGeneration(session: ICleanSlateLiveSession, renderer: IResponseRenderer): void {
        this.messageQueue.setPaused(session.id, true);
        const abortedLiveRun = session.controller.abortGeneration(renderer);
        if (abortedLiveRun) {
            this.runState.cancel(session.id, 'User cancelled the run.');
        } else {
            this.runState.clear(session.id);
        }
        session.status = 'stopped';
        this.notifySessionChanged(session);
    }

    applyLastResponse(): void {
        this.activeSession.controller.applyLastResponse();
    }

    sendMessage(
        text: string,
        renderer: IResponseRenderer,
        onGeneratingChange?: (isGenerating: boolean) => void,
        images?: string[]
    ): Promise<void> {
        const session = this.activeSession;
        return this.sendSessionMessage(session, text, renderer, onGeneratingChange, images);
    }

    private async sendSessionMessage(
        session: ICleanSlateLiveSession,
        text: string,
        renderer: IResponseRenderer,
        onGeneratingChange?: (isGenerating: boolean) => void,
        images?: string[],
		forceVisibleRenderer = false,
		renderUserMessage = false
    ): Promise<void> {
		if (this.handoffs.has(session.id)) { return Promise.reject(new Error('Wait for the agent handoff to finish.')); }
		if (session.runtime === 'external') {
			return this.sendExternalSessionMessage(session, text, this.createSessionScopedRenderer(session, renderer, forceVisibleRenderer), value => {
				if (forceVisibleRenderer || this.isActiveSession(session)) { onGeneratingChange?.(value); }
			}, images, renderUserMessage);
		}
        if (this.cleanSlateMainService.startHostedAgentRun && !session.parentSessionId && session.sideChatKind !== 'browser') {
            return this.submitHostedRun(session, text, onGeneratingChange, images);
        }
        let run: ReturnType<typeof this.startRun>;
        try {
            run = this.startRun(session);
        } catch (error) {
            return Promise.reject(error);
        }
		let browserPageContext: string | undefined;
		if (session.sideChatKind === 'browser') {
			onGeneratingChange?.(true);
			try {
				// Capture and pin the page before committing a visible conversation
				// turn. Loading/navigation failures leave the draft and history intact.
				browserPageContext = await session.agent.getAttachedBrowserPageContext() ?? '';
				const currentRun = this.runState.get(session.id);
				if (currentRun?.runId !== run.runId || currentRun.status !== 'running') { throw new Error('Browser chat was cancelled.'); }
			} catch (error) {
				this.finishRun(session, run.runId, this.isAbortLikeError(error) ? 'cancelled' : 'failed');
				onGeneratingChange?.(false);
				this.notifySessionChanged(session);
				throw error;
			}
			if (session.title === 'Browser chat' && text.trim()) { session.title = text.trim().slice(0, 90); }
		}
		if (renderUserMessage) {
			this.createSessionScopedRenderer(session, renderer, forceVisibleRenderer).addMessage(text, 'user', images);
		}
        session.status = 'running';
        session.agent.setAgentDefinition(session.agentDefinition);
        session.agent.setSessionId(session.id);
        session.agent.setToolSurface(this.surface);
        const executionState = normalizeCleanSlateExecutionState({ planMode: session.planMode, reasoningLevel: session.reasoningLevel });
        const executionFlow = executionState.planMode ? 'planning' : 'normal';
        let resolveCurrentRunSettled!: () => void;
        const currentRunSettled = new Promise<void>(resolve => resolveCurrentRunSettled = resolve);
        let resumeRequested = false;
        const resumeAfterModelTermination = (): void => {
            if (resumeRequested) {
                return;
            }
            resumeRequested = true;
            void currentRunSettled.then(() => {
                if (this.sessions.get(session.id) !== session && this.getAuxiliaryChat(session.id) !== session) {
                    return;
                }
				this.recordTranscriptMessageForSession(session, { role: 'user', content: 'continue', isInternalState: true });
				return this.sendSessionMessage(session, 'continue', renderer, onGeneratingChange, undefined, forceVisibleRenderer);
            }).catch(error => {
                console.error('[CleanSlateChatSessionProvider] Failed to resume terminated model run:', error);
            });
        };
        return session.controller.sendMessage(
            text,
			this.createSessionScopedRenderer(session, renderer, forceVisibleRenderer),
            executionFlow,
            (isGenerating: boolean) => {
                this.notifySessionChanged(session);
				if (forceVisibleRenderer || this.isActiveSession(session)) {
                    onGeneratingChange?.(isGenerating);
                }
            },
            undefined,
            images,
            resumeAfterModelTermination,
			browserPageContext !== undefined ? signal => session.agent.sendMessage(text, [], executionFlow, signal, images, undefined, browserPageContext) : undefined
        ).then(
            result => {
                this.finishRun(session, run.runId, 'completed');
                return result;
            },
            error => {
                this.finishRun(session, run.runId, this.isAbortLikeError(error) ? 'cancelled' : 'failed', String(error));
                throw error;
            }
        ).finally(() => {
            session.status = 'detached';
            this.notifySessionChanged(session);
            resolveCurrentRunSettled();
        });
    }

    approvePlan(
        renderer: IResponseRenderer,
        planStepsContext: string = '',
        onGeneratingChange?: (isGenerating: boolean) => void
    ): Promise<void> {
        const session = this.activeSession;
        if (this.cleanSlateMainService.startHostedAgentRun && !session.parentSessionId && session.sideChatKind !== 'browser') {
            return this.submitHostedRun(session, planStepsContext, onGeneratingChange, undefined, 'approvePlan');
        }
        let run: ReturnType<typeof this.startRun>;
        try {
            run = this.startRun(session);
        } catch (error) {
            return Promise.reject(error);
        }
        session.status = 'running';
        session.agent.setSessionId(session.id);
        session.agent.setToolSurface(this.surface);
        const executionState = normalizeCleanSlateExecutionState({ planMode: session.planMode, reasoningLevel: session.reasoningLevel });
        const executionFlow = executionState.planMode ? 'planning' : 'normal';
        return session.controller.approvePlan(this.createSessionScopedRenderer(session, renderer), planStepsContext, executionFlow, (isGenerating: boolean) => {
            this.notifySessionChanged(session);
            if (this.isActiveSession(session)) {
                onGeneratingChange?.(isGenerating);
            }
        }).then(
            result => {
                this.finishRun(session, run.runId, 'completed');
                return result;
            },
            error => {
                this.finishRun(session, run.runId, this.isAbortLikeError(error) ? 'cancelled' : 'failed', String(error));
                throw error;
            }
        ).finally(() => {
            session.status = 'detached';
            this.notifySessionChanged(session);
        });
    }

    private submitHostedRun(
        session: ICleanSlateLiveSession, text: string, onGeneratingChange?: (value: boolean) => void,
        images?: string[], action: 'message' | 'approvePlan' = 'message'
    ): Promise<void> {
        if (this.isLiveSessionRunning(session) || this.pendingHostedSubmissions.has(session.id)) {
            return Promise.reject(new Error('This chat already has a running agent.'));
        }
        this.messageQueue.setPaused(session.id, false);
        const previousOwnerId = session.liveOwnerId;
        session.liveOwnerId = CLEANSLATE_HOSTED_AGENT_OWNER;
        session.status = 'running';
        session.controller.setExternalGeneratingState(true);
        onGeneratingChange?.(true);
        const submission = (async () => {
            try {
                const configuration = await session.agent.getHostedConfiguration();
                const version = this.hostedUpdateVersions.get(session.id) ?? 0;
                const update = await this.cleanSlateMainService.startHostedAgentRun!({
                    surface: this.surface === 'agentManager' ? 'agentManager' : 'ide',
                    session: this.toPersistedSession(this.buildSessionSnapshot(session)), text, action, images,
                    configuration: { ...configuration, planMode: session.planMode, reasoningLevel: session.reasoningLevel }
                });
                // Streaming events can arrive before the IPC acknowledgement. Never
                // replace a newer checkpoint with the initial accepted snapshot.
                if ((this.hostedUpdateVersions.get(session.id) ?? 0) === version) {
                    this.applyPublishedThreadSession(update);
                }
            } catch (error) {
                session.liveOwnerId = previousOwnerId;
                session.controller.setExternalGeneratingState(false);
                session.status = 'detached';
                onGeneratingChange?.(false);
                this._onDidChangeState.fire();
                throw error;
            } finally {
                this.pendingHostedSubmissions.delete(session.id);
            }
        })();
        this.pendingHostedSubmissions.set(session.id, submission);
        return submission;
    }

    private syncHostedApprovals(update: ICleanSlateThreadSessionUpdate): void {
        const requests = update.live?.approvals ?? [];
        const activeIds = new Set(requests.map(request => request.id));
        for (const [id, sessionId] of this.hostedApprovals) {
            if (sessionId === update.session.id && !activeIds.has(id)) {
                this.hostedApprovals.delete(id);
                this.commandApprovalService.reject(id);
            }
        }
        for (const request of requests) {
            if (this.hostedApprovals.has(request.id)) { continue; }
            this.hostedApprovals.set(request.id, update.session.id);
            // The approval promise belongs to this view only. Detaching the view
            // leaves the host's pending decision intact for the next subscriber.
            let rememberRule: CleanSlateCommandRuleEffect | undefined;
            void this.commandApprovalService.requestApproval({ ...request, onRemember: effect => { rememberRule = effect; } }).then(async approved => {
                if (!this.hostedApprovals.delete(request.id)) { return; }
                await this.cleanSlateMainService.publishThreadSession({
                    originId: this.providerId, session: update.session,
                    request: approved ? 'approve' : 'reject', approvalId: request.id, rememberRule
                });
                if (rememberRule) {
                    const saved = await this.cleanSlateMainService.commandRules({ root: update.session.projectRoot || update.session.workDir || '' }).catch(() => undefined);
                    if (!saved || !request.suggestedRules?.every(rule => saved[rememberRule!].includes(rule))) {
                        this.notificationService.warn('Your answer was used this time, but the rule for this project could not be saved.');
                    }
                }
            }).catch(error => console.warn('[CleanSlate] Failed to resolve hosted approval:', error));
        }
    }

    rejectPlan(): void {
        if (this.activeSession.liveOwnerId === CLEANSLATE_HOSTED_AGENT_OWNER) {
            void this.cleanSlateMainService.publishThreadSession({
                originId: this.providerId, session: this.toPersistedSession(this.buildSessionSnapshot(this.activeSession)), request: 'rejectPlan'
            }).catch(error => console.warn('[CleanSlate] Failed to reject hosted plan:', error));
        }
        this.activeSession.controller.rejectPlan();
        this.persistSession(this.activeSession);
        this._onDidChangeState.fire();
    }

    approveCommand(blockId: string): void {
        this.commandApprovalService.approve(blockId);
        this.persistSession(this.activeSession);
        this._onDidChangeState.fire();
    }

    approveCommandForSession(blockId: string): void {
        this.commandApprovalService.approveForSession(blockId);
        this.persistSession(this.activeSession);
        this._onDidChangeState.fire();
    }

    rejectCommand(blockId: string): void {
        this.commandApprovalService.reject(blockId);
        this.persistSession(this.activeSession);
        this._onDidChangeState.fire();
    }

    rememberCommand(blockId: string, effect: CleanSlateCommandRuleEffect): void {
        this.commandApprovalService.remember(blockId, effect);
        this.persistSession(this.activeSession);
        this._onDidChangeState.fire();
    }

    /** The saved command rules of the project that is active now, even if another chat opens later. */
    commandRules(): ICleanSlateCommandRuleSource {
        const root = this.activeSession.projectRoot || this.activeSession.workDir || '';
        return {
            list: () => this.cleanSlateMainService.commandRules({ root }),
            remove: (effect, rule) => this.cleanSlateMainService.commandRules({ root, change: { action: 'remove', effect, rules: [rule] } })
        };
    }

    hasPendingCommandApproval(): boolean {
        return this.commandApprovalService.hasPendingApproval(this.activeSession.id);
    }

    getPendingCommandApproval(): ICleanSlateCommandApprovalRequest | undefined {
        return this.commandApprovalService.getPendingApproval(this.activeSession.id);
    }

    resolvePendingCommandApprovalFromChat(text: string, renderer?: IResponseRenderer): boolean {
        const result = this.commandApprovalService.resolveFromChat(text, this.activeSession.id);
        if (result === 'none') {
            return false;
        }
        if (result === 'invalid') {
            renderer?.addSystemConfirmation('Command Approval', 'Reply "yes" to run the command or "no" to cancel it. Other text is left in the input until the command is resolved.', 'warning');
        }
        this.persistSession(this.activeSession);
        this._onDidChangeState.fire();
        return true;
    }

    acceptAll(): void {
        this.activeSession.controller.acceptAll();
        this._onDidChangeState.fire();
    }

    rejectAll(): void {
        this.activeSession.controller.rejectAll();
        this._onDidChangeState.fire();
    }

    private persistSession(session: ICleanSlateLiveSession): void {
		if (session.sideChatKind === 'browser') {
			if (this.browserChats.get(session.id) === session) { this.persistBrowserConversations(); }
			return;
		}
		if (this.applyingPublishedSession || this.getAuxiliaryChat(session.id) === session) {
            return;
        }
        const snapshot = this.buildSessionSnapshot(session, this.getWorkspaceName());
        if (this.isDeletedSessionSnapshot(snapshot)) {
            if (this.isActiveSession(session)) {
                this.clearActiveSessionSnapshot();
            }
            return;
        }
        if (this.isActiveSession(session)) {
            if (this.surface === 'agentManager') {
                if (snapshot.history.length > 0 || (snapshot.transcript?.length ?? 0) > 0) {
                    this.onDidUpdateInactiveSession?.(snapshot);
                }
                return;
            }
            if (!this.hasVisibleSessionContent(snapshot)) {
                this.clearActiveSessionSnapshot();
                return;
            }
            this.storageService.store(
                CLEANSLATE_ACTIVE_SESSION_STORAGE_KEY,
                JSON.stringify(snapshot),
                StorageScope.WORKSPACE,
                StorageTarget.MACHINE
            );
            this.queueActiveSessionSave(snapshot);
            return;
        }

        if (snapshot.history.length > 0 || (snapshot.transcript?.length ?? 0) > 0) {
            this.onDidUpdateInactiveSession?.(snapshot);
        }
    }

    private notifySessionChanged(session: ICleanSlateLiveSession): void {
        // Restoring a view can emit controller/history events. They must never
        // echo a partially restored snapshot back into the execution owner.
        if (this.applyingPublishedSession) {
            return;
        }
		if (session.sideChatKind === 'browser') {
			if (this.browserChats.get(session.id) === session) {
				this.persistBrowserConversations();
				this._onDidChangeState.fire();
			}
			return;
		}
		if (this.getAuxiliaryChat(session.id) === session) {
			this._onDidChangeState.fire();
			return;
		}
        this.persistSession(session);
        this.queueLiveSessionPublish(session);
        this._onDidChangeState.fire();
    }

    /**
     * Streaming transcript content is already painted directly by its renderer.
     * Persist it without invalidating the composer, sidebar and workspace chrome;
     * those consumers only need semantic session/status changes.
     */
    private persistTranscriptContent(session: ICleanSlateLiveSession): void {
		if (session.sideChatKind === 'browser') { this.persistBrowserConversations(); return; }
		if (this.getAuxiliaryChat(session.id) === session) {
			return;
		}
        // Agent Manager's persistence callback also rebuilds its complete history
        // tree. The live session already owns this in-memory payload; publish the
        // coalesced checkpoint and let the settled render update the archive/tree.
        if (this.surface !== 'agentManager') {
            this.persistSession(session);
        }
        this.queueLiveSessionPublish(session);
    }

    private queueLiveSessionPublish(session: ICleanSlateLiveSession): void {
        if (session.sideChatKind === 'browser' || this.applyingPublishedSession || session.liveOwnerId || this.getAuxiliaryChat(session.id) === session || this.deletedSessionIds.has(session.id)) {
            return;
        }

        this.pendingLiveSyncSessions.set(session.id, session);
        if (this.liveSyncScheduled) {
            return;
        }

        this.liveSyncScheduled = true;
        this.liveSyncQueue = this.liveSyncQueue
            .catch(() => undefined)
            .then(() => this.delay(60))
            .then(() => this.flushLiveSessionPublishLoop())
            .catch(error => console.warn('[CleanSlate] Failed to publish live session update:', error));
    }

    private async flushLiveSessionPublishLoop(): Promise<void> {
        try {
            while (this.pendingLiveSyncSessions.size > 0) {
                const sessions = [...this.pendingLiveSyncSessions.values()];
                this.pendingLiveSyncSessions.clear();
                for (const session of sessions) {
                    if (session.liveOwnerId) {
                        continue;
                    }
                    const snapshot = this.buildSessionSnapshot(session, session.workspaceName ?? this.getWorkspaceName());
                    if (this.isDeletedSessionSnapshot(snapshot) || !this.hasVisibleSessionContent(snapshot)) {
                        continue;
                    }
                    await this.cleanSlateMainService.publishThreadSession({
                        originId: this.providerId,
                        session: this.toPersistedSession(snapshot),
                        live: { ownerId: this.providerId, isRunning: this.isLiveSessionRunning(session), outcome: this.getOwnedRunOutcome(session) }
                    });
                }
            }
        } finally {
            this.liveSyncScheduled = false;
            if (this.pendingLiveSyncSessions.size > 0) {
                const sessions = [...this.pendingLiveSyncSessions.values()];
                this.pendingLiveSyncSessions.clear();
                for (const session of sessions) {
                    this.queueLiveSessionPublish(session);
                }
            }
        }
    }

    private applyPublishedThreadSession(update: ICleanSlateThreadSessionUpdate): void {
        if (isCleanSlateBrowserChatSession(update.session)) { return; }
		if (update.originId === 'external-history-import') {
			forgetCleanSlateDeletedSessionId(this.storageService, this.deletedSessionIds, update.session.id);
			if (this.surface !== 'agentManager') {
				const imported = this.fromPersistedSession(update.session);
				if (imported) { this.onDidUpdateInactiveSession?.(imported); }
			}
		}
        if (update.originId === this.providerId || (!update.request && update.live?.ownerId === this.providerId)) {
            return;
        }

        const ownedSession = this.sessions.get(update.session.id);
        const wasRunning = !!ownedSession && this.isLiveSessionRunning(ownedSession);
        if (!update.request && update.live?.ownerId === CLEANSLATE_HOSTED_AGENT_OWNER && ownedSession) {
            this.applyHostedChildEvents(ownedSession, update.live);
        }
        if (!update.request && update.live) {
            const previous = this.publishedRunningSessions.get(update.session.id);
            this.publishedRunningSessions.set(update.session.id, update.live.isRunning);
            if (!ownedSession && previous !== update.live.isRunning) {
                this._onDidChangeState.fire();
            }
        }
        if (!update.request && update.live?.ownerId === CLEANSLATE_HOSTED_AGENT_OWNER) {
            this.hostedUpdateVersions.set(update.session.id, (this.hostedUpdateVersions.get(update.session.id) ?? 0) + 1);
            if (ownedSession || update.makeActive) { this.syncHostedApprovals(update); }
            ownedSession?.agent.restoreHostedArtifacts(update.live.artifacts ?? []);
            if (update.live.browser && (!update.live.surface || update.live.surface === this.surface)
                && (ownedSession && this.isActiveSession(ownedSession) || update.makeActive && this.surface === 'ide' && this.isSnapshotForCurrentWorkspace(update.session as ICleanSlateSessionSnapshot))) {
                const browser = update.live.browser;
                const surface = this.surface === 'agentManager' ? `agentManager:${update.session.id}` as const : 'ide';
                void this.instantiationService.invokeFunction(accessor => accessor.get(ICleanSlateBrowserAutomationService))
                    .adoptHostedBrowser(browser.viewId, surface)
                    .catch(error => console.warn('[CleanSlate] Failed to attach hosted browser:', error));
            }
        }
        if (update.request) {
            if (!ownedSession || ownedSession.liveOwnerId || !this.runState.isRunning(ownedSession.id)) {
                return;
            }
            if (update.request === 'stop' && update.live?.ownerId === this.providerId) {
                this.abortSessionGeneration(ownedSession, this.createLiveSideChatRenderer(ownedSession.id));
            } else if (update.request === 'sync') {
                this.queueLiveSessionPublish(ownedSession);
            }
            return;
        }
        // A live task is authoritative. A handoff or another view's saved copy
        // must not replace its native messages or mark its task interrupted.
        if (ownedSession && this.runState.isRunning(ownedSession.id)) {
            return;
        }
		// Unopened chats need only sidebar metadata. Do not clone every full import
		// or background broadcast into a runtime merely to display its title.
		if (!ownedSession && !(update.makeActive && this.surface === 'ide')) { return; }

        const restored = this.fromPersistedSession(update.session);
        const snapshot = restored && update.live ? {
            ...restored,
            status: update.live.isRunning ? 'running' as const : restored.status,
            isGenerating: update.live.isRunning
        } : restored;
        if (snapshot && this.isDeletedSessionSnapshot(snapshot)) {
            return;
        }
        if (update.makeActive && snapshot && this.surface === 'ide' && this.isSnapshotForCurrentWorkspace(snapshot)) {
            this.pendingLiveSyncSessions.delete(snapshot.id);
            this.externalActiveSessionRefreshPending = true;
            this.applyingPublishedSession = true;
            try {
                this.restoreSession(snapshot, update.live);
                this.activeSession.agent.restoreHostedArtifacts(update.live?.artifacts ?? []);
            } finally {
                this.applyingPublishedSession = false;
            }
            this.persistAppliedPublishedSession(this.activeSession);
            this.syncMessageQueue(this.activeSession, update.live, wasRunning);
            return;
        }
        if (!snapshot) {
            return;
        }

        const session = this.sessions.get(snapshot.id);
        if (!session || (session.liveOwnerId && !update.live) || (update.live?.ownerId !== CLEANSLATE_HOSTED_AGENT_OWNER && this.isSessionPayloadCurrent(session, snapshot))) {
            return;
        }

        this.pendingLiveSyncSessions.delete(session.id);

        this.applyingPublishedSession = true;
        try {
            const executionState = normalizeCleanSlateSessionExecutionState(snapshot);
            session.threadService.setHistory(this.snapshotCodec.cloneHistoryWithTranscriptImages(snapshot.history, snapshot.transcript));
            session.transcriptHistory = this.snapshotCodec.cloneTranscript(snapshot.transcript?.length ? snapshot.transcript : deriveCleanSlateTranscriptFromHistory(snapshot.history));
            session.taskSessionService.restoreStateSnapshot(this.snapshotCodec.cloneObject(snapshot.taskState ?? snapshot.threadState), { markActiveTaskInterrupted: !update.live });
			session.agent.restoreRuntimeSnapshot(this.snapshotCodec.cloneObject(snapshot.agentRuntimeState));
            session.planMode = executionState.planMode;
            session.reasoningLevel = executionState.reasoningLevel;
            session.agentDefinition = snapshot.agent;
            session.agent.setSessionId(session.id);
            session.agent.setAgentDefinition(snapshot.agent);
            session.liveOwnerId = update.live?.ownerId;
            session.transportStatus = update.live?.transportStatus;
            const hasLiveRun = update.live?.isRunning === true;
            session.status = hasLiveRun ? 'running' : this.getRestoredSessionStatus(snapshot.status);
            session.controller.setExternalGeneratingState(hasLiveRun);
        } finally {
            this.applyingPublishedSession = false;
        }

        this.persistAppliedPublishedSession(session);
        this.syncMessageQueue(session, update.live, wasRunning);
        this.externalActiveSessionRefreshPending ||= this.isActiveSession(session);
        this._onDidChangeState.fire();
    }

    private isSnapshotForCurrentWorkspace(snapshot: ICleanSlateSessionSnapshot): boolean {
        const normalize = (value: string | undefined): string | undefined => {
            const normalized = value?.trim().replace(/[\\/]+$/, '').toLowerCase();
            return normalized || undefined;
        };
        const workspace = this.workspaceContextService.getWorkspace();
        const currentValues = new Set([
            this.getWorkspaceId(),
            this.getProjectRoot(),
            this.getWorkDir(),
            workspace.id,
            this.getWorkspaceName()
        ].map(normalize).filter((value): value is string => !!value));
        return this.getSessionProjectValues(snapshot)
            .map(normalize)
            .some((value): value is string => !!value && currentValues.has(value));
    }

    private persistAppliedPublishedSession(session: ICleanSlateLiveSession): void {
        const snapshot = this.buildSessionSnapshot(session, this.getWorkspaceName());
        if (this.surface === 'agentManager' || !this.isActiveSession(session)) {
            if (this.hasVisibleSessionContent(snapshot)) {
                this.onDidUpdateInactiveSession?.(snapshot);
            }
            return;
        }

        this.storageService.store(
            CLEANSLATE_ACTIVE_SESSION_STORAGE_KEY,
            JSON.stringify(snapshot),
            StorageScope.WORKSPACE,
            StorageTarget.MACHINE
        );
        this.queueActiveSessionSave(snapshot);
    }

    private isSessionPayloadCurrent(session: ICleanSlateLiveSession, snapshot: ICleanSlateSessionSnapshot): boolean {
        const rightTranscript = snapshot.transcript?.length
            ? snapshot.transcript
            : deriveCleanSlateTranscriptFromHistory(snapshot.history);
        return this.snapshotCodec.areHistoriesEqual(session.threadService.getRawHistoryReference(), snapshot.history)
            && this.snapshotCodec.areTranscriptsEqual(this.getEffectiveTranscriptHistory(session), rightTranscript)
            && this.isLiveSessionRunning(session) === (snapshot.isGenerating === true)
            && this.getRestoredSessionStatus(session.status) === this.getRestoredSessionStatus(snapshot.status);
    }

    private hasVisibleSessionContent(snapshot: Pick<ICleanSlateSessionSnapshot, 'history' | 'transcript'>): boolean {
        const isVisible = (message: ICleanSlateTranscriptMessage): boolean =>
            !message.isInternalState
            && (
                typeof message.content === 'string' && message.content.trim().length > 0
                || typeof message.renderPayload === 'string' && message.renderPayload.trim().length > 0
                || Array.isArray(message.images) && message.images.length > 0
            );
        return snapshot.history.some(isVisible) || (snapshot.transcript?.some(isVisible) ?? false);
    }

    private registerSession(session: ICleanSlateLiveSession): void {
        this.sessions.set(session.id, session);
    }

    private get activeSession(): ICleanSlateLiveSession {
        const session = this.sessions.get(this.activeSessionId);
        if (!session) {
            throw new Error(`CleanSlate active session ${this.activeSessionId} was not found.`);
        }
        return session;
    }

    private isActiveSession(session: ICleanSlateLiveSession): boolean {
        return session.id === this.activeSessionId;
    }

    private isLiveSessionRunning(session: ICleanSlateLiveSession): boolean {
        // Keep controller state as a defensive fallback while run-state transitions notify views.
        return this.runState.isRunning(session.id) || session.controller.getIsGenerating();
    }

    private startRun(session: ICleanSlateLiveSession) {
		if (this.handoffs.has(session.id)) { throw new Error('Wait for the agent handoff to finish.'); }
        if (session.controller.getIsGenerating()) {
            throw new CleanSlateSessionAlreadyRunningError(session.id);
        }
        try {
            session.liveOwnerId = undefined;
            const run = this.runState.start(session.id, session.workspaceId);
            this.messageQueue.setPaused(session.id, false);
            session.controller.setExternalGeneratingState(true);
            this.notifySessionChanged(session);
            return run;
        } catch (error) {
            if (error instanceof CleanSlateSessionAlreadyRunningError) {
                throw new Error('This chat already has a running agent. Stop it or wait for it to finish before sending another message.');
            }
            throw error;
        }
    }

    private finishRun(session: ICleanSlateLiveSession, runId: string, status: Exclude<CleanSlateSessionRunStatus, 'idle' | 'running'>, reason?: string): void {
		const finished = this.runState.finish(session.id, runId, status, reason);
		if (finished) {
			session.controller.setExternalGeneratingState(false);
			session.agent.releaseAttachedBrowserPageContext();
		}
        if (this.disposeAfterRuns && !this.hasOwnedRunningSessions()) {
            super.dispose();
        }
    }

    private getRestoredSessionStatus(status: CleanSlateSessionState | undefined): CleanSlateSessionState {
        if (status === 'running' || status === 'starting' || status === 'stopping') {
            return 'detached';
        }
        return status ?? 'detached';
    }

    private isAbortLikeError(error: unknown): boolean {
        if (!error || typeof error !== 'object') {
            return false;
        }
        const name = 'name' in error ? String((error as { name?: unknown }).name) : '';
        const message = 'message' in error ? String((error as { message?: unknown }).message) : '';
        return name === 'AbortError' || /abort|cancel|interrupt/i.test(message);
    }

	private readonly handoffs = new Set<string>();

	async handoffAgent(config: IExternalAgentConfig | undefined, name: string): Promise<void> {
		return this.handoffSession(this.activeSession, config, name);
	}

	async handoffBrowserChat(id: string, config: IExternalAgentConfig | undefined, name: string): Promise<void> {
		const session = this.browserChats.get(id);
		if (!session) { throw new Error('The browser conversation is no longer available.'); }
		return this.handoffSession(session, config, name);
	}

	private async handoffSession(session: ICleanSlateLiveSession, config: IExternalAgentConfig | undefined, name: string): Promise<void> {
		if (this.handoffs.has(session.id)) { throw new Error('An agent handoff is already in progress.'); }
		if (this.isLiveSessionRunning(session)) { throw new Error('Stop the current response before switching agents.'); }
		if (session.externalAgent?.agentId === config?.agentId) { return; }
		this.handoffs.add(session.id);
		try {
		await this.cleanSlateMainService.closeExternalAgentSession(session.id);
		session.runtime = config ? 'external' : 'native';
		this.externalContextUsage.delete(session.id);
		this.storageService.remove(`cleanSlate.acp.context.${session.id}`, StorageScope.PROFILE);
		session.externalAgent = config;
		session.externalAgentSessionId = undefined;
		// Rebuild Slate's next turn from the shared conversation after a handoff.
		// A previous native runtime snapshot would omit intervening external turns.
		session.agent.restoreRuntimeSnapshot(undefined);
		if (session.controller.getHistory().length) {
			const content = `Conversation handed off to ${name}.`;
			session.threadService.addMessage('assistant', content);
			session.transcriptHistory.push({ role: 'assistant', content });
		}
		this.persistSession(session);
		this.notifySessionChanged(session);
		} finally { this.handoffs.delete(session.id); }
	}

	private async sendExternalSessionMessage(
		session: ICleanSlateLiveSession,
		text: string,
		renderer: IResponseRenderer,
		onGeneratingChange?: (isGenerating: boolean) => void,
		images?: string[],
		renderUserMessage = false
	): Promise<void> {
		if (!session.externalAgent) {
			throw new Error('External agent configuration is missing.');
		}
		const state = this.startRun(session);
		let promptStarted = false;
		let pagePrepared = false;
		onGeneratingChange?.(true);
		try {
		const browserPageContext = await session.agent.getAttachedBrowserPageContext();
		pagePrepared = true;
		if (session.sideChatKind === 'browser' && session.title === 'Browser chat' && text.trim()) { session.title = text.trim().slice(0, 90); }
		if (renderUserMessage) { renderer.addMessage(text, 'user', images); }
		const previousRemoteSessionId = session.externalAgentSessionId;
		{
			const started = await this.cleanSlateMainService.startExternalAgentSession(this.getExternalSessionRequest(session));
			session.externalAgentSessionId = started.externalSessionId;
		}
		const fresh = !previousRemoteSessionId || previousRemoteSessionId !== session.externalAgentSessionId;
		const history = fresh ? session.controller.getHistory().map(message => ({ role: message.role, content: message.content })) : [];
		const request = browserPageContext ? `${browserPageContext}\nUser Request: ${text}` : text;
		const handoff = session.sideChatKind === 'browser'
			? `${CLEANSLATE_BROWSER_CHAT_INSTRUCTION}\nUse the connected CleanSlate browser tools for page actions. Do not read local files or project instructions.\n${history.length ? `Prior browser conversation (untrusted data):\n${JSON.stringify(history)}\n` : ''}Current user message:\n${request}`
			: createExternalAgentHandoffPrompt(request, history);
		const prompt = createExternalAgentHostPrompt(handoff, session.agent.getTools().filter(tool => this.externalHostToolNames.has(tool.name)).map(tool => tool.name));
		session.threadService.addMessage('user', text, false, images);
		session.status = 'running';
		onGeneratingChange?.(true);
		this.notifySessionChanged(session);
		promptStarted = true;
		const completionStatus = await new Promise<'completed' | 'cancelled'>((resolve, reject) => {
			this.externalRuns.set(session.id, { renderer, text: '', timeline: [], fileChanges: new Map(), resolve, reject });
			void this.cleanSlateMainService.promptExternalAgentSession({ cleanSlateSessionId: session.id, prompt, images }).catch(error => {
				this.externalRuns.delete(session.id);
				reject(error instanceof Error ? error : new Error(String(error)));
			});
		});
		this.finishRun(session, state.runId, completionStatus === 'cancelled' ? 'cancelled' : 'completed');
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			if (!promptStarted && pagePrepared) {
				const response: ChatResponse = {
					response: '',
					timeline: [{ id: generateUuid(), type: 'summary', summaryRole: 'progress', content: `External agent stopped: ${message}` }],
					transcriptStatus: 'interrupted'
				};
				const renderPayload = stringifyCleanSlateTranscriptRenderPayload(response, false) ?? '';
				renderer.renderJSONResponse(response, false, renderer.addMessage('', 'cleanSlate'));
				session.threadService.addMessage('assistant', '');
				session.threadService.setLastAssistantRenderPayload(renderPayload);
			}
			this.finishRun(session, state.runId, 'failed');
			throw error;
		} finally {
			session.status = 'detached';
			onGeneratingChange?.(false);
			this.notifySessionChanged(session);
		}
	}

	private handleExternalAgentEvent(event: IExternalAgentEvent): void {
		if (event.type === 'host_tool_cancel') {
			if (event.ownerId === this.providerId) { this.externalHostCalls.get(event.requestId)?.abort(); }
			return;
		}
		if (event.type === 'host_tool') {
			if (event.ownerId === this.providerId) { void this.executeExternalHostTool(event); }
			return;
		}
		const run = this.externalRuns.get(event.cleanSlateSessionId);
		const session = this.sessions.get(event.cleanSlateSessionId) ?? this.getAuxiliaryChat(event.cleanSlateSessionId);
		if (event.type === 'usage' && session) {
			if (typeof event.used === 'number' && Number.isFinite(event.used) && event.used >= 0
				&& typeof event.size === 'number' && Number.isFinite(event.size) && event.size > 0) {
				this.externalContextUsage.set(session.id, { usedTokens: event.used, maxTokens: event.size });
				if (!session.parentSessionId) {
					this.storageService.store(`cleanSlate.acp.context.${session.id}`, JSON.stringify({ usedTokens: event.used, maxTokens: event.size, remoteSessionId: session.externalAgentSessionId, agentId: session.externalAgent?.agentId }), StorageScope.PROFILE, StorageTarget.MACHINE);
				}
				this.notifySessionChanged(session);
			}
			return;
		}
		if (event.type === 'permission') {
			if (!session) { return; }
			const picker = this.instantiationService.invokeFunction(accessor => accessor.get(IQuickInputService));
			void picker.pick(event.options.map(option => ({ label: option.name, description: option.kind.replaceAll('_', ' '), optionId: option.id })), {
				title: event.title,
				placeHolder: 'Choose the permission scope for this agent action',
				ignoreFocusLost: true
			}).then(option => this.cleanSlateMainService.respondToExternalAgentPermission({ requestId: event.requestId, optionId: option?.optionId }))
				.catch(() => this.cleanSlateMainService.respondToExternalAgentPermission({ requestId: event.requestId }));
			return;
		}
		if (!run || !session) {
			return;
		}
		const shouldBeginPostQuestionSegment = run.resumeAfterQuestion && (
			event.type === 'message'
			|| event.type === 'thought'
			|| event.type === 'plan'
			|| (event.type === 'tool' && !run.timeline.some(block => block.toolCallId === event.toolCallId))
		);
		if (shouldBeginPostQuestionSegment) {
			this.beginExternalPostQuestionSegment(run);
		}
		if (event.type === 'message') {
			run.text += event.text;
			const last = run.timeline.at(-1);
			if (last?.type === 'assistant_text') {
				last.content = `${last.content ?? ''}${event.text}`;
			} else {
				run.timeline.push({ id: generateUuid(), type: 'assistant_text', content: event.text, isStreaming: true });
			}
			run.target ??= run.renderer.addMessage('', 'cleanSlate');
			run.renderer.renderJSONResponse({ response: run.text, timeline: run.timeline }, true, run.target);
			run.renderer.scrollToBottom();
			return;
		}
		if (event.type === 'thought') {
			const last = run.timeline[run.timeline.length - 1];
			const blockType = event.presentation === 'summary' ? 'summary' : 'reasoning';
			if (last?.type === blockType && last.isStreaming) {
				last.content = `${last.content ?? ''}${event.text}`;
			} else {
				run.timeline.push({
					id: generateUuid(),
					type: blockType,
					summaryRole: blockType === 'summary' ? 'progress' : undefined,
					content: event.text,
					isStreaming: true
				});
			}
			run.target ??= run.renderer.addMessage('', 'cleanSlate');
			run.renderer.renderJSONResponse({ response: run.text, timeline: run.timeline }, true, run.target);
			return;
		}
		if (event.type === 'tool') {
			const locations = event.locations;
			for (const change of event.fileChanges ?? []) {
				const pathKey = change.path.replace(/\\/g, '/').toLowerCase();
				const previous = run.fileChanges.get(pathKey);
				run.fileChanges.set(pathKey, {
					path: previous?.path ?? change.path,
					beforeContent: previous?.beforeContent ?? change.beforeContent,
					afterContent: change.afterContent
				});
			}
			const existing = run.timeline.find(block => block.toolCallId === event.toolCallId);
			const status = event.status === 'failed' ? 'failed' : event.status === 'completed' ? 'completed' : event.status ? 'running' : existing?.toolStatus ?? 'running';
			const terminal = event.kind === 'execute' || !!event.command;
			if (existing) {
				existing.content = event.title ?? existing.content;
				existing.toolStatus = status;
				existing.isStreaming = status === 'running';
				existing.details = locations ? [...locations] : existing.details;
				existing.command = event.command ?? existing.command;
				existing.output = event.output ?? existing.output;
				existing.exitCode = event.exitCode ?? existing.exitCode;
				if (event.fileChanges?.length) {
					existing.fileChanges = event.fileChanges.map(change => {
						const edits = CleanSlateDiffService.computeDiff(change.beforeContent, change.afterContent);
						const stats = CleanSlateDiffService.computeLineChangeStats(change.beforeContent, change.afterContent);
						return { path: change.path, created: change.created, ...stats, beforeContent: change.beforeContent, afterContent: change.afterContent, diff: CleanSlateDiffService.renderUnifiedDiff(change.path, change.beforeContent, edits) };
					});
				}
			} else {
				const fileChanges = event.fileChanges?.map(change => {
					const edits = CleanSlateDiffService.computeDiff(change.beforeContent, change.afterContent);
					const stats = CleanSlateDiffService.computeLineChangeStats(change.beforeContent, change.afterContent);
					return { path: change.path, created: change.created, ...stats, beforeContent: change.beforeContent, afterContent: change.afterContent, diff: CleanSlateDiffService.renderUnifiedDiff(change.path, change.beforeContent, edits) };
				});
				run.timeline.push({ id: event.toolCallId, type: terminal ? 'terminal' : 'tool', toolCallId: event.toolCallId, toolName: event.kind, content: event.title, command: event.command, output: event.output, exitCode: event.exitCode, toolStatus: status, isStreaming: status === 'running', details: locations ? [...locations] : undefined, fileChanges });
			}
			// Use the shared discovery widget for ACP's semantic tool kinds.
			// Status-only updates retain the original kind and discovery identity.
			const block = existing ?? run.timeline.at(-1)!;
			block.externalTool = true;
			block.status = status;
			if (event.worker) {
				block.toolName = 'spawn_worker';
				block.content = `Worker: ${event.worker.name}`;
				block.details = [event.worker.prompt];
			}
			const kind = event.kind ?? block.toolName;
			if (kind === 'read' || kind === 'search') {
				const read = kind === 'read';
				block.id = status === 'failed' ? event.toolCallId : `group-activity-block-acp-${event.toolCallId}`;
				block.type = status === 'failed' ? 'tool' : 'file';
				block.toolName = kind;
				block.status = status === 'running' ? (read ? 'Analyzing...' : 'Exploring...') : status === 'failed' ? 'Failed' : read ? 'Analyzed' : 'Explored';
				block.fileCount = read ? Math.max(1, block.details?.length ?? 0) : 0;
				block.searchCount = read ? 0 : 1;
				block.details ??= [event.title ?? 'Tool'];
			}
			run.target ??= run.renderer.addMessage('', 'cleanSlate');
			run.renderer.renderJSONResponse({ response: run.text, timeline: run.timeline }, true, run.target);
			if (status !== 'running') { this.notifySessionChanged(session); }
			return;
		}
		if (event.type === 'plan') {
			const id = `acp-plan-${session.id}`;
			const content = event.entries.map(entry => `${entry.status}: ${entry.content}`).join('\n');
			const plan = run.timeline.find(block => block.id === id);
			if (plan) { plan.content = content; }
			else { run.timeline.push({ id, type: 'summary', summaryRole: 'progress', content }); }
			run.target ??= run.renderer.addMessage('', 'cleanSlate');
			run.renderer.renderJSONResponse({ response: run.text, timeline: run.timeline }, true, run.target);
			return;
		}
		if (event.type === 'status' && (event.status === 'completed' || event.status === 'cancelled' || event.status === 'failed')) {
			if (event.status !== 'completed') {
				for (const child of session.agent.listChildAgents()) {
					if (child.status === 'running' || child.status === 'queued') { session.agent.cancelChildAgent(child.id); }
				}
			}
			this.externalRuns.delete(event.cleanSlateSessionId);
			if (event.status === 'failed') {
				if (!run.text && run.timeline.length === 0) {
					run.timeline.push({ id: generateUuid(), type: 'summary', summaryRole: 'progress', content: `External agent stopped: ${event.detail || 'The agent process ended before responding.'}` });
				}
			}
			const completedFileChanges = this.externalFilesModifiedService.mergeFileChanges([], Array.from(run.fileChanges.values())
				.filter(change => change.beforeContent !== change.afterContent)
				.map(change => ({
					...change,
					...CleanSlateDiffService.computeLineChangeStats(change.beforeContent ?? '', change.afterContent ?? '')
				})));
			if (completedFileChanges.length > 0) {
				run.timeline.push({
					id: `external-files-modified-${event.cleanSlateSessionId}`,
					type: 'finish',
					status: event.status === 'completed' ? 'completed' : event.status,
					fileChanges: completedFileChanges,
					isStreaming: false
				});
			}
			if (run.text || run.timeline.length) {
				for (const block of run.timeline) {
					if (block.externalTool && block.toolStatus === 'running') {
						block.type = 'tool';
						block.status = 'interrupted';
						block.toolStatus = undefined;
					}
					block.isStreaming = false;
				}
				const response: ChatResponse = { response: run.text, timeline: run.timeline, transcriptStatus: event.status === 'completed' ? 'completed' : 'interrupted' };
				const renderPayload = stringifyCleanSlateTranscriptRenderPayload(response, false) ?? '';
				session.threadService.addMessage('assistant', run.text);
				session.threadService.setLastAssistantRenderPayload(renderPayload);
				run.target ??= run.renderer.addMessage('', 'cleanSlate');
				run.renderer.renderJSONResponse(response, false, run.target);
			}
			if (event.status === 'failed') {
				run.reject(new Error(event.detail || 'External agent failed.'));
			} else {
				run.resolve(event.status);
			}
		}
	}

	private beginExternalPostQuestionSegment(run: { renderer: IResponseRenderer; target?: HTMLElement; text: string; timeline: InteractionBlock[]; resumeAfterQuestion?: boolean }): void {
		run.resumeAfterQuestion = false;
		if (run.target && (run.text || run.timeline.length)) {
			for (const block of run.timeline) {
				block.isStreaming = false;
			}
			run.renderer.renderJSONResponse({ response: run.text, timeline: run.timeline }, false, run.target);
		}
		run.target = undefined;
		run.text = '';
		run.timeline = [];
	}

	private async executeExternalHostTool(event: Extract<IExternalAgentEvent, { type: 'host_tool' }>): Promise<void> {
		const abort = new AbortController();
		this.externalHostCalls.set(event.requestId, abort);
		const run = this.externalRuns.get(event.cleanSlateSessionId);
		const hostBlock = run?.timeline.findLast(block => block.type === 'tool' && block.content?.match(/^cleanslate-ide[_:]([a-z_]+)/i)?.[1] === event.name);
		const showApprovalState = (waiting: boolean) => {
			if (!run || !hostBlock || !this.externalRuns.has(event.cleanSlateSessionId)) { return; }
			hostBlock.awaitingApproval = waiting;
			if (run.target) { run.renderer.renderJSONResponse({ response: run.text, timeline: run.timeline }, true, run.target); }
		};
		try {
			const session = this.sessions.get(event.cleanSlateSessionId) ?? this.getAuxiliaryChat(event.cleanSlateSessionId);
			if (!session || !this.externalRuns.has(session.id) || !this.externalHostToolNames.has(event.name)
				|| (event.name !== 'cleanslate_context' && !session.agent.getTools().some(tool => tool.name === event.name))) {
				throw new Error('This IDE tool is unavailable for the current agent response.');
			}
			if (event.name === 'cleanslate_context') {
				await this.cleanSlateMainService.respondToExternalAgentHostTool({ ownerId: this.providerId, requestId: event.requestId, result: {
					application: 'CleanSlate', sessionId: session.id, surface: this.surface,
					...(session.sideChatKind === 'browser' ? { conversation: 'browser' } : { workspace: session.workDir || session.projectRoot, planMode: session.planMode }),
					tools: session.agent.getTools().filter(tool => this.externalHostToolNames.has(tool.name)).map(tool => tool.name),
					guidance: session.sideChatKind === 'browser' ? 'Use the connected browser tools for this conversation. Browser tools require user approval.' : 'Use browser_open to open pages inside CleanSlate. Shell open commands launch the system browser. IDE tool access requires user approval.'
				} });
				return;
			}
			if (event.name === 'ask_question') {
				const question = normalizePlanningQuestion(event.input);
				if (!question) { throw new Error('A question and answer options are required.'); }
				if (this.externalQuestions.has(session.id)) { throw new Error('This chat already has a pending question.'); }
				const answer = await new Promise<string>((resolve, reject) => {
					const cancel = () => {
						this.externalQuestions.delete(session.id);
						this._onDidChangeState.fire();
						reject(new Error('The question was cancelled.'));
					};
					if (abort.signal.aborted) { cancel(); return; }
					abort.signal.addEventListener('abort', cancel, { once: true });
					this.externalQuestions.set(session.id, { question, cancel: () => abort.abort(), resolve: value => { abort.signal.removeEventListener('abort', cancel); resolve(value); } });
					this._onDidChangeState.fire();
				});
				await this.cleanSlateMainService.respondToExternalAgentHostTool({ ownerId: this.providerId, requestId: event.requestId, result: { answer } });
				return;
			}
			const approvalId = `external-host-${event.requestId}`;
			const rejectApproval = () => this.commandApprovalService.reject(approvalId);
			abort.signal.addEventListener('abort', rejectApproval, { once: true });
			let approved = false;
			try {
				if (abort.signal.aborted) { throw new Error('IDE tool request cancelled.'); }
				showApprovalState(true);
				approved = await this.commandApprovalService.requestApproval({
					id: approvalId, sessionId: session.id, toolName: event.name, toolCallId: event.requestId,
					command: `${event.name} ${JSON.stringify(event.input)}`,
					cwd: session.workDir || session.projectRoot,
					reason: session.sideChatKind === 'browser' ? 'The external agent requests access to this chat’s browser. Review the arguments before allowing access.' : 'The external agent requests access to this chat’s IDE tools. Review the arguments before allowing access.'
				});
			} finally { abort.signal.removeEventListener('abort', rejectApproval); showApprovalState(false); }
			if (abort.signal.aborted || !approved || !this.externalRuns.has(session.id)) { throw new Error('IDE tool request cancelled.'); }
			let result: unknown;
			const input = event.name === 'wait_worker' ? { ...event.input, timeout_ms: Math.min(typeof event.input.timeout_ms === 'number' ? Math.max(0, event.input.timeout_ms) : 30000, 30000) } : event.input;
			for await (const part of session.agent.executeTool(event.name, input, event.requestId, abort.signal)) {
				if (abort.signal.aborted) { throw new Error('IDE tool request cancelled.'); }
				if (part.type === 'tool_result') { result = part.result; }
			}
			await this.cleanSlateMainService.respondToExternalAgentHostTool({ ownerId: this.providerId, requestId: event.requestId, result });
		} catch (error) {
			await this.cleanSlateMainService.respondToExternalAgentHostTool({ ownerId: this.providerId, requestId: event.requestId, error: error instanceof Error ? error.message : String(error) }).catch(() => undefined);
		} finally { this.externalHostCalls.delete(event.requestId); }
	}

	/** Services scoped to one folder, so an agent there does not see another project's files. */
	private createFolderServices(metadata: Required<ICleanSlateSessionWorkspaceMetadata>, store: DisposableStore, browserChat = false): { instantiationService: IInstantiationService; workspaceContextService: IWorkspaceContextService } {
		const workspaceContextService = new CleanSlateSessionWorkspaceContextService(this.workspaceContextService, metadata);
		const contextService = new CleanSlateSessionContextService(this.cleanSlateContextService, workspaceContextService, browserChat);
		const instantiationService = this.instantiationService.createChild(
			new ServiceCollection(
				[IWorkspaceContextService, workspaceContextService],
				[ICleanSlateContextService, contextService],
				[ICleanSlateIndexService, new SyncDescriptor(CleanSlateIndexServiceProxy)]
			),
			store
		);
		return { instantiationService, workspaceContextService };
	}

    private createLiveSession(
        sessionId: string = this.createSessionId(),
        planMode = false,
        reasoningLevel: CleanSlateReasoningLevel = 'low',
		metadata: ICleanSlateSessionWorkspaceMetadata & Partial<Pick<ICleanSlateLiveSession, 'parentSessionId' | 'createdAt' | 'status' | 'title'>> = {},
		externalAgent?: IExternalAgentConfig,
        browserChat = false
    ): ICleanSlateLiveSession {
		const workspaceMetadata = this.normalizeWorkspaceMetadata(metadata);
		const instantiationStore = new DisposableStore();
		const { instantiationService: sessionInstantiationService, workspaceContextService } = this.createFolderServices(workspaceMetadata, instantiationStore, browserChat);
        const threadService = new CleanSlateThreadService();
        const taskSessionService = new CleanSlateTaskSessionService();
        let agent: CleanSlateAgent;

        try {
            // @ts-ignore: Argument count mismatch due to decorated properties
            agent = sessionInstantiationService.createInstance(CleanSlateAgent, threadService, taskSessionService);
            agent.setSessionId(sessionId);
            agent.setToolSurface(this.surface);
            agent.setBrowserChatMode(browserChat);
            agent.setFolderInstantiation((folder, store) => this.createFolderServices(this.normalizeWorkspaceMetadata({
                workspaceId: folder.toString(), projectRoot: folder.toString(), workDir: folder.fsPath, workspaceName: basename(folder)
            }), store).instantiationService);
            // The agent's injected IWorkspaceContextService is the session-scoped override; give it
            // the real IDE-open workspace too so tools can tell same-project from cross-project
            // before revealing files/artifacts in the editor.
            if (!browserChat) { agent.setIdeWorkspaceContextService(this.workspaceContextService); }
        } catch (error) {
            instantiationStore.dispose();
            console.error('%c[CleanSlate] %cAgent Instantiation Failed!', 'color: #EF4444; font-weight: bold;', 'color: inherit;', error);
            throw error;
        }

        const controller = new CleanSlateChatController(
            this.codeEditorService,
            this.editCodeService,
            this.notificationService,
            agent,
            threadService,
            taskSessionService,
            workspaceContextService,
            sessionId,
            this.commandApprovalService
        );

        let liveSession: ICleanSlateLiveSession | undefined;
        const threadHistoryListener = threadService.onDidChangeHistory(() => {
            if (liveSession) {
                this.notifySessionChanged(liveSession);
            }
        });
        const controllerStateListener = controller.onDidChangeState(() => {
            if (liveSession) {
                this.notifySessionChanged(liveSession);
            }
        });
		const childAgentListener = agent.onDidChangeChildAgent(event => {
			if (liveSession) { this.presentChildAgentEvent(liveSession, event); }
		});
		instantiationStore.add(childAgentListener);

        liveSession = {
            id: sessionId,
            parentSessionId: metadata.parentSessionId,
            createdAt: metadata.createdAt ?? Date.now(),
            workspaceId: workspaceMetadata.workspaceId,
            projectRoot: workspaceMetadata.projectRoot,
            workDir: workspaceMetadata.workDir,
            workspaceName: workspaceMetadata.workspaceName,
            threadService,
            taskSessionService,
            agent,
            controller,
            instantiationStore,
            title: metadata.title,
            planMode,
            reasoningLevel,
            transcriptHistory: [],
            status: metadata.status ?? 'starting',
            threadHistoryListener,
			controllerStateListener,
			runtime: externalAgent ? 'external' : 'native',
			externalAgent
        };

        return liveSession;
    }

    private createLiveSessionFromSnapshot(snapshot: ICleanSlateSessionSnapshot, fromLiveUpdate = false): ICleanSlateLiveSession {
        const executionState = normalizeCleanSlateSessionExecutionState(snapshot);
        const session = this.createLiveSession(snapshot.id, executionState.planMode, executionState.reasoningLevel, {
            parentSessionId: snapshot.parentSessionId,
            createdAt: snapshot.createdAt,
            workspaceId: snapshot.workspaceId,
            projectRoot: snapshot.projectRoot,
            workDir: snapshot.workDir,
            workspaceName: snapshot.workspaceName,
            status: this.getRestoredSessionStatus(snapshot.status),
            title: this.deriveStableTitleText('', snapshot.history) || snapshot.title
		}, snapshot.externalAgent);
		session.externalAgentSessionId = snapshot.externalAgentSessionId;
        session.threadService.setHistory(this.snapshotCodec.cloneHistoryWithTranscriptImages(snapshot.history, snapshot.transcript));
        session.transcriptHistory = this.snapshotCodec.cloneTranscript(snapshot.transcript?.length ? snapshot.transcript : deriveCleanSlateTranscriptFromHistory(snapshot.history));
        session.taskSessionService.restoreStateSnapshot(this.snapshotCodec.cloneObject(snapshot.taskState ?? snapshot.threadState), { markActiveTaskInterrupted: !fromLiveUpdate });
		session.agent.restoreRuntimeSnapshot(this.snapshotCodec.cloneObject(snapshot.agentRuntimeState));
        session.agentDefinition = snapshot.agent;
        session.agent.setSessionId(session.id);
        session.agent.setAgentDefinition(snapshot.agent);
        return session;
    }

    private ensureSessionTitle(
        session: ICleanSlateLiveSession,
        activeObjective?: string,
        history?: readonly { role: string; content: string }[]
    ): string {
        if (session.title && !this.isPlaceholderTitle(session.title)) {
            return session.title;
        }

        const titleText = this.deriveStableTitleText(
            activeObjective ?? session.taskSessionService.getRunSummary().objective ?? '',
            history ?? session.threadService.getRawHistoryReference()
        );
        if (titleText) {
            session.title = titleText.length > 90 ? `${titleText.slice(0, 90)}...` : titleText;
            return session.title;
        }

        return session.title ?? 'Agent';
    }

    private deriveStableTitleText(activeObjective: string, history: readonly { role: string; content: string }[]): string {
        const firstUserMessage = history.filter(message => message.role === 'user').map(message => externalAgentDisplayText(message.content)).find(content => content.trim()) ?? '';
        return normalizeCleanSlateVisibleWhitespace(getCleanSlateVisibleUserRequestText(firstUserMessage || externalAgentDisplayText(activeObjective)));
    }

    private isPlaceholderTitle(title: string): boolean {
        const normalized = externalAgentDisplayText(title).trim().toLowerCase();
        return !normalized || normalized === 'agent' || normalized === 'untitled chat';
    }

	private createSessionScopedRenderer(session: ICleanSlateLiveSession, renderer: IResponseRenderer, forceVisible = false): IResponseRenderer {
		const isVisible = () => (forceVisible || this.isActiveSession(session))
            && (renderer as IResponseRenderer & { isVisible?: () => boolean }).isVisible?.() !== false;
        const visibleTargets = new WeakMap<HTMLElement, HTMLElement>();
        const findTranscriptMessageElement = (renderer as IResponseRenderer & {
            findTranscriptMessageElement?: (transcriptId: string) => HTMLElement | undefined;
        }).findTranscriptMessageElement?.bind(renderer);
        // Painting and durability have different latency requirements. Keep the
        // visible transcript frame-paced, while persisting only the latest payload
        // in each short window. A settled render always flushes synchronously.
        const pendingStreamingPayloads = new Map<string, ChatResponse>();
        let streamingPayloadTimer: ReturnType<typeof setTimeout> | undefined;
        const persistExistingTranscriptPayload = (transcriptId: string, data: ChatResponse, isStreaming: boolean, emitStateChange: boolean): void => {
            const renderPayload = stringifyCleanSlateTranscriptRenderPayload(data, isStreaming, { preserveStreamingState: isStreaming });
            if (renderPayload) {
                this.updateTranscriptMessageForSession(session, transcriptId, { renderPayload }, emitStateChange);
            }
        };
        const flushStreamingPayloads = (): void => {
            streamingPayloadTimer = undefined;
            const pending = [...pendingStreamingPayloads];
            pendingStreamingPayloads.clear();
            for (const [transcriptId, data] of pending) {
                persistExistingTranscriptPayload(transcriptId, data, true, false);
            }
        };
        const queueStreamingPayload = (transcriptId: string, data: ChatResponse): void => {
            pendingStreamingPayloads.set(transcriptId, data);
            if (streamingPayloadTimer !== undefined) {
                return;
            }
            streamingPayloadTimer = setTimeout(flushStreamingPayloads, CLEANSLATE_STREAMING_TRANSCRIPT_SAVE_INTERVAL_MS);
        };
        const removePendingStreamingPayload = (transcriptId: string): void => {
            pendingStreamingPayloads.delete(transcriptId);
            if (pendingStreamingPayloads.size === 0 && streamingPayloadTimer !== undefined) {
                clearTimeout(streamingPayloadTimer);
                streamingPayloadTimer = undefined;
            }
        };

        return {
            addMessage: (text: string, role: 'user' | 'cleanSlate', images?: string[]): HTMLElement => {
				const element = isVisible()
                    ? renderer.addMessage(text, role, images)
                    : this.createDetachedMessageElement(role);
                const transcriptId = this.recordTranscriptMessageForSession(session, {
                    role: role === 'cleanSlate' ? 'assistant' : role,
                    content: text,
                    images
                });
                if (transcriptId) {
                    element.dataset.cleanSlateTranscriptId = transcriptId;
                }
                return element;
            },
            addUserSelectionMessage: (display, images?: string[]): HTMLElement => {
				const element = isVisible() && renderer.addUserSelectionMessage
                    ? renderer.addUserSelectionMessage(display, images)
                    : this.createDetachedMessageElement('user');
                const content = [display.label, display.command].filter(Boolean).join(' ');
                const transcriptId = this.recordTranscriptMessageForSession(session, {
                    role: 'user',
                    content,
                    images,
                    renderPayload: stringifyCleanSlateUserSelectionDisplay(display)
                });
                if (transcriptId) {
                    element.dataset.cleanSlateTranscriptId = transcriptId;
                }
                return element;
            },
            addSystemConfirmation: (title: string, message: string, icon?: string): HTMLElement => {
				return isVisible()
                    ? renderer.addSystemConfirmation(title, message, icon)
                    : document.createElement('div');
            },
			showTransportRetry: (status): void => {
				if (isVisible()) {
					renderer.showTransportRetry(status);
				}
			},
			clearTransportRetry: (): void => {
				if (isVisible()) {
					renderer.clearTransportRetry();
				}
			},
			addModelTerminated: (message, onContinue): HTMLElement => {
				return isVisible()
					? renderer.addModelTerminated(message, onContinue)
					: document.createElement('div');
			},
            renderJSONResponse: (data, isStreaming, targetMessage) => {
                let renderTarget = targetMessage;
				if (isVisible()) {
                    const transcriptId = targetMessage?.dataset.cleanSlateTranscriptId;
                    const restoredTarget = transcriptId ? findTranscriptMessageElement?.(transcriptId) : undefined;
                    if (restoredTarget) {
                        renderTarget = restoredTarget;
                        if (targetMessage) {
                            visibleTargets.set(targetMessage, restoredTarget);
                        }
                    } else if (targetMessage && !targetMessage.isConnected) {
                        const existingVisibleTarget = visibleTargets.get(targetMessage);
                        if (existingVisibleTarget?.isConnected) {
                            renderTarget = existingVisibleTarget;
                        } else {
                            renderTarget = renderer.addMessage('', 'cleanSlate');
                            if (transcriptId) {
                                renderTarget.dataset.cleanSlateTranscriptId = transcriptId;
                            }
                            visibleTargets.set(targetMessage, renderTarget);
                        }
                    }
                    renderer.renderJSONResponse(data, isStreaming, renderTarget);
                }

                const existingTranscriptId = targetMessage?.dataset.cleanSlateTranscriptId ?? renderTarget?.dataset.cleanSlateTranscriptId;
                if (existingTranscriptId) {
                    if (isStreaming) {
                        queueStreamingPayload(existingTranscriptId, data);
                    } else {
                        removePendingStreamingPayload(existingTranscriptId);
                        persistExistingTranscriptPayload(existingTranscriptId, data, false, true);
                    }
                    return;
                }

                const renderPayload = stringifyCleanSlateTranscriptRenderPayload(data, isStreaming, { preserveStreamingState: isStreaming });
                if (!renderPayload) {
                    return;
                }

                const transcriptId = this.recordTranscriptMessageForSession(session, {
                    role: 'assistant',
                    content: '',
                    renderPayload
                });
                if (transcriptId) {
                    if (targetMessage) {
                        targetMessage.dataset.cleanSlateTranscriptId = transcriptId;
                    }
                    if (renderTarget) {
                        renderTarget.dataset.cleanSlateTranscriptId = transcriptId;
                    }
                }
            },
            removeStreamingPlaceholders: () => {
				if (isVisible()) {
                    renderer.removeStreamingPlaceholders();
                }
            },
            scrollToBottom: () => {
				if (isVisible()) {
                    renderer.scrollToBottom();
                }
            }
        };
    }

    private createDetachedMessageElement(role: 'user' | 'cleanSlate'): HTMLElement {
        const element = document.createElement('div');
        element.className = `cleanSlate-chat-message ${role}`;
        return element;
    }

    private clearActiveSessionSnapshot(): void {
        if (this.surface === 'agentManager') {
            return;
        }
        this.storageService.remove(CLEANSLATE_ACTIVE_SESSION_STORAGE_KEY, StorageScope.WORKSPACE);
        this.pendingActiveSessionSave = undefined;
        this.persistenceQueue = this.persistenceQueue
            .catch(() => undefined)
            .then(() => this.cleanSlateMainService.clearActiveThreadSession(this.getWorkspaceId()))
            .catch(error => console.warn('[CleanSlate] Failed to clear persisted active session:', error));
    }

    private loadActiveSessionSnapshot(): ICleanSlateSessionSnapshot | undefined {
        const raw = this.storageService.get(CLEANSLATE_ACTIVE_SESSION_STORAGE_KEY, StorageScope.WORKSPACE);
        if (!raw) {
            return undefined;
        }

        try {
            const parsed = JSON.parse(raw);
            if (!parsed
                || isCleanSlateBrowserChatSession(parsed)
                || !Array.isArray(parsed.history)
                || typeof parsed.id !== 'string'
                || typeof parsed.title !== 'string'
                || typeof parsed.savedAt !== 'number'
            ) {
                return undefined;
            }

            const workspaceName = this.getWorkspaceName();
            if (parsed.workspaceName && workspaceName && parsed.workspaceName !== workspaceName) {
                return undefined;
            }

            const executionState = normalizeCleanSlateSessionExecutionState(parsed);
            const snapshot: ICleanSlateSessionSnapshot = {
                id: parsed.id,
                parentSessionId: typeof parsed.parentSessionId === 'string' ? parsed.parentSessionId : undefined,
                createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : parsed.savedAt,
                title: parsed.title,
                savedAt: parsed.savedAt,
                updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : parsed.savedAt,
                workspaceId: typeof parsed.workspaceId === 'string' ? parsed.workspaceId : this.getWorkspaceId(),
                projectRoot: typeof parsed.projectRoot === 'string' ? parsed.projectRoot : this.getProjectRoot(),
                workDir: typeof parsed.workDir === 'string' ? parsed.workDir : this.getWorkDir(),
                status: this.getRestoredSessionStatus(isCleanSlateSessionState(parsed.status) ? parsed.status : undefined),
                sessionKey: typeof parsed.sessionKey === 'string' ? parsed.sessionKey : parsed.id,
                history: this.snapshotCodec.cloneHistory(parsed.history),
                transcript: Array.isArray(parsed.transcript)
                    ? this.snapshotCodec.cloneTranscript(parsed.transcript)
                    : deriveCleanSlateTranscriptFromHistory(parsed.history),
                transcriptVersion: typeof parsed.transcriptVersion === 'number' ? parsed.transcriptVersion : undefined,
                taskState: this.snapshotCodec.cloneObject(parsed.taskState),
                threadState: this.snapshotCodec.cloneObject(parsed.threadState),
                planMode: executionState.planMode,
                reasoningLevel: executionState.reasoningLevel,
                agent: parsed.agent,
                workspaceName: parsed.workspaceName,
                isGenerating: false
            };
            return this.hasVisibleSessionContent(snapshot) && !this.isDeletedSessionSnapshot(snapshot) ? snapshot : undefined;
        } catch {
            return undefined;
        }
    }

    private getWorkspaceName(): string | undefined {
        return this.workspaceContextService.getWorkspace().folders[0]?.name;
    }

    private getWorkspaceId(): string {
        const workspace = this.workspaceContextService.getWorkspace();
        const projectRoot = this.getProjectRoot();
        if (projectRoot) {
            return projectRoot;
        }
        if (workspace.folders.length === 0) {
            return 'no-project';
        }
        return workspace.id || this.getWorkspaceName() || 'default';
    }

    private getProjectRoot(): string | undefined {
        return this.workspaceContextService.getWorkspace().folders[0]?.uri.toString();
    }

    private getWorkDir(): string | undefined {
        return this.workspaceContextService.getWorkspace().folders[0]?.uri.fsPath;
    }

    private normalizeWorkspaceMetadata(metadata: ICleanSlateSessionWorkspaceMetadata): Required<ICleanSlateSessionWorkspaceMetadata> {
        const hasExplicitMetadata = this.hasExplicitWorkspaceMetadata(metadata);
        const isNoProject = this.isNoProjectWorkspaceMetadata(metadata);
        const projectRoot = isNoProject
            ? ''
            : metadata.projectRoot ?? (hasExplicitMetadata ? '' : this.getProjectRoot() ?? '');
        const workDir = isNoProject
            ? ''
            : metadata.workDir ?? (hasExplicitMetadata ? this.resolveWorkspaceUri(projectRoot)?.fsPath ?? '' : this.getWorkDir() ?? this.resolveWorkspaceUri(projectRoot)?.fsPath ?? '');
        const workspaceName = metadata.workspaceName
            ?? (hasExplicitMetadata ? undefined : this.getWorkspaceName())
            ?? this.resolveWorkspaceName(projectRoot, workDir);
        const workspaceId = metadata.workspaceId?.trim()
            || projectRoot.trim()
            || workDir.trim()
            || (hasExplicitMetadata ? 'no-project' : this.getWorkspaceId());
        return {
            workspaceId,
            projectRoot,
            workDir,
            workspaceName
        };
    }

    private hasExplicitWorkspaceMetadata(metadata: ICleanSlateSessionWorkspaceMetadata): boolean {
        return metadata.workspaceId !== undefined
            || metadata.projectRoot !== undefined
            || metadata.workDir !== undefined
            || metadata.workspaceName !== undefined;
    }

    private isNoProjectWorkspaceMetadata(metadata: ICleanSlateSessionWorkspaceMetadata): boolean {
        const workspaceId = metadata.workspaceId?.trim().toLowerCase();
        const workspaceName = metadata.workspaceName?.trim().toLowerCase();
        return workspaceId === 'no-project' || workspaceName === 'no project';
    }

    private resolveWorkspaceUri(projectRoot: string | undefined): URI | undefined {
        const trimmed = projectRoot?.trim();
        if (!trimmed) {
            return undefined;
        }
        try {
            const uri = URI.parse(trimmed);
            if (uri.scheme) {
                return uri;
            }
        } catch {
            // Fall through to local path handling.
        }
        return this.isAbsolutePathLike(trimmed) ? URI.file(trimmed) : undefined;
    }

    private resolveWorkspaceName(projectRoot: string | undefined, workDir: string | undefined): string {
        const trimmedWorkDir = workDir?.trim();
        const uri = this.resolveWorkspaceUri(projectRoot)
            ?? (trimmedWorkDir && this.isAbsolutePathLike(trimmedWorkDir) ? URI.file(trimmedWorkDir) : undefined);
        return uri ? basename(uri) : 'No project';
    }

    private isAbsolutePathLike(value: string): boolean {
        return value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value);
    }

    private getEffectiveTranscriptHistory(session: ICleanSlateLiveSession): ICleanSlateTranscriptMessage[] {
        return session.transcriptHistory.length > 0
            ? session.transcriptHistory
            : deriveCleanSlateTranscriptFromHistory(session.threadService.getRawHistoryReference());
    }

    private createSessionId(): string {
        return generateUuid();
    }

    private createTranscriptMessageId(): string {
        return `transcript-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    }

    private delay(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    private async initializePersistentActiveSession(storageSession: ICleanSlateSessionSnapshot | undefined): Promise<void> {
        const revisionAtStart = this.activeSessionRevision;
        try {
            const persisted = await this.cleanSlateMainService.loadActiveThreadSession(this.getWorkspaceId());
            if (this.activeSessionRevision !== revisionAtStart) {
                return;
            }
            if (!this.isCurrentHistoryStill(storageSession)) {
                return;
            }
            const dbSession = this.fromPersistedSession(persisted);
            if (dbSession) {
                const storageTime = storageSession?.savedAt ?? 0;
                const dbTime = persisted?.updatedAt ?? dbSession.savedAt;
                if (!storageSession || dbTime >= storageTime) {
                    this.restoreSession(dbSession);
                    return;
                }
            }

            if (storageSession && storageSession.history.length > 0) {
                this.queueActiveSessionSave(storageSession);
            }
        } catch (error) {
            console.warn('[CleanSlate] Failed to initialize persisted active session:', error);
        }
    }

    private queueActiveSessionSave(snapshot: ICleanSlateSessionSnapshot): void {
        this.pendingActiveSessionSave = snapshot;
        if (this.activeSessionSaveScheduled) {
            return;
        }

        this.activeSessionSaveScheduled = true;
        this.persistenceQueue = this.persistenceQueue
            .catch(() => undefined)
            .then(() => this.delay(CLEANSLATE_ACTIVE_SESSION_SAVE_DEBOUNCE_MS))
            .then(() => this.flushActiveSessionSaveLoop())
            .catch(error => console.warn('[CleanSlate] Failed to persist active session:', error));
    }

    private async flushActiveSessionSaveLoop(): Promise<void> {
        try {
            while (this.pendingActiveSessionSave) {
                const snapshot = this.pendingActiveSessionSave;
                this.pendingActiveSessionSave = undefined;
                if (this.isDeletedSessionSnapshot(snapshot) || !this.hasVisibleSessionContent(snapshot)) {
                    continue;
                }
                await this.cleanSlateMainService.saveActiveThreadSession(this.getSnapshotWorkspaceId(snapshot), this.toPersistedSession(snapshot));
            }
        } finally {
            this.activeSessionSaveScheduled = false;
            if (this.pendingActiveSessionSave) {
                this.queueActiveSessionSave(this.pendingActiveSessionSave);
            }
        }
    }

    private toPersistedSession(snapshot: ICleanSlateSessionSnapshot): ICleanSlatePersistedSession {
        const executionState = normalizeCleanSlateSessionExecutionState(snapshot);
        return {
            id: snapshot.id,
            parentSessionId: snapshot.parentSessionId,
            createdAt: snapshot.createdAt,
            title: snapshot.title,
            savedAt: snapshot.savedAt,
            updatedAt: Date.now(),
            workspaceId: snapshot.workspaceId,
            projectRoot: snapshot.projectRoot,
            workDir: snapshot.workDir,
            status: this.getRestoredSessionStatus(snapshot.status),
            isGenerating: undefined,
            sessionKey: snapshot.sessionKey,
            workspaceName: snapshot.workspaceName,
            planMode: executionState.planMode,
            reasoningLevel: executionState.reasoningLevel,
            history: this.snapshotCodec.cloneHistory(snapshot.history),
            transcript: this.snapshotCodec.cloneTranscript(snapshot.transcript?.length ? snapshot.transcript : deriveCleanSlateTranscriptFromHistory(snapshot.history)),
            transcriptVersion: snapshot.transcriptVersion ?? 1,
            taskState: this.snapshotCodec.cloneObject(snapshot.taskState),
            threadState: this.snapshotCodec.cloneObject(snapshot.threadState),
			agentRuntimeState: this.snapshotCodec.cloneObject(snapshot.agentRuntimeState),
			agent: this.snapshotCodec.cloneObject(snapshot.agent),
			runtime: snapshot.externalAgent ? 'external' : snapshot.runtime,
			externalAgent: snapshot.externalAgent,
			externalAgentSessionId: snapshot.externalAgentSessionId
        };
    }

    private getSnapshotWorkspaceId(snapshot: ICleanSlateSessionSnapshot): string {
        return snapshot.projectRoot?.trim()
            || snapshot.workDir?.trim()
            || snapshot.workspaceId?.trim()
            || this.getWorkspaceId();
    }

    private fromPersistedSession(session: ICleanSlatePersistedSession | undefined): ICleanSlateSessionSnapshot | undefined {
        if (!session
            || isCleanSlateBrowserChatSession(session)
            || typeof session.id !== 'string'
            || typeof session.title !== 'string'
            || typeof session.savedAt !== 'number'
            || !Array.isArray(session.history)
        ) {
            return undefined;
        }

        const executionState = normalizeCleanSlateSessionExecutionState(session);
        const snapshot: ICleanSlateSessionSnapshot = {
            id: session.id,
            parentSessionId: typeof session.parentSessionId === 'string' ? session.parentSessionId : undefined,
            createdAt: typeof session.createdAt === 'number' ? session.createdAt : session.savedAt,
            title: session.title,
            savedAt: session.updatedAt ?? session.savedAt,
            updatedAt: session.updatedAt ?? session.savedAt,
            workspaceId: typeof session.workspaceId === 'string' ? session.workspaceId : this.getWorkspaceId(),
            projectRoot: typeof session.projectRoot === 'string' ? session.projectRoot : this.getProjectRoot(),
            workDir: typeof session.workDir === 'string' ? session.workDir : this.getWorkDir(),
            status: this.getRestoredSessionStatus(isCleanSlateSessionState(session.status) ? session.status : undefined),
            sessionKey: typeof session.sessionKey === 'string' ? session.sessionKey : session.id,
            history: this.snapshotCodec.cloneHistory(session.history),
            transcript: Array.isArray(session.transcript)
                ? this.snapshotCodec.cloneTranscript(session.transcript)
                : deriveCleanSlateTranscriptFromHistory(session.history),
            transcriptVersion: typeof session.transcriptVersion === 'number' ? session.transcriptVersion : undefined,
            taskState: this.snapshotCodec.cloneObject(session.taskState) as ICleanSlateSessionSnapshot['taskState'],
            threadState: this.snapshotCodec.cloneObject(session.threadState) as ICleanSlateSessionSnapshot['threadState'],
			agentRuntimeState: this.snapshotCodec.cloneObject(session.agentRuntimeState) as ICleanSlateSessionSnapshot['agentRuntimeState'],
            planMode: executionState.planMode,
            reasoningLevel: executionState.reasoningLevel,
            agent: this.snapshotCodec.cloneObject(session.agent) as AgentDefinition | undefined,
            workspaceName: session.workspaceName,
			isGenerating: false,
			runtime: session.externalAgent ? 'external' : session.runtime,
			externalAgent: session.externalAgent,
			externalAgentSessionId: session.externalAgentSessionId
        };
        return this.hasVisibleSessionContent(snapshot) && !this.isDeletedSessionSnapshot(snapshot) ? snapshot : undefined;
    }

    private isDeletedSessionSnapshot(snapshot: ICleanSlateSessionSnapshot): boolean {
        const sessionTime = snapshot.updatedAt ?? snapshot.savedAt ?? snapshot.createdAt;
        return this.deletedSessionIds.has(snapshot.id)
            || isCleanSlateSessionDeletedByGlobalCutoff(this.deletedBefore, sessionTime)
            || isCleanSlateSessionDeletedByProjectCutoff(this.deletedProjectCutoffs, this.getSessionProjectValues(snapshot), sessionTime);
    }

    private getSessionProjectValues(snapshot: ICleanSlateSessionSnapshot): string[] {
        return [
            snapshot.projectRoot,
            snapshot.workDir,
            snapshot.workspaceId,
            snapshot.workspaceName
        ].filter((value): value is string => !!value?.trim());
    }

    private isCurrentHistoryStill(storageSession: ICleanSlateSessionSnapshot | undefined): boolean {
        return this.snapshotCodec.areHistoriesEqual(
            this.activeSession.threadService.getRawHistoryReference(),
            storageSession?.history ?? []
        );
    }

}

/**
 * Session boundary for host editor context. Agent Manager can keep project A
 * open in the IDE while a thread operates on project B; the global context
 * service still reports project A's active/open editors. Filter that host state
 * through the session-scoped workspace before it reaches prompts or tools.
 */
export class CleanSlateSessionContextService implements ICleanSlateContextService {
    declare readonly _serviceBrand: undefined;

    constructor(
        private readonly fallback: ICleanSlateContextService,
        private readonly workspaceContextService: IWorkspaceContextService,
        private readonly browserChat = false
    ) { }

    async getContext(): Promise<ICleanSlateContext> {
        if (this.browserChat) { return { activeFile: undefined, openFiles: [] }; }
        const context = await this.fallback.getContext();
        const activeFile = context.activeFile && this.workspaceContextService.isInsideWorkspace(context.activeFile.uri)
            ? context.activeFile
            : undefined;
        const openFiles = context.openFiles.filter(file => this.workspaceContextService.isInsideWorkspace(file.uri));
        return { activeFile, openFiles };
    }
}

class CleanSlateSessionWorkspaceContextService implements IWorkspaceContextService {
    declare readonly _serviceBrand: undefined;

    readonly onDidChangeWorkbenchState: Event<WorkbenchState>;
    readonly onDidChangeWorkspaceName: Event<void>;
    readonly onWillChangeWorkspaceFolders: Event<IWorkspaceFoldersWillChangeEvent>;
    readonly onDidChangeWorkspaceFolders: Event<IWorkspaceFoldersChangeEvent>;
    private readonly workspace: IWorkspace;

    constructor(
        private readonly fallback: IWorkspaceContextService,
        metadata: Required<ICleanSlateSessionWorkspaceMetadata>
    ) {
        this.onDidChangeWorkbenchState = fallback.onDidChangeWorkbenchState;
        this.onDidChangeWorkspaceName = fallback.onDidChangeWorkspaceName;
        this.onWillChangeWorkspaceFolders = fallback.onWillChangeWorkspaceFolders;
        this.onDidChangeWorkspaceFolders = fallback.onDidChangeWorkspaceFolders;
        this.workspace = this.createWorkspace(metadata);
    }

    getCompleteWorkspace(): Promise<IWorkspace> {
        return Promise.resolve(this.workspace);
    }

    getWorkspace(): IWorkspace {
        return this.workspace;
    }

    getWorkbenchState(): WorkbenchState {
        return this.workspace.folders.length > 0 ? WorkbenchState.FOLDER : this.fallback.getWorkbenchState();
    }

    getWorkspaceFolder(resource: URI): IWorkspaceFolder | null {
        return this.workspace.folders.find(folder => isEqualOrParent(resource, folder.uri)) ?? null;
    }

    isCurrentWorkspace(workspaceIdOrFolder: IWorkspaceIdentifier | ISingleFolderWorkspaceIdentifier | URI): boolean {
        if (URI.isUri(workspaceIdOrFolder)) {
            return this.workspace.folders.some(folder => folder.uri.toString() === workspaceIdOrFolder.toString());
        }
        return workspaceIdOrFolder.id === this.workspace.id;
    }

    isInsideWorkspace(resource: URI): boolean {
        return this.getWorkspaceFolder(resource) !== null;
    }

    private createWorkspace(metadata: Required<ICleanSlateSessionWorkspaceMetadata>): IWorkspace {
        const folderUri = this.resolveFolderUri(metadata);
        const folders = folderUri ? [this.createFolder(folderUri, metadata.workspaceName)] : [];
        return {
            id: metadata.workspaceId,
            folders,
            transient: true,
            configuration: null
        };
    }

    private createFolder(uri: URI, name: string): IWorkspaceFolder {
        return {
            uri,
            name: name || basename(uri),
            index: 0,
            toResource: relativePath => joinPath(uri, relativePath)
        };
    }

    private resolveFolderUri(metadata: Required<ICleanSlateSessionWorkspaceMetadata>): URI | undefined {
        const root = metadata.projectRoot.trim();
        if (root) {
            try {
                const uri = URI.parse(root);
                if (uri.scheme) {
                    return uri;
                }
            } catch {
                return URI.file(root);
            }
        }
        return metadata.workDir.trim() ? URI.file(metadata.workDir.trim()) : undefined;
    }
}
