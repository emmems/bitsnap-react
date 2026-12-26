// @ts-expect-error node has no types here; only tests import this file.
import { mock } from "node:test";
// @ts-expect-error jsdom has none either.
import { JSDOM } from "jsdom";

const { setImmediate } = globalThis as unknown as { setImmediate: (run: (value?: unknown) => void) => void };

/** One request of the search, answered by the test when it wants. */
export type ApiCall = {
  url: URL;
  query: string | null;
  init: RequestInit;
  aborted: () => boolean;
  respond: (body: unknown, status?: number) => Promise<void>;
  /** A body as it is, for the HTML of a proxy. */
  respondRaw: (body: string, status: number) => Promise<void>;
  fail: () => Promise<void>;
};

/** Lets every settled promise run. `setImmediate` is not mocked. */
export async function flush(): Promise<void> {
  for (let turn = 0; turn < 3; turn++) await new Promise((resolve) => setImmediate(resolve));
}

/**
 * A page at `url` with a fake API and a clock moved by hand, as globals.
 * `end` puts the old globals back.
 */
export async function testPage(url = "https://sklep.example/start", html = '<div id="root"></div>', userAgent?: string) {
  const dom = new JSDOM(`<!doctype html><html lang="pl"><body>${html}</body></html>`, {
    url,
    pretendToBeVisual: true,
  });
  const { window } = dom;
  await new Promise((resolve) => window.addEventListener("load", resolve));
  const searches: ApiCall[] = [];
  const clicks: { url: URL; init: RequestInit }[] = [];
  const navigated: string[] = [];

  const fetch = (input: string, init: RequestInit = {}) => {
    const target = new URL(input, window.location.href);
    if (target.pathname.endsWith("/search-click")) {
      clicks.push({ url: target, init });
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    return new Promise<Response>((resolve, reject) => {
      const signal = init.signal;
      signal?.addEventListener("abort", () => reject(new Error("aborted")));
      searches.push({
        url: target,
        query: target.searchParams.get("q"),
        init,
        aborted: () => !!signal?.aborted,
        respond: (body, status = 200) => (resolve(Response.json(body, { status })), flush()),
        respondRaw: (body, status) => (resolve(new Response(body, { status })), flush()),
        fail: () => (reject(new TypeError("Failed to fetch")), flush()),
      });
    });
  };

  const values: Record<string, unknown> = {
    window,
    document: window.document,
    location: window.location,
    navigator: userAgent ? { userAgent } : window.navigator,
    MouseEvent: window.MouseEvent,
    // jsdom's `addEventListener` accepts only its own signals.
    AbortController: window.AbortController,
    fetch,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const old = Object.keys(values).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key, value] of Object.entries(values)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });

  return {
    dom,
    window,
    document: window.document,
    searches,
    clicks,
    navigated,
    navigate: (href: string) => void navigated.push(href),
    /** Moves the clock, then lets promises settle. */
    async wait(ms: number) {
      mock.timers.tick(ms);
      await flush();
    },
    end() {
      mock.timers.reset();
      for (const [key, descriptor] of old) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete (globalThis as Record<string, unknown>)[key];
      }
      window.close();
    },
  };
}

export type TestPage = Awaited<ReturnType<typeof testPage>>;

/** For `before()`: React looks for a DOM when it is loaded, and listens to typing only if there is one. */
export async function loadReactDom() {
  const { window } = new JSDOM();
  Object.assign(globalThis, { window, document: window.document });
  const module = await import("react-dom/client");
  delete (globalThis as Record<string, unknown>).window;
  delete (globalThis as Record<string, unknown>).document;
  return module;
}

/** Runs a test on a page of its own. */
export const onPage =
  (run: (page: TestPage) => Promise<void> | void, ...args: Parameters<typeof testPage>) =>
  async () => {
    const page = await testPage(...args);
    try {
      await run(page);
    } finally {
      page.end();
    }
  };
