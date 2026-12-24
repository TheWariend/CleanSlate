/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'crypto';

/** A message typed while the agent was running, waiting for its turn. */
export interface ICliQueuedMessage {
	readonly id: string;
	readonly text: string;
	/** Handed to the running agent, which has not read it yet. */
	readonly sending?: boolean;
}

export const QUEUE_VISIBLE_MESSAGES = 4;

export function queuedMessage(text: string): ICliQueuedMessage {
	return { id: crypto.randomUUID(), text };
}

/** Reads the queue from a saved session. Whatever was being sent then was never read. */
export function restoreQueue(value: unknown): ICliQueuedMessage[] {
	return Array.isArray(value)
		? value.filter(item => typeof item?.id === 'string' && typeof item?.text === 'string' && item.text.trim())
			.map(item => ({ id: item.id, text: item.text }))
		: [];
}

/** Puts a message right behind the ones already handed to the agent. */
export function markSending(queue: readonly ICliQueuedMessage[], id: string): ICliQueuedMessage[] {
	const message = queue.find(item => item.id === id);
	if (!message || message.sending) {
		return [...queue];
	}
	const others = queue.filter(item => item.id !== id);
	return [...others.filter(item => item.sending), { ...message, sending: true }, ...others.filter(item => !item.sending)];
}

/** Replaces the text in place. Empty text removes the message. */
export function editQueuedText(queue: readonly ICliQueuedMessage[], id: string, text: string): ICliQueuedMessage[] {
	return text.trim()
		? queue.map(item => item.id === id ? { ...item, text: text.trim() } : item)
		: queue.filter(item => item.id !== id);
}

/** The rows of the queue that fit, keeping the selected message in view. */
export function visibleQueue(queue: readonly ICliQueuedMessage[], selected: number | undefined): { start: number; messages: readonly ICliQueuedMessage[] } {
	const start = Math.max(0, Math.min((selected ?? 0) - QUEUE_VISIBLE_MESSAGES + 1, queue.length - QUEUE_VISIBLE_MESSAGES));
	return { start, messages: queue.slice(start, start + QUEUE_VISIBLE_MESSAGES) };
}

/** Rows the queue takes above the prompt, including its title. */
export function queueRowCount(queue: readonly ICliQueuedMessage[]): number {
	return queue.length === 0 ? 0 : 1 + Math.min(QUEUE_VISIBLE_MESSAGES, queue.length);
}
