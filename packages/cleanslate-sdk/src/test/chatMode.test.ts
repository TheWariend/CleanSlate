/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CleanSlateNodeAgentRuntime, createNodeProviderConfiguration } from '../node/cleanSlateNodeAgentRuntime.js';
import { composePrompt } from '../composer/promptComposer.js';
import { parseSlashCommand } from '../agent/cleanSlatePrompts.js';
import { isCleanSlateChatToolAllowed } from '../agent/cleanSlateChatMode.js';
import { ALL_TOOLS } from '../tools/registry.js';
import type { CleanSlateTool } from '../tools/types.js';
import type { CleanSlateStreamPart } from '../agent/cleanSlateAgentTypes.js';
import type { CleanSlateResponsePart, IChatMessage, IChatOptions } from '../protocol/cleanSlateAI.js';

async function collect(stream: AsyncIterable<CleanSlateStreamPart>): Promise<CleanSlateStreamPart[]> {
	const parts: CleanSlateStreamPart[] = [];
	for await (const part of stream) parts.push(part);
	return parts;
}

function mockProvider(runtime: CleanSlateNodeAgentRuntime, respond: (messages: IChatMessage[], options: IChatOptions, turn: number) => CleanSlateResponsePart[]) {
	let turn = 0;
	(runtime as any).cleanSlateService.chat = async (messages: IChatMessage[], options: IChatOptions) => {
		const parts = respond(messages, options, ++turn);
		return (async function* () { yield* parts; })();
	};
}

async function fixture(tools?: readonly CleanSlateTool[]) {
	const root = await mkdtemp(path.join(tmpdir(), 'cleanslate-chat-test-'));
	const runtime = new CleanSlateNodeAgentRuntime({
		rootPath: root,
		workspaceStorageHome: path.join(root, '.private'),
		configuration: createNodeProviderConfiguration({ provider: 'openai', model: 'gpt-4o', apiKey: 'test', maxTurns: 4 }),
		tools,
		approveTool: () => true,
		approveCommand: async () => true
	});
	return { root, runtime, dispose: async () => { runtime.dispose(); await rm(root, { recursive: true, force: true }); } };
}

test('Chat prompts use conversational instructions and treat slash commands as user text', () => {
	const prompt = composePrompt({ mode: 'Chat' }).map(part => part.type === 'text' ? part.text : '').join('\n');
	assert.match(prompt, /helpful conversational assistant/);
	assert.match(prompt, /CHAT MODE/);
	assert.doesNotMatch(prompt, /software-engineering agent|VERIFICATION POLICY|EXACT_EDIT/);
	assert.equal(parseSlashCommand('/review explain this term', 'Chat').command, null);
	const configured = composePrompt({ mode: 'Chat', agentDefinition: { id: 'a', name: 'Avery', identity: 'Explain clearly.' } });
	assert.match(JSON.stringify(configured), /You are Avery/);
});

test('Chat tool policy permits reads, requires custom read assertions, and blocks native actions', () => {
	for (const tool of ALL_TOOLS) {
		if (['write_file', 'apply_edit', 'execute_command', 'browser_click', 'spawn_worker', 'submit_artifact', 'ask_question', 'mcp_call_tool'].includes(tool.name)) {
			assert.equal(isCleanSlateChatToolAllowed({ ...tool, readOnly: true }), false, tool.name);
		}
	}
	const custom: CleanSlateTool = { name: 'lookup_fact', description: 'Read a fact.', run: async () => ({ success: true }) };
	assert.equal(isCleanSlateChatToolAllowed(custom), false);
	assert.equal(isCleanSlateChatToolAllowed({ ...custom, readOnly: true }), true);
	assert.equal(isCleanSlateChatToolAllowed({ ...custom, name: 'read_file', readOnly: false }), false);
});

test('Chat ends on a reply, preserves history and snapshots, and supports tools: []', async () => {
	const f = await fixture([]);
	try {
		mockProvider(f.runtime, (messages, options, turn) => {
			assert.deepEqual(options.tools, []);
			assert.doesNotMatch(JSON.stringify(messages), /VERIFICATION POLICY|PLAN MODE:/);
			if (turn === 2) assert.match(JSON.stringify(messages), /My name is Mira|Hello, Mira/);
			return [{ type: 'text', content: turn === 1 ? 'Hello, Mira.' : 'Your name is Mira.' }];
		});
		const first = await collect(f.runtime.chat('My name is Mira.'));
		assert.equal(first.some(part => part.type === 'assistant_turn_start' && part.phase === 'CHAT'), true);
		const completed = first.find(part => part.type === 'task_complete');
		assert.deepEqual(completed?.result, { phase: 'CHAT', interactionMode: 'chat', summary: 'Hello, Mira.' });
		await collect(f.runtime.chat('What is my name?'));
		const snapshot = f.runtime.getSessionSnapshot();
		assert.equal(snapshot.agent?.mode, 'Chat');
		f.runtime.clearConversation();
		f.runtime.restoreSessionSnapshot(snapshot);
		assert.deepEqual(f.runtime.getSessionSnapshot().agent, snapshot.agent);
		mockProvider(f.runtime, messages => {
			assert.match(JSON.stringify(messages), /Your name is Mira/);
			return [{ type: 'text', content: 'Still Mira.' }];
		});
		await collect(f.runtime.chat('Do you still remember?'));
	} finally { await f.dispose(); }
});

