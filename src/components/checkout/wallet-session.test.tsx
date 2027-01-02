import assert from "node:assert/strict";
import { afterEach, before, beforeEach, describe, it } from "node:test";
import { setupReactPage, teardownReactPage, TEST_KEY } from "@/src/analytics/react-testing";
import { applePaySheet } from "./apple.pay.mapper";
import { fewMethods } from "./google.pay.mapper";
import {
  GetOrderResponseSchema,
  GetPreOrderDetailsRequestSchema,
  GetPreOrderDetailsResponseSchema,
  IsOneClickPaymentAvailableResponseSchema,
  OneClickAuthorizePaymentRequestSchema,
  OneClickAuthorizePaymentResponse_Outcome as Outcome,
  OneClickAuthorizePaymentResponseSchema,
  type GetPreOrderDetailsRequest,
  type OneClickAuthorizePaymentRequest,
} from "src/gen/proto/public/v1/public_api_pb";
import { type KeptPurchase, paidAnswer, State } from "./purchase";
import { FakePurchases, proto, readRequest as read, refusal } from "./purchase-testing";

/*
 * One payment with Apple Pay or Google Pay, through the real buttons: it is about the cart the sheet was opened with, and
 * the stored cart changes only when its lines are paid. The scripts of both providers are stubs that keep what they get.
 */

const page = setupReactPage();
const win = page.win as unknown as Record<string, unknown> & typeof page.win;

type Update = { newTotal: { amount: string }; newLineItems: { label: string; amount: string }[]; newShippingMethods: unknown[]; errors?: { code: string; message: string }[] };
type Handlers = Record<
  "oncancel" | "onvalidatemerchant" | "onshippingcontactselected" | "onshippingmethodselected" | "oncouponcodechanged" | "onpaymentauthorized",
  (event: object) => Promise<void>
>;
/** What Apple's sheet was given. */
let apple: { request: ApplePayJS.ApplePayPaymentRequest; states: string[]; updates: Update[]; paid: number[] } & Handlers;
let applePresses = 0;
/** What is broken in it: `new`, `begin`. */
let brokenAt: string | undefined;
class FakeApplePaySession {
  static STATUS_SUCCESS = 0;
  static STATUS_FAILURE = 1;
  states: string[] = [];
  updates: Update[] = [];
  paid: number[] = [];
  constructor(_version: number, readonly request: object) {
    applePresses++;
    if (brokenAt === "new") throw new Error("InvalidAccessError");
    apple = this as unknown as typeof apple;
  }
  begin() {
    if (brokenAt === "begin") throw new Error("InvalidStateError");
    this.states.push("open");
  }
  /** As in Safari: only a sheet that is open can be closed. */
  abort() {
    if (this.states.at(-1) !== "open") throw new Error("InvalidAccessError");
    this.states.push("closed");
  }
  completeMerchantValidation() {}
  completeShippingContactSelection = (update: Update) => void this.updates.push(update);
  completeShippingMethodSelection = (update: Update) => void this.updates.push(update);
  completeCouponCodeChange = (update: Update) => void this.updates.push(update);
  completePayment = ({ status }: { status: number }) => void this.paid.push(status);
}
class FakeApplePayError {
  constructor(readonly code: string, _field?: string, readonly message = "") {}
}

type GoogleAnswer = { error?: { reason: string; message: string }; newTransactionInfo?: google.payments.api.TransactionInfo };
type GoogleResult = { transactionState: "SUCCESS" | "ERROR"; error?: { reason: string; intent: string; message: string } };
type GoogleOptions = {
  paymentDataCallbacks?: {
    onPaymentDataChanged?: (data: object) => Promise<GoogleAnswer>;
    onPaymentAuthorized?: (data: object) => Promise<GoogleResult>;
  };
};
let google_: {
  request: google.payments.api.PaymentDataRequest;
  change: (data: object) => Promise<GoogleAnswer>;
  pay: (data: object) => Promise<void>;
  leave: (why: object) => void;
  /** What the sheet was told about each payment. It closes by itself only after a SUCCESS. */
  results: GoogleResult[];
};
class FakePaymentsClient {
  constructor(readonly options: GoogleOptions) {}
  isReadyToPay = async () => ({ result: true, paymentMethodPresent: true });
  createButton({ onClick }: { onClick: () => void }) {
    const button = page.win.document.createElement("button");
    button.addEventListener("click", onClick);
    return button;
  }
  loadPaymentData = (request: google.payments.api.PaymentDataRequest) =>
    new Promise((close, leave) => {
      const callbacks = this.options.paymentDataCallbacks!;
      // As Google's own script does (tried in its TEST environment): each callback goes with its intents.
      const asksFor = (intent: string) => request.callbackIntents?.includes(intent as never) ?? false;
      if ((callbacks.onPaymentDataChanged != null) !== asksFor("SHIPPING_ADDRESS") || (callbacks.onPaymentAuthorized != null) !== asksFor("PAYMENT_AUTHORIZATION")) {
        return leave({ statusCode: "DEVELOPER_ERROR" });
      }
      const results: GoogleResult[] = [];
      const pay = async (data: object) => {
        const result = await callbacks.onPaymentAuthorized!(data);
        results.push(result);
        if (result.transactionState === "SUCCESS") close(data);
      };
      google_ = { request, pay, leave, results, change: (data) => callbacks.onPaymentDataChanged!(data) };
    });
}
win.ApplePaySession = FakeApplePaySession;
win.google = { payments: { api: { PaymentsClient: FakePaymentsClient } } };
let opened: string[] = [];
Object.assign(globalThis, {
  ApplePaySession: FakeApplePaySession,
  ApplePayError: FakeApplePayError,
  google: win.google,
  open: (url: string) => void opened.push(url),
});

let React: typeof import("react");
let createRoot: typeof import("react-dom/client").createRoot;
let buttons: Record<Wallet, typeof import("./ApplePay.tsx").default>;
let cart: typeof import("./CartProvider.tsx");
let useCheckoutStore: typeof import("./state.ts").useCheckoutStore;
type Wallet = "Apple Pay" | "Google Pay";
const WALLETS = ["Apple Pay", "Google Pay"] as const;

before(async () => {
  React = await import("react");
  createRoot = (await import("react-dom/client")).createRoot;
  buttons = {
    "Apple Pay": (await import("./ApplePay.tsx")).default,
    "Google Pay": (await import("./GooglePay.tsx")).default as unknown as typeof import("./ApplePay.tsx").default,
  };
  cart = await import("./CartProvider.tsx");
  ({ useCheckoutStore } = await import("./state.ts"));
});

const FAILED = "Płatność się nie udała. Możesz zapłacić jeszcze raz.";
const PRICE = "Cena się zmieniła, więc nic nie pobraliśmy. Sprawdź nową kwotę i zapłać jeszcze raz.";
const CART_CHANGED = "Koszyk się zmienił, więc nic nie pobraliśmy. Sprawdź go i zapłać jeszcze raz.";
const NO_DELIVERY = "Nie dostarczamy pod ten adres. Wybierz inny adres lub przejdź do kasy.";
const METHOD = "Ta dostawa nie jest już dostępna, więc nic nie pobraliśmy. Wybierz inną i zapłać jeszcze raz.";
const FREE = "Te produkty są teraz za darmo, więc nic nie pobraliśmy. Żeby je zamówić, napisz do sklepu.";
const CONFIRMING = "Potwierdzamy płatność…";
const ACCEPTED = "Płatność została przyjęta i\u00a0czeka na potwierdzenie. Nie płać drugi raz. Gdy ją potwierdzimy, dostaniesz e-mail.";
const UNCONFIRMED = "Bank jeszcze nie potwierdził tej płatności. Sprawdź ją jeszcze raz, zanim zapłacisz inaczej.";
const CHECKING = "Nie wiemy jeszcze, czy płatność przeszła. Sprawdzamy to, więc nie płać teraz drugi raz.";
const UNCHECKED = "Nadal nie wiemy, czy płatność przeszła. Sprawdź ją jeszcze raz, zanim zapłacisz inaczej.";
const AT_BANK = "Ta płatność nie jest dokończona. Dokończ ją albo zapłać inaczej.";
const OTHER_PAGE = "Karta została odrzucona, więc nic nie pobraliśmy. Możesz zapłacić na stronie operatora płatności.";
const ENDED = "Poprzednia płatność jest anulowana, więc za nią nie zapłacisz. Możesz zapłacić jeszcze raz.";
const TWICE = "Nie mamy potwierdzenia anulowania. Jeśli zapłacisz jeszcze raz, a\u00a0wcześniejsza płatność też przejdzie, zapłacisz dwa razy.";
const REPLACED = "Wybrana wcześniej dostawa nie jest tu dostępna.";
const PAID = "Płatność potwierdzona. Dziękujemy!";

