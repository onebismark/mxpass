// Cloud sync UI (optional feature, off by default).
import { h, clear, icon } from './dom.js';
import { t } from '../i18n/i18n.js';
import { S, storeSettings, toast, modal, closeModal, confirmBox, passwordInput, put, fmtDate, humanSize } from './common.js';
import * as cloud from '../platform/cloud.js';
import { useBridge, PROVIDERS } from '../cloud/config.js';

const ORDER = cloud.ORDER;
const blurb = (p) => cloud.PROVIDERS[p]?.blurb || '';

/**
 * Turning cloud sync on: the person must first agree that it needs an internet connection.
 * Resolves true if they agreed (and cloud sync is now on).
 */
export function enableCloudFlow() {
  return new Promise((resolve) => {
    let agreed = false;
    let close;
    const go = h('button', { class: 'btn primary', type: 'submit', disabled: true }, icon('cloud', 16), 'Turn on cloud sync');
    const form = h('form', { class: 'stack', onsubmit: (e) => {
      e.preventDefault();
      if (!agreed) return;
      S.settings.cloud = true;
      S.settings.cloudConsentAt = Date.now();
      storeSettings();
      close();
      resolve(true);
    } },
    h('div', { class: 'consent-hero' }, icon('wifi', 22), h('strong', null, 'Cloud sync needs an internet connection')),
    h('p', null, 'With cloud sync on, MXPass uses your mobile data or Wi-Fi to:'),
    h('ul', { class: 'consent-list' },
      h('li', null, 'sign you in to the cloud service you pick (Google Drive, OneDrive, Dropbox or your own server)'),
      h('li', null, 'upload your vault after each change, usually a few hundred kilobytes'),
      h('li', null, 'check for changes from your other devices every few seconds while a cloud vault is open (tiny requests)')),
    h('p', { class: 'muted small' }, 'Only the encrypted .kdbx file goes to your own cloud account. Your master key, passwords and unlocked data never leave this device. Sign-ins go through MXPass\'s sign-in helper at lordbismark.me, which keeps nothing. Without a connection you can still open and edit your vault here; changes upload when you\'re back online. Mobile data charges from your network may apply.'),
    h('label', { class: 'check consent-check' },
      h('input', { type: 'checkbox', onchange: (e) => { agreed = e.target.checked; go.disabled = !agreed; } }),
      'I understand that cloud sync needs an internet connection and may use my mobile data.'),
    h('div', { class: 'row gap end wrap' },
      h('button', { class: 'btn', type: 'button', onclick: () => { close(); resolve(false); } }, 'Not now'),
      go));
  close = modal('Turn on cloud sync?', form, { onClose: () => resolve(false) });
  });
}

/** Turn cloud sync on if needed (asking first). Web version: reloads so the connector can load. */
export async function ensureCloudOn() {
  if (cloud.enabled()) return true;
  if (!cloud.cloudAvailable()) { toast('Cloud sync needs the web version over https, or the Windows or Android app', 'warn'); return false; }
  if (!(await enableCloudFlow())) return false;
  if (useBridge()) {
    // The web version loads its cloud connector at start-up. Don't reload under an open vault.
    if (S.files?.length) toast('Cloud sync is on. Save your work, then reload MXPass to start using it', 'ok');
    else { toast('Cloud sync is on. Reloading MXPass…', 'ok'); setTimeout(() => location.reload(), 700); }
    return false;
  }
  toast('Cloud sync is on', 'ok');
  return true;
}

