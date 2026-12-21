// Launch the real Electron main process (Linux build of the same code) and verify
// hardening + the native IPC save path.

import { _electron as electron } from 'playwright-core';
import { ROOT, OUT as RESULTS } from './lib.mjs';
import { readFile, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:http';

const OUT = `${RESULTS}/mx-electron-test.kdbx`;
await rm(OUT, { force: true });

const app = await electron.launch({
  executablePath: `${ROOT}/node_modules/electron/dist/electron`,
  args: [ROOT, '--no-sandbox'],
  cwd: ROOT,
  env: { ...process.env, MXPASS_YK_SIMULATE: '0123456789abcdef0123456789abcdef01234567' }, // test-only software YubiKey
});
// Replace native dialogs with fixed paths so the test is unattended.
await app.evaluate(({ dialog }, out) => {
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: out });
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [out] });
}, OUT);

const win = await app.firstWindow();
const errors = [];
// example.com: the blocked-network probe. 404s: the live sign-in helper's service list, which the cloud
// settings ask for (the WebDAV part of this test doesn't need it).
const isProbe = (t) => t.includes('example.com') || /status of 404/.test(t);
win.on('pageerror', (e) => errors.push(String(e)));
win.on('console', (m) => { if (m.type() === 'error' && !isProbe(m.text())) errors.push(m.text()); });
await win.waitForSelector('.welcome-card h1');
await win.evaluate(() => localStorage.clear()); // runs reuse the same file path: start clean

const probe = await win.evaluate(async () => {
  const r = {};
  r.node = typeof require !== 'undefined' || typeof process !== 'undefined';
  r.bridge = Object.keys(window.mxpassNative || {});
  try { await window.mxpassNative.openRecent('/etc/passwd'); r.recentArbitrary = 'ALLOWED'; } catch { r.recentArbitrary = 'blocked'; }
  try { await fetch('https://example.com'); r.net = 'allowed'; } catch { r.net = 'blocked'; }
  r.backendIsNative = !!window.mxpassNative;
  try { await window.mxpassNative.saveDatabase('/etc/passwd', new Uint8Array([1])); r.arbitraryWrite = 'ALLOWED'; } catch (e) { r.arbitraryWrite = 'blocked'; }
  return r;
});
console.log('probe:', probe);
if (probe.node) throw new Error('Node exposed to renderer');
if (probe.net !== 'blocked') throw new Error('network not blocked');
if (probe.arbitraryWrite !== 'blocked') throw new Error('arbitrary write allowed');
if (probe.recentArbitrary !== 'blocked') throw new Error('recent arbitrary open allowed');

await win.getByRole('button', { name: 'New', exact: true }).click();
const pws = win.locator('.modal .pw-wrap input');
await pws.nth(0).fill('Electron-Test-Pass-2026!');
await pws.nth(1).fill('Electron-Test-Pass-2026!');
await win.getByRole('button', { name: 'Create & save' }).click();
await win.waitForSelector('.vault', { timeout: 20000 });
await win.locator('.new-entry').click();
await win.locator('.editor input').nth(0).fill('Bank');
await win.locator('.editor .pw-wrap input').fill('x9!Kq-Long-Bank-Pass');
await win.getByRole('button', { name: 'Save entry' }).click();
await win.waitForTimeout(1500); // auto-save
const size1 = (await stat(OUT)).size;
console.log('saved file bytes:', size1);
await win.screenshot({ path: `${RESULTS}/07-electron.png` });

// reopen via the recent-files list
await win.getByTitle('Menu', { exact: true }).click();
await win.getByRole('button', { name: 'Close vault' }).click();
await win.waitForSelector('.recent-open');
console.log('recent list:', await win.locator('.recent-open').allTextContents());
await win.locator('.recent-open').first().click();
await win.locator('.pw-wrap input').fill('Electron-Test-Pass-2026!');
await win.getByRole('button', { name: 'Open vault' }).click();
await win.waitForSelector('.entry:has-text("Bank")', { timeout: 20000 });
console.log('reopened with entry: ok');
const head = (await readFile(OUT)).subarray(0, 8).toString('hex');
console.log('kdbx magic:', head);
if (!head.startsWith('03d9a29a67fb4bb5')) throw new Error('not a kdbx file');

