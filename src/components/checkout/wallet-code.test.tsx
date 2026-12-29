import assert from "node:assert/strict";
import { afterEach, before, beforeEach, describe, it } from "node:test";
import { create, fromBinary, toBinary, type DescMessage, type MessageInitShape } from "@bufbuild/protobuf";
import { setupReactPage, teardownReactPage, TEST_KEY } from "@/src/analytics/react-testing";
import {
  GetPreOrderDetailsRequestSchema,
  GetPreOrderDetailsResponseSchema,
  IsOneClickPaymentAvailableResponseSchema,
} from "src/gen/proto/public/v1/public_api_pb";

/*
 * Apple Pay and Google Pay with a coupon code in the cart: the sheet opens with the server's total of exactly this cart,
 * and there is no button while that is being asked or when it cannot be had. The scripts of both providers are stubs that
 * keep the total a sheet opens with.
 */

const page = setupReactPage();
const win = page.win as unknown as Record<string, unknown> & typeof page.win;

let sheets: string[] = [];
type Handler = (event: object) => Promise<void>;
/** The last sheet of Apple Pay: `states` has what was done with it. */
let apple: { states: string[] } & Record<"oncancel" | "onvalidatemerchant" | "onshippingcontactselected" | "onshippingmethodselected" | "oncouponcodechanged", Handler>;
class FakeApplePaySession {
  static STATUS_SUCCESS = 0;
  static STATUS_FAILURE = 1;
  constructor(_version: number, request: { total: { amount: string } }) {
    sheets.push(request.total.amount);
    apple = this as unknown as typeof apple;
  }
  states: string[] = [];
  begin() {
    this.states.push("open");
  }
  /** As in Safari: only a sheet that is open can be closed. */
  abort() {
    if (this.states.at(-1) !== "open") throw new Error("InvalidAccessError");
    this.states.push("closed");
  }
}
type GoogleOptions = { paymentDataCallbacks?: { onPaymentDataChanged?: (data: unknown) => Promise<{ error?: { reason: string } }> } };
let google: GoogleOptions;
let closeGoogle: { pay: (data: object) => void; leave: (why: object) => void };
class FakePaymentsClient {
  constructor(options: GoogleOptions) {
    google = options;
  }
  isReadyToPay = async () => ({ result: true, paymentMethodPresent: true });
  createButton({ onClick }: { onClick: () => void }) {
    const button = page.win.document.createElement("button");
    button.addEventListener("click", onClick);
    return button;
  }
  loadPaymentData = (request: { transactionInfo: { totalPrice: string } }) => {
    sheets.push(request.transactionInfo.totalPrice);
    return new Promise((pay, leave) => void (closeGoogle = { pay, leave }));
  };
}
win.ApplePaySession = FakeApplePaySession;
win.google = { payments: { api: { PaymentsClient: FakePaymentsClient } } };
Object.assign(globalThis, { ApplePaySession: FakeApplePaySession, google: win.google });

let React: typeof import("react");
let createRoot: typeof import("react-dom/client").createRoot;
let buttons: Record<"Apple Pay" | "Google Pay", typeof import("./ApplePay.tsx").default>;
let setProjectID: typeof import("./CartProvider.tsx").setProjectID;

before(async () => {
  React = await import("react");
  createRoot = (await import("react-dom/client")).createRoot;
  buttons = {
    "Apple Pay": (await import("./ApplePay.tsx")).default,
    "Google Pay": (await import("./GooglePay.tsx")).default as unknown as typeof import("./ApplePay.tsx").default,
  };
  ({ setProjectID } = await import("./CartProvider.tsx"));
});

const product = { id: "prod1", ownerID: "o", name: "E-book", description: null, price: 2500, currency: "PLN", metadata: {}, image_url: null };
/** What the server says about a cart: its total, a refusal, or nothing yet. */
let answer: (quantity: number, code: string | undefined) => number | "no delivery" | "failed" | Promise<number>;
const roots: Array<{ unmount: () => void }> = [];
const original = { log: console.log, error: console.error, warn: console.warn };

