/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test, TestContext } from 'node:test';
import { CleanSlateLocalMemory, getLocalMemoryHome, ILocalMemoryStatus } from '../node/cleanSlateLocalMemory.js';

/** Stands in for the engine's command line and server. */
const ENGINE = `
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const args = process.argv.slice(process.argv.indexOf('musclememory.cli') + 1);
const home = process.env.MM_HOME, value = name => args[args.indexOf(name) + 1];
const file = path.join(home, 'engine.json');
fs.mkdirSync(home, { recursive: true });
const load = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { keys: {}, skills: {} }; } };
const save = data => fs.writeFileSync(file, JSON.stringify(data));
if (process.env.MM_DATABASE_URL) { console.error('leaked settings'); process.exit(1); }
if (args[0] === 'init') {
	if (fs.existsSync(path.join(home, '..', 'fail'))) { console.error('Traceback\\nno network'); process.exit(1); }
	save(load());
} else if (args[0] === 'key') {
	const data = load(), key = 'mm_' + Object.keys(data.keys).length;
	data.keys[key] = { namespace: value('--namespace'), permissions: value('--permissions').split(',') };
	data.skills[value('--namespace')] ??= [{ procedure_token: 's1', name: 'Fix rounding', learned_from: 'Fix it', check: ['npm test'], successes: 2, status: 'active', needs_review: true }];
	save(data); console.log(JSON.stringify({ api_key: key }));
} else if (args[0] === 'serve') {
	http.createServer((request, response) => {
		const url = new URL(request.url, 'http://x'), data = load();
		const send = (status, body) => { response.statusCode = status; response.end(JSON.stringify(body)); };
		if (url.pathname === '/health') { return send(200, { product: 'MuscleMemory' }); }
		const key = data.keys[(request.headers.authorization ?? '').slice(7)];
		if (!key) { return send(401, {}); }
		const skills = data.skills[key.namespace];
		if (request.method === 'GET') { return url.searchParams.get('visibility_scope') === key.namespace ? send(200, { items: skills }) : send(403, {}); }
		if (!key.permissions.includes('admin')) { return send(403, {}); }
		if (request.method === 'DELETE') { data.skills[key.namespace] = []; } else { skills[0].needs_review = false; }
		save(data); send(200, {});
	}).listen(Number(value('--port')), '127.0.0.1');
}
`;

function setup(t: TestContext) {
	const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cs-local-memory-')));
	const engine = path.join(root, 'engine.mjs');
	fs.writeFileSync(engine, ENGINE);
	const home = path.join(root, 'memory');
	const memories: CleanSlateLocalMemory[] = [];
	const create = () => { const memory = new CleanSlateLocalMemory({ home, python: [process.execPath, engine] }); memories.push(memory); return memory; };
	t.after(async () => {
		for (const memory of memories) { await memory.disable(); memory.dispose(); }
		fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
	});
	const project = (name: string) => { const folder = path.join(root, name); fs.mkdirSync(path.join(folder, 'src'), { recursive: true }); execFileSync('git', ['init', '-q'], { cwd: folder }); return folder; };
	return { root, home, create, project };
}

async function settled(memory: CleanSlateLocalMemory): Promise<ILocalMemoryStatus> {
	for (; ;) {
		const status = await memory.status();
		if (status.state !== 'installing' && status.state !== 'starting') { return status; }
		await new Promise(resolve => setTimeout(resolve, 20));
	}
}

const read = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, string>;

test('memory is off, and touches nothing, until it is turned on', async t => {
	const { home, create, project } = setup(t);
	const memory = create();
	memory.resume();
	assert.deepEqual(await memory.status(), { enabled: false, state: 'off', bytes: 0 });
	assert.equal(await memory.hostConfig(project('a')), undefined);
	assert.equal(fs.existsSync(home), false);
});

