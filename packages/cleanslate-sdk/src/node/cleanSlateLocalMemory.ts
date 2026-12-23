/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { ChildProcess, execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';

/** The MuscleMemory release this build installs, and the newest dependency date it accepts. */
const ENGINE_VERSION = '0.1.8';
const ENGINE_DEPENDENCIES_BEFORE = '2026-12-20T00:00:00Z';

/** `uv` brings its own Python, so nothing has to be installed on the computer first. */
const UV_VERSION = '0.11.32';
const UV_BUILDS: Readonly<Record<string, readonly [file: string, sha256: string]>> = {
	'darwin-arm64': ['uv-aarch64-apple-darwin.tar.gz', 'ed336d0ba49db8ef89b2b41fffa372ce63bd032f22a56f001c265891aec32829'],
	'darwin-x64': ['uv-x86_64-apple-darwin.tar.gz', '77f5ca26c0de20e992a3677a174fe1121ee25c36f9b1434a863f75bf077a05eb'],
	'linux-arm64': ['uv-aarch64-unknown-linux-gnu.tar.gz', '4d4fa08d95b06642e5800df6a22bd71455f23f988269e18da2847971d8c0bf31'],
	'linux-x64': ['uv-x86_64-unknown-linux-gnu.tar.gz', 'aab924fd522efd06f1c5f3b93a243864fc453132c94b2dc49f1371b528a4b967'],
	'win32-x64': ['uv-x86_64-pc-windows-msvc.zip', 'acfde570451cfdb8689fa159a138ee805ba4e241c466432750302c86254b0984'],
};

const START_TIMEOUT = 60_000;
const REQUEST_TIMEOUT = 5_000;

export type LocalMemoryState = 'off' | 'installing' | 'starting' | 'on' | 'error';

export interface ILocalMemoryStatus {
	readonly enabled: boolean;
	readonly state: LocalMemoryState;
	/** What is happening while installing or starting. */
	readonly step?: string;
	readonly error?: string;
	/** Everything memory keeps on this computer, including the downloaded engine. */
	readonly bytes: number;
}

export interface ILocalMemorySkill {
	readonly id: string;
	readonly project: string;
	readonly title: string;
	readonly learnedFrom: string;
	readonly check: string;
	/** Later sessions whose tests passed with this skill. */
	readonly passes: number;
	/** `checking`: needs more passing sessions. `review`: waits for a person. `ready`: in use. */
	readonly status: 'checking' | 'review' | 'ready' | 'off';
	readonly approved: boolean;
}

/** One serializable request, so a host can forward it over IPC. */
export type LocalMemoryRequest =
	| { readonly action: 'status' | 'enable' | 'disable' | 'skills' | 'deleteAll' }
	| { readonly action: 'approve' | 'delete'; readonly id: string };

export interface ILocalMemoryResponse {
	readonly status: ILocalMemoryStatus;
	readonly skills?: readonly ILocalMemorySkill[];
}

export interface ILocalMemoryOptions {
	/** Private folder for the engine, its data and its keys. */
	readonly home?: string;
	/** Replaces the downloaded engine (tests and development): a Python command. */
	readonly python?: readonly string[];
}

interface IProject { readonly root: string; readonly agentKey: string; readonly ownerKey: string }
interface IServer { readonly pid: number; readonly port: number; readonly owner: number }

/** `~/.cleanslate/memory`, shared by the desktop app and the CLI. */
export function getLocalMemoryHome(env: NodeJS.ProcessEnv = process.env): string {
	return path.join(env['CLEANSLATE_HOME']?.trim() ? path.resolve(env['CLEANSLATE_HOME']!.trim()) : path.join(os.homedir(), '.cleanslate'), 'memory');
}

/**
 * Runs MuscleMemory on this computer for the person: installs it on first use, starts and
 * stops it, and keeps each project's skills apart. Off until someone turns it on.
 *
 * The agent only ever gets a key that can record and recall. The key that approves or
 * deletes skills stays in this private folder and is used for the person's own clicks.
 */
export class CleanSlateLocalMemory {
	private readonly home: string;
	private child: ChildProcess | undefined;
	private working: Promise<void> | undefined;
	private step: string | undefined;
	private error: string | undefined;
	private abort = new AbortController();
	private readonly projectWork = new Map<string, Promise<string>>();
	private readonly onExit = () => { this.child?.kill(); };

	constructor(private readonly options: ILocalMemoryOptions = {}) {
		this.home = options.home ?? getLocalMemoryHome();
	}

	get enabled(): boolean { return this.read<{ enabled?: boolean }>('settings.json')?.enabled === true; }

	/** Private capture journals, for the connector. */
	get journals(): string { return path.join(this.home, 'journals'); }

	async handle(request: LocalMemoryRequest): Promise<ILocalMemoryResponse> {
		switch (request.action) {
			case 'enable': this.enable(); break;
			case 'disable': await this.disable(); break;
			case 'deleteAll': await this.deleteAll(); break;
			case 'approve': await this.changeSkill(request.id, 'approve'); break;
			case 'delete': await this.changeSkill(request.id, 'delete'); break;
		}
		const status = await this.status();
		return request.action === 'status' || status.state !== 'on' ? { status } : { status, skills: await this.skills() };
	}

	async status(): Promise<ILocalMemoryStatus> {
		const enabled = this.enabled;
		const bytes = await folderSize(this.home);
		if (!enabled) { return { enabled, state: 'off', bytes }; }
		if (this.working) { return { enabled, state: this.installed() ? 'starting' : 'installing', step: this.step, bytes }; }
		if (await this.running()) { return { enabled, state: 'on', bytes }; }
		return { enabled, state: 'error', error: this.error ?? 'Memory is not running.', bytes };
	}

	/** Turn memory on. Returns at once; `status` reports progress. */
	enable(): void {
		this.write('settings.json', { enabled: true });
		void this.ensureRunning().catch(() => { /* Reported by status(). */ });
	}

	/** Start in the background when it was left on. */
	resume(): void {
		if (this.enabled) { void this.ensureRunning().catch(() => { /* Reported by status(). */ }); }
	}

	async disable(): Promise<void> {
		this.write('settings.json', { enabled: false });
		await this.stopWork();
		await this.stopServer();
	}

	async deleteAll(): Promise<void> {
		await this.disable();
		await fs.promises.rm(this.home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
	}

	/** Stop the server this process started. */
	dispose(): void {
		this.abort.abort();
		process.off('exit', this.onExit);
		this.child?.kill();
		this.child = undefined;
	}

	/**
	 * The connector's config for a project, or undefined while memory is off or not ready.
	 * Never waits long: a chat must not depend on memory.
	 */
	async hostConfig(workspaceRoot: string, wait = 5_000): Promise<string | undefined> {
		if (!this.enabled) { return undefined; }
		let timer: NodeJS.Timeout | undefined;
		const ready = (async () => {
			await this.ensureRunning();
			return this.projectConfig(await projectRoot(workspaceRoot));
		})().catch(() => undefined);
		const timeout = new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), wait); });
		try { return await Promise.race([ready, timeout]); } finally { clearTimeout(timer); }
	}

	async skills(): Promise<ILocalMemorySkill[]> {
		const lists = await Promise.all(Object.entries(this.projects()).map(async ([namespace, project]) => {
			const { items } = await this.request<{ items: Record<string, any>[] }>(project.ownerKey, 'GET',
				`/v1/procedures?visibility_scope=${namespace}&limit=100`);
			return items.map((item): ILocalMemorySkill => ({
				id: `${namespace}/${item.procedure_token}`,
				project: path.basename(project.root),
				title: String(item.name || item.title || item.learned_from || 'Untitled skill'),
				learnedFrom: String(item.learned_from ?? ''),
				check: String(item.check?.[0] ?? ''),
				passes: Number(item.successes) || 0,
				approved: item.needs_review === false,
				status: item.status === 'provisional' ? 'checking' : item.status !== 'active' ? 'off' : item.needs_review ? 'review' : 'ready',
			}));
		}));
		return lists.flat();
	}

	private async changeSkill(id: string, action: 'approve' | 'delete'): Promise<void> {
		const [namespace, token] = id.split('/');
		const project = this.projects()[namespace];
		if (!project || !token) { throw new Error('This skill no longer exists.'); }
		const url = `/v1/procedures/${encodeURIComponent(token)}`;
		await (action === 'approve' ? this.request(project.ownerKey, 'POST', `${url}/approve`) : this.request(project.ownerKey, 'DELETE', url));
	}

	// --- engine -------------------------------------------------------------

	private ensureRunning(): Promise<void> {
		return this.working ??= (async () => {
			if (await this.running()) { return; }
			const signal = (this.abort = new AbortController()).signal;
			this.error = undefined;
			try {
				if (!this.installed()) { await this.install(signal); }
				await this.start(signal);
			} catch (error) {
				this.error = error instanceof Error ? error.message : String(error);
				throw error;
			}
		})().finally(() => { this.working = undefined; this.step = undefined; });
	}

	private async stopWork(): Promise<void> {
		this.abort.abort();
		await this.working?.catch(() => { /* Cancelled. */ });
	}

	private get engine(): string { return path.join(this.home, `engine-${ENGINE_VERSION}`); }

	private python(): readonly string[] {
		return this.options.python ?? [process.platform === 'win32'
			? path.join(this.engine, 'Scripts', 'python.exe') : path.join(this.engine, 'bin', 'python'), '-I'];
	}

	private installed(): boolean {
		return this.read<{ version?: string }>('installed.json')?.version === ENGINE_VERSION;
	}

	private async install(signal: AbortSignal): Promise<void> {
		fs.mkdirSync(this.home, { recursive: true, mode: 0o700 });
		if (!this.options.python) {
			const cache = path.join(this.home, 'cache');
			const env = {
				...cleanEnvironment(/^(UV_|PYTHON|VIRTUAL_ENV|CONDA_)/),
				UV_CACHE_DIR: cache, UV_PYTHON_INSTALL_DIR: path.join(this.home, 'python'), UV_NO_CONFIG: '1',
			};
			this.step = 'Downloading the memory engine';
			const uv = await this.downloadUv(signal);
			await fs.promises.rm(this.engine, { recursive: true, force: true });
			await run(uv, ['venv', '--managed-python', '--python', '3.12', this.engine], { env, cwd: this.home, signal });
			await run(uv, ['pip', 'install', '--python', this.python()[0], '--only-binary', ':all:',
				'--exclude-newer', ENGINE_DEPENDENCIES_BEFORE, `thewariend-musclememory==${ENGINE_VERSION}`], { env, cwd: this.home, signal });
			await fs.promises.rm(cache, { recursive: true, force: true });
		}
		this.step = 'Downloading the search model';
		await this.cli(['init'], signal);
		this.write('installed.json', { version: ENGINE_VERSION });
		for (const name of await fs.promises.readdir(this.home)) {
			// The installer has done its job, and an older engine is no longer used.
			if (name.startsWith('uv-') || name.startsWith('engine-') && name !== path.basename(this.engine)) {
				await fs.promises.rm(path.join(this.home, name), { recursive: true, force: true });
			}
		}
	}

	private async downloadUv(signal: AbortSignal): Promise<string> {
		const build = UV_BUILDS[`${process.platform}-${process.arch}`];
		if (!build) { throw new Error('Memory is not available on this computer yet.'); }
		const [file, sha256] = build;
		const folder = path.join(this.home, `uv-${UV_VERSION}`);
		// Unix archives hold a folder; the Windows one does not.
		const binary = file.endsWith('.zip') ? path.join(folder, 'uv.exe') : path.join(folder, file.replace('.tar.gz', ''), 'uv');
		if (fs.existsSync(binary)) { return binary; }
		const response = await fetch(`https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/${file}`, { signal });
		if (!response.ok) { throw new Error(`Could not download the memory engine (HTTP ${response.status}).`); }
		const data = Buffer.from(await response.arrayBuffer());
		if (createHash('sha256').update(data).digest('hex') !== sha256) {
			throw new Error('The memory engine download was damaged. Try again.');
		}
		const partial = `${folder}.partial`;
		await fs.promises.rm(partial, { recursive: true, force: true });
		fs.mkdirSync(partial, { recursive: true });
		const archive = path.join(partial, file);
		fs.writeFileSync(archive, data);
		await run('tar', ['-xf', archive, '-C', partial], { cwd: this.home, signal });
		fs.rmSync(archive);
		await fs.promises.rm(folder, { recursive: true, force: true });
		fs.renameSync(partial, folder);
		return binary;
	}

	private get environment(): NodeJS.ProcessEnv {
		// A MuscleMemory the person runs themselves must not leak its settings into this one.
		return {
			...cleanEnvironment(/^(MM_|PYTHON)/), MM_HOME: path.join(this.home, 'data'),
			MM_EMBEDDING_CACHE_DIR: path.join(this.home, 'model'), HF_HUB_DISABLE_TELEMETRY: '1',
		};
	}

	private cli(args: readonly string[], signal?: AbortSignal): Promise<string> {
		const [command, ...rest] = this.python();
		return run(command, [...rest, '-m', 'musclememory.cli', ...args], { env: this.environment, cwd: this.home, signal });
	}

	private async start(signal: AbortSignal): Promise<void> {
		this.step = 'Starting';
		const port = await freePort(this.read<IServer>('server.json')?.port);
		if (signal.aborted) { throw new Error('Cancelled.'); }
		const log = fs.openSync(path.join(this.home, 'server.log'), 'w', 0o600);
		const [command, ...rest] = this.python();
		const child = spawn(command, [...rest, '-m', 'musclememory.cli', 'serve', '--port', String(port)],
			{ env: this.environment, cwd: this.home, stdio: ['ignore', log, log], windowsHide: true });
		fs.closeSync(log);
		let ended = false;
		child.once('error', () => { ended = true; });
		child.once('exit', () => { ended = true; if (this.child === child) { this.child = undefined; } });
		this.child = child;
		process.off('exit', this.onExit);
		process.once('exit', this.onExit);
		for (const deadline = Date.now() + START_TIMEOUT; Date.now() < deadline && !ended && !signal.aborted;) {
			if (await healthy(port)) {
				this.write('server.json', { pid: child.pid, port, owner: process.pid });
				return;
			}
			await new Promise(resolve => setTimeout(resolve, 150));
		}
		child.kill();
		throw new Error(signal.aborted ? 'Cancelled.' : `Memory could not start. See ${path.join(this.home, 'server.log')}`);
	}

	/** The server in use, started by this process, by another CleanSlate, or left behind by one. */
	private async running(): Promise<IServer | undefined> {
		const server = this.read<IServer>('server.json');
		return server && alive(server.pid) && await healthy(server.port) ? server : undefined;
	}

	private async stopServer(): Promise<void> {
		const server = await this.running();
		this.child?.kill();
		this.child = undefined;
		if (!server) { return; }
		try { process.kill(server.pid); } catch { /* It already stopped. */ }
		for (let i = 0; i < 50 && alive(server.pid); i++) { await new Promise(resolve => setTimeout(resolve, 100)); }
	}

	private async request<T>(key: string, method: string, url: string): Promise<T> {
		const server = await this.running();
		if (!server) { throw new Error('Memory is not running.'); }
		const response = await fetch(`http://127.0.0.1:${server.port}${url}`,
			{ method, headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(REQUEST_TIMEOUT) });
		if (!response.ok) { throw new Error(response.status === 404 ? 'This skill no longer exists.' : `Memory did not accept this (HTTP ${response.status}).`); }
		return await response.json() as T;
	}

	// --- projects -----------------------------------------------------------

	private projects(): Record<string, IProject> { return this.read<Record<string, IProject>>('projects.json') ?? {}; }

	private projectConfig(root: string): Promise<string> {
		const namespace = `project-${createHash('sha256').update(root).digest('hex').slice(0, 24)}`;
		const pending = this.projectWork.get(namespace);
		if (pending) { return pending; }
		const work = (async () => {
			let project = this.projects()[namespace];
			if (!project) {
				const issue = async (label: string, permissions: string) => (JSON.parse(await this.cli(
					['key', '--namespace', namespace, '--label', label, '--permissions', permissions])) as { api_key: string }).api_key;
				const agentKey = await issue('CleanSlate agent', 'read,write');
				project = { root, agentKey, ownerKey: await issue('CleanSlate settings', 'read,write,delete,admin') };
				this.write('projects.json', { ...this.projects(), [namespace]: project });
			}
			const port = this.read<IServer>('server.json')!.port;
			return this.write(path.join('hosts', `${namespace}.json`),
				{ url: `http://127.0.0.1:${port}`, api_key: project.agentKey, namespace });
		})().finally(() => this.projectWork.delete(namespace));
		this.projectWork.set(namespace, work);
		return work;
	}

	// --- files --------------------------------------------------------------

	private read<T>(name: string): T | undefined {
		try { return JSON.parse(fs.readFileSync(path.join(this.home, name), 'utf8')) as T; } catch { return undefined; }
	}

	/** Replace a private file in one step, so another process never reads half of it. */
	private write(name: string, value: unknown): string {
		const file = path.join(this.home, name);
		fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
		const temporary = `${file}.${process.pid}.tmp`;
		fs.writeFileSync(temporary, `${JSON.stringify(value, undefined, 2)}\n`, { mode: 0o600 });
		fs.renameSync(temporary, file);
		return file;
	}
}

