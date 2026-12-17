// "Ask for the master password every N days" for fingerprint / face unlock (like Strongbox's expiry on
// convenience unlock). Fingerprint unlock keeps working only if the real master password was typed for
// this vault on this device within the last N days, so the password stays in your head and a device
// that's been unlockable by someone else's fingerprint for weeks doesn't stay open forever.
// Stored on this device only: when each vault was last opened with its master password.

import { S, storeSettings } from '../ui/common.js';

const STORE = 'mxpass.bio-lastpw';
export const EXPIRY_CHOICES = [0, 1, 3, 7, 14, 30]; // days; 0 = never ask
export const DEFAULT_EXPIRY_DAYS = 14;

function read() {
  try { return JSON.parse(localStorage.getItem(STORE) || '{}') || {}; } catch { return {}; }
}
function write(map) {
  try { localStorage.setItem(STORE, JSON.stringify(map)); } catch { /* storage unavailable */ }
}

export function expiryDays() {
  const v = Number(S.settings.bioExpiryDays);
  return EXPIRY_CHOICES.includes(v) ? v : DEFAULT_EXPIRY_DAYS;
}
export function setExpiryDays(days) {
  S.settings.bioExpiryDays = EXPIRY_CHOICES.includes(Number(days)) ? Number(days) : DEFAULT_EXPIRY_DAYS;
  storeSettings();
}

/** Call after the vault was opened with its master password (not with a fingerprint). */
export function markPasswordUnlock(key) {
  if (!key) return;
  const map = read();
  map[key] = Date.now();
  write(map);
}

/** When this vault was last opened with its master password on this device (ms), or 0. */
export const lastPasswordUnlock = (key) => Number(read()[key]) || 0;

/** True when fingerprint unlock must wait until the master password is typed again. */
export function bioExpired(key, now = Date.now()) {
  const days = expiryDays();
  if (!days) return false;
  const last = lastPasswordUnlock(key);
  return !last || now - last > days * 86400000;
}

export function forget(key) {
  const map = read();
  if (key) delete map[key]; else for (const k of Object.keys(map)) delete map[k];
  write(map);
}

export const expiryLabel = (d) => (d === 0 ? 'Never' : d === 1 ? 'Every day' : `Every ${d} days`);
