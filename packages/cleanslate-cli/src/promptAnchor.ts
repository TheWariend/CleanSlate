/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * Keeps the prompt on the bottom rows of the terminal while settled conversation is written
 * to the terminal's own scrollback.
 *
 * The screen is made of permanently written rows followed by a live region that is redrawn in
 * place. Padding the live region so both together reach the lowest row used so far holds the
 * prompt still when the transcript is short, and when an overlay above the prompt closes.
 */
export interface IPromptAnchor {
	/** Identifies the scrollback history being written; a new key starts from a clean screen. */
	historyKey: string;
	/** Items handed to the scrollback writer so far. */
	itemCount: number;
	/** Rows permanently written for this history. */
	writtenRows: number;
	/** Lowest row reached, counted from the first row of this history. */
	bottomRow: number;
	viewportRows: number;
}

export interface IPromptAnchorInput {
	historyKey: string;
	itemCount: number;
	/** Rows taken by the first item (the banner). Every later item is a single row. */
	bannerRows: number;
	viewportRows: number;
}

/** The cursor rests on the row below the live region, so one row is never drawn on. */
function usableRows(viewportRows: number): number {
	return Math.max(1, viewportRows - 1);
}

export function nextPromptAnchor(previous: IPromptAnchor | undefined, input: IPromptAnchorInput, liveRows = 0): IPromptAnchor {
	const { historyKey, itemCount, bannerRows, viewportRows } = input;
	if (!previous || previous.historyKey !== historyKey) {
		return {
			historyKey,
			itemCount,
			writtenRows: itemCount > 0 ? bannerRows + itemCount - 1 : 0,
			bottomRow: usableRows(viewportRows),
			viewportRows
		};
	}
	// Written rows are never taken back, so a shorter list leaves the total unchanged.
	const writtenRows = previous.writtenRows + Math.max(0, itemCount - previous.itemCount);
	// A live region taller than the new viewport makes the renderer clear and redraw everything,
	// so the earlier bottom row no longer describes what is on screen.
	const redrawn = viewportRows !== previous.viewportRows && liveRows >= viewportRows;
	return {
		historyKey,
		itemCount,
		writtenRows,
		bottomRow: Math.max(redrawn ? 0 : previous.bottomRow, usableRows(viewportRows)),
		viewportRows
	};
}

/** Minimum height of the live region that places its last row on the bottom row. */
export function promptAnchorMinHeight(anchor: IPromptAnchor): number {
	return Math.min(usableRows(anchor.viewportRows), Math.max(0, anchor.bottomRow - anchor.writtenRows));
}

/** Records the measured live region, which may have pushed the bottom row further down. */
export function settlePromptAnchor(anchor: IPromptAnchor, liveRows: number): IPromptAnchor {
	return { ...anchor, bottomRow: Math.max(anchor.bottomRow, anchor.writtenRows + liveRows) };
}

/** True while the whole history is still on screen, so it can be redrawn without duplicates. */
export function promptAnchorFitsViewport(anchor: IPromptAnchor): boolean {
	return anchor.bottomRow <= usableRows(anchor.viewportRows);
}

/** Rows taken by text wrapped at spaces, with words longer than a row broken across rows. */
export function wrappedRowCount(text: string, width: number): number {
	const safeWidth = Math.max(1, width);
	let rows = 0;
	for (const line of text.split('\n')) {
		rows += 1;
		let used = 0;
		for (const word of line.match(/\s+|\S+/g) ?? []) {
			if (used > 0 && used + word.length > safeWidth) {
				rows += 1;
				used = 0;
			}
			rows += Math.max(0, Math.ceil(word.length / safeWidth) - 1);
			used += word.length > safeWidth ? word.length % safeWidth || safeWidth : word.length;
		}
	}
	return rows;
}
