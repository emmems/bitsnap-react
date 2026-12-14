import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import type { GoogleReviewsData } from "./fetch.ts";
import { useGoogleReviews, type UseGoogleReviewsOptions } from "./useGoogleReviews.ts";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const initialData: GoogleReviewsData = {
  locationTitle: "Drugi Sort",
  mapsUri: "https://maps.google.com/?cid=1",
  averageRating: 4.8,
  totalReviewCount: 123,
  fetchedAt: "2026-12-14T08:00:00.000Z",
  reviews: [
    {
      reviewID: "r1",
      authorName: "Ola",
      authorPhotoUrl: null,
      isAnonymous: false,
      starRating: 5,
      comment: "Super",
      createTime: "2026-12-01T10:00:00.000Z",
      updateTime: "2026-12-01T10:00:00.000Z",
      reply: null,
    },
  ],
};

function renderHook(options: UseGoogleReviewsOptions) {
  let result: ReturnType<typeof useGoogleReviews> | undefined;
  function Probe() {
    result = useGoogleReviews(options);
    return null;
  }
  renderToString(createElement(Probe));
  assert.ok(result);
  return result;
}

const noFetch = () => {
  globalThis.fetch = (async () => {
    throw new Error("must not fetch");
  }) as typeof fetch;
};

describe("useGoogleReviews on the server", () => {
  it("does not fetch and reports loading without initial data", () => {
    noFetch();
    const result = renderHook({ projectID: "abc" });
    assert.equal(result.isLoading, true);
    assert.equal(result.googleReviews, undefined);
    assert.equal(result.error, undefined);
  });

  it("serves the initial data on the first render without a fetch", () => {
    noFetch();
    const result = renderHook({ projectID: "abc", initialData });
    assert.equal(result.isLoading, false);
    assert.equal(result.googleReviews?.reviews.length, 1);
    assert.equal(result.googleReviews?.averageRating, 4.8);
  });

  it("takes initialData null as 'nothing to show', not as loading", () => {
    noFetch();
    const result = renderHook({ projectID: "abc", initialData: null });
    assert.equal(result.isLoading, false);
    assert.equal(result.googleReviews, null);
  });

  it("sanitizes initialData: an anonymous author keeps no name", () => {
    noFetch();
    const result = renderHook({
      projectID: "abc",
      initialData: {
        ...initialData,
        reviews: [{ ...initialData.reviews[0], isAnonymous: true, authorName: "Jan Tajny" }],
      },
    });
    assert.equal(result.googleReviews?.reviews[0].authorName, "");
  });
});
