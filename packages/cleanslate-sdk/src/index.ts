/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Slate. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * @cleanslate/sdk — the Slate agent runtime.
 *
 * A surface (a terminal, an editor, a server) supplies host capabilities and
 * drives the loop. Nothing here assumes a particular surface, and nothing
 * requires an editor build.
 *
 * Nothing reachable from this entry point touches a Node built-in, because the
 * editor surface loads it in a renderer where there is no `require` and no
 * `node:` scheme. The Node host — child processes, the filesystem, Playwright —
 * lives behind `@cleanslate/sdk/node`.
 */

//#region host contracts — what a surface must provide

export type {
	ISlateTextModel,
	ISlateSingleEditOperation,
	ITextFileContent,
	IModelHost,
	ITextFileHost
} from './host/textModel.js';

export {
	FileOperationResult,
	toFileOperationResult
} from './host/files.js';
export type {
	IFileHost,
	IFileStat,
	IFileContent,
	IFileOperationError
} from './host/files.js';

export {
	SearchQueryType,
	ACTIVE_GROUP,
	isFileMatch,
	resultIsMatch
} from './host/workspace.js';
export type {
	IWorkspace,
	IWorkspaceFolder,
	IWorkspaceHost,
	ISearchHost,
	ITextQuery,
	ISearchComplete,
	ISearchProgressItem,
	IFileMatch,
	IEditorOpenHost,
	ICommandHost,
	IEnvironmentHost,
	IUndoRedoHost
} from './host/workspace.js';

export { MarkerSeverity } from './host/diagnostics.js';
export type { IMarker, IMarkerHost, IMarkerReadFilter } from './host/diagnostics.js';

export { SymbolKind } from './host/symbols.js';
export type { Location } from './host/symbols.js';

export type {
	IInstantiationHost,
	ILanguageFeaturesHost,
	ITreeSitterHost,
	IArtifactPresentationHost,
	IHeaders,
	IRequestOptions
} from './host/services.js';

export type {
	ICleanSlateBrowserAutomationService,
	ICleanSlateBrowserState,
	ICleanSlateBrowserSnapshot,
	CleanSlateBrowserSurface
} from './host/browserAutomation.js';

export type {
	ICleanSlateBulkEditHost,
	ICleanSlateBulkEditResult,
	ICleanSlateResourceTextEditDescriptor,
	ICleanSlateEditorDecorationHost,
	ICleanSlateEditorRevealHost
} from './tools/cleanSlateHostTypes.js';

//#endregion

//#region the runtime

export { decideCleanSlateCommand, normalizeCleanSlateCommandRule, NO_CLEANSLATE_COMMAND_RULES } from './agent/cleanSlateCommandPermissions.js';
export type { CleanSlateCommandMode, CleanSlateCommandRuleEffect, ICleanSlateCommandDecision, ICleanSlateCommandRules } from './agent/cleanSlateCommandPermissions.js';
export { assessCleanSlateCommand, isCleanSlateProtectedPath } from './agent/cleanSlateCommandRisk.js';
export type { CleanSlateCommandRisk, ICleanSlateCommandScope } from './agent/cleanSlateCommandRisk.js';
export { ALL_TOOLS, getToolByName } from './tools/registry.js';
export type { CleanSlateTool, CleanSlateToolContext, ICleanSlateCommandApprovalInput } from './tools/types.js';
export type { ICleanSlatePullRequestMetadata } from './tools/PreparePullRequestTool.js';
export { CleanSlateAgentCoordinator, formatCleanSlateChildAgentNotification } from './services/cleanSlateAgentCoordinator.js';
export type {
	CleanSlateChildAgentKind,
	CleanSlateChildAgentStatus,
	ICleanSlateSpawnAgentRequest,
	ICleanSlateChildAgentSnapshot,
	ICleanSlateChildAgentEvent,
	ICleanSlateChildAgentExecutionContext,
	CleanSlateChildAgentExecutor,
	ICleanSlateAgentCoordinatorOptions,
	ICleanSlateWaitForAgentOptions
} from './services/cleanSlateAgentCoordinator.js';
export { CleanSlateConversationBranchService } from './services/cleanSlateConversationBranchService.js';
export type {
	CleanSlateConversationKind,
	ICleanSlateConversationBranch
} from './services/cleanSlateConversationBranchService.js';

export { CleanSlateExecutionQueryEngine } from './agent/cleanSlateExecutionQuery.js';
export {
	CLEANSLATE_CODING_PROFILE,
	CLEANSLATE_GENERAL_PROFILE
} from './agent/cleanSlateDomainProfile.js';
export type { ICleanSlateDomainProfile } from './agent/cleanSlateDomainProfile.js';
export { CLEANSLATE_AGENT_EXTENSION_API_VERSION, CleanSlateAgentExtensionHost } from './agent/cleanSlateAgentExtensions.js';
export type {
	CleanSlateAgentExtensionPermission,
	CleanSlateAgentRunEntryPoint,
	ICleanSlateAgentExtensionHostOptions,
	ICleanSlateAgentExtensionRun,
	ICleanSlateAgentExtensionRunOutcome,
	ICleanSlateAgentExtensionV1
} from './agent/cleanSlateAgentExtensions.js';
export { CleanSlateEditService } from './services/cleanSlateEditService.js';
export { CleanSlateDiffService } from './services/cleanSlateDiffService.js';

export type {
	AIProvider,
	ICleanSlateManagedAccount,
	ICleanSlateManagedEntitlements,
	ICleanSlateManagedModel,
	ICleanSlateSteeringMessage
} from './protocol/cleanSlateAI.js';
export { CleanSlateCodeParser } from './protocol/cleanSlateCodeParser.js';
export { CleanSlateTranscriptIntegrityError } from './protocol/cleanSlateTranscriptIntegrity.js';
export type { ICleanSlateCodeChunk } from './protocol/cleanSlateCodeParser.js';

//#endregion

//#region primitives the host contracts are expressed in

export { URI } from './core/uri.js';
export { Range } from './core/range.js';
export { Position } from './core/position.js';
export { VSBuffer } from './core/buffer.js';
export { Emitter } from './core/event.js';
export type { Event } from './core/event.js';
export { CancellationTokenSource, CancellationToken } from './core/cancellation.js';
export { Disposable, DisposableStore, toDisposable } from './core/lifecycle.js';
export type { IDisposable } from './core/lifecycle.js';

//#endregion

export type { CleanSlateInteractionMode } from './agent/cleanSlateChatMode.js';
