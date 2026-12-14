import assert from "node:assert/strict";
import { afterEach, before, describe, it } from "node:test";
import { createBitsnap, createMemoryStorage, type BitsnapClient } from "@bitsnap/core";
import { setupReactPage } from "./analytics/react-testing.ts";

const page = setupReactPage();

let React: typeof import("react");
let createRoot: typeof import("react-dom/client").createRoot;
let BitsnapProvider: typeof import("./bitsnap-provider.tsx").BitsnapProvider;
let useBitsnap: typeof import("./bitsnap-provider.tsx").useBitsnap;
let getDefaultBitsnapClient: typeof import("./bitsnap-provider.tsx").getDefaultBitsnapClient;
let resetDefaultBitsnapClient: typeof import("./bitsnap-provider.tsx").resetDefaultBitsnapClient;
let setProjectID: typeof import("./components/checkout/CartProvider.tsx").setProjectID;
let setCustomHost: typeof import("./components/checkout/constants.ts").setCustomHost;
let setLocale: typeof import("./components/checkout/locale.ts").setLocale;

before(async () => {
  React = await import("react");
  createRoot = (await import("react-dom/client")).createRoot;
  ({
    BitsnapProvider,
    useBitsnap,
    getDefaultBitsnapClient,
    resetDefaultBitsnapClient,
  } = await import("./bitsnap-provider.tsx"));
  ({ setProjectID } = await import("./components/checkout/CartProvider.tsx"));
  ({ setCustomHost } = await import("./components/checkout/constants.ts"));
  ({ setLocale } = await import("./components/checkout/locale.ts"));
});

afterEach(() => {
  page.win.document.body.innerHTML = "";
  resetDefaultBitsnapClient();
  setCustomHost("https://bitsnap.pl");
  setLocale(undefined);
});

async function mount(element: React.ReactElement) {
  const container = page.win.document.createElement("div");
  page.win.document.body.appendChild(container);
  const root = createRoot(container);
  await React.act(async () => root.render(element));
  return { unmount: () => React.act(async () => root.unmount()) };
}

