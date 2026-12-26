import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { createSearchEngine, type SearchEngineOptions } from "./engine";
import { filterGroupItems, usableGroupItems, type SearchGroup } from "./groups";
import { EMPTY_ANSWER, EXAMPLE_ANSWER } from "./testing";
import { flush, onPage, type TestPage } from "./testing-dom";

const engineWith = (options: Partial<SearchEngineOptions> = {}) => createSearchEngine({ projectID: "p", ...options });
const blog: SearchGroup = { id: "blog", title: "Blog", items: [{ title: "Kubek w kuchni", href: "/blog/kubek" }] };

/** Types and lets the answer of the example come. */
async function searched(page: TestPage, options: Partial<SearchEngineOptions> = {}, query = "kubek") {
  const engine = engineWith(options);
  engine.setQuery(query);
  await page.wait(200);
  await page.searches.at(-1)!.respond(EXAMPLE_ANSWER);
  return engine;
}

/** A link of the page with a click handler, clicked with the given event. */
function clickLink(page: TestPage, engine: ReturnType<typeof engineWith>, href: string, target?: Parameters<typeof engine.followLink>[1], init: MouseEventInit = {}, type = "click") {
  const link = page.document.createElement("a");
  link.href = href;
  page.document.body.append(link);
  let prevented = false;
  link.addEventListener(type, (event) => {
    engine.followLink(event as MouseEvent, target);
    prevented = event.defaultPrevented;
    // jsdom cannot navigate.
    event.preventDefault();
  });
  link.dispatchEvent(new page.window.MouseEvent(type, { bubbles: true, cancelable: true, detail: 1, ...init }));
  link.remove();
  return prevented;
}

test("one request, 200 ms after the last key and from 2 characters", onPage(async ({ searches, wait }) => {
  const engine = engineWith();
  engine.setQuery("k");
  await wait(1000);
  assert.equal(searches.length, 0);
  assert.equal(engine.getState().status, "idle");
  engine.setQuery("ku");
  await wait(150);
  engine.setQuery("kub");
  await wait(199);
  assert.equal(searches.length, 0);
  await wait(1);
  assert.deepEqual(searches.map(({ query }) => query), ["kub"]);
  assert.equal(engine.getState().status, "loading");
  assert.equal(engine.getState().isLoading, true);
  // Only a space more: the same question.
  engine.setQuery("kub ");
  await wait(500);
  assert.equal(searches.length, 1);
}));

test("a new query aborts the old one and a late answer is dropped", onPage(async ({ searches, wait }) => {
  const engine = engineWith();
  engine.setQuery("kub");
  await wait(200);
  engine.setQuery("kubek");
  await wait(200);
  assert.equal(searches[0].aborted(), true);
  assert.equal(searches[1].aborted(), false);
  await searches[1].respond(EXAMPLE_ANSWER);
  await searches[0].respond(EMPTY_ANSWER);
  assert.equal(engine.getState().answerQuery, "kubek");
  assert.equal(engine.getState().answer?.products.length, 2);
  assert.equal(engine.getState().status, "ready");
}));

test("an out-of-order answer loses also when the abort came too late", onPage(async ({ wait }) => {
  const answers: ((response: Response) => void)[] = [];
  globalThis.fetch = () => new Promise<Response>((resolve) => answers.push(resolve));
  const engine = engineWith();
  engine.setQuery("kub");
  await wait(200);
  engine.setQuery("kubek");
  await wait(200);
  answers[1](Response.json(EXAMPLE_ANSWER));
  await flush();
  answers[0](Response.json(EMPTY_ANSWER));
  await flush();
  assert.equal(engine.getState().answer?.products.length, 2);
}));

test("the last answer stays while the next one loads, and goes when the box is emptied", onPage(async (page) => {
  const engine = await searched(page);
  engine.setQuery("kubek g");
  await page.wait(200);
  assert.equal(engine.getState().status, "loading");
  assert.equal(engine.getState().answer?.products.length, 2);
  engine.setQuery("");
  assert.equal(engine.getState().status, "idle");
  assert.equal(engine.getState().answer, null);
  assert.equal(page.searches[1].aborted(), true);
}));

