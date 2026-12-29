/**
 * What the delivery of the cart costs and how long it takes, before checkout.
 *
 * `POST /public-commerce/delivery` takes the cart with its country and coupon
 * and answers `{ success: true, delivery }`. `delivery: null` means there is
 * nothing certain to say (nothing is shipped, no delivery to the country, a
 * price in another currency). That, an old backend, an error, a timeout and a
 * malformed answer all keep the note under the total as it was.
 *
 * `price` comes with it for a cart with a coupon when the whole amount is
 * certain, also when nothing is shipped or the code does nothing: what is paid
 * with the code and without it. The cart adds nothing up itself. A cart with a
 * code and no `price` in the answer: nobody knows the amount yet.
 */

import type { ExpressCartUpload } from "@/src/express/contracts";
import { clientHeaders } from "@/src/lib/client-header";
import { pickLocaleLanguage } from "@/src/lib/texts";
import { parseOutcome, type CartDiscountOutcome } from "./cart-discounts";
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
   * Products of at least `amount` have a free method; `missing` is what this
   * cart lacks, 0 when it is there. The server counts as the payment does:
   * after the code, unless a better discount of the buyer pushes it out.
   */
  freeOver?: { amount: number; missing: number };
  /** What it adds to the total without a code, when that is not `amount` and `from`: the checkout starts with a pickup. */
  inTotal?: { amount: number; from: boolean };
  /** Every way to deliver that the checkout offers for this cart, in its order. An older server does not say. */
  ways?: CartDeliveryWay[];
  /** The buyer can collect the order as well, for another price than the delivery. */
  pickupMinor?: number;
};

export type CartDeliveryWay = {
  /** As the seller calls it. */
  name: string;
  amount: number;
  isPickup: boolean;
  /** The code works with it, and the buyer pays so much more than without the code (below 0: less). */
  code?: { extraMinor: number };
};

/** What the buyer pays with the code of the cart, the delivery included, and without it. Minor units. */
export type CartPrice = {
  totalMinor: number;
  /** The delivery in it, before the code. */
  deliveryMinor: number;
  /** The ways to deliver cost different totals, and this is the lowest: say "from". */
  isFrom: boolean;
  /** The part of the code that lowers the delivery. */
  deliveryDiscountMinor: number;
  withoutCode: { totalMinor: number; deliveryMinor: number; isFrom: boolean };
  /** The code waits for its minimum: goods for so much more are enough, whichever way they are delivered. */
  missingMinor?: number;
  /** With so much more the buyer can pay more with the code than without it: by `extraMinor` with every way, when known. */
  dearerThen?: { extraMinor?: number };
  /** Which discounts apply once the delivery is in the price. */
  outcome: CartDiscountOutcome;
  /** One of them is for this buyer alone, and the checkout has to learn who they are. */
  confirmsEmail: boolean;
};

export type CartDeliveryAnswer = {
  delivery: CartDelivery | null;
  /** `nobody`: the shop delivers these goods to the country in no way. `failed`: it could not be checked. */
  unavailable?: "nobody" | "failed";
  price?: CartPrice;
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
  const { amount, currency, from, free, pickupOnly, minDays, maxDays, freeOver, inTotal, ways } =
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
  const added = inTotal as { amount: unknown; from: unknown } | undefined;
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
    ...(isAmount(added?.amount) ? { inTotal: { amount: added.amount, from: added.from === true } } : {}),
    ...(Array.isArray(ways) && ways.length > 0 && ways.every(isWay)
      ? { ways: ways.map((way) => ({ ...way, isPickup: way.isPickup === true })) }
      : {}),
  };
}

const isWay = (way: Partial<CartDeliveryWay> | null): way is CartDeliveryWay =>
  typeof way?.name === "string" && isAmount(way.amount) && (way.code == null || Number.isFinite(way.code.extraMinor));

/**
 * The delivery of exactly this cart: what each way costs, with the code where it works. The rest of the answer is also
 * about other parcels and other carts.
 */
