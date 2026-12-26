import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { setCustomHost } from "@/src/components/checkout/constants";
import { setExternalAnalyticsConsent } from "./visitor";
import { setupPage, teardownPage } from "./testing";
import {
  forgetCheckoutStarted,
  loadAnalyticsTools,
  reportCheckoutStarted,
  reportShopEvent,
  type ShopEvent,
} from "./shop-tools";
import { analyticsVisitorHeaders, reportsHostedCheckout } from "./tools-identity";

const KEY = "tstProj123";

type ToolsPage = {
  __bitsnapEvents?: unknown;
  __bitsnapAnalyticsTools?: string;
  BitsnapConsent?: unknown;
};

function open(url?: string) {
  const page = setupPage(url);
  const win = page.win as unknown as Window & ToolsPage;
  return {
    win,
    events: () => win.__bitsnapEvents as ShopEvent[] | undefined,
    scripts: () => Array.from(win.document.querySelectorAll("script")),
  };
}
afterEach(() => {
  teardownPage();
  setCustomHost("https://bitsnap.pl");
});

const mug = { itemID: "prodv2_1_default", name: "Mug", priceMinor: 2500, quantity: 2 };

describe("reportShopEvent", () => {
  it("queues the event for whoever starts later, with the catalog id and the value", () => {
    const { events } = open();
    reportShopEvent({ type: "product_viewed", currency: "PLN", items: [mug] });
    assert.deepEqual(events(), [
      {
        type: "product_viewed",
        currency: "PLN",
        valueMinor: 5000,
        items: [{ itemID: "prodv2_1", name: "Mug", priceMinor: 2500, quantity: 2 }],
      },
    ]);
  });

  it("hands it to running tools", () => {
    const { win } = open();
    const got: ShopEvent[] = [];
    win.__bitsnapEvents = { push: (event: ShopEvent) => got.push(event) };
    reportShopEvent({ type: "cart_added", currency: "PLN", valueMinor: 100, items: [mug] });
    assert.equal(got[0].valueMinor, 100);
  });

  it("stops growing when nobody reads it, and never throws", () => {
    const { win, events } = open();
    for (let i = 0; i < 500; i++) reportShopEvent({ type: "cart_viewed", currency: "PLN", items: [mug] });
    assert.equal(events()!.length, 200);
    win.__bitsnapEvents = {
      push() {
        throw new Error("broken");
      },
    };
    reportShopEvent({ type: "cart_viewed", currency: "PLN", items: [mug] });
    reportShopEvent({ type: "cart_viewed", currency: "PLN" } as never);
  });

  it("does nothing on the server", () => {
    assert.equal(typeof window, "undefined");
    reportShopEvent({ type: "cart_viewed", currency: "PLN", items: [mug] });
    reportCheckoutStarted({ currency: "PLN", items: [mug] });
    loadAnalyticsTools(KEY);
    assert.deepEqual(analyticsVisitorHeaders(KEY), {});
    assert.equal(reportsHostedCheckout(KEY), false);
  });
});

describe("reportCheckoutStarted", () => {
  it("counts the same cart once, whatever way to pay is tried", () => {
    const { events } = open();
    const checkout = { currency: "PLN", items: [mug] };
    reportCheckoutStarted(checkout);
    reportCheckoutStarted(checkout);
    reportCheckoutStarted({ currency: "PLN", items: [{ ...mug, quantity: 3 }] });
    assert.deepEqual(events()!.map((event) => event.items[0].quantity), [2, 3]);
    forgetCheckoutStarted();
    reportCheckoutStarted({ currency: "PLN", items: [{ ...mug, quantity: 3 }] });
    assert.equal(events()!.length, 3);
  });
});

describe("loadAnalyticsTools", () => {
  it("adds the hosted script once, for the project", () => {
    const { scripts } = open();
    loadAnalyticsTools(`pk_${KEY}`);
    loadAnalyticsTools(KEY);
    assert.deepEqual(scripts().map((script) => [script.src, script.async, script.dataset.project]), [
      ["https://bitsnap.pl/embed/v1/analytics-tools.js", true, KEY],
    ]);
  });

  it("follows the host of the page", () => {
    const first = open();
    setCustomHost("https://dev.example.test");
    loadAnalyticsTools(KEY);
    assert.equal(first.scripts()[0].src, "https://dev.example.test/embed/v1/analytics-tools.js");
    teardownPage();
    const second = open();
    loadAnalyticsTools(KEY, { host: "https://other.example.test/" });
    assert.equal(second.scripts()[0].src, "https://other.example.test/embed/v1/analytics-tools.js");
  });

  it("stays out of a page that already runs its tools, and of an unreadable project", () => {
    const { win, scripts } = open();
    loadAnalyticsTools("not a key");
    win.__bitsnapEvents = { push() {} };
    loadAnalyticsTools(KEY);
    assert.equal(scripts().length, 0);
    assert.equal(win.__bitsnapAnalyticsTools, undefined);
  });
});

