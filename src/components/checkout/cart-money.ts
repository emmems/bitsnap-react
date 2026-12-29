import type { CartCoupon } from "./cart-coupon";
import type { CartDelivery, CartDeliveryAnswer } from "./cart-delivery";
import { type CartDiscountOutcome,
  cartDiscountsView,
  discountLabel,
  hasOwnDiscount,
  type CartDiscountContext,
  type CartDiscountsView,
} from "./cart-discounts";
import { pickLocaleLanguage } from "@/src/lib/texts";
import type { CheckoutTextKey } from "./texts";

/**
 * What the footer may say about money while a coupon code is in the cart.
 *
 * The total is put together from three answers of the server: what the code does, the discounts of a signed-in buyer
 * and the price of the delivery. Each one comes on its own time, so each carries the cart it was asked about, and only
 * answers about the cart on screen, none of them being asked again, make an amount. Else the footer has the products at
 * their own prices ("Produkty") and one sentence that says what is going on.
 *
 * Two steps, because the delivery depends on the code ("free over X" counts the products after it): `priceProducts`
 * says which delivery to ask for (`deliveryKey`), `addDelivery` puts its answer in.
 */

/** An answer of the server, with the cart it is about. */
export type CartAnswer<T> = {
  /** `cartSignature` of the cart it was asked about; `undefined`: the server cannot be asked about this cart. */
  askedFor: string | undefined;
  /** `undefined`: none yet; `null`: it cannot be had now. */
  value: T | null | undefined;
  /** It is being asked, for the first time or again. */
  isAsking: boolean;
  /** An older answer stands in for this one. */
  isOld?: boolean;
  /** When it came. */
  at?: number;
};

export type CartOnScreen = {
  signature: string;
  /** The code in the cart. */
  code: string | undefined;
  /** The code the buyer took off in this opening of the drawer. */
  removed: string | undefined;
  /** The products at their own prices. */
  totalMinor: number;
  /** Every line has a price. */
  isComplete: boolean;
  /** The server confirmed these prices, or could not be asked: they do not change by themselves. */
  isSettled: boolean;
  currency: string;
  /** Signed in to the customer panel: their own discounts decide the price as well. */
  isSignedIn: boolean;
  now: number;
};

/** What a cart is, for a question about its price. Two carts with the same signature cost the same. */
export const cartSignature = (cart: {
  /** Products, quantities and the prices the buyer chose. */
  items: string | undefined;
  lines: string | undefined;
  country: string | undefined;
  code: string | undefined;
  locale: string;
  session: string | undefined;
}): string => JSON.stringify([cart.items, cart.lines, cart.country, cart.code, cart.locale, cart.session].map((part) => part ?? null));

export type CartCouponView = { code: string } & (
  | CartCoupon
  /**
   * `checking`: some part of the price is being asked, so nothing is taken off. `listed`: the discount lines of the
   * signed-in buyer have the code. `unchecked`: the payment decides.
   */
  | { status: "checking" | "unchecked" | "listed" }
);

export type CartMoney = {
  /** A code is in the cart or was just taken off: the footer says what the products and the whole cost. */
  isWithCode: boolean;
  coupon: CartCouponView | null;
  removed: string | undefined;
  /** The discount lines of a signed-in buyer, and the hint to sign in. */
  discounts: CartDiscountsView | null;
  /** The products after the discounts; `undefined`: not known. */
  productsMinor: number | undefined;
  /** Something comes off. */
  isDiscounted: boolean;
  /** The code lowers the delivery as well: its line has both parts, and the products stand at their own prices. */
  coversDelivery?: boolean;
  /** What to ask the delivery for; `undefined`: its price would not be the one of this cart. */
  deliveryKey: string | undefined;
  delivery: CartDelivery | null;
  /** The products with the delivery: what the buyer pays. */
  whole?: { minor: number; isFrom: boolean };
  /** Nothing but the payment knows whether the price is the regular one. */
  isUnsure: boolean;
  /** Somebody knows what the code does to the whole price before the payment. */
  isPriceKnown: boolean;
  /** The code works for this buyer alone, so the express buttons, which do not know them, charge the price without it. */
  isOnlyForBuyer: boolean;
  /** The buyer confirms their e-mail at checkout to keep the price; `undefined`: the price with the delivery does not say. */
  confirmsEmail?: boolean;
  /**
   * The delivery stops being free with the code, and costs more than the code saves. `extraMinor: undefined`: it depends
   * on the way to deliver.
   */
  dearer?: { extraMinor?: number; withoutMinor: number; isFrom: boolean };
  /** With a code for this buyer alone: what the express buttons charge, and what the buyer pays at checkout. */
  wallets?: { minor: number; withCodeMinor: number; isFrom: boolean; isWithCodeFrom: boolean };
};

