/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { requestCommandApproval } from '../cli.js';

test('non-interactive command approval refuses by default', async () => {
	const input = new PassThrough();
	const output = new PassThrough();
	assert.equal(await requestCommandApproval({ command: 'echo unsafe' }, input, output), false);
});

test('an answer can be remembered for the project, and the prompt says why it asks', async () => {
	for (const [answer, approved, effect] of [['p', true, 'allow'], ['b', false, 'block'], ['y', true, undefined], ['', false, undefined]] as const) {
		const input = Object.assign(new PassThrough(), { isTTY: true });
		const output = new PassThrough();
		let saved: unknown;
		const result = requestCommandApproval({ command: 'npm test', explanation: 'Runs project tools.', suggestedRules: ['npm test'] }, input, output,
			(kind, rules) => { saved = [kind, rules]; });
		input.write(`${answer}\n`);
		assert.equal(await result, approved, answer);
		assert.deepEqual(saved, effect && [effect, ['npm test']]);
		assert.match(String(output.read()), /Why CleanSlate asks: Runs project tools\./);
	}
});
