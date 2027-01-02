import assert from "node:assert/strict";
import { afterEach, before, beforeEach, describe, it } from "node:test";
import { resetTracker } from "@/src/analytics/core";
import { setupReactPage, teardownReactPage, TEST_KEY } from "@/src/analytics/react-testing";

/*
 * What the delivery costs, in the note under the cart total: the sentence for
 * every answer of `POST /public-commerce/delivery`, the request, and the plain
 * note whenever the answer cannot be trusted.
 */

const page = setupReactPage();

let React: typeof import("react");
let createRoot: typeof import("react-dom/client").createRoot;
let focusManager: typeof import("@tanstack/react-query").focusManager;
let BitsnapCheckout: typeof import("./BitsnapCart.tsx").default;
let Bitsnap: typeof import("./methods.ts").Bitsnap;
let useCheckoutStore: typeof import("./state.ts").useCheckoutStore;
let snapshotModule: typeof import("./cart-snapshot.ts");
let deliveryModule: typeof import("./cart-delivery.ts");
let discountsModule: typeof import("./cart-discounts.ts");
let panelSessionKey: typeof import("../../panel/session-storage.ts").panelSessionKey;

before(async () => {
  React = await import("react");
  createRoot = (await import("react-dom/client")).createRoot;
  ({ focusManager } = await import("@tanstack/react-query"));
  BitsnapCheckout = (await import("./BitsnapCart.tsx")).default;
  ({ Bitsnap } = await import("./methods.ts"));
  ({ useCheckoutStore } = await import("./state.ts"));
  snapshotModule = await import("./cart-snapshot.ts");
  deliveryModule = await import("./cart-delivery.ts");
  discountsModule = await import("./cart-discounts.ts");
  ({ panelSessionKey } = await import("../../panel/session-storage.ts"));
});

