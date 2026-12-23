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
	// The scheduled gate must not leak into ordinary chats: a chat that is
	// allowed to write still writes, with no scheduled permission mode at all.
	const chatTarget = join(directory, 'interactive-write.txt');
	service.openAICompatibleChatStream = scriptedProvider('write_file', { file_path: chatTarget, content: 'interactive', open: false });
	const chatSession = { id: 'interactive-chat', title: 'Interactive', savedAt: Date.now(), workDir: directory, workspaceId: 'project-a', history: [], transcript: [] };
	await client.startHostedAgentRun({
		session: chatSession,
		text: 'Write the file.',
		configuration: { ...createNodeProviderConfiguration({ provider: 'openai', model: 'test', apiKey: API_KEY }), ragEnabled: false, editMode: 'auto' }
	});
	await service.agentHost.whenSettled(chatSession.id);
	assert.equal(await readFile(chatTarget, 'utf8'), 'interactive', 'an interactive chat is not gated by the scheduled read-only policy');
	console.log('Passed: an interactive chat is unaffected by the scheduled run tool gate.');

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
	const pinned = await client.updateScheduledTask(readOnlyTask.id, { provider: 'openai', model: 'pinned-model' });
	assert.equal(pinned.model, 'pinned-model');
	const cleared = await client.updateScheduledTask(readOnlyTask.id, { provider: undefined, model: undefined });
	assert.equal(cleared.model, undefined, 'choosing "Current default" clears the pinned model');
	console.log('Passed: editing a task back to "Current default" clears the pinned model.');

	// --- A schedule the parser cannot read is rejected, not misread --------
	await assert.rejects(
		client.createScheduledTask({
			title: 'Ambiguous', prompt: 'x', projectId: 'project-a',
			scheduleText: 'every day at 9am and 5pm', permissionMode: 'read-only'
		}),
		/one time of day/i,
		'a schedule with two times of day is rejected with a clear message'
	);
	const weekdays = await client.createScheduledTask({
		title: 'Weekdays', prompt: 'x', projectId: 'project-a',
		scheduleText: 'every weekday at 9am', permissionMode: 'read-only'
	});
	assert.equal(weekdays.scheduleLabel, 'Every Monday, Tuesday, Wednesday, Thursday, Friday at 09:00');
	console.log('Passed: ambiguous schedules are rejected and weekday sets are understood.');

} finally {
	clearTimeout(timeout);
	service.dispose();
	await rm(directory, { recursive: true, force: true });
}
