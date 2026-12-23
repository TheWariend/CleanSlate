/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { Emitter } from '../core/event.js';
import { CleanSlateVisibleText } from '../agent/cleanSlateVisibleText.js';
import { PROGRESS_UPDATE_REMINDER, PROGRESS_UPDATES_OFF_INSTRUCTION, SILENT_TOOL_TURN_LIMIT } from '../composer/instructions/progressUpdates.js';
import { composePrompt } from '../composer/promptComposer.js';
import { CleanSlateNodeAgentRuntime, createNodeProviderConfiguration } from '../node/cleanSlateNodeAgentRuntime.js';

const TOOL_TURNS = SILENT_TOOL_TURN_LIMIT + 1;

/** Runs an agent that reads one file per turn, writing `updates[turn]` alongside the call. */
async function runAgent(updates: Record<number, string>, options: { progressUpdates?: boolean; mode?: 'run' | 'plan' | 'chat' } = {}) {
	const root = await mkdtemp(path.join(tmpdir(), 'cleanslate-progress-'));
	for (let turn = 1; turn <= TOOL_TURNS; turn++) {
		await writeFile(path.join(root, `file-${turn}.txt`), `content ${turn}`);
	}
	const runtime = new CleanSlateNodeAgentRuntime({
		rootPath: root,
		workspaceStorageHome: path.join(root, '.private'),
		approveTool: () => true,
		progressUpdates: options.progressUpdates,
		configuration: createNodeProviderConfiguration({ provider: 'openai', model: 'gpt-4o', apiKey: 'test' })
	});
	const requests: string[] = [];
	(runtime as any).mainService.openAICompatibleChatStream = (request: any) => {
		requests.push(JSON.stringify(request.messages));
		const turn = requests.length;
		const emitter = new Emitter<any>();
		setTimeout(() => {
			const send = (part: unknown) => emitter.fire(`data: ${JSON.stringify(part)}\n\n`);
			if (turn > TOOL_TURNS) {
				send({ type: 'text', content: 'All done.' });
			} else {
				if (updates[turn]) {
					send({ type: 'text', content: updates[turn] });
				}
				send({ type: 'tool_call', call: { id: `call-${turn}`, toolName: 'read_file', input: { path: `file-${turn}.txt` } } });
			}
			emitter.fire(null);
		}, 0);
		return emitter.event;
	};
	const parts: any[] = [];
	try {
		for await (const part of runtime[options.mode ?? 'run']('Read the files.')) {
			parts.push(part);
		}
		return { parts, requests, history: runtime.getSessionSnapshot().threadHistory };
	} finally {
		runtime.dispose();
		await rm(root, { recursive: true, force: true });
	}
}

const toolResults = (request: string) => JSON.parse(request).filter((message: any) => message.role === 'tool').map((message: any) => String(message.content));
const reminders = (request: string) => request.split(PROGRESS_UPDATE_REMINDER).length - 1;

describe('progress updates', () => {
	test('both agent profiles ask for updates and chat mode does not', () => {
		const text = (options: Parameters<typeof composePrompt>[0]) => composePrompt(options).map(part => part.type === 'text' ? part.text : '').join('\n');
		assert.match(text({ mode: 'Execution' }), /<progress_updates>/);
		assert.match(text({ mode: 'Execution', domainProfileId: 'general' }), /<progress_updates>/);
		assert.doesNotMatch(text({ mode: 'Chat' }), /<progress_updates>/);
		for (const domainProfileId of ['coding', 'general']) {
			const off = text({ mode: 'Execution', domainProfileId, progressUpdates: false });
			assert.doesNotMatch(off, /<progress_updates>/);
			assert.ok(off.includes(PROGRESS_UPDATES_OFF_INSTRUCTION));
		}
	});

	test('streams an update before the tool call it introduces and does not end the run', async () => {
		const { parts, history } = await runAgent({ 1: 'I will read the files first.' });
		const update = parts.findIndex(part => part.type === 'chat_text' && part.content === 'I will read the files first.');
		const firstTool = parts.findIndex(part => part.type === 'tool_start');
		assert.ok(update >= 0 && update < firstTool);
		assert.equal(parts.filter(part => part.type === 'task_complete').length, 1);
		assert.equal(history.at(-1)?.content, 'I will read the files first.\n\nAll done.');
	});

	for (const mode of ['run', 'plan'] as const) {
		test(`reminds a silent agent once per silent stretch (${mode})`, async () => {
			const { requests } = await runAgent({}, { mode });
			assert.equal(reminders(requests[SILENT_TOOL_TURN_LIMIT - 1]), 0);
			assert.equal(reminders(requests[SILENT_TOOL_TURN_LIMIT]), 1);
			assert.equal(reminders(requests[TOOL_TURNS]), 1);
			// Oversized results lose their end, so the reminder has to come first.
			assert.ok(toolResults(requests[SILENT_TOOL_TURN_LIMIT]).at(-1)!.startsWith(PROGRESS_UPDATE_REMINDER));
		});
	}

	test('an update restarts the count', async () => {
		const { requests } = await runAgent({ 3: 'Two files read, two to go.' });
		assert.equal(reminders(requests.at(-1)!), 0);
	});

	test('stays quiet in chat mode and when the host turns updates off', async () => {
		const chat = await runAgent({}, { mode: 'chat' });
		assert.equal(reminders(chat.requests.at(-1)!), 0);
		const off = await runAgent({}, { progressUpdates: false });
		assert.equal(reminders(off.requests.at(-1)!), 0);
		assert.ok(off.requests[0].includes(PROGRESS_UPDATES_OFF_INSTRUCTION));
		assert.ok(!off.requests[0].includes('<progress_updates>'));
	});

	test('visible text keeps a break between turns but not between deltas', () => {
		const text = new CleanSlateVisibleText();
		text.append({ type: 'assistant_turn_start', phase: 'EXECUTION', turnId: '1' });
		text.append({ type: 'chat_text', content: 'Found ' });
		text.append({ type: 'chat_text', content: 'it.' });
		text.append({ type: 'assistant_turn_start', phase: 'EXECUTION', turnId: '2' });
		assert.equal(text.append({ type: 'chat_text', content: 'Fixed.' }), '\n\nFixed.');
		text.append({ type: 'assistant_turn_complete', phase: 'EXECUTION', turnId: '2' });
		// A stop message from the runtime has no turn of its own.
		text.append({ type: 'chat_text', content: 'Turn limit reached.' });
		assert.equal(text.toString(), 'Found it.\n\nFixed.\n\nTurn limit reached.');
	});
});