function proto<T extends DescMessage>(schema: T, init: MessageInitShape<T>) {
  return new Response(toBinary(schema, create(schema, init)) as BodyInit, { status: 200, headers: { "Content-Type": "application/proto" } });
}
const refuse = (code: string, message: string) =>
  new Response(JSON.stringify({ code, message }), { status: 400, headers: { "Content-Type": "application/json" } });
const FAILED = "Płatność się nie udała. Koszyk pozostał bez zmian.";
const stored = () => JSON.parse(page.win.localStorage.getItem("checkout") ?? "{}") as { country?: string };
const store = (couponCode: string | undefined, quantity = 1) =>
  page.win.localStorage.setItem(
    "checkout",
    JSON.stringify({ products: [{ id: "line", productID: "prod1", quantity }], country: "PL", couponCode }),
  );

beforeEach(() => {
  sheets = [];
  answer = (quantity) => 2250 * quantity;
  page.win.localStorage.clear();
  setProjectID(TEST_KEY);
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/IsOneClickPaymentAvailable")) {
      return proto(IsOneClickPaymentAvailableResponseSchema, {
        applePay: true,
        googlePay: true,
        googlePayConfig: { merchantId: "m", merchantName: "Shop", gateway: "payu", gatewayMerchantId: "1" },
      });
    }
    if (url.endsWith("/GetPreOrderDetails")) {
      const asked = fromBinary(GetPreOrderDetailsRequestSchema, new Uint8Array(await new Response(init?.body).arrayBuffer()));
      const said = await answer(asked.items[0]?.quantity ?? 0, asked.couponCode);
      if (said === "failed") return refuse("internal", "invalid pre order");
      if (said === "no delivery") return refuse("failed_precondition", "incorrect_delivery_method");
      return proto(GetPreOrderDetailsResponseSchema, { totalAmount: said, currency: "PLN", country: "PL" });
    }
    if (url.includes("/public-commerce/products")) {
      return new Response(JSON.stringify({ success: true, result: [product] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response(null, { status: 202 });
  }) as typeof fetch;
  console.log = console.error = console.warn = () => {};
});
afterEach(async () => {
  Object.assign(console, original);
  await React.act(async () => roots.splice(0).forEach((root) => root.unmount()));
  page.win.document.body.innerHTML = "";
});

const settle = () =>
  React.act(async () => {
    for (let turn = 0; turn < 20; turn++) await new Promise((r) => setTimeout(r, 4));
  });

async function open(name: keyof typeof buttons) {
  const container = page.win.document.createElement("div");
  page.win.document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  const Button = buttons[name];
  const render = async (quantity = 1) => {
    await React.act(async () =>
      root.render(<Button items={[{ id: "prod1", name: "E-book", price: 2500, quantity }]} analytics={false} />),
    );
    await settle();
  };
  await render();
  /** The button a buyer can use. */
  const button = () =>
    [...container.querySelectorAll<HTMLElement>("button, apple-pay-button")].find((element) => element.closest("[inert]") == null);
  /** It keeps its place while the total is asked, dimmed. */
  const isDimmed = () =>
    [...container.querySelectorAll<HTMLElement>("[inert]")].some(
      (place) => place.style.opacity === "0.5" && place.querySelector("button, apple-pay-button") != null,
    );
  const press = async () => {
    await React.act(async () => button()!.click());
    await settle();
  };
  // Yes or no: a failed assertion about an element would print the whole page.
  return { render, isShown: () => button() != null, isDimmed, press, said: () => container.querySelector("[role=status]")?.textContent };
}

for (const name of ["Apple Pay", "Google Pay"] as const) {
  describe(`${name} with a code in the cart`, () => {
    it("opens with the server's total of this cart", async () => {
      store("lato");
      const { press } = await open(name);
      await press();
      assert.deepEqual(sheets, ["22.5"]);
    });

    it("is not there while the total is asked, for the first time or for another cart", async () => {
      let tell: (total: number) => void = () => {};
      answer = () => new Promise((resolve) => (tell = resolve));
      store("lato");
      const { isShown, isDimmed, render, press } = await open(name);
      assert.equal(isShown(), false);
      // Google's first answer also says whether there is a button at all.
      assert.equal(isDimmed(), name === "Apple Pay");
      tell(2250);
      await settle();
      assert.deepEqual([isShown(), isDimmed()], [true, false]);
      store("lato", 2);
      await render(2);
      assert.equal(isShown(), false, "the total of one piece is not the total of two");
      assert.equal(isDimmed(), true);
      tell(4500);
      await settle();
      await press();
      assert.deepEqual(sheets, ["45"]);
    });

    it("is not there when the total cannot be had, and comes back with the next cart", async () => {
      answer = () => "failed";
      store("lato");
      const { isShown, isDimmed, render } = await open(name);
      assert.deepEqual([isShown(), isDimmed()], [false, false]);
      answer = () => 4500;
      store("lato", 2);
      await render(2);
      assert.equal(isShown(), true);
    });

    it("does not open with the total of the code that has just come off, or before the one that has just come", async () => {
      store("lato");
      const { isShown, render, press } = await open(name);
      let tell: (total: number) => void = () => {};
      answer = () => new Promise((resolve) => (tell = resolve));
      store("zima");
      await render();
      assert.equal(isShown(), false);
      tell(2000);
      await settle();
      store(undefined);
      await render();
      // Apple Pay without a code starts with the products, as before codes; Google Pay waits for its new total.
      if (name === "Google Pay") {
        assert.equal(isShown(), false);
        tell(2500);
        await settle();
      }
      await press();
      assert.deepEqual(sheets, ["25"]);
    });
  });
}

describe("Apple Pay that cannot go on says so", () => {
  for (const code of ["lato", undefined]) {
    it(`the question after the press fails, ${code ? "with" : "without"} a code`, async () => {
      store(code);
      const { press, said, isShown } = await open("Apple Pay");
      assert.equal(said(), "");
      answer = () => "failed";
      await press();
      assert.deepEqual([apple.states, said(), isShown()], [[], FAILED, true]);
      // The next press starts anew.
      answer = () => 2250;
      await press();
      assert.deepEqual([apple.states, said()], [["open"], ""]);
    });
  }

  const steps = {
    "the merchant is not confirmed": ["onvalidatemerchant", { validationURL: "https://apple.example" }],
    "no total for the address": ["onshippingcontactselected", { shippingContact: { countryCode: "DE", postalCode: "10115" } }],
    "no total for the delivery": ["onshippingmethodselected", { shippingMethod: { identifier: "dm_1" } }],
    "no total for another code": ["oncouponcodechanged", { couponCode: "zima" }],
  } as const;
  for (const [name, [step, event]] of Object.entries(steps)) {
    it(`${name}: the sheet closes once`, async () => {
      store(undefined);
      const { press, said } = await open("Apple Pay");
      await press();
      answer = () => "failed";
      await React.act(async () => apple[step](event));
      await settle();
      assert.deepEqual([apple.states, said()], [["open", "closed"], FAILED]);
    });
  }
});

it("Apple Pay says nothing when the buyer closed the sheet before the answer came", async () => {
  store(undefined);
  const { press, said } = await open("Apple Pay");
  await press();
  let refuse = () => {};
  answer = () => new Promise((_, reject) => (refuse = () => reject(new Error("down"))));
  await React.act(async () => {
    void apple.onshippingmethodselected({ shippingMethod: { identifier: "dm_1" } });
    await new Promise((r) => setTimeout(r, 5));
    apple.oncancel({});
    refuse();
  });
  await settle();
  assert.deepEqual([apple.states, said()], [["open"], ""]);
});

it("Apple Pay on a page pays for its own product: the cart becomes that, unless the product cannot be read", async () => {
  const other = { products: [{ id: "line", productID: "prod2", quantity: 3 }], country: "PL" };
  const lines = () =>
    (JSON.parse(page.win.localStorage.getItem("checkout")!) as typeof other).products.map(({ productID, quantity }) => [productID, quantity]);
  page.win.localStorage.setItem("checkout", JSON.stringify(other));
  const { press, said } = await open("Apple Pay");
  const works = globalThis.fetch;
  let isDown = true;
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    if (!String(input).includes("/public-commerce/products")) return works(input, init);
    if (isDown) throw new Error("down");
    // The shop has only the other product now.
    return Response.json({ success: true, result: [{ ...product, id: "prod2" }] });
  }) as typeof fetch;
  await press();
  assert.deepEqual([lines(), said()], [[["prod2", 3]], FAILED]);
  isDown = false;
  await press();
  assert.deepEqual([lines(), said()], [[["prod2", 3]], FAILED]);
  globalThis.fetch = works;
  await press();
  assert.deepEqual([lines(), said()], [[["prod1", 1]], ""]);
});