/** Settings → Cloud sync. */
export function cloudSettingsSection() {
  if (!cloud.cloudAvailable()) {
    return [h('h3', { class: 'sec-title' }, 'Cloud sync'),
      h('p', { class: 'muted small' }, 'Cloud sync works in the Windows and Android apps, and in the web version over https.')];
  }
  const s = S.settings;
  const box = h('div', { class: 'stack' });
  const render = () => {
    clear(box);
    if (!cloud.enabled()) {
      put(box,
        h('p', { class: 'muted small' }, 'Keep your vault in Google Drive, OneDrive, Dropbox or your own Nextcloud, and every change syncs to your other devices automatically. Off by default: MXPass makes no cloud connections until you turn it on.'),
        h('div', { class: 'row gap wrap' }, h('button', { class: 'btn primary', onclick: async () => { if (await ensureCloudOn()) render(); } }, icon('cloud', 15), 'Turn on cloud sync…')));
    } else {
      const list = h('div', { class: 'stack' }, h('p', { class: 'muted small' }, 'Checking connected accounts…'));
      put(box,
        h('p', { class: 'muted small' }, 'Tap a service to sign in on its own page. Then open a vault from it, or save your vault to it, and changes sync on their own.'),
        list,
        h('div', { class: 'row gap wrap' },
          h('button', { class: 'btn small danger', onclick: async () => {
            if (!(await confirmBox('Turn off cloud sync?', 'MXPass stops all cloud connections. Vaults you opened from the cloud stay readable as offline copies on this device. Your accounts stay connected, so you can turn it back on later without signing in again.', 'Turn off', true))) return;
            s.cloud = false;
            storeSettings();
            if (useBridge()) { toast('Cloud sync is off. Reloading…'); setTimeout(() => location.reload(), 700); return; }
            toast('Cloud sync is off');
            render();
          } }, 'Turn off cloud sync')));
      renderAccounts(list);
    }
  };
  render();
  const breach = h('label', { class: 'check' },
    h('input', { type: 'checkbox', checked: !!s.breachCheck, onchange: async (e) => {
      if (e.target.checked && !(await confirmBox('Turn on the data-breach check?',
        'Password health can check your passwords against Have I Been Pwned\'s list of passwords exposed in data breaches. This needs an internet connection. Privately: each password is hashed on this device and only the first 5 characters of the hash are sent; the match is made here. Your passwords never leave this device. The check only runs when you start it.',
        'Turn on'))) { e.target.checked = false; return; }
      s.breachCheck = e.target.checked;
      storeSettings();
      if (useBridge()) toast('Reload MXPass to apply this change', 'warn');
    } }),
    'Check passwords against known data breaches (optional, needs internet)');
  return [h('h3', { class: 'sec-title' }, 'Cloud sync'), box, h('h3', { class: 'sec-title' }, 'Breach check'), breach,
    h('p', { class: 'muted small' }, 'Off by default. Only 5 characters of each password\'s SHA-1 hash are sent, never the password. Run it from Password health.')];
}

