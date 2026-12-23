/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import React from 'react';
import { Box, Text } from 'ink';

/** Rows taken by {@link CleanSlateBanner}. */
export const CLEANSLATE_BANNER_ROWS = 4;

const LOGO_COLORS = { top: '#fafafa', side: '#b4b4bb', bottom: '#73737d' };

/**
 * Portable terminal rendering of the faceted C used by the CleanSlate desktop
 * application. It deliberately uses standard Unicode blocks instead of a
 * terminal-specific inline-image protocol. Half blocks keep the strokes light.
 */
const SMALL_LOGO = [
	{ color: LOGO_COLORS.top, text: ' ▄▀▀▀▀' },
	{ color: LOGO_COLORS.side, text: '█     ' },
	{ color: LOGO_COLORS.bottom, text: ' ▀▄▄▄▄' }
];

const LARGE_LOGO = [
	{ color: LOGO_COLORS.top, text: '   ▄▀▀▀▀▀▀▀▀▀' },
	{ color: LOGO_COLORS.top, text: ' ▄▀          ' },
	{ color: LOGO_COLORS.side, text: '█            ' },
	{ color: LOGO_COLORS.side, text: '█            ' },
	{ color: LOGO_COLORS.bottom, text: ' ▀▄          ' },
	{ color: LOGO_COLORS.bottom, text: '   ▀▄▄▄▄▄▄▄▄▄' }
];

function LogoRows({ rows }: { rows: typeof SMALL_LOGO }) {
	return <>{rows.map((row, index) => <Text key={index} color={row.color}>{row.text}</Text>)}</>;
}

export function CleanSlateTerminalLogo() {
	return (
		<Box flexDirection="column" flexShrink={0} marginRight={4}>
			<LogoRows rows={SMALL_LOGO} />
		</Box>
	);
}

/** The largest logo that leaves a blank row above and below it, or undefined when none fits. */
export function centeredLogoRows(availableRows: number, columns: number): typeof SMALL_LOGO | undefined {
	return [LARGE_LOGO, SMALL_LOGO].find(rows => availableRows >= rows.length + 2 && columns >= rows[0].text.length + 2);
}

/** Fills the free space of its column and centers the logo in it. */
export function CleanSlateCenteredLogo({ availableRows, columns }: { availableRows: number; columns: number }) {
	const rows = centeredLogoRows(availableRows, columns);
	return rows ? (
		<Box flexGrow={1} flexDirection="column" alignItems="center" justifyContent="center">
			<LogoRows rows={rows} />
		</Box>
	) : null;
}

/** The width is explicit because a banner written to scrollback renders outside the root box and
 * has no parent to stretch against. */
export function CleanSlateBanner({ width, detail }: { width: number; detail: string }) {
	return (
		<Box width={width} borderStyle="round" borderColor="#d4d4d8" paddingX={1} flexDirection="column">
			<Text color="#d4d4d8" bold wrap="truncate-end">CLEANSLATE</Text>
			<Text color="#71717a" wrap="truncate-middle">{detail}</Text>
		</Box>
	);
}
