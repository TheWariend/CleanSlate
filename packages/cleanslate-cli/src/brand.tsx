/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import React from 'react';
import { Box, Text } from 'ink';

/** Rows taken by {@link CleanSlateBanner} with one line of detail below the logo. */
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

/**
 * Framed banner with the logo in the center. The name and an optional subtitle stay on the left
 * of the logo, and detail goes on its own row below. The width is explicit because a banner
 * written to scrollback renders outside the root box and has no parent to stretch against.
 */
export function CleanSlateBanner({ width, subtitle, detail }: { width: number; subtitle?: string; detail?: string }) {
	return (
		<Box width={width} borderStyle="round" borderColor="#d4d4d8" paddingX={1} flexDirection="column">
			<Box alignItems="center">
				{/* Equal side columns keep the logo centered whatever the text on the left. */}
				<Box flexGrow={1} flexBasis={0} flexDirection="column">
					<Text color="#d4d4d8" bold wrap="truncate-end">CLEANSLATE</Text>
					{subtitle && <Text color="#71717a" wrap="truncate-end">{subtitle}</Text>}
				</Box>
				<Box flexShrink={0}><CleanSlateTerminalLogo /></Box>
				<Box flexGrow={1} flexBasis={0} />
			</Box>
			{detail && <Text color="#71717a" wrap="truncate-middle">{detail}</Text>}
		</Box>
	);
}
