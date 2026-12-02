import assert from "node:assert/strict";
import { afterEach, before, describe, it } from "node:test";
import { setupReactPage, teardownReactPage } from "@/src/analytics/react-testing";
import type {
  ProductListData,
  ProductSortKey,
  PublicCategory,
  PublicListProduct,
} from "./fetch.ts";

const page = setupReactPage();

let React: typeof import("react");
let createRoot: typeof import("react-dom/client").createRoot;
let ProductList: typeof import("./ProductList.tsx").ProductList;

before(async () => {
  React = await import("react");
  createRoot = (await import("react-dom/client")).createRoot;
  ({ ProductList } = await import("./ProductList.tsx"));
});

const originalFetch = globalThis.fetch;
const roots: Array<{ unmount: () => void }> = [];

afterEach(async () => {
  await React.act(async () => roots.splice(0).forEach((root) => root.unmount()));
  page.win.document.body.innerHTML = "";
  globalThis.fetch = originalFetch;
});

function product(n: number, extra: Partial<PublicListProduct> = {}): PublicListProduct {
  return {
    id: `prod${n}`,
    uniqueSlug: `slug-${n}`,
    name: `Product ${n}`,
    shortDescription: null,
    image: null,
    price: 1000 * n,
    currency: "PLN",
    compareAtPrice: null,
    priceFrom: false,
    variantCount: 1,
    isRecurring: false,
    available: true,
    addToCart: true,
    ...extra,
  };
}

const CATEGORIES: PublicCategory[] = [
  {
    id: "cat_1",
    slug: "kursy",
    name: "Kursy",
    description: null,
    defaultSort: "manual",
    productCount: 3,
  },
  {
    id: "cat_2",
    slug: "ebooki",
    name: "E-booki",
    description: null,
    defaultSort: "newest",
    productCount: 2,
  },
];

type MockConfig = {
  categories?: PublicCategory[] | "error";
  productsByCategory?: Record<string, ProductListData>;
  defaultProducts?: ProductListData;
};

