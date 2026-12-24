#!/usr/bin/env node
/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'fs';
import * as path from 'path';
import * as readline from 'readline';
import { fileURLToPath } from 'url';
import { createElement } from 'react';
import { render } from 'ink';
import { CancellationTokenSource } from '@cleanslate/sdk';
import {
	CleanSlateNodeAgentRuntime,
	createNodeProviderConfiguration,
	CleanSlateLocalMemory,
	CleanSlateNodeWorktrees,
	type ICleanSlateWorktree
} from '@cleanslate/sdk/node';
import { apiKeyFromEnvironment, HELP_TEXT, ICliArguments, parseArguments } from './argv.js';
import { CliConfigStore, CliCredentialStore, getCleanSlateWorkspaceStorageHome, ICliConfig } from './config.js';
import { authenticateCleanSlateInBrowser } from './managedAuth.js';
import { CliSessionStore, ICliSession, transcriptEntry } from './sessions.js';
import { CleanSlateModelSetupTui, CleanSlateSetupTui, ICliSetupResult } from './setupTui.js';
import { clearInteractiveScreen, enterInteractiveScreen, suppressEngineLogs } from './terminalScreen.js';
import { CleanSlateTui } from './tui.js';
import { CliProjectContext } from './projectContext.js';
import { CliProceduralMemory, runMemoryCommand, withMemory } from './proceduralMemory.js';
import { cliDoctorReport } from './doctor.js';
import { CleanSlateCommandRuleStore } from '@cleanslate/sdk/node';
import { CliPermissionPolicy, type ICliCommandApproval } from './permissions.js';
import { formatManagedUsage } from './usage.js';
import {
	CleanSlateUpdatePrompt,
	installLatestCli,
	isNewerVersion,
	latestCliVersion,
	UpdatePromptChoice
} from './updatePrompt.js';

export const VERSION = '1.3.0';
const MANAGED_SETUP_SESSION_EXPIRED = 'The saved CleanSlate session has expired.';
let activeApprovalPrompt: readline.Interface | undefined;

export async function requestCommandApproval(
	request: ICliCommandApproval,
	input: NodeJS.ReadableStream = process.stdin,
	output: NodeJS.WritableStream = process.stderr,
	remember?: (effect: 'allow' | 'block', rules: readonly string[]) => void
): Promise<boolean> {
	if (!(input as NodeJS.ReadStream).isTTY) {
		return false;
	}
	output.write(`\nCommand approval requested${request.reason ? `: ${request.reason}` : ''}\n`);
	if (request.explanation) {
		output.write(`Why CleanSlate asks: ${request.explanation}\n`);
	}
	output.write(`cwd: ${request.cwd ?? process.cwd()}\n`);
	output.write(`${request.command}\n`);
	const rules = remember ? request.suggestedRules ?? [] : [];
	const prompt = readline.createInterface({ input, output });
	activeApprovalPrompt = prompt;
	try {
		const answer = await new Promise<string>(resolve => {
			let settled = false;
			const finish = (value: string) => {
				if (!settled) {
					settled = true;
					resolve(value);
				}
			};
			prompt.once('close', () => finish(''));
			prompt.question(rules.length ? 'Run this command? [y]es, [p] always in this project, [N]o, [b]lock in this project: ' : 'Run this command? [y/N] ', finish);
		});
		if (rules.length && /^[pb]$/i.test(answer.trim())) {
			const effect = answer.trim().toLowerCase() === 'p' ? 'allow' : 'block';
			remember?.(effect, rules);
			return effect === 'allow';
		}
		return /^(?:y|yes)$/i.test(answer.trim());
	} finally {
		if (activeApprovalPrompt === prompt) {
			activeApprovalPrompt = undefined;
		}
		prompt.close();
	}
}

function validateWorkspace(args: ICliArguments): void {
	const root = path.resolve(args.cwd);
	if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
		throw new Error(`Workspace root is not a directory: ${root}`);
	}
	args.cwd = root;
}

