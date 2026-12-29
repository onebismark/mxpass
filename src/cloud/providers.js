// Cloud providers. Web version: runs only in the connector page (cloud.html). Apps: runs in the app and
// talks through the app's own HTTP client (see net.js). Either way it only moves encrypted .kdbx bytes.
// Sign-in tokens and WebDAV passwords are kept on this device (IndexedDB). Tokens go only to the provider
// they belong to, and, when a sign-in needs renewing, to MXPass's sign-in helper (config.js BROKER),
// which adds the app secret and passes the new token straight back without keeping anything.
import { BROKER, PROVIDERS } from './config.js';
import { http } from './net.js';
import { mega } from './mega.js';

// ---------- token store ----------
const DB = 'mxpass-cloud';
function idb() {
  return new Promise((resolve, reject) => {
    const q = indexedDB.open(DB, 1);
    q.onupgradeneeded = () => q.result.createObjectStore('accounts', { keyPath: 'key' });
    q.onsuccess = () => resolve(q.result);
    q.onerror = () => reject(q.error);
  });
}
async function tx(mode, fn) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const t = db.transaction('accounts', mode);
    const r = fn(t.objectStore('accounts'));
    t.oncomplete = () => resolve(r?.result);
    t.onerror = () => reject(t.error);
  });
}
export const accounts = {
  all: () => tx('readonly', (s) => s.getAll()),
  get: (provider, acct = 'default') => tx('readonly', (s) => s.get(`${provider}:${acct}`)),
  put: (rec) => tx('readwrite', (s) => s.put({ ...rec, key: `${rec.provider}:${rec.acct}` })),
  remove: (provider, acct = 'default') => tx('readwrite', (s) => s.delete(`${provider}:${acct}`)),
  clear: () => tx('readwrite', (s) => s.clear()),
};

