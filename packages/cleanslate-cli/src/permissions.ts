/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { decideCleanSlateCommand, normalizeCleanSlateCommandRule, type CleanSlateCommandRuleEffect, type ICleanSlateCommandApprovalInput, type ICleanSlateCommandDecision } from '@cleanslate/sdk';
import { CleanSlateCommandRuleStore } from '@cleanslate/sdk/node';
import type { CliPermissionMode } from './argv.js';
export type { CliPermissionMode } from './argv.js';

const READ_ONLY_SYSTEM_TOOLS = new Set([
	'list_skills',
	'mcp_list_tools',
	'read_reference',
	'ask_question',
	'update_todo',
	'submit_artifact'
]);

const READ_ONLY_BROWSER_TOOLS = new Set([
	'browser_get_url',
	'browser_tabs',
	'browser_snapshot',
	'browser_screenshot',
	'browser_diagnostics',
	'browser_list_annotations'
]);

export class CliPermissionPolicy {
	constructor(readonly mode: CliPermissionMode = 'default', private readonly rules = new CleanSlateCommandRuleStore()) { }

	allowsTool(request: { toolName: string; category?: string }): boolean {
		if (this.mode !== 'read-only') {
			return true;
		}
		if (request.category === 'discovery' || request.category === 'context') {
			return true;
		}
		if (request.category === 'browser') {
			return READ_ONLY_BROWSER_TOOLS.has(request.toolName);
		}
		if (request.category === 'system') {
			return READ_ONLY_SYSTEM_TOOLS.has(request.toolName);
		}
		return request.toolName === 'read_symbols' || request.toolName === 'get_definitions';
	}

	/** `auto` is the interactive Auto mode, which also runs everyday project commands. */
	decideCommand(request: ICleanSlateCommandApprovalInput, root: string, auto = false): ICleanSlateCommandDecision {
		return decideCleanSlateCommand(request, {
			mode: this.mode === 'full' ? 'full' : auto ? 'auto' : 'ask',
			rules: this.rules.read(root), roots: [request.rootPath ?? root],
			platform: process.platform === 'win32' ? 'win32' : 'posix'
		});
	}

	requiresToolApproval(request: { category?: string }): boolean {
		return this.mode === 'default' && (request.category === 'edit' || request.category === 'creation');
	}
}

/** What a person is shown and may answer when a command needs approval. */
export interface ICliCommandApproval {
	command: string;
	cwd?: string;
	/** The agent's own explanation. */
	reason?: string;
	/** Why CleanSlate is asking. */
	explanation?: string;
	/** Saved when the answer should be remembered. Empty when no rule can describe the command. */
	suggestedRules?: readonly string[];
}

const RULE_USAGE = 'Use /rules, /rules allow <command>, /rules block <command>, or /rules remove <command>. End an allowed command with " *" to accept any arguments.';

/** Runs `/rules`: lists, saves or removes the command rules of one project. */
export function runRulesCommand(input: string, root: string, store = new CleanSlateCommandRuleStore()): string {
	const [, action = '', rule = ''] = /^(\S*)\s*(.*)$/s.exec(input.trim())!;
	if (action === 'allow' || action === 'block') {
		if (!rule) { return RULE_USAGE; }
		store.save(root, action, [rule]);
		return `${action === 'allow' ? 'Always allowed' : 'Always blocked'} in this project: ${rule}`;
	}
	const { allow, block, unreadable } = store.read(root);
	if (unreadable) { throw new Error(`The saved rules in ${store.filePath} could not be read. Fix or delete that file.`); }
	if (action === 'remove') {
		const saved = normalizeCleanSlateCommandRule(rule, process.platform === 'win32' ? 'win32' : 'posix') ?? rule;
		const effects = ([['allow', allow], ['block', block]] as [CleanSlateCommandRuleEffect, readonly string[]][]).filter(([, rules]) => rules.includes(saved));
		for (const [effect] of effects) { store.remove(root, effect, saved); }
		return effects.length ? `Removed rule: ${saved}` : `No rule matches: ${rule || '(empty)'}`;
	}
	if (action) { return RULE_USAGE; }
	return allow.length || block.length
		? [...allow.map(entry => `allow  ${entry}`), ...block.map(entry => `block  ${entry}`)].join('\n')
		: `No command rules saved for this project. ${RULE_USAGE}`;
}
