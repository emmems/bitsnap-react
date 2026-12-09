/**
 * The small part of the buyer's e-mail change the panel needs outside the
 * form: whether a change waits for its code, the message carried over the
 * reload, and the logout cleanup. Kept apart from `PanelEmailChange.tsx`, so
 * `PanelPage` clears it on logout without importing the form. (A lazy-loaded
 * form was measured and not worth it: tsup re-split the shared login code and
 * the cart and returns entries grew more than the panel saved.)
 */
import { clearPendingLogin, pendingLoginKey, readPendingLogin } from "../ui/email-code-login/pending";

/** `sessionStorage` flag that carries the success message over the reload. */
export const EMAIL_CHANGED_FLASH_KEY = "bitsnap-panel-email-changed";

const SURFACE = "email-change";

/** Every pending change of this panel host starts with this (any account). */
const hostPrefix = (host?: string) => pendingLoginKey(SURFACE, undefined, host);

/**
 * The pending step of a change, separate from a pending login (plan 2.4) and
 * per signed-in account: a buyer who signs in after another one on this tab
 * never sees the other's code step.
 */
export const emailChangePendingKey = (host: string | undefined, account: string) =>
  `${hostPrefix(host)}${encodeURIComponent(account.trim().toLowerCase())}`;

/** Whether a change of `account` is waiting for its code (restored after a reload or an app switch). */
export function hasPendingEmailChange(host: string | undefined, account: string): boolean {
  return readPendingLogin(emailChangePendingKey(host, account)) != null;
}

/** Drops every pending change of this panel host; run on logout. */
export function clearPendingEmailChanges(host?: string): void {
  try {
    if (typeof window === "undefined") return;
    const storage = window.sessionStorage;
    const prefix = hostPrefix(host);
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key?.startsWith(prefix)) keys.push(key);
    }
    keys.forEach(clearPendingLogin);
  } catch {
    // Blocked storage: nothing was stored either.
  }
}

/** Reads (and removes) the address the last change moved this device to. */
export function takeEmailChangedFlash(): string | null {
  try {
    if (typeof window === "undefined") return null;
    const email = window.sessionStorage.getItem(EMAIL_CHANGED_FLASH_KEY);
    if (email != null) window.sessionStorage.removeItem(EMAIL_CHANGED_FLASH_KEY);
    return email;
  } catch {
    return null;
  }
}
