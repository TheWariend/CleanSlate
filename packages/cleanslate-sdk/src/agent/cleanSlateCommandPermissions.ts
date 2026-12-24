/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { parseCleanSlateCommand, quoteCleanSlateCommandWord, type CleanSlateCommandPlatform, type ICleanSlateSimpleCommand } from './cleanSlateCommandParser.js';
import { assessCleanSlateCommand, nestedCleanSlateCommands, splitUnreadableCommand, unwrapCleanSlateCommand, type CleanSlateCommandRisk, type ICleanSlateCommandPart, type ICleanSlateCommandScope } from './cleanSlateCommandRisk.js';

/**
 * How much runs without a person.
 * - `ask`: only commands that read the project.
 * - `auto`: also everyday project work such as tests, builds and local commits.
 * - `full`: everything a block rule does not stop.
 */
export type CleanSlateCommandMode = 'ask' | 'auto' | 'full';

export type CleanSlateCommandRuleEffect = 'allow' | 'block';

/**
 * Rules a person saved for one project.
 *
 * An allow rule matches that exact command; ending it with ` *` also matches
 * any further arguments. A block rule always matches further arguments.
 */
export interface ICleanSlateCommandRules {
	readonly allow: readonly string[];
	readonly block: readonly string[];
	/** The saved rules exist but could not be read, so a block rule may be missing. */
	readonly unreadable?: boolean;
}

/** Reads one project's rules, after making a change to them when one is given. */
export interface ICleanSlateCommandRulesRequest {
	readonly root: string;
	readonly change?: { readonly action: 'save' | 'remove'; readonly effect: CleanSlateCommandRuleEffect; readonly rules: readonly string[] };
}

export const NO_CLEANSLATE_COMMAND_RULES: ICleanSlateCommandRules = { allow: [], block: [] };

export interface ICleanSlateCommandDecision {
	readonly action: 'allow' | 'ask' | 'block';
	readonly risk: CleanSlateCommandRisk;
	/** Why, in one plain sentence. */
	readonly reason: string;
	/** Rules that would settle this command. Empty when no rule can describe it. */
	readonly suggestedRules: readonly string[];
}

/** Tools whose approval request carries a shell command rather than a description. */
const SHELL_TOOLS = new Set(['execute_command', 'start_background_command']);

export function decideCleanSlateCommand(
	request: { readonly command: string; readonly cwd?: string; readonly toolName?: string },
	options: { readonly mode: CleanSlateCommandMode; readonly rules: ICleanSlateCommandRules; readonly roots: readonly string[]; readonly platform?: CleanSlateCommandPlatform }
): ICleanSlateCommandDecision {
	const { mode, rules } = options;
	if (request.toolName && !SHELL_TOOLS.has(request.toolName)) {
		return { action: mode === 'full' ? 'allow' : 'ask', risk: 'unclear', reason: 'This tool can make changes that CleanSlate cannot check.', suggestedRules: [] };
	}

	const scope: ICleanSlateCommandScope = { roots: options.roots, cwd: request.cwd, platform: options.platform };
	const { risk, reason, parts } = assessCleanSlateCommand(request.command, scope);
	const wordLists = parts.length ? parts.map(part => part.command.words.map(word => word.text)) : splitUnreadableCommand(request.command);
	const blocking = rules.block.find(rule => wordLists.some(words => matchesBlockRule(rule, words, options.platform)));
	if (blocking) {
		return { action: 'block', risk, reason: `A rule for this project blocks "${blocking}".`, suggestedRules: [] };
	}

	const settled = (part: ICleanSlateCommandPart) => part.risk === 'safe' || (part.risk === 'routine' && mode === 'auto')
		|| (part.plain && rules.allow.some(rule => matchesAllowRule(rule, part.command, options.platform)));
	const open = parts.filter(part => !settled(part));
	const suggestedRules = parts.length && open.every(part => part.plain) ? suggestRules(open, options.platform) : [];

	// A block rule may be missing, and it could cover any command.
	if (rules.unreadable) {
		return { action: 'ask', risk, reason: 'The saved rules for this project could not be read.', suggestedRules: [] };
	}
	if (risk === 'safe') { return { action: 'allow', risk, reason, suggestedRules: [] }; }
	if (mode === 'full') {
		// A command that cannot be parsed, or that uses a variable, might hide a blocked one.
		return rules.block.length && (!parts.length || parts.some(part => part.command.words.some(word => word.dynamic)))
			? { action: 'ask', risk, reason: 'This command is too complex to check against your block rules.', suggestedRules: [] }
			: { action: 'allow', risk, reason, suggestedRules: [] };
	}
	if (parts.length && !open.length) { return { action: 'allow', risk, reason, suggestedRules: [] }; }
	// Explain the part that still needs an answer, not one a rule already covers.
	const cause = open.find(part => part.risk === 'risky') ?? open.find(part => part.risk === 'unclear') ?? open[0];
	return { action: 'ask', risk: cause?.risk ?? risk, reason: cause?.reason ?? reason, suggestedRules };
}

