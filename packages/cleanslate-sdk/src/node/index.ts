/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Slate. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { createCleanSlateNodeToolContext, ICleanSlateNodeRuntimeOptions } from './cleanSlateNodeToolContext.js';

export { CleanSlateHeadlessRuntime } from './cleanSlateHeadlessRunner.js';
export type {
	ICleanSlateHeadlessTool,
	ICleanSlateHeadlessRunOptions,
	ICleanSlateHeadlessRunResult
} from './cleanSlateHeadlessRunner.js';
export { createCleanSlateNodeToolContext } from './cleanSlateNodeToolContext.js';
export type { ICleanSlateNodeRuntimeOptions } from './cleanSlateNodeToolContext.js';
export { CleanSlateNodeTextModel } from './cleanSlateNodeTextModel.js';
export {
	CleanSlateNodeFileService,
	CleanSlateNodeModelService,
	CleanSlateNodeTextFileService
} from './cleanSlateNodeFileServices.js';
export { CleanSlateNodeCommandService } from './cleanSlateNodeCommandService.js';
export { CleanSlateCommandRuleStore } from './cleanSlateCommandRuleStore.js';
export { CleanSlateNodeSearchService } from './cleanSlateNodeSearchService.js';
export { CleanSlateNodeIndexService } from './cleanSlateNodeIndexService.js';
export type {
	ICleanSlateEmbeddingRequest,
	ICleanSlateEmbeddingResponse,
	ICleanSlateEmbeddingTransport,
	ICleanSlateIndexLogger,
	ICleanSlateNodeIndexOptions,
	ICleanSlateNodeIndexServiceOptions
} from './cleanSlateNodeIndexService.js';
export { CleanSlateMemoryVectorStore } from './cleanSlateMemoryVectorStore.js';
export { NodeCleanSlateMainService } from './cleanSlateNodeMainService.js';
export { CleanSlateNodeAgentRuntime, createNodeProviderConfiguration } from './cleanSlateNodeAgentRuntime.js';
export { CleanSlateHostedAgentRuntime } from './cleanSlateHostedAgentRuntime.js';
export { CleanSlateLocalMemory, getLocalMemoryHome } from './cleanSlateLocalMemory.js';
export type { ILocalMemoryOptions } from './cleanSlateLocalMemory.js';
export type { ILocalMemoryOnline, ILocalMemoryResponse, ILocalMemoryStatus, ILocalMemoryRequest, LocalMemoryState } from '../agent/cleanSlateLocalMemoryTypes.js';
export { authenticateCleanSlateInBrowser } from './cleanSlateManagedAuth.js';
export type { ICleanSlateBrowserAuthOptions, ICleanSlateManagedAuthOptions, ICleanSlateManagedSignIn } from './cleanSlateManagedAuth.js';
export type { ICleanSlateNodeAgentRuntimeOptions } from './cleanSlateNodeAgentRuntime.js';
export type { ICleanSlateNodeAgentSessionSnapshot, ICleanSlateNodeSideChat } from './cleanSlateNodeAgentRuntime.js';
export { CLEANSLATE_AGENT_EXTENSION_API_VERSION, CleanSlateAgentExtensionHost } from '../agent/cleanSlateAgentExtensions.js';
export type {
	CleanSlateAgentExtensionPermission,
	CleanSlateAgentRunEntryPoint,
	ICleanSlateAgentExtensionHostOptions,
	ICleanSlateAgentExtensionRun,
	ICleanSlateAgentExtensionRunOutcome,
	ICleanSlateAgentExtensionV1
} from '../agent/cleanSlateAgentExtensions.js';
export { CleanSlateNodeWorktrees, getCleanSlateWorktreesHome } from './cleanSlateNodeWorktrees.js';
export type {
	CleanSlateWorktreeMergeResult,
	CleanSlateWorktreeRemoveResult,
	ICleanSlateCreateWorktreeResult,
	ICleanSlateWorktree,
	ICleanSlateWorktreeHost
} from '../services/cleanSlateWorktreeTypes.js';
export { CleanSlateAgentCoordinator, formatCleanSlateChildAgentNotification } from '../services/cleanSlateAgentCoordinator.js';
export type {
	ICleanSlateSpawnAgentRequest,
	ICleanSlateChildAgentSnapshot,
	ICleanSlateChildAgentEvent
} from '../services/cleanSlateAgentCoordinator.js';
export {
	CLEANSLATE_CODING_PROFILE,
	CLEANSLATE_GENERAL_PROFILE
} from '../agent/cleanSlateDomainProfile.js';
export type { ICleanSlateDomainProfile } from '../agent/cleanSlateDomainProfile.js';
export type { ICleanSlatePullRequestMetadata } from '../tools/PreparePullRequestTool.js';

/**
 * Assembles a tool context rooted at a directory on disk.
 *
 * This is the seam a terminal or server front-end builds on: the filesystem
 * backs the models, a child process runs commands, and the capabilities that
 * only exist to move an editor's UI are present but inert.
 *
 * The model provider is not assembled here — a surface supplies its own, since
 * where credentials come from and how a request is proxied is the surface's
 * concern.
 */
export function createNodeHost(options: ICleanSlateNodeRuntimeOptions) {
	return createCleanSlateNodeToolContext(options);
}

export type { CleanSlateInteractionMode } from '../agent/cleanSlateChatMode.js';
