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
import { CleanSlateContextBudgetManager } from '../agent/cleanSlateContextBudgetManager.js';
import { buildSteeringChatMessage, CleanSlateSteeringInbox } from '../agent/cleanSlateSteering.js';
import { CleanSlateHostedAgentRuntime } from '../node/cleanSlateHostedAgentRuntime.js';
import { CleanSlateNodeAgentRuntime, createNodeProviderConfiguration } from '../node/cleanSlateNodeAgentRuntime.js';
import type { ICleanSlateThreadSessionUpdate } from '../protocol/cleanSlateAI.js';

const configuration = createNodeProviderConfiguration({ provider: 'openai', model: 'gpt-4o', apiKey: 'test' });
const IMAGE = 'data:image/png;base64,iVBORw0KGgo=';

/** The model reads one file per turn for `toolTurns` turns, then answers. */
async function withRuntime<T>(toolTurns: number, onRequest: (turn: number, runtime: CleanSlateNodeAgentRuntime) => void,
	use: (runtime: CleanSlateNodeAgentRuntime, requests: any[][]) => Promise<T>): Promise<T> {
	const root = await mkdtemp(path.join(tmpdir(), 'cleanslate-steering-'));
	await writeFile(path.join(root, 'file.txt'), 'content');
	const runtime = new CleanSlateNodeAgentRuntime({
		rootPath: root, workspaceStorageHome: path.join(root, '.private'), approveTool: () => true, configuration
	});
	const requests: any[][] = [];
	(runtime as any).mainService.openAICompatibleChatStream = (request: any) => {
		requests.push(JSON.parse(JSON.stringify(request.messages)));
		const turn = requests.length;
		const emitter = new Emitter<any>();
		setTimeout(() => {
			onRequest(turn, runtime);
			const send = (part: unknown) => emitter.fire(`data: ${JSON.stringify(part)}\n\n`);
			if (turn > toolTurns) {
				send({ type: 'text', content: `Answer ${turn}.` });
			} else {
				send({ type: 'text', content: `Step ${turn}.` });
				send({ type: 'tool_call', call: { id: `call-${turn}`, toolName: 'read_file_range', input: { path: 'file.txt', startLine: turn, endLine: turn } } });
			}
			emitter.fire(null);
		}, 0);
		return emitter.event;
	};
	try {
		return await use(runtime, requests);
	} finally {
		runtime.dispose();
		await rm(root, { recursive: true, force: true });
	}
}

const mentions = (messages: any[], text: string) => messages.filter(message => JSON.stringify(message.content ?? '').includes(text)).length;

