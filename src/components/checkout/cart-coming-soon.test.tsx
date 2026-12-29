import assert from "node:assert/strict";
import { afterEach, before, beforeEach, describe, it } from "node:test";
import { resetTracker } from "@/src/analytics/core";
import { setupReactPage, teardownReactPage, TEST_KEY } from "@/src/analytics/react-testing";

const page = setupReactPage();

// The price gate (D18) lets "next step" through only after a second on screen.
const realNow = Date.now;
let clockOffset = 0;
Date.now = () => realNow() + clockOffset;
const lookAtCart = () => void (clockOffset += 1500);

let React: typeof import("react");
let createRoot: typeof import("react-dom/client").createRoot;
let BitsnapCheckout: typeof import("./BitsnapCart.tsx").default;
let Bitsnap: typeof import("./methods.ts").Bitsnap;
let createPaymentURL: typeof import("./methods.ts").createPaymentURL;
let pageNavigation: typeof import("./coming-soon.ts").pageNavigation;
let useCheckoutStore: typeof import("./state.ts").useCheckoutStore;

before(async () => {
  React = await import("react");
  createRoot = (await import("react-dom/client")).createRoot;
  BitsnapCheckout = (await import("./BitsnapCart.tsx")).default;
  ({ Bitsnap, createPaymentURL } = await import("./methods.ts"));
  ({ pageNavigation } = await import("./coming-soon.ts"));
  ({ useCheckoutStore } = await import("./state.ts"));
});

const product = {
  id: "prod1",
  ownerID: "o",
  name: "Mug",
  description: null,
  price: 2500,
  currency: "PLN",
  metadata: {},
  image_url: null,
  isDeliverable: false,
  variants: [{ id: "var1", name: "Blue", price: 2500, currency: "PLN" }],
};

const SOON = `https://bitsnap.pl/payment/unavailable/${TEST_KEY}?reason=soon&product=var1`;

let buyResponse: () => Response | Promise<Response>;
let buyCount = 0;
let opened: string[] = [];
const roots: Array<{ unmount: () => void }> = [];
const originalOpen = { fn: undefined as undefined | ((url: string) => void) };
const originalError = console.error;
const originalWarn = console.warn;