function mockApi(config: MockConfig = {}) {
  const requests: URL[] = [];
  globalThis.fetch = (async (input: string) => {
    const url = new URL(input);
    requests.push(url);

    if (url.pathname.endsWith("/public-commerce/categories")) {
      if (config.categories === "error") {
        return new Response(null, { status: 404 });
      }
      return new Response(
        JSON.stringify({ items: config.categories ?? CATEGORIES }),
        { status: 200 },
      );
    }

    const category = url.searchParams.get("category") ?? "";
    const body =
      (category && config.productsByCategory?.[category]) ||
      config.defaultProducts || {
        totalCount: 2,
        items: [product(1), product(2)],
      };
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  return requests;
}

async function flush() {
  await React.act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

async function mount(props: Partial<React.ComponentProps<typeof ProductList>> = {}) {
  const container = page.win.document.createElement("div");
  page.win.document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  const render = async (nextProps: Partial<React.ComponentProps<typeof ProductList>> = props) => {
    await React.act(async () => {
      root.render(
        <ProductList
          projectID="project-a"
          host="https://shop.example.test"
          analytics={false}
          initialData={{ totalCount: 2, items: [product(1), product(2)] }}
          {...nextProps}
        />,
      );
    });
    await flush();
  };
  await render(props);
  return { container, render };
}

describe("ProductList backward compatibility", () => {
  it("renders no toolbar and sends no category/sort/categories requests by default", async () => {
    const requests = mockApi();
    const { container } = await mount({ pageSize: 1 });

    assert.equal(requests.length, 0);
    assert.equal(container.querySelector('[data-bitsnap-products-slot="toolbar"]'), null);
    assert.equal(container.querySelector('[data-bitsnap-products-slot="categories"]'), null);
    assert.equal(container.querySelector('[data-bitsnap-products-slot="sort"]'), null);

    const next = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent === "Następna",
    )!;
    await React.act(async () => next.click());
    await flush();

    assert.equal(requests.length, 1);
    assert.equal(requests[0].searchParams.has("category"), false);
    assert.equal(requests[0].searchParams.has("sort"), false);
    assert.equal(requests[0].searchParams.get("offset"), "1");
  });

  it("forwards category and sort props without refetching on equal inline arrays and resets from page 2 on sort change", async () => {
    const requests = mockApi({
      defaultProducts: { totalCount: 2, items: [product(1)] },
    });
    const { container, render } = await mount({
      initialData: undefined,
      pageSize: 1,
      category: ["Kursy", "ebooki"],
      sort: "price_asc",
    });

    assert.equal(requests.length, 1);
    assert.equal(requests[0].searchParams.get("category"), "ebooki,kursy");
    assert.equal(requests[0].searchParams.get("sort"), "price_asc");
    assert.equal(requests[0].searchParams.get("offset"), "0");

    // New array reference with the same slugs (even in a different order) must not trigger another fetch.
    await render({
      initialData: undefined,
      pageSize: 1,
      category: ["ebooki", "kursy"],
      sort: "price_asc",
    });
    assert.equal(requests.length, 1);

    // Move to page 2 (offset=1) so the page reset on sort change is non-vacuous.
    const next = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent === "Następna",
    )!;
    await React.act(async () => next.click());
    await flush();

    assert.equal(requests.length, 2);
    assert.equal(requests[1].searchParams.get("offset"), "1");
    assert.match(container.textContent ?? "", /Strona 2 z 2/);

    // Changing sort resets from page 2 back to page 1 (offset=0) and refetches.
    await render({
      initialData: undefined,
      pageSize: 1,
      category: ["kursy", "ebooki"],
      sort: "bestselling",
    });
    assert.equal(requests.length, 3);
    assert.equal(requests[2].searchParams.get("sort"), "bestselling");
    assert.equal(requests[2].searchParams.get("offset"), "0");
    assert.match(container.textContent ?? "", /Strona 1 z 2/);
  });
});

describe("ProductList category chips (showCategoryFilter)", () => {
  it("hides category chips when the shop has no visible categories or fetch fails", async () => {
    mockApi({ categories: [] });
    const empty = await mount({ showCategoryFilter: true });
    assert.equal(empty.container.querySelector('[data-bitsnap-products-slot="toolbar"]'), null);
    assert.equal(empty.container.querySelector('[data-bitsnap-products-slot="categories"]'), null);

    mockApi({ categories: "error" });
    const failed = await mount({ showCategoryFilter: true });
    assert.equal(failed.container.querySelector('[data-bitsnap-products-slot="categories"]'), null);
    // Products still render normally even when /categories fails.
    assert.equal(failed.container.querySelectorAll("li").length, 2);
  });

  it("renders accessible chips, filters on click, resets from page 2, and keeps toolbar on empty results", async () => {
    const requests = mockApi({
      defaultProducts: { totalCount: 2, items: [product(2)] },
      productsByCategory: {
        kursy: { totalCount: 2, items: [product(10, { name: "Kurs React" })] },
        ebooki: { totalCount: 0, items: [] },
      },
    });
    const changes: Array<string | undefined> = [];
    const { container } = await mount({
      pageSize: 1,
      initialData: { totalCount: 2, items: [product(1)] },
      showCategoryFilter: true,
      onCategoryChange: (c) => changes.push(c),
    });

    const group = container.querySelector('[data-bitsnap-products-slot="categories"]');
    assert.ok(group);
    assert.equal(group.getAttribute("role"), "group");
    assert.equal(group.getAttribute("aria-label"), "Kategorie produktów");

    const chips = [...group.querySelectorAll<HTMLButtonElement>("button")];
    assert.deepEqual(
      chips.map((c) => c.textContent),
      ["Wszystkie", "Kursy", "E-booki"],
    );
    assert.deepEqual(
      chips.map((c) => c.getAttribute("aria-pressed")),
      ["true", "false", "false"],
    );
    for (const chip of chips) {
      assert.equal(chip.type, "button");
      assert.equal(chip.getAttribute("tabindex"), null);
    }

    // Advance to page 2 (offset=1) before clicking a category chip.
    const next = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent === "Następna",
    )!;
    await React.act(async () => next.click());
    await flush();
    const afterPage2 = requests.filter((u) => u.pathname.endsWith("/product-list"));
    assert.equal(afterPage2.length, 1);
    assert.equal(afterPage2[0].searchParams.get("offset"), "1");
    assert.match(container.textContent ?? "", /Strona 2 z 2/);

    // Select "Kursy" -> resets from page 2 back to page 1 (offset=0)
    await React.act(async () => chips[1]!.click());
    await flush();

    assert.deepEqual(changes, ["kursy"]);
    assert.deepEqual(
      chips.map((c) => c.getAttribute("aria-pressed")),
      ["false", "true", "false"],
    );
    const productCalls = requests.filter((u) => u.pathname.endsWith("/product-list"));
    assert.equal(productCalls.length, 2);
    assert.equal(productCalls[1].searchParams.get("category"), "kursy");
    assert.equal(productCalls[1].searchParams.get("offset"), "0");
    assert.match(container.textContent ?? "", /Strona 1 z 2/);
    assert.match(container.textContent ?? "", /Kurs React/);

    // Select "E-booki" -> empty state, toolbar stays visible so user can switch back
    await React.act(async () => chips[2]!.click());
    await flush();
    assert.match(container.textContent ?? "", /Brak produktów do wyświetlenia/);
    assert.ok(container.querySelector('[data-bitsnap-products-slot="categories"]'));

    // Select "Wszystkie" -> clears category param
    await React.act(async () => chips[0]!.click());
    await flush();
    assert.deepEqual(changes, ["kursy", "ebooki", undefined]);
    const latest = requests.filter((u) => u.pathname.endsWith("/product-list")).at(-1)!;
    assert.equal(latest.searchParams.has("category"), false);
  });

  it("ignores older, slower responses after a newer request settles", async () => {
    type Deferred = {
      url: URL;
      signal: AbortSignal | undefined;
      resolve: (response: Response) => void;
      reject: (error: unknown) => void;
    };
    const pending: Deferred[] = [];
    globalThis.fetch = ((input: string, init?: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        pending.push({ url: new URL(input), signal: init?.signal ?? undefined, resolve, reject });
      })) as typeof fetch;

    const { container } = await mount({
      showCategoryFilter: true,
      initialCategories: CATEGORIES,
      initialData: { totalCount: 1, items: [product(1, { name: "Initial" })] },
    });

    const chips = [
      ...container.querySelectorAll<HTMLButtonElement>(
        '[data-bitsnap-products-slot="categoryChip"]',
      ),
    ];

    // Click "Kursy" (slow request #1) then immediately click "E-booki" (fast request #2).
    await React.act(async () => chips[1]!.click());
    assert.equal(pending.length, 1);
    assert.equal(pending[0].url.searchParams.get("category"), "kursy");

    await React.act(async () => chips[2]!.click());
    assert.equal(pending.length, 2);
    assert.equal(pending[1].url.searchParams.get("category"), "ebooki");
    assert.equal(pending[0].signal?.aborted, true);

    // Newer response settles first.
    await React.act(async () => {
      pending[1].resolve(
        new Response(
          JSON.stringify({ totalCount: 1, items: [product(20, { name: "Ebook Fast" })] }),
          { status: 200 },
        ),
      );
    });
    await flush();
    assert.match(container.textContent ?? "", /Ebook Fast/);

    // Older, slower response resolves later and must be ignored.
    await React.act(async () => {
      pending[0].resolve(
        new Response(
          JSON.stringify({ totalCount: 1, items: [product(10, { name: "Kurs Slow" })] }),
          { status: 200 },
        ),
      );
    });
    await flush();
    assert.match(container.textContent ?? "", /Ebook Fast/);
    assert.doesNotMatch(container.textContent ?? "", /Kurs Slow/);

    // Same for an older request that rejects after a newer request succeeds.
    await React.act(async () => chips[1]!.click());
    await React.act(async () => chips[0]!.click());
    assert.equal(pending.length, 4);
    await React.act(async () => {
      pending[3].resolve(
        new Response(
          JSON.stringify({ totalCount: 1, items: [product(30, { name: "All Fresh" })] }),
          { status: 200 },
        ),
      );
    });
    await flush();
    assert.match(container.textContent ?? "", /All Fresh/);

    await React.act(async () => {
      pending[2].reject(new Error("late failure"));
    });
    await flush();
    assert.match(container.textContent ?? "", /All Fresh/);
    assert.equal(container.querySelector('[role="alert"]'), null);
  });

  it("supports initialCategories without fetching /categories and controlled mode", async () => {
    const requests = mockApi();
    let current: string | undefined = undefined;
    const changes: Array<string | undefined> = [];

    const { container, render } = await mount({
      showCategoryFilter: true,
      initialCategories: CATEGORIES,
      category: current,
      onCategoryChange: (next) => changes.push(next),
    });

    assert.equal(requests.length, 0, "no /categories or /product-list fetch on mount");
    const chips = [
      ...container.querySelectorAll<HTMLButtonElement>(
        '[data-bitsnap-products-slot="categoryChip"]',
      ),
    ];
    assert.equal(chips.length, 3);

    // Controlled: clicking fires callback but does not mutate internal state until parent updates prop.
    await React.act(async () => chips[1]!.click());
    assert.deepEqual(changes, ["kursy"]);
    assert.equal(chips[0]!.getAttribute("aria-pressed"), "true");
    assert.equal(chips[1]!.getAttribute("aria-pressed"), "false");

    // Parent updates controlled prop.
    current = "kursy";
    await render({
      showCategoryFilter: true,
      initialCategories: CATEGORIES,
      category: current,
      onCategoryChange: (next) => changes.push(next),
    });
    assert.equal(chips[1]!.getAttribute("aria-pressed"), "true");
    assert.equal(requests.length, 1);
    assert.equal(requests[0].searchParams.get("category"), "kursy");
  });

  it("scrolls focused chip into view for narrow viewports", async () => {
    mockApi();
    const calls: unknown[] = [];
    const original = page.win.Element.prototype.scrollIntoView;
    page.win.Element.prototype.scrollIntoView = function (arg?: unknown) {
      calls.push(arg);
    };
    try {
      const { container } = await mount({
        showCategoryFilter: true,
        initialCategories: CATEGORIES,
      });
      const chip = container.querySelectorAll<HTMLButtonElement>(
        '[data-bitsnap-products-slot="categoryChip"]',
      )[1]!;
      await React.act(async () => chip.focus());
      assert.deepEqual(calls, [{ inline: "nearest", block: "nearest" }]);
    } finally {
      page.win.Element.prototype.scrollIntoView = original;
    }
  });

  it("matches category slugs case-insensitively and avoids narrow-viewport overflow classes", async () => {
    mockApi();
    const mixedCaseCategories: PublicCategory[] = [
      { ...CATEGORIES[0], slug: " Kursy " },
      CATEGORIES[1],
    ];
    const { container } = await mount({
      showCategoryFilter: true,
      showSort: true,
      category: "kursy",
      initialCategories: mixedCaseCategories,
    });

    const group = container.querySelector('[data-bitsnap-products-slot="categories"]')!;
    assert.equal(group.classList.contains("-mx-1"), false);
    assert.equal(group.classList.contains("max-w-full"), true);

    const chips = [
      ...group.querySelectorAll<HTMLButtonElement>(
        '[data-bitsnap-products-slot="categoryChip"]',
      ),
    ];
    assert.deepEqual(
      chips.map((c) => c.getAttribute("aria-pressed")),
      ["false", "true", "false"],
    );

    const sort = container.querySelector('[data-bitsnap-products-slot="sort"]')!;
    const sortSelect = container.querySelector('[data-bitsnap-products-slot="sortSelect"]')!;
    assert.equal(sort.classList.contains("max-w-full"), true);
    assert.equal(sort.classList.contains("min-w-0"), true);
    assert.equal(sortSelect.classList.contains("max-w-full"), true);
    assert.equal(sortSelect.classList.contains("min-w-0"), true);
  });
});

