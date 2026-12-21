// MXPass cloud connector page (web version only). Loaded in a hidden frame, and only when the user has
// turned cloud sync on. The vault page itself can't reach the cloud services; this page can, and it only
// ever handles encrypted .kdbx bytes (and, for the optional breach check, 5-character hash prefixes).
import './cloud.css';
import { api } from './api.js';

const status = document.getElementById('status');

if (window.parent !== window) {
  // RPC from the vault app (same origin only)
  window.addEventListener('message', async (e) => {
    if (e.origin !== location.origin || e.source !== window.parent) return;
    const { id, method, args } = e.data || {};
    if (!id || !Object.hasOwn(api, method)) return;
    try {
      const result = await api[method](...(args || []));
      const transfer = result?.data instanceof ArrayBuffer ? [result.data] : [];
      window.parent.postMessage({ id, ok: true, result }, location.origin, transfer);
    } catch (err) {
      window.parent.postMessage({ id, ok: false, error: { message: err.message || String(err), code: err.code || 'error' } }, location.origin);
    }
  });
  window.parent.postMessage({ ready: true }, location.origin);
} else if (status) {
  status.textContent = 'This page connects MXPass to your cloud storage. Open MXPass to use it.';
}
