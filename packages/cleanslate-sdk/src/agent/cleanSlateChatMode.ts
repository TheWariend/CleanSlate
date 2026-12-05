/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { ALL_TOOLS } from '../tools/registry.js';
import type { CleanSlateTool } from '../tools/types.js';

export type CleanSlateInteractionMode = 'agent' | 'chat';

const chatReadTools = new Set([
	'read_file', 'read_file_range', 'list_dir', 'find_by_name', 'grep_search',
	'search_workspace', 'search_codebase', 'semantic_search', 'get_open_files',
	'read_reference', 'read_symbols', 'get_definitions', 'find_references',
	'read_lints', 'web_search', 'web_fetch', 'list_skills'
]);

/** Hosts may opt custom read tools in; native action tools always stay blocked. */
export function isCleanSlateChatToolAllowed(tool: CleanSlateTool): boolean {
	if (tool.readOnly === false) return false;
	return ALL_TOOLS.some(nativeTool => nativeTool.name === tool.name) ? chatReadTools.has(tool.name) : tool.readOnly === true;
}