it("Apple Pay closes the sheet once when two questions of it fail", async () => {
  store(undefined);
  const { press, said } = await open("Apple Pay");
  await press();
  answer = () => "failed";
  await React.act(async () => {
    const delivery = apple.onshippingmethodselected({ shippingMethod: { identifier: "dm_1" } });
    await Promise.all([delivery, apple.oncouponcodechanged({ couponCode: "zima" })]);
  });
  await settle();
  assert.deepEqual([apple.states, said() === ""], [["open", "closed"], false]);
});

describe("without a code", () => {
  it("Apple Pay starts with the products while the total is asked and when it cannot be had, as before", async () => {
    const silence = new Promise<number>(() => {});
    for (const said of [silence, "failed"] as const) {
      answer = () => said;
      store(undefined);
      const { press } = await open("Apple Pay");
      answer = () => silence;
      await press();
    }
    assert.deepEqual(sheets, ["25", "25"]);
  });

  it("no wallet for goods the shop cannot deliver: the payment would be refused", async () => {
    answer = () => "no delivery";
    store(undefined);
    for (const name of ["Apple Pay", "Google Pay"] as const) assert.equal((await open(name)).isShown(), false, name);
  });

  it("Google Pay does not go on with the last total when the one for the new address cannot be had", async () => {
    store(undefined);
    const { press } = await open("Google Pay");
    await press();
    answer = () => "no delivery";
    let said: { error?: { reason: string } } | undefined;
    await React.act(async () => {
      said = await google.paymentDataCallbacks!.onPaymentDataChanged!({ shippingAddress: { countryCode: "DE", postalCode: "10115" } });
    });
    assert.equal(said?.error?.reason, "OTHER_ERROR");
  });

  const abroad = { shippingAddress: { countryCode: "DE", postalCode: "10115" }, shippingOptionData: { id: "dhl" } };
  for (const [how, close, text] of [
    ["the buyer closes it", () => closeGoogle.leave({ statusCode: "CANCELED" }), ""],
    ["it breaks", () => closeGoogle.leave({ statusCode: "INTERNAL_ERROR" }), FAILED],
    ["the payment is refused", () => closeGoogle.pay({ paymentMethodData: { tokenizationData: { token: "t" } } }), FAILED],
  ] as const) {
    it(`Google Pay leaves the cart its delivery when ${how}`, async () => {
      store("LATO");
      const { press, said } = await open("Google Pay");
      const before = stored();
      await press();
      await React.act(async () => void (await google.paymentDataCallbacks!.onPaymentDataChanged!(abroad)));
      assert.equal(stored().country, "DE");
      await React.act(async () => close());
      await settle();
      assert.deepEqual([stored(), said()], [before, text]);
    });
  }
});

process.on("exit", teardownReactPage);
