/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import React from 'react';
import { Box, Text } from 'ink';

/** Rows taken by {@link CleanSlateBanner}, including the blank row beneath it. */
export const CLEANSLATE_BANNER_ROWS = 6;

/**
 * Portable terminal rendering of the faceted C used by the CleanSlate desktop
 * application. It deliberately uses standard Unicode blocks instead of a
 * terminal-specific inline-image protocol. Half blocks keep the strokes light.
 */
export function CleanSlateTerminalLogo() {
	return (
		<Box flexDirection="column">
			<Text color="#fafafa"> ▄▀▀▀▀</Text>
			<Text color="#b4b4bb">█</Text>
			<Text color="#73737d"> ▀▄▄▄▄</Text>
		</Box>
	);
}

/** Centered logo, name and one line of detail. The width is explicit because a banner written
 * to scrollback renders outside the root box and has no parent to stretch against. */
export function CleanSlateBanner({ width, detail }: { width: number; detail: string }) {
	return (
		<Box width={width} flexDirection="column" alignItems="center" paddingX={1} marginBottom={1}>
			<CleanSlateTerminalLogo />
			<Text color="#e4e4e7" bold>CLEANSLATE</Text>
			<Text color="#71717a" wrap="truncate-middle">{detail}</Text>
		</Box>
	);
}
