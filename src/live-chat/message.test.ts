import assert from "node:assert/strict";
import { test } from "node:test";
import { init } from "./loader";
import { mount as mountMessage, pageMatches } from "./message";
import { mount as mountPanel } from "./panel";
import { PROTOCOL, type PanelOptions } from "./protocol";
import { TYPING_MS } from "./speaker";
import { config, flush, mountMessages, setupChatPage } from "./testing";
import type { ChatMessage, ChatOpenOptions } from "./types";

const DAY = 24 * 3_600_000;
const session = () => JSON.stringify({ token: "bvis_mock", expiresAt: Math.floor(Date.now() / 1000) + 600 });
const click = (root: ParentNode, selector: string) => root.querySelector<HTMLButtonElement>(selector)!.click();

test("page globs match segments, depth, trailing slashes and Polish paths", () => {
  const cases: [string | string[], string, boolean][] = [
    ["/cart", "/cart", true], ["/cart", "/cart/", true], ["/cart", "/cart/pay", false],
    ["/products/*", "/products/mug", true], ["/products/*", "/products/mug/red", false],
    ["/products/**", "/products/mug/red", true], ["/products/**", "/products", true],
    ["/products/**", "/products-old", false], ["**", "/", true], ["/", "/", true], ["/", "/a", false],
    ["/*/red", "/mug/red", true], ["/a.b", "/axb", false], ["cart", "/cart", true],
    ["/książki/*", "/ksi%C4%85%C5%BCki/a", true], [["/a", "/b"], "/b", true], [[], "/b", false],
    ["/(a+)+$", "/aaaa", false], ["/100%", "/100%", true],
  ];
  for (const [page, path, expected] of cases) assert.equal(pageMatches(page, path), expected, `${page} on ${path}`);
  assert.equal(pageMatches(undefined, "/x"), true);
});

test("a page message waits 5 s by default, a given delay wins, other pages get nothing", (t) => {
  const page = setupChatPage(t);
  const { runtime, message } = mountMessages();
  runtime.add({ id: "other", text: "Other", when: { page: "/cart", delay: 0 } });
  runtime.add({ id: "here", text: "Here", when: { page: "/products/*" } });
  page.advance(4999);
  assert.equal(message(), null);
  page.advance(1);
  assert.equal(message()?.textContent, "Here");
  assert.deepEqual(page.events, [{ id: "here", action: "shown" }]);
});

test("a delay counts from the trigger", (t) => {
  const page = setupChatPage(t);
  const { runtime, message } = mountMessages();
  runtime.add({ id: "e", text: "Hej", when: { event: "added", delay: 2000 } });
  page.advance(10_000);
  assert.equal(message(), null);
  page.win.dispatchEvent(new page.win.Event("added"));
  page.advance(1999);
  assert.equal(message(), null);
  page.advance(1);
  assert.ok(message());
});

test("navigation inside a single-page shop arms the message of the new page and hides the old one", (t) => {
  const page = setupChatPage(t, "https://shop.test/");
  const { runtime, message } = mountMessages();
  runtime.add({ id: "cart", text: "Koszyk", when: { page: "/cart", delay: 1000 } });
  page.advance(5000);
  assert.equal(message(), null);
  page.navigate("/cart");
  page.advance(500);
  page.navigate("/other");
  page.advance(5000);
  assert.equal(message(), null, "leaving the page cancels the wait");
  page.navigate("/cart");
  page.advance(1000);
  assert.ok(message());
  page.navigate("/other");
  assert.equal(message(), null);
  assert.deepEqual(page.events.map((event) => event.action), ["shown"], "leaving a page is not a dismissal");
});

test("a shop-wide delay keeps running across navigation", (t) => {
  const page = setupChatPage(t);
  const { runtime, message } = mountMessages();
  runtime.add({ id: "all", text: "Hej" });
  page.advance(3000);
  page.navigate("/next");
  page.advance(2000);
  assert.ok(message());
});

test("the Navigation API is used where the browser has it", (t) => {
  const page = setupChatPage(t, "https://shop.test/");
  const navigation = new page.win.EventTarget();
  Object.assign(page.win, { navigation });
  const { runtime, message } = mountMessages();
  runtime.add({ id: "cart", text: "Koszyk", when: { page: "/cart", delay: 0 } });
  page.win.history.pushState(null, "", "/cart");
  navigation.dispatchEvent(new page.win.Event("currententrychange"));
  page.advance(0);
  assert.ok(message());
});

test("an element must stay in view for 600 ms, also when it is rendered later", async (t) => {
  const page = setupChatPage(t);
  const { runtime, message } = mountMessages();
  runtime.add({ id: "el", text: "Rozmiar?", when: { element: "#sizes" } });
  const [observer] = page.observers;
  assert.equal(observer.targets.size, 0);
  const element = document.body.appendChild(document.createElement("div"));
  element.id = "sizes";
  await flush();
  assert.ok(observer.targets.has(element));
  observer.notify(true);
  page.advance(599);
  observer.notify(false);
  page.advance(5000);
  assert.equal(message(), null, "a quick scroll past does not count");
  // A framework replaces the node: the new one is watched.
  const replacement = element.cloneNode() as Element;
  element.replaceWith(replacement);
  await flush();
  assert.deepEqual([...observer.targets], [replacement]);
  observer.notify(true);
  page.advance(600);
  assert.ok(message());
  assert.equal(observer.targets.size, 0);
});

