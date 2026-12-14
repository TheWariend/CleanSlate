/*---------------------------------------------------------------------------------------------
 *  Copyright (c) CleanSlate. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/** Keep the actual Chromium/OS versions, without Electron's application tokens. */
export function browserViewUserAgent(userAgent: string): string {
	return userAgent.replace(/\s+(?:Electron|CleanSlate|Code-OSS|cleanslate|cleanslate-browser)[^\s/]*\/[^\s]+/gi, '').trim();
}
