// MEGA (mega.nz).
//
// MEGA has no "Sign in with MEGA" for other apps, so the person types their MEGA email and password into
// MXPass. Their password never leaves this device: megajs (the MEGA library) turns it into keys right here,
// and MEGA's servers only receive a login proof made from it, exactly like on mega.nz itself. Nothing goes
// to MXPass or Markmix Digital. The password isn't kept: after sign-in, only MEGA's session (a session ID
// and the account key) is kept on this device, like the sign-in tokens of the other services. Disconnect
// signs this device out at MEGA, which makes that session useless.
//
// Files: every upload to MEGA makes a new file with a new ID. So MXPass identifies a vault by its folder
// and name ("folderId:name"), which stays the same across saves, and uses the current file's ID as its
// revision. A save uploads the new file first, then moves the old one to MEGA's Rubbish Bin (you can
// restore it from there).
//
// Changes from other devices arrive over MEGA's own live connection (keepalive), so watch() answers as
// soon as the vault changes elsewhere.
import { CloudError } from './errors.js';
import { http } from './net.js';

let lib = null;
/** Tests can swap in a stand-in for megajs. */
export function _setMegaLib(l) { lib = l; live.clear(); }
const loadLib = async () => (lib ||= await import('megajs'));

const megaFetch = (url, opts = {}) => {
  const { agent: _a, ...rest } = opts;
  return http(url, { ...rest, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
};

const kdbx = (name) => /\.kdbx$/i.test(name || '');

/** Turn MEGA's error codes into messages people understand. */
export function megaError(e) {
  if (e instanceof CloudError) return e;
  const m = String(e?.message || e || '');
  if (/EMFAREQUIRED|\(-26\)/.test(m)) return new CloudError('Enter the 6-digit code from your authenticator app (your MEGA account uses two-factor sign-in).', 'mfa');
  if (/invalid credentials|ENOENT \(-9\)|EINCOMPLETE|\(-9\)/i.test(m)) return new CloudError('Wrong MEGA email or password.', 'auth');
  if (/ESID|\(-15\)/.test(m)) return new CloudError('MEGA sign-in expired. Reconnect to continue.', 'auth');
  if (/EBLOCKED|\(-16\)/.test(m)) return new CloudError('This MEGA account is blocked. Check it on mega.nz.', 'auth');
  if (/EOVERQUOTA|\(-17\)/.test(m)) return new CloudError('Your MEGA storage or transfer allowance is used up. Free some space or wait a few hours.', 'error');
  if (/ETEMPUNAVAIL|EAGAIN|\(-3\)|\(-18\)/.test(m)) return new CloudError('MEGA is busy right now. Try again in a moment.', 'offline');
  if (e instanceof TypeError || /network|fetch|Failed to/i.test(m)) return new CloudError(navigator?.onLine === false ? 'You are offline.' : 'MEGA could not be reached. Check your internet connection.', 'offline');
  return new CloudError(`MEGA: ${m || 'something went wrong'}`, 'error');
}

/** Keep only what's needed to sign back in (no password: megajs has already erased it). */
function sessionOf(storage) {
  const j = storage.toJSON();
  return { key: j.key, sid: j.sid, name: j.name || '', user: j.user || '' };
}

// One live MEGA connection per account, shared by everything on this page.
const live = new Map();
async function storageFor(rec) {
  if (!rec.session?.sid) throw new CloudError('MEGA is not connected. Connect it in Settings → Cloud sync.', 'auth');
  if (!live.has(rec.acct)) {
    const p = (async () => {
      const { Storage } = await loadLib();
      const s = Storage.fromJSON({ ...rec.session, options: { keepalive: true } });
      s.api.fetch = megaFetch;
      await s.ready;
      await s.reload(true);
      return s;
    })();
    live.set(rec.acct, p);
    p.catch(() => live.delete(rec.acct));
  }
  try { return await live.get(rec.acct); } catch (e) { throw megaError(e); }
}

/** Is this node in the person's own Cloud Drive (not the Rubbish Bin or Inbox)? */
function inDrive(storage, node) {
  for (let n = node.parent, i = 0; n && i < 100; n = n.parent, i++) if (n === storage.root) return true;
  return false;
}
function pathOf(storage, node) {
  const parts = [];
  for (let n = node; n && n !== storage.root && parts.length < 100; n = n.parent) parts.unshift(n.name);
  return `/${parts.join('/')}`;
}
const idOf = (node) => `${node.parent.nodeId}:${node.name}`;
function parseId(id) {
  const i = String(id).indexOf(':');
  if (i < 1) throw new CloudError('File not found.', 'notfound');
  return { folder: id.slice(0, i), name: id.slice(i + 1) };
}
const newestFirst = (a, b) => (b.timestamp || 0) - (a.timestamp || 0);
/** Every file with this vault's name in its folder, newest first. */
function copiesOf(storage, id) {
  const { folder, name } = parseId(id);
  const dir = storage.files[folder];
  if (!dir?.directory || !(dir === storage.root || inDrive(storage, dir))) throw new CloudError('File not found.', 'notfound');
  const list = (dir.children || []).filter((n) => !n.directory && n.name === name).sort(newestFirst);
  if (!list.length) throw new CloudError('File not found.', 'notfound');
  return { dir, name, list };
}
function meta(storage, node) {
  return { id: idOf(node), name: node.name, path: pathOf(storage, node), modified: (node.timestamp || 0) * 1000, size: node.size || 0, rev: node.nodeId };
}
async function uploadTo(dir, name, data) {
  const bytes = new Uint8Array(data);
  try { return await dir.upload({ name, size: bytes.length }, bytes).complete; } catch (e) { throw megaError(e); }
}

export const mega = {
  /** Sign in with email + password (+ 2FA code). Returns the account record to keep; the password is not in it. */
  async signIn({ email, password, code }) {
    email = String(email || '').trim().toLowerCase();
    if (!email || !password) throw new CloudError('Enter your MEGA email and password.');
    const { Storage } = await loadLib();
    let s;
    try {
      s = new Storage({ email, password, secondFactorCode: code ? String(code).replace(/\s+/g, '') : undefined, keepalive: true, fetch: megaFetch });
      await s.ready;
    } catch (e) { throw megaError(e); }
    const rec = { provider: 'mega', acct: email, label: email, email, session: sessionOf(s) };
    live.set(email, Promise.resolve(s));
    return rec;
  },
  async whoami(rec) { return rec.email || rec.acct; },
  async list(rec) {
    const s = await storageFor(rec);
    const seen = new Map();
    for (const node of Object.values(s.files)) {
      if (node.directory || !kdbx(node.name) || !inDrive(s, node)) continue;
      const m = meta(s, node);
      const prev = seen.get(m.id);
      if (!prev || m.modified > prev.modified) seen.set(m.id, m);
    }
    return [...seen.values()];
  },
  async stat(rec, f) {
    const s = await storageFor(rec);
    return meta(s, copiesOf(s, f.id).list[0]);
  },
  async read(rec, f) {
    const s = await storageFor(rec);
    const node = copiesOf(s, f.id).list[0];
    try {
      const buf = await node.downloadBuffer();
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    } catch (e) { throw megaError(e); }
  },
  async write(rec, f, data, rev) {
    const s = await storageFor(rec);
    const { dir, name, list } = copiesOf(s, f.id);
    // MEGA has no "only replace this version": check right before uploading, like Google Drive.
    if (rev && list[0].nodeId !== rev) throw new CloudError('The file was changed somewhere else.', 'conflict');
    const fresh = await uploadTo(dir, name, data);
    // Old copies go to the Rubbish Bin (recoverable there), so the vault is one file again.
    await Promise.all(list.filter((n) => n !== fresh).map((n) => n.delete(false).catch(() => {})));
    return meta(s, fresh);
  },
  async create(rec, name, data) {
    const s = await storageFor(rec);
    const taken = new Set((s.root.children || []).map((n) => n.name));
    let final = name;
    for (let i = 2; taken.has(final) && i < 50; i++) final = name.replace(/(\.kdbx)?$/i, ` (${i})$1`);
    return meta(s, await uploadTo(s.root, final, data));
  },
  /** Wait (up to `seconds`) for this vault to change on another device. */
  async watch(rec, f, seconds) {
    const s = await storageFor(rec);
    const { folder, name } = parseId(f.id);
    return new Promise((resolve) => {
      const events = ['add', 'update', 'delete', 'move'];
      const done = (changes) => { clearTimeout(timer); for (const ev of events) s.removeListener(ev, on); resolve({ changes, backoff: 0 }); };
      const on = (node) => { if (node && node.name === name && (node.parent?.nodeId === folder || !node.parent)) done(true); };
      const timer = setTimeout(() => done(false), seconds * 1000);
      for (const ev of events) s.on(ev, on);
    });
  },
  /** Sign this device out at MEGA, so the kept session stops working. */
  async signOut(rec) {
    const p = live.get(rec.acct);
    live.delete(rec.acct);
    try {
      const s = p ? await p : rec.session?.sid ? await storageFor(rec).finally(() => live.delete(rec.acct)) : null;
      await s?.close();
    } catch { /* already signed out, or offline: the session is forgotten here either way */ }
  },
};
