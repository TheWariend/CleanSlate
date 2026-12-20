/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { CleanSlateContextBudgetManager } from '../agent/cleanSlateContextBudgetManager.js';
import type { IChatMessage } from '../protocol/cleanSlateAI.js';

/** Mirrors the regression from issue #4: a screenshot-sized data URL in a user turn. */
function buildImageBudgetMessages(base64Length: number): IChatMessage[] {
	return [
		{ role: 'system', content: 'You are an assistant.' },
		{
			role: 'user',
			content: [
				{ type: 'text', text: 'Look at this screenshot.' },
				{ type: 'image_url', image_url: { url: `data:image/png;base64,${'A'.repeat(base64Length)}` } }
			]
		},
		{
			role: 'system',
			content: '[COMPACTED CONVERSATION SUMMARY]\nProgress (Done): edited src/example.ts to add the dark-mode token.'
		},
		{ role: 'system', content: 'reminder one' },
		{ role: 'system', content: 'reminder two' },
		{ role: 'system', content: 'reminder three' },
		{ role: 'system', content: 'reminder four' },
		{ role: 'user', content: '[CONTEXT]\nWhat did you edit so far?' }
	];
}

function hasContinuationSummary(messages: readonly IChatMessage[]): boolean {
	return messages.some(message =>
		message.role === 'system'
		&& String(message.content).startsWith('[COMPACTED CONVERSATION SUMMARY]'));
}

describe('CleanSlateContextBudgetManager image and summary regression', () => {
	test('counts a large image part by estimated token cost, not serialized base64 length', () => {
		const manager = new CleanSlateContextBudgetManager();
		const smallImage: IChatMessage[] = [
			{ role: 'system', content: 'system prompt' },
			{
				role: 'user',
				content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }]
			}
		];
		const largeImage: IChatMessage[] = [
			{ role: 'system', content: 'system prompt' },
			{
				role: 'user',
				content: [{ type: 'image_url', image_url: { url: `data:image/png;base64,${'A'.repeat(1_600_000)}` } }]
			}
		];

		assert.equal(manager.getMessagesCharCount(smallImage), manager.getMessagesCharCount(largeImage));
		// A screenshot must not look like it exhausted the whole text budget.
		assert.ok(manager.getMessagesCharCount(largeImage) < 20_000);
	});

	test('keeps the continuation summary when projecting a screenshot-sized image under budget pressure', () => {
		const manager = new CleanSlateContextBudgetManager();
		const messages = buildImageBudgetMessages(1_600_000);

		assert.ok(hasContinuationSummary(messages), 'fixture keeps the summary in the saved conversation');
		const projection = manager.projectMessagesForProvider(messages, 512_000);

		assert.ok(hasContinuationSummary(projection.messages), 'the continuation summary must survive projection');
		assert.equal(projection.result.droppedSystemMessages, 0);
		// The screenshot turn stays attached to the current request instead of being
		// counted as a million characters of old history.
		const projectedImage = projection.messages
			.flatMap(message => Array.isArray(message.content) ? message.content : [])
			.find(part => part?.type === 'image_url');
		assert.ok(projectedImage, 'the image attachment must remain part of the provider request');
		assert.equal(manager.getMessagesCharCount(projection.messages), projection.result.afterChars);
		assert.ok(projection.result.afterChars <= 512_000);
	});

	test('keeps the continuation summary while older system messages drop under genuine text budget pressure', () => {
		const manager = new CleanSlateContextBudgetManager();
		const messages: IChatMessage[] = [
			{ role: 'system', content: 'You are an assistant.' },
			{
				role: 'system',
				content: '[COMPACTED CONVERSATION SUMMARY]\nProgress (Done): edited src/example.ts.'
			},
			{ role: 'system', content: 'reminder one' },
			{ role: 'system', content: 'reminder two' },
			{ role: 'system', content: 'reminder three' },
			{ role: 'system', content: 'reminder four' },
			{ role: 'user', content: '[CONTEXT]\nContinue.' }
		];
		for (let i = 1; i <= 6; i++) {
			messages.push({
				role: 'assistant',
				content: `calling tool ${i}`,
				toolCalls: [{ id: `call_${i}`, toolName: 'read_file', input: { path: `file-${i}.ts` } }]
			});
			messages.push({
				role: 'tool',
				toolCallId: `call_${i}`,
				toolName: 'read_file',
				content: `result ${i}\n${'x'.repeat(5_000)}`
			});
		}

		const projection = manager.projectMessagesForProvider(messages, 15_000);

		assert.ok(hasContinuationSummary(projection.messages), 'the summary must survive the system-drop pass');
		assert.equal(projection.result.droppedSystemMessages, 0, 'the summary is not counted as a droppable system message');
		// Genuine text pressure still compacts: old tool transcripts are dropped
		// and the projected request fits the budget again.
		assert.ok(projection.result.droppedToolMessages > 0, 'old tool transcripts are still dropped');
		assert.ok(projection.result.afterChars <= 15_000);
	});

	test('does not count a text part as an image and vice versa', () => {
		const manager = new CleanSlateContextBudgetManager();
		const textOnly: IChatMessage[] = [
			{ role: 'user', content: [{ type: 'text', text: 'x'.repeat(50_000) }] }
		];
		const imageOnly: IChatMessage[] = [
			{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }] }
		];

		assert.ok(manager.getMessagesCharCount(textOnly) >= 50_000);
		assert.ok(manager.getMessagesCharCount(imageOnly) < 10_000);
	});
});
