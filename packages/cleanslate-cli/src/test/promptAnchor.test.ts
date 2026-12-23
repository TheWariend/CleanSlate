/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { createElement, type ReactElement } from 'react';
import { Box, render, Text } from 'ink';
import { centeredLogoRows, CLEANSLATE_BANNER_ROWS, CleanSlateBanner, CleanSlateCenteredLogo } from '../brand.js';
import { nextPromptAnchor, promptAnchorFitsViewport, promptAnchorMinHeight, settlePromptAnchor, wrappedRowCount } from '../promptAnchor.js';

const input = { historyKey: 'a', itemCount: 1, bannerRows: 6, viewportRows: 24 };

test('prompt anchor fills a short screen and gives rows back as the transcript grows', () => {
	const start = nextPromptAnchor(undefined, input);
	assert.equal(promptAnchorMinHeight(start), 17);
	const grown = nextPromptAnchor(settlePromptAnchor(start, 17), { ...input, itemCount: 6 });
	assert.equal(promptAnchorMinHeight(grown), 12);
	assert.equal(promptAnchorFitsViewport(grown), true);
});

test('prompt anchor holds the bottom row after an overlay closes on a full screen', () => {
	const full = settlePromptAnchor(nextPromptAnchor(undefined, { ...input, itemCount: 100 }), 5);
	const overlay = settlePromptAnchor(nextPromptAnchor(full, { ...input, itemCount: 100 }), 18);
	assert.equal(promptAnchorMinHeight(nextPromptAnchor(overlay, { ...input, itemCount: 100 })), 18);
	assert.equal(promptAnchorFitsViewport(overlay), false);
});

test('prompt anchor keeps written rows when the list shrinks and restarts for a new history', () => {
	const start = settlePromptAnchor(nextPromptAnchor(undefined, { ...input, itemCount: 5 }), 13);
	const shrunk = nextPromptAnchor(start, { ...input, itemCount: 3 });
	assert.equal(shrunk.writtenRows, 10);
	assert.equal(nextPromptAnchor(shrunk, { ...input, itemCount: 5 }).writtenRows, 12);
	assert.equal(nextPromptAnchor(shrunk, { ...input, historyKey: 'b' }).writtenRows, 6);
});

test('prompt anchor follows the viewport when it is resized', () => {
	const start = settlePromptAnchor(nextPromptAnchor(undefined, input), 17);
	assert.equal(promptAnchorMinHeight(nextPromptAnchor(start, { ...input, viewportRows: 40 }, 17)), 33);
	assert.equal(promptAnchorMinHeight(nextPromptAnchor(start, { ...input, viewportRows: 15 }, 17)), 8);
});

async function firstFrame(element: ReactElement, width: number): Promise<string[]> {
	const stdout = Object.assign(new PassThrough(), { columns: width, rows: 24 });
	let frame = '';
	stdout.once('data', chunk => { frame = String(chunk); });
	const app = render(element, { stdout: stdout as unknown as NodeJS.WriteStream, debug: true, patchConsole: false });
	app.unmount();
	await app.waitUntilExit();
	return frame.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '').split('\n');
}

test('banner takes its declared number of rows', async () => {
	for (const width of [20, 80]) {
		const rows = await firstFrame(createElement(Box, { flexDirection: 'column' },
			createElement(CleanSlateBanner, { width, detail: 'session · /a/long/workspace/path' }),
			createElement(Text, null, 'below')
		), width);
		assert.equal(rows.indexOf('below'), CLEANSLATE_BANNER_ROWS);
		assert.equal(rows[1].indexOf('CLEANSLATE'), 2);
		assert.equal(rows[2].indexOf('session'), 2);
	}
});

test('start screen logo is centered in the free space', async () => {
	const rows = await firstFrame(createElement(Box, { width: 80, height: 17, flexDirection: 'column' },
		createElement(CleanSlateCenteredLogo, { availableRows: 17, columns: 80 })
	), 80);
	const drawn = rows.map((row, index) => row.trim() ? index : -1).filter(index => index >= 0);
	assert.deepEqual([drawn[0], drawn.at(-1)], [4, 12]);
	assert.equal(rows[8].search(/\S/), (80 - 20) / 2);
	assert.equal(rows[4].trimEnd().length, (80 + 20) / 2);
});

test('start screen logo shrinks and then disappears when space runs out', () => {
	assert.deepEqual([11, 10, 8, 6, 4].map(rows => centeredLogoRows(rows, 80)?.length), [9, 7, 5, 3, undefined]);
	assert.equal(centeredLogoRows(20, 20)?.length, 7);
	assert.equal(centeredLogoRows(20, 9), undefined);
});

test('wrapped text rows are counted the way the terminal draws them', () => {
	assert.equal(wrappedRowCount('Type /help for commands.', 30), 1);
	assert.equal(wrappedRowCount('Type /help for commands.', 18), 2);
	assert.equal(wrappedRowCount('abcdefghij', 4), 3);
	assert.equal(wrappedRowCount('one\ntwo', 10), 2);
	assert.equal(wrappedRowCount('', 10), 1);
});
