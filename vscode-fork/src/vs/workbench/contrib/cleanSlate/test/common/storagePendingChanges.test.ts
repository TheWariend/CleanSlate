/*---------------------------------------------------------------------------------------------
 *  Copyright (c) CleanSlate. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { strictEqual } from 'assert';
import { Emitter } from '../../../../../base/common/event.js';
import { InMemoryStorageDatabase, IStorageItemsChangeEvent, Storage } from '../../../../../base/parts/storage/common/storage.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';

suite('Storage changes reported back by the database', () => {
	const store = ensureNoDisposablesAreLeakedInTestSuite();

	async function create() {
		const external = store.add(new Emitter<IStorageItemsChangeEvent>());
		const database = new class extends InMemoryStorageDatabase {
			override readonly onDidChangeItemsExternal = external.event;
		};
		const storage = store.add(new Storage(database));
		await storage.init();
		return { storage, database, report: (value: string | undefined) => external.fire(value === undefined ? { deleted: new Set(['key']) } : { changed: new Map([['key', value]]) }) };
	}

	test('do not undo a newer change that is still waiting to be written', async () => {
		const { storage, database, report } = await create();
		storage.set('key', 'first');
		await storage.flush(0);
		const second = storage.set('key', 'second');
		report('first');
		strictEqual(storage.get('key'), 'second');
		await second;
		strictEqual((await database.getItems()).get('key'), 'second');

		const removed = storage.delete('key');
		report('second');
		strictEqual(storage.get('key'), undefined);
		await removed;
		strictEqual((await database.getItems()).has('key'), false);
	});

	test('are taken over when nothing is waiting to be written', async () => {
		const { storage, report } = await create();
		report('from another window');
		strictEqual(storage.get('key'), 'from another window');
		report(undefined);
		strictEqual(storage.get('key'), undefined);
	});
});
