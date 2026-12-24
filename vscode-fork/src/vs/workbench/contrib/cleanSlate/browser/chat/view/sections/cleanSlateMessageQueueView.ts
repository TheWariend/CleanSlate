/*---------------------------------------------------------------------------------------------
 *  Copyright (c) CleanSlate. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as dom from '../../../../../../../base/browser/dom.js';
import type { CleanSlateChatSessionProvider } from '../../providers/cleanSlateChatSessionProvider.js';
import type { ICleanSlateMessageQueueState, ICleanSlateQueuedMessage } from '../../providers/cleanSlateMessageQueue.js';

export interface ICleanSlateMessageQueueHandlers {
	readonly onSendNow: (sessionId: string, id: string) => void;
	/** `openText` is the text of another message still open for editing, which is saved. */
	readonly onEdit: (sessionId: string, id: string, openText?: string) => void;
	/** `text` is undefined when the edit is cancelled. */
	readonly onFinishEdit: (sessionId: string, text?: string) => void;
	readonly onRemove: (sessionId: string, id: string) => void;
}

export function createCleanSlateMessageQueueHandlers(provider: CleanSlateChatSessionProvider): ICleanSlateMessageQueueHandlers {
	return {
		onSendNow: (sessionId, id) => void provider.sendQueuedMessageNow(sessionId, id),
		onEdit: (sessionId, id, openText) => provider.editQueuedMessage(sessionId, id, openText),
		onFinishEdit: (sessionId, text) => provider.finishQueuedMessageEdit(sessionId, text),
		onRemove: (sessionId, id) => provider.removeQueuedMessage(sessionId, id)
	};
}

/** The messages waiting above the input while the agent runs. */
export class CleanSlateMessageQueueView {
	private readonly element: HTMLElement;
	private state: ICleanSlateMessageQueueState | undefined;

	constructor(container: HTMLElement, private readonly handlers: ICleanSlateMessageQueueHandlers, private readonly focusInput: () => void) {
		this.element = dom.append(container, dom.$('.cleanSlate-message-queue'));
		this.element.setAttribute('role', 'list');
		this.element.setAttribute('aria-label', 'Queued messages');
		this.element.style.display = 'none';
	}

	update(state: ICleanSlateMessageQueueState): void {
		const previous = this.state;
		if (previous && this.isSame(previous, state)) {
			return;
		}
		this.state = state;
		if (previous?.editingId && previous.sessionId !== state.sessionId) {
			// A message left open for editing in another chat would hold up that chat's queue.
			this.handlers.onFinishEdit(previous.sessionId, this.element.querySelector('textarea')?.value);
		}
		const draft = previous?.sessionId === state.sessionId && previous.editingId === state.editingId
			? this.element.querySelector('textarea') : null;
		const hadFocus = !!draft && draft.ownerDocument.activeElement === draft;
		const selection = draft ? [draft.selectionStart, draft.selectionEnd] as const : undefined;
		dom.clearNode(this.element);
		this.element.style.display = state.messages.length > 0 ? '' : 'none';
		if (state.messages.length === 0) {
			return;
		}
		dom.append(this.element, dom.$('.cleanSlate-message-queue-title')).textContent = state.paused ? 'Queued (paused)' : 'Queued';
		for (const message of state.messages) {
			const row = dom.append(this.element, dom.$('.cleanSlate-message-queue-row'));
			row.setAttribute('role', 'listitem');
			if (message.id === state.editingId) {
				const editor = this.renderEditor(row, state.sessionId, draft?.value ?? message.text);
				if (!draft || hadFocus) {
					editor.focus();
					editor.setSelectionRange(selection?.[0] ?? editor.value.length, selection?.[1] ?? editor.value.length);
				}
			} else {
				this.renderMessage(row, state, message);
			}
		}
	}

	private renderMessage(row: HTMLElement, state: ICleanSlateMessageQueueState, message: ICleanSlateQueuedMessage): void {
		const text = dom.append(row, dom.$('span.cleanSlate-message-queue-text'));
		const label = message.text || message.present?.('').content || (message.images?.length === 1 ? '1 image' : `${message.images?.length ?? 0} images`);
		text.textContent = label;
		text.title = label;
		if (message.sending) {
			dom.append(row, dom.$('span.cleanSlate-message-queue-status')).textContent = 'Sending at the next step';
		} else if (state.canSendNow) {
			const send = this.renderButton(row, 'Send now', () => this.handlers.onSendNow(state.sessionId, message.id));
			send.textContent = 'Send now';
			send.classList.add('with-label');
		}
		this.renderButton(row, 'Edit queued message', () => this.handlers.onEdit(state.sessionId, message.id, this.element.querySelector('textarea')?.value), 'edit');
		this.renderButton(row, 'Remove queued message', () => {
			this.handlers.onRemove(state.sessionId, message.id);
			this.focusInput();
		}, 'close');
	}

	private renderEditor(row: HTMLElement, sessionId: string, value: string): HTMLTextAreaElement {
		const editor = dom.append(row, dom.$('textarea.cleanSlate-message-queue-editor')) as HTMLTextAreaElement;
		editor.value = value;
		editor.rows = Math.min(6, value.split('\n').length);
		editor.setAttribute('aria-label', 'Edit queued message');
		const finish = (text?: string): void => {
			this.handlers.onFinishEdit(sessionId, text);
			this.focusInput();
		};
		editor.onkeydown = event => {
			// Enter also confirms an IME composition.
			if (event.isComposing) {
				return;
			}
			if (event.key === 'Enter' && !event.shiftKey) {
				event.preventDefault();
				finish(editor.value);
			} else if (event.key === 'Escape') {
				event.preventDefault();
				event.stopPropagation();
				finish();
			}
		};
		this.renderButton(row, 'Save', () => finish(editor.value), 'check');
		this.renderButton(row, 'Cancel', () => finish(), 'close');
		return editor;
	}

	private renderButton(row: HTMLElement, label: string, onClick: () => void, icon?: string): HTMLButtonElement {
		const button = dom.append(row, dom.$('button.cleanSlate-message-queue-action')) as HTMLButtonElement;
		button.type = 'button';
		button.title = label;
		button.setAttribute('aria-label', label);
		if (icon) {
			dom.append(button, dom.$(`i.codicon.codicon-${icon}`));
		}
		button.onclick = onClick;
		return button;
	}

	private isSame(a: ICleanSlateMessageQueueState, b: ICleanSlateMessageQueueState): boolean {
		return a.sessionId === b.sessionId && a.paused === b.paused && a.editingId === b.editingId && a.canSendNow === b.canSendNow
			&& a.messages.length === b.messages.length && a.messages.every((message, index) => message === b.messages[index]);
	}
}
