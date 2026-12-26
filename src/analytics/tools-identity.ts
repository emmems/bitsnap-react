/**
 * Who the visitor is to the connected analytics tools (`shop-tools.ts`), for the server. Apart from the public
 * subpath `bitsnap-react/analytics`, which touches no cookie.
 */
import { externalConsent } from "@bitsnap/core/analytics";
import { normalizeProjectKey } from "./contract";
import { hasForeignTools, hasRunningTools } from "./shop-tools";

export const ANALYTICS_VISITOR_HEADER = "X-Bitsnap-Analytics";
/** Bitsnap ignores a longer identity. */
const MAX_IDENTITY_LENGTH = 2048;

type Choice = { id?: unknown; ts?: unknown; bv?: unknown; c?: { analytics?: boolean; marketing?: boolean } };
type Banner = { scope?: string; projectKey?: string | null; get?(): Choice | null };

/**
 * The header that ties an order to the visitor the tools know, so that Bitsnap can report the paid order from the
 * server. Empty unless the visitor agreed to analytics in the project's Bitsnap banner on this page: a seller's
 * own consent tool gives neither a consent id nor proof that its text names the tools, so nothing is sent for it.
 *
 *   1.<consent id>.<unix seconds>.<banner version>.<analytics>.<marketing>.<reported here>.<cookie value>
 *
 * "Reported here": the tools run on this page, so it tells them itself that the checkout started. The cookie alone
 * does not mean that: it can come from another page of the same domain.
 *
 * The format belongs to Bitsnap (`lib/analytics-visitor-header.ts` there); both sides test the same example.
 */
export function analyticsVisitorHeaders(projectID: string): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const projectKey = normalizeProjectKey(projectID);
    if (projectKey == null || externalConsent(window) != null) return {};
    if ((window.navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl === true) return {};
    const banner = (window as unknown as { BitsnapConsent?: Banner }).BitsnapConsent;
    if (banner?.projectKey !== projectKey) return {};
    // Without the script a site-wide banner may be Bitsnap's own.
    if (banner.scope !== "project" && !(banner.scope === "global" && hasForeignTools())) return {};
    const choice = banner.get?.();
    if (choice?.c?.analytics !== true) return {};
    const { id, ts, bv } = choice;
    const identity = readCookie(`bs_an_${projectKey}`);
    if (identity == null || identity.length > MAX_IDENTITY_LENGTH || !/^[A-Za-z0-9_-]+$/.test(identity)) return {};
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{16,64}$/.test(id)) return {};
    if (!isPositiveInteger(ts) || !isPositiveInteger(bv)) return {};
    const marketing = choice.c.marketing === true ? 1 : 0;
    return { [ANALYTICS_VISITOR_HEADER]: `1.${id}.${ts}.${bv}.1.${marketing}.${hasRunningTools() ? 1 : 0}.${identity}` };
  } catch {
    return {};
  }
}

/**
 * Whether this page tells the tools that a checkout started which goes on to Bitsnap's payment page. Exactly when
 * the header of the order says so: Bitsnap marks such an order, and its payment page then leaves the event out. In
 * any other case (no tools here, their script blocked, no header) that page reports it, if the buyer agrees there.
 */
export const reportsHostedCheckout = (projectID: string): boolean =>
  hasRunningTools() && Object.keys(analyticsVisitorHeaders(projectID)).length > 0;

const isPositiveInteger = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0;

function readCookie(name: string): string | undefined {
  for (const part of document.cookie.split(";")) {
    const index = part.indexOf("=");
    if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return undefined;
}
