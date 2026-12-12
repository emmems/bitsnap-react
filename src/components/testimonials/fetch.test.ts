import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { withClientParam } from "../../lib/client-header.ts";
import {
  buildShopTestimonialsURL,
  clampTestimonialsPageSize,
  fetchShopTestimonials,
  sanitizeShopTestimonialsResponse,
  ShopTestimonialsError,
} from "./fetch.ts";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const base = { projectID: "abc", host: "https://bitsnap.pl", limit: 6, offset: 0 };

describe("buildShopTestimonialsURL", () => {
  it("builds the public-commerce testimonials URL", () => {
    assert.equal(
      buildShopTestimonialsURL(base),
      "https://bitsnap.pl/api/integrations/abc/public-commerce/testimonials?limit=6&offset=0",
    );
  });

  it("normalizes the host: trailing slashes go, an empty host is same-origin", () => {
    assert.equal(
      buildShopTestimonialsURL({ ...base, host: "https://shop.example.com//" }),
      "https://shop.example.com/api/integrations/abc/public-commerce/testimonials?limit=6&offset=0",
    );
    assert.equal(
      buildShopTestimonialsURL({ ...base, host: "" }),
      "/api/integrations/abc/public-commerce/testimonials?limit=6&offset=0",
    );
  });

  it("adds product and rating only when valid, and encodes the project", () => {
    const url = new URL(
      buildShopTestimonialsURL({
        ...base,
        projectID: "a/b",
        offset: 12,
        productID: "  prod 1 ",
        rating: 5,
      }),
    );
    assert.equal(url.pathname, "/api/integrations/a%2Fb/public-commerce/testimonials");
    assert.equal(url.searchParams.get("offset"), "12");
    assert.equal(url.searchParams.get("product"), "prod 1");
    assert.equal(url.searchParams.get("rating"), "5");

    const none = new URL(buildShopTestimonialsURL({ ...base, productID: "  ", rating: 7 }));
    assert.equal(none.searchParams.has("product"), false);
    assert.equal(none.searchParams.has("rating"), false);
    const long = new URL(buildShopTestimonialsURL({ ...base, productID: "x".repeat(201) }));
    assert.equal(long.searchParams.has("product"), false);
  });

  it("clamps the page size to 1..100 (default 6)", () => {
    assert.equal(clampTestimonialsPageSize(undefined), 6);
    assert.equal(clampTestimonialsPageSize(Number.NaN), 6);
    assert.equal(clampTestimonialsPageSize(0), 1);
    assert.equal(clampTestimonialsPageSize(500), 100);
    assert.equal(clampTestimonialsPageSize(7.9), 7);
    assert.equal(new URL(buildShopTestimonialsURL({ ...base, limit: 1000 })).searchParams.get("limit"), "100");
  });
});

describe("sanitizeShopTestimonialsResponse", () => {
  it("tolerates missing and unknown fields", () => {
    const data = sanitizeShopTestimonialsResponse({
      testimonials: [
        { id: "t1", future: true },
        { noId: true },
        null,
        {
          id: "t2",
          customerName: "Jan",
          rating: 4,
          message: "OK",
          images: ["https://cdn.example/a.jpg", "javascript:alert(1)", 5],
          reviewedProducts: [{ productId: "p1", productName: "Kubek", productImageUrl: "data:x" }, "bad"],
          reply: { message: "Dzięki", authorName: "Sklep", createdAt: "2026-01-02T00:00:00.000Z" },
        },
      ],
      totalCount: 2,
    });
    assert.ok(data);
    assert.equal(data.testimonials.length, 2);
    assert.deepEqual(data.testimonials[0], {
      id: "t1",
      customerName: "",
      isAnonymous: false,
      images: [],
      rating: 0,
      message: "",
      createdAt: "",
      verifiedPurchase: false,
      reviewedProducts: [],
    });
    const t2 = data.testimonials[1];
    assert.deepEqual(t2.images, ["https://cdn.example/a.jpg"]);
    assert.deepEqual(t2.reviewedProducts, [{ productId: "p1", productName: "Kubek" }]);
    assert.equal(t2.reply?.authorName, "Sklep");
    assert.deepEqual(data.summary, { count: 2, countsByRating: [] });
    assert.equal(sanitizeShopTestimonialsResponse({ items: [] }), undefined);
  });

  it("never keeps the name or avatar of an anonymous review", () => {
    const data = sanitizeShopTestimonialsResponse({
      testimonials: [
        { id: "t1", isAnonymous: true, customerName: "Jan Kowalski", photoUrl: "https://cdn.example/jan.jpg" },
      ],
      totalCount: 1,
      summary: { count: 1, averageRating: 5, countsByRating: [{ rating: 5, count: 1 }, { rating: 9, count: 1 }] },
    });
    assert.equal(data?.testimonials[0].customerName, "");
    assert.equal(data?.testimonials[0].photoUrl, undefined);
    assert.deepEqual(data?.summary, { count: 1, averageRating: 5, countsByRating: [{ rating: 5, count: 1 }] });
  });

  it("maps out-of-range ratings to 0 (no stars)", () => {
    const data = sanitizeShopTestimonialsResponse({
      testimonials: [{ id: "a", rating: 0 }, { id: "b", rating: 6 }, { id: "c", rating: 3 }],
      totalCount: 3,
    });
    assert.deepEqual(data?.testimonials.map((t) => t.rating), [0, 0, 3]);
  });
});

describe("fetchShopTestimonials", () => {
  it("sends a credential-less GET with the client param", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ testimonials: [], totalCount: 0, summary: { count: 0, countsByRating: [] } }));
    }) as typeof fetch;

    const data = await fetchShopTestimonials({ ...base, productID: "p1" });

    assert.deepEqual(data, { testimonials: [], totalCount: 0, summary: { count: 0, countsByRating: [] } });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, withClientParam(buildShopTestimonialsURL({ ...base, productID: "p1" })));
    assert.equal(calls[0].init?.credentials, "omit");
    assert.equal(calls[0].init?.method, "GET");
  });

  it("throws ShopTestimonialsError with status, code and Retry-After", async () => {
    globalThis.fetch = (async () =>
      new Response(null, { status: 429, headers: { "Retry-After": "10" } })) as typeof fetch;
    await assert.rejects(fetchShopTestimonials(base), (error: unknown) => {
      assert.ok(error instanceof ShopTestimonialsError);
      assert.equal(error.status, 429);
      assert.equal(error.retryAfter, 10);
      return true;
    });

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: "INVALID_INPUT" }), { status: 400 })) as typeof fetch;
    await assert.rejects(fetchShopTestimonials(base), (error: unknown) => {
      assert.ok(error instanceof ShopTestimonialsError);
      assert.equal(error.code, "INVALID_INPUT");
      return true;
    });

    globalThis.fetch = (async () => new Response(JSON.stringify({ nope: 1 }))) as typeof fetch;
    await assert.rejects(fetchShopTestimonials(base), ShopTestimonialsError);
  });
});
