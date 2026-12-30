import assert from "node:assert/strict";
import { afterEach, before, beforeEach, describe, it } from "node:test";
import { create, fromBinary, toBinary, type DescMessage, type MessageInitShape } from "@bufbuild/protobuf";
import { setupReactPage, TEST_KEY } from "@/src/analytics/react-testing";
import {
  GetPreOrderDetailsRequestSchema,
  GetPreOrderDetailsResponseSchema,
  IsOneClickPaymentAvailableResponseSchema,
  OneClickAuthorizePaymentRequestSchema,
} from "src/gen/proto/public/v1/public_api_pb";
import { FakePurchases, readRequest } from "./purchase-testing";
import { State } from "./purchase";

/*
 * Apple Pay in the real cart, not the button alone: what a press does to the lines of the cart, and whether the text about
 * a payment that failed is still there when the cart has taken the button away.
 */

const page = setupReactPage();
const win = page.win as unknown as Record<string, unknown> & typeof page.win;

type Handler = (event: object) => Promise<void>;
let sheet: { states: string[]; oncancel: (event: object) => void } & Record<"onshippingcontactselected" | "onpaymentauthorized", Handler>;
class FakeApplePaySession {
  static STATUS_SUCCESS = 0;
  static STATUS_FAILURE = 1;
  static canMakePayments = () => true;
  static supportsVersion = () => true;
  constructor() {
    sheet = this as unknown as typeof sheet;
  }
  states: string[] = [];
  begin = () => void this.states.push("open");
  abort = () => void this.states.push("closed");
  completePayment = () => {};
  completeShippingContactSelection = () => {};
}
class FakeApplePayError {}
win.ApplePaySession = FakeApplePaySession;
Object.assign(globalThis, { ApplePaySession: FakeApplePaySession, ApplePayError: FakeApplePayError });

let React: typeof import("react");
let createRoot: typeof import("react-dom/client").createRoot;
let BitsnapCheckout: typeof import("./BitsnapCart.tsx").default;
let Bitsnap: typeof import("./methods.ts").Bitsnap;
let useCheckoutStore: typeof import("./state.ts").useCheckoutStore;
let purchaseOf: typeof import("./CartProvider.tsx").purchaseOf;

before(async () => {
  React = await import("react");
  createRoot = (await import("react-dom/client")).createRoot;
  BitsnapCheckout = (await import("./BitsnapCart.tsx")).default;
  ({ Bitsnap } = await import("./methods.ts"));
  ({ useCheckoutStore } = await import("./state.ts"));
  ({ purchaseOf } = await import("./CartProvider.tsx"));
});

