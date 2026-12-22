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

	test('bounds total image data by replacing the oldest screenshots with placeholders', () => {
		const manager = new CleanSlateContextBudgetManager();
		// 40 x 500k chars of image payload: 20M total image data (over the
		// request-size cap) while measuring only 320k estimated-token chars
		// (under the 512k text budget), so the image cap is what has to act.
		const base64 = 'A'.repeat(500_000);
		const messages: IChatMessage[] = [
			{ role: 'system', content: 'You are an assistant.' },
			{ role: 'system', content: '[COMPACTED CONVERSATION SUMMARY]\nProgress (Done): edited src/example.ts.' }
		];
		for (let i = 1; i <= 40; i++) {
			messages.push({
				role: 'user',
				content: [
					{ type: 'text', text: `screenshot turn ${i}` },
					{ type: 'image_url', image_url: { url: `data:image/png;base64,${base64}` } }
				]
			});
		}
		messages.push({
			role: 'user',
			content: '[CONTEXT]\nWhat did you edit so far?'
		});
		const inputImageChars = totalImageDataChars(messages);
		// 40 x 500k image payloads far exceed the request-size cap...
		assert.ok(inputImageChars > 18_000_000);
		// ...while their estimated-token measurement stays under the budget.
		assert.ok(manager.getMessagesCharCount(messages) <= 512_000);

		const projection = manager.projectMessagesForProvider(messages, 512_000);
		const projectedImageChars = totalImageDataChars(projection.messages);
		const placeholders = projection.messages
			.flatMap(message => Array.isArray(message.content) ? message.content : [])
			.filter(part => part?.type === 'text' && part.text === '[older screenshot removed to keep the request small]');

		assert.ok(projectedImageChars <= 18_000_000, `projected image data must fit the cap, got ${projectedImageChars}`);
		assert.ok(placeholders.length > 0, 'the oldest screenshots are replaced with placeholders');
		// The oldest turns are the ones replaced; the newest keep their images.
		const firstTurnImage = projection.messages
			.find(message => Array.isArray(message.content) && message.content.some(part => part?.type === 'text' && part.text === 'screenshot turn 1'));
		assert.ok(firstTurnImage, 'the first screenshot turn still exists');
		assert.ok(!Array.isArray(firstTurnImage!.content) || firstTurnImage!.content.every(part => part.type !== 'image_url'), 'the oldest screenshot is the one replaced');
		const lastScreenshotTurn = projection.messages
			.find(message => Array.isArray(message.content) && message.content.some(part => part?.type === 'text' && part.text === 'screenshot turn 40'));
		assert.ok(lastScreenshotTurn, 'the last screenshot turn still exists');
		assert.ok(Array.isArray(lastScreenshotTurn!.content) && lastScreenshotTurn!.content.some(part => part?.type === 'image_url'), 'the newest screenshots are kept');
		assert.ok(hasContinuationSummary(projection.messages), 'the continuation summary survives the image cap');
	});

	test('never replaces images in the most recent user message even when they alone exceed the cap', () => {
		const manager = new CleanSlateContextBudgetManager();
		const base64 = 'A'.repeat(20_000_000);
		const messages: IChatMessage[] = [
			{ role: 'system', content: 'You are an assistant.' },
			{ role: 'user', content: 'take a look at this one' },
			{
				role: 'user',
				content: [
					{ type: 'text', text: '[CONTEXT]\nInspect the attached screenshot.' },
					{ type: 'image_url', image_url: { url: `data:image/png;base64,${base64}` } }
				]
			}
		];

		const projection = manager.projectMessagesForProvider(messages, 512_000);
		const latestImages = projection.messages
			.flatMap(message => Array.isArray(message.content) ? message.content : [])
			.filter(part => part?.type === 'image_url');

		assert.equal(latestImages.length, 1, 'the current message keeps its image even over the cap');
		assert.equal(latestImages[0]!.image_url!.url.length, base64.length + 'data:image/png;base64,'.length);
		assert.ok(projection.messages.every(message =>
			!Array.isArray(message.content)
			|| !message.content.some(part => part?.type === 'text' && part.text === '[older screenshot removed to keep the request small]')
		), 'no placeholder was inserted anywhere');
	});

	test('projection does not modify the input messages or their saved history', () => {
		const manager = new CleanSlateContextBudgetManager();
		const base64 = 'A'.repeat(1_600_000);
		const messages: IChatMessage[] = [
			{ role: 'system', content: 'You are an assistant.' },
			{
				role: 'user',
				content: [
					{ type: 'text', text: 'screenshot turn' },
					{ type: 'image_url', image_url: { url: `data:image/png;base64,${base64}` } }
				]
			}
		];
		for (let i = 1; i <= 20; i++) {
			messages.push({
				role: 'user',
				content: [
					{ type: 'text', text: `screenshot turn ${i}` },
					{ type: 'image_url', image_url: { url: `data:image/png;base64,${base64}` } }
				]
			});
		}
		const before = JSON.stringify(messages);

		manager.projectMessagesForProvider(messages, 512_000);

		assert.equal(JSON.stringify(messages), before, 'the caller message list is untouched');
	});

	test('leaves a single screenshot alone', () => {
		const manager = new CleanSlateContextBudgetManager();
		const messages = buildImageBudgetMessages(1_600_000);

		const projection = manager.projectMessagesForProvider(messages, 512_000);
		const imageParts = projection.messages
			.flatMap(message => Array.isArray(message.content) ? message.content : [])
			.filter(part => part?.type === 'image_url');

		assert.equal(imageParts.length, 1, 'the single screenshot from #4 stays');
		assert.ok(projection.messages.every(message =>
			!Array.isArray(message.content)
			|| !message.content.some(part => part?.type === 'text' && part.text === '[older screenshot removed to keep the request small]')
		), 'no placeholder replaces it');
		assert.ok(hasContinuationSummary(projection.messages), 'the summary is still there');
	});
});

function totalImageDataChars(messages: readonly IChatMessage[]): number {
	return messages.reduce((total, message) => {
		if (!Array.isArray(message.content)) {
			return total;
		}
		return message.content.reduce((partTotal, part) => partTotal
			+ (part?.type === 'image_url' ? (part.image_url?.url.length ?? 0) : 0), total);
	}, 0);
}
