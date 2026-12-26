import assert from "node:assert/strict";
import { before, test } from "node:test";
import React, { act, StrictMode } from "react";
import { ShopSearch, type ShopSearchProps } from "./ShopSearch";
import type { SearchGroup } from "./groups";
import { EMPTY_ANSWER, EXAMPLE_ANSWER, EXAMPLE_CARDS } from "./testing";
import { loadReactDom, onPage, type TestPage } from "./testing-dom";

let createRoot: Awaited<ReturnType<typeof loadReactDom>>["createRoot"];
before(async () => {
  ({ createRoot } = await loadReactDom());
});

/** Renders the search and drives it the way a buyer does. */
async function mount(page: TestPage, initial: Partial<ShopSearchProps> = {}) {
  const { document, window } = page;
  const container = document.getElementById("root")!;
  const root = createRoot(container);
  let props = initial;
  const render = (change: Partial<ShopSearchProps> = {}) => {
    props = { ...props, ...change };
    return act(async () => root.render(<StrictMode><ShopSearch projectID="p" {...props} /></StrictMode>));
  };
  await render();
  const slot = (name: string) => container.querySelector<HTMLElement>(`[data-bitsnap-search-slot=${name}]`);
  const slots = (name: string) => [...container.querySelectorAll<HTMLElement>(`[data-bitsnap-search-slot=${name}]`)];
  const input = () => slot("input") as HTMLInputElement;
  const ui = {
    container, render, slot, slots, input,
    texts: (name: string) => slots(name).map((element) => element.textContent),
    options: () => [...container.querySelectorAll<HTMLElement>("[role=option]")],
    active: () => document.getElementById(input().getAttribute("aria-activedescendant") ?? "")?.textContent ?? null,
    focus: (element: HTMLElement) => act(async () => element.focus()),
    wait: (ms: number) => act(() => page.wait(ms)),
    async key(key: string, init: KeyboardEventInit = {}, target: HTMLElement = document.activeElement as HTMLElement) {
      const event = new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, composed: true, ...init });
      await act(async () => target.dispatchEvent(event));
      return event.defaultPrevented;
    },
    async click(element: HTMLElement, init: MouseEventInit = {}, type = "click") {
      // jsdom cannot navigate; the window listener runs after React's.
      const stop = (event: Event) => event.preventDefault();
      window.addEventListener(type, stop, { once: true });
      await act(async () => element.dispatchEvent(new window.MouseEvent(type, { bubbles: true, cancelable: true, detail: 1, ...init })));
      window.removeEventListener(type, stop);
      await ui.wait(1);
    },
    async type(value: string, init: InputEventInit = {}) {
      if (document.activeElement !== input()) await ui.focus(input());
      await act(async () => {
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input(), value);
        input().dispatchEvent(new window.InputEvent("input", { bubbles: true, ...init }));
      });
    },
    /** Types, waits and answers. */
    async search(query: string, body: unknown = EXAMPLE_ANSWER, status = 200) {
      await ui.type(query);
      await ui.wait(200);
      await act(() => page.searches.at(-1)!.respond(body, status));
    },
    unmount: () => act(async () => root.unmount()),
  };
  return ui;
}

const withUI = (run: (ui: Awaited<ReturnType<typeof mount>>, page: TestPage) => Promise<void>, props?: Partial<ShopSearchProps>) =>
  onPage(async (page) => {
    const problems: unknown[][] = [];
    const { error, warn } = console;
    console.error = console.warn = (...args) => void problems.push(args);
    try {
      const ui = await mount(page, props);
      await run(ui, page);
      await ui.unmount();
    } finally {
      Object.assign(console, { error, warn });
    }
    assert.deepEqual(problems, []);
  });

const product = (change: Record<string, unknown>) => ({ ...EXAMPLE_ANSWER.products[0], ...change });
const pln = (amountMinor: number, change = {}) => ({ amountMinor, currency: "PLN", from: false, compareAtMinor: null, ...change });
/** Intl writes a no-break space before the currency. */
const plain = (text: string | null | undefined) => text?.replace(/\s/g, " ");