// ---------- helpers ----------
import { CloudError } from './errors.js';
export { CloudError };
const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const rand = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));
// Dropbox-API-Arg must be ASCII: escape everything else as \uXXXX.
const asciiJson = (o) => JSON.stringify(o).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
const basic = (user, pass) => `Basic ${btoa(String.fromCharCode(...new TextEncoder().encode(`${user}:${pass}`)))}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** fetch with automatic retries for brief network hiccups, rate limits and server errors. */
async function request(url, opts = {}, what = 'Request') {
  let res;
  for (let attempt = 0; ; attempt++) {
    try { res = await http(url, { ...opts, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' }); } catch {
      if (navigator.onLine !== false && attempt < 2) { await sleep(800 * (attempt + 1)); continue; }
      throw new CloudError(navigator.onLine === false ? 'You are offline.' : `${what} failed: the server could not be reached (network or CORS).`, 'offline');
    }
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      const wait = Math.min(10000, (+res.headers.get('Retry-After') || 0) * 1000 || 1000 * 2 ** attempt);
      await sleep(wait);
      continue;
    }
    break;
  }
  if (res.status === 401) throw new CloudError('Sign-in expired. Reconnect this account.', 'auth');
  if (res.status === 412) throw new CloudError('The file was changed somewhere else.', 'conflict');
  if (res.status === 409) {
    const t = await res.clone().text().catch(() => '');
    if (/not_found/.test(t)) throw new CloudError('File not found.', 'notfound');
    if (/conflict/.test(t)) throw new CloudError('The file was changed somewhere else.', 'conflict');
  }
  if (res.status === 404) throw new CloudError('File not found.', 'notfound');
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.text()).slice(0, 200); } catch { /* ignore */ }
    throw new CloudError(`${what} failed (${res.status}) ${detail}`.trim(), res.status === 403 ? 'auth' : 'error');
  }
  return res;
}
const form = (o) => new URLSearchParams(o);
const kdbx = (name) => /\.kdbx$/i.test(name || '');

// ---------- sign-in ----------
// 1. startSignIn: make a random state + PKCE pair, ask the sign-in helper for the provider's sign-in page.
// 2. The person signs in on that page (a browser tab, or the phone's browser).
// 3. waitSignIn: ask the helper every 2 seconds until the sign-in is there, then keep the tokens here.
// The one-time code is useless without the PKCE verifier, which never leaves this device until it's used.
async function broker(path, opts = {}) {
  let res;
  try { res = await fetch(`${BROKER}/${path}`, { ...opts, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' }); } catch {
    throw new CloudError(navigator.onLine === false ? 'You are offline.' : 'MXPass\'s sign-in helper could not be reached. Check your internet connection.', 'offline');
  }
  const j = await res.json().catch(() => ({}));
  return { res, j };
}

/** Which providers can be connected right now (those set up on the sign-in helper), plus WebDAV.
 *  'gdrive-picker' is listed too when choosing existing Drive files is switched on. */
export async function availableProviders() {
  const { res, j } = await broker('providers');
  if (!res.ok) throw new CloudError(j.error || 'Could not load the list of cloud services.', 'offline');
  return [...(j.providers || []).filter((p) => PROVIDERS[p]), 'mega', 'webdav', ...(j.gdrivePicker ? ['gdrive-picker'] : [])];
}

// ---------- Google Drive: hand MXPass a vault that's already in Drive ----------
// With drive.file, MXPass only sees files it created or that the person picks in Google's own file picker.
// startPick: a page on the sign-in helper shows Google's picker, given this account's token and a random
// state in the address's #fragment (never sent to any server). waitPick: collect the picked file IDs.
export async function startPick(acct) {
  const rec = await accountFor('gdrive', acct);
  if (!rec) throw new CloudError('Google Drive is not connected.', 'auth');
  const tok = await token(rec);
  const state = `gdrive.${rand(32)}`;
  return { url: `${BROKER}/picker#${form({ state, token: tok })}`, state };
}
export async function waitPick(acct, state) {
  let cancelled = false;
  waiting.set(state, () => { cancelled = true; });
  try {
    const until = Date.now() + 10 * 60_000;
    while (Date.now() < until) {
      if (cancelled) throw new CloudError('cancelled', 'cancelled');
      let r;
      try { r = await broker('pickresult', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ state }) }); } catch (e) {
        if (e.code === 'offline') { await sleep(3000); continue; }
        throw e;
      }
      if (r.res.status === 202) { await sleep(document.visibilityState === 'visible' ? 1500 : 3000); continue; }
      if (!r.res.ok) throw new CloudError(r.j.error || 'Could not get the chosen vault.', 'error');
      if (r.j.cancelled) throw new CloudError('cancelled', 'cancelled');
      const rec = await accountFor('gdrive', acct);
      const out = [];
      for (const f of r.j.files || []) out.push(await PROV.gdrive.stat(rec, { id: f.id }));
      return out;
    }
    throw new CloudError('Choosing a vault timed out. Please try again.', 'timeout');
  } finally {
    waiting.delete(state);
  }
}

export async function startSignIn(provider) {
  if (!PROVIDERS[provider]?.oauth) throw new CloudError('Unknown cloud service');
  const state = `${provider}.${rand(32)}`;
  const verifier = rand(48);
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const { res, j } = await broker(`start?${form({ state, challenge })}`);
  if (!res.ok) throw new CloudError(j.code === 'setup' ? `${PROVIDERS[provider].name} isn't available yet.` : j.error || 'Could not start signing in.', j.code || 'error');
  return { url: j.url, state, verifier };
}

const waiting = new Map();
export function cancelSignIn(state) { waiting.get(state)?.(); }

