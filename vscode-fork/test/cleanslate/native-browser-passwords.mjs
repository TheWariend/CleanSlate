// Native engine integration on synthetic data only. The wrapper enables the
// mock keychain for this disposable test profile, never for the application.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NativeBrowserRuntime } from '../../out/vs/platform/browserView/electron-main/nativeBrowserRuntime.js';
import { CleanSlatePlaywrightBrowserService } from '../../out/vs/workbench/services/cleanSlate/node/core/cleanSlatePlaywrightBrowserService.js';
import { NullLogService } from '../../out/vs/platform/log/common/log.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const native = join(root, 'browser/.cache/build/CleanSlate Browser.app/Contents/MacOS/CleanSlate Browser');
const directory = await mkdtemp(join(tmpdir(), 'cleanslate-native-passwords-'));
const wrapper = join(directory, 'test-engine');
const originalEngine = process.env.CLEANSLATE_BROWSER_ENGINE;
const originalExecutable = process.env.CLEANSLATE_CEF_EXECUTABLE;
const shellQuote = value => `'${value.replaceAll("'", "'\\''")}'`;
await writeFile(wrapper, `#!/bin/sh\nexec ${shellQuote(native)} --use-mock-keychain "$@"\n`, { mode: 0o700 });
process.env.CLEANSLATE_BROWSER_ENGINE = 'cef';
process.env.CLEANSLATE_CEF_EXECUTABLE = wrapper;
const runtime = new NativeBrowserRuntime(directory, join(root, 'vscode-fork'));
const automation = new CleanSlatePlaywrightBrowserService(directory, new NullLogService());
let pid;
const changes = [];
runtime.onDidChange(event => {
  changes.push(event);
});
async function until(check, label) {
  const end = Date.now() + 12000;
  while (Date.now() < end) {
    if (await check()) { return; }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out: ${label}`);
}
const entries = [
  { origin: 'https://native-login.cleanslate.test', username: 'native-test@example.test', password: 'Synthetic-native-secret-42!' },
  { origin: 'https://second.cleanslate.test', username: 'second-test', password: 'Synthetic-second-secret-43!' }
];
try {
  await assert.rejects(runtime.importSavedPasswords([{ ...entries[0], origin: 'https://native-login.cleanslate.test/path' }]), /unsupported/);
  const first = await runtime.importSavedPasswords(entries);
  pid = JSON.parse(await readFile(join(directory, 'Native Browser/automation.json'), 'utf8')).pid;
  assert.deepEqual(first, { imported: 2, skipped: 0 });
  assert.equal(runtime.getTabs().length, 1, 'one hidden manager serves the profile lifetime');
  assert.equal(changes.some(event => event.tab.windowVisible), false, 'migration must never show an extra window');
  assert.equal((await stat(join(directory, 'Native Browser/automation.json'))).mode & 0o777, 0o600);
  assert.equal((await stat(join(directory, 'Native Browser'))).mode & 0o777, 0o700);
  const second = await runtime.importSavedPasswords(entries);
  assert.deepEqual(second, { imported: 0, skipped: 2 }, 'reimport preserves existing native logins');
  assert.equal(runtime.getTabs().length, 1, 'repeat import reuses the hidden manager');
  assert.equal(changes.some(event => event.tab.windowVisible), false);
  await assert.rejects(runtime.page(runtime.getTabs()[0].id), /unavailable for website automation/);

  const tab = await runtime.open('about:blank', 'native-autofill-test');
  const page = await runtime.page('native-autofill-test');
  await page.route('https://native-login.cleanslate.test/**', route => route.fulfill({ contentType: 'text/html',
    body: '<form><input name="username" autocomplete="username"><input name="password" type="password" autocomplete="current-password"><button>Sign in</button></form>' }));
  await page.goto('https://native-login.cleanslate.test/');
  await runtime.command(tab.id, 'activate');
  await page.locator('[name=username]').click();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('[name=password]').value.length > 0, undefined, { timeout: 5000 });
  assert.equal(await page.locator('[name=username]').inputValue(), entries[0].username);
  assert.equal(await page.locator('[name=password]').inputValue(), entries[0].password);
  const firstAgentPage = await automation.pageForView('native-autofill-test');
  const next = await runtime.open('about:blank', 'native-second-tab');
  const secondAgentPage = await automation.pageForView('native-second-tab');
  assert.equal(await secondAgentPage.evaluate('globalThis.__cleanSlateBrowserViewId'), next.id);
  assert.equal(await firstAgentPage.evaluate('location.origin'), entries[0].origin, 'opening a tab preserves existing agent work');
  assert.equal(await page.locator('[name=password]').inputValue(), entries[0].password, 'independent CDP clients preserve the native page');
  await runtime.command(next.id, 'close');
  await until(() => !runtime.has(next.id), 'second native tab closes');
  await until(() => secondAgentPage.isClosed(), 'closed tab releases agent connection');
  automation.dispose();
  assert.equal(await page.evaluate('location.origin'), entries[0].origin, 'agent disconnect must not close the browser');
  console.log('Native migration: hidden import, duplicate protection, private endpoint permissions, cleanup, Chromium autofill and independent agent tabs passed.');
} finally {
  pid ??= await readFile(join(directory, 'Native Browser/automation.json'), 'utf8').then(value => JSON.parse(value).pid).catch(() => undefined);
  automation.dispose();
  runtime.dispose();
  if (pid) {
    await until(() => {
      try { process.kill(pid, 0); return false; }
      catch { return true; }
    }, 'native process exits');
  }
  if (originalEngine === undefined) { delete process.env.CLEANSLATE_BROWSER_ENGINE; }
  else { process.env.CLEANSLATE_BROWSER_ENGINE = originalEngine; }
  if (originalExecutable === undefined) { delete process.env.CLEANSLATE_CEF_EXECUTABLE; }
  else { process.env.CLEANSLATE_CEF_EXECUTABLE = originalExecutable; }
  await rm(directory, { recursive: true, force: true });
}
