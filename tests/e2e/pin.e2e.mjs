// PIN unlock: an optional 4-character PIN (letters or numbers) per vault on this device, with the master
// password always available; weak PINs refused; 5 wrong PINs turn it off; nothing readable is stored.
// Also: the "stay unlocked" choices are 5 to 35 minutes, and old fingerprint-unlock data is cleaned up.
import { serve, launch, errorWatch, step } from './lib.mjs';

const srv = await serve();
const browser = await launch();
const { errors, watch } = errorWatch();
const ctx = await browser.newContext();
const page = await ctx.newPage();
watch(page);
const P = 'Pin-Vault-Pass-2026!';
const PIN = 'K7q2'; // mixed case on purpose: PINs are case-sensitive

// Leftovers from the removed fingerprint feature, as an earlier version would have left them
await page.goto(`${srv.origin}/`);
await page.evaluate(() => new Promise((r) => {
  localStorage.setItem('mxpass.bio-lastpw', '{"x":1}');
  const q = indexedDB.open('mxpass-bio', 1);
  q.onupgradeneeded = () => q.result.createObjectStore('keys', { keyPath: 'key' });
  q.onsuccess = () => { q.result.close(); r(); };
}));
await page.reload();
await page.waitForSelector('.welcome-card h1');
await page.waitForTimeout(500);
const leftovers = await page.evaluate(async () => ({
  ls: localStorage.getItem('mxpass.bio-lastpw'),
  db: (await indexedDB.databases()).some((d) => d.name === 'mxpass-bio'),
}));
if (leftovers.ls || leftovers.db) throw new Error(`old fingerprint data not cleaned: ${JSON.stringify(leftovers)}`);
step('old fingerprint-unlock data from earlier versions is deleted');

// New vault on this device
await page.getByRole('button', { name: 'New', exact: true }).click();
const pws = page.locator('.modal .pw-wrap input');
await pws.nth(0).fill(P); await pws.nth(1).fill(P);
await page.locator('.modal label').filter({ hasText: 'Save to' }).locator('select').selectOption('device');
// Stay-unlocked choices: 5 … 35 minutes
const choices = await page.locator('.modal label').filter({ hasText: 'Lock automatically after' }).locator('option').allTextContents();
if (choices.join('|') !== [5, 10, 15, 20, 25, 30, 35].map((m) => `${m} minutes of inactivity`).join('|')) throw new Error(`auto-lock choices: ${choices}`);
await page.getByRole('button', { name: 'Create & save' }).click();
await page.waitForSelector('.vault');
await page.locator('.new-entry').click();
await page.locator('.editor input').nth(0).fill('Bank');
await page.locator('.editor .pw-wrap input').fill('Very-Secret-Bank-Pass');
await page.getByRole('button', { name: 'Save entry' }).click();
step('stay-unlocked choices are 5 to 35 minutes in 5-minute steps');

// Not offered before it's set up: only the password
await page.keyboard.press('Control+l');
await page.waitForSelector('.unlock .pw-part:not([hidden])');
if (await page.locator('.unlock .pin-part:not([hidden])').count()) throw new Error('PIN offered before it was set up');
await page.locator('.unlock .pw-wrap input').fill(P);
await page.getByRole('button', { name: 'Unlock', exact: true }).click();
await page.waitForSelector('.vault');

// Turn on from the menu: weak and mismatched PINs refused
const openPinDialog = async () => {
  await page.getByTitle('Menu', { exact: true }).click();
  await page.getByRole('button', { name: 'PIN unlock…' }).click();
  await page.waitForSelector('.modal .pin-input');
};
await openPinDialog();
const [a, b] = [page.locator('.modal .pin-input').nth(0), page.locator('.modal .pin-input').nth(1)];
for (const [weak, why] of [['1234', 'simple sequence'], ['7777', 'same character'], ['12', 'exactly 4'], ['0000', 'same character'], ['aAaA', 'same character'], ['aBcD', 'simple sequence']]) {
  await a.fill(weak); await b.fill(weak);
  await page.getByRole('button', { name: 'Turn on' }).click();
  await page.waitForSelector(`.modal .error-text >> text=${why}`);
}
await a.fill(PIN); await b.fill('K7Q3');
await page.getByRole('button', { name: 'Turn on' }).click();
await page.waitForSelector('.modal .error-text >> text=don\'t match');
await a.fill('k7q2');
if (await a.inputValue() !== 'k7q2') throw new Error('PIN case was changed while typing');
await a.fill(PIN);
// show / hide
await page.locator('.modal [aria-label="Show PIN"]').first().click();
if (await a.getAttribute('type') !== 'text') throw new Error('show PIN did nothing');
await page.locator('.modal [aria-label="Hide PIN"]').first().click();
if (await a.getAttribute('type') !== 'password') throw new Error('hide PIN did nothing');
if (!(await page.locator('.modal').innerText()).includes('three different PINs')) throw new Error('case-sensitivity not explained');
await b.fill(PIN);
await page.getByRole('button', { name: 'Turn on' }).click();
await page.waitForSelector('.toast >> text=PIN unlock is on');
step('PIN turned on (case kept as typed); weak (1234, 7777, 0000, aAaA, aBcD), short and mismatched PINs refused; show/hide works');

