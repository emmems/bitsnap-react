/**
 * A coupon that came with a link (`?coupon=KOD`): what the cart remembers about it. The code itself lives in the stored
 * checkout (`couponCode`), so every way to pay sends it. What it takes off is in `cart-coupon.ts`.
 *
 * The keys are shared with the pages Bitsnap hosts (`/shop`, `/p/...`): both sides read and write the same code.
 */

/** The code of this visit (one browser tab), per project. */
const visitKey = (projectID: string) => `bitsnap_link_coupon:${projectID}`;
/** Since when this tab has it. */
const sinceKey = (projectID: string) => `${visitKey(projectID)}:since`;
/** The code a cart was paid with, and when its order was made: for every tab of the browser. */
const paidKey = (projectID: string) => `bitsnap_paid_coupon:${projectID}`;
/** The code a link put in the cart, and when. */
const MARK_KEY = "bitsnap_link_coupon_cart";
/** An old link does not follow the buyer for months. Not shorter: another tab may still show the discount. */
export const LINK_COUPON_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_CODE_LENGTH = 64;
/** Tells the page around the cart that the buyer took the code off here. */
export const LINK_COUPON_REMOVED_EVENT = "bitsnap:link-coupon-removed";
/** And that they put it back. */
export const LINK_COUPON_RESTORED_EVENT = "bitsnap:link-coupon-restored";

/** An order was paid and the cart no longer has what it was made of. `code`: what it was paid with; `at`: when it was made, so a visit that began later goes on. */
export const CART_PAID_EVENT = "bitsnap:cart-paid";
/** `since`: when the visit that brought it began. `own`: the buyer or the site typed the same code later, so another link does not replace it. */
type Mark = { projectID: string; code: string; at: number; since: number; own?: true };

function readMark(projectID: string): Mark | undefined {
  try {
    const mark = JSON.parse(localStorage.getItem(MARK_KEY) ?? "null") as Partial<Mark> | null;
    if (mark?.projectID !== projectID || typeof mark.code !== "string") return undefined;
    const { code, at = 0, since = at, own } = mark;
    return { projectID, code, at, since, ...(own === true ? { own } : {}) };
  } catch {
    return undefined;
  }
}

/** The code as the buyer reads it: in capitals, unless they would not lead back to it ("ß" becomes "SS"). */
export function linkSpelling(code: string): string {
  const capitals = code.toUpperCase();
  return capitals.toLowerCase() === code.toLowerCase() ? capitals : code;
}

/** The usable code of an address, `undefined` when it has none. */
export function linkCouponOf(search: string): string | undefined {
  const code = new URLSearchParams(search).get("coupon")?.trim();
  return code && code.length <= MAX_CODE_LENGTH ? code : undefined;
}

/** Whether the code in the cart is the one a link put there. A site's own code (`setCouponCodeIfPossible`) is not ours. */
export const isLinkCoupon = (projectID: string, code: string | undefined): boolean =>
  code != null && readMark(projectID)?.code === code;

function remember(projectID: string, code: string, since = Date.now()): void {
  // Another tab can have begun a later visit with the same code.
  const before = readMark(projectID);
  const newest = before?.code === code ? Math.max(before.since, since) : since;
  localStorage.setItem(MARK_KEY, JSON.stringify({ projectID, code, at: Date.now(), since: newest } satisfies Mark));
  sessionStorage.setItem(visitKey(projectID), code);
  sessionStorage.setItem(sinceKey(projectID), String(since));
}

