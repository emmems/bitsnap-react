import assert from "node:assert/strict";
import { afterEach, before, beforeEach, describe, it } from "node:test";
import { resetTracker } from "@/src/analytics/core";
import { setupReactPage, teardownReactPage, TEST_KEY } from "@/src/analytics/react-testing";
import type { ShopEvent } from "@/src/analytics/shop-tools";

/** What the cart tells the analytics tools a seller connected (`window.__bitsnapEvents`). */

const page = setupReactPage();
const win = page.win as unknown as Window & {
  __bitsnapEvents?: ShopEvent[] | { taken: ShopEvent[]; push(event: ShopEvent): void };
  __bitsnapAnalyticsTools?: string;
  BitsnapConsent?: unknown;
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
let createCheckout: typeof import("./methods.ts").createCheckout;
let setCountry: (code: string) => Promise<unknown>;
let useCheckoutStore: typeof import("./state.ts").useCheckoutStore;

before(async () => {
  React = await import("react");
  createRoot = (await import("react-dom/client")).createRoot;
  BitsnapCheckout = (await import("./BitsnapCart.tsx")).default;
  ({ Bitsnap, createCheckout } = await import("./methods.ts"));
  const { getCheckoutMethods } = await import("./CartProvider.tsx");
  setCountry = (code) => getCheckoutMethods(TEST_KEY).setCountry(code) as Promise<unknown>;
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

/** Milliseconds until the backend answers. */
let productsAfter = 0;
let buyAfter = 0;
let buyAnswers = true;
const orders: Array<Record<string, string>> = [];
const after = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const roots: Array<{ unmount: () => void }> = [];
const originalError = console.error;
beforeEach(() => {
  resetTracker();
  delete win.__bitsnapEvents;
  delete win.__bitsnapAnalyticsTools;
  delete win.BitsnapConsent;
  page.win.document.cookie = `bs_an_${TEST_KEY}=; Max-Age=0; Path=/`;
  [productsAfter, buyAfter, buyAnswers] = [0, 0, true];
  orders.length = 0;
  win.dataLayer = [];
  page.win.localStorage.clear();
  page.win.localStorage.setItem("checkout", JSON.stringify({ products: [] }));
  useCheckoutStore.setState({ isCartVisible: false, numberOfProductsInCart: 0 });
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    if (url.includes("/public-commerce/products")) {
      if (productsAfter > 0) await after(productsAfter);
      return json({ success: true, result: [product] });
    }
    if (url.includes("/public-commerce/countries")) return json([{ name: "Polska", code: "PL" }]);
    if (url.includes("/public-commerce/buy") || url.includes("/api/payment/link/auto/")) {
      orders.push(init?.headers as Record<string, string>);
      if (buyAfter > 0) await after(buyAfter);
      if (!buyAnswers) return new Response("{}", { status: 500 });
      return json({ url: "https://pay.example.test/s/1", sessionID: "s1" });
    }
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

/** The visitor agreed in the project's Bitsnap banner, and a tool knows who they are. */
function agree() {
  page.win.document.cookie = `bs_an_${TEST_KEY}=abc; Path=/`;
  win.BitsnapConsent = {
    scope: "project",
    projectKey: TEST_KEY,
    get: () => ({ id: "consent-id-0000001", ts: 1_798_000_000, bv: 3, c: { analytics: true } }),
  };
}
/** The script of the tools has started on the page. */
function runTools() {
  const taken = [...reportedEvents()];
  win.__bitsnapEvents = { taken, push: (event) => void taken.push(event) };
}
async function goToPayment() {
  await React.act(async () => Bitsnap.showCart());
  await settle();
  clockOffset += 1500;
  await React.act(async () => slot("checkoutButton").click());
  await settle();
}
const started = () => reported().filter(([type]) => type === "checkout_started");
/** Whether the order says that this page reported the start; null when it does not name the visitor at all. */
const marked = () =>
  orders.map((headers) => {
    const header = headers["X-Bitsnap-Analytics"];
    return header == null ? null : header.split(".")[6] === "1";
  });

const settle = () => React.act(async () => void (await new Promise((r) => setTimeout(r, 30))));
const add = (quantity: number) =>
  React.act(async () => void (await Bitsnap.addProductToCart("prodv2_1", quantity)));
const slot = (name: string) =>
  page.win.document.querySelector<HTMLButtonElement>(`[data-bitsnap-checkout-slot="${name}"]`)!;
const reportedEvents = () => {
  const queue = win.__bitsnapEvents ?? [];
  return Array.isArray(queue) ? queue : queue.taken;
};
const reported = () =>
  reportedEvents().map((event) => [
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

  it("leaves the start of the checkout to the payment page when the order does not carry the visitor", async () => {
    // As with the seller's own consent tool: the tools run here, and no header can be sent.
    await mount({ analyticsTools: true });
    assert.equal(scripts(), 1);
    runTools();
    await add(4);
    await goToPayment();
    assert.deepEqual(marked(), [null]);
    assert.deepEqual(started(), []);
    // The pixels of the seller's own page get it as before.
    assert.match(JSON.stringify(win.dataLayer), /"begin_checkout"/);
  });

  for (const analyticsTools of [false, true]) {
    const why = analyticsTools ? "their script is blocked" : "the seller did not turn them on";
    it(`leaves it to the payment page when the tools do not run here: ${why}`, async () => {
      agree();
      await mount({ analyticsTools });
      assert.equal(scripts(), analyticsTools ? 1 : 0);
      await add(6);
      await goToPayment();
      assert.deepEqual(marked(), [false]);
      assert.deepEqual(started(), []);
    });
  }

  it("reports the start of the checkout itself when the tools run and the order carries the visitor", async () => {
    agree();
    await mount();
    assert.equal(scripts(), 0);
    runTools();
    await add(5);
    await goToPayment();
    assert.deepEqual(marked(), [true]);
    assert.deepEqual(started(), [["checkout_started", 12500, "EUR", "prodv2_1 Mug 2500 x5"]]);
  });

  it("counts the same cart again after it was closed or had other lines, not after another address", async () => {
    const { reportCheckoutStarted } = await import("@/src/analytics/shop-tools");
    const pay = () =>
      reportCheckoutStarted({
        currency: "EUR",
        items: [{ itemID: "prodv2_1", name: "Mug", priceMinor: 2500, quantity: 1 }],
      });
    await mount();
    await add(1);
    await React.act(async () => Bitsnap.showCart());
    pay();
    await React.act(async () => void (await setCountry("DE")));
    pay();
    assert.equal(started().length, 1);
    await add(1);
    pay();
    assert.equal(started().length, 2);
    await React.act(async () => Bitsnap.hideCart());
    pay();
    assert.equal(started().length, 3);
  });
});

describe("a product bought without the cart", () => {
  const buy = async () => {
    // `window.cart` was made by the first mount and stays, like on a page.
    await mount();
    await React.act(async () => void (await win.cart!.buyProduct({ productID: "prodv2_1" })));
  };

  it("is reported at its real price once the payment page is there", async () => {
    agree();
    runTools();
    buyAfter = 40;
    await buy();
    assert.deepEqual(marked(), [true]);
    assert.deepEqual(reported(), [["checkout_started", 2500, "EUR", "prodv2_1 Mug 2500 x1"]]);
  });

  it("does not wait for its details, and is not reported a second time when they come", async () => {
    agree();
    runTools();
    productsAfter = 60;
    await buy();
    const known = [["checkout_started", 0, "PLN", "prodv2_1  0 x1"]];
    assert.deepEqual(reported(), known);
    await React.act(async () => after(90));
    assert.deepEqual(reported(), known);
  });

  it("is not reported when there is no payment page, or when that page does it", async () => {
    runTools();
    await buy();
    assert.deepEqual(marked(), [null]);
    agree();
    buyAnswers = false;
    await buy();
    assert.deepEqual(marked(), [null, true]);
    assert.deepEqual(reported(), []);
  });

  it("is reported by createCheckout too, but never for a server's key or a test order", async () => {
    agree();
    runTools();
    await mount();
    buyAfter = 40;
    const items = [{ id: "prodv2_1", quantity: 3 }];
    await createCheckout({ items, testMode: true });
    await createCheckout({ items, apiKey: "k" });
    assert.deepEqual(reported(), []);
    await createCheckout({ items });
    assert.deepEqual(reported(), [["checkout_started", 7500, "EUR", "prodv2_1 Mug 2500 x3"]]);
  });
});

process.on("exit", teardownReactPage);
