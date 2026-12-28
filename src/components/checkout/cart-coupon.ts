/** What the code does to exactly this cart, decided by the server the way it decides it when the payment starts. */
export type CartCoupon =
  | { status: "applied"; discountMinor: number }
  | { status: "waiting"; reason: "minimum"; minimumMinor: number; currency: string }
  | { status: "waiting"; reason: "email" | "club" }
  | { status: "refused" };

const isAmount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** `undefined` for an answer this version does not know: the cart then promises nothing. */
export function parseCartCoupon(raw: unknown): CartCoupon | undefined {
  const cart = (raw as { cart?: Record<string, unknown> } | null)?.cart;
  if (cart == null || typeof cart !== "object") return undefined;
  if (cart.status === "refused") return { status: "refused" };
  if (cart.status === "applied" && isAmount(cart.discountMinor)) {
    return { status: "applied", discountMinor: cart.discountMinor };
  }
  if (cart.status !== "waiting") return undefined;
  if (cart.reason === "minimum" && isAmount(cart.minimumMinor) && typeof cart.currency === "string") {
    return { status: "waiting", reason: "minimum", minimumMinor: cart.minimumMinor, currency: cart.currency };
  }
  return cart.reason === "email" || cart.reason === "club" ? { status: "waiting", reason: cart.reason } : undefined;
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

/** `null` when the answer cannot be had. */
export async function fetchCartCoupon({ host, projectID, code, items }: CartCouponRequest): Promise<CartCoupon | null> {
  const query = new URLSearchParams({
    coupon: code,
    items: items.map((item) => `${item.productId},${item.quantity}`).join(","),
  });
  if (items[0]?.amount != null) query.set("amount", String(items[0].amount));
  try {
    const response = await fetch(
      `${host}/api/integrations/${encodeURIComponent(projectID)}/coupons/public/check?${query}`,
      { credentials: "omit" },
    );
    if (!response.ok) return null;
    return parseCartCoupon(await response.json()) ?? null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ the view

export type CartCouponView = { code: string } & (
  | { status: "applied"; discountMinor: number; isStale: boolean }
  | { status: "waiting"; reason: "minimum"; minimumMinor: number; currency: string }
  | { status: "waiting"; reason: "email" | "club" }
  /** `listed`: the signed-in buyer's discount lines already have it. `unchecked`: the payment decides. */
  | { status: "refused" | "checking" | "unchecked" | "listed" }
);

export function cartCouponView(
  code: string,
  state: {
    answer: CartCoupon | null | undefined;
    isAsked: boolean;
    isPending: boolean;
    /** The answer is about the cart before the last change. */
    isStale: boolean;
    /** The discounts of a signed-in buyer: they decide the total then. */
    outcome?: { applied: readonly { kind: string }[]; struck: readonly { kind: string }[] };
  },
): CartCouponView {
  const { answer, outcome } = state;
  if (outcome != null && [...outcome.applied, ...outcome.struck].some((line) => line.kind === "coupon")) {
    return { code, status: "listed" };
  }
  if (!state.isAsked) return { code, status: "unchecked" };
  if (state.isPending) return { code, status: "checking" };
  if (answer == null) return { code, status: state.isStale ? "checking" : "unchecked" };
  if (answer.status === "applied") {
    // Two answers that do not agree promise nothing.
    if (outcome != null) return { code, status: "unchecked" };
    return { code, status: "applied", discountMinor: answer.discountMinor, isStale: state.isStale };
  }
  return state.isStale ? { code, status: "checking" } : { code, ...answer };
}
