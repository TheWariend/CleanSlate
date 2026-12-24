/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { PassThrough } from 'node:stream';
import { test, type TestContext } from 'node:test';
import { createElement } from 'react';
import { render } from 'ink';
import { parseArguments } from '../argv.js';
import { editQueuedText, markSending, queueRowCount, restoreQueue, visibleQueue } from '../messageQueue.js';
import { CliSessionStore, type ICliSession } from '../sessions.js';
import { CleanSlateTui } from '../tui.js';

const queue = ['a', 'b', 'c', 'd', 'e', 'f'].map(id => ({ id, text: id }));

test('queue edits keep the order and drop emptied messages', () => {
	assert.deepEqual(editQueuedText(queue.slice(0, 2), 'a', ' new '), [{ id: 'a', text: 'new' }, { id: 'b', text: 'b' }]);
	assert.deepEqual(editQueuedText(queue.slice(0, 2), 'a', '  '), [{ id: 'b', text: 'b' }]);
	const sending = markSending(markSending(queue.slice(0, 3), 'c'), 'b');
	assert.deepEqual(sending.map(item => [item.id, item.sending === true]), [['c', true], ['b', true], ['a', false]]);
	assert.deepEqual(restoreQueue(sending), [{ id: 'c', text: 'c' }, { id: 'b', text: 'b' }, { id: 'a', text: 'a' }]);
	assert.deepEqual(restoreQueue({ broken: true }), []);
});

test('queue rows keep the selected message in view', () => {
	assert.equal(queueRowCount([]), 0);
	assert.equal(queueRowCount(queue), 5);
	assert.deepEqual(visibleQueue(queue, undefined).messages.map(item => item.id), ['a', 'b', 'c', 'd']);
	assert.deepEqual(visibleQueue(queue, 5).messages.map(item => item.id), ['c', 'd', 'e', 'f']);
	assert.equal(visibleQueue(queue.slice(0, 2), 1).start, 0);
});

const strip = (text: string) => text.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '');

/** The real terminal UI and agent against a local model that answers only when told to. */
async function openTerminal(context: TestContext, configure?: (session: ICliSession) => void) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cleanslate-queue-'));
	const previousHome = process.env.CLEANSLATE_HOME;
	process.env.CLEANSLATE_HOME = path.join(root, 'home');
	const workspace = path.join(root, 'workspace');
	fs.mkdirSync(workspace);
	fs.writeFileSync(path.join(workspace, 'notes.txt'), 'hello');
	const requests: string[] = [];
	const waiting: http.ServerResponse[] = [];
	const server = http.createServer((request, response) => {
		let body = '';
		request.on('data', chunk => body += chunk);
		request.on('end', () => {
			const messages = JSON.parse(body || '{}').messages;
			if (!messages) {
				response.end('{"data":[]}');
				return;
			}
			requests.push(JSON.stringify(messages.filter((message: any) => message.role === 'user').at(-1)?.content));
			response.writeHead(200, { 'content-type': 'text/event-stream' });
			waiting.push(response);
		});
	});
	await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
	const args = parseArguments(['--provider', 'custom', '--model', 'test-model', '--cwd', workspace]);
	args.baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
	args.apiKey = 'test';
	const store = new CliSessionStore(workspace, path.join(root, 'home'));
	const session = store.create('custom', 'test-model');
	configure?.(session);
	const stdin = Object.assign(new PassThrough(), { isTTY: true, setRawMode() { }, ref() { }, unref() { } });
	const stdout = Object.assign(new PassThrough(), { columns: 100, rows: 40, isTTY: true });
	let frame = '';
	stdout.on('data', chunk => { frame = strip(String(chunk)); });
	const app = render(createElement(CleanSlateTui, { args, store, initialSession: session }), {
		stdin: stdin as unknown as NodeJS.ReadStream, stdout: stdout as unknown as NodeJS.WriteStream, debug: true, patchConsole: false, exitOnCtrlC: false
	});
	context.after(() => {
		app.unmount();
		server.closeAllConnections();
		server.close();
		if (previousHome === undefined) { delete process.env.CLEANSLATE_HOME; } else { process.env.CLEANSLATE_HOME = previousHome; }
		fs.rmSync(root, { recursive: true, force: true });
	});
	const until = async (what: string, check: () => boolean) => {
		const deadline = Date.now() + 10_000;
		while (!check()) {
			if (Date.now() > deadline) { assert.fail(`${what}\nRequests: ${requests.join('\n')}\n${frame}`); }
			await new Promise(resolve => setTimeout(resolve, 10));
		}
	};
	const press = async (keys: string) => {
		stdin.write(keys);
		await new Promise(resolve => setTimeout(resolve, 60));
	};
	const answer = async (delta: object, finish: string) => {
		await until('The model was not called', () => waiting.length > 0);
		const response = waiting.shift()!;
		const chunk = (value: object) => response.write(`data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', choices: [value] })}\n\n`);
		chunk({ index: 0, delta });
		chunk({ index: 0, delta: {}, finish_reason: finish });
		response.end('data: [DONE]\n\n');
	};
	const callTool = (name: string, input: object) => answer({
		role: 'assistant',
		tool_calls: [{ index: 0, id: `call-${requests.length}`, type: 'function', function: { name, arguments: JSON.stringify(input) } }]
	}, 'tool_calls');
	await press('');
	return {
		requests, store, session, until, press, frame: () => frame,
		see: (pattern: RegExp) => until(`The screen never showed ${pattern}`, () => pattern.test(frame)),
		type: async (text: string) => { await press(text); await press('\r'); },
		say: (content: string) => answer({ role: 'assistant', content }, 'stop'),
		readNotes: () => callTool('read_file', { file_path: 'notes.txt' }),
		runCommand: (command: string) => callTool('execute_command', { command, reason: 'Create a file', intent: 'user_requested', writesToWorkspace: true })
	};
}

