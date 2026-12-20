// Update checks and feedback: the only two things MXPass ever sends over the network, and only to
// lordbismark.me (Markmix Digital's server). The Content-Security-Policy allows that one address and
// nothing else, so nothing on the page can reach any other server.
//
//  Update check (off until the user says yes): at most once a day, asks for the newest version and sends
//  only this app's version and platform, e.g. "1.6.2, android". No ID, no vault data, no file names.
//  The server adds one to that day's anonymous counter, so Markmix Digital can see roughly how many
//  installs are in use. The very first check from an install also counts it once as a new install.
//
//  Feedback: sends only what the user typed in the Feedback form (plus version and platform if they leave
//  that box ticked), to hello@lordbismark.me.
import { S, storeSettings, VERSION } from '../ui/common.js';
import { isAndroid, isDesktop } from './storage.js';

export const API = 'https://lordbismark.me/api/mxpass';
export const RELEASES = 'https://github.com/onebismark/onebismark-mxpass/releases/latest';
export const PLATFORM = isAndroid ? 'android' : isDesktop ? 'windows' : 'web';
const ELECTRON = !!window.mxpassNative;

const listeners = new Set();
export const state = { latest: null, available: false, checking: false, error: '' };
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const emit = () => { for (const fn of listeners) fn(state); };

const ls = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* unavailable */ } },
};

/** 1.10.0 > 1.9.3 */
export function newer(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
  return false;
}

/** Has the user been asked yet? null = not asked. */
export const asked = () => S.settings.updateCheck === true || S.settings.updateCheck === false;

export function setEnabled(on) {
  S.settings.updateCheck = !!on;
  storeSettings();
  if (on) check();
  else { state.latest = null; state.available = false; emit(); }
}

/** Ask the server for the newest version. Does nothing while update checks are off, unless manual. */
export async function check({ manual = false } = {}) {
  if (!manual && S.settings.updateCheck !== true) return null;
  if (state.checking) return null;
  const today = new Date().toISOString().slice(0, 10);
  const counted = ls.get('mxpass.updateDay') === today;
  if (!manual && counted && state.latest) return state.latest;
  // Counting only happens with update checks on, and once a day per install.
  const count = S.settings.updateCheck === true && !counted;
  const first = count && !ls.get('mxpass.installCounted');
  const q = new URLSearchParams({ platform: PLATFORM, v: VERSION, count: count ? '1' : '0', new: first ? '1' : '0' });
  // Marked before sending, so closing MXPass mid-request can never count the same install twice.
  if (count) { ls.set('mxpass.updateDay', today); if (first) ls.set('mxpass.installCounted', '1'); }
  state.checking = true; state.error = ''; emit();
  try {
    const res = await fetch(`${API}/latest?${q}`, { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
    if (!res.ok) throw new Error(`The update server answered ${res.status}`);
    const rel = await res.json();
    state.latest = rel;
    // The web version updates itself (service worker); the apps need a new download.
    state.available = PLATFORM !== 'web' && newer(rel.version, VERSION);
    return rel;
  } catch (e) {
    state.error = navigator.onLine === false ? 'You are offline.' : String(e?.message || e);
    return null;
  } finally {
    state.checking = false; emit();
  }
}

/** Check at start-up and every 6 hours while MXPass stays open (still counted at most once a day). */
export function start() {
  setTimeout(() => check(), 4000);
  setInterval(() => check(), 6 * 60 * 60 * 1000);
}

/** The right file for this device from the newest release. */
export function downloadUrl(rel = state.latest) {
  const f = rel?.files || {};
  if (PLATFORM === 'android') return f.android || rel?.url || RELEASES;
  if (PLATFORM === 'windows') return (ELECTRON ? f.windowsSetup : f.windowsTauri || f.windowsMsi) || rel?.url || RELEASES;
  return rel?.url || RELEASES;
}

export const KINDS = [['feedback', 'Feedback'], ['bug', 'Something is wrong'], ['question', 'Question'], ['idea', 'Feature idea']];

export async function sendFeedback({ kind, message, name, email, includeApp }) {
  const body = { kind, message, name, email, ...(includeApp ? { version: VERSION, platform: PLATFORM } : {}) };
  const res = await fetch(`${API}/feedback`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) throw new Error(data.error || `Could not send (error ${res.status}).`);
  return true;
}
