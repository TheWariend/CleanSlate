/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { normalizeCleanSlateCommandRule, type CleanSlateCommandRuleEffect, type ICleanSlateCommandRules } from '../agent/cleanSlateCommandPermissions.js';

interface IStoredRules {
	version: 1;
	projects: Record<string, { allow?: string[]; block?: string[] }>;
}

/**
 * Saved command rules, shared by the desktop app and the CLI.
 *
 * They live in the user's home folder rather than in the project, so opening
 * someone else's repository can never bring its own permissions along.
 */
export class CleanSlateCommandRuleStore {
	readonly filePath: string;

	constructor(home: string = getCommandRuleHome()) {
		this.filePath = path.join(home, 'permissions.json');
	}

	read(root: string): ICleanSlateCommandRules {
		try {
			const project = this.load().projects[projectKey(root)];
			return { allow: project?.allow ?? [], block: project?.block ?? [] };
		} catch {
			return { allow: [], block: [], unreadable: true };
		}
	}

	/** Saves rules and drops the opposite ones, so the newest answer wins. */
	save(root: string, effect: CleanSlateCommandRuleEffect, rules: readonly string[]): ICleanSlateCommandRules {
		const normalized = rules.map(rule => normalizeCleanSlateCommandRule(rule, process.platform === 'win32' ? 'win32' : 'posix'));
		if (!normalized.length || normalized.some(rule => !rule)) {
			throw new Error('A rule must be one plain command, such as "npm test" or "npm test *".');
		}
		return this.update(root, project => {
			const other = effect === 'allow' ? 'block' : 'allow';
			project[effect] = [...new Set([...(project[effect] ?? []), ...normalized as string[]])];
			project[other] = (project[other] ?? []).filter(rule => !normalized.includes(rule));
		});
	}

	remove(root: string, effect: CleanSlateCommandRuleEffect, rule: string): ICleanSlateCommandRules {
		return this.update(root, project => { project[effect] = (project[effect] ?? []).filter(saved => saved !== rule); });
	}

	private update(root: string, change: (project: { allow?: string[]; block?: string[] }) => void): ICleanSlateCommandRules {
		const stored = this.load();
		const key = projectKey(root);
		const project = stored.projects[key] ?? {};
		change(project);
		if (project.allow?.length || project.block?.length) {
			stored.projects[key] = project;
		} else {
			delete stored.projects[key];
		}
		fs.mkdirSync(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
		const temporary = `${this.filePath}.${process.pid}.tmp`;
		fs.writeFileSync(temporary, `${JSON.stringify(stored, null, 2)}\n`, { mode: 0o600 });
		fs.renameSync(temporary, this.filePath);
		return { allow: project.allow ?? [], block: project.block ?? [] };
	}

	/** Throws on a damaged file instead of treating it as empty, which would drop block rules. */
	private load(): IStoredRules {
		let text: string;
		try {
			text = fs.readFileSync(this.filePath, 'utf8');
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === 'ENOENT') { return { version: 1, projects: {} }; }
			throw error;
		}
		const value = JSON.parse(text) as IStoredRules;
		const isRuleList = (list: unknown) => list === undefined || (Array.isArray(list) && list.every(rule => typeof rule === 'string'));
		if (value?.version !== 1 || !value.projects || typeof value.projects !== 'object'
			|| !Object.values(value.projects).every(project => project && isRuleList(project.allow) && isRuleList(project.block))) {
			throw new Error(`The saved command rules in ${this.filePath} are damaged. Fix or delete that file.`);
		}
		return value;
	}
}

function getCommandRuleHome(env: NodeJS.ProcessEnv = process.env): string {
	const configured = env['CLEANSLATE_HOME']?.trim();
	return configured ? path.resolve(configured) : path.join(os.homedir(), '.cleanslate');
}

/** One key per folder, however it was reached. */
function projectKey(root: string): string {
	try {
		return fs.realpathSync.native(root);
	} catch {
		return path.resolve(root);
	}
}
