import { setAllowedReturnOrigins, setPanelConfig } from "@/src/panel/config";
import { create } from "@bufbuild/protobuf";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useState } from "react";
import {
  AddressSchema,
  BillingAddressSchema,
} from "src/gen/proto/common/v1/address_pb";
import {
  GetPreOrderDetailsRequestSchema,
  OneClickAuthorizePaymentRequest_Gateway,
  PreOrderItemSchema,
} from "src/gen/proto/public/v1/public_api_pb";
import { PublicApiClient } from "src/public.api.client";
import { getCartInstrument, type Instrument } from "@/src/analytics/instrument";
import {
  forgetCheckoutStarted,
  reportCheckoutStarted,
  reportShopEvent,
} from "@/src/analytics/shop-tools";
import {
  analyticsVisitorHeaders,
  reportsHostedCheckout,
} from "@/src/analytics/tools-identity";
import type { ExpressCartUpload } from "@/src/express/contracts";
import { withClientParam } from "@/src/lib/client-header";
import { HOST, setCustomHost } from "./constants";
import { sendAnalyticEvent } from "./frontent.analytics";
import { mapGooglePayConfiguration } from "./google.pay.mapper";
import { CANNOT_DELIVER, paidDelivery, walletPaymentError, type WalletShown } from "./wallet-shown";
import { requestPaymentURL } from "./buy-request";
import { buildURL } from "./helper.methods";
import { Err, isErr } from "./lib/err";
import {
  cartItemURL,
  cartProductID,
  findMissingProductIDs,
  findProductForCartItem,
} from "./cart-items";
import { round } from "./lib/round.number";
import type { LinkRequest } from "./link.request";
import { fetchCartDelivery, type CartDeliveryAnswer } from "./cart-delivery";
import { catalogUnitPrice, payWhatYouWantKind } from "./cart-view";
import {
  createPaymentURL,
  getPaymentMethodChoice,
  getReferenceIfPossible,
  injectReferenceToRequestIfNeeded,
} from "./methods";
import type { SingleProduct, SingleProductVariant } from "./product.details.model";
import { useCheckoutStore } from "./state";
import {
  parseCountryList,
  parseStoredCheckout,
  type Checkout,
  type CheckoutProduct,
  type GooglePayConfig,
} from "./validate";
import { forgetLinkCoupon, ownCartCoupon, takeOrderCoupon, tellCartPaid } from "./link-coupon";
import { getLocale, normalizeLocale } from "./locale";
import {
  readSnapshot as readCartSnapshot,
  toLineDetails,
  writeSnapshot as writeCartSnapshot,
  type CartLineDetails,
  type SnapshotAnswer,
} from "./cart-snapshot";
import { useCheckoutTextsConfig } from "./texts.context";
import { getCheckoutText, type CheckoutTexts } from "./texts";
import {
  orderStatusFromResponse,
  reconcilePendingOrder,
  subtractOrderLines,
  throttleOrderStatus,
  type PendingOrderLine,
  type PendingOrderOutcome,
} from "./pending-order";
import type { PaymentMethod, PaymentMethodChoice } from "./payment-method";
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
  getGooglePayConfiguration(args: { items: CartProduct[] }): Promise<
    | {
        isAvailable: true;
        config: google.payments.api.PaymentDataRequest;
      }
    | {
        isAvailable: false;
      }
  >;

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

  getApplePayPaymentRequest: (args?: {
    expectedItems?: CartProduct[];
  }) => Promise<Err | ApplePayJS.ApplePayPaymentRequest>;
  /**
   * Country, currency and total of the cart as the backend calculates them,
   * for an Apple Pay session that has to be created before any request.
   */
  getApplePayPreview: (args: { items: CartProduct[] }) => Promise<
    | Err
    | {
        countryCode: string;
        currencyCode: string;
        /** Major units, as Apple Pay wants them. */
        totalAmount: string;
        /** The delivery whose price is in the total. */
        deliveryMethod?: string;
      }
  >;
  completeApplePayPayment: (args: {
    token: ApplePayJS.ApplePayPaymentToken;
    /** What the sheet showed when the buyer approved it; the backend refuses to charge anything else. */
    shown?: WalletShown;
    shippingContact?: ApplePayJS.ApplePayPaymentContact;
    billingContact?: ApplePayJS.ApplePayPaymentContact;
  }) => Promise<
    | Err
    | {
        isSuccess: boolean;
        redirectURL?: string;
      }
  >;
  completeGooglePayPayment: (args: {
    paymentData: google.payments.api.PaymentData;
    /** What the sheet showed when the buyer approved it; the backend refuses to charge anything else. */
    shown?: WalletShown;
  }) => Promise<
    | Err
    | {
        isSuccess: boolean;
        redirectURL?: string;
      }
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
    const reconcile = () => {
      void reconcileOrderOfLastPayment(projectID).then((outcome) => {
        // An open drawer refetches on focus before the order answers.
        if (outcome === "paid") {
          void queryClient.invalidateQueries({ queryKey: ["cart-products"] });
        }
      });
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        reconcile();
      }
    };
    reconcile();
    window.addEventListener("pageshow", reconcile);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("pageshow", reconcile);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [projectID, queryClient]);

  if (projectID == null) {
    return <></>;
  }

  const checkoutMethods = getCheckoutMethods(
    projectID,
    locale ?? textsConfig.locale,
    textsConfig.texts,
  );

  return (
    <QueryClientProvider client={queryClient}>
      <CartProviderContext.Provider value={checkoutMethods}>
        {children}
      </CartProviderContext.Provider>
    </QueryClientProvider>
  );
};

