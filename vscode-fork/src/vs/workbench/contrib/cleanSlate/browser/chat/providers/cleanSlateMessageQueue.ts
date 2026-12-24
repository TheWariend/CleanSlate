/*---------------------------------------------------------------------------------------------
 *  Copyright (c) CleanSlate. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { generateUuid } from '../../../../../../base/common/uuid.js';

/** The parts of a message as the user composed it. Only `text` can be edited in the queue. */
export interface ICleanSlateQueuedMessageContent {
	readonly text: string;
	/** Attached selections and annotations, already formatted for the model. */
	readonly context?: string;
	readonly images?: readonly string[];
	/** Builds what the transcript shows for the current text. */
	readonly present?: (text: string) => { readonly content: string; readonly renderPayload?: string };
}

export interface ICleanSlateQueuedMessage extends ICleanSlateQueuedMessageContent {
	readonly id: string;
	/** Handed to the running agent, which has not read it yet. */
	readonly sending: boolean;
}

export interface ICleanSlateMessageQueueState {
	readonly sessionId: string;
	readonly messages: readonly ICleanSlateQueuedMessage[];
	/** The last run was stopped, failed or needs an answer, so nothing is sent on its own. */
	readonly paused: boolean;
	readonly editingId?: string;
	/** Whether "Send now" can reach the agent at this moment. */
	readonly canSendNow: boolean;
}

interface ISessionQueue {
	/** Replaced on every change, so a view can compare it with what it drew. */
	messages: readonly ICleanSlateQueuedMessage[];
	paused: boolean;
	editingId?: string;
}

/** Messages waiting for a run to finish, kept per chat so switching chats never moves them. */
export class CleanSlateMessageQueue {
	private readonly queues = new Map<string, ISessionQueue>();

	add(sessionId: string, content: ICleanSlateQueuedMessageContent): ICleanSlateQueuedMessage {
		const message = { ...content, id: generateUuid(), sending: false };
		const queue = this.ensure(sessionId);
		queue.messages = [...queue.messages, message];
		return message;
	}

	getMessages(sessionId: string): readonly ICleanSlateQueuedMessage[] {
		return this.queues.get(sessionId)?.messages ?? [];
	}

	find(sessionId: string, id: string): ICleanSlateQueuedMessage | undefined {
		return this.getMessages(sessionId).find(message => message.id === id);
	}

	getEditingId(sessionId: string): string | undefined {
		return this.queues.get(sessionId)?.editingId;
	}

	setEditing(sessionId: string, id: string | undefined): void {
		const queue = this.queues.get(sessionId);
		if (queue) {
			queue.editingId = id;
		}
	}

	setText(sessionId: string, id: string, text: string): void {
		this.replace(sessionId, id, message => ({ ...message, text }));
	}

	/** Moves the message ahead of the ones still waiting, after any sent before it. */
	markSending(sessionId: string, id: string): void {
		const queue = this.queues.get(sessionId);
		const message = this.find(sessionId, id);
		if (!queue || !message || message.sending) {
			return;
		}
		const others = queue.messages.filter(other => other.id !== id);
		queue.messages = [...others.filter(other => other.sending), { ...message, sending: true }, ...others.filter(other => !other.sending)];
	}

	markWaiting(sessionId: string, id: string): void {
		this.replace(sessionId, id, message => ({ ...message, sending: false }));
	}

	/** Puts back a message that could not be delivered, and pauses so it is not retried in a loop. */
	restore(sessionId: string, message: ICleanSlateQueuedMessage): void {
		const queue = this.ensure(sessionId);
		queue.messages = [{ ...message, sending: false }, ...queue.messages];
		queue.paused = true;
	}

	remove(sessionId: string, id: string): ICleanSlateQueuedMessage | undefined {
		const queue = this.queues.get(sessionId);
		const message = this.find(sessionId, id);
		if (!queue || !message) {
			return undefined;
		}
		queue.messages = queue.messages.filter(other => other.id !== id);
		if (queue.editingId === id) {
			queue.editingId = undefined;
		}
		return message;
	}

	/** The next message to send, or undefined while the user is still editing it. */
	peek(sessionId: string): ICleanSlateQueuedMessage | undefined {
		const next = this.getMessages(sessionId)[0];
		return next && next.id !== this.getEditingId(sessionId) ? next : undefined;
	}

	isPaused(sessionId: string): boolean {
		return this.queues.get(sessionId)?.paused === true;
	}

	setPaused(sessionId: string, paused: boolean): void {
		const queue = this.queues.get(sessionId);
		if (queue) {
			queue.paused = paused;
		}
	}

	clear(sessionId: string): void {
		this.queues.delete(sessionId);
	}

	private replace(sessionId: string, id: string, update: (message: ICleanSlateQueuedMessage) => ICleanSlateQueuedMessage): void {
		const queue = this.queues.get(sessionId);
		if (queue) {
			queue.messages = queue.messages.map(message => message.id === id ? update(message) : message);
		}
	}

	private ensure(sessionId: string): ISessionQueue {
		let queue = this.queues.get(sessionId);
		if (!queue) {
			queue = { messages: [], paused: false };
			this.queues.set(sessionId, queue);
		}
		return queue;
	}
}

export function composeCleanSlateQueuedText(message: ICleanSlateQueuedMessageContent): string {
	return [message.text, message.context ?? ''].filter(part => part.trim()).join('\n\n');
}
