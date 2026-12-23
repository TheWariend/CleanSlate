/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * Asks the model to tell the user, in its own words, what it is doing between tool calls.
 *
 * An update must travel with a tool call: the loop treats a text-only response as the final answer.
 */
export const PROGRESS_UPDATE_INSTRUCTIONS = `<progress_updates>
- Before the first tool call, say in one short sentence what you are about to do. Then, every few tool calls, give the user a one-line update: what you found or changed, and what you are doing next.
- Write each update in your own words for this task. Do not use stock phrases, repeat an earlier update, or list the tool calls; the host already shows them.
- Put an update in the same response as the next tool call. A response without a tool call ends the turn.
- Updates are for the user, not a place to think out loud. Skip them when a single quick step answers the request.
</progress_updates>`;

/** Overrides the instructions above for runs nobody watches, such as child agents. */
export const PROGRESS_UPDATES_OFF_INSTRUCTION = 'Nobody is watching this run live. Skip the progress updates and write text only for the final answer or a real blocker.';

/** Tool-calling turns in a row without any visible text before the model is reminded. */
export const SILENT_TOOL_TURN_LIMIT = 5;

export const PROGRESS_UPDATE_REMINDER = '<system-reminder>The user has not heard from you in a while. Say in one short sentence what you are doing, together with your next tool call, then continue. If the work is complete, give the final answer instead.</system-reminder>';
