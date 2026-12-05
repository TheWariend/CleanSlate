import assert from 'node:assert/strict';
import { chmod, mkdtemp, rm, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NativeBrowserRuntime } from '../../out/vs/platform/browserView/electron-main/nativeBrowserRuntime.js';

// A bundled/development executable must not silently change Browser into a
// separate application window. No native process should start in these cases.
const directory = await mkdtemp(join(tmpdir(), 'cleanslate-browser-routing-'));
const executable = join(directory, 'unexpected-browser');
await writeFile(executable, '#!/bin/sh\nexit 93\n', { mode: 0o700 });
const originalEngine = process.env.CLEANSLATE_BROWSER_ENGINE;
const originalExecutable = process.env.CLEANSLATE_CEF_EXECUTABLE;
try {
  process.env.CLEANSLATE_CEF_EXECUTABLE = executable;
  for (const engine of [undefined, 'electron', 'invalid']) {
    if (engine === undefined) { delete process.env.CLEANSLATE_BROWSER_ENGINE; }
    else { process.env.CLEANSLATE_BROWSER_ENGINE = engine; }
    const runtime = new NativeBrowserRuntime(directory, directory);
    try {
      assert.equal(await runtime.available(), false);
      await assert.rejects(runtime.open(), /disabled or not bundled/);
      assert.deepEqual(runtime.getTabs(), []);
    } finally { runtime.dispose(); }
  }
  assert.deepEqual(await readdir(directory), ['unexpected-browser']);
  if (process.platform === 'darwin' && process.arch === 'arm64') {
    process.env.CLEANSLATE_BROWSER_ENGINE = 'cef';
    const runtime = new NativeBrowserRuntime(directory, directory);
    try {
      assert.equal(await runtime.available(), true, 'the native experiment requires an explicit opt-in');
      await writeFile(executable, [
        "#!/usr/bin/env node",
        "const { createInterface } = require('node:readline');",
        "const send = value => process.stdout.write(JSON.stringify(value) + '\\n');",
        "let nextTabId = 1;",
        "send({ event: 'ready' });",
        "createInterface({ input: process.stdin }).on('line', line => {",
        "  const { id, method, params } = JSON.parse(line);",
        "  if (method === 'quit') { send({ id, result: true }); process.exit(0); return; }",
        "  if (method !== 'open') { send({ id, error: 'Unexpected request' }); return; }",
        "  send({ event: 'created', tab: { id: nextTabId++, url: 'https://other.example.test/', private: false } });",
        "  const tab = { id: nextTabId++, url: params.url, private: !!params.privateSession && !params.url.endsWith('/mismatched') };",
        "  send({ event: 'created', tab });",
        "  send({ id, result: tab.id });",
        "});",
      ].join('\n'));
      await chmod(executable, 0o600);
      await assert.rejects(runtime.open(), { code: 'EACCES' });
      await chmod(executable, 0o700);

      const tab = await runtime.open('https://requested.example.test/', 'private-fixture', { privateSession: 'fixture' });
      assert.equal(tab.url, 'https://requested.example.test/');
      assert.equal(tab.private, true, 'an unrelated created window cannot satisfy the requested private open');
      assert.equal(runtime.resolveId('private-fixture'), tab.id);
      assert.equal(runtime.getTabs().length, 2);
      await assert.rejects(
        runtime.open('https://requested.example.test/mismatched', 'invalid-fixture', { privateSession: 'fixture' }),
        /unexpected browsing context/
      );
      assert.equal(runtime.get('invalid-fixture'), undefined);
      console.log('Browser routing: failed launches can retry and open replies bind only to their matching tab and browsing context.');
    } finally { runtime.dispose(); }
  }
  console.log('Browser routing: a native executable cannot activate the separate-window experiment without explicit opt-in.');
} finally {
  if (originalEngine === undefined) { delete process.env.CLEANSLATE_BROWSER_ENGINE; }
  else { process.env.CLEANSLATE_BROWSER_ENGINE = originalEngine; }
  if (originalExecutable === undefined) { delete process.env.CLEANSLATE_CEF_EXECUTABLE; }
  else { process.env.CLEANSLATE_CEF_EXECUTABLE = originalExecutable; }
  await rm(directory, { recursive: true, force: true });
}
