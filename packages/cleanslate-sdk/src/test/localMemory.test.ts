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
import { CleanSlateLocalMemory, getLocalMemoryHome } from '../node/cleanSlateLocalMemory.js';
import type { ILocalMemoryStatus } from '../agent/cleanSlateLocalMemoryTypes.js';

/** Stands in for the engine's command line and server. */
const ENGINE = `
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const args = process.argv.slice(process.argv.indexOf('musclememory.cli') + 1);
const home = process.env.MM_HOME, value = name => args[args.indexOf(name) + 1];
const file = path.join(home, 'engine.json');
fs.mkdirSync(home, { recursive: true });
const load = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { keys: {} }; } };
const save = data => fs.writeFileSync(file, JSON.stringify(data));
if (process.env.MM_DATABASE_URL) { console.error('leaked settings'); process.exit(1); }
if (process.argv[2] === '-c') { console.log('code-for-' + process.argv.slice(4).join('+')); process.exit(0); }
if (args[0] === 'init') {
	if (fs.existsSync(path.join(home, '..', 'fail'))) { console.error('Traceback\\nno network'); process.exit(1); }
	save(load());
} else if (args[0] === 'key') {
	const data = load(), key = 'mm_' + Object.keys(data.keys).length;
	data.keys[key] = { namespace: value('--namespace'), permissions: value('--permissions').split(',') };
	save(data); console.log(JSON.stringify({ api_key: key }));
} else if (args[0] === 'login') {
	console.log('Sign in with your browser, and check that it shows this code: ABCD-1234\\nhttps://example.com/connect\\nWaiting…');
	const timer = setInterval(() => {
		const answer = path.join(home, '..', 'answer');
		if (!fs.existsSync(answer)) { return; }
		clearInterval(timer);
		if (fs.readFileSync(answer, 'utf8') === 'no') { console.error('Nothing was turned on'); process.exitCode = 1; return; }
		fs.writeFileSync(path.join(home, 'online.json'), JSON.stringify({ key: 'mmo_private', account: 'sam@example.com' }));
	}, 10);
} else if (args[0] === 'logout') {
	fs.appendFileSync(path.join(home, '..', 'logouts'), args.join(' ') + ';');
	fs.writeFileSync(path.join(home, 'online.json'), '{}');
} else if (args[0] === 'serve') {
	http.createServer((request, response) => {
		const url = new URL(request.url, 'http://x'), data = load();
		const send = (status, body) => { response.statusCode = status; response.end(JSON.stringify(body)); };
		if (url.pathname === '/health') { return send(200, { product: 'MuscleMemory' }); }
		const key = data.keys[(request.headers.authorization ?? '').slice(7)];
		if (!key) { return send(401, {}); }
		send(key.permissions.includes('admin') ? 200 : 403, {});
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

/** Install, turn on, and wait until it runs. */
async function turnOn(memory: CleanSlateLocalMemory): Promise<ILocalMemoryStatus> {
	memory.install();
	await settled(memory);
	memory.enable();
	return settled(memory);
}

async function settled(memory: CleanSlateLocalMemory): Promise<ILocalMemoryStatus> {
	for (; ;) {
		const status = await memory.status();
		if (status.state !== 'installing' && status.state !== 'starting') { return status; }
		await new Promise(resolve => setTimeout(resolve, 20));
	}
}

const read = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, string>;

test('memory is not installed, and touches nothing, until it is asked for', async t => {
	const { home, create, project } = setup(t);
	const memory = create();
	memory.resume();
	assert.deepEqual(await memory.status(), { installed: false, enabled: false, state: 'off', bytes: 0, online: { state: 'off' } });
	assert.equal(await memory.hostConfig(project('a')), undefined);
	await assert.rejects(memory.handle({ action: 'enable' }), /Install MuscleMemory first/);
	await memory.disable();
	assert.equal(fs.existsSync(home), false);
});

test('turning it on gives each project its own private key, and turning it off stops it', async t => {
	const { home, create, project } = setup(t);
	const memory = create();
	const [a, b] = [project('a'), project('b')];
	process.env.MM_DATABASE_URL = 'sqlite:///someone-elses.db';
	t.after(() => { delete process.env.MM_DATABASE_URL; });
	assert.equal((await memory.handle({ action: 'install' })).status.state, 'installing');
	const { bytes, ...installed } = await settled(memory);
	assert.ok(bytes > 0);
	assert.deepEqual(installed, { installed: true, enabled: false, state: 'off', online: { state: 'off' } }, 'installing does not turn it on');
	assert.equal(fs.existsSync(path.join(home, 'server.json')), false);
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

test('the dashboard link signs the person in for every project', async t => {
	const { create, project } = setup(t);
	const memory = create();
	await assert.rejects(memory.handle({ action: 'dashboard' }), /Turn memory on/);
	await turnOn(memory);
	const configs = [await memory.hostConfig(project('a'), 20_000), await memory.hostConfig(project('b'), 20_000)].map(file => read(file!));
	const { dashboard, status } = await memory.handle({ action: 'dashboard' });
	assert.equal(status.state, 'on');
	assert.match(configs[0].namespace, /^a-[0-9a-f]{12}$/);
	assert.equal(dashboard, `${configs[0].url}/dashboard/#/sign-in/code-for-${configs.map(config => config.namespace).join('+')}`);
});

