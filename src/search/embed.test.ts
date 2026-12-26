import assert from "node:assert/strict";
import { test } from "node:test";
import { EXAMPLE_ANSWER } from "../components/search/testing";
import { flush, onPage, type TestPage } from "../components/search/testing-dom";
import { init, readSearchOptions } from "./embed";

function scriptTag(page: TestPage, data: Record<string, string>, parent: Element = page.document.head) {
  const script = page.document.createElement("script");
  // Not a script to run.
  script.type = "text/plain";
  Object.assign(script.dataset, data);
  parent.append(script);
  return script;
}
const hosts = (page: TestPage) => [...page.document.querySelectorAll("bitsnap-search")];
const slot = (page: TestPage, name: string, host = hosts(page)[0]) =>
  host.shadowRoot!.querySelector<HTMLElement>(`[data-bitsnap-search-slot=${name}]`);

async function type(page: TestPage, value: string) {
  const input = slot(page, "input") as HTMLInputElement;
  input.focus();
  input.value = value;
  input.dispatchEvent(new page.window.InputEvent("input", { bubbles: true, composed: true }));
  await page.wait(200);
}

test("mounts in the target, in a shadow root, and searches", onPage(async (page) => {
  init(scriptTag(page, { project: "p", target: "#root", productHref: "/sklep/{slug}?id={id}", resultsHref: "/szukaj" }));
  const [host] = hosts(page);
  assert.equal(host.parentElement?.id, "root");
  assert.ok(host.shadowRoot!.querySelector("style")!.textContent!.includes("[data-bitsnap-search]"));
  assert.equal(page.document.querySelectorAll("body style, head style").length, 0, "no styles in the page");
  await type(page, "kubek");
  assert.equal(page.searches[0].query, "kubek");
  assert.match(page.searches[0].url.pathname, /\/integrations\/p\//);
  await page.searches[0].respond(EXAMPLE_ANSWER);
  const options = [...host.shadowRoot!.querySelectorAll("[role=option]")];
  assert.equal(options.length, 6);
  assert.equal(options[0].getAttribute("href"), "/sklep/kubek-gliniany?id=prodv2_Rz8K");
  assert.equal(options[5].getAttribute("href"), "/szukaj?q=kubek");
  assert.equal((slot(page, "input") as HTMLInputElement).value, "kubek");
}));

test("the keyboard works inside the shadow root", onPage(async (page) => {
  init(scriptTag(page, { project: "p", target: "#root", productHref: "/sklep/{slug}" }));
  window.BitsnapSearch!.update({ navigate: page.navigate });
  await type(page, "kubek");
  await page.searches[0].respond(EXAMPLE_ANSWER);
  const input = slot(page, "input")!;
  const key = (name: string) => input.dispatchEvent(new page.window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, composed: true }));
  key("ArrowDown");
  const active = input.getAttribute("aria-activedescendant")!;
  assert.match(hosts(page)[0].shadowRoot!.getElementById(active)!.textContent!, /Kubek gliniany/);
  key("Enter");
  await page.wait(1);
  assert.deepEqual(page.navigated, ["/sklep/kubek-gliniany"]);
  assert.ok(!slot(page, "panel"));
}));

test("texts and attributes of the seller stay text", onPage(async (page) => {
  init(scriptTag(page, {
    project: "p",
    target: "#root",
    placeholder: '"><img src=x onerror=alert(1)>',
    accent: "red;} * {display:none",
    productHref: "javascript:alert('{slug}')",
    resultsHref: "javascript:alert(1)//",
    host: "https://api.example",
  }));
  const shadow = hosts(page)[0].shadowRoot!;
  assert.ok(!shadow.querySelector("img"));
  assert.equal((slot(page, "input") as HTMLInputElement).placeholder, '"><img src=x onerror=alert(1)>');
  assert.equal(slot(page, "root")!.style.display, "");
  await type(page, "kubek");
  const evil = "<script>alert(1)</script>";
  await page.searches[0].respond({ ...EXAMPLE_ANSWER, products: [{ ...EXAMPLE_ANSWER.products[0], title: evil }] });
  assert.equal(slot(page, "itemTitle")!.textContent, evil);
  assert.ok(!shadow.querySelector("script"));
  for (const link of shadow.querySelectorAll("a")) assert.match(link.getAttribute("href")!, /^(https?:|mailto:|tel:)/);
}));

test("attributes that make no sense count as absent", onPage((page) => {
  const read = (data: Record<string, string>) => readSearchOptions(scriptTag(page, { project: "p", ...data }));
  const odd = read({ mode: "popup", kinds: "product, nope,faq", sort: "random", limit: "-3", theme: "pink", locale: "" });
  assert.equal(odd.mode, "inline");
  assert.deepEqual(odd.kinds, ["product", "faq"]);
  assert.equal(odd.sort, undefined);
  assert.equal(odd.limit, undefined);
  assert.equal(odd.appearance?.theme, "light");
  assert.equal(odd.locale, "pl", "the language of the page");
  const good = read({ mode: "overlay", category: "a, b", sort: "bestselling", limit: "99", inStockOnly: "true", answerCards: "false", theme: "auto", locale: "en" });
  assert.deepEqual(
    [good.mode, good.category, good.sort, good.limit, good.inStockOnly, good.answerCards, good.appearance?.theme, good.locale],
    ["overlay", ["a", "b"], "bestselling", 48, true, false, "auto", "en"],
  );
}));