function validateProvider(args: ICliArguments): void {
	if (!args.model) {
		throw new Error('A model is required. Pass --model once; CleanSlate remembers it for future sessions.');
	}
	if (args.provider !== 'custom' && args.provider !== 'bedrock' && !args.apiKey) {
		throw new Error(`An API key is required for ${args.provider}. Pass --api-key or set the provider API-key environment variable.`);
	}
	if (args.provider === 'custom' && !args.baseUrl) {
		throw new Error('Custom provider requires --base-url or CLEANSLATE_BASE_URL.');
	}
	if (args.provider === 'bedrock' && !args.bedrockRegion) {
		throw new Error('Bedrock requires --aws-region, AWS_REGION, or AWS_DEFAULT_REGION.');
	}
	if (args.provider === 'azureOpenAI' && !args.azureEndpoint) {
		throw new Error('Azure OpenAI requires --azure-endpoint or AZURE_OPENAI_ENDPOINT.');
	}
}

export function providerSetupRequired(args: ICliArguments): boolean {
	return !args.model
		|| (args.provider !== 'custom' && args.provider !== 'bedrock' && !args.apiKey)
		|| (args.provider === 'custom' && !args.baseUrl)
		|| (args.provider === 'bedrock' && !args.bedrockRegion)
		|| (args.provider === 'azureOpenAI' && !args.azureEndpoint);
}

async function runInteractiveSetup(initialProvider: ICliArguments['provider'], credentialStore: CliCredentialStore, config: ICliConfig, providerSelected = false, forceCredential = false): Promise<ICliSetupResult | undefined> {
	let result: ICliSetupResult | undefined;
	clearInteractiveScreen();
	const app = render(createElement(CleanSlateSetupTui, {
		initialProvider,
		providerSelected,
		hasCredential: provider => forceCredential && provider === initialProvider
			? false
			: !!(credentialStore.get(provider) ?? apiKeyFromEnvironment(provider, process.env)),
		savedSetup: provider => ({
			model: config.models?.[provider] ?? (config.provider === provider ? config.model : undefined),
			azureEndpoint: provider === 'azureOpenAI' ? config.azureEndpoint : undefined,
			azureApiVersion: provider === 'azureOpenAI' ? config.azureApiVersion : undefined
		}),
		onComplete: value => { result = value; },
		onCancel: () => { result = undefined; }
	}), { exitOnCtrlC: false });
	await app.waitUntilExit();
	app.clear();
	clearInteractiveScreen();
	return result;
}

async function runModelSetup(provider: ICliArguments['provider'], models: string[], current?: string): Promise<string | undefined> {
	let result: string | undefined;
	clearInteractiveScreen();
	const app = render(createElement(CleanSlateModelSetupTui, {
		provider,
		models,
		current,
		onComplete: value => { result = value; },
		onCancel: () => { result = undefined; }
	}), { exitOnCtrlC: false });
	await app.waitUntilExit();
	app.clear();
	clearInteractiveScreen();
	return result;
}

async function runUpdatePrompt(currentVersion: string, latestVersion: string): Promise<UpdatePromptChoice> {
	let choice: UpdatePromptChoice = 'skip';
	clearInteractiveScreen();
	const app = render(createElement(CleanSlateUpdatePrompt, {
		currentVersion,
		latestVersion,
		onSelect: value => { choice = value; }
	}), { exitOnCtrlC: false });
	await app.waitUntilExit();
	app.clear();
	clearInteractiveScreen();
	return choice;
}

function applySetupResult(args: ICliArguments, setup: ICliSetupResult): void {
	args.provider = setup.provider;
	args.providerSpecified = true;
	args.model = setup.model;
	args.modelSpecified = true;
	args.apiKey = setup.apiKey;
	args.baseUrl = setup.baseUrl;
	args.bedrockRegion = setup.bedrockRegion;
	args.bedrockProfile = setup.bedrockProfile;
	args.azureEndpoint = setup.azureEndpoint;
	args.azureApiVersion = setup.azureApiVersion;
}

async function completeManagedSetup(args: ICliArguments, setup: ICliSetupResult, credentialStore: CliCredentialStore): Promise<string[]> {
	clearInteractiveScreen();
	const cancellation = new AbortController();
	const cancel = () => cancellation.abort();
	process.once('SIGINT', cancel);
	let signedIn;
	try {
		signedIn = await authenticateCleanSlateInBrowser({
			signal: cancellation.signal,
			onReady: url => {
				process.stderr.write('CleanSlate sign in\n\n');
				process.stderr.write('TheWariend sign-in opened in your browser.\n');
				process.stderr.write('Waiting for authentication…  ctrl-c cancel\n\n');
				process.stderr.write(`If the browser did not open, visit:\n${url}\n`);
			}
		});
	} finally {
		process.off('SIGINT', cancel);
	}
	credentialStore.set('cleanslate', signedIn.token);
	setup.apiKey = signedIn.token;
	args.apiKey = signedIn.token;
	const models = (signedIn.entitlements.models ?? []).filter(model => !!model.id?.trim());
	if (models.length === 0) {
		throw new Error(signedIn.entitlements.managed_ai
			? 'Your CleanSlate account currently has no managed models available.'
			: 'Your account does not have CleanSlate managed-model access. Upgrade the account, then run cleanslate --setup again.');
	}
	process.stderr.write(`Connected to CleanSlate · ${models.length} models available\n`);
	return models.map(model => model.id);
}

