/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See LICENSE.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CleanSlateToolContext } from './types.js';

export interface ICleanSlateMutationApprovalRequest {
	/** Tool asking for the approval, e.g. `apply_edit`. */
	readonly toolName: string;
	/** One line naming what would change, e.g. `Edit src/app.ts`. */
	readonly description: string;
	/** Files the mutation would touch, when known. */
	readonly paths?: readonly string[];
	readonly reason?: string;
}

export type CleanSlateMutationApprovalResult =
	| { readonly ok: true }
	| { readonly ok: false; readonly result: Record<string, unknown> };

/**
 * Asks a person to approve a file mutation before it is applied.
 *
 * Command execution already asks; without this, "ask for approvals" would
 * still let an agent rewrite files unattended. Hosts with no approval surface
 * leave `requestToolApproval` unset and keep their previous behaviour.
 */
export async function requestCleanSlateMutationApproval(
	context: CleanSlateToolContext,
	request: ICleanSlateMutationApprovalRequest
): Promise<CleanSlateMutationApprovalResult> {
	if (!context.requestToolApproval) {
		return { ok: true };
	}
	const approved = await context.requestToolApproval({
		toolName: request.toolName,
		description: request.description,
		paths: request.paths,
		reason: request.reason
	});
	if (approved && !context.signal?.aborted) {
		return { ok: true };
	}
	return {
		ok: false,
		result: {
			success: false,
			code: 'user_cancelled',
			status: 'cancelled',
			userCancelled: true,
			error: `${request.description} was not approved.`,
			message: 'The user did not approve this change. Do not retry it unless the user explicitly asks for it.'
		}
	};
}
