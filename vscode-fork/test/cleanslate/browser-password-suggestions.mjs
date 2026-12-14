// Exercise the production chooser with a fake Electron boundary. No GUI,
// personal browser profile, operating-system password store or network access.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const menus = [];
globalThis.__cleanSlatePasswordTestElectron = {
	Menu: { buildFromTemplate: template => ({ popup: options => { menus.push(template); options.callback?.(); } }) },
	dialog: {
		showMessageBox: async () => { throw new Error('Unexpected password dialog'); },
		showErrorBox: (_title, message) => { throw new Error(message); }
	},
	safeStorage: { isEncryptionAvailable: () => false }
};
try {
	const result = await build({
		entryPoints: [fileURLToPath(new URL('../../src/vs/platform/browserView/electron-main/browserViewSignIn.ts', import.meta.url))],
		bundle: true, write: false, platform: 'node', format: 'esm', logLevel: 'silent',
		plugins: [{ name: 'fixture-electron', setup(builder) {
			builder.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'fixture' }));
			builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export const { Menu, dialog, safeStorage } = globalThis.__cleanSlatePasswordTestElectron;' }));
		} }]
	});
	const { BrowserViewSignIn } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
	let entries = [{ origin: 'https://login.test', username: 'fixture-account', password: 'fixture-secret' }];
	const credentials = new BrowserViewSignIn('/unused-fixture-user-data');
	credentials.store = { matching: async () => entries };
	const contents = {
		isDestroyed: () => false,
		getURL: () => 'https://login.test/login',
		executeJavaScriptInIsolatedWorld: async () => true
	};
	await credentials.handleRequest(contents, undefined, 'fill');
	assert.equal(menus.length, 1, 'A matching saved account opens the chooser');
	assert.deepEqual(menus[0].map(item => item.label), ['Fill a saved account for login.test', 'fixture-account']);

	entries = [];
	await credentials.handleRequest(contents, undefined, 'fill');
	assert.equal(menus.length, 1, 'An empty account list leaves the automatic chooser closed');

	credentials.store.matching = async () => { throw new Error('Fixture vault locked'); };
	await credentials.handleRequest(contents, undefined, 'fill');
	assert.equal(menus.length, 2, 'A locked password store opens the chooser with guidance');
	assert.ok(menus.at(-1).some(item => item.label === 'Unlock your system password store to use saved passwords'));
	assert.ok(!JSON.stringify(menus).includes('fixture-secret'), 'The chooser keeps passwords out of menu labels');
	console.log('Passed: saved-account suggestions, empty-site behavior and locked-store feedback.');
} finally {
	delete globalThis.__cleanSlatePasswordTestElectron;
}
