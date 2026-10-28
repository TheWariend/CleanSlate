/*---------------------------------------------------------------------------------------------
 *  Copyright (c) CleanSlate. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as dom from '../../../../../base/browser/dom.js';
import { Codicon } from '../../../../../base/common/codicons.js';
import { Disposable, toDisposable } from '../../../../../base/common/lifecycle.js';
import { ThemeIcon } from '../../../../../base/common/themables.js';
import { localize } from '../../../../../nls.js';

/** Reveals the tab strip at the top edge while browsing with the left navigation closed. */
export class CleanSlateBrowserChromeController extends Disposable {

	private readonly hovered = new Set<HTMLElement>();
	private hideTimer: number | undefined;
	private hidden = false;
	private revealed = false;
	private readonly window: Window;
	private readonly controls: HTMLElement[];
	private readonly reveal: HTMLElement;
	private readonly tabsButton: HTMLButtonElement | undefined;

	constructor(private readonly root: HTMLElement, private readonly onDidChange: (hidden: boolean) => void) {
		super();
		this.window = dom.getWindow(root);
		const reveal = this.reveal = dom.append(root, dom.$('.cleanSlate-browser-chrome-reveal'));
		reveal.setAttribute('aria-hidden', 'true');
		this.controls = Array.from(root.querySelectorAll<HTMLElement>(
			'.cleanSlate-agent-manager-integrated-titlebar-nav, .cleanSlate-agent-manager-integrated-titlebar-main'
		));
		const toolbar = root.querySelector<HTMLElement>('.cleanSlate-workspace-browser-toolbar');
		if (toolbar) {
			const button = this.tabsButton = dom.$('button.cleanSlate-browser-tabs-reveal') as HTMLButtonElement;
			button.type = 'button';
			button.title = localize('cleanSlate.browser.showTabs', 'Show tabs');
			button.setAttribute('aria-label', button.title);
			dom.append(button, dom.$('span')).textContent = localize('cleanSlate.browser.tabsButton', 'Tabs');
			dom.append(button, dom.$(`span${ThemeIcon.asCSSSelector(Codicon.chevronUp)}`));
			toolbar.insertBefore(button, toolbar.querySelector('.cleanSlate-workspace-browser-address'));
			this._register(dom.addDisposableListener(button, 'click', event => {
				this.revealed = true;
				this.cancelHide();
				this.update();
				if (event.detail === 0) {
					root.querySelector<HTMLElement>('.cleanSlate-agent-manager-thread-tabs [role="tab"][aria-selected="true"]')?.focus();
				}
				if (!this.hovered.size) { this.scheduleHide(); }
			}));
			this._register(dom.addDisposableListener(button, 'focusin', () => {
				if (!button.matches(':focus-visible')) { return; }
				this.revealed = true;
				this.cancelHide();
				this.update();
			}));
			this._register(dom.addDisposableListener(button, 'focusout', () => this.scheduleHide()));
		}
		for (const element of [reveal, ...this.controls, ...(toolbar ? [toolbar] : [])]) {
			this._register(dom.addDisposableListener(element, 'pointerenter', () => {
				this.hovered.add(element);
				if (element !== toolbar) { this.revealed = true; }
				this.cancelHide();
				this.update();
			}));
			this._register(dom.addDisposableListener(element, 'pointerleave', () => {
				this.hovered.delete(element);
				this.scheduleHide();
			}));
			this._register(dom.addDisposableListener(element, 'focusin', () => {
				this.cancelHide();
				this.update();
			}));
			this._register(dom.addDisposableListener(element, 'focusout', () => this.scheduleHide()));
		}
		const observer = new (dom.getWindow(root).MutationObserver)(() => this.update());
		observer.observe(root, { attributes: true, attributeFilter: ['class'] });
		this._register(toDisposable(() => {
			observer.disconnect();
			this.cancelHide();
			reveal.remove();
			this.tabsButton?.remove();
			root.classList.remove('browser-chrome-hidden');
			if (this.hidden) { this.onDidChange(false); }
		}));
		this.update();
	}

	private update(): void {
		const enabled = this.root.classList.contains('integrated-titlebar') && this.root.classList.contains('browser-mode')
			&& this.root.classList.contains('nav-collapsed') && !this.root.classList.contains('settings-panel-open');
		const active = this.root.ownerDocument.activeElement;
		const focused = active && active.matches('input, textarea, select, :focus-visible')
			&& (this.controls.some(element => element.contains(active)) || active === this.tabsButton);
		const overTrigger = this.hovered.has(this.reveal) || this.controls.some(element => this.hovered.has(element));
		if (!enabled) { this.revealed = false; }
		else if (overTrigger || focused) { this.revealed = true; }
		else if (this.hovered.size === 0) { this.revealed = false; }
		const hidden = enabled && !this.revealed;
		this.tabsButton?.setAttribute('aria-expanded', String(enabled && !hidden));
		if (hidden === this.hidden) { return; }
		this.hidden = hidden;
		this.root.classList.toggle('browser-chrome-hidden', hidden);
		this.onDidChange(hidden);
	}

	private cancelHide(): void {
		if (this.hideTimer !== undefined) {
			this.window.clearTimeout(this.hideTimer);
			this.hideTimer = undefined;
		}
	}

	private scheduleHide(): void {
		this.cancelHide();
		this.hideTimer = this.window.setTimeout(() => {
			this.hideTimer = undefined;
			this.update();
		}, 450);
	}
}