test("a combobox with a grouped listbox", withUI(async (ui) => {
  const input = ui.input();
  assert.equal(input.getAttribute("role"), "combobox");
  assert.equal(input.getAttribute("aria-label"), "Szukaj w sklepie");
  assert.equal(input.getAttribute("aria-expanded"), "false");
  assert.equal(input.hasAttribute("aria-controls"), false);
  assert.ok(!ui.slot("panel"));
  await ui.search("zwroty kubek");
  assert.equal(input.getAttribute("aria-expanded"), "true");
  const list = ui.container.querySelector("[role=listbox]")!;
  assert.equal(input.getAttribute("aria-controls"), list.id);
  assert.ok(list.getAttribute("aria-label"));
  const groups = [...list.querySelectorAll("[role=group]")];
  assert.deepEqual(
    groups.map((group) => ui.container.querySelector(`[id="${group.getAttribute("aria-labelledby")}"]`)?.textContent),
    ["Produkty", "Kategorie", "Strony i informacje"],
  );
  assert.equal(ui.options().length, 5);
  assert.equal(new Set(ui.options().map(({ id }) => id)).size, 5);
  for (const option of ui.options()) {
    assert.equal(option.tabIndex, -1);
    assert.ok(!option.querySelector("a,button,input"), "nothing interactive inside an option");
  }
  assert.ok(!list.querySelector("[data-bitsnap-search-slot=card]"), "cards stand outside the listbox");
}));

test("arrows walk the rows and the box, and wrap", withUI(async (ui) => {
  await ui.search("kubek");
  assert.equal(ui.active(), null);
  assert.equal(await ui.key("ArrowDown"), true);
  assert.match(ui.active()!, /Kubek gliniany/);
  assert.equal(ui.options()[0].getAttribute("aria-selected"), "true");
  await ui.key("ArrowDown");
  assert.match(ui.active()!, /Kubek na zamówienie/);
  await ui.key("ArrowUp");
  await ui.key("ArrowUp");
  assert.equal(ui.active(), null);
  await ui.key("ArrowUp");
  assert.match(ui.active()!, /Regulamin/);
  await ui.key("ArrowDown");
  assert.equal(ui.active(), null);
  await ui.key("ArrowDown");
  await ui.key("Home");
  assert.equal(ui.active(), null, "Home moves the caret and drops the choice");
  assert.ok(document.activeElement === ui.input(), "the focus never leaves the box");
}));

test("Enter opens the chosen row, through the router when it can", onPage(async (page) => {
  const ui = await mount(page, { navigate: page.navigate, productHref: (p) => `/sklep/${p.slug}` });
  await ui.search("kubek");
  await ui.key("ArrowDown");
  await ui.key("Enter");
  await ui.wait(1);
  assert.deepEqual(page.navigated, ["/sklep/kubek-gliniany"]);
  assert.deepEqual(JSON.parse(page.clicks[0].init.body as string), { q: "kubek", position: 0, result_kind: "product" });
  assert.equal(page.clicks.length, 1);
  assert.ok(!ui.slot("panel"), "the dropdown closes");
  await ui.unmount();
}));

test("Enter without a chosen row opens all results", onPage(async (page) => {
  const ui = await mount(page, { navigate: page.navigate, resultsHref: "/szukaj?sort=new#top" });
  await ui.type("kubek ł");
  await ui.key("Enter");
  assert.deepEqual(page.navigated, ["/szukaj?sort=new&q=kubek+%C5%82#top"]);
  await ui.render({ resultsHref: (query) => `/s/${query}` });
  await ui.type("miska");
  await ui.key("Enter");
  assert.equal(page.navigated[1], "/s/miska");
  assert.equal(page.clicks.length, 0);
  await ui.unmount();
}));

test("Enter without a results page searches at once, a held key only once", withUI(async (ui, page) => {
  await ui.type("kubek");
  await ui.key("Enter");
  assert.equal(page.searches.length, 1);
  await ui.key("Enter", { repeat: true });
  await ui.wait(500);
  assert.equal(page.searches.length, 1);
}));