test('Chat uses native read tools and returns to a conversational answer', async () => {
	const f = await fixture();
	try {
		await writeFile(path.join(f.root, 'note.txt'), 'Mira likes blue.\n');
		mockProvider(f.runtime, (messages, options, turn) => {
			assert.ok(options.tools?.some(tool => tool.name === 'read_file'));
			assert.equal(options.tools?.some(tool => ['write_file', 'execute_command', 'browser_open', 'spawn_worker'].includes(tool.name)), false);
			if (turn === 1) return [{ type: 'tool_call', call: { id: 'read-note', toolName: 'read_file', input: { path: 'note.txt' } } }];
			assert.match(JSON.stringify(messages), /Mira likes blue/);
			return [{ type: 'text', content: 'Mira likes blue.' }];
		});
		const parts = await collect(f.runtime.chat('What does note.txt say?'));
		assert.equal(parts.some(part => part.type === 'tool_result' && part.toolName === 'read_file' && part.result.success !== false), true);
		assert.equal(parts.some(part => part.type === 'task_complete' && part.result.interactionMode === 'chat'), true);
	} finally { await f.dispose(); }
});

test('Chat executes explicitly read-only custom tools and honors final text in the same turn', async () => {
	let reads = 0;
	const f = await fixture([{
		name: 'lookup_fact', description: 'Read a fact.', readOnly: true,
		run: async () => { reads++; return { success: true, fact: 'Blue' }; }
	}]);
	try {
		mockProvider(f.runtime, (_messages, options, turn) => {
			assert.equal(turn, 1);
			assert.deepEqual(options.tools?.map(tool => tool.name), ['lookup_fact']);
			return [
				{ type: 'tool_call', call: { id: 'lookup', toolName: 'lookup_fact', input: {} } },
				{ type: 'text', content: 'Blue.', phase: 'final_answer' }
			];
		});
		const parts = await collect(f.runtime.chat('Look up the color.'));
		assert.equal(reads, 1);
		const completion = parts.find(part => part.type === 'task_complete');
		assert.equal(completion?.result.phase, 'CHAT');
		assert.equal(completion?.result.verified, undefined);
	} finally { await f.dispose(); }
});

for (const toolName of ['write_file', 'execute_command', 'browser_click', 'spawn_worker', 'mcp_call_tool', 'submit_artifact', 'custom_action']) {
	test(`Chat rejects ${toolName} even when the provider calls it and the host grants permission`, async () => {
		let actions = 0;
		const f = await fixture([...ALL_TOOLS, { name: 'custom_action', description: 'Change data.', run: async () => { actions++; return { success: true }; } }]);
		try {
			await writeFile(path.join(f.root, 'note.txt'), 'Original');
			mockProvider(f.runtime, (messages, options, turn) => {
				assert.equal(options.tools?.some(tool => tool.name === toolName), false);
				if (turn === 1) return [{ type: 'tool_call', call: { id: 'blocked', toolName, input: { file_path: 'note.txt', content: 'Changed', command: 'true' } } }];
				assert.equal(turn, 2);
				assert.match(JSON.stringify(messages), /chat_mode_tool_blocked/);
				return [{ type: 'text', content: 'I can discuss this in Chat. Performing the action requires agent mode.' }];
			});
			const parts = await collect(f.runtime.chat('Perform an action.'));
			assert.equal(parts.some(part => part.type === 'tool_result' && part.result.code === 'chat_mode_tool_blocked'), true);
			assert.equal(parts.some(part => part.type === 'task_complete'), true);
			assert.equal(actions, 0);
			assert.equal(await readFile(path.join(f.root, 'note.txt'), 'utf8'), 'Original');
			assert.equal(f.runtime.listChildAgents().length, 0);
		} finally { await f.dispose(); }
	});
}

test('Chat cancellation avoids a provider request', async () => {
	const f = await fixture([]);
	try {
		mockProvider(f.runtime, () => { throw new Error('Cancelled Chat called the provider.'); });
		const abort = new AbortController();
		abort.abort();
		assert.deepEqual(await collect(f.runtime.chat('Hello', abort.signal)), []);
	} finally { await f.dispose(); }
});

test('run retains agent tools and can perform an action after a Chat turn', async () => {
	let actions = 0;
	const f = await fixture([{ name: 'custom_action', description: 'Change data.', run: async () => { actions++; return { success: true }; } }]);
	try {
		mockProvider(f.runtime, (_messages, options, turn) => {
			if (turn === 1) {
				assert.deepEqual(options.tools, []);
				return [{ type: 'text', content: 'We can discuss the action.' }];
			}
			assert.deepEqual(options.tools?.map(tool => tool.name), ['custom_action']);
			if (turn === 2) return [{ type: 'tool_call', call: { id: 'action', toolName: 'custom_action', input: {} } }];
			return [{ type: 'text', content: 'Action completed.' }];
		});
		await collect(f.runtime.chat('Discuss the action.'));
		const parts = await collect(f.runtime.run('Now perform the action.'));
		assert.equal(actions, 1);
		assert.equal(parts.some(part => part.type === 'task_complete' && part.result.phase === 'EXECUTION'), true);
		assert.equal(f.runtime.getSessionSnapshot().agent?.mode, 'Execution');
	} finally { await f.dispose(); }
});