const NO_DELIVERY = "Nie dostarczamy pod ten adres. Wybierz inny adres lub przejdź do kasy.";
const CHECKING = "Nie wiemy jeszcze, czy płatność przeszła. Sprawdzamy to, więc nie płać teraz drugi raz.";
const ENDED = "Poprzednia płatność jest anulowana, więc za nią nie zapłacisz. Możesz zapłacić jeszcze raz.";
const UNCHECKED = "Nadal nie wiemy, czy płatność przeszła. Sprawdź ją jeszcze raz, zanim zapłacisz inaczej.";
const PAID = "Płatność potwierdzona. Dziękujemy!";
const FAILED = "Płatność się nie udała. Możesz zapłacić jeszcze raz.";
const PRICE = "Cena się zmieniła, więc nic nie pobraliśmy. Sprawdź nową kwotę i zapłać jeszcze raz.";
const product = {
  id: "prod1", ownerID: "o", name: "Mug", description: null, price: 2500, currency: "PLN", metadata: {}, image_url: null,
  isDeliverable: true, variants: [{ id: "var1", name: "Blue", price: 2500, currency: "PLN", isDeliverable: true }],
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const proto = <T extends DescMessage>(schema: T, init: MessageInitShape<T>) =>
  new Response(toBinary(schema, create(schema, init)) as BodyInit, { status: 200, headers: { "Content-Type": "application/proto" } });

/** The country the wallet asked for last. */
let askedCountry: string | undefined;
/** The answer to a payment is lost, and the order is paid. */
let isAnswerLost = false;
/** How many orders the checkout was asked for. */
let bought = 0;
let refused = 0;
let shop = new FakePurchases();
/** What the mug costs from now on. */
let mugMinor = 2500;
/** What stops working after the cart is open. */
let down: "total" | "products" | "delivery" | undefined;
let root: { unmount: () => void } | undefined;
const original = { log: console.log, error: console.error, warn: console.warn };

beforeEach(() => {
  down = undefined;
  shop = new FakePurchases();
  mugMinor = 2500;
  isAnswerLost = false;
  bought = refused = 0;
  page.win.localStorage.clear();
  page.win.sessionStorage.clear();
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/IsOneClickPaymentAvailable")) return proto(IsOneClickPaymentAvailableResponseSchema, { applePay: true });
    if (url.endsWith("/GetPreOrderDetails")) {
      if (down === "total") throw new Error("down");
      askedCountry = fromBinary(GetPreOrderDetailsRequestSchema, new Uint8Array(await new Response(init?.body).arrayBuffer())).countryCode;
      return askedCountry === "DE"
        ? json({ code: "failed_precondition", message: "incorrect_delivery_method" }, 400)
        : proto(GetPreOrderDetailsResponseSchema, { totalAmount: 6000, currency: "PLN", country: "PL" });
    }
    const answer = await shop.fetch(url.split("/").at(-1)!, init);
    if (answer != null) return answer;
    if (url.endsWith("/AuthorizeOneClickPayment") && isAnswerLost) {
      shop.takeRequest(await readRequest(OneClickAuthorizePaymentRequestSchema, init));
      shop.live()[0]!.state = State.PAID;
      throw new Error("down");
    }
    if (url.endsWith("/AuthorizeOneClickPayment")) return json({ code: "failed_precondition", message: "price_changed" }, 400);
    if (url.includes("/public-commerce/products")) {
      if (down === "products") throw new Error("down");
      return json({ success: true, result: [{ ...product, price: mugMinor, variants: product.variants.map((one) => ({ ...one, price: mugMinor })) }] });
    }
    if (url.includes("/coupons/public/check")) return json({ isValid: true, cart: { status: "applied", discountMinor: 500 } });
    if (url.includes("/public-commerce/delivery")) {
      const { couponCode } = JSON.parse(String(init?.body)) as { couponCode?: string };
      if (down === "delivery") return json({ success: true, delivery: null });
      const price = {
        totalMinor: 6000, deliveryMinor: 1500, deliveryDiscountMinor: 0,
        withoutCode: { totalMinor: 6500, deliveryMinor: 1500 },
        discounts: { applied: [{ kind: "coupon", minor: 500, code: "lato" }], struck: [], customerWon: false },
      };
      return json({
        success: true,
        delivery: { amount: 1500, currency: "PLN", from: false, free: false, pickupOnly: false },
        ...(couponCode != null ? { price } : {}),
      });
    }
    if (url.includes("/public-commerce/buy")) {
      if (shop.live().length > 0) {
        refused++;
        return json({ success: false, code: "payment-open" }, 409);
      }
      bought++;
    }
    if (url.includes("/public-commerce/countries")) return json([{ name: "Polska", code: "PL" }, { name: "Niemcy", code: "DE" }]);
    if (url.includes("/public-commerce/payment-methods")) return json({ success: true, choice: null });
    return new Response(null, { status: 202 });
  }) as typeof fetch;
  console.log = console.error = console.warn = () => {};
});
afterEach(async () => {
  Object.assign(console, original);
  await React.act(async () => root?.unmount());
  page.win.document.body.innerHTML = "";
  useCheckoutStore.setState({ isCartVisible: false });
});

const settle = (ms = 60) =>
  React.act(async () => {
    for (let turn = 0; turn < 10; turn++) await new Promise((r) => setTimeout(r, ms / 10));
  });
