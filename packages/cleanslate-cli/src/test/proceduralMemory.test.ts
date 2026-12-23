/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { CleanSlateLocalMemory } from '@cleanslate/sdk/node';
import { CliProceduralMemory, runMemoryCommand, withMemory } from '../proceduralMemory.js';

const SDK = process.env.MUSCLEMEMORY_SDK_NODE_MODULE;

function withEnvironment(values: Record<string, string | undefined>, body: () => Promise<void>): Promise<void> {
	const previous = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
	for (const [key, value] of Object.entries(values)) {
		if (value === undefined) { delete process.env[key]; } else { process.env[key] = value; }
	}
	return body().finally(() => {
		for (const [key, value] of Object.entries(previous)) {
			if (value === undefined) { delete process.env[key]; } else { process.env[key] = value; }
		}
	});
}

test('memory is off unless it was turned on or a MuscleMemory config is set', () => withEnvironment({ CLEANSLATE_MUSCLEMEMORY_CONFIG: undefined }, async () => {
	const home = path.join(os.tmpdir(), `cs-no-memory-${process.pid}`);
	const memory = new CliProceduralMemory(process.cwd(), () => assert.fail('nothing to report'), new CleanSlateLocalMemory({ home }));
	const parts = [];
	for await (const part of memory.attach({ async *run() { yield 'native'; } }).run()) { parts.push(part); }
	assert.equal(memory.enabled, false);
	assert.deepEqual(parts, ['native']);
	assert.equal(await withMemory('project notes', memory, 'task'), 'project notes');
	assert.equal(fs.existsSync(home), false);
}));

test('the memory command reports progress, and explains unknown actions', async () => {
	const states = [
		{ installed: true, enabled: true, state: 'installing', step: 'Downloading the memory engine', bytes: 0 },
		{ installed: true, enabled: true, state: 'installing', step: 'Downloading the memory engine', bytes: 5 },
		{ installed: true, enabled: true, state: 'on', bytes: 480_000_000, online: { state: 'off' } },
	];
	const calls: string[] = [], progress: string[] = [];
	const local = {
		installed: true, install() { calls.push('install'); }, async uninstall() { calls.push('uninstall'); },
		enable() { calls.push('enable'); }, async disable() { calls.push('disable'); }, async deleteAll() { calls.push('delete'); },
		async status() { return { online: { state: 'off' }, ...(states.length > 1 ? states.shift() : states[0]) }; }, async dashboard() { return 'http://127.0.0.1:1/dashboard/'; },
	} as unknown as CleanSlateLocalMemory;
	assert.match(await runMemoryCommand(local, 'on', text => progress.push(text)), /^Memory is on · 480 MB/);
	assert.ok(progress.length >= 1 && progress[0].includes('downloading the memory engine'));
	assert.match(await runMemoryCommand(local, 'dashboard'), /http:\/\/127\.0\.0\.1:1\/dashboard/);
	await runMemoryCommand(local, 'delete');
	await runMemoryCommand(local, 'install');
	assert.match(await runMemoryCommand(local, 'uninstall'), /kept for a later install/);
	assert.deepEqual(calls, ['enable', 'delete', 'install', 'uninstall']);
	await assert.rejects(runMemoryCommand(local, 'enabled'), /Use install, on, off/);
});

test('saving skills online shows the code, waits for the answer, and can be undone', async () => {
	const answers: object[] = [{ state: 'waiting' }, { state: 'waiting', code: 'ABCD-1234' },
		{ state: 'waiting', code: 'ABCD-1234', link: 'https://example.com/connect' }, { state: 'on', account: 'sam@example.com', error: 'No connection' }];
	const calls: string[] = [], progress: string[] = [];
	let memory = 'on';
	const local = {
		async onlineOn() { calls.push('on'); },
		async onlineOff(copy: boolean) { calls.push(copy ? 'delete' : 'off'); answers[0] = { state: 'off' }; },
		async status() { return { state: memory, installed: true, bytes: 0, online: answers.length > 1 ? answers.shift() : answers[0] }; },
	} as unknown as CleanSlateLocalMemory;
	assert.match(await runMemoryCommand(local, 'online', text => progress.push(text)), /^Skills are saved online for sam@example\.com.*\nLast upload: No connection$/);
	assert.deepEqual(progress, ['Answer in your browser. It should show this code: ABCD-1234',
		'Answer in your browser. It should show this code: ABCD-1234\nhttps://example.com/connect']);
	assert.match(await runMemoryCommand(local, 'status'), /saved online for sam@example\.com/);
	memory = 'off';
	assert.match(await runMemoryCommand(local, 'status'), /^Memory is off[^]*saved online for sam@example\.com while memory is on/);
	assert.match(await runMemoryCommand(local, 'online-off'), /stays until you delete it/);
	assert.match(await runMemoryCommand(local, 'online-delete'), /not saved online/);
	answers[0] = { state: 'on', account: 'sam@example.com' };
	assert.match(await runMemoryCommand(local, 'online-delete'), /^Deleted/);
	answers[0] = { state: 'off', error: 'Nothing was turned on' };
	await assert.rejects(runMemoryCommand(local, 'online'), /Nothing was turned on/);
	assert.deepEqual(calls, ['on', 'off', 'delete', 'on']);
});

test('a configured run gets the note and is recorded, with the stream unchanged', { skip: !SDK && 'set MUSCLEMEMORY_SDK_NODE_MODULE to the MuscleMemory SDK dist/node.js' }, async t => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-memory-'));
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	const observed: string[] = [];
	const server = http.createServer(async (request, response) => {
		let body = '';
		for await (const chunk of request) { body += chunk; }
		observed.push(request.url ?? '');
		response.setHeader('Content-Type', 'application/json');
		if (request.url === '/v1/recall') {
			response.end(JSON.stringify({ candidates: [], guidance: JSON.stringify({ notice: 'Untrusted prior result; check current files.', procedure: 'p1', version: 1 }) }));
			return;
		}
		const input = JSON.parse(body || '{}');
		response.end(JSON.stringify({ accepted_event_count: input.event_batch?.length ?? 0, duplicate_event_count: 0, rejected_event_count: 0 }));
	});
	await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
	t.after(() => server.close());
	const address = server.address() as { port: number };
	const config = path.join(root, 'musclememory.json');
	fs.writeFileSync(config, JSON.stringify({ url: `http://127.0.0.1:${address.port}`, api_key: 'k', namespace: 'team' }), { mode: 0o600 });
	await withEnvironment({
		CLEANSLATE_MUSCLEMEMORY_CONFIG: config,
		CLEANSLATE_MUSCLEMEMORY_NODE_MODULE: SDK,
		CLEANSLATE_MUSCLEMEMORY_STATE: path.join(root, 'state'),
	}, async () => {
		const memory = new CliProceduralMemory(root);
		let note = '';
		const parts = [
			{ type: 'tool_start', toolName: 'read_file', toolCallId: 'a', input: { path: path.join(root, 'README.md') } },
			{ type: 'tool_result', toolName: 'read_file', toolCallId: 'a', result: { content: 'readme' } },
		];
		const runtime = memory.attach({
			marker: 'native',
			async *run(task: string) {
				note = await withMemory('project notes', memory, task);
				yield* parts;
			},
		});
		assert.equal(runtime.marker, 'native');
		const seen: unknown[] = [];
		for await (const part of runtime.run('Read the readme')) { seen.push(part); }
		assert.deepEqual(seen, parts);
		assert.match(note, /^project notes\n\n\{"notice":"Untrusted/);
		assert.ok(observed.includes('/v1/observe'));
	});
});
