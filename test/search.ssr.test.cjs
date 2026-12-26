const assert = require("node:assert/strict");
const { test } = require("node:test");
const { JSDOM } = require("jsdom");
const React = require("react");
const { renderToString } = require("react-dom/server");

const groups = [{ id: "blog", title: "Blog", items: [{ title: "Kubek", href: "/blog/kubek" }] }];
const PROPS = [
  { projectID: "p" },
  { projectID: "p", defaultQuery: "kubek", groups, resultsHref: "/szukaj", locale: "en" },
  { projectID: "p", mode: "trigger", appearance: { theme: "auto", tokens: { accent: "var(--brand)" } } },
  { projectID: "p", mode: "overlay", open: false },
];

function withoutFetch(run) {
  const original = globalThis.fetch;
  globalThis.fetch = () => {
    throw new Error("the server render must not fetch");
  };
  try {
    return run();
  } finally {
    globalThis.fetch = original;
  }
}

// Real server conditions: Node without a `window`.
for (const [format, load] of [
  ["CommonJS", async () => require("../dist/search.js")],
  ["ESM", () => import("../dist/search.mjs")],
]) {
  test(`the search renders its box on the server and asks nothing (${format})`, async () => {
    assert.equal(typeof window, "undefined");
    const { ShopSearch, useShopSearch } = await load();
    const [box, filled, trigger] = PROPS.map((props) =>
      withoutFetch(() => renderToString(React.createElement(ShopSearch, props))),
    );
    assert.match(box, /role="combobox"/);
    assert.match(box, /placeholder="Szukaj w sklepie"/);
    assert.match(box, /<style>[^<]*\[data-bitsnap-search\]\{/);
    assert.match(filled, /value="kubek"/);
    assert.match(filled, /placeholder="Search the shop"/);
    assert.match(trigger, /aria-haspopup="dialog"/);
    assert.match(trigger, /data-bitsnap-search-theme="auto"/);
    // No quote or bracket that one renderer escapes and another does not.
    assert.doesNotMatch(box.match(/<style>([^<]*)/)[1], /&(quot|gt|amp|#)/);

    let search;
    const Own = () => ((search = useShopSearch({ projectID: "p", defaultQuery: "kubek" })), null);
    withoutFetch(() => renderToString(React.createElement(Own)));
    assert.deepEqual([search.status, search.query, search.products], ["idle", "kubek", []]);
  });
}

test("the server HTML hydrates without a warning", async () => {
  const { ShopSearch } = require("../dist/search.js");
  const html = PROPS.map((props) => renderToString(React.createElement(ShopSearch, props)));
  const problems = [];
  const { error, warn } = console;
  const { window } = new JSDOM(html.map((part) => `<div>${part}</div>`).join(""), { url: "https://shop.example" });
  Object.assign(globalThis, { window, document: window.document, location: window.location, IS_REACT_ACT_ENVIRONMENT: true });
  const NodeAbortController = globalThis.AbortController;
  const { fetch } = globalThis;
  // jsdom's `addEventListener` accepts only its own signals.
  globalThis.AbortController = window.AbortController;
  globalThis.fetch = () => new Promise(() => {});
  console.error = console.warn = (...args) => problems.push(args.map(String).join(" "));
  try {
    const { hydrateRoot } = require("react-dom/client");
    const roots = [];
    await React.act(async () => {
      PROPS.forEach((props, index) =>
        roots.push(
          hydrateRoot(window.document.body.children[index], React.createElement(ShopSearch, props), {
            onRecoverableError: (problem) => problems.push(String(problem)),
          }),
        ),
      );
    });
    await React.act(async () => roots.forEach((root) => root.unmount()));
  } finally {
    Object.assign(console, { error, warn });
    Object.assign(globalThis, { AbortController: NodeAbortController, fetch });
    for (const name of ["window", "document", "location"]) delete globalThis[name];
    window.close();
  }
  assert.deepEqual(problems, []);
});