/** The label of the products line. */
export const productsLabel = ({ isDiscounted, coversDelivery }: CartMoney): CheckoutTextKey =>
  isDiscounted && !coversDelivery ? "productsAfterDiscount" : "products";

type Answers = { coupon: CartAnswer<CartCoupon>; discounts: CartAnswer<CartDiscountContext> };

/**
 * The one answer about the code: for a signed-in buyer the server's word about them, which knows their e-mail and clubs;
 * for anybody else (and from an older server) the public one.
 */
export function answerInUse(isSignedIn: boolean, { coupon, discounts }: Answers): CartAnswer<CartCoupon> {
  const ofBuyer = isSignedIn ? discounts.value?.coupon : undefined;
  return ofBuyer == null ? coupon : { ...discounts, value: ofBuyer.coupon };
}

type State = "none" | "checking" | "failed" | "fresh";

const stateOf = (answer: CartAnswer<unknown>, signature: string): State =>
  answer.askedFor == null
    ? "none"
    : answer.askedFor !== signature || answer.isAsking || answer.isOld === true || answer.value === undefined
      ? "checking"
      : answer.value === null
        ? "failed"
        : "fresh";

/** The code ended after the server said that it works. An answer later than that is the server's word, whatever the clock here. */
const hasEnded = ({ value, at = 0 }: CartAnswer<CartCoupon>, now: number) =>
  value?.expiresAtMs != null && value.expiresAtMs <= now && at < value.expiresAtMs;

const hasCoupon = (lines: readonly { kind: string }[]) => lines.some((line) => line.kind === "coupon");
const sumOf = (lines: readonly { minor: number }[]) => lines.reduce((sum, line) => sum + line.minor, 0);
/** It works, or loses to another discount. */
const knowsCoupon = (outcome: CartDiscountOutcome | undefined) =>
  outcome != null && hasCoupon([...outcome.applied, ...outcome.struck]);