/** The buyer pressed the link again. A reload and the way back open the page of the visit before. */
const isNewVisit = () =>
  (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type === "navigate";

const readPaid = (projectID: string) => JSON.parse(localStorage.getItem(paidKey(projectID)) ?? "null") as { code: string; at: number } | null;

/** Lets go of the code of this tab when an order made since was paid with it, whichever tab paid. `false`: nothing to let go of. */
function endPaidVisit(projectID: string, { keepsAddress }: { keepsAddress: boolean }): boolean {
  const code = sessionStorage.getItem(visitKey(projectID));
  const paid = readPaid(projectID);
  if (
    code == null ||
    paid?.code.toLowerCase() !== code.toLowerCase() ||
    Number(sessionStorage.getItem(sinceKey(projectID))) > paid.at
  )
    return false;
  dropVisit(projectID);
  if (!keepsAddress) dropFromAddress(code);
  return true;
}

/** An open page finds out at once that another tab paid with the code. */
export function followPaidCoupon(projectID: string): () => void {
  const look = ({ key }: StorageEvent) => {
    try {
      if (key === paidKey(projectID)) endPaidVisit(projectID, { keepsAddress: false });
    } catch {
      // Nothing readable: the next page load looks again.
    }
  };
  window.addEventListener("storage", look);
  return () => window.removeEventListener("storage", look);
}

function dropVisit(projectID: string): void {
  sessionStorage.removeItem(visitKey(projectID));
  sessionStorage.removeItem(sinceKey(projectID));
}

function dropFromAddress(code: string): void {
  try {
    const url = new URL(window.location.href);
    // Only our code: the parameter can be the site's own.
    if (linkCouponOf(url.search) === code) {
      url.searchParams.delete("coupon");
      window.history.replaceState(window.history.state, "", url);
    }
  } catch {
    // An address that cannot change (a sandboxed frame) keeps the code; the cart does not have it.
  }
}

/**
 * The buyer typed a code (the coupon field of the Apple Pay sheet) or the site set one: from now on it is theirs, so no
 * link replaces it and no old link takes it off. A code of a link that it replaces, or that was cleared, does not come
 * back with a reload.
 */
export function ownCartCoupon(projectID: string, before: string | undefined, code: string | undefined): void {
  if (typeof window === "undefined") return;
  if (before !== code) forgetLinkCoupon(projectID, before, { tell: true });
  const mark = readMark(projectID);
  if (code == null || mark?.code !== code) return;
  try {
    localStorage.setItem(MARK_KEY, JSON.stringify({ ...mark, own: true } satisfies Mark));
  } catch {
    // Blocked storage: the cart keeps the code for this page.
  }
}

type StoredCode = { read: () => string | undefined; write: (code: string | undefined) => void };

/**
 * What a page load does to the code in the cart: puts in the one of the address, drops the one of an old link, or
 * nothing. A code the site put in the cart itself is never replaced and never dropped. `readsAddress: false`: `?coupon=`
 * means something else on this site.
 */
export function adoptLinkCoupon(projectID: string, cart: StoredCode, { readsAddress = true } = {}): void {
  if (typeof window === "undefined") return;
  try {
    const stored = cart.read();
    const mark = readMark(projectID);
    const isOwn = stored != null && (stored !== mark?.code || mark.own === true);
    endPaidVisit(projectID, { keepsAddress: !readsAddress || isNewVisit() });
    const code = readsAddress ? linkCouponOf(window.location.search) : undefined;
    if (code != null && !isOwn) {
      if (stored !== code) cart.write(code);
      // A reload goes on with the visit it had.
      const since = sessionStorage.getItem(visitKey(projectID)) === code ? Number(sessionStorage.getItem(sinceKey(projectID))) : Date.now();
      remember(projectID, code, isNewVisit() ? performance.timeOrigin : since);
      return;
    }
    if (mark == null || Date.now() - mark.at < LINK_COUPON_MAX_AGE_MS) return;
    localStorage.removeItem(MARK_KEY);
    if (stored === mark.code && !isOwn) cart.write(undefined);
  } catch {
    // Blocked storage: there is no stored cart to put the code in either.
  }
}

/**
 * The buyer took the code of a link off (`tell`: the page around the cart hears it), or made an order with it that is paid
 * (`usedAt`): a reload, the next page or the next order must not bring it back. `false`, and nothing happens, for a code no
 * link put in the cart, and for one of a visit that began after that order.
 */
export function forgetLinkCoupon(projectID: string, code: string | undefined, { tell, usedAt = Infinity }: { tell: boolean; usedAt?: number }): boolean {
  if (typeof window === "undefined" || code == null || !isLinkCoupon(projectID, code)) return false;
  const mark = readMark(projectID);
  // Paid with a code the buyer or the site set: it stays, as it does without a link.
  if (!tell && (mark?.own === true || (mark?.since ?? 0) > usedAt)) return false;
  try {
    localStorage.removeItem(MARK_KEY);
    dropVisit(projectID);
  } catch {
    // Nothing stored.
  }
  dropFromAddress(code);
  if (tell) window.dispatchEvent(new CustomEvent(LINK_COUPON_REMOVED_EVENT, { detail: { projectID } }));
  return true;
}

/** The buyer wants the code back right after taking it off. */
export function restoreLinkCoupon(projectID: string, code: string): void {
  try {
    remember(projectID, code);
  } catch {
    // Blocked storage: the cart keeps it for this page.
  }
  window.dispatchEvent(new CustomEvent(LINK_COUPON_RESTORED_EVENT, { detail: { projectID, code } }));
}

/** An order made with this code is paid. Every tab hears of it. An earlier order that is confirmed later changes nothing. */
export function rememberPaidCoupon(projectID: string, code: string, at: number): void {
  try {
    const before = readPaid(projectID);
    if (before?.code.toLowerCase() === code.toLowerCase() && before.at > at) return;
    localStorage.setItem(paidKey(projectID), JSON.stringify({ code, at }));
  } catch {
    // Blocked storage: no other tab reads the cart either.
  }
}

/** Tells the page around the cart, after the cart is written: it stops promising the code that was used. */
export function tellCartPaid(projectID: string, code: string | undefined, at: number): void {
  window.dispatchEvent(new CustomEvent(CART_PAID_EVENT, { detail: { projectID, code, at } }));
}
