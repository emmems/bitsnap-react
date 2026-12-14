import {
  clearConsent,
  cookieName,
  deleteServiceCookies,
  domainCandidates,
  domainsToExpire,
  encodeState,
  parseCookie,
  readConsent,
  writeConsent,
  type ConsentState,
} from "@bitsnap/core/consent";

export {
  clearConsent,
  cookieName,
  deleteServiceCookies,
  domainCandidates,
  domainsToExpire,
  encodeState,
  parseCookie,
  readConsent,
  writeConsent,
};

export const COOKIE_NAME = "bitsnap_consent";
export const COOKIE_MAX_AGE = 31536000;

export function decodeState(value: string): ConsentState | null {
  return parseCookie(`c=${value}`, "c");
}

export function serializeCookie(
  name: string,
  state: ConsentState,
  secure: boolean,
): string {
  return (
    `${name}=${encodeState(state)}; Max-Age=${COOKIE_MAX_AGE}; Path=/; SameSite=Lax` +
    (secure ? "; Secure" : "")
  );
}
