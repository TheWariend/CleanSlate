/*---------------------------------------------------------------------------------------------
 *  Copyright (c) CleanSlate. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import type { ICleanSlateConfiguration, ICleanSlateHostedAgentRunRequest } from '../../common/core/cleanSlateAI.js';
import {
	CleanSlateScheduledPermissionMode,
	ICleanSlateScheduledTask,
	isCleanSlateScheduledSessionId,
	isCleanSlateScheduledToolAllowed
} from '@cleanslate/sdk/services/cleanSlateScheduledTaskService.js';

/**
 * The two decisions a scheduled occurrence makes before the agent host builds
 * its runtime: which configuration to run with, and which tools it may use.
 *
 * They live here, apart from the main service, because they are the security
 * boundary of an unattended run and have to be testable without booting the
 * whole workbench. Nothing in this module reads settings, secrets or the clock.
 */

/** A tool request as the hosted runtime presents it to the gate. */
export interface ICleanSlateScheduledToolRequest {
	readonly toolName: string;
	readonly category?: string;
}

/**
 * Configuration for one occurrence.
 *
 * It starts from the same resolved configuration an interactive chat uses —
 * provider, model, base URL and credentials — because settings and secrets live
 * in the renderer and the main process cannot read them. A task that pins a
 * model overrides only that. Permissions come from the task, never from the
 * base configuration, so a task saved as read-only cannot inherit a wider mode.
 *
 * Throws rather than returning an empty configuration: running with one would
 * fail every occurrence with "Sign in" or "API key is missing", which reads as
 * a broken feature instead of a missing prerequisite.
 */
export function resolveCleanSlateScheduledRunConfiguration(
	base: ICleanSlateConfiguration | undefined,
	task: ICleanSlateScheduledTask
): ICleanSlateHostedAgentRunRequest['configuration'] {
	if (!base) {
		throw new Error('CleanSlate has not loaded your provider settings yet. Open the Agent Manager and try again.');
	}
	const provider = (task.provider as ICleanSlateConfiguration['provider']) || base.provider;
	const model = task.model || providerModel(base.providers, provider) || base.model;
	return {
		...base,
		provider,
		model,
		// The runtime reads the model from the provider entry, not from the
		// top-level field, so a pinned model has to be written to both or the
		// run silently calls whatever model the chat was using.
		providers: withProviderModel(base.providers, provider, model),
		// Read-only by default; the scheduler never widens this itself.
		editMode: task.permissionMode === 'full' ? 'auto' : 'manual',
		planMode: false,
		interactionMode: 'agent'
	} as ICleanSlateHostedAgentRunRequest['configuration'];
}

/**
 * The model a provider entry names.
 *
 * Azure OpenAI calls its model a deployment and Bedrock calls it a model id, so
 * reading only `model` would miss the model of those two providers.
 */
function providerModel(
	providers: ICleanSlateConfiguration['providers'],
	provider: ICleanSlateConfiguration['provider']
): string | undefined {
	const entry = providers?.[provider] as { model?: string; deploymentName?: string; modelId?: string } | undefined;
	return entry?.model ?? entry?.deploymentName ?? entry?.modelId;
}

/**
 * Returns the provider map with `model` pinned on the selected provider.
 *
 * A task may name a provider the base configuration has no entry for (for
 * example a task saved before the person switched providers), so the entry is
 * created rather than skipped: the run still has to reach the right model.
 */
function withProviderModel(
	providers: ICleanSlateConfiguration['providers'],
	provider: ICleanSlateConfiguration['provider'],
	model: string | undefined
): ICleanSlateConfiguration['providers'] {
	if (!model) {
		return providers;
	}
	const existing = providers?.[provider];
	// Azure OpenAI and Bedrock name their model differently, and writing `model`
	// there would leave the run calling the old deployment or model id.
	const pinned = provider === 'azureOpenAI'
		? { deploymentName: model }
		: provider === 'bedrock'
			? { modelId: model }
			: { model };
	return {
		...providers,
		[provider]: { ...existing, ...pinned }
	} as ICleanSlateConfiguration['providers'];
}

/**
 * Tool gate for a scheduled run.
 *
 * The mode arrives on the run request, so the gate is armed before the runtime
 * exists. A scheduled session whose mode is unknown is refused outright:
 * returning no gate would let the run write, which is the opposite of the
 * default. The same gate is handed to worker agents, which inherit the parent's
 * options, so a child agent cannot widen what its parent was allowed to do.
 */
export function createCleanSlateScheduledRunToolGate(
	mode: CleanSlateScheduledPermissionMode | undefined
): (request: ICleanSlateScheduledToolRequest) => boolean {
	if (!mode) {
		return () => false;
	}
	return request => isCleanSlateScheduledToolAllowed(mode, request);
}

/**
 * The gate to hand the agent host for one run, or `undefined` for an ordinary
 * interactive chat.
 *
 * Only scheduled sessions are gated here. An interactive chat keeps the
 * permission modes it already had, so returning a gate for it would refuse
 * every tool it is allowed to use. A scheduled session is recognised by the
 * mode on its run request, or — for a follow-up message after a restart — by
 * its session id, and is denied when neither yields a mode.
 */
export function cleanSlateScheduledRunToolGateFor(
	request: { readonly scheduledRun?: { readonly permissionMode?: CleanSlateScheduledPermissionMode } },
	sessionId: string,
	resolveStoredMode: (sessionId: string) => CleanSlateScheduledPermissionMode | undefined
): ((request: ICleanSlateScheduledToolRequest) => boolean) | undefined {
	const requestedMode = request.scheduledRun?.permissionMode;
	if (requestedMode) {
		return createCleanSlateScheduledRunToolGate(requestedMode);
	}
	if (!isCleanSlateScheduledSessionId(sessionId)) {
		return undefined;
	}
	return createCleanSlateScheduledRunToolGate(resolveStoredMode(sessionId));
}
