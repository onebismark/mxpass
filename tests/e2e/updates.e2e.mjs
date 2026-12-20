// Update checks and feedback: the only network traffic MXPass can make, and only to lordbismark.me.
//  - nothing is sent until the user says yes to update checks
//  - "No thanks" means no requests at all, even after a reload
//  - with checks on: one request a day carrying only platform, version and the count flags
//  - the CSP allows lordbismark.me and blocks every other outside address
//  - feedback sends only what was typed (+ version/platform if ticked); passwords trigger a warning
import { serve, launch, errorWatch, step, poll } from './lib.mjs';

const srv = await serve();
const browser = await launch();
const { errors, watch } = errorWatch();
const ctx = await browser.newContext();
const page = await ctx.newPage();
watch(page);

const calls = [];
let feedbackStatus = 200;
await ctx.route('https://lordbismark.me/**', async (route) => {
  const req = route.request();
  const url = new URL(req.url());
  calls.push({ method: req.method(), path: url.pathname, params: Object.fromEntries(url.searchParams), body: req.postData(), headers: req.headers() });
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type', 'Content-Type': 'application/json' };
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
  if (url.pathname === '/api/mxpass/latest') {
    return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ version: '9.9.9', url: 'https://github.com/x/releases/tag/v9.9.9', notes: 'New things', files: { android: 'https://x/a.apk' } }) });
  }
  if (url.pathname === '/api/mxpass/feedback') {
    return route.fulfill({ status: feedbackStatus, headers: cors, body: JSON.stringify(feedbackStatus === 200 ? { ok: true } : { error: 'Server is down.' }) });
  }
  return route.fulfill({ status: 404, headers: cors, body: '{}' });
});
const others = [];
ctx.on('request', (r) => { const u = r.url(); if (!u.startsWith(srv.origin) && !u.startsWith('https://lordbismark.me/') && !u.startsWith('data:') && !u.startsWith('blob:')) others.push(u); });
const lb = () => calls.filter((c) => c.method !== 'OPTIONS');

// 1) First start: the question is shown, nothing is sent
const res = await page.goto(`${srv.origin}/`);
void res;
const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').first().getAttribute('content');
if (!/connect-src https:\/\/lordbismark\.me;/.test(csp)) throw new Error(`unexpected connect-src: ${csp}`);
await page.waitForSelector('.ask-card');
await page.waitForTimeout(5000); // longer than the start-up check delay
if (lb().length) throw new Error(`requests before the user answered: ${JSON.stringify(lb())}`);
step('first start asks first and sends nothing');

// The CSP really blocks other addresses
const blocked = await page.evaluate(() => fetch('https://example.com/x').then(() => false, () => true));
if (!blocked) throw new Error('fetch to another address was not blocked');
step('CSP blocks other addresses');

// 2) No thanks → nothing, even after a reload
await page.getByRole('button', { name: 'No thanks' }).click();
if (await page.locator('.ask-card').count()) throw new Error('card still shown');
await page.reload();
await page.waitForSelector('.welcome-card h1');
await page.waitForTimeout(5000);
if (await page.locator('.ask-card').count()) throw new Error('asked again after "No thanks"');
if (lb().length) throw new Error(`requests after "No thanks": ${JSON.stringify(lb())}`);
step('"No thanks" keeps MXPass silent after reload');

// 3) Turn on in Settings → exactly one counted check with only the allowed fields
await page.locator('.credit').waitFor();
await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('mxpass.settings')); s.updateCheck = null; localStorage.setItem('mxpass.settings', JSON.stringify(s)); });
await page.reload();
await page.getByRole('button', { name: 'Yes, count me' }).click();
await poll(() => lb().length === 1);
const c = lb()[0];
if (c.path !== '/api/mxpass/latest') throw new Error(c.path);
const keys = Object.keys(c.params).sort().join(',');
if (keys !== 'count,new,platform,v') throw new Error(`unexpected fields: ${keys}`);
if (c.params.platform !== 'web' || !/^\d+\.\d+\.\d+$/.test(c.params.v) || c.params.count !== '1' || c.params.new !== '1') throw new Error(JSON.stringify(c.params));
if (c.headers.cookie || c.headers.referer) throw new Error('cookie or referrer sent');
step(`one check sent: ${new URLSearchParams(c.params)}`);
// web version: no download prompt (it updates itself)
if (await page.locator('.pill.update').count()) throw new Error('web version showed a download pill');