test("an invalid selector does not break the other messages", (t) => {
  const page = setupChatPage(t);
  const { runtime, message } = mountMessages();
  runtime.add({ id: "bad", text: "Bad", when: { element: ":::" } })();
  runtime.add({ id: "good", text: "Good" });
  page.advance(5000);
  assert.equal(message()?.textContent, "Good");
});

test("an invalid selector on the next page does not stop the messages after it", (t) => {
  const page = setupChatPage(t, "https://shop.test/");
  const { runtime, message } = mountMessages();
  const errors: unknown[] = [];
  page.win.addEventListener("error", (event: ErrorEvent) => { event.preventDefault(); errors.push(event.error); });
  runtime.add({ id: "bad", text: "Bad", when: { page: "/cart", element: ":::" } });
  runtime.add({ id: "good", text: "Good", when: { page: "/cart", delay: 0 } });
  page.navigate("/cart");
  page.advance(0);
  assert.equal(message()?.textContent, "Good");
  assert.deepEqual(errors, []);
});

for (const [scroll, before, after] of [["50%", 999, 1000], [400, 399, 400]] as const) {
  test(`scroll ${scroll} fires once at the threshold`, (t) => {
    const page = setupChatPage(t);
    const { runtime, message } = mountMessages();
    runtime.add({ id: "s", text: "Pomóc?", when: { scroll }, frequency: "always" });
    page.scrollTo(before);
    page.advance(0);
    assert.equal(message(), null);
    page.scrollTo(after);
    page.advance(0);
    assert.ok(message());
    runtime.close();
    page.scrollTo(after + 100);
    page.advance(5000);
    assert.equal(message(), null, "the listener is gone");
  });
}

test("a window event shows the configured text and never its detail", (t) => {
  const page = setupChatPage(t);
  const { runtime, message } = mountMessages();
  runtime.add({ id: "e", text: "Masz pytanie?", when: { event: "cart:add" } });
  page.win.dispatchEvent(new page.win.CustomEvent("cart:add", { detail: { text: "<b>evil</b>", message: "evil" } }));
  page.advance(0);
  assert.equal(message()?.textContent, "Masz pytanie?");
});

test("a removed message is disarmed, and hidden without an event when visible", (t) => {
  const page = setupChatPage(t);
  const { runtime, message } = mountMessages();
  runtime.add({ id: "a", text: "A" })();
  page.advance(6000);
  assert.equal(message(), null);
  const remove = runtime.add({ id: "b", text: "B" });
  page.advance(6000);
  assert.ok(message());
  remove();
  assert.equal(message(), null);
  assert.deepEqual(page.events.map((event) => event.action), ["shown"]);
});

test("frequency: one automatic message per tab; once stays across tabs; always repeats", (t) => {
  const page = setupChatPage(t);
  const { runtime, message } = mountMessages();
  const fire = (frequency: ChatMessage["frequency"], id: string) => {
    const remove = runtime.add({ id, text: id, frequency, when: { event: "go" } });
    page.win.dispatchEvent(new page.win.Event("go"));
    page.advance(0);
    const visible = !!message();
    runtime.close();
    remove();
    return visible;
  };
  assert.equal(fire(undefined, "one"), true);
  assert.equal(fire(undefined, "one"), false);
  assert.equal(fire("once", "two"), false, "another message was already shown in this tab");
  assert.equal(fire("always", "three"), false);
  sessionStorage.clear();
  assert.equal(fire("always", "three"), true);
  assert.equal(fire("always", "three"), true);
  sessionStorage.clear();
  assert.equal(fire("once", "two"), true);
  sessionStorage.clear();
  assert.equal(fire("once", "two"), false);
  assert.equal(fire("session", "one"), true, "a new tab");
});

test("closing with x keeps automatic messages away for 7 days, showMessage still works", (t) => {
  const page = setupChatPage(t);
  const { runtime, message, launcher, root } = mountMessages();
  runtime.add({ id: "a", text: "A", frequency: "always", when: { event: "go" } });
  const go = () => { page.win.dispatchEvent(new page.win.Event("go")); page.advance(0); };
  go();
  root.querySelector<HTMLElement>(".dismiss")!.focus();
  click(root, ".dismiss");
  assert.equal(message(), null);
  assert.equal(root.activeElement, launcher);
  assert.deepEqual(page.events.map((event) => event.action), ["shown", "dismissed"]);
  page.advance(7 * DAY - 1000);
  go();
  assert.equal(message(), null);
  assert.equal(runtime.show({ text: "Wprost" }), true);
  runtime.close();
  page.advance(1000);
  go();
  assert.ok(message());
});

