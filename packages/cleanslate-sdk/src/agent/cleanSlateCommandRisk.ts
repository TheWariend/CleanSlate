/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { posix, win32 } from '../core/path.js';
import { CleanSlateCommandPlatform, ICleanSlateCommandWord, ICleanSlateSimpleCommand, parseCleanSlateCommand } from './cleanSlateCommandParser.js';

/**
 * - `safe`: only reads files inside the project.
 * - `routine`: everyday project work such as tests, builds and local commits.
 * - `unclear`: not recognised, so a person decides.
 * - `risky`: known to delete, overwrite, publish or reach outside the project.
 */
export type CleanSlateCommandRisk = 'safe' | 'routine' | 'unclear' | 'risky';

export interface ICleanSlateCommandScope {
	/** Folders that belong to the project. */
	readonly roots: readonly string[];
	/** Where the command starts. Defaults to the first root. */
	readonly cwd?: string;
	readonly platform?: CleanSlateCommandPlatform;
}

export interface ICleanSlateCommandVerdict {
	readonly risk: CleanSlateCommandRisk;
	/** One plain sentence saying why, suitable for an approval prompt. */
	readonly reason: string;
}

export interface ICleanSlateCommandPart extends ICleanSlateCommandVerdict {
	readonly command: ICleanSlateSimpleCommand;
	/** Runs inside the project and touches no file through redirection. */
	readonly plain: boolean;
}

export interface ICleanSlateCommandAssessment extends ICleanSlateCommandVerdict {
	/** One entry per simple command. Empty when the command could not be parsed. */
	readonly parts: readonly ICleanSlateCommandPart[];
}

const RISK_ORDER: Record<CleanSlateCommandRisk, number> = { safe: 0, routine: 1, unclear: 2, risky: 3 };
const SAFE: ICleanSlateCommandVerdict = { risk: 'safe', reason: 'Only reads files in the project.' };
const ROUTINE: ICleanSlateCommandVerdict = { risk: 'routine', reason: 'Runs project tools that can change files.' };
const UNKNOWN: ICleanSlateCommandVerdict = { risk: 'unclear', reason: 'CleanSlate does not recognise this command as safe.' };
const UNREADABLE: ICleanSlateCommandVerdict = { risk: 'unclear', reason: 'This command is too complex to check.' };
const risky = (reason: string): ICleanSlateCommandVerdict => ({ risk: 'risky', reason });
const unclear = (reason: string): ICleanSlateCommandVerdict => ({ risk: 'unclear', reason });

const DELETES = risky('Deletes files.');
const OUTSIDE_WRITE = risky('Can change files outside the project.');
const NETWORK = risky('Sends data to another computer.');
const SYSTEM = risky('Changes this computer, not just the project.');
const PUBLISHES = risky('Publishes a package.');
const REMOTE = risky('Can change a service outside the project.');

/** Assesses a whole command line. A chain is as risky as its riskiest part. */
export function assessCleanSlateCommand(command: string, scope: ICleanSlateCommandScope): ICleanSlateCommandAssessment {
	const parsed = parseCleanSlateCommand(command, scope.platform);
	if (!parsed.ok) {
		const found = splitUnreadableCommand(command).map(words => findRisk(words)).find(verdict => !!verdict);
		return { ...(found ?? UNREADABLE), parts: [] };
	}

	const paths = scope.platform === 'win32' ? win32 : posix;
	const start = scope.cwd ?? scope.roots[0];
	// Every folder the next part may run in, since a `cd` can fail. Empty means unknown.
	let folders = start ? [start] : [];
	const parts: ICleanSlateCommandPart[] = [];
	for (const simple of parsed.commands) {
		const inside = folders.length > 0 && folders.every(folder => isInsideProject(folder, scope));
		const verdict = inside ? folders.map(folder => assessSimpleCommand(simple, folder, scope)).reduce(worst) : worst(findRisk(texts(simple)) ?? SAFE, unclear('Runs outside the project folder.'));
		parts.push({
			...verdict, command: simple,
			plain: inside && !simple.words.some(word => word.dynamic) && simple.redirects.every(redirect => isNullDevice(redirect.target))
		});
		if (simple.words[0].text === 'cd') {
			const target = simple.words[1];
			const known = target && simple.words.length === 2 && !/^[-~]/.test(target.text) && !target.dynamic && !target.glob && folders.length <= 8;
			folders = known ? [...new Set([...folders, ...folders.map(folder => paths.resolve(folder, target.text))])] : [];
		}
	}
	const { risk, reason } = parts.reduce<ICleanSlateCommandVerdict>((left, right) => worst(left, right), SAFE);
	return { risk, reason, parts };
}

