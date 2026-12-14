/*---------------------------------------------------------------------------------------------
 *  Copyright (c) CleanSlate. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { asCSSUrl } from '../../../../../base/browser/cssValue.js';
import { FileAccess } from '../../../../../base/common/network.js';
import { basename } from '../../../../../base/common/path.js';

export type TerminalAgent = 'claude' | 'codex' | 'cleanslate';

const agentMarks = {
	claude: {
		label: 'Claude Code',
		icon: 'vs/workbench/contrib/cleanSlate/browser/media/provider-claude.svg'
	},
	codex: {
		label: 'Codex',
		icon: 'vs/workbench/contrib/cleanSlate/browser/media/provider-openai.svg'
	},
	cleanslate: {
		label: 'CleanSlate',
		icon: 'vs/workbench/contrib/cleanSlate/browser/media/logo@2x.png'
	}
} as const;

const claudeTitleMark = /^[✳✻✶✽✢]\uFE0F?(?:\s+|$)/u;
const cleanSlateCliTitle = /^CleanSlate CLI(?=[\s:|–—-]|$)/i;
const npxCleanSlatePackage = /^\s+(?:(?:-y|--yes|--no-install)\s+)*(["']?)@cleanslate\/cli(?:@[\w.+-]+)?\1(?:\s|$)/;
const versionTitle = /^v?\d+(?:\.\d+)+(?:[-+][\w.-]+)?$/i;

export function terminalAgentFromCommand(command: string | undefined): TerminalAgent | undefined {
	const line = command?.trim() ?? '';
	const match = /^(?:"([^"]+)"|'([^']+)'|(\S+))/.exec(line);
	if (!match) { return undefined; }
	const executable = match[1] ?? match[2] ?? match[3];
	const name = basename(executable.replace(/\\/g, '/')).replace(/\.(exe|cmd|bat)$/i, '').toLowerCase();
	if (name === 'claude' || name === 'codex' || name === 'cleanslate') { return name; }
	if (name === 'npx' && npxCleanSlatePackage.test(line.slice(match[0].length))) { return 'cleanslate'; }
	return undefined;
}

export function terminalAgentFromTitle(title: string): TerminalAgent | undefined {
	if (claudeTitleMark.test(title) || /^Claude(?: Code)?(?:[\s:|]|$)/i.test(title)) { return 'claude'; }
	if (/^(?:OpenAI )?Codex(?:[\s:|]|$)/i.test(title)) { return 'codex'; }
	if (cleanSlateCliTitle.test(title)) { return 'cleanslate'; }
	return undefined;
}

export function terminalAgentLabel(agent: TerminalAgent): string {
	return agentMarks[agent].label;
}

export function terminalAgentSessionTitle(agent: TerminalAgent, sequence: string): string {
	if (agent === 'cleanslate') {
		const detail = cleanSlateCliTitle.test(sequence)
			? sequence.replace(cleanSlateCliTitle, '').trimStart().replace(/^[-:|–—]\s*/, '')
			: '';
		return detail && !versionTitle.test(detail) ? detail : terminalAgentLabel(agent);
	}
	const title = agent === 'claude' ? sequence.replace(claudeTitleMark, '') : sequence;
	const provider = agent === 'claude' ? /^Claude(?: Code)?\b/i : /^(?:OpenAI )?Codex\b/i;
	const detail = title.replace(provider, '').trimStart();
	const sessionTitle = detail === title || !/^[:|–—]/.test(detail) ? title : detail.slice(1).trimStart();
	return detail && sessionTitle && !versionTitle.test(detail) && !versionTitle.test(sessionTitle)
		? sessionTitle
		: terminalAgentLabel(agent);
}

export function renderTerminalMark(element: HTMLElement, agent: TerminalAgent | undefined): void {
	element.classList.add('cleanSlate-terminal-mark');
	element.classList.toggle('codicon', !agent);
	element.classList.toggle('codicon-terminal', !agent);
	if (agent) { element.dataset.terminalAgent = agent; }
	else { delete element.dataset.terminalAgent; }
	element.style.maskImage = agent ? asCSSUrl(FileAccess.asBrowserUri(agentMarks[agent].icon)) : '';
}
