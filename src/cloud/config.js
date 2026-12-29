// Optional cloud sync: shared settings (no network code here).
// Cloud sync is OFF by default. While it's off, MXPass makes no cloud connections at all.
// Only encrypted .kdbx files ever go to the cloud service the user connects.

/* global __MX_CLOUD_PATH__ */
export const CLOUD_PATH = typeof __MX_CLOUD_PATH__ !== 'undefined' ? __MX_CLOUD_PATH__ : '/cloud';

/** Sign-in helper on Markmix Digital's server: it holds the app keys Google, Dropbox and Microsoft require. */
export const BROKER = 'https://lordbismark.me/api/mxpass/oauth';

/** Address of the web version's connector page. */
export function cloudUrl() {
  return new URL(CLOUD_PATH, location.origin).href;
}

export const PROVIDERS = {
  gdrive: { name: 'Google Drive', oauth: true, blurb: 'Sees only the vault files MXPass creates or opens' },
  onedrive: { name: 'OneDrive', oauth: true, blurb: 'Personal, work or school Microsoft account' },
  dropbox: { name: 'Dropbox', oauth: true, blurb: 'Open vaults anywhere in your Dropbox' },
  mega: { name: 'MEGA', oauth: false, blurb: 'End-to-end encrypted. Your password stays on this device' },
  webdav: { name: 'Nextcloud / WebDAV', oauth: false, blurb: 'Nextcloud, ownCloud, Synology or any WebDAV server' },
};
export const ORDER = ['gdrive', 'onedrive', 'dropbox', 'mega', 'webdav'];

const isApp = () => typeof window !== 'undefined' && (!!window.mxpassNative || !!window.__TAURI__ || !!window.__TAURI_INTERNALS__);

/** Web version: the cloud code runs in a separate connector page. Apps: in the app, through its own HTTP client. */
export function useBridge() {
  return !isApp();
}

/** Cloud sync works in the web version (over https) and in the Windows and Android apps. */
export function cloudAvailable() {
  if (typeof window === 'undefined') return false;
  if (isApp()) return true;
  return location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
}

export function handleKeyFor(h) {
  return `cloud:${h.cloud}:${h.acct || ''}:${h.id}`;
}
