# MXPass

**Private, offline, KeePass-compatible password manager. Made by Markmix Digital.**

MXPass creates and opens standard KeePass **KDBX 4** databases. Your vault is a single encrypted file that you control, and it opens in KeePass, KeePassXC and KeePassDX too, so you're never locked in.

**Use it:** on the web at **[mxpass.vercel.app](https://mxpass.vercel.app)**, or download the Windows and Android apps from **[Releases](https://github.com/onebismark/mxpass/releases/latest)**.

It ships as:

| Build | What you get | How it's built |
|---|---|---|
| **Windows (Electron)** | `MXPass-Portable-x.y.z.exe` (no install) + `MXPass-Setup-x.y.z.exe` installer | `npm run dist:win` or the GitHub Actions workflow |
| **Windows (Tauri)** | Small (~8–10 MB) `.exe` installer + `.msi` | GitHub Actions (`tauri-windows` job) |
| **Android (Tauri)** | `.apk` with autofill for other apps | GitHub Actions (Android job) |
| **Web app** | Static site at mxpass.vercel.app, works offline after the first visit | `npm run build` → `dist/`, deploy to Vercel |

All of them run the same code.

## Features

MXPass covers the KeePassDX feature set and KeeWeb's way of working with files, on desktop and web:

**Files, KeeWeb-style (new in 1.2)**
- **Several vaults open at once.** Each has its own colour dot, group tree, Save/Unlock buttons and menu. Search and filters cover all open vaults, and entries can be dragged or moved between vaults
- **Open** `.kdbx`, KeePass 1.x `.kdb`, **KeePass XML** and **CSV** exports (Chrome, Edge, Firefox, Bitwarden, LastPass, 1Password, KeePassXC). Drag files onto the window, or open them from the OS once MXPass is installed as an app (`.kdbx` file handling)
- **"Your vaults"** start page: recent files, vaults stored on this device and offline copies in one list
- **Store vaults on this device** (browser storage/IndexedDB, nothing uploaded). Choose "Save to: this device" when creating, or keep using real files
- **Offline copy** of every opened file, so it reopens with no internet or when the original isn't reachable
- **Local backups:** an encrypted copy every 10 minutes while you save, keeping the last N (Database settings → Backups: restore or download)
- **Safe saves:** if the file changed elsewhere since you opened it (another device, sync folder or tab), you choose **Merge**, Overwrite or Cancel. Other MXPass tabs with the same vault are warned
- **Remember key files** on this device (opt-in)
- **Export** to KeePass XML, CSV or a printable HTML page; **demo vault** to try things out
- **Auto-lock picker** on the unlock and create screens: stay unlocked 5 to 35 minutes, in 5-minute steps

**New in 1.6**
- **PIN unlock** (optional, per vault, per device): open a vault with a 4-character PIN (letters or numbers, case-sensitive: LORD and lord are different) instead of typing the master password. The master key parts (hashes, never the password) are encrypted with a key derived from the PIN (PBKDF2-SHA256) and again with a non-extractable browser key. Five wrong PINs in a row turn it off and the master password is needed; obvious PINs (1111, 1234, ABCD…) are refused. Turn it on from the vault menu (PIN unlock…); the master password always still works. Turned off automatically when the master key changes
- **Sync status** for cloud vaults (Synced 2 min ago / Syncing / Waiting to upload / Offline / Sign in again) with **Sync now**; changes made on other devices are pulled and merged within about 2 seconds while a cloud vault is open (Dropbox: within a moment, via its change notices), and straight away when MXPass comes back to the foreground or back online
- **Data-breach check (optional, off by default)** in Password health, using Have I Been Pwned's k-anonymity range API: only the first 5 characters of each password's SHA-1 hash are sent, through the connector page
- **More importers:** Bitwarden JSON (including password-protected exports, PBKDF2 or Argon2id), 1Password `.1pux` (with attachments and 2FA), Apple Passwords and Proton Pass CSV
- **YubiKey challenge-response** (Windows apps): HMAC-SHA1 in slot 1 or 2, the same method as KeePassXC and KeeWeb, so a vault protected with a YubiKey opens in all three. Choose it when creating a vault, unlocking, or changing the master key. Browsers can't reach this YubiKey interface, so the web app doesn't offer it
- **Languages:** English, French, Spanish, Portuguese and Arabic (right to left), picked from your browser or chosen in Settings. Each language loads only when used; your vault data is never translated
- **Emergency kit:** a printable sheet (or PDF) with the vault's details, a box for the master password, and optionally a QR + text backup of the key file that opens the vault in any KeePass app

**Cloud sync (optional, off by default; reworked in 1.8)**
- Keep vaults in **Google Drive**, **OneDrive**, **Dropbox**, **MEGA** or your own **Nextcloud / WebDAV** server (ownCloud, Synology…), on the **web, Windows and Android**
- **Tap a service, sign in on its own page, done.** No app keys or setup for users. In the apps the sign-in opens in your browser; come back and MXPass finishes by itself
- **MEGA (new in 1.9):** MEGA has no "Sign in with MEGA" for other apps, so you sign in with your MEGA email and password (and 2FA code) in MXPass. **Your MEGA password never leaves your device:** the MEGA library turns it into keys right there, and MEGA's servers only receive a login proof made from it, exactly like on mega.nz. Nothing goes to MXPass or Markmix Digital, and the password isn't saved: only MEGA's session is kept on the device, and Disconnect signs the device out of MEGA. Vaults there are encrypted twice (master password + MEGA's end-to-end encryption). Each save uploads the new file first and moves the old one to MEGA's Rubbish Bin, where it can be restored. Changes from other devices arrive over MEGA's live connection, almost instantly
- Turning it on first shows what it uses the internet for, and you have to tick "I understand that cloud sync needs an internet connection and may use my mobile data". Until then MXPass makes no cloud connections
- **Near real-time:** each change uploads about 0.3 seconds after you make it, and changes from your other devices appear within about 2 seconds while a vault is open (Dropbox and MEGA: almost instantly)
- **Saving to the cloud just works.** Auto-save is on by default; Save (Ctrl+S) uploads straight away. Every upload only replaces the version MXPass last saw. If the file was changed on another device meanwhile, MXPass downloads it, merges it with your changes automatically (KeePass merge: newest version of each entry wins, history kept, nothing lost) and uploads the result, with no dialog. Short network errors and "server busy" replies are retried automatically, and if a sign-in has expired, clicking Save reopens it
- Cloud vaults keep an offline copy and work offline: changes are kept on the device and upload when you're back online. Pending auto-saves are written when you switch apps or close the tab
- "Your vaults" lists cloud files; "Save to cloud…" moves any open vault into a connected account
- **No accidental duplicates (new in 1.10):** if a vault with the same name is already there, MXPass asks: **Merge into it** (one file, nothing lost; only when your master password opens that file too, so it keeps opening everywhere), **Replace it** (overwrite, after ticking "I understand"), or **Keep both** (saves "Name (2).kdbx")
- Web app only. The Windows apps keep files on the computer