async function renderAccounts(list) {
  let accts = [];
  let avail = ['mega', 'webdav'];
  let err = '';
  let availErr = '';
  try { accts = await cloud.status(); } catch (e) { err = e.message; }
  try { avail = await cloud.available(); } catch (e) { availErr = e.message; }
  clear(list);
  if (err) return put(list, h('p', { class: 'error-text' }, err));
  for (const p of ORDER) {
    const mine = accts.filter((a) => a.provider === p);
    const ready = avail.includes(p);
    if (!ready && !mine.length && !LOCAL_SIGNIN.has(p)) continue;
    put(list, h('div', { class: `cloud-tile${mine.length ? ' on' : ''}` },
      h('div', { class: 'cloud-tile-main' },
        h('span', { class: `cloud-logo ${p}`, 'aria-hidden': 'true' }, cloud.providerName(p).slice(0, 1)),
        h('div', null,
          h('strong', null, cloud.providerName(p)),
          h('div', { class: 'muted small' }, mine.length ? mine.map((a) => a.label).join(', ') : blurb(p)))),
      h('div', { class: 'row gap wrap' },
        mine.length ? h('span', { class: 'pill ok tiny' }, icon('check', 12), 'Connected') : null,
        LOCAL_SIGNIN.has(p)
          ? h('button', { class: `btn small${mine.length ? '' : ' primary'}`, onclick: () => formFor(p)(() => renderAccounts(list)) }, mine.length ? icon('plus', 14) : null, mine.length ? 'Add another' : 'Connect')
          : mine.length ? null : h('button', { class: 'btn small primary', onclick: () => connectFlow(p).then(() => renderAccounts(list), () => {}) }, 'Connect'),
        mine.map((a) => h('button', { class: 'btn small ghost', title: `Disconnect ${a.label}`, onclick: async () => {
          if (!(await confirmBox(`Disconnect ${a.label}?`, 'MXPass forgets this sign-in on this device. Your files in the cloud are not touched, and offline copies stay on this device.', 'Disconnect', true))) return;
          await cloud.disconnect(p, a.acct);
          toast(`${cloud.providerName(p)} disconnected`);
          renderAccounts(list);
        } }, mine.length > 1 ? `Disconnect ${a.label}` : 'Disconnect')))));
  }
  if (accts.length > 1) put(list, h('div', { class: 'row cloud-logout-all' },
    h('button', { class: 'btn small danger ghost', onclick: async () => {
      if (!(await confirmBox('Log out of all cloud accounts?', 'MXPass signs out of every connected cloud account on this device. Your files in the cloud aren\'t touched, and offline copies stay on this device.', 'Log out of all', true))) return;
      await cloud.disconnectAll();
      toast('Logged out of all cloud accounts');
      renderAccounts(list);
    } }, icon('logout', 14), 'Log out of all accounts')));
  if (availErr) put(list, h('p', { class: 'muted small' }, `Couldn't load the list of cloud services: ${availErr}`, ' ', h('button', { class: 'btn small', onclick: () => renderAccounts(list) }, 'Try again')));
  else if (!avail.some((p) => PROVIDERS[p]?.oauth)) put(list, h('p', { class: 'muted small' }, 'Google Drive, OneDrive and Dropbox will appear here as soon as they\'re switched on.'));
}

/** Google's file picker, with a small waiting dialog. Call from a click. Resolves with the picked files. */
function pickFromDrive(a) {
  const p = cloud.pick(a.acct);
  const app = !useBridge();
  const close = modal('Choose from Google Drive', h('div', { class: 'stack' },
    h('div', { class: 'connect-wait' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('strong', null, 'Waiting for you to choose a vault…')),
    h('p', { class: 'muted' }, app
      ? 'Your browser opened Google Drive. Tap your .kdbx vault, then come back to MXPass: it opens the vault by itself.'
      : 'Tap your .kdbx vault in the Google Drive window. MXPass opens it by itself.'),
    h('p', { class: 'muted small' }, 'MXPass gets access to the vault you choose, nothing else in your Drive.'),
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: () => cloud.pick.cancel?.() }, 'Cancel'))),
  { onClose: () => cloud.pick.cancel?.() });
  return p.then((r) => { close(); return r; }, (e) => { close(); if (e.code !== 'cancelled') toast(e.message, 'error'); throw e; });
}

/** Sign in on the provider's own page, with a small waiting dialog. Call from a click. */
export function connectFlow(provider) {
  const name = cloud.providerName(provider);
  if (!cloud.enabled()) return ensureCloudOn().then((on) => (on ? connectFlow(provider) : Promise.reject(Object.assign(new Error('cancelled'), { code: 'cancelled' }))));
  const p = cloud.connect(provider);
  const app = !useBridge();
  const close = modal(`Connect ${name}`, h('div', { class: 'stack' },
    h('div', { class: 'connect-wait' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('strong', null, `Waiting for you to sign in to ${name}…`)),
    h('p', { class: 'muted' }, app
      ? `Your browser opened ${name}'s sign-in page. Sign in and allow access, then come back to MXPass: it finishes connecting by itself.`
      : `Sign in to ${name} in the window that opened and allow access. MXPass finishes connecting by itself.`),
    h('p', { class: 'muted small' }, provider === 'gdrive' ? 'MXPass asks only for the vault files it creates or opens, nothing else in your Drive.' : 'MXPass only reads and saves your vault files.'),
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: () => cloud.connect.cancel?.() }, 'Cancel'))),
  { onClose: () => cloud.connect.cancel?.() });
  return p.then((r) => { close(); toast(`${name} connected: ${r.label}`, 'ok'); return r; },
    (e) => { close(); if (e.code !== 'cancelled') toast(e.message, 'error'); throw e; });
}

