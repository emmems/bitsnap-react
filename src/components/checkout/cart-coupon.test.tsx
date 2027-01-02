import assert from "node:assert/strict";
import { afterEach, before, beforeEach, describe, it } from "node:test";
import { resetTracker } from "@/src/analytics/core";
import { setupReactPage, teardownReactPage, TEST_KEY } from "@/src/analytics/react-testing";
import { FakePurchases } from "./purchase-testing";
import { State } from "./purchase";

/*
 * A coupon link (`?coupon=KOD`): the cart keeps the code, shows what the server says it does to exactly this cart,
 * lets the buyer take it off, and never shows a discount the server did not confirm.
 */

// "Next step" goes on only after every price was on screen for a second (the
// price gate, D18): the tests move this clock instead of waiting.
const realNow = Date.now;
let clockOffset = 0;
Date.now = () => realNow() + clockOffset;
const lookAtCart = () => void (clockOffset += 1500);

const page = setupReactPage();

let React: typeof import("react");
let createRoot: typeof import("react-dom/client").createRoot;
let BitsnapCheckout: typeof import("./BitsnapCart.tsx").default;
let Bitsnap: typeof import("./methods.ts").Bitsnap;
let useCheckoutStore: typeof import("./state.ts").useCheckoutStore;
let link: typeof import("./link-coupon.ts");
let coupons: typeof import("./cart-coupon.ts");
let provider: typeof import("./CartProvider.tsx");
let forgetCart: typeof import("./cart-snapshot.ts").resetCartSnapshotState;
let onlineManager: typeof import("@tanstack/react-query").onlineManager;
let panelSessionKey: typeof import("../../panel/session-storage.ts").panelSessionKey;

before(async () => {
  React = await import("react");
  createRoot = (await import("react-dom/client")).createRoot;
  BitsnapCheckout = (await import("./BitsnapCart.tsx")).default;
  ({ Bitsnap } = await import("./methods.ts"));
  ({ useCheckoutStore } = await import("./state.ts"));
  link = await import("./link-coupon.ts");
  coupons = await import("./cart-coupon.ts");
  provider = await import("./CartProvider.tsx");
  forgetCart = (await import("./cart-snapshot.ts")).resetCartSnapshotState;
  ({ onlineManager } = await import("@tanstack/react-query"));
  ({ panelSessionKey } = await import("../../panel/session-storage.ts"));
});

const product = {
  id: "prod1", ownerID: "o", name: "Mug", description: null, price: 2500, currency: "PLN", metadata: {}, image_url: null,
  isDeliverable: false, variants: [{ id: "var1", name: "Blue", price: 2500, currency: "PLN", isDeliverable: false }],
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const applied = (discountMinor: number) => json({ isValid: true, cart: { status: "applied", code: "lato", discountMinor } });

/** The checkout made an order of these lines, and it is paid; the page hears of it with the next look. */
function payOrder(lines: ReturnType<typeof provider.getCartLines>, code: string) {
  const purchase = provider.purchaseOf();
  const { purchaseId, handOverId } = purchase.start()!.request;
  purchase.ordered(purchaseId, { orderId: "o1", lines, code, handOverId });
  const shop = new FakePurchases();
  shop.take(purchaseId, { id: "a_1", orderId: "o1", method: "page", state: State.PAID, lines, code, handOverId });
  const shopFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string, init?: RequestInit) =>
    (await shop.fetch(String(input).split("/").at(-1)!, init)) ?? shopFetch(input, init)) as typeof fetch;
}

const roots: Array<{ unmount: () => void }> = [];
let checks: string[] = [];
let purchases: { couponCode?: string }[] = [];
let answer: () => Response | Promise<Response>;
let delivery: { amount: number; [field: string]: unknown } | null = null;
/** The discounts of the cart when the server takes the code: it then names both totals (`price`). */
let taken: { kind: string; minor: number; code?: string; name?: string }[] | undefined;
let struck: typeof taken = [];
let withoutCode: { totalMinor: number; deliveryMinor: number } | undefined;
/** What the server says is missing until the code works with every way to deliver. */
let toCode: number | undefined;
let deliveryAnswer: (() => Response | Promise<Response>) | undefined;
const lato = (minor = 500) => ({ kind: "coupon", minor, code: "lato" });
/** The prices of the delivery that were asked for: the code sent with each. */
let deliveryAsked: (string | undefined)[] = [];
/** Who asked for the last of them. */
let deliveryAskedBy: string | undefined;
/** The discounts of a signed-in buyer, and how often they were asked for. */
let ownDiscounts: () => Response | Promise<Response> = () => new Response("{}", { status: 404 });
let ownAsked = 0;
let exchangedWith: RequestCredentials | undefined;
const originalError = console.error;
const originalWarn = console.warn;

beforeEach(() => {
  resetTracker();
  forgetCart();
  page.win.localStorage.clear();
  page.win.sessionStorage.clear();
  page.win.localStorage.setItem("checkout", JSON.stringify({ products: [], country: "PL" }));
  useCheckoutStore.setState({ isCartVisible: false, numberOfProductsInCart: 0, notice: undefined });
  checks = [];
  purchases = [];
  answer = () => applied(500);
  delivery = null;
  taken = undefined;
  struck = [];
  withoutCode = undefined;
  toCode = undefined;
  product.variants[0]!.isDeliverable = false;
  deliveryAnswer = undefined;
  deliveryAsked = [];
  ownDiscounts = () => new Response("{}", { status: 404 });
  ownAsked = 0;
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/coupons/public/check")) {
      checks.push(url);
      return answer();
    }
    if (url.endsWith("/public-commerce/buy")) {
      purchases.push(JSON.parse(String(init?.body)));
      return json({ success: false, code: "internal", error: "x" }, 500);
    }
    if (url.includes("/public-commerce/products")) return json({ success: true, result: [product] });
    if (url.includes("/public-commerce/delivery")) {
      const asked = JSON.parse(String(init?.body)) as { couponCode?: string; sessionToken?: string };
      deliveryAsked.push(asked.couponCode);
      deliveryAskedBy = asked.sessionToken;
      if (deliveryAnswer != null) return deliveryAnswer();
      const amount = delivery?.amount ?? 0;
      const price = taken && {
        totalMinor: 5000 + amount - taken.reduce((sum, { minor }) => sum + minor, 0),
        deliveryMinor: amount,
        from: delivery?.from,
        deliveryDiscountMinor: 0,
        missingMinor: toCode,
        withoutCode: withoutCode ?? { totalMinor: 5000 + amount, deliveryMinor: amount },
        discounts: { applied: taken, struck, customerWon: taken.some(({ kind }) => kind === "customer") },
      };
      return json({ success: true, delivery, ...(asked.couponCode != null && price ? { price } : {}) });
    }
    if (url.endsWith("/ExchangePanelSession")) {
      exchangedWith = init?.credentials;
      return json({ sessionToken: "own", expiresAt: String(Math.floor(Date.now() / 1000) + 3600), email: "a@b.pl" });
    }
    if (url.endsWith("/GetCartDiscountContext")) {
      ownAsked++;
      return ownDiscounts();
    }
    if (url.includes("/public-commerce/countries")) return json([{ name: "Polska", code: "PL" }]);
    if (url.includes("/public-commerce/payment-methods")) return json({ success: true, choice: null });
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
  page.win.document.body.innerHTML = "";
  visit("/");
  resetTracker();
});