describe("<BitsnapProvider> and useBitsnap()", () => {
  it("provides a configured client from config props", async () => {
    let seen: BitsnapClient | undefined;
    function Consumer() {
      seen = useBitsnap();
      return null;
    }

    const storage = createMemoryStorage();
    const mounted = await mount(
      React.createElement(
        BitsnapProvider,
        {
          projectId: "proj-a",
          host: "https://shop.example.test",
          locale: "en-US",
          storage,
          storageKeyPrefix: "shopA:",
        },
        React.createElement(Consumer),
      ),
    );

    assert.ok(seen);
    assert.equal(seen.config.projectId, "proj-a");
    assert.equal(seen.config.host, "https://shop.example.test");
    assert.equal(seen.config.locale, "en-US");
    assert.equal(seen.config.storageKeyPrefix, "shopA:");
    await mounted.unmount();
  });

  it("provides an explicit client instance without destroying it on unmount", async () => {
    const custom = createBitsnap({
      projectId: "proj-custom",
      storage: createMemoryStorage(),
    });
    custom.cart.addProduct({ productID: "p1", quantity: 2 });

    let seen: BitsnapClient | undefined;
    function Consumer() {
      seen = useBitsnap();
      return null;
    }

    const mounted = await mount(
      React.createElement(
        BitsnapProvider,
        { client: custom },
        React.createElement(Consumer),
      ),
    );

    assert.equal(seen, custom);
    await mounted.unmount();
    assert.equal(custom.cart.getSnapshot().products.length, 1);
    custom.destroy();
  });

  it("isolates sibling providers with separate storage", async () => {
    let clientA: BitsnapClient | undefined;
    let clientB: BitsnapClient | undefined;

    function ConsumerA() {
      clientA = useBitsnap();
      return null;
    }
    function ConsumerB() {
      clientB = useBitsnap();
      return null;
    }

    const mounted = await mount(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(
          BitsnapProvider,
          { projectId: "proj-1", storage: createMemoryStorage() },
          React.createElement(ConsumerA),
        ),
        React.createElement(
          BitsnapProvider,
          { projectId: "proj-2", storage: createMemoryStorage() },
          React.createElement(ConsumerB),
        ),
      ),
    );

    assert.ok(clientA && clientB);
    assert.notEqual(clientA, clientB);
    clientA.cart.addProduct({ productID: "only-in-a", quantity: 1 });
    assert.equal(clientA.cart.getSnapshot().products.length, 1);
    assert.equal(clientB.cart.getSnapshot().products.length, 0);
    await mounted.unmount();
  });

  it("falls back to lazy defaultBitsnapClient from legacy globals when rendered without a provider", async () => {
    setProjectID("legacy-proj");
    setCustomHost("https://legacy.example.test");
    setLocale("en");

    let first: BitsnapClient | undefined;
    function Consumer() {
      first = useBitsnap();
      return null;
    }

    const mounted = await mount(React.createElement(Consumer));
    assert.ok(first);
    assert.equal(first.config.projectId, "legacy-proj");
    assert.equal(first.config.host, "https://legacy.example.test");
    assert.equal(first.config.locale, "en-US");
    await mounted.unmount();
  });

  it("survives React <StrictMode> simulated unmount/remount without destroying owned client", async () => {
    const seenClients = new Set<BitsnapClient>();
    const destroyCalls = new Map<BitsnapClient, number>();
    let activeClient: BitsnapClient | undefined;

    function Consumer() {
      const client = useBitsnap();
      activeClient = client;
      if (!seenClients.has(client)) {
        seenClients.add(client);
        const origDestroy = client.destroy.bind(client);
        client.destroy = () => {
          destroyCalls.set(client, (destroyCalls.get(client) ?? 0) + 1);
          origDestroy();
        };
      }
      return null;
    }

    const mounted = await mount(
      React.createElement(
        React.StrictMode,
        null,
        React.createElement(
          BitsnapProvider,
          { projectId: "proj-strict", storage: createMemoryStorage() },
          React.createElement(Consumer),
        ),
      ),
    );

    // Flush microtasks after StrictMode mount + simulated unmount/remount
    await Promise.resolve();

    assert.ok(activeClient);
    assert.equal(
      destroyCalls.get(activeClient) ?? 0,
      0,
      "ownedClient must not be destroyed during StrictMode remount",
    );

    let notified = 0;
    const unsubscribe = activeClient.cart.subscribe(() => {
      notified++;
    });
    activeClient.cart.addProduct({ productID: "p-strict", quantity: 1 });
    assert.equal(notified, 1);
    unsubscribe();

    await mounted.unmount();
    await Promise.resolve();

    assert.equal(
      destroyCalls.get(activeClient) ?? 0,
      1,
      "ownedClient must be destroyed after real unmount",
    );
  });

  it("returns fresh uncached clients with no-op storage in SSR and defers destroy on client replacement", async () => {
    setProjectID("ssr-proj");

    const prevWindow = (globalThis as { window?: unknown }).window;
    try {
      delete (globalThis as { window?: unknown }).window;
      const ssrA = getDefaultBitsnapClient();
      const ssrB = getDefaultBitsnapClient();

      assert.notEqual(ssrA, ssrB, "SSR calls must not share a module-level client");
      ssrA.cart.addProduct({ productID: "ssr-only-a", quantity: 1 });
      assert.equal(ssrA.cart.getSnapshot().products.length, 1);
      assert.equal(ssrB.cart.getSnapshot().products.length, 0);

      ssrA.config.storage?.setItem("test-key", "val");
      assert.equal(ssrA.config.storage?.getItem("test-key"), null);
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
    }

    // Client-side: replacing default client defers destroy() to a microtask
    setProjectID("client-proj-1");
    const first = getDefaultBitsnapClient();
    let destroyed = 0;
    const origDestroy = first.destroy.bind(first);
    first.destroy = () => {
      destroyed++;
      origDestroy();
    };

    setProjectID("client-proj-2");
    const second = getDefaultBitsnapClient();
    assert.notEqual(first, second);
    assert.equal(destroyed, 0, "must not call destroy() synchronously during render");

    await Promise.resolve();
    assert.equal(destroyed, 1, "previous default client is destroyed in a microtask");
  });
});