const until = async (isThere: () => boolean) => {
  for (let tries = 0; tries < 60 && !isThere(); tries++) await settle(100);
};
const stored = () =>
  JSON.parse(page.win.localStorage.getItem("checkout") ?? "{}") as { country?: string; products?: { id: string; quantity: number; url?: string }[] };
const button = () => page.win.document.querySelector<HTMLElement>("apple-pay-button");
const said = () =>
  [...page.win.document.querySelectorAll('[data-bitsnap-checkout-part="wallet-busy"]')].map((place) => place.textContent).join("");
const press = async () => {
  await React.act(async () => button()!.click());
  await settle();
};

async function openCart(couponCode?: string) {
  page.win.localStorage.setItem("checkout", JSON.stringify({ products: [], country: "PL", couponCode }));
  const container = page.win.document.createElement("div");
  page.win.document.body.appendChild(container);
  const made = createRoot(container);
  root = made;
  await React.act(async () => made.render(<BitsnapCheckout projectID={TEST_KEY} locale="pl-PL" analytics={false} />));
  await React.act(async () => void (await Bitsnap.addProductToCart("var1", 2)));
  await React.act(async () => Bitsnap.showCart());
  await until(() => button() != null && button()!.closest("[inert]") == null);
  return stored().products;
}

describe("Apple Pay in the cart", () => {
  for (const code of [undefined, "lato"]) {
    const kind = code ? "with a code" : "without a code";

    it(`the shop does not answer after the press, ${kind}: the text says so and the button stays`, async () => {
      const lines = await openCart(code);
      down = "total";
      await press();
      assert.equal(said(), FAILED);
      assert.equal(button() != null, true);
      assert.deepEqual(stored().products, lines);
    });

    it(`the products cannot be read after the press, ${kind}: the cart keeps its lines`, async () => {
      const lines = await openCart(code);
      down = "products";
      await press();
      assert.equal(said(), FAILED);
      assert.deepEqual(stored().products, lines);
    });

    it(`an address nobody delivers to, ${kind}: the sheet and the text say so, and the cart is what it was`, async () => {
      await openCart(code);
      const before = stored();
      await press();
      await React.act(async () => sheet.onshippingcontactselected({ shippingContact: { countryCode: "DE", postalCode: "10115" } }));
      await settle(1200);
      assert.deepEqual([askedCountry, sheet.states, said()], ["DE", ["open"], NO_DELIVERY]);
      assert.deepEqual(stored(), before);
      assert.equal(button() != null && button()!.closest("[inert]") == null, true);
    });

    it(`the buyer leaves the sheet after another address, ${kind}: the cart is what it was`, async () => {
      await openCart(code);
      const before = stored();
      await press();
      await React.act(async () => sheet.onshippingcontactselected({ shippingContact: { countryCode: "PL", postalCode: "30-001" } }));
      await React.act(async () => sheet.oncancel({}));
      assert.deepEqual([stored(), said()], [before, ""]);
    });

    it(`the price changed before the payment, ${kind}: the text says that nothing was charged`, async () => {
      await openCart(code);
      await press();
      mugMinor = 3100;
      await React.act(async () => sheet.onpaymentauthorized({ payment: { token: { paymentData: {} } } }));
      await settle(1200);
      assert.equal(said(), PRICE);
      // "Check the new total": the lines have it as well.
      assert.match(page.win.document.body.textContent ?? "", /62,00/);
    });
  }

  it("the answer was lost and the order is paid: the empty cart says so, and the next cart does not", async () => {
    await openCart("lato");
    isAnswerLost = true;
    await press();
    await React.act(async () => sheet.onpaymentauthorized({ payment: { token: { paymentData: {} } } }));
    await settle();
    assert.deepEqual([said(), stored().products?.length], [CHECKING, 1]);
    await until(() => said() !== CHECKING);
    assert.deepEqual([said(), stored().products], [PAID, []]);
    await React.act(async () => void (await Bitsnap.addProductToCart("var1", 1)));
    await until(() => button() != null);
    assert.equal(said(), "");
  });

  it("a payment of another tab is open: every way to pay waits, and the cart says why once", async () => {
    await openCart("lato");
    const look = async () => {
      await React.act(async () => void (await purchaseOf().look()));
      await settle();
    };
    const checkout = () => page.win.document.querySelector<HTMLButtonElement>('[data-bitsnap-checkout-slot="checkoutButton"]')!;
    const express = () => page.win.document.querySelector('[data-bitsnap-checkout-slot="paymentButtons"]')!;
    const canPay = () => [button()!.closest("[inert]") == null, !checkout().disabled, express().querySelector("[inert]") == null];
    assert.deepEqual([said(), canPay()], ["", [true, true, true]]);
    const [{ id }] = JSON.parse(page.win.localStorage.getItem("bitsnap-purchase")!) as { id: string }[];
    shop.take(id!, { id: "c_other", method: "google_pay" });
    // The page has not heard of it yet: the server says so to the press, which counts once the prices were seen for a second.
    await settle(1200);
    await React.act(async () => checkout().click());
    await until(() => said() !== "");
    assert.deepEqual([refused, bought, said(), canPay()], [1, 0, CHECKING, [false, false, false]]);
    await React.act(async () => checkout().click());
    await settle();
    assert.deepEqual([refused, bought], [1, 0]);
    // Nobody hears of it for long: this tab tells what the buyer can do, and nothing else starts a payment meanwhile.
    shop.attempt("c_other")!.at -= 50_000;
    await look();
    assert.deepEqual([said(), canPay()], [UNCHECKED, [false, false, false]]);
    assert.deepEqual([...page.win.document.querySelectorAll('[data-bitsnap-checkout-part="purchase"] button')].map((one) => one.textContent), ["Sprawdź płatność", "Zapłać inaczej"]);
    assert.match(page.win.document.querySelector('[data-bitsnap-checkout-part="purchase-payments"]')!.textContent!, /^Google Pay, \d/);
    // Ended by its own tab: the buyer pays on.
    shop.end(id!, "c_other");
    await look();
    assert.deepEqual([said(), canPay()], [ENDED, [true, true, true]]);
  });

  it("beside goods that were not bought, the cart says that the payment is of an earlier purchase", async () => {
    await openCart("lato");
    const checkout = () => page.win.document.querySelector<HTMLButtonElement>('[data-bitsnap-checkout-slot="checkoutButton"]')!;
    const [{ id }] = JSON.parse(page.win.localStorage.getItem("bitsnap-purchase")!) as { id: string }[];
    // Another product was paid in another tab, and the mug came later.
    shop.take(id!, { id: "c_other", method: "google_pay", lines: [] });
    await settle(1200);
    await React.act(async () => checkout().click());
    await until(() => said() !== "");
    shop.attempt("c_other")!.state = State.PAID;
    await React.act(async () => void (await purchaseOf().look()));
    await settle();
    assert.deepEqual([said(), stored().products?.length], [`Poprzednie zakupy: ${PAID}`, 1]);

    // The mug is at the bank now. The buttons are about that payment, so it stands right above them.
    shop.take(purchaseOf().id(), { id: "c_next", method: "apple_pay", state: State.OPEN, finishUrl: "https://pay.example/c_next" });
    await React.act(async () => void (await purchaseOf().look("c_refused")));
    await settle();
    assert.equal(said(), `Poprzednie zakupy: ${PAID}Ta płatność nie jest dokończona. Dokończ ją albo zapłać inaczej.`);
  });

  it("the price changed and the new total is not known: the button goes and the text stays", async () => {
    await openCart("lato");
    await press();
    down = "delivery";
    await React.act(async () => sheet.onpaymentauthorized({ payment: { token: { paymentData: {} } } }));
    await until(() => button() == null);
    assert.deepEqual([button() == null, said()], [true, PRICE]);
  });
});
