// Real Chromium pages, native private IPC, and synthetic Chrome and CSV fixtures.
import { app, BrowserWindow, dialog, Menu, session } from 'electron';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import { BrowserView } from '../../out/vs/platform/browserView/electron-main/browserView.js';
import { BrowserViewSignIn } from '../../out/vs/platform/browserView/electron-main/browserViewSignIn.js';
import { BrowserPasswordStore } from '../../out/vs/platform/browserView/node/browserPasswords.js';
import { readChromePasswords } from '../../out/vs/platform/browserView/node/browserPasswordImport.js';
import { discoverBrowserImportSources, importBrowserData } from '../../out/vs/platform/native/node/browserImport.js';
import { NativeHostMainService } from '../../out/vs/platform/native/electron-main/nativeHostMainService.js';
import { BrowserViewStorageScope } from '../../out/vs/platform/browserView/common/browserView.js';

globalThis._VSCODE_FILE_ROOT = new URL('../../out/', import.meta.url).href;
const originalDialog = dialog.showMessageBox;
const originalMenu = Menu.buildFromTemplate;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, label) { const deadline = Date.now() + 8000; while (Date.now() < deadline) { if (await check()) return; await delay(30); } throw new Error(label); }
const key = randomBytes(32);
const encryption = {
 isAvailable: () => true,
 encrypt(text) { const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv); const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]); return Buffer.concat([iv, cipher.getAuthTag(), data]); },
 decrypt(data) { const cipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12)); cipher.setAuthTag(data.subarray(12, 28)); return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8'); }
};

app.on('window-all-closed', () => {});

