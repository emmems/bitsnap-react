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
import { dropOpenPayment, holdPayment, isPaymentOpen } from "./open-payment";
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
 * Why a payment did not go through. `price`, `cart`, `delivery` (nobody delivers there), `method` (the shop took the chosen
 * one off), `free` (the goods became free, and no wallet takes a payment of nothing): nothing was charged, and the buyer can act on it.
 * `busy`: another payment is open, so this one was not sent. `unknown`: no answer came, so nobody knows; it is being checked.
 */
export type WalletFailure = "price" | "cart" | "delivery" | "method" | "free" | "failed" | "busy" | "unknown";

/** What became of a payment. After too long: `accepted` by the gateway and not confirmed yet, or `unchecked`. */
export type WalletEnd = "paid" | "failed" | "accepted" | "unchecked";

class WalletProblem extends Error {
  constructor(readonly why: WalletFailure, options?: ErrorOptions) {
    super(why, options);
  }
}

export const failureOf = (error: unknown): WalletFailure => (error instanceof WalletProblem ? error.why : "failed");

/** Apple closes a sheet that waits 30 seconds for an answer. */
const QUESTION_MS = 15_000;
const PAYMENT_MS = 25_000;
/** What is left of the 30 seconds after a payment took its time. */
const NEW_PRICE_MS = 4_000;
/** When a payment that is not confirmed is looked up again, and when that ends, whatever the answers take. */
const LOOK_UP_AFTER_MS = [2_000, 5_000, 10_000, 20_000];
const LOOK_UP_MS = 45_000;

/** Every question has a time limit: a sheet that waits for an answer cannot be used. */
export function within<T>(work: Promise<T>, ms = QUESTION_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("no answer in time")), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** The goods became free: the server refuses, because no gateway takes a payment of nothing. */
const NOTHING_TO_PAY = "nothing_to_pay";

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
      // The products can come from a cache: a sheet shows the amounts its total is made of. An older server names none.
      goods: products.map(({ details, quantity }, index) => ({
        name: details?.name ?? "",
        quantity,
        minor: answer.itemAmounts[index] ?? quantity * (details?.pricing?.effectivePrice ?? details?.price ?? 0),
      })),
      methods: answer.methods,
      delivery: answer.methods.find(({ id }) => id === answer.selectedDeliveryMethod),
      couponMinor: answer.couponValue,
    };
  } catch (error) {
    console.warn("no total for the wallet", error);
    const reason = reasonOf(error);
    throw new WalletProblem(reason === "incorrect_delivery_method" ? "delivery" : reason === NOTHING_TO_PAY ? "free" : failureOf(error), { cause: error });
  }
}

/** An amount as both wallets want it: major units with two digits. */
export const sheetPrice = (minor: number) => (minor / 100).toFixed(2);

