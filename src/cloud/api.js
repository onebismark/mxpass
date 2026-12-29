// What the vault app can ask the cloud code to do. Web version: called through the connector page
// (bridge.js). Windows and Android apps: called directly (platform/cloud.js). Only encrypted .kdbx bytes,
// and for the optional breach check 5-character hash prefixes, ever leave the device.
import { accounts, accountFor, addMega, addWebdav, availableProviders, cancelSignIn, CloudError, PROV, sessionPasswords, startPick, startSignIn, waitPick, waitSignIn } from './providers.js';
import { http } from './net.js';

async function rec(provider, acct) {
  const r = await accountFor(provider, acct);
  if (r.provider === 'webdav' && r.session) {
    if (!sessionPasswords.has(r.acct)) throw new CloudError('Enter the WebDAV password again (it was not remembered).', 'auth');
    return { ...r, pass: sessionPasswords.get(r.acct) };
  }
  return r;
}

export const api = {
  async status() {
    const all = await accounts.all();
    return all.map((a) => ({ provider: a.provider, acct: a.acct, label: a.label, needsPassword: a.provider === 'webdav' && a.session && !sessionPasswords.has(a.acct) }));
  },
  async list(provider, acct) { return PROV[provider].list(await rec(provider, acct)); },
  async stat(provider, acct, id) { return PROV[provider].stat(await rec(provider, acct), { id }); },
  async read(provider, acct, id) {
    const r = await rec(provider, acct);
    // Revision first: if the file changes while downloading, the next save sees it and merges.
    const meta = await PROV[provider].stat(r, { id }).catch(() => null);
    const data = await PROV[provider].read(r, { id });
    return { data, meta };
  },
  async watch(provider, acct, id, seconds) {
    if (!PROV[provider].watch) throw new CloudError('Not supported', 'unsupported');
    return PROV[provider].watch(await rec(provider, acct), { id }, Math.min(Math.max(+seconds || 60, 30), 120));
  },
  async write(provider, acct, id, data, rev) { return PROV[provider].write(await rec(provider, acct), { id }, data, rev || null); },
  async create(provider, acct, name, data) { return PROV[provider].create(await rec(provider, acct), name, data); },
  async disconnect(provider, acct) {
    const r = await accounts.get(provider, acct).catch(() => null);
    if (r && PROV[provider]?.signOut) await PROV[provider].signOut(r);
    await accounts.remove(provider, acct); sessionPasswords.delete(acct); return true;
  },
  async disconnectAll() {
    for (const r of await accounts.all().catch(() => [])) if (PROV[r.provider]?.signOut) await PROV[r.provider].signOut(r);
    await accounts.clear(); sessionPasswords.clear(); return true;
  },
  async addMega(cfg) { return addMega(cfg); },
  async addWebdav(cfg) { return addWebdav(cfg); },
  async providers() { return availableProviders(); },
  async signInStart(provider) { return startSignIn(provider); },
  async signInWait(provider, state, verifier) { return waitSignIn(provider, state, verifier); },
  async signInCancel(state) { cancelSignIn(state); return true; },
  async pickStart(acct) { return startPick(acct); },
  async pickWait(acct, state) { return waitPick(acct, state); },
  async webdavPassword(acct, pass) { sessionPasswords.set(acct, pass); return true; },
  // Breach check (k-anonymity): only the first 5 hex characters of a password's SHA-1 are sent; the
  // service returns every known hash suffix in that range (padded), and matching happens in MXPass.
  async pwned(prefixes) {
    if (!Array.isArray(prefixes) || prefixes.length > 2000 || !prefixes.every((p) => /^[0-9A-F]{5}$/.test(p))) throw new CloudError('Invalid request');
    const out = {};
    let i = 0;
    const worker = async () => {
      while (i < prefixes.length) {
        const p = prefixes[i++];
        let res;
        for (let attempt = 0; attempt < 3; attempt++) {
          try { res = await http(`https://api.pwnedpasswords.com/range/${p}`, { headers: { 'Add-Padding': 'true' }, credentials: 'omit', referrerPolicy: 'no-referrer' }); } catch { res = null; }
          if (res?.ok) break;
          await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
        }
        if (!res?.ok) throw new CloudError(navigator.onLine === false ? 'You are offline.' : 'The breach check service could not be reached.', 'offline');
        out[p] = await res.text();
      }
    };
    await Promise.all(Array.from({ length: Math.min(6, prefixes.length) }, worker));
    return out;
  },
};