test("Enter that picks a word in an IME does nothing", onPage(async (page) => {
  const ui = await mount(page, { navigate: page.navigate, resultsHref: "/szukaj" });
  await ui.type("くび", { isComposing: true });
  await ui.wait(1000);
  assert.equal(page.searches.length, 0);
  assert.equal(await ui.key("Enter", { isComposing: true }), false);
  assert.deepEqual(page.navigated, []);
  await act(async () => ui.input().dispatchEvent(new page.window.CompositionEvent("compositionend", { bubbles: true })));
  await ui.wait(200);
  assert.equal(page.searches.length, 1);
  await ui.unmount();
}));

test("all results are the last option", withUI(async (ui) => {
  await ui.search("kubek");
  await ui.key("ArrowUp");
  assert.equal(ui.active(), "Zobacz wszystkie wyniki");
  assert.equal(ui.slot("allResults")!.getAttribute("href"), "/szukaj?q=kubek");
}, { resultsHref: "/szukaj" }));

test("Escape closes, then clears", withUI(async (ui) => {
  await ui.search("kubek");
  assert.equal(await ui.key("Escape"), true);
  assert.ok(!ui.slot("panel"));
  assert.equal(ui.input().value, "kubek");
  await ui.key("ArrowDown");
  assert.ok(ui.slot("panel"), "an arrow opens it again");
  await ui.key("Escape");
  await ui.key("Escape");
  assert.equal(ui.input().value, "");
  assert.equal(await ui.key("Escape"), false, "nothing left to do: the page may use it");
}));

test("leaving the search closes the dropdown, moving inside it does not", withUI(async (ui, page) => {
  await ui.search("kubek");
  await ui.focus(ui.slot("cardLink")!);
  assert.ok(ui.slot("panel"));
  const outside = page.document.createElement("button");
  page.document.body.append(outside);
  await ui.focus(outside);
  assert.ok(!ui.slot("panel"));
  await ui.click(ui.input());
  assert.ok(ui.slot("panel"));
  await act(async () => outside.dispatchEvent(new page.window.MouseEvent("pointerdown", { bubbles: true, composed: true })));
  assert.ok(!ui.slot("panel"));
}));

test("a focus alone does not open the dropdown: a press, typing or an arrow does", withUI(async (ui, page) => {
  await ui.search("kubek");
  await ui.key("Escape");
  await act(async () => ui.input().blur());
  await ui.focus(ui.input());
  assert.ok(!ui.slot("panel"), "back to the browser tab");
  await ui.key("ArrowUp");
  assert.ok(ui.slot("panel"));
  await ui.key("Escape");
  await ui.click(ui.input());
  assert.ok(ui.slot("panel"));
  await ui.key("Escape");
  await ui.type("kubek g");
  assert.ok(ui.slot("panel"));
  assert.equal(page.searches.length, 1);
}));

test("a press on the icon or the padding goes to the box", withUI(async (ui, page) => {
  await ui.search("kubek");
  await ui.key("Escape");
  for (const place of [ui.slot("field")!, ui.container.querySelector<HTMLElement>("[data-bitsnap-search-icon]")!]) {
    await act(async () => ui.input().blur());
    await ui.click(place);
    assert.ok(page.document.activeElement === ui.input());
    assert.ok(ui.slot("panel"));
    await ui.key("Escape");
    const press = new page.window.MouseEvent("mousedown", { bubbles: true, cancelable: true });
    place.dispatchEvent(press);
    assert.ok(press.defaultPrevented, "it does not take the focus away");
  }
  const press = new page.window.MouseEvent("mousedown", { bubbles: true, cancelable: true });
  ui.input().dispatchEvent(press);
  assert.ok(!press.defaultPrevented, "text can be selected");
}));

test("after a 429 it asks again only while it is open", withUI(async (ui, page) => {
  await ui.search("kubek", { error: "rate_limited" }, 429);
  await ui.key("Escape");
  await ui.wait(120_000);
  assert.equal(page.searches.length, 1);
  await ui.click(ui.input());
  assert.equal(page.searches.length, 2);
  await act(() => page.searches[1].respond({ error: "rate_limited" }, 429));
  await ui.click(ui.input());
  assert.equal(page.searches.length, 2, "a press does not end the pause");
  await ui.wait(13_000);
  assert.equal(page.searches.length, 3);
}));