test("an open panel, an unread reply or a stored conversation stops automatic messages", (t) => {
  const page = setupChatPage(t);
  const { runtime, message, state } = mountMessages();
  runtime.add({ id: "a", text: "A", when: { event: "go" } });
  const go = () => { page.win.dispatchEvent(new page.win.Event("go")); page.advance(5000); return !!message(); };
  state.opened = true;
  assert.equal(go(), false);
  assert.equal(runtime.show({ text: "B" }), false);
  state.opened = false;
  state.unread = true;
  assert.equal(go(), false);
  assert.equal(runtime.show({ text: "B" }), false);
  state.unread = false;
  localStorage.setItem("bitsnap-chat:demo", session());
  assert.equal(go(), false);
  assert.equal(runtime.show({ text: "B" }), true, "a direct call works in an existing conversation");
  runtime.close();
  localStorage.clear();
  assert.equal(go(), true);
});

test("a consent banner, a dialog or a hidden tab postpones the message", (t) => {
  const page = setupChatPage(t);
  const { runtime, message } = mountMessages();
  const banner = document.body.appendChild(document.createElement("div"));
  banner.dataset.bitsnapConsentHost = "";
  runtime.add({ id: "a", text: "A" });
  page.advance(20_000);
  assert.equal(message(), null);
  banner.remove();
  const dialog = document.body.appendChild(document.createElement("div"));
  dialog.setAttribute("aria-modal", "true");
  Object.assign(dialog, { checkVisibility: () => true });
  page.advance(5000);
  assert.equal(message(), null);
  Object.assign(dialog, { checkVisibility: () => false });
  page.setVisibility("hidden");
  page.advance(5000);
  assert.equal(message(), null);
  page.setVisibility("visible");
  page.advance(1000);
  assert.ok(message());
});

test("blocked storage falls back to memory", (t) => {
  const page = setupChatPage(t);
  for (const name of ["localStorage", "sessionStorage"]) {
    Object.defineProperty(globalThis, name, { configurable: true, get() { throw new Error("SecurityError"); } });
  }
  // Its own key: the fallback lives as long as the module.
  const { runtime, message, root } = mountMessages({ projectKey: "blocked" });
  runtime.add({ id: "a", text: "A", frequency: "always", when: { event: "go" } });
  runtime.add({ id: "b", text: "B", when: { event: "later" } });
  const go = (name: string) => { page.win.dispatchEvent(new page.win.Event(name)); page.advance(0); return !!message(); };
  assert.equal(go("go"), true);
  runtime.close();
  assert.equal(go("later"), false, "one per tab");
  assert.equal(go("go"), true);
  click(root, ".dismiss");
  assert.equal(go("go"), false, "dismissed");
});

test("the bubble is safe text with an open and a close button, and opens the panel with itself as greeting", (t) => {
  const page = setupChatPage(t);
  const { runtime, message, root, launcher, state } = mountMessages();
  const text = '<img src=x onerror="alert(1)"> Pomóc?';
  assert.equal(runtime.show({ id: "x", text }), true);
  const bubble = message()!;
  assert.equal(bubble.querySelector(".says")!.textContent, text);
  assert.equal(root.querySelector("img"), null);
  assert.equal(bubble.nextElementSibling, launcher, "Tab reaches the message before the launcher");
  assert.equal(bubble.querySelectorAll("button").length, 2);
  assert.equal(bubble.querySelector(".dismiss")!.getAttribute("aria-label"), "Zamknij wiadomość");
  assert.equal(root.activeElement, null, "nothing takes the focus");
  const live = root.querySelector('[aria-live="polite"]')!;
  assert.equal(live.textContent, "");
  page.advance(TYPING_MS + 99);
  assert.equal(live.textContent, "", "the dots are not announced");
  page.advance(1);
  assert.equal(live.textContent, `sklep Anny: ${text}`);
  bubble.dispatchEvent(new page.win.Event("pointerenter"));
  assert.equal(state.prefetches, 1);
  click(bubble, ".say");
  assert.deepEqual(state.handoffs, [{ message: text, draft: undefined }]);
  assert.equal(message(), null);
  assert.equal(live.isConnected, true);
  assert.deepEqual(page.events, [{ id: "x", action: "shown" }, { id: "x", action: "opened" }]);
  page.advance(200);
  assert.equal(bubble.isConnected, false);
});