describe('messages sent to a running agent', () => {
	test('the inbox hands each message over once, in order, until it is taken back', () => {
		const inbox = new CleanSlateSteeringInbox();
		inbox.add({ id: 'a', text: 'first' });
		inbox.add({ id: 'a', text: 'first, edited' });
		inbox.add({ id: 'b', text: 'second' });
		inbox.add({ id: 'c', text: 'third' });
		inbox.add({ id: 'empty', text: '  ' });
		assert.equal(inbox.remove('b'), true);
		assert.deepEqual(inbox.take().map(message => message.text), ['first, edited', 'third']);
		assert.deepEqual(inbox.take(), []);
		assert.equal(inbox.remove('a'), false);
	});

	test('shrinking a long run keeps the task and every message sent during it', () => {
		const filler = 'x'.repeat(4000);
		const { messages } = new CleanSlateContextBudgetManager().projectMessagesForProvider([
			{ role: 'system', content: 'Rules' },
			{ role: 'user', content: `Old question ${filler}` },
			{ role: 'assistant', content: `Old answer ${filler}` },
			{ role: 'user', content: '[CONTEXT]\nThe task' },
			buildSteeringChatMessage({ id: 'a', text: 'Use tabs.' }),
			{ role: 'assistant', content: `Progress ${filler}` },
			buildSteeringChatMessage({ id: 'b', text: 'Mention [CONTEXT] in the docs.', images: [IMAGE] })
		], 1000);
		assert.equal(mentions(messages, 'Old question'), 0);
		assert.deepEqual(['The task', 'Use tabs.', 'in the docs.'].map(text => mentions(messages, text)), [1, 1, 1]);
		assert.equal(mentions(messages, 'iVBORw0KGgo'), 1);
	});

	for (const mode of ['run', 'chat', 'plan'] as const) {
		test(`the next model turn reads the message after the tool result (${mode})`, async () => {
			await withRuntime(2, (turn, runtime) => {
				if (turn === 1) { runtime.steer({ id: 'm1', text: 'Use tabs.', images: [IMAGE] }); }
			}, async (runtime, requests) => {
				const parts: any[] = [];
				for await (const part of runtime[mode]('Read the file.')) { parts.push(part); }

				assert.equal(requests.length, 3);
				assert.equal(mentions(requests[0], 'Use tabs.'), 0);
				const last = requests[1].at(-1);
				assert.equal(last.role, 'user');
				assert.match(JSON.stringify(last.content), /Use tabs\./);
				assert.match(JSON.stringify(last.content), /iVBORw0KGgo/);
				assert.equal(requests[1].at(-2).role, 'tool');
				assert.equal(mentions(requests[2], 'Use tabs.'), 1);

				const reported = parts.filter(part => part.type === 'user_message');
				assert.deepEqual(reported.map(part => part.message.id), ['m1']);
				const history = runtime.getSessionSnapshot().threadHistory.filter(message => !message.isInternalState);
				assert.deepEqual(history.slice(0, 3).map(message => [message.role, message.content]), [
					['user', 'Read the file.'], ['assistant', 'Step 1.'], ['user', 'Use tabs.']
				]);
			});
		});
	}

	test('a message the run never reads is not reported and does not leak into the next run', async () => {
		await withRuntime(0, (turn, runtime) => {
			if (turn === 1) { runtime.steer({ id: 'late', text: 'Too late.' }); }
		}, async (runtime, requests) => {
			const parts: any[] = [];
			for await (const part of runtime.run('Say hello.')) { parts.push(part); }
			for await (const part of runtime.run('Say it again.')) { parts.push(part); }
			assert.equal(parts.some(part => part.type === 'user_message'), false);
			assert.equal(requests.length, 2);
			assert.equal(mentions(requests[1], 'Too late.'), 0);
		});
	});

	test('a message can be taken back before the agent reads it', async () => {
		await withRuntime(1, (turn, runtime) => {
			if (turn === 1) {
				runtime.steer({ id: 'm1', text: 'Never mind.' });
				assert.equal(runtime.cancelSteer('m1'), true);
			}
		}, async (runtime, requests) => {
			for await (const _part of runtime.run('Read the file.')) { /* drain */ }
			assert.equal(mentions(requests[1], 'Never mind.'), 0);
			assert.equal(runtime.cancelSteer('m1'), false);
		});
	});

	test('the hosted transcript shows the message where the agent read it', async () => {
		await withRuntime(1, () => undefined, async runtime => {
			const updates: ICleanSlateThreadSessionUpdate[] = [];
			const mainService = (runtime as any).mainService;
			const stream = mainService.openAICompatibleChatStream;
			let turns = 0;
			const host = new CleanSlateHostedAgentRuntime(() => runtime, update => updates.push(update));
			mainService.openAICompatibleChatStream = (request: any) => {
				if (++turns === 1) {
					host.handleRequest({ ...host.getSnapshot('chat')!, request: 'steer',
						steeringMessage: { id: 'm1', text: 'Use tabs.\n\n[context]', displayText: 'Use tabs.' } });
				}
				return stream(request);
			};
			await host.start({ session: { id: 'chat', title: 'Chat', savedAt: 1, history: [] }, text: 'Read the file.', configuration });
			await host.whenSettled('chat');

			const final = host.getSnapshot('chat')!;
			assert.equal(final.live!.outcome, 'completed');
			const transcript = final.session.transcript!;
			assert.deepEqual(transcript.map(message => message.role), ['user', 'assistant', 'user', 'assistant']);
			assert.equal(transcript[2].id, 'm1');
			assert.equal(transcript[2].content, 'Use tabs.');
			assert.match(transcript[1].renderPayload!, /Step 1\./);
			assert.doesNotMatch(transcript[1].renderPayload!, /Answer 2\./);
			assert.match(transcript[3].renderPayload!, /Answer 2\./);
			assert.equal(new Set(transcript.map(message => message.id)).size, 4);
			assert.equal(updates.filter(update => update.live!.isRunning).every(update => update.live!.outcome === undefined), true);

			// Nothing is running now, so the message must stay with its sender.
			host.handleRequest({ ...final, request: 'steer', steeringMessage: { id: 'm2', text: 'After the run.' } });
			await host.start({ session: host.getSnapshot('chat')!.session, text: 'Next.', configuration });
			await host.whenSettled('chat');
			assert.equal(host.getSnapshot('chat')!.session.transcript!.some(message => message.id === 'm2'), false);
		});
	});

	test('the host reports how a run ended', async () => {
		for (const expected of ['cancelled', 'failed', 'needs_input'] as const) {
			let host!: CleanSlateHostedAgentRuntime;
			const runtime = {
				configureRun: async () => { }, restoreSessionSnapshot() { }, dispose() { }, getPendingQuestion: () => undefined,
				getSessionSnapshot: () => ({ version: 1, sessionId: 'chat', threadHistory: [], task: { awaitingApproval: expected === 'needs_input' } }),
				async *run() {
					yield { type: 'chat_text', content: 'Working.' };
					if (expected === 'failed') { throw new Error('Provider unavailable.'); }
					if (expected === 'cancelled') { host.stop('chat'); }
				}
			};
			host = new CleanSlateHostedAgentRuntime(() => runtime as any, () => undefined);
			await host.start({ session: { id: 'chat', title: 'Chat', savedAt: 1, history: [] }, text: 'Go.', configuration });
			await host.whenSettled('chat');
			assert.equal(host.getSnapshot('chat')!.live!.outcome, expected);
			host.dispose();
		}
	});
});
