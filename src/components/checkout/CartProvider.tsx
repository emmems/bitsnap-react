import { setAllowedReturnOrigins, setPanelConfig } from "@/src/panel/config";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useState } from "react";
import { PublicApiClient } from "src/public.api.client";
import { getCartInstrument, type Instrument } from "@/src/analytics/instrument";
import {
  forgetCheckoutStarted,
  reportCheckoutStarted,
  reportShopEvent,
} from "@/src/analytics/shop-tools";
import { reportsHostedCheckout } from "@/src/analytics/tools-identity";
import type { ExpressCartUpload } from "@/src/express/contracts";
import { withClientParam } from "@/src/lib/client-header";
import { HOST, setCustomHost } from "./constants";
import { sendAnalyticEvent } from "./frontent.analytics";
import { requestPaymentURL } from "./buy-request";
import { buildURL } from "./helper.methods";
import { Err, isErr } from "./lib/err";
import {
  cartItemURL,
  cartProductID,
  findMissingProductIDs,
  findProductForCartItem,
} from "./cart-items";
import type { LinkRequest } from "./link.request";
import { fetchCartDelivery, type CartDeliveryAnswer } from "./cart-delivery";
import { catalogUnitPrice, payWhatYouWantKind } from "./cart-view";
import { createPaymentURL, getPaymentMethodChoice, injectReferenceToRequestIfNeeded } from "./methods";
import type { SingleProduct, SingleProductVariant } from "./product.details.model";
import { useCheckoutStore } from "./state";
import {
  parseCountryList,
  parseStoredCheckout,
  type Checkout,
  type CheckoutProduct,
  type GooglePayConfig,
} from "./validate";
import { CART_PAID_EVENT, forgetLinkCoupon, ownCartCoupon, rememberPaidCoupon, tellCartPaid } from "./link-coupon";
import { getLocale, normalizeLocale } from "./locale";
import {
  readSnapshot as readCartSnapshot,
  toLineDetails,
  writeSnapshot as writeCartSnapshot,
  type CartLineDetails,
  type SnapshotAnswer,
} from "./cart-snapshot";
import { useCheckoutTextsConfig } from "./texts.context";
import { clearPendingOrder, readPendingOrder, resolvePendingOrder, type PendingOrderLine } from "./pending-order";
import type { PaymentMethod, PaymentMethodChoice } from "./payment-method";
import { createPurchase, type Purchase, type SettledOrder } from "./purchase";
import { closeAttempt, endAttempt, readPurchase } from "./purchase-server";
import { newID } from "./order-id";
import { createWalletAvailability } from "./wallet-availability";

export const MARKETING_AGREEMENT_ID = "__m_a";

type CartProduct = {
  productID: string;
  quantity: number;
  metadata?: { [key: string]: string | undefined };
  /** Product page the cart item links to (image and name). */
  url?: string;

  // Those fields are used to send the price and currency to the analytics
  name?: string;
  price?: number;
  currency?: string;
  priceVersion?: string;
  /** Buyer chosen pay-what-you-want amount, in minor units per item. */
  amount?: number;

  /** Where `add_to_cart` is reported; defaults to the mounted `<BitsnapCheckout>`. */
  analytics?: Instrument;
};

export interface CartMethods {
  checkIfApplePayIsAvailable(): Promise<boolean>;
  /** The shop's Google Pay account; `null` when it takes none, or that cannot be read. */
  getGooglePayShop(): Promise<GooglePayConfig | null>;

  addProduct(args: CartProduct): Promise<Err | void>;

  getProducts: () => Promise<
    | Err
    | {
        id: string;
        productID: string;
        quantity: number;
        metadata?: { [key: string]: string | undefined };
        /** Product page given when the item was added. */
        url?: string;
        details?: SingleProduct;
        /** The catalog product, when `productID` is one of its variants. */
        catalogProductID?: string;
      }[]
  >;

  updateQuantity(args: { id: string; quantity: number }): Promise<Err | void>;

  removeProductFromCart: (args: { id: string }) => Promise<Err | void>;

  clearCart: () => Promise<Err | void>;

  getNumberOfElementsInCart: () => Promise<number>;

  setCouponCodeIfPossible: (couponCode?: string) => Promise<Err | void>;
  setDeliveryMethod: (deliveryMethod?: string) => Promise<Err | void>;
  setPostalCode: (postalCode?: string) => Promise<Err | void>;
  setEmail: (email?: string) => Promise<Err | void>;
  setCountry: (country: string) => Promise<Err | void>;
  getCountry: () => Promise<Err | string>;
  getAvailableCountries: () => Promise<Err | { name: string; code: string }[]>;

  /**
   * Whether the buyer may choose between paying online, paying the seller by
   * hand and paying on delivery for the current cart. `null` (also on any failure) means nothing
   * to choose.
   */
  getPaymentMethodChoice: () => Promise<PaymentMethodChoice | null>;

  /**
   * What the delivery of the current cart costs, and with a coupon code the
   * whole cart. `null` on any failure; `delivery: null` when nothing certain
   * can be said before checkout.
   */
  getDelivery: (args?: {
    /** Internal: the loyalty session of a signed-in buyer (`loyaltySessionToken`). */
    sessionToken?: string;
  }) => Promise<CartDeliveryAnswer | null>;

  /**
   * Creates the order of the cart (`/buy`). `paymentMethod` is sent only when
   * given, that is when the buyer was offered the choice. `shownAmounts`: internal.
   */
  redirectToNextStep: (args?: {
    paymentMethod?: PaymentMethod;
    shownAmounts?: Record<string, number>;
    /** Internal: the stored lines `/buy` is built from; `false` sends nothing (`cart-changed`). */
    accept?: (lines: LocalCartLine[]) => boolean;
  }) => Promise<
    Err | { url: string; orderId?: string; projectId?: string }
  >;

  justRedirectToPayment: (args: {
    email?: string;
    productID: string;
    name?: string;
    country?: string;
    marketingAgreement?: boolean;
    locale?: string;
  }) => Promise<
    | Err
    | {
        url: string;
      }
  >;
}