test("clicks: counted once with their place, not on cards and own groups", onPage(async (page) => {
  const groups: SearchGroup[] = [{ id: "blog", title: "Blog", items: [{ title: "Kubek i blog", href: "/blog/a" }] }];
  const ui = await mount(page, { navigate: page.navigate, groups });
  await ui.search("kubek");
  const row = (name: RegExp) => ui.options().find((option) => name.test(option.textContent!))!;
  await ui.click(row(/zamówienie/), { ctrlKey: true });
  assert.ok(ui.slot("panel"), "a new tab leaves the dropdown open");
  await ui.click(row(/zamówienie/), { button: 1 }, "auxclick");
  await ui.click(ui.slot("cardLink")!);
  assert.equal(page.clicks.length, 2);
  assert.deepEqual(JSON.parse(page.clicks[1].init.body as string), { q: "kubek", position: 1, result_kind: "product" });
  await ui.click(row(/blog/));
  assert.deepEqual(page.navigated, ["/blog/a"]);
  assert.equal(page.clicks.length, 2);
  assert.ok(!ui.slot("panel"));
  await ui.unmount();
}));

test("a result without an address is shown without a link", withUI(async (ui) => {
  await ui.search("kubek", { ...EXAMPLE_ANSWER, categories: [{ ...EXAMPLE_ANSWER.categories[0], url: null }] });
  const row = ui.options()[2];
  assert.equal(row.tagName, "DIV");
  assert.equal(row.getAttribute("aria-disabled"), "true");
  assert.match(row.textContent!, /Kubki/);
}));

test("prices: none, from, promotion with its Omnibus line, a quote", withUI(async (ui) => {
  await ui.search("kubek", {
    ...EMPTY_ANSWER,
    products: [
      product({ id: "1", price: null }),
      product({ id: "2" }),
      product({ id: "3", price: pln(4900, { compareAtMinor: 4900 }) }),
      product({ id: "4", price: null, quoteOnly: true }),
      product({ id: "5", price: pln(5500, { from: true, compareAtMinor: 9900 }), quoteOnly: true }),
      product({ id: "6", price: pln(0) }),
      product({ id: "7", price: pln(1000), inStock: false, isRecurring: true }),
      product({ id: "8", price: { ...pln(1500), currency: "JPY" } }),
      product({ id: "9", price: { ...pln(1500), currency: "KWD" } }),
    ],
  });
  const row = (index: number) => {
    const at = (name: string) => plain(ui.options()[index].querySelector(`[data-bitsnap-search-slot=${name}]`)?.textContent);
    return [at("itemPrice"), at("itemMeta")];
  };
  assert.deepEqual(row(0), [undefined, undefined]);
  assert.deepEqual(row(1), ["od 49,00 zł", "Najniższa cena z 30 dni przed obniżką: 59,00 zł"]);
  assert.equal(ui.options()[1].querySelector("s")?.textContent?.replace(/\s/g, " "), "59,00 zł");
  assert.deepEqual(row(2), ["49,00 zł", undefined]);
  assert.deepEqual(row(3), ["Wyceń", undefined]);
  assert.deepEqual(row(4), ["od 55,00 zł", "Wyceń"]);
  assert.deepEqual(row(5), ["0,00 zł", undefined]);
  assert.deepEqual(row(6), ["10,00 zł", "Niedostępny · Subskrypcja"]);
  assert.match(row(7)[0]!, /^1500 JPY$|^1500 ¥$/);
  assert.match(row(8)[0]!, /^1,500 KWD$/);
}));