// Services signed in to with a form in MXPass itself (no "Sign in with…" page to send people to).
const LOCAL_SIGNIN = new Set(['mega', 'webdav']);
const formFor = (p) => (p === 'mega' ? megaModal : webdavModal);

/**
 * MEGA has no "Sign in with MEGA" for other apps, so people type their MEGA email and password here.
 * The password is used only on this device (it never goes to MXPass or any server, and MEGA itself only
 * gets a login proof made from it), and it isn't kept: just MEGA's session, until Disconnect.
 */
export function megaModal(done, email = '') {
  let pass = '', code = '';
  const where = useBridge() ? 'in your browser' : 'in this app';
  const err = h('p', { class: 'error-text' });
  const codeField = h('label', { class: 'field', hidden: true }, h('span', null, 'Two-factor code'),
    h('input', { inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 8, placeholder: '123456', oninput: (e) => (code = e.target.value) }));
  const emailInput = h('input', { type: 'email', required: true, value: email, autocomplete: 'username', spellcheck: 'false', oninput: (e) => (email = e.target.value) });
  const btn = h('button', { type: 'submit', class: 'btn primary' }, 'Sign in to MEGA');
  let finished = false;
  const finish = (v) => { if (finished) return; finished = true; done?.(v); };
  modal('Connect MEGA', h('form', { class: 'stack', autocomplete: 'on', onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = '';
    btn.disabled = true; btn.textContent = t('Signing in…');
    try {
      const r = await cloud.addMega({ email: email.trim(), password: pass, code: code.trim() });
      pass = ''; code = '';
      finished = true;
      closeModal();
      toast(`MEGA connected: ${r.label}. ${r.files} vault file${r.files === 1 ? '' : 's'} found`, 'ok');
      done?.(r);
    } catch (ex) {
      if (ex.code === 'mfa') { codeField.hidden = false; codeField.querySelector('input').focus(); }
      err.textContent = t(ex.message);
      btn.disabled = false; btn.textContent = t('Sign in to MEGA');
    }
  } },
  h('div', { class: 'privacy-promise' },
    icon('lock', 16),
    h('div', null,
      h('strong', null, 'Your MEGA password never leaves this device.'),
      h('p', { class: 'small' }, `MXPass signs you in to MEGA directly ${where}, the same way mega.nz does: your password is turned into an encryption key right here, and MEGA only receives a scrambled login proof, never the password itself. Nothing is sent to MXPass, Markmix Digital or anyone else.`),
      h('p', { class: 'small' }, 'Your password isn\'t saved. MXPass keeps only MEGA\'s sign-in session on this device, so you won\'t have to sign in again. Disconnect signs this device out of MEGA.'))),
  h('label', { class: 'field' }, h('span', null, 'MEGA email'), emailInput),
  h('label', { class: 'field' }, h('span', null, 'MEGA password'), passwordInput({ onInput: (v) => (pass = v) })),
  codeField,
  h('p', { class: 'muted small' }, 'Your vault is encrypted twice there: by your master password, and again by MEGA\'s end-to-end encryption.'),
  err,
  h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => { closeModal(); finish(null); } }, 'Cancel'), btn)),
  { onClose: () => finish(null) });
}