const product = (id: string, name: string) => ({
  id, ownerID: "o", name, description: null, price: 2500, currency: "PLN", metadata: {}, image_url: null,
});
/** LATO takes 10% off, ZIMA 20% and GRATIS everything but the delivery; any other code does nothing. */
const PERCENT: Record<string, number> = { LATO: 10, ZIMA: 20, GRATIS: 100 };
const COURIER = { id: "dm_1", name: "Kurier", amount: 1500 };
const PICKUP = { id: "dm_2", name: "Odbiór osobisty", amount: 0 };
/** Whether the goods are sent; nobody takes them to Germany. */
let isSent = false;
let addedMinor = 0;
/** An offer of the shop on the first line. The products of the shop, and what is kept of them, do not know it. */
let offerMinor = 0;
/** How the server answers each method: `down`, `silent` (never), or its own answer. */
let broken: Record<string, "down" | "silent" | (() => Response) | undefined> = {};
let asked: GetPreOrderDetailsRequest[] = [];
let charges: OneClickAuthorizePaymentRequest[] = [];
let shop = new FakePurchases();
/** What the gateway says about a payment it has, from the next question on. */
let becomes: number = State.PAID;
/** The shop made the goods free: the server names the reason, and never answers with a total of 0. */
let isGivenAway = false;
let merchantName: string | undefined;
/** Where the server puts the chosen delivery when the shop took it off. */
let isCourierGone = false;
/** Which delivery the server has for the asked one since the sheet was made. */
let instead: { id: string; isReplaced: boolean } | undefined;
/** Whether a payment without an answer has reached the server. */
let isArriving = true;
/** The server says nothing about a purchase before this. */
let mayLookUp = Promise.resolve();

const refuse = (code: string, message: string) => () => refusal(code, message);

const roots: { unmount: () => void }[] = [];
const original = { log: console.log, error: console.error, warn: console.warn };
const setTimer = globalThis.setTimeout;
const stopTimer = globalThis.clearTimeout;
const realNow = Date.now;
/**
 * The clock of the page: it goes on by TICK in each turn of `settle`, and not with the time of the computer. On a busy
 * one a pause of 50 ms would else be 10 s for the page, and the test would miss what it said meanwhile.
 */
const TICK = 800;
const TURN = 4;
let clock: { now: number; timers: Set<{ at: number; run: () => void }>; stop: () => void };
function startClock() {
  const timers: (typeof clock)["timers"] = new Set();
  const ticker = setInterval(() => {
    clock.now += TICK;
    for (const timer of [...timers].filter(({ at }) => at <= clock.now).sort((a, b) => a.at - b.at)) {
      if (timers.delete(timer)) timer.run();
    }
  }, TURN);
  clock = { now: realNow(), timers, stop: () => clearInterval(ticker) };
  Date.now = () => clock.now;
  globalThis.setTimeout = ((run: () => void, ms = 0) => {
    if (ms < TICK) return setTimer(run, 1);
    const timer = { at: clock.now + ms, run };
    timers.add(timer);
    return timer;
  }) as unknown as typeof setTimeout;
  globalThis.clearTimeout = ((timer: never) => void (timers.delete(timer) || stopTimer(timer))) as typeof clearTimeout;
}

beforeEach(() => {
  isSent = false;
  isGivenAway = false;
  isCourierGone = false;
  instead = undefined;
  merchantName = undefined;
  addedMinor = 0;
  offerMinor = 0;
  broken = {};
  asked = [];
  charges = [];
  opened = [];
  shop = new FakePurchases();
  becomes = State.PAID;
  mayLookUp = Promise.resolve();
  isArriving = true;
  brokenAt = undefined;
  applePresses = 0;
  page.win.localStorage.clear();
  page.win.sessionStorage.clear();
  cart.purchaseOf().say(undefined);
  cart.walletAvailability.reset();
  cart.setProjectID(TEST_KEY);
  console.log = console.error = console.warn = () => {};
  startClock();
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const method = String(input).split("?")[0]!.split("/").at(-1)!;
    const how = broken[method];
    if (method === "AuthorizeOneClickPayment") charges.push(await read(OneClickAuthorizePaymentRequestSchema, init));
    const isTaken = method === "AuthorizeOneClickPayment" && !isGivenAway && typeof how !== "function" && isArriving;
    const reason = isTaken ? shop.takeRequest(charges.at(-1)!) : undefined;
    if (reason != null) return refusal("failed_precondition", reason);
    if (how === "down") throw new TypeError("Failed to fetch");
    if (how === "silent") return new Promise(() => {});
    if (method === "GetPreOrderDetails") {
      const order = await read(GetPreOrderDetailsRequestSchema, init);
      asked.push(order);
      if (how != null) return how();
      if (isSent && order.countryCode === "DE") return refuse("failed_precondition", "incorrect_delivery_method")();
      if (isGivenAway) return refuse("invalid_argument", "nothing_to_pay")();
      const itemAmounts = order.items.map(({ quantity }, index) => 2500 * quantity + (index === 0 ? addedMinor - offerMinor : 0));
      const goods = itemAmounts.reduce((sum, minor) => sum + minor, 0);
      const all = isCourierGone ? [PICKUP] : [instead != null ? { ...COURIER, id: instead.id } : COURIER, PICKUP];
      const delivery = all.find(({ id }) => id === order.selectedDeliveryMethod) ?? all[0]!;
      const full = Math.round((goods * (PERCENT[order.couponCode?.toUpperCase() ?? ""] ?? 0)) / 100);
      // The server sells at the normal price when a code would leave nothing to pay.
      const off = full === goods + (isSent ? delivery.amount : 0) ? 0 : full;
      return proto(GetPreOrderDetailsResponseSchema, {
        totalAmount: goods - off + (isSent ? delivery.amount : 0),
        currency: "PLN",
        country: order.countryCode ?? "PL",
        couponCode: order.couponCode,
        couponValue: off || undefined,
        itemAmounts,
        ...(isSent ? {
              methods: [delivery, ...all.filter((one) => one !== delivery)],
              selectedDeliveryMethod: delivery.id,
              deliveryReplaced: order.selectedDeliveryMethod != null && order.selectedDeliveryMethod !== delivery.id && instead?.isReplaced !== false,
            } : {}),
      });
    }
    if (method === "AuthorizeOneClickPayment") {
      if (how != null) return how();
      if (isGivenAway) return refuse("invalid_argument", "nothing_to_pay")();
      // Accepted; whether it is paid the purchase says.
      return proto(OneClickAuthorizePaymentResponseSchema, { isSuccess: true, orderId: charges.at(-1)!.orderId });
    }
    if (typeof how === "function" && ["GetOrder", "GetPurchase", "EndPaymentAttempt"].includes(method)) return how();
    if (method === "GetPurchase" || method === "EndPaymentAttempt") {
      await mayLookUp;
      if (method === "GetPurchase") for (const attempt of shop.unfinished()) attempt.state = becomes;
      return (await shop.fetch(method, init))!;
    }
    if (method === "IsOneClickPaymentAvailable") {
      return proto(IsOneClickPaymentAvailableResponseSchema, {
        applePay: true,
        googlePay: true,
        googlePayConfig: { merchantId: "m", merchantName: "Shop", gateway: "payu", gatewayMerchantId: "1" },
        applePayMerchantName: merchantName,
        contactEmail: "sklep@example.com",
      });
    }
    if (method === "products") return Response.json({ success: true, result: [product("mug", "Kubek"), product("book", "E-book")] });
    return new Response(null, { status: 202 });
  }) as typeof fetch;
});
afterEach(async () => {
  // What a test leaves open is over for the next one: the buttons hear of it while they are still there.
  broken = {};
  page.win.localStorage.clear();
  await tellTabs();
  await settle(3);
  Object.assign(console, original);
  await React.act(async () => roots.splice(0).forEach((root) => root.unmount()));
  clock.stop();
  globalThis.setTimeout = setTimer;
  globalThis.clearTimeout = stopTimer;
  Date.now = realNow;
  page.win.document.body.innerHTML = "";
});