test("the bubble leaves after 12 s; pointing at it or focus stops the countdown", (t) => {
  const page = setupChatPage(t);
  const { runtime, message } = mountMessages();
  runtime.show({ text: "Hej" });
  page.advance(TYPING_MS + 11_000);
  const point = (name: string) => message()!.dispatchEvent(new page.win.Event(name));
  point("pointerenter");
  page.advance(60_000);
  message()!.querySelector<HTMLElement>(".say")!.focus();
  point("pointerleave");
  page.advance(60_000);
  assert.ok(message());
  message()!.querySelector<HTMLElement>(".say")!.blur();
  page.advance(999);
  assert.ok(message());
  page.advance(1);
  assert.equal(message(), null);
  assert.deepEqual(page.events.map((event) => event.action), ["shown"], "a timeout is not a dismissal");
  assert.equal(localStorage.getItem("bitsnap-chat:demo:dismissed"), null);
  runtime.show({ text: "Hej", duration: 0 });
  page.advance(DAY);
  assert.ok(message());
});

test("a pointer that leaves without entering neither blocks the countdown nor releases the focus", (t) => {
  const page = setupChatPage(t);
  const { runtime, message } = mountMessages();
  const leave = () => message()!.dispatchEvent(new page.win.Event("pointerleave"));
  runtime.show({ text: "Hej" });
  leave();
  page.advance(TYPING_MS + 12_000);
  assert.equal(message(), null);
  runtime.show({ text: "Hej" });
  message()!.querySelector<HTMLElement>(".say")!.focus();
  leave();
  page.advance(60_000);
  assert.ok(message());
});

test("replies make a card with two answers at most; a click drafts the answer", (t) => {
  const page = setupChatPage(t);
  const { runtime, message, state } = mountMessages();
  runtime.show({ id: "q", text: "Jaki rozmiar?", replies: ["<b>S</b>", " ".repeat(3), "x".repeat(60), "third"] });
  const card = message()!;
  page.advance(DAY);
  assert.ok(message(), "a question stays");
  assert.equal(card.querySelector(".initial")!.textContent, "S");
  assert.equal(card.querySelector(".shop")!.textContent, "sklep Anny");
  const replies = [...card.querySelectorAll<HTMLButtonElement>(".replies button")];
  assert.deepEqual(replies.map((reply) => reply.textContent), ["<b>S</b>", "x".repeat(40)]);
  assert.equal(card.querySelector("b"), null);
  replies[0].click();
  assert.deepEqual(state.handoffs.pop(), { message: "Jaki rozmiar?", draft: "<b>S</b>" });
  runtime.show({ id: "q", text: "Jaki rozmiar?", replies: ["S"] });
  assert.equal(message()!.querySelector(".ask")!.textContent, "Napisz własne pytanie");
  click(message()!, ".ask");
  assert.deepEqual(state.handoffs.pop(), { message: "Jaki rozmiar?", draft: undefined });
});

test("Escape closes only from inside the chat and returns to the launcher", (t) => {
  const page = setupChatPage(t);
  const { runtime, message, root, launcher } = mountMessages({ locale: "en" });
  runtime.show({ text: "Hi", replies: ["Yes"] });
  assert.equal(message()!.querySelector(".ask")!.textContent, "Write your own question");
  const escape = (target: EventTarget) =>
    target.dispatchEvent(new page.win.KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }));
  escape(document.body);
  assert.ok(message());
  const reply = message()!.querySelector<HTMLElement>(".replies button")!;
  reply.focus();
  escape(reply);
  assert.equal(message(), null);
  assert.equal(root.activeElement, launcher);
  assert.equal(page.events.pop()?.action, "dismissed");
});

test("the theme follows the shop, then the system, and keeps the accent readable", (t) => {
  const page = setupChatPage(t);
  const { runtime, message, state, root } = mountMessages({ nonce: "abc" });
  assert.equal(root.querySelector("style")!.nonce, "abc");
  state.config = { ...config, look: { ...config.look, theme: "auto", accent: "#101040" } };
  runtime.show({ text: "Hej" });
  assert.equal(message()!.hasAttribute("data-dark"), false);
  assert.equal(message()!.style.getPropertyValue("--accent"), "#101040");
  page.media.dark = true;
  page.media.listeners.forEach((run) => run());
  assert.equal(message()!.hasAttribute("data-dark"), true);
  assert.notEqual(message()!.style.getPropertyValue("--accent"), "#101040");
});

test("reduced motion: no launcher movement, only a fade in the styles", (t) => {
  const page = setupChatPage(t);
  const { runtime, launcher, root } = mountMessages();
  let dips = 0;
  Object.assign(launcher, { animate: () => { dips++; } });
  runtime.show({ text: "Hej" });
  assert.equal(dips, 1);
  page.media.reduced = true;
  runtime.show({ text: "Hej" });
  assert.equal(dips, 1);
  const reduced = root.querySelector("style")!.textContent!.split("prefers-reduced-motion")[1];
  assert.match(reduced, /message-fade \.12s/);
  assert.doesNotMatch(reduced, /transform/);
});

test("wrong input and another protocol are refused", (t) => {
  setupChatPage(t);
  const { runtime } = mountMessages();
  for (const input of [null, {}, { text: "" }, { text: 5 }]) assert.equal(runtime.show(input as never), false);
  for (const input of [null, "x", { text: "no id" }]) assert.equal(typeof runtime.add(input as never), "function");
  assert.equal(mountMessage({ protocol: 9 } as never), undefined);
});

