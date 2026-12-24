/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export type CleanSlateCommandPlatform = 'posix' | 'win32';

export interface ICleanSlateCommandWord {
	/** The word after quotes and escapes are removed. */
	readonly text: string;
	/** Contains a variable, so its final value is unknown. */
	readonly dynamic: boolean;
	/** Contains an unquoted glob character. */
	readonly glob: boolean;
}

export interface ICleanSlateSimpleCommand {
	readonly words: readonly ICleanSlateCommandWord[];
	/** Files the shell opens for this command. Descriptor copies such as `2>&1` are left out. */
	readonly redirects: readonly { readonly write: boolean; readonly target: ICleanSlateCommandWord }[];
}

export type CleanSlateParsedCommand =
	| { readonly ok: true; readonly commands: readonly ICleanSlateSimpleCommand[] }
	| { readonly ok: false };

const SHELL_KEYWORDS = new Set([
	'if', 'then', 'else', 'elif', 'fi', 'for', 'foreach', 'while', 'until', 'do', 'done', 'case', 'esac', 'select',
	'function', 'coproc', 'repeat', 'end', 'begin', 'switch', '!', '[[', '-'
]);

/**
 * Splits a command line into the simple commands a shell would run.
 *
 * This is deliberately not a full shell parser. Anything whose meaning depends
 * on the shell evaluating more code (substitution, subshells, here-documents,
 * brace expansion, control flow, comments) is reported as not parsed, so the
 * caller can ask instead of guessing.
 */