async function main() {
 const root = await mkdtemp(join(tmpdir(), 'cleanslate-password-native-'));
 app.setPath('userData', root);
 const deadline = setTimeout(() => { console.error('Browser password regression timed out'); app.exit(1); }, 60000);
 let window, view;
 const observed=[];
 let exitCode = 0;
 try {
  await app.whenReady();
  const browserSession = session.fromPartition('persist:password-native-test');
  await browserSession.protocol.handle('https', request => new Response(request.url.includes('/email-only')
   ? '<!doctype html><title>Email first</title><form action="/password"><input type="email" name="username" autocomplete="username webauthn" autofocus><button>Next</button></form>'
   : '<!doctype html><title>Login</title><form action="/done"><input name="username" autocomplete="username"><input name="password" type="password" autocomplete="current-password"><button>Sign in</button></form>', {headers: {'content-type':'text/html'}}));
  window = new BrowserWindow({width:900,height:650,show:true});
  await window.loadURL('data:text/html,<title>Password test host</title>');
  view = new BrowserView('password-native', browserSession, BrowserViewStorageScope.Global, () => { throw new Error('Unexpected child view'); }, undefined, {getWindowById: () => ({win:window})}, {});
  view.layout({windowId:window.id,x:0,y:0,width:900,height:650,zoomFactor:1});
  view.webContents.on('ipc-message',(event,channel,kind)=>{if(channel==='vscode:browser-password')observed.push({kind,main:event.senderFrame===view.webContents.mainFrame,visible:view.getState().visible,gestureAge:Date.now()-view._lastUserGestureTimestamp});});
  const store = new BrowserPasswordStore(join(root,'test-vault','passwords.enc'), encryption);
  const credentials = new BrowserViewSignIn(root);
  credentials.store = store;
  const errors = [], requests = [];
  view.onDidRequestPassword(request => { requests.push(request); credentials.handleRequest(view.webContents, window, request.kind, request.login).catch(error=>errors.push(error.message)); });
  const prompts = [];
  dialog.showMessageBox = async (...args) => { const options=args.at(-1); prompts.push(options.message); return {response:1,checkboxChecked:false}; };
  const focusView = async () => {
   app.focus({steal:true}); window.show(); window.focus(); await view.focus();
   await until(()=>window.isFocused()&&view.webContents.isFocused(),'Test browser window did not receive native focus');
   // The renderer must exist before attaching CDP. Match Playwright's headful
   // setup so synthetic page input survives an unrelated app taking OS focus.
   if (!view.webContents.debugger.isAttached()) { view.webContents.debugger.attach('1.3'); }
   await view.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
   await view.webContents.executeJavaScript('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  };
  await view.loadURL('https://login.cleanslate.test/');
  await focusView();
  await view.webContents.executeJavaScript('document.querySelector("[name=username]").value="alice";document.querySelector("[name=password]").value="fixture-password"');
  const click = async selector => {
   const rect=await view.webContents.executeJavaScript(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
   // Keep the production gesture bookkeeping, then send real trusted Chromium
   // pointer events through CDP. Electron sendInputEvent otherwise drops clicks
   // when the user's foreground app takes macOS focus during this regression.
   await view.dispatchMouseEvent({type:'mouseMove',...rect});
   await view.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,...rect});
   await view.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',buttons:0,clickCount:1,...rect});
  };
  await click('button');
  await until(async()=> (await store.matching('https://login.cleanslate.test'))[0]?.password==='fixture-password', 'Native form submission did not save its captured password');
  assert.ok(prompts.includes('Save this password in CleanSlate?'));
  assert.ok(requests.some(request=>request.kind==='save' && request.login.username==='alice'));
  const disk=await readFile(join(root,'test-vault','passwords.enc'));
  assert.equal(disk.includes(Buffer.from('fixture-password')),false);
  await view.loadURL('https://login.cleanslate.test/');
  Menu.buildFromTemplate = template => ({popup(options) { const account=template.find(item=>item.label==='alice'); if (account) Promise.resolve(account.click()).finally(()=>options.callback?.()); else options.callback?.(); }});
  await focusView(); await click('[name=username]');
  await until(async()=>await view.webContents.executeJavaScript('document.querySelector("[name=password]").value')==='fixture-password','Saved account was not filled through the native account chooser');
  assert.equal(await view.webContents.executeJavaScript('location.pathname'),'/');
  Menu.buildFromTemplate = originalMenu;
  console.log('Passed: real native-page submit capture survives navigation; explicit save consent; encrypted persistence; account suggestions and fill without auto-submit.');

  const selectedRoot=join(root,'portable-browser');
  let folderOptions;
  const folderHost={
   browserImportRoots:new Set(),
   showOpenDialog:async(_windowId,options)=>{folderOptions=options;return {canceled:false,filePaths:[selectedRoot]};},
   getBrowserImportSources:async()=>[]
  };
  await NativeHostMainService.prototype.chooseBrowserImportFolder.call(folderHost,undefined);
  assert.deepEqual(folderOptions.properties,['openDirectory']);
  assert.equal(folderHost.browserImportRoots.has(selectedRoot),true);
  const canceledHost={...folderHost,browserImportRoots:new Set(),showOpenDialog:async()=>({canceled:true,filePaths:[]})};
  assert.equal(await NativeHostMainService.prototype.chooseBrowserImportFolder.call(canceledHost,undefined),undefined);
  assert.equal(canceledHost.browserImportRoots.size,0);
  console.log('Passed: optional manual profile selection respects the chosen folder and cancellation.');

  // Chrome import exercises the actual SQLite reader with a disposable database.
  const {default:sqlite}=await import('@vscode/sqlite3');
  const profile=join(root,'Library','Application Support','Google','Chrome','Default'); await mkdir(profile,{recursive:true});
  await writeFile(join(profile,'Preferences'),'{}');
  const dbPath=join(profile,'Login Data');
  const db=await new Promise((resolve,reject)=>{const db=new sqlite.Database(dbPath,error=>error?reject(error):resolve(db));});
  const sql=(query,params=[])=>new Promise((resolve,reject)=>db.run(query,params,error=>error?reject(error):resolve()));
  await sql('CREATE TABLE logins (origin_url TEXT, username_value TEXT, password_value BLOB, blacklisted_by_user INTEGER)');
  const chromeKey=randomBytes(16);
  const cipher=createCipheriv('aes-128-cbc',chromeKey,Buffer.alloc(16,0x20));
  const encrypted=Buffer.concat([Buffer.from('v10'),cipher.update('chrome-fixture-secret'),cipher.final()]);
  await sql('INSERT INTO logins VALUES (?,?,?,0)',['https://saved.cleanslate.test/path','chrome-user',encrypted]);
  await sql('INSERT INTO logins VALUES (?,?,?,0)',['https://protected.cleanslate.test','protected',Buffer.from('v20unsupported')]);
  await sql('INSERT INTO logins VALUES (?,?,?,0)',['http://insecure.cleanslate.test','skip',encrypted]);
  await new Promise((resolve,reject)=>db.close(error=>error?reject(error):resolve()));
  const before=await readFile(dbPath);
  // Direct Chrome password transfer is macOS-only, and import rediscovers profiles for process.platform,
  // so run the migration as macOS on every CI platform.
  const realPlatform=Object.getOwnPropertyDescriptor(process,'platform');
  Object.defineProperty(process,'platform',{...realPlatform,value:'darwin'});
  try {
  const source=(await discoverBrowserImportSources(root,'darwin')).find(source=>source.available.passwords);
  assert.ok(source,'The disposable Chrome profile must be offered for migration');
  let keyAccess=0;
  const migrate=async path=>{
   const data=await readChromePasswords(path,async()=>{keyAccess++;return Buffer.from(chromeKey);});
   const imported=await credentials.importSavedPasswords(data.passwords);
   return {imported,skipped:data.skipped+data.passwords.length-imported,unsupported:data.unsupported};
  };
  await importBrowserData([source.id],['bookmarks'],root,[],migrate);
  assert.equal(keyAccess,0,'An unchecked password category must never request credential access');
  const result=await importBrowserData([source.id],['passwords'],root,[],migrate);
  assert.deepEqual(result[0].passwords,{imported:1,skipped:1,unsupported:1});
  assert.equal(JSON.stringify(result).includes('chrome-fixture-secret'),false,'Only migration counts leave the main process');
  const repeated=await importBrowserData([source.id],['passwords'],root,[],migrate);
  assert.deepEqual(repeated[0].passwords,{imported:0,skipped:2,unsupported:1});
  } finally { Object.defineProperty(process,'platform',realPlatform); }
  assert.deepEqual(await readFile(dbPath),before);
  Menu.buildFromTemplate=template=>({popup(options){const account=template.find(item=>item.label==='chrome-user');if(account)Promise.resolve(account.click()).finally(()=>options.callback?.());else options.callback?.();}});
  await view.loadURL('https://saved.cleanslate.test/');
  await focusView(); await click('[name=username]');
  await until(async()=>await view.webContents.executeJavaScript('document.querySelector("[name=password]").value')==='chrome-fixture-secret','Migrated Chrome account was not suggested on login-field focus');
  assert.equal((await store.matching('https://saved.cleanslate.test'))[0].username,'chrome-user');
  await view.loadURL('https://saved.cleanslate.test/email-only');
  await focusView();
  await until(async()=>await view.webContents.executeJavaScript('document.activeElement===document.querySelector("[name=username]")'),'The email-first fixture did not autofocus its login field');
  await click('[name=username]');
  await until(async()=>await view.webContents.executeJavaScript('document.querySelector("[name=username]").value')==='chrome-user','Saved Chrome username was not offered on an email-first login page');
  assert.equal(view.webContents.getURL(),'https://saved.cleanslate.test/email-only','autofill never submits a login');
  Menu.buildFromTemplate=originalMenu;
  const savedDisk=await readFile(join(root,'test-vault','passwords.enc'));
  assert.equal(savedDisk.includes(Buffer.from('chrome-fixture-secret')),false);
  assert.deepEqual(await readFile(dbPath),before);
  console.log('Passed: migrated Chrome accounts and email-first suggestions, encrypted destination, protected-format reporting and unchanged source.');

  const exportFile=join(root,'fixture-passwords.csv');
  await writeFile(exportFile,'url,username,password\nhttps://csv.cleanslate.test,csv-user,csv-fixture-secret\nhttps://saved.cleanslate.test,chrome-user,older-export-password');
  const importHost={
   showOpenDialog:async()=>({canceled:false,filePaths:[exportFile]}),
   instantiationService:{invokeFunction:callback=>callback({get:()=>({importSavedPasswords:async entries=>{const imported=await credentials.importSavedPasswords(entries);return {imported,skipped:entries.length-imported};}})})}
  };
  const csvResult=await NativeHostMainService.prototype.importBrowserPasswordsCSV.call(importHost,undefined);
  assert.deepEqual(csvResult,{imported:1,skipped:1,unsupported:0});
  assert.equal(JSON.stringify(csvResult).includes('csv-fixture-secret'),false);
  assert.equal((await store.matching('https://saved.cleanslate.test'))[0].password,'chrome-fixture-secret','A later export cannot overwrite an existing saved account');
  assert.equal((await store.matching('https://csv.cleanslate.test'))[0].password,'csv-fixture-secret');
  assert.equal(await NativeHostMainService.prototype.importBrowserPasswordsCSV.call({...importHost,showOpenDialog:async()=>({canceled:true,filePaths:[]})},undefined),undefined);
  await writeFile(exportFile,'invalid export');
  await assert.rejects(NativeHostMainService.prototype.importBrowserPasswordsCSV.call(importHost,undefined),/password CSV export/);
  assert.equal((await readFile(join(root,'test-vault','passwords.enc'))).includes(Buffer.from('csv-fixture-secret')),false);
  console.log('Passed: native CSV picker routing, cancellation and invalid-file errors, counts-only IPC and preservation of existing accounts.');

  assert.deepEqual(errors,[]);
 } catch(error) { console.error(error); console.error('Synthetic browser diagnostics:',JSON.stringify({observed,focused:view?.webContents.isFocused(),windowFocused:window?.isFocused(),page:view&&!view.webContents.isDestroyed()?await view.webContents.executeJavaScript('({focused:document.hasFocus(),active:document.activeElement?.name,url:location.href})').catch(()=>undefined):undefined})); exitCode=1; }
 finally {
  dialog.showMessageBox=originalDialog;Menu.buildFromTemplate=originalMenu;
  await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  clearTimeout(deadline);app.exit(exitCode);
 }
}
void main().catch(error=>{console.error(error);app.exit(1);});