// ---- Loader ----

function loadLoader(attributes: Record<string, string> = {}) {
  const script = document.createElement("script");
  script.src = "https://bitsnap.pl/embed/v1/bitsnap-chat.js";
  script.dataset.project = "demo";
  script.nonce = "n0nce";
  Object.assign(script.dataset, attributes);
  let requests = 0;
  globalThis.fetch = (async () => { requests++; return Response.json(config); }) as typeof fetch;
  init(script);
  return {
    api: window.BitsnapChat!,
    requests: () => requests,
    assets: () => [...document.querySelectorAll<HTMLScriptElement>("head script")],
    root: () => document.querySelector("bitsnap-chat")!.shadowRoot!,
  };
}

function addBlock(content: string) {
  const block = document.body.appendChild(document.createElement("script"));
  block.type = "application/json";
  block.dataset.bitsnapChatMessages = "";
  block.textContent = content;
}

/** Answers the request for the message script. */
async function deliver(asset: HTMLScriptElement) {
  window.BitsnapChatMessage = { protocol: PROTOCOL, mount: mountMessage };
  asset.dispatchEvent(new window.Event("load"));
  await flush();
}

test("the message script loads only when a message is configured, and only once", async (t) => {
  const page = setupChatPage(t);
  addBlock("{ not json");
  const chat = loadLoader();
  await flush();
  assert.ok(chat.root());
  assert.equal(chat.assets().length, 0, "no message: no request");
  const removeA = chat.api.addMessage({ id: "a", text: "A" });
  const shown = chat.api.showMessage({ text: "Teraz" });
  await flush();
  assert.equal(chat.assets().length, 1);
  const [asset] = chat.assets();
  assert.equal(asset.src, `https://bitsnap.pl/embed/v1/bitsnap-chat-message.js?v=${chat.api.version}`);
  assert.equal(asset.nonce, "n0nce");
  removeA();
  await deliver(asset);
  assert.equal(await shown, true);
  assert.equal(chat.root().querySelector(".message .says")!.textContent, "Teraz");
  chat.api.dismissMessage();
  assert.equal(page.events.pop()?.action, "dismissed");
  assert.equal(localStorage.getItem("bitsnap-chat:demo:dismissed"), null, "the site's own call is not a visitor's no");
  page.advance(10_000);
  assert.equal(chat.root().querySelector(".message"), null, "a message removed before the script loaded never shows");
  assert.equal(chat.requests(), 1, "only the config request");
});

test("a failed message script answers false and can be tried again", async (t) => {
  setupChatPage(t);
  const chat = loadLoader();
  const first = chat.api.showMessage({ text: "A" });
  await flush();
  chat.assets()[0].dispatchEvent(new window.Event("error"));
  assert.equal(await first, false);
  const second = chat.api.showMessage({ text: "A" });
  await flush();
  assert.equal(chat.assets().length, 1);
  await deliver(chat.assets()[0]);
  assert.equal(await second, true);
});

test("messages come from JSON and from the queue, before and after the script loads", async (t) => {
  const page = setupChatPage(t);
  addBlock(JSON.stringify([{ id: "json", text: "Z JSON", when: { delay: 100 } }]));
  const order: string[] = [];
  const queue = window.BitsnapChatQueue = [
    ["nothing"] as never,
    ["addMessage", { id: "queued", text: "Z kolejki", when: { event: "go" }, frequency: "always" }],
    (api) => { order.push(api.version); },
  ];
  const chat = loadLoader();
  assert.equal(order.length, 1, "a bad entry does not stop the next one");
  queue.push(() => { order.push("later"); });
  assert.deepEqual(order.slice(1), ["later"]);
  await flush();
  await deliver(chat.assets()[0]);
  page.advance(100);
  assert.equal(chat.root().querySelector(".message .says")!.textContent, "Z JSON");
  queue.push(["dismissMessage"]);
  sessionStorage.clear();
  page.win.dispatchEvent(new page.win.Event("go"));
  page.advance(0);
  assert.equal(chat.root().querySelector(".message:not([data-closing]) .says")!.textContent, "Z kolejki");
});

test("open passes the message and the draft to the panel once, also to an open one", async (t) => {
  setupChatPage(t);
  window.BitsnapChatMessage = { protocol: PROTOCOL, mount: mountMessage };
  const opens: (ChatOpenOptions | undefined)[] = [];
  window.BitsnapChatPanel = { protocol: PROTOCOL, mount: () => ({ open: (handoff) => { opens.push(handoff); }, close() {} }) };
  const chat = loadLoader();
  await chat.api.showMessage({ text: "Jaki rozmiar?", replies: ["M"] });
  click(chat.root(), ".replies button");
  await flush();
  assert.deepEqual(opens, [{ message: "Jaki rozmiar?", draft: "M", seen: true }]);
  assert.equal(await chat.api.showMessage({ text: "Drugi" }), false, "the panel is open");
  await chat.api.open({ draft: "L" });
  assert.deepEqual(opens[1], { message: undefined, draft: "L", seen: false });
  chat.api.close();
  await chat.api.open();
  assert.deepEqual(opens[2], { message: undefined, draft: undefined, seen: false });
  chat.api.close();
  // The launcher under a visible message answers that message.
  await chat.api.showMessage({ text: "Hej" });
  click(chat.root(), ".launcher");
  await flush();
  assert.deepEqual(opens[3], { message: "Hej", draft: undefined, seen: true });
});