export function webdavModal(done) {
  let url = '', user = '', pass = '', remember = true;
  const err = h('p', { class: 'error-text' });
  const btn = h('button', { type: 'submit', class: 'btn primary' }, 'Connect');
  modal('Connect Nextcloud / WebDAV', h('form', { class: 'stack', onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = '';
    btn.disabled = true; btn.textContent = t('Checking…');
    try {
      const r = await cloud.addWebdav({ url: url.trim(), user: user.trim(), pass, remember });
      closeModal();
      toast(`Connected to ${r.label}: ${r.files} vault file${r.files === 1 ? '' : 's'} found`, 'ok');
      done?.(r);
    } catch (ex) {
      err.textContent = t(ex.message);
      btn.disabled = false; btn.textContent = t('Connect');
    }
  } },
  h('p', { class: 'muted small' }, useBridge()
    ? 'Nextcloud, ownCloud, Synology, Apache and other WebDAV servers. Enter a folder (or a single .kdbx file) address. In the web version the server must allow this site via CORS; the Windows and Android apps don\'t need that.'
    : 'Nextcloud, ownCloud, Synology, Apache and other WebDAV servers. Enter a folder (or a single .kdbx file) address. For Nextcloud: Files → Settings (bottom left) → WebDAV shows the address; use an app password.'),
  h('label', { class: 'field' }, h('span', null, 'Folder or file address'),
    h('input', { type: 'url', required: true, placeholder: 'https://cloud.example.com/remote.php/dav/files/me/Vaults/', oninput: (e) => (url = e.target.value), autocomplete: 'off', spellcheck: 'false' })),
  h('div', { class: 'grid2' },
    h('label', { class: 'field' }, h('span', null, 'Username'), h('input', { oninput: (e) => (user = e.target.value), autocomplete: 'off', spellcheck: 'false' })),
    h('label', { class: 'field' }, h('span', null, 'Password or app password'), passwordInput({ onInput: (v) => (pass = v) }))),
  h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: true, onchange: (e) => (remember = e.target.checked) }), 'Remember the password on this device'),
  err,
  h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: closeModal }, 'Cancel'), btn)));
}

/** Browse connected accounts and pick a .kdbx. Resolves with the opened { name, data, handle, mtime } or null. */
export function openFromCloudModal() {
  return new Promise((resolve) => {
    const tabs = h('div', { class: 'preset-row' });
    const body = h('div', { class: 'stack cloud-files' }, h('p', { class: 'muted small' }, 'Loading…'));
    let close;
    let done = false;
    const finish = (v) => { if (done) return; done = true; close?.(); resolve(v); };
    close = modal('Open from cloud', h('div', { class: 'stack' }, tabs, body), { wide: true, onClose: () => finish(null) });
    const show = async (a, all) => {
      clear(tabs);
      for (const x of all) tabs.append(h('button', { class: `chip ${x === a ? 'on' : ''}`, onclick: () => show(x, all) }, `${cloud.providerName(x.provider)} · ${x.label}`));
      clear(body); put(body, h('p', { class: 'muted small' }, `Looking for .kdbx files in ${cloud.providerName(a.provider)}…`));
      try {
        if (a.needsPassword) {
          const pw = await askPassword(a);
          if (pw == null) return finish(null);
          await cloud.webdavPassword(a.acct, pw);
          a.needsPassword = false;
        }
        const files = (await cloud.list(a.provider, a.acct)).sort((x, y) => (y.modified || 0) - (x.modified || 0));
        clear(body);
        const openFile = async (f, b) => {
          if (b) b.disabled = true;
          try { finish(await cloud.read({ cloud: a.provider, acct: a.acct, id: f.id, name: f.name, path: f.path })); }
          catch (ex) { toast(ex.message, 'error'); if (b) b.disabled = false; }
        };
        let gHint = null;
        if (a.provider === 'gdrive') {
          const canPick = (await cloud.available().catch(() => [])).includes('gdrive-picker');
          gHint = canPick
            ? h('div', { class: 'stack' },
              h('p', { class: 'muted small' }, files.length
                ? 'Vault already in your Drive but not listed? MXPass only sees vaults you saved with it or choose here:'
                : 'MXPass only sees vaults you saved with it or choose from your Drive. Choose yours:'),
              h('button', { class: `btn ${files.length ? '' : 'primary '}wide`, onclick: () => pickFromDrive(a).then((picked) => { if (picked?.length) openFile(picked[0]); }, () => {}) }, icon('cloud', 15), 'Choose from Google Drive…'))
            : h('p', { class: 'muted small' }, 'Google Drive shows only vaults MXPass saved there. To move a vault that\'s already in Drive: download it, open it in MXPass, then choose Save to cloud → Google Drive.');
        }
        if (!files.length) return put(body, a.provider === 'gdrive' ? null : h('p', { class: 'muted' }, 'No .kdbx files found here.'), gHint);
        put(body, gHint);
        put(body, files.map((f) => h('button', { class: 'recent-open cloud-file', onclick: (e) => openFile(f, e.currentTarget) }, icon('database', 16), h('span', { class: 'gname' }, f.name),
        h('span', { class: 'muted small cloud-meta' }, [f.path && f.path !== f.name ? f.path : '', f.modified ? fmtDate(f.modified, true) : '', f.size ? humanSize(f.size) : ''].filter(Boolean).join(' · ')))));
      } catch (ex) {
        clear(body);
        put(body, h('p', { class: 'error-text' }, ex.message),
          ex.code === 'auth' && a.provider !== 'webdav' ? h('button', { class: 'btn small', onclick: () => (a.provider === 'mega' ? new Promise((r) => megaModal(r, a.acct)).then((ok) => ok && show(a, all)) : connectFlow(a.provider).then(() => show(a, all), () => {})) }, 'Reconnect') : null);
      }
    };
    (cloud.enabled() ? Promise.resolve(true) : ensureCloudOn()).then((on) => (on ? cloud.status() : (finish(null), null))).then((all) => {
      if (!all) return;
      if (!all.length) {
        clear(body);
        const row = h('div', { class: 'row gap wrap' }, h('span', { class: 'muted small' }, 'Loading services…'));
        put(body, h('p', { class: 'muted' }, 'No cloud account is connected yet. Pick one to sign in:'), row);
        cloud.available().catch(() => ['mega', 'webdav']).then((avail) => {
          clear(row);
          put(row, ORDER.filter((p) => avail.includes(p)).map((p) => h('button', { class: 'btn small', onclick: () => {
            const go = LOCAL_SIGNIN.has(p) ? new Promise((r) => formFor(p)(r)).then((r) => r || Promise.reject(new Error('cancelled'))) : connectFlow(p);
            go.then(() => cloud.status().then((x) => x.length && show(x[0], x)), () => {});
          } }, icon('cloud', 14), cloud.providerName(p))));
        });
        return;
      }
      show(all[0], all);
    }, (e) => { clear(body); put(body, h('p', { class: 'error-text' }, e.message)); });
  });
}

