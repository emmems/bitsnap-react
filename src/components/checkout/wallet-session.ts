import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import {
  GetPreOrderDetailsRequestSchema,
  PreOrderItemSchema,
  type DeliveryMethod,
  type OneClickAuthorizePaymentRequest,
} from "src/gen/proto/public/v1/public_api_pb";
import { PublicApiClient } from "src/public.api.client";
import { analyticsVisitorHeaders } from "@/src/analytics/tools-identity";
import { getProducts, readLocalCartLines, removeOrderLinesFromCart, type LocalCartLine } from "./CartProvider";
import { HOST } from "./constants";
import { isErr } from "./lib/err";
import { keepOrderCoupon, linkSpelling, rememberOrderCoupon } from "./link-coupon";
import { getReferenceIfPossible } from "./methods";
import {
  clearPendingOrder,
  orderStatusFromResponse,
  readPendingOrder,
  rememberPendingOrder,
  savePendingOrder,
} from "./pending-order";

/**
 * One payment with Apple Pay or Google Pay, from the press to the money.
 *
 * It is about a snapshot: the lines, the code and the delivery the button had when it was pressed, and the server's total of
 * exactly that. What the buyer picks in the sheet changes the snapshot, never the stored cart, so a sheet that is closed,
 * refused or lost with its page leaves nothing behind. The stored cart changes once: when its lines are paid.
 */

export type WalletItem = { id: string; quantity: number };

/** What the total depends on next to the lines. */
export type WalletChoice = {
  code?: string;
  country?: string;
  postCode?: string;
  deliveryMethod?: string;
};

/** The server's total of the snapshot, with the lines that add up to it. */
export type WalletQuote = {
  asked: WalletChoice;
  totalMinor: number;
  currency: string;
  country: string;
  goods: { name: string; quantity: number; minor: number }[];
  /** The one in the total is first. Empty for goods that are not sent anywhere. */
  methods: DeliveryMethod[];
  delivery: DeliveryMethod | undefined;
  /** What the code takes off; nothing for a code that does not work for this cart. */
  couponMinor: number | undefined;
};

/**
 * Why a payment did not go through. `price`, `cart`, `delivery`, `free` (nothing is left to pay, and no wallet takes that):
 * nothing was charged, and the buyer can act on it.
 * `unknown`: no answer came, so nobody knows; it is being checked. `unchecked`: and could not be found out.
 */
export type WalletFailure = "price" | "cart" | "delivery" | "free" | "failed" | "unknown" | "unchecked";

class WalletProblem extends Error {
  constructor(readonly why: WalletFailure, options?: ErrorOptions) {
    super(why, options);
  }
}

export const failureOf = (error: unknown): WalletFailure => (error instanceof WalletProblem ? error.why : "failed");

/** Apple closes a sheet that waits 30 seconds for an answer. */
const QUESTION_MS = 15_000;
const PAYMENT_MS = 25_000;
/** When a payment without an answer is looked up again. */
const LOOK_UP_AFTER_MS = [2_000, 5_000, 10_000, 20_000];

/** Every question has a time limit: a sheet that waits for an answer cannot be used. */
export function within<T>(work: Promise<T>, ms = QUESTION_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("no answer in time")), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

const reasonOf = (error: unknown) => (error as { rawMessage?: unknown } | null)?.rawMessage;

const orderOf = (projectID: string, items: readonly WalletItem[], choice: WalletChoice) =>
  create(GetPreOrderDetailsRequestSchema, {
    projectId: projectID,
    items: items.map(({ id, quantity }) => create(PreOrderItemSchema, { id, quantity })),
    couponCode: choice.code,
    countryCode: choice.country,
    // The pickup points nearest to it are offered.
    postCode: choice.postCode,
    selectedDeliveryMethod: choice.deliveryMethod,
  });

/** The server's total of these lines with this choice. Throws the reason when there is none. */
export async function quoteWallet(
  projectID: string,
  items: readonly WalletItem[],
  asked: WalletChoice,
  locale: string,
): Promise<WalletQuote> {
  try {
    const [products, answer] = await within(
      Promise.all([
        getProducts(projectID, { locale, items: items.map(({ id, quantity }) => ({ id, productID: id, quantity })) }),
        PublicApiClient.get(HOST).getPreOrderDetails(orderOf(projectID, items, asked)),
      ]),
    );
    if (isErr(products) || products.length !== items.length) throw new Error("the products cannot be read");
    if (answer.totalAmount == null || answer.currency === "") throw new Error("there is no total");
    if (answer.totalAmount === 0) throw new WalletProblem("free");
    return {
      asked,
      totalMinor: answer.totalAmount,
      currency: answer.currency,
      country: answer.country || asked.country || "PL",
      goods: products.map(({ details, quantity }) => ({
        name: details?.name ?? "",
        quantity,
        minor: quantity * (details?.pricing?.effectivePrice ?? details?.price ?? 0),
      })),
      methods: answer.methods,
      delivery: answer.methods.find(({ id }) => id === answer.selectedDeliveryMethod),
      couponMinor: answer.couponValue,
    };
  } catch (error) {
    console.warn("no total for the wallet", error);
    throw new WalletProblem(reasonOf(error) === "incorrect_delivery_method" ? "delivery" : failureOf(error), { cause: error });
  }
}