test("the hand-off survives a panel that did not load", async (t) => {
  setupChatPage(t);
  const chat = loadLoader();
  const first = chat.api.open({ message: "Hej", draft: "Tak" });
  await flush();
  chat.assets()[0].dispatchEvent(new window.Event("error"));
  await first;
  const opens: (ChatOpenOptions | undefined)[] = [];
  window.BitsnapChatPanel = { protocol: PROTOCOL, mount: () => ({ open: (handoff) => { opens.push(handoff); }, close() {} }) };
  await chat.api.toggle();
  assert.deepEqual(opens, [{ message: "Hej", draft: "Tak", seen: false }]);
});

// ---- Typing dots and avatar of a message ----

const shownText = (element: HTMLElement) => {
  const says = element.querySelector<HTMLElement>(".says")!;
  return says.hidden ? undefined : says.textContent;
};

for (const replies of [undefined, ["Tak", "Nie"]]) {
  test(`${replies ? "a card" : "a bubble"} types for a second, then shows its text${replies ? " and answers" : ""}`, (t) => {
    const page = setupChatPage(t);
    const { runtime, message } = mountMessages();
    runtime.show({ id: "x", text: "Pomóc?", replies });
    const element = message()!;
    const hiddenParts = () => [...element.querySelectorAll<HTMLElement>(".says,.replies,.ask")].map((node) => node.hidden);
    assert.equal(element.querySelectorAll(".dots i").length, 3);
    assert.equal(element.querySelector(".dots")!.getAttribute("aria-label"), "Pisze…");
    assert.ok(hiddenParts().every(Boolean));
    page.advance(TYPING_MS - 1);
    assert.ok(element.querySelector(".dots"));
    page.advance(1);
    assert.equal(element.querySelector(".dots"), null);
    assert.equal(shownText(element), "Pomóc?");
    assert.ok(hiddenParts().every((hidden) => !hidden));
    assert.equal(message(), element, "the same shell stays");
    assert.deepEqual(page.events, [{ id: "x", action: "shown" }]);
  });
}

test("the time on screen starts with the text, also when the pointer rests on the dots", (t) => {
  const page = setupChatPage(t);
  const { runtime, message } = mountMessages();
  runtime.show({ text: "Hej", duration: 2000 });
  message()!.dispatchEvent(new page.win.Event("pointerenter"));
  message()!.dispatchEvent(new page.win.Event("pointerleave"));
  page.advance(TYPING_MS + 1999);
  assert.ok(message());
  page.advance(1);
  assert.equal(message(), null);
});

test("closing or answering during the dots leaves no timer and no announcement", (t) => {
  const page = setupChatPage(t);
  const { runtime, message, root, state } = mountMessages();
  const live = root.querySelector('[aria-live="polite"]')!;
  const ways: Record<string, () => void> = {
    x: () => click(root, ".message:not([data-closing]) .dismiss"),
    escape: () => {
      const say = message()!.querySelector<HTMLElement>(".say")!;
      say.focus();
      say.dispatchEvent(new page.win.KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }));
    },
    click: () => click(message()!, ".say"),
    site: () => void runtime.close("dismissed"),
  };
  for (const [name, leave] of Object.entries(ways)) {
    runtime.show({ text: name });
    const element = message()!;
    page.advance(500);
    leave();
    assert.equal(message(), null, name);
    page.advance(170);
    assert.equal(page.timers.size, 0, name);
    page.advance(5000);
    assert.equal(shownText(element), undefined, name);
    assert.equal(live.textContent, "", name);
  }
  assert.deepEqual(state.handoffs, [{ message: "click", draft: undefined }]);
});

test("reduced motion shows the text at once, without dots", (t) => {
  const page = setupChatPage(t);
  page.media.reduced = true;
  const { runtime, message, root } = mountMessages();
  runtime.show({ text: "Hej", replies: ["Tak"] });
  assert.equal(message()!.querySelector(".dots"), null);
  assert.equal(shownText(message()!), "Hej");
  assert.equal(message()!.querySelector<HTMLElement>(".replies")!.hidden, false);
  page.advance(100);
  assert.equal(root.querySelector('[aria-live="polite"]')!.textContent, "sklep Anny: Hej");
});

