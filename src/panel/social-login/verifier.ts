/**
 * The secret of a started sign-in. The start link carries its SHA-256 (the
 * challenge); the page that comes back proves with the secret that the sign-in
 * began in this browser. `localStorage`, because the way back can open another
 * tab. Nothing here throws: without storage there is simply no secret.
 */

const PREFIX = "bitsnap-social-login:";
/** Longer than the 30 minutes the server gives a whole sign-in, so the secret is still here at its end. */
const LIFETIME_MS = 35 * 60 * 1000;
/** Characters of the challenge that `bs_auth` carries. */
const SHORT_LENGTH = 12;

export type Challenge = { verifier: string; challenge: string };

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

/** The entries that are still valid; expired and broken ones are removed. */
function validEntries(): Challenge[] {
  const storage = window.localStorage;
  const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter(
    (key): key is string => key != null && key.startsWith(PREFIX),
  );
  const entries: Challenge[] = [];
  for (const key of keys) {
    let entry: { verifier?: unknown; expiresAt?: unknown } | null = null;
    try {
      entry = JSON.parse(storage.getItem(key) ?? "null");
    } catch {
      // Not ours any more: removed below.
    }
    const left = typeof entry?.expiresAt === "number" ? entry.expiresAt - Date.now() : 0;
    if (typeof entry?.verifier === "string" && left > 0 && left <= LIFETIME_MS) {
      entries.push({ verifier: entry.verifier, challenge: key.slice(PREFIX.length) });
    } else {
      storage.removeItem(key);
    }
  }
  return entries;
}

/** Keeps the secret for the next 35 minutes. `false` when the browser does not let us. */
export function keepChallenge({ verifier, challenge }: Challenge): boolean {
  try {
    window.localStorage.setItem(
      PREFIX + challenge,
      JSON.stringify({ verifier, expiresAt: Date.now() + LIFETIME_MS }),
    );
    return true;
  } catch {
    return false;
  }
}

/** A stored challenge that is still valid, else a new one. `undefined` when none can be made or kept. */
export async function readyChallenge(): Promise<Challenge | undefined> {
  try {
    const kept = validEntries()[0];
    if (kept) return kept;
    const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    const made = { verifier, challenge: base64url(new Uint8Array(digest)) };
    return keepChallenge(made) ? made : undefined;
  } catch {
    // Storage is blocked, or there is no Web Crypto (a page without https).
    return undefined;
  }
}

/** The secret of the sign-in that came back with these first characters of its challenge. */
export function verifierOf(short: string): string | undefined {
  if (short.length !== SHORT_LENGTH) return undefined;
  try {
    return validEntries().find(({ challenge }) => challenge.startsWith(short))?.verifier;
  } catch {
    return undefined;
  }
}

/** Removes the secret of a finished sign-in. */
export function forgetVerifier(verifier: string | undefined): void {
  try {
    for (const entry of validEntries()) {
      if (entry.verifier === verifier) window.localStorage.removeItem(PREFIX + entry.challenge);
    }
  } catch {
    // Nothing was kept.
  }
}