export function priceProducts(cart: CartOnScreen, answers: Answers): CartMoney {
  const { code, totalMinor, removed } = cart;
  const { discounts: buyerAnswer } = answers;
  const codeAnswer = answerInUse(cart.isSignedIn, answers);
  const known = { currency: cart.currency, total: totalMinor, totalComplete: cart.isComplete };
  const regular = {
    removed,
    productsMinor: cart.isComplete ? totalMinor : undefined,
    isDiscounted: false,
    delivery: null,
    isUnsure: false,
    isPriceKnown: true,
    isOnlyForBuyer: false,
  };

  // Without a code there is one total, and the discount lines wait for their amounts with "…" in their place.
  if (code == null && removed == null) {
    const discounts =
      buyerAnswer.askedFor == null
        ? null
        : cartDiscountsView(buyerAnswer.value, {
            ...known,
            pending: buyerAnswer.isOld === true || buyerAnswer.askedFor !== cart.signature,
          });
    return {
      ...regular,
      isWithCode: false,
      coupon: null,
      discounts,
      ...(discounts?.outcome != null
        ? { productsMinor: discounts.pending ? undefined : discounts.totalAfterDiscounts, isDiscounted: true }
        : {}),
      deliveryKey: "",
    };
  }

  const context = buyerAnswer.value;
  const hint: CartDiscountsView | null =
    context != null && !context.authenticated && context.customerDiscountsAvailable
      ? { totalAfterDiscounts: totalMinor, signInHint: true, pending: false }
      : null;
  const plain = (coupon: CartCouponView | null, isUnsure = true): CartMoney => ({
    ...regular,
    isWithCode: true,
    coupon,
    discounts: hint,
    deliveryKey: undefined,
    isUnsure,
    isPriceKnown: coupon == null,
  });
  const checking = () => plain(code == null ? null : { code, status: "checking" });
  const unchecked = () => plain(code == null ? null : { code, status: "unchecked" });

  const codeState = code == null ? "none" : stateOf(codeAnswer, cart.signature);
  // Nobody has a discount of their own before they sign in: that answer is only about the hint.
  const buyerState = cart.isSignedIn ? stateOf(buyerAnswer, cart.signature) : "none";
  if (codeState === "checking" || buyerState === "checking" || hasEnded(codeAnswer, cart.now)) return checking();
  if (codeState === "failed" || buyerState === "failed") return unchecked();

  const own = buyerState === "fresh" && context?.outcome != null ? context : undefined;
  // The price of a cart at other prices than the ones on screen is not the price of what the buyer sees.
  const answer = code == null ? undefined : (codeAnswer.value ?? undefined);
  const isOfOtherPrices =
    (own != null &&
      (own.itemsSubtotalMinor !== totalMinor || own.currency.toUpperCase() !== cart.currency.toUpperCase())) ||
    (codeState === "fresh" &&
      answer?.status === "applied" &&
      ((answer.itemsMinor != null && answer.itemsMinor !== totalMinor) ||
        (answer.itemsCurrency != null && answer.itemsCurrency !== cart.currency)));
  if (isOfOtherPrices || !cart.isComplete) return cart.isSettled ? unchecked() : checking();

  const view = own == null ? null : cartDiscountsView(own, { ...known, pending: false });
  const outcome = view?.outcome;
  const ofBuyer = own?.coupon;
  const isOnlyForBuyer =
    ofBuyer != null
      ? ofBuyer.needsVerifiedBuyer && answer?.status !== "refused"
      : answer?.status === "waiting" && (answer.reason === "email" || answer.reason === "club");
  const settled = (coupon: CartCouponView | null, discounts: CartDiscountsView | null, productsMinor: number): CartMoney => ({
    ...regular,
    isWithCode: true,
    coupon,
    discounts,
    productsMinor,
    isDiscounted: productsMinor < totalMinor,
    isOnlyForBuyer: code != null && isOnlyForBuyer,
    ...(isOnlyForBuyer && hasCoupon(discounts?.outcome?.applied ?? [])
      ? { wallets: { minor: totalMinor, withCodeMinor: productsMinor, isFrom: false, isWithCodeFrom: false } }
      : {}),
    // Another discount can bring another delivery price: it is asked again.
    deliveryKey: `${coupon?.status ?? "removed"}:${productsMinor}`,
  });
  const withOwn = (coupon: CartCouponView | null) =>
    view != null && outcome != null
      ? settled(coupon, view, view.totalAfterDiscounts)
      : settled(coupon, hint, totalMinor);

  if (code == null) return withOwn(null);
  if (ofBuyer != null && answer != null) {
    return withOwn(
      answer.status === "applied"
        ? { code, status: "listed" }
        : { code, ...answer },
    );
  }
  const isListed = knowsCoupon(outcome);
  // A cart the code cannot be asked about: the discounts of a signed-in buyer still know it.
  if (codeState === "none" || answer == null) return isListed ? withOwn({ code, status: "listed" }) : unchecked();
  if (answer.status === "applied") {
    if (outcome != null) {
      return isListed ? withOwn({ code, status: "listed" }) : unchecked();
    }
    return settled({ code, ...answer }, hint, Math.max(0, totalMinor - answer.discountMinor));
  }
  // The e-mail or the club it waits for can be the one of the signed-in buyer.
  if (isListed && answer.status === "waiting" && (answer.reason === "email" || answer.reason === "club")) {
    return withOwn({ code, status: "listed" });
  }
  // Two answers that do not agree promise nothing.
  if (outcome != null && hasCoupon(outcome.applied)) return plain({ code, ...answer });
  if (view != null && outcome != null && isListed) {
    const struck = outcome.struck.filter((line) => line.kind !== "coupon");
    return settled({ code, ...answer }, { ...view, outcome: { ...outcome, struck } }, view.totalAfterDiscounts);
  }
  return withOwn({ code, ...answer });
}