async function loadProviderModels(args: ICliArguments, setup: ICliSetupResult, credentialStore: CliCredentialStore): Promise<string[]> {
	if (setup.provider === 'azureOpenAI') {
		return [];
	}
	applySetupResult(args, setup);
	clearInteractiveScreen();
	process.stderr.write(`Loading available ${setup.provider} models…\n`);
	const runtime = new CleanSlateNodeAgentRuntime({
		rootPath: args.cwd,
		workspaceStorageHome: getCleanSlateWorkspaceStorageHome(),
		sessionId: `setup-${Date.now().toString(36)}`,
		configuration: createNodeProviderConfiguration({
			provider: args.provider,
			model: args.model || '',
			apiKey: args.apiKey,
			baseUrl: args.baseUrl,
			reasoningLevel: args.reasoningLevel,
			bedrockRegion: args.bedrockRegion,
			bedrockCredentialMode: args.bedrockProfile ? 'profile' : 'default',
			bedrockProfile: args.bedrockProfile,
			azureEndpoint: args.azureEndpoint,
			azureApiVersion: args.azureApiVersion,
			embeddingProvider: args.embeddingProvider,
			embeddingModel: args.embeddingModel,
			embeddingApiKey: args.embeddingApiKey,
			embeddingBaseUrl: args.embeddingBaseUrl,
			azureEmbeddingEndpoint: args.azureEmbeddingEndpoint,
			azureEmbeddingApiVersion: args.azureEmbeddingApiVersion,
			azureEmbeddingDeploymentName: args.azureEmbeddingDeploymentName
		}),
		managedSessionExpiredMessage: MANAGED_SETUP_SESSION_EXPIRED,
		onManagedTokenRefresh: token => {
			credentialStore.set('cleanslate', token);
			setup.apiKey = token;
			args.apiKey = token;
		},
		approveCommand: async () => false
	});
	try {
		return await runtime.getModels();
	} catch (error) {
		if (setup.provider !== 'cleanslate') {
			process.stderr.write(`Could not load the provider catalog: ${error instanceof Error ? error.message : String(error)}\n`);
			return [];
		}
		if (!(error instanceof Error) || error.message !== MANAGED_SETUP_SESSION_EXPIRED) {
			throw error;
		}
	} finally {
		runtime.dispose();
	}
	return completeManagedSetup(args, setup, credentialStore);
}

async function completeInteractiveSetup(
	args: ICliArguments,
	setup: ICliSetupResult,
	credentialStore: CliCredentialStore,
	configStore: CliConfigStore,
	forceCredential = false
): Promise<boolean> {
	const previousModel = args.provider === setup.provider ? args.model : setup.model || undefined;
	setup.model = previousModel ?? setup.model;
	setup.apiKey = credentialStore.resolveForSetup(setup.provider, setup.apiKey, forceCredential);
	applySetupResult(args, setup);
	configStore.save(configFromArguments(args));
	const models = setup.provider === 'cleanslate' && !setup.apiKey
		? await completeManagedSetup(args, setup, credentialStore)
		: await loadProviderModels(args, setup, credentialStore);
	const model = await runModelSetup(setup.provider, models, previousModel);
	if (!model) {
		return false;
	}
	setup.model = model;
	applySetupResult(args, setup);
	return true;
}

function validateOneShot(args: ICliArguments): void {
	if (!args.task) {
		throw new Error('A task is required. Run cleanslate --help for usage.');
	}
}

