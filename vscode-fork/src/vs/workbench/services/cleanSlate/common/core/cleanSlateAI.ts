/*---------------------------------------------------------------------------------------------
 *  Copyright (c) CleanSlate. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { createDecorator } from '../../../../../platform/instantiation/common/instantiation.js';
import type {
	ICleanSlateArtifactService as ICleanSlateArtifactServiceShape,
	ICleanSlateConfiguration as ICleanSlateConfigurationShape,
	ICleanSlateConfigurationService as ICleanSlateConfigurationServiceShape,
	ICleanSlateContextService as ICleanSlateContextServiceShape,
	ICleanSlateEditCodeService as ICleanSlateEditCodeServiceShape,
	ICleanSlateEmbeddingService as ICleanSlateEmbeddingServiceShape,
	ICleanSlateIndexService as ICleanSlateIndexServiceShape,
	ICleanSlateLogger as ICleanSlateLoggerShape,
	ICleanSlateMainService as ICleanSlateMainServiceShape,
	ICleanSlateService as ICleanSlateServiceShape,
	ICleanSlateVectorStore as ICleanSlateVectorStoreShape,
	IMCPClientService as IMCPClientServiceShape
} from '@cleanslate/sdk/protocol/cleanSlateAI.js';
import { Event } from '../../../../../base/common/event.js';
import {
	IExternalAgentDescriptor,
	IExternalAgentEvent,
	IExternalAgentPermissionResponse,
	IExternalAgentPromptRequest,
	IExternalAgentSessionInfo,
	IExternalAgentStartRequest
} from '../externalAgents/externalAgentTypes.js';

/**
 * The AI protocol, re-exported from the SDK.
 *
 * The shapes belong in `@cleanslate/sdk` because the terminal and the editor
 * both speak them. What cannot go there is the other half of each service: a
 * `createDecorator` identifier is the workbench's DI container talking, and the
 * SDK has no container. So each service is re-declared here as the interface
 * plus its decorator — the pair the rest of the workbench imports. The
 * interfaces add nothing to the SDK's; they exist so the name still resolves in
 * both the type and the value position, as it did when this file owned it.
 */

export * from '@cleanslate/sdk/protocol/cleanSlateAI.js';

export interface ICleanSlateConfigurationService extends ICleanSlateConfigurationServiceShape { }
export const ICleanSlateConfigurationService = createDecorator<ICleanSlateConfigurationService>('cleanSlateConfigurationService');

export interface ICleanSlateLogger extends ICleanSlateLoggerShape { }
export const ICleanSlateLogger = createDecorator<ICleanSlateLogger>('cleanSlateLogger');

export interface ICleanSlateService extends ICleanSlateServiceShape { }
export const ICleanSlateService = createDecorator<ICleanSlateService>('cleanSlateService');

export interface ICleanSlateEmbeddingService extends ICleanSlateEmbeddingServiceShape { }
export const ICleanSlateEmbeddingService = createDecorator<ICleanSlateEmbeddingService>('cleanSlateEmbeddingService');

export interface ICleanSlateIndexService extends ICleanSlateIndexServiceShape { }
export const ICleanSlateIndexService = createDecorator<ICleanSlateIndexService>('cleanSlateIndexService');

export interface ICleanSlateVectorStore extends ICleanSlateVectorStoreShape { }
export const ICleanSlateVectorStore = createDecorator<ICleanSlateVectorStore>('cleanSlateVectorStore');

export interface ICleanSlateContextService extends ICleanSlateContextServiceShape { }
export const ICleanSlateContextService = createDecorator<ICleanSlateContextService>('cleanSlateContextService');

export interface ICleanSlateEditCodeService extends ICleanSlateEditCodeServiceShape { }
export const ICleanSlateEditCodeService = createDecorator<ICleanSlateEditCodeService>('cleanSlateEditCodeService');

export interface IMCPClientService extends IMCPClientServiceShape { }
export const IMCPClientService = createDecorator<IMCPClientService>('mcpClientService');

export interface ICleanSlateArtifactService extends ICleanSlateArtifactServiceShape { }
export const ICleanSlateArtifactService = createDecorator<ICleanSlateArtifactService>('cleanSlateArtifactService');