/** The lines of a sheet, in the buyer's language: they add up to its total. */
export const sheetLines = ({ asked, goods, delivery, couponMinor }: WalletQuote, text: (key: "coupon") => string) => [
  ...goods.map(({ name, quantity, minor }) => ({ kind: "goods" as const, label: quantity > 1 ? `${name} x ${quantity}` : name, minor })),
  ...(delivery != null ? [{ kind: "delivery" as const, label: delivery.name, minor: delivery.amount }] : []),
  ...(couponMinor ? [{ kind: "discount" as const, label: `${text("coupon")} ${linkSpelling(asked.code ?? "")}`, minor: -couponMinor }] : []),
];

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
  if (reason === "incorrect_delivery_method") return "method";
  if (reason === NOTHING_TO_PAY) return "free";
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
  let isAccepted = false;
  /** The payment is being looked up, or was: until it is known to have failed this session sends no other one. */
  let end: Promise<WalletEnd> | undefined;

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

  function settlePaid(): "paid" {
    // The page may have found out by itself meanwhile, and taken the lines out.
    if (isOurs()) removeOrderLinesFromCart(paysCart ? atStart : []);
    putBack();
    return "paid";
  }

  async function lookUp(): Promise<WalletEnd> {
    const until = Date.now() + LOOK_UP_MS;
    holdPayment({ id: orderID!, until, isAccepted });
    let wasSeen = isAccepted;
    let isMissing = false;
    for (const pause of LOOK_UP_AFTER_MS) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(pause, until - Date.now())));
      const left = until - Date.now();
      if (left <= 0) break;
      isMissing = false;
      try {
        const order = await within(PublicApiClient.get(HOST).getOrder({ id: orderID, projectId: projectID }), Math.min(QUESTION_MS, left));
        const status = orderStatusFromResponse(order);
        if (status === "paid" || status === "placed") return settlePaid();
        if (status === "canceled") return comeToNothing();
        isMissing = order.details == null;
        wasSeen ||= !isMissing;
      } catch {
        // The next question may get an answer.
      }
    }
    // The server never made the order: nothing was charged.
    if (isMissing && !wasSeen) return comeToNothing();
    // From here on the buyer decides, and reads what may happen.
    holdPayment({ id: orderID!, until: Date.now(), isAccepted });
    return isAccepted ? "accepted" : "unchecked";
  }

  function comeToNothing(): "failed" {
    end = undefined;
    putBack();
    return "failed";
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

    /** What the snapshot costs now, for the words about a refused total. The sheet goes on showing the old one. */
    priceNow: async (): Promise<WalletQuote> => within(quoteWallet(projectID, items, choice, locale), NEW_PRICE_MS),

    /** Whether the code typed in the sheet works. The code from before stays for one that does nothing for this cart. */
    async tryCode(typed: string): Promise<boolean> {
      const { code } = choice;
      const next = typed.trim() || undefined;
      if ((await choose({ code: next })).couponMinor != null || next == null) return true;
      await choose({ code });
      return false;
    },

    /**
     * Charges the total of the sheet, and nothing else. `redirectURL`: the buyer finishes there. Without one the payment was
     * accepted: `findOut` says what became of it. Either way it is not paid yet, and the cart waits for the order
     * (`pending-order.ts`). Throws the reason when it was not taken.
     */
    async pay(payment: WalletPayment): Promise<{ redirectURL: string | undefined }> {
      if (end != null) throw new WalletProblem("unknown");
      if (isPaymentOpen()) throw new WalletProblem("busy");
      assertSameCart();
      const { asked, delivery, totalMinor } = await latest;
      const { email: buyersEmail = email, phone, postCode, ...rest } = payment;
      const reference = getReferenceIfPossible();
      putBack();
      const putBackCoupon = keepOrderCoupon();
      const before = readPendingOrder();
      putBack = () => {
        dropOpenPayment(orderID);
        if (isOurs()) before == null ? clearPendingOrder() : savePendingOrder(before);
        putBackCoupon();
        putBack = () => {};
      };
      orderID = newOrderID();
      const lines = paysCart ? atStart.map(({ id, quantity }) => ({ id, quantity })) : [];
      const pending = { orderId: orderID, projectId: projectID, cartProjectId: projectID, lines, ts: Date.now() };
      savePendingOrder(pending);
      holdPayment({ id: orderID, until: Date.now() + PAYMENT_MS + LOOK_UP_MS, isAccepted: false });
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
        // An older server names no order, so nobody could ever ask about it.
        if (answer.orderId == null) end = Promise.resolve(settlePaid());
        else if (redirectURL == null) isAccepted = true;
        else {
          dropOpenPayment(orderID);
          rememberPendingOrder({ url: redirectURL, orderId: answer.orderId, projectId: projectID }, { cartProjectId: projectID, lines });
        }
        return { redirectURL };
      } catch (error) {
        console.error("the wallet payment did not go through", error);
        const why = error instanceof WalletProblem ? error.why : paymentProblem(error);
        if (why !== "unknown") putBack();
        throw new WalletProblem(why, { cause: error });
      }
    },

    /** What became of a payment that was accepted, or that had no answer. Asked twice, it is looked up once. */
    findOut: (): Promise<WalletEnd> => (end ??= lookUp()),
  };
}