const product = (isDeliverable: boolean) => ({
  id: "prod1",
  ownerID: "o",
  name: "Mug",
  description: null,
  price: 2500,
  currency: "PLN",
  metadata: {},
  image_url: null,
  isDeliverable,
  variants: [{ id: "var1", name: "Blue", price: 2500, currency: "PLN", isDeliverable }],
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
/** An answer: the cheapest method costs 12,99 zł, one price, 2 to 3 days. */
const delivery = (extra: Record<string, unknown> = {}) => ({
  country: "PL",
  amount: 1299,
  currency: "PLN",
  from: false,
  free: false,
  pickupOnly: false,
  minDays: 2,
  maxDays: 3,
  ...extra,
});
const answerOf = (extra?: Record<string, unknown>) => () => json({ success: true, delivery: delivery(extra) });

let deliverable = true;
let deliveryAnswer: () => Response | Promise<Response>;
let discountAnswer: () => Response;
let deliveryBodies: Record<string, unknown>[] = [];
const roots: Array<{ unmount: () => void }> = [];

const originalFetch = globalThis.fetch;
const originalError = console.error;
const originalWarn = console.warn;
beforeEach(() => {
  resetTracker();
  discountsModule.forgetDiscountSessions();
  snapshotModule.resetCartSnapshotState();
  page.win.localStorage.clear();
  page.win.sessionStorage.clear();
  page.win.localStorage.setItem("checkout", JSON.stringify({ products: [] }));
  useCheckoutStore.setState({ isCartVisible: false, numberOfProductsInCart: 0, notice: undefined });
  deliverable = true;
  deliveryBodies = [];
  deliveryAnswer = answerOf();
  discountAnswer = () => new Response("{}", { status: 404 });
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/GetCartDiscountContext")) return discountAnswer();
    if (url.endsWith("/ExchangePanelSession")) {
      return json({ sessionToken: "t", expiresAt: String(Math.floor(Date.now() / 1000) + 3600), email: "a@b.pl" });
    }
    if (url.includes("/public-commerce/products")) return json({ success: true, result: [product(deliverable)] });
    if (url.includes("/public-commerce/countries")) {
      return json([{ name: "Polska", code: "PL" }, { name: "Niemcy", code: "DE" }]);
    }
    if (url.includes("/public-commerce/payment-methods")) return json({ success: true, choice: null });
    if (url.includes("/coupons/public/check")) return json({ isValid: true, cart: { status: "applied", discountMinor: 500 } });
    if (url.endsWith(`/api/integrations/${TEST_KEY}/public-commerce/delivery`)) {
      assert.equal(init?.method, "POST");
      deliveryBodies.push(JSON.parse(String(init?.body)));
      return deliveryAnswer();
    }
    if (init?.method === "POST" && url.endsWith("/e")) return new Response(null, { status: 202 });
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  console.error = () => {};
  console.warn = () => {};
});

afterEach(async () => {
  console.error = originalError;
  console.warn = originalWarn;
  await React.act(async () => roots.splice(0).forEach((root) => root.unmount()));
  globalThis.fetch = originalFetch;
  page.win.document.body.innerHTML = "";
  resetTracker();
});

const wait = (ms: number) => React.act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const settle = () => wait(30);
const doc = () => page.win.document;
const noteElement = () => doc().querySelector('[data-bitsnap-checkout-slot="summaryNote"]')!;
/** The lines of the note, with ordinary spaces. */
const note = () => {
  const lines = [...noteElement().children];
  return (lines.length > 0 ? lines : [noteElement()]).map((el) => el.textContent!.replace(/\s/g, " "));
};
const plusButton = () =>
  doc().querySelectorAll<HTMLButtonElement>('[data-bitsnap-checkout-slot="quantityButton"]')[1];

async function mount(props: Partial<React.ComponentProps<typeof BitsnapCheckout>> = {}) {
  const container = doc().createElement("div");
  doc().body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await React.act(async () => {
    root.render(<BitsnapCheckout projectID={TEST_KEY} locale="pl-PL" analytics={false} {...props} />);
  });
}
async function openCart(props?: Partial<React.ComponentProps<typeof BitsnapCheckout>>) {
  await mount(props);
  await React.act(async () => void (await Bitsnap.addProductToCart("var1", 2)));
  await React.act(async () => Bitsnap.showCart());
  await settle();
  await settle();
}

const PLAIN_PL = ["Rabaty, dostawa i podatki w następnym kroku"];
const REST_PL = "Rabaty i podatki w następnym kroku";
const REST_EN = "Discounts and taxes are calculated at the next step";

/** A signed-in buyer whose own discount applies: 2 × 25,00 zł become `after`. */
function signInWithDiscount(after: number) {
  page.win.localStorage.setItem(panelSessionKey(TEST_KEY, "https://bitsnap.pl"), "panel-access-token");
  discountAnswer = () =>
    json({
      currency: "PLN",
      itemsSubtotalMinor: "5000",
      authenticated: true,
      customerDiscountsAvailable: true,
      discountOutcome: { applied: [{ kind: "customer", minor: String(5000 - after), bp: 1000 }], customerWon: true },
      productsAfterDiscountsMinor: String(after),
    });
}

describe("the delivery in the note under the total", () => {
  const cases: [name: string, extra: Record<string, unknown>, pl: string[], en: string[]][] = [
    [
      "one price, with the time",
      {},
      ["Dostawa 12,99 zł, 2–3 dni robocze"],
      ["Delivery PLN 12.99, 2–3 business days"],
    ],
    [
      "a price that depends on the method",
      { from: true },
      ["Dostawa od 12,99 zł, 2–3 dni robocze"],
      ["Delivery from PLN 12.99, 2–3 business days"],
    ],
    [
      "without a known time",
      { minDays: undefined, maxDays: undefined },
      ["Dostawa 12,99 zł"],
      ["Delivery PLN 12.99"],
    ],
    ["a time of zero days is no time", { minDays: 0, maxDays: 0 }, ["Dostawa 12,99 zł"], ["Delivery PLN 12.99"]],
    [
      "one day",
      { minDays: 1, maxDays: 1 },
      ["Dostawa 12,99 zł, 1 dzień roboczy"],
      ["Delivery PLN 12.99, 1 business day"],
    ],
    [
      "five days and more",
      { minDays: 3, maxDays: 5 },
      ["Dostawa 12,99 zł, 3–5 dni roboczych"],
      ["Delivery PLN 12.99, 3–5 business days"],
    ],
    [
      "22 days take the form of 2",
      { minDays: 14, maxDays: 22 },
      ["Dostawa 12,99 zł, 14–22 dni robocze"],
      ["Delivery PLN 12.99, 14–22 business days"],
    ],
    [
      "something missing to the free delivery",
      { freeOver: { amount: 9000, missing: 4000 } },
      ["Dostawa 12,99 zł, 2–3 dni robocze", "Do darmowej dostawy brakuje 40,00 zł"],
      ["Delivery PLN 12.99, 2–3 business days", "PLN 40.00 more for free delivery"],
    ],
    [
      "free over a threshold the cart reached",
      { amount: 0, free: true, freeOver: { amount: 5000, missing: 0 } },
      ["Darmowa dostawa, 2–3 dni robocze"],
      ["Free delivery, 2–3 business days"],
    ],
    [
      "free without a threshold",
      { amount: 0, free: true, minDays: undefined, maxDays: undefined },
      ["Darmowa dostawa"],
      ["Free delivery"],
    ],
    [
      "only a free pickup",
      { amount: 0, free: true, pickupOnly: true, minDays: undefined, maxDays: undefined },
      ["Tylko odbiór osobisty, bez opłat"],
      ["Personal pickup only, no charge"],
    ],
    [
      "only a paid pickup",
      { amount: 500, pickupOnly: true, minDays: undefined, maxDays: undefined },
      ["Tylko odbiór osobisty, 5,00 zł"],
      ["Personal pickup only, PLN 5.00"],
    ],
  ];
  for (const [name, extra, pl, en] of cases) {
    it(name, async () => {
      deliveryAnswer = answerOf(extra);
      await openCart();
      assert.deepEqual(note(), [...pl, REST_PL]);
      await React.act(async () => roots.splice(0).forEach((root) => root.unmount()));
      doc().body.innerHTML = "";
      await mount({ locale: "en-US" });
      await React.act(async () => Bitsnap.showCart());
      await settle();
      await settle();
      assert.deepEqual(note(), [...en, REST_EN]);
    });
  }

  it("is a polite live region that is there before the answer", async () => {
    let answer!: (response: Response) => void;
    deliveryAnswer = () => new Promise<Response>((resolve) => (answer = resolve));
    await openCart();
    const element = noteElement();
    assert.equal(element.getAttribute("aria-live"), "polite");
    assert.deepEqual(note(), PLAIN_PL, "nothing waits for the answer");
    const button = doc().querySelector<HTMLButtonElement>('[data-bitsnap-checkout-slot="checkoutButton"]')!;
    assert.equal(button.disabled, false);
    await React.act(async () => answer(answerOf()()));
    await settle();
    assert.ok(noteElement() === element, "the same element");
    assert.equal(note()[0], "Dostawa 12,99 zł, 2–3 dni robocze");
  });
});

describe("the plain note stays", () => {
  for (const [name, answer] of [
    ["nothing certain to say", () => json({ success: true, delivery: null })],
    ["a 404 of an older server", () => new Response("{}", { status: 404 })],
    ["a 500", () => json({ success: false }, 500)],
    ["a network error", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["bad JSON", () => new Response("<html>")],
    ["no body", () => json(null)],
    ["an unknown shape", () => json({ success: true, delivery: { price: "12.99" } })],
    ["another currency", answerOf({ currency: "EUR" })],
  ] as const) {
    it(name, async () => {
      deliveryAnswer = answer;
      await openCart();
      assert.deepEqual(note(), PLAIN_PL);
      assert.equal(deliveryBodies.length, 1, "asked once, not retried");
    });
  }

  for (const key of ["extrasCalculatedNext", "shippingTaxesNext"] as const) {
    it(`a shop that wrote its own ${key} sees its own text`, async () => {
      await openCart({ texts: { [key]: "Versand im nächsten Schritt" } });
      assert.deepEqual(note(), key === "extrasCalculatedNext" ? ["Versand im nächsten Schritt"] : PLAIN_PL);
    });
  }

  it("the shop's class and style stay on the note", async () => {
    await openCart({ appearance: { elements: { summaryNote: { className: "my-note", style: { color: "red" } } } } });
    assert.equal(note()[0], "Dostawa 12,99 zł, 2–3 dni robocze");
    assert.equal(noteElement().className, "bsc-note my-note");
    assert.equal((noteElement() as HTMLElement).style.color, "red");
  });
});

describe("no delivery to tell", () => {
  const nobody = () => json({ success: true, delivery: null, unavailable: "nobody" });
  const failed = () => json({ success: true, delivery: null, unavailable: "failed" });
  const NOBODY_HERE = ["Sklep nie dostarcza tych produktów do tego kraju. Wybierz inny kraj."];
  const UNCHECKED = "Nie udało się sprawdzić ceny dostawy. Zobaczysz ją w kasie.";
  const withCode = () => page.win.localStorage.setItem("checkout", JSON.stringify({ products: [], couponCode: "LATO" }));

  it("says that nobody delivers these goods, with a code and without one, also over the shop's own note", async () => {
    deliveryAnswer = nobody;
    await openCart({ texts: { extrasCalculatedNext: "Dostawa jutro" } });
    assert.deepEqual(note(), NOBODY_HERE);
    await React.act(async () => roots.splice(0).forEach((root) => root.unmount()));
    doc().body.innerHTML = "";
    withCode();
    await openCart();
    assert.deepEqual(note(), NOBODY_HERE);
    assert.equal(noteElement().getAttribute("aria-live"), "polite");
    assert.equal(noteElement().className, "bsc-discount-note", "a landscape phone hides .bsc-note, and nothing else says why");
  });

  it("with a code says that the delivery could not be checked, and checks it again on demand", async () => {
    deliveryAnswer = failed;
    withCode();
    await openCart();
    assert.match(note()[0]!, new RegExp(`^${UNCHECKED}`));
    assert.equal(noteElement().className, "bsc-discount-note");
    const button = noteElement().querySelector("button")!;
    assert.equal(button.parentElement!.className, "bsc-coupon-actions", "on its own line, not against the full stop");
    button.focus();
    const asked = deliveryBodies.length;
    deliveryAnswer = answerOf();
    await React.act(async () => button.click());
    await settle();
    await settle();
    assert.equal(deliveryBodies.length, asked + 1);
    assert.equal(note()[0], "Dostawa 12,99 zł, 2–3 dni robocze");
    assert.equal(noteElement().className, "bsc-note");
    assert.equal(doc().activeElement === noteElement(), true, "the focus stays in the cart");
  });

  it("without a code a failed check changes nothing: the next step tells the delivery", async () => {
    deliveryAnswer = failed;
    await openCart();
    assert.deepEqual(note(), PLAIN_PL);
  });
});

describe("the ways to deliver a cart with a code", () => {
  it("names the pickup next to the courier, so that the lowest total can be found", async () => {
    page.win.localStorage.setItem("checkout", JSON.stringify({ products: [], couponCode: "LATO" }));
    deliveryAnswer = answerOf({
      amount: 1500, minDays: undefined, maxDays: undefined,
      ways: [{ name: "Odbiór", amount: 0, isPickup: true }, { name: "Kurier", amount: 1500 }],
    });
    await openCart();
    assert.equal(note()[0], "Odbiór osobisty 0,00 zł · Dostawa 15,00 zł");
  });
});

describe("the buyer's own discount", () => {
  it("changes nothing in the delivery: the payment counts only the code to the free one", async () => {
    signInWithDiscount(4500);
    deliveryAnswer = answerOf({ amount: 0, free: true, freeOver: { amount: 5000, missing: 0 } });
    await openCart();
    assert.deepEqual(note(), ["Darmowa dostawa, 2–3 dni robocze", "Podatki w następnym kroku"]);
  });

  it("does not count in what is missing", async () => {
    signInWithDiscount(4500);
    deliveryAnswer = answerOf({ freeOver: { amount: 9000, missing: 4000 } });
    await openCart();
    assert.equal(note()[1], "Do darmowej dostawy brakuje 40,00 zł");
  });
});

describe("the request", () => {
  it("sends the cart with its country and coupon", async () => {
    page.win.localStorage.setItem("checkout", JSON.stringify({ products: [], couponCode: "LATO" }));
    await openCart();
    assert.equal(deliveryBodies.length, 1);
    const { items, countries, couponCode, locale } = deliveryBodies[0];
    assert.deepEqual(
      { items, countries, couponCode, locale },
      { items: [{ id: "var1", quantity: 2 }], countries: ["PL"], couponCode: "LATO", locale: "pl-PL" },
    );
  });

  it("does not say who the signed-in buyer is without a code: the price is the same for everybody", async () => {
    signInWithDiscount(4500);
    await openCart();
    assert.equal(deliveryBodies.at(-1)?.sessionToken, undefined);
  });

  it("does not ask for a cart with nothing to ship", async () => {
    deliverable = false;
    await openCart();
    assert.equal(deliveryBodies.length, 0);
    assert.deepEqual(note(), ["Rabaty i podatki w następnym kroku"]);
  });

  it("with a code, says nothing of a delivery when there is nothing to ship", async () => {
    deliverable = false;
    page.win.localStorage.setItem("checkout", JSON.stringify({ products: [], couponCode: "LATO" }));
    await openCart();
    assert.deepEqual(note(), ["Podatki w następnym kroku"]);
    await React.act(async () => roots.splice(0).forEach((root) => root.unmount()));
    doc().body.innerHTML = "";
    page.win.localStorage.setItem("checkout", JSON.stringify({ products: [], couponCode: "LATO" }));
    await openCart({ texts: { shippingTaxesNext: "Versand im nächsten Schritt" } });
    assert.deepEqual(note(), ["Versand im nächsten Schritt"], "the shop's own note stays");
  });

  it("asks once for quick quantity changes and keeps the last answer until the new one", async () => {
    await openCart();
    let answer!: (response: Response) => void;
    deliveryAnswer = () => new Promise<Response>((resolve) => (answer = resolve));
    await React.act(async () => plusButton().click());
    await React.act(async () => plusButton().click());
    assert.equal(note()[0], "Dostawa 12,99 zł, 2–3 dni robocze");
    await wait(400);
    assert.deepEqual(deliveryBodies.map((body) => (body.items as { quantity: number }[])[0].quantity), [2, 4]);
    assert.equal(note()[0], "Dostawa 12,99 zł, 2–3 dni robocze", "no jump while the new cart is asked");
    await React.act(async () => answer(answerOf({ amount: 1899 })()));
    await settle();
    assert.equal(note()[0], "Dostawa 18,99 zł, 2–3 dni robocze");
  });

  it("says no old amount that is missing to the free delivery, and keeps its place", async () => {
    const missing = (amount: number) => answerOf({ amount: 1299, freeOver: { amount: 10000, missing: amount } });
    deliveryAnswer = missing(5000);
    await openCart();
    const free = () => doc().querySelector('[data-bitsnap-checkout-part="free-delivery"]')?.textContent?.replace(/\u00a0/g, " ") ?? null;
    assert.match(free() ?? "", /50,00 zł/);
    let answer!: (response: Response) => void;
    deliveryAnswer = () => new Promise<Response>((resolve) => (answer = resolve));
    await React.act(async () => plusButton().click());
    assert.equal(free(), "…");
    await wait(400);
    await React.act(async () => answer(missing(2500)()));
    await settle();
    assert.match(free() ?? "", /25,00 zł/);
  });

  it("asks again for another country, and never shows it the price of the last one", async () => {
    await openCart();
    let answer!: (response: Response) => void;
    deliveryAnswer = () => new Promise<Response>((resolve) => (answer = resolve));
    const checkout = JSON.parse(page.win.localStorage.getItem("checkout")!);
    page.win.localStorage.setItem("checkout", JSON.stringify({ ...checkout, country: "DE" }));
    await React.act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    focusManager.setFocused(undefined);
    await settle();
    assert.deepEqual(deliveryBodies.at(-1)?.countries, ["DE"]);
    assert.deepEqual(note(), PLAIN_PL);
    await React.act(async () => answer(answerOf({ amount: 3700, minDays: 7, maxDays: 20 })()));
    await settle();
    assert.equal(note()[0], "Dostawa 37,00 zł, 7–20 dni roboczych");
  });

  it("the warm-up asks before the drawer opens, and the drawer does not ask again", async () => {
    page.win.localStorage.setItem(
      "checkout",
      JSON.stringify({ country: "PL", products: [{ id: "l0", productID: "var1", quantity: 1 }] }),
    );
    await mount();
    await React.act(async () => Bitsnap.warmUp());
    await settle();
    assert.equal(deliveryBodies.length, 1);
    await React.act(async () => Bitsnap.showCart());
    assert.equal(note()[0], "Dostawa 12,99 zł, 2–3 dni robocze", "there from the first paint");
    await settle();
    await settle();
    assert.equal(deliveryBodies.length, 1);
  });

  it("the warm-up does not ask for a cart with nothing to ship", async () => {
    deliverable = false;
    page.win.localStorage.setItem(
      "checkout",
      JSON.stringify({ country: "PL", products: [{ id: "l0", productID: "var1", quantity: 1 }] }),
    );
    await mount();
    await React.act(async () => Bitsnap.warmUp());
    await settle();
    assert.equal(deliveryBodies.length, 0);
  });
});

process.on("exit", teardownReactPage);