test('turning it on gives each project its own private key, and turning it off stops it', async t => {
	const { home, create, project } = setup(t);
	const memory = create();
	const [a, b] = [project('a'), project('b')];
	process.env.MM_DATABASE_URL = 'sqlite:///someone-elses.db';
	t.after(() => { delete process.env.MM_DATABASE_URL; });
	assert.equal((await memory.handle({ action: 'enable' })).status.enabled, true);
	assert.equal((await settled(memory)).state, 'on');
	const [first, again, other] = [await memory.hostConfig(a), await memory.hostConfig(path.join(a, 'src')), await memory.hostConfig(b)];
	assert.ok(first && other);
	assert.equal(first, again, 'a subfolder belongs to its repository');
	assert.notEqual(read(first).namespace, read(other).namespace);
	assert.notEqual(read(first).api_key, read(other).api_key);
	if (process.platform !== 'win32') {
		assert.equal(fs.statSync(home).mode & 0o777, 0o700);
		assert.equal(fs.statSync(first).mode & 0o777, 0o600);
	}
	const { url, api_key } = read(first);
	const approve = await fetch(`${url}/v1/procedures/s1/approve`, { method: 'POST', headers: { Authorization: `Bearer ${api_key}` } });
	assert.equal(approve.status, 403, 'the agent cannot approve its own skills');
	assert.equal((await memory.handle({ action: 'disable' })).status.state, 'off');
	await assert.rejects(fetch(`${url}/health`));
	assert.equal(await memory.hostConfig(a), undefined);
});

test('skills are listed per project, approved and deleted', async t => {
	const { create, project } = setup(t);
	const memory = create();
	memory.enable();
	await memory.hostConfig(project('a'), 20_000);
	await memory.hostConfig(project('b'), 20_000);
	const skills = await memory.skills();
	assert.deepEqual(skills.map(skill => [skill.project, skill.title, skill.status, skill.passes]).sort(),
		[['a', 'Fix rounding', 'review', 2], ['b', 'Fix rounding', 'review', 2]]);
	const id = skills.find(skill => skill.project === 'a')!.id;
	const approved = (await memory.handle({ action: 'approve', id })).skills!;
	assert.deepEqual(approved.map(skill => [skill.project, skill.status]).sort(), [['a', 'ready'], ['b', 'review']]);
	const left = (await memory.handle({ action: 'delete', id })).skills!;
	assert.deepEqual(left.map(skill => skill.project), ['b']);
	await assert.rejects(memory.handle({ action: 'delete', id: 'missing/s1' }), /no longer exists/);
});

test('a second CleanSlate uses the running memory, and takes over once the first has gone', async t => {
	const { home, create, project } = setup(t);
	const [desktop, cli] = [create(), create()];
	desktop.enable();
	const folder = project('a');
	const before = read((await desktop.hostConfig(folder, 20_000))!);
	const server = read(path.join(home, 'server.json'));
	assert.deepEqual(read((await cli.hostConfig(folder, 20_000))!), before);
	assert.deepEqual(read(path.join(home, 'server.json')), server);
	desktop.dispose();
	await new Promise(resolve => setTimeout(resolve, 200));
	assert.deepEqual(read((await cli.hostConfig(folder, 20_000))!), before, 'same address and key after a restart');
	assert.equal((await cli.status()).state, 'on');
});

test('a failed setup says why and can be tried again', async t => {
	const { home, create } = setup(t);
	fs.mkdirSync(home);
	fs.writeFileSync(path.join(home, 'fail'), '');
	const memory = create();
	memory.enable();
	const failed = await settled(memory);
	assert.equal(failed.state, 'error');
	assert.match(failed.error!, /no network/);
	fs.rmSync(path.join(home, 'fail'));
	memory.enable();
	assert.equal((await settled(memory)).state, 'on');
});

test('deleting everything removes the folder and turns memory off', async t => {
	const { home, create, project } = setup(t);
	const memory = create();
	memory.enable();
	await memory.hostConfig(project('a'), 20_000);
	assert.ok((await memory.status()).bytes > 0);
	assert.deepEqual((await memory.handle({ action: 'deleteAll' })).status, { enabled: false, state: 'off', bytes: 0 });
	assert.equal(fs.existsSync(home), false);
});

test('the memory folder follows CLEANSLATE_HOME', () => {
	assert.equal(getLocalMemoryHome({ CLEANSLATE_HOME: '/tmp/cs' }), path.resolve('/tmp/cs/memory'));
	assert.equal(getLocalMemoryHome({}), path.join(os.homedir(), '.cleanslate', 'memory'));
});
