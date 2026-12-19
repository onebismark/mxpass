// PIN unlock: open a vault on this device with a short PIN (4 letters or numbers) instead of the
// master password. Optional, per vault, per device; the master password always works too.
// Letters are case-sensitive: "LORD", "lord" and "Lord" are three different PINs.
//
// What's stored (on this device only, nothing is sent anywhere): the vault's master key parts
// (one-way hashes of the master password / key file, never the password itself), encrypted twice:
//   1. with a key derived from the PIN (PBKDF2-SHA256, 310,000 rounds, random salt), then
//   2. with a random AES-256 key that the browser keeps "non-extractable": it can use it, but nobody
//      (MXPass included) can read it out, so a copy of the stored data alone can't be attacked.
// A short PIN can only stay safe if guesses are limited: after MAX_TRIES wrong PINs in a row the stored
// key is deleted and the master password is needed again.

const DB = 'mxpass-pin';
const ROUNDS = 310000;
export const PIN_LENGTH = 4;
export const MAX_TRIES = 5;

function idb() {
  return new Promise((resolve, reject) => {
    const q = indexedDB.open(DB, 1);
    q.onupgradeneeded = () => q.result.createObjectStore('keys', { keyPath: 'key' });
    q.onsuccess = () => resolve(q.result);
    q.onerror = () => reject(q.error);
  });
}
async function tx(mode, fn) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const t = db.transaction('keys', mode);
    const r = fn(t.objectStore('keys'));
    t.oncomplete = () => resolve(r?.result);
    t.onerror = () => reject(t.error);
  });
}
const get = (key) => tx('readonly', (s) => s.get(key));
const put = (rec) => tx('readwrite', (s) => s.put(rec));

// Records saved before PINs became case-sensitive (no `v`) were derived from the upper-cased PIN.
const VERSION = 2;

/** Removes spaces and keeps the case; returns null unless it's exactly 4 letters/numbers. */
export function normalizePin(pin) {
  const p = String(pin ?? '').replace(/\s+/g, '');
  return /^[A-Za-z0-9]{4}$/.test(p) ? p : null;
}

/** Rejects PINs that are too easy to guess. Returns a reason, or null when it's fine. */
export function weakPin(pin) {
  const exact = normalizePin(pin);
  if (!exact) return 'Use exactly 4 letters or numbers.';
  // Judged ignoring case: aAaA and AbCd are as easy to guess as AAAA and ABCD.
  const p = exact.toUpperCase();
  if (/^(.)\1{3}$/.test(p)) return 'Don\'t use the same character four times.';
  const codes = [...p].map((c) => c.charCodeAt(0));
  const step = codes[1] - codes[0];
  if (Math.abs(step) === 1 && codes.every((c, i) => !i || c - codes[i - 1] === step)) return 'Don\'t use a simple sequence like 1234 or ABCD.';
  if (['0000', '1212', '1004', '2000', '6969', '1122', '1313', '4321', 'PASS', 'ABCD'].includes(p)) return 'That PIN is too common. Pick another.';
  return null;
}

async function pinKey(pin, salt) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(`mxpass-pin:${pin}`), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ROUNDS }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const enc = async (key, iv, data) => new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data));
const dec = async (key, iv, data) => new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data));

/** Is PIN unlock set up for this vault on this device? */
export async function has(key) {
  try { return !!(await get(key)); } catch { return false; }
}

/** Wrong PIN tries left before PIN unlock turns itself off. */
export async function triesLeft(key) {
  const r = await get(key).catch(() => null);
  return r ? Math.max(0, MAX_TRIES - (r.tries || 0)) : 0;
}

/**
 * Turns PIN unlock on (or changes the PIN) for a vault.
 * @param secrets { pw: Uint8Array|null, kf: Uint8Array|null } master key parts (hashes)
 */
export async function enable(key, name, secrets, pin) {
  const p = normalizePin(pin);
  if (!p) throw new Error('Use exactly 4 letters or numbers.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv1 = crypto.getRandomValues(new Uint8Array(12));
  const iv2 = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify({
    pw: secrets.pw ? [...secrets.pw] : null, kf: secrets.kf ? [...secrets.kf] : null,
  }));
  const inner = await enc(await pinKey(p, salt), iv1, plain);
  const deviceKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const sealed = await enc(deviceKey, iv2, inner);
  await put({ v: VERSION, key, name, salt, iv1, iv2, sealed, deviceKey, tries: 0, created: Date.now() });
}

/** True when this vault's PIN was set before PINs became case-sensitive. */
export async function isOldStyle(key) {
  const r = await get(key).catch(() => null);
  return !!r && r.v !== VERSION;
}

/** PIN → the vault's master key parts { pw, kf }. Counts wrong tries and turns itself off after too many. */
export async function unlock(key, pin) {
  const r = await get(key);
  if (!r) throw new Error('PIN unlock isn\'t set up for this vault on this device. Use your master password.');
  const p = normalizePin(pin);
  if (!p) throw new Error('Enter your 4-character PIN.');
  const inner = await dec(r.deviceKey, r.iv2, r.sealed);
  const old = r.v !== VERSION;
  let plain;
  try {
    plain = await dec(await pinKey(old ? p.toUpperCase() : p, r.salt), r.iv1, inner);
  } catch {
    const tries = (r.tries || 0) + 1;
    if (tries >= MAX_TRIES) {
      await remove(key);
      const e = new Error('Too many wrong PINs, so PIN unlock was turned off for this vault. Use your master password.');
      e.code = 'pin-locked';
      throw e;
    }
    await put({ ...r, tries });
    const left = MAX_TRIES - tries;
    const e = new Error(`Wrong PIN. ${left} ${left === 1 ? 'try' : 'tries'} left before PIN unlock turns off.`);
    e.code = 'pin-wrong';
    throw e;
  }
  const j = JSON.parse(new TextDecoder().decode(plain));
  const parts = { pw: j.pw ? new Uint8Array(j.pw) : null, kf: j.kf ? new Uint8Array(j.kf) : null };
  if (old) {
    // Saved before PINs were case-sensitive: from now on the PIN is exactly what was just typed.
    await enable(key, r.name, parts, p);
    parts.upgraded = true;
  } else if (r.tries) await put({ ...r, tries: 0 });
  return parts;
}

export const remove = (key) => tx('readwrite', (s) => s.delete(key));
export const removeAll = () => tx('readwrite', (s) => s.clear());

/** Old fingerprint-unlock data from earlier versions: delete it (the feature was removed). */
export function forgetOldFingerprintData() {
  try {
    indexedDB.deleteDatabase('mxpass-bio');
    localStorage.removeItem('mxpass.bio-lastpw');
  } catch { /* nothing to clean */ }
}
