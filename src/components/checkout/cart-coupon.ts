/** What the code does to exactly this cart, decided by the server the way it decides it when the payment starts. */
export type CartCoupon = {
  /** The code ends then: the cart asks again. */
  expiresAtMs?: number;
} & (
  | {
      status: "applied";
      discountMinor: number;
      /** The products of the cart the server asked about cost this without the code (an older server does not say). */
      itemsMinor?: number;
      itemsCurrency?: string;
      /** It lowers the delivery too, so only the payment knows the total with it. */
      includesDelivery: boolean;
    }
  | {
      status: "waiting";
      reason: "minimum";
      minimumMinor: number;
      /** What this cart lacks; 0 when the server did not say. */
      missingMinor: number;
      /** The price of a delivery still to be chosen counts as well. */
      deliveryCounts: boolean;
      currency: string;
    }
  /** `delivery`: too little is left to pay for the products, so it works only with a paid delivery. */
  | { status: "waiting"; reason: "email" | "club" | "delivery" }
  /**
   * `products`: the seller limited the code to products, and this cart has others. `sale`: a product has a sale price.
   * `tooLow`: what is left is below the smallest payment of the shop. `ownPrice`: below the lowest price the seller takes
   * for a product whose price the buyer chooses. `notMember`: the signed-in buyer is in none of the clubs of the code.
   */
  | {
      status: "refused";
      reason?: RefusedReason;
      /** The lines that stop the code, by the ids this cart sent; without them the code can work for the rest. */
      productIds?: string[];
      /** The code works from this quantity of the one product in the cart, or from this price of it. */
      fromQuantity?: number;
      fromPriceMinor?: number;
    }
);

const REFUSED_REASONS = ["products", "sale", "subscription", "tooLow", "ownPrice", "notMember"] as const;
type RefusedReason = (typeof REFUSED_REASONS)[number];

const isAmount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** `undefined` for an answer this version does not know: the cart then promises nothing. */
export function parseCartCoupon(raw: unknown): CartCoupon | undefined {
  const { cart, expiresAt } = (raw ?? {}) as { cart?: unknown; expiresAt?: unknown };
  const coupon = parseCart(cart);
  return coupon != null && isAmount(expiresAt) && expiresAt > 0 ? { ...coupon, expiresAtMs: expiresAt * 1000 } : coupon;
}

function parseCart(raw: unknown): CartCoupon | undefined {
  if (raw == null || typeof raw !== "object") return undefined;
  const cart = raw as Record<string, unknown>;
  if (cart.status === "refused") {
    const reason = REFUSED_REASONS.find((known) => known === cart.reason);
    const ids = Array.isArray(cart.productIds) ? cart.productIds.filter((id) => typeof id === "string") : [];
    return {
      status: "refused",
      ...(reason != null ? { reason } : {}),
      ...(ids.length > 0 ? { productIds: ids } : {}),
      ...(isAmount(cart.fromQuantity) ? { fromQuantity: cart.fromQuantity } : {}),
      ...(isAmount(cart.fromPriceMinor) ? { fromPriceMinor: cart.fromPriceMinor } : {}),
    };
  }
  if (cart.status === "applied" && isAmount(cart.discountMinor)) {
    return {
      status: "applied",
      discountMinor: cart.discountMinor,
      ...(isAmount(cart.itemsMinor) ? { itemsMinor: cart.itemsMinor } : {}),
      ...(typeof cart.itemsCurrency === "string" ? { itemsCurrency: cart.itemsCurrency } : {}),
      includesDelivery: cart.includesDelivery === true,
    };
  }
  if (cart.status !== "waiting") return undefined;
  if (cart.reason === "minimum" && isAmount(cart.minimumMinor) && typeof cart.currency === "string") {
    return {
      status: "waiting",
      reason: "minimum",
      minimumMinor: cart.minimumMinor,
      missingMinor: isAmount(cart.missingMinor) ? cart.missingMinor : 0,
      deliveryCounts: cart.deliveryCounts === true,
      currency: cart.currency,
    };
  }
  return cart.reason === "email" || cart.reason === "club" || cart.reason === "delivery"
    ? { status: "waiting", reason: cart.reason }
    : undefined;
}

/** What the code does for a signed-in buyer: the server knows their e-mail and clubs, the public answer does not. */
export type BuyerCoupon = {
  coupon: CartCoupon;
  includesDelivery: boolean;
  /** For chosen e-mails or club members: the express buttons do not know the buyer. */
  needsVerifiedBuyer: boolean;
  /** What the products cost this buyer without the code. */
  productsWithoutMinor?: number;
};

/**
 * The `coupon` of `GetCartDiscountContext`: the words of the public answer, with int64 as strings. What it takes off
 * stands in the discount lines of the same answer (`discountMinor`).
 */
export function parseBuyerCoupon(raw: unknown, cart: { currency: string; discountMinor: number }): BuyerCoupon | undefined {
  if (raw == null || typeof raw !== "object") return undefined;
  const answer = Object.fromEntries(
    Object.entries(raw).map(([key, value]) => [key, typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value]),
  );
  const coupon = parseCartCoupon({ cart: { ...answer, ...cart }, expiresAt: answer.expiresAt });
  return coupon == null
    ? undefined
    : {
        coupon,
        includesDelivery: answer.includesDelivery === true,
        needsVerifiedBuyer: answer.needsVerifiedBuyer === true,
        ...(isAmount(answer.productsWithoutMinor) ? { productsWithoutMinor: answer.productsWithoutMinor } : {}),
      };
}

export type CartCouponRequest = {
  host: string;
  projectID: string;
  code: string;
  items: readonly { productId: string; quantity: number; amount?: number }[];
};

/** The server reads this many lines, and a price the buyer chose only for the first one. */
const MAX_ITEMS = 50;

/** Whether the address can say what is in this cart; if not, the payment decides and the cart says so. */
export function canCheckCoupon(items: CartCouponRequest["items"]): boolean {
  return items.length > 0 && items.length <= MAX_ITEMS && items.slice(1).every((item) => item.amount == null);
}

/** After this long without an answer the cart says so and offers to ask again. */
const COUPON_TIMEOUT_MS = 8000;

/** `null` when the answer cannot be had. */
export async function fetchCartCoupon({ host, projectID, code, items }: CartCouponRequest): Promise<CartCoupon | null> {
  const query = new URLSearchParams({
    coupon: code,
    items: items.map((item) => `${item.productId},${item.quantity}`).join(","),
  });
  if (items[0]?.amount != null) query.set("amount", String(items[0].amount));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), COUPON_TIMEOUT_MS);
  try {
    const response = await fetch(
      `${host}/api/integrations/${encodeURIComponent(projectID)}/coupons/public/check?${query}`,
      { credentials: "omit", signal: controller.signal },
    );
    if (!response.ok) return null;
    return parseCartCoupon(await response.json()) ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