**Databases**
- Create, open and save KeePass **KDBX 4** (opens KDBX 3.1 too). Opens **KeePass 1.x `.kdb`** files and converts them to KDBX 4
- Master password, **key file**, or both. Generate a new `.keyx` file or use any existing file
- **Database settings:** name, description, default username, colour, recycle bin on/off, templates group, history limits, **cipher** (ChaCha20 / AES-256), **KDF** (Argon2id / Argon2d / AES-KDF) with memory, iterations and parallelism, and compression
- **Merge** another copy of the same database (newest version of each entry wins), or import a different database as a group
- **Read-only** mode, Save as / save a copy, change master key
- **Recent databases** list (stores file locations only, and can be turned off)

**Entries and groups**
- Groups with icons and notes; move by **drag and drop** or the group picker
- Entries with username, password, URL, notes, **custom fields** (plain or hidden), **tags**, **attachments**, **expiry dates**, **icon and title colours**
- **69 standard KeePass icons** plus **custom icons** (PNG/JPEG/GIF/WebP/ICO)
- **Templates:** card, bank account, Wi-Fi, email, ID card, passport, secure note, crypto wallet, software licence, server/SSH, membership, plus your own via "Save as template"
- **Entry history:** view, copy old passwords, restore or delete versions
- **Duplicate**, recycle bin with restore, empty bin
- **Passkeys** saved by KeePassXC/KeePassDX are recognised and kept intact

