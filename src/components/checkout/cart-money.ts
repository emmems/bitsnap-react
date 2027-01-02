import { linkSpelling } from "./link-coupon";
import type { CartCoupon } from "./cart-coupon";
import { ofThisCart, type CartDelivery, type CartDeliveryAnswer, type CartDeliveryWay } from "./cart-delivery";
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
 * Three answers of the server make the total: the code, the discounts of a signed-in buyer and the delivery. Each carries
 * the cart it was asked about, and only fresh answers about the cart on screen make an amount. Else the footer has the
 * products at their own prices and one sentence.
 *
 * The delivery depends on the code: `priceProducts` says which one to ask for (`deliveryKey`), `addDelivery` puts it in.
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
  /** Why there is no delivery to tell: nobody delivers it, or that could not be checked. */
  unavailable?: "nobody" | "failed";
  /** The products with the delivery: what the buyer pays. */
  whole?: { minor: number; isFrom: boolean };
  /** Nothing but the payment knows whether the price is the regular one. */
  isUnsure: boolean;
  /** Somebody knows what the code does to the whole price before the payment. */
  isPriceKnown: boolean;
  /** The code works for this buyer alone, whom the express buttons do not know. */
  isOnlyForBuyer: boolean;
  /** The buyer confirms their e-mail at checkout to keep the price; `undefined`: the price with the delivery does not say. */
  confirmsEmail?: boolean;
  /** What the buyer pays without the code, the delivery included. */
  withoutCode?: { minor: number; isFrom: boolean };
  /** What to add until the code works, whichever way is chosen; `null`: that does not help. `undefined`: nobody knows. */
  missingMinor?: number | null;
  /** With so much added the buyer can pay more with the code than without it: by `extraMinor` with every way, when known. */
  dearerThen?: { extraMinor?: number };
  /** With a code for this buyer alone: what the express buttons charge, and what the buyer pays at checkout. */
  wallets?: { minor: number; withCodeMinor: number; isFrom: boolean; isWithCodeFrom: boolean };
  /** Some part of the price is being asked: an answer is on its way. */
  isAsking?: boolean;
  /** The amounts that are not known until then: the footer keeps their places (`keepPlaces`). */
  waits?: AmountsThatWait;
};