test("nothing is searched during an IME composition", onPage(async ({ searches, wait }) => {
  const engine = engineWith();
  engine.setQuery("くb", true);
  await wait(1000);
  assert.equal(searches.length, 0);
  assert.equal(engine.getState().query, "くb");
  engine.setQuery("くび");
  await wait(200);
  assert.equal(searches.length, 1);
}));

test("Android keyboards compose every word, so there it is searched", onPage(async ({ searches, wait }) => {
  const engine = engineWith();
  engine.setQuery("kubek", true);
  await wait(200);
  assert.equal(searches.length, 1);
}, undefined, undefined, "Mozilla/5.0 (Linux; Android 15)"));

test("own groups survive every failure of the server", onPage(async ({ searches, wait }) => {
  for (const [status, code] of [[400, "invalid_sort"], [404, "not_found"], [429, "rate_limited"], [500, "internal"], [503, "MAINTENANCE"]] as const) {
    const engine = engineWith({ groups: [blog] });
    engine.setQuery("kubek");
    await wait(200);
    await searches.at(-1)!.respond({ error: code }, status);
    const state = engine.getState();
    assert.deepEqual([state.status, state.error, state.answer, state.isLoading], ["error", { status, code }, null, false]);
    assert.deepEqual(state.groups, [{ id: "blog", title: "Blog", items: blog.items }]);
    engine.stop();
  }
  const engine = engineWith({ groups: [blog] });
  engine.setQuery("kubek");
  await wait(200);
  await searches.at(-1)!.fail();
  assert.deepEqual(engine.getState().error, { status: null, code: "network" });
  assert.equal(engine.getState().groups.length, 1);
}));

test("an error clears the answer of the query before it", onPage(async (page) => {
  const engine = await searched(page);
  engine.setQuery("kubek x");
  await page.wait(200);
  await page.searches[1].respond({}, 500);
  assert.equal(engine.getState().answer, null);
  engine.retry();
  await flush();
  assert.equal(page.searches.length, 3);
}));

test("a 429 stops the requests for 5 seconds and then asks by itself", onPage(async ({ searches, wait }) => {
  mock.method(Math, "random", () => 0);
  const engine = engineWith({ groups: [blog] });
  engine.setQuery("kub");
  await wait(200);
  await searches[0].respond({ error: "rate_limited" }, 429);
  for (const query of ["kube", "kubek"]) {
    engine.setQuery(query);
    await wait(500);
    assert.equal(engine.getState().error?.status, 429);
    assert.equal(engine.getState().groups.length, 1);
  }
  await wait(3900);
  assert.equal(searches.length, 1);
  await wait(200);
  assert.deepEqual(searches.map(({ query }) => query), ["kub", "kubek"]);
  await searches[1].respond(EXAMPLE_ANSWER);
  assert.equal(engine.getState().status, "ready");
  assert.equal(engine.getState().error, null);
}));

test("every further 429 makes the pause longer, up to a minute, and an answer resets it", onPage(async ({ searches, wait }) => {
  const random = mock.method(Math, "random", () => 0);
  const engine = engineWith();
  engine.setQuery("kub");
  await wait(200);
  const limited = () => searches.at(-1)!.respond({ error: "rate_limited" }, 429);
  /** Seconds until the next request. */
  const pause = async () => {
    const before = searches.length;
    let seconds = 0;
    while (searches.length === before && seconds < 100) {
      await wait(1000);
      seconds++;
    }
    return seconds;
  };
  const pauses: number[] = [];
  for (let strike = 0; strike < 6; strike++) {
    await limited();
    pauses.push(await pause());
  }
  assert.deepEqual(pauses, [5, 10, 20, 40, 48, 48]);
  random.mock.mockImplementation(() => 0.9999);
  await limited();
  assert.equal(await pause(), 60, "the jitter stays within a minute");
  random.mock.mockImplementation(() => 0);
  await searches.at(-1)!.respond(EXAMPLE_ANSWER);
  engine.setQuery("kubek");
  await wait(200);
  await limited();
  assert.equal(await pause(), 5);
  engine.stop();
}));