export function parseCleanSlateCommand(command: string, platform: CleanSlateCommandPlatform = 'posix'): CleanSlateParsedCommand {
	const failed: CleanSlateParsedCommand = { ok: false };
	const windows = platform === 'win32';
	const commands: ICleanSlateSimpleCommand[] = [];
	let words: ICleanSlateCommandWord[] = [];
	let redirects: { write: boolean; target: ICleanSlateCommandWord }[] = [];
	let word: { text: string; dynamic: boolean; glob: boolean } | undefined;
	let pendingRedirect: { write: boolean } | undefined;
	/** Set after `|`, `&&` and `||`, which need a command on their right. */
	let needsCommand = false;

	const current = () => word ??= { text: '', dynamic: false, glob: false };
	const endWord = () => {
		if (!word) { return; }
		if (pendingRedirect) {
			redirects.push({ write: pendingRedirect.write, target: word });
			pendingRedirect = undefined;
		} else {
			words.push(word);
		}
		word = undefined;
	};
	const endCommand = (): boolean => {
		endWord();
		if (pendingRedirect) { return false; }
		if (!words.length && !redirects.length) { return false; }
		commands.push({ words, redirects });
		words = [];
		redirects = [];
		return true;
	};

	// Control characters have no place in a command and shells disagree on them.
	if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(command)) { return failed; }
	// cmd.exe expands these inside quotes too, and `'` does not quote there.
	if (windows && /[\^%!'`;\n]/.test(command)) { return failed; }

	for (let i = 0; i < command.length; i++) {
		const char = command[i];
		const next = command[i + 1];

		if (char === ' ' || char === '\t') { endWord(); continue; }

		if (char === '\n' || char === ';') {
			if (char === ';' && next === ';') { return failed; }
			const empty = !word && !words.length && !redirects.length && !pendingRedirect;
			if (empty) {
				if (char === ';') { return failed; }
				continue;
			}
			if (!endCommand()) { return failed; }
			needsCommand = false;
			continue;
		}

		if (char === '&' && next === '>') {
			endWord();
			if (pendingRedirect) { return failed; }
			i += command[i + 2] === '>' ? 2 : 1;
			pendingRedirect = { write: true };
			continue;
		}

		if (char === '&' || char === '|') {
			const double = next === char;
			if (!endCommand()) { return failed; }
			if (double || (char === '|' && next === '&')) { i++; }
			needsCommand = double || char === '|';
			continue;
		}

		if (char === '<' || char === '>') {
			// `2>file`: the digits are a descriptor, not an argument.
			if (word && /^\d$/.test(word.text) && /\d/.test(command[i - 1])) { word = undefined; } else { endWord(); }
			if (pendingRedirect) { return failed; }
			const rest = command.slice(i + 1);
			if (/^&(?:\d|-)(?![^\s;|&<>])/.test(rest)) { i += 2; continue; }
			if (char === '<') {
				if (/^[<>(&]/.test(rest)) { return failed; }
				pendingRedirect = { write: false };
				continue;
			}
			if (/^[(&]/.test(rest)) { return failed; }
			if (next === '>' || next === '|') { i++; }
			// `>>|`, `>!` and similar spellings differ between shells.
			if (/^[|!&(<>]/.test(command.slice(i + 1))) { return failed; }
			pendingRedirect = { write: true };
			continue;
		}

		if (char === '"') {
			const target = current();
			let closed = false;
			for (i++; i < command.length; i++) {
				const inner = command[i];
				if (inner === '"') { closed = true; break; }
				if (!windows) {
					if (inner === '`') { return failed; }
					if (inner === '$') {
						const variable = readVariable(command, i);
						if (variable === undefined) { return failed; }
						if (variable > 0) { target.dynamic = true; }
					}
					if (inner === '\\') {
						const escaped = command[i + 1];
						if (escaped === undefined || escaped === '\n') { return failed; }
						if (escaped === '"' || escaped === '\\' || escaped === '$' || escaped === '`') {
							target.text += escaped;
							i++;
							continue;
						}
					}
				}
				target.text += inner;
			}
			if (!closed) { return failed; }
			continue;
		}

		if (windows) {
			if (char === '(' || char === ')' || char === '@') { return failed; }
			const target = current();
			target.text += char;
			if (char === '*' || char === '?') { target.glob = true; }
			continue;
		}

		if (char === '\'') {
			const end = command.indexOf('\'', i + 1);
			// Some shells let a backslash escape the closing quote.
			if (end < 0 || command[end - 1] === '\\') { return failed; }
			current().text += command.slice(i + 1, end);
			i = end;
			continue;
		}

		if (char === '\\') {
			if (next === undefined) { return failed; }
			i++;
			// A backslash before a newline joins the two lines.
			if (next !== '\n') { current().text += next; }
			continue;
		}

		if (char === '`' || char === '(' || char === ')' || char === '{' || char === '}') { return failed; }
		if (char === '#' && !word) { return failed; }
		if (char === '$') {
			const variable = readVariable(command, i);
			if (variable === undefined || next === '"' || next === '\'') { return failed; }
			if (variable > 0) { current().dynamic = true; }
		}
		const target = current();
		target.text += char;
		if (char === '*' || char === '?' || char === '[') { target.glob = true; }
	}

	if (word || words.length || redirects.length || pendingRedirect) {
		if (!endCommand()) { return failed; }
	} else if (needsCommand) {
		return failed;
	}
	if (!commands.length) { return failed; }
	for (const { words: [program] } of commands) {
		if (!program || !program.text || program.dynamic || program.glob || SHELL_KEYWORDS.has(program.text)) { return failed; }
	}
	return { ok: true, commands };
}

/**
 * Length of the variable reference at `index`, 0 when `$` is a plain
 * character, or undefined when it starts something the shell would run.
 */
function readVariable(command: string, index: number): number | undefined {
	const next = command[index + 1];
	if (next === undefined || /[\s"'/.,:;|&)\]]/.test(next)) { return 0; }
	if (next === '(' || next === '{' || next === '[') { return undefined; }
	return 1;
}

/** Quotes a word so that parsing it again gives the same text. */
export function quoteCleanSlateCommandWord(text: string, platform?: CleanSlateCommandPlatform): string {
	if (platform === 'win32') { return /^[\w@+=:,.\\/-]+$/.test(text) ? text : `"${text}"`; }
	return /^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`;
}
