const assert = require("node:assert/strict");
const test = require("node:test");
const { existsSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const React = require("react");
const { renderToString } = require("react-dom/server");
const { GoogleReviews, useGoogleReviews, fetchGoogleReviews, GOOGLE_REVIEWS_SLOT_NAMES } = require("../dist/index.js");
const catalog = require("../dist/catalog.js");

const review = (overrides) => ({
  reviewID: "r1",
  authorName: "Ola Nowak",
  authorPhotoUrl: "https://lh3.googleusercontent.com/ola.jpg",
  isAnonymous: false,
  starRating: 5,
  comment: "Świetny sklep\nPolecam",
  createTime: "2026-12-01T10:00:00.000Z",
  updateTime: "2026-12-01T10:00:00.000Z",
  reply: { comment: "Dziękujemy!", updateTime: "2026-12-02T10:00:00.000Z" },
  ...overrides,
});

const initialData = {
  locationTitle: "Drugi Sort",
  mapsUri: "https://maps.google.com/?cid=1",
  averageRating: 4.75,
  totalReviewCount: 123,
  fetchedAt: "2026-12-14T08:00:00.000Z",
  reviews: [
    review(),
    review({ reviewID: "r2", isAnonymous: true, authorName: "Jan Tajny", authorPhotoUrl: "https://x/jan.jpg", reply: null, starRating: 4 }),
  ],
};

function withoutFetch(fn) {
  const original = globalThis.fetch;
  globalThis.fetch = () => {
    throw new Error("the server render must not fetch");
  };
  try {
    return fn();
  } finally {
    globalThis.fetch = original;
  }
}

test("main and catalog entries expose GoogleReviews", () => {
  for (const entry of [{ GoogleReviews, useGoogleReviews, fetchGoogleReviews }, catalog]) {
    assert.equal(typeof entry.GoogleReviews, "function");
    assert.equal(typeof entry.useGoogleReviews, "function");
    assert.equal(typeof entry.fetchGoogleReviews, "function");
  }
  assert.ok(GOOGLE_REVIEWS_SLOT_NAMES.includes("card"));
  assert.equal(catalog.GoogleReviews, GoogleReviews);
});

test("renders the reviews on the server from initialData without a fetch", () => {
  const html = withoutFetch(() =>
    renderToString(React.createElement(GoogleReviews, { projectID: "project-a", initialData })),
  );
  assert.match(html, /^<section/);
  assert.match(html, /data-bitsnap-google-reviews="root"/);
  assert.match(html, /class="bgr-root ph-no-capture"/);
  assert.match(html, /--bitsnap-google-reviews-surface:#ffffff/);
  assert.match(html, /Opinie z Google/);
  assert.match(html, /4,8/);
  assert.match(html, /123 opinie w Google/);
  assert.match(html, /href="https:\/\/maps\.google\.com\/\?cid=1"/);
  assert.match(html, /target="_blank" rel="noopener noreferrer"/);
  assert.match(html, /Zobacz w Google/);
  assert.match(html, /Ola Nowak/);
  assert.match(html, /referrerPolicy="no-referrer"/);
  assert.match(html, /loading="lazy"/);
  assert.match(html, /Anonim/);
  assert.doesNotMatch(html, /Jan Tajny|jan\.jpg/);
  assert.match(html, /aria-label="Ocena 5 z 5"/);
  assert.match(html, /aria-label="Ocena 4 z 5"/);
  assert.match(html, /Świetny sklep\nPolecam/);
  assert.match(html, /Odpowiedź właściciela/);
  assert.match(html, /Dziękujemy!/);
  assert.match(html, /1 grudnia 2026/);
  assert.doesNotMatch(html, /ld\+json|itemprop|itemscope|schema\.org/);
});

test("English texts, the dark theme, no replies and no link", () => {
  const html = withoutFetch(() =>
    renderToString(
      React.createElement(GoogleReviews, {
        projectID: "project-a",
        locale: "en",
        showReplies: false,
        appearance: { theme: "dark" },
        initialData: { ...initialData, mapsUri: null, totalReviewCount: 1 },
      }),
    ),
  );
  assert.match(html, /Google reviews/);
  assert.match(html, /1 review on Google/);
  assert.match(html, /Anonymous/);
  assert.match(html, /December 1, 2026/);
  assert.match(html, /data-bitsnap-google-reviews-theme="dark"/);
  assert.doesNotMatch(html, /<a /);
  assert.doesNotMatch(html, /Response from the owner|Dziękujemy/);
});

test("renders nothing for null and without initialData, and does not fetch", () => {
  for (const props of [{ projectID: "project-a", initialData: null }, { projectID: "project-a" }]) {
    const html = withoutFetch(() => renderToString(React.createElement(GoogleReviews, props)));
    assert.equal(html, "");
  }
});

test("dist/google-reviews.css is built and contained in dist/index.css", () => {
  const dist = join(__dirname, "..", "dist");
  assert.ok(existsSync(join(dist, "google-reviews.css")));
  const css = readFileSync(join(dist, "google-reviews.css"), "utf8").trim();
  assert.ok(css.length > 1000);
  assert.ok(readFileSync(join(dist, "index.css"), "utf8").includes(css));
  assert.equal(
    require.resolve("bitsnap-react/google-reviews.css", { paths: [join(__dirname, "..")] }),
    join(dist, "google-reviews.css"),
  );
});