/** Wait (up to 10 minutes) for the person to finish signing in, then save the account. */
export async function waitSignIn(provider, state, verifier) {
  let cancelled = false;
  waiting.set(state, () => { cancelled = true; });
  try {
    const until = Date.now() + 10 * 60_000;
    while (Date.now() < until) {
      if (cancelled) throw new CloudError('cancelled', 'cancelled');
      let r;
      try { r = await broker('finish', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ state, verifier }) }); } catch (e) {
        if (e.code === 'offline') { await sleep(3000); continue; } // keep waiting through brief drops
        throw e;
      }
      if (r.res.status === 202) { await sleep(document.visibilityState === 'visible' ? 2000 : 4000); continue; }
      if (!r.res.ok) throw new CloudError(r.j.error || 'Sign-in failed.', r.j.code === 'cancelled' ? 'denied' : 'error');
      const tok = r.j;
      const rec = { provider, acct: 'default', token: tok.access_token, refresh: tok.refresh_token || null, expires: Date.now() + (tok.expires_in || 3600) * 1000 - 60000 };
      rec.label = await PROV[provider].whoami(rec).catch(() => PROVIDERS[provider].name);
      await accounts.put(rec);
      return { provider, label: rec.label };
    }
    throw new CloudError('Sign-in timed out. Please try again.', 'timeout');
  } finally {
    waiting.delete(state);
  }
}