/** Another tab wrote the purchase. */
const tellTabs = () => React.act(async () => void page.win.dispatchEvent(new page.win.StorageEvent("storage", { key: "bitsnap-purchase" })));
const settle = (turns = 20) =>
  React.act(async () => {
    for (let turn = 0; turn < turns; turn++) await new Promise((r) => setTimer(r, TURN));
  });

const MUGS = { id: "line", productID: "mug", quantity: 2 };
type Stored = { products: { id: string; productID: string; quantity: number }[]; country?: string; couponCode?: string; googlePayConfig?: unknown };
const store = (change: Partial<Stored> = {}) =>
  page.win.localStorage.setItem("checkout", JSON.stringify({ products: [MUGS], country: "PL", couponCode: "lato", ...change }));
/** The stored cart, without the shop's Google Pay account. */
const stored = () => {
  const { googlePayConfig: _, ...rest } = JSON.parse(page.win.localStorage.getItem("checkout") ?? "{}") as Stored;
  return rest;
};
const kept = () => JSON.parse(page.win.localStorage.getItem("bitsnap-purchase") ?? "[]") as KeptPurchase[];
/** The payment that can still go through, as the cart knows it. */
const pending = () =>
  kept()
    .flatMap(({ answer, sent }) => [...sent, ...(answer?.attempts ?? [])])
    .map((one) => ({ orderId: one.id, state: State.UNKNOWN as number, ...one }))
    .find(({ state }) => [State.UNKNOWN, State.OPEN, State.ACCEPTED].includes(state)) ?? null;
/** A payment of another tab for the cart, which this one has not heard of. */
const payElsewhere = (attempt: Parameters<FakePurchases["take"]>[1] = { id: "c_other", method: "google_pay" }) =>
  assert.equal(shop.take(kept()[0]!.id, attempt), undefined);

const CART = [{ id: "mug", name: "Kubek", price: 2500, quantity: 2 }];
/** The bank wants the buyer. */
const toBank = (outcome = 2, url = "https://bank.example/3ds") => {
  const { orderId } = charges.at(-1)!;
  shop.takeRequest(charges.at(-1)!);
  Object.assign(shop.attempt(orderId!)!, { state: State.OPEN, finishUrl: url, isCardRefused: outcome === Outcome.OTHER_PAGE });
  return proto(OneClickAuthorizePaymentResponseSchema, { isSuccess: true, outcome, redirectUrl: url, orderId });
};
/** A button of a cart; `isCart: false` for one on the page of a product. */
async function show(wallet: Wallet, items = CART, isCart = true) {
  const container = page.win.document.createElement("div");
  page.win.document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  const Button = buttons[wallet];
  await React.act(async () => root.render(<Button items={items} isCart={isCart} analytics={false} />));
  await settle();
  const usable = () =>
    [...container.querySelectorAll<HTMLElement>("button, apple-pay-button")].find((element) => element.closest('[inert], [data-bitsnap-checkout-part="purchase"]') == null);
  /** The words, without the payments they are about and the buttons. */
  const said = () => container.querySelector("[role=status]") && (container.querySelector("[role=status] p")?.textContent ?? "");
  const action = (label: string) =>
    [...container.querySelectorAll<HTMLElement>('[data-bitsnap-checkout-part="purchase-actions"] > *')].find(({ textContent }) => textContent === label);
  const press = async () => {
    await React.act(async () => usable()!.click());
    await settle();
  };
  /** The pointer or the focus comes to the button. */
  const come = async (how: string) => {
    await React.act(async () => void usable()!.dispatchEvent(new page.win.Event(how, { bubbles: true })));
    await settle(3);
  };
  const isApple = wallet === "Apple Pay";
  /** The buyer picks something in the open sheet; what the sheet is told. */
  const pickAddress = async (countryCode: string, postalCode = "10115") => {
    if (!isApple) return google_.change({ shippingAddress: { countryCode, postalCode } });
    await apple.onshippingcontactselected({ shippingContact: { countryCode, postalCode } });
    return undefined;
  };
  const pay = async () => {
    await React.act(async () => {
      if (isApple) {
        await apple.onpaymentauthorized({
          payment: {
            token: { paymentData: {}, paymentMethod: {}, transactionIdentifier: "tx" },
            shippingContact: { givenName: "Anna", familyName: "Nowak", emailAddress: "anna@example.com", postalCode: "00-001" },
          },
        });
      } else {
        await google_.pay({ email: "anna@example.com", paymentMethodData: { type: "CARD", tokenizationData: { token: "t" } } });
      }
    });
    await settle(8);
  };
  const leave = async () => {
    await React.act(async () => {
      if (isApple) apple.oncancel({});
      else google_.leave({ statusCode: "CANCELED" });
    });
    await settle();
  };
  return { action, come, isUsable: () => usable() != null, said, press, pay, leave, pickAddress: (country: string) => React.act(() => pickAddress(country)) };
}