test("after a 429 a hidden tab asks nothing until it is seen again", onPage(async ({ document, window, searches, wait }) => {
  const see = (hidden: boolean) => {
    Object.defineProperty(document, "hidden", { value: hidden, configurable: true });
    document.dispatchEvent(new window.Event("visibilitychange"));
  };
  const engine = engineWith();
  engine.setQuery("kubek");
  await wait(200);
  see(true);
  await searches[0].respond({ error: "rate_limited" }, 429);
  see(false);
  see(true);
  await wait(120_000);
  assert.equal(searches.length, 1);
  see(false);
  await flush();
  assert.equal(searches.length, 2);
  see(false);
  await flush();
  assert.equal(searches.length, 2, "one question at a time");
  await searches[1].respond({ error: "rate_limited" }, 429);
  engine.stop();
  await wait(120_000);
  see(false);
  await flush();
  assert.equal(searches.length, 2, "nothing after the end");
}));

test("a shop without the search is not asked with every key", onPage(async ({ searches, wait }) => {
  const engine = engineWith({ groups: [blog] });
  engine.setQuery("kub");
  await wait(200);
  await searches[0].respond({ error: "not_found" }, 404);
  engine.setQuery("kubek");
  await wait(10_000);
  assert.equal(searches.length, 1);
  assert.equal(engine.getState().groups.length, 1);
  await wait(50_000);
  assert.equal(searches.length, 1, "it does not ask on its own");
  engine.setQuery("kubek g");
  await wait(200);
  assert.equal(searches.length, 2);
}));

