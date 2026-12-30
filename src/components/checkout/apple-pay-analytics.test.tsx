import assert from "node:assert/strict";
import { afterEach, before, beforeEach, describe, it } from "node:test";
import { create, fromBinary, toBinary, type DescMessage, type MessageInitShape } from "@bufbuild/protobuf";
import { resetTracker } from "@/src/analytics/core";
import { collector, findPII, setupReactPage, teardownReactPage, TEST_KEY } from "@/src/analytics/react-testing";
import {
  GetPreOrderDetailsResponseSchema,
  IsOneClickPaymentAvailableResponseSchema,
  OneClickAuthorizePaymentRequestSchema,
  OneClickAuthorizePaymentResponseSchema,
  type OneClickAuthorizePaymentRequest,
} from "src/gen/proto/public/v1/public_api_pb";
import { FakePurchases } from "./purchase-testing";
import { State } from "./purchase";

const page = setupReactPage();

/** The Apple Pay session the button creates; the test drives its callbacks. */
class FakeApplePaySession {
  static STATUS_SUCCESS = 0;
  static STATUS_FAILURE = 1;
  static instances: FakeApplePaySession[] = [];
  [key: string]: unknown;
  completed: number[] = [];
  began = false;
  constructor() {
    FakeApplePaySession.instances.push(this);
  }
  begin() {
    this.began = true;
  }
  aborted = 0;
  abort() {
    this.aborted++;
  }
  completePayment(result: { status: number }) {
    this.completed.push(result.status);
  }
  completeShippingMethodSelection() {}
  completeCouponCodeChange() {}
}
(page.win as unknown as Record<string, unknown>).ApplePaySession = FakeApplePaySession;
Object.assign(globalThis, { ApplePaySession: FakeApplePaySession });

let React: typeof import("react");
let createRoot: typeof import("react-dom/client").createRoot;
let ApplePayButton: typeof import("./ApplePay.tsx").default;
let setProjectID: typeof import("./CartProvider.tsx").setProjectID;
let purchaseOf: typeof import("./CartProvider.tsx").purchaseOf;

before(async () => {
  React = await import("react");
  createRoot = (await import("react-dom/client")).createRoot;
  ApplePayButton = (await import("./ApplePay.tsx")).default;
  ({ setProjectID, purchaseOf } = await import("./CartProvider.tsx"));
});

const product = { id: "prod1", ownerID: "o", name: "Mug", description: null, price: 2500, currency: "PLN", metadata: {}, image_url: null };
let authorizeSucceeds = true;
let preOrder: MessageInitShape<typeof GetPreOrderDetailsResponseSchema>;
let hasPriceChanged = false;
let charges: OneClickAuthorizePaymentRequest[] = [];
/** What a server of today says about the payment; an older one names no order. */
let state: number | undefined;
let shop = new FakePurchases();
const roots: Array<{ unmount: () => void }> = [];
const originalLog = console.log;
const originalError = console.error;

function proto<T extends DescMessage>(schema: T, init: MessageInitShape<T>) {
  return new Response(toBinary(schema, create(schema, init)) as BodyInit, {
    status: 200,
    headers: { "Content-Type": "application/proto" },
  });
}

