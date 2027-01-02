import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import {
  GetPreOrderDetailsRequestSchema,
  OneClickAuthorizePaymentResponse_Outcome,
  PreOrderItemSchema,
  type DeliveryMethod,
  type OneClickAuthorizePaymentRequest,
} from "src/gen/proto/public/v1/public_api_pb";
import { PublicApiClient } from "src/public.api.client";
import { analyticsVisitorHeaders } from "@/src/analytics/tools-identity";
import { getCheckoutSelection, getProducts, readLocalCartLines, type LocalCartLine } from "./CartProvider";
import { HOST } from "./constants";
import { isErr } from "./lib/err";
import { linkSpelling } from "./link-coupon";
import { newID } from "./order-id";
import { getReferenceIfPossible } from "./methods";
import { LATE_MS, type Purchase, type PurchaseRefusal } from "./purchase";
import { within } from "./within";

/**
 * One sheet of Apple Pay or Google Pay, from the press to the answer.
 *
 * It is about a snapshot: the lines, the code and the delivery the button had when it was pressed, and the server's total of
 * exactly that. What the buyer picks in the sheet changes the snapshot, never the stored cart, so a sheet that is closed,
 * refused or lost with its page leaves nothing behind. What becomes of the payment after it was sent is in `purchase.ts`.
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
  /** The delivery that was chosen is not offered for this cart and address, and `delivery` is another one. */
  isReplaced: boolean;
};

/**
 * Why a payment did not go through: a refusal, and nothing was charged; `busy`, another payment is open, so this one was not
 * sent; `unknown`, no answer came, so nobody knows. The last two are the purchase's to tell.
 */
export type WalletFailure = PurchaseRefusal | "busy" | "unknown";

class WalletProblem extends Error {
  constructor(readonly why: WalletFailure, options?: ErrorOptions) {
    super(why, options);
  }
}

export const failureOf = (error: unknown): WalletFailure => (error instanceof WalletProblem ? error.why : "failed");

/** Both sheets give up after 30 seconds, whatever was asked meanwhile. */
const SHEET_MS = 25_000;
/** What is left of them after a payment took its time. */
const NEW_PRICE_MS = 4_000;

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
      isReplaced:
        answer.deliveryReplaced ||
        // An older server names no amounts and does not say it. Then another id is another delivery.
        (answer.itemAmounts.length === 0 && (asked.deliveryMethod ?? answer.selectedDeliveryMethod) !== answer.selectedDeliveryMethod),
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

/** What stands under a delivery in the sheet. One that came in the place of the chosen one says so. */
export const methodNote = ({ isReplaced, delivery }: WalletQuote, method: DeliveryMethod, text: (key: "walletDeliveryReplaced") => string) =>
  [isReplaced && method.id === delivery?.id ? text("walletDeliveryReplaced") : "", method.description].filter(Boolean).join(" ");