test("another shop is not paused by the first one's 404", onPage(async ({ searches, wait }) => {
  const engine = engineWith();
  engine.setQuery("kub");
  await wait(200);
  await searches[0].respond({ error: "not_found" }, 404);
  engine.setOptions({ projectID: "other" });
  await flush();
  assert.match(searches[1].url.pathname, /\/other\//);
}));

test("another shop or host takes the old results away, with their clicks", onPage(async (page) => {
  for (const change of [{ projectID: "other" }, { host: "https://api.example" }]) {
    const engine = await searched(page);
    const [product] = engine.getState().answer!.products;
    engine.setOptions({ projectID: "p", ...change });
    const { answer, answerQuery, status } = engine.getState();
    assert.deepEqual([answer, answerQuery, status], [null, "", "loading"]);
    engine.trackClick(product);
    assert.equal(page.clicks.length, 0);
    engine.stop();
  }
}));

test("in a pause the same query is not a new question for the own groups", onPage(async ({ searches, wait }) => {
  let calls = 0;
  const engine = engineWith({ groups: [{ id: "fn", title: "Fn", items: () => (calls++, []) }] });
  engine.setQuery("kubek");
  await wait(200);
  await searches[0].respond({ error: "not_found" }, 404);
  for (let click = 0; click < 3; click++) engine.searchNow();
  assert.equal(calls, 1);
  engine.setQuery("kubki");
  await wait(200);
  assert.equal(calls, 2);
  await wait(60_000);
  engine.searchNow();
  await flush();
  assert.equal(searches.length, 2, "after the pause it asks");
  engine.stop();
}));

test("a list that arrives later shows for the query in the box, a function is not called again", onPage(async (page) => {
  let calls = 0;
  let loaded: { title: string; href: string }[] = [];
  const groups = (): SearchGroup[] => [
    { id: "list", title: "List", items: loaded },
    { id: "fn", title: "Fn", items: () => (calls++, loaded) },
  ];
  const engine = await searched(page, { groups: groups() });
  assert.deepEqual(engine.getState().groups, []);
  loaded = [{ title: "Kubek z bloga", href: "/blog" }, { title: "Miska", href: "/miska" }];
  engine.setOptions({ projectID: "p", groups: groups() });
  assert.deepEqual(engine.getState().groups, [{ id: "list", title: "List", items: [loaded[0]] }]);
  assert.deepEqual([calls, page.searches.length], [1, 1]);
}));

test("a server that never answers fails after 10 seconds, a hanging group is hidden", onPage(async ({ searches, wait }) => {
  const engine = engineWith({ groups: [blog, { id: "slow", title: "Slow", items: () => new Promise(() => {}) }] });
  engine.setQuery("kubek");
  await wait(200);
  await wait(10_000);
  assert.equal(searches[0].aborted(), true);
  const { status, error, isLoading, groups } = engine.getState();
  assert.deepEqual([status, error?.code, isLoading, groups.map(({ id }) => id)], ["error", "network", false, ["blog"]]);
}));

test("a list is filtered by every word, whatever the case and accents", () => {
  const items = [
    { title: "Żółty kubek", href: "/a", snippet: "Łódź, pracownia" },
    { title: "Kubek", href: "/b" },
  ];
  const titles = (query: string) => filterGroupItems(items, query).map(({ href }) => href);
  assert.deepEqual(titles("zolty"), ["/a"]);
  assert.deepEqual(titles("ŻÓŁTY KUBEK"), ["/a"]);
  assert.deepEqual(titles("kubek lodz"), ["/a"]);
  assert.deepEqual(titles("kubek"), ["/a", "/b"]);
  assert.deepEqual(titles("miska"), []);
});

test("group items: malformed ones go, unsafe links lose the link, 6 at most", () => {
  assert.deepEqual(usableGroupItems([null, {}, { title: " " }, { title: "A", href: "javascript:alert(1)", imageUrl: "data:x" }]), [{ title: "A", href: "" }]);
  assert.deepEqual(usableGroupItems("x"), []);
  const many = Array.from({ length: 9 }, (_, index) => ({ title: `${index}`, href: "/" }));
  assert.equal(usableGroupItems(many).length, 6);
  assert.equal(usableGroupItems(many, 8).length, 8);
});

test("async groups: they get the query and a signal, and a failing one hides only itself", onPage(async ({ searches, wait }) => {
  const seen: { query: string; signal: AbortSignal }[] = [];
  let finish: (items: { title: string; href: string }[]) => void = () => {};
  const groups: SearchGroup[] = [
    { id: "async", title: "Async", items: (query, signal) => (seen.push({ query, signal }), new Promise((resolve) => (finish = resolve))) },
    { id: "rejects", title: "R", items: async () => { throw new Error("no"); } },
    { id: "throws", title: "T", items: () => { throw new Error("no"); } },
    { id: "sync", title: "Sync", items: (query) => [{ title: `Po ${query}`, href: "/s" }] },
  ];
  const engine = engineWith({ groups });
  engine.setQuery(" kubek ");
  await wait(200);
  assert.equal(seen[0].query, "kubek");
  assert.deepEqual(engine.getState().groups.map(({ id }) => id), ["sync"]);
  await searches[0].respond(EXAMPLE_ANSWER);
  assert.equal(engine.getState().isLoading, true, "the async group still loads");
  finish([{ title: "Wynik", href: "/w" }]);
  await flush();
  assert.deepEqual(engine.getState().groups.map(({ id }) => id), ["async", "sync"]);
  assert.equal(engine.getState().isLoading, false);

  const late = finish;
  engine.setQuery("miska");
  await wait(200);
  assert.equal(seen[0].signal.aborted, true);
  late([{ title: "Stary", href: "/x" }]);
  finish([{ title: "Nowy", href: "/n" }]);
  await flush();
  assert.equal(engine.getState().groups[0].items[0].title, "Nowy");
}));

test("new options search again only when the question changes", onPage(async (page) => {
  const calls: string[] = [];
  const inline = (title = "Blog"): SearchGroup[] => [
    { id: "list", title, items: [{ title: "Kubek", href: "/k" }] },
    { id: "fn", title: "Fn", items: (query) => (calls.push(query), []) },
  ];
  const engine = await searched(page, { groups: inline() });
  let changes = 0;
  engine.subscribe(() => changes++);
  for (let render = 0; render < 5; render++) engine.setOptions({ projectID: "p", groups: inline() });
  await flush();
  assert.deepEqual([page.searches.length, calls.length, changes], [1, 1, 0]);
  engine.setOptions({ projectID: "p", groups: inline("Artykuły") });
  assert.equal(engine.getState().groups[0].title, "Artykuły");
  engine.setOptions({ projectID: "p", groups: inline(), sort: "price_asc" });
  await flush();
  assert.equal(page.searches.length, 2);
  assert.equal(page.searches[1].url.searchParams.get("sort"), "price_asc");
}));

test("a group that turns from a list into a function asks it for the query in the box", onPage(async (page) => {
  const calls: string[] = [];
  let finish: (items: { title: string; href: string }[]) => void = () => {};
  const asked = (): SearchGroup[] => [{ ...blog, items: (query) => (calls.push(query), new Promise((resolve) => (finish = resolve))) }];
  const engine = await searched(page, { groups: [blog] });
  engine.setOptions({ projectID: "p", groups: asked() });
  assert.deepEqual(calls, ["kubek"]);
  assert.equal(engine.getState().isLoading, true);
  assert.equal(engine.getState().groups[0].items[0].title, "Kubek w kuchni", "the old list stays until then");
  engine.setOptions({ projectID: "p", groups: asked() });
  finish([{ title: "Nowy", href: "/n" }]);
  await flush();
  assert.equal(engine.getState().groups[0].items[0].title, "Nowy");
  assert.equal(engine.getState().isLoading, false);
  assert.deepEqual(calls, ["kubek"], "from one function to another is no new question");

  engine.setOptions({ projectID: "p", groups: [blog] });
  assert.equal(engine.getState().groups[0].items[0].title, "Kubek w kuchni");
  await page.wait(60_000);
  engine.setOptions({ projectID: "p", groups: asked() });
  await page.wait(10_000);
  assert.deepEqual([engine.getState().isLoading, engine.getState().groups], [false, []], "a hanging one ends too");
  assert.equal(page.searches.length, 1);
}));

test("searchNow skips the wait and does not ask twice", onPage(async (page) => {
  const engine = engineWith();
  engine.setQuery("kubek");
  engine.searchNow();
  await flush();
  assert.equal(page.searches.length, 1);
  engine.searchNow();
  await page.wait(1000);
  await page.searches[0].respond(EXAMPLE_ANSWER);
  engine.searchNow();
  await page.wait(1000);
  assert.equal(page.searches.length, 1);
}));

test("links: the shop's own page, else the answer's origin, else none", onPage(async (page) => {
  const engine = await searched(page);
  const { products: [product], categories: [category], pages } = engine.getState().answer!;
  assert.equal(engine.resolveHref(product), "https://kubkarnia.bitsnap.site/p/kubek-gliniany");
  assert.equal(engine.resolveHref(category), "https://kubkarnia.bitsnap.site/?category=kubki");
  assert.equal(engine.resolveHref(pages[1]), "https://firma.example/regulamin");
  assert.equal(engine.resolveHref({ ...category, url: null }), null);
  assert.equal(engine.resolveHref({ ...product, url: "javascript:alert(1)" }), null);
  assert.equal(engine.resolveHref("/panel/Rz8K/zwroty"), "https://kubkarnia.bitsnap.site/panel/Rz8K/zwroty");
  assert.equal(engine.resolveHref(null), null);
  assert.equal(engine.resolveHref({ title: "A", href: "/blog/a" }), "/blog/a");

  engine.setOptions({ projectID: "p", productHref: (p) => `/sklep/${p.slug}`, categoryHref: (c) => `/kategoria/${c.slug}` });
  assert.equal(engine.resolveHref(product), "/sklep/kubek-gliniany");
  assert.equal(engine.resolveHref({ ...category, url: null }), "/kategoria/kubki");
  engine.setOptions({ projectID: "p", productHref: () => undefined, categoryHref: () => undefined });
  assert.equal(engine.resolveHref(product), "https://kubkarnia.bitsnap.site/p/kubek-gliniany");
  assert.equal(engine.resolveHref(category), "https://kubkarnia.bitsnap.site/?category=kubki");
  engine.setOptions({ projectID: "p", productHref: () => null, categoryHref: () => "javascript:alert(1)" });
  assert.equal(engine.resolveHref(product), null, "null: no link");
  assert.equal(engine.resolveHref(category), null);
}));

test("a click counts the query of the answer and the place in its own list", onPage(async (page) => {
  const engine = await searched(page);
  const { products, categories, pages } = engine.getState().answer!;
  engine.setQuery("kubek gliniany");
  engine.trackClick(products[1]);
  engine.trackClick(categories[0]);
  engine.trackClick(pages[1]);
  engine.trackClick({ title: "Blog", href: "/b" });
  assert.deepEqual(page.clicks.map(({ init }) => JSON.parse(init.body as string)), [
    { q: "kubek", position: 1, result_kind: "product" },
    { q: "kubek", position: 0, result_kind: "category" },
    { q: "kubek", position: 1, result_kind: "legal" },
  ]);
}));

test("results that were left out keep their place in the count", onPage(async (page) => {
  const engine = engineWith();
  engine.setQuery("zwrot");
  await page.wait(200);
  const [faq] = EXAMPLE_ANSWER.pages;
  await page.searches[0].respond({ ...EXAMPLE_ANSWER, pages: [{ ...faq, kind: "video" }, faq], products: [null, EXAMPLE_ANSWER.products[0]] });
  const { pages, products } = engine.getState().answer!;
  engine.trackClick(pages[0]);
  engine.trackClick(products[0]);
  assert.deepEqual(page.clicks.map(({ init }) => JSON.parse(init.body as string).position), [1, 1]);
}));

test("the router gets plain clicks of the same origin only", onPage(async (page) => {
  const engine = await searched(page, { navigate: page.navigate });
  const [product] = engine.getState().answer!.products;
  assert.equal(clickLink(page, engine, "/p/a?x=1#y", product), true);
  assert.deepEqual(page.navigated, ["/p/a?x=1#y"]);
  for (const init of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }]) {
    assert.equal(clickLink(page, engine, "/p/a", product, init), false);
  }
  assert.equal(clickLink(page, engine, "https://other.example/p/a", product), false);
  assert.equal(page.navigated.length, 1);
  assert.equal(page.clicks.length, 6, "every one is counted");
}));

test("middle click counts, the right button and a double click do not", onPage(async (page) => {
  const engine = await searched(page, { navigate: page.navigate });
  const [product] = engine.getState().answer!.products;
  clickLink(page, engine, "/p/a", product, { button: 1 }, "auxclick");
  assert.equal(page.clicks.length, 1);
  clickLink(page, engine, "/p/a", product, { button: 2 }, "auxclick");
  clickLink(page, engine, "/p/a", product, { detail: 2 });
  assert.equal(page.clicks.length, 1);
  assert.deepEqual(page.navigated, []);
}));

test("without a router the browser follows the link", onPage(async (page) => {
  const engine = await searched(page);
  assert.equal(clickLink(page, engine, "/p/a", engine.getState().answer!.products[0]), false);
  assert.equal(page.clicks.length, 1);
}));

test("stop ends the timers and requests and keeps the text", onPage(async ({ searches, wait }) => {
  const engine = engineWith();
  engine.setQuery("kubek");
  engine.stop();
  await wait(1000);
  assert.equal(searches.length, 0);
  engine.searchNow();
  engine.stop();
  assert.equal(searches[0].aborted(), true);
  assert.deepEqual([engine.getState().query, engine.getState().isLoading], ["kubek", false]);
}));