const CartProviderContext = createContext<CartMethods | undefined>(undefined);

export var bitsnapProjectID: string | undefined = undefined;
export function setProjectID(projectID: string) {
  setPanelConfig({
    projectID,
  });
  bitsnapProjectID = projectID;
  if (typeof window !== "undefined") {
    setAllowedReturnOrigins([window.location.origin]);
  }
}

export function getProjectID(): string | undefined {
  if (bitsnapProjectID != null) {
    return bitsnapProjectID;
  }
  if (typeof document === "undefined") {
    return undefined;
  }
  const me = document.querySelector(
    'script[data-id][data-name="internal-cart"]',
  );
  const projectID = me?.getAttribute("data-id");
  return projectID ?? undefined;
}

export { getLocale, setLocale } from "./locale";

function getNewHostIfExist(): string | undefined {
  const me = document.querySelector(
    'script[data-id][data-name="internal-cart"]',
  );
  const customHost = me?.getAttribute("data-custom-host");
  return customHost ?? undefined;
}

const CartProvider = ({
  children,
  locale,
}: {
  children: React.ReactNode;
  locale?: string;
}) => {
  const [queryClient] = useState(() => new QueryClient());
  const textsConfig = useCheckoutTextsConfig();

  useEffect(() => {
    updateNumberOfProductsInCart();
    // Keeps the `storage` listener on while the drawer is closed, so the badge
    // follows a cart changed in another tab.
    return subscribeToLocalCart(() => {});
  }, []);

  const projectID = getProjectID();

  // An order that was left for the payment page clears the cart once it is paid.
  useEffect(() => {
    if (projectID == null) {
      return;
    }
    // An open drawer refetches on focus before the order answers.
    const refresh = () => void queryClient.invalidateQueries({ queryKey: ["cart-products"] });
    window.addEventListener(CART_PAID_EVENT, refresh);
    const stop = purchaseOf().subscribe(() => {});
    return () => {
      window.removeEventListener(CART_PAID_EVENT, refresh);
      stop();
    };
  }, [projectID, queryClient]);

  if (projectID == null) {
    return <></>;
  }

  const checkoutMethods = getCheckoutMethods(
    projectID,
    locale ?? textsConfig.locale,
  );

  return (
    <QueryClientProvider client={queryClient}>
      <CartProviderContext.Provider value={checkoutMethods}>
        {children}
      </CartProviderContext.Provider>
    </QueryClientProvider>
  );
};

const purchases = new Map<string, Purchase>();

const PURCHASE_KEY = "bitsnap-purchase";

/** The purchase of the cart, or the one of a button with its own products (`key`). */
export function purchaseOf(key: string = PURCHASE_KEY): Purchase {
  let purchase = purchases.get(key);
  if (purchase == null) {
    purchase = createPurchase(key, {
      storage: () => localStorage,
      projectID: getProjectID,
      newID,
      takeOver() {
        // Taken away from a tab with an older version, which would take its lines out of the cart as well.
        const order = key === PURCHASE_KEY ? readPendingOrder() : undefined;
        if (order != null) clearPendingOrder();
        return order;
      },
      read: readPurchase,
      end: endAttempt,
      close: closeAttempt,
      // A button with its own products leaves the cart and its code alone.
      handOver: key === PURCHASE_KEY ? handOverCart : () => {},
      named: key === PURCHASE_KEY ? nameHandOver : () => {},
      bought: key === PURCHASE_KEY ? takeOrderOut : () => {},
      listen(changed, arrived) {
        const hear = (event: StorageEvent) => {
          if (event.key == null || event.key === key) changed();
        };
        const look = () => {
          if (document.visibilityState === "visible") arrived();
        };
        window.addEventListener("storage", hear);
        window.addEventListener("pageshow", look);
        document.addEventListener("visibilitychange", look);
        return () => {
          window.removeEventListener("storage", hear);
          window.removeEventListener("pageshow", look);
          document.removeEventListener("visibilitychange", look);
        };
      },
      isVisible: () => document.visibilityState !== "hidden",
    });
    purchases.set(key, purchase);
  }
  return purchase;
}

/** What the buyer picked that changes the totals (for cache keys of wallet previews). */
export function getCheckoutSelection() {
  const { country, couponCode, selectedDeliveryMethod, postalCode, email } =
    getCheckout() ?? emptyCheckout;
  return { country, couponCode, selectedDeliveryMethod, postalCode, email };
}

/** The products of the cart right now, for the order that is about to be paid. */
export const getCartLines = (): SettledOrder["lines"] => readLocalCartLines().map(({ productID: id, quantity }) => ({ id, quantity }));

/** The coupon code of the stored cart, for the code of a link (`link-coupon.ts`). */
export const storedCoupon = {
  read: (): string | undefined => getCheckout().couponCode,
  write: (couponCode: string | undefined): void => saveCheckout({ ...getCheckout(), couponCode }),
};

const countsOf = (lines: readonly { productID: string; quantity: number }[] = []) => {
  const counts: Record<string, number> = {};
  for (const { productID, quantity } of lines) counts[productID] = (counts[productID] ?? 0) + quantity;
  return counts;
};

/** Longer than a purchase is asked about after the last thing that happened to it (`purchase.ts`). */
const HANDED_MS = 90 * 24 * 60 * 60_000;

/** A purchase starts with an order that has no name yet: this one is called by the start. */
const isUnnamed = (key: string) => key.startsWith("pu_");
/** The hand-overs of a purchase whose orders have no name yet, the oldest first. */
const unnamedOf = (handed: Handed, purchaseID: string) =>
  Object.entries(handed)
    .filter(([key, one]) => one.purchaseID === purchaseID && isUnnamed(key))
    .sort(([, one], [, other]) => one.at - other.at);

/** What is in the cart now is what the order `key` is for. Without a key the last hand-over of this button (of any
 * button) was changed. */
