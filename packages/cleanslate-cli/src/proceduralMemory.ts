/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CleanSlateLocalMemory, type ILocalMemoryStatus } from '@cleanslate/sdk/node';
import { getCleanSlateHome } from './config.js';

interface HostObserver {
	context(task?: string): Promise<string>;
	attach<T extends object>(runtime: T): T;
}

type HostMemoryModule = {
	CleanSlateHostMemory: new (config: string, state: string, report: () => void, workspaceRoot?: string) => HostObserver;
};

const ENTRY_POINTS = new Set(['run', 'plan', 'approvePlan', 'resumePendingQuestion']);

/**
 * Optional MuscleMemory procedural memory for the CLI. Off until the person installs it and turns
 * it on (`cleanslate --memory install`, then `on`, `/memory`, or the desktop app), or
 * CLEANSLATE_MUSCLEMEMORY_CONFIG names a private host config. No credentials enter the
 * model's context, and memory failures never stop the agent.
 */
export class CliProceduralMemory {
	private observer: HostObserver | undefined;
	private observedConfig: string | undefined;
	private readonly configFile = process.env.CLEANSLATE_MUSCLEMEMORY_CONFIG;

	constructor(
		private readonly workspaceRoot: string,
		private readonly report: () => void = () => { },
		readonly local: CleanSlateLocalMemory = new CleanSlateLocalMemory(),
		/** How long a run may wait for memory to start. */
		private readonly wait?: number
	) { }

	get enabled(): boolean {
		return Boolean(this.configFile) || this.local.enabled;
	}

	/** The short note MuscleMemory hands over for this task, or ''. */
	context(task: string): Promise<string> {
		return this.observer?.context(task).catch(() => '') ?? Promise.resolve('');
	}

	/** Before each run, because memory can be turned on or off between two messages. */
	private async load(): Promise<void> {
		try {
			const config = this.configFile ?? await this.local.hostConfig(this.workspaceRoot, this.wait);
			if (config === this.observedConfig) {
				return;
			}
			this.observedConfig = config;
			this.observer = undefined;
			if (!config) {
				return;
			}
			const moduleName = process.env.CLEANSLATE_MUSCLEMEMORY_NODE_MODULE ?? '@thewariend/musclememory/node';
			const sdk = await import(path.isAbsolute(moduleName) ? pathToFileURL(moduleName).href : moduleName) as HostMemoryModule;
			const state = process.env.CLEANSLATE_MUSCLEMEMORY_STATE
				?? (this.configFile ? path.join(getCleanSlateHome(), 'musclememory-private') : this.local.journals);
			this.observer = new sdk.CleanSlateHostMemory(config, state, this.report, this.workspaceRoot);
		} catch {
			this.observedConfig = undefined;
			this.report();
		}
	}

	/** Observe each run; every other runtime method is passed through unchanged. */
	attach<T extends object>(runtime: T): T {
		const memory = this;
		return new Proxy(runtime, {
			get(target, property) {
				const value = Reflect.get(target, property, target);
				if (typeof value !== 'function') {
					return value;
				}
				if (!ENTRY_POINTS.has(String(property))) {
					return value.bind(target);
				}
				return async function* (...args: unknown[]): AsyncGenerator<unknown> {
					await memory.load();
					const observed = memory.observer?.attach(target) ?? target;
					const method = Reflect.get(observed, property) as (...input: unknown[]) => AsyncIterable<unknown>;
					yield* Reflect.apply(method, observed, args);
				};
			}
		});
	}
}

/** Project context and MuscleMemory's note, together. */
export async function withMemory(projectContext: string, memory: CliProceduralMemory, task: string): Promise<string> {
	const note = await memory.context(task);
	return [projectContext, note].filter(Boolean).join('\n\n');
}

export const MEMORY_USAGE = 'Use install, on, off, status, dashboard, delete, or uninstall.';

function describe(status: ILocalMemoryStatus): string {
	const size = status.bytes ? ` · ${Math.max(1, Math.round(status.bytes / 1_000_000))} MB on this computer` : '';
	switch (status.state) {
		case 'on': return `Memory is on${size}. Review what it learned with "dashboard".`;
		case 'off': return status.installed
			? `Memory is off${size}. Turn it on with "on".`
			: 'MuscleMemory is not installed. "install" downloads about 500 MB once.';
		case 'error': return `Memory has a problem: ${status.error}`;
		default: return `Memory: ${(status.step ?? 'starting').toLowerCase()}…`;
	}
}

/**
 * The same switch as the desktop app, for `cleanslate --memory <action>` and `/memory <action>`.
 * `onProgress` hears each step while memory is being set up.
 */
export async function runMemoryCommand(local: CleanSlateLocalMemory, action: string, onProgress: (text: string) => void = () => { }): Promise<string> {
	switch (action) {
		case 'install': local.install(); break;
		case 'uninstall': await local.uninstall(); return 'Uninstalled MuscleMemory. What it learned is kept for a later install; "delete" removes that too.';
		case 'on':
			if (!local.installed) { throw new Error('MuscleMemory is not installed. Use "install" first.'); }
			local.enable();
			break;
		case 'off': await local.disable(); break;
		case 'delete': await local.deleteAll(); return 'Deleted every learned skill and recorded session, and turned memory off.';
		case 'dashboard': return `Open this link in a browser. It works once, for 5 minutes:\n${await local.dashboard()}`;
		case '': case 'status': return describe(await local.status());
		default: throw new Error(MEMORY_USAGE);
	}
	for (let shown = ''; ;) {
		const status = await local.status();
		const text = describe(status);
		if (status.state !== 'installing' && status.state !== 'starting') { return text; }
		if (text !== shown) { onProgress(text); shown = text; }
		await new Promise(resolve => setTimeout(resolve, 300));
	}
}