// 4) Same day reload: counted only once a day
await page.reload();
await page.waitForSelector('.welcome-card h1');
await page.waitForTimeout(5000);
const counted = lb().filter((x) => x.params.count === '1').length;
if (counted !== 1) throw new Error(`counted ${counted} times today`);
if (lb().some((x, i) => i > 0 && x.params.new === '1')) throw new Error('install counted twice');
step('counted once a day, install counted once');

// Next day: counted again, but not as a new install
await page.evaluate(() => localStorage.setItem('mxpass.updateDay', '2000-01-01'));
await page.reload();
await poll(() => lb().filter((x) => x.params.count === '1').length === 2);
if (lb().at(-1).params.new !== '0') throw new Error('counted as new install again');
step('next day counted again, not as a new install');

// 6) Feedback from the footer
const before = lb().length;
await page.getByRole('button', { name: 'Send feedback' }).click();
await page.waitForSelector('.modal textarea');
await page.getByRole('radio', { name: 'Something is wrong' }).click();
await page.locator('.modal textarea').fill('The export button is hard to find on my phone.');
await page.getByLabel('Your name (optional)').fill('Ama');
await page.getByLabel('Email for a reply (optional)').fill('ama@example.com');
await page.locator('.modal').getByRole('button', { name: 'Send', exact: true }).click();
await page.waitForSelector('.toast.ok');
const fb = lb().slice(before).find((x) => x.path === '/api/mxpass/feedback');
const body = JSON.parse(fb.body);
const bk = Object.keys(body).sort().join(',');
if (bk !== 'email,kind,message,name,platform,version') throw new Error(`feedback fields: ${bk}`);
if (body.kind !== 'bug' || body.name !== 'Ama' || body.platform !== 'web') throw new Error(JSON.stringify(body));
step('feedback sent with only the typed fields + version/platform');

// Untick app info → no version/platform
await page.getByRole('button', { name: 'Send feedback' }).click();
await page.locator('.modal textarea').fill('Love it!');
await page.locator('.modal .check input').uncheck();
await page.locator('.modal').getByRole('button', { name: 'Send', exact: true }).click();
await page.waitForSelector('.modal', { state: 'detached' });
const fb2 = JSON.parse(lb().filter((x) => x.path === '/api/mxpass/feedback').at(-1).body);
if ('version' in fb2 || 'platform' in fb2) throw new Error('app info sent while unticked');
step('unticked: no version or platform');

// Password warning, then server error shows the email fallback
feedbackStatus = 502;
await page.getByRole('button', { name: 'Send feedback' }).click();
await page.locator('.modal textarea').fill('my password: Hunter2-Secret');
await page.locator('.modal').getByRole('button', { name: 'Send', exact: true }).click();
await page.getByText('This looks like a password').waitFor();
const n = lb().length;
await page.getByRole('button', { name: 'Cancel' }).last().click();
if (lb().length !== n) throw new Error('sent after cancelling the password warning');
await page.locator('.modal textarea').fill('Something broke');
await page.locator('.modal').getByRole('button', { name: 'Send', exact: true }).click();
await page.getByText(/email hello@lordbismark\.me/).waitFor();
step('password warning works; failure offers the email address');
await page.keyboard.press('Escape');

// 7) Settings shows the switch; turning it off stops requests
await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('mxpass.settings')); s.updateCheck = false; localStorage.setItem('mxpass.settings', JSON.stringify(s)); localStorage.setItem('mxpass.updateDay', '2000-01-01'); });
const m = lb().length;
await page.reload();
await page.waitForSelector('.welcome-card h1');
await page.waitForTimeout(5000);
if (lb().length !== m) throw new Error('checked while turned off');
step('turned off: no requests');

if (others.length) throw new Error(`requests to other addresses: ${others}`);
const real = errors.filter((e) => !/example\.com|status of 502/.test(e));
if (real.length) throw new Error(real.join('\n'));
console.log('updates & feedback: all checks passed');
await browser.close();
srv.close();
