/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export type LocalMemoryState = 'off' | 'installing' | 'starting' | 'on' | 'error';

/** Saving a copy of learned skills to the person's thewariend.com account. Off until they ask. */
export interface ILocalMemoryOnline {
	/** `waiting`: the person still has to say yes in their browser. */
	readonly state: 'off' | 'waiting' | 'on';
	readonly account?: string;
	/** While waiting: the browser shows this code too. */
	readonly code?: string;
	/** While waiting, when no browser could be opened. */
	readonly link?: string;
	/** Why turning it on failed, or why the last upload did. */
	readonly error?: string;
}

export interface ILocalMemoryStatus {
	/** The engine is on this computer. Memory can only be turned on after that. */
	readonly installed: boolean;
	readonly enabled: boolean;
	readonly state: LocalMemoryState;
	/** What is happening while installing or starting. */
	readonly step?: string;
	readonly error?: string;
	/** Everything memory keeps on this computer, including the downloaded engine. */
	readonly bytes: number;
	readonly online: ILocalMemoryOnline;
}

/** One serializable request, so a host can forward it over IPC. */
export interface ILocalMemoryRequest {
	readonly action: 'status' | 'install' | 'uninstall' | 'enable' | 'disable' | 'dashboard' | 'deleteAll'
	/** Save learned skills online, stop, or stop and delete the online copy. */
	| 'onlineOn' | 'onlineOff' | 'onlineDelete';
}

export interface ILocalMemoryResponse {
	readonly status: ILocalMemoryStatus;
	/** For `dashboard`: a link that signs the person in once. */
	readonly dashboard?: string;
}