const SHOP_AVATAR = "https://cdn.shop.test/anna.jpg";
const withAvatar = (avatarUrl: unknown) => ({ ...config, look: { ...config.look, avatarUrl: avatarUrl as string } });
const UNSAFE = [
  "javascript:alert(1)", "data:image/png;base64,AAAA", "http://cdn.shop.test/a.jpg", "/a.jpg", "a.jpg",
  "//cdn.shop.test/a.jpg", "https://", "https://user:pass@cdn.shop.test/a.jpg", "", 5, null, {},
];

test("the avatar comes from the message, then from the shop, as a decorative image", (t) => {
  setupChatPage(t);
  const { runtime, message, state } = mountMessages();
  const image = () => message()!.querySelector("img");
  runtime.show({ text: "Hej" });
  assert.equal(image(), null, "a bubble has no avatar by default");
  const logoUrl = "https://shop.test/logo.webp";
  state.config = { ...config, look: { ...config.look, logoUrl } };
  runtime.show({ text: "Hej" });
  assert.equal(image()!.src, logoUrl);
  state.config = { ...config, look: { ...config.look, logoUrl, avatarUrl: SHOP_AVATAR } };
  runtime.show({ text: "Hej" });
  const shop = image()!;
  assert.deepEqual(["src", "alt", "referrerpolicy", "loading"].map((name) => shop.getAttribute(name)),
    [SHOP_AVATAR, "", "no-referrer", "lazy"]);
  assert.ok(message()!.querySelector(".dots"), "the avatar is there with the dots");
  runtime.show({ text: "Hej", avatar: "https://cdn.shop.test/ola.jpg" });
  assert.equal(image()!.src, "https://cdn.shop.test/ola.jpg");
  runtime.show({ text: "Hej", avatar: "javascript:alert(1)" });
  assert.equal(image()!.src, SHOP_AVATAR, "a refused address falls back to the shop's avatar");
  runtime.show({ text: "Hej", replies: ["Tak"] });
  assert.equal(message()!.querySelector(".from img")!.getAttribute("src"), SHOP_AVATAR);
  assert.equal(message()!.querySelector(".initial"), null);
});

test("an address that is not https never becomes an image", (t) => {
  setupChatPage(t);
  const { runtime, message, state } = mountMessages();
  for (const value of UNSAFE) {
    state.config = withAvatar(value);
    for (const replies of [undefined, ["Tak"]]) {
      runtime.show({ text: "Hej", replies, avatar: value as string });
      assert.equal(message()!.querySelector("img"), null, String(value));
      assert.equal(message()!.querySelector(".initial")?.textContent, replies && "S");
    }
  }
});

test("an avatar that does not load leaves a bubble and gives a card its initial back", (t) => {
  const page = setupChatPage(t);
  const { runtime, message } = mountMessages();
  const fail = () => message()!.querySelector("img")!.dispatchEvent(new page.win.Event("error"));
  runtime.show({ text: "Hej", avatar: SHOP_AVATAR });
  fail();
  assert.equal(message()!.querySelector("img"), null);
  assert.equal(message()!.querySelector(".initial"), null);
  runtime.show({ text: "Hej", avatar: SHOP_AVATAR, replies: ["Tak"] });
  fail();
  assert.equal(message()!.querySelector("img"), null);
  assert.equal(message()!.querySelector(".from")!.firstElementChild!.textContent, "S");
});

// ---- Panel ----

function openPanel(overrides: Partial<PanelOptions> = {}) {
  const root = document.body.appendChild(document.createElement("div")).attachShadow({ mode: "open" });
  const target = root.appendChild(document.createElement("div"));
  const panel = mountPanel({
    protocol: PROTOCOL, root, target, config, projectKey: "demo", locale: "pl", apiOrigin: "https://bitsnap.pl",
    close() {}, clearBadge() {}, ...overrides,
  })!;
  return { root, target, panel, bubble: () => target.querySelector(".row:not(.privacy) .bubble")!, dots: () => target.querySelector(".typing-dots") };
}

test("the first greeting of a tab types for a second, a later opening shows it at once", (t) => {
  const page = setupChatPage(t);
  const { panel, target, bubble, dots } = openPanel();
  panel.open();
  assert.ok(dots());
  assert.equal(bubble().textContent, "");
  assert.match(target.querySelector("[role=log]")!.firstElementChild!.textContent!, /Sklep przetwarza dane/, "the privacy notice does not wait");
  assert.equal(dots()!.closest("[aria-hidden=true]")?.parentElement, target.querySelector("[role=log]"));
  page.advance(TYPING_MS - 1);
  assert.ok(dots());
  page.advance(1);
  assert.equal(dots(), null);
  assert.equal(bubble().textContent, "Witaj!");
  assert.equal(bubble().closest("[aria-hidden]"), null);
  assert.equal(target.querySelectorAll(".row:not(.privacy) .bubble").length, 1);
  panel.close();
  assert.equal(target.querySelector(".typed"), null, "the reveal does not play again");
  panel.open();
  assert.equal(bubble().textContent, "Witaj!");
  panel.close();
  const next = openPanel({ projectKey: "demo" });
  next.panel.open();
  assert.equal(next.dots(), null, "another page of the same tab");
  next.panel.close();
  assert.equal(page.timers.size, 0);
});