export function handOverCart(purchaseID: string, key?: string, by?: string, known?: string[]) {
  const handed = Object.fromEntries(Object.entries(readHanded() ?? {}).filter(([, { at }]) => Date.now() - at < HANDED_MS));
  const checkout = getCheckout();
  const lines = countsOf(checkout.products);
  const name = key ?? unnamedOf(handed, purchaseID).filter(([, one]) => (by == null ? one.by != null : one.by === by)).at(-1)?.[0] ?? purchaseID;
  const before = handed[name];
  writeCheckout(checkout, { ...handed, [name]: { purchaseID, by: by ?? before?.by, known: before?.known ?? known, lines, ordered: lines, at: Date.now() } });
}

/** Without an order there is none for it: the server refused it. */
export function nameHandOver(key: string, orderID?: string) {
  const { [key]: own, ...handed } = readHanded() ?? {};
  if (own != null && key !== orderID) writeCheckout(getCheckout(), orderID != null ? { ...handed, [orderID]: own } : handed);
}

const isSame = (one: Record<string, number>, other: Record<string, number>) =>
  Object.keys({ ...one, ...other }).every((id) => one[id] === other[id]);

/**
 * An order is paid or placed: what was bought leaves the cart, with the code of the visit it was made in. The one place that
 * does it, once for an order, whoever hears of it first. Each order takes only what the cart handed over to it: what the
 * buyer added since, or took out and put back, stays.
 */
export function takeOrderOut(purchaseID: string, { orderId, lines, code }: SettledOrder, { at: began, method } = { at: Date.now(), method: "" }): void {
  const checkout = getCheckout();
  const now = countsOf(checkout.products);
  const bought = countsOf(lines.map(({ id: productID, quantity }) => ({ productID, quantity })));
  // A tab with an older version writes the cart without what was handed over. Then nobody knows what came later.
  const handed = readHanded() ?? { [orderId]: { purchaseID, lines: now, ordered: now, at: Date.now() } };
  // The answer that names the order can be lost: it is the one of this button, of these lines, and of that time (the server
  // tells the second). In InPost's app it comes minutes after its press, and never before.
  const awayFrom = ([, { at, by }]: [string, Handed[string]]) => {
    const away = Math.floor((at - began) / 1000);
    return Math.abs(away) + (away > 0 && by === "inpost_pay" ? HANDED_MS : 0);
  };
  const unnamed = unnamedOf(handed, purchaseID).filter(([, { known }]) => !known?.includes(orderId)).reverse().sort((one, other) => awayFrom(one) - awayFrom(other));
  const [its = unnamed] = [method, undefined].map((by) => unnamed.filter(([, one]) => one.by === by)).filter(({ length }) => length > 0);
  const key = handed[orderId] != null ? orderId : (its.find(([, { ordered }]) => isSame(ordered, bought)) ?? its[0])?.[0];
  const own = key != null ? handed[key] : undefined;
  if (key == null || own == null || own.isTaken) return;
  for (const id of Object.keys(bought)) bought[id] = Math.min(bought[id]!, own.lines[id] ?? 0);
  const left = { ...bought };
  const products = (checkout.products ?? []).flatMap((line) => {
    const gone = Math.min(line.quantity, left[line.productID] ?? 0);
    if (gone === 0) return [line];
    left[line.productID]! -= gone;
    return line.quantity > gone ? [{ ...line, quantity: line.quantity - gone }] : [];
  });
  const projectID = getProjectID();
  if (projectID != null && code != null) rememberPaidCoupon(projectID, code, own.at);
  // Not "removed": the buyer has bought, not changed their mind. A code that came after the order stays.
  const isPaidWithLink =
    projectID != null &&
    checkout.couponCode?.toLowerCase() === code?.toLowerCase() &&
    forgetLinkCoupon(projectID, checkout.couponCode, { tell: false, usedAt: own.at });
  delete handed[key];
  // The same pieces can be a part of another order that is not paid.
  for (const one of Object.values(handed))
    one.lines = Object.fromEntries(Object.entries(one.lines).map(([id, count]) => [id, Math.max(0, count - (bought[id] ?? 0))]));
  handed[orderId] = { purchaseID, lines: {}, ordered: {}, at: own.at, isTaken: true };
  writeCheckout({ ...checkout, couponCode: isPaidWithLink ? undefined : checkout.couponCode, products }, handed);
  updateNumberOfProductsInCart();
  if (projectID != null) tellCartPaid(projectID, code);
}

/**
 * Internal options of the `/products` read (not part of `CartMethods`):
 * - `writeSnapshot` (default `true`): remember the answer in the local cart
 *   snapshot. The add price check passes `false`: the add writes it itself
 *   after the line is saved (plan P6, N4).
 * - `revalidate`: bypass the HTTP cache (`cache: "no-cache"`, no extra header,
 *   so no preflight), for the price gate (D18, N3).
 */
type GetProductsArgs = {
  items?: CheckoutProduct[];
  locale?: string;
  writeSnapshot?: boolean;
  revalidate?: boolean;
};

// @ts-ignore
export const getProducts: (
  projectID: string,
  args?: GetProductsArgs,
) => Promise<
  | Err
  | {
      id: string;
      productID: string;
      quantity: number;
      metadata?: { [key: string]: string | undefined };
      url?: string;
      details?: SingleProduct;
      /** The catalog product, when `productID` is one of its variants. */
      catalogProductID?: string;
    }[]