// What's stored: nothing readable, and the device key can't be read out
const audit = await page.evaluate(async ([P, PIN]) => {
  const db = await new Promise((r) => { const q = indexedDB.open('mxpass-pin'); q.onsuccess = () => r(q.result); });
  const all = await new Promise((r) => { const q = db.transaction('keys').objectStore('keys').getAll(); q.onsuccess = () => r(q.result); });
  const rec = all[0];
  let exportable = true; try { await crypto.subtle.exportKey('raw', rec.deviceKey); } catch { exportable = false; }
  const dump = [...new Uint8Array(rec.sealed)].map((c) => String.fromCharCode(c)).join('') + JSON.stringify(localStorage);
  return { n: all.length, exportable, hasPw: dump.includes(P), hasPin: dump.includes(PIN), hasEntry: dump.includes('Bank') };
}, [P, PIN]);
if (audit.n !== 1 || audit.exportable || audit.hasPw || audit.hasPin || audit.hasEntry) throw new Error(`stored PIN data: ${JSON.stringify(audit)}`);
step('stored: one sealed record; no password, PIN or entries readable; device key can\'t be exported');

// Lock → the PIN box is shown, typing 4 characters unlocks on its own
await page.keyboard.press('Control+l');
await page.waitForSelector('.unlock .pin-part:not([hidden])');
if (await page.locator('.unlock .pw-part:not([hidden])').count()) throw new Error('password shown alongside the PIN box');
for (const other of ['k7q2', 'K7Q2']) { // same letters, other case: not the PIN
  await page.locator('.unlock .pin-input').fill(other);
  await page.waitForSelector('.unlock .error-text >> text=Wrong PIN');
}
await page.locator('.unlock .pin-input').pressSequentially(PIN);
await page.waitForSelector('.vault');
if (!(await page.locator('.entry').filter({ hasText: 'Bank' }).count())) throw new Error('entries missing after PIN unlock');
step('PIN is case-sensitive (k7q2 and K7Q2 refused, K7q2 opens), no button needed');

// Master password is one tap away
await page.keyboard.press('Control+l');
await page.waitForSelector('.unlock .pin-part:not([hidden])');
await page.getByRole('button', { name: 'Use master password instead' }).click();
await page.waitForSelector('.unlock .pw-part:not([hidden])');
await page.locator('.unlock .pw-wrap input').fill(P);
await page.getByRole('button', { name: 'Unlock', exact: true }).click();
await page.waitForSelector('.vault');
step('"Use master password instead" works from the PIN screen');

// Reopen from "Your vaults" with the PIN
await page.getByTitle('Menu', { exact: true }).click();
await page.getByRole('button', { name: /^Close (vault|all vaults)/ }).click();
await page.locator('.recent-open').filter({ hasText: 'My Vault' }).first().click();
await page.locator('.unlock .pin-input').fill(PIN);
await page.waitForSelector('.vault');
step('vault reopened from "Your vaults" with the PIN');

// Wrong PINs: tries count down, a right PIN resets them, 5 in a row turn PIN unlock off
const wrong = async (pin, expect) => {
  await page.locator('.unlock .pin-input').fill(pin);
  await page.waitForSelector(`.unlock .error-text >> text=${expect}`);
};
await page.keyboard.press('Control+l');
await page.waitForSelector('.unlock .pin-part:not([hidden])');
await wrong('AAA1', '4 tries left');
await wrong('AAA2', '3 tries left');
await page.locator('.unlock .pin-input').fill(PIN);
await page.waitForSelector('.vault');
await page.keyboard.press('Control+l');
await page.waitForSelector('.unlock .pin-part:not([hidden])');
await wrong('BBB1', '4 tries left'); // reset after the right PIN
await wrong('BBB2', '3 tries left');
await wrong('BBB3', '2 tries left');
await wrong('BBB4', '1 try left');
await page.locator('.unlock .pin-input').fill('BBB5');
await page.waitForSelector('.unlock .pw-part:not([hidden])');
await page.waitForSelector('.unlock .error-text >> text=Too many wrong PINs');
const left = await page.evaluate(() => new Promise((r) => { const q = indexedDB.open('mxpass-pin'); q.onsuccess = () => { const g = q.result.transaction('keys').objectStore('keys').count(); g.onsuccess = () => r(g.result); }; }));
if (left !== 0) throw new Error('PIN record kept after 5 wrong PINs');
await page.locator('.unlock .pw-wrap input').fill(P);
await page.getByRole('button', { name: 'Unlock', exact: true }).click();
await page.waitForSelector('.vault');
await page.keyboard.press('Control+l');
await page.waitForSelector('.unlock .pw-part:not([hidden])');
if (await page.locator('.unlock .pin-part:not([hidden])').count()) throw new Error('PIN still offered after being turned off');
await page.locator('.unlock .pw-wrap input').fill(P);
await page.getByRole('button', { name: 'Unlock', exact: true }).click();
await page.waitForSelector('.vault');
step('wrong PINs count down (reset by a right one); 5 in a row delete the PIN, password needed');

