import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { setupReactPage, teardownReactPage, TEST_KEY } from "@/src/analytics/react-testing";

/** An express button pays without a page of Bitsnap: this package reports the start, and passes the identity on. */

const page = setupReactPage();
const win = page.win as unknown as Window & { __bitsnapEvents?: unknown[]; BitsnapConsent?: unknown };
afterEach(() => {
  delete win.__bitsnapEvents;
});

const snapshot = {
  currency: "PLN",
  lines: [{ productId: "prodv2_9_default", name: "Lamp", unitPriceMinor: 9900, quantity: 2 }],
};
const session = (result: unknown) => ({ previewUpload: () => null, start: async () => result }) as never;
const options = { projectID: TEST_KEY, host: "https://api.example.test", locale: "pl" };

describe("the start of an express payment", () => {
  it("reports the server's cart once", async () => {
    const { startProviderForCart } = await import("./cart-adapter");
    const started = session({ ok: true, value: { start: {}, snapshot } });
    await startProviderForCart(options, "revolutPay", started);
    await startProviderForCart(options, "inpostPay", started);
    assert.deepEqual(win.__bitsnapEvents, [
      {
        type: "checkout_started",
        currency: "PLN",
        valueMinor: 19800,
        items: [{ itemID: "prodv2_9", name: "Lamp", priceMinor: 9900, quantity: 2 }],
      },
    ]);
  });

  it("reports nothing when it could not start", async () => {
    const { startProviderForCart } = await import("./cart-adapter");
    await startProviderForCart(options, "revolutPay", session({ ok: false, code: "cart-locked", message: "" }));
    assert.equal(win.__bitsnapEvents, undefined);
  });

  it("sends the identity of a visitor who agreed", async () => {
    const { startExpressProvider } = await import("./client");
    const headers: Array<Record<string, string>> = [];
    const client = {
      ...options,
      fetch: async (_url: string, init?: RequestInit) => {
        headers.push(init?.headers as Record<string, string>);
        return new Response("{}", { status: 404 });
      },
    };
    win.document.cookie = `bs_an_${TEST_KEY}=abc; Path=/`;
    win.BitsnapConsent = {
      scope: "project",
      projectKey: TEST_KEY,
      get: () => ({ id: "consent-id-0000001", ts: 1_798_000_000, bv: 3, c: { analytics: true } }),
    };
    await startExpressProvider(client, "revolutPay", { cartId: "c", cartToken: "t" });
    assert.equal(headers[0]["X-Bitsnap-Analytics"], "1.consent-id-0000001.1798000000.3.1.0.0.abc");
  });
});

process.on("exit", teardownReactPage);