async function managedUsageReport(args: ICliArguments, credentialStore: CliCredentialStore, configStore: CliConfigStore): Promise<string> {
	const token = credentialStore.get('cleanslate') ?? apiKeyFromEnvironment('cleanslate', process.env);
	if (!token) {
		throw new Error('Sign in to CleanSlate with /setup to view usage.');
	}
	const config = configStore.load();
	const runtime = new CleanSlateNodeAgentRuntime({
		rootPath: args.cwd,
		workspaceStorageHome: getCleanSlateWorkspaceStorageHome(),
		sessionId: `usage-${Date.now().toString(36)}`,
		configuration: createNodeProviderConfiguration({
			provider: 'cleanslate',
			model: config.models?.cleanslate ?? (config.provider === 'cleanslate' ? config.model : undefined) ?? '',
			apiKey: token
		}),
		onManagedTokenRefresh: refreshed => credentialStore.set('cleanslate', refreshed),
		approveCommand: async () => false
	});
	try {
		return formatManagedUsage(await runtime.getManagedEntitlements());
	} finally {
		runtime.dispose();
	}
}

function renderPart(part: any, state: { wroteText: boolean }): void {
	if (part?.type === 'chat_text' && typeof part.content === 'string') {
		process.stdout.write(part.content);
		state.wroteText = true;
		return;
	}
	if (part?.type === 'transport_status' && part.status?.message) {
		process.stderr.write(`\n[provider] ${part.status.message}\n`);
	}
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
	let worktree: ICleanSlateWorktree | undefined;
	try {
		return await run(argv, opened => { worktree = opened; });
	} finally {
		if (worktree) { await closeWorktree(worktree); }
	}
}

/** Moves the session into a new worktree of the project it was started in. */
async function openWorktree(args: ICliArguments): Promise<ICleanSlateWorktree> {
	const created = await new CleanSlateNodeWorktrees().create({ cwd: args.cwd, description: args.task?.split('\n')[0].slice(0, 80) || 'Terminal session', busy: true });
	if (!created) { throw new Error('--worktree needs a project in a Git repository.'); }
	args.cwd = created.worktree.workspacePath;
	process.stderr.write(`Working on branch ${created.worktree.branch} in ${created.worktree.path}\n`);
	if (created.uncommittedBaseFiles) {
		process.stderr.write(`Not included: ${created.uncommittedBaseFiles} uncommitted file(s) in ${created.worktree.basePath}\n`);
	}
	return created.worktree;
}

/** An unused worktree is removed. Any work stays until the user merges or discards it. */
async function closeWorktree(worktree: ICleanSlateWorktree): Promise<void> {
	const left = await new CleanSlateNodeWorktrees().finish(worktree.path).catch(() => worktree);
	if (left) {
		process.stderr.write(`Worktree kept: ${left.path} (branch ${left.branch}). Open CleanSlate in ${left.basePath} and use /worktrees to review, merge or discard it.\n`);
	}
}