/** `isShown: false`: the shop has its own sentence about the delivery, so the footer says nothing of its price. */
export function addDelivery(
  money: CartMoney,
  cart: CartOnScreen,
  answer: CartAnswer<CartDeliveryAnswer>,
  { isShown = true }: { isShown?: boolean } = {},
): CartMoney {
  const { delivery = null, price } = answer.value ?? {};
  // Without a code no total has the delivery in it: the last price stays until the new one is there.
  if (!money.isWithCode) return { ...money, delivery: answer.askedFor == null ? null : delivery };
  if (money.deliveryKey == null) return money;
  const state = stateOf(answer, cart.signature);
  if (state === "checking") {
    return {
      ...money,
      coupon: money.coupon == null ? null : { code: money.coupon.code, status: "checking" },
      discounts: money.discounts?.signInHint ? money.discounts : null,
      productsMinor: cart.isComplete ? cart.totalMinor : undefined,
      isDiscounted: false,
      isUnsure: true,
      isOnlyForBuyer: false,
    };
  }
  const known = state === "fresh" && delivery?.currency === cart.currency ? delivery : null;
  const { coupon, productsMinor } = money;
  // The server adds up what depends on the code: which discount wins with the delivery in the price, what the delivery
  // costs then, and what the buyer would pay without the code. A code that waits can work once the delivery is paid for.
  const off = sumOf(price?.outcome.applied ?? []);
  const afterDiscounts = cart.totalMinor - off;
  const isOfThisCart = price != null && price.totalMinor === afterDiscounts + price.deliveryMinor;
  const certain = state === "fresh" && isOfThisCart ? price : undefined;
  const hasCode = knowsCoupon(certain?.outcome);
  if (coupon == null || coupon.status === "refused" || certain == null || !hasCode) {
    const isTaken = coupon?.status === "applied" || coupon?.status === "listed";
    const canStillApply =
      coupon?.status === "waiting" && (coupon.reason === "delivery" || (coupon.reason === "minimum" && coupon.deliveryCounts));
    // Nobody was asked: there is nothing to send. No price in the answer: the server does not know it, or is an older one
    // that names the delivery alone: only a code that does nothing in any case leaves the usual price then, and not for goods
    // the server names no delivery for. A price that does not agree with what was said about the code promises nothing.
    const isPriceKnown =
      coupon == null ||
      state === "none" ||
      (!isTaken && (price == null ? !canStillApply && (state === "failed" || known != null) : certain != null && !hasCode));
    return {
      ...money,
      delivery: known,
      isPriceKnown,
      ...(isPriceKnown && known != null && productsMinor != null && isShown
        ? { whole: { minor: certain?.totalMinor ?? productsMinor + known.amount, isFrom: (certain ?? { isFrom: known.from }).isFrom } }
        : {}),
      confirmsEmail: isPriceKnown ? certain?.confirmsEmail : undefined,
    };
  }
  const { code } = coupon;
  const { applied, struck, customerWon } = certain.outcome;
  const paid = (lines: typeof applied) => lines.filter((line) => line.minor > 0);
  const isGuest = coupon.status === "applied" || !cart.isSignedIn;
  const { isFrom, withoutCode } = certain;
  const isExact = !isFrom && !withoutCode.isFrom;
  const extraMinor = certain.totalMinor - withoutCode.totalMinor;
  const coversDelivery = certain.deliveryDiscountMinor > 0;
  return {
    ...money,
    delivery: known,
    confirmsEmail: certain.confirmsEmail,
    ...(isGuest
      ? { coupon: { code, status: "applied", discountMinor: off } }
      : {
          coupon: { code, status: "listed" },
          discounts: {
            totalAfterDiscounts: afterDiscounts,
            signInHint: false,
            pending: false,
            outcome: { applied: paid(applied), struck: paid(struck), customerWon },
          },
        }),
    // One line has what comes off the products and the delivery, so it stands next to the full price of both.
    productsMinor: coversDelivery ? cart.totalMinor : afterDiscounts,
    isDiscounted: off > 0,
    coversDelivery,
    ...(known != null && isShown ? { whole: { minor: certain.totalMinor, isFrom } } : {}),
    ...((isExact ? extraMinor > 0 : certain.canCostMore)
      ? { dearer: { extraMinor: isExact ? extraMinor : undefined, withoutMinor: withoutCode.totalMinor, isFrom: withoutCode.isFrom } }
      : {}),
    wallets: {
      // They do not know the buyer: the products at their own prices.
      minor: cart.totalMinor + withoutCode.deliveryMinor,
      withCodeMinor: certain.totalMinor,
      isFrom: withoutCode.isFrom,
      isWithCodeFrom: isFrom,
    },
  };
}