test("answer cards: what they say and where they link", withUI(async (ui) => {
  await ui.search("pomoc", { ...EMPTY_ANSWER, answerCards: [EXAMPLE_ANSWER.answerCards[0], EXAMPLE_CARDS.delivery, EXAMPLE_CARDS.legal, EXAMPLE_CARDS.contact] });
  const [returns, delivery, legal, contact] = ui.slots("card");
  const hrefs = (card: HTMLElement) => [...card.querySelectorAll("a")].map((link) => link.getAttribute("href"));
  assert.match(returns.textContent!, /Na zwrot towaru masz 30 dni\./);
  assert.deepEqual(hrefs(returns), ["mailto:sklep@kubkarnia.example", "https://kubkarnia.bitsnap.site/panel/Rz8K/zwroty"]);
  assert.match(plain(delivery.textContent)!, /Kurierod 15,00 zł1–2 dni · bezpłatnie od 200,00 złOdbiór osobistyBezpłatnie$/);
  assert.deepEqual(hrefs(legal), ["https://firma.example/regulamin", "https://bitsnap.pl/regulations/polityka-prywatnosci"]);
  assert.match(contact.textContent!, /NIP: 1234567890/);
  assert.deepEqual(hrefs(contact), ["tel:600100200", "mailto:sklep@kubkarnia.example", "https://kubkarnia.bitsnap.site/kontakt"]);
  for (const card of [returns, delivery, legal, contact]) {
    assert.equal(card.getAttribute("role"), "group");
    assert.ok(ui.container.querySelector(`[id="${card.getAttribute("aria-labelledby")}"]`)?.textContent);
  }
}));

test("a returns card without a window stays neutral, unsafe links and addresses are text", withUI(async (ui) => {
  await ui.search("zwrot", { ...EMPTY_ANSWER, answerCards: [EXAMPLE_CARDS.returnsWithoutWindow] });
  assert.doesNotMatch(ui.slot("card")!.textContent!, /\d+ dni/);
  assert.match(ui.slot("card")!.textContent!, /Zasady zwrotów/);
  await ui.search("kontakt", {
    ...EMPTY_ANSWER,
    answerCards: [{ ...EXAMPLE_CARDS.contact, contactUrl: "javascript:alert(1)", email: "a@b.pl?bcc=x@y.pl", phone: "brak" }],
  });
  assert.ok(!ui.slot("card")!.querySelector("a"));
  assert.match(ui.slot("card")!.textContent!, /a@b\.pl\?bcc/);
}));

test("many delivery methods fold after four", withUI(async (ui) => {
  const methods = Array.from({ length: 6 }, (_, index) => ({ ...EXAMPLE_CARDS.delivery.methods[0], name: `Kurier ${index}` }));
  await ui.search("dostawa", { ...EMPTY_ANSWER, answerCards: [{ type: "delivery", methods }] });
  assert.equal(ui.container.querySelector("details")!.querySelectorAll("li").length, 2);
  assert.equal(ui.slot("more")!.textContent, "Więcej sposobów dostawy (2)");
}));

test("no results, similar results and errors say so", withUI(async (ui, page) => {
  await ui.search("rower", EMPTY_ANSWER);
  assert.match(ui.slot("empty")!.textContent!, /^Brak wyników dla „rower”/);
  assert.ok(!ui.slot("allResults"));
  await ui.search("kubek szklany", { ...EXAMPLE_ANSWER, relaxedQuery: true });
  assert.deepEqual(ui.texts("notice"), ["Nie ma dokładnych wyników. Pokazujemy podobne."]);
  await ui.search("kubek", { error: "internal" }, 500);
  assert.match(ui.slot("notice")!.textContent!, /niedostępne/);
  await ui.click(ui.slot("retryButton")!);
  assert.equal(page.searches.length, 4);
  await act(() => page.searches[3].respond({ error: "not_found" }, 404));
  assert.ok(!ui.slot("retryButton"), "asking again would not help");
}));

test("own groups stand between categories and pages, and are there without the server", withUI(async (ui) => {
  await ui.search("kub");
  assert.deepEqual(ui.texts("groupTitle"), ["Produkty", "Kategorie", "Projektanci", "Strony i informacje"]);
  await ui.search("kuba", { error: "not_found" }, 404);
  assert.deepEqual(ui.texts("groupTitle"), ["Projektanci"]);
  assert.match(ui.options()[0].textContent!, /Kuba/);
}, { groups: [{ id: "designers", title: "Projektanci", items: [{ title: "Kuba Nowicki", href: "/p/kuba" }] }] }));

