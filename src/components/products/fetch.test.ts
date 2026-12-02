import assert from "node:assert/strict";
import { withClientParam } from "../../lib/client-header.ts";
import { BitsnapModels } from "../../models.ts";
import { afterEach, describe, it } from "node:test";
import {
  buildCategoriesURL,
  buildProductListURL,
  clampPageSize,
  fetchCategories,
  fetchProductList,
  MAX_CATEGORY_SLUG_LENGTH,
  MAX_CATEGORY_SLUGS,
  normalizeCategoryParam,
  pageCountFor,
  parseCategorySlugs,
  PRODUCT_SORT_KEYS,
  ProductListError,
  sanitizeCategoryRefs,
} from "./fetch.ts";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const base = {
  projectID: "abc",
  host: "https://bitsnap.pl",
  limit: 24,
  offset: 0,
};

describe("buildProductListURL", () => {
  it("builds the public-commerce product-list URL", () => {
    assert.equal(
      buildProductListURL(base),
      "https://bitsnap.pl/api/integrations/abc/public-commerce/product-list?limit=24&offset=0",
    );
  });

  it("adds locale and trimmed search only when given", () => {
    const url = new URL(
      buildProductListURL({
        ...base,
        offset: 48,
        locale: "en-US",
        search: "  blue shirt ",
      }),
    );

    assert.equal(url.searchParams.get("offset"), "48");
    assert.equal(url.searchParams.get("locale"), "en-US");
    assert.equal(url.searchParams.has("currency"), false);
    assert.equal(url.searchParams.get("search"), "blue shirt");
    assert.equal(
      new URL(buildProductListURL({ ...base, search: "   " })).searchParams.has("search"),
      false,
    );
  });

  it("drops trailing slashes of the host and supports same-origin requests", () => {
    assert.ok(
      buildProductListURL({ ...base, host: "https://shop.example.com//" }).startsWith(
        "https://shop.example.com/api/integrations/abc/",
      ),
    );
    assert.ok(
      buildProductListURL({ ...base, host: "" }).startsWith("/api/integrations/abc/"),
    );
  });

  it("encodes the project ID", () => {
    assert.ok(buildProductListURL({ ...base, projectID: "a/b" }).includes("/a%2Fb/"));
  });

  it("adds category (single, comma list, or array) normalized, sorted, deduplicated, filtered and capped", () => {
    const single = new URL(buildProductListURL({ ...base, category: "  Ebooks " }));
    assert.equal(single.searchParams.get("category"), "ebooks");

    const list = new URL(
      buildProductListURL({ ...base, category: ["Courses", "ebooks, audio", "courses", " "] }),
    );
    assert.equal(list.searchParams.get("category"), "audio,courses,ebooks");

    // Different input orders yield the same canonical query string.
    assert.equal(
      buildProductListURL({ ...base, category: ["ebooks", "courses", "audio"] }),
      buildProductListURL({ ...base, category: ["audio", "courses", "ebooks"] }),
    );

    for (const empty of [undefined, "", " , ", [], ["  "]]) {
      const url = new URL(buildProductListURL({ ...base, category: empty }));
      assert.equal(url.searchParams.has("category"), false, `empty=${JSON.stringify(empty)}`);
    }
  });

  it("drops category slugs over 80 chars or with control characters and caps at 10", () => {
    const exact80 = "a".repeat(MAX_CATEGORY_SLUG_LENGTH);
    const over80 = "b".repeat(MAX_CATEGORY_SLUG_LENGTH + 1);
    assert.deepEqual(
      parseCategorySlugs([
        exact80,
        over80,
        "bad\u0000nul",
        "bad\u001fctrl",
        "bad\ncrlf",
        "bad\u007fdel",
        "bad\u0080c1",
        "bad\u009fc1",
        "valid-slug",
      ]),
      [exact80, "valid-slug"],
    );

    assert.equal(
      normalizeCategoryParam([over80, "bad\u0000slug"]),
      undefined,
    );

    const many = [
      "bad\u0000skip",
      over80,
      "cat-01",
      "cat-01",
      ...Array.from({ length: 12 }, (_, i) => `cat-${String(i + 1).padStart(2, "0")}`),
    ];
    const parsed = parseCategorySlugs(many);
    assert.equal(parsed.length, MAX_CATEGORY_SLUGS);
    assert.deepEqual(parsed, [
      "cat-01",
      "cat-02",
      "cat-03",
      "cat-04",
      "cat-05",
      "cat-06",
      "cat-07",
      "cat-08",
      "cat-09",
      "cat-10",
    ]);
  });

  it("adds sort only for valid allowlisted keys and omits it for old callers", () => {
    const plain = new URL(buildProductListURL(base));
    assert.equal(plain.searchParams.has("category"), false);
    assert.equal(plain.searchParams.has("sort"), false);

    for (const sort of PRODUCT_SORT_KEYS) {
      const url = new URL(buildProductListURL({ ...base, sort }));
      assert.equal(url.searchParams.get("sort"), sort);
    }

    const invalid = new URL(
      buildProductListURL({ ...base, sort: "not_a_sort" as unknown as typeof PRODUCT_SORT_KEYS[number] }),
    );
    assert.equal(invalid.searchParams.has("sort"), false);
  });
});

