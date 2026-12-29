import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { BuyerCoupon, CartCoupon } from "./cart-coupon";
import type { CartDelivery, CartDeliveryAnswer, CartPrice } from "./cart-delivery";
import type { CartDiscountContext, CartDiscountLine } from "./cart-discounts";
import {
  addDelivery,
  answerInUse,
  cartMoneySentence,
  expressButtons,
  priceProducts,
  productsLabel,
  walletsSentence,
  type CartAnswer,
  type CartOnScreen,
} from "./cart-money";
import { formatCurrency } from "./lib/round.number";
import { getCheckoutText, type CheckoutTextKey } from "./texts";

/*
 * What the footer may say about a cart with a coupon code, for each state of the three answers it is made of. A cart of
 * 50,00 zł: the code LATO takes 5,00 off, the signed-in buyer has 8,00 of their own, the delivery costs 15,00.
 */

const NOW = 1_800_000_000_000;
const CART: CartOnScreen = {
  signature: "this-cart",
  code: "lato",
  removed: undefined,
  totalMinor: 5000,
  isComplete: true,
  isSettled: true,
  currency: "PLN",
  isSignedIn: false,
  now: NOW,
};

const works: CartCoupon = { status: "applied", discountMinor: 500, itemsMinor: 5000, itemsCurrency: "PLN" };
const context = (applied: CartDiscountLine[], struck: CartDiscountLine[] = []): CartDiscountContext => ({
  currency: "PLN",
  itemsSubtotalMinor: 5000,
  authenticated: true,
  customerDiscountsAvailable: true,
  outcome: { applied, struck, customerWon: applied.some((line) => line.kind === "customer") },
  productsAfterDiscountsMinor: 5000 - applied.reduce((sum, line) => sum + line.minor, 0),
});
/** The answer about a signed-in buyer, with what the server says about the code for them. */
const about = (coupon: CartCoupon, discounts: CartDiscountContext, rest: Partial<BuyerCoupon> = {}): CartDiscountContext => ({
  ...discounts,
  coupon: { coupon, needsVerifiedBuyer: false, ...rest },
});
const own = { kind: "customer", minor: 800, bp: 1600 } as const;
const code = { kind: "coupon", minor: 500, code: "lato" } as const;
const club = { kind: "club", minor: 250, name: "VIP" } as const;
/** What the server adds up for a code it takes: 50,00 zł of products, the delivery, and the discounts that apply then. */
const priceOf = (applied: CartDiscountLine[], struck: CartDiscountLine[] = [], rest: Partial<CartPrice> = {}): CartPrice => ({
  totalMinor: 6500 - applied.reduce((sum, line) => sum + line.minor, 0),
  deliveryMinor: 1500,
  isFrom: false,
  deliveryDiscountMinor: 0,
  withoutCode: { totalMinor: 6500, deliveryMinor: 1500, isFrom: false },
  canCostMore: false,
  outcome: { applied, struck, customerWon: applied.some((line) => line.kind === "customer") },
  confirmsEmail: false,
  ...rest,
});
const courier: CartDelivery = { amount: 1500, currency: "PLN", from: false, free: false, pickupOnly: false };

const fresh = <T>(value: T | null, rest: Partial<CartAnswer<T>> = {}): CartAnswer<T> => ({
  askedFor: "this-cart",
  value,
  isAsking: false,
  at: NOW - 1000,
  ...rest,
});
/** Every state of one answer that is, or was, `value`. */
const STATES = {
  fresh: <T>(value: T) => fresh(value),
  "stale: about the cart before": <T>(value: T) => fresh(value, { askedFor: "cart-before" }),
  "stale: a placeholder": <T>(value: T) => fresh(value, { isOld: true }),
  "checking for the first time": <T>(_: T) => fresh<T>(null, { value: undefined, isAsking: true }),
  "checking again": <T>(value: T) => fresh(value, { isAsking: true }),
  failed: <T>(_: T) => fresh<T>(null),
};
const NAMES = Object.keys(STATES) as (keyof typeof STATES)[];

const text = (key: CheckoutTextKey) => getCheckoutText(key, "pl-PL");
const plain = (value: string) => value.replace(/\u00a0/g, " ");

type Answers = {
  coupon?: CartAnswer<CartCoupon>;
  discounts?: CartAnswer<CartDiscountContext>;
  delivery?: CartAnswer<CartDeliveryAnswer>;
};
const none = { askedFor: undefined, value: undefined, isAsking: false };