async function run(argv: string[], onWorktree: (worktree: ICleanSlateWorktree) => void): Promise<number> {
	const args = parseArguments(argv);
	if (args.help) {
		process.stdout.write(`${HELP_TEXT}\n`);
		return 0;
	}
	if (args.version) {
		process.stdout.write(`${VERSION}\n`);
		return 0;
	}
	validateWorkspace(args);

	const configStore = new CliConfigStore();
	const credentialStore = new CliCredentialStore();
	const storedConfig = configStore.load();
	applyStoredConfig(args, storedConfig);
	if (args.listCredentials) {
		const providers = credentialStore.list();
		process.stdout.write(providers.length ? `${providers.join('\n')}\n` : 'No saved provider credentials.\n');
		return 0;
	}
	if (args.logout) {
		const removed = credentialStore.remove(args.provider);
		process.stdout.write(removed
			? `Removed the saved ${args.provider} credential.\n`
			: `No saved ${args.provider} credential was found.\n`);
		return 0;
	}
	if (args.memory) {
		const local = new CleanSlateLocalMemory();
		const result = await runMemoryCommand(local, args.memory, text => process.stderr.write(`${text}\n`));
		process.stdout.write(`${result}\n`);
		if (args.memory === 'dashboard') {
			process.stderr.write('Memory keeps running until you press Ctrl-C.\n');
			await new Promise<void>(resolve => process.once('SIGINT', resolve));
		}
		local.dispose();
		return 0;
	}
	if (args.doctor) {
		process.stdout.write(`${cliDoctorReport(args, credentialStore)}\n`);
		return 0;
	}
	let sessionStore = new CliSessionStore(args.cwd);
	const useTui = args.json ? false : args.tui ?? (process.stdin.isTTY === true && process.stdout.isTTY === true);

	if (args.listSessions) {
		printSessions(sessionStore.list());
		return 0;
	}
	if (args.deleteSessionId) {
		if (!sessionStore.load(args.deleteSessionId)) {
			throw new Error(`Session not found: ${args.deleteSessionId}`);
		}
		if (!sessionStore.delete(args.deleteSessionId)) {
			throw new Error(`Could not delete session: ${args.deleteSessionId}`);
		}
		process.stdout.write(`Deleted session ${args.deleteSessionId}.\n`);
		return 0;
	}
	if (useTui && !args.setup) {
		const latestVersion = await latestCliVersion();
		if (latestVersion && isNewerVersion(latestVersion, VERSION)) {
			const choice = await runUpdatePrompt(VERSION, latestVersion);
			if (choice === 'update') {
				const result = installLatestCli();
				if (!result.ok) {
					throw new Error(`Update failed: ${result.error}`);
				}
				process.stdout.write('CleanSlate updated successfully. Run cleanslate again to use the new version.\n');
				return 0;
			}
		}
	}

	let initialSession = args.sessionId
		? sessionStore.load(args.sessionId)
		: args.resume ? sessionStore.latest() : undefined;
	if (args.sessionId && !initialSession) {
		throw new Error(`Session not found: ${args.sessionId}`);
	}
	if (initialSession) {
		if (!args.providerSpecified) {
			args.provider = initialSession.provider as ICliArguments['provider'];
		}
		if (!args.modelSpecified) {
			args.model = initialSession.model;
		}
	}

	args.apiKey = credentialStore.resolve(args.provider, args.apiKey, args.apiKeySpecified);

	if (args.setup && !useTui) {
		throw new Error('--setup requires an interactive terminal.');
	}
	// The setup wizard is a genuinely temporary full-screen form that exits before returning, so
	// it keeps the alternate screen: it has no history worth preserving and wants a clipped
	// viewport of its own. The chat loop below deliberately does not.
	if (useTui && (args.setup || providerSetupRequired(args))) {
		const leaveSetupScreen = enterInteractiveScreen();
		try {
			const setup = await runInteractiveSetup(args.provider, credentialStore, configStore.load());
			if (!setup) {
				return 130;
			}
			if (!await completeInteractiveSetup(args, setup, credentialStore, configStore)) {
				return 130;
			}
		} finally {
			leaveSetupScreen();
		}
	}
	validateProvider(args);
	configStore.save(configFromArguments(args));

	if (args.worktree) {
		if (!useTui) { validateOneShot(args); }
		onWorktree(await openWorktree(args));
		sessionStore = new CliSessionStore(args.cwd);
	}
	initialSession ??= sessionStore.create(args.provider, args.model!, args.task);
	sessionStore.save(initialSession);

	if (useTui) {
		let pendingInitialTask = args.task;
		while (true) {
			const setupRequest: { value?: { provider?: ICliArguments['provider']; forceCredential?: boolean } } = {};
			// No alternate screen: CleanSlateTui flushes settled turns once through Ink's
			// <Static>, so finished conversation lands in the terminal's own scrollback and
			// stays reachable with the wheel and scrollbar. The alternate screen has no
			// scrollback in any terminal, which is what put earlier history out of reach.
			//
			// A plain erase-screen (CSI 2J, cursor home) still runs so the session opens on a
			// clean viewport instead of under the shell prompt. Unlike the alternate screen this
			// is non-destructive: everything drawn afterwards scrolls into real scrollback.
			clearInteractiveScreen();
			const app = render(createElement(CleanSlateTui, {
				args,
				store: sessionStore,
				initialSession,
				initialTask: pendingInitialTask,
				onConfigurationChange: changed => configStore.save(configFromArguments(changed)),
				getCredential: provider => credentialStore.get(provider),
				getConfiguredModel: provider => {
					const configured = configStore.load();
					return configured.models?.[provider] ?? (configured.provider === provider ? configured.model : undefined);
				},
				onCredentialChange: (provider, credential) => credentialStore.set(provider, credential),
				onCredentialRemove: provider => credentialStore.remove(provider),
				onProviderReset: provider => {
					credentialStore.remove(provider);
					configStore.removeProvider(provider);
				},
				onDoctor: () => cliDoctorReport(args, credentialStore),
				onUsage: () => managedUsageReport(args, credentialStore, configStore),
				onRequestSetup: (provider, forceCredential) => { setupRequest.value = { provider, forceCredential }; }
			}), { exitOnCtrlC: false });
			// MUST come after render(): Ink's `patchConsole` (on by default) replaces the console
			// methods when its instance is constructed and re-renders whatever it captures ABOVE
			// the live frame. Suppressing first would just be overwritten, and `[CleanSlateAgent]`
			// lines would surface above the UI with a reserved gap beneath them. Wrapping Ink's
			// patch instead drops those lines before they reach it, while genuine console output
			// still routes through Ink safely.
			const restoreEngineLogs = suppressEngineLogs();
			await app.waitUntilExit();
			app.clear();
			restoreEngineLogs();
			pendingInitialTask = undefined;
			const setupRequested = setupRequest.value;
			if (!setupRequested) {
				return 0;
			}

			const leaveSetupScreen = enterInteractiveScreen();
			let setup: ICliSetupResult | undefined;
			try {
				setup = await runInteractiveSetup(
					setupRequested.provider ?? args.provider,
					credentialStore,
					configStore.load(),
					setupRequested.provider !== undefined,
					setupRequested.forceCredential === true
				);
			} finally {
				leaveSetupScreen();
			}
			if (setup) {
				if (!await completeInteractiveSetup(args, setup, credentialStore, configStore, setupRequested.forceCredential === true)) {
					continue;
				}
				validateProvider(args);
				configStore.save(configFromArguments(args));
				initialSession = sessionStore.create(args.provider, args.model!);
				sessionStore.save(initialSession);
			}
		}
	}

	validateOneShot(args);
	return runOneShot(args, initialSession, sessionStore);
}

