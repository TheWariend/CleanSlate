/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { URI, uriToFsPath } from '../core/uri.js';

export type AgentPluginSource = 'claude' | 'codex' | 'cleanslate';
export interface IAgentPluginEntry {
	readonly id: string;
	readonly name: string;
	readonly description: string;
	readonly kind: 'plugin' | 'skill';
	readonly source: AgentPluginSource;
	readonly scope: 'user' | 'project';
	readonly status: 'enabled' | 'disabled' | 'installed' | 'available' | 'configured';
	readonly path?: string;
	readonly dataHome?: string;
	readonly version?: string;
	readonly pluginId?: string;
}

export interface IAgentPluginQuery {
	readonly projectRoot?: string;
	readonly source?: 'claude' | 'codex';
	readonly dataHome?: string;
	readonly accounts?: readonly { readonly source: 'claude' | 'codex'; readonly dataHome: string }[];
}

export interface IAgentPluginDiscovery {
	readonly entries: readonly IAgentPluginEntry[];
	readonly warnings: readonly string[];
}

/** Persisted chat project roots can be file URIs; discovery operates on local filesystem paths. */
export function normalizeAgentPluginQuery(query: IAgentPluginQuery = {}): IAgentPluginQuery {
	const localPath = (value: string | undefined): string | undefined => {
		if (!value || !/^file:/i.test(value)) { return value; }
		const uri = URI.parse(value);
		if (uri.scheme !== 'file' || uri.query || uri.fragment) { throw new Error('Use a local file path or file URL without a query or fragment.'); }
		// Keep the drive letter as written: `fsPath` lowercases it, which breaks comparisons with OS paths on Windows.
		return uriToFsPath(uri, true);
	};
	return { ...query, projectRoot: localPath(query.projectRoot), dataHome: localPath(query.dataHome),
		...(query.accounts ? { accounts: query.accounts.map(account => ({ ...account, dataHome: localPath(account.dataHome)! })) } : {}) };
}

const tomlBasicEscapes = new Map([
	['b', '\b'], ['t', '\t'], ['n', '\n'], ['f', '\f'], ['r', '\r'], ['"', '"'], ['\\', '\\']
]);

function decodeTomlBasicKey(value: string): string | undefined {
	let valid = true;
	const decoded = value.replace(/\\(u[\da-fA-F]{4}|U[\da-fA-F]{8}|.)/g, (_match, escape: string) => {
		const shorthand = tomlBasicEscapes.get(escape);
		if (shorthand !== undefined) { return shorthand; }
		const codePoint = escape.length > 1 ? Number.parseInt(escape.slice(1), 16) : -1;
		if (codePoint >= 0 && codePoint <= 0x10FFFF && (codePoint < 0xD800 || codePoint > 0xDFFF)) {
			return String.fromCodePoint(codePoint);
		}
		valid = false;
		return '';
	});
	return valid ? decoded : undefined;
}

// Only plugin booleans are needed from TOML. Ignore all other settings, including credentials.
export function codexPluginSettings(text: string): Map<string, boolean> {
	const result = new Map<string, boolean>();
	let plugin: string | undefined;
	for (const line of text.split(/\r?\n/)) {
		if (/^\s*\[/.test(line)) {
			const section = /^\s*\[\s*plugins\s*\.\s*(?:"((?:\\.|[^"\\])*)"|'([^']*)'|([\w-]+))\s*\]\s*(?:#.*)?$/.exec(line);
			plugin = section?.[1] !== undefined ? decodeTomlBasicKey(section[1]) : section?.[2] ?? section?.[3];
		}
		const enabled = /^\s*enabled\s*=\s*(true|false)\s*(?:#.*)?$/.exec(line);
		if (plugin && enabled) { result.set(plugin, enabled[1] === 'true'); }
	}
	return result;
}

export function skillMetadata(text: string, fallback: string): { name: string; description: string } {
	const frontmatter = /^---\s*\r?\n([\s\S]*?)\r?\n---(?:\s|$)/.exec(text)?.[1] ?? '';
	const field = (key: string): string => {
		const match = new RegExp(`^${key}:\\s*(.*)$`, 'm').exec(frontmatter);
		if (!match) { return ''; }
		const value = match[1].trim();
		if (/^[>|][-+]?\s*$/.test(value)) {
			return (frontmatter.slice(match.index + match[0].length).match(/^(?:\r?\n[ \t]+[^\r\n]*)+/)?.[0] ?? '').trim().replace(/\s+/g, ' ');
		}
		return value.replace(/^(['"])([\s\S]*)\1$/, '$2');
	};
	return { name: field('name') || fallback, description: field('description') || 'Reusable instructions for your agent.' };
}