test("the panel does not type a message the visitor has just answered", (t) => {
  const page = setupChatPage(t);
  const { panel, bubble, dots } = openPanel();
  panel.open({ message: "Jaki rozmiar?", seen: true });
  assert.equal(dots(), null);
  assert.equal(bubble().textContent, "Jaki rozmiar?");
  assert.equal(page.timers.size, 0);
  panel.close();
});

test("a message from the site's own open() call types first", (t) => {
  const page = setupChatPage(t);
  const { panel, bubble, dots } = openPanel();
  panel.open({ message: "Pomóc z płatnością?" });
  assert.ok(dots());
  page.advance(TYPING_MS);
  assert.equal(bubble().textContent, "Pomóc z płatnością?");
  panel.close();
});

test("the panel never types with reduced motion, in a stored conversation or in the preview", (t) => {
  const page = setupChatPage(t);
  globalThis.fetch = (() => new Promise(() => {})) as typeof fetch;
  const greetsAtOnce = (overrides?: Partial<PanelOptions>) => {
    sessionStorage.clear();
    const { panel, bubble, dots } = openPanel(overrides);
    panel.open();
    assert.equal(dots(), null);
    assert.equal(bubble().textContent, "Witaj!");
    panel.close();
  };
  greetsAtOnce({ preview: true });
  page.media.reduced = true;
  greetsAtOnce();
  page.media.reduced = false;
  localStorage.setItem("bitsnap-chat:demo", session());
  greetsAtOnce();
});

test("closing the panel during the dots cancels them", (t) => {
  const page = setupChatPage(t);
  const { panel, bubble, dots } = openPanel();
  panel.open();
  page.advance(300);
  panel.close();
  assert.equal(page.timers.size, 0);
  panel.open();
  assert.equal(dots(), null);
  assert.equal(bubble().textContent, "Witaj!");
  panel.close();
});

test("the panel header shows the shop's avatar and falls back to the initial", (t) => {
  const page = setupChatPage(t);
  const header = (avatarUrl?: unknown, shopName = "sklep Anny") => {
    const { texts, ...rest } = withAvatar(avatarUrl);
    return openPanel({ config: { ...rest, texts: { ...texts, shopName } } }).target.querySelector("header")!;
  };
  assert.equal(header().querySelector("img"), null);
  for (const value of UNSAFE) {
    assert.equal(header(value).querySelector("img"), null, String(value));
    assert.equal(header(value).querySelector(".avatar")!.textContent, "S");
  }
  const element = header(SHOP_AVATAR);
  const image = element.querySelector<HTMLImageElement>("img.avatar")!;
  assert.equal(image.src, SHOP_AVATAR);
  assert.equal(image.getAttribute("referrerpolicy"), "no-referrer");
  assert.equal(element.querySelectorAll(".avatar").length, 1);
  image.dispatchEvent(new page.win.Event("error"));
  assert.equal(element.querySelector("img"), null);
  assert.equal(element.querySelector(".avatar")!.textContent, "S");
  const unnamed = header(SHOP_AVATAR, "");
  unnamed.querySelector("img")!.dispatchEvent(new page.win.Event("error"));
  assert.equal(unnamed.querySelector<HTMLElement>(".avatar")!.hidden, true, "no name: the place stays empty");
});

test("the panel shows the message as its greeting and a draft it never sends or overwrites", (t) => {
  setupChatPage(t);
  let requests = 0;
  globalThis.fetch = (async () => { requests++; return Response.json({ thread: null }); }) as typeof fetch;
  const { root, target, panel } = openPanel();
  const field = target.querySelector("textarea")!;
  const greeting = () => target.querySelector(".row:not(.privacy) .bubble")!.textContent;
  panel.open({ message: "<i>Jaki rozmiar?</i>", draft: "Rozmiar M", seen: true });
  assert.equal(greeting(), "<i>Jaki rozmiar?</i>");
  assert.equal(target.querySelector(".row:not(.privacy) .bubble i"), null);
  assert.equal(field.value, "Rozmiar M");
  assert.equal(field.selectionStart, 9);
  assert.equal(root.activeElement, field);
  assert.equal(target.querySelector<HTMLButtonElement>(".composer button")!.disabled, false);
  panel.close();
  panel.open({ draft: "Inny" });
  assert.equal(field.value, "Rozmiar M", "typed text wins");
  assert.equal(greeting(), "<i>Jaki rozmiar?</i>", "the greeting stays for this visit");
  field.value = "";
  panel.open({ message: "Nowe", draft: "Tak" });
  assert.equal(greeting(), "Nowe");
  assert.equal(field.value, "Tak");
  assert.equal(target.querySelectorAll(".row:not(.privacy) .bubble").length, 1);
  assert.equal(requests, 0);
  assert.equal(localStorage.length, 0);
  panel.close();
});