function moneyOf(cart: Partial<CartOnScreen>, answers: Answers) {
  const onScreen = { ...CART, ...cart };
  const products = priceProducts(onScreen, { coupon: answers.coupon ?? none, discounts: answers.discounts ?? none });
  return addDelivery(products, onScreen, answers.delivery ?? none);
}

function footer(cart: Partial<CartOnScreen>, answers: Answers) {
  const onScreen = { ...CART, ...cart };
  const money = moneyOf(cart, answers);
  const { shown, spoken } = cartMoneySentence(money, {
    currency: "PLN",
    locale: "pl-PL",
    text,
    format: (minor, currency) => formatCurrency(minor, currency, "pl-PL"),
    lines: ["Kubek", "Świeca sojowa", "Obrus $&", "Taca"].map((name, i) => ({ productID: `p${i}`, name })),
  });
  return {
    status: money.coupon?.status ?? "removed",
    label: productsLabel(money) === "productsAfterDiscount" ? "after the discount" : "products",
    products: money.productsMinor,
    whole: money.whole?.minor,
    lines: money.discounts?.outcome?.applied.map((line) => line.kind) ?? [],
    shown: plain(shown),
    spoken: plain(spoken),
    asksDelivery: money.deliveryKey,
    isOnlyForBuyer: money.isOnlyForBuyer,
    express: expressButtons(onScreen, money, answers.discounts ?? none),
  };
}

const CHECKING = "Sprawdzamy kod LATO…";
const UNCHECKED = "Nie udało się teraz sprawdzić kodu LATO. Sprawdzimy go przy płatności.";
/** Nothing is promised: the products at their own prices, no discount line, no total with the delivery. */
const nothingPromised = { isOnlyForBuyer: false, label: "products", products: 5000, whole: undefined, lines: [], spoken: "" };

