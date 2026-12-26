import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildShopSearchURL,
  fetchShopSearch,
  normalizeSearchQuery,
  parseShopSearchAnswer,
  resolveSearchHost,
  safeSearchHref,
  sendShopSearchClick,
} from "./client";
import { EMPTY_ANSWER, EXAMPLE_ANSWER, EXAMPLE_CARDS } from "./testing";
import { onPage } from "./testing-dom";

const parse = (change: Record<string, unknown>) => parseShopSearchAnswer({ ...EXAMPLE_ANSWER, ...change })!;
const params = (request: Partial<Parameters<typeof buildShopSearchURL>[0]>) =>
  Object.fromEntries(new URL(buildShopSearchURL({ projectID: "p", host: "https://h.example", query: "kubek", ...request })).searchParams);

test("the contract's example is read as it is", () => {
  const answer = parseShopSearchAnswer(EXAMPLE_ANSWER);
  assert.deepEqual(answer, { ...EXAMPLE_ANSWER, baseUrl: "https://kubkarnia.bitsnap.site/" });
  assert.deepEqual(parseShopSearchAnswer(EMPTY_ANSWER)?.products, []);
});

test("every answer card of the contract is read as it is", () => {
  const cards = Object.values(EXAMPLE_CARDS);
  assert.deepEqual(parse({ answerCards: cards }).answerCards, cards);
});

test("unknown keys, kinds and cards are ignored", () => {
  const answer = parse({
    newKey: { a: 1 },
    answerCards: [{ type: "weather", text: "sun" }, { ...EXAMPLE_CARDS.contact, extra: true }],
    products: [{ ...EXAMPLE_ANSWER.products[0], colour: "red" }, { ...EXAMPLE_ANSWER.products[0], kind: "bundle" }],
    pages: [{ kind: "podcast", title: "A", snippet: "", url: "/" }, EXAMPLE_ANSWER.pages[0]],
  });
  assert.deepEqual(answer.answerCards, [EXAMPLE_CARDS.contact]);
  assert.deepEqual(answer.products, [EXAMPLE_ANSWER.products[0]]);
  assert.deepEqual(answer.pages, [EXAMPLE_ANSWER.pages[0]]);
  assert.ok(!("newKey" in answer));
});

test("a malformed item is dropped, not the whole answer", () => {
  const good = EXAMPLE_ANSWER.products[1];
  const answer = parse({
    products: [null, 7, "x", [], {}, { ...good, title: "  " }, { ...good, id: 5 }, { ...good, slug: null }, good],
    categories: [{ kind: "category", title: "Bez id" }],
    pages: "nothing",
    ownResults: [{ title: "Poradnik" }, { snippet: "bez tytułu" }],
    answerCards: [
      null,
      { type: "delivery", methods: [{ name: "Kurier" }] },
      { type: "delivery", methods: "x" },
      { type: "legal", termsUrl: null, privacyUrl: null, seller: null },
      { type: "contact" },
      { type: "returns", windowDays: 0, windowKind: "moon" },
    ],
    totalCount: "many",
    relaxedQuery: 1,
  });
  assert.deepEqual(answer.products, [good]);
  assert.deepEqual(answer.categories, []);
  assert.deepEqual(answer.pages, []);
  assert.deepEqual(answer.ownResults, [{ title: "Poradnik", snippet: "", url: null, imageUrl: null }]);
  assert.deepEqual(answer.answerCards, [
    { type: "returns", windowDays: null, windowKind: null, returnsUrl: null, complaints: null },
  ]);
  assert.equal(answer.totalCount, 2);
  assert.equal(answer.relaxedQuery, false);
});

test("a price that cannot be right is no price, never 0", () => {
  const price = (value: unknown) => parse({ products: [{ ...EXAMPLE_ANSWER.products[0], price: value }] }).products[0].price;
  assert.equal(price(null), null);
  assert.equal(price({ amountMinor: "49", currency: "PLN" }), null);
  assert.equal(price({ amountMinor: -1, currency: "PLN" }), null);
  assert.equal(price({ amountMinor: 100 }), null);
  assert.deepEqual(price({ amountMinor: 0, currency: "PLN" }), { amountMinor: 0, currency: "PLN", from: false, compareAtMinor: null });
});

test("something that is not an answer gives null", () => {
  for (const value of [null, undefined, 1, "x", [], {}, { error: "x" }, { products: {} }]) {
    assert.equal(parseShopSearchAnswer(value), null);
  }
});

test("pictures only over http(s), and an unsafe base falls back", () => {
  const image = (imageUrl: unknown) => parse({ products: [{ ...EXAMPLE_ANSWER.products[0], imageUrl }] }).products[0].imageUrl;
  assert.equal(image("javascript:alert(1)"), null);
  assert.equal(image("data:image/svg+xml,x"), null);
  assert.equal(image("https://cdn.example/a.jpg"), "https://cdn.example/a.jpg");
  assert.equal(parse({ baseUrl: "javascript:alert(1)" }).baseUrl, "https://bitsnap.pl");
});