> = async (projectID: string, args?: GetProductsArgs) => {
  let products: CheckoutProduct[] = [];

  if (args?.items != null && args.items.length > 0) {
    products = args.items;
  } else {
    products = getCheckout()?.products ?? [];
  }

  const productIds = Array.from(
    new Set(products.map((product) => product.productID)),
  );

  if (productIds.length === 0) {
    return [];
  }

  const params = new URLSearchParams();
  params.set("ids", productIds.join(","));
  // One spelling for the drawer, the add and the wallets (N16).
  const locale = normalizeLocale(args?.locale) ?? getLocale();
  params.set("locale", locale);

  let payload: {
    success: boolean;
    message?: string | undefined;
    result?: SingleProduct[] | undefined;
  };
  try {
    const result = await fetch(
      withClientParam(buildURL(projectID, `/products?${params.toString()}`)),
      args?.revalidate === true
        ? { method: "GET", cache: "no-cache" }
        : { method: "GET" },
    );

    // A backend failure is not an empty cart.
    if (result.status != 200) {
      return Err("products-load-failed", "internal");
    }

    payload = await result.json();
  } catch (e) {
    console.warn("cannot load the products of the cart", e);
    return Err("products-load-failed", "internal");
  }

  // Items the backend does not know (removed product, wrong id) are dropped.
  const resolved = products.flatMap((product) => {
    const details = findProductForCartItem(product.productID, payload.result);
    if (details == null) {
      return [];
    }
    return [
      {
        ...product,
        details: resolveProductDetailsFromSingleProduct(
          product.productID,
          details,
        ),
        catalogProductID: details.id,
      },
    ];
  });
  if (args?.writeSnapshot !== false) {
    rememberProducts(projectID, locale, resolved, products);
  }
  return resolved;
};

/**
 * Writes `/products` details into the local snapshot (the one write path,
 * `cart-snapshot.ts`, never throws). Entries are kept for the products of the
 * local cart and of `extra` (the items of the call).
 */
function rememberProducts(
  projectID: string,
  locale: string,
  resolved: {
    productID: string;
    details?: SingleProduct;
    catalogProductID?: string;
  }[],
  extra: { productID: string }[] = [],
): void {
  try {
    const answers: SnapshotAnswer[] = resolved.flatMap((line) =>
      line.details == null
        ? []
        : [
            {
              productID: line.productID,
              details: toLineDetails(line.details),
              ...(line.catalogProductID != null
                ? { catalogProductID: line.catalogProductID }
                : {}),
            },
          ],
    );
    const referenced = new Set<string>(extra.map((line) => line.productID));
    for (const line of readLocalCartLines()) {
      referenced.add(line.productID);
    }
    writeCartSnapshot(locale, answers, referenced, { projectID });
  } catch {
    // a cache must never break the cart
  }
}

/** Writes a drawer answer into the local snapshot (never throws). */
export function rememberCartAnswer(
  projectID: string,
  locale: string | undefined,
  answer: CartProductsAnswer,
): void {
  try {
    const referenced = new Set(readLocalCartLines().map((line) => line.productID));
    writeCartSnapshot(
      normalizeLocale(locale) ?? getLocale(),
      answer.entries,
      referenced,
      { projectID },
    );
  } catch {
    // a cache must never break the cart
  }
}

/** One server answer for the drawer: the details of each product it knows. */
export type CartProductsAnswer = {
  /** Every product id that was asked for. */
  requested: string[];
  /** The products the server knows; a requested id missing here is unknown to it. */
  entries: { productID: string; details: CartLineDetails; catalogProductID?: string }[];
  /** `Date.now()` when the request started. */
  startedAt: number;
  /** The request bypassed the HTTP cache. */
  noCache: boolean;
};

/**
 * `/products` for the local cart, for the drawer's revalidation query. Writes
 * the snapshot unless `writeSnapshot: false` (the open drawer takes the answer
 * first and writes it with `rememberCartAnswer`, so its own answer never
 * reaches the screen as a snapshot price); throws on a failed request.
 */
export async function fetchCartProducts(
  projectID: string,
  locale: string | undefined,
  options: { revalidate?: boolean; writeSnapshot?: boolean } = {},
): Promise<CartProductsAnswer> {
  const startedAt = Date.now();
  const requested = Array.from(
    new Set(readLocalCartLines().map((line) => line.productID)),
  );
  const result = await getProducts(projectID, {
    locale,
    revalidate: options.revalidate === true,
    writeSnapshot: options.writeSnapshot,
  });
  if (isErr(result)) {
    throw new Error(`cannot load the products of the cart: ${result.error}`);
  }
  const entries: CartProductsAnswer["entries"] = [];
  const seen = new Set<string>();
  for (const line of result) {
    if (line.details == null || seen.has(line.productID)) {
      continue;
    }
    seen.add(line.productID);
    entries.push({
      productID: line.productID,
      details: toLineDetails(line.details),
      ...(line.catalogProductID != null
        ? { catalogProductID: line.catalogProductID }
        : {}),
    });
  }
  return {
    requested,
    entries,
    startedAt,
    noCache: options.revalidate === true,
  };
}

export const useCartProvider = () => {
  const context = useContext(CartProviderContext);

  if (context === undefined) {
    throw new Error("useCartProvider must be used within a CartProvider");
  }

  return context;
};

export default CartProvider;

export type { Checkout, GooglePayConfig };

const emptyCheckout: Checkout = {
  country: undefined,
  couponCode: undefined,
  email: undefined,
  selectedDeliveryMethod: undefined,
  postalCode: undefined,
  products: [],
  googlePayConfig: undefined,
};

const checkoutKey = "checkout";

/**
 * One line of the local cart, in the shape the express API needs. `productID`
 * may be a variant id; `id` is the local line handle.
 */
export type LocalCartLine = {
  id: string;
  productID: string;
  quantity: number;
  priceVersion?: string;
  amount?: number;
  metadata?: { [key: string]: string | undefined };
  url?: string;
};

/**
 * Writes a server-confirmed `priceVersion` into one local line: the buyer has
 * seen the price it stands for (price gate, D18). Throws when the storage
 * refuses the write.
 */
export function adoptPriceVersion(lineId: string, priceVersion: string): void {
  const checkout = getCheckout();
  const products = (checkout.products ?? []).map((line) =>
    line.id === lineId ? { ...line, priceVersion } : line,
  );
  saveCheckout({ ...checkout, products });
}

/** The local cart lines (empty on the server or with a broken cart). */
export function readLocalCartLines(): LocalCartLine[] {
  if (typeof localStorage == "undefined") {
    return [];
  }
  return (getCheckout().products ?? []).map((line) => ({ ...line }));
}

