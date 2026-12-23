// Scheduled agent runs through the real desktop host.
//
// Every case here goes through NodeCleanSlateMainService and the IPC channel,
// the same path the Agent Manager uses, with a scripted provider and the real
// SDK file tools. That is what the earlier fake-runner tests could not see:
// credentials, the read-only gate, edit approvals and failed runs all live in
// the host, not in the scheduler.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NodeCleanSlateMainService } from '../../out/vs/workbench/services/cleanSlate/node/core/cleanSlateMainService.js';
import { CleanSlateMainChannel, CleanSlateMainChannelClient } from '../../out/vs/workbench/services/cleanSlate/node/core/cleanSlateMainChannel.js';
import { URI } from '../../out/vs/base/common/uri.js';
import { Emitter } from '../../out/vs/base/common/event.js';
import { CancellationToken } from '../../out/vs/base/common/cancellation.js';
import { createNodeProviderConfiguration } from '@cleanslate/sdk/node/cleanSlateNodeAgentRuntime.js';

const directory = await mkdtemp(join(tmpdir(), 'cleanslate-scheduled-host-'));
const tasksFile = join(directory, 'cleanSlate.scheduledTasks.v1.json');
const log = { trace() {}, debug() {}, info() {}, warn() {}, error() {} };
const service = new NodeCleanSlateMainService({}, { userDataPath: directory, userRoamingDataHome: URI.file(directory) }, log);

// Persistence is exercised through its public calls, without requiring an
// Electron-specific SQLite binary in this plain-Node integration test.
const archived = new Map();
const active = new Map();
service.threadPersistenceStore = {
	archiveSession: async (_workspace, session) => { archived.set(session.id, session); },
	saveActiveSession: async (workspace, session) => { active.set(workspace, session); },
	loadActiveSession: async workspace => active.get(workspace),
	loadSession: async id => archived.get(id)
};
service.getModelsDevModelMetadata = async () => undefined;
service.proxyRequest = async () => ({ res: { statusCode: 200, headers: {} }, data: '{}' });

const server = new CleanSlateMainChannel(service);
const client = new CleanSlateMainChannelClient({
	listen: (event, args) => server.listen({}, event, args),
	call: (command, args) => server.call({}, command, args, CancellationToken.None)
});

const API_KEY = 'private-scheduled-test-key';
const timeout = setTimeout(() => { console.error('Scheduled host test timed out'); process.exit(1); }, 60_000);

/** A provider that asks for one tool call, then answers with text. */
function scriptedProvider(toolName, input) {
	let calls = 0;
	return () => {
		const call = ++calls;
		const emitter = new Emitter();
		setTimeout(() => {
			const value = call === 1
				? { type: 'tool_call', call: { id: `call-${toolName}-${call}-${Math.random().toString(36).slice(2)}`, toolName, input } }
				: { type: 'text', content: 'Done.', phase: 'final_answer' };
			emitter.fire('data: ' + JSON.stringify(value) + '\n\n');
			emitter.fire(null);
		}, 0);
		return emitter.event;
	};
}

/** Waits until the newest run of a task reaches a terminal status. */
async function waitForRun(taskId, predicate, label) {
	const deadline = Date.now() + 20_000;
	while (Date.now() < deadline) {
		const runs = await client.listScheduledTaskRuns(taskId);
		const run = runs[0];
		if (run && predicate(run)) {
			return run;
		}
		await new Promise(resolve => setTimeout(resolve, 25));
	}
	const runs = await client.listScheduledTaskRuns(taskId);
	throw new Error(`${label}: run never reached the expected state. Last run: ${JSON.stringify(runs[0])}`);
}