for (const wallet of WALLETS) {
  describe(`${wallet}: a payment is about the cart the sheet was opened with`, () => {
    it("what is picked in the sheet is never written to the stored cart, also when the page is lost", async () => {
      isSent = true;
      store();
      const before = stored();
      const { press, pickAddress, leave, said } = await show(wallet);
      await press();
      await pickAddress("PL");
      assert.deepEqual(stored(), before);
      await pickAddress("DE");
      assert.deepEqual(stored(), before);
      await leave();
      assert.deepEqual([stored(), said(), pending()], [before, NO_DELIVERY, null]);
    });

    it("lines that changed under the open sheet: nothing is charged and they stay", async () => {
      store();
      const { press, pay, said } = await show(wallet);
      await press();
      const more = [{ ...MUGS, quantity: 5 }, { id: "new", productID: "book", quantity: 1 }];
      store({ products: more });
      await pay();
      assert.deepEqual([charges.length, stored().products, said()], [0, more, CART_CHANGED]);
    });

    it("pays for the lines of the sheet and takes exactly them out, with the code of the link", async () => {
      page.win.history.replaceState(null, "", "/?coupon=lato");
      store({ couponCode: undefined });
      const { adoptLinkCoupon } = await import("./link-coupon.ts");
      adoptLinkCoupon(TEST_KEY, cart.storedCoupon);
      const { press, pay, said } = await show(wallet);
      await press();
      await pay();
      const [charge] = charges;
      assert.deepEqual(
        [charge?.shownTotalMinor, charge?.order?.items.map(({ id, quantity }) => [id, quantity]), charge?.order?.couponCode, charge?.order?.email],
        [4500, [["mug", 2]], "lato", "anna@example.com"],
      );
      await settle(30);
      assert.match(charge?.orderId ?? "", /^c_[0-9A-HJKMNP-TV-Z]{26}$/);
      assert.deepEqual([stored().products, stored().couponCode, said(), pending()], [[], undefined, PAID, null]);
    });

    it("a button on a page pays for its own product and leaves the cart alone", async () => {
      store({ products: [MUGS] });
      const { press, pay } = await show(wallet, [{ id: "book", name: "E-book", price: 2500, quantity: 1 }], false);
      await press();
      await pay();
      assert.deepEqual([charges[0]?.order?.items.map(({ id }) => id), stored().products], [["book"], [MUGS]]);
    });

    it("a button on a page with the same product as the cart: the cart and its code stay, before and after the payment", async () => {
      store();
      const { press, pay, said } = await show(wallet, CART, false);
      const before = stored();
      await press();
      store({ products: [{ ...MUGS, quantity: 7 }] });
      await pay();
      await settle(40);
      assert.deepEqual([charges.length, said(), stored(), pending()], [1, PAID, { ...before, products: [{ ...MUGS, quantity: 7 }] }, null]);
    });

    it("a redirect is not a payment: the cart and the code wait for the order", async () => {
      store();
      const { press, pay, said } = await show(wallet);
      broken.AuthorizeOneClickPayment = () => toBank();
      becomes = State.OPEN;
      const before = stored();
      await press();
      await pay();
      assert.deepEqual([stored(), pending()?.orderId, opened], [before, charges[0]!.orderId, ["https://bank.example/3ds"]]);
      // The buyer comes back: not paid, then paid.
      await React.act(async () => void (await cart.purchaseOf().look()));
      assert.deepEqual([stored(), said()], [before, AT_BANK]);
      becomes = State.PAID;
      await settle(4);
      await React.act(async () => void (await cart.purchaseOf().look()));
      assert.deepEqual([stored().products, pending()], [[], null]);
    });

    it("an order of the checkout stays with its own lines and code through a payment that is refused", async () => {
      store();
      const { press, pay, said } = await show(wallet);
      const { purchaseId } = cart.purchaseOf().start()!.request;
      cart.purchaseOf().ordered(purchaseId, { orderId: "c_checkout", lines: [{ id: "x", quantity: 1 }], code: "stary" });
      broken.AuthorizeOneClickPayment = refuse("invalid_argument", "payment_refused");
      const before = stored();
      await press();
      await pay();
      const order = kept()[0]!.orders.find(({ orderId }) => orderId === "c_checkout");
      assert.deepEqual([order?.lines, order?.code], [[{ id: "x", quantity: 1 }], "stary"]);
      assert.deepEqual([stored(), said()], [before, FAILED]);
    });

    it("too many orders from one address: nothing was charged, and the buyer does not wait for an answer", async () => {
      store();
      const { press, pay, said } = await show(wallet);
      broken.AuthorizeOneClickPayment = refuse("resource_exhausted", "RATE_LIMITED");
      const before = stored();
      await press();
      await pay();
      assert.deepEqual([stored(), said()], [before, FAILED]);
    });

    for (const [name, end, text, isStillOpen] of [
      ["and paid", State.PAID, PAID, false],
      ["and cancelled by the bank", State.ENDED, ENDED, false],
      ["and refused by the bank", State.REFUSED, FAILED, false],
      ["and nobody hears of it for long", State.OPEN, UNCONFIRMED, true],
      ["and it waits to be confirmed", State.ACCEPTED, ACCEPTED, true],
    ] as const) {
      it(`accepted is not paid: the cart waits for the order, ${name}`, async () => {
        store();
        const before = stored();
        const { press, pay, said, isUsable } = await show(wallet);
        let answerLookUps!: () => void;
        mayLookUp = new Promise((resolve) => (answerLookUps = resolve));
        await press();
        await pay();
        assert.deepEqual([said(), stored(), pending()?.orderId, isUsable()], [CONFIRMING, before, charges[0]!.orderId, false]);
        becomes = end;
        answerLookUps();
        await settle(isStillOpen ? 260 : 90);
        // Accepted by the gateway: no other payment while it can still be confirmed.
        assert.deepEqual([said(), pending() != null, isUsable()], [text, isStillOpen, !isStillOpen]);
        assert.deepEqual(stored().products, end === State.PAID ? [] : before.products);
        if (!isStillOpen) return;
        // The purchase does the rest, when the shop is opened again.
        becomes = State.PAID;
        await React.act(() => cart.purchaseOf().check());
        assert.deepEqual([stored().products, pending()], [[], null]);
      });
    }

    it("a payment in another tab: this one waits, also when its sheet is open, and names it before it pays again", async () => {
      store();
      becomes = State.OPEN;
      const { press, pay, said, isUsable, action } = await show(wallet);
      await press();
      payElsewhere();
      await pay();
      assert.deepEqual([charges.length, said(), pending()?.id], [1, CONFIRMING, "c_other"], "the server says so");
      assert.deepEqual([isUsable(), stored().products], [false, [MUGS]]);
      becomes = State.UNKNOWN;
      await settle(100);
      assert.deepEqual([isUsable(), said()], [false, UNCHECKED]);
      shop.canEnd = false;
      await React.act(async () => action("Zapłać inaczej")!.click());
      await settle(4);
      assert.deepEqual([isUsable(), said()], [true, TWICE]);
      await press();
      await pay();
      assert.deepEqual([charges.length, charges[1]!.acceptedAttemptIds, charges[1]!.purchaseId === charges[0]!.purchaseId], [2, ["c_other"], true]);
    });

    it("a second authorisation of the same sheet charges nothing while the first one is not known", async () => {
      store();
      const { press, pay, said } = await show(wallet);
      let answerLookUps!: () => void;
      mayLookUp = new Promise((resolve) => (answerLookUps = resolve));
      broken.AuthorizeOneClickPayment = "down";
      await press();
      await pay();
      await pay();
      assert.deepEqual([charges.length, said()], [1, CHECKING]);
      answerLookUps();
      await settle(40);
      assert.deepEqual([charges.length, said(), stored().products], [1, PAID, []]);
    });

    it("another tab learns of the payment first: this one still says that it was paid, and takes nothing out again", async () => {
      store();
      const { press, pay, said } = await show(wallet);
      let answerLookUps!: () => void;
      mayLookUp = new Promise((resolve) => (answerLookUps = resolve));
      await press();
      await pay();
      const [purchase] = kept();
      const { id, answer: _, sent, ...rest } = purchase!;
      const orderId = sent[0]!.id;
      const answer = paidAnswer([{ orderId, lines: [{ id: "mug", quantity: 2 }] }]);
      page.win.localStorage.setItem("bitsnap-purchase", JSON.stringify([{ ...rest, id, askedAt: Date.now(), answer, sent: [] }]));
      const next = [{ ...MUGS, quantity: 1 }];
      page.win.localStorage.setItem("bitsnap-handed", JSON.stringify({ [orderId]: { purchaseID: id, lines: {}, at: Date.now(), isTaken: true } }));
      page.win.localStorage.setItem("checkout", JSON.stringify({ products: next, country: "PL" }));
      await tellTabs();
      assert.deepEqual([said(), stored().products], [PAID, next]);
      answerLookUps();
      await settle(80);
      assert.deepEqual([said(), stored().products], [PAID, next]);
    });

    for (const [name, answer, arrives, end, expected] of [
      ["and it was paid", "silent", true, State.PAID, PAID],
      ["and the server never got it", "silent", false, State.PAID, ENDED],
      ["and it was cancelled", "down", true, State.ENDED, ENDED],
      ["and the gateway refused it", "down", true, State.REFUSED, FAILED],
      ["and it is not known", "down", true, State.UNKNOWN, UNCHECKED],
    ] as const) {
      it(`no answer to the payment ${name}: nobody says that it failed before the server does`, async () => {
        store();
        const before = stored();
        const { press, pay, said, isUsable } = await show(wallet);
        broken.AuthorizeOneClickPayment = answer;
        isArriving = arrives;
        becomes = end;
        const heard: (string | null | undefined)[] = [];
        let answerLookUps!: () => void;
        mayLookUp = new Promise((resolve) => (answerLookUps = resolve));
        await press();
        await pay();
        for (let turn = 0; turn < 90; turn++) {
          const now = said();
          if (now && heard.at(-1) !== now) heard.push(now);
          if (now === CHECKING) {
            assert.equal(isUsable(), false, "nobody pays twice meanwhile");
            answerLookUps();
          }
          await settle(2);
        }
        assert.deepEqual(heard, [CHECKING, expected]);
        assert.deepEqual(stored().products, end === State.PAID && arrives ? [] : before.products);
        assert.equal(pending() != null, end === State.UNKNOWN, "a payment that may go through is asked about later");
      });
    }

    it("a Bitsnap from before the purchases: only what is sure is said, and the paid order is still found", async () => {
      store();
      const { press, pay, said, action, isUsable } = await show(wallet);
      const missing = () => new Response(null, { status: 404 });
      Object.assign(broken, { GetPurchase: missing, EndPaymentAttempt: missing, AuthorizeOneClickPayment: "down" });
      let status: string | undefined;
      broken.GetOrder = () => proto(GetOrderResponseSchema, status == null ? {} : { details: { status } });
      await press();
      await pay();
      await settle(100);
      assert.deepEqual([said(), isUsable()], [UNCHECKED, false]);
      await React.act(async () => action("Zapłać inaczej")!.click());
      await settle(4);
      assert.deepEqual([said(), isUsable()], [TWICE, true]);
      status = "paid";
      await React.act(() => cart.purchaseOf().check());
      assert.deepEqual([said(), stored().products], [PAID, []]);
    });

    it("the price is known to be old: the button waits for the new one", async () => {
      store();
      const { press, isUsable } = await show(wallet);
      assert.equal(isUsable(), true);
      let tell!: (response: Response) => void;
      const answer = new Promise<Response>((resolve) => (tell = resolve));
      broken.GetPreOrderDetails = (() => answer) as unknown as () => Response;
      await React.act(async () => useCheckoutStore.getState().askPricesAgain());
      await settle(5);
      assert.equal(isUsable(), false);
      tell(proto(GetPreOrderDetailsResponseSchema, { totalAmount: 5000, currency: "PLN", country: "PL" }));
      await settle();
      broken = {};
      addedMinor = 0;
      assert.equal(isUsable(), true);
      store({ couponCode: undefined });
      if (wallet === "Google Pay") {
        await press();
        assert.equal(google_.request.transactionInfo.totalPrice, "50.00");
      }
    });

    for (const how of ["pointerover", "focusin"]) {
      it(`the price is asked again on the way to the button (${how}), and not twice in a moment`, async () => {
        store({ products: [{ ...MUGS, productID: "book" }] });
        const { press, pay, come } = await show(wallet, [{ id: "book", name: "E-book", price: 2500, quantity: 2 }]);
        addedMinor = 1000;
        const before = asked.length;
        await come(how);
        await come(how);
        assert.equal(asked.length, before + 1);
        await press();
        const shown = wallet === "Google Pay" ? google_.request.transactionInfo.totalPrice : apple.request.total.amount;
        assert.equal(Number(shown), 54);
        await pay();
        assert.deepEqual(charges.map(({ shownTotalMinor }) => shownTotalMinor), [5400]);
      });
    }

    for (const [reason, text] of [["price_changed", PRICE], ["incorrect_delivery_method", METHOD], ["product_not_available", FAILED]] as const) {
      it(`the server refuses with ${reason}, and the text says why`, async () => {
        store();
        const before = stored();
        broken.AuthorizeOneClickPayment = refuse("failed_precondition", reason);
        const { press, pay, said } = await show(wallet);
        await press();
        await pay();
        assert.deepEqual([said(), stored(), pending()], [text, before, null]);
      });
    }

    it("the approved currency goes with the approved amount", async () => {
      store();
      const { press, pay } = await show(wallet);
      await press();
      await pay();
      assert.deepEqual([charges[0]?.shownTotalMinor, charges[0]?.shownCurrency], [4500, "PLN"]);
    });

    for (const [what, change] of [["code", { couponCode: "zima" }], ["country", { country: "DE" }], ["code that came off", { couponCode: undefined }]] as const) {
      it(`somebody else changed the ${what} of the cart under the open sheet: nothing is charged before the buyer agrees again`, async () => {
        store();
        const { press, pay, said } = await show(wallet);
        await press();
        store(change);
        await pay();
        assert.deepEqual([charges.length, said()], [0, CART_CHANGED]);
      });
    }

    it("the chosen delivery is gone: the sheet has another one and says so next to it", async () => {
      isSent = true;
      store();
      const { press, pickAddress, pay } = await show(wallet);
      await press();
      if (wallet === "Apple Pay") await React.act(() => apple.onshippingmethodselected({ shippingMethod: { identifier: "dm_1" } }));
      else await React.act(() => google_.change({ shippingOptionData: { id: "dm_1" } }));
      isCourierGone = true;
      const answer = await pickAddress("PL");
      const said =
        wallet === "Apple Pay"
          ? (apple.updates.at(-1)!.newShippingMethods as { identifier: string; detail: string }[]).map(({ identifier, detail }) => [identifier, detail])
          : (answer as { newShippingOptionParameters?: google.payments.api.ShippingOptionParameters }).newShippingOptionParameters?.shippingOptions.map(({ id, description }) => [id, description]);
      assert.deepEqual(said, [["dm_2", REPLACED]]);
      await pay();
      assert.deepEqual([charges[0]?.order?.selectedDeliveryMethod, charges[0]?.shownTotalMinor], ["dm_2", 4500]);
    });

    it("a parcel to a locker without a locker: nothing was charged, and the text says what is missing", async () => {
      store();
      broken.AuthorizeOneClickPayment = refuse("failed_precondition", "pickup_point_required");
      const { press, pay, said } = await show(wallet);
      await press();
      await pay();
      assert.deepEqual([said(), pending()], ["Do tej dostawy trzeba wybrać punkt odbioru, więc nic nie pobraliśmy. Wybierz go i zapłać jeszcze raz.", null]);
    });

    it("the bank, and back without paying: finish it there, or end it and pay another way", async () => {
      store();
      broken.AuthorizeOneClickPayment = () => toBank();
      becomes = State.OPEN;
      const { press, pay, said, action, isUsable } = await show(wallet);
      await press();
      await pay();
      assert.deepEqual([said(), isUsable()], [AT_BANK, false]);
      assert.equal(action("Dokończ płatność")?.tagName, "BUTTON");
      await React.act(async () => action("Zapłać inaczej")!.click());
      await settle(4);
      assert.deepEqual([said(), isUsable(), pending()], [ENDED, true, null]);
      assert.ok(page.win.document.activeElement?.getAttribute("data-bitsnap-checkout-part") === "purchase", "the button is gone, and the focus is on the text");
    });

    it("goods that are free: no button, because no wallet takes a payment of 0 zł", async () => {
      store();
      isGivenAway = true;
      const { isUsable, said } = await show(wallet);
      assert.deepEqual([isUsable(), said() ?? ""], [false, ""]);
    });

    it("the goods become free while the sheet is open: nothing is taken, the text says so and the cart asks for the price", async () => {
      store();
      const before = stored();
      const { press, pay, said, leave, action } = await show(wallet);
      await press();
      const { priceRound } = useCheckoutStore.getState();
      isGivenAway = true;
      await pay();
      if (wallet === "Google Pay") await leave();
      assert.equal(useCheckoutStore.getState().priceRound, priceRound + 1);
      assert.deepEqual([said(), stored(), pending()], [FREE, before, null]);
      await settle(4);
      assert.equal(action("Napisz do sklepu")?.getAttribute("href"), "mailto:sklep@example.com");
    });

    it("the goods become free before the delivery is picked in the sheet: the text says so and the cart asks for the price", async () => {
      isSent = true;
      store();
      const before = stored();
      const { press, said, leave } = await show(wallet);
      await press();
      isGivenAway = true;
      if (wallet === "Apple Pay") {
        await React.act(() => apple.onshippingmethodselected({ shippingMethod: { identifier: "dm_2" } }));
        assert.deepEqual(apple.states, ["open", "closed"]);
      } else {
        let answer!: GoogleAnswer;
        await React.act(async () => void (answer = await google_.change({ shippingOptionData: { id: "dm_2" } })));
        assert.equal(answer.error?.message, FREE);
        await leave();
      }
      assert.deepEqual([said(), stored()], [FREE, before]);
    });

    it("a code that pays for the goods only works with a paid delivery: with the free one the sheet has the normal price", async () => {
      isSent = true;
      store({ couponCode: "gratis" });
      const { press } = await show(wallet);
      await press();
      if (wallet === "Apple Pay") {
        assert.equal(apple.request.total.amount, "15.00");
        await React.act(() => apple.onshippingmethodselected({ shippingMethod: { identifier: "dm_2" } }));
        assert.equal(apple.updates.at(-1)!.newTotal.amount, "50.00");
      } else {
        let answer!: GoogleAnswer;
        await React.act(async () => void (answer = await google_.change({ shippingOptionData: { id: "dm_2" } })));
        assert.equal(answer.newTransactionInfo?.totalPrice, "50.00");
      }
    });

    it("goods without a delivery: the first sheet has the discount, the exact total and asks for the e-mail", async () => {
      store({ products: [{ ...MUGS, productID: "book", quantity: 1 }] });
      const { press } = await show(wallet, [{ id: "book", name: "E-book", price: 2500, quantity: 1 }]);
      await press();
      if (wallet === "Apple Pay") {
        const { total, lineItems, requiredShippingContactFields, shippingMethods, couponCode, supportsCouponCode } = apple.request;
        assert.deepEqual(total, { amount: "22.50", label: "Płatność za koszyk", type: "final" });
        assert.deepEqual(lineItems!.map(({ label, amount }) => [label, amount]), [["E-book", "25.00"], ["Kupon LATO", "-2.50"]]);
        assert.deepEqual([requiredShippingContactFields, shippingMethods, couponCode, supportsCouponCode], [["name", "email"], undefined, "lato", true]);
      } else {
        const { emailRequired, transactionInfo, shippingAddressRequired } = google_.request;
        assert.deepEqual([emailRequired, shippingAddressRequired, transactionInfo.totalPrice], [true, false, "22.50"]);
        assert.deepEqual(transactionInfo.displayItems!.map(({ label, price }) => [label, price]), [
          ["E-book", "25.00"], ["Produkty razem", "25.00"], ["Kupon LATO", "-2.50"],
        ]);
      }
    });
  });
}

