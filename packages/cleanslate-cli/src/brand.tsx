/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import React from 'react';
import { Box, Text } from 'ink';

/** Rows taken by {@link CleanSlateBanner}. */
export const CLEANSLATE_BANNER_ROWS = 4;

type LogoRow = ReadonlyArray<readonly [color: string, text: string]>;

const white = '#fafafa';
const gray = '#b4b4bb';
const dark = '#73737d';

/**
 * Portable terminal rendering of the folded C used by the CleanSlate desktop
 * application, largest first. It deliberately uses standard Unicode Braille
 * patterns instead of a terminal-specific inline-image protocol. Every other
 * dot is drawn, which keeps the shape light and its corners sharp.
 */
const LOGOS: ReadonlyArray<readonly LogoRow[]> = [
	[
		[[white, '    ⢀⢄⢔⢕⢕⢕⢕⢕⢕⢕⢕⢕⢕⢕⢕⢕']],
		[[white, ' ⢀⢀⢔⢕⢕⢕⢕⢕⢕⢕⢕⢕⢕⢕⢕⢕⢕⢕⢕']],
		[[gray, '⢔'], [white, '⢕⢕⢕⢕⢕⠑⠑⠑⠑⠑⠑⠑⠑⠑⠑⠑⠑⠑⠑']],
		[[gray, '⢕⢕⢕⢕⢕⢕              ']],
		[[gray, '⢕⢕⢕⢕⢕⢕              ']],
		[[gray, '⢕⢕⢕⢕⢕⢕              ']],
		[[gray, '⠑'], [dark, '⢕⢕⢕⢕⢕⢔⢔⢔'], [white, '⢔⢔⢔⢔⢔⢔⢔⢔⢔⢔⢔']],
		[[dark, '  ⠑⢕⢕⢕⢕⢕⢕⢕⢕⢕'], [white, '⢕⢕⢕⢕⢕⢕⢕⢕']],
		[[dark, '     ⠑⢕⢕⢕⢕⢕⢕⢕⢕'], [white, '⢕⢕⢕⢕⢕⢕']]
	],
	[
		[[white, '   ⢀⢔⢕⢕⢕⢕⢕⢕⢕⢕⢕⢕⢕']],
		[[white, '⢀⢔⢕⢕⢕⢕⢕⢕⢕⢕⢕⢕⢕⢕⢕⢕']],
		[[gray, '⢕⢕⢕⢕⢕           ']],
		[[gray, '⢕⢕⢕⢕⢕           ']],
		[[gray, '⢕⢕⢕⢕⢕'], [dark, '⢀⢀'], [white, '⢀⢀⢀⢀⢀⢀⢀⢀⢀']],
		[[dark, ' ⠑⢕⢕⢕⢕⢕⢕'], [white, '⢕⢕⢕⢕⢕⢕⢕⢕']],
		[[dark, '   ⠑⢕⢕⢕⢕⢕⢕⢕'], [white, '⢕⢕⢕⢕⢕']]
	],
	[
		[[white, ' ⢀⢔⢔⢕⢕⢕⢕⢕⢕⢕']],
		[[gray, '⢔'], [white, '⢕⢕⠕⠑⠑⠑⠑⠑⠑⠑']],
		[[gray, '⢕⢕⢕⠅       ']],
		[[gray, '⠑⢕⢕'], [dark, '⢅⢄'], [white, '⢄⢄⢄⢄⢄⢄']],
		[[dark, '  ⠑⢕⢕⢕⢕'], [white, '⢕⢕⢕⢕']]
	],
	[
		[[gray, '⢀'], [white, '⢔⠔⠕⠕⠕⠕⠕']],
		[[gray, '⢕⢕⠅     ']],
		[[dark, '⠁⠑⢕⢕⢕'], [white, '⢕⢕⢕']]
	]
];

function LogoRows({ rows }: { rows: readonly LogoRow[] }) {
	return (
		<Box flexDirection="column" flexShrink={0}>
			{rows.map((row, index) => (
				<Text key={index}>{row.map(([color, text], part) => <Text key={part} color={color}>{text}</Text>)}</Text>
			))}
		</Box>
	);
}

export function CleanSlateTerminalLogo() {
	return <Box flexShrink={0} marginRight={2}><LogoRows rows={LOGOS[LOGOS.length - 1]} /></Box>;
}

/** The largest logo that leaves a blank row above and below it, or undefined when none fits. */
export function centeredLogoRows(availableRows: number, columns: number): readonly LogoRow[] | undefined {
	return LOGOS.find(rows => {
		const width = rows[0].reduce((total, [, text]) => total + text.length, 0);
		return availableRows >= rows.length + 2 && columns >= width + 2;
	});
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