/** The country stored with the cart, `undefined` when none (reads only, writes nothing). */
export function readCheckoutCountry(): string | undefined {
  return getCheckout().country;
}

/** One `productID:quantity:priceVersion:amount` per line, sorted (the `/payment-methods` key). */
export function cartLinesSignature(lines: readonly LocalCartLine[]): string {
  return lines
    .map(
      (line) =>
        `${line.productID}:${line.quantity}:${line.priceVersion ?? ""}:${line.amount ?? ""}`,
    )
    .sort()
    .join(",");
}

export function readLocalCartSignature(): string {
  return cartLinesSignature(readLocalCartLines());
}

/**
 * The express cart upload of the local cart, or `undefined` when it is empty.
 * Prices are deliberately absent: the server prices every line itself.
 */
export function buildLocalCartUpload(
  locale: string,
): ExpressCartUpload | undefined {
  const checkout = getCheckout();
  if (checkout.products == null || checkout.products.length === 0) {
    return undefined;
  }
  return {
    items: checkout.products.map((line) => ({
      id: line.productID,
      quantity: line.quantity,
      ...(line.priceVersion != null ? { priceVersion: line.priceVersion } : {}),
      ...(line.amount != null ? { amount: line.amount } : {}),
    })),
    ...(checkout.country != null ? { countries: [checkout.country] } : {}),
    ...(checkout.couponCode != null ? { couponCode: checkout.couponCode } : {}),
    ...(checkout.selectedDeliveryMethod != null
      ? { deliveryMethod: checkout.selectedDeliveryMethod }
      : {}),
    locale,
  };
}

/**
 * Replaces the local cart content with the canonical server snapshot (for
 * example after InPost changed quantities in its app). Metadata, product page
 * URLs and price versions of matching lines are kept.
 */
export function replaceLocalCartLines(
  lines: { productId: string; quantity: number }[],
): void {
  const checkout = getCheckout();
  const previous = new Map<string, LocalCartLine[]>();
  for (const line of checkout.products ?? []) {
    const list = previous.get(line.productID) ?? [];
    list.push(line);
    previous.set(line.productID, list);
  }
  checkout.products = lines.map((line) => {
    const match = previous.get(line.productId)?.shift();
    return {
      id: Math.random().toString(36).substring(7),
      productID: line.productId,
      quantity: line.quantity,
      ...(match?.priceVersion != null
        ? { priceVersion: match.priceVersion }
        : {}),
      ...(match?.metadata != null ? { metadata: match.metadata } : {}),
      ...(match?.url != null ? { url: match.url } : {}),
    };
  });
  saveCheckout(checkout);
  updateNumberOfProductsInCart();
}

/** Adds new lines to the local cart without touching the existing ones. */
export function appendLocalCartLines(
  lines: { id: string; quantity: number }[],
): void {
  const checkout = getCheckout();
  checkout.products = checkout.products ?? [];
  for (const line of lines) {
    checkout.products.push({
      id: Math.random().toString(36).substring(7),
      productID: line.id,
      quantity: line.quantity,
    });
  }
  saveCheckout(checkout);
  updateNumberOfProductsInCart();
}

function getCheckout(): Checkout {
  try {
    const value = localStorage.getItem(checkoutKey);
    // A copy: callers push lines into the result, which must never reach the
    // shared default.
    if (value == null) {
      return { ...emptyCheckout, products: [] };
    }
    return parseStoredCheckout(JSON.parse(value));
  } catch (e) {
    return { ...emptyCheckout, products: [] };
  }
}

async function addProducts(projectID: string, products: CartProduct[]) {
  // Nothing is written to the snapshot before the line is saved (P6, N4).
  const latestProducts = await getProducts(projectID, {
    items: products.map((item, index) => ({ ...item, id: `price-check-${index}` })),
    writeSnapshot: false,
  });
  if (isErr(latestProducts)) return latestProducts;
  // A bare product id is kept under its default variant, the id the backend answered with.
  products = products.map((el) => ({
    ...el,
    productID: cartProductID(el.productID, latestProducts),
  }));
  const missingIDs = findMissingProductIDs(
    products.map((el) => el.productID),
    latestProducts,
  );
  if (missingIDs.length > 0) {
    return Err("item-ids-not-found", "notFound", missingIDs);
  }

  const checkout = getCheckout();
  if (checkout.products == null) {
    checkout.products = [];
  }
  checkout.products.push(
    ...products.map((el) => ({
      id: Math.random().toString(36).substring(7),
      productID: el.productID,
      quantity: el.quantity,
      priceVersion: latestProducts.find((product) => product.productID === el.productID)?.details?.pricing?.priceVersion,
      amount: el.amount,
      metadata: el.metadata,
      url: cartItemURL(
        el.url,
        typeof window !== "undefined" ? window.location.href : undefined,
      ),
    })),
  );
  trackCartAdd(products, latestProducts);
  sendAnalyticEvent({
    event: "addToCart",
    currency: "PLN",
    items: products.map((el) => ({
      id: el.productID,
      name: el.name ?? "",
      price: el.price ?? 0,
      quantity: el.quantity,
      currency: el.currency ?? "PLN",
    })),
  });
  saveCheckout(checkout);
  // Same task, no `await` in between: the drawer never shows the new line
  // without its details. A failed snapshot write never fails the add.
  rememberProducts(projectID, getLocale(), latestProducts);
  updateNumberOfProductsInCart();
  return undefined;
}

/** `add_to_cart` per added line, priced by the backend's answer. */
function trackCartAdd(
  added: CartProduct[],
  latest: { productID: string; details?: SingleProduct; catalogProductID?: string }[],
) {
  for (const item of added) {
    try {
      const found = latest.find((el) => el.productID === item.productID);
      const price = found?.details?.pricing?.effectivePrice ?? found?.details?.price ?? item.price;
      const currency = found?.details?.currency ?? item.currency;
      if (price == null || currency == null) continue;
      const productID = found?.catalogProductID ?? item.productID;
      (item.analytics ?? getCartInstrument()).track(
        "add_to_cart",
        { qty: item.quantity, value_minor: Math.round(price * item.quantity), currency },
        { product_id: productID, variant_id: productID !== item.productID ? item.productID : null },
      );
      reportShopEvent({
        type: "cart_added",
        currency,
        items: [
          {
            itemID: item.productID,
            name: found?.details?.name ?? item.name ?? "",
            priceMinor: buyersPrice(item, found?.details) ?? price,
            quantity: item.quantity,
          },
        ],
      });
    } catch {}
  }
}