describe("X-Bitsnap-Analytics", () => {
  // The same example as `lib/analytics-visitor-header.test.ts` of the Bitsnap app: change both or neither.
  const COOKIE = "eyJ2IjoxLCJwIjp7ImdhNCI6eyJjaWQiOiIxMjMuNDU2Iiwic2lkIjoiMTc5ODAwMDAwMCJ9fX0";
  const HEADER = `1.consent-id-0000001.1798000000.3.1.0.0.${COOKIE}`;
  const HEADER_WITH_TOOLS = `1.consent-id-0000001.1798000000.3.1.0.1.${COOKIE}`;
  const choice = {
    id: "consent-id-0000001",
    ts: 1_798_000_000,
    bv: 3,
    c: { necessary: true, analytics: true, marketing: false },
  };

  function visit(change: {
    choice?: unknown;
    banner?: object;
    cookie?: string | null;
    foreign?: boolean;
    gpc?: boolean;
    /** The script of the tools runs on the page. */
    running?: boolean;
  } = {}) {
    const { win } = open();
    if (change.cookie !== null) win.document.cookie = `bs_an_${KEY}=${change.cookie ?? COOKIE}; Path=/`;
    win.BitsnapConsent = {
      scope: "project",
      projectKey: KEY,
      get: () => ("choice" in change ? change.choice : choice),
      ...change.banner,
    };
    if (change.foreign) win.__bitsnapAnalyticsTools = KEY;
    if (change.running) win.__bitsnapEvents = { push() {} };
    if (change.gpc) Object.defineProperty(win.navigator, "globalPrivacyControl", { value: true });
    return { win, headers: () => analyticsVisitorHeaders(`pk_${KEY}`) };
  }

  it("is the text the server reads, and says that this page reports the checkout, not the payment page", () => {
    assert.deepEqual(visit({ running: true }).headers(), { "X-Bitsnap-Analytics": HEADER_WITH_TOOLS });
    assert.equal(reportsHostedCheckout(`pk_${KEY}`), true);
  });

  it("names the visitor but leaves the checkout to the payment page where the tools do not run", () => {
    // No `analyticsTools` here (the cookie is from another page of the domain), then a blocked script.
    for (const foreign of [false, true]) {
      const { headers } = visit({ foreign });
      assert.deepEqual(headers(), { "X-Bitsnap-Analytics": HEADER });
      reportShopEvent({ type: "cart_viewed", currency: "PLN", items: [mug] });
      assert.deepEqual(headers(), { "X-Bitsnap-Analytics": HEADER }, "waiting events are no tools");
      assert.equal(reportsHostedCheckout(KEY), false);
    }
  });

  it("carries the marketing choice", () => {
    const { headers } = visit({ choice: { ...choice, c: { ...choice.c, marketing: true } } });
    assert.match(headers()["X-Bitsnap-Analytics"], /^1\.consent-id-0000001\.1798000000\.3\.1\.1\.0\./);
  });

  it("takes the site-wide banner of a seller's page with the tools", () => {
    assert.deepEqual(visit({ banner: { scope: "global" }, foreign: true }).headers(), {
      "X-Bitsnap-Analytics": HEADER,
    });
    assert.deepEqual(visit({ banner: { scope: "global" } }).headers(), {});
  });

  for (const [name, change] of Object.entries({
    "no answer yet": { choice: null },
    "a refusal": { choice: { ...choice, c: { analytics: false } } },
    "no banner version": { choice: { ...choice, bv: undefined } },
    "no consent id": { choice: { ...choice, id: "short" } },
    "the banner of another project": { banner: { projectKey: "other" } },
    "a banner without a project": { banner: { scope: "global", projectKey: null }, foreign: true },
    "no identity": { cookie: null },
    "a damaged identity": { cookie: "a.b" },
    "a too long identity": { cookie: "a".repeat(2049) },
    "Global Privacy Control": { gpc: true },
  })) {
    it(`is not sent with ${name}, and the payment page reports the checkout`, () => {
      assert.deepEqual(visit({ ...change, running: true }).headers(), {});
      assert.equal(reportsHostedCheckout(KEY), false);
    });
  }

  it("is not sent under the seller's own consent tool, not even after a yes", () => {
    const { win, headers } = visit();
    setExternalAnalyticsConsent(win, true);
    assert.deepEqual(headers(), {});
  });
});