function applyStoredConfig(args: ICliArguments, config: ICliConfig): void {
	if (!args.providerSpecified && config.provider) {
		args.provider = config.provider;
	}
	if (!args.modelSpecified && !args.model) {
		args.model = config.models?.[args.provider] ?? (config.provider === args.provider ? config.model : undefined);
	}
	if (!args.baseUrl && config.baseUrl) {
		args.baseUrl = config.baseUrl;
	}
	if (!args.reasoningSpecified && config.reasoningLevel) {
		args.reasoningLevel = config.reasoningLevel;
	}
	if (!args.permissionSpecified && config.permissionMode) {
		args.permissionMode = config.permissionMode;
	}
	args.maxTurns ??= config.maxTurns;
	args.bedrockRegion ??= config.bedrockRegion;
	args.bedrockProfile ??= config.bedrockProfile;
	args.azureEndpoint ??= config.azureEndpoint;
	args.azureApiVersion ??= config.azureApiVersion;
}

function configFromArguments(args: ICliArguments): ICliConfig {
	return {
		version: 1,
		provider: args.provider,
		model: args.model,
		baseUrl: args.baseUrl,
		reasoningLevel: args.reasoningLevel,
		maxTurns: args.maxTurns,
		permissionMode: args.permissionMode,
		bedrockRegion: args.bedrockRegion,
		bedrockProfile: args.bedrockProfile,
		azureEndpoint: args.azureEndpoint,
		azureApiVersion: args.azureApiVersion
	};
}

function printSessions(sessions: ICliSession[]): void {
	if (sessions.length === 0) {
		process.stdout.write('No saved sessions for this workspace.\n');
		return;
	}
	for (const session of sessions) {
		process.stdout.write(`${session.id}\t${new Date(session.updatedAt).toISOString()}\t${session.provider}/${session.model}\t${session.title}\n`);
	}
}