/** What the code does in a row of the table, and what the footer says when every answer is fresh. */
const SCENARIOS: {
  name: string;
  cart: Partial<CartOnScreen>;
  coupon?: CartCoupon;
  discounts?: CartDiscountContext;
  /** With the delivery, when the server takes the code. */
  price?: CartPrice;
  expected: Partial<ReturnType<typeof footer>>;
  /** What stays on screen while a part is out, when it is not the sentence of the code. */
  waiting?: string;
}[] = [
  {
    name: "applied",
    cart: {},
    coupon: works,
    price: priceOf([code]),
    expected: {
      status: "applied",
      label: "after the discount",
      products: 4500,
      whole: 6000,
      shown: "",
      spoken: "Kod LATO obniża cenę o 5,00 zł. Razem z dostawą: 60,00 zł",
    },
  },
  {
    name: "applied, brought back after it was taken off",
    cart: { removed: undefined, isSignedIn: true },
    coupon: works,
    discounts: { ...context([]), outcome: undefined },
    price: priceOf([code]),
    expected: { status: "applied", products: 4500, whole: 6000 },
  },
  {
    name: "ended",
    cart: {},
    coupon: { status: "refused" },
    expected: {
      status: "refused",
      label: "products",
      products: 5000,
      whole: 6500,
      shown: "Nie możemy teraz użyć kodu LATO. Kupisz w zwykłej cenie.",
      spoken: "Razem z dostawą: 65,00 zł",
    },
  },
  {
    name: "ended, and the buyer has a discount of their own",
    cart: { isSignedIn: true },
    coupon: { status: "refused" },
    discounts: context([own]),
    expected: {
      status: "refused",
      products: 4200,
      whole: 5700,
      lines: ["customer"],
      shown: "Nie możemy teraz użyć kodu LATO. Rabat dla Ciebie −16%: oszczędzasz 8,00 zł.",
    },
  },
  {
    name: "taken off",
    cart: { code: undefined, removed: "lato" },
    expected: {
      status: "removed",
      products: 5000,
      whole: 6500,
      shown: "Kod LATO usunięty. Kupisz w zwykłej cenie.",
      spoken: "Razem z dostawą: 65,00 zł",
    },
    waiting: "Kod LATO usunięty.",
  },
  {
    name: "taken off, and the buyer has a discount of their own",
    cart: { code: undefined, removed: "lato", isSignedIn: true },
    discounts: context([own]),
    expected: {
      status: "removed",
      products: 4200,
      whole: 5700,
      lines: ["customer"],
      shown: "Kod LATO usunięty. Rabat dla Ciebie −16%: oszczędzasz 8,00 zł.",
    },
    waiting: "Kod LATO usunięty.",
  },
  {
    name: "loses to the buyer's own discount",
    cart: { isSignedIn: true },
    coupon: works,
    discounts: context([own], [code]),
    price: priceOf([own], [code]),
    expected: {
      status: "listed",
      products: 4200,
      whole: 5700,
      lines: ["customer"],
      shown: "",
      spoken:
        "Rabat dla Ciebie −16%: oszczędzasz 8,00 zł. Kod LATO nie łączy się z tym rabatem. Razem z dostawą: 57,00 zł",
    },
  },
  {
    name: "wins together with the club",
    cart: { isSignedIn: true },
    coupon: works,
    discounts: context([club, code], [own]),
    price: priceOf([club, code], [own]),
    expected: {
      status: "listed",
      products: 4250,
      whole: 5750,
      lines: ["club", "coupon"],
      spoken: "Rabat klubowy · VIP, Kod LATO: oszczędzasz 7,50 zł. Razem z dostawą: 57,50 zł",
    },
  },
  {
    name: "waits for the club the buyer is in",
    cart: { isSignedIn: true },
    coupon: { status: "waiting", reason: "club" },
    discounts: context([code]),
    price: priceOf([code]),
    expected: { status: "listed", products: 4500, whole: 6000, isOnlyForBuyer: true },
  },
  {
    name: "one answer about a signed-in buyer: it works for them alone",
    cart: { isSignedIn: true },
    discounts: about(works, context([code]), { needsVerifiedBuyer: true }),
    price: priceOf([code]),
    expected: { status: "listed", products: 4500, whole: 6000, isOnlyForBuyer: true },
  },
  {
    name: "one answer about a signed-in buyer: the club and the code, without a discount of their own",
    cart: { isSignedIn: true },
    discounts: about(works, context([club, code])),
    price: priceOf([club, code]),
    expected: { status: "listed", products: 4250, whole: 5750, lines: ["club", "coupon"], isOnlyForBuyer: false },
  },
  {
    name: "one answer about a signed-in buyer: it lowers the delivery and wins",
    cart: { isSignedIn: true },
    discounts: about(works, context([code])),
    price: priceOf([{ ...code, minor: 650 }], [], { deliveryDiscountMinor: 150 }),
    // 6,50 has a part of the delivery in it, so it stands next to the full price of the products: 50 - 6,50 + 15.
    expected: {
      status: "listed",
      label: "products",
      products: 5000,
      whole: 5850,
      spoken: "Kod LATO: oszczędzasz 6,50 zł. Razem z dostawą: 58,50 zł",
    },
  },
  {
    name: "one answer about a signed-in buyer: it lowers the delivery and loses",
    cart: { isSignedIn: true },
    discounts: about(works, context([own], [code])),
    price: priceOf([own], [{ ...code, minor: 650 }]),
    expected: { status: "listed", products: 4200, whole: 5700, lines: ["customer"] },
  },
  {
    name: "one answer about a signed-in buyer: they are not in the club of the code",
    cart: { isSignedIn: true },
    discounts: about({ status: "refused", reason: "notMember" }, context([club]), { needsVerifiedBuyer: true }),
    expected: {
      status: "refused",
      products: 4750,
      whole: 6250,
      lines: ["club"],
      isOnlyForBuyer: false,
      shown: "Kod LATO jest dla klubu, w którym nie ma Twojego adresu e-mail. Rabat klubowy · VIP: oszczędzasz 2,50 zł.",
    },
  },
  {
    name: "one answer about a signed-in buyer: the cart is below the minimum",
    cart: { isSignedIn: true },
    discounts: about(
      { status: "waiting", reason: "minimum", minimumMinor: 9000, missingMinor: 4000, deliveryCounts: false, currency: "PLN" },
      context([]),
    ),
    expected: {
      status: "waiting",
      products: 5000,
      whole: 6500,
      shown: "Kod LATO działa przy zamówieniu od 90,00 zł. Do rabatu brakuje 40,00 zł.",
    },
  },
];