/** The flat, the floor and the company stand in the lines after the first one. */
export function addressLines(lines: readonly (string | undefined)[] = []) {
  const [line1 = "", ...rest] = lines.flatMap((line) => line?.trim() || []);
  return { line1, line2: rest.join(", ") };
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

const sameLines = (one: readonly WalletItem[], other: readonly WalletItem[]) =>
  [one, other].map((lines) => lines.map(({ id, quantity }) => `${id}:${quantity}`).sort().join()).every((all, _, [first]) => all === first);

const itemsOf = (lines: readonly LocalCartLine[]) => lines.map(({ productID, quantity }) => ({ id: productID, quantity }));

/** Answers that say the payment was not taken. After any other error nobody knows. */
const REFUSALS = new Set([Code.InvalidArgument, Code.FailedPrecondition, Code.NotFound, Code.PermissionDenied, Code.Unauthenticated, Code.Unimplemented]);

const PAYMENT_REASONS: Record<string, WalletFailure> = {
  price_changed: "price",
  incorrect_delivery_method: "method",
  pickup_point_required: "point",
  [NOTHING_TO_PAY]: "free",
  // Another payment has this purchase, and the server knows which.
  payment_open: "busy",
  already_paid: "busy",
  payment_refused: "failed",
  // Too many orders from one address: refused before an order or a payment was made.
  RATE_LIMITED: "failed",
  SHOP_PAUSED: "failed",
};

const paymentProblem = (error: unknown): WalletFailure =>
  PAYMENT_REASONS[String(reasonOf(error))] ?? (error instanceof ConnectError && REFUSALS.has(error.code) ? "failed" : "unknown");

export type WalletSession = ReturnType<typeof startWalletSession>;

/** `isCart`: the lines are the ones of the cart. A button with its own products leaves the cart alone, whatever is in it. */
export function startWalletSession({ projectID, locale, items, quote, isCart, purchase, method, email, onEnd }: {
  projectID: string;
  locale: string;
  items: readonly WalletItem[];
  /** The total the sheet opens with. */
  quote: WalletQuote;
  isCart: boolean;
  purchase: Purchase;
  method: "apple_pay" | "google_pay";
  /** What the shop knows, for a wallet that gives no e-mail. */
  email?: string;
  /** Called once, when it is known what became of the payment. */
  onEnd?: (end: "paid" | "failed") => void;
}) {
  const lines = items.map(({ id, quantity }) => ({ id, quantity }));
  let choice = quote.asked;
  let last = quote;
  let latest = Promise.resolve(quote);
  const read = purchase.readNow();

  /** The cart, its code and its country, as somebody else can change them. What was picked in the sheet is not there. */
  const assertSameCart = () => {
    if (!isCart) return;
    const { couponCode, country = quote.country } = getCheckoutSelection();
    const { asked } = quote;
    if (
      !sameLines(itemsOf(readLocalCartLines()), items) ||
      (couponCode || undefined) !== asked.code ||
      country !== (asked.country ?? quote.country)
    )
      throw new WalletProblem("cart");
  };

  /** The total with this change. Two questions at a time both get the total with both changes. */
  function choose(change: WalletChoice): Promise<WalletQuote> {
    choice = { ...choice, ...change };
    latest = quoteWallet(projectID, items, choice, locale);
    return within(newest(), SHEET_MS);
  }
  async function newest(): Promise<WalletQuote> {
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

  async function tryCode(typed: string): Promise<"works" | "refused" | "unchecked"> {
    const before = last;
    const { code } = choice;
    const next = typed.trim() || undefined;
    let answer: "refused" | "unchecked" = "refused";
    try {
      if ((await choose({ code: next })).couponMinor != null || next == null) return "works";
    } catch (error) {
      if (failureOf(error) !== "failed") throw error;
      answer = "unchecked";
    }
    choice = { ...choice, code };
    // The sheet goes on with the total it had. It is asked again only when something else was picked meanwhile.
    const { asked } = before;
    if (asked.country === choice.country && asked.postCode === choice.postCode && asked.deliveryMethod === choice.deliveryMethod) {
      last = before;
      latest = Promise.resolve(before);
    } else await choose({});
    return answer;
  }

  return {
    /** The last total that is known. */
    quote: () => last,
    choose,

    /**
     * Asks again about the sheet that is about to open: the total must be the one it was made with, and the delivery the
     * one it names. Whether another id is the same delivery (another price step, the same locker) only the server knows.
     */
    async confirm(): Promise<void> {
      assertSameCart();
      const { totalMinor, currency, delivery } = last;
      const now = await within(quoteWallet(projectID, items, { ...choice, deliveryMethod: delivery?.id }, locale), SHEET_MS);
      if (now.totalMinor !== totalMinor || now.currency !== currency) throw new WalletProblem("price");
      if (now.isReplaced) throw new WalletProblem("method");
      assertSameCart();
    },

    /** What the snapshot costs now, for the words about a refused total. The sheet goes on showing the old one. */
    priceNow: async (): Promise<WalletQuote> => within(quoteWallet(projectID, items, choice, locale), NEW_PRICE_MS),

    /** Whether the code typed in the sheet works for this cart. If not, the code and the total from before stay. */
    tryCode: (typed: string) => within(tryCode(typed), SHEET_MS),

    /**
     * Charges the total of the sheet, and nothing else. `url`: the buyer finishes there. `isAccepted: false`: the wallet's
     * card was refused, and only another page is left. Throws the reason when nothing can be paid with this payment.
     */
    async pay(payment: WalletPayment): Promise<{ url: string | undefined; isAccepted: boolean }> {
      const { asked, delivery, totalMinor, currency } = await latest;
      // Nothing can change between this look and the start.
      assertSameCart();
      const id = newID("c_");
      const started = purchase.start(method, { id, lines, code: asked.code, read });
      if (started == null) throw new WalletProblem("busy");
      const { request } = started;
      const { purchaseId } = request;
      const sentAt = Date.now();
      if (onEnd != null) purchase.whenSettled(id, onEnd);
      const { email: buyersEmail = email, phone, postCode, ...rest } = payment;
      const reference = getReferenceIfPossible();
      try {
        const answer = await within(
          PublicApiClient.get(HOST).authorizeOneClickPayment(
            {
              ...rest,
              ...request,
              orderId: id,
              order: {
                ...orderOf(projectID, items, { ...asked, postCode: postCode || asked.postCode, deliveryMethod: delivery?.id }),
                email: buyersEmail,
                phone,
              },
              shownTotalMinor: totalMinor,
              shownCurrency: currency,
              metadata: reference != null ? JSON.stringify({ ref: reference }) : undefined,
            },
            { headers: analyticsVisitorHeaders(projectID) },
          ),
          SHEET_MS,
        );
        if (!answer.isSuccess) throw new WalletProblem("failed");
        const url = answer.redirectUrl || undefined;
        const isAccepted = answer.outcome !== OneClickAuthorizePaymentResponse_Outcome.OTHER_PAGE;
        if (answer.orderId == null) purchase.trust(purchaseId, { orderId: id, lines, code: asked.code });
        else purchase.answered(purchaseId, id, { ...(url != null ? { url } : {}), ...(isAccepted ? {} : { isCardRefused: true }) });
        // Another payment could be charged meanwhile. Without a yes the buyer stays, and reads what is known and the way there.
        const isSure = request.acceptedAttemptIds.length === 0 && Date.now() - sentAt < LATE_MS;
        const mayLeave = url == null || answer.orderId == null || (await purchase.mayLeave(purchaseId, id, isSure));
        return { url: mayLeave ? url : undefined, isAccepted };
      } catch (error) {
        console.error("the wallet payment did not go through", error);
        const why = error instanceof WalletProblem ? error.why : paymentProblem(error);
        // Without an answer it stays open here, and the server is asked.
        if (why !== "unknown") purchase.drop(purchaseId, id, why === "busy" ? undefined : why);
        if (why === "busy") void purchase.refused("payment-open");
        throw new WalletProblem(why, { cause: error });
      }
    },
  };
}