export interface ICleanSlateMainService extends ICleanSlateMainServiceShape {
	/** The command rules a person saved for a project, after an optional change. */
	commandRules(request: import('@cleanslate/sdk/agent/cleanSlateCommandPermissions.js').ICleanSlateCommandRulesRequest): Promise<import('@cleanslate/sdk/agent/cleanSlateCommandPermissions.js').ICleanSlateCommandRules>;
	localMemory(request: import('@cleanslate/sdk/agent/cleanSlateLocalMemoryTypes.js').ILocalMemoryRequest): Promise<import('@cleanslate/sdk/agent/cleanSlateLocalMemoryTypes.js').ILocalMemoryResponse>;
	discoverExternalAgentPlugins(query?: import('@cleanslate/sdk/externalAgents/externalAgentPlugins.js').IAgentPluginQuery): Promise<import('@cleanslate/sdk/externalAgents/externalAgentPlugins.js').IAgentPluginDiscovery>;
	discoverExternalAgentHistory(query?: import('../externalAgents/externalAgentTypes.js').IExternalAgentHistoryQuery): Promise<import('../externalAgents/externalAgentTypes.js').IExternalAgentHistoryDiscovery>;
	importExternalAgentHistory(entry: import('../externalAgents/externalAgentTypes.js').IExternalAgentHistoryEntry): Promise<import('../externalAgents/externalAgentTypes.js').IExternalAgentHistoryImportResult>;
	readonly onDidEmitExternalAgentEvent: Event<IExternalAgentEvent>;
	getExternalAgentUsage(agentId: string): Promise<import('../externalAgents/externalAgentTypes.js').IExternalAgentUsage>;
	listExternalAgents(): Promise<IExternalAgentDescriptor[]>;
	registerExternalAgent(value: import('../externalAgents/externalAgentTypes.js').IExternalAgentRegistration): Promise<void>;
	startExternalAgentSession(request: IExternalAgentStartRequest): Promise<IExternalAgentSessionInfo>;
	promptExternalAgentSession(request: IExternalAgentPromptRequest): Promise<void>;
	cancelExternalAgentSession(cleanSlateSessionId: string): Promise<void>;
	respondToExternalAgentPermission(response: IExternalAgentPermissionResponse): Promise<void>;
	respondToExternalAgentHostTool(response: import('../externalAgents/externalAgentTypes.js').IExternalAgentHostToolResponse): Promise<void>;
	closeExternalAgentSession(cleanSlateSessionId: string): Promise<void>;

	/**
	 * Scheduled agent runs. Runs fire only while the app is open; each one is
	 * started through the hosted agent host and saved as a normal chat.
	 */
	readonly onDidChangeScheduledTasks: Event<import('./cleanSlateScheduledTaskProtocol.js').ICleanSlateScheduledTaskChangePayload>;
	readonly onDidStartScheduledRun: Event<import('./cleanSlateScheduledTaskProtocol.js').ICleanSlateScheduledRunEventPayload>;
	readonly onDidFinishScheduledRun: Event<import('./cleanSlateScheduledTaskProtocol.js').ICleanSlateScheduledRunEventPayload>;
	listScheduledTasks(): Promise<readonly import('./cleanSlateScheduledTaskProtocol.js').ICleanSlateScheduledTaskView[]>;
	createScheduledTask(input: import('./cleanSlateScheduledTaskProtocol.js').ICreateScheduledTaskInput): Promise<import('./cleanSlateScheduledTaskProtocol.js').ICleanSlateScheduledTaskView>;
	updateScheduledTask(taskId: string, input: import('./cleanSlateScheduledTaskProtocol.js').IUpdateScheduledTaskInput): Promise<import('./cleanSlateScheduledTaskProtocol.js').ICleanSlateScheduledTaskView | undefined>;
	deleteScheduledTask(taskId: string): Promise<boolean>;
	runScheduledTaskNow(taskId: string): Promise<void>;
	listScheduledTaskRuns(taskId: string): Promise<readonly import('@cleanslate/sdk/services/cleanSlateScheduledTaskService.js').ICleanSlateScheduledRunRecord[]>;
	/**
	 * Hands the main process the same resolved provider configuration an
	 * interactive chat uses. Settings and secrets live in the renderer, so the
	 * main process cannot read them itself; it keeps this in memory only and
	 * never writes it to the scheduled tasks file, logs or run records.
	 */
	setScheduledRunConfiguration(configuration: ICleanSlateConfigurationShape): Promise<void>;
}
export const ICleanSlateMainService = createDecorator<ICleanSlateMainService>('cleanSlateMainService');