describe("buildCategoriesURL", () => {
  it("builds the public-commerce categories URL", () => {
    assert.equal(
      buildCategoriesURL({ projectID: "abc" }),
      "https://bitsnap.pl/api/integrations/abc/public-commerce/categories",
    );
    assert.equal(
      buildCategoriesURL({ projectID: "a/b", host: "https://shop.example.com///" }),
      "https://shop.example.com/api/integrations/a%2Fb/public-commerce/categories",
    );
    assert.equal(
      buildCategoriesURL({ projectID: "abc", host: "" }),
      "/api/integrations/abc/public-commerce/categories",
    );
  });
});

describe("page helpers", () => {
  it("clamps the page size to what the backend accepts", () => {
    assert.equal(clampPageSize(), 24);
    assert.equal(clampPageSize(Number.NaN), 24);
    assert.equal(clampPageSize(0), 1);
    assert.equal(clampPageSize(12.7), 12);
    assert.equal(clampPageSize(500), 48);
  });

  it("counts pages, at least one", () => {
    assert.equal(pageCountFor(0, 24), 1);
    assert.equal(pageCountFor(24, 24), 1);
    assert.equal(pageCountFor(25, 24), 2);
  });
});

describe("withClientParam", () => {
  it("appends bs_client with ? or &, before any fragment", () => {
    assert.match(withClientParam("https://x.test/a"), /^https:\/\/x\.test\/a\?bs_client=bitsnap-react%40\d+\.\d+\.\d+/);
    assert.match(withClientParam("https://x.test/a?ids=1,2"), /^https:\/\/x\.test\/a\?ids=1,2&bs_client=bitsnap-react%40/);
    assert.match(withClientParam("https://x.test/a?b=1#top"), /\?b=1&bs_client=[^#]+#top$/);
  });
});

describe("fetchProductList", () => {
  it("requests without credentials and returns the payload", async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const payload = { items: [], totalCount: 0 };
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(payload), { status: 200 });
    }) as typeof fetch;

    const signal = new AbortController().signal;
    assert.deepEqual(await fetchProductList(base, signal), payload);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].init?.credentials, "omit");
    assert.equal(calls[0].init?.signal, signal);
  });

  it("tags the request with a query param, not a custom header (no preflight)", async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ items: [], totalCount: 0 }), { status: 200 });
    }) as typeof fetch;

    await fetchProductList(base);
    assert.match(calls[0].url, /[?&]bs_client=bitsnap-react%40\d/);
    const headers = Object.keys((calls[0].init?.headers ?? {}) as Record<string, string>);
    assert.deepEqual(
      headers.filter((name) => name.toLowerCase().startsWith("x-bitsnap")),
      [],
    );
  });

  it("rejects non-2xx responses with the status", async () => {
    globalThis.fetch = (async () => new Response(null, { status: 500 })) as typeof fetch;

    await assert.rejects(fetchProductList(base), (error: unknown) => {
      assert.ok(error instanceof ProductListError);
      assert.equal(error.status, 500);
      return true;
    });
  });

  it("rejects an unexpected payload", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ items: "nope" }), { status: 200 })) as typeof fetch;

    await assert.rejects(fetchProductList(base), ProductListError);
  });

  it("extracts the backend error code from 400 responses", async () => {
    for (const expectedCode of [
      "too_many_categories",
      "invalid_category",
      "invalid_sort",
    ]) {
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ error: expectedCode }), { status: 400 })) as typeof fetch;

      await assert.rejects(fetchProductList(base), (error: unknown) => {
        assert.ok(error instanceof ProductListError);
        assert.equal(error.status, 400);
        assert.equal(error.code, expectedCode);
        return true;
      });
    }
  });

  it("defensively sanitizes categories on product items", async () => {
    const raw = {
      totalCount: 4,
      items: [
        { id: "p1", name: "No categories" },
        {
          id: "p2",
          name: "Mixed categories",
          categories: [
            { id: "cat_1", slug: "books", name: "Książki", extra: "drop-me" },
            null,
            "bad",
            { id: "", slug: "empty-id", name: "Bad" },
            { id: "cat_2", slug: "courses" },
            { id: "cat_3", slug: "audio", name: "Audiobooki" },
          ],
        },
        { id: "p3", name: "Non-array categories", categories: "books" },
        { id: "p4", name: "Only invalid categories", categories: [null, { id: 1 }] },
      ],
    };
    globalThis.fetch = (async () =>
      new Response(JSON.stringify(raw), { status: 200 })) as typeof fetch;

    const result = await fetchProductList(base);
    assert.equal("categories" in result.items[0], false);
    assert.deepEqual(result.items[1].categories, [
      { id: "cat_1", slug: "books", name: "Książki" },
      { id: "cat_3", slug: "audio", name: "Audiobooki" },
    ]);
    assert.equal("categories" in result.items[2], false);
    assert.equal("categories" in result.items[3], false);
  });
});