// YubiKey challenge-response (simulated key in the main process; real keys go through node-hid)
await win.getByTitle('Menu', { exact: true }).click();
await win.getByRole('button', { name: 'Close vault' }).click();
await win.getByRole('button', { name: 'New', exact: true }).click();
await pws.nth(0).fill('YK-Pass-2026!');
await pws.nth(1).fill('YK-Pass-2026!');
await win.locator('.modal .yk-field select').selectOption('2');
await win.getByRole('button', { name: 'Create & save' }).click();
await win.waitForSelector('.vault', { timeout: 20000 });
await win.keyboard.press('Control+l');
await win.waitForSelector('.unlock');
if (await win.locator('.unlock .yk-field select').inputValue() !== '2') throw new Error('YubiKey slot not remembered');
await win.locator('.unlock .pw-wrap input').fill('YK-Pass-2026!');
await win.getByRole('button', { name: 'Unlock', exact: true }).click();
await win.waitForSelector('.vault', { timeout: 20000 });
await win.getByTitle('Menu', { exact: true }).click();
await win.getByRole('button', { name: 'Close vault' }).click();
await win.locator('.recent-open').first().click();
await win.locator('.unlock .yk-field select').selectOption('0');
await win.locator('.unlock .pw-wrap input').fill('YK-Pass-2026!');
await win.getByRole('button', { name: 'Open vault' }).click();
await win.waitForSelector('.unlock .error-text:has-text("Wrong master password")');
await win.locator('.unlock .yk-field select').selectOption('2');
await win.getByRole('button', { name: 'Open vault' }).click();
await win.waitForSelector('.vault', { timeout: 20000 });
const { openDatabase, makeCredentials } = await import('../../src/core/vault.js');
const ykBytes = await readFile(OUT);
let opened = true;
try { await openDatabase(ykBytes.buffer.slice(ykBytes.byteOffset, ykBytes.byteOffset + ykBytes.length), makeCredentials('YK-Pass-2026!', null)); } catch { opened = false; }
if (opened) throw new Error('YubiKey vault opened with the password alone');
console.log('yubikey: create, lock/unlock, wrong without key, needs key on disk: ok');

// Cloud sync in the Windows app: requests go through the main process, so a WebDAV server that sends
// no CORS headers (like most Nextcloud servers) works. The window itself stays blocked from the network.
const davFiles = new Map();
const dav = createServer((req, res) => {
  if (req.headers.authorization !== `Basic ${Buffer.from('bob:nc-pass').toString('base64')}`) { res.writeHead(401); return res.end(); }
  const path = decodeURIComponent(req.url.split('?')[0]);
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    if (req.method === 'PROPFIND') {
      const items = [...davFiles.entries()];
      res.writeHead(207, { 'content-type': 'application/xml' });
      return res.end(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>${path}</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>${items.map(([p, f]) => `<d:response><d:href>${encodeURI(p)}</d:href><d:propstat><d:prop><d:getlastmodified>${new Date(f.modified).toUTCString()}</d:getlastmodified><d:getcontentlength>${f.data.length}</d:getcontentlength><d:resourcetype/></d:prop></d:propstat></d:response>`).join('')}</d:multistatus>`);
    }
    if (req.method === 'PUT') { davFiles.set(path, { data: Buffer.concat(chunks), modified: Date.now() }); res.writeHead(201); return res.end(); }
    const f = davFiles.get(path);
    if (!f) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'last-modified': new Date(f.modified).toUTCString(), 'content-length': f.data.length });
    res.end(req.method === 'HEAD' ? undefined : f.data);
  });
}).listen(4798);
await win.evaluate(() => { const s = JSON.parse(localStorage.getItem('mxpass.settings') || '{}'); localStorage.setItem('mxpass.settings', JSON.stringify(s)); });
await win.getByTitle('Menu', { exact: true }).click();
await win.getByRole('button', { name: /^Settings/ }).click();
await win.getByRole('button', { name: 'Turn on cloud sync…' }).click();
await win.waitForSelector('.modal >> text=Cloud sync needs an internet connection');
await win.locator('.modal .consent-check input').check();
await win.locator('.modal').last().getByRole('button', { name: 'Turn on cloud sync' }).click();
await win.waitForSelector('.modal .cloud-tile >> text=Nextcloud / WebDAV', { timeout: 20000 });
await win.locator('.modal .cloud-tile').filter({ hasText: 'Nextcloud / WebDAV' }).getByRole('button', { name: 'Connect' }).click();
const wd = win.locator('.modal').last();
await wd.locator('input[type=url]').fill('http://localhost:4798/remote.php/dav/files/bob/');
await wd.locator('label').filter({ hasText: 'Username' }).locator('input').fill('bob');
await wd.locator('.pw-wrap input').fill('nc-pass');
await wd.getByRole('button', { name: 'Connect' }).click();
await win.waitForSelector('.toast >> text=Connected to bob @ localhost:4798', { timeout: 20000 });
await win.keyboard.press('Escape');
await win.getByTitle('Menu', { exact: true }).click();
await win.getByRole('button', { name: 'Save to cloud…' }).click();
await win.waitForSelector('.toast >> text=Saved to Nextcloud / WebDAV', { timeout: 20000 });
if (![...davFiles.keys()].some((k) => k.endsWith('.kdbx'))) throw new Error(`nothing uploaded: ${[...davFiles.keys()]}`);
const stillBlocked = await win.evaluate(() => fetch('https://example.com').then(() => 'allowed', () => 'blocked'));
if (stillBlocked !== 'blocked') throw new Error('the window itself reached the network');
const badScheme = await win.evaluate(() => window.mxpassNative.http({ url: 'file:///etc/passwd' }));
if (!badScheme.error) throw new Error('mx:http allowed a file:// address');
dav.close();
console.log('cloud sync (Electron): consent, Nextcloud without CORS connected, vault uploaded; window still blocked: ok');

console.log('errors:', errors.length ? errors : 'none');
await app.close();
console.log(errors.length ? 'ELECTRON FAILED' : 'ELECTRON PASSED');