test('messages typed during a turn wait and are sent in order', async context => {
	const terminal = await openTerminal(context);
	await terminal.type('first task');
	await terminal.until('First turn', () => terminal.requests.length === 1);
	await terminal.type('second task');
	await terminal.type('third task');
	await terminal.see(/Queued 2[\s\S]*second task[\s\S]*third task/);
	assert.equal(terminal.requests.length, 1);
	assert.deepEqual(terminal.store.load(terminal.session.id)?.queuedMessages?.map(item => item.text), ['second task', 'third task']);
	await terminal.press('half typed');
	await terminal.say('Done one.');
	await terminal.until('Second turn', () => terminal.requests.length === 2);
	assert.match(terminal.requests[1], /second task/);
	await terminal.see(/half typed/);
	await terminal.say('Done two.');
	await terminal.until('Third turn', () => terminal.requests.length === 3);
	assert.match(terminal.requests[2], /third task/);
	await terminal.say('Done three.');
	await terminal.until('Queue is empty', () => !/Queued/.test(terminal.frame()));
	assert.equal(terminal.store.load(terminal.session.id)?.queuedMessages, undefined);
});

test('stopping keeps the queue until the user sends a message', async context => {
	const terminal = await openTerminal(context);
	await terminal.type('first task');
	await terminal.until('First turn', () => terminal.requests.length === 1);
	await terminal.type('second task');
	await terminal.type('third task');
	await terminal.press('\u001b');
	await terminal.until('The queue pauses', () => /Queued 2 \(paused\)/.test(terminal.frame()));
	await new Promise(resolve => setTimeout(resolve, 200));
	assert.equal(terminal.requests.length, 1);
	// Select the first message, edit it, then send it.
	await terminal.press('\u001b[A');
	await terminal.see(/› third task/);
	await terminal.press('\u001b[A');
	await terminal.see(/› second task/);
	await terminal.press('\r');
	await terminal.see(/❯ second task/);
	await terminal.type(' edited');
	await terminal.see(/second task edited[\s\S]*third task/);
	await terminal.press('\u001b[A');
	await terminal.see(/› third task/);
	await terminal.press('\u001b[A');
	await terminal.see(/› second task edited/);
	await terminal.press('s');
	await terminal.until('Edited message', () => terminal.requests.length === 2);
	assert.match(terminal.requests[1], /second task edited/);
});

test('Send now reaches the running turn at its next step, and x removes a message', async context => {
	const terminal = await openTerminal(context);
	await terminal.type('first task');
	await terminal.until('First turn', () => terminal.requests.length === 1);
	await terminal.type('drop this');
	await terminal.type('use tabs please');
	await terminal.press('\u001b[A');
	await terminal.see(/› use tabs/);
	await terminal.press('s');
	await terminal.see(/use tabs please · sending at the next step/);
	await terminal.press('\u001b[A');
	await terminal.see(/› drop this/);
	await terminal.press('x');
	await terminal.until('The message is removed', () => !/drop this/.test(terminal.frame()));
	await terminal.readNotes();
	await terminal.until('Next step', () => terminal.requests.length === 2);
	assert.match(terminal.requests[1], /use tabs please/);
	await terminal.until('Queue is empty', () => !/Queued/.test(terminal.frame()));
	await terminal.say('Done.');
	await terminal.until('Turn ends', () => /Ask CleanSlate/.test(terminal.frame()));
	assert.equal(terminal.requests.length, 2);
	assert.deepEqual(terminal.store.load(terminal.session.id)?.transcript.filter(entry => entry.kind === 'user').map(entry => entry.content), ['first task', 'use tabs please']);
});

test('letters typed as an approval opens do not answer it', async context => {
	const terminal = await openTerminal(context);
	await terminal.type('first task');
	await terminal.until('First turn', () => terminal.requests.length === 1);
	await terminal.press('also check the t');
	await terminal.runCommand('touch approved.txt');
	// Still typing when the approval appears.
	await terminal.until('Approval opens', () => {
		const open = /Command approval/.test(terminal.frame());
		if (!open) { void terminal.press('t'); }
		return open;
	});
	for (const key of ['y', 'a', 'p', 'b']) { await terminal.press(key); }
	await terminal.see(/Command approval/);
	assert.equal(terminal.requests.length, 1);
	await new Promise(resolve => setTimeout(resolve, 800));
	await terminal.press('n');
	await terminal.until('The command is denied', () => /Command cancelled/.test(terminal.frame()));
	await terminal.see(/also check the t/);
});

test('a reopened session shows its queue and does not send it', async context => {
	const terminal = await openTerminal(context, session => { session.queuedMessages = [{ id: 'saved', text: 'left over' }]; });
	await terminal.until('Restored queue', () => /Queued 1 \(paused\)[\s\S]*left over/.test(terminal.frame()));
	assert.equal(terminal.requests.length, 0);
});

test('sending a paused command resumes the messages behind it', async context => {
	const terminal = await openTerminal(context, session => {
		session.queuedMessages = [{ id: 'command', text: '/help' }, { id: 'task', text: 'next task' }];
	});
	await terminal.see(/Queued 2 \(paused\)/);
	await terminal.press('\u001b[A');
	await terminal.see(/› next task/);
	await terminal.press('\u001b[A');
	await terminal.see(/› \/help/);
	await terminal.press('s');
	await terminal.until('The next message is sent', () => terminal.requests.length === 1);
	assert.match(terminal.requests[0], /next task/);
});
