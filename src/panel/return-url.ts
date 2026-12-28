import { getAllowedReturnOrigins } from "./config";

const RETURN_URL_PARAM = "return_url";
const RETURN_URL_STORAGE_KEY = "__return_url";
const ACCESS_TOKEN_PARAM = "accessToken";

export function getReturnURLFromSearch(search: string): string | null {
  const raw = new URLSearchParams(search).get(RETURN_URL_PARAM);
  if (!raw) return null;
  return validateReturnURL(raw);
}

export function persistReturnURL(returnURL: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (returnURL) {
      window.sessionStorage.setItem(RETURN_URL_STORAGE_KEY, returnURL);
    } else {
      window.sessionStorage.removeItem(RETURN_URL_STORAGE_KEY);
    }
  } catch {
    // The browser blocks storage: the address is not remembered.
  }
}

function storedReturnURL(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(RETURN_URL_STORAGE_KEY);
  } catch {
    return null;
  }
}

/** Whether this tab remembers a return address, also one that is no longer allowed. */
export function hasPersistedReturnURL(): boolean {
  return storedReturnURL() != null;
}

export function readPersistedReturnURL(): string | null {
  const stored = storedReturnURL();
  if (!stored) return null;
  return validateReturnURL(stored);
}

function isOriginAllowed(origin: string, allowedOrigins: string[]): boolean {
  return allowedOrigins.some((allowed) => {
    if (origin === allowed) return true;
    const allowedHost = new URL(allowed).hostname;
    const originHost = new URL(origin).hostname;
    return originHost.endsWith(`.${allowedHost}`) || originHost === allowedHost;
  });
}

function validateReturnURL(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (!isOriginAllowed(u.origin, getAllowedReturnOrigins())) return null;
    return u.toString();
  } catch {
    return null;
  }
}

export function buildAccessTokenRedirect(
  returnURL: string,
  accessToken: string,
): string {
  const u = new URL(returnURL);
  u.searchParams.set(ACCESS_TOKEN_PARAM, accessToken);
  return u.toString();
}
