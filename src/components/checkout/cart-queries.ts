import { keepPreviousData } from "@tanstack/react-query";
import {
  fetchCartDiscountContext,
  shortHash,
  type CartDiscountContext,
  type CartDiscountRequest,
} from "./cart-discounts";
import type { CartDeliveryAnswer } from "./cart-delivery";
import { fetchCartCoupon, type CartCoupon, type CartCouponRequest } from "./cart-coupon";
import { fetchCartProducts, type CartProductsAnswer } from "./CartProvider";
import type { Err } from "./lib/err";
import { normalizeLocale, getLocale } from "./locale";
import type { PaymentMethodChoice } from "./payment-method";

/**
 * Query options shared by the drawer and (next slice) the warm-up, so both use
 * the same keys and `staleTime`.
 */

/** Prefix of every `/products` revalidation query of the cart. */
export const CART_PRODUCTS_KEY = "cart-products";

/** How long an answer counts as fresh for the drawer (focus, reopen). */
export const CART_PRODUCTS_STALE_MS = 30_000;

/**
 * Key of the revalidation of a set of products. It holds product ids, not
 * quantities: "+" and remove never refetch (D2, A7).
 */
export function cartProductsKey(
  projectID: string,
  locale: string | undefined,
  productIDs: readonly string[],
) {
  return [
    CART_PRODUCTS_KEY,
    projectID,
    normalizeLocale(locale) ?? getLocale(),
    [...new Set(productIDs)].sort().join(","),
  ] as const;
}

/**
 * The drawer's revalidation of the local cart: `/products` with the default
 * HTTP cache, written to the snapshot by `fetchCartProducts`. The answer of the
 * previous set stays as placeholder data while a new set loads (N6). A failure
 * is not retried, as before (the cart shows a retry button).
 */
export function cartProductsQuery(
  projectID: string,
  locale: string | undefined,
  productIDs: readonly string[],
) {
  return {
    queryKey: cartProductsKey(projectID, locale, productIDs),
    queryFn: (): Promise<CartProductsAnswer> =>
      fetchCartProducts(projectID, locale),
    staleTime: CART_PRODUCTS_STALE_MS,
    placeholderData: keepPreviousData,
    retry: false,
  } as const;
}

type Countries = { name: string; code: string }[];

/** How long a non-empty country list counts as fresh (plan part 1, slice 5). */
export const CART_COUNTRIES_STALE_MS = 5 * 60_000;

/**
 * The countries the shop ships to. Fresh for 5 minutes once it has any (the
 * answer is `[]` after a failed request, which must be asked again at once).
 */
export function cartCountriesQuery(
  fetchCountries: () => Promise<Err | Countries>,
) {
  return {
    queryKey: ["cart-available-countries"],
    queryFn: fetchCountries,
    // An `Err` has no `length`: a failed answer counts as stale at once.
    staleTime: (query: { state: { data?: Err | Countries } }) =>
      (query.state.data as Countries | undefined)?.length
        ? CART_COUNTRIES_STALE_MS
        : 0,
  } as const;
}

/**
 * What the seller offers for a cart: the key follows project, locale, country
 * and the cart content; any failure means "no choice" (`null`).
 */
export function cartPaymentMethodsQuery(
  projectID: string | undefined,
  locale: string | undefined,
  country: string | undefined,
  signature: string | undefined,
  fetchChoice: () => Promise<PaymentMethodChoice | null>,
) {
  return {
    queryKey: ["cart-payment-methods", projectID, locale, country, signature],
    queryFn: (): Promise<PaymentMethodChoice | null> =>
      fetchChoice().catch(() => null),
    staleTime: 60_000,
    retry: false,
  } as const;
}

/** An offline buyer gets the answer "not now" at once instead of a question that waits for the network, and a new one with it. */
const ANSWERS_OFFLINE = { networkMode: "always", refetchOnReconnect: "always" } as const;

/**
 * What the delivery of the cart costs. The key follows the project, the locale,
 * the country, the coupon with what it does (`pricedFor`) and the cart content. A failure is `null`, never
 * retried: the next change of the key asks again. The answer of the previous
 * content stays until the new one is there, so a quantity change does not make
 * the note jump; the price for another country never stands in.
 */
export function cartDeliveryQuery(
  projectID: string | undefined,
  locale: string | undefined,
  country: string | undefined,
  couponCode: string | undefined,
  signature: string | undefined,
  fetchDelivery: () => Promise<CartDeliveryAnswer | null>,
  pricedFor = "",
) {
  return {
    queryKey: ["cart-delivery", projectID, locale, country, couponCode, signature, pricedFor],
    queryFn: (): Promise<CartDeliveryAnswer | null> => fetchDelivery().catch(() => null),
    ...ANSWERS_OFFLINE,
    // With a code it is asked after each check of the code, which the return to the tab starts.
    ...(couponCode == null ? { staleTime: 60_000 } : { staleTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false }),
    retry: false,
    placeholderData: (
      previous: CartDeliveryAnswer | null | undefined,
      query: { queryKey: readonly unknown[] } | undefined,
    ) => (query?.queryKey[3] === country ? previous : undefined),
  } as const;
}

/**
 * What the cart's coupon code does to these lines. A failure is `null`: the payment decides. Never fresh: a code can end
 * or run out at any moment, so it is asked again when the buyer comes back to the tab, brings the code back or changes
 * the cart to one it had before, and when the code ends.
 */
export function cartCouponQuery(request: CartCouponRequest | undefined) {
  return {
    queryKey: [
      "cart-coupon",
      request?.host,
      request?.projectID,
      request?.code,
      request?.items.map((item) => `${item.productId}:${item.quantity}:${item.amount ?? ""}`).join(","),
    ],
    queryFn: (): Promise<CartCoupon | null> => (request == null ? Promise.resolve(null) : fetchCartCoupon(request)),
    enabled: request != null,
    staleTime: 0,
    ...ANSWERS_OFFLINE,
    retry: false,
  } as const;
}

/** How long the buyer's discounts count as fresh (reopen, focus). */
export const CART_DISCOUNTS_STALE_MS = 30_000;

/**
 * The buyer's discounts for the cart (`GetCartDiscountContext`). The key
 * follows the project, the lines (ids, quantities, pay-what-you-want amounts),
 * the coupon, a short fingerprint of the stored panel session and the locale.
 * A failure is `null` (the footer as before): the next change of the key, the
 * return to the tab and the next opening ask again.
 */
export function cartDiscountsQuery(
  request: CartDiscountRequest | undefined,
) {
  return {
    queryKey: [
      "cart-discounts",
      request?.host,
      request?.projectID,
      request?.items
        .map((item) => `${item.productId}:${item.quantity}:${item.amount ?? ""}`)
        .join(","),
      request?.couponCode ?? "",
      request?.panelSession != null
        ? `${request.panelSession.host}:${shortHash(request.panelSession.token)}`
        : "",
      normalizeLocale(request?.locale) ?? getLocale(),
    ],
    queryFn: (): Promise<CartDiscountContext | null> =>
      request == null ? Promise.resolve(null) : fetchCartDiscountContext(request),
    enabled: request != null,
    // With a code both decide one price, so both are always asked again together. A failure is not kept: a signed-in
    // buyer has no express buttons until there is an answer.
    staleTime: (query: { state: { data?: CartDiscountContext | null } }) =>
      request?.couponCode != null || query.state.data == null ? 0 : CART_DISCOUNTS_STALE_MS,
    ...ANSWERS_OFFLINE,
    retry: false,
  } as const;
}
