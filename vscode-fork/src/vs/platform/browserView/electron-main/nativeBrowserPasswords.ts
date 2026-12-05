/*---------------------------------------------------------------------------------------------
 *  Copyright (c) CleanSlate. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import type { IBrowserPassword } from '../node/browserPasswords.js';

/** Executed only in the native engine's trusted password-manager WebUI. */
export async function importNativeBrowserPasswords(entries: readonly IBrowserPassword[]): Promise<{ imported: number; skipped: number }> {
	type Domain = { signonRealm?: string; url?: string };
	type SavedEntry = { username: string; affiliatedDomains?: Domain[]; urls?: Domain; isPasskey?: boolean; federationText?: string };
	const api = (globalThis as unknown as { chrome?: { passwordsPrivate?: {
		getSavedPasswordList(): Promise<SavedEntry[]>;
		addPassword(options: { url: string; username: string; password: string; note: string; useAccountStore: boolean }): Promise<void>;
	} } }).chrome?.passwordsPrivate;
	if (!api) { throw new Error('The native password manager is unavailable.'); }
	const savedKeys = async () => {
		const keys = new Set<string>();
		for (const entry of await api.getSavedPasswordList()) {
			if (entry.isPasskey || entry.federationText) { continue; }
			for (const domain of entry.affiliatedDomains ?? (entry.urls ? [entry.urls] : [])) {
				try { keys.add(JSON.stringify([new URL(domain.signonRealm ?? domain.url ?? '').origin, entry.username])); }
				catch { /* Non-website credentials are not migration targets. */ }
			}
		}
		return keys;
	};
	const existing = await savedKeys();
	const added = new Set<string>();
	let imported = 0;
	let skipped = 0;
	for (const entry of entries) {
		const key = JSON.stringify([entry.origin, entry.username]);
		if (existing.has(key)) { skipped++; continue; }
		try {
			await api.addPassword({ url: entry.origin, username: entry.username, password: entry.password, note: '', useAccountStore: false });
			existing.add(key);
			added.add(key);
			imported++;
		} catch { skipped++; }
	}
	// The add callback acknowledges the request before Chrome publishes its
	// updated store. Wait for the saved list before reporting success or allowing
	// another migration to deduplicate against that list.
	if (added.size) {
		const deadline = Date.now() + 10_000;
		for (;;) {
			const saved = await savedKeys();
			if ([...added].every(key => saved.has(key))) { break; }
			if (Date.now() >= deadline) { throw new Error('The native password manager did not confirm the imported accounts.'); }
			await new Promise(resolve => setTimeout(resolve, 50));
		}
	}
	return { imported, skipped };
}
