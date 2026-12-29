import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { BuyerCoupon, CartCoupon } from "./cart-coupon";
import type { CartDelivery } from "./cart-delivery";
import type { CartDiscountContext, CartDiscountLine } from "./cart-discounts";
import {
  addDelivery,
  answerInUse,
  cartMoneySentence,
  priceProducts,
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

const works: CartCoupon = { status: "applied", discountMinor: 500, itemsMinor: 5000, itemsCurrency: "PLN", includesDelivery: false };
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
  coupon: { coupon, includesDelivery: false, needsVerifiedBuyer: false, ...rest },
});
const own = { kind: "customer", minor: 800, bp: 1600 } as const;
const code = { kind: "coupon", minor: 500, code: "lato" } as const;
const club = { kind: "club", minor: 250, name: "VIP" } as const;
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

function footer(
  cart: Partial<CartOnScreen>,
  answers: {
    coupon?: CartAnswer<CartCoupon>;
    discounts?: CartAnswer<CartDiscountContext>;
    delivery?: CartAnswer<CartDelivery>;
  },
) {
  const none = { askedFor: undefined, value: undefined, isAsking: false };
  const onScreen = { ...CART, ...cart };
  const products = priceProducts(onScreen, { coupon: answers.coupon ?? none, discounts: answers.discounts ?? none });
  const money = addDelivery(products, onScreen, answers.delivery ?? none);
  const { shown, spoken } = cartMoneySentence(money, {
    currency: "PLN",
    locale: "pl-PL",
    text,
    format: (minor, currency) => formatCurrency(minor, currency, "pl-PL"),
    lines: ["Kubek", "Świeca sojowa", "Obrus $&", "Taca"].map((name, i) => ({ productID: `p${i}`, name })),
  });
  return {
    status: money.coupon?.status ?? "removed",
    label: money.isDiscounted ? "after the discount" : "products",
    products: money.productsMinor,
    whole: money.whole?.minor,
    lines: money.discounts?.outcome?.applied.map((line) => line.kind) ?? [],
    shown: plain(shown),
    spoken: plain(spoken),
    asksDelivery: money.deliveryKey,
    isOnlyForBuyer: money.isOnlyForBuyer,
    ...(money.isDeliveryLowered ? { isDeliveryLowered: true } : {}),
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
  expected: Partial<ReturnType<typeof footer>>;
  /** What stays on screen while a part is out, when it is not the sentence of the code. */
  waiting?: string;
}[] = [
  {
    name: "applied",
    cart: {},
    coupon: works,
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
    expected: { status: "listed", products: 4500, whole: 6000, isOnlyForBuyer: true },
  },
  {
    name: "one answer about a signed-in buyer: it works for them alone",
    cart: { isSignedIn: true },
    discounts: about(works, context([code]), { needsVerifiedBuyer: true }),
    expected: { status: "listed", products: 4500, whole: 6000, isOnlyForBuyer: true },
  },
  {
    name: "one answer about a signed-in buyer: the club and the code, without a discount of their own",
    cart: { isSignedIn: true },
    discounts: about(works, context([club, code])),
    expected: { status: "listed", products: 4250, whole: 5750, lines: ["club", "coupon"], isOnlyForBuyer: false },
  },
  {
    name: "one answer about a signed-in buyer: it lowers the delivery and wins",
    cart: { isSignedIn: true },
    discounts: about(works, context([code]), { includesDelivery: true }),
    expected: { status: "listed", products: 4500, whole: undefined, spoken: "Kod LATO: oszczędzasz 5,00 zł. Produkty po rabacie: 45,00 zł" },
  },
  {
    name: "one answer about a signed-in buyer: it lowers the delivery and loses",
    cart: { isSignedIn: true },
    discounts: about(works, context([own], [code]), { includesDelivery: true }),
    expected: { status: "listed", products: 4200, whole: undefined },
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
  for (const { name, cart, coupon, discounts, expected, waiting } of SCENARIOS) {
    // A part this cart does not have is not in the table: `coupon` after the code is off, `discounts` before a sign-in.
    const parts = { coupon, discounts, delivery: courier };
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
            assert.deepEqual({ ...said, asksDelivery: undefined }, {
              ...nothingPromised,
              status: waiting == null ? "checking" : "removed",
              shown: waiting ?? CHECKING,
              asksDelivery: undefined,
            });
          } else if (part === "delivery") {
            // The rest is known: only the total with the delivery is not said.
            assert.equal(said.whole, undefined);
            assert.equal(said.products, expected.products);
            assert.equal(said.shown, expected.shown ?? said.shown);
          } else {
            assert.deepEqual(said, {
              ...nothingPromised,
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
    const say = (at: number) => footer({}, { coupon: fresh<CartCoupon>(ended, { at }), delivery: fresh(courier) });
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
        delivery: fresh(courier),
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
      const said = footer({}, { coupon: fresh<CartCoupon>({ status: "refused", ...(reason ? { reason } : {}) }), delivery: fresh(courier) });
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
      assert.equal(footer({}, { coupon: fresh(refused), delivery: fresh(courier) }).shown, sentence);
    }
  });

  it("says from what quantity or price the code works", () => {
    const say = (rest: object) =>
      footer({}, { coupon: fresh<CartCoupon>({ status: "refused", reason: "tooLow", ...rest }), delivery: fresh(courier) }).shown;
    assert.equal(say({ fromQuantity: 3 }), "Po zniżce zostałoby za mało do zapłaty. Kod LATO zadziała od 3 sztuk.");
    assert.equal(say({ fromPriceMinor: 2000 }), "Po zniżce zostałoby za mało do zapłaty. Kod LATO zadziała przy cenie od 20,00 zł.");
  });

  it("says that the cart is cheaper without the code, only when both totals are known", () => {
    const shown = (delivery: Partial<CartDelivery>, coupon: Partial<CartCoupon> = {}) =>
      footer({}, { coupon: fresh({ ...works, ...coupon } as CartCoupon), delivery: fresh({ ...courier, ...delivery }) }).shown;
    const freeOver = { amount: 4800, missing: 300 };
    // 45 + 15 with the code, 50 with a free delivery without it.
    assert.equal(shown({ freeOver }), "Bez kodu zapłacisz o 10,00 zł mniej.");
    for (const said of [
      shown({}),
      shown({ freeOver: { amount: 5100, missing: 600 } }),
      shown({ freeOver, from: true }),
      shown({ freeOver, amount: 400 }),
      shown({ freeOver }, { includesDelivery: true }),
    ]) {
      assert.equal(said, "");
    }
  });

  it("says it to a signed-in buyer too, with their other discounts in both totals", () => {
    const freeOver = { amount: 4800, missing: 300 };
    const shown = (lines: CartDiscountContext, rest: Partial<BuyerCoupon>, delivery: Partial<CartDelivery> = { freeOver }) =>
      footer({ isSignedIn: true }, { discounts: fresh(about(works, lines, rest)), delivery: fresh({ ...courier, ...delivery }) }).shown;
    // 50 - 2,50 - 5 + 15 = 57,50 with the code, 47,50 with a free delivery without it.
    const both = context([club, code]);
    assert.equal(shown(both, { productsWithoutMinor: 4750 }), "Bez kodu zapłacisz o 10,00 zł mniej.");
    // The buyer's own 8,00 comes back when the code goes.
    assert.equal(shown(context([code], [own]), { productsWithoutMinor: 4200 }), "Bez kodu zapłacisz o 18,00 zł mniej.");
    for (const said of [
      // An older server does not say what the products cost without the code.
      shown(both, {}),
      shown(both, { productsWithoutMinor: 4750 }, {}),
      shown(both, { productsWithoutMinor: 4750, includesDelivery: true }),
      // The code lost, so the delivery is the one without it.
      shown(context([own], [code]), { productsWithoutMinor: 4200 }, { amount: 0, free: true, freeOver: { amount: 4800, missing: 0 } }),
    ]) {
      assert.equal(said, "");
    }
  });

  it("knows the total of a code that covers the delivery only when there is nothing to pay for it", () => {
    const say = (delivery: CartDelivery) => footer({}, { coupon: fresh({ ...works, includesDelivery: true } as CartCoupon), delivery: fresh(delivery) });
    assert.equal(say(courier).whole, undefined);
    assert.equal(say(courier).isDeliveryLowered, true);
    assert.equal(say({ ...courier, amount: 0, free: true }).whole, 4500);
    assert.equal(say({ ...courier, amount: 0, free: true }).isDeliveryLowered, undefined);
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

  it("believes the delivery of the server, which knows the buyer and their discounts", () => {
    const free: CartDelivery = { ...courier, amount: 0, free: true, freeOver: { amount: 4500, missing: 0 } };
    const say = (discounts: CartDiscountContext) =>
      footer({ isSignedIn: true }, { coupon: fresh<CartCoupon>(works), discounts: fresh(discounts), delivery: fresh(free) }).whole;
    assert.equal(say(context([code])), 4500);
    assert.equal(say(context([own], [code])), 4200);
  });

  it("without a code the last delivery price stays in the note, and no total has it", () => {
    const said = footer({ code: undefined }, { delivery: STATES["checking again"](courier) });
    assert.deepEqual([said.products, said.whole, said.shown], [5000, undefined, ""]);
  });
});