/** Each amount is only how wide its place is, never a price to show. */
export type AmountsThatWait = {
  products: boolean;
  /** The line of the code. */
  couponMinor?: number;
  whole?: { minor: number; isFrom: boolean };
  /** `all`: the price of the delivery; `missing`: only what is missing to the free one. */
  delivery?: "all" | "missing";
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

  // Without a code there is one total, and the discount lines keep the places of their amounts.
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
  const checking = () => ({ ...plain(code == null ? null : { code, status: "checking" }), isAsking: true });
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
  const isAsked = answer.askedFor != null;
  const unavailable = !isAsked ? undefined : answer.value === null ? "failed" : answer.value?.unavailable;
  // Without a code no total has the delivery in it: the last price stays until the new one is there.
  if (!money.isWithCode) {
    const isOld = isAsked && delivery != null && (answer.isOld === true || answer.askedFor !== cart.signature);
    return {
      ...money,
      delivery: isAsked ? delivery : null,
      unavailable,
      ...(isOld ? { waits: { products: false, delivery: "missing" } } : {}),
    };
  }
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
      isAsking: true,
    };
  }
  const { coupon, productsMinor } = money;
  // The server adds up what depends on the code: which discount wins with the delivery in the price, what the delivery
  // costs then, and what the buyer would pay without the code. A code that waits can work once the delivery is paid for.
  const off = sumOf(price?.outcome.applied ?? []);
  const afterDiscounts = cart.totalMinor - off;
  const isOfThisCart = price != null && price.totalMinor === afterDiscounts + price.deliveryMinor;
  const certain = state === "fresh" && isOfThisCart ? price : undefined;
  const known = state === "fresh" && delivery?.currency === cart.currency ? ofThisCart(delivery) : null;
  const inTotal = certain ? { amount: certain.deliveryMinor, from: certain.isFrom } : (known?.inTotal ?? known);
  const told = {
    delivery: known,
    unavailable,
    withoutCode: certain && { minor: certain.withoutCode.totalMinor, isFrom: certain.withoutCode.isFrom },
    missingMinor: certain && (certain.missingMinor ?? null),
    dearerThen: certain?.dearerThen,
  };
  const hasCode = knowsCoupon(certain?.outcome);
  if (coupon == null || coupon.status === "refused" || certain == null || !hasCode) {
    const isTaken = coupon?.status === "applied" || coupon?.status === "listed";
    const canStillApply =
      coupon?.status === "waiting" && (coupon.reason === "delivery" || (coupon.reason === "minimum" && coupon.deliveryCounts));
    // Nobody was asked: there is nothing to send. No price in the answer (not known, or an older server): only a code that
    // does nothing leaves the usual price, and not for goods without a delivery. Answers that disagree promise nothing.
    const isPriceKnown =
      coupon == null ||
      state === "none" ||
      (!isTaken && (price == null ? !canStillApply && (state === "failed" || known != null) : certain != null && !hasCode));
    return {
      ...money,
      ...told,
      isPriceKnown,
      ...(isPriceKnown && known != null && productsMinor != null && isShown
        ? { whole: { minor: certain?.totalMinor ?? productsMinor + inTotal!.amount, isFrom: inTotal!.from } }
        : {}),
      confirmsEmail: isPriceKnown ? certain?.confirmsEmail : undefined,
    };
  }
  const { code } = coupon;
  const { applied, struck, customerWon } = certain.outcome;
  const paid = (lines: typeof applied) => lines.filter((line) => line.minor > 0);
  const isGuest = coupon.status === "applied" || !cart.isSignedIn;
  const { isFrom, withoutCode } = certain;
  const coversDelivery = certain.deliveryDiscountMinor > 0;
  return {
    ...money,
    ...told,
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
 * While the price is asked, the footer stays as it was with the last answer and only its amounts wait, so nothing jumps
 * when they come. `last`: the last price of this opening that was not being asked. `isWholeExpected`: without one, the
 * answer will have a total with the delivery.
 */
export function keepPlaces(
  money: CartMoney,
  cart: Pick<CartOnScreen, "isSignedIn" | "totalMinor">,
  last: CartMoney | undefined,
  isWholeExpected: boolean,
): CartMoney {
  if (money.isAsking !== true) return money;
  const before = last?.isWithCode === true && last.unavailable == null ? last : undefined;
  const whole = before == null ? (isWholeExpected ? { minor: cart.totalMinor, isFrom: false } : undefined) : before.whole;
  const places: CartMoney = {
    ...money,
    delivery: before?.delivery ?? null,
    waits: {
      // Without a code, a guest pays the prices of the lines.
      products: money.coupon != null || cart.isSignedIn,
      whole,
      delivery: "all",
    },
  };
  if (before?.coupon == null || before.coupon.code !== money.coupon?.code) return places;
  const { coupon, discounts, isDiscounted, coversDelivery, confirmsEmail } = before;
  return {
    ...places,
    isDiscounted,
    coversDelivery,
    confirmsEmail,
    discounts: discounts?.outcome != null ? { ...discounts, pending: true } : money.discounts,
    waits: { ...places.waits!, couponMinor: coupon.status === "applied" ? coupon.discountMinor : undefined },
  };
}

/**
 * The express buttons charge a price that knows the cart and its code, not the buyer. `open`: the footer names it or says
 * how it differs. `inert`: something is being asked again. `held`: not known, or more than the footer says.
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
  if (wallets == null) return [text("couponNotInWallets").replace("{code}", () => linkSpelling(code))];
  const price = (minor: number, isFrom: boolean) => priceText(text, format(minor), isFrom);
  const list = new Intl.ListFormat(pickLocaleLanguage(locale), { type: "conjunction" }).format(names);
  return fillAmounts(text("couponWalletPrices").replace("{wallets}", () => list), {
    price: price(wallets.minor, wallets.isFrom),
    withCode: price(wallets.withCodeMinor, wallets.isWithCodeFrom),
  });
}

/** The names a buyer reads, in quotes: all of up to two, and of more the first two with a count. */
const namesText = (text: (key: CheckoutTextKey) => string, names: readonly string[]) =>
  text(names.length === 1 ? "couponOneName" : names.length === 2 ? "couponTwoNames" : "couponMoreNames")
    .replace("{first}", () => names[0]!)
    .replace("{second}", () => names[1]!)
    .replace("{count}", String(names.length - 2));

/**
 * The code and the ways to deliver, when they do not go together in the same way: with some of them it does nothing, or
 * the buyer pays more with it than without it (it takes the free delivery away).
 */
function waysSentence(
  { delivery, withoutCode }: CartMoney,
  { say, text, format }: {
    say: (key: CheckoutTextKey) => string;
    text: (key: CheckoutTextKey) => string;
    format: (minor: number) => string;
  },
): MoneySentence | undefined {
  const ways = delivery?.ways ?? [];
  const working = ways.filter((way) => way.code != null);
  if (working.length === 0) return undefined;
  const idle = ways.filter((way) => way.code == null);
  // With its price when the note does not say it, and to tell two of one name apart, as on the order page.
  const isPriceSaid = ({ amount }: CartDeliveryWay) => amount === delivery?.amount || amount === delivery?.pickupMinor;
  const isAlike = (one: CartDeliveryWay, other: CartDeliveryWay) => one.name === other.name && one.amount === other.amount;
  const names = (some: readonly CartDeliveryWay[]) =>
    // One that looks the same is not among them: a name would send the buyer to the wrong one.
    some.some((way) => ways.some((other) => !some.includes(other) && isAlike(way, other)))
      ? text("couponSomeDeliveries")
      : namesText(
          text,
          some
            .filter((way, index) => !some.slice(0, index).some((other) => isAlike(way, other)))
            .map((way) =>
              isPriceSaid(way) && !ways.some((other) => other !== way && other.name === way.name) ? way.name : `${way.name}, ${format(way.amount)}`,
            ),
        );
  const isOnlyWith = idle.length > 0 && working.length <= idle.length;
  const only = idle.length > 0 && say(isOnlyWith ? "couponOnlyWith" : "couponNotWith").replace("{names}", () => names(isOnlyWith ? working : idle));

  const dearer = working.filter((way) => way.code!.extraMinor > 0);
  const extraMinor = dearer[0]?.code!.extraMinor;
  const isSame = dearer.every((way) => way.code!.extraMinor === extraMinor);
  const more = (): MoneySentence => {
    if (extraMinor == null) return [];
    const amounts = {
      amount: format(extraMinor),
      total: withoutCode == null ? "" : priceText(text, format(withoutCode.minor), withoutCode.isFrom),
    };
    if (dearer.length === ways.length) return fillAmounts(text(isSame ? "couponDearer" : "couponCanBeDearer"), amounts);
    if (isOnlyWith && isSame && dearer.length === working.length) return fillAmounts(text("couponDearerThen"), amounts);
    return fillAmounts(text(isSame ? "couponDearerWith" : "couponDearerWithSome").replace("{names}", () => names(dearer)), amounts);
  };
  const sentence = [...(only ? [only] : []), ...(only && extraMinor != null ? [" "] : []), ...more()];
  return sentence.length > 0 ? sentence : undefined;
}

/**
 * The sentence of the code, one for one state of the price. `shown` is on screen and read out; `spoken` is only read out:
 * the lines around say it to the eye. `parts`: `shown` when it is about money, to stand out.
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
  const { coupon, productsMinor, whole } = money;
  const code = coupon?.code ?? money.removed;
  if (code == null) return { shown: "", spoken: "" };
  const say = (key: CheckoutTextKey, amount = "") =>
    text(key).replace("{code}", () => linkSpelling(code)).replace("{amount}", () => amount);
  const join = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join(" ");

  if (coupon?.status === "checking") {
    // The line of the code is on screen and its amount waits there.
    const hasLine = money.waits?.couponMinor != null || knowsCoupon(money.discounts?.outcome);
    return hasLine ? { shown: "", spoken: say("couponChecking") } : { shown: say("couponChecking"), spoken: "" };
  }
  if (coupon?.status === "unchecked") return { shown: say("couponUnchecked"), spoken: "" };

  // What the buyer saves without the code, or with it: which discount won, by how much.
  const outcome = money.discounts?.outcome;
  const saved =
    outcome != null && money.isDiscounted && money.discounts != null &&
    text("discountsSaved")
      .replace("{discounts}", () => outcome.applied.map((line) => discountLabel(line, { text, locale })).join(", "))
      .replace("{amount}", () => format(sumOf(outcome.applied), currency));
  // Goods nobody delivers have no price, and nothing the buyer adds makes them come.
  const isNobody = money.unavailable === "nobody";
  const price = saved || (!money.isUnsure && !isNobody && say("couponRegularPrice"));
  const toPay =
    whole != null
      ? `${text(whole.isFrom ? "totalWithDeliveryFrom" : "totalWithDelivery")} ${format(whole.minor, currency)}`
      : productsMinor != null && !money.isUnsure
        ? `${text(productsLabel(money))} ${format(productsMinor, currency)}`
        : "";

  if (coupon == null) return { shown: join(say("couponRemoved"), price), spoken: toPay };
  // It is on screen: the lines around say what the code does with the way the checkout starts with.
  const parts = waysSentence(money, { say, text, format: (minor) => format(minor, currency) });
  if (parts != null) return { shown: asText(parts), spoken: toPay, parts };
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
    const names = namesText(text, stopping);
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
  if (coupon.reason !== "minimum") {
    const { reason } = coupon;
    // Every way to deliver was tried, and it works with none of them.
    const isUseless = reason === "delivery" && money.missingMinor !== undefined;
    return {
      shown: join(reason === "delivery" && text("couponTooLittle"), say(isUseless || (reason === "delivery" && isNobody) ? "couponRefused" : WAITING_TEXTS[reason]), saved),
      spoken: toPay,
    };
  }

  // The delivery counts to the minimum as well: with its price when the server knows it for every way, else in words.
  // Next to another discount the code can lose also when the minimum is there: then only the server's word counts.
  const { missingMinor = money.isDiscounted ? undefined : coupon.missingMinor } = money;
  if (isNobody) return { shown: join(say("couponMinimum", format(coupon.minimumMinor, coupon.currency)), saved), spoken: toPay };
  const isWithDelivery = missingMinor != null && missingMinor < coupon.missingMinor;
  const costsNothing = money.delivery?.ways?.every((way) => way.amount === 0) === true;
  return {
    shown: join(
      say("couponMinimum", format(coupon.minimumMinor, coupon.currency)),
      missingMinor != null &&
        missingMinor > 0 &&
        say(isWithDelivery ? "couponMissingWithDelivery" : "couponMissing", format(missingMinor, coupon.currency)),
      coupon.deliveryCounts && missingMinor != null && !isWithDelivery && !costsNothing && say("couponDeliveryCounts"),
      money.dearerThen != null &&
        (money.dearerThen.extraMinor != null
          ? say("couponDearerThen", format(money.dearerThen.extraMinor, currency))
          : text("couponCanBeDearerThen")),
      saved,
    ),
    spoken: toPay,
  };
}
