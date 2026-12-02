import assert from "node:assert/strict";
import { afterEach, before, describe, it } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { setupReactPage, teardownReactPage } from "@/src/analytics/react-testing";
import type { PublicCategory } from "./fetch.ts";
import type { UseCategoriesOptions, UseCategoriesResult } from "./useCategories.ts";

const page = setupReactPage();

let React: typeof import("react");
let createRoot: typeof import("react-dom/client").createRoot;
let useCategories: typeof import("./useCategories.ts").useCategories;

before(async () => {
  React = await import("react");
  createRoot = (await import("react-dom/client")).createRoot;
  ({ useCategories } = await import("./useCategories.ts"));
});

const originalFetch = globalThis.fetch;
const roots: Array<{ unmount: () => void }> = [];

afterEach(async () => {
  await React.act(async () => roots.splice(0).forEach((root) => root.unmount()));
  page.win.document.body.innerHTML = "";
  globalThis.fetch = originalFetch;
});

const sampleCategories: PublicCategory[] = [
  {
    id: "cat_1",
    slug: "kursy",
    name: "Kursy",
    description: null,
    defaultSort: "manual",
    productCount: 4,
    imageUrl: null,
    descriptionHtml: null,
  },
  {
    id: "cat_2",
    slug: "ebooki",
    name: "E-booki",
    description: "Książki elektroniczne",
    defaultSort: "newest",
    productCount: 2,
    imageUrl: null,
    descriptionHtml: null,
  },
];

function renderHookSSR(options: UseCategoriesOptions): UseCategoriesResult {
  let result: UseCategoriesResult | undefined;
  function Probe() {
    result = useCategories(options);
    return null;
  }
  renderToString(createElement(Probe));
  assert.ok(result);
  return result;
}

async function mountHook(initialOptions: UseCategoriesOptions) {
  let latest: UseCategoriesResult | undefined;
  function Probe({ options }: { options: UseCategoriesOptions }) {
    latest = useCategories(options);
    return null;
  }
  const container = page.win.document.createElement("div");
  page.win.document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);

  const rerender = async (options: UseCategoriesOptions) => {
    await React.act(async () => {
      root.render(createElement(Probe, { options }));
    });
    await React.act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  };

  await rerender(initialOptions);
  return {
    get current() {
      assert.ok(latest);
      return latest;
    },
    rerender,
    unmount: async () => {
      await React.act(async () => root.unmount());
    },
  };
}

describe("useCategories on the server", () => {
  it("does not fetch and reports loading without initial data", () => {
    let fetched = 0;
    globalThis.fetch = (async () => {
      fetched += 1;
      return new Response("{}");
    }) as typeof fetch;

    const result = renderHookSSR({ projectID: "abc" });
    assert.equal(fetched, 0);
    assert.equal(result.isLoading, true);
    assert.deepEqual(result.categories, []);
    assert.equal(result.error, undefined);
  });

  it("serves initialData ({ items } or array) without fetching", () => {
    globalThis.fetch = (async () => {
      throw new Error("must not fetch");
    }) as typeof fetch;

    const fromObj = renderHookSSR({
      projectID: "abc",
      initialData: { items: sampleCategories },
    });
    assert.equal(fromObj.isLoading, false);
    assert.deepEqual(fromObj.categories, sampleCategories);

    const fromArr = renderHookSSR({
      projectID: "abc",
      initialData: sampleCategories,
    });
    assert.equal(fromArr.isLoading, false);
    assert.deepEqual(fromArr.categories, sampleCategories);
  });

  it("reports not loading when disabled", () => {
    const result = renderHookSSR({ projectID: "abc", enabled: false });
    assert.equal(result.isLoading, false);
    assert.deepEqual(result.categories, []);
  });
});

describe("useCategories in the browser", () => {
  it("fetches categories with credentials: 'omit' and bs_client", async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ items: sampleCategories }), { status: 200 });
    }) as typeof fetch;

    const hook = await mountHook({
      projectID: "proj-1",
      host: "https://shop.example.test",
    });

    assert.equal(calls.length, 1);
    assert.match(
      calls[0].url,
      /^https:\/\/shop\.example\.test\/api\/integrations\/proj-1\/public-commerce\/categories\?bs_client=bitsnap-react%40/,
    );
    assert.equal(calls[0].init?.credentials, "omit");
    assert.equal(hook.current.isLoading, false);
    assert.deepEqual(hook.current.categories, sampleCategories);
    assert.equal(hook.current.error, undefined);
  });

  it("skips fetching when initialData is provided or enabled is false, and refetches on demand", async () => {
    let fetched = 0;
    globalThis.fetch = (async () => {
      fetched += 1;
      return new Response(JSON.stringify({ items: [sampleCategories[0]] }), { status: 200 });
    }) as typeof fetch;

    const withInitial = await mountHook({
      projectID: "proj-1",
      host: "https://shop.example.test",
      initialData: { items: sampleCategories },
    });
    assert.equal(fetched, 0);
    assert.deepEqual(withInitial.current.categories, sampleCategories);

    await React.act(async () => {
      withInitial.current.refetch();
    });
    await React.act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    assert.equal(fetched, 1);
    assert.deepEqual(withInitial.current.categories, [sampleCategories[0]]);

    const disabled = await mountHook({
      projectID: "proj-2",
      host: "https://shop.example.test",
      enabled: false,
    });
    assert.equal(fetched, 1);
    assert.deepEqual(disabled.current.categories, []);
    assert.equal(disabled.current.isLoading, false);
  });

  it("refetches when projectID changes and surfaces errors", async () => {
    const urls: string[] = [];
    globalThis.fetch = (async (url: string) => {
      urls.push(url);
      if (url.includes("proj-fail")) {
        return new Response(null, { status: 500 });
      }
      return new Response(JSON.stringify({ items: sampleCategories }), { status: 200 });
    }) as typeof fetch;

    const hook = await mountHook({
      projectID: "proj-ok",
      host: "https://shop.example.test",
    });
    assert.equal(hook.current.categories.length, 2);

    await hook.rerender({
      projectID: "proj-fail",
      host: "https://shop.example.test",
    });
    assert.equal(urls.length, 2);
    assert.ok(hook.current.error instanceof Error);
    // Previous items stay available on reload error.
    assert.equal(hook.current.categories.length, 2);
  });
});

process.on("exit", teardownReactPage);