/** The amount the buyer chose, for a product that takes one (`payWhatYouWantKind`). */
function buyersPrice(
  item: { amount?: number },
  details: CartLineDetails | undefined,
): number | undefined {
  return payWhatYouWantKind(item, details) === "amount" ? item.amount : undefined;
}

/**
 * `checkout_started` for items sent to the payment page without the cart, at the prices the backend gives. Call it
 * next to the request for that page, and what it returns once the page is there. The buyer never waits for
 * statistics: what is not known by then goes without a name and a price.
 */
export function prepareCheckoutReport(
  projectID: string,
  items: LinkRequest["items"],
): () => void {
  if (items.length === 0 || !reportsHostedCheckout(projectID)) return () => {};
  const known = new Map<string, CartLineDetails>();
  void getProducts(projectID, {
    items: items.map(({ id, quantity }) => ({ id, productID: id, quantity })),
    writeSnapshot: false,
  })
    .then((lines) => {
      if (isErr(lines)) return;
      for (const { id, details } of lines)
        if (details != null) known.set(id, details);
    })
    .catch(() => {});
  return () => {
    // What the drawer kept of a product that is in the cart too.
    const kept = readCartSnapshot(undefined, { projectID });
    const lines = items.map((item) => ({
      item,
      details: known.get(item.id) ?? kept[item.id]?.details,
    }));
    reportCheckoutStarted({
      currency:
        lines.find(({ details }) => details != null)?.details?.currency ??
        "PLN",
      items: lines.map(({ item, details }) => ({
        itemID: item.id,
        name: details?.name ?? item.name ?? "",
        priceMinor:
          buyersPrice(item, details) ??
          (details != null ? catalogUnitPrice(details) : (item.amount ?? 0)),
        quantity: item.quantity,
      })),
    });
  };
}

function removeProductFromCheckout(ids: string[]) {
  const checkout = getCheckout();
  const newCheckout = {
    ...checkout,
    products: checkout?.products?.filter(
      (product) =>
        !ids.includes(product.productID) && !ids.includes(product.id),
    ),
  };
  sendAnalyticEvent({
    event: "removeFromCart",
    items: ids.map((id) => ({
      id: id,
      name: "",
      price: 0,
      quantity: 1,
      currency: "PLN",
    })),
  });
  saveCheckout(newCheckout);
  updateNumberOfProductsInCart();
}

/**
 * What the cart handed over to each order (`ordered`; `by`: the button of a provider that did it;
 * `known`: the orders there were before, so it is not theirs), and which of these pieces are still in it (`lines`); until the order
 * has a name, under the one its start got. It is written with the cart, in one step, so two tabs that learn of a payment at
 * once take it out once.
 */
type Handed = Record<
  string,
  { purchaseID: string; by?: string; known?: string[]; lines: Record<string, number>; ordered: Record<string, number>; at: number; isTaken?: true }
>;

function readHanded(): Handed | undefined {
  try {
    return (JSON.parse(localStorage.getItem(checkoutKey) ?? "{}") as { handed?: Handed }).handed;
  } catch {
    return undefined;
  }
}

function writeCheckout(model: Checkout, handed: Handed = {}) {
  const before = readLocalCartSignature();
  // A piece that the buyer took out of the cart, and may put back, is not for any order made before.
  const counts = countsOf(model.products);
  for (const one of Object.values(handed))
    one.lines = Object.fromEntries(Object.entries(one.lines).map(([id, count]) => [id, Math.min(count, counts[id] ?? 0)]));
  localStorage.setItem(checkoutKey, JSON.stringify(Object.keys(handed).length > 0 ? { ...model, handed } : model));
  // Other lines only: a wallet saves the address here while the buyer pays.
  if (readLocalCartSignature() !== before) forgetCheckoutStarted();
  notifyLocalCartChanged();
}

function saveCheckout(model: Checkout) {
  const isEmptied = !model.products?.length && readLocalCartLines().length > 0;
  writeCheckout(model, readHanded());
  if (isEmptied) purchaseOf().emptied();
}

/**
 * Listeners of every local cart write. The express buttons use this to re-ask
 * availability after a cart edit made outside their own component (quantity,
 * remove, country, coupon, a purchase cleanup).
 */
const localCartListeners = new Set<() => void>();
let localCartVersion = 0;
let storageListenerAttached = false;

function handleLocalCartStorage(event: StorageEvent): void {
  if (event.key === checkoutKey) {
    notifyLocalCartChanged();
    // The trigger badge follows a change made in another tab.
    updateNumberOfProductsInCart();
  }
}

export function subscribeToLocalCart(listener: () => void): () => void {
  localCartListeners.add(listener);
  if (!storageListenerAttached && typeof window !== "undefined") {
    window.addEventListener("storage", handleLocalCartStorage);
    storageListenerAttached = true;
  }
  return () => {
    localCartListeners.delete(listener);
    if (localCartListeners.size === 0 && storageListenerAttached) {
      window.removeEventListener("storage", handleLocalCartStorage);
      storageListenerAttached = false;
    }
  };
}

export function localCartVersionSnapshot(): number {
  return localCartVersion;
}

function notifyLocalCartChanged(): void {
  localCartVersion += 1;
  for (const listener of localCartListeners) {
    try {
      listener();
    } catch {
      // a listener must not break the cart write
    }
  }
}

/**
 * The `/buy` body of the cart (also sent to `payment-methods`); `undefined` when
 * it is empty. `shownAmounts`: see `suggestedAmounts`.
 */