/** The program and arguments after `sudo`, `env X=1`, `git -C dir` and similar are removed. */
export function unwrapCleanSlateCommand(words: readonly string[]): string[] {
	let rest = [...words];
	for (; ;) {
		while (rest.length && ASSIGNMENT.test(rest[0])) { rest = rest.slice(1); }
		const program = programName(rest[0] ?? '');
		if (!WRAPPERS.has(program)) { break; }
		rest = rest.slice(1);
		while (rest.length && (rest[0].startsWith('-') || (program === 'timeout' && /^[\d.]+[smhd]?$/.test(rest[0])))) {
			rest = rest.slice(WRAPPER_OPTIONS_WITH_VALUE.test(rest[0]) ? 2 : 1);
		}
	}
	if (!rest.length) { return rest; }
	rest[0] = programName(rest[0]);
	if (rest[0] === 'git') {
		let index = 1;
		while (rest[index]?.startsWith('-')) { index += GIT_OPTIONS_WITH_VALUE.has(rest[index]) ? 2 : 1; }
		rest = ['git', ...rest.slice(index)];
	}
	return rest;
}

/** Rough word lists for a command that could not be parsed. Only good for spotting trouble. */
export function splitUnreadableCommand(command: string): string[][] {
	return command.split(/[;&|\n(){}`"'<>]+|\$(?=\()/).map(part => part.trim().split(/\s+/).filter(Boolean)).filter(words => words.length > 0);
}

/** Every command handed to another shell or program, at any depth, such as `sh -c '...'` and `find -exec ...`. */
export function nestedCleanSlateCommands(words: readonly string[]): string[][] {
	const found = new Map<string, string[]>();
	const queue = [words];
	// Visiting each command once keeps long chains of wrappers cheap.
	for (let next = queue.pop(); next; next = queue.pop()) {
		for (const nested of [...wrappedCommands(next), ...handedOverCommands(next)]) {
			const key = nested.join('\0');
			if (!found.has(key)) { found.set(key, nested); queue.push(nested); }
		}
	}
	return [...found.values()];
}

/** What `xargs`, `env` and similar may run. Which options take a value differs, so it may start at any word. */
function wrappedCommands(words: readonly string[]): string[][] {
	const start = words.findIndex(word => !ASSIGNMENT.test(word));
	if (start < 0 || !WRAPPERS.has(programName(words[start]))) { return []; }
	return words.map((_word, index) => words.slice(index))
		.filter(([first], index) => index > start && !ASSIGNMENT.test(first) && !WRAPPERS.has(programName(first)));
}

function handedOverCommands(words: readonly string[]): string[][] {
	const [program, ...args] = unwrapCleanSlateCommand(words);
	if (program === 'eval') { return splitUnreadableCommand(args.join(' ')); }
	if (/^(?:sh|bash|zsh|dash|ksh|fish|cmd|powershell|pwsh)$/.test(program ?? '')) {
		const index = args.findIndex(arg => /^(?:-[a-z]*c|-command|\/[ck])$/i.test(arg));
		return index >= 0 ? splitUnreadableCommand(args.slice(index + 1).join(' ')) : [];
	}
	if (program === 'find' || program === 'fd') {
		const index = args.findIndex(arg => /^(?:-exec|-execdir|-ok|-okdir|-x|-X|--exec|--exec-batch)$/.test(arg));
		return index >= 0 && index + 1 < args.length ? [args.slice(index + 1)] : [];
	}
	return [];
}

/**
 * True for files that let an edit run code or change permissions later: Git's
 * own folder (hooks and config), a `HEAD` file, which turns any folder into a
 * repository with its own config, and the saved command rules.
 */
export function isCleanSlateProtectedPath(path: string): boolean {
	const segments = path.replace(/\\/g, '/').toLowerCase().split('/');
	return segments.includes('.git') || segments.at(-1) === 'head' || segments.slice(-2).join('/') === '.cleanslate/permissions.json';
}

function assessSimpleCommand(command: ICleanSlateSimpleCommand, cwd: string, scope: ICleanSlateCommandScope): ICleanSlateCommandVerdict {
	const windows = scope.platform === 'win32';
	const words = texts(command);
	const known = findRisk(words);
	const outside = command.words.slice(1).some((word, index) =>
		!(index === searchPatternIndex(words)) && !(windows && /^\/[a-z](?::[\w-]*)?$/i.test(word.text)) && referencesOutside(word.text, cwd, scope));

	let verdict = known;
	if (!verdict && outside && WRITERS.has(programName(words[0]))) { verdict = OUTSIDE_WRITE; }
	if (!verdict) {
		verdict = command.words.some(word => word.dynamic)
			? unclear('Uses a variable, so its effect is unknown.')
			: assessKnownProgram(command.words, windows);
		if (outside) { verdict = worst(verdict, unclear('Uses files outside the project.')); }
	}
	for (const redirect of command.redirects) {
		if (isNullDevice(redirect.target)) { continue; }
		const leaves = redirect.target.dynamic || referencesOutside(redirect.target.text, cwd, scope);
		if (redirect.write) {
			verdict = worst(verdict, leaves ? OUTSIDE_WRITE : unclear('Writes its output to a file.'));
		} else if (leaves) {
			verdict = worst(verdict, unclear('Uses files outside the project.'));
		}
	}
	return verdict;
}

function assessKnownProgram(words: readonly ICleanSlateCommandWord[], windows: boolean): ICleanSlateCommandVerdict {
	// Safe commands must be spelled plainly: `./ls` is not `ls`.
	const program = words[0].text;
	const args = words.slice(1);
	const values = args.map(word => word.text);
	if (windows) {
		// cmd.exe looks for programs in the current folder first, so only its
		// built-in commands are certain to be what they seem.
		if (WINDOWS_READERS.has(program.toLowerCase())) { return SAFE; }
	} else {
		if (READERS.has(program)) { return SAFE; }
		// `*` can expand to a file named like an option.
		const optionGlob = args.some(word => word.glob && /^[*?[]/.test(word.text));
		if (!optionGlob && CHECKED_READERS[program]?.(values)) { return SAFE; }
	}
	if (program === 'git') {
		const verdict = assessGit(values);
		return windows ? worst(verdict, ROUTINE) : verdict;
	}
	return isRoutine(program, values) ? ROUTINE : UNKNOWN;
}

// #region Read-only programs

/** Programs with no option that writes a file or starts another program. */
const READERS = new Set([
	'cd', 'ls', 'pwd', 'cat', 'head', 'tail', 'wc', 'echo', 'printf', 'cut', 'tr', 'nl', 'tac', 'rev', 'fold', 'paste', 'comm',
	'stat', 'du', 'df', 'basename', 'dirname', 'realpath', 'readlink', 'cmp', 'diff', 'grep', 'egrep', 'fgrep', 'od', 'hexdump',
	'md5sum', 'sha1sum', 'sha256sum', 'shasum', 'cksum', 'which', 'type', 'whoami', 'id', 'uname', 'true', 'false', 'seq'
]);
const WINDOWS_READERS = new Set(['cd', 'dir', 'type', 'echo', 'ver']);

const onlyVersion = (args: readonly string[]) => args.length === 1 && args[0] === '--version';

/** Programs that only read when their arguments pass the check. */
const CHECKED_READERS: Record<string, (args: readonly string[]) => boolean> = Object.assign(Object.create(null), {
	node: (args: readonly string[]) => onlyVersion(args) || (args.length === 1 && args[0] === '-v'),
	npm: (args: readonly string[]) => onlyVersion(args) || (args.length === 1 && args[0] === '-v'),
	python: onlyVersion, python3: onlyVersion, java: onlyVersion, php: onlyVersion, make: onlyVersion,
	command: (args: readonly string[]) => args[0] === '-v',
	date: (args: readonly string[]) => args.every(arg => arg === '-u' || arg.startsWith('+')),
	file: (args: readonly string[]) => args.every(arg => !arg.startsWith('-') || /^(?:-[bhiIL]+|--brief|--mime(?:-type)?)$/.test(arg)),
	tree: (args: readonly string[]) => args.every(arg => !/^-[^-]*[oR]/.test(arg) && !arg.startsWith('--o')),
	// The second plain argument is an output file.
	uniq: (args: readonly string[]) => args.filter(arg => !arg.startsWith('-')).length <= 1,
	sort: (args: readonly string[]) => args.every(arg => !arg.startsWith('-') || /^-(?:[bdfghinrsuVMRz]+|k[\w.,]*|t.?)$/.test(arg)),
	// `sed` can write files and run programs from its script, so only printing lines is known to be safe.
	sed: (args: readonly string[]) => args[0] === '-n' && /^(?:(?:\d+|\$)(?:,(?:\d+|\$))?p;?)+$/.test(args[1] ?? '') && args.slice(2).every(arg => !arg.startsWith('-')),
	find: (args: readonly string[]) => args.every(arg => !/^-(?:exec|ok|delete|fprint|fls)/.test(arg)),
	fd: (args: readonly string[]) => args.every(arg => !/^-[^-]*[xX]/.test(arg) && !arg.startsWith('--exec')),
	rg: (args: readonly string[]) => args.every(arg => !/^-[^-]*z/.test(arg) && !/^--(?:pre|hostname-bin|search-zip)/.test(arg)),
	// `env` and `$ENV` print environment variables, which often hold secrets.
	jq: (args: readonly string[]) => args.every(arg => !/env/i.test(arg))
});

/** `grep` and `rg` take a pattern first, which may look like a path. */
function searchPatternIndex(words: readonly string[]): number {
	if (!/^(?:[ef]?grep|rg)$/.test(words[0])) { return -1; }
	const args = words.slice(1);
	if (args.some(arg => /^-[^-]*[ef]/.test(arg) || /^--(?:reg|fil|type-l)/.test(arg))) { return -1; }
	return args.findIndex(arg => !arg.startsWith('-'));
}

// #endregion

// #region Git

const GIT_OPTIONS_WITH_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env']);
const GIT_READERS = new Set([
	'status', 'log', 'diff', 'show', 'rev-parse', 'rev-list', 'ls-files', 'ls-tree', 'blame', 'describe', 'shortlog',
	'merge-base', 'name-rev', 'grep', 'diff-tree', 'cat-file', 'version'
]);
/** Options of the readers above that write a file or start a program. Git also accepts shortened names. */
const GIT_READER_TRAPS = ['output', 'ext-diff', 'textconv', 'filters', 'open-files-in-pager'];

function assessGit(input: readonly string[]): ICleanSlateCommandVerdict {
	let args = input;
	while (args[0] === '--no-pager' || (args[0] === '-C' && args.length > 1)) { args = args.slice(args[0] === '-C' ? 2 : 1); }
	const [action, ...rest] = args;
	const options = rest.filter(arg => arg.startsWith('-'));
	const plain = rest.filter(arg => !arg.startsWith('-'));
	const only = (allowed: RegExp) => options.every(option => allowed.test(option));

	if (GIT_READERS.has(action)) {
		const trapped = options.some(option => {
			if (action === 'grep' && /^-[^-]*O/.test(option)) { return true; }
			const name = option.startsWith('--') ? option.slice(2).split('=')[0] : '';
			return !!name && GIT_READER_TRAPS.some(trap => trap.startsWith(name));
		});
		return trapped ? UNKNOWN : SAFE;
	}
	switch (action) {
		case 'branch':
			if (only(/^(?:-[arv]+|-l|--list|--all|--remotes|--verbose|--show-current|--(?:no-)?(?:merged|contains)(?:=.*)?)$/)
				&& (!plain.length || options.some(option => /^(?:-l|--list|--(?:no-)?(?:merged|contains))/.test(option)))) { return SAFE; }
			return !options.length ? ROUTINE : UNKNOWN;
		case 'tag':
			if (only(/^(?:-l|--list|-n\d*)$/) && (!plain.length || options.some(option => option === '-l' || option === '--list'))) { return SAFE; }
			return only(/^(?:-a|-m|--annotate|--message(?:=.*)?)$/) ? ROUTINE : UNKNOWN;
		case 'remote':
			return !rest.length || (rest.length === 1 && /^(?:-v|--verbose)$/.test(rest[0])) || (plain[0] === 'get-url' && !options.length) ? SAFE : UNKNOWN;
		case 'stash':
			if (rest[0] === 'list' || (rest[0] === 'show' && only(/^(?:-p|--stat|--patch)$/))) { return SAFE; }
			return !rest.length || rest[0] === 'push' ? ROUTINE : UNKNOWN;
		case 'reflog':
			return !rest.length || (rest[0] === 'show' && !options.length) ? SAFE : UNKNOWN;
		case 'worktree':
			return rest[0] === 'list' ? SAFE : UNKNOWN;
		case 'add':
			return ROUTINE;
		case 'commit':
			return only(/^(?:-[aqsv]*m?|--message(?:=.*)?|--all|--quiet|--signoff|--allow-empty)$/) ? ROUTINE : UNKNOWN;
		case 'switch':
			return only(/^(?:-c|--create)$/) ? ROUTINE : UNKNOWN;
		case 'checkout':
			return rest[0] === '-b' && options.length === 1 ? ROUTINE : UNKNOWN;
		case 'fetch':
			// A remote can be a URL that starts a program, so only plain names pass.
			return rest.every(arg => /^(?:--all|--prune|--tags|-p|\w[\w./-]*)$/.test(arg)) ? ROUTINE : UNKNOWN;
		default:
			return UNKNOWN;
	}
}

function findGitRisk(action: string | undefined, args: readonly string[]): ICleanSlateCommandVerdict | undefined {
	const has = (pattern: RegExp) => args.some(arg => pattern.test(arg));
	switch (action) {
		case 'push':
			if (has(/^(?:-[^-]*f|--force|--mirror)/) || has(/^\+/)) { return risky('Force-pushes, which can overwrite work on the remote.'); }
			if (has(/^(?:-[^-]*d|--delete|--prune|:)/)) { return risky('Deletes a branch or tag on the remote.'); }
			return risky('Pushes commits to a remote.');
		case 'reset': return has(/^--(?:hard|merge|keep)/) ? risky('Discards uncommitted changes.') : undefined;
		case 'clean': return DELETES;
		case 'rm': return DELETES;
		case 'restore': return risky('Discards uncommitted changes.');
		case 'checkout': return has(/^(?:-[^-]*f|--force|--|\.)$/) ? risky('Discards uncommitted changes.') : undefined;
		case 'switch': return has(/^(?:-[^-]*f|--force|--discard-changes)/) ? risky('Discards uncommitted changes.') : undefined;
		case 'branch': return has(/^(?:-[^-]*[dDmMfC]|--delete|--force|--move)/) ? risky('Deletes or replaces a branch.') : undefined;
		case 'tag': return has(/^(?:-[^-]*[df]|--delete|--force)/) ? risky('Deletes or replaces a tag.') : undefined;
		case 'stash': return args[0] === 'drop' || args[0] === 'clear' ? risky('Deletes stashed changes.') : undefined;
		case 'worktree': return args[0] === 'remove' ? DELETES : undefined;
		case 'commit': return has(/^--amend/) ? risky('Rewrites Git history.') : undefined;
		case 'reflog': return args[0] === 'expire' || args[0] === 'delete' ? risky('Rewrites Git history.') : undefined;
		case 'rebase': case 'filter-branch': case 'filter-repo': case 'update-ref': case 'gc': case 'prune':
			return risky('Rewrites Git history.');
		default: return undefined;
	}
}

// #endregion

// #region Everyday project tools

/** Script names that say they are everyday work, alone or as a prefix such as `test:unit`. */
const ROUTINE_SCRIPTS = /^(?:test|t|unit|e2e|build|lint|typecheck|type-check|check|format|fmt|dev|start|compile)(?:[:._-][\w:.-]*)?$/;
/** Name parts that suggest more than that. */
const SCRIPT_TRAPS = /deploy|publish|release|push|clean|reset|drop|destroy|delete|remove|purge|migrat|seed|prod|upload|install|exec/i;
const PLAIN_SCRIPTS = /^(?:test|t|build|lint|typecheck|type-check|format|check|dev|start|compile)$/;
const DEV_TOOLS = new Set(['tsc', 'eslint', 'jest', 'vitest', 'mocha', 'prettier', 'pytest', 'ruff', 'mypy', 'rspec', 'phpunit']);
/** Options that can load or start something other than the tool itself. */
const TOOL_TRAPS = /^-(?:[ceprDC]|-[\w-]*(?:exec|program|command|config|plugin|require|loader|eval|preload|shell|rulesdir|import|prefix|cwd|global))/;
/** Go spells its long options with one dash. */
const GO_TRAPS = /^--?(?:C$|[\w-]*(?:exec|vettool|overlay|modfile))/;
const BUILD_TOOLS: Record<string, RegExp> = Object.assign(Object.create(null), {
	cargo: /^(?:build|check|test|clippy|fmt|doc)$/, go: /^(?:build|test|vet|fmt)$/, dotnet: /^(?:build|test)$/,
	swift: /^(?:build|test)$/, flutter: /^(?:test|analyze)$/, dart: /^(?:test|analyze|format)$/,
	mvn: /^(?:test|compile|package|verify)$/, gradle: /^(?:build|test|check)$/, './gradlew': /^(?:build|test|check)$/,
	make: /^(?:all|build|test|check|lint|format|fmt)$/
});

function isRoutine(program: string, args: readonly string[]): boolean {
	const safeOptions = (values: readonly string[], traps = TOOL_TRAPS) => values.every(value => !traps.test(value));
	switch (program) {
		case 'mkdir': case 'touch': return !args.some(isCleanSlateProtectedPath);
		case 'npm': case 'pnpm': case 'yarn': case 'bun': {
			const [action = '', ...rest] = args;
			if (action === 'ci' || action === 'install' || action === 'i') {
				// Installing what the lockfile already names; adding a package asks.
				return rest.every(arg => /^--(?:no-audit|no-fund|frozen-lockfile|legacy-peer-deps|prefer-offline|ignore-scripts|silent)$/.test(arg));
			}
			if (action === 'run' || action === 'run-script') {
				return ROUTINE_SCRIPTS.test(rest[0] ?? '') && !SCRIPT_TRAPS.test(rest[0]) && safeOptions(rest.slice(1));
			}
			return PLAIN_SCRIPTS.test(action) && safeOptions(rest);
		}
		case 'npx': return DEV_TOOLS.has(args[0]) && isRoutine(args[0], args.slice(1));
		case 'python': case 'python3': return args[0] === '-m' && /^(?:pytest|unittest)$/.test(args[1] ?? '') && safeOptions(args.slice(2));
		// `tsc -p tsconfig.json` names a project, not a plugin.
		case 'tsc': return safeOptions(args.map(arg => arg === '-p' ? '--project' : arg));
	}
	if (DEV_TOOLS.has(program)) { return safeOptions(args); }
	const actions = BUILD_TOOLS[program];
	return !!actions && args.length > 0 && actions.test(args[0]) && safeOptions(args.slice(1), program === 'go' ? GO_TRAPS : TOOL_TRAPS)
		// `make CC=...` replaces the programs it runs.
		&& (program !== 'make' || args.every(arg => actions.test(arg)));
}

// #endregion

// #region Known risks

const ASSIGNMENT = /^[A-Za-z_]\w*\+?=/;
const WRAPPERS = new Set(['sudo', 'doas', 'command', 'builtin', 'exec', 'nohup', 'time', 'nice', 'env', 'stdbuf', 'noglob', 'timeout', 'xargs']);
const WRAPPER_OPTIONS_WITH_VALUE = /^-(?:u|g|n|P|I|L|s|k)$/;
const WRITERS = new Set(['cp', 'mv', 'ln', 'tee', 'touch', 'mkdir', 'install', 'tar', 'unzip', 'zip', 'copy', 'move', 'xcopy', 'robocopy', 'md', 'mklink']);
const DELETERS = new Set(['rm', 'rmdir', 'unlink', 'shred', 'srm', 'del', 'erase', 'rd', 'truncate', 'remove-item', 'trash']);
const SYSTEM_PROGRAMS = new Set([
	'sudo', 'doas', 'su', 'pkexec', 'runas', 'dd', 'fdisk', 'parted', 'diskutil', 'format', 'diskpart', 'mount', 'umount', 'chmod', 'chown', 'chgrp', 'icacls', 'takeown',
	'kill', 'pkill', 'killall', 'taskkill', 'shutdown', 'reboot', 'halt', 'launchctl', 'systemctl', 'service', 'crontab', 'defaults', 'reg', 'schtasks', 'setx'
]);
const INSTALLERS = new Set(['brew', 'apt', 'apt-get', 'yum', 'dnf', 'pacman', 'apk', 'port', 'snap', 'choco', 'winget', 'scoop']);
const NETWORK_PROGRAMS = new Set(['ssh', 'scp', 'sftp', 'rsync', 'ftp', 'nc', 'ncat', 'netcat', 'telnet']);
const CLOUD_PROGRAMS = new Set(['kubectl', 'helm', 'terraform', 'tofu', 'pulumi', 'aws', 'gcloud', 'az', 'gh', 'glab', 'heroku', 'vercel', 'netlify', 'firebase', 'fly', 'flyctl', 'wrangler', 'railway', 'supabase']);

/** Recognises a command that is known to be risky. Not finding one proves nothing. */
function findRisk(words: readonly string[]): ICleanSlateCommandVerdict | undefined {
	for (const candidate of [words, ...nestedCleanSlateCommands(words)]) {
		const verdict = findOwnRisk(candidate);
		if (verdict) { return verdict; }
	}
	return undefined;
}

function findOwnRisk(words: readonly string[]): ICleanSlateCommandVerdict | undefined {
	const first = programName(words[0]);
	if (first === 'sudo' || first === 'doas') { return risky('Runs with administrator rights.'); }
	const [program, ...args] = unwrapCleanSlateCommand(words);
	if (!program) { return undefined; }
	const has = (pattern: RegExp) => args.some(arg => pattern.test(arg));

	if (DELETERS.has(program)) { return DELETES; }
	if (program === 'git') { return findGitRisk(args[0], args.slice(1)); }
	if (program === 'find' && has(/^-delete$/)) { return DELETES; }
	if (SYSTEM_PROGRAMS.has(program) || program.startsWith('mkfs')) { return SYSTEM; }
	if (INSTALLERS.has(program) && has(/^(?:install|remove|uninstall|upgrade|update|purge|add|del|-S.*|-R.*)$/)) { return SYSTEM; }
	if (NETWORK_PROGRAMS.has(program)) { return NETWORK; }
	if (program === 'curl' && has(/^(?:-[^-]*[dFTX]|--data|--form|--upload-file|--request|--json)/)) { return NETWORK; }
	if (program === 'wget' && has(/^--(?:post|body|method)/)) { return NETWORK; }
	if (CLOUD_PROGRAMS.has(program)) { return REMOTE; }
	if (/^(?:npm|pnpm|yarn|bun|cargo|gem|twine|poetry|uv)$/.test(program)) {
		if (has(/^(?:publish|unpublish|deprecate|yank)$/) || (program === 'gem' && args[0] === 'push') || (program === 'twine' && args[0] === 'upload')) { return PUBLISHES; }
		if (has(/^(?:-g|--global)$/) || args[0] === 'global') { return SYSTEM; }
	}
	if (/^(?:docker|podman)$/.test(program)) {
		if (args[0] === 'push') { return REMOTE; }
		if (has(/^(?:rm|rmi|prune|down|kill)$/)) { return risky('Deletes containers, images or volumes.'); }
	}
	if (program === 'dropdb') { return risky('Deletes a database.'); }
	return undefined;
}

// #endregion

// #region Helpers

function texts(command: ICleanSlateSimpleCommand): string[] {
	return command.words.map(word => word.text);
}

function worst(left: ICleanSlateCommandVerdict, right: ICleanSlateCommandVerdict): ICleanSlateCommandVerdict {
	return RISK_ORDER[right.risk] > RISK_ORDER[left.risk] ? { risk: right.risk, reason: right.reason } : left;
}

function programName(program: string | undefined): string {
	return (program ?? '').split(/[\\/]/).at(-1)!.replace(/\.(?:exe|cmd|bat|com)$/i, '').toLowerCase();
}

function isNullDevice(word: ICleanSlateCommandWord): boolean {
	return !word.dynamic && !word.glob && (word.text === '/dev/null' || word.text.toLowerCase() === 'nul');
}

function isInsideProject(path: string, scope: ICleanSlateCommandScope): boolean {
	const windows = scope.platform === 'win32';
	const paths = windows ? win32 : posix;
	return scope.roots.some(root => {
		const relative = paths.relative(paths.resolve(root), paths.resolve(path));
		return relative === '' || (relative !== '..' && !/^\.\.[\\/]/.test(relative) && !paths.isAbsolute(relative));
	});
}

/** Whether an argument may name something outside the project. */
function referencesOutside(text: string, cwd: string, scope: ICleanSlateCommandScope): boolean {
	const windows = scope.platform === 'win32';
	const paths = windows ? win32 : posix;
	const candidates = [text];
	const equals = text.indexOf('=');
	if (equals >= 0) { candidates.push(text.slice(equals + 1)); }
	// `-I../include` and `-f/etc/hosts` attach the path to the option.
	if (text.startsWith('-') && equals < 0) {
		const attached = /(?:~|\.\.(?=[\\/]|$)|[\\/]|[A-Za-z]:[\\/]).*/.exec(text)?.[0];
		if (attached) { candidates.push(attached); }
	}
	return candidates.some(value => {
		if (value.startsWith('~')) { return true; }
		if (windows && /^(?:[A-Za-z]:|[\\/])/.test(value)) { return !isInsideProject(paths.resolve(cwd, value), scope); }
		if (!paths.isAbsolute(value) && !value.split(windows ? /[\\/]/ : '/').includes('..')) { return false; }
		return value !== '/dev/null' && !isInsideProject(paths.resolve(cwd, value), scope);
	});
}

// #endregion