describe("Apple Pay", () => {
  it("a code that gives nothing is not in the sheet's own field: it would look as if it worked", async () => {
    store({ couponCode: "koniec" });
    const { press, pay } = await show("Apple Pay");
    await press();
    const { total, couponCode, supportsCouponCode } = apple.request;
    assert.deepEqual([total.amount, couponCode, supportsCouponCode], ["50.00", undefined, true]);
    await pay();
    assert.equal(charges[0]?.order?.couponCode, "koniec", "the server still hears of it, and the total was agreed on without it");
  });

  it("names the days of a delivery only when the shop has set them", () => {
    const daysOf = (minDate?: string, maxDate?: string) => {
      const quote = { asked: {}, totalMinor: 6500, currency: "PLN", country: "PL", goods: [], methods: [{ ...COURIER, minDate, maxDate }] };
      return applePaySheet(quote as never, { text: (key) => key, merchantName: undefined }).shippingMethods[0]!.dateComponentsRange;
    };
    // Apple's months and days start at 1, and a date is a day in the calendar, not a number of days.
    assert.deepEqual(daysOf("2026-12-30", "2027-01-04"), {
      startDateComponents: { years: 2026, months: 12, days: 30, hours: 0 },
      endDateComponents: { years: 2027, months: 1, days: 4, hours: 0 },
    });
    assert.ok(daysOf("2028-02-29", "2028-02-29"));
    for (const days of [[], ["2026-12-30"], [undefined, "2026-12-30"], ["2027-01-04", "2026-12-30"], ["2027-02-29", "2027-03-01"], ["2027-13-01", "2027-13-02"], ["jutro", "2027-01-04"]]) {
      assert.equal(daysOf(...(days as [string?, string?])), undefined, JSON.stringify(days));
    }
  });

  it("the total changed since the button asked: no sheet opens, and the text says so", async () => {
    store();
    const { press, said } = await show("Apple Pay");
    addedMinor = 1000;
    await press();
    assert.deepEqual([apple.states, said()], [[], PRICE]);
    // The button has the new one now.
    await settle();
    await press();
    assert.deepEqual([apple.states, apple.request.total.amount], [["open"], "54.00"]);
  });

  for (const [what, isReplaced, text] of [
    ["another courier with the same name and price: no sheet opens", true, METHOD],
    ["another price step of the same courier: the sheet opens", false, undefined],
  ] as const) {
    it(`the server has ${what}`, async () => {
      isSent = true;
      store();
      const { press, said } = await show("Apple Pay");
      instead = { id: "dm_9", isReplaced };
      await press();
      assert.ok(asked.some(({ selectedDeliveryMethod }) => selectedDeliveryMethod === "dm_1"), "it is asked about by its id");
      assert.deepEqual([apple.states.length, said()], [text == null ? 1 : 0, text ?? ""]);
    });
  }

  it("an older Bitsnap says nothing about the delivery: then another id is another one", async () => {
    const answer = (selected: string) => () =>
      proto(GetPreOrderDetailsResponseSchema, { totalAmount: 4500, currency: "PLN", methods: [{ id: selected, name: "Kurier", amount: 1500 }], selectedDeliveryMethod: selected });
    broken.GetPreOrderDetails = answer("dm_1");
    store();
    const { press, said } = await show("Apple Pay");
    broken.GetPreOrderDetails = answer("dm_9");
    await press();
    assert.equal(said(), METHOD);
  });

  it("a code typed in the sheet is checked for this cart, and lives only in the sheet", async () => {
    store();
    const before = stored();
    const { press, pay, leave, said } = await show("Apple Pay");
    await press();
    await React.act(() => apple.oncouponcodechanged({ couponCode: "nic" }));
    const refused = apple.updates.at(-1)!;
    assert.deepEqual(refused.errors?.map(({ code, message }) => [code, message]), [["couponCodeInvalid", "Ten kod nie działa dla tego koszyka."]]);
    assert.deepEqual([refused.newTotal.amount, refused.newLineItems.at(-1)!.label], ["45.00", "Kupon LATO"]);
    await React.act(() => apple.oncouponcodechanged({ couponCode: " zima " }));
    assert.deepEqual([apple.updates.at(-1)!.newTotal.amount, apple.updates.at(-1)!.errors], ["40.00", undefined]);
    await leave();
    assert.deepEqual([stored(), said()], [before, ""]);
    await press();
    await React.act(() => apple.oncouponcodechanged({ couponCode: "zima" }));
    await pay();
    assert.deepEqual([charges[0]?.order?.couponCode, charges[0]?.shownTotalMinor], ["zima", 4000]);
    await settle(30);
    assert.deepEqual([stored().products, stored().couponCode], [[], "lato"]);
  });

  it("paid with a typed code: the code of the link was not used, so it waits for the next cart", async () => {
    page.win.history.replaceState(null, "", "/?coupon=lato");
    store({ couponCode: undefined });
    const { adoptLinkCoupon } = await import("./link-coupon.ts");
    adoptLinkCoupon(TEST_KEY, cart.storedCoupon);
    const { press, pay } = await show("Apple Pay");
    await press();
    await React.act(() => apple.oncouponcodechanged({ couponCode: "zima" }));
    await pay();
    await settle(30);
    assert.deepEqual([charges[0]?.order?.couponCode, stored().products, stored().couponCode], ["zima", [], "lato"]);
  });

  it("a code that leaves nothing to pay: the sheet says where it works and goes on with the one from before", async () => {
    store();
    const { press, pay } = await show("Apple Pay");
    await press();
    await React.act(() => apple.oncouponcodechanged({ couponCode: "gratis" }));
    const { errors, newTotal } = apple.updates.at(-1)!;
    assert.deepEqual([errors?.map(({ code, message }) => [code, message]), newTotal.amount], [[["couponCodeInvalid", "Ten kod nie działa dla tego koszyka."]], "45.00"]);
    await pay();
    assert.deepEqual([charges[0]?.order?.couponCode, charges[0]?.shownTotalMinor], ["lato", 4500]);
  });

  it("the buyer takes the code out of the sheet's field: the usual price", async () => {
    store();
    const { press, pay } = await show("Apple Pay");
    await press();
    await React.act(() => apple.oncouponcodechanged({ couponCode: "" }));
    assert.deepEqual([apple.updates.at(-1)!.newTotal.amount, apple.updates.at(-1)!.errors], ["50.00", undefined]);
    await pay();
    assert.equal(charges[0]?.order?.couponCode, undefined);
  });

  it("an address nobody delivers to: the sheet says so and another one can be picked", async () => {
    isSent = true;
    store();
    const { press, pickAddress, pay, said } = await show("Apple Pay");
    await press();
    assert.deepEqual(apple.request.total.amount, "60.00");
    await pickAddress("DE");
    assert.deepEqual(apple.updates.at(-1)!.errors?.map(({ code, message }) => [code, message]), [["addressUnserviceable", NO_DELIVERY]]);
    assert.deepEqual([apple.states, said()], [["open"], NO_DELIVERY]);
    await pickAddress("PL");
    assert.deepEqual([apple.updates.at(-1)!.errors, apple.updates.at(-1)!.newTotal.amount, said()], [undefined, "60.00", ""]);
    await React.act(() => apple.onshippingmethodselected({ shippingMethod: { identifier: "dm_2" } }));
    await pay();
    const { order, shownTotalMinor } = charges[0]!;
    assert.deepEqual([order?.selectedDeliveryMethod, order?.countryCode, shownTotalMinor], ["dm_2", "PL", 4500]);
  });

  it("two changes at one time: both answers have the total with both", async () => {
    isSent = true;
    store();
    const { press } = await show("Apple Pay");
    await press();
    await React.act(async () => {
      await Promise.all([apple.onshippingmethodselected({ shippingMethod: { identifier: "dm_2" } }), apple.oncouponcodechanged({ couponCode: "zima" })]);
    });
    assert.deepEqual(apple.updates.map(({ newTotal }) => newTotal.amount), ["40.00", "40.00"]);
  });

  for (const at of ["new", "begin"]) {
    it(`the sheet cannot be made (${at}): one text, and the next press works`, async () => {
      store();
      const { press, said } = await show("Apple Pay");
      brokenAt = at;
      await press();
      assert.deepEqual([applePresses, said()], [1, FAILED]);
      brokenAt = undefined;
      await press();
      assert.deepEqual([apple.states, said()], [["open"], ""]);
    });
  }

  for (const [name, method, step] of [
    ["the total after the press", "GetPreOrderDetails", undefined],
    ["the merchant", "ApplePayValidateMerchant", () => apple.onvalidatemerchant({ validationURL: "https://apple.example" })],
    ["the total for a delivery", "GetPreOrderDetails", () => apple.onshippingmethodselected({ shippingMethod: { identifier: "dm_1" } })],
    ["the total for an address", "products", () => apple.onshippingcontactselected({ shippingContact: { countryCode: "PL" } })],
  ] as const) {
    it(`${name} is never answered: the wait ends with a text`, async () => {
      store();
      const { press, said } = await show("Apple Pay");
      if (step != null) await press();
      broken[method] = "silent";
      if (step == null) await press();
      else await React.act(step);
      await settle(40);
      assert.deepEqual([apple.states, said()], [step == null ? [] : ["open", "closed"], FAILED]);
    });
  }

  it("a code that cannot be checked: the sheet stays with the total it had, and nothing is asked twice", async () => {
    store();
    const { press, pay } = await show("Apple Pay");
    await press();
    for (const how of ["down", "silent"] as const) {
      broken.GetPreOrderDetails = how;
      const before = asked.length;
      await React.act(() => apple.oncouponcodechanged({ couponCode: "zima" }));
      const { errors, newTotal } = apple.updates.at(-1)!;
      assert.deepEqual([errors?.map(({ message }) => message), newTotal.amount], [["Nie udało się sprawdzić kodu. Spróbuj jeszcze raz."], "45.00"]);
      assert.ok(asked.length <= before + 1);
    }
    broken = {};
    const before = asked.length;
    await React.act(() => apple.oncouponcodechanged({ couponCode: "nic" }));
    assert.equal(asked.length, before + 1, "the old total is not asked for again: Apple waits 30 seconds for the whole answer");
    await pay();
    assert.deepEqual([charges[0]?.order?.couponCode, charges[0]?.shownTotalMinor], ["lato", 4500]);
  });

  it("the shop's name stands next to the total, in the first sheet and in every answer", async () => {
    isSent = true;
    merchantName = "Kubki Oli";
    store();
    const { press } = await show("Apple Pay");
    await press();
    assert.equal(apple.request.total.label, "Kubki Oli");
    await React.act(() => apple.onshippingmethodselected({ shippingMethod: { identifier: "dm_2" } }));
    await React.act(() => apple.onshippingcontactselected({ shippingContact: { countryCode: "PL" } }));
    await React.act(() => apple.oncouponcodechanged({ couponCode: "zima" }));
    assert.deepEqual(apple.updates.map(({ newTotal }) => (newTotal as { label?: string }).label), Array(3).fill("Kubki Oli"));
  });

  it("a refused card with another page left: the sheet does not say that it went well, and the page waits for the buyer", async () => {
    store();
    broken.AuthorizeOneClickPayment = () => toBank(3, "https://payu.example/x");
    becomes = State.OPEN;
    const { press, pay, said, action } = await show("Apple Pay");
    await press();
    await pay();
    await settle(20);
    assert.deepEqual([apple.paid, apple.states, said(), opened], [[], ["open", "closed"], OTHER_PAGE, []]);
    assert.equal(action("Dokończ płatność")?.tagName, "BUTTON");
  });

  it("every line of the address goes with the payment", async () => {
    store();
    const { press } = await show("Apple Pay");
    await press();
    const contact = { givenName: "Anna", familyName: "Nowak", locality: "Warszawa", postalCode: "00-001", countryCode: "PL" };
    await React.act(() =>
      apple.onpaymentauthorized({
        payment: {
          token: { paymentData: {}, paymentMethod: {}, transactionIdentifier: "tx" },
          shippingContact: { ...contact, addressLines: ["Prosta 1", " ", "m. 12", "piętro 3"] },
          billingContact: { ...contact, addressLines: ["Prosta 1"] },
        },
      }),
    );
    const { shippingAddress, billingAddress } = charges[0]!;
    assert.deepEqual([shippingAddress?.line1, shippingAddress?.line2, billingAddress?.line2], ["Prosta 1", "m. 12, piętro 3", ""]);
  });

  it("a refused card leaves the sheet open for another one, which is another order", async () => {
    store();
    const { press, pay, said } = await show("Apple Pay");
    await press();
    broken.AuthorizeOneClickPayment = refuse("internal", "payment_refused");
    await pay();
    assert.deepEqual([apple.paid, apple.states, said()], [[1], ["open"], FAILED]);
    broken = {};
    await pay();
    assert.deepEqual([apple.paid, said(), stored().products], [[1, 0], PAID, []]);
    assert.notEqual(charges[0]!.orderId, charges[1]!.orderId);
  });

  it("the lines have the prices that the total is made of, also when the products come from a cache", async () => {
    store({ couponCode: undefined });
    offerMinor = 500;
    const { press } = await show("Apple Pay");
    await press();
    // The product that was read costs 25,00: the line is the one of the total, and nobody invents a discount.
    assert.deepEqual(apple.request.lineItems!.map(({ label, amount }) => [label, amount]), [["Kubek x 2", "45.00"]]);
    assert.equal(apple.request.total.amount, "45.00");
  });
});