/** The stored form of a rule, or undefined when the text is not a single plain command. */
export function normalizeCleanSlateCommandRule(text: string, platform?: CleanSlateCommandPlatform): string | undefined {
	const parsed = parseCleanSlateCommand(text.trim(), platform);
	if (!parsed.ok || parsed.commands.length !== 1) { return undefined; }
	const [{ words, redirects }] = parsed.commands;
	const open = words.length > 1 && isWildcard(words.at(-1)!);
	const fixed = open ? words.slice(0, -1) : words;
	if (redirects.length || fixed.some(word => word.dynamic || word.glob)) { return undefined; }
	const rule = fixed.map(word => quoteCleanSlateCommandWord(word.text, platform)).join(' ') + (open ? ' *' : '');
	return parseCleanSlateCommand(rule, platform).ok ? rule : undefined;
}

function suggestRules(parts: readonly ICleanSlateCommandPart[], platform?: CleanSlateCommandPlatform): string[] {
	const rules = parts.map(part => part.command.words.some(word => word.glob)
		? undefined
		: normalizeCleanSlateCommandRule(part.command.words.map(word => quoteCleanSlateCommandWord(word.text, platform)).join(' '), platform));
	return rules.every((rule): rule is string => !!rule) ? [...new Set(rules)] : [];
}

function matchesAllowRule(rule: string, command: ICleanSlateSimpleCommand, platform?: CleanSlateCommandPlatform): boolean {
	const pattern = readRule(rule, platform);
	if (!pattern) { return false; }
	const { words } = command;
	return (pattern.open ? words.length >= pattern.words.length : words.length === pattern.words.length)
		&& pattern.words.every((word, index) => word === words[index].text && !words[index].glob);
}

function matchesBlockRule(rule: string, words: readonly string[], platform?: CleanSlateCommandPlatform): boolean {
	const pattern = readRule(rule, platform);
	if (!pattern) { return false; }
	if (nestedCleanSlateCommands(words).some(nested => matchesBlockRule(rule, nested, platform))) { return true; }
	const startsWith = (candidate: readonly string[]) => pattern.words.every((word, index) => word === candidate[index]);
	return startsWith(words) || startsWith(unwrapCleanSlateCommand(words));
}

function readRule(rule: string, platform?: CleanSlateCommandPlatform): { words: string[]; open: boolean } | undefined {
	const parsed = parseCleanSlateCommand(rule, platform);
	if (!parsed.ok || parsed.commands.length !== 1) { return undefined; }
	const words = parsed.commands[0].words;
	const open = words.length > 1 && isWildcard(words.at(-1)!);
	return { words: (open ? words.slice(0, -1) : words).map(word => word.text), open };
}

function isWildcard(word: { readonly text: string; readonly glob: boolean }): boolean {
	return word.text === '*' && word.glob;
}
