import { DEFAULT_HOST, HOST } from "./constants";

/** The only `/buy` code whose answer may carry a "payments soon" page. */
export const NO_PAYMENT_GATEWAY = "no-payment-gateway";

/** What the address of a failed `/buy` is checked against. */
export type ComingSoonContext = {
  /** The hashed project id the request went to. */
  projectID: string;
  /** The first item of the request: the only product the page may name. */
  productId?: string;
  /** The host requests go to; defaults to the configured `HOST`. */
  host?: string;
};

/**
 * The origin requests go to: `host`, or the page's own origin when `host` is
 * empty (same-origin setup). `undefined` when neither can be read.
 */
function originOf(host: string): string | undefined {
  try {
    if (host.trim().length > 0) return new URL(host).origin;
    if (typeof window !== "undefined") return window.location.origin;
  } catch {
    // Not a URL: nothing is trusted from it.
  }
  return undefined;
}

/**
 * Returns the "payments soon" page a failed `/buy` named, only when it is the
 * page of this shop on a Bitsnap origin; `undefined` for anything else.
 *
 * The backend answers `no-payment-gateway` of a live cart of a shop with no
 * payment method with `comingSoonUrl`: an absolute address on its app origin
 * (`https://bitsnap.pl` even when the request came through a shop domain). So
 * the address is trusted only when:
 * - its origin is the configured host's or the default `https://bitsnap.pl`;
 * - its path is exactly `/payment/unavailable/<projectID>`;
 * - its query is `reason=soon` and at most `product=<the first item>`, each once;
 * - it has no user info and no fragment.
 *
 * Nothing else (another host, shop or product, `javascript:`, a relative path,
 * an extra parameter) is followed: this is never an open redirect.
 */
export function trustedComingSoonUrl(
  raw: unknown,
  context: ComingSoonContext,
): string | undefined {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2048) {
    return undefined;
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  const trusted = new Set<string>([new URL(DEFAULT_HOST).origin]);
  const own = originOf(context.host ?? HOST);
  if (own != null) trusted.add(own);
  if (!trusted.has(url.origin)) return undefined;
  if (url.username !== "" || url.password !== "" || url.hash !== "") {
    return undefined;
  }
  if (
    url.pathname !==
    `/payment/unavailable/${encodeURIComponent(context.projectID)}`
  ) {
    return undefined;
  }
  const keys = [...url.searchParams.keys()];
  if (keys.some((key) => key !== "reason" && key !== "product")) {
    return undefined;
  }
  const reasons = url.searchParams.getAll("reason");
  if (reasons.length !== 1 || reasons[0] !== "soon") return undefined;
  const products = url.searchParams.getAll("product");
  if (products.length > 1) return undefined;
  if (products.length === 1 && products[0] !== context.productId) {
    return undefined;
  }
  return url.href;
}

/**
 * The checked "payments soon" page of a buy `Err` (`createPaymentURL` keeps
 * only a trusted one), or `undefined`: then the error is shown as before.
 */
export function comingSoonUrlOf(err: {
  error: unknown;
  data?: unknown;
}): string | undefined {
  if (err.error !== NO_PAYMENT_GATEWAY) return undefined;
  const data = err.data as { comingSoonUrl?: unknown } | null | undefined;
  return typeof data?.comingSoonUrl === "string" ? data.comingSoonUrl : undefined;
}

/**
 * Sends this tab to a page. An object so tests can see where a click goes
 * (jsdom cannot navigate).
 */
export const pageNavigation = {
  open(url: string): void {
    if (typeof window !== "undefined") window.location.assign(url);
  },
};
