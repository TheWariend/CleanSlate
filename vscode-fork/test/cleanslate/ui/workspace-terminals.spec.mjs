import { test, expect } from './fixtures.mjs';

test('terminal copy and paste target the focused workspace split', async ({ page }) => {
	const result = await page.evaluate(async () => {
		const { BrowserFeatures } = await import('/vs/base/browser/canIUse.js');
		const { Event } = await import('/vs/base/common/event.js');
		const { CommandsRegistry } = await import('/vs/platform/commands/common/commands.js');
		const { ITerminalService } = await import('/vs/workbench/contrib/terminal/browser/terminal.js');
		const { TerminalService } = await import('/vs/workbench/contrib/terminal/browser/terminalService.js');
		const { TerminalCommandId } = await import('/vs/workbench/contrib/terminal/common/terminal.js');
		BrowserFeatures.clipboard.readText = true;
		BrowserFeatures.clipboard.writeText = true;
		const { TerminalClipboardContribution } = await import('/vs/workbench/contrib/terminalContrib/clipboard/browser/terminal.clipboard.contribution.js');

		let clipboardText = '';
		const makeTerminal = text => {
			const input = document.getElementById('fixture').appendChild(document.createElement('textarea'));
			input.value = text;
			const received = [];
			const xterm = {
				copySelection: () => { clipboardText = input.value.slice(input.selectionStart, input.selectionEnd); },
				onDidRequestCopyAsHtml: Event.None,
				raw: { modes: { bracketedPasteMode: true }, onSelectionChange: Event.None, paste: value => received.push(value) },
			};
			const instance = {
				xterm,
				get hasFocus() { return input === document.activeElement; },
				focus: () => input.focus(),
				getContribution: id => id === TerminalClipboardContribution.ID ? contribution : null,
			};
			const contribution = new TerminalClipboardContribution({ instance }, { readText: async () => clipboardText }, {}, {
				invokeFunction: (fn, ...args) => fn({ get: () => undefined }, ...args),
			}, {}, {});
			contribution.xtermReady(xterm);
			return { input, instance, received };
		};
		const editor = makeTerminal('editor text');
		const left = makeTerminal('left split text');
		const right = makeTerminal('right split text');
		const service = Object.create(TerminalService.prototype);
		Object.assign(service, {
			_hostActiveTerminals: new Map([[{}, editor.instance]]), _activeInstance: editor.instance,
			_backgroundedTerminalInstances: [{ instance: left.instance }, { instance: right.instance }],
			_detachedXterms: new Set(),
		});
		const run = command => CommandsRegistry.getCommand(command).handler({ get: id => id === ITerminalService ? service : undefined });

		left.input.focus();
		left.input.select();
		await run(TerminalCommandId.CopySelection);
		right.input.focus();
		await run(TerminalCommandId.Paste);
		const rightStayedFocused = right.instance.hasFocus;

		editor.input.focus();
		await run(TerminalCommandId.Paste);
		editor.input.blur();
		return { left: left.received, right: right.received, editor: editor.received, rightStayedFocused, fallback: service.activeInstance === editor.instance };
	});
	expect(result).toEqual({ left: [], right: ['left split text'], editor: ['left split text'], rightStayedFocused: true, fallback: true });
});