describe("ProductList sort selector (showSort)", () => {
  it("renders labeled sort select, sends ?sort= on change, and omits it for default", async () => {
    const requests = mockApi();
    const changes: Array<ProductSortKey | undefined> = [];
    const { container } = await mount({
      showSort: true,
      onSortChange: (s) => changes.push(s),
    });

    const label = container.querySelector<HTMLLabelElement>(
      '[data-bitsnap-products-slot="sortLabel"]',
    );
    const select = container.querySelector<HTMLSelectElement>(
      '[data-bitsnap-products-slot="sortSelect"]',
    );
    assert.ok(label && select);
    assert.equal(label.textContent, "Sortuj");
    assert.equal(label.getAttribute("for"), select.id);
    assert.equal(select.value, "");
    assert.deepEqual(
      [...select.options].map((o) => o.value),
      ["", "newest", "bestselling", "price_asc", "price_desc", "name_asc", "name_desc"],
    );

    const dispatchChange = async (value: string) => {
      await React.act(async () => {
        const setter = Object.getOwnPropertyDescriptor(
          page.win.HTMLSelectElement.prototype,
          "value",
        )?.set;
        setter?.call(select, value);
        select.dispatchEvent(new page.win.Event("change", { bubbles: true }));
      });
      await flush();
    };

    await dispatchChange("price_asc");
    assert.deepEqual(changes, ["price_asc"]);
    assert.equal(select.value, "price_asc");
    assert.equal(requests.at(-1)?.searchParams.get("sort"), "price_asc");

    await dispatchChange("");
    assert.deepEqual(changes, ["price_asc", undefined]);
    assert.equal(select.value, "");
    assert.equal(requests.at(-1)?.searchParams.has("sort"), false);
  });

  it("includes non-buyer sort key (manual/updated) when active, and supports English & custom slots", async () => {
    mockApi();
    const { container } = await mount({
      locale: "en-US",
      showCategoryFilter: true,
      showSort: true,
      initialCategories: CATEGORIES,
      sort: "manual",
      texts: { allCategories: "Everything", sortLabel: "Order by" },
      appearance: {
        theme: "dark",
        elements: {
          toolbar: { className: "custom-toolbar" },
          categoryChip: { className: "custom-chip" },
          sortSelect: { className: "custom-select" },
        },
      },
    });

    const toolbar = container.querySelector('[data-bitsnap-products-slot="toolbar"]')!;
    assert.ok(toolbar.classList.contains("custom-toolbar"));

    const group = container.querySelector('[data-bitsnap-products-slot="categories"]')!;
    assert.equal(group.getAttribute("aria-label"), "Product categories");
    const firstChip = group.querySelector("button")!;
    assert.equal(firstChip.textContent, "Everything");
    assert.ok(firstChip.classList.contains("custom-chip"));

    const label = container.querySelector('[data-bitsnap-products-slot="sortLabel"]')!;
    assert.equal(label.textContent, "Order by");

    const select = container.querySelector<HTMLSelectElement>(
      '[data-bitsnap-products-slot="sortSelect"]',
    )!;
    assert.ok(select.classList.contains("custom-select"));
    assert.equal(select.value, "manual");
    assert.ok([...select.options].some((o) => o.value === "manual" && o.textContent === "Manual order"));
  });
});

process.on("exit", teardownReactPage);
