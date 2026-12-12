import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import type { ShopTestimonialsResponse } from "./fetch.ts";
import { useShopTestimonials, type UseShopTestimonialsOptions } from "./useShopTestimonials.ts";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const initialData: ShopTestimonialsResponse = {
  testimonials: [
    {
      id: "t1",
      customerName: "Ola",
      isAnonymous: false,
      images: [],
      rating: 5,
      message: "Super",
      createdAt: "2026-12-01T10:00:00.000Z",
      verifiedPurchase: true,
      reviewedProducts: [],
    },
  ],
  totalCount: 8,
  summary: { count: 8, averageRating: 4.6, countsByRating: [] },
};

function renderHook(options: UseShopTestimonialsOptions) {
  let result: ReturnType<typeof useShopTestimonials> | undefined;
  function Probe() {
    result = useShopTestimonials(options);
    return null;
  }
  renderToString(createElement(Probe));
  assert.ok(result);
  return result;
}

describe("useShopTestimonials on the server", () => {
  it("does not fetch and reports loading without initial data", () => {
    let fetched = 0;
    globalThis.fetch = (async () => {
      fetched += 1;
      return new Response("{}");
    }) as typeof fetch;

    const result = renderHook({ projectID: "abc" });

    assert.equal(fetched, 0);
    assert.equal(result.isLoading, true);
    assert.deepEqual(result.testimonials, []);
    assert.equal(result.hasMore, false);
  });

  it("serves the initial data on the first render without a fetch", () => {
    globalThis.fetch = (async () => {
      throw new Error("must not fetch");
    }) as typeof fetch;

    const result = renderHook({ projectID: "abc", initialData });

    assert.equal(result.isLoading, false);
    assert.equal(result.testimonials.length, 1);
    assert.equal(result.totalCount, 8);
    assert.equal(result.hasMore, true);
    assert.equal(result.summary?.averageRating, 4.6);
  });
});
