/**
 * A coupon that came with a link (`?coupon=KOD`): what the cart remembers about it. The code itself lives in the stored
 * checkout (`couponCode`), so every way to pay sends it. What it takes off is in `cart-coupon.ts`.
 *
 * The keys are shared with the pages Bitsnap hosts (`/shop`, `/p/...`): both sides read and write the same code.
 */

/** The code of this visit (one browser tab), per project. */
const visitKey = (projectID: string) => `bitsnap_link_coupon:${projectID}`;
/** The code a link put in the cart, and when. */
const MARK_KEY = "bitsnap_link_coupon_cart";
/** An old link does not follow the buyer for months. Not shorter: another tab may still show the discount. */
export const LINK_COUPON_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_CODE_LENGTH = 64;
/** Tells the page around the cart that the buyer took the code off here. */
export const LINK_COUPON_REMOVED_EVENT = "bitsnap:link-coupon-removed";

type Mark = { projectID: string; code: string; at: number };

function readMark(projectID: string): Mark | undefined {
  try {
    const mark = JSON.parse(localStorage.getItem(MARK_KEY) ?? "null") as Partial<Mark> | null;
    return mark?.projectID === projectID && typeof mark.code === "string"
      ? { projectID, code: mark.code, at: typeof mark.at === "number" ? mark.at : 0 }
      : undefined;
  } catch {
    return undefined;
  }
}

/** The usable code of an address, `undefined` when it has none. */
export function linkCouponOf(search: string): string | undefined {
  const code = new URLSearchParams(search).get("coupon")?.trim();
  return code && code.length <= MAX_CODE_LENGTH ? code : undefined;
}

/**
 * What a page load does to the code in the cart: `set` a new one from the address, `drop` one from an old link, or
 * nothing. A code the shop put in the cart itself (`setCouponCodeIfPossible`) is only replaced, never dropped.
 */
export function adoptLinkCoupon(
  projectID: string,
  cart: { read: () => string | undefined; write: (code: string | undefined) => void },
): void {
  if (typeof window === "undefined") return;
  try {
    const code = linkCouponOf(window.location.search);
    if (code != null) {
      if (cart.read() !== code) cart.write(code);
      localStorage.setItem(MARK_KEY, JSON.stringify({ projectID, code, at: Date.now() } satisfies Mark));
      sessionStorage.setItem(visitKey(projectID), code);
      return;
    }
    const mark = readMark(projectID);
    if (mark == null || Date.now() - mark.at < LINK_COUPON_MAX_AGE_MS) return;
    localStorage.removeItem(MARK_KEY);
    if (cart.read() === mark.code) cart.write(undefined);
  } catch {
    // Blocked storage: there is no stored cart to put the code in either.
  }
}

/** The buyer took the code off, or paid with it: a reload, the next page or the next order must not bring it back. */
export function forgetLinkCoupon(projectID: string): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(MARK_KEY);
    sessionStorage.removeItem(visitKey(projectID));
  } catch {
    // Nothing stored.
  }
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has("coupon")) {
      url.searchParams.delete("coupon");
      window.history.replaceState(window.history.state, "", url);
    }
    window.dispatchEvent(new CustomEvent(LINK_COUPON_REMOVED_EVENT, { detail: { projectID } }));
  } catch {
    // An address that cannot change (a sandboxed frame) keeps the code; the cart does not have it.
  }
}