// Change PIN, then turn off
await openPinDialog();
await page.locator('.modal .pin-input').nth(0).fill('M4X9');
await page.locator('.modal .pin-input').nth(1).fill('M4X9');
await page.getByRole('button', { name: 'Turn on' }).click();
await page.waitForSelector('.toast >> text=PIN unlock is on');
await openPinDialog();
await page.locator('.modal .pin-input').nth(0).fill('R8T5');
await page.locator('.modal .pin-input').nth(1).fill('R8T5');
await page.getByRole('button', { name: 'Change PIN' }).click();
await page.waitForSelector('.toast >> text=PIN changed');
await page.keyboard.press('Control+l');
await page.locator('.unlock .pin-input').fill('M4X9');
await page.waitForSelector('.unlock .error-text >> text=Wrong PIN');
await page.locator('.unlock .pin-input').fill('R8T5');
await page.waitForSelector('.vault');
await openPinDialog();
await page.getByRole('button', { name: 'Turn off' }).click();
await page.waitForSelector('.toast >> text=PIN unlock turned off');
await page.keyboard.press('Control+l');
await page.waitForSelector('.unlock .pw-part:not([hidden])');
await page.waitForTimeout(400);
if (await page.locator('.unlock .pin-part:not([hidden])').count()) throw new Error('PIN still offered after Turn off');
step('PIN changed (old one stops working), then turned off: only the password is offered');

// A PIN saved by the earlier version (before case-sensitivity): any case works once, then it locks to
// exactly what was typed. (Simulated by setting an all-capitals PIN and removing the record's version.)
await page.locator('.unlock .pw-wrap input').fill(P);
await page.getByRole('button', { name: 'Unlock', exact: true }).click();
await page.waitForSelector('.vault');
await openPinDialog();
await page.locator('.modal .pin-input').nth(0).fill('M4X9');
await page.locator('.modal .pin-input').nth(1).fill('M4X9');
await page.getByRole('button', { name: 'Turn on' }).click();
await page.waitForSelector('.modal', { state: 'detached' });
await page.waitForFunction(() => new Promise((r) => { const q = indexedDB.open('mxpass-pin'); q.onsuccess = () => { const g = q.result.transaction('keys').objectStore('keys').count(); g.onsuccess = () => r(g.result === 1); }; }));
const changed = await page.evaluate(() => new Promise((resolve, reject) => {
  const q = indexedDB.open('mxpass-pin');
  q.onsuccess = () => {
    const tx = q.result.transaction('keys', 'readwrite');
    const st = tx.objectStore('keys');
    let n = 0;
    st.openCursor().onsuccess = (e) => {
      const c = e.target.result;
      if (!c) return;
      const rec = { ...c.value }; delete rec.v; c.update(rec); n++; c.continue();
    };
    tx.oncomplete = () => resolve(n);
    tx.onerror = () => reject(tx.error);
  };
}));
if (changed !== 1) throw new Error(`expected one PIN record, changed ${changed}`);
await openPinDialog();
await page.waitForSelector('.modal >> text=before PINs became case-sensitive');
await page.getByRole('button', { name: 'Close', exact: true }).last().click();
await page.keyboard.press('Control+l');
await page.locator('.unlock .pin-input').fill('m4X9');
await page.waitForSelector('.vault');
await page.waitForSelector('.toast >> text=now case-sensitive');
await page.keyboard.press('Control+l');
await page.locator('.unlock .pin-input').fill('M4X9');
await page.waitForSelector('.unlock .error-text >> text=Wrong PIN');
await page.locator('.unlock .pin-input').fill('m4X9');
await page.waitForSelector('.vault');
await openPinDialog();
await page.getByRole('button', { name: 'Turn off' }).click();
await page.waitForSelector('.toast >> text=PIN unlock turned off');
await page.keyboard.press('Control+l');
step('old (any-case) PIN keeps working once, then locks to exactly what was typed');

// Nothing left of fingerprint unlock in the app
await page.locator('.unlock .pw-wrap input').fill(P);
await page.getByRole('button', { name: 'Unlock', exact: true }).click();
await page.waitForSelector('.vault');
await page.getByTitle('Menu', { exact: true }).click();
const menu = await page.locator('body').innerText();
if (/fingerprint|face unlock/i.test(menu)) throw new Error('fingerprint still mentioned in the menu');
step('no fingerprint / face unlock anywhere in the menu');

await ctx.close();
console.log('errors:', errors.length ? errors : 'none');
await browser.close(); srv.close();
if (errors.length) process.exit(1);
console.log('PIN E2E PASSED');