async function runOneShot(
	args: ICliArguments,
	session: ICliSession,
	sessionStore: CliSessionStore
): Promise<number> {

	const cancellation = new CancellationTokenSource();
	const abort = new AbortController();
	const cancellationListener = cancellation.token.onCancellationRequested(() => abort.abort());
	let interrupted = false;
	const onSigint = () => {
		if (interrupted) {
			return;
		}
		interrupted = true;
		process.stderr.write('\nCancelling…\n');
		activeApprovalPrompt?.close();
		cancellation.cancel();
	};
	process.on('SIGINT', onSigint);

	const memory = new CliProceduralMemory(path.resolve(args.cwd),
		() => process.stderr.write('MuscleMemory is unavailable or queued an upload; the agent continues.\n'), undefined, 20_000);
	const runtime = memory.attach(new CleanSlateNodeAgentRuntime({
		rootPath: path.resolve(args.cwd),
		workspaceStorageHome: getCleanSlateWorkspaceStorageHome(),
		worktrees: new CleanSlateNodeWorktrees(),
		sessionId: session.id,
		configuration: createNodeProviderConfiguration({
			provider: args.provider,
			model: args.model!,
			apiKey: args.apiKey,
			baseUrl: args.baseUrl,
			reasoningLevel: args.reasoningLevel,
			maxTurns: args.maxTurns,
			bedrockRegion: args.bedrockRegion,
			bedrockCredentialMode: args.bedrockProfile ? 'profile' : 'default',
			bedrockProfile: args.bedrockProfile,
			azureEndpoint: args.azureEndpoint,
			azureApiVersion: args.azureApiVersion,
			azureDeploymentName: args.model,
			embeddingProvider: args.embeddingProvider,
			embeddingModel: args.embeddingModel,
			embeddingApiKey: args.embeddingApiKey,
			embeddingBaseUrl: args.embeddingBaseUrl,
			azureEmbeddingEndpoint: args.azureEmbeddingEndpoint,
			azureEmbeddingApiVersion: args.azureEmbeddingApiVersion,
			azureEmbeddingDeploymentName: args.azureEmbeddingDeploymentName
		}),
		additionalContext: (task, rootPath) => withMemory(new CliProjectContext(rootPath).build(task), memory, task),
		resolveAttachments: (task, rootPath) => new CliProjectContext(rootPath).imageAttachments(task).map(attachment => ({
			type: 'image_url',
			image_url: { url: attachment.dataUrl }
		})),
		approveTool: request => new CliPermissionPolicy(args.permissionMode).allowsTool(request),
		onManagedTokenRefresh: token => new CliCredentialStore().set('cleanslate', token),
		approveCommand: async request => {
			const root = path.resolve(args.cwd);
			const decision = new CliPermissionPolicy(args.permissionMode).decideCommand(request, root);
			if (decision.action === 'block') {
				request.onBlocked?.(decision.reason);
				return false;
			}
			return decision.action === 'allow' || requestCommandApproval(
				{ ...request, explanation: decision.reason, suggestedRules: decision.suggestedRules },
				undefined, undefined,
				(effect, rules) => new CleanSlateCommandRuleStore().save(root, effect, rules)
			);
		},
		onProgress: event => {
			if (event.type === 'command_output' && typeof event.chunk === 'string') {
				process.stderr.write(event.chunk);
			}
		}
	}));
	runtime.restoreSessionSnapshot(session.runtimeSnapshot);

	const state = { wroteText: false };
	let assistantText = '';
	session.transcript.push(transcriptEntry('user', args.task!));
	try {
		let turnEnded = false;
		for await (const part of runtime.run(args.task!, abort.signal)) {
			if (part.type === 'assistant_turn_start' || part.type === 'assistant_turn_complete') {
				turnEnded = true;
			} else if (part.type === 'chat_text' && part.content) {
				// Keep a paragraph break between a progress update and the next message.
				if (turnEnded && assistantText) {
					assistantText += '\n\n';
					if (!args.json) {
						process.stdout.write('\n\n');
					}
				}
				turnEnded = false;
			}
			if (args.json) {
				process.stdout.write(`${JSON.stringify(part)}\n`);
			} else {
				renderPart(part, state);
			}
			if (part.type === 'chat_text') {
				assistantText += part.content;
			}
		}
		if (!args.json && state.wroteText) {
			process.stdout.write('\n');
		}
		if (assistantText.trim()) {
			session.transcript.push(transcriptEntry('assistant', assistantText));
		}
		return interrupted ? 130 : 0;
	} finally {
		session.runtimeSnapshot = runtime.getSessionSnapshot();
		sessionStore.save(session);
		runtime.dispose();
		process.off('SIGINT', onSigint);
		cancellationListener.dispose();
		cancellation.dispose();
	}
}

function isMainModule(): boolean {
	try {
		return fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
	} catch {
		return false;
	}
}

if (isMainModule()) {
	main().then(
		code => { process.exitCode = code; },
		error => {
			process.stderr.write(`cleanslate: ${error instanceof Error ? error.message : String(error)}\n`);
			process.exitCode = 1;
		}
	);
}
