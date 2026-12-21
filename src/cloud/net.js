// How the cloud code reaches the internet, per platform:
//  - Web: plain fetch, from the separate connector page (cloud.html) whose CSP allows the cloud services.
//    The vault page itself still can't reach them.
//  - Android and Windows (Tauri): the app's own HTTP client (tauri-plugin-http), so servers that don't
//    send CORS headers (most Nextcloud / WebDAV servers) work too.
//  - Windows (Electron): the main process makes the request (see electron/main.cjs, mx:http).
// The cloud code is only loaded after the user has turned cloud sync on.
let tauriFetch = null;

const isTauri = () => typeof window !== 'undefined' && !!window.__TAURI_INTERNALS__;
const isElectron = () => typeof window !== 'undefined' && !!window.mxpassNative?.http;
export const nativeHttp = () => isTauri() || isElectron();

async function viaElectron(url, opts = {}) {
  let body = opts.body ?? null;
  if (body instanceof Blob) body = await body.arrayBuffer();
  else if (typeof body === 'string') body = new TextEncoder().encode(body).buffer;
  else if (body instanceof URLSearchParams) body = new TextEncoder().encode(body.toString()).buffer;
  else if (ArrayBuffer.isView(body)) body = body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength);
  const headers = { ...(opts.headers || {}) };
  if (opts.body instanceof URLSearchParams && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) headers['Content-Type'] = 'application/x-www-form-urlencoded;charset=UTF-8';
  let r;
  try { r = await window.mxpassNative.http({ url: String(url), method: opts.method || 'GET', headers, body }); } catch (e) { throw new TypeError(String(e?.message || e)); }
  if (r.error) throw new TypeError(r.error);
  const nullBody = [101, 204, 205, 304].includes(r.status);
  return new Response(nullBody ? null : r.body, { status: r.status, statusText: r.statusText || '', headers: r.headers });
}

/** fetch() that works on every platform. Same arguments and result as window.fetch. */
export async function http(url, opts = {}) {
  if (isTauri()) {
    if (!tauriFetch) tauriFetch = (await import('@tauri-apps/plugin-http')).fetch;
    let body = opts.body;
    if (body instanceof Blob) body = new Uint8Array(await body.arrayBuffer());
    else if (body instanceof ArrayBuffer) body = new Uint8Array(body);
    const { credentials: _c, referrerPolicy: _r, ...rest } = opts;
    return tauriFetch(String(url), { ...rest, body, cache: 'no-store' });
  }
  if (isElectron()) return viaElectron(url, opts);
  return fetch(url, opts);
}