test('a second CleanSlate uses the running memory, and takes over once the first has gone', async t => {
	const { home, create, project } = setup(t);
	const [desktop, cli] = [create(), create()];
	await turnOn(desktop);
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
	memory.install();
	const failed = await settled(memory);
	assert.deepEqual([failed.state, failed.installed], ['error', false]);
	assert.match(failed.error!, /no network/);
	fs.rmSync(path.join(home, 'fail'));
	assert.equal((await turnOn(memory)).state, 'on');
});

test('an install can be cancelled', async t => {
	const { create } = setup(t);
	const memory = create();
	memory.install();
	const { bytes: _, ...status } = (await memory.handle({ action: 'disable' })).status;
	assert.deepEqual(status, { installed: false, enabled: false, state: 'off', online: { state: 'off' } });
});

test('uninstalling removes the engine and keeps what was learned for a later install', async t => {
	const { home, create, project } = setup(t);
	const memory = create();
	await turnOn(memory);
	const folder = project('a');
	const before = read((await memory.hostConfig(folder, 20_000))!);
	const { bytes, ...status } = (await memory.handle({ action: 'uninstall' })).status;
	assert.ok(bytes > 0);
	assert.deepEqual(status, { installed: false, enabled: false, state: 'off', online: { state: 'off' } });
	assert.deepEqual(fs.readdirSync(home).sort(), ['data', 'hosts', 'projects.json']);
	await assert.rejects(fetch(`${before.url}/health`));
	assert.equal((await turnOn(memory)).state, 'on');
	const after = read((await memory.hostConfig(folder, 20_000))!);
	assert.deepEqual([after.api_key, after.namespace], [before.api_key, before.namespace]);
	await memory.uninstall();
	await memory.deleteAll();
	assert.equal(fs.existsSync(home), false);
});

test('deleting everything forgets what was learned, turns memory off and keeps it installed', async t => {
	const { home, create, project } = setup(t);
	const memory = create();
	await turnOn(memory);
	await memory.hostConfig(project('a'), 20_000);
	const { bytes: _, ...status } = (await memory.handle({ action: 'deleteAll' })).status;
	assert.deepEqual(status, { installed: true, enabled: false, state: 'off', online: { state: 'off' } });
	for (const name of ['data', 'journals', 'projects.json', 'hosts']) { assert.equal(fs.existsSync(path.join(home, name)), false, name); }
	memory.enable();
	assert.equal((await settled(memory)).state, 'on');
	assert.ok(await memory.hostConfig(project('b'), 20_000), 'it can learn again');
});

/** Waits until the browser sign-in has ended, one way or the other. */
async function answered(memory: CleanSlateLocalMemory): Promise<ILocalMemoryStatus> {
	for (; ;) {
		const status = await memory.status();
		if (status.online.state !== 'waiting') { return status; }
		await new Promise(resolve => setTimeout(resolve, 20));
	}
}

