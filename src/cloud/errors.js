// Errors from the cloud code carry a short code the vault app reacts to:
// 'auth' (sign in again), 'conflict' (changed elsewhere), 'notfound', 'offline', 'mfa' (MEGA 2FA code needed)…
export class CloudError extends Error {
  constructor(message, code = 'error') { super(message); this.code = code; }
}
