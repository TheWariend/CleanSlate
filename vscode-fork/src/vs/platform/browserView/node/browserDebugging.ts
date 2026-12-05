/*---------------------------------------------------------------------------------------------
 *  Copyright (c) CleanSlate. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { createServer } from 'net';

/** Choose a concrete loopback port: Chromium's port=0 switch marks all pages as WebDriver. */
export function resolveBrowserDebugPort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const probe = createServer();
		probe.once('error', reject);
		probe.listen(0, '127.0.0.1', () => {
			const address = probe.address();
			probe.close(error => {
				if (error) { reject(error); }
				else if (address && typeof address !== 'string') { resolve(address.port); }
				else { reject(new Error('Could not allocate the browser debugging port.')); }
			});
		});
	});
}