describe("the footer of a cart with a coupon code", () => {
  for (const { name, cart, coupon, discounts, price, expected, waiting } of SCENARIOS) {
    // A part this cart does not have is not in the table: `coupon` after the code is off, `discounts` before a sign-in.
    const parts = { coupon, discounts, delivery: { delivery: courier, ...(price != null ? { price } : {}) } as CartDeliveryAnswer };
    const ask = (part?: keyof typeof parts, state: (typeof NAMES)[number] = "fresh") => {
      const of = <T>(key: keyof typeof parts, value: T | undefined) =>
        value === undefined ? undefined : STATES[key === part ? state : "fresh"](value);
      return footer(cart, {
        coupon: of("coupon", parts.coupon),
        discounts: of("discounts", parts.discounts),
        delivery: of("delivery", parts.delivery),
      });
    };

    it(`${name}: every part is fresh`, () => {
      const said = ask();
      for (const [key, value] of Object.entries(expected)) assert.deepEqual(said[key as keyof typeof said], value, key);
    });

    for (const part of ["coupon", "discounts", "delivery"] as const) {
      if (parts[part] === undefined) continue;
      for (const state of NAMES.filter((known) => known !== "fresh")) {
        it(`${name}: ${part} ${state}`, () => {
          const said = ask(part, state);
          if (state !== "failed") {
            const hasOwn = discounts?.outcome?.applied.some((line) => line.kind !== "coupon") === true;
            const isFirst = part === "discounts" && state === "checking for the first time";
            assert.deepEqual({ ...said, asksDelivery: undefined }, {
              ...nothingPromised,
              // Inert, never open: what they would charge is being asked. Taken off, the price of a guest is known.
              express: cart.isSignedIn && (isFirst || hasOwn) ? "held" : waiting != null && part === "delivery" ? "open" : "inert",
              status: waiting == null ? "checking" : "removed",
              shown: waiting ?? CHECKING,
              asksDelivery: undefined,
            });
          } else if (part === "delivery") {
            // The rest is known: only the total with the delivery is not said.
            assert.equal(said.whole, undefined);
            assert.equal(said.products, price?.deliveryDiscountMinor ? 4500 : expected.products);
            assert.equal(said.shown, expected.shown ?? said.shown);
            if (price != null) assert.equal(said.express, "held");
          } else {
            assert.deepEqual(said, {
              ...nothingPromised,
              express: "held",
              status: waiting == null ? "unchecked" : "removed",
              shown: waiting ?? UNCHECKED,
              asksDelivery: undefined,
            });
          }
        });
      }
    }
  }

  it("asks for the delivery of the price it shows, and for none while that is not known", () => {
    const asks = (discountMinor: number, state: (typeof NAMES)[number] = "fresh") =>
      footer({}, { coupon: STATES[state]<CartCoupon>({ ...works, discountMinor }) }).asksDelivery;
    assert.equal(asks(500, "checking again"), undefined);
    assert.equal(asks(500, "failed"), undefined);
    assert.ok(asks(500) != null);
    // Not only "works or not": another saving is another cart for "free over X".
    assert.notEqual(asks(500), asks(600));
    assert.notEqual(asks(500), footer({}, { coupon: fresh<CartCoupon>({ status: "refused" }) }).asksDelivery);
  });

  it("does not believe an answer after the code has ended, and believes the server over the clock here", () => {
    const ended = { ...works, expiresAtMs: NOW - 10 };
    const say = (at: number) => footer({}, { coupon: fresh<CartCoupon>(ended, { at }), delivery: fresh({ delivery: courier }) });
    assert.equal(say(NOW - 1000).status, "checking");
    assert.equal(say(NOW - 1000).products, 5000);
    assert.equal(say(NOW - 5).status, "applied");
  });

  it("promises nothing when two answers do not agree", () => {
    const cases: [Partial<CartOnScreen>, CartCoupon, CartDiscountContext | undefined, string][] = [
      // Refused for everybody, yet in the discounts of this buyer.
      [{}, { status: "refused" }, context([code]), "refused"],
      [{}, { status: "waiting", reason: "delivery" }, context([code]), "waiting"],
      // It works, yet the discounts of this buyer do not know it.
      [{}, works, context([own]), "unchecked"],
      // Prices other than the ones on screen.
      [{ isSignedIn: false }, { ...works, itemsMinor: 5100 }, undefined, "unchecked"],
      [{ isSignedIn: false }, { ...works, itemsCurrency: "EUR" }, undefined, "unchecked"],
      [{ isSettled: false }, works, { ...context([code]), itemsSubtotalMinor: 5100 }, "checking"],
      [{}, works, { ...context([code]), currency: "EUR" }, "unchecked"],
    ];
    for (const [cart, coupon, discounts, status] of cases) {
      const said = footer({ isSignedIn: true, ...cart }, {
        coupon: fresh(coupon),
        discounts: discounts && fresh(discounts),
        delivery: fresh({ delivery: courier }),
      });
      assert.deepEqual([said.status, said.products, said.whole, said.lines], [status, 5000, undefined, []]);
    }
  });

  it("says a reason the shop has, and one it does not know in general words", () => {
    const reasons = [
      ["products", "Kod LATO działa tylko na wybrane produkty, a w koszyku są też inne."],
      ["sale", "Kod LATO nie działa na zamówienia z produktem w promocji."],
      ["subscription", "Kod LATO nie działa na subskrypcje."],
      ["ownPrice", "Z kodem LATO cena byłaby niższa niż najniższa, jaką przyjmuje sprzedawca."],
      ["notMember", "Kod LATO jest dla klubu, w którym nie ma Twojego adresu e-mail."],
      ["tooLow", "Z kodem LATO kwota byłaby niższa niż najmniejsza płatność w tym sklepie."],
      [undefined, "Nie możemy teraz użyć kodu LATO."],
    ] as const;
    for (const [reason, sentence] of reasons) {
      const said = footer({}, { coupon: fresh<CartCoupon>({ status: "refused", ...(reason ? { reason } : {}) }), delivery: fresh({ delivery: courier }) });
      assert.equal(said.shown, `${sentence} Kupisz w zwykłej cenie.`);
    }
  });

  it("names the products that stop the code, and says what to do", () => {
    const cases = [
      ["products", ["p1"], "Kod LATO nie obejmuje produktu „Świeca sojowa”. Usuń go z koszyka, żeby skorzystać ze zniżki."],
      ["products", ["p1", "p2"], "Kod LATO nie obejmuje produktów: „Świeca sojowa” i „Obrus $&”. Usuń je z koszyka, żeby skorzystać ze zniżki."],
      ["products", ["p0", "p1", "p2", "p3"], "Kod LATO nie obejmuje produktów: „Kubek”, „Świeca sojowa” i jeszcze 2. Usuń je z koszyka, żeby skorzystać ze zniżki."],
      ["sale", ["p0"], "Kod LATO nie działa na zamówienia z produktem w promocji. Usuń „Kubek” z koszyka, żeby skorzystać ze zniżki."],
      ["subscription", ["p0", "p3"], "Kod LATO nie działa na subskrypcje. Usuń „Kubek” i „Taca” z koszyka, żeby skorzystać ze zniżki."],
      // A line this cart does not show is not named.
      ["products", ["gone"], "Kod LATO działa tylko na wybrane produkty, a w koszyku są też inne. Kupisz w zwykłej cenie."],
    ] as const;
    for (const [reason, productIds, sentence] of cases) {
      const refused: CartCoupon = { status: "refused", reason, productIds: [...productIds] };
      assert.equal(footer({}, { coupon: fresh(refused), delivery: fresh({ delivery: courier }) }).shown, sentence);
    }
  });

  it("says from what quantity or price the code works", () => {
    const say = (rest: object) =>
      footer({}, { coupon: fresh<CartCoupon>({ status: "refused", reason: "tooLow", ...rest }), delivery: fresh({ delivery: courier }) }).shown;
    assert.equal(say({ fromQuantity: 3 }), "Po zniżce zostałoby za mało do zapłaty. Kod LATO zadziała od 3 sztuk.");
    assert.equal(say({ fromPriceMinor: 2000 }), "Po zniżce zostałoby za mało do zapłaty. Kod LATO zadziała przy cenie od 20,00 zł.");
  });

  it("says both totals when the cart is cheaper without the code, and nothing about a saving", () => {
    const say = (price: CartPrice, isSignedIn = false) =>
      footer({ isSignedIn }, {
        coupon: fresh<CartCoupon>(works),
        discounts: isSignedIn ? fresh(about(works, context([club, code]))) : undefined,
        delivery: fresh<CartDeliveryAnswer>({ delivery: courier, price }),
      });
    // 45 + 15 with the code, 50 with a free delivery without it.
    const withoutCode = { totalMinor: 5000, deliveryMinor: 0, isFrom: false };
    const guest = say(priceOf([code], [], { withoutCode }));
    assert.equal(guest.shown, "Bez kodu zapłacisz o 10,00 zł mniej: 50,00 zł.");
    assert.equal(guest.spoken, "Razem z dostawą: 60,00 zł");
    assert.equal(guest.express, "open");
    const member = say(priceOf([club, code], [], { withoutCode: { totalMinor: 4750, deliveryMinor: 0, isFrom: false } }), true);
    assert.equal(member.shown, "Bez kodu zapłacisz o 10,00 zł mniej: 47,50 zł.");
    assert.equal(member.spoken, "Razem z dostawą: 57,50 zł");
    // The ways to deliver differ, with the code or without it: by how much it is dearer depends on the one that is chosen.
    const anyOf = { ...withoutCode, isFrom: true };
    const may = "Bez kodu możesz zapłacić mniej: od 50,00 zł.";
    for (const rest of [{ withoutCode: anyOf }, { isFrom: true, withoutCode: anyOf }])
      assert.equal(say(priceOf([code], [], { ...rest, canCostMore: true })).shown, may);
    assert.equal(
      say(priceOf([code], [], { isFrom: true, withoutCode, canCostMore: true })).shown,
      "Bez kodu możesz zapłacić mniej: 50,00 zł.",
    );
    // The lowest total is lower without the code, but no way to deliver costs more with it.
    assert.equal(say(priceOf([code], [], { withoutCode: anyOf })).shown, "");
    assert.equal(say(priceOf([code])).shown, "");
    assert.equal(say(priceOf([code], [], { withoutCode: { totalMinor: 6000, deliveryMinor: 1500, isFrom: false } })).shown, "");
  });

  it('says "from" and "free delivery" about this cart, not about what the shop has for another one', () => {
    const said = (delivery: CartDelivery, isFrom: boolean) => {
      const price = priceOf([code], [], { deliveryMinor: delivery.amount, totalMinor: 4500 + delivery.amount, isFrom });
      const money = moneyOf({}, { coupon: fresh<CartCoupon>(works), delivery: fresh<CartDeliveryAnswer>({ delivery, price }) });
      return [money.delivery?.from, money.delivery?.free, money.whole?.isFrom];
    };
    const free = { ...courier, amount: 0, free: true };
    // Every way to deliver costs this cart the same: a heavier tier with another price changes nothing.
    assert.deepEqual(said({ ...courier, from: true }, false), [false, false, false]);
    assert.deepEqual(said({ ...free, from: true }, false), [false, true, false]);
    // One courier is free and another is not: the total is "from", so the delivery is not promised free.
    assert.deepEqual(said({ ...free, from: true }, true), [true, false, true]);
    assert.deepEqual(said(free, false), [false, true, false]);

    // The code taken off: `inTotal` has the word about this cart, and the summary the one about every way to deliver.
    const after = (delivery: CartDelivery) => {
      const money = moneyOf({ code: undefined, removed: "lato" }, { delivery: fresh<CartDeliveryAnswer>({ delivery }) });
      return [money.delivery?.from, money.delivery?.free, money.whole];
    };
    assert.deepEqual(after(courier), [false, false, { minor: 6500, isFrom: false }]);
    assert.deepEqual(after({ ...courier, from: true, inTotal: { amount: 1500, from: false } }), [false, false, { minor: 6500, isFrom: false }]);
    assert.deepEqual(after({ ...courier, inTotal: { amount: 0, from: true } }), [false, false, { minor: 5000, isFrom: true }]);
    // Every courier is free and a pickup is paid.
    assert.deepEqual(after({ ...free, inTotal: { amount: 0, from: true } }), [false, true, { minor: 5000, isFrom: true }]);
  });

  it("without the word of the server there is no total with a code, and no express button", () => {
    const say = (value: CartDeliveryAnswer | null, coupon: CartCoupon = works) =>
      footer({}, { coupon: fresh(coupon), delivery: fresh<CartDeliveryAnswer>(value) });
    for (const value of [
      null,
      { delivery: null },
      // An older server.
      { delivery: courier },
      // Of other prices than the ones on screen.
      { delivery: courier, price: priceOf([code], [], { totalMinor: 6100 }) },
    ]) {
      const said = say(value);
      assert.deepEqual([said.status, said.products, said.whole, said.shown, said.express], ["applied", 4500, undefined, "", "held"]);
    }
    // The server counted it and nothing is sent: the products are the whole.
    const products = say({ delivery: null, price: priceOf([code], [], { totalMinor: 4500, deliveryMinor: 0 }) });
    assert.deepEqual([products.products, products.whole, products.express], [4500, undefined, "open"]);
    // A cart that is not sent asks nothing about the delivery.
    assert.equal(footer({}, { coupon: fresh<CartCoupon>(works) }).express, "open");
    // A code that takes nothing off changes no price. Goods the server names no delivery for have none.
    for (const value of [null, { delivery: courier }]) assert.equal(say(value, { status: "refused" }).express, "open");
    assert.equal(say({ delivery: null }, { status: "refused" }).express, "held");
    // Two answers that do not agree: one refuses the code, the other takes it.
    const torn = say({ delivery: courier, price: priceOf([code]) }, { status: "refused" });
    assert.deepEqual([torn.status, torn.products, torn.whole, torn.express], ["refused", 5000, undefined, "held"]);
  });

  it("a code that works only with a paid delivery works once its price is known", () => {
    const minimum: CartCoupon = {
      status: "waiting", reason: "minimum", minimumMinor: 6000, missingMinor: 1000, deliveryCounts: true, currency: "PLN",
    };
    for (const coupon of [minimum, { status: "waiting", reason: "delivery" }] as CartCoupon[]) {
      const say = (value: CartDeliveryAnswer | null) => footer({}, { coupon: fresh(coupon), delivery: fresh(value) });
      if (coupon.status === "waiting" && coupon.reason === "delivery") {
        const why = "Po zniżce zostałoby za mało do zapłaty. Kod LATO odejmiemy, gdy wybierzesz płatną dostawę.";
        assert.equal(say(null).shown, why);
      }
      const said = say({ delivery: courier, price: priceOf([code]) });
      assert.deepEqual([said.status, said.products, said.whole, said.express], ["applied", 4500, 6000, "open"]);
      const buyer = footer({ isSignedIn: true }, {
        discounts: fresh(about(coupon, context([]))),
        delivery: fresh<CartDeliveryAnswer>({ delivery: courier, price: priceOf([code]) }),
      });
      assert.deepEqual([buyer.status, buyer.lines, buyer.whole, buyer.express], ["listed", ["coupon"], 6000, "open"]);
      // The server asked with that delivery and the code still waits: the price is the usual one, and it says so.
      const waits = say({ delivery: courier, price: priceOf([]) });
      assert.deepEqual([waits.status, waits.products, waits.whole, waits.express], ["waiting", 5000, 6500, "open"]);
      // Nobody knows: no answer, one without a price (the server could not count it, or is an older one), a cart with
      // something to send that cannot be asked about. A wallet might take the code off, and the footer does not say so.
      for (const value of [null, { delivery: null }, { delivery: courier }]) {
        const unknown = say(value);
        assert.deepEqual([unknown.status, unknown.whole, unknown.express], ["waiting", undefined, "held"]);
      }
      // Nothing is sent, so nobody was asked.
      assert.equal(footer({}, { coupon: fresh(coupon) }).express, "open");
    }
  });

  it("nothing is sent: the products are the whole price, and the express buttons stay", () => {
    const waiting: CartCoupon = {
      status: "waiting", reason: "minimum", minimumMinor: 6000, missingMinor: 1000, deliveryCounts: false, currency: "PLN",
    };
    const minors = { [works.status]: 500, waiting: 0 };
    for (const coupon of [works, waiting]) {
      const off = minors[coupon.status];
      const price = priceOf(off ? [code] : [], [], { totalMinor: 5000 - off, deliveryMinor: 0 });
      for (const delivery of [undefined, fresh<CartDeliveryAnswer>({ delivery: null, price })]) {
        const said = footer({}, { coupon: fresh(coupon), delivery });
        assert.deepEqual([said.products, said.whole, said.express], [5000 - off, undefined, "open"]);
      }
    }
  });

  it("the server has another word about a code that works for the products: nothing is promised", () => {
    const said = footer({}, { coupon: fresh(works), delivery: fresh<CartDeliveryAnswer>({ delivery: courier, price: priceOf([]) }) });
    assert.deepEqual([said.whole, said.express], [undefined, "held"]);
  });

  it("the price with the delivery says whether the buyer confirms their e-mail", () => {
    const minimum: CartCoupon = {
      status: "waiting", reason: "minimum", minimumMinor: 6000, missingMinor: 1000, deliveryCounts: true, currency: "PLN",
    };
    const say = (price?: CartPrice) =>
      moneyOf({ isSignedIn: true }, {
        discounts: fresh(about(minimum, context([]))),
        delivery: fresh<CartDeliveryAnswer>({ delivery: courier, price }),
      }).confirmsEmail;
    assert.equal(say(priceOf([code], [], { confirmsEmail: true })), true);
    assert.equal(say(priceOf([code])), false);
    assert.equal(say(priceOf([])), false);
    // Without a price the answer about the products decides.
    assert.equal(say(), undefined);
  });

  it("the express buttons of a signed-in buyer need an answer about them", () => {
    const say = (discounts: CartAnswer<CartDiscountContext>) => footer({ code: undefined, isSignedIn: true }, { discounts }).express;
    const nothing: CartDiscountContext = { ...context([]), outcome: undefined };
    assert.equal(say(fresh(nothing)), "open");
    assert.equal(say(fresh<CartDiscountContext>(null)), "held");
    assert.equal(say(STATES["checking for the first time"](nothing)), "held");
    assert.equal(say(STATES["checking again"](nothing)), "inert");
    assert.equal(say(STATES["stale: about the cart before"](nothing)), "inert");
    assert.equal(say(STATES["stale: a placeholder"](context([own]))), "held");
    assert.equal(say(fresh(context([own]))), "held");
    assert.equal(say(fresh(context([club]))), "held");
    // For a buyer nobody knows there is nothing to wait for, whatever happens to the answers.
    for (const state of NAMES) {
      const guest = footer({ code: undefined }, { discounts: STATES[state](nothing), delivery: STATES[state]({ delivery: courier }) });
      assert.equal(guest.express, "open", state);
    }
  });

  it("says what a wallet that does not know the buyer charges, next to the price at checkout", () => {
    const say = (delivery: CartDeliveryAnswer | undefined, names: string[], locale = "pl-PL") => {
      const cart = { ...CART, isSignedIn: true };
      const discounts = fresh(about(works, context([code], [{ ...own, minor: 300 }]), { needsVerifiedBuyer: true }));
      const products = priceProducts(cart, { coupon: fresh<CartCoupon>(null), discounts });
      const money = delivery == null ? products : addDelivery(products, cart, fresh(delivery));
      return walletsSentence(money, {
        code: "lato",
        names,
        locale,
        text: (key) => getCheckoutText(key, locale),
        format: (minor) => plain(formatCurrency(minor, "PLN", locale)),
      })
        .map((part) => (typeof part === "string" ? part : `[${part.amount}]`))
        .join("");
    };
    assert.equal(say(undefined, ["Apple Pay"]), "Apple Pay bez kodu: [50,00 zł]. Z kodem w kasie: [45,00 zł].");
    // Without the code the buyer's own discount would come back, and the wallet does not know it: the full price.
    const price = priceOf([code], [], { withoutCode: { totalMinor: 4700, deliveryMinor: 0, isFrom: false } });
    assert.equal(
      say({ delivery: courier, price }, ["Apple Pay", "Google Pay", "Revolut Pay"]),
      "Apple Pay, Google Pay i Revolut Pay bez kodu: [50,00 zł]. Z kodem w kasie: [60,00 zł].",
    );
    assert.equal(
      say({ delivery: courier, price: priceOf([code], [], { withoutCode: { totalMinor: 6500, deliveryMinor: 1500, isFrom: true } }) }, ["Google Pay"]),
      "Google Pay bez kodu: [od 65,00 zł]. Z kodem w kasie: [60,00 zł].",
    );
    assert.equal(
      say(undefined, ["Apple Pay", "Google Pay"], "en"),
      "Apple Pay and Google Pay without the code: [PLN 50.00]. With the code at checkout: [PLN 45.00].",
    );
  });

  it("asks again when the answer in use ends: the one about a signed-in buyer, else the public one", () => {
    const publicOne = fresh<CartCoupon>({ ...works, expiresAtMs: 1 }, { at: 5 });
    const buyers = fresh(about({ ...works, expiresAtMs: 2 }, context([code])), { at: 6 });
    const inUse = (isSignedIn: boolean, discounts: CartAnswer<CartDiscountContext>) => {
      const { value, at } = answerInUse(isSignedIn, { coupon: publicOne, discounts });
      return [value?.expiresAtMs, at];
    };
    assert.deepEqual(inUse(true, buyers), [2, 6]);
    assert.deepEqual(inUse(false, buyers), [1, 5]);
    assert.deepEqual(inUse(true, fresh(context([code]))), [1, 5]);
    // Its end is believed as well.
    assert.equal(
      footer({ isSignedIn: true }, { discounts: fresh(about({ ...works, expiresAtMs: NOW - 10 }, context([code])), { at: NOW - 1000 }) }).status,
      "checking",
    );
  });

  it("without a code the last delivery price stays in the note, and no total has it", () => {
    const said = footer({ code: undefined }, { delivery: STATES["checking again"]<CartDeliveryAnswer>({ delivery: courier }) });
    assert.deepEqual([said.products, said.whole, said.shown], [5000, undefined, ""]);
  });
});