function askPassword(a) {
  return new Promise((resolve) => {
    let pw = '';
    let close;
    close = modal(`Password for ${a.label}`, h('form', { class: 'stack', onsubmit: (e) => { e.preventDefault(); close(); resolve(pw); } },
      passwordInput({ autofocus: true, onInput: (v) => (pw = v) }),
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => { close(); resolve(null); } }, 'Cancel'), h('button', { type: 'submit', class: 'btn primary' }, 'OK'))),
    { onClose: () => resolve(null) });
  });
}

/**
 * A vault with this name is already in that cloud account. Resolves with 'merge', 'replace', 'both' or null.
 * Merge is the main choice (no duplicate, nothing lost); Replace needs a tick first, since it overwrites.
 */
export function nameClashModal(service, existing, copyName = existing.name.replace(/(\.kdbx)?$/i, ' (2)$1')) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; closeModal(); resolve(v); };
    const replaceBtn = h('button', { class: 'btn danger', disabled: true, onclick: () => finish('replace') }, 'Replace it');
    const choice = (title, text, btn, extra = null) => h('div', { class: 'clash-choice' }, h('div', null, h('strong', null, title), h('p', { class: 'muted small' }, text), extra), btn);
    modal(`“${existing.name}” is already in ${service}`, h('div', { class: 'stack' },
      h('p', { class: 'muted' }, 'What should MXPass do with the file that\'s there?'),
      choice('Merge into it', 'Combine both into one file. Works when it\'s the same vault (your master password opens it). Every entry is kept, and older versions stay in each entry\'s history.',
        h('button', { class: 'btn primary', onclick: () => finish('merge') }, 'Merge')),
      choice('Replace it', 'Overwrite the file there with this vault. Anything only in that file is lost (your cloud service may still keep its old versions).', replaceBtn,
        h('label', { class: 'check small clash-tick' }, h('input', { type: 'checkbox', onchange: (e) => { replaceBtn.disabled = !e.target.checked; } }), 'I understand it will be overwritten')),
      choice('Keep both', `Save this one as “${copyName}” next to it.`, h('button', { class: 'btn', onclick: () => finish('both') }, 'Keep both')),
      h('div', { class: 'row end' }, h('button', { class: 'btn ghost', onclick: () => finish(null) }, 'Cancel'))),
    { onClose: () => { if (!done) { done = true; resolve(null); } } });
  });
}

