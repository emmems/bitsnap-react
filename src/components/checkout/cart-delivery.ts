/**
 * What the delivery of the cart costs and how long it takes, before checkout.
 *
 * `POST /public-commerce/delivery` takes the cart with its country and coupon
 * and answers `{ success: true, delivery }`. `delivery: null` means there is
 * nothing certain to say (nothing is shipped, no delivery to the country, a
 * price in another currency). That, an old backend, an error, a timeout and a
 * malformed answer all keep the note under the total as it was.
 */

import type { ExpressCartUpload } from "@/src/express/contracts";
import { clientHeaders } from "@/src/lib/client-header";
import { pickLocaleLanguage } from "@/src/lib/texts";
import { buildURL } from "./helper.methods";
import { postJson } from "./lib/post-json";
import type { CheckoutTextKey } from "./texts";

/** Amounts in minor units of `currency`. */
export type CartDelivery = {
  /** The cheapest method, for this cart. */
  amount: number;
  currency: string;
  /** Another method may cost another price: say "from", never the bare amount. */
  from: boolean;
  /** The cheapest method costs nothing for this cart. */
  free: boolean;
  /** The buyer can only collect the order. */
  pickupOnly: boolean;
  /** Business days of the cheapest method. */
  days?: { min: number; max: number };
  /**
   * Products of at least `amount` after discounts have a free method;
   * `missing` is what this cart lacks, 0 when it is there.
   */
  freeOver?: { amount: number; missing: number };
};

const DELIVERY_TIMEOUT_MS = 5000;

const isAmount = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

/** The delivery in an answer; `null` when it has none or not in a shape this version knows. */
export function parseCartDelivery(body: unknown): CartDelivery | null {
  const delivery = (body as { delivery?: unknown } | null)?.delivery;
  if (typeof delivery !== "object" || delivery == null) {
    return null;
  }
  const { amount, currency, from, free, pickupOnly, minDays, maxDays, freeOver } =
    delivery as Record<string, unknown>;
  if (
    !isAmount(amount) ||
    typeof currency !== "string" ||
    typeof from !== "boolean" ||
    typeof free !== "boolean" ||
    typeof pickupOnly !== "boolean"
  ) {
    return null;
  }
  const threshold = (freeOver ?? {}) as { amount?: unknown; missing?: unknown };
  return {
    amount,
    currency,
    from,
    free,
    pickupOnly,
    ...(isAmount(minDays) && isAmount(maxDays) && maxDays > 0 && minDays <= maxDays
      ? { days: { min: minDays, max: maxDays } }
      : {}),
    ...(isAmount(threshold.amount) && isAmount(threshold.missing)
      ? { freeOver: { amount: threshold.amount, missing: threshold.missing } }
      : {}),
  };
}

/** Asks the backend. Never throws: any failure is `null`. */
export function fetchCartDelivery(
  projectID: string,
  cart: ExpressCartUpload,
): Promise<CartDelivery | null> {
  return postJson(
    buildURL(projectID, "/delivery"),
    {
      headers: { ...clientHeaders, "Content-Type": "application/json" },
      body: JSON.stringify(cart),
    },
    parseCartDelivery,
    DELIVERY_TIMEOUT_MS,
  );
}

/**
 * The delivery when its price is the one of this cart, else `null`. `discountedTotal`: the products after the discounts
 * shown in the cart, when there are any. The backend knows the coupon, but not the discount of a signed-in buyer.
 */
export function cartDeliveryOf(
  delivery: CartDelivery | null,
  cart: { currency: string; discountedTotal?: number },
): CartDelivery | null {
  if (delivery == null || delivery.currency !== cart.currency) return null;
  const { free, freeOver } = delivery;
  // The buyer's discount takes the cart back below the threshold: the delivery is not free, and nobody said what it
  // costs then.
  const isBelow =
    free && freeOver != null && freeOver.missing === 0 && cart.discountedTotal != null && cart.discountedTotal < freeOver.amount;
  return isBelow ? null : delivery;
}

/**
 * The delivery part of the note under the total: the cost with the time, and
 * how much is missing to the free delivery. `null` keeps the plain note.
 */
export function cartDeliveryNote(
  delivery: CartDelivery | null,
  args: {
    locale: string;
    /** The currency of the cart. */
    currency: string;
    /** As in `cartDeliveryOf`. */
    discountedTotal?: number;
    text: (key: CheckoutTextKey) => string;
    money: (minor: number) => string;
  },
): { cost: string; missing?: string } | null {
  if (delivery == null || cartDeliveryOf(delivery, args) == null) {
    return null;
  }
  const { free, days, freeOver } = delivery;
  const fill = (key: CheckoutTextKey, name: string, value: string) =>
    args.text(key).replace(`{${name}}`, () => value);

  let missing = freeOver?.missing ?? 0;
  if (freeOver != null && args.discountedTotal != null) {
    missing = Math.max(0, freeOver.amount - args.discountedTotal);
  }

  const amount = args.money(delivery.amount);
  const price = delivery.from ? fill("deliveryPriceFrom", "price", amount) : amount;
  if (delivery.pickupOnly) {
    return {
      cost: free ? args.text("deliveryPickupFree") : fill("deliveryPickup", "price", price),
    };
  }

  let cost = free ? args.text("deliveryFree") : fill("deliveryCost", "price", price);
  if (days != null) {
    const form = new Intl.PluralRules(pickLocaleLanguage(args.locale)).select(days.max);
    const key =
      form === "one" ? "deliveryDaysOne" : form === "few" ? "deliveryDaysFew" : "deliveryDaysMany";
    const range = days.min < days.max ? `${days.min}–${days.max}` : `${days.max}`;
    cost += `, ${fill(key, "days", range)}`;
  }
  return !free && missing > 0
    ? { cost, missing: fill("deliveryFreeMissing", "amount", args.money(missing)) }
    : { cost };
}