function cleanEnvironment(remove: RegExp): NodeJS.ProcessEnv {
	return Object.fromEntries(Object.entries(process.env).filter(([name]) => !remove.test(name)));
}

function run(command: string, args: readonly string[], options: { env?: NodeJS.ProcessEnv; cwd?: string; signal?: AbortSignal }): Promise<string> {
	return new Promise((resolve, reject) => {
		execFile(command, args, { ...options, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
			if (!error) { resolve(stdout); return; }
			if (options.signal?.aborted) { reject(new Error('Cancelled.')); return; }
			const reason = stderr.trim().split('\n').pop() || error.message;
			reject(new Error(`Memory could not be set up: ${reason}`));
		});
	});
}

/** Every checkout of a repository, including its worktrees and subfolders, is one project. */
async function projectRoot(folder: string): Promise<string> {
	const real = await fs.promises.realpath(folder);
	try {
		const common = (await run('git', ['-C', real, 'rev-parse', '--path-format=absolute', '--git-common-dir'], {})).trim();
		return path.basename(common) === '.git' ? path.dirname(common) : common || real;
	} catch { return real; }
}

async function healthy(port: number): Promise<boolean> {
	try {
		const response = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2_000) });
		return response.ok && (await response.json() as { product?: string }).product === 'MuscleMemory';
	} catch { return false; }
}

function alive(pid: number): boolean {
	try { process.kill(pid, 0); return true; } catch { return false; }
}

/** The preferred port when it is free, so saved addresses keep working, else any free one. */
function freePort(preferred = 0): Promise<number> {
	return new Promise((resolve, reject) => {
		const probe = net.createServer();
		probe.once('error', error => { if (preferred) { freePort().then(resolve, reject); } else { reject(error); } });
		probe.listen(preferred, '127.0.0.1', () => {
			const { port } = probe.address() as net.AddressInfo;
			probe.close(() => resolve(port));
		});
	});
}

async function folderSize(folder: string): Promise<number> {
	let total = 0;
	for (const entry of await fs.promises.readdir(folder, { withFileTypes: true }).catch(() => [])) {
		const file = path.join(folder, entry.name);
		if (entry.isDirectory()) { total += await folderSize(file); }
		else if (entry.isFile()) { total += await fs.promises.stat(file).then(info => info.size, () => 0); }
	}
	return total;
}