let reconciling: Promise<PendingOrderOutcome | undefined> | undefined;

const askAboutOrder = throttleOrderStatus(async (order) =>
  orderStatusFromResponse(
    await PublicApiClient.get(HOST).getOrder({
      id: order.orderId,
      projectId: order.projectId,
    }),
  ),
);

/** What the buyer picked that changes the totals (for cache keys of wallet previews). */
export function getCheckoutSelection() {
  const { country, couponCode, selectedDeliveryMethod, postalCode } =
    getCheckout() ?? emptyCheckout;
  return { country, couponCode, selectedDeliveryMethod, postalCode };
}

/**
 * The delivery of the cart before a wallet opens, as a function that puts it back. An open sheet writes the address of the
 * buyer to the cart; when it closes without a payment, the cart around the button must say the same as before.
 */
export function keepDelivery() {
  const { country, postalCode, selectedDeliveryMethod } = getCheckout();
  return () => saveCheckout({ ...getCheckout(), country, postalCode, selectedDeliveryMethod });
}

/** The lines of the cart right now, for the order that is about to be paid. */
export function getCartLines(): PendingOrderLine[] {
  return (getCheckout()?.products ?? []).map((el) => ({
    id: el.id,
    quantity: el.quantity,
  }));
}

/** The coupon code of the stored cart, for the code of a link (`link-coupon.ts`). */
export const storedCoupon = {
  read: (): string | undefined => getCheckout().couponCode,
  write: (couponCode: string | undefined): void => saveCheckout({ ...getCheckout(), couponCode }),
};

/** Removes the lines of a paid order from the cart, with the code of a link it was paid with; what was added since stays. */
function removeOrderLinesFromCart(lines: PendingOrderLine[]) {
  const checkout = getCheckout();
  const projectID = getProjectID();
  const paidWith = takeOrderCoupon(checkout.couponCode);
  // Not "removed": the buyer has bought, not changed their mind. A code that came after the order stays.
  const isPaidWithLink =
    projectID != null && checkout.couponCode === paidWith && forgetLinkCoupon(projectID, paidWith, { tell: false });
  saveCheckout({
    ...checkout,
    couponCode: isPaidWithLink ? undefined : checkout.couponCode,
    products: subtractOrderLines(checkout?.products ?? [], lines),
  });
  updateNumberOfProductsInCart();
  if (projectID != null) tellCartPaid(projectID, paidWith);
}