export function cartLinkRequest(
  checkout: Checkout,
  locale: string,
  shownAmounts?: Readonly<Record<string, number>>,
): LinkRequest | undefined {
  if (checkout.products == null || checkout.products.length == 0) {
    return undefined;
  }
  const mergedMetadata = checkout.products.reduce(
    (acc, product) => {
      if (product.metadata != null) {
        Object.keys(product.metadata).forEach((key) => {
          const value = product.metadata?.[key];
          if (value != null) {
            acc[key] = value;
          }
        });
      }
      return acc;
    },
    {} as Record<string, string>,
  );

  return {
    items: checkout.products.map((el) => {
      return {
        id: el.productID,
        quantity: el.quantity,
        priceVersion: el.priceVersion,
        // The buyer's pay-what-you-want amount, in minor units per item.
        ...(el.amount != null
          ? { amount: el.amount }
          : shownAmounts?.[el.id] != null
            ? { amount: shownAmounts[el.id] }
            : {}),
      };
    }),
    askForNote: true,
    countries: checkout.country ? [checkout.country] : undefined,
    metadata: mergedMetadata,
    ...(checkout.couponCode != null ? { couponCode: checkout.couponCode } : {}),
    locale,
  };
}

export const getCheckoutMethods: (
  projectID: string,
  locale?: string,
) => CartMethods = (projectID, locale = getLocale()) => {
  const newHost = getNewHostIfExist();
  if (newHost != null) {
    setCustomHost(newHost);
  }
  return {
    async checkIfApplePayIsAvailable(): Promise<boolean> {
      if (typeof window == "undefined" || typeof document == "undefined") {
        return false;
      }
      if ("ApplePaySession" in window === false) {
        return false;
      }

      try {
        return await walletAvailability.applePay(projectID);
      } catch (e) {
        console.error("Error checking if Apple Pay is available", e);
        return false;
      }
    },
    async getGooglePayShop(): Promise<GooglePayConfig | null> {
      if (typeof window == "undefined" || typeof document == "undefined") {
        return null;
      }
      try {
        const shop = await walletAvailability.googlePay(projectID);
        return shop?.isAvailable === true ? shop : null;
      } catch (e) {
        console.error("Error resolving Google Pay configuration", e);
        return null;
      }
    },

    async clearCart(): Promise<Err | void> {
      const empty = { ...emptyCheckout, products: [] };
      empty.country = getCheckout()?.country;
      saveCheckout(empty);
      updateNumberOfProductsInCart();
    },

    async getAvailableCountries(): Promise<
      Err | { name: string; code: string }[]
    > {
      const result = await fetch(
        withClientParam(buildURL(projectID, "/countries")),
        {
          method: "GET",
        },
      );

      if (result.status != 200) {
        return [];
      }

      try {
        return parseCountryList(await result.json());
      } catch (e) {
        // eslint-disable-next-line @typescript-eslint/ban-ts-comment
        // @ts-expect-error
        return Err(e.toString(), "internal");
      }
    },

    async getCountry(): Promise<Err | string> {
      let country = getCheckout()?.country;
      if (country == null) {
        country = "PL";
        const checkout = getCheckout();
        checkout.country = country;
        saveCheckout(checkout);
      }

      return country;
    },

    async getNumberOfElementsInCart(): Promise<number> {
      return (
        getCheckout()?.products?.reduce(
          (acc, product) => acc + product.quantity,
          0,
        ) ?? 0
      );
    },

    async getProducts(): Promise<
      | Err
      | {
          id: string;
          productID: string;
          quantity: number;
          metadata?: {
            [p: string]: string | undefined;
          };
          details?: SingleProduct;
          catalogProductID?: string;
        }[]
    > {
      return await getProducts(projectID, { locale });
    },

    async removeProductFromCart(args: { id: string }): Promise<Err | void> {
      return removeProductFromCheckout([args.id]);
    },

    async setCountry(country: string): Promise<Err | void> {
      const checkout = getCheckout();
      checkout.country = country;
      saveCheckout(checkout);
    },

    async setCouponCodeIfPossible(couponCode?: string): Promise<Err | void> {
      const checkout = getCheckout();
      const before = checkout.couponCode;
      const code = couponCode?.trim() || undefined;
      saveCheckout({ ...checkout, couponCode: code });
      if (projectID != null) ownCartCoupon(projectID, before, code);
    },

    async setPostalCode(postalCode?: string): Promise<Err | void> {
      const checkout = getCheckout();
      checkout.postalCode = postalCode;
      saveCheckout(checkout);
    },

    async setDeliveryMethod(deliveryMethod?: string): Promise<Err | void> {
      const checkout = getCheckout();
      checkout.selectedDeliveryMethod = deliveryMethod;
      saveCheckout(checkout);
    },

    async setEmail(email?: string): Promise<Err | void> {
      const checkout = getCheckout();
      checkout.email = email;
      saveCheckout(checkout);
    },

    async addProduct(args: CartProduct): Promise<Err | void> {
      return await addProducts(projectID, [args]);
    },

    async updateQuantity(args: {
      id: string;
      quantity: number;
    }): Promise<Err | void> {
      const checkout = getCheckout();
      checkout.products = checkout.products?.map((product) => {
        if (product.id === args.id) {
          product.quantity = args.quantity;
        }
        return product;
      });
      saveCheckout(checkout);
      updateNumberOfProductsInCart();
    },

    async getPaymentMethodChoice(): Promise<PaymentMethodChoice | null> {
      const payload = cartLinkRequest(getCheckout(), locale);
      return payload == null ? null : getPaymentMethodChoice(payload);
    },

    async getDelivery(args?: { sessionToken?: string }): Promise<CartDeliveryAnswer | null> {
      const upload = buildLocalCartUpload(locale);
      if (upload == null) return null;
      return fetchCartDelivery(projectID, args?.sessionToken ? { ...upload, ...args } : upload);
    },

    async redirectToNextStep(args?: {
      paymentMethod?: PaymentMethod;
      shownAmounts?: Record<string, number>;
      accept?: (lines: LocalCartLine[]) => boolean;
    }): Promise<Err | { url: string; orderId?: string; projectId?: string }> {
      // One read: what is checked is what is sent (S12).
      const checkout = getCheckout();
      if (args?.accept?.(checkout.products ?? []) === false) {
        return Err("cart-changed", "badInput");
      }
      const payload = cartLinkRequest(checkout, locale, args?.shownAmounts);
      if (payload == null) {
        return Err("cart-is-empty", "badInput");
      }
      if (args?.paymentMethod != null) {
        payload.paymentMethod = args.paymentMethod;
      }

      // The server says no to an order for something that is paid, or may still be.
      const purchase = purchaseOf();
      const lines = getCartLines();
      const started = purchase.start();
      if (started == null) return Err("payment-open", "badInput");
      const { key, request } = started;
      const paymentResponse = await requestPaymentURL({ ...payload, ...request });

      if (isErr(paymentResponse)) {
        console.warn("cannot create payment URL", paymentResponse.error);
        await purchase.refused(`${paymentResponse.error}`, key);
        return paymentResponse;
      }
      const order = resolvePendingOrder(paymentResponse);
      if (order != null) purchase.ordered(request.purchaseId, { orderId: order.orderId, lines, code: checkout.couponCode }, key);

      return {
        url: paymentResponse.url,
        ...(paymentResponse.orderId != null
          ? { orderId: paymentResponse.orderId }
          : {}),
        ...(paymentResponse.projectId != null
          ? { projectId: paymentResponse.projectId }
          : {}),
      };
    },

    async justRedirectToPayment(args: {
      email?: string;
      productID: string;
      name?: string;
      country?: string;
      marketingAgreement?: boolean;
      locale?: string;
    }): Promise<Err | { url: string }> {
      let payload: LinkRequest = {
        items: [
          {
            id: args.productID,
            quantity: 1,
          },
        ],
        askForNote: false,
        details:
          args.email || args.name
            ? {
                name: args.name,
                email: args.email,
              }
            : undefined,
        locale: args.locale ?? locale,
      };

      payload = injectReferenceToRequestIfNeeded(payload);

      if (args.country == null) {
        args.country = "pl";
      }

      if (payload.details == null) {
        payload.details = {};
      }
      if (payload.details.address == null) {
        payload.details.address = {};
      }
      payload.details.address.country = args.country;

      if (args.marketingAgreement === true) {
        payload.additionalAgreements = [
          {
            id: MARKETING_AGREEMENT_ID,
            name: "",
            required: true,
            answer: true,
          },
        ];
      }

      const result = await createPaymentURL(payload);

      if (isErr(result)) {
        return result;
      } else {
        return {
          url: result.url,
        };
      }
    },
  };
};

