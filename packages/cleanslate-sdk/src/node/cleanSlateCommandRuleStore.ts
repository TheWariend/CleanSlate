/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { findCleanSlateWorktreeProject } from './cleanSlateNodeWorktrees.js';
import { normalizeCleanSlateCommandRule, type CleanSlateCommandRuleEffect, type ICleanSlateCommandRules } from '../agent/cleanSlateCommandPermissions.js';

const RULE_PLATFORM = process.platform === 'win32' ? 'win32' : 'posix';

interface IStoredRules {
	version: 1;
	projects: Record<string, { readonly allow?: readonly string[]; readonly block?: readonly string[] }>;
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
			const project = this.load().projects[this.projectKey(root)];
			return { allow: project?.allow ?? [], block: project?.block ?? [] };
		} catch {
			return { allow: [], block: [], unreadable: true };
		}
	}

	/** Saves rules and drops the opposite ones, so the newest answer wins. */
	save(root: string, effect: CleanSlateCommandRuleEffect, rules: readonly string[]): ICleanSlateCommandRules {
		const normalized = rules.map(rule => normalizeCleanSlateCommandRule(rule, RULE_PLATFORM));
		if (!normalized.length || normalized.some(rule => !rule)) {
			throw new Error('A rule must be one plain command, such as "npm test" or "npm test *".');
		}
		const added = normalized as string[];
		return this.update(root, ({ allow, block }) => effect === 'allow'
			? { allow: [...new Set([...allow, ...added])], block: block.filter(rule => !added.includes(rule)) }
			: { allow: allow.filter(rule => !added.includes(rule)), block: [...new Set([...block, ...added])] });
	}

	remove(root: string, effect: CleanSlateCommandRuleEffect, rule: string): ICleanSlateCommandRules {
		return this.update(root, ({ allow, block }) => effect === 'allow'
			? { allow: allow.filter(saved => saved !== rule), block }
			: { allow, block: block.filter(saved => saved !== rule) });
	}

	/** One key per project, however its folder was reached. An agent's worktree follows the rules of its project. */
	private projectKey(root: string): string {
		const project = findCleanSlateWorktreeProject(root, path.join(path.dirname(this.filePath), 'worktrees')) ?? root;
		try {
			return fs.realpathSync.native(project);
		} catch {
			return path.resolve(project);
		}
	}

	private update(root: string, change: (rules: ICleanSlateCommandRules) => ICleanSlateCommandRules): ICleanSlateCommandRules {
		const projects = new Map(Object.entries(this.load().projects));
		const key = this.projectKey(root);
		const saved = projects.get(key);
		const rules = change({ allow: saved?.allow ?? [], block: saved?.block ?? [] });
		if (rules.allow.length || rules.block.length) {
			projects.set(key, rules);
		} else {
			projects.delete(key);
		}
		const stored: IStoredRules = { version: 1, projects: Object.fromEntries(projects) };
		fs.mkdirSync(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
		const temporary = `${this.filePath}.${process.pid}.tmp`;
		fs.writeFileSync(temporary, `${JSON.stringify(stored, null, 2)}\n`, { mode: 0o600 });
		fs.renameSync(temporary, this.filePath);
		return rules;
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
		const isRuleList = (list: unknown) => list === undefined || (Array.isArray(list) && list.every(rule => typeof rule === 'string' && !!normalizeCleanSlateCommandRule(rule, RULE_PLATFORM)));
		if (value?.version !== 1 || !value.projects || typeof value.projects !== 'object' || Array.isArray(value.projects)
			|| !Object.values(value.projects).every(project => project && typeof project === 'object' && !Array.isArray(project) && isRuleList(project.allow) && isRuleList(project.block))) {
			throw new Error(`The saved command rules in ${this.filePath} are damaged. Fix or delete that file.`);
		}
		return value;
	}
}

function getCommandRuleHome(env: NodeJS.ProcessEnv = process.env): string {
	const configured = env['CLEANSLATE_HOME']?.trim();
	return configured ? path.resolve(configured) : path.join(os.homedir(), '.cleanslate');
}