beforeEach(() => {
  resetTracker();
  page.win.localStorage.clear();
  page.win.localStorage.setItem("checkout", JSON.stringify({ products: [] }));
  useCheckoutStore.setState({ isCartVisible: false, numberOfProductsInCart: 0 });
  buyCount = 0;
  opened = [];
  originalOpen.fn ??= pageNavigation.open;
  pageNavigation.open = (url: string) => void opened.push(url);
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    if (url.includes("/public-commerce/products")) return json({ success: true, result: [product] });
    if (url.includes("/public-commerce/countries")) return json([{ name: "Polska", code: "PL" }]);
    if (url.includes("/public-commerce/buy")) {
      buyCount += 1;
      return buyResponse();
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
  if (originalOpen.fn != null) pageNavigation.open = originalOpen.fn;
  await React.act(async () => roots.splice(0).forEach((root) => root.unmount()));
  page.win.document.body.innerHTML = "";
  resetTracker();
});

async function mount() {
  const container = page.win.document.createElement("div");
  page.win.document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await React.act(async () => {
    root.render(<BitsnapCheckout projectID={TEST_KEY} locale="pl-PL" analytics={false} />);
  });
}

const settle = () => React.act(async () => void (await new Promise((r) => setTimeout(r, 30))));

/** Adds a product, opens the cart and clicks "Przejdź do kasy"; returns the error text. */
async function checkout() {
  await mount();
  await React.act(async () => void (await Bitsnap.addProductToCart("var1", 1)));
  await React.act(async () => Bitsnap.showCart());
  await settle();
  const button = page.win.document.querySelector<HTMLButtonElement>('[data-bitsnap-checkout-slot="checkoutButton"]')!;
  lookAtCart();
  await React.act(async () => button.click());
  await settle();
  return page.win.document.querySelector('[data-bitsnap-checkout-slot="error"]')?.textContent;
}

const jsonError = (status: number, body: unknown) => () =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const noGateway = (extra: Record<string, unknown> = {}) =>
  jsonError(400, { success: false, code: "no-payment-gateway", error: "Brak bramki", ...extra });
const NO_GATEWAY_TEXT =
  "Ten sklep nie przyjmuje jeszcze płatności online. Spróbuj ponownie później lub skontaktuj się ze sprzedawcą.";

const cartLines = () =>
  (JSON.parse(page.win.localStorage.getItem("checkout") ?? "{}") as { products?: Array<{ productID: string }> })
    .products ?? [];

describe("cart: a shop that takes no payments yet", () => {
  it("opens the shop's payments soon page once and keeps the cart", async () => {
    buyResponse = noGateway({ comingSoonUrl: SOON });
    const text = await checkout();
    assert.deepEqual(opened, [SOON]);
    assert.equal(buyCount, 1, "no second /buy");
    assert.equal(text, undefined, "no error shown");
    assert.deepEqual(cartLines().map((line) => line.productID), ["var1"], "the cart stays");
    assert.deepEqual(JSON.parse(page.win.localStorage.getItem("bitsnap-purchase") ?? "[]").flatMap((one: { orders: unknown[] }) => one.orders), [], "nothing remembered as an order");
  });

  it("stays on the page when the buyer closes the cart while the request runs", async () => {
    buyResponse = async () => {
      useCheckoutStore.setState({ isCartVisible: false });
      await new Promise((r) => setTimeout(r, 10));
      return noGateway({ comingSoonUrl: SOON })();
    };
    await checkout();
    assert.equal(buyCount, 1);
    assert.equal(useCheckoutStore.getState().isCartVisible, false);
    assert.deepEqual(opened, [], "no redirect after the cart was closed");
    assert.deepEqual(cartLines().map((line) => line.productID), ["var1"], "the cart stays");
  });

  it("shows the error as before when the server sends no address (older backend)", async () => {
    buyResponse = noGateway();
    assert.equal(await checkout(), NO_GATEWAY_TEXT);
    assert.deepEqual(opened, []);
  });

  for (const [name, url] of [
    ["another host", `https://evil.example/payment/unavailable/${TEST_KEY}?reason=soon&product=var1`],
    ["another shop", "https://bitsnap.pl/payment/unavailable/otherProj?reason=soon&product=var1"],
    ["another product", `https://bitsnap.pl/payment/unavailable/${TEST_KEY}?reason=soon&product=var9`],
    ["an extra parameter", `${SOON}&next=https://evil.example`],
    ["javascript:", "javascript:alert(1)"],
  ] as const) {
    it(`ignores a forged address (${name}) and shows the error`, async () => {
      buyResponse = noGateway({ comingSoonUrl: url });
      assert.equal(await checkout(), NO_GATEWAY_TEXT);
      assert.deepEqual(opened, []);
    });
  }

  it("does not follow an address that comes with another code", async () => {
    buyResponse = jsonError(400, {
      success: false,
      code: "shipping-not-configured",
      error: "x",
      comingSoonUrl: SOON,
    });
    const text = await checkout();
    assert.deepEqual(opened, []);
    assert.ok(text != null && text.length > 0);
  });
});

describe("window.cart.buyProduct (embedded buy button)", () => {
  async function buyProduct() {
    await mount();
    const cart = (page.win as unknown as { cart: { buyProduct: (args: unknown) => Promise<void> } }).cart;
    await React.act(async () => cart.buyProduct({ productID: "var1" }));
    await settle();
    return page.win.document.querySelector('[data-bitsnap-checkout-slot="error"]')?.textContent;
  }

  it("opens the payments soon page instead of the redirect notice", async () => {
    buyResponse = noGateway({ comingSoonUrl: SOON });
    const text = await buyProduct();
    assert.deepEqual(opened, [SOON]);
    assert.equal(buyCount, 1);
    assert.equal(useCheckoutStore.getState().isCartVisible, false, "the cart does not pop up with an error");
    assert.equal(text, undefined);
  });

  it("keeps the redirect notice for a forged address and for an older backend", async () => {
    buyResponse = noGateway({ comingSoonUrl: "https://evil.example/x" });
    await buyProduct();
    assert.deepEqual(opened, []);
    assert.equal(useCheckoutStore.getState().isCartVisible, true, "the notice opens the cart");
  });
});

describe("createPaymentURL", () => {
  it("returns the trusted page in data, so custom carts can open it", async () => {
    buyResponse = noGateway({ comingSoonUrl: SOON });
    assert.deepEqual(await createPaymentURL({ items: [{ id: "var1", quantity: 1 }] } as never), {
      ERR: true,
      error: "no-payment-gateway",
      type: "badInput",
      data: { message: "Brak bramki", comingSoonUrl: SOON },
    });
  });

  it("drops a page for another product than the first item", async () => {
    buyResponse = noGateway({ comingSoonUrl: SOON });
    const result = await createPaymentURL({ items: [{ id: "other", quantity: 1 }] } as never);
    assert.deepEqual((result as { data?: unknown }).data, { message: "Brak bramki" });
  });
});

process.on("exit", teardownReactPage);