**2FA / one-time passwords**
- **TOTP**, **HOTP** (counter, with "next code"), and **Steam Guard**
- Import by **scanning a QR screenshot**, pasting an image or `otpauth://` link, or typing the secret; **show a QR code** to move a token to your phone
- Reads the KeePassXC/KeePassDX `otp` field, KeePass 2.x `TimeOtp-*`/`HmacOtp-*` fields, and KeeOtp fields

**Finding things**
- Search with options: which fields to search, case-sensitive, **regex**, current group only, include recycle bin
- **Sort** by title, username, URL, created, modified or expiry, ascending or descending
- Filters: all entries, 2FA, passkeys, attachments, expired/expiring, **colours** and **tags** (rename/remove a tag everywhere)
- **List or table view**, optionally including entries from subgroups
- Field references (`{REF:U@I:…}`) resolved, **Markdown notes**, attachment **previews** (images, text, PDF)
- **Keyboard shortcuts:** Ctrl+C/B/U copy password/username/URL, ↑/↓ and Enter, Ctrl+D duplicate, Delete, Ctrl+G generator, `?` for the full list

**Generator and security**
- **Generator presets** (Pronounceable, PIN, MAC address, hex hashes, passphrase…) plus your own saved presets
- **Password generator** with KeePassDX's character sets (upper, lower, digits, minus, underline, space, special, brackets, extended ASCII), custom include/exclude, look-alike filter
- **Passphrase generator** (EFF long wordlist, separator, case, optional digit)
- **Password health:** weak, reused, empty and old passwords, checked on your device
- Auto-lock on inactivity (5–35 min), lock when minimized, clipboard auto-clear, hide passwords by default
- **Stay unlocked across refreshes** (on by default, until auto-lock): reloading the page reopens your vault without the password, in that browser tab only. The open vault, one-way key hashes and its security settings are sealed with a non-extractable AES-256-GCM key on the device. The master password is never stored, nothing leaves the device, and Lock, Close, auto-lock or closing the tab end it

**Look and speed**
- Design: Syne, Instrument Serif and JetBrains Mono (bundled, no font CDN), gold/cyan accents
- **Off-white and dark themes** with a one-click toggle (or match the system), three text sizes, responsive layout
- ~98 KB gzipped startup; importers, KeePass 1.x, QR and word-list code load only when used and are cached for offline use
- **App shortcuts** (New vault, Open, Generator) when installed as a PWA

**Not included, because they're Android-only in KeePassDX:** form autofill / Magikeyboard (Android input services). Hardware-key (YubiKey challenge-response) unlock and Twofish-encrypted databases aren't supported yet.

## Security design