const visit = (address: string) => page.win.history.replaceState(null, "", address);
/** In ten turns: one answer starts the next question, and on a busy machine one long timer lets them all wait behind it. */
const wait = (ms: number) =>
  React.act(async () => {
    for (let turn = 0; turn < 10; turn++) await new Promise((r) => setTimeout(r, ms / 10));
  });
/** For what the clock brings: up to 8 seconds. The assertion after it says what is missing. */
const until = async (isThere: () => boolean) => {
  for (let tries = 0; tries < 80 && !isThere(); tries++) await wait(100);
  await wait(60);
};
const $ = (selector: string) => page.win.document.querySelector(selector);
const text = (selector: string) => $(selector)?.textContent?.replace(/\u00a0/g, " ") ?? null;
const total = () => text('[data-bitsnap-checkout-slot="totalValue"]');
const line = () => text('[data-bitsnap-checkout-discount="applied"]');
/** What the sentence of the code shows; `spoken`: what a screen reader hears on top of it. */
const message = () => $(".bsc-coupon-note")?.firstChild?.textContent?.replace(/\u00a0/g, " ") ?? null;
const spoken = () => text('.bsc-coupon-note [data-bitsnap-checkout-part="sr"]')?.trim() ?? null;
const stored = () => JSON.parse(page.win.localStorage.getItem("checkout") ?? "{}") as { couponCode?: string; products?: unknown[] };
const action = (name: string) => $(`[data-bitsnap-checkout-action="${name}"]`) as HTMLButtonElement | null;
const removeButton = () => action("couponRemove");
const press = (name: string) => React.act(async () => action(name)!.click());
const region = () => $('[data-bitsnap-checkout-part="coupon"] [role="status"]');
/** The action that has the focus. A name, not the element: a failed comparison would print the whole page. */
const focused = () => page.win.document.activeElement?.getAttribute("data-bitsnap-checkout-action") ?? page.win.document.activeElement?.outerHTML.slice(0, 200);
const label = () => text('[data-bitsnap-checkout-slot="totalLabel"]');
const withDelivery = () => text('[data-bitsnap-checkout-part="total-with-delivery"]') || null;
/** The amounts on screen that wait for the server. */
const bars = () => page.win.document.querySelectorAll(".bsc-amount-wait").length;
const status = () => $('[data-bitsnap-checkout-part="coupon"]')?.getAttribute("data-bitsnap-checkout-coupon");
/** A cart whose product is sent, so its delivery price is asked for. */
async function openSentCart() {
  product.variants[0]!.isDeliverable = true;
  await openCart();
}
const comeBack = () => React.act(async () => void page.win.document.dispatchEvent(new page.win.Event("visibilitychange", { bubbles: true })));

async function mount(props: { couponLinks?: boolean } = {}) {
  const container = page.win.document.createElement("div");
  page.win.document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await React.act(async () => root.render(<BitsnapCheckout projectID={TEST_KEY} locale="pl-PL" analytics={false} {...props} />));
}
async function closePage() {
  await React.act(async () => roots.splice(0).forEach((root) => root.unmount()));
  page.win.document.body.innerHTML = "";
  useCheckoutStore.setState({ isCartVisible: false });
}
async function openCart() {
  await mount();
  await React.act(async () => void (await Bitsnap.addProductToCart("var1", 2)));
  await React.act(async () => Bitsnap.showCart());
  await wait(60);
}
/** What the script of Google Pay puts in the cart: a button that shows, or one that is not ready. */
const addGooglePay = (state = "") =>
  React.act(async () => {
    const button = page.win.document.createElement("div");
    button.className = `google-pay-button-container ${state}`;
    button.append("G Pay");
    $("[data-bitsnap-checkout-wallets]")!.append(button);
  });