describe("Google Pay", () => {
  it("asks for the authorisation callback with the shipping ones, as Google wants, and charges once in it", async () => {
    isSent = true;
    store();
    const { press, pay } = await show("Google Pay");
    await press();
    assert.deepEqual(google_.request.callbackIntents, ["SHIPPING_ADDRESS", "SHIPPING_OPTION", "PAYMENT_AUTHORIZATION"]);
    await pay();
    assert.deepEqual([charges.length, google_.results], [1, [{ transactionState: "SUCCESS" }]]);
  });

  it("an authorisation after the sheet was closed charges nothing", async () => {
    store();
    const { press, pay, leave } = await show("Google Pay");
    await press();
    const { pay: late, results } = google_;
    await leave();
    google_ = { ...google_, pay: late };
    await pay();
    assert.deepEqual([charges.length, results], [0, [{ transactionState: "ERROR" }]]);
  });

  it("goods that are not sent: only the authorisation callback", async () => {
    store({ products: [{ ...MUGS, productID: "book" }] });
    const { press, pay } = await show("Google Pay", [{ id: "book", name: "E-book", price: 2500, quantity: 2 }]);
    await press();
    assert.deepEqual(google_.request.callbackIntents, ["PAYMENT_AUTHORIZATION"]);
    await pay();
    assert.deepEqual([charges.length, google_.results], [1, [{ transactionState: "SUCCESS" }]]);
  });

  it("a refused card is said in the sheet, which stays open for another one", async () => {
    store();
    const { press, pay, said } = await show("Google Pay");
    await press();
    broken.AuthorizeOneClickPayment = refuse("internal", "payment_refused");
    await pay();
    assert.deepEqual(google_.results, [{ transactionState: "ERROR", error: { reason: "OTHER_ERROR", intent: "PAYMENT_AUTHORIZATION", message: FAILED } }]);
    broken = {};
    await pay();
    assert.deepEqual([charges.length, google_.results.at(-1), said(), stored().products], [2, { transactionState: "SUCCESS" }, PAID, []]);
    assert.notEqual(charges[0]!.orderId, charges[1]!.orderId);
  });

  it("the price changed between the button and the press: nothing is charged, and the sheet says the new amount", async () => {
    store();
    const { press, pay, said, leave } = await show("Google Pay");
    addedMinor = 1000;
    await press();
    assert.equal(google_.request.transactionInfo.totalPrice, "45.00", "Google opens in the press, so it cannot be asked before");
    broken.AuthorizeOneClickPayment = refuse("failed_precondition", "price_changed");
    await pay();
    assert.match(google_.results[0]!.error!.message, /^Cena się zmieniła, więc nic nie pobraliśmy\. Nowa kwota to 54,00\szł\. Zamknij to okno/);
    await leave();
    assert.equal(said(), PRICE);
    await press();
    assert.equal(google_.request.transactionInfo.totalPrice, "54.00");
  });

  it("the price changed and the goods are sent: the first answer in the sheet has the new total", async () => {
    isSent = true;
    store();
    const { press, pay } = await show("Google Pay");
    addedMinor = 1000;
    await press();
    let answer!: GoogleAnswer;
    await React.act(async () => void (answer = await google_.change({ callbackTrigger: "INITIALIZE" })));
    assert.equal(answer.newTransactionInfo?.totalPrice, "69.00");
    await pay();
    assert.equal(charges[0]?.shownTotalMinor, 6900);
  });

  it("the chosen delivery is gone when the buyer pays: the sheet asks for another one", async () => {
    isSent = true;
    store();
    const { press, pay } = await show("Google Pay");
    await press();
    broken.AuthorizeOneClickPayment = refuse("failed_precondition", "incorrect_delivery_method");
    await pay();
    assert.deepEqual(google_.results, [{ transactionState: "ERROR", error: { reason: "SHIPPING_OPTION_INVALID", intent: "SHIPPING_OPTION", message: METHOD } }]);
  });

  it("a refused card with another page left: the sheet says so and stays, and the page waits for the buyer", async () => {
    store();
    broken.AuthorizeOneClickPayment = () => toBank(3, "https://payu.example/x");
    becomes = State.OPEN;
    const { press, pay, said, leave, action } = await show("Google Pay");
    await press();
    await pay();
    assert.deepEqual(google_.results, [{ transactionState: "ERROR", error: { reason: "OTHER_ERROR", intent: "PAYMENT_AUTHORIZATION", message: OTHER_PAGE } }]);
    await leave();
    assert.deepEqual([said(), opened], [OTHER_PAGE, []]);
    assert.equal(action("Dokończ płatność")?.tagName, "BUTTON");
  });

  it("five options at most: the chosen one, one of every kind, then the nearest lockers", () => {
    const methods = ["dm_7_A", "dm_7_B", "dm_7_C", "dm_7_D", "dm_7_E", "dm_1", "dm_2"].map((id) => ({ id, name: id, amount: 0 }));
    const idsOf = (list: typeof methods) => fewMethods(list as never).map(({ id }) => id);
    assert.deepEqual(idsOf(methods), ["dm_7_A", "dm_1", "dm_2", "dm_7_B", "dm_7_C"]);
    assert.deepEqual(idsOf([methods[6]!, ...methods.slice(0, 6)]), ["dm_2", "dm_7_A", "dm_1", "dm_7_B", "dm_7_C"]);
    assert.deepEqual(idsOf(methods.slice(0, 2)), ["dm_7_A", "dm_7_B"]);
    const many = Array.from({ length: 7 }, (_, at) => ({ id: `dm_${at}`, name: "x", amount: 0 }));
    assert.deepEqual(idsOf(many), ["dm_0", "dm_1", "dm_2", "dm_3", "dm_4"]);
  });

  it("every line of the address goes with the payment", async () => {
    store();
    const { press } = await show("Google Pay");
    await press();
    const shippingAddress = { name: "Anna", address1: "Prosta 1", address2: "m. 12", address3: "piętro 3", locality: "Warszawa", countryCode: "PL", postalCode: "00-001" };
    await React.act(() => google_.pay({ email: "a@example.com", shippingAddress, paymentMethodData: { type: "CARD", tokenizationData: { token: "t" } } }));
    assert.deepEqual([charges[0]?.shippingAddress?.line1, charges[0]?.shippingAddress?.line2], ["Prosta 1", "m. 12, piętro 3"]);
  });

  it("the bank wants the buyer: the page goes there only when the sheet is gone", async () => {
    store();
    broken.AuthorizeOneClickPayment = () =>
      proto(OneClickAuthorizePaymentResponseSchema, { isSuccess: true, redirectUrl: "https://bank.example/3ds", orderId: charges.at(-1)!.orderId });
    const { press, pay } = await show("Google Pay");
    await press();
    await pay();
    assert.deepEqual([google_.results, opened], [[{ transactionState: "SUCCESS" }], ["https://bank.example/3ds"]]);
  });

  it("the lines are whole lines, the discount is a minus, and they add up to the total", async () => {
    isSent = true;
    store();
    const { press } = await show("Google Pay");
    await press();
    const { transactionInfo, shippingOptionParameters } = google_.request;
    assert.deepEqual(transactionInfo.displayItems!.map(({ label, price, type }) => [label, price, type]), [
      ["Kubek x 2", "50.00", "LINE_ITEM"],
      ["Produkty razem", "50.00", "SUBTOTAL"],
      ["Kurier", "15.00", "SHIPPING_OPTION"],
      ["Kupon LATO", "-5.00", "DISCOUNT"],
    ]);
    assert.equal(transactionInfo.totalPrice, "60.00");
    assert.equal(shippingOptionParameters?.defaultSelectedOptionId, "dm_1");
  });

  it("an address nobody delivers to: the sheet says so and another one can be picked", async () => {
    isSent = true;
    store();
    const { press, pay } = await show("Google Pay");
    await press();
    let answer!: GoogleAnswer;
    await React.act(async () => void (answer = await google_.change({ shippingAddress: { countryCode: "DE", postalCode: "10115" } })));
    assert.deepEqual([answer.error?.reason, answer.error?.message], ["SHIPPING_ADDRESS_UNSERVICEABLE", NO_DELIVERY]);
    await React.act(async () => void (answer = await google_.change({ shippingAddress: { countryCode: "PL", postalCode: "00-001" }, shippingOptionData: { id: "dm_2" } })));
    assert.deepEqual([answer.error, answer.newTransactionInfo?.totalPrice], [undefined, "45.00"]);
    await pay();
    assert.deepEqual([charges[0]?.order?.selectedDeliveryMethod, charges[0]?.shownTotalMinor], ["dm_2", 4500]);
  });

  it("the total for the address is never answered: the sheet does not go on with the last one", async () => {
    isSent = true;
    store();
    const { press } = await show("Google Pay");
    await press();
    broken.GetPreOrderDetails = "silent";
    let answer!: GoogleAnswer;
    await React.act(async () => void (answer = await google_.change({ shippingAddress: { countryCode: "PL", postalCode: "00-001" } })));
    assert.equal(answer.error?.reason, "OTHER_ERROR");
  });
});

process.on("exit", teardownReactPage);
