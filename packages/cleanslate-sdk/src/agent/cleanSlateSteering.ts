/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import type { IChatMessage, ICleanSlateSteeringMessage } from '../protocol/cleanSlateAI.js';

/**
 * Messages waiting for the running agent's next step.
 *
 * A message leaves the inbox only when the loop reads it, and the loop reports that with a
 * `user_message` stream part. A host keeps its own copy until it sees that part, so a message
 * the run never reached can still be sent as the next turn.
 */
export class CleanSlateSteeringInbox {
	private messages: ICleanSlateSteeringMessage[] = [];

	add(message: ICleanSlateSteeringMessage): void {
		if (!message.text.trim() && !message.images?.length) {
			return;
		}
		// An edited message comes back with the same id, so the latest text wins.
		const index = this.messages.findIndex(existing => existing.id === message.id);
		if (index === -1) {
			this.messages.push(message);
		} else {
			this.messages[index] = message;
		}
	}

	/** Returns false when the agent has already read the message. */
	remove(id: string): boolean {
		const before = this.messages.length;
		this.messages = this.messages.filter(message => message.id !== id);
		return this.messages.length < before;
	}

	take(): readonly ICleanSlateSteeringMessage[] {
		const taken = this.messages;
		this.messages = [];
		return taken;
	}

	clear(): void {
		this.messages = [];
	}
}

const STEERING_PREAMBLE = 'The user sent this message while you were working. Take it into account from here on, and keep working on the current task unless it says otherwise.';

export function isSteeringChatText(text: string): boolean {
	return text.startsWith(STEERING_PREAMBLE);
}

export function buildSteeringChatMessage(message: ICleanSlateSteeringMessage): IChatMessage {
	const text = [STEERING_PREAMBLE, '', message.text].join('\n');
	return {
		role: 'user',
		content: message.images?.length
			? [{ type: 'text', text }, ...message.images.map(url => ({ type: 'image_url' as const, image_url: { url } }))]
			: text
	};
}
