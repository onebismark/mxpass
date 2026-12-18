// Android app only (loaded on demand): autofill index and status.
//  - autofill: while a vault is unlocked, its logins are handed to the autofill service in memory;
//    locking clears them. Nothing is written to disk.
import { call, isAndroidApp } from './android.js';

// ---- status ----
let statusP = null;
export function status(fresh = false) {
  if (!isAndroidApp) return Promise.resolve({ autofillSupported: false, autofillEnabled: false });
  if (!statusP || fresh) statusP = call('status').catch(() => ({ autofillSupported: false, autofillEnabled: false }));
  return statusP;
}
export const openAutofillSettings = () => call('open_autofill_settings');
export const forgetAutofillApps = () => (isAndroidApp ? call('forget_apps').catch(() => {}) : Promise.resolve());

// ---- autofill index ----
const hostOf = (u) => {
  const s = String(u || '').trim();
  if (!s || /^androidapp:/i.test(s)) return null;
  try { return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`).hostname.toLowerCase() || null; } catch { return null; }
};
// KeePassDX / Keepass2Android conventions for app logins: an "androidapp://com.example" URL or an AndroidApp field.
const appOf = (u) => { const m = /^androidapp:\/\/([\w.]+)/i.exec(String(u || '').trim()); return m ? m[1] : null; };

/** The logins of the unlocked vaults, in the shape the autofill service wants. */
export function buildIndex(files, { getField, isInRecycleBin }) {
  const out = [];
  for (const f of files) {
    if (!f.db) continue;
    const walk = (g) => {
      if (isInRecycleBin(f.db, g)) return;
      for (const e of g.entries) {
        const user = getField(e, 'UserName') || '';
        const pass = getField(e, 'Password') || '';
        if (!user && !pass) continue;
        const urls = [getField(e, 'URL')];
        const apps = [];
        for (const [k] of e.fields) {
          if (/^(KP2A_URL|URL)[_ ]?\d*$/i.test(k) && k !== 'URL') urls.push(getField(e, k));
          if (/^AndroidApp/i.test(k)) apps.push(String(getField(e, k) || '').trim());
        }
        for (const u of urls) { const a = appOf(u); if (a) apps.push(a); }
        out.push({
          id: `${f.key}|${e.uuid.id}`,
          title: getField(e, 'Title') || '',
          user,
          pass,
          hosts: [...new Set(urls.map(hostOf).filter(Boolean))],
          apps: [...new Set(apps.filter(Boolean))],
        });
      }
      for (const sub of g.groups) walk(sub);
    };
    walk(f.db.getDefaultGroup());
  }
  return out;
}

let pushTimer = null;
/** Hand the unlocked vaults' logins to the autofill service (debounced). Empty → cleared. */
export function syncIndex(files, helpers) {
  if (!isAndroidApp) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    const open = files.filter((f) => f.db);
    if (!open.length) { clearIndex(); return; }
    call('set_index', { entries: buildIndex(open, helpers) }).catch(() => {});
  }, 600);
}
export function clearIndex() {
  if (!isAndroidApp) return;
  clearTimeout(pushTimer);
  call('clear_index').catch(() => {});
}