/** An amount as both wallets want it: major units with two digits. */
export const sheetPrice = (minor: number) => (minor / 100).toFixed(2);

/** The lines of a sheet, in the buyer's language: they add up to its total. */
export function sheetLines(
  { asked, goods, delivery, couponMinor, totalMinor }: WalletQuote,
  text: (key: "coupon" | "walletOtherDiscount") => string,
) {
  const lines = [
    ...goods.map(({ name, quantity, minor }) => ({ kind: "goods" as const, label: quantity > 1 ? `${name} x ${quantity}` : name, minor })),
    ...(delivery != null ? [{ kind: "delivery" as const, label: delivery.name, minor: delivery.amount }] : []),
    ...(couponMinor ? [{ kind: "discount" as const, label: `${text("coupon")} ${linkSpelling(asked.code ?? "")}`, minor: -couponMinor }] : []),
  ];
  const other = totalMinor - lines.reduce((sum, { minor }) => sum + minor, 0);
  // An offer of the shop ("3 for 2") is in the total and not in the prices of the products.
  return other < 0 ? [...lines, { kind: "discount" as const, label: text("walletOtherDiscount"), minor: other }] : lines;
}

/** The buyer's part of the payment, as the wallet gave it. */
export type WalletPayment = Pick<
  OneClickAuthorizePaymentRequest,
  "gateway" | "paymentData" | "paymentMethod" | "transactionIdentifier"
> & {
  email: string | undefined;
  phone: string | undefined;
  postCode: string | undefined;
  shippingAddress: NonNullable<OneClickAuthorizePaymentRequest["shippingAddress"]>;
  billingAddress: NonNullable<OneClickAuthorizePaymentRequest["billingAddress"]>;
};

const DIGITS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** The client names its order, so that a payment whose answer is lost can be looked up. The server takes `c_` and a ULID. */
function newOrderID(): string {
  let id = "";
  for (let time = Date.now(), at = 0; at < 10; at++, time = Math.floor(time / 32)) id = DIGITS[time % 32] + id;
  for (const byte of crypto.getRandomValues(new Uint8Array(16))) id += DIGITS[byte % 32];
  return `c_${id}`;
}

const sameLines = (one: readonly WalletItem[], other: readonly WalletItem[]) =>
  [one, other].map((lines) => lines.map(({ id, quantity }) => `${id}:${quantity}`).sort().join()).every((all, _, [first]) => all === first);

const itemsOf = (lines: readonly LocalCartLine[]) => lines.map(({ productID, quantity }) => ({ id: productID, quantity }));

/** Answers that say the payment was not taken. After any other error nobody knows. */
const REFUSALS = new Set([Code.InvalidArgument, Code.FailedPrecondition, Code.NotFound, Code.PermissionDenied, Code.Unauthenticated, Code.Unimplemented]);

function paymentProblem(error: unknown): WalletFailure {
  const reason = reasonOf(error);
  if (reason === "price_changed") return "price";
  if (reason === "incorrect_delivery_method") return "delivery";
  if (reason === "payment_refused" || reason === "SHOP_PAUSED") return "failed";
  return error instanceof ConnectError && REFUSALS.has(error.code) ? "failed" : "unknown";
}

export type WalletSession = ReturnType<typeof startWalletSession>;