async function token(rec) {
  if (rec.token && Date.now() < rec.expires) return rec.token;
  const name = PROVIDERS[rec.provider].name;
  if (!rec.refresh) throw new CloudError(`${name} sign-in expired. Reconnect to continue.`, 'auth');
  const { res, j } = await broker('refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider: rec.provider, refresh_token: rec.refresh }) });
  if (!res.ok) throw new CloudError(j.code === 'auth' ? `${name} sign-in expired. Reconnect to continue.` : j.error || 'Could not renew the sign-in.', j.code === 'auth' ? 'auth' : 'offline');
  Object.assign(rec, { token: j.access_token, refresh: j.refresh_token || rec.refresh, expires: Date.now() + (j.expires_in || 3600) * 1000 - 60000 });
  await accounts.put(rec);
  return rec.token;
}
const bearer = async (rec) => ({ Authorization: `Bearer ${await token(rec)}` });

// ---------- providers ----------
// Each returns files as { id, name, path, modified (ms), size } and handles reads/writes by id.
const DBX = 'https://api.dropboxapi.com/2';
const DBXC = 'https://content.dropboxapi.com/2';
const DBXN = 'https://notify.dropboxapi.com/2';
const dropbox = {
  async whoami(rec) {
    const r = await request(`${DBX}/users/get_current_account`, { method: 'POST', headers: await bearer(rec) }, 'Dropbox');
    return (await r.json()).email || 'Dropbox';
  },
  meta: (m) => ({ id: m.id, name: m.name, path: m.path_display, modified: Date.parse(m.server_modified), size: m.size, rev: m.rev }),
  async list(rec) {
    const out = [];
    let r = await (await request(`${DBX}/files/list_folder`, { method: 'POST', headers: { ...(await bearer(rec)), 'Content-Type': 'application/json' }, body: JSON.stringify({ path: '', recursive: true, limit: 2000 }) }, 'Dropbox')).json();
    for (let page = 0; ; page++) {
      for (const m of r.entries) if (m['.tag'] === 'file' && kdbx(m.name)) out.push(this.meta(m));
      if (!r.has_more || page > 8) break;
      r = await (await request(`${DBX}/files/list_folder/continue`, { method: 'POST', headers: { ...(await bearer(rec)), 'Content-Type': 'application/json' }, body: JSON.stringify({ cursor: r.cursor }) }, 'Dropbox')).json();
    }
    return out;
  },
  async stat(rec, f) {
    const r = await request(`${DBX}/files/get_metadata`, { method: 'POST', headers: { ...(await bearer(rec)), 'Content-Type': 'application/json' }, body: JSON.stringify({ path: f.id }) }, 'Dropbox');
    return this.meta(await r.json());
  },
  async read(rec, f) {
    const r = await request(`${DBXC}/files/download`, { method: 'POST', headers: { ...(await bearer(rec)), 'Dropbox-API-Arg': asciiJson({ path: f.id }) } }, 'Downloading from Dropbox');
    return r.arrayBuffer();
  },
  async upload(rec, path, data, mode) {
    const r = await request(`${DBXC}/files/upload`, { method: 'POST', headers: { ...(await bearer(rec)), 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': asciiJson({ path, mode, autorename: mode === 'add', mute: true, strict_conflict: typeof mode === 'object' }) }, body: data }, 'Uploading to Dropbox');
    return this.meta(await r.json());
  },
  // With a known revision, Dropbox only accepts the upload if nobody changed the file meanwhile.
  write(rec, f, data, rev) { return this.upload(rec, f.id, data, rev ? { '.tag': 'update', update: rev } : 'overwrite'); },
  create(rec, name, data) { return this.upload(rec, `/${name}`, data, 'add'); },
  // Instant change notices: a cursor for the vault's folder, then one "long poll" request to Dropbox's
  // notify server that answers as soon as anything in that folder changes (or after `seconds`).
  async watch(rec, f, seconds) {
    const st = await this.stat(rec, f);
    const folder = st.path.slice(0, st.path.lastIndexOf('/'));
    const c = await (await request(`${DBX}/files/list_folder/get_latest_cursor`, { method: 'POST', headers: { ...(await bearer(rec)), 'Content-Type': 'application/json' }, body: JSON.stringify({ path: folder, recursive: false }) }, 'Dropbox')).json();
    const r = await (await request(`${DBXN}/files/list_folder/longpoll`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cursor: c.cursor, timeout: seconds }) }, 'Dropbox')).json();
    return { changes: !!r.changes, backoff: +r.backoff || 0 };
  },
};

// Google Drive uses the drive.file permission: MXPass sees only files it created or opened, nothing else.
const GD = 'https://www.googleapis.com/drive/v3';
const GDU = 'https://www.googleapis.com/upload/drive/v3';
const gdrive = {
  async whoami(rec) {
    const r = await request(`${GD}/about?fields=user(emailAddress)`, { headers: await bearer(rec) }, 'Google Drive');
    return (await r.json()).user?.emailAddress || 'Google Drive';
  },
  meta: (m) => ({ id: m.id, name: m.name, path: m.name, modified: Date.parse(m.modifiedTime), size: +m.size || 0, rev: m.version ? String(m.version) : m.modifiedTime }),
  async list(rec) {
    const out = [];
    let pageToken = '';
    for (let page = 0; page < 10; page++) {
      const q = form({ q: "name contains '.kdbx' and trashed = false", fields: 'nextPageToken,files(id,name,modifiedTime,size,version)', pageSize: '200', spaces: 'drive', ...(pageToken ? { pageToken } : {}) });
      const r = await (await request(`${GD}/files?${q}`, { headers: await bearer(rec) }, 'Google Drive')).json();
      for (const m of r.files || []) if (kdbx(m.name)) out.push(this.meta(m));
      if (!(pageToken = r.nextPageToken)) break;
    }
    return out;
  },
  async stat(rec, f) {
    return this.meta(await (await request(`${GD}/files/${encodeURIComponent(f.id)}?fields=id,name,modifiedTime,size,version`, { headers: await bearer(rec) }, 'Google Drive')).json());
  },
  async read(rec, f) {
    return (await request(`${GD}/files/${encodeURIComponent(f.id)}?alt=media`, { headers: await bearer(rec) }, 'Downloading from Google Drive')).arrayBuffer();
  },
  async write(rec, f, data, rev) {
    // Drive has no conditional upload: check the version right before writing.
    if (rev && (await this.stat(rec, f)).rev !== rev) throw new CloudError('The file was changed somewhere else.', 'conflict');
    const r = await request(`${GDU}/files/${encodeURIComponent(f.id)}?uploadType=media&fields=id,name,modifiedTime,size,version`, { method: 'PATCH', headers: { ...(await bearer(rec)), 'Content-Type': 'application/octet-stream' }, body: data }, 'Uploading to Google Drive');
    return this.meta(await r.json());
  },
  async create(rec, name, data) {
    const boundary = `mxpass${rand(8)}`;
    const head = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, mimeType: 'application/octet-stream' })}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`;
    const enc = new TextEncoder();
    const parts = [enc.encode(head), new Uint8Array(data), enc.encode(`\r\n--${boundary}--`)];
    const body = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let off = 0;
    for (const p of parts) { body.set(p, off); off += p.length; }
    const r = await request(`${GDU}/files?uploadType=multipart&fields=id,name,modifiedTime,size,version`, { method: 'POST', headers: { ...(await bearer(rec)), 'Content-Type': `multipart/related; boundary=${boundary}` }, body }, 'Uploading to Google Drive');
    return this.meta(await r.json());
  },
};

const MS = 'https://graph.microsoft.com/v1.0/me/drive';
const onedrive = {
  async whoami(rec) {
    const r = await request('https://graph.microsoft.com/v1.0/me?$select=userPrincipalName,mail', { headers: await bearer(rec) }, 'OneDrive');
    const j = await r.json();
    return j.mail || j.userPrincipalName || 'OneDrive';
  },
  meta: (m) => ({ id: m.id, name: m.name, path: `${(m.parentReference?.path || '').replace(/^\/drive\/root:?/, '')}/${m.name}`, modified: Date.parse(m.lastModifiedDateTime), size: m.size, rev: m.eTag }),
  async list(rec) {
    const out = [];
    let url = `${MS}/root/search(q='.kdbx')?$select=id,name,size,lastModifiedDateTime,parentReference,file,cTag,eTag&$top=200`;
    for (let page = 0; url && page < 10; page++) {
      const r = await (await request(url, { headers: await bearer(rec) }, 'OneDrive')).json();
      for (const m of r.value || []) if (m.file && kdbx(m.name)) out.push(this.meta(m));
      url = r['@odata.nextLink'];
    }
    return out;
  },
  async stat(rec, f) {
    return this.meta(await (await request(`${MS}/items/${encodeURIComponent(f.id)}?$select=id,name,size,lastModifiedDateTime,parentReference,cTag,eTag`, { headers: await bearer(rec) }, 'OneDrive')).json());
  },
  async read(rec, f) {
    return (await request(`${MS}/items/${encodeURIComponent(f.id)}/content`, { headers: await bearer(rec) }, 'Downloading from OneDrive')).arrayBuffer();
  },
  async write(rec, f, data, rev) {
    // If-Match: OneDrive refuses the upload (412) if the file changed since we read it.
    const r = await request(`${MS}/items/${encodeURIComponent(f.id)}/content`, { method: 'PUT', headers: { ...(await bearer(rec)), 'Content-Type': 'application/octet-stream', ...(rev ? { 'If-Match': rev } : {}) }, body: data }, 'Uploading to OneDrive');
    return this.meta(await r.json());
  },
  async create(rec, name, data) {
    const r = await request(`${MS}/root:/${encodeURIComponent(name)}:/content?@microsoft.graph.conflictBehavior=rename`, { method: 'PUT', headers: { ...(await bearer(rec)), 'Content-Type': 'application/octet-stream' }, body: data }, 'Uploading to OneDrive');
    return this.meta(await r.json());
  },
};

// WebDAV (Nextcloud, ownCloud, Synology, Apache…). In the web version the server must allow CORS from
// this site; the Windows and Android apps don't need that.
const webdav = {
  auth: (rec) => (rec.user ? { Authorization: basic(rec.user, rec.pass || '') } : {}),
  folder: (rec) => (kdbx(rec.url) ? rec.url.replace(/[^/]*$/, '') : rec.url.replace(/\/?$/, '/')),
  async list(rec) {
    if (kdbx(rec.url)) return [await this.stat(rec, { id: rec.url })];
    const r = await request(this.folder(rec), { method: 'PROPFIND', headers: { ...this.auth(rec), Depth: '1', 'Content-Type': 'application/xml' }, body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:getlastmodified/><d:getcontentlength/><d:resourcetype/></d:prop></d:propfind>' }, 'WebDAV');
    const doc = new DOMParser().parseFromString(await r.text(), 'application/xml');
    const out = [];
    for (const resp of doc.getElementsByTagNameNS('DAV:', 'response')) {
      const href = resp.getElementsByTagNameNS('DAV:', 'href')[0]?.textContent || '';
      if (resp.getElementsByTagNameNS('DAV:', 'collection').length) continue;
      const url = new URL(href, this.folder(rec)).href;
      const name = decodeURIComponent(url.split('/').pop());
      if (!kdbx(name)) continue;
      const lm = resp.getElementsByTagNameNS('DAV:', 'getlastmodified')[0]?.textContent;
      out.push({ id: url, name, path: decodeURIComponent(new URL(url).pathname), modified: lm ? Date.parse(lm) : 0, size: +(resp.getElementsByTagNameNS('DAV:', 'getcontentlength')[0]?.textContent || 0) });
    }
    return out;
  },
  async stat(rec, f) {
    const r = await request(f.id, { method: 'HEAD', headers: this.auth(rec) }, 'WebDAV');
    const name = decodeURIComponent(f.id.split('/').pop());
    const lm = r.headers.get('Last-Modified') || '';
    return { id: f.id, name, path: decodeURIComponent(new URL(f.id).pathname), modified: Date.parse(lm) || 0, size: +(r.headers.get('Content-Length') || 0), rev: r.headers.get('ETag') || lm || null };
  },
  async read(rec, f) {
    return (await request(f.id, { headers: this.auth(rec) }, 'Downloading from WebDAV')).arrayBuffer();
  },
  async write(rec, f, data, rev) {
    // Use If-Match when the server gives ETags; otherwise compare right before writing.
    const etag = rev && /^(W\/)?"/.test(rev) ? rev : null;
    if (rev && !etag && (await this.stat(rec, f)).rev !== rev) throw new CloudError('The file was changed somewhere else.', 'conflict');
    await request(f.id, { method: 'PUT', headers: { ...this.auth(rec), 'Content-Type': 'application/octet-stream', ...(etag ? { 'If-Match': etag } : {}) }, body: data }, 'Uploading to WebDAV');
    return this.stat(rec, f).catch(() => ({ id: f.id, name: decodeURIComponent(f.id.split('/').pop()), modified: Date.now() }));
  },
  async create(rec, name, data) {
    let url = new URL(encodeURIComponent(name), this.folder(rec)).href;
    // Don't overwrite an existing file: add " (2)", " (3)"…
    for (let i = 2; i < 50; i++) {
      const exists = await http(url, { method: 'HEAD', headers: this.auth(rec), credentials: 'omit', cache: 'no-store' }).then((r) => r.ok, () => false);
      if (!exists) break;
      url = new URL(encodeURIComponent(name.replace(/(\.kdbx)?$/i, ` (${i})$1`)), this.folder(rec)).href;
    }
    return this.write(rec, { id: url }, data);
  },
  async whoami(rec) {
    return `${rec.user ? `${rec.user} @ ` : ''}${new URL(rec.url).host}`;
  },
};

export const PROV = { dropbox, gdrive, onedrive, mega, webdav };

/** Sign in to MEGA with email + password (+ 2FA code). The password stays on this device and isn't kept. */
export async function addMega(cfg) {
  const rec = await mega.signIn(cfg);
  const files = await mega.list(rec).catch(() => []);
  await accounts.put(rec);
  return { acct: rec.acct, label: rec.label, files: files.length };
}

export async function accountFor(provider, acct = 'default') {
  const rec = await accounts.get(provider, acct);
  if (!rec) throw new CloudError(`${PROVIDERS[provider]?.name || provider} is not connected. Connect it in Settings → Cloud sync.`, 'auth');
  return rec;
}

/** Add (or update) a WebDAV server after checking it can be reached and listed. */
export async function addWebdav({ url, user, pass, remember = true }) {
  let u;
  try { u = new URL(url); } catch { throw new CloudError('Enter a full https:// address.'); }
  if (u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname)) throw new CloudError('Use an https:// address so your file and password are encrypted in transit.');
  const rec = { provider: 'webdav', acct: u.href, url: u.href, user: user || '', pass: remember ? pass || '' : '', session: !remember };
  const files = await webdav.list({ ...rec, pass: pass || '' });
  rec.label = await webdav.whoami(rec);
  await accounts.put(remember ? rec : { ...rec, pass: '' });
  if (!remember) sessionPasswords.set(u.href, pass || '');
  return { acct: rec.acct, label: rec.label, files: files.length };
}
// WebDAV passwords the user chose not to remember live only in this page's memory.
export const sessionPasswords = new Map();