/**
 * The one `isOneClickPaymentAvailable` answer of the page (slice 5): shared by
 * the drawer and the Apple Pay and Google Pay buttons, reused for 10 minutes;
 * Google Pay's answer is kept in the stored cart.
 */
export const walletAvailability = createWalletAvailability({
  ask: (host, projectID) =>
    PublicApiClient.get(host).isOneClickPaymentAvailable({ projectId: projectID }),
  host: () => HOST,
  readStored: () => getCheckout().googlePayConfig,
  writeStored: (config) => {
    // Read again at write time: the lines may have changed during the
    // request. Not a cart change, so no listener is told (an express button
    // would ask its availability again for nothing).
    const checkout = getCheckout();
    localStorage.setItem(
      checkoutKey,
      JSON.stringify({ ...checkout, googlePayConfig: config }),
    );
  },
});

/** Starts the wallet check for the drawer at the open, next to `/products` (slice 5). */
export function warmWalletAvailability(projectID: string): void {
  if (typeof window == "undefined") {
    return;
  }
  walletAvailability.googlePay(projectID).catch(() => {});
}

function resolveProductDetailsFromSingleProduct(
  id: string,
  product: SingleProduct,
) {
  if (id == product.id) {
    const variantIndex = product.variants?.findIndex((v) => v.id === id);
    if (variantIndex != null && variantIndex != -1) {
      const variant = product.variants![variantIndex];
      return {
        ...product,
        availableQuantity: variant.availableQuantity,
        isDeliverable: variant.isDeliverable,
        images: variant.images ?? product.images,
        name: product.name + " " + variant.name,
        baseName: product.name,
        variantName: variant.name,
        price: variant.price,
        currency: variant.currency,
        pricing: variant.pricing,
        priceType: variantPriceType(variant) ?? product.priceType,
      };
    }
    return product;
  }

  const variant = product.variants?.find((v) => v.id === id);
  if (variant == null) {
    return product;
  }

  return {
    ...product,
    id: variant.id,
    name: product.name + " " + variant.name,
    baseName: product.name,
    variantName: variant.name,
    price: variant.price,
    currency: variant.currency,
    pricing: variant.pricing,
    metadata: product.metadata,
    availableQuantity: variant.availableQuantity,
    isDeliverable: variant.isDeliverable,
    images: variant.images ?? product.images,
    priceType: variantPriceType(variant) ?? product.priceType,
  };
}

/** The backend sends `priceType` per variant too; the pay-what-you-want rule needs the variant's own. */
function variantPriceType(variant: SingleProductVariant): string | undefined {
  const value = (variant as { priceType?: unknown }).priceType;
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

type ApplePaySessionArgs = {
  postCode?: string;
  email?: string;
  couponCode?: string;
};

function updateNumberOfProductsInCart() {
  const checkout = getCheckout();
  let numberOfProductsInCart = 0;
  if (checkout == null) {
    useCheckoutStore.setState((state) => ({
      ...state,
      numberOfProductsInCart,
    }));
    return;
  }
  numberOfProductsInCart =
    checkout.products?.reduce((acc, product) => acc + product.quantity, 0) ?? 0;
  useCheckoutStore.setState((state) => ({ ...state, numberOfProductsInCart }));
}
