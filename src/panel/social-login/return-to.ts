/**
 * The addresses of a sign-in through Google, Apple or Facebook: which login
 * page may be returned to, and the two parameters the way back carries.
 */

/** `{one-time code}.{first characters of the challenge}` after a sign-in. */
export const AUTH_PARAM = "bs_auth";
/** `use_code`, `cancelled` or `failed` when there was none. */
export const AUTH_ERROR_PARAM = "bs_auth_error";

/**
 * The login page, asking for the code from the e-mail: as if the buyer had
 * chosen it on the provider's way back, so the page says so and goes to the form.
 */
export function codeLoginURL(loginURL: string): string {
  const url = new URL(loginURL, window.location.href);
  url.searchParams.set(AUTH_ERROR_PARAM, "use_code");
  return url.href;
}

const RETURN_URL_PARAM = "return_url";
const MAX_LENGTH = 2000;

/** Percent-decodes byte by byte; a stray `%` stays, and never throws. */
const decode = (value: string) =>
  value.replace(/%([0-9a-f]{2})/gi, (_, hex: string) =>
    String.fromCharCode(parseInt(hex, 16)),
  );

const nameOf = (part: string) => decode(part.split("=", 1)[0]!);

/** Splits an address into the part before `?`, the query and the hash (with `#`). */
function split(href: string): { base: string; query?: string; hash: string } {
  const hashAt = href.indexOf("#");
  const page = hashAt < 0 ? href : href.slice(0, hashAt);
  const hash = hashAt < 0 ? "" : href.slice(hashAt);
  const queryAt = page.indexOf("?");
  return queryAt < 0
    ? { base: page, hash }
    : { base: page.slice(0, queryAt), query: page.slice(queryAt + 1), hash };
}

/** The address without `bs_auth` and `bs_auth_error`; everything else stays as it was written. */
export function withoutAuthParams(href: string): string {
  const { base, query, hash } = split(href);
  if (query === undefined) return href;
  const parts = query.split("&");
  const kept = parts.filter((part) => {
    const name = nameOf(part);
    return name !== AUTH_PARAM && name !== AUTH_ERROR_PARAM;
  });
  if (kept.length === parts.length) return href;
  return base + (kept.length > 0 ? `?${kept.join("&")}` : "") + hash;
}

/**
 * Whether a parameter could send the buyer elsewhere: an address, or the start
 * of one, as written or percent-encoded. Browsers skip control characters and
 * read `\` as `/`, so both count. An address inside a longer value counts too.
 */
function looksLikeAddress(value: string): boolean {
  let text = value;
  for (let round = 0; round < 4; round += 1) {
    // eslint-disable-next-line no-control-regex
    const plain = text.replace(/[\u0000-\u0020\u007f+]/g, "");
    if (/https?:|:[\\/]{2}|\\\\|^[\\/]{2}/i.test(plain)) return true;
    text = decode(text);
  }
  return false;
}

/**
 * Whether a path could lead elsewhere, as written or percent-encoded: a script or a proxy that reads it again may take
 * `//`, `\` or a scheme in it for an address. Stricter than a value, where `/a//b` is text.
 */
function pathLooksLikeAddress(path: string): boolean {
  let text = path;
  for (let round = 0; round < 4; round += 1) {
    // eslint-disable-next-line no-control-regex
    if (/\/{2}|\\|https?:/i.test(text.replace(/[\u0000-\u001f\u007f]/g, ""))) return true;
    text = decode(text);
  }
  return false;
}

/**
 * The address to come back to after the provider, or `undefined` when the
 * server would refuse this page (then no buttons are shown): only `https`, the
 * default port, no credentials, at most 2000 characters, and nothing in the path,
 * the query or after `#` that looks like an address. The server has the same rules
 * (Bitsnap, `server/buyer-social-login/return-to.ts`); this side may refuse more, never
 * less, and `return-to-examples.json` is the same file in both repositories. A login
 * page opened with `return_url` is refused too: that sign-in hands its token on.
 */
export function socialReturnTo(href: string): string | undefined {
  const address = withoutAuthParams(href);
  if (address.length > MAX_LENGTH) return undefined;
  // `new URL` drops these without a word, so the parts read below would not be the parts the server reads.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f]|^ | $/.test(address)) return undefined;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" || url.port || url.username || url.password) return undefined;

  const { base, query = "", hash } = split(address);
  // `new URL` turns a `\` of the path into `/`, so that one shows only in the address as it came.
  if (base.includes("\\") || pathLooksLikeAddress(url.pathname)) return undefined;
  for (const part of [...query.split("&"), ...hash.slice(1).split(/[?&]/)]) {
    const name = nameOf(part);
    if (name === RETURN_URL_PARAM || name === AUTH_PARAM || name === AUTH_ERROR_PARAM) return undefined;
    if (looksLikeAddress(name) || looksLikeAddress(part.slice(part.indexOf("=") + 1))) return undefined;
  }
  return address;
}
