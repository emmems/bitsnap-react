import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { withClientParam } from "../../lib/client-header.ts";
import {
  buildGoogleReviewsURL,
  clampGoogleReviewsLimit,
  fetchGoogleReviews,
  GoogleReviewsError,
  sanitizeGoogleReviews,
} from "./fetch.ts";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const base = { projectID: "abc", host: "https://bitsnap.pl" };

const body = {
  googleReviews: {
    locationTitle: "Drugi Sort",
    mapsUri: "https://maps.google.com/?cid=1",
    averageRating: 4.8,
    totalReviewCount: 123,
    fetchedAt: "2026-12-14T08:00:00.000Z",
    reviews: [
      {
        reviewID: "abc",
        authorName: "Jan Kowalski",
        authorPhotoUrl: "https://lh3.googleusercontent.com/a.jpg",
        isAnonymous: false,
        starRating: 5,
        comment: "Super",
        createTime: "2026-12-01T10:00:00.000Z",
        updateTime: "2026-12-01T10:00:00.000Z",
        reply: { comment: "Dziękujemy!", updateTime: "2026-12-02T10:00:00.000Z" },
      },
    ],
  },
};

describe("buildGoogleReviewsURL", () => {
  it("builds the public-commerce google-reviews URL with the default limit", () => {
    assert.equal(
      buildGoogleReviewsURL(base),
      "https://bitsnap.pl/api/integrations/abc/public-commerce/google-reviews?limit=10",
    );
  });

  it("normalizes the host and encodes the project", () => {
    assert.equal(
      buildGoogleReviewsURL({ ...base, host: "https://shop.example.com//", limit: 3 }),
      "https://shop.example.com/api/integrations/abc/public-commerce/google-reviews?limit=3",
    );
    assert.equal(
      buildGoogleReviewsURL({ projectID: "a/b", host: "" }),
      "/api/integrations/a%2Fb/public-commerce/google-reviews?limit=10",
    );
  });

  it("keeps the limit within 1-50 (the backend answers 400 otherwise)", () => {
    assert.equal(clampGoogleReviewsLimit(undefined), 10);
    assert.equal(clampGoogleReviewsLimit(Number.NaN), 10);
    assert.equal(clampGoogleReviewsLimit(0), 1);
    assert.equal(clampGoogleReviewsLimit(-5), 1);
    assert.equal(clampGoogleReviewsLimit(7.9), 7);
    assert.equal(clampGoogleReviewsLimit(50), 50);
    assert.equal(clampGoogleReviewsLimit(51), 50);
    assert.equal(clampGoogleReviewsLimit(Number.POSITIVE_INFINITY), 10);
    assert.match(buildGoogleReviewsURL({ ...base, limit: 500 }), /limit=50$/);
  });
});

describe("sanitizeGoogleReviews", () => {
  it("returns null for null and for anything that is not the object", () => {
    assert.equal(sanitizeGoogleReviews(null), null);
    assert.equal(sanitizeGoogleReviews({}), null);
    assert.equal(sanitizeGoogleReviews("x"), null);
  });

  it("drops an anonymous author's name and photo, non-https URLs and reviews without an id", () => {
    const data = sanitizeGoogleReviews({
      ...body.googleReviews,
      mapsUri: "http://maps.google.com/?cid=1",
      averageRating: 9,
      totalReviewCount: -1,
      reviews: [
        { reviewID: "a", authorName: "Jan", authorPhotoUrl: "https://x/a.jpg", isAnonymous: true, starRating: 4 },
        { reviewID: "b", authorName: "Ola", authorPhotoUrl: "javascript:alert(1)", starRating: 7, reply: { comment: " " } },
        { authorName: "no id" },
      ],
    });
    assert.ok(data);
    assert.equal(data.mapsUri, null);
    assert.equal(data.averageRating, null);
    assert.equal(data.totalReviewCount, null);
    assert.equal(data.reviews.length, 2);
    const [anonymous, ola] = data.reviews;
    assert.equal(anonymous.authorName, "");
    assert.equal(anonymous.authorPhotoUrl, null);
    assert.equal(anonymous.starRating, 4);
    assert.equal(ola.authorPhotoUrl, null);
    assert.equal(ola.starRating, 0, "out-of-range rating shows no stars");
    assert.equal(ola.reply, null, "an empty reply is no reply");
  });
});

describe("fetchGoogleReviews", () => {
  it("GETs the URL without credentials and returns the sanitized reviews", async () => {
    let request: { url: string; init?: RequestInit } | undefined;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      request = { url, init };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch;

    const data = await fetchGoogleReviews({ ...base, limit: 5 });
    assert.equal(
      request?.url,
      withClientParam("https://bitsnap.pl/api/integrations/abc/public-commerce/google-reviews?limit=5"),
    );
    assert.equal(request?.init?.credentials, "omit");
    assert.equal(request?.init?.method, "GET");
    assert.equal(data?.locationTitle, "Drugi Sort");
    assert.equal(data?.reviews[0].reply?.comment, "Dziękujemy!");
  });

  it("resolves to null when there is nothing to show", async () => {
    globalThis.fetch = (async () => new Response(JSON.stringify({ googleReviews: null }))) as typeof fetch;
    assert.equal(await fetchGoogleReviews(base), null);
  });

  it("throws GoogleReviewsError with the status, code and Retry-After", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: "INVALID_INPUT" }), { status: 400 })) as typeof fetch;
    await assert.rejects(fetchGoogleReviews(base), (error: unknown) => {
      assert.ok(error instanceof GoogleReviewsError);
      assert.equal(error.status, 400);
      assert.equal(error.code, "INVALID_INPUT");
      return true;
    });

    globalThis.fetch = (async () =>
      new Response(null, { status: 429, headers: { "Retry-After": "30" } })) as typeof fetch;
    await assert.rejects(fetchGoogleReviews(base), (error: unknown) => {
      assert.ok(error instanceof GoogleReviewsError);
      assert.equal(error.status, 429);
      assert.equal(error.retryAfter, 30);
      return true;
    });
  });

  it("throws on an answer without googleReviews", async () => {
    globalThis.fetch = (async () => new Response(JSON.stringify({ reviews: [] }))) as typeof fetch;
    await assert.rejects(fetchGoogleReviews(base), GoogleReviewsError);
  });
});