test("the live region speaks once, after typing", withUI(async (ui) => {
  const live = ui.container.querySelector("[role=status]")!;
  await ui.search("kubek");
  assert.equal(live.textContent, "");
  await ui.wait(600);
  assert.equal(live.textContent, "Odpowiedź sklepu: Zwroty i reklamacje. Wyniki dla „kubek”: 5.");
  await ui.search("rower", EMPTY_ANSWER);
  await ui.wait(600);
  assert.equal(live.textContent, "Brak wyników dla „rower”");
  await ui.search("kubki", {}, 500);
  await ui.wait(600);
  assert.equal(live.textContent, "Wyniki ze sklepu są teraz niedostępne.");
  await ui.key("Escape");
  await ui.wait(600);
  assert.equal(live.textContent, "");
}));

test("the overlay takes the focus, keeps it and gives it back", withUI(async (ui, page) => {
  const trigger = ui.slot("trigger") as HTMLButtonElement;
  assert.equal(trigger.getAttribute("aria-haspopup"), "dialog");
  await ui.focus(trigger);
  await ui.click(trigger);
  const dialog = ui.slot("dialog")!;
  assert.equal(dialog.hasAttribute("open"), true);
  assert.ok(page.document.activeElement === ui.input());
  assert.equal(page.document.documentElement.style.overflow, "hidden");
  assert.ok(ui.slot("hint"));
  const close = ui.slot("closeButton")!;
  assert.equal(await ui.key("Tab", { shiftKey: true }), true);
  assert.ok(page.document.activeElement === close);
  assert.equal(await ui.key("Tab"), true);
  assert.ok(page.document.activeElement === ui.input());
  assert.equal(await ui.key("Tab"), false, "inside, Tab is the browser's");
  await ui.key("Escape");
  assert.equal(dialog.hasAttribute("open"), false);
  assert.ok(page.document.activeElement === trigger);
  assert.equal(page.document.documentElement.style.overflow, "");
}, { mode: "trigger" }));

test("the overlay closes on its backdrop and its button, and keeps the results", withUI(async (ui, page) => {
  await ui.click(ui.slot("trigger")!);
  await ui.search("kubek");
  const press = (target: Element) => act(async () => target.dispatchEvent(new page.window.MouseEvent("pointerdown", { bubbles: true, composed: true })));
  await press(ui.slot("results")!);
  assert.ok(ui.slot("dialog")!.hasAttribute("open"));
  await press(ui.slot("dialog")!);
  assert.equal(ui.slot("dialog")!.hasAttribute("open"), false);
  await ui.click(ui.slot("trigger")!);
  assert.equal(ui.options().length, 5);
  assert.equal(page.searches.length, 1);
  await ui.click(ui.slot("closeButton")!);
  assert.equal(ui.slot("dialog")!.hasAttribute("open"), false);
}, { mode: "trigger" }));

test("in the overlay the live region is inside the dialog", withUI(async (ui) => {
  await ui.click(ui.slot("trigger")!);
  await ui.search("rower", EMPTY_ANSWER);
  await ui.wait(600);
  const lives = [...ui.container.querySelectorAll("[role=status]")];
  assert.equal(lives.length, 1);
  assert.ok(ui.slot("dialog")!.contains(lives[0]));
  assert.equal(lives[0].textContent, "Brak wyników dla „rower”");
}, { mode: "trigger" }));

test("an overlay opened again with its old query announces the results again", withUI(async (ui) => {
  await ui.click(ui.slot("trigger")!);
  await ui.search("rower", EMPTY_ANSWER);
  await ui.wait(600);
  const live = ui.container.querySelector("[role=status]")!;
  const said = live.textContent;
  assert.ok(said);
  await ui.key("Escape");
  assert.equal(live.textContent, "", "at once, also when it opens again quickly");
  await ui.click(ui.slot("trigger")!);
  assert.equal(live.textContent, "");
  await ui.wait(600);
  assert.equal(live.textContent, said);
}, { mode: "trigger" }));

test("a key event without a key, as autofill sends it, breaks nothing", withUI(async (ui, page) => {
  const errors: unknown[] = [];
  page.window.addEventListener("error", (event: ErrorEvent) => void errors.push(event.message));
  await ui.search("kubek");
  for (const type of ["keydown", "keyup"]) await act(async () => ui.input().dispatchEvent(new page.window.Event(type, { bubbles: true, composed: true })));
  assert.deepEqual(errors, []);
  assert.ok(ui.slot("panel"));
}));

