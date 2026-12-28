import type { QueryClient } from "@tanstack/react-query";
import {
  getCheckoutMethods,
  getCheckoutSelection,
  getProjectID,
  readCheckoutCountry,
  readLocalCartLines,
  readLocalCartSignature,
  type CartProductsAnswer,
} from "./CartProvider";
import {
  cartCountriesQuery,
  cartDeliveryQuery,
  cartPaymentMethodsQuery,
  cartProductsQuery,
} from "./cart-queries";
import { preloadPaymentLogos, type PaymentMethodChoice } from "./payment-method";

/**
 * Fills the drawer's query cache before the buyer opens it (plan part 1,
 * slice 4). It only fetches: nothing is charged, the price gate still asks the
 * server after the drawer opens, and no analytics event is sent.
 */

/** The `QueryClient` and locale of the mounted cart: what the drawer reads. */
type Target = { queryClient: QueryClient; locale: string };

let target: Target | undefined;

/** The mounted cart tells where to warm. Returns the way to forget it. */
export function registerWarmTarget(next: Target): () => void {
  target = next;
  return () => {
    if (target === next) target = undefined;
  };
}

/**
 * Prefetches what the first open needs for a non-empty cart: the products and
 * the countries, and with `full` also the payment options (a POST, so only on
 * intent) and their logos, and the delivery cost of a cart that is shipped. Cached and running queries are not asked again. Does nothing without
 * a mounted cart (so never on the server) or with an empty cart.
 */
export function warmCart(full = false): void {
  // Without a mounted cart (the server) there is no `document` to read.
  if (!target) return;
  const projectID = getProjectID();
  const lines = readLocalCartLines();
  if (!projectID || !lines.length) return;
  const { queryClient: client, locale } = target;
  const methods = getCheckoutMethods(projectID, locale);
  const country = full && readCheckoutCountry();
  const products = cartProductsQuery(projectID, locale, lines.map((l) => l.productID));
  const productsReady = client.prefetchQuery(products);
  void client.prefetchQuery(cartCountriesQuery(methods.getAvailableCountries));
  if (country) {
    const signature = readLocalCartSignature();
    const query = cartPaymentMethodsQuery(
      projectID,
      locale,
      country,
      signature,
      methods.getPaymentMethodChoice,
    );
    const delivery = cartDeliveryQuery(
      projectID,
      locale,
      country,
      undefined,
      signature,
      () => methods.getDelivery(),
    );
    // With a coupon code the delivery is asked for once the drawer knows what the code takes off.
    const hasCode = Boolean(getCheckoutSelection().couponCode);
    void productsReady.then(() => {
      const answer = client.getQueryData<CartProductsAnswer>(products.queryKey);
      if (!hasCode && answer?.entries.some(({ details }) => details.isDeliverable)) {
        void client.prefetchQuery(delivery);
      }
    });
    // The choice's logos load before the open, so its cards paint them at once.
    void client
      .prefetchQuery(query)
      .then(() =>
        preloadPaymentLogos(
          client.getQueryData<PaymentMethodChoice | null>(query.queryKey),
        ),
      );
  }
}

/** Runs `run` at the first idle moment (500 ms at the latest). Returns the way to cancel. */
export function whenIdle(run: () => void): () => void {
  if (typeof requestIdleCallback == "function") {
    const id = requestIdleCallback(run, { timeout: 500 });
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(run, 500);
  return () => clearTimeout(id);
}