- **Crypto:** Argon2id key derivation (64 MiB / 4 passes by default, 256 MiB "Strong" preset), ChaCha20 encryption, HMAC-SHA256 block integrity. All of it comes from the KDBX 4 spec via [kdbxweb](https://github.com/keeweb/kdbxweb) and [hash-wasm](https://github.com/Daninet/hash-wasm). MXPass contains no home-made crypto.
- **Your files stay on your devices** unless you choose otherwise. Vaults live in files you pick or in this browser's own storage, and offline copies/backups are the encrypted vault file itself. Cloud storage is optional and off by default.
- **How optional cloud sync stays contained:** web version: the vault page's own CSP only allows `https://lordbismark.me`, never a cloud service. Cloud access lives in a separate connector page (`/cloud`) with its own CSP, loaded in a hidden frame only after you turn cloud sync on (until then the app adds `frame-src 'none'` at startup). Windows and Android apps: the cloud code is loaded only once cloud sync is on, and talks through the app's own HTTP client (Tauri's HTTP plugin, or Electron's main process in a separate cookie-less session); the window itself stays blocked from the network. Either way only the encrypted `.kdbx` bytes go to the cloud, and tokens, MEGA sessions and WebDAV passwords stay on the device. MEGA sign-in runs on the device with [megajs](https://github.com/qgustavor/mega) (MIT), loaded only when you use MEGA, and its requests go through the same HTTP client as the other services.
- **Cloud sign-in:** Google, Microsoft and Dropbox require a registered app, and Google requires a secret, so sign-in goes through a small helper at `lordbismark.me/api/mxpass/oauth` (code: the bismark-is-a-dev repo, `src/lib/mxpass-oauth.ts`). You sign in on the provider's page; the provider sends a one-time code to the helper, which parks it for at most 10 minutes; your MXPass collects it with its PKCE verifier (which never leaves the device until then), and the helper swaps it for tokens and passes them straight back, keeping nothing. Token renewals go through the helper too. Vault files never do. Google Drive uses the `drive.file` permission: MXPass sees only files it created or opened. Privacy policy: https://mxpass.vercel.app/privacy
- **Works offline (PWA):** after the first visit, an offline-first service worker serves the whole app from your device, so it opens with no internet. It can be installed as an app, and "Keep offline copy permanently" (Settings) asks the browser never to evict it. The worker only caches MXPass's own files. Vault files are never put in the service-worker cache or uploaded.
- **One address, two optional uses:** the strict Content-Security-Policy (`connect-src https://lordbismark.me`) blocks every outside address except Markmix Digital's server, and MXPass uses it for only two things (code: `src/platform/updates.js`). The Electron build also cancels every request in the main process except `https://lordbismark.me/api/mxpass/`.
  - **Update check, off until you say yes.** On first start MXPass asks. If you agree, once a day it asks `lordbismark.me/api/mxpass/latest` for the newest version and sends only its version and platform (e.g. `v=1.7.0&platform=android`). The server adds one to that day's anonymous counter for that version and platform; the very first check from an install also counts one new install. No ID, cookie, IP address or anything about your vaults is sent or kept. Windows and Android then show **Update to x.y.z**, with a download button for the right file; the web version updates itself. Turn it off any time in Settings → Updates & feedback.
  - **Feedback you send.** Menu → Send feedback (or the link at the bottom of the start screen) sends only what you type: the message, and a name and email if you give them for a reply, plus the app version and platform if you leave that box ticked. It goes to hello@lordbismark.me.
- **No accounts, analytics or crash reporting**, and with update checks off MXPass makes no network requests at all unless you send feedback.
- **In-memory protection:** passwords and hidden fields stay XOR-protected (`ProtectedValue`) until displayed or copied.
- **Locking** re-encrypts the vault in memory with your master key and discards the decrypted data. Unsaved changes survive a lock, but never as plaintext.
- **XSS-safe UI:** the interface is built with `textContent` and DOM APIs only, with no `innerHTML`, so a malicious database can't inject script.
- **Electron hardening:** sandboxed renderer, `contextIsolation`, no Node integration, a 4-function IPC bridge with sender checks, saves allowed only to paths you picked in a dialog, atomic writes (temp file + fsync + rename), navigation and new windows blocked, permissions denied, and Electron fuses set (no `RUN_AS_NODE`, no `NODE_OPTIONS`, asar integrity, load from asar only).
- **Tauri hardening:** no file-system or shell plugins. The only capability is opening `http(s)` links in your browser. Frozen prototypes and a CSP that allows IPC only.
- **Web hardening (Vercel):** CSP, `frame-ancestors 'none'`, HSTS, COOP/CORP, no-referrer, locked-down Permissions-Policy.

> The Windows builds are not code-signed, so Windows SmartScreen will warn on first run ("More info" → "Run anyway"). To remove the warning, sign the exe with a code-signing certificate (set `CSC_LINK` / `CSC_KEY_PASSWORD` for electron-builder).

## Cloud sign-in setup (for whoever runs the sign-in helper)

Each service needs a one-time app registration, with the redirect URI `https://lordbismark.me/api/mxpass/oauth/callback`. The keys go into the lordbismark.me Vercel project as environment variables, never into the app:

| Service | Where | Settings | Variables |
|---|---|---|---|
| Google Drive | Google Cloud console | Drive API on; consent screen published (External); scope `drive.file` only; OAuth client "Web application" | `MXPASS_GOOGLE_CLIENT_ID`, `MXPASS_GOOGLE_CLIENT_SECRET` |
| OneDrive | Azure portal → Microsoft Entra ID → App registrations | Any organizational directory + personal accounts; platform Web; Graph delegated `Files.ReadWrite`, `User.Read`, `offline_access`; a client secret (renew before it expires) | `MXPASS_MICROSOFT_CLIENT_ID`, `MXPASS_MICROSOFT_CLIENT_SECRET` |
| Dropbox | dropbox.com/developers/apps | Scoped access, Full Dropbox; `account_info.read`, `files.metadata.read`, `files.content.read`, `files.content.write` | `MXPASS_DROPBOX_APP_KEY`, `MXPASS_DROPBOX_APP_SECRET` |

A service shows up in MXPass as soon as its variables are set. Nextcloud / WebDAV needs no setup.

## Android app (autofill)

The Tauri build also targets Android. GitHub Actions builds a signed APK on every push (artifact **MXPass-Android**).

- **Files:** you pick a `.kdbx` with Android's file picker (on the phone, or in Drive/Dropbox/Nextcloud apps that offer files). MXPass reads and saves that file in place. It needs no storage permission. Its only internet use is the optional update check and feedback (see Privacy).
- **Autofill:** turn it on in Settings → *Autofill in other apps* → *Turn on in Android settings* (pick MXPass as the autofill service). Chrome also needs *Settings → Autofill services → Autofill using another service*.
  - While a vault is unlocked, its logins are kept in memory for the autofill service. Locking or closing the vault clears them, and nothing is written to disk.
  - Websites are matched by domain. Apps are matched by an `androidapp://com.example.app` URL or an `AndroidApp` field (the KeePassDX / Keepass2Android convention).
  - For any other app, tap *Choose from MXPass…* once. Your pick is remembered on the phone (entry IDs only).
  - When the vault is locked, *Unlock MXPass* opens the app. Your login is offered right after you unlock.
- **PIN unlock** works the same as on the web. (Fingerprint unlock was removed; the app deletes any fingerprint keys an earlier version stored.)
- **Signing:** to sign with your own key, so updates install over each other, add the repo secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD` and `ANDROID_KEY_ALIAS`. Without them, each build is signed with a throwaway test key.
- Code lives in `src-tauri/plugins/mxandroid` (Kotlin) and `src/platform/android*.js`.

## Tests

- `npm test`: unit tests (crypto, KDBX, TOTP, importers…)
- `npm run build && npm run test:e2e`: end-to-end tests in your installed Chrome (cloud with fake Dropbox/WebDAV, PIN unlock, breach check, offline mode, phones and 10 screen sizes, imports, emergency kit, older feature suites). `MX_E2E_ELECTRON=1` adds the Electron app (Linux needs `xvfb-run`). Run a subset with `npm run test:e2e -- cloud mobile`.
- GitHub Actions runs both on every push and pull request and uploads screenshots as the `e2e-results` artifact.

## Develop

```bash
npm install
npm run dev          # web app at http://localhost:5173
npm test             # vault, key files, TOTP/HOTP (RFC vectors), Steam, .kdb import, merge, settings…
npm run build        # production web build → dist/
npm run electron:dev # run the desktop app locally
npm run dist:win     # Windows installer + portable exe + zip → release/ (run on Windows)
npx tauri build      # Tauri installer (on Windows, needs Rust)
```

## Deploy the web app to Vercel

MXPass's home on the web is **https://mxpass.vercel.app**, this repo's own Vercel project (`npm run build`, served from `dist/` with the headers in `vercel.json`). The privacy policy is at **https://mxpass.vercel.app/privacy** (`public/privacy.html`). To run the app yourself, `npm run build` and serve `dist/` from any static host.

The web app works fully client-side. In Chrome and Edge it saves straight back to your `.kdbx` file. Firefox and Safari don't support that, so they download an encrypted copy on each save.

## Old addresses

MXPass used to also live at markmix-digital.vercel.app/tools/mxpass (and before that lordbismark.me/tools/mxpass). Those addresses now show a "MXPass has moved" page that lets people download any vaults they saved in that browser (browsers keep each site's storage separate) and sends them to mxpass.vercel.app. It also removes the old offline copy of the app.

## Releases

Download the apps from **https://github.com/onebismark/mxpass/releases**: the Android APK, the Windows installers (small Tauri `.exe` / `.msi`, or the larger Electron build) and a zip of the web app.

The page updates itself. Every push to `main` builds everything and publishes it as the release for the version in `package.json`:
- a **new version** (bump `package.json`, `src/ui/common.js` `VERSION`, `src-tauri/tauri.conf.json` and the two `Cargo.toml` files) creates a new release, marked latest;
- the **same version** replaces that release's files with the newer builds, and its notes say which commit they came from.

Pushing a tag such as `v1.7.0` works too. Android builds install over earlier ones only when they are signed with the same key: set the `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD` and `ANDROID_KEY_ALIAS` secrets (see the Android job in `.github/workflows/build.yml`).

---

© 2026 Markmix Digital · MIT License
