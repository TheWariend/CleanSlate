/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CleanSlateStreamPart } from './cleanSlateAgentTypes.js';

/** Joins the text of a run, keeping a paragraph break between messages from different model turns. */
export class CleanSlateVisibleText {
	private content = '';
	private turnEnded = false;

	/** Adds a stream part and returns exactly what was appended. */
	append(part: CleanSlateStreamPart): string {
		if (part.type === 'assistant_turn_start' || part.type === 'assistant_turn_complete') {
			this.turnEnded = true;
			return '';
		}
		if ((part.type !== 'chat_text' && part.type !== 'text') || !part.content) {
			return '';
		}
		const separator = this.turnEnded && this.content ? '\n\n' : '';
		this.turnEnded = false;
		this.content += separator + part.content;
		return separator + part.content;
	}

	toString(): string {
		return this.content;
	}
}
