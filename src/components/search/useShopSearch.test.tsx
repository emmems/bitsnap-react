import assert from "node:assert/strict";
import { before, test } from "node:test";
import React, { act } from "react";
import { EXAMPLE_ANSWER } from "./testing";
import { loadReactDom, onPage, type TestPage } from "./testing-dom";
import { useShopSearch, type UseShopSearchOptions, type UseShopSearchResult } from "./useShopSearch";

let createRoot: Awaited<ReturnType<typeof loadReactDom>>["createRoot"];
before(async () => {
  ({ createRoot } = await loadReactDom());
});

async function mount(page: TestPage, options: () => Partial<UseShopSearchOptions> = () => ({})) {
  const container = page.document.getElementById("root")!;
  const root = createRoot(container);
  const seen: { search: UseShopSearchResult; renders: number } = { search: null!, renders: 0 };
  function Own() {
    const search = useShopSearch({ projectID: "p", ...options() });
    seen.search = search;
    seen.renders++;
    return (
      <>
        <input {...search.inputProps} />
        {search.products.map((product) => (
          <a key={product.id} {...search.getLinkProps(product)}>{product.title}</a>
        ))}
      </>
    );
  }
  await act(async () => root.render(<Own />));
  return {
    seen,
    container,
    render: () => act(async () => root.render(<Own />)),
    wait: (ms: number) => act(() => page.wait(ms)),
    unmount: () => act(async () => root.unmount()),
  };
}

test("the hook starts idle with empty lists and asks nothing", onPage(async (page) => {
  const { seen, wait, unmount } = await mount(page);
  await wait(1000);
  const { status, products, answerCards, totalCount, relaxedQuery, groups } = seen.search;
  assert.deepEqual({ status, products, answerCards, totalCount, relaxedQuery, groups }, {
    status: "idle", products: [], answerCards: [], totalCount: 0, relaxedQuery: false, groups: [],
  });
  assert.equal(page.searches.length, 0);
  await unmount();
}));

test("a results page: defaultQuery searches at once, offset and limit page through", onPage(async (page) => {
  let offset = 0;
  const { seen, render, unmount } = await mount(page, () => ({ defaultQuery: "kubek", limit: 24, offset }));
  assert.equal(page.searches.length, 1);
  assert.equal(page.searches[0].url.searchParams.get("limit"), "24");
  await act(() => page.searches[0].respond(EXAMPLE_ANSWER));
  assert.equal(seen.search.status, "ready");
  assert.equal(seen.search.totalCount, 5);
  assert.equal(seen.search.answerCards[0].type, "returns");
  offset = 24;
  await render();
  assert.equal(page.searches[1].url.searchParams.get("offset"), "24");
  assert.equal(seen.search.query, "kubek");
  await unmount();
}));

test("inputProps and getLinkProps wire an own markup", onPage(async (page) => {
  const { seen, container, wait, unmount } = await mount(page, () => ({
    navigate: page.navigate,
    productHref: (product) => `/sklep/product/${product.slug}`,
    // Inline on purpose: it must not loop.
    groups: [{ id: "blog", title: "Blog", items: [{ title: "Kubek", href: "/blog" }] }],
  }));
  const input = container.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(page.window.HTMLInputElement.prototype, "value")!.set!.call(input, "kubek");
    input.dispatchEvent(new page.window.InputEvent("input", { bubbles: true }));
  });
  assert.equal(input.value, "kubek");
  await wait(200);
  await act(() => page.searches[0].respond(EXAMPLE_ANSWER));
  const link = container.querySelector("a")!;
  assert.equal(link.getAttribute("href"), "/sklep/product/kubek-gliniany");
  await act(async () => link.dispatchEvent(new page.window.MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })));
  assert.deepEqual(page.navigated, ["/sklep/product/kubek-gliniany"]);
  assert.equal(page.clicks.length, 1);
  assert.equal(seen.search.groups[0].items[0].href, "/blog");
  assert.equal(seen.search.getLinkProps({ ...seen.search.categories[0], url: null }).href, undefined);
  assert.equal(page.searches.length, 1);
  assert.ok(seen.renders < 12, `${seen.renders} renders`);
  await unmount();
}));

test("a link function can take the link away", onPage(async (page) => {
  const { seen, container, unmount } = await mount(page, () => ({ defaultQuery: "kubek", productHref: ({ id }) => (id === "prodv2_Rz8K" ? null : undefined) }));
  await act(() => page.searches[0].respond(EXAMPLE_ANSWER));
  const [first, second] = container.querySelectorAll("a");
  assert.equal(first.hasAttribute("href"), false);
  assert.match(second.getAttribute("href")!, /^https:\/\/kubkarnia\.bitsnap\.site\//);
  assert.equal(seen.search.resolveHref(seen.search.products[0]), null);
  await unmount();
}));

test("unmounting aborts", onPage(async (page) => {
  const { unmount } = await mount(page, () => ({ defaultQuery: "kubek" }));
  await unmount();
  assert.equal(page.searches[0].aborted(), true);
}));
