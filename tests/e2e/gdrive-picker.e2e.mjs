// Google Drive: a vault that's already in Drive is invisible with the drive.file permission until the person
// hands it to MXPass in Google's file picker. Fake Google + sign-in helper, no real network.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { serve, launch, errorWatch, step } from './lib.mjs';
import { makeVault, titles } from './kdbx-node.mjs';

const P = 'Drive-Vault-Pass-2026!';
const vault = Buffer.from(await makeVault(P, [['Already in Drive', 'me']]));
// Serve with the live site's window policy (vercel.json): with the old "same-origin" the sign-in window
// lost its link to MXPass and couldn't close, stranding people on the "connected" page.
const coop = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url))).headers.flatMap((r) => r.headers).find((x) => x.key === 'Cross-Origin-Opener-Policy').value;
const srv = await serve(undefined, 0, { 'Cross-Origin-Opener-Policy': process.env.COOP || coop });
const browser = await launch();
const ctx = await browser.newContext();
const { errors, watch } = errorWatch();
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const BROKER = 'https://lordbismark.me/api/mxpass/oauth';
const parked = new Map();
const challenges = new Map();
let granted = false; // the picked file becomes visible to MXPass only after it's picked
const seen = { pickerToken: null, pickerQuery: null };

await ctx.route(/^https:\/\/lordbismark\.me\/api\/mxpass\//, async (route) => {
  const req = route.request();
  const url = new URL(req.url());
  const j = (o, status = 200) => route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(o) });
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
  const path = url.pathname.replace('/api/mxpass/oauth/', '');
  if (url.pathname === '/api/mxpass/latest') return j({ version: '0.0.1' });
  if (path === 'providers') return j({ providers: ['gdrive'], gdrivePicker: true });
  if (path === 'start') {
    challenges.set(url.searchParams.get('state'), url.searchParams.get('challenge'));
    return j({ url: `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ redirect_uri: `${BROKER}/callback`, state: url.searchParams.get('state') })}` });
  }
  if (path === 'callback') { parked.set(url.searchParams.get('state'), url.searchParams.get('code')); return route.fulfill({ status: 200, headers: { 'content-type': 'text/html' }, body: '<p>Google Drive connected</p>' }); }
  if (path === 'finish') {
    const { state, verifier } = JSON.parse(req.postData());
    if (!parked.has(state)) return j({ pending: true }, 202);
    if (createHash('sha256').update(verifier).digest('base64url') !== challenges.get(state)) return j({ error: 'pkce' }, 400);
    parked.delete(state);
    return j({ access_token: 'GAT', refresh_token: 'GRT', expires_in: 3600 });
  }
  if (path === 'picker') {
    // Stand-in for Google's picker: the real page reads #state and #token, then reports the picked file.
    seen.pickerQuery = url.search;
    return route.fulfill({ status: 200, headers: { 'content-type': 'text/html' }, body: `<!doctype html><title>Choose your vault</title><p>Google Drive picker</p>
<button id="pick">Personal.kdbx</button><script>
const q = new URLSearchParams(location.hash.slice(1));
document.getElementById('pick').onclick = () => fetch('/api/mxpass/oauth/picked', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ state: q.get('state'), token: q.get('token'), files: [{ id: 'drive-file-123', name: 'Personal.kdbx' }] }) }).then(() => document.title = 'Vault chosen');
</script>` });
  }
  if (path === 'picked') {
    const b = JSON.parse(req.postData());
    seen.pickerToken = b.token;
    granted = true;
    parked.set(`pick:${b.state}`, b.files);
    return j({ ok: true });
  }
  if (path === 'pickresult') {
    const { state } = JSON.parse(req.postData());
    const files = parked.get(`pick:${state}`);
    if (!files) return j({ pending: true }, 202);
    parked.delete(`pick:${state}`);
    return j({ files });
  }
  return j({ error: 'nope' }, 404);
});
await ctx.route(/^https:\/\/(accounts\.google\.com|www\.googleapis\.com)\//, async (route) => {
  const req = route.request();
  const url = new URL(req.url());
  if (url.host === 'accounts.google.com') {
    const back = `${url.searchParams.get('redirect_uri')}?code=GCODE&state=${encodeURIComponent(url.searchParams.get('state'))}`;
    return route.fulfill({ status: 200, headers: { 'content-type': 'text/html' }, body: `<script>location.replace(${JSON.stringify(back)})</script>` });
  }
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
  if (req.headers().authorization !== 'Bearer GAT') return route.fulfill({ status: 401, headers: CORS, body: '{}' });
  const j = (o, status = 200) => route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(o) });
  if (url.pathname === '/drive/v3/about') return j({ user: { emailAddress: 'bismark@example.com' } });
  if (url.pathname === '/drive/v3/files') return j({ files: [] }); // drive.file: the vault isn't visible yet
  if (url.pathname === '/drive/v3/files/drive-file-123') {
    if (!granted) return j({ error: { code: 404, message: 'File not found' } }, 404);
    if (url.searchParams.get('alt') === 'media') return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/octet-stream' }, body: vault });
    return j({ id: 'drive-file-123', name: 'Personal.kdbx', modifiedTime: new Date().toISOString(), size: String(vault.length), version: '7' });
  }
  return j({ error: 'nope' }, 404);
});

const page = await ctx.newPage();
watch(page);
await page.goto(`${srv.origin}/`);
await page.getByRole('button', { name: 'Open from cloud' }).click();
await page.locator('.modal .consent-check input').check();
await page.locator('.modal').getByRole('button', { name: 'Turn on cloud sync' }).click();
await page.waitForSelector('.welcome-card h1');
await page.waitForTimeout(1500);

// Connect Google Drive
await page.getByRole('button', { name: 'Open from cloud' }).click();
const [signin] = await Promise.all([ctx.waitForEvent('page'), page.locator('.modal').getByRole('button', { name: 'Google Drive' }).click()]);
await page.waitForSelector('.toast >> text=Google Drive connected: bismark@example.com', { timeout: 20000 });
step('Google Drive connected');
await signin.waitForEvent('close', { timeout: 5000 }).catch(() => {});
if (!signin.isClosed()) throw new Error('the sign-in window stayed open');
step('the sign-in window closed by itself');

// Drive lists nothing, but offers Google's picker
await page.waitForSelector('.modal >> text=Choose yours');
if (await page.locator('.modal >> text=No .kdbx files found here').count()) throw new Error('said no files instead of offering the picker');
const [picker] = await Promise.all([ctx.waitForEvent('page'), page.getByRole('button', { name: 'Choose from Google Drive…' }).click()]);
await picker.waitForLoadState();
if (seen.pickerQuery) throw new Error(`token or state in the query string: ${seen.pickerQuery}`);
await picker.getByRole('button', { name: 'Personal.kdbx' }).click();
step('picker opened with the token in the #fragment only, vault chosen');

// MXPass opens it by itself
await page.waitForSelector('.unlock .pw-wrap input', { timeout: 20000 });
await page.locator('.unlock .pw-wrap input').fill(P);
await page.keyboard.press('Enter');
await page.waitForSelector('.entry >> text=Already in Drive', { timeout: 20000 });
if (seen.pickerToken !== 'GAT') throw new Error('picker did not get the Drive token');
step('the chosen vault opened from Google Drive');
if ((await titles(vault, P)).length !== 1) throw new Error('fixture');

const real = errors.filter((e) => !/status of 40[14]/.test(e));
if (real.length) throw new Error(real.join('\n'));
console.log('GDRIVE PICKER E2E PASSED');
await browser.close();
srv.close();