/**
 * The express buttons charge a price of their own, and the server that counts it knows the cart and its code, not the
 * buyer. They are `open` only when the footer names that price or says how it differs. `inert`: something it depends on
 * is being asked again. `held`: it is not known, or they would charge more than the footer says.
 */
export function expressButtons(
  cart: CartOnScreen,
  money: CartMoney,
  buyer: CartAnswer<CartDiscountContext>,
): "open" | "inert" | "held" {
  if (cart.isSignedIn && (buyer.value == null || hasOwnDiscount(buyer.value))) return "held";
  if (money.coupon?.status === "checking" || (cart.isSignedIn && stateOf(buyer, cart.signature) !== "fresh")) return "inert";
  return money.isPriceKnown ? "open" : "held";
}

const WAITING_TEXTS = { email: "couponEmail", club: "couponClub", delivery: "couponDelivery" } as const;
const REFUSED_TEXTS = {
  products: "couponProducts",
  sale: "couponSale",
  subscription: "couponSubscription",
  tooLow: "couponTooLow",
  ownPrice: "couponOwnPrice",
  notMember: "couponNotMember",
} as const;

/** A sentence with its amounts apart, so that they can stand out. */
export type MoneySentence = (string | { amount: string })[];

export const fillAmounts = (template: string, amounts: Record<string, string>): MoneySentence =>
  template.split(/(\{\w+\})/).map((part) => {
    const amount = amounts[part.slice(1, -1)];
    return part.startsWith("{") && amount != null ? { amount } : part;
  });

/** "od 10 zł" for a price that can be higher. */
const priceText = (text: (key: CheckoutTextKey) => string, amount: string, isFrom: boolean) =>
  isFrom ? text("deliveryPriceFrom").replace("{price}", () => amount) : amount;

const asText = (sentence: MoneySentence) =>
  sentence.map((part) => (typeof part === "string" ? part : part.amount)).join("");

/** What the express buttons charge next to what the buyer pays with the code at checkout. `names`: of the ones that show. */
export function walletsSentence(
  { wallets }: CartMoney,
  { code, names, locale, text, format }: {
    code: string;
    names: readonly string[];
    locale: string;
    text: (key: CheckoutTextKey) => string;
    format: (minor: number) => string;
  },
): MoneySentence {
  if (wallets == null) return [text("couponNotInWallets").replace("{code}", () => code.toUpperCase())];
  const price = (minor: number, isFrom: boolean) => priceText(text, format(minor), isFrom);
  const list =
    names.length === 0
      ? text("walletsUnnamed")
      : new Intl.ListFormat(pickLocaleLanguage(locale), { type: "conjunction" }).format(names);
  return fillAmounts(text("couponWalletPrices").replace("{wallets}", () => list), {
    price: price(wallets.minor, wallets.isFrom),
    withCode: price(wallets.withCodeMinor, wallets.isWithCodeFrom),
  });
}

/**
 * The sentence of the code. `shown` is on screen and read out; `spoken` is only read out: the lines above and below say
 * it to the eye. One sentence for one state of the price, so a screen reader hears each change once. `parts`: `shown` when it
 * is about money, to stand out.
 */
