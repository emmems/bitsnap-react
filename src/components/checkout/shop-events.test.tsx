import assert from "node:assert/strict";
import { afterEach, before, beforeEach, describe, it } from "node:test";
import { resetTracker } from "@/src/analytics/core";
import { setupReactPage, teardownReactPage, TEST_KEY } from "@/src/analytics/react-testing";
import type { ShopEvent } from "@/src/analytics/shop-tools";

/** What the cart tells the analytics tools a seller connected (`window.__bitsnapEvents`). */

const page = setupReactPage();
const win = page.win as unknown as Window & {
  __bitsnapEvents?: ShopEvent[];
  __bitsnapAnalyticsTools?: string;
  dataLayer?: unknown[];
  cart?: { buyProduct(args: unknown): Promise<void> };
};

// "Next step" goes on only after every price was on screen for a second (D18).
const realNow = Date.now;
let clockOffset = 0;
Date.now = () => realNow() + clockOffset;

let React: typeof import("react");
let createRoot: typeof import("react-dom/client").createRoot;
let BitsnapCheckout: typeof import("./BitsnapCart.tsx").default;
let Bitsnap: typeof import("./methods.ts").Bitsnap;
let useCheckoutStore: typeof import("./state.ts").useCheckoutStore;

before(async () => {
  React = await import("react");
  createRoot = (await import("react-dom/client")).createRoot;
  BitsnapCheckout = (await import("./BitsnapCart.tsx")).default;
  ({ Bitsnap } = await import("./methods.ts"));
  ({ useCheckoutStore } = await import("./state.ts"));
});

const product = {
  id: "prodv2_1",
  ownerID: "o",
  name: "Mug",
  description: null,
  price: 3000,
  pricing: { regularPrice: 3000, effectivePrice: 2500 },
  currency: "EUR",
  metadata: {},
  image_url: null,
  isDeliverable: false,
};

const roots: Array<{ unmount: () => void }> = [];
const originalError = console.error;
beforeEach(() => {
  resetTracker();
  delete win.__bitsnapEvents;
  delete win.__bitsnapAnalyticsTools;
  win.dataLayer = [];
  page.win.localStorage.clear();
  page.win.localStorage.setItem("checkout", JSON.stringify({ products: [] }));
  useCheckoutStore.setState({ isCartVisible: false, numberOfProductsInCart: 0 });
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    if (url.includes("/public-commerce/products")) return json({ success: true, result: [product] });
    if (url.includes("/public-commerce/countries")) return json([{ name: "Polska", code: "PL" }]);
    if (url.includes("/public-commerce/buy")) return json({ url: "https://pay.example.test/s/1", sessionID: "s1" });
    if (init?.method === "POST" && url.endsWith("/e")) return new Response(null, { status: 202 });
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  // jsdom cannot navigate; the checkout redirect only logs.
  console.error = () => {};
});
afterEach(async () => {
  console.error = originalError;
  await React.act(async () => roots.splice(0).forEach((root) => root.unmount()));
  page.win.document.body.innerHTML = "";
  page.win.document.head.innerHTML = "";
  resetTracker();
});

async function mount(props: Partial<React.ComponentProps<typeof BitsnapCheckout>> = {}) {
  const container = page.win.document.createElement("div");
  page.win.document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await React.act(async () => {
    root.render(<BitsnapCheckout projectID={TEST_KEY} locale="pl-PL" {...props} />);
  });
}

const settle = () => React.act(async () => void (await new Promise((r) => setTimeout(r, 30))));
const add = (quantity: number) =>
  React.act(async () => void (await Bitsnap.addProductToCart("prodv2_1", quantity)));
const slot = (name: string) =>
  page.win.document.querySelector<HTMLButtonElement>(`[data-bitsnap-checkout-slot="${name}"]`)!;
const reported = () =>
  (win.__bitsnapEvents ?? []).map((event) => [
    event.type,
    event.valueMinor,
    event.currency,
    ...event.items.map((item) => `${item.itemID} ${item.name} ${item.priceMinor} x${item.quantity}`),
  ]);
const scripts = () => page.win.document.querySelectorAll('script[src*="analytics-tools"]').length;

describe("the cart and the connected analytics tools", () => {
  it("reports the cart with the price the buyer pays, each thing once", async () => {
    await mount();
    await add(2);
    await React.act(async () => Bitsnap.showCart());
    await settle();
    await settle();
    assert.deepEqual(reported(), [
      ["cart_added", 5000, "EUR", "prodv2_1 Mug 2500 x2"],
      ["cart_viewed", 5000, "EUR", "prodv2_1 Mug 2500 x2"],
    ]);

    win.__bitsnapEvents = [];
    await React.act(async () => slot("removeButton").click());
    await settle();
    assert.deepEqual(reported(), [["cart_removed", 5000, "EUR", "prodv2_1 Mug 2500 x2"]]);
  });

  it("does not report an empty cart that was only opened", async () => {
    await mount();
    await React.act(async () => Bitsnap.showCart());
    await settle();
    assert.deepEqual(reported(), []);
  });

  it("leaves the start of the checkout to the payment page, on a page without the tools", async () => {
    await mount();
    await add(4);
    await React.act(async () => Bitsnap.showCart());
    await settle();
    clockOffset += 1500;
    await React.act(async () => slot("checkoutButton").click());
    await settle();
    assert.ok(!reported().some(([type]) => type === "checkout_started"));
    // The pixels of the seller's own page get it as before.
    assert.match(JSON.stringify(win.dataLayer), /"begin_checkout"/);
    assert.equal(scripts(), 0);
  });

  it("with analyticsTools loads the hosted script and reports the start of the checkout once", async () => {
    await mount({ analyticsTools: true });
    assert.equal(scripts(), 1);
    await add(5);
    await React.act(async () => Bitsnap.showCart());
    await settle();
    clockOffset += 1500;
    await React.act(async () => slot("checkoutButton").click());
    await settle();
    assert.deepEqual(
      reported().filter(([type]) => type === "checkout_started"),
      [["checkout_started", 12500, "EUR", "prodv2_1 Mug 2500 x5"]],
    );
  });

  it("reports a product bought without the cart, at its real price", async () => {
    // `window.cart` was made by the first mount and stays, like on a page.
    await mount({ analyticsTools: true });
    await React.act(async () => void (await win.cart!.buyProduct({ productID: "prodv2_1" })));
    await settle();
    assert.deepEqual(reported(), [["checkout_started", 2500, "EUR", "prodv2_1 Mug 2500 x1"]]);
  });
});

process.on("exit", teardownReactPage);
