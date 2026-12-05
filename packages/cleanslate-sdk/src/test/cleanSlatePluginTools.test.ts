/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CleanSlatePluginToolClient, createCleanSlatePluginApiRequest } from '../protocol/cleanSlatePluginTools.js';
import { CleanSlateNodeMcpClient } from '../node/cleanSlateNodeMcpClient.js';
import { NodeCleanSlateMainService } from '../node/cleanSlateNodeMainService.js';
import type { ICleanSlateConfigurationService } from '../protocol/cleanSlateAI.js';

const definition = { name: 'notion_search', description: 'Search connected Notion', inputSchema: { type: 'object', properties: { query: { type: 'string' } } }, annotations: { readOnlyHint: true, openWorldHint: true } };

test('agent plugin tools are discovered and executed through the API protocol', async () => {
	const calls: unknown[] = [];
	const client = new CleanSlatePluginToolClient(async (path, method, body) => {
		calls.push({ path, method, body });
		return path.endsWith('/tools') ? [definition] : { results: [{ title: 'Project notes' }] };
	});
	const [tool] = await client.getTools();
	assert.equal(tool.name, 'mcp__cleanslate_api__notion_search');
	assert.equal(tool.readOnlyHint, true);
	assert.deepEqual(await client.executeTool(tool.name, { query: 'Project' }), { results: [{ title: 'Project notes' }] });
	assert.deepEqual(calls[1], { path: '/agent/plugins/call', method: 'POST', body: { name: 'notion_search', arguments: { query: 'Project' } } });
});

test('older hosts expose a read-only GitHub tool only for an active installation', async () => {
	const calls: string[] = [];
	let suspended = false;
	const client = new CleanSlatePluginToolClient(async path => {
		calls.push(path);
		if (path === '/agent/plugins/tools') { throw Object.assign(new Error('Not found'), { status: 404 }); }
		if (path === '/github/installations') { return [{ account_login: 'example-org', suspended_at: suspended ? '2026-01-01' : null }]; }
		assert.equal(path, '/github/repositories');
		return [{ full_name: 'example-org/project' }];
	});
	const [tool] = await client.getTools();
	assert.equal(tool.originalName, 'github_list_repositories');
	assert.equal(tool.readOnlyHint, true);
	assert.equal(tool.openWorldHint, false);
	assert.deepEqual(await client.executeTool(tool.name, {}), { repositories: [{ full_name: 'example-org/project' }] });
	assert.deepEqual(calls, ['/agent/plugins/tools', '/github/installations', '/github/repositories']);
	suspended = true;
	assert.deepEqual(await client.getTools(), []);
	await assert.rejects(client.executeTool(tool.name, {}), /unavailable/);
});

test('disconnected tools disappear and unadvertised tools cannot be executed', async () => {
	let definitions = [definition], executions = 0;
	const client = new CleanSlatePluginToolClient(async path => { if (path.endsWith('/tools')) { return definitions; } executions++; return {}; });
	const [tool] = await client.getTools();
	definitions = [];
	await client.getTools();
	await assert.rejects(client.executeTool(tool.name, {}), /unavailable/);
	assert.equal(executions, 0);
});

test('invalid tool definitions and arguments fail without sending an execution request', async () => {
	const invalid = new CleanSlatePluginToolClient(async () => [{ ...definition, name: '../admin' }]);
	await assert.rejects(invalid.getTools(), /definition is invalid/);
	let executions = 0;
	const client = new CleanSlatePluginToolClient(async path => { if (path.endsWith('/tools')) { return [definition]; } executions++; return {}; });
	const [tool] = await client.getTools();
	await assert.rejects(client.executeTool(tool.name, []), /arguments must be an object/);
	assert.equal(executions, 0);
});

test('an unresponsive plugin API request times out and cancels its transport', async t => {
	t.mock.timers.enable({ apis: ['setTimeout'] });
	const main = new NodeCleanSlateMainService();
	const configuration = {
		getResolvedConfiguration: async () => ({ providers: { cleanslate: { apiKey: 'test-token' } } })
	} as ICleanSlateConfigurationService;
	let started!: () => void;
	const transportReady = new Promise<void>(resolve => { started = resolve; });
	let cancelled = false;
	main.proxyRequest = async (options, token) => {
		assert.equal(options.timeout, 8000);
		token.onCancellationRequested(() => { cancelled = true; });
		started();
		return new Promise(() => {});
	};
	const request = createCleanSlatePluginApiRequest(configuration, main);
	const failure = assert.rejects(request('/agent/plugins/tools'), /timed out/);
	await transportReady;
	t.mock.timers.tick(8000);
	await failure;
	assert.equal(cancelled, true);
});

test('two unresponsive local servers share one discovery window and healthy account tools remain callable', { timeout: 7500 }, async () => {
	const root = await mkdtemp(join(tmpdir(), 'cleanslate-plugin-discovery-'));
	const commands = ['one', 'two'].map(name => ({ name, command: process.execPath, args: ['-e', 'process.stdin.resume()'] }));
	let catalogRequests = 0;
	const api = new CleanSlatePluginToolClient(async path => {
		if (path.endsWith('/tools')) { catalogRequests++; return [definition]; }
		return { results: ['example'] };
	});
	const client = new CleanSlateNodeMcpClient(root, commands, () => api);
	try {
		const [tool] = await client.getTools();
		assert.equal(tool.originalName, 'notion_search');
		assert.equal(await client.getTool(tool.originalName!), tool);
		assert.deepEqual(await client.executeTool(tool.name, {}), { results: ['example'] });
		assert.equal(catalogRequests, 1);
	} finally {
		await client.dispose();
		await rm(root, { recursive: true, force: true });
	}
});