export function cartMoneySentence(
  money: CartMoney,
  { currency, locale, text, format, lines }: {
    currency: string;
    locale: string;
    text: (key: CheckoutTextKey) => string;
    format: (minor: number, currency: string) => string;
    /** The lines of the cart, for the names of the ones that stop the code. */
    lines: readonly { productID: string; name: string }[];
  },
): { shown: string; spoken: string; parts?: MoneySentence } {
  const { coupon, delivery, productsMinor, whole } = money;
  const code = coupon?.code ?? money.removed;
  if (code == null) return { shown: "", spoken: "" };
  const say = (key: CheckoutTextKey, amount = "") =>
    text(key).replace("{code}", () => code.toUpperCase()).replace("{amount}", () => amount);
  const join = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join(" ");

  if (coupon?.status === "checking") return { shown: say("couponChecking"), spoken: "" };
  if (coupon?.status === "unchecked") return { shown: say("couponUnchecked"), spoken: "" };

  // What the buyer saves without the code, or with it: which discount won, by how much.
  const outcome = money.discounts?.outcome;
  const saved =
    outcome != null && money.isDiscounted && money.discounts != null &&
    text("discountsSaved")
      .replace("{discounts}", () => outcome.applied.map((line) => discountLabel(line, { text, locale })).join(", "))
      .replace("{amount}", () => format(sumOf(outcome.applied), currency));
  const price = saved || (!money.isUnsure && say("couponRegularPrice"));
  const toPay =
    whole != null
      ? `${text(whole.isFrom ? "totalWithDeliveryFrom" : "totalWithDelivery")} ${format(whole.minor, currency)}`
      : productsMinor != null && !money.isUnsure
        ? `${text(productsLabel(money))} ${format(productsMinor, currency)}`
        : "";

  if (coupon == null) return { shown: join(say("couponRemoved"), price), spoken: toPay };
  if (money.dearer != null) {
    // Nothing is saved: both totals, on screen and read out.
    const { extraMinor, withoutMinor, isFrom } = money.dearer;
    const parts = fillAmounts(text(extraMinor == null ? "couponCanBeDearer" : "couponDearer"), {
      amount: format(extraMinor ?? 0, currency),
      total: priceText(text, format(withoutMinor, currency), isFrom),
    });
    return { shown: asText(parts), spoken: toPay, parts };
  }
  if (coupon.status === "applied") {
    return { shown: "", spoken: join(say("couponApplied", format(coupon.discountMinor, currency)), toPay) };
  }
  if (coupon.status === "listed") {
    const hasLost = outcome != null && !hasCoupon(outcome.applied);
    return { shown: "", spoken: join(saved, hasLost && say("couponLost"), toPay) };
  }
  if (coupon.status === "refused") {
    const { reason, fromQuantity, fromPriceMinor, productIds } = coupon;
    const from =
      fromQuantity != null
        ? say("couponFromQuantity", String(fromQuantity))
        : fromPriceMinor != null && say("couponFromPrice", format(fromPriceMinor, currency));
    if (from) return { shown: join(text("couponTooLittle"), from), spoken: toPay };
    const general = say(reason == null ? "couponRefused" : REFUSED_TEXTS[reason]);
    const stopping = lines.filter((line) => productIds?.includes(line.productID)).map((line) => line.name);
    if (stopping.length === 0) return { shown: join(general, price), spoken: toPay };
    const isOne = stopping.length === 1;
    const names = text(isOne ? "couponOneName" : stopping.length === 2 ? "couponTwoNames" : "couponMoreNames")
      .replace("{first}", () => stopping[0])
      .replace("{second}", () => stopping[1])
      .replace("{count}", String(stopping.length - 2));
    const withNames = (key: CheckoutTextKey) => say(key).replace("{names}", () => names);
    return {
      shown:
        reason === "products"
          ? join(withNames(isOne ? "couponProductNamed" : "couponProductsNamed"), saved)
          : join(general, withNames("couponRemoveNamed"), saved),
      spoken: toPay,
    };
  }
  if (coupon.status !== "waiting") return { shown: "", spoken: "" };
  if (coupon.reason !== "minimum") return { shown: join(say(WAITING_TEXTS[coupon.reason]), saved), spoken: toPay };

  // The delivery counts to the minimum as well: with its price when that is known, else in words.
  const deliveryMinor =
    coupon.deliveryCounts && delivery != null && !delivery.from && delivery.currency === coupon.currency
      ? delivery.free
        ? 0
        : delivery.amount
      : undefined;
  const missing = coupon.missingMinor - (deliveryMinor ?? 0);
  const lacks =
    coupon.missingMinor > 0 &&
    (missing <= 0
      ? say("couponEnoughWithDelivery")
      : say(deliveryMinor != null ? "couponMissingWithDelivery" : "couponMissing", format(missing, coupon.currency)));
  return {
    shown: join(
      say("couponMinimum", format(coupon.minimumMinor, coupon.currency)),
      lacks,
      coupon.deliveryCounts && deliveryMinor == null && say("couponDeliveryCounts"),
      saved,
    ),
    spoken: toPay,
  };
}
