const assert = require("node:assert/strict");
const test = require("node:test");
const { existsSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const React = require("react");
const { renderToString } = require("react-dom/server");
const { ShopTestimonials, useShopTestimonials, fetchShopTestimonials, SHOP_TESTIMONIALS_SLOT_NAMES } = require("../dist/index.js");
const catalog = require("../dist/catalog.js");

const review = (overrides) => ({
  id: "t1",
  customerName: "Ola Nowak",
  isAnonymous: false,
  images: ["https://cdn.example/photo.jpg"],
  rating: 5,
  message: "Świetny kubek\nPolecam",
  createdAt: "2026-12-01T10:00:00.000Z",
  verifiedPurchase: true,
  reviewedProducts: [{ productId: "p1", productName: "Kubek", productImageUrl: "https://cdn.example/kubek.jpg" }],
  reply: { message: "Dziękujemy!", authorName: "Sklep", createdAt: "2026-12-02T10:00:00.000Z" },
  ...overrides,
});

const initialData = {
  testimonials: [
    review(),
    review({ id: "t2", isAnonymous: true, customerName: "Jan Tajny", images: [], reply: undefined, verifiedPurchase: false, rating: 4 }),
  ],
  totalCount: 12,
  summary: { count: 12, averageRating: 4.75, countsByRating: [{ rating: 5, count: 9 }] },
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

test("main and catalog entries expose ShopTestimonials", () => {
  for (const entry of [{ ShopTestimonials, useShopTestimonials, fetchShopTestimonials }, catalog]) {
    assert.equal(typeof entry.ShopTestimonials, "function");
    assert.equal(typeof entry.useShopTestimonials, "function");
    assert.equal(typeof entry.fetchShopTestimonials, "function");
  }
  assert.ok(SHOP_TESTIMONIALS_SLOT_NAMES.includes("card"));
  assert.equal(catalog.ShopTestimonials, ShopTestimonials);
});

test("renders the reviews on the server from initialData without a fetch", () => {
  const html = withoutFetch(() =>
    renderToString(React.createElement(ShopTestimonials, { projectID: "project-a", initialData })),
  );
  assert.match(html, /data-bitsnap-testimonials="root"/);
  assert.match(html, /--bitsnap-testimonials-surface:#ffffff/);
  assert.match(html, /Opinie klientów/);
  assert.match(html, /4,8/);
  assert.match(html, /12 opinii/);
  assert.match(html, /Ola Nowak/);
  assert.match(html, /Anonim/);
  assert.doesNotMatch(html, /Jan Tajny/);
  assert.match(html, /aria-label="5 z 5"/);
  assert.match(html, /aria-label="4 z 5"/);
  assert.match(html, /Zweryfikowany zakup/);
  assert.match(html, /Świetny kubek\nPolecam/);
  assert.match(html, /src="https:\/\/cdn\.example\/kubek\.jpg"/);
  assert.match(html, /Kubek/);
  assert.match(html, /Dziękujemy!/);
  assert.match(html, /1 grudnia 2026/);
  assert.match(html, /Pokaż więcej/);
  assert.doesNotMatch(html, /role="status"/);
  assert.doesNotMatch(html, /role="dialog"/);
});

test("English texts and the dark theme", () => {
  const html = withoutFetch(() =>
    renderToString(
      React.createElement(ShopTestimonials, {
        projectID: "project-a",
        locale: "en",
        appearance: { theme: "dark" },
        initialData: { ...initialData, totalCount: 2, summary: { count: 1, averageRating: 5, countsByRating: [] } },
      }),
    ),
  );
  assert.match(html, /Customer reviews/);
  assert.match(html, /1 review</);
  assert.match(html, /Anonymous/);
  assert.match(html, /Verified purchase/);
  assert.match(html, /December 1, 2026/);
  assert.match(html, /data-bitsnap-testimonials-theme="dark"/);
  assert.doesNotMatch(html, /Show more/);
});

test("renders a skeleton without initialData and does not fetch", () => {
  const html = withoutFetch(() =>
    renderToString(React.createElement(ShopTestimonials, { projectID: "project-a" })),
  );
  assert.match(html, /role="status"/);
  assert.match(html, /aria-label="Ładowanie opinii"/);
  assert.doesNotMatch(html, /<li/);
});

test("dist/testimonials.css is built and contained in dist/index.css", () => {
  const dist = join(__dirname, "..", "dist");
  assert.ok(existsSync(join(dist, "testimonials.css")));
  const css = readFileSync(join(dist, "testimonials.css"), "utf8").trim();
  assert.ok(css.length > 1000);
  assert.ok(readFileSync(join(dist, "index.css"), "utf8").includes(css));
  assert.equal(require.resolve("bitsnap-react/testimonials.css", { paths: [join(__dirname, "..")] }), join(dist, "testimonials.css"));
});