test('skills are saved online only after the person agrees in the browser', async t => {
	const { home, create } = setup(t);
	const memory = create();
	await assert.rejects(memory.handle({ action: 'onlineOn' }), /Turn memory on first/);
	await turnOn(memory);
	assert.deepEqual((await memory.status()).online, { state: 'off' }, 'turning memory on does not turn this on');
	assert.equal((await memory.handle({ action: 'onlineOn' })).status.online.state, 'waiting');
	let { online } = await memory.status();
	for (let i = 0; i < 500 && !online.link; i++) {
		await new Promise(resolve => setTimeout(resolve, 20));
		({ online } = await memory.status());
	}
	assert.deepEqual(online, { state: 'waiting', code: 'ABCD-1234', link: 'https://example.com/connect' });
	fs.writeFileSync(path.join(home, 'answer'), 'yes');
	const status = await answered(memory);
	assert.deepEqual(status.online, { state: 'on', account: 'sam@example.com' });
	assert.equal(JSON.stringify(status).includes('mmo_private'), false, 'the key stays private');
	fs.writeFileSync(path.join(home, 'data', 'online-state.json'), JSON.stringify({ error: 'No connection' }));
	assert.equal((await create().status()).online.error, 'No connection', 'another CleanSlate sees it too');
	assert.deepEqual((await memory.handle({ action: 'onlineDelete' })).status.online, { state: 'off' });
	assert.equal(fs.readFileSync(path.join(home, 'logouts'), 'utf8'), 'logout --delete;');
});

test('saying no in the browser, or cancelling, leaves saving online off', async t => {
	const { home, create } = setup(t);
	const memory = create();
	await turnOn(memory);
	await memory.onlineOn();
	assert.deepEqual((await memory.handle({ action: 'onlineOff' })).status.online, { state: 'off' });
	fs.writeFileSync(path.join(home, 'answer'), 'no');
	await memory.onlineOn();
	assert.deepEqual((await answered(memory)).online, { state: 'off', error: 'Nothing was turned on' });
	assert.equal(fs.existsSync(path.join(home, 'logouts')), false);
});

test('turning memory off while it starts also cancels the browser question', async t => {
	const { home, create } = setup(t);
	await turnOn(create());
	const memory = create();
	fs.writeFileSync(path.join(home, 'answer'), 'yes');
	const asking = memory.onlineOn();
	await memory.onlineOff(false);
	await asking;
	assert.deepEqual((await memory.status()).online, { state: 'off' });
	await new Promise(resolve => setTimeout(resolve, 500));
	assert.equal(fs.existsSync(path.join(home, 'data', 'online.json')), false);
});

test('uninstalling disconnects this computer before the engine is gone', async t => {
	const { home, create } = setup(t);
	const memory = create();
	await turnOn(memory);
	fs.writeFileSync(path.join(home, 'answer'), 'yes');
	await memory.onlineOn();
	assert.equal((await answered(memory)).online.state, 'on');
	await memory.uninstall();
	assert.equal((await memory.status()).online.state, 'off');
	assert.equal(fs.existsSync(path.join(home, 'data')), true, 'what it learned stays');
});

test('deleting everything on this computer also disconnects it', async t => {
	const { home, create } = setup(t);
	const memory = create();
	await turnOn(memory);
	fs.writeFileSync(path.join(home, 'answer'), 'yes');
	await memory.onlineOn();
	assert.equal((await answered(memory)).online.state, 'on');
	await memory.deleteAll();
	assert.equal(fs.readFileSync(path.join(home, 'logouts'), 'utf8'), 'logout;', 'the online copy is kept');
	assert.equal((await memory.status()).online.state, 'off');
});

test('the memory folder follows CLEANSLATE_HOME', () => {
	assert.equal(getLocalMemoryHome({ CLEANSLATE_HOME: '/tmp/cs' }), path.resolve('/tmp/cs/memory'));
	assert.equal(getLocalMemoryHome({}), path.join(os.homedir(), '.cleanslate', 'memory'));
});