/** `isCart`: the lines are the ones of the cart around the button. A button on a page pays for its own and leaves the cart. */
export function startWalletSession({ projectID, locale, items, quote, isCart, email }: {
  projectID: string;
  locale: string;
  items: readonly WalletItem[];
  /** The total the sheet opens with. */
  quote: WalletQuote;
  isCart: boolean;
  /** What the shop knows, for a wallet that gives no e-mail. */
  email?: string;
}) {
  const atStart = readLocalCartLines();
  const paysCart = isCart || sameLines(itemsOf(atStart), items);
  let choice = quote.asked;
  let last = quote;
  let latest = Promise.resolve(quote);
  let orderID: string | undefined;

  const assertSameCart = () => {
    if (paysCart && !sameLines(itemsOf(readLocalCartLines()), items)) throw new WalletProblem("cart");
  };

  /** The total with this change. Two questions at a time both get the total with both changes. */
  async function choose(change: WalletChoice): Promise<WalletQuote> {
    choice = { ...choice, ...change };
    latest = quoteWallet(projectID, items, choice, locale);
    for (;;) {
      const asked = latest;
      try {
        const answer = await asked;
        if (asked === latest) return (last = answer);
      } catch (error) {
        if (asked === latest) throw error;
      }
    }
  }

  /** What was kept about another order that waits for its payment comes back when this one comes to nothing. */
  let putBack = () => {};
  const isOurs = () => readPendingOrder()?.orderId === orderID;

  function settlePaid(): void {
    // The page may have found out by itself meanwhile, and taken the lines out.
    if (isOurs()) removeOrderLinesFromCart(paysCart ? atStart : []);
    putBack();
  }

  return {
    /** The last total that is known. */
    quote: () => last,
    choose,

    /** The total of the sheet that is about to open, asked again: it must be the one the sheet was made with. */
    async confirm(): Promise<void> {
      assertSameCart();
      const { totalMinor, currency } = last;
      const now = await choose({});
      if (now.totalMinor !== totalMinor || now.currency !== currency) throw new WalletProblem("price");
    },

    /** The code typed in the sheet. The code from before stays for one that does nothing for this cart, or takes everything off. */
    async tryCode(typed: string): Promise<"works" | "invalid" | "free"> {
      const { code } = choice;
      const next = typed.trim() || undefined;
      let isFree = false;
      try {
        if ((await choose({ code: next })).couponMinor != null || next == null) return "works";
      } catch (error) {
        if (failureOf(error) !== "free") throw error;
        isFree = true;
      }
      await choose({ code });
      return isFree ? "free" : "invalid";
    },

    /**
     * Charges the total of the sheet, and nothing else. `redirectURL`: not paid yet, the buyer finishes there; the cart waits
     * for the order (`pending-order.ts`). Throws the reason when it was not paid.
     */
    async pay(payment: WalletPayment): Promise<{ redirectURL: string | undefined }> {
      assertSameCart();
      const { asked, delivery, totalMinor } = await latest;
      const { email: buyersEmail = email, phone, postCode, ...rest } = payment;
      const reference = getReferenceIfPossible();
      putBack();
      const putBackCoupon = keepOrderCoupon();
      const before = readPendingOrder();
      putBack = () => {
        if (isOurs()) before == null ? clearPendingOrder() : savePendingOrder(before);
        putBackCoupon();
        putBack = () => {};
      };
      orderID = newOrderID();
      const lines = paysCart ? atStart.map(({ id, quantity }) => ({ id, quantity })) : [];
      const pending = { orderId: orderID, projectId: projectID, cartProjectId: projectID, lines, ts: Date.now() };
      savePendingOrder(pending);
      rememberOrderCoupon(asked.code);
      try {
        const answer = await within(
          PublicApiClient.get(HOST).authorizeOneClickPayment(
            {
              ...rest,
              orderId: orderID,
              order: {
                ...orderOf(projectID, items, { ...asked, postCode: postCode || asked.postCode, deliveryMethod: delivery?.id }),
                email: buyersEmail,
                phone,
              },
              shownTotalMinor: totalMinor,
              metadata: reference != null ? JSON.stringify({ ref: reference }) : undefined,
            },
            { headers: analyticsVisitorHeaders(projectID) },
          ),
          PAYMENT_MS,
        );
        if (!answer.isSuccess) throw new WalletProblem("failed");
        const redirectURL = answer.redirectUrl || undefined;
        if (redirectURL == null) {
          settlePaid();
        } else if (
          !rememberPendingOrder({ url: redirectURL, orderId: answer.orderId, projectId: projectID }, { cartProjectId: projectID, lines })
        ) {
          // An older server names no order, so nobody would ever take the lines out.
          settlePaid();
        }
        return { redirectURL };
      } catch (error) {
        console.error("the wallet payment did not go through", error);
        const why = error instanceof WalletProblem ? error.why : paymentProblem(error);
        if (why !== "unknown") putBack();
        throw new WalletProblem(why, { cause: error });
      }
    },

    /** After `unknown`: what became of the payment. `unchecked`: still not known, and the page asks again when the buyer comes back. */
    async findOut(): Promise<"paid" | "failed" | "unchecked"> {
      let isThere = true;
      for (const pause of LOOK_UP_AFTER_MS) {
        await new Promise((resolve) => setTimeout(resolve, pause));
        try {
          const order = await within(PublicApiClient.get(HOST).getOrder({ id: orderID, projectId: projectID }));
          const status = orderStatusFromResponse(order);
          if (status === "paid" || status === "placed") {
            settlePaid();
            return "paid";
          }
          isThere = order.details != null;
          if (status === "canceled") break;
        } catch {
          isThere = true;
        }
        if (pause === LOOK_UP_AFTER_MS.at(-1) && isThere) return "unchecked";
      }
      // Cancelled, or the server never made the order: nothing was charged.
      putBack();
      return "failed";
    },
  };
}