beforeEach(() => {
  resetTracker();
  authorizeSucceeds = true;
  preOrder = { totalAmount: 2500, currency: "PLN", country: "PL" };
  hasPriceChanged = false;
  state = undefined;
  shop = new FakePurchases();
  charges = [];
  FakeApplePaySession.instances = [];
  page.win.localStorage.clear();
  purchaseOf("bitsnap-button-order:prod1").say(undefined);
  page.win.localStorage.setItem("checkout", JSON.stringify({ products: [] }));
  setProjectID(TEST_KEY);
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/IsOneClickPaymentAvailable")) {
      return proto(IsOneClickPaymentAvailableResponseSchema, { applePay: true });
    }
    if (url.endsWith("/GetPreOrderDetails")) {
      return proto(GetPreOrderDetailsResponseSchema, preOrder);
    }
    if (url.endsWith("/AuthorizeOneClickPayment")) {
      charges.push(fromBinary(OneClickAuthorizePaymentRequestSchema, new Uint8Array(await new Response(init?.body).arrayBuffer())));
      if (hasPriceChanged) {
        return new Response(JSON.stringify({ code: "failed_precondition", message: "price_changed" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (state != null) shop.takeRequest(charges.at(-1)!);
      return proto(OneClickAuthorizePaymentResponseSchema, {
        isSuccess: authorizeSucceeds,
        redirectUrl: "",
        transactionId: "tx",
        orderId: state != null ? charges.at(-1)!.orderId : undefined,
      });
    }
    for (const attempt of shop.live()) attempt.state = state ?? State.UNKNOWN;
    const answer = await shop.fetch(url.split("/").at(-1)!, init);
    if (answer != null) return answer;
    if (url.includes("/public-commerce/products")) {
      return new Response(JSON.stringify({ success: true, result: [product] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(null, { status: 202 });
  }) as typeof fetch;
  console.log = () => {};
  console.error = () => {};
});
afterEach(async () => {
  console.log = originalLog;
  console.error = originalError;
  await React.act(async () => roots.splice(0).forEach((root) => root.unmount()));
  page.win.document.body.innerHTML = "";
  resetTracker();
});

/** In turns, not in one stretch: on a busy machine the amount would come after the click. */
const settle = () =>
  React.act(async () => {
    for (let turn = 0; turn < 10; turn++) await new Promise((r) => setTimeout(r, 4));
  });

/** Mounts the button, clicks it and returns the session it started. */
async function start(analytics: React.ComponentProps<typeof ApplePayButton>["analytics"]) {
  const container = page.win.document.createElement("div");
  page.win.document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await React.act(async () => {
    root.render(<ApplePayButton items={[{ id: "prod1", name: "Mug", price: 2500, quantity: 1 }]} analytics={analytics} />);
  });
  await settle();
  const button = container.querySelector<HTMLElement>("button, apple-pay-button, [role=button]");
  assert.ok(button, "the Apple Pay button renders");
  await React.act(async () => button!.click());
  await settle();
  return FakeApplePaySession.instances[0];
}

describe("ApplePayButton analytics", () => {
  it("reports the click and the wallet as the chosen payment method", async () => {
    const seen = collector();
    const session = await start({ onEvent: seen.onEvent });
    assert.ok(session?.began);
    assert.deepEqual(seen.names().slice(0, 2), ["apple_pay_clicked", "payment_method_selected"]);
    assert.deepEqual(seen.named("payment_method_selected")[0].props, { gateway: "apple_pay", method: "apple_pay" });
  });

  it("reports cancel once", async () => {
    const seen = collector();
    const session = await start({ onEvent: seen.onEvent });
    await React.act(async () => {
      (session.oncancel as (e: unknown) => void)({});
      (session.oncancel as (e: unknown) => void)({});
    });
    assert.deepEqual(seen.named("apple_pay_result").map((e) => e.props), [{ outcome: "cancel" }]);
  });

  it("reports the delivery choice and a successful payment without any personal data", async () => {
    const seen = collector();
    const session = await start({ onEvent: seen.onEvent });
    await React.act(async () => {
      await (session.onshippingmethodselected as (e: unknown) => Promise<void>)({
        shippingMethod: { identifier: "inpost" },
      });
    });
    await React.act(async () => {
      await (session.onpaymentauthorized as (e: unknown) => Promise<void>)({
        payment: {
          token: { paymentData: {}, paymentMethod: {}, transactionIdentifier: "tx" },
          billingContact: { givenName: "Jane", familyName: "Doe", emailAddress: "jane.doe@example.com", phoneNumber: "+48123456789" },
          shippingContact: { givenName: "Jane", emailAddress: "jane.doe@example.com", addressLines: ["Main St 1"], postalCode: "00-001" },
        },
      });
    });
    assert.deepEqual(seen.named("delivery_method_selected").map((e) => e.props), [{ method: "inpost" }]);
    assert.deepEqual(seen.named("payment_submitted").map((e) => e.props), [{ gateway: "apple_pay", method: "apple_pay" }]);
    assert.deepEqual(seen.named("apple_pay_result").map((e) => e.props), [{ outcome: "success" }]);
    assert.deepEqual(findPII(seen.events), []);
    assert.ok(!JSON.stringify(seen.events).includes("Doe"));
    assert.ok(!JSON.stringify(seen.events).includes("00-001"));
  });

  for (const [status, expected] of [["PAID", [{ outcome: "success" }]], ["ENDED", [{ outcome: "fail" }]], ["OPEN", []]] as const) {
    it(`an accepted payment is a sale only when it is paid: ${status}`, async () => {
      state = State.OPEN;
      const seen = collector();
      const session = await start({ onEvent: seen.onEvent });
      const setTimer = globalThis.setTimeout;
      globalThis.setTimeout = ((run: () => void, ms = 0) => setTimer(run, ms / 200)) as typeof setTimeout;
      const now = Date.now;
      const from = now();
      Date.now = () => from + (now() - from) * 200;
      try {
        await React.act(async () => {
          await (session.onpaymentauthorized as (e: unknown) => Promise<void>)({
            payment: { token: { paymentData: {}, paymentMethod: {}, transactionIdentifier: "tx" } },
          });
        });
        assert.deepEqual([session.completed, seen.named("apple_pay_result").length], [[FakeApplePaySession.STATUS_SUCCESS], 0]);
        state = State[status];
        await settle();
        await settle();
        await settle();
        await settle();
        await settle();
        await settle();
      } finally {
        globalThis.setTimeout = setTimer;
        Date.now = now;
      }
      assert.deepEqual(seen.named("apple_pay_result").map((e) => e.props), expected);
    });
  }

  it("reports a declined payment as fail", async () => {
    authorizeSucceeds = false;
    const seen = collector();
    const session = await start({ onEvent: seen.onEvent });
    await React.act(async () => {
      await (session.onpaymentauthorized as (e: unknown) => Promise<void>)({
        payment: { token: { paymentData: {}, paymentMethod: {}, transactionIdentifier: "tx" } },
      });
    });
    assert.deepEqual(seen.named("apple_pay_result").map((e) => e.props), [{ outcome: "fail" }]);
  });

  it("sends nothing with analytics={false}", async () => {
    const seen = collector();
    const session = await start(false);
    await React.act(async () => (session.oncancel as (e: unknown) => void)({}));
    assert.equal(seen.events.length, 0);
    assert.equal(page.pendingBeacons(), 0);
  });
});

describe("ApplePayButton amount", () => {
  const pay = (session: FakeApplePaySession) =>
    React.act(async () => {
      await (session.onpaymentauthorized as (e: unknown) => Promise<void>)({
        payment: { token: { paymentData: {}, paymentMethod: {}, transactionIdentifier: "tx" } },
      });
    });
  /** The region stays on the page, also with nothing to say. */
  const status = () => page.win.document.querySelector('[data-bitsnap-checkout-part="purchase"]')?.textContent;

  it("sends the amount of the sheet: the first one, then the one of the last change with the delivery it has selected", async () => {
    const session = await start(false);
    authorizeSucceeds = false;
    await pay(session);
    authorizeSucceeds = true;
    assert.equal(charges[0]?.shownTotalMinor, 2500);

    preOrder = {
      totalAmount: 3551,
      currency: "PLN",
      country: "PL",
      selectedDeliveryMethod: "courier_1",
      methods: [{ id: "courier_1", name: "Kurier", amount: 1301 }, { id: "box_2", name: "Paczkomat", amount: 900 }],
      couponCode: "lato",
      couponValue: 250,
    };
    await React.act(async () => {
      await (session.oncouponcodechanged as (e: unknown) => Promise<void>)({ couponCode: " lato " });
    });
    await pay(session);
    assert.equal(charges[1]?.shownTotalMinor, 3551);
    assert.equal(charges[1]?.order?.selectedDeliveryMethod, "courier_1");
    assert.equal(charges[1]?.order?.couponCode, "lato");
  });

  it("asks for the payment of the country and the delivery whose price the sheet shows", async () => {
    page.win.localStorage.setItem("checkout", JSON.stringify({ products: [], country: "DE", selectedDeliveryMethod: "gone_9" }));
    preOrder = {
      totalAmount: 5500, currency: "PLN", country: "PL", selectedDeliveryMethod: "dhl_3", methods: [{ id: "dhl_3", name: "DHL", amount: 3000 }],
    };
    const session = await start(false);
    // The cart is changed under the open sheet: the payment is still about what the sheet shows.
    page.win.localStorage.setItem("checkout", JSON.stringify({ products: [], country: "PL" }));
    await pay(session);
    assert.equal(charges[0]?.shownTotalMinor, 5500);
    assert.equal(charges[0]?.order?.countryCode, "DE");
    assert.equal(charges[0]?.order?.selectedDeliveryMethod, "dhl_3");
  });

  it("says that the price changed and shows the new one next time", async () => {
    const session = await start(false);
    preOrder = { totalAmount: 3000, currency: "PLN", country: "PL" };
    hasPriceChanged = true;
    await pay(session);
    assert.deepEqual([session.completed, session.aborted], [[], 1], "a sheet with an old amount closes");
    assert.match(status() ?? "", /nic nie pobraliśmy|didn't charge you/);
    await settle();
    hasPriceChanged = false;
    await React.act(async () => page.win.document.querySelector<HTMLElement>("button, apple-pay-button, [role=button]")!.click());
    await settle();
    assert.equal(status(), "");
    await pay(FakeApplePaySession.instances[1]!);
    assert.equal(charges[1]?.shownTotalMinor, 3000);
  });
});

process.on("exit", teardownReactPage);