/** A cart paid in the page, by a wallet: all of it goes, and the code of the link does not come back with a reload. */
export async function clearPaidCart(clearCart: () => Promise<unknown>) {
  const { couponCode } = getCheckoutSelection();
  await clearCart();
  const projectID = getProjectID();
  if (projectID == null) return;
  forgetLinkCoupon(projectID, couponCode, { tell: false });
  tellCartPaid(projectID, couponCode);
}

/** Asks the backend about the order the buyer left for, once at a time. */
export function reconcileOrderOfLastPayment(
  projectID: string,
): Promise<PendingOrderOutcome | undefined> {
  reconciling ??= reconcilePendingOrder({
    projectId: projectID,
    fetchStatus: askAboutOrder,
    removeLines: removeOrderLinesFromCart,
  })
    .catch((e) => {
      console.warn("cannot check the pending order", e);
      return undefined;
    })
    .finally(() => {
      reconciling = undefined;
    });
  return reconciling;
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
const getProducts: (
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

/**
 * Removes only the lines that were purchased. Quantities and products added
 * while the payment was underway stay in the cart. Express snapshots identify
 * a line by its product/variant id, not by the local line handle.
 */
export function removeLocalCartLines(
  lines: { id: string; quantity: number }[],
): void {
  const ordered = new Map<string, number>();
  for (const line of lines) {
    ordered.set(line.id, (ordered.get(line.id) ?? 0) + line.quantity);
  }
  const checkout = getCheckout();
  const kept = (checkout.products ?? []).flatMap((line) => {
    const purchased = ordered.get(line.productID);
    if (purchased == null) {
      return [line];
    }
    if (line.quantity <= purchased) {
      return [];
    }
    return [{ ...line, quantity: line.quantity - purchased }];
  });
  saveCheckout({ ...checkout, products: kept });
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

/** The same products, pieces and choices, in any order. */
function areSameLines(...carts: Pick<CartProduct, "productID" | "quantity" | "metadata">[][]): boolean {
  const [one, other] = carts.map((lines) =>
    lines.map(({ productID, quantity, metadata }) => JSON.stringify([productID, quantity, metadata ?? {}])).sort().join(),
  );
  return one === other;
}

async function addProducts(projectID: string, products: CartProduct[], { isWholeCart = false } = {}) {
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

  if (isWholeCart) removeProductFromCheckout((getCheckout().products ?? []).map((line) => line.productID));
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

function saveCheckout(model: Checkout) {
  const before = readLocalCartSignature();
  localStorage.setItem(checkoutKey, JSON.stringify(model));
  // Other lines only: a wallet saves the address here while the buyer pays.
  if (readLocalCartSignature() !== before) forgetCheckoutStarted();
  notifyLocalCartChanged();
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
  texts?: Partial<CheckoutTexts>,
) => CartMethods = (projectID, locale = getLocale(), texts) => {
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
    async getGooglePayConfiguration(args: { items: CartProduct[] }): Promise<
      | {
          isAvailable: true;
          config: google.payments.api.PaymentDataRequest;
        }
      | {
          isAvailable: false;
        }
    > {
      if (typeof window == "undefined" || typeof document == "undefined") {
        return {
          isAvailable: false,
        };
      }

      try {
        const googlePayConfig = await resolveGooglePayConfiguration(projectID);
        if (googlePayConfig?.isAvailable != true) {
          return {
            isAvailable: false,
          };
        }

        const checkout = getCheckout();
        if (checkout == null) {
          console.log("checkout is null");
          return {
            isAvailable: false,
          };
        }

        const products = await getProducts(projectID, {
          locale,
          items: args.items.map((el) => {
            return {
              id: Math.random().toString(36).substring(7),
              quantity: el.quantity,
              metadata: el.metadata,
              productID: el.productID,
            };
          }),
        });

        if (isErr(products)) {
          return {
            isAvailable: false,
          };
        }
        const result = await PublicApiClient.get(HOST).getPreOrderDetails({
          items: products.map((el) =>
            create(PreOrderItemSchema, {
              id: el.productID,
              quantity: el.quantity,
            }),
          ),
          projectId: projectID,
          // we can detect 5 the closest inpost pickup point based on shipping address.
          postCode: checkout.postalCode,
          couponCode: checkout.couponCode,
          countryCode: checkout.country,
          selectedDeliveryMethod: checkout.selectedDeliveryMethod,
        });
        if (result.totalAmount == null) {
          return {
            isAvailable: false,
          };
        }
        const cartRequiresShipping =
          products.find((el) => el.details?.isDeliverable == true) != null;

        const mappedPaymentRequest = await mapGooglePayConfiguration({
          items: products,
          googlePayConfig: googlePayConfig,
          checkout: checkout,
          cartRequiresShipping: cartRequiresShipping,
          result: result,
          locale,
          texts,
        });
        if (mappedPaymentRequest == null) {
          return {
            isAvailable: false,
          };
        }

        return {
          isAvailable: true,
          config: mappedPaymentRequest,
        };
      } catch (e) {
        console.error("Error resolving Google Pay configuration", e);
        return {
          isAvailable: false,
        };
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

      const paymentResponse = await requestPaymentURL(payload);

      if (isErr(paymentResponse)) {
        console.warn("cannot create payment URL", paymentResponse.error);
        return paymentResponse;
      }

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

    async getApplePayPreview(args: {
      items: CartProduct[];
    }): Promise<
      | Err
      | { countryCode: string; currencyCode: string; totalAmount: string; deliveryMethod?: string }
    > {
      const checkout = getCheckout();
      try {
        const result = await PublicApiClient.get(HOST).getPreOrderDetails({
          items: args.items.map((el) =>
            create(PreOrderItemSchema, {
              id: el.productID,
              quantity: el.quantity,
            }),
          ),
          projectId: projectID,
          postCode: checkout.postalCode,
          couponCode: checkout.couponCode,
          countryCode: checkout.country,
          selectedDeliveryMethod: checkout.selectedDeliveryMethod,
        });
        if (result.totalAmount == null || result.currency.length === 0) {
          return Err("pre-order-unavailable", "internal");
        }
        return {
          countryCode: result.country || checkout.country || "PL",
          currencyCode: result.currency,
          totalAmount: `${round(result.totalAmount / 100, 2)}`,
          deliveryMethod: result.selectedDeliveryMethod,
        };
      } catch (e) {
        console.warn("cannot load the Apple Pay preview", e);
        return Err((e as { rawMessage?: string } | null)?.rawMessage === CANNOT_DELIVER ? CANNOT_DELIVER : "pre-order-unavailable", "internal");
      }
    },

    async completeApplePayPayment(args: {
      token: ApplePayJS.ApplePayPaymentToken;
      shown?: WalletShown;
      shippingContact?: ApplePayJS.ApplePayPaymentContact;
      billingContact?: ApplePayJS.ApplePayPaymentContact;
    }): Promise<
      | Err
      | {
          isSuccess: boolean;
          redirectURL?: string;
        }
    > {
      const checkout = getCheckout();
      if (checkout == null) {
        return Err("Checkout not found");
      }

      const products = await getProducts(projectID, { locale });

      if (isErr(products)) {
        return products;
      }

      try {
        let shippingName = args.shippingContact?.givenName;
        if (args.shippingContact?.familyName != null) {
          shippingName += " " + args.shippingContact?.familyName;
        } else if (args.billingContact?.familyName != null) {
          shippingName += " " + args.billingContact?.familyName;
        }

        let metadata: Record<string, string> = {};

        const ref = getReferenceIfPossible();
        if (ref != null) {
          metadata["ref"] = ref;
        }

        const result = await PublicApiClient.get(HOST).authorizeOneClickPayment(
          {
            gateway: OneClickAuthorizePaymentRequest_Gateway.APPLE_PAY,
            paymentData: JSON.stringify(args.token.paymentData),
            paymentMethod: JSON.stringify(args.token.paymentMethod),
            transactionIdentifier: args.token.transactionIdentifier,
            order: create(GetPreOrderDetailsRequestSchema, {
              items: products.map((el) => ({
                id: el.productID,
                quantity: el.quantity,
              })),
              couponCode: checkout.couponCode,
              email:
                args.shippingContact?.emailAddress ??
                args.billingContact?.emailAddress ??
                checkout.email ??
                undefined,
              phone:
                args.shippingContact?.phoneNumber ??
                args.billingContact?.phoneNumber ??
                undefined,
              // The sheet's own choice: a buyer who keeps the first method picks nothing.
              ...paidDelivery(args.shown, checkout.selectedDeliveryMethod, checkout.country),
              postCode: checkout.postalCode,
              projectId: projectID,
            }),
            shownTotalMinor: args.shown?.totalMinor,
            shippingAddress: create(AddressSchema, {
              line1: args.shippingContact?.addressLines?.[0] ?? "",
              city: args.shippingContact?.locality ?? "",
              country: args.shippingContact?.countryCode ?? "",
              zipCode: args.shippingContact?.postalCode ?? "",
              name: shippingName,
            }),
            billingAddress: create(BillingAddressSchema, {
              name:
                args.billingContact?.givenName ??
                "" + " " + (args.billingContact?.familyName ?? ""),
              line1: args.billingContact?.addressLines?.[0] ?? "",
              city: args.billingContact?.locality ?? "",
              country: args.billingContact?.countryCode ?? "",
              zipCode: args.billingContact?.postalCode ?? "",
            }),
            metadata:
              Object.keys(metadata).length > 0
                ? JSON.stringify(metadata)
                : undefined,
          },
          { headers: analyticsVisitorHeaders(projectID) },
        );

        return {
          isSuccess: result.isSuccess,
          redirectURL: result.redirectUrl,
        };
      } catch (error) {
        console.error(error);
        return walletPaymentError(error);
      }
    },

    async completeGooglePayPayment(args: {
      paymentData: google.payments.api.PaymentData;
      shown?: WalletShown;
    }): Promise<
      | Err
      | {
          isSuccess: boolean;
          redirectURL?: string;
        }
    > {
      const checkout = getCheckout();
      if (checkout == null) {
        return Err("Checkout not found");
      }

      const products = await getProducts(projectID, { locale });

      if (isErr(products)) {
        return products;
      }

      try {
        let shippingName = args.paymentData.shippingAddress?.name;

        let metadata: Record<string, string> = {};

        const ref = getReferenceIfPossible();
        if (ref != null) {
          metadata["ref"] = ref;
        }

        const result = await PublicApiClient.get(HOST).authorizeOneClickPayment(
          {
            gateway: OneClickAuthorizePaymentRequest_Gateway.GOOGLE_PAY,
            paymentData:
              args.paymentData.paymentMethodData.tokenizationData.token,
            paymentMethod: args.paymentData.paymentMethodData.type,
            transactionIdentifier: "",
            order: create(GetPreOrderDetailsRequestSchema, {
              items: products.map((el) => ({
                id: el.productID,
                quantity: el.quantity,
              })),
              couponCode: checkout.couponCode,
              email: args.paymentData.email ?? undefined,
              phone: args.paymentData.shippingAddress?.phoneNumber ?? undefined,
              ...paidDelivery(
                args.shown,
                args.paymentData.shippingOptionData?.id ?? checkout.selectedDeliveryMethod,
                checkout.country,
              ),
              postCode: args.paymentData.shippingAddress?.postalCode,
              projectId: projectID,
            }),
            shownTotalMinor: args.shown?.totalMinor,
            shippingAddress: create(AddressSchema, {
              line1: args.paymentData.shippingAddress?.address1 ?? "",
              city: args.paymentData.shippingAddress?.locality ?? "",
              country: args.paymentData.shippingAddress?.countryCode ?? "",
              zipCode: args.paymentData.shippingAddress?.postalCode ?? "",
              name: shippingName,
            }),
            billingAddress: create(BillingAddressSchema, {
              name: args.paymentData.paymentMethodData.info?.billingAddress
                ?.name,
              line1:
                args.paymentData.paymentMethodData.info?.billingAddress
                  ?.address1 ?? "",
              city:
                args.paymentData.paymentMethodData.info?.billingAddress
                  ?.locality ?? "",
              country:
                args.paymentData.paymentMethodData.info?.billingAddress
                  ?.countryCode ?? "",
              zipCode:
                args.paymentData.paymentMethodData.info?.billingAddress
                  ?.postalCode ?? "",
            }),
            metadata:
              Object.keys(metadata).length > 0
                ? JSON.stringify(metadata)
                : undefined,
          },
          { headers: analyticsVisitorHeaders(projectID) },
        );

        return {
          isSuccess: result.isSuccess,
          redirectURL: result.redirectUrl,
        };
      } catch (error) {
        console.error(error);
        return walletPaymentError(error);
      }

      return {
        isSuccess: true,
      };
    },

    async getApplePayPaymentRequest(args?: {
      expectedItems?: CartProduct[];
    }): Promise<Err | ApplePayJS.ApplePayPaymentRequest> {
      const checkout = getCheckout();
      if (checkout == null) {
        return Err("Checkout not found");
      }
      // The button in the cart pays for the lines that are there: they are not taken out and put back, which would show
      // an empty cart, and leave it empty when the products cannot be read. A button on a page replaces them.
      const expected = args?.expectedItems ?? [];
      if (expected.length > 0 && !areSameLines(checkout.products ?? [], expected)) {
        const failed = await addProducts(projectID, expected, { isWholeCart: true });
        if (isErr(failed)) return failed;
      }

      const products = await getProducts(projectID, { locale });

      if (isErr(products)) {
        return products;
      }

      const result = await PublicApiClient.get(HOST).getPreOrderDetails({
        items: products.map((el) =>
          create(PreOrderItemSchema, {
            id: el.productID,
            quantity: el.quantity,
          }),
        ),
        projectId: projectID,
        // we can detect 5 the closest inpost pickup point based on shipping address.
        postCode: checkout.postalCode,
        couponCode: checkout.couponCode,
        countryCode: checkout.country,
        selectedDeliveryMethod: checkout.selectedDeliveryMethod,
      });

      const items = products.map((el) => {
        return {
          amount: `${round(
            (el.quantity *
              (el.details?.pricing?.effectivePrice ?? el.details?.price ?? 0)) /
              100,
            2,
          )}`,
          label: el.details?.name + " - " + el.quantity,
          type: "final" as ApplePayJS.ApplePayLineItemType,
        };
      });

      if (result.selectedDeliveryMethod != null) {
        const deliveryMethod = result.methods.find(
          (el) => el.id == result.selectedDeliveryMethod,
        );
        if (deliveryMethod != null) {
          items.push({
            amount: `${round(deliveryMethod.amount / 100, 2)}`,
            label: deliveryMethod.name,
            type: "final" as ApplePayJS.ApplePayLineItemType,
          });
        }
      }

      if (result.couponCode != null && result.couponValue != null) {
        items.push({
          amount: `-${round(result.couponValue / 100, 2)}`,
          label: result.couponCode,
          type: "final" as ApplePayJS.ApplePayLineItemType,
        });
      }

      return {
        countryCode: result.country || checkout.country || "PL",
        merchantCapabilities: [
          "supports3DS",
          "supportsCredit",
          "supportsDebit",
        ],
        supportedNetworks: ["visa", "masterCard"],
        total: {
          amount: `${round((result.totalAmount ?? 0) / 100, 2)}`,
          label: getCheckoutText("paymentForCart", locale, texts),
          type: "final",
        },
        shippingMethods: result.methods.map((el) => ({
          amount: `${round(el.amount / 100, 2)}`,
          detail: el.description ?? "",
          identifier: el.id,
          label: el.name,
          dateComponentsRange: {
            startDateComponents: {
              days: el.minDays ?? 1,
              hours: 0,
              months: 0,
              years: 0,
            } satisfies ApplePayJS.ApplePayDateComponents,
            endDateComponents: {
              days: el.maxDays ?? 14,
              hours: 0,
              months: 0,
              years: 0,
            } satisfies ApplePayJS.ApplePayDateComponents,
          },
        })),
        lineItems: items,
        currencyCode:
          result.currency || products[0]?.details?.currency || "PLN",
      };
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

function resolveGooglePayConfiguration(projectID: string) {
  return walletAvailability.googlePay(projectID);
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