/** A message with one OK button. */
export function explainBox(title, message) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => { if (done) return; done = true; closeModal(); resolve(); };
    modal(title, h('div', { class: 'stack' }, h('p', null, message), h('div', { class: 'row end' }, h('button', { class: 'btn primary', onclick: finish }, 'OK'))),
      { onClose: () => { if (!done) { done = true; resolve(); } } });
  });
}

/** Pick a connected account to save a new file into (connecting one first if needed). Resolves with { provider, acct, label } or null. */
export async function chooseCloudAccount() {
  if (!(await ensureCloudOn())) return null;
  let all;
  try { all = await cloud.status(); } catch (e) { toast(e.message, 'error'); return null; }
  all = all.filter((a) => !a.needsPassword);
  if (!all.length) {
    let avail = ['mega', 'webdav'];
    try { avail = await cloud.available(); } catch { /* MEGA and WebDAV still work */ }
    const p = await new Promise((resolve) => {
      let close;
      close = modal('Save to which cloud?', h('div', { class: 'stack' },
        h('p', { class: 'muted small' }, 'Pick a service and sign in. Your vault is uploaded straight after, and changes sync on their own from then on.'),
        ORDER.filter((x) => avail.includes(x)).map((x) => h('button', { class: 'btn wide', onclick: () => { close(); resolve(x); } }, icon('cloud', 15), cloud.providerName(x)))),
      { onClose: () => resolve(null) });
    });
    if (!p) return null;
    try {
      if (LOCAL_SIGNIN.has(p)) { const r = await new Promise((resolve) => formFor(p)(resolve)); if (!r) return null; return { provider: p, acct: r.acct, label: r.label }; }
      const r = await connectFlow(p);
      return { provider: p, acct: 'default', label: r.label };
    } catch { return null; }
  }
  if (all.length === 1) return all[0];
  return new Promise((resolve) => {
    let close;
    close = modal('Save to which account?', h('div', { class: 'stack' },
      all.map((a) => h('button', { class: 'btn wide', onclick: () => { close(); resolve(a); } }, icon('cloud', 15), `${cloud.providerName(a.provider)} · ${a.label}`))),
    { onClose: () => resolve(null) });
  });
}


/** Home screen: a compact "Signed in to … · Log out" row, shown only when cloud accounts are connected. */
export async function fillCloudAccounts(el, onChange) {
  if (!cloud.enabled() || !cloud.cloudAvailable()) return;
  let accts = [];
  try { accts = await cloud.status(); } catch { return; }
  if (!accts.length || !el.isConnected) return;
  const names = [...new Set(accts.map((a) => cloud.providerName(a.provider)))].join(', ');
  clear(el);
  put(el, h('div', { class: 'cloud-signedin' },
    icon('cloud', 14),
    h('span', { class: 'muted small' }, `Signed in to ${names}`),
    h('button', { class: 'btn small ghost', title: 'Sign out of your cloud accounts on this device', onclick: async () => {
      if (!(await confirmBox('Log out of cloud?', 'MXPass signs out of all your connected cloud accounts on this device. Your files in the cloud aren\'t touched, and offline copies stay on this device.', 'Log out', true))) return;
      await cloud.disconnectAll();
      toast('Logged out of all cloud accounts');
      onChange?.();
    } }, 'Log out')));
}
