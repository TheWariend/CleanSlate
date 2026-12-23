/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export type LocalMemoryState = 'off' | 'installing' | 'starting' | 'on' | 'error';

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
}

/** One serializable request, so a host can forward it over IPC. */
export interface ILocalMemoryRequest {
	readonly action: 'status' | 'install' | 'uninstall' | 'enable' | 'disable' | 'dashboard' | 'deleteAll';
}

export interface ILocalMemoryResponse {
	readonly status: ILocalMemoryStatus;
	/** For `dashboard`: a link that signs the person in once. */
	readonly dashboard?: string;
}