test("an overlay mounted open stays open in Strict Mode", onPage(async (page) => {
  // As in a browser: the `close` event comes after the call.
  Object.assign(page.window.HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.setAttribute("open", "");
    },
    close(this: HTMLDialogElement) {
      this.removeAttribute("open");
      setImmediate(() => this.dispatchEvent(new page.window.Event("close")));
    },
  });
  const changes: boolean[] = [];
  const ui = await mount(page, { mode: "overlay", open: true, onOpenChange: (open) => void changes.push(open) });
  await ui.wait(1);
  assert.deepEqual(changes, []);
  assert.ok(ui.slot("dialog")!.hasAttribute("open"));
  // The browser closes it on its own.
  await act(async () => (ui.slot("dialog") as HTMLDialogElement).close());
  await ui.wait(1);
  assert.deepEqual(changes, [false]);
  await ui.unmount();
}));

test("the page can hold the overlay itself", onPage(async (page) => {
  const changes: boolean[] = [];
  const ui = await mount(page, { mode: "overlay", open: false, onOpenChange: (open) => void changes.push(open) });
  assert.ok(!ui.slot("trigger"));
  await ui.render({ open: true });
  assert.ok(ui.slot("dialog")!.hasAttribute("open"));
  await ui.key("Escape");
  assert.deepEqual(changes, [false]);
  assert.ok(ui.slot("dialog")!.hasAttribute("open"), "the page decides");
  await ui.render({ open: false });
  assert.equal(ui.slot("dialog")!.hasAttribute("open"), false);
  await ui.render({ open: true });
  await ui.unmount();
  assert.equal(page.document.documentElement.style.overflow, "", "an unmount releases the page");
}));

test("appearance: theme, tokens, slots; texts and locale", withUI(async (ui) => {
  const root = ui.slot("root")!;
  assert.equal(root.getAttribute("data-bitsnap-search-theme"), "dark");
  assert.equal(root.style.getPropertyValue("--bitsnap-search-accent"), "var(--brand)");
  assert.ok(root.classList.contains("hidden"));
  assert.equal(ui.input().style.color, "red");
  assert.equal(ui.input().className, "", "a class would lose to the styles of the search");
  assert.equal(ui.input().placeholder, "Find a mug");
  assert.equal(ui.input().getAttribute("aria-label"), "Search the shop");
  await ui.search("kubek");
  assert.equal(ui.texts("groupTitle")[0], "Products");
  assert.match(ui.slot("card")!.textContent!, /You have 30 days to return goods\./);
}, {
  locale: "en",
  texts: { placeholder: "Find a mug" },
  appearance: { theme: "dark", tokens: { accent: "var(--brand)" }, elements: { root: { className: "hidden" }, input: { style: { color: "red" }, className: "mine" } as { style: object } } },
}));

test("a list that loads after the search shows for the same query", withUI(async (ui) => {
  await ui.search("kub");
  await ui.render({ groups: [{ id: "designers", title: "Projektanci", items: [{ title: "Kuba Nowicki", href: "/p/kuba" }] }] });
  assert.ok(ui.texts("groupTitle").includes("Projektanci"));
}, { groups: [{ id: "designers", title: "Projektanci", items: [] }] }));

test("inline props on every render do not loop or search again", withUI(async (ui, page) => {
  const inline = () => ({ groups: [{ id: "a", title: "A", items: [{ title: "Kubek", href: "/a" }] }], kinds: ["product" as const], category: ["kubki"] });
  await ui.render(inline());
  await ui.search("kubek");
  for (let render = 0; render < 5; render++) await ui.render(inline());
  await ui.wait(1000);
  assert.equal(page.searches.length, 1);
}));

test("unmounting stops the request", onPage(async (page) => {
  const ui = await mount(page);
  await ui.type("kubek");
  await ui.wait(200);
  await ui.unmount();
  assert.equal(page.searches[0].aborted(), true);
}));
