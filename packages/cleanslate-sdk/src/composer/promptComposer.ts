/*---------------------------------------------------------------------------------------------
 *  Copyright (c) CleanSlate. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { IChatMessagePart } from '../protocol/cleanSlateAI.js';
import { baseInstructions } from './instructions/baseInstructions.js';
import { PROGRESS_UPDATE_INSTRUCTIONS, PROGRESS_UPDATES_OFF_INSTRUCTION } from './instructions/progressUpdates.js';
import { CORE_IDENTITY } from './kernel/coreKernel.js';
import { TOOL_PROTOCOLS } from './kernel/toolProtocols.js';
import { CODING_STANDARDS, EXACT_EDIT_PRECISION_GUIDELINES } from './kernel/editingRules.js';
import { PLANNING_MODE_INSTRUCTION } from './modes/planning.mode.js';
import { EXECUTION_MODE_INSTRUCTION } from './modes/execution.mode.js';
import { AgentDefinition } from './registry/agentSchema.js';
import { SLASH_COMMANDS } from './commands/slashCommands.js';
import { CHAT_BASE_INSTRUCTIONS, CHAT_CORE_IDENTITY, CLEANSLATE_CHAT_INSTRUCTION } from './modes/chat.mode.js';
import {
	GENERAL_BASE_INSTRUCTIONS,
	GENERAL_CORE_IDENTITY,
	GENERAL_EXECUTION_MODE_INSTRUCTION,
	GENERAL_PLANNING_MODE_INSTRUCTION
} from './instructions/generalInstructions.js';

export interface ComposePromptOptions {
	domainProfileId?: string;
	agentDefinition?: AgentDefinition;
	mode?: 'Chat' | 'Planning' | 'Execution' | 'Verification' | 'Plan';
	command?: string;
	languageId?: string;
	userMessage?: string;
	/** Whether to ask for progress updates between tool calls. Defaults to true; chat mode never asks. */
	progressUpdates?: boolean;
	discoveredContext?: {
		hasDatabase?: boolean;
		hasFrontend?: boolean;
		hasCloud?: boolean;
	};
}

/** Dynamic mode/command context appended after the stable cached prefix. */
export function composeTurnReminder(options: Pick<ComposePromptOptions, 'mode' | 'command' | 'domainProfileId'>): string {
	if (options.mode === 'Chat') return `[MODE REMINDER]\n${CLEANSLATE_CHAT_INSTRUCTION}`;
	const generalPurpose = options.domainProfileId !== undefined && options.domainProfileId !== 'coding';
	const modeInstruction = options.mode === 'Execution' || options.mode === 'Verification'
		? (generalPurpose ? GENERAL_EXECUTION_MODE_INSTRUCTION : EXECUTION_MODE_INSTRUCTION)
		: (generalPurpose ? GENERAL_PLANNING_MODE_INSTRUCTION : PLANNING_MODE_INSTRUCTION);
	const commandInstruction = options.command
		? SLASH_COMMANDS[options.command]?.instruction?.trim() ?? ''
		: '';

	return [
		`[MODE REMINDER]\n${modeInstruction.trim()}`,
		commandInstruction
			? `[SLASH COMMAND ${options.command}]\nIf selected text is present, treat it as the primary target.\n${commandInstruction}`
			: ''
	].filter(Boolean).join('\n\n');
}

/**
 * Builds one stable cacheable prefix and one small trailing mode reminder.
 * User/task context belongs in conversation messages, never in the prefix.
 */
export function composePrompt(options: ComposePromptOptions): IChatMessagePart[] {
	const chatMode = options.mode === 'Chat';
	const generalPurpose = options.domainProfileId !== undefined && options.domainProfileId !== 'coding';
	const configuredName = options.agentDefinition?.name.trim();
	const configuredTitle = options.agentDefinition?.title?.trim();
	const coreIdentity = configuredName
		? `You are ${configuredName}${configuredTitle ? `, ${configuredTitle}` : ''}, a user-configured agent working toward the user's goal using the capabilities exposed by the host. Use this configured name whenever you identify yourself; do not replace it with the platform's default agent name. Follow the standing role below in every turn while preserving unrelated user work and preferring evidence over assumptions.`
		: chatMode ? CHAT_CORE_IDENTITY : generalPurpose ? GENERAL_CORE_IDENTITY : CORE_IDENTITY;
	const progressInstructions = options.progressUpdates === false ? PROGRESS_UPDATES_OFF_INSTRUCTION : PROGRESS_UPDATE_INSTRUCTIONS;
	const staticParts = chatMode
		? [coreIdentity, CHAT_BASE_INSTRUCTIONS]
		: generalPurpose
		? [coreIdentity, GENERAL_BASE_INSTRUCTIONS, progressInstructions, TOOL_PROTOCOLS]
		: [coreIdentity, baseInstructions, progressInstructions, TOOL_PROTOCOLS, CODING_STANDARDS, EXACT_EDIT_PRECISION_GUIDELINES];
	const agentDefinition = options.agentDefinition;
	if (agentDefinition?.identity) {
		staticParts.push(`Standing role (${agentDefinition.name}):\n${agentDefinition.identity}`);
	}
	if (agentDefinition?.extensions) {
		staticParts.push(`Agent extensions:\n${agentDefinition.extensions}`);
	}
	if (agentDefinition?.constraints) {
		staticParts.push(`Agent constraints:\n${agentDefinition.constraints}`);
	}
	if (agentDefinition?.skills?.length) {
		staticParts.push(`Agent skills:\n${agentDefinition.skills.map(skill => `- ${skill.name}: ${skill.instructions}`).join('\n')}`);
	}

	const trailingReminder = composeTurnReminder(options);

	return [
		{
			type: 'text',
			text: staticParts.join('\n\n'),
			cache_control: { type: 'ephemeral' }
		},
		{
			type: 'text',
			text: trailingReminder
		}
	];
}
