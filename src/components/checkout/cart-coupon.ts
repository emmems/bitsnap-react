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
  /** `delivery`: the code covers all the products, so it works only with a paid delivery. */
  | { status: "waiting"; reason: "email" | "club" | "delivery" }
  /** `products`: the seller limited the code to products, and this cart has others. */
  | { status: "refused"; reason?: "products" }
);

const isAmount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** `undefined` for an answer this version does not know: the cart then promises nothing. */
export function parseCartCoupon(raw: unknown): CartCoupon | undefined {
  const coupon = parseCart(raw);
  const { expiresAt } = (raw ?? {}) as { expiresAt?: unknown };
  return coupon != null && isAmount(expiresAt) && expiresAt > 0 ? { ...coupon, expiresAtMs: expiresAt * 1000 } : coupon;
}

function parseCart(raw: unknown): CartCoupon | undefined {
  const cart = (raw as { cart?: Record<string, unknown> } | null)?.cart;
  if (cart == null || typeof cart !== "object") return undefined;
  if (cart.status === "refused") {
    return cart.reason === "products" ? { status: "refused", reason: "products" } : { status: "refused" };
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

// ------------------------------------------------------------------ the view

export type CartCouponView = { code: string } & (
  | CartCoupon
  /**
   * `checking`: no answer for exactly this cart yet, so nothing is taken off. `listed`: the signed-in buyer's discount
   * lines already have it. `unchecked`: the payment decides.
   */
  | { status: "checking" | "unchecked" | "listed" }
);

export function cartCouponView(
  code: string,
  state: {
    answer: CartCoupon | null | undefined;
    isAsked: boolean;
    isPending: boolean;
    /** The products as the cart shows them now; `isSettled`: the server confirmed these prices. */
    shown: { totalMinor: number; currency: string; isSettled: boolean };
    /** The answer is about the cart before the last change. */
    isStale: boolean;
    /** The discounts of a signed-in buyer: they decide the total then. */
    outcome?: { applied: readonly { kind: string }[]; struck: readonly { kind: string }[] };
  },
): CartCouponView {
  const { answer, outcome, shown } = state;
  if (outcome != null && [...outcome.applied, ...outcome.struck].some((line) => line.kind === "coupon")) {
    return { code, status: "listed" };
  }
  if (!state.isAsked) return { code, status: "unchecked" };
  if (state.isPending || state.isStale) return { code, status: "checking" };
  // Two answers that do not agree promise nothing.
  if (answer == null || (answer.status === "applied" && outcome != null)) return { code, status: "unchecked" };
  // The discount of a cart at other prices than the ones on screen is not the discount of what the buyer sees.
  const isOfAnotherCart =
    answer.status === "applied" &&
    ((answer.itemsMinor != null && answer.itemsMinor !== shown.totalMinor) ||
      (answer.itemsCurrency != null && answer.itemsCurrency !== shown.currency));
  if (isOfAnotherCart) return { code, status: shown.isSettled ? "unchecked" : "checking" };
  return { code, ...answer };
}
