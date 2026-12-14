import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { chromium } from '../../vscode-fork/node_modules/playwright-core/index.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const executable = process.env.CLEANSLATE_CEF_EXECUTABLE || join(root, '.cache/build/CleanSlate Browser.app/Contents/MacOS/CleanSlate Browser');
const profile = await mkdtemp(join(tmpdir(), 'cleanslate-cef-test-'));
const port = await new Promise((resolve, reject) => {
  const server = createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const address = server.address();
    server.close(() => resolve(address.port));
  });
});
const child = spawn(executable, ['--cleanslate-ipc', `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`,
  '--remote-debugging-address=127.0.0.1', '--use-mock-keychain', `--log-file=${join(profile, 'cef.log')}`], { stdio: ['pipe', 'pipe', 'pipe'] });
let errors = '';
child.stderr.on('data', chunk => { errors = (errors + chunk).slice(-10000); });
const events = [];
const pending = new Map();
let requestId = 0;
createInterface({ input: child.stdout }).on('line', line => {
  try {
    const event = JSON.parse(line);
    if (event.id && pending.has(event.id)) {
      const request = pending.get(event.id);
      pending.delete(event.id);
      event.error ? request.reject(new Error(event.error)) : request.resolve(event.result);
    } else { events.push(event); }
  } catch { /* Chromium may write a diagnostic line. */ }
});
async function until(test, label) {
  const end = Date.now() + 20000;
  while (Date.now() < end) {
    if (await test()) { return; }
    if (child.exitCode !== null) { throw new Error(`Native browser exited (${child.exitCode}): ${errors}`); }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out: ${label}\n${errors}`);
}
async function request(method, params = {}) {
  const id = ++requestId;
  return Promise.race([
    new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
    }),
    new Promise((_, reject) => setTimeout(() => reject(new Error(`IPC timed out: ${method}`)), 10000).unref())
  ]);
}
let browser;
try {
  await until(() => events.some(event => event.event === 'ready'), 'CEF ready');
  const browserId = await request('open', { url: 'https://example.com' });
  assert.ok(Number.isSafeInteger(browserId) && browserId > 0);
  await until(async () => {
    try { return (await fetch(`http://127.0.0.1:${port}/json/version`)).ok; }
    catch { return false; }
  }, 'native CDP');
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const context = browser.contexts()[0];
  let page;
  await until(() => { page = context.pages().find(page => page.url().startsWith('https://example.com')); return !!page; }, 'native browser page');
  await page.waitForLoadState('domcontentloaded');
  const identity = await page.evaluate(() => ({ ua: navigator.userAgent, webdriver: navigator.webdriver }));
  assert.match(identity.ua, /Chrome\/156\./);
  assert.doesNotMatch(identity.ua, /Electron|HeadlessChrome/);
  assert.equal(identity.webdriver, false);
  assert.deepEqual((await request('tabs')).map(tab => tab.id), [browserId]);
  const marker = await page.evaluate(() => Object.getOwnPropertyDescriptor(globalThis, '__cleanSlateBrowserViewId'));
  assert.equal(marker.value, `cef:${browserId}`);
  assert.equal(marker.writable, false);
  assert.equal(marker.configurable, false);
  await assert.rejects(request('open', { url: 'javascript:alert(1)' }), /Unsupported/);
  await page.goto('chrome://password-manager/passwords');
  await page.waitForFunction(() => !!globalThis.chrome?.passwordsPrivate);
  await page.evaluate(async () => {
    await chrome.passwordsPrivate.addPassword({ url: 'https://cleanslate-browser.test', username: 'browser-test@example.test',
      password: 'Synthetic-test-password-42!', note: '', useAccountStore: false });
  });
  await page.waitForFunction(async () => (await chrome.passwordsPrivate.getSavedPasswordList()).some(entry => entry.username === 'browser-test@example.test'), undefined, { timeout: 5000 });
  await page.route('https://cleanslate-browser.test/**', route => route.fulfill({
    contentType: 'text/html', body: '<form action="/signed-in" method="post"><input name="username" autocomplete="username"><input name="password" type="password" autocomplete="current-password"><button>Sign in</button></form>'
  }));
  await page.goto('https://cleanslate-browser.test/login');
  await page.locator('[name=username]').click();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('[name=password]').value.length > 0, undefined, { timeout: 5000 });
  assert.equal(await page.locator('[name=username]').inputValue(), 'browser-test@example.test');
  assert.equal(await page.locator('[name=password]').inputValue(), 'Synthetic-test-password-42!');
  console.log('Experimental CEF runtime: browser identity, protected page identity, IPC validation, native password store and form autofill passed.');
} finally {
  if (browser) { await browser.close().catch(() => {}); }
  if (child.exitCode === null) { await request('quit').catch(() => {}); }
  await new Promise(resolve => {
    if (child.exitCode !== null) { resolve(); return; }
    child.once('exit', resolve);
    setTimeout(() => { child.kill('SIGTERM'); resolve(); }, 5000).unref();
  });
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}
