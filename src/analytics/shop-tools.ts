/**
 * The analytics tools a seller connected in the Bitsnap dashboard (Google Analytics and others), seen from
 * this package. It knows none of them: it only says what happened in the shop, loads the script Bitsnap
 * hosts, and passes the visitor's identity on to the order (`tools-identity.ts`). So a new tool never needs a
 * release of this package.
 *
 * What is shared with the script is `window.__bitsnapEvents`: an array until the tools start, then an object
 * with the same `push`.
 */
import { HOST } from "@/src/components/checkout/constants";
import { normalizeProjectKey } from "./contract";

/** What a shop event is about: a product, or one line of the cart. */
export type ShopEventItem = {
  /** The id the cart takes: a variant or a product. */
  itemID: string;
  name: string;
  /** Gross price of one piece after discounts, in minor units (1999 = 19.99). */
  priceMinor: number;
  quantity: number;
};

/** What a visitor did in the shop. Never put personal data in it: every connected tool gets it. */
export type ShopEvent = {
  type: "product_viewed" | "cart_added" | "cart_removed" | "cart_viewed" | "checkout_started";
  currency: string;
  /** What the items are worth together, in minor units. The sum of the items when it is absent. */
  valueMinor?: number;
  items: readonly ShopEventItem[];
};

type SentEvent = Required<ShopEvent>;

type ToolsWindow = {
  __bitsnapEvents?: SentEvent[] | { push(event: SentEvent): unknown };
  /** The project whose tools run on a page Bitsnap does not serve. The hosted script sets it too. */
  __bitsnapAnalyticsTools?: string;
};

/** Without the script nobody reads the array, so it stops growing here. More than one visit makes. */
const MAX_WAITING_EVENTS = 200;

const toolsWindow = () => window as unknown as ToolsWindow;

/** The id of a line without the suffix of a product's only variant: the id the ad pixels and the product feed use. */
const catalogItemID = (id: string) => (id.length > "_default".length ? id.replace(/_default$/, "") : id);

/**
 * Tells the connected analytics tools what the visitor did. The cart of this package does it by itself; use it
 * for what the package cannot see: the page of a product (`product_viewed`) or a cart you draw yourself.
 *
 * It waits for the visitor's consent, goes nowhere without it, and does nothing on the server.
 */
export function reportShopEvent(event: ShopEvent): void {
  if (typeof window === "undefined") return;
  try {
    const items = event.items.map((item) => ({
      itemID: catalogItemID(item.itemID),
      name: item.name,
      priceMinor: Math.round(item.priceMinor),
      quantity: item.quantity,
    }));
    const valueMinor = Math.round(
      event.valueMinor ?? items.reduce((sum, item) => sum + item.priceMinor * item.quantity, 0),
    );
    const queue = (toolsWindow().__bitsnapEvents ??= []);
    if (Array.isArray(queue) && queue.length >= MAX_WAITING_EVENTS) return;
    queue.push({ type: event.type, valueMinor, currency: event.currency, items });
  } catch {
    // Analytics never breaks the shop.
  }
}

let lastCheckout: string | undefined;

/**
 * The buyer goes on to pay. The same content counts once: a wallet asks again on every change of the address,
 * and a buyer can try one method after another. Before Bitsnap's payment page ask `reportsHostedCheckout`
 * (`tools-identity.ts`) first: that page reports the start too.
 */
export function reportCheckoutStarted(checkout: Pick<ShopEvent, "currency" | "items">): void {
  if (typeof window === "undefined" || checkout.items.length === 0) return;
  const content = JSON.stringify([checkout.currency, checkout.items]);
  if (content === lastCheckout) return;
  lastCheckout = content;
  reportShopEvent({ type: "checkout_started", ...checkout });
}

/** The cart has other lines, or was closed: the next way to the payment is a new one. */
export function forgetCheckoutStarted(): void {
  lastCheckout = undefined;
}

/** The lines of a wallet button (`ApplePayButton`, `GooglePayButton`) as event items. */
export const walletEventItems = (
  items: readonly { id: string; name: string; price: number; quantity: number }[],
): ShopEventItem[] => items.map(({ id, name, price, quantity }) => ({ itemID: id, name, priceMinor: price, quantity }));

/** Whether the tools of a project run here: their script replaced the array. A blocked or missing one never does. */
export function hasRunningTools(): boolean {
  if (typeof window === "undefined") return false;
  const queue = toolsWindow().__bitsnapEvents;
  return queue != null && !Array.isArray(queue);
}

/** Whether this page asked for the tools of a project on an address Bitsnap does not serve. */
export function hasForeignTools(): boolean {
  return typeof window !== "undefined" && toolsWindow().__bitsnapAnalyticsTools != null;
}

const SCRIPT_PATH = "/embed/v1/analytics-tools.js";

/**
 * Runs the analytics tools connected in the dashboard of the project on this page, after the visitor's consent.
 * `<BitsnapCheckout analyticsTools>` does the same for a page with the cart; call this for the pages without one.
 * Once per page, for one project; it does nothing on the server.
 *
 * Do not use it when the page already reports to the same tool, for example with your own GA4 tag: every event
 * would count twice.
 */
export function loadAnalyticsTools(projectID: string, options: { host?: string } = {}): void {
  if (typeof document === "undefined") return;
  const projectKey = normalizeProjectKey(projectID);
  const win = toolsWindow();
  if (projectKey == null || win.__bitsnapAnalyticsTools != null) return;
  // A page of Bitsnap (a shop page with the cart) has the tools of its own.
  if (hasRunningTools()) return;
  win.__bitsnapAnalyticsTools = projectKey;
  const script = document.createElement("script");
  script.src = `${(options.host ?? HOST).replace(/\/+$/, "")}${SCRIPT_PATH}`;
  script.async = true;
  script.dataset.project = projectKey;
  document.head.appendChild(script);
}
