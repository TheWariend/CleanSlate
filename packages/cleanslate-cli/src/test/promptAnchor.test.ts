/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { createElement } from 'react';
import { Box, render, Text } from 'ink';
import { CLEANSLATE_BANNER_ROWS, CleanSlateBanner } from '../brand.js';
import { nextPromptAnchor, promptAnchorFitsViewport, promptAnchorMinHeight, settlePromptAnchor } from '../promptAnchor.js';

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

test('banner centers the logo, keeps the text on the left and takes its declared rows', async () => {
	for (const width of [36, 80]) {
		const stdout = Object.assign(new PassThrough(), { columns: width, rows: 24 });
		let frame = '';
		stdout.once('data', chunk => { frame = String(chunk); });
		const app = render(createElement(Box, { flexDirection: 'column' },
			createElement(CleanSlateBanner, { width, detail: 'session · /a/long/workspace/path' }),
			createElement(Text, null, 'below')
		), { stdout: stdout as unknown as NodeJS.WriteStream, debug: true, patchConsole: false });
		app.unmount();
		await app.waitUntilExit();
		const rows = frame.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '').split('\n');
		assert.equal(rows.indexOf('below'), CLEANSLATE_BANNER_ROWS);
		// The logo is six columns wide and its middle row starts with its leftmost block.
		assert.equal(rows[2].indexOf('█'), (width - 6) / 2);
		assert.equal(rows[2].indexOf('CLEANSLATE'), 2);
		assert.equal(rows[4].indexOf('session'), 2);
	}
});
