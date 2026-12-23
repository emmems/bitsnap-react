import assert from "node:assert/strict";
import { afterEach, before, describe, it } from "node:test";
import { resetTracker } from "../analytics/core.ts";
import { TEST_KEY, setupReactPage, teardownReactPage } from "../analytics/react-testing.ts";

const page = setupReactPage();

let React: typeof import("react");
let createRoot: typeof import("react-dom/client").createRoot;
let BitsnapConsent: typeof import("./react.tsx").BitsnapConsent;
let BitsnapAnalyticsProvider: typeof import("../analytics/react.tsx").BitsnapAnalyticsProvider;
let useAnalytics: typeof import("../analytics/react.tsx").useAnalytics;

before(async () => {
  React = await import("react");
  createRoot = (await import("react-dom/client")).createRoot;
  ({ BitsnapConsent } = await import("./react.tsx"));
  ({ BitsnapAnalyticsProvider, useAnalytics } = await import("../analytics/react.tsx"));
});

afterEach(() => {
  page.win.document.body.innerHTML = "";
  page.win.BitsnapConsent?.destroy();
  delete page.win.BitsnapConsent;
  resetTracker();
});

async function mount(element: React.ReactElement) {
  const container = page.win.document.createElement("div");
  page.win.document.body.appendChild(container);
  const root = createRoot(container);
  await React.act(async () => root.render(element));
  return { unmount: () => React.act(async () => root.unmount()) };
}

describe("<BitsnapConsent> and the first events", () => {
  it("exists before the passive effects of its siblings run", async () => {
    let seen: unknown = "not run";
    function Sibling() {
      React.useEffect(() => {
        seen = page.win.BitsnapConsent;
      }, []);
      return null;
    }
    const view = await mount(
      React.createElement(React.Fragment, null, React.createElement(Sibling), React.createElement(BitsnapConsent, { preview: true })),
    );
    assert.ok(seen && seen !== "not run", "the API was there when the sibling's effect ran");
    await view.unmount();
  });

  it("takes equalButtons from config, and does not ask again when it changes", async () => {
    const banner = () => page.win.document.getElementById("bitsnap-consent")?.shadowRoot ?? null;
    const reject = () => banner()!.querySelector<HTMLElement>(".banner .btn")!;
    const element = (equalButtons?: boolean) =>
      React.createElement(BitsnapConsent, { locale: "en", config: equalButtons === undefined ? {} : { equalButtons } });
    const container = page.win.document.createElement("div");
    page.win.document.body.appendChild(container);
    const root = createRoot(container);
    const render = async (equalButtons?: boolean) => {
      await React.act(async () => root.render(element(equalButtons)));
      await React.act(async () => void (await page.win.BitsnapConsent!.ready));
    };
    try {
      await render();
      assert.deepEqual([reject().className, reject().textContent], ["btn alt", "Reject all"]);
      await render(true);
      assert.deepEqual([reject().className, reject().textContent], ["btn", "Reject all"]);
      await React.act(async () => reject().click());
      const choice = page.win.BitsnapConsent!.get();
      assert.deepEqual(choice?.c, { analytics: false, marketing: false, preferences: false });
      await render(false);
      assert.equal(banner(), null, "no banner after the option changed");
      assert.deepEqual(page.win.BitsnapConsent!.get(), choice);
    } finally {
      page.win.BitsnapConsent?.reset();
      page.win.document.cookie = "bitsnap_consent=; Path=/; Max-Age=0";
      await React.act(async () => root.unmount());
    }
  });

  it("holds the first events of the page's children until consent is known", async () => {
    const events: string[] = [];
    // The project config is slow, so consent stays unknown while the children's first effects run.
    const originalFetch = globalThis.fetch;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    globalThis.fetch = (async () => {
      await gate;
      return new Response("{}", { status: 404 });
    }) as typeof fetch;
    function FirstEvent() {
      const analytics = useAnalytics();
      React.useEffect(() => {
        analytics.page("shop");
      }, [analytics]);
      return null;
    }
    const view = await mount(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(BitsnapConsent, { projectKey: TEST_KEY, categories: { analytics: true } }),
        React.createElement(
          BitsnapAnalyticsProvider,
          { projectKey: TEST_KEY, autoPageViews: false, onEvent: (event) => events.push(event.event) },
          React.createElement(FirstEvent),
        ),
      ),
    );
    assert.deepEqual(events, [], "page_view waits for the stored choice");
    release();
    await page.win.BitsnapConsent!.ready;
    await React.act(async () => {});
    // The project's banner is the page's consent source: with no stored choice nothing is sent,
    // the page_view waits in memory and goes out once the visitor accepts.
    assert.deepEqual(events, [], "no stored choice: the page_view keeps waiting");
    await React.act(async () => {
      page.win.BitsnapConsent!.acceptAll();
    });
    assert.deepEqual(events, ["page_view"], "released on acceptance");
    globalThis.fetch = originalFetch;
    await view.unmount();
  });
});