test("a second copy of the script adds nothing twice", onPage((page) => {
  const script = scriptTag(page, { project: "p", target: "#root" });
  init(script);
  const api = window.BitsnapSearch;
  init(script);
  init(scriptTag(page, { project: "p", target: "#root" }));
  init(scriptTag(page, { project: "p" }));
  assert.equal(window.BitsnapSearch, api);
  assert.equal(hosts(page).length, 1);
}));

test("no project, a missing target and a wrong selector break nothing", onPage((page) => {
  const { warn } = console;
  const warnings: string[] = [];
  console.warn = (text: string) => void warnings.push(text);
  try {
    init(null);
    init(scriptTag(page, {}));
    assert.equal(window.BitsnapSearch, undefined);
    init(scriptTag(page, { project: "p", target: "#nope" }));
    init(scriptTag(page, { project: "p", target: "::::" }));
  } finally {
    console.warn = warn;
  }
  assert.equal(hosts(page).length, 0);
  assert.equal(warnings.length, 2);
  window.BitsnapSearch!.open();
}));

test("without a target: where the tag stands, or a button in the corner from <head>", async () => {
  await onPage((page) => {
    const script = scriptTag(page, { project: "p" }, page.document.getElementById("root")!);
    init(script);
    assert.ok(script.nextElementSibling?.firstElementChild === hosts(page)[0]);
    assert.ok(slot(page, "field"));
  })();
  await onPage(async (page) => {
    init(scriptTag(page, { project: "p", position: "bottom-right" }));
    const place = hosts(page)[0].parentElement!;
    assert.equal(place.style.position, "fixed");
    assert.equal(place.style.right, "16px");
    slot(page, "trigger")!.click();
    assert.ok(slot(page, "dialog")!.hasAttribute("open"));
    assert.ok(hosts(page)[0].shadowRoot!.activeElement === slot(page, "input"));
    window.BitsnapSearch!.close();
    assert.equal(slot(page, "dialog")!.hasAttribute("open"), false);
  })();
});

test("calls made before the script loads run once it is there", onPage(async (page) => {
  let ready = "";
  window.BitsnapSearchQueue = [
    ["update", { groups: [{ id: "blog", title: "Blog", items: [{ title: "Kubek", href: "/blog" }] }], texts: { products: "Towary" } }],
    () => { throw new Error("a bad entry"); },
    (search) => void (ready = search.version),
  ];
  init(scriptTag(page, { project: "p", target: "#root", placeholder: "Czego szukasz?" }));
  assert.ok(ready);
  await type(page, "kubek");
  await page.searches[0].respond(EXAMPLE_ANSWER);
  const titles = [...hosts(page)[0].shadowRoot!.querySelectorAll("[data-bitsnap-search-slot=groupTitle]")].map((title) => title.textContent);
  assert.deepEqual(titles, ["Towary", "Kategorie", "Blog", "Strony i informacje"]);
  assert.equal((slot(page, "input") as HTMLInputElement).placeholder, "Czego szukasz?", "an update adds to the texts");
  window.BitsnapSearchQueue.push(["update", { mode: "trigger" }], ["open"]);
  assert.ok(slot(page, "dialog")!.hasAttribute("open"), "a new mode listens too");
}));

test("mount gives an own instance, the same for the same element, and destroy removes it", onPage(async (page) => {
  init(scriptTag(page, { project: "p", target: "#root" }));
  const box = page.document.createElement("div");
  page.document.body.append(box);
  const api = window.BitsnapSearch!;
  const search = api.mount(box, { projectID: "other", mode: "trigger" })!;
  assert.equal(api.mount(box, { projectID: "other" }), search);
  assert.equal(api.mount("#nope", { projectID: "p" }), null);
  search.open();
  assert.equal(page.document.documentElement.style.overflow, "hidden");
  search.destroy();
  assert.equal(page.document.documentElement.style.overflow, "");
  assert.equal(box.childElementCount, 0);
  assert.notEqual(api.mount(box, { projectID: "other" }), search);
  await flush();
}));

test("the style takes the nonce of the script", onPage((page) => {
  const script = scriptTag(page, { project: "p", target: "#root" });
  script.nonce = "abc";
  init(script);
  assert.equal(hosts(page)[0].shadowRoot!.querySelector("style")!.nonce, "abc");
}));

test("waits for the page when the tag runs before it is ready", onPage((page) => {
  Object.defineProperty(page.document, "readyState", { value: "loading", configurable: true });
  init(scriptTag(page, { project: "p", target: "#root" }));
  assert.equal(hosts(page).length, 0);
  page.document.dispatchEvent(new page.window.Event("DOMContentLoaded"));
  assert.equal(hosts(page).length, 1);
}));