export function ofThisCart(delivery: CartDelivery): CartDelivery {
  const { ways } = delivery;
  if (ways == null) return delivery;
  const sent = ways.filter((way) => !way.isPickup);
  const lowest = (some: readonly CartDeliveryWay[]) => Math.min(...some.map((way) => way.amount));
  const about = sent.length > 0 ? sent : ways;
  const amount = lowest(about);
  const from = about.some((way) => way.amount !== amount);
  const pickups = ways.filter((way) => way.isPickup);
  const pickupMinor = sent.length > 0 && pickups.length > 0 ? lowest(pickups) : undefined;
  return {
    ...delivery,
    amount,
    from,
    free: amount === 0 && !from,
    ...(pickupMinor != null && (from || pickupMinor !== amount) ? { pickupMinor } : {}),
  };
}

function ofAmounts({ extraMinor }: { extraMinor?: unknown }): CartPrice["dearerThen"] {
  return isAmount(extraMinor) ? { extraMinor } : {};
}

function parsePrice(body: unknown): CartPrice | undefined {
  const { totalMinor, deliveryMinor, deliveryDiscountMinor, withoutCode, discounts, from, missingMinor, dearerThen, confirmsEmail } = ((
    body as { price?: unknown } | null
  )?.price ?? {}) as Record<string, unknown>;
  const without = (withoutCode ?? {}) as Record<string, unknown>;
  const outcome = discounts == null ? undefined : parseOutcome(discounts);
  return isAmount(totalMinor) &&
    isAmount(deliveryMinor) &&
    isAmount(deliveryDiscountMinor) &&
    isAmount(without.totalMinor) &&
    isAmount(without.deliveryMinor) &&
    outcome != null
    ? {
        totalMinor,
        deliveryMinor,
        isFrom: from === true,
        deliveryDiscountMinor,
        withoutCode: { totalMinor: without.totalMinor, deliveryMinor: without.deliveryMinor, isFrom: without.from === true },
        ...(isAmount(missingMinor) ? { missingMinor } : {}),
        ...(dearerThen != null ? { dearerThen: ofAmounts(dearerThen) } : {}),
        outcome,
        confirmsEmail: confirmsEmail === true,
      }
    : undefined;
}

export function parseCartDeliveryAnswer(body: unknown): CartDeliveryAnswer {
  const price = parsePrice(body);
  const { unavailable } = (body ?? {}) as { unavailable?: unknown };
  return {
    delivery: parseCartDelivery(body),
    ...(unavailable === "nobody" || unavailable === "failed" ? { unavailable } : {}),
    ...(price != null ? { price } : {}),
  };
}

/** Asks the backend. Never throws: any failure is `null`. */
export function fetchCartDelivery(
  projectID: string,
  /** `sessionToken`: who the signed-in buyer is, so that their own code and discount count. */
  cart: ExpressCartUpload & { sessionToken?: string },
): Promise<CartDeliveryAnswer | null> {
  return postJson(
    buildURL(projectID, "/delivery"),
    {
      headers: { ...clientHeaders, "Content-Type": "application/json" },
      body: JSON.stringify(cart),
    },
    parseCartDeliveryAnswer,
    DELIVERY_TIMEOUT_MS,
  );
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
    text: (key: CheckoutTextKey) => string;
    money: (minor: number) => string;
  },
): { cost: string; pickup?: string; missing?: string } | null {
  if (delivery == null || delivery.currency !== args.currency) {
    return null;
  }
  const { free, days, freeOver } = delivery;
  const fill = (key: CheckoutTextKey, name: string, value: string) =>
    args.text(key).replace(`{${name}}`, () => value);
  const missing = freeOver?.missing ?? 0;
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
  return {
    ...(delivery.pickupMinor != null ? { pickup: fill("deliveryOrPickup", "price", args.money(delivery.pickupMinor)) } : {}),
    cost,
    ...(!free && missing > 0 ? { missing: fill("deliveryFreeMissing", "amount", args.money(missing)) } : {}),
  };
}