try {
	// --- Credentials -------------------------------------------------------
	// The renderer owns settings and secrets, so it hands the main process the
	// same resolved configuration an interactive chat uses.
	await client.setScheduledRunConfiguration({
		...createNodeProviderConfiguration({ provider: 'openai', model: 'test', apiKey: API_KEY }),
		ragEnabled: false
	});

	let seenConfiguration;
	service.openAICompatibleChatStream = options => {
		seenConfiguration = options.configuration ?? options.options?.configuration ?? options;
		return scriptedProvider('read_file', { path: join(directory, 'missing.txt') })();
	};

	const readOnlyTask = await client.createScheduledTask({
		title: 'Nightly tests',
		prompt: 'Run the tests and report failures.',
		projectId: 'project-a',
		projectName: 'Project A',
		projectRoot: directory,
		scheduleText: 'every night at 2:00',
		permissionMode: 'read-only'
	});
	assert.equal(readOnlyTask.permissionMode, 'read-only', 'read-only is the default permission mode');
	assert.equal(readOnlyTask.scheduleLabel, 'Every day at 02:00');
	assert.ok(readOnlyTask.nextRunAt > Date.now(), 'the sidebar can show the next run');

	await client.runScheduledTaskNow(readOnlyTask.id);
	const readOnlyRun = await waitForRun(readOnlyTask.id, run => run.status === 'completed' || run.status === 'failed', 'read-only run');
	assert.equal(readOnlyRun.status, 'completed', `a read-only run should finish, got ${JSON.stringify(readOnlyRun)}`);
	assert.ok(seenConfiguration, 'the provider was called, so the run had credentials');
	assert.equal(
		JSON.stringify(seenConfiguration).includes(API_KEY), true,
		'the scheduled run used the resolved configuration, including its credential'
	);

	// The credential is never written to the scheduled tasks file or a record.
	const persisted = await readFile(tasksFile, 'utf8');
	assert.equal(persisted.includes(API_KEY), false, 'no credential is written to the scheduled tasks file');
	assert.equal(JSON.stringify(await client.listScheduledTaskRuns(readOnlyTask.id)).includes(API_KEY), false, 'no credential is written to a run record');
	console.log('Passed: a scheduled run uses the resolved provider configuration and never persists its credential.');

	// --- A model pinned on a task is the model the provider is called with --
	// The runtime reads the model from `providers[provider].model`, not from the
	// top-level field, so a task pinned to another model used to call whatever
	// model the chat was using.
	const baseConfiguration = {
		...createNodeProviderConfiguration({ provider: 'openai', model: 'chat-model', apiKey: API_KEY }),
		ragEnabled: false,
		providers: {
			openai: { model: 'chat-model', apiKey: API_KEY },
			anthropic: { model: 'chat-model', apiKey: API_KEY }
		}
	};
	await client.setScheduledRunConfiguration(baseConfiguration);

	let seenModel;
	service.openAICompatibleChatStream = options => {
		seenModel = options.model;
		return scriptedProvider('read_file', { path: join(directory, 'missing.txt') })();
	};
	service.anthropicMessagesStream = options => {
		seenModel = options.model;
		return scriptedProvider('read_file', { path: join(directory, 'missing.txt') })();
	};

	// Same provider, different model.
	const sameProviderTask = await client.createScheduledTask({
		title: 'Pinned model', prompt: 'Read a file.', projectId: 'project-a', projectRoot: directory,
		scheduleText: 'every day at 5:00', provider: 'openai', model: 'pinned-model', permissionMode: 'read-only'
	});
	seenModel = undefined;
	await client.runScheduledTaskNow(sameProviderTask.id);
	await waitForRun(sameProviderTask.id, run => run.status === 'completed' || run.status === 'failed', 'pinned model run');
	assert.equal(seenModel, 'pinned-model', 'a task pinned to another model on the same provider calls that model');

	// Different provider, different model.
	const otherProviderTask = await client.createScheduledTask({
		title: 'Pinned provider', prompt: 'Read a file.', projectId: 'project-a', projectRoot: directory,
		scheduleText: 'every day at 6:00', provider: 'anthropic', model: 'claude-pinned', permissionMode: 'read-only'
	});
	seenModel = undefined;
	await client.runScheduledTaskNow(otherProviderTask.id);
	await waitForRun(otherProviderTask.id, run => run.status === 'completed' || run.status === 'failed', 'pinned provider run');
	assert.equal(seenModel, 'claude-pinned', 'a task pinned to another provider calls that provider with its model');

	// A task with no pinned model keeps the chat's model.
	const defaultModelTask = await client.createScheduledTask({
		title: 'Default model', prompt: 'Read a file.', projectId: 'project-a', projectRoot: directory,
		scheduleText: 'every day at 7:00', permissionMode: 'read-only'
	});
	seenModel = undefined;
	await client.runScheduledTaskNow(defaultModelTask.id);
	await waitForRun(defaultModelTask.id, run => run.status === 'completed' || run.status === 'failed', 'default model run');
	assert.equal(seenModel, 'chat-model', 'a task with no pinned model uses the current default');

	// Azure OpenAI calls its model a deployment and Bedrock a model id, so a
	// pinned model has to be written to those fields, not to `model`.
	const { resolveCleanSlateScheduledRunConfiguration } = await import('../../out/vs/workbench/services/cleanSlate/node/core/cleanSlateScheduledRunPolicy.js');
	const azure = resolveCleanSlateScheduledRunConfiguration(
		{ provider: 'azureOpenAI', providers: { azureOpenAI: { apiKey: API_KEY, endpoint: 'https://example.test', deploymentName: 'chat-deployment' } } },
		{ provider: 'azureOpenAI', model: 'pinned-deployment', permissionMode: 'read-only' }
	);
	assert.equal(azure.providers.azureOpenAI.deploymentName, 'pinned-deployment', 'a pinned Azure model replaces the deployment');
	assert.equal(azure.providers.azureOpenAI.apiKey, API_KEY, 'pinning a model keeps the credential');
	const bedrock = resolveCleanSlateScheduledRunConfiguration(
		{ provider: 'bedrock', providers: { bedrock: { region: 'us-east-1', modelId: 'chat-model-id' } } },
		{ provider: 'bedrock', model: 'pinned-model-id', permissionMode: 'read-only' }
	);
	assert.equal(bedrock.providers.bedrock.modelId, 'pinned-model-id', 'a pinned Bedrock model replaces the model id');
	assert.equal(bedrock.providers.bedrock.region, 'us-east-1', 'pinning a model keeps the region');
	console.log('Passed: a model pinned on a task is the model the provider is called with, on the same and on another provider.');

	// --- Read-only is enforced at the tool gate ----------------------------
	const target = join(directory, 'read-only-write.txt');
	service.openAICompatibleChatStream = scriptedProvider('write_file', { file_path: target, content: 'should not exist', open: false });
	await client.runScheduledTaskNow(readOnlyTask.id);
	const blockedRun = await waitForRun(readOnlyTask.id, run => run.id !== readOnlyRun.id && (run.status === 'completed' || run.status === 'failed'), 'read-only write');
	assert.equal(existsSync(target), false, 'a read-only run must not create a file');
	const blockedTranscript = JSON.stringify(service.agentHost.getSnapshot(blockedRun.sessionId).session.transcript);
	assert.match(blockedTranscript, /Permission denied for write_file/, 'the write was refused before it ran');
	console.log('Passed: a read-only run cannot write files, even though the model asked to.');

	// --- An interactive chat keeps its own permission modes ----------------
	// The scheduled gate must not leak into ordinary chats. Every edit mode an
	// interactive chat can have writes without a prompt, exactly as on `main`:
	// "Accept edits" is the label for `manual`, the default, and it says
	// "Apply file edits automatically, approve commands". Asking for an edit
	// approval here would stall every ordinary chat.
	for (const editMode of [undefined, 'manual', 'accept-edits', 'auto']) {
		const label = editMode ?? 'undefined';
		const chatTarget = join(directory, `interactive-write-${label}.txt`);
		service.openAICompatibleChatStream = scriptedProvider('write_file', { file_path: chatTarget, content: label, open: false });
		const chatSession = { id: `interactive-chat-${label}`, title: 'Interactive', savedAt: Date.now(), workDir: directory, workspaceId: 'project-a', history: [], transcript: [] };
		await client.startHostedAgentRun({
			session: chatSession,
			text: 'Write the file.',
			configuration: { ...createNodeProviderConfiguration({ provider: 'openai', model: 'test', apiKey: API_KEY }), ragEnabled: false, editMode }
		});
		await service.agentHost.whenSettled(chatSession.id);
		const snapshot = service.agentHost.getSnapshot(chatSession.id);
		assert.equal(snapshot.live.approvals.length, 0, `an interactive chat with editMode ${label} must not ask before a file edit`);
		assert.equal(await readFile(chatTarget, 'utf8'), label, `an interactive chat with editMode ${label} applies the edit without a prompt`);
	}
	console.log('Passed: an interactive chat is unaffected by the scheduled run tool gate, for every edit mode.');

	// --- "Ask for approvals" waits for a person, and never self-approves ---
	const approvalTarget = join(directory, 'approved-write.txt');
	service.openAICompatibleChatStream = scriptedProvider('write_file', { file_path: approvalTarget, content: 'approved', open: false });
	const approvalTask = await client.createScheduledTask({
		title: 'Needs approval',
		prompt: 'Write the report.',
		projectId: 'project-a',
		projectRoot: directory,
		scheduleText: 'every day at 3:00',
		permissionMode: 'default'
	});
	await client.runScheduledTaskNow(approvalTask.id);
	const waitingRun = await waitForRun(approvalTask.id, run => run.status === 'awaiting-approval', 'approval wait');
	assert.equal(existsSync(approvalTarget), false, 'an edit waits for approval instead of running');
	const pending = service.agentHost.getSnapshot(waitingRun.sessionId).live.approvals;
	assert.equal(pending.length, 1, 'the edit is offered to a person as an approval');
	assert.equal(pending[0].kind, 'edit', 'the approval is an edit, not a command');
	assert.deepEqual(pending[0].paths, [approvalTarget]);
	// Nothing approves it on its own: it is still waiting after a moment.
	await new Promise(resolve => setTimeout(resolve, 300));
	assert.equal(service.agentHost.getSnapshot(waitingRun.sessionId).live.approvals.length, 1, 'the scheduler never approves its own run');
	assert.equal(existsSync(approvalTarget), false);
	// A person answers through the normal approval surface.
	await client.publishThreadSession({ originId: 'test', session: { id: waitingRun.sessionId }, request: 'approve', approvalId: pending[0].id });
	const approvedRun = await waitForRun(approvalTask.id, run => run.status === 'completed' || run.status === 'failed', 'approved run');
	assert.equal(approvedRun.status, 'completed', `an approved run should finish, got ${JSON.stringify(approvedRun)}`);
	assert.equal(await readFile(approvalTarget, 'utf8'), 'approved', 'the approved edit ran');
	console.log('Passed: an edit waits for approval, is never self-approved, and runs once a person approves it.');

	// --- A failed run is recorded as failed, with the reason ---------------
	service.openAICompatibleChatStream = () => { throw new Error('API key is missing.'); };
	const failingTask = await client.createScheduledTask({
		title: 'Fails',
		prompt: 'Do something that fails.',
		projectId: 'project-a',
		projectRoot: directory,
		scheduleText: 'every day at 4:00',
		permissionMode: 'read-only'
	});
	await client.runScheduledTaskNow(failingTask.id);
	const failedRun = await waitForRun(failingTask.id, run => run.status === 'failed' || run.status === 'completed', 'failed run');
	assert.equal(failedRun.status, 'failed', `a provider error must be recorded as failed, got ${JSON.stringify(failedRun)}`);
	assert.match(failedRun.error ?? '', /API key is missing/, 'the failure carries its reason');
	console.log('Passed: a provider error is recorded as a failed run with its reason, not as finished.');

	// --- A run left running by a quit is marked interrupted ----------------
	const stored = JSON.parse(await readFile(tasksFile, 'utf8'));
	stored.runs.push({
		version: 1, id: 'stale-run', taskId: readOnlyTask.id, dueAt: Date.now() - 60_000,
		status: 'running', trigger: 'scheduled', startedAt: Date.now() - 60_000
	});
	await (await import('node:fs/promises')).writeFile(tasksFile, JSON.stringify(stored));
	const restarted = new NodeCleanSlateMainService({}, { userDataPath: directory, userRoamingDataHome: URI.file(directory) }, log);
	try {
		const restartedRuns = await restarted.listScheduledTaskRuns(readOnlyTask.id);
		const stale = restartedRuns.find(run => run.id === 'stale-run');
		assert.equal(stale.status, 'interrupted', 'a run left running by a quit is marked interrupted');
		assert.match(stale.error ?? '', /quit/i);
	} finally {
		restarted.dispose();
	}
	console.log('Passed: a run in progress when the app quit is marked interrupted after a restart.');

	// --- Editing back to "Current default" clears the pinned model ---------
	// This goes through a real ChannelServer/ChannelClient pair, not the channel
	// object directly: the wire format serializes objects as JSON, which drops
	// `undefined` keys, so `{ model: undefined }` arrives as `{}` and the old
	// model would survive. The form therefore sends `null`.
	const { ChannelServer, ChannelClient } = await import('../../out/vs/base/parts/ipc/common/ipc.js');
	const wire = (() => {
		const toServer = new Emitter();
		const toClient = new Emitter();
		return {
			server: { send: buffer => setTimeout(() => toClient.fire(buffer), 0), onMessage: toServer.event },
			client: { send: buffer => setTimeout(() => toServer.fire(buffer), 0), onMessage: toClient.event },
			dispose() { toServer.dispose(); toClient.dispose(); }
		};
	})();
	const wireServer = new ChannelServer(wire.server, {});
	wireServer.registerChannel('cleanSlateMain', server);
	const wireClient = new ChannelClient(wire.client);
	const wireChannel = new CleanSlateMainChannelClient(wireClient.getChannel('cleanSlateMain'));

	const pinned = await wireChannel.updateScheduledTask(readOnlyTask.id, { provider: 'openai', model: 'pinned-model' });
	assert.equal(pinned.model, 'pinned-model');
	const cleared = await wireChannel.updateScheduledTask(readOnlyTask.id, { provider: null, model: null });
	assert.equal(cleared.model, undefined, 'choosing "Current default" clears the pinned model over the wire');
	assert.equal(cleared.provider, undefined, 'choosing "Current default" clears the pinned provider over the wire');
	// The old bug: `undefined` is dropped by JSON, so the update looked like a
	// no-op and the pinned model stayed.
	const stillPinned = await wireChannel.updateScheduledTask(readOnlyTask.id, { provider: 'openai', model: 'pinned-model' });
	assert.equal(stillPinned.model, 'pinned-model');
	const dropped = await wireChannel.updateScheduledTask(readOnlyTask.id, { provider: undefined, model: undefined });
	assert.equal(dropped.model, 'pinned-model', 'an undefined model is dropped by the wire and must not be relied on');
	await wireChannel.updateScheduledTask(readOnlyTask.id, { provider: null, model: null });
	wireChannel.dispose?.();
	wireClient.dispose();
	wireServer.dispose();
	wire.dispose();
	console.log('Passed: editing a task back to "Current default" clears the pinned model over the real IPC wire.');

	// --- A schedule the parser cannot read is rejected, not misread --------
	await assert.rejects(
		client.createScheduledTask({
			title: 'Ambiguous', prompt: 'x', projectId: 'project-a',
			scheduleText: 'first monday of the month at 9am', permissionMode: 'read-only'
		}),
		/first monday/i,
		'a schedule CleanSlate cannot express is rejected with a clear message'
	);
	await assert.rejects(
		client.createScheduledTask({
			title: 'Ambiguous', prompt: 'x', projectId: 'project-a',
			scheduleText: 'monthly on the 40th at 8:00', permissionMode: 'read-only'
		}),
		/no day 40th/i,
		'a day that does not exist is rejected instead of being clamped'
	);
	const weekdays = await client.createScheduledTask({
		title: 'Weekdays', prompt: 'x', projectId: 'project-a',
		scheduleText: 'every weekday at 9am', permissionMode: 'read-only'
	});
	assert.equal(weekdays.scheduleLabel, 'Every Monday, Tuesday, Wednesday, Thursday and Friday at 09:00');

	// "except" removes a day instead of being read as the excluded day.
	const exceptSunday = await client.createScheduledTask({
		title: 'Except Sunday', prompt: 'x', projectId: 'project-a',
		scheduleText: 'every day except sunday at 9am', permissionMode: 'read-only'
	});
	assert.equal(exceptSunday.scheduleLabel, 'Every Monday, Tuesday, Wednesday, Thursday, Friday and Saturday at 09:00');

	// Several times of day are one task, and both times are kept.
	const twiceDaily = await client.createScheduledTask({
		title: 'Twice daily', prompt: 'x', projectId: 'project-a',
		scheduleText: 'every day at 9am and 5pm', permissionMode: 'read-only'
	});
	assert.equal(twiceDaily.scheduleLabel, 'Every day at 09:00 and 17:00');
	assert.deepEqual(twiceDaily.schedule.interval.times, ['09:00', '17:00']);
	assert.equal(twiceDaily.schedule.interval.at, '09:00', '`at` still carries the first time');
	console.log('Passed: ambiguous schedules are rejected and weekday sets, "except" and several times of day are understood.');

} finally {
	clearTimeout(timeout);
	service.dispose();
	await rm(directory, { recursive: true, force: true });
}