test("safeSearchHref keeps http, https and relative links only", () => {
  for (const bad of ["javascript:alert(1)", " JavaScript:alert(1)", "java\nscript:alert(1)", "data:text/html,x", "vbscript:x", "blob:x", "", "  ", null, undefined, "https://"]) {
    assert.equal(safeSearchHref(bad), null, String(bad));
    assert.equal(safeSearchHref(bad, "https://shop.example"), null, String(bad));
  }
  assert.equal(safeSearchHref("/p/a"), "/p/a");
  assert.equal(safeSearchHref("/p/a", "https://shop.example"), "https://shop.example/p/a");
  assert.equal(safeSearchHref("https://other.example/x", "https://shop.example"), "https://other.example/x");
});

test("the request URL has only what was asked for", () => {
  assert.equal(
    buildShopSearchURL({ projectID: "a/b", host: "https://h.example/", query: "  kubek ł " }),
    "https://h.example/api/integrations/a%2Fb/public-commerce/search?q=kubek+%C5%82&locale=pl-PL",
  );
  assert.deepEqual(
    params({ locale: "en", kinds: ["product", "category"], category: "kubki", sort: "price_asc", inStockOnly: true, limit: 24, offset: 48, answerCards: false }),
    { q: "kubek", locale: "en", kinds: "product,category", category: "kubki", sort: "price_asc", inStockOnly: "1", limit: "24", offset: "48", answerCards: "0" },
  );
  assert.deepEqual(params({ kinds: [], category: ["a", "", "b"], inStockOnly: false, offset: 0, answerCards: true }), {
    q: "kubek",
    locale: "pl-PL",
    category: "a,b",
  });
});

test("the query is trimmed and cut at 100 characters without half an emoji", () => {
  assert.equal(normalizeSearchQuery("  a  "), "a");
  assert.equal(normalizeSearchQuery("x".repeat(150)).length, 100);
  assert.equal(normalizeSearchQuery("x".repeat(99) + "😀"), "x".repeat(99));
});

test("the host: given, the page's own on Bitsnap addresses, else bitsnap.pl", async () => {
  assert.equal(resolveSearchHost(), "https://bitsnap.pl");
  assert.equal(resolveSearchHost("https://x.example//"), "https://x.example");
  assert.equal(resolveSearchHost(""), "");
  for (const [page, host] of [
    ["https://kubkarnia.bitsnap.site/a", "https://kubkarnia.bitsnap.site"],
    ["https://bitsnap.pl/a", "https://bitsnap.pl"],
    ["https://evilbitsnap.site/", "https://bitsnap.pl"],
    ["https://docs.bitsnap.pl/", "https://bitsnap.pl"],
    ["https://sklep.example/", "https://bitsnap.pl"],
  ]) {
    await onPage(() => assert.equal(resolveSearchHost(), host), page)();
  }
});

test("fetchShopSearch sends no cookies and turns every failure into a value", onPage(async ({ searches }) => {
  const ask = () => fetchShopSearch({ projectID: "p", query: "kubek" });
  const ok = ask();
  await searches[0].respond(EXAMPLE_ANSWER);
  assert.equal((await ok).ok, true);
  assert.equal(searches[0].init.credentials, "omit");
  assert.equal(new Headers(searches[0].init.headers).get("authorization"), null);

  for (const [status, body, code] of [
    [400, { error: "invalid_kinds" }, "invalid_kinds"],
    [404, { error: "not_found" }, "not_found"],
    [429, { error: "rate_limited" }, "rate_limited"],
    [500, {}, "http_error"],
    [503, { error: "MAINTENANCE", message: "x", retryAfter: 60 }, "MAINTENANCE"],
    [200, { hello: 1 }, "invalid_answer"],
  ] as const) {
    const answer = ask();
    await searches.at(-1)!.respond(body, status);
    assert.deepEqual(await answer, { ok: false, error: { status, code } });
  }
  const html = ask();
  await searches.at(-1)!.respondRaw("<html>", 502);
  assert.deepEqual(await html, { ok: false, error: { status: 502, code: "http_error" } });
  const offline = ask();
  await searches.at(-1)!.fail();
  assert.deepEqual(await offline, { ok: false, error: { status: null, code: "network" } });
}));

test("a click is a small keepalive POST that never throws", onPage(async ({ clicks }) => {
  sendShopSearchClick({ projectID: "p" }, { query: "kubek", position: 2, kind: "faq" });
  assert.equal(clicks[0].url.href, "https://bitsnap.pl/api/integrations/p/public-commerce/search-click");
  assert.equal(clicks[0].init.method, "POST");
  assert.equal(clicks[0].init.keepalive, true);
  assert.equal(clicks[0].init.credentials, "omit");
  assert.deepEqual(JSON.parse(clicks[0].init.body as string), { q: "kubek", position: 2, result_kind: "faq" });

  globalThis.fetch = () => {
    throw new Error("blocked");
  };
  sendShopSearchClick({ projectID: "p" }, { query: "kubek", position: 0, kind: "product" });
  globalThis.fetch = async () => {
    throw new Error("offline");
  };
  sendShopSearchClick({ projectID: "p" }, { query: "kubek", position: 0, kind: "product" });
}));