describe("a coupon link and the cart", () => {
  it("keeps the code and shows the discount of exactly this cart", async () => {
    visit("/?coupon=lato&ref=ola");
    await openCart();
    assert.equal(stored().couponCode, "lato");
    const asked = new URL(checks[0]!);
    assert.equal(asked.pathname, `/api/integrations/${TEST_KEY}/coupons/public/check`);
    assert.equal(asked.searchParams.get("items"), "var1,2");
    assert.equal(line(), "Kod LATO\u22125,00 zł");
    assert.equal(total(), "45,00 zł");
    assert.equal(label(), "Produkty po rabacie:");
  });

  it("says the total with the delivery when its price is known, and no more than that", async () => {
    const sent = { amount: 1299, currency: "PLN", from: false, free: false, pickupOnly: false };
    const cases: [typeof delivery, string | null][] = [
      [sent, "Razem z dostawą: 57,99 zł"],
      [{ ...sent, from: true }, "Razem z dostawą od: 57,99 zł"],
      [{ ...sent, amount: 0, free: true }, "Razem z dostawą: 45,00 zł"],
      [null, null],
    ];
    for (const [price, expected] of cases) {
      page.win.localStorage.setItem("checkout", JSON.stringify({ products: [], country: "PL" }));
      delivery = price;
      taken = [lato()];
      visit("/?coupon=lato");
      await openSentCart();
      assert.equal(withDelivery(), expected);
      // One strongest number: what the buyer pays.
      const isSmall = $('[data-bitsnap-checkout-slot="totalValue"]')!.hasAttribute("data-bitsnap-checkout-secondary");
      assert.equal(isSmall, expected != null);
      await closePage();
      forgetCart();
    }
  });

  it("keeps the whole amount in its place when the code comes off: 45 without the delivery would look cheaper", async () => {
    delivery = { amount: 1299, currency: "PLN", from: false, free: false, pickupOnly: false };
    taken = [lato()];
    page.win.localStorage.setItem("checkout", JSON.stringify({ products: [], country: "PL" }));
    visit("/?coupon=lato");
    await openSentCart();
    assert.equal(withDelivery(), "Razem z dostawą: 57,99 zł");
    await press("couponRemove");
    await wait(30);
    assert.equal(withDelivery(), "Razem z dostawą: 62,99 zł");
    assert.equal(text('[data-bitsnap-checkout-slot="totalLabel"]'), "Produkty:");
  });

  it("sends the code it shows with the purchase, and none after it was taken off", async () => {
    visit("/?coupon=lato");
    await openCart();
    lookAtCart();
    const pay = () => ($('[data-bitsnap-checkout-slot="checkoutButton"]') as HTMLButtonElement).click();
    await React.act(async () => pay());
    await wait(60);
    await React.act(async () => removeButton()!.click());
    await React.act(async () => pay());
    await wait(60);
    assert.deepEqual(purchases.map((purchase) => purchase.couponCode), ["lato", undefined]);
  });

  it("asks nothing and shows nothing without a code", async () => {
    await openCart();
    assert.equal(checks.length, 0);
    assert.equal(removeButton(), null);
    assert.equal(total(), "50,00 zł");
  });

  it("does not show the old amount for a changed cart", async () => {
    visit("/?coupon=lato");
    await openCart();
    let release!: (response: Response) => void;
    answer = () => new Promise<Response>((resolve) => (release = resolve));
    await React.act(async () => void (await Bitsnap.addProductToCart("var1", 1)));
    await wait(400);
    // No saving that nobody has confirmed for these three pieces: the lines stay, and bars stand in for their amounts.
    assert.equal(line(), "Kod LATO…");
    assert.deepEqual([label(), total()], ["Produkty po rabacie:", "…"]);
    assert.equal(spoken(), "Sprawdzamy kod LATO…");
    assert.ok(region()!.hasAttribute("data-hidden"), "the line of the code says it to the eye");
    assert.equal(bars(), 2);
    await React.act(async () => release(applied(750)));
    await wait(30);
    assert.deepEqual([line(), total(), bars()], ["Kod LATO\u22127,50 zł", "67,50 zł", 0]);
    assert.ok($('[data-bitsnap-checkout-slot="totalValue"] .bsc-amount-in'), "the new amount fades in");
  });

  it("keeps the places of the amounts while the price is asked, from the first time on", async () => {
    delivery = { amount: 1299, currency: "PLN", from: false, free: false, pickupOnly: false };
    taken = [lato()];
    let release!: (response: Response) => void;
    const ask = () => new Promise<Response>((resolve) => (release = resolve));
    answer = ask;
    visit("/?coupon=lato");
    await openSentCart();
    // Nobody knows yet whether the code works.
    assert.deepEqual([message(), line(), label()], ["Sprawdzamy kod LATO…", null, "Produkty:"]);
    assert.deepEqual([total(), withDelivery()], ["…", "Razem z dostawą: …"]);
    await React.act(async () => release(applied(500)));
    await wait(60);
    assert.deepEqual([total(), withDelivery(), bars()], ["45,00 zł", "Razem z dostawą: 57,99 zł", 0]);

    await comeBack();
    await wait(30);
    assert.deepEqual([line(), total(), withDelivery()], ["Kod LATO…", "…", "Razem z dostawą: …"]);
    // The delivery is asked about after the code: no amount shows before both are known.
    let releaseDelivery!: (response: Response) => void;
    deliveryAnswer = () => new Promise<Response>((resolve) => (releaseDelivery = resolve));
    await React.act(async () => release(applied(500)));
    await wait(60);
    assert.deepEqual([total(), withDelivery()], ["…", "Razem z dostawą: …"]);
    await React.act(async () => releaseDelivery(json({}, 500)));
    await wait(60);
    assert.equal(bars(), 0, "an answer that fails leaves no bar");

    // Taken off by a guest: the products cost what their lines say, only the delivery waits.
    await press("couponRemove");
    await wait(10);
    assert.equal(total(), "50,00 zł");
  });

  it("says why a code takes nothing off, at the normal price", async () => {
    const cases: [object, RegExp][] = [
      [{ status: "refused" }, /Nie możemy teraz użyć kodu LATO/],
      [{ status: "refused", reason: "products" }, /tylko na wybrane produkty/],
      [
        { status: "waiting", reason: "minimum", minimumMinor: 10000, missingMinor: 5000, deliveryCounts: true, currency: "PLN" },
        /^Kod LATO działa przy zamówieniu od 100,00 zł\. Do rabatu brakuje 50,00 zł\. To kwota przed dostawą\. Jej koszt też się liczy\.$/,
      ],
      [{ status: "waiting", reason: "delivery" }, /gdy wybierzesz płatną dostawę/],
      [{ status: "waiting", reason: "email" }, /adresów e-mail/],
      [{ status: "waiting", reason: "club" }, /członków klubu/],
      [{ status: "something-new" }, /Sprawdzimy go przy płatności/],
    ];
    for (const [cart, expected] of cases) {
      page.win.localStorage.setItem("checkout", JSON.stringify({ products: [], country: "PL" }));
      answer = () => json({ isValid: true, cart });
      visit("/?coupon=lato");
      await openCart();
      assert.match(message() ?? "", expected);
      assert.equal(line(), null);
      assert.equal(total(), "50,00 zł");
      assert.equal(label(), "Produkty:");
      await closePage();
    }
  });

  it("counts a known delivery price to what the cart lacks", async () => {
    // The server tells what is enough whichever way the buyer picks, or nothing when it does not know.
    const cases: [number, number | undefined, RegExp][] = [
      [5000, 3701, /Do rabatu brakuje 37,01 zł, licząc z dostawą\.$/],
      [5000, 5000, /Do rabatu brakuje 50,00 zł\. To kwota przed dostawą\. Jej koszt też się liczy\.$/],
      [5000, undefined, /działa przy zamówieniu od 100,00 zł\.$/],
    ];
    taken = [];
    for (const [missingMinor, enough, expected] of cases) {
      toCode = enough;
      page.win.localStorage.setItem("checkout", JSON.stringify({ products: [], country: "PL" }));
      delivery = { amount: 1299, currency: "PLN", from: false, free: false, pickupOnly: false };
      answer = () =>
        json({ isValid: true, cart: { status: "waiting", reason: "minimum", minimumMinor: 5000 + missingMinor, missingMinor, deliveryCounts: true, currency: "PLN" } });
      visit("/?coupon=lato");
      await openSentCart();
      assert.match(message() ?? "", expected);
      await closePage();
      forgetCart();
    }
  });

  it("checks the code again when the buyer comes back, and shows no old saving meanwhile", async () => {
    visit("/?coupon=lato");
    await openCart();
    assert.equal(total(), "45,00 zł");
    let release!: (response: Response) => void;
    answer = () => new Promise<Response>((resolve) => (release = resolve));
    await comeBack();
    await wait(30);
    assert.equal(status(), "checking");
    assert.equal(line(), "Kod LATO…");
    assert.equal(total(), "…");
    await React.act(async () => release(json({ isValid: true, cart: { status: "refused" } })));
    await wait(30);
    assert.equal(status(), "refused");
    assert.equal(total(), "50,00 zł");
  });

  it("checks the code again when it ends", async () => {
    // One to two seconds from now: the first look comes before the end.
    answer = () =>
      json({ isValid: true, expiresAt: Math.ceil(Date.now() / 1000) + 1, cart: { status: "applied", code: "lato", discountMinor: 500 } });
    visit("/?coupon=lato");
    await openCart();
    assert.equal(total(), "45,00 zł");
    answer = () => json({ isValid: false, cart: { status: "refused" } });
    await until(() => status() === "refused");
    assert.equal(status(), "refused");
    assert.equal(total(), "50,00 zł");
  });

  it("checks a code that was brought back, it may have ended meanwhile", async () => {
    visit("/?coupon=lato");
    await openCart();
    await press("couponRemove");
    answer = () => json({ isValid: true, cart: { status: "refused" } });
    await press("couponRestore");
    await wait(60);
    assert.equal(status(), "refused");
    assert.equal(total(), "50,00 zł");
  });

  it("takes nothing off a cart with other prices than the server counted", async () => {
    for (const other of [{ itemsMinor: 9900 }, { itemsMinor: 5000, itemsCurrency: "EUR" }]) {
      page.win.localStorage.setItem("checkout", JSON.stringify({ products: [], country: "PL" }));
      answer = () => json({ isValid: true, cart: { status: "applied", code: "lato", discountMinor: 500, ...other } });
      visit("/?coupon=lato");
      await openCart();
      assert.equal(status(), "unchecked");
      assert.equal(total(), "50,00 zł");
      await closePage();
    }
  });

  it("gives up on a server that never answers", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    globalThis.fetch = ((_: string, init: RequestInit) =>
      new Promise((_resolve, reject) => init.signal!.addEventListener("abort", () => reject(new Error("aborted"))))) as typeof fetch;
    const asked = coupons.fetchCartCoupon({ host: "https://shop.test", projectID: "p", code: "lato", items: [{ productId: "var1", quantity: 1 }] });
    t.mock.timers.tick(8000);
    assert.equal(await asked, null);
  });

  it("says that the express buttons do not use a code that needs the buyer's e-mail", async () => {
    const note = () => text('[data-bitsnap-checkout-notice="wallets-without-coupon"]');
    for (const [cart, expected] of [
      [{ status: "waiting", reason: "email" }, "Kod LATO nie działa z tymi przyciskami. Żeby z niego skorzystać, przejdź do kasy."],
      [{ status: "waiting", reason: "club" }, "Kod LATO nie działa z tymi przyciskami. Żeby z niego skorzystać, przejdź do kasy."],
      [{ status: "applied", discountMinor: 500 }, null],
    ] as const) {
      page.win.localStorage.setItem("checkout", JSON.stringify({ products: [], country: "PL" }));
      answer = () => json({ isValid: true, cart });
      visit("/?coupon=lato");
      await openCart();
      await addGooglePay();
      assert.equal(note(), expected);
      const buttons = $("[data-bitsnap-checkout-wallets]")!;
      assert.equal(buttons.getAttribute("aria-describedby") != null, expected != null);
      await closePage();
    }
  });

  it("has no express buttons with a code while no country is chosen: the delivery is still to come", async () => {
    const usual = globalThis.fetch;
    // The cart cannot choose one by itself either.
    globalThis.fetch = (async (input: string, init?: RequestInit) =>
      String(input).includes("/public-commerce/countries") ? json({}, 500) : usual(input, init)) as typeof fetch;
    delivery = { amount: 1299, currency: "PLN", from: false, free: false, pickupOnly: false };
    taken = [lato()];
    for (const [country, seen] of [["", ["applied", null, true]], ["PL", ["applied", "Razem z dostawą: 57,99 zł", false]]] as const) {
      page.win.localStorage.setItem("checkout", JSON.stringify({ products: [], country }));
      visit("/?coupon=lato");
      await openSentCart();
      assert.deepEqual([status(), withDelivery(), $("[data-bitsnap-checkout-wallets]") == null], seen);
      await closePage();
      forgetCart();
    }
  });

  it("never replaces a code the buyer typed, also the one a link gave before", async () => {
    const cart = { read: () => stored().couponCode, write: (code: string | undefined) => provider.storedCoupon.write(code) };
    visit("/?coupon=lato");
    link.adoptLinkCoupon(TEST_KEY, cart);
    const type = (before: string | undefined, code: string | undefined) => {
      cart.write(code);
      link.ownCartCoupon(TEST_KEY, before, code);
    };
    type("lato", "lato");
    visit("/?coupon=zima");
    link.adoptLinkCoupon(TEST_KEY, cart);
    assert.equal(stored().couponCode, "lato");
    // An old link ends, a typed code does not.
    const mark = JSON.parse(page.win.localStorage.getItem("bitsnap_link_coupon_cart")!);
    page.win.localStorage.setItem("bitsnap_link_coupon_cart", JSON.stringify({ ...mark, at: 0 }));
    visit("/");
    link.adoptLinkCoupon(TEST_KEY, cart);
    assert.equal(stored().couponCode, "lato");
    // Another code, or none, typed over a link's: the link's does not come back with a reload.
    for (const typed of ["moj", undefined]) {
      page.win.localStorage.setItem("checkout", JSON.stringify({ products: [], country: "PL" }));
      page.win.localStorage.removeItem("bitsnap_link_coupon_cart");
      visit("/?coupon=lato");
      link.adoptLinkCoupon(TEST_KEY, cart);
      type("lato", typed);
      link.adoptLinkCoupon(TEST_KEY, cart);
      assert.equal(stored().couponCode, typed);
      assert.equal(page.win.location.search, "");
    }
  });

  it("promises nothing when the check fails", async () => {
    answer = () => json({ error: "rate_limited" }, 429);
    visit("/?coupon=lato");
    await openCart();
    assert.match(message() ?? "", /Nie udało się teraz sprawdzić kodu LATO/);
    assert.equal(total(), "50,00 zł");
    assert.equal(stored().couponCode, "lato");
    answer = () => applied(500);
    action("couponRetry")!.focus();
    await press("couponRetry");
    await wait(60);
    assert.equal(total(), "45,00 zł");
    assert.equal(focused(), "couponRemove");
  });

  it("reads a success out in the region that was there before it", async () => {
    let release!: (response: Response) => void;
    answer = () => new Promise<Response>((resolve) => (release = resolve));
    visit("/?coupon=lato");
    await openCart();
    const before = region();
    assert.equal(before?.textContent, "Sprawdzamy kod LATO…");
    await React.act(async () => release(applied(500)));
    await wait(30);
    assert.ok(region() === before);
    assert.equal(spoken(), "Kod LATO obniża cenę o 5,00 zł. Produkty po rabacie: 45,00 zł");
  });

  it("brings the code back right after the buyer took it off", async () => {
    visit("/?coupon=lato");
    await openCart();
    const told: unknown[] = [];
    page.win.addEventListener(link.LINK_COUPON_RESTORED_EVENT, (event) => told.push((event as CustomEvent).detail));
    await press("couponRemove");
    await press("couponRestore");
    await wait(60);
    assert.equal(stored().couponCode, "lato");
    assert.equal(total(), "45,00 zł");
    assert.deepEqual(told, [{ projectID: TEST_KEY, code: "lato" }]);
    assert.equal(link.isLinkCoupon(TEST_KEY, "lato"), true);
    assert.equal(focused(), "couponRemove");
  });

  it("leaves a code of the site and a parameter of the site alone", async () => {
    const own = () => page.win.localStorage.setItem("checkout", JSON.stringify({ products: [], country: "PL", couponCode: "own" }));
    own();
    visit("/?coupon=lato");
    await openCart();
    assert.equal(stored().couponCode, "own");
    const told: unknown[] = [];
    page.win.addEventListener(link.LINK_COUPON_REMOVED_EVENT, () => told.push(1));
    await press("couponRemove");
    assert.equal(page.win.location.search, "?coupon=lato");
    assert.deepEqual(told, []);
    await closePage();
    page.win.localStorage.setItem("checkout", JSON.stringify({ products: [], country: "PL" }));
    await mount({ couponLinks: false });
    assert.equal(stored().couponCode, undefined);
    assert.equal(page.win.location.search, "?coupon=lato");
  });

  it("takes the code off for good, tells the page and keeps the focus", async () => {
    visit("/?coupon=lato&ref=ola");
    page.win.sessionStorage.setItem(`bitsnap_link_coupon:${TEST_KEY}`, "lato");
    await openCart();
    const told: unknown[] = [];
    page.win.addEventListener(link.LINK_COUPON_REMOVED_EVENT, (event) => told.push((event as CustomEvent).detail));
    await React.act(async () => removeButton()!.click());
    assert.equal(stored().couponCode, undefined);
    assert.equal(total(), "50,00 zł");
    assert.equal(page.win.location.search, "?ref=ola");
    assert.equal(page.win.sessionStorage.getItem(`bitsnap_link_coupon:${TEST_KEY}`), null);
    assert.deepEqual(told, [{ projectID: TEST_KEY }]);
    assert.equal(message(), "Kod LATO usunięty. Kupisz w zwykłej cenie.");
    assert.equal(focused(), "couponRestore");
  });

  it("lets go of an old link, not of a visit in another tab or of a code the shop put in", () => {
    const cart = { code: "lato" as string | undefined };
    const store = { read: () => cart.code, write: (code: string | undefined) => void (cart.code = code) };
    const mark = (at: number, code = "lato") =>
      page.win.localStorage.setItem("bitsnap_link_coupon_cart", JSON.stringify({ projectID: TEST_KEY, code, at }));
    mark(Date.now() - 60_000);
    link.adoptLinkCoupon(TEST_KEY, store);
    assert.equal(cart.code, "lato");
    mark(Date.now() - link.LINK_COUPON_MAX_AGE_MS - 1);
    link.adoptLinkCoupon("other-shop", store);
    assert.equal(cart.code, "lato");
    link.adoptLinkCoupon(TEST_KEY, store);
    assert.equal(cart.code, undefined);
    cart.code = "own";
    mark(0);
    link.adoptLinkCoupon(TEST_KEY, store);
    assert.equal(cart.code, "own");
  });

  it("does not use the code again after a paid order", async () => {
    visit("/?coupon=lato");
    await mount();
    await React.act(async () => void (await Bitsnap.addProductToCart("var1", 2)));
    payOrder(provider.getCartLines(), "lato");
    const told: unknown[] = [];
    page.win.addEventListener(link.LINK_COUPON_REMOVED_EVENT, () => told.push(1));
    await React.act(async () => void (await provider.purchaseOf().look()));
    assert.deepEqual(stored().products, []);
    assert.equal(stored().couponCode, undefined);
    assert.equal(page.win.localStorage.getItem("bitsnap_link_coupon_cart"), null);
    // They bought with it, they did not change their mind.
    assert.deepEqual(told, []);
  });

  describe("a code another tab paid with", () => {
    const PAID = `bitsnap_paid_coupon:${TEST_KEY}`;
    const code = () => page.win.sessionStorage.getItem(`bitsnap_link_coupon:${TEST_KEY}`);
    const paidElsewhere = (at: number) => {
      const newValue = JSON.stringify({ code: "LATO", at });
      page.win.localStorage.setItem(PAID, newValue);
      // The other tab took it out of the cart, which all tabs share.
      page.win.localStorage.setItem("checkout", JSON.stringify({ products: [], country: "PL" }));
      page.win.localStorage.removeItem("bitsnap_link_coupon_cart");
      return newValue;
    };
    let arrival = { type: "navigate", at: 0 };
    const { getEntriesByType } = performance;
    beforeEach(() => {
      performance.getEntriesByType = (() => [{ type: arrival.type }]) as never;
      Object.defineProperty(performance, "timeOrigin", { configurable: true, get: () => arrival.at });
      arrival = { type: "navigate", at: Date.now() };
      visit("/?coupon=lato&ref=ola");
    });
    afterEach(() => {
      performance.getEntriesByType = getEntriesByType;
      delete (performance as { timeOrigin?: number }).timeOrigin;
    });

    it("leaves an open page at once, with its address", async () => {
      await mount();
      assert.equal(code(), "lato");
      const newValue = paidElsewhere(Date.now() + 1);
      page.win.dispatchEvent(new page.win.StorageEvent("storage", { key: PAID, newValue }));
      assert.equal(code(), null);
      assert.equal(page.win.location.search, "?ref=ola");
    });

    it("does not come back with a reload or the way back, and does with the link pressed again", async () => {
      for (const type of ["reload", "back_forward", "navigate"]) {
        visit("/?coupon=lato&ref=ola");
        arrival = { type: "navigate", at: Date.now() };
        await mount();
        await closePage();
        paidElsewhere(Date.now() + 1);
        arrival = { type, at: Date.now() + 5 };
        await mount();
        assert.equal(stored().couponCode, type === "navigate" ? "lato" : undefined, type);
        assert.equal(page.win.location.search, type === "navigate" ? "?coupon=lato&ref=ola" : "?ref=ola");
        await closePage();
        page.win.localStorage.removeItem(PAID);
        page.win.sessionStorage.clear();
      }
    });

    it("is the code the order was made with, not the one of a visit that came while the bank confirmed it", async () => {
      await mount();
      payOrder([], "lato");
      await closePage();
      const [{ at }] = Object.values(JSON.parse(page.win.localStorage.getItem("bitsnap-handed")!)) as [{ at: number }];
      await provider.purchaseOf().look();
      assert.deepEqual(JSON.parse(page.win.localStorage.getItem(PAID)!), { code: "lato", at });
      page.win.sessionStorage.clear();
      visit("/?coupon=lato");
      arrival = { type: "navigate", at: at + 1 };
      await mount();
      arrival = { type: "reload", at: at + 2 };
      await closePage();
      await mount();
      assert.deepEqual([stored().couponCode, code(), page.win.location.search], ["lato", "lato", "?coupon=lato"]);
    });

    it("stays used when an earlier order with it is confirmed later", () => {
      link.rememberPaidCoupon(TEST_KEY, "lato", 200);
      link.rememberPaidCoupon(TEST_KEY, "LATO", 100);
      assert.equal(JSON.parse(page.win.localStorage.getItem(PAID)!).at, 200);
      link.rememberPaidCoupon(TEST_KEY, "zima", 100);
      assert.deepEqual(JSON.parse(page.win.localStorage.getItem(PAID)!), { code: "zima", at: 100 });
    });

    it("a visit through the link after the order was made stays, also when the bank confirms the order later", async () => {
      await mount();
      await closePage();
      const ordered = Date.now() + 5;
      arrival = { type: "navigate", at: ordered + 5 };
      await mount();
      await closePage();
      paidElsewhere(ordered);
      arrival = { type: "reload", at: ordered + 9 };
      await mount();
      assert.deepEqual([code(), page.win.location.search], ["lato", "?coupon=lato&ref=ola"]);
    });
  });

  it("tells the page what was paid once the cart is written, and keeps a code that came after the order", async () => {
    for (const [inCart, left] of [["lato", undefined], ["zima", "zima"]] as const) {
      page.win.localStorage.clear();
      page.win.localStorage.setItem("checkout", JSON.stringify({ products: [], country: "PL" }));
      visit("/?coupon=lato");
      await mount();
      await React.act(async () => void (await Bitsnap.addProductToCart("var1", 2)));
      payOrder(provider.getCartLines(), "lato");
      if (inCart !== "lato") {
        // Another link, opened while the payment was on its way.
        visit(`/?coupon=${inCart}`);
        link.adoptLinkCoupon(TEST_KEY, provider.storedCoupon);
      }
      const told: unknown[] = [];
      const listen = (event: Event) => told.push([(event as CustomEvent).detail, stored().couponCode, stored().products]);
      page.win.addEventListener(link.CART_PAID_EVENT, listen);
      await React.act(async () => void (await provider.purchaseOf().look()));
      page.win.removeEventListener(link.CART_PAID_EVENT, listen);
      const [{ at }] = Object.values(JSON.parse(page.win.localStorage.getItem("bitsnap-handed")!)) as [{ at: number }];
      assert.deepEqual(told, [[{ projectID: TEST_KEY, code: "lato", at }, left, []]]);
      await closePage();
    }
  });

  it("asks for the delivery of the cart with the code, once the code is known, and again when it takes off another amount", async () => {
    delivery = { amount: 1299, currency: "PLN", from: false, free: false, pickupOnly: false };
    taken = [lato()];
    let release!: (response: Response) => void;
    answer = () => new Promise<Response>((resolve) => (release = resolve));
    visit("/?coupon=lato");
    await openSentCart();
    assert.deepEqual(deliveryAsked, [], "no price for a cart whose price nobody knows");
    await React.act(async () => release(applied(500)));
    await wait(30);
    assert.equal(withDelivery(), "Razem z dostawą: 57,99 zł");
    assert.equal(deliveryAsked.length, 1);

    // The same code takes off less now: "free over X" can change with it.
    answer = () => applied(300);
    taken = [lato(300)];
    delivery = { amount: 0, currency: "PLN", from: false, free: true, pickupOnly: false };
    await comeBack();
    await wait(60);
    assert.equal(withDelivery(), "Razem z dostawą: 47,00 zł");
    assert.equal(deliveryAsked.length, 2);
  });

  it("asks for all the prices of a signed-in buyer again, and shows none of the old ones meanwhile", async () => {
    page.win.localStorage.setItem(panelSessionKey(TEST_KEY, "https://bitsnap.pl"), "panel-access-token");
    const context = (own: number) =>
      json({
        currency: "PLN",
        itemsSubtotalMinor: "5000",
        authenticated: true,
        customerDiscountsAvailable: true,
        discountOutcome: {
          applied: [{ kind: "customer", minor: String(own), id: "r1", bp: 1000 }],
          struck: [{ kind: "coupon", minor: "300", code: "lato" }],
          customerWon: true,
        },
        productsAfterDiscountsMinor: String(5000 - own),
      });
    delivery = { amount: 1299, currency: "PLN", from: false, free: false, pickupOnly: false };
    answer = () => applied(300);
    ownDiscounts = () => context(500);
    const ownWins = (minor: number) => {
      taken = [{ kind: "customer", minor, bp: 1000 } as never];
      struck = [lato(300)];
    };
    ownWins(500);
    visit("/?coupon=lato");
    await openSentCart();
    assert.equal(status(), "listed");
    assert.equal(withDelivery(), "Razem z dostawą: 57,99 zł");
    assert.match(spoken() ?? "", /^Rabat dla Ciebie −10%: oszczędzasz 5,00 zł\. Kod LATO nie łączy się z tym rabatem\. Razem z dostawą: 57,99 zł$/);

    // The code answers first; the buyer's own discount is still the old one.
    let release!: (response: Response) => void;
    ownDiscounts = () => new Promise<Response>((resolve) => (release = resolve));
    await comeBack();
    await wait(60);
    assert.equal(ownAsked, 2);
    assert.deepEqual([status(), label(), total(), withDelivery(), line()], [
      "checking",
      "Produkty po rabacie:",
      "…",
      "Razem z dostawą: …",
      "Rabat dla Ciebie −10%…",
    ]);
    ownWins(700);
    await React.act(async () => release(context(700)));
    await wait(60);
    assert.equal(withDelivery(), "Razem z dostawą: 55,99 zł");
    // The server is told who asks: it knows that the code loses and does not count to "free delivery over X".
    assert.deepEqual([deliveryAsked, deliveryAskedBy], [["lato", "lato"], "own"]);

    // Taken off: their own discount stays, so this is not "the regular price".
    ownDiscounts = () => context(700);
    await press("couponRemove");
    await wait(60);
    assert.equal(message(), "Kod LATO usunięty. Rabat dla Ciebie −10%: oszczędzasz 7,00 zł.");
    assert.equal(total(), "43,00 zł");
  });

  describe("a signed-in buyer whose answer has the code", () => {
    const member = (coupon: object | undefined, applied: object[], after: number) =>
      json({
        currency: "PLN",
        itemsSubtotalMinor: "5000",
        authenticated: true,
        discountOutcome: { applied },
        productsAfterDiscountsMinor: String(after),
        coupon,
      });
    const club = { kind: "club", minor: "250", name: "Herbaciarnia" };
    const code = { kind: "coupon", minor: "475", code: "lato" };
    const inSeconds = (seconds: number) => String(Math.ceil(Date.now() / 1000) + seconds);
    const note = () => text('[data-bitsnap-checkout-notice="wallets-without-coupon"]');
    const confirm = () => text('[data-bitsnap-checkout-notice="confirm-email-at-checkout"]');
    beforeEach(() => {
      page.win.localStorage.setItem(panelSessionKey(TEST_KEY, "https://bitsnap.pl"), "panel-access-token");
      delivery = { amount: 1500, currency: "PLN", from: false, free: false, pickupOnly: false };
      // The public answer knows no buyer: whatever it says is not about them.
      answer = () => json({ isValid: true, expiresAt: Number(inSeconds(0)), cart: { status: "waiting", reason: "club" } });
    });

    it("believes that answer alone, and tells that the express buttons do not know the buyer", async () => {
      ownDiscounts = () => member({ status: "applied", needsVerifiedBuyer: true }, [code], 4525);
      taken = [lato(475)];
      visit("/?coupon=lato");
      await openSentCart();
      assert.deepEqual([status(), total(), withDelivery()], ["listed", "45,25 zł", "Razem z dostawą: 60,25 zł"]);
      const prices = " bez kodu: 65,00 zł. Z kodem w kasie: 60,25 zł.";
      // The buttons come one by one, each when its provider is ready: until then there is nothing to say about them.
      assert.equal(note(), null);
      await addGooglePay("not-ready");
      assert.equal(note(), null);
      await React.act(async () => $(".google-pay-button-container")!.classList.remove("not-ready"));
      assert.equal(note(), `Google Pay${prices}`);

      // Asked again when the buyer comes back: the buttons are inert, and what was said about them stays.
      const known = ownDiscounts;
      let release!: () => void;
      ownDiscounts = () => new Promise((resolve) => (release = () => resolve(known())));
      const inert = () => $("[data-bitsnap-checkout-wallets]")?.getAttribute("aria-disabled");
      assert.equal(inert(), null);
      await comeBack();
      // The answer is held, so this state stays until `release`.
      await wait(60);
      assert.deepEqual([status(), inert(), note()], ["checking", "true", `Google Pay${prices}`]);
      await React.act(async () => release());
      await wait(60);
      assert.deepEqual([status(), inert(), note()], ["listed", null, `Google Pay${prices}`]);
      assert.equal(checks.length, 0);
      assert.equal(exchangedWith, "same-origin");
    });

    it("names the whole of a code that lowers the delivery as well: what the server says, next to the full price", async () => {
      ownDiscounts = () => member({ status: "applied" }, [club, code], 4275);
      deliveryAnswer = () =>
        json({
          success: true,
          delivery,
          price: {
            totalMinor: 5625,
            deliveryMinor: 1500,
            deliveryDiscountMinor: 150,
            withoutCode: { totalMinor: 6250, deliveryMinor: 1500 },
            discounts: { applied: [{ ...club, minor: 250 }, lato(625)], struck: [], customerWon: false },
          },
        });
      visit("/?coupon=lato");
      await openSentCart();
      assert.deepEqual([status(), label(), total(), withDelivery()], ["listed", "Produkty:", "50,00 zł", "Razem z dostawą: 56,25 zł"]);
      assert.match(text('[data-bitsnap-checkout-slot="discounts"]') ?? "", /\u22126,25 zł/);
      assert.equal(text('[data-bitsnap-checkout-part="delivery"]'), "Dostawa 15,00 zł");
    });

    it("has no express buttons with a club discount next to the code: they would charge without the club", async () => {
      ownDiscounts = () => member({ status: "applied", needsVerifiedBuyer: true }, [club, code], 4275);
      visit("/?coupon=lato");
      await openSentCart();
      assert.deepEqual([total(), note(), $("[data-bitsnap-checkout-wallets]") == null], ["42,75 zł", null, true]);
    });

    it("says that the whole is dearer with the code, like a guest is told", async () => {
      const paid = { amount: 1500, currency: "PLN", from: false, free: false, pickupOnly: false, freeOver: { amount: 5000, missing: 475 } };
      delivery = { ...paid, ways: [{ name: "Kurier", amount: 1500, code: { extraMinor: 1025 } }] };
      ownDiscounts = () => member({ status: "applied" }, [club, code], 4275);
      taken = [{ ...club, minor: 250 }, lato(475)];
      withoutCode = { totalMinor: 4750, deliveryMinor: 0 };
      visit("/?coupon=lato");
      await openSentCart();
      assert.equal(region()?.textContent?.replace(/\u00a0/g, " "), "Bez kodu zapłacisz o 10,25 zł mniej: 47,50 zł. Razem z dostawą: 57,75 zł");
      assert.deepEqual([...region()!.querySelectorAll("strong")].map((amount) => amount.textContent?.replace(/\u00a0/g, " ")), ["10,25 zł", "47,50 zł"]);
      delivery = { ...paid, amount: 0, free: true, freeOver: { amount: 5000, missing: 0 } };
      ownDiscounts = () => member(undefined, [club], 4750);
      await press("couponRemove");
      await wait(60);
      assert.equal(withDelivery(), "Razem z dostawą: 47,50 zł");
    });

    it("tells the buyer to confirm the e-mail on the order page only where the server says so", async () => {
      ownDiscounts = () => member({ status: "applied" }, [club, code], 4275);
      visit("/?coupon=lato");
      await openSentCart();
      assert.equal(confirm(), null);
      const known = ownDiscounts;
      ownDiscounts = async () => json({ ...(await (await known()).json()), confirmsEmailAtCheckout: true });
      await comeBack();
      await wait(60);
      assert.equal(confirm(), "W kasie potwierdź swój e-mail, żeby zachować rabat.");
    });

    for (const [where, confirmsEmail, note] of [
      ["on the shop's own domain", true, "W kasie potwierdź swój e-mail, żeby zachować rabat."],
      ["on ours", undefined, null],
    ] as const) {
      it(`a code for members that begins to work with the delivery, ${where}: the price with it decides about the e-mail`, async () => {
        // The answer about the products alone: nothing applies yet, so nobody has to confirm anything.
        const minimum = { status: "waiting", reason: "minimum", minimumMinor: "6000", missingMinor: "1000", deliveryCounts: true, currency: "PLN", needsVerifiedBuyer: true };
        ownDiscounts = () => member(minimum, [], 5000);
        deliveryAnswer = () =>
          json({
            success: true,
            delivery: { amount: 1500, currency: "PLN", from: false, free: false, pickupOnly: false },
            price: {
              totalMinor: 6000,
              deliveryMinor: 1500,
              deliveryDiscountMinor: 0,
              withoutCode: { totalMinor: 6500, deliveryMinor: 1500 },
              discounts: { applied: [lato(500)], struck: [], customerWon: false },
              confirmsEmail,
            },
          });
        visit("/?coupon=lato");
        await openSentCart();
        assert.deepEqual([status(), withDelivery(), confirm()], ["listed", "Razem z dostawą: 60,00 zł", note]);
      });
    }

    it("asks again when the code ends, and then says that it does not work", async () => {
      ownDiscounts = () => member({ status: "applied", expiresAt: inSeconds(1), needsVerifiedBuyer: true }, [code], 4525);
      visit("/?coupon=lato");
      await openSentCart();
      assert.equal(status(), "listed");
      ownDiscounts = () => member({ status: "refused" }, [], 5000);
      await until(() => status() === "refused");
      assert.deepEqual([status(), total(), withDelivery(), note()], ["refused", "50,00 zł", "Razem z dostawą: 65,00 zł", null]);
    });

    it("names the product that stops the code", async () => {
      ownDiscounts = () => member({ status: "refused", reason: "products", productIds: ["var1"] }, [], 5000);
      visit("/?coupon=lato");
      await openSentCart();
      assert.match(message() ?? "", /^Kod LATO nie obejmuje produktu „.+”\. Usuń go z koszyka, żeby skorzystać ze zniżki\.$/);
    });

    it("asks the public check when the server is older and does not say", async () => {
      ownDiscounts = () => json({ authenticated: true, itemsSubtotalMinor: "0", productsAfterDiscountsMinor: "0" });
      answer = () => applied(500);
      taken = [lato()];
      visit("/?coupon=lato");
      await openSentCart();
      assert.deepEqual([status(), total(), withDelivery()], ["applied", "45,00 zł", "Razem z dostawą: 60,00 zł"]);
    });
  });

  it("says at once that it cannot check offline, and asks by itself when the network is back", async () => {
    const online = globalThis.fetch;
    visit("/?coupon=lato");
    await openCart();
    assert.equal(total(), "45,00 zł");
    globalThis.fetch = (() => Promise.reject(new TypeError("Failed to fetch"))) as typeof fetch;
    await React.act(async () => onlineManager.setOnline(false));
    await comeBack();
    await wait(60);
    assert.deepEqual([status(), total(), line()], ["unchecked", "50,00 zł", null]);
    await press("couponRetry");
    await wait(60);
    assert.equal(status(), "unchecked");
    globalThis.fetch = online;
    await React.act(async () => onlineManager.setOnline(true));
    await wait(60);
    assert.deepEqual([status(), total()], ["applied", "45,00 zł"]);
  });

  it("asks about a price the buyer chose only where the address can say it", () => {
    const tip = { productId: "tip", quantity: 1, amount: 700 };
    const mug = { productId: "var1", quantity: 1 };
    assert.equal(coupons.canCheckCoupon([tip, mug]), true);
    assert.equal(coupons.canCheckCoupon([mug, tip]), false);
    assert.equal(coupons.canCheckCoupon([]), false);
  });
});

process.on("exit", teardownReactPage);