describe("sanitizeCategoryRefs", () => {
  it("returns undefined for non-arrays and empty results", () => {
    assert.equal(sanitizeCategoryRefs(null), undefined);
    assert.equal(sanitizeCategoryRefs("books"), undefined);
    assert.equal(sanitizeCategoryRefs([]), undefined);
    assert.equal(sanitizeCategoryRefs([{ id: "c1", slug: "", name: "Bad" }]), undefined);
  });
});

describe("fetchCategories", () => {
  it("requests without credentials, tags with bs_client, and sanitizes items", async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const payload = {
      items: [
        {
          id: "cat_1",
          slug: "kursy",
          name: "Kursy",
          description: "Kursy online",
          defaultSort: "bestselling",
          productCount: 7,
          ignored: true,
        },
        {
          id: "cat_2",
          slug: "ebooki",
          name: "E-booki",
          description: 123,
          defaultSort: "unknown_sort",
          productCount: -5,
        },
        { id: "", slug: "bad", name: "Drop me" },
        null,
      ],
    };
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(payload), { status: 200 });
    }) as typeof fetch;

    const signal = new AbortController().signal;
    const result = await fetchCategories(
      { projectID: "abc", host: "https://bitsnap.pl" },
      signal,
    );

    assert.equal(calls.length, 1);
    assert.match(
      calls[0].url,
      /^https:\/\/bitsnap\.pl\/api\/integrations\/abc\/public-commerce\/categories\?bs_client=bitsnap-react%40\d/,
    );
    assert.equal(calls[0].init?.credentials, "omit");
    assert.equal(calls[0].init?.signal, signal);
    assert.deepEqual(result, {
      items: [
        {
          id: "cat_1",
          slug: "kursy",
          name: "Kursy",
          description: "Kursy online",
          defaultSort: "bestselling",
          productCount: 7,
          imageUrl: null,
          descriptionHtml: null,
        },
        {
          id: "cat_2",
          slug: "ebooki",
          name: "E-booki",
          description: null,
          defaultSort: "newest",
          productCount: 0,
          imageUrl: null,
          descriptionHtml: null,
        },
      ],
    });
  });

  it("rejects non-2xx and unexpected payloads", async () => {
    globalThis.fetch = (async () => new Response(null, { status: 404 })) as typeof fetch;
    await assert.rejects(fetchCategories({ projectID: "abc" }), (error: unknown) => {
      assert.ok(error instanceof ProductListError);
      assert.equal(error.status, 404);
      return true;
    });

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ items: "nope" }), { status: 200 })) as typeof fetch;
    await assert.rejects(fetchCategories({ projectID: "abc" }), ProductListError);
  });
});

describe("PublicCategorySchema", () => {
  it("falls back to newest on an unknown future defaultSort without throwing", () => {
    const parsed = BitsnapModels.PublicCategoryListResponseSchema.parse({
      items: [
        {
          id: "cat_1",
          slug: "kursy",
          name: "Kursy",
          description: null,
          defaultSort: "future_sort_key",
          productCount: 3,
        },
        {
          id: "cat_2",
          slug: "ebooki",
          name: "E-booki",
          description: "Opis",
          defaultSort: "price_asc",
          productCount: 5,
        },
      ],
    });
    assert.equal(parsed.items[0].defaultSort, "newest");
    assert.equal(parsed.items[1].defaultSort, "price_asc");
  });
});
