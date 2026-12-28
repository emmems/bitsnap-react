import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { createVisitorChatClient, mapMessage } from "../chat/client";
import { ensure, contrastRatio } from "../consent/core/contrast";
import { DEFAULT_TEXTS } from "../consent/core/texts";
import { panelEmailKey, panelSessionKey } from "../panel/session-storage";
import { init, originAllowed } from "./loader";
import { mount, mountHostedPage } from "./panel";
import { PROTOCOL, type ChatConfig, type PanelOptions } from "./protocol";
import { buyerSession } from "./storage";
import { flush, setupChatPage } from "./testing";

const config: ChatConfig = {
  enabled: true, projectId: "18", chatUrl: "https://chat.bitsnap.pl", challengeOrigin: "https://bitsnap.pl",
  captchaContext: "live_chat_demo", texts: { shopName: "Sklep", greeting: "<em>Witaj!</em>" },
  look: { theme: "auto", accent: "#a3462a", position: "bottom-right" },
  origins: ["https://shop.test"], limits: { messageMax: 1000 },
};
const record = { token: "bvis_mock", expiresAt: Math.floor(Date.now() / 1000) + 600 };
const next = () => new Promise((resolve) => setTimeout(resolve, 10));

function setup(t: { after(fn: () => void): void }) {
  const dom = new JSDOM("<!doctype html><html lang=pl><body></body></html>", { url: "https://shop.test/p?tracking=a" });
  const browser = dom.window;
  browser.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList;
  Object.defineProperty(browser.document, "visibilityState", { value: "visible", configurable: true });
  const globals = {
    window: browser, document: browser.document, location: browser.location, localStorage: browser.localStorage,
    AbortController: browser.AbortController, requestAnimationFrame: (fn: () => void) => fn(),
  };
  const restorers = Object.entries(globals).map(([key, value]) => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true });
    return () => previous ? Object.defineProperty(globalThis, key, previous) : Reflect.deleteProperty(globalThis, key);
  });
  const oldFetch = globalThis.fetch;
  t.after(() => { browser.close(); restorers.forEach((restore) => restore()); globalThis.fetch = oldFetch; });
  return browser;
}

test("loader gates config, loads a matching protocol once and supports offline preview", async (t) => {
  const win = setup(t);
  const script = document.createElement("script");
  script.src = "https://bitsnap.pl/embed/v1/bitsnap-chat.js";
  script.dataset.project = "demo";
  script.dataset.preview = "";
  const inline = document.createElement("script");
  inline.dataset.bitsnapChatConfig = "";
  inline.type = "application/json";
  inline.textContent = JSON.stringify(config);
  document.body.append(inline);
  let fetches = 0;
  globalThis.fetch = async () => { fetches++; throw Error("preview must be local"); };
  init(script);
  const api = window.BitsnapChat!;
  init(script);
  assert.equal(window.BitsnapChat, api);
  const opening = api.open();
  await next();
  assert.equal(document.querySelector<HTMLScriptElement>("head script")?.src,
    "https://bitsnap.pl/embed/v1/bitsnap-chat-panel.js?v=" + api.version);
  window.BitsnapChatPanel = { protocol: 9, mount: () => assert.fail("unsupported protocol") };
  document.querySelector("head script")!.dispatchEvent(new win.Event("load"));
  await opening;
  const root = document.querySelector("bitsnap-chat")!.shadowRoot!;
  assert.match(root.querySelector(".loader-status")!.textContent!, /Odśwież/);
  assert.equal(fetches, 0);
  assert.ok(originAllowed("https://a.shop.test", ["https://*.shop.test"]));
  assert.ok(!originAllowed("https://shop.test", ["https://*.shop.test"]));
  assert.ok(!originAllowed("https://fake-shop.test", ["https://*.shop.test"]));
  assert.ok(originAllowed("https://a.shop.test:8443", ["https://*.shop.test:8443"]));
  assert.ok(!originAllowed("https://a.shop.test", ["https://*.shop.test:8443"]));
  assert.equal((root.host as HTMLElement).style.position, "static");
});

for (const reduced of [false, true]) {
  test(`closing ${reduced ? "hides the panel at once with reduced motion" : "waits for the out animation, and reopening cancels it"}`, async (t) => {
    const win = setup(t);
    win.matchMedia = ((query: string) => ({
      matches: reduced && query.includes("reduce"), addEventListener() {}, removeEventListener() {},
    })) as unknown as typeof win.matchMedia;
    const script = document.createElement("script");
    script.src = "https://bitsnap.pl/embed/v1/bitsnap-chat.js";
    script.dataset.project = "demo";
    script.dataset.preview = "";
    const inline = document.createElement("script");
    inline.dataset.bitsnapChatConfig = "";
    inline.type = "application/json";
    inline.textContent = JSON.stringify(config);
    document.body.append(inline);
    window.BitsnapChatPanel = { protocol: PROTOCOL, mount: () => ({ open() {}, close() {} }) };
    init(script);
    const api = window.BitsnapChat!;
    await api.open();
    const target = document.querySelector("bitsnap-chat")!.shadowRoot!.querySelector<HTMLElement>(".panel-target")!;
    assert.equal(target.hidden, false);
    api.close();
    if (reduced) {
      assert.equal(target.hidden, true);
      return;
    }
    assert.equal(target.hidden, false);
    assert.ok("closing" in target.dataset);
    await api.open();
    assert.equal(target.hidden, false);
    assert.ok(!("closing" in target.dataset));
    api.close();
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(target.hidden, true);
    assert.ok(!("closing" in target.dataset));
  });
}

test("visitor client handles a null thread without messages", async () => {
  const client = createVisitorChatClient({ token: record.token, projectId: "18", fetch: async (url, init) => {
    assert.match(String(url), /\/v1\/visitor\/thread.*peek=1/);
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer " + record.token);
    return Response.json({ thread: null, limits: { max_runes: 700 } });
  } });
  assert.deepEqual(await client.getVisitorThread(true), { thread: null, messages: [], hasMore: false, messageMax: 700 });
});

test("first send waits for correctly bound Turnstile, then offers and saves email", async (t) => {
  let close = () => {};
  t.after(() => close());
  const win = setup(t);
  const root = document.body.appendChild(document.createElement("div")).attachShadow({ mode: "open" });
  const target = root.appendChild(document.createElement("div"));
  const options: PanelOptions = {
    protocol: PROTOCOL, root, target, config, projectKey: "demo", locale: "pl", apiOrigin: "https://bitsnap.pl",
    close() {}, clearBadge() {},
  };
  assert.equal(mount({ ...options, protocol: 0 }), undefined);
  const requests: { path: string; body?: Record<string, unknown>; token: string | null }[] = [];
  globalThis.fetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    requests.push({ path, body, token: new Headers(init?.headers).get("Authorization") });
    if (path.endsWith("/identify")) return Response.json({ ...record, token: "bvis_identified", identity: { email: body.email, verified: false } });
    if (path.endsWith("/sessions")) return Response.json({ ...record, identity: null }, { status: 201 });
    if (path.endsWith("/messages")) return Response.json({ message: { id: "m1", body: body.body, status: "pending" } }, { status: 202 });
    return Response.json({ thread: { id: "thread", composer_locked: false }, messages: [{ id: "m1", body: "Hej", author_email: "visitor" }], has_more: false });
  };
  const panel = mount(options)!;
  close = panel.close;
  panel.open({ seen: true });
  assert.equal(target.querySelector(".row:not(.privacy) .bubble")?.textContent, "<em>Witaj!</em>");
  assert.equal(target.querySelector(".bubble em"), null);
  const field = target.querySelector("textarea")!;
  field.value = "Hej";
  field.dispatchEvent(new win.Event("input", { bubbles: true }));
  assert.equal(target.querySelector("iframe"), null);
  assert.equal(requests.length, 0);
  target.querySelector<HTMLButtonElement>(".composer button")!.click();
  const frame = target.querySelector("iframe")!;
  assert.ok(frame);
  assert.ok(target.querySelector('.receipt[data-state=sending] svg circle'), "the clock starts before the challenge");
  assert.equal(field.value, "Hej");
  const attempt = new URL(frame.src).searchParams.get("attempt");
  assert.match(attempt!, /^[a-f0-9]{16}$/);
  function deliver(data: Record<string, unknown>) {
    window.dispatchEvent(new win.MessageEvent("message", {
      source: frame.contentWindow, origin: config.challengeOrigin,
      data: { type: "bitsnap:turnstile", action: "live_chat_start", attempt, formContext: config.captchaContext, ...data },
    }));
  }
  deliver({ token: "wrong", attempt: "wrong" });
  assert.equal(requests.length, 0);
  deliver({ interactive: true });
  assert.ok(target.querySelector(".captcha.interactive"));
  deliver({ token: "proof" });
  await next();
  assert.equal(target.querySelector("iframe"), null);
  assert.equal(requests[0].path, "/api/live-chat/v1/demo/sessions");
  assert.deepEqual(requests[0].body, { captchaToken: "proof", attempt, locale: "pl" });
  assert.equal(requests[1].token, "Bearer bvis_mock");
  assert.match(String(requests[1].body?.client_id), /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/);
  assert.deepEqual(Object.keys(requests[1].body!).sort(), ["body", "client_id", "page_url"]);
  assert.equal(requests[1].body?.page_url, "https://shop.test/p");
  assert.equal(target.querySelector<HTMLElement>(".email-card")!.hidden, false);
  target.querySelector<HTMLButtonElement>(".skip")!.click();
  assert.equal(target.querySelector<HTMLElement>(".email-card")!.hidden, true);
  target.querySelector<HTMLButtonElement>(".add")!.click();
  target.querySelector<HTMLInputElement>("#bchat-email")!.value = "TEST@example.test";
  target.querySelector<HTMLButtonElement>(".email-card button")!.click();
  await next();
  assert.deepEqual(requests[2].body, { email: "test@example.test" });
  assert.equal(requests[3].token, "Bearer bvis_identified");
  assert.match(target.querySelector(".identity")!.textContent!, /test@example.test/);
});

test("buyer display comes from the panel and an anonymous conversation upgrades before send", async (t) => {
  let close = () => {};
  t.after(() => close());
  setup(t);
  localStorage.setItem("bitsnap-chat:demo", JSON.stringify(record));
  localStorage.setItem(panelSessionKey("demo", config.challengeOrigin), "panel_login");
  localStorage.setItem(panelEmailKey("demo", config.challengeOrigin), "buyer@example.test");
  const root = document.body.appendChild(document.createElement("div")).attachShadow({ mode: "open" });
  const target = root.appendChild(document.createElement("div"));
  const calls: { path: string; body: Record<string, unknown> | null; auth: string | null }[] = [];
  globalThis.fetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : null, auth: new Headers(init?.headers).get("Authorization") });
    if (path.endsWith("/identify")) return Response.json({ ...record, token: "bvis_upgraded", identity: { email: "buyer@example.test", verified: true } });
    if (path.endsWith("/messages")) return Response.json({ message: { id: "mine" } }, { status: 202 });
    return Response.json({ thread: { id: "th", composer_locked: false }, messages: [], has_more: false });
  };
  const panel = mount({ protocol: PROTOCOL, root, target, config, locale: "pl", projectKey: "demo", apiOrigin: config.challengeOrigin, close() {}, clearBadge() {} })!;
  close = panel.close;
  panel.open();
  await next();
  assert.match(target.querySelector(".identity")!.textContent!, /Piszesz jako buyer@example.test/);
  assert.equal(calls.length, 1);
  const field = target.querySelector("textarea")!;
  field.value = "Hej";
  field.dispatchEvent(new window.Event("input", { bubbles: true }));
  target.querySelector<HTMLButtonElement>(".composer button")!.click();
  await next();
  assert.deepEqual(calls.find(({ path }) => path.endsWith("/identify"))?.body, { panelToken: "panel_login" });
  assert.equal(calls.find(({ path }) => path.endsWith("/messages"))?.auth, "Bearer bvis_upgraded");
  assert.ok(calls.filter(({ path }) => path.startsWith("/v1/")).every(({ body }) => !body?.panelToken));
  assert.equal(target.querySelector<HTMLElement>(".email-card")!.hidden, true);
  assert.equal(target.querySelector("iframe"), null);
  panel.close();
  localStorage.removeItem(panelSessionKey("demo", config.challengeOrigin));
  panel.open();
  assert.equal(localStorage.getItem("bitsnap-chat:demo"), null);
  assert.equal(target.querySelector(".identity")!.textContent, "");
});

test("localized consent and contrast for seller accents", () => {
  assert.match(DEFAULT_TEXTS.pl.necessaryDescription, /czat ze sklepem, jeśli jest włączony/);
  assert.match(DEFAULT_TEXTS.en.necessaryDescription, /shop chat when enabled/);
  assert.ok(contrastRatio(ensure("#23395d", "#252a33", 4.5), "#252a33") >= 4.5);
});

test("poll reconciles pending messages, and a late cap refusal suppresses resend", async (t) => {
  let close = () => {};
  let restoreClock = () => {};
  t.after(() => { close(); restoreClock(); });
  const win = setup(t);
  localStorage.setItem("bitsnap-chat:demo", JSON.stringify(record));
  const root = document.body.appendChild(document.createElement("div")).attachShadow({ mode: "open" });
  const target = root.appendChild(document.createElement("div"));
  const replies = [{ id: "reply", author_email: "shop", body: "Odpowiedź sklepu" }];
  const sent: string[] = [];
  let capped = false;
  let store = false;
  let readCount = 0;
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/messages")) {
      const body = JSON.parse(String(init?.body));
      sent.push(body.client_id);
      const message = { id: body.client_id, body: body.body, author_email: "visitor" };
      if (store) replies.push(message);
      return Response.json({ message: { ...message, status: "pending" } }, { status: 202 });
    }
    readCount++;
    return Response.json({
      thread: { id: "th", composer_locked: capped, limits_left: { consecutive: capped ? 0 : 3, hour: 20, thread: 90 } },
      messages: replies, has_more: false,
    });
  };
  const clock = Date.now;
  let advanced = 0;
  Date.now = () => clock() + advanced;
  const timers = new Map<number, () => void>();
  let timerId = 0;
  win.setTimeout = (run: () => void) => { timers.set(++timerId, run); return timerId; };
  win.clearTimeout = (id: number) => { timers.delete(id); };
  restoreClock = () => { Date.now = clock; };
  const panel = mount({ protocol: PROTOCOL, root, target, config, locale: "pl", projectKey: "demo", apiOrigin: config.challengeOrigin, close() {}, clearBadge() {} })!;
  close = panel.close;
  panel.open();
  await next();
  const tick = async (milliseconds: number) => {
    advanced += milliseconds;
    const entry = timers.entries().next().value!;
    timers.delete(entry[0]);
    entry[1]();
    await next();
  };
  const field = target.querySelector("textarea")!;
  const send = (body: string) => {
    field.value = body;
    field.dispatchEvent(new win.Event("input", { bubbles: true }));
    target.querySelector<HTMLButtonElement>(".composer button")!.click();
  };
  send("Pierwsza próba");
  await next();
  assert.match(target.querySelector("[role=log]")!.textContent!, /Wysyłanie/);
  assert.ok(target.querySelector('.receipt[data-state=sending] svg circle'));
  await tick(10_000);
  assert.doesNotMatch(target.querySelector("[role=log]")!.textContent!, /Nie wysłano/);
  await tick(21_000);
  const retry = target.querySelector<HTMLButtonElement>("[role=log] button")!;
  assert.match(retry.textContent!, /Spróbuj ponownie/);
  store = true;
  retry.click();
  await next();
  assert.equal(sent[0], sent[1]);
  await tick(10_000);
  assert.match(target.querySelector("[role=log]")!.textContent!, /Wysłano/);
  store = false;
  send("Druga próba");
  await next();
  const bubble = [...target.querySelectorAll(".bubble")].find((node) => node.textContent === "Druga próba");
  assert.ok(bubble);
  capped = true;
  await tick(31_000);
  assert.equal(bubble.isConnected, true);
  assert.equal(field.disabled, true);
  assert.match(target.querySelector("footer [role=status]")!.textContent!, /Poczekaj na odpowiedź/);
  assert.match(target.querySelector("[role=log]")!.textContent!, /Nie wysłano/);
  assert.equal(target.querySelector("[role=log] button"), null);
  panel.close();
  assert.equal(timers.size, 0);
  assert.equal(readCount, 5);
});

test("the hosted /c/ markup opens the conversation with its page credential", async (t) => {
  const win = setup(t);
  const data = {
    mode: "page", ...record, locale: "en", projectKey: "demo", projectId: "18",
    chatUrl: config.chatUrl, shopName: "Hosted shop", greeting: "Welcome to chat",
    logoUrl: "https://shop.test/mark.png", agent: { enabled: true, uploads: false, analysis: false, version: 3 },
    accent: "#a3462a", theme: "light", privacyUrl: null, contactEmail: null, limits: { messageMax: 700 },
  };
  document.body.innerHTML = `
    <div id="bitsnap-chat-page"></div>
    <script type="application/json" id="bitsnap-chat-page-config">${JSON.stringify(data)}</script>
    <script src="https://shop.test/embed/v1/bitsnap-chat-panel.js" data-mode="page" defer></script>`;
  let polls = 0;
  const paths: string[] = [];
  globalThis.fetch = async (url, init) => {
    const request = new URL(String(url));
    paths.push(request.pathname);
    assert.equal(request.origin, config.chatUrl);
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("Authorization"), "Bearer " + record.token);
    assert.equal(headers.get("X-Bitsnap-Project"), "18");
    if (request.pathname.endsWith("/messages")) {
      return Response.json({ message: { id: "m1", body: "Hello", status: "pending" } }, { status: 202 });
    }
    assert.equal(request.pathname, "/v1/visitor/thread");
    assert.equal(request.searchParams.has("peek"), false);
    polls++;
    return Response.json({ thread: null });
  };
  mountHostedPage();
  mountHostedPage();
  await next();
  const root = document.querySelector("#bitsnap-chat-page")!.shadowRoot!;
  assert.equal(root.querySelector("h2")?.textContent, data.shopName);
  assert.equal(root.querySelector<HTMLImageElement>("img.avatar")?.src, data.logoUrl);
  assert.equal(root.querySelector(".responder")?.textContent, "AI assistant");
  assert.equal(root.querySelector<HTMLButtonElement>(".handoff")?.hidden, false);
  assert.equal(root.querySelector(".row:not(.privacy) .bubble")?.textContent, data.greeting);
  assert.equal(root.querySelector<HTMLElement>(".close")?.hidden, true);
  const report = new URL(root.querySelector<HTMLAnchorElement>("[role=menuitem]")!.href);
  assert.equal(report.searchParams.get("url"), location.origin);
  assert.equal(report.searchParams.get("locale"), "en");
  assert.equal(polls, 1);
  assert.equal(localStorage.length, 0);
  // A page load focuses nothing (no ring on the menu button).
  assert.equal(root.activeElement, null);
  // The visitor came from an e-mail link: after a sent message no e-mail card appears.
  const field = root.querySelector("textarea")!;
  field.value = "Hello";
  field.dispatchEvent(new win.Event("input", { bubbles: true }));
  root.querySelector<HTMLButtonElement>(".composer button")!.click();
  await next();
  assert.ok(paths.some((path) => path.endsWith("/messages")));
  assert.equal(root.querySelector("iframe"), null);
  assert.equal(root.querySelector<HTMLElement>(".email-card")!.hidden, true);
  assert.equal(root.querySelector<HTMLElement>(".add-email")?.hidden ?? true, true);
  assert.equal(localStorage.length, 0);
});

function mountWidgetPanel() {
  const root = document.body.appendChild(document.createElement("div")).attachShadow({ mode: "open" });
  const target = root.appendChild(document.createElement("div"));
  const panel = mount({
    protocol: PROTOCOL, root, target, config, projectKey: "demo", locale: "pl",
    apiOrigin: config.challengeOrigin, close() {}, clearBadge() {},
  })!;
  return { panel, target };
}

test("polling stops while closed or idle and resumes on activity", async (t) => {
  const win = setup(t);
  const now = Date.now;
  let time = now();
  Date.now = () => time;
  t.after(() => { Date.now = now; });
  const timers = new Map<number, { run: () => void; at: number }>();
  let sequence = 0;
  win.setTimeout = (run: () => void, delay = 0) => {
    timers.set(++sequence, { run, at: time + delay });
    return sequence;
  };
  win.clearTimeout = (id: number) => { timers.delete(id); };
  const tick = async (ms: number) => {
    time += ms;
    for (const [id, timer] of timers) {
      if (timer.at > time) continue;
      timers.delete(id);
      timer.run();
    }
    await next();
  };
  localStorage.setItem("bitsnap-chat:demo", JSON.stringify({ ...record, expiresAt: time / 1000 + 3600 }));
  let polls = 0;
  globalThis.fetch = async () => { polls++; return Response.json({ thread: null }); };
  const { panel, target } = mountWidgetPanel();
  assert.equal(polls, 0);
  panel.open();
  await next();
  await tick(10_000);
  assert.equal(polls, 2);
  await tick(29 * 60_000 + 50_000);
  await tick(10_000);
  assert.equal(polls, 2);
  target.querySelector("textarea")!.dispatchEvent(new win.Event("input", { bubbles: true }));
  await tick(0);
  assert.equal(polls, 3);
  panel.close();
  await tick(60_000);
  assert.equal(polls, 3);
  assert.equal(timers.size, 0);
});

for (const change of ["logout", "different email"] as const) {
  test(`opening forgets a stored verified visitor session after ${change}`, (t) => {
    setup(t);
    localStorage.setItem("bitsnap-chat:demo", JSON.stringify({ ...record, verified: true, email: "buyer@example.test" }));
    localStorage.setItem("bitsnap-chat:demo:seen", "old-message");
    if (change === "different email") {
      localStorage.setItem(panelSessionKey("demo", config.challengeOrigin), "new_login");
      localStorage.setItem(panelEmailKey("demo", config.challengeOrigin), "other@example.test");
    }
    let polls = 0;
    globalThis.fetch = async () => { polls++; return Response.json({ thread: null }); };
    const { panel } = mountWidgetPanel();
    panel.open();
    assert.equal(localStorage.getItem("bitsnap-chat:demo"), null);
    assert.equal(localStorage.getItem("bitsnap-chat:demo:seen"), null);
    assert.equal(polls, 0);
    panel.close();
  });
}

test("loader peeks only with a stored session and at most once per five minutes", async (t) => {
  setup(t);
  const script = document.createElement("script");
  script.src = "https://bitsnap.pl/embed/v1/bitsnap-chat.js";
  script.dataset.project = "demo";
  const now = Date.now;
  let time = now();
  Date.now = () => time;
  t.after(() => { Date.now = now; });
  let peeks = 0;
  globalThis.fetch = async (url) => {
    if (String(url).endsWith("/config")) return Response.json(config);
    assert.equal(new URL(String(url)).searchParams.get("peek"), "1");
    peeks++;
    return Response.json({ thread: null });
  };
  const enter = async () => {
    delete window.BitsnapChat;
    init(script);
    await next();
    assert.ok(document.querySelector("bitsnap-chat"));
    document.querySelector("bitsnap-chat")!.remove();
  };
  await enter();
  assert.equal(peeks, 0);
  localStorage.setItem("bitsnap-chat:demo", JSON.stringify({ ...record, expiresAt: time / 1000 + 3600 }));
  await enter();
  assert.equal(peeks, 1);
  time += 299_999;
  await enter();
  assert.equal(peeks, 1);
  time += 1;
  await enter();
  assert.equal(peeks, 2);
});

for (const via of ["on a storage event", "before sending"] as const) {
  test(`the panel reuses a cross-tab session ${via} and sends after one failed buyer upgrade`, async (t) => {
    const win = setup(t);
    localStorage.setItem(panelSessionKey("demo", config.challengeOrigin), "panel_login");
    const calls: { path: string; authorization: string | null }[] = [];
    globalThis.fetch = async (url, init) => {
      const path = new URL(String(url)).pathname;
      calls.push({ path, authorization: new Headers(init?.headers).get("Authorization") });
      if (path.endsWith("/identify")) return Response.json({ error: "origin_not_allowed" }, { status: 403 });
      if (path.endsWith("/messages")) return Response.json({ message: { id: crypto.randomUUID() } }, { status: 202 });
      return Response.json({ thread: null });
    };
    const { panel, target } = mountWidgetPanel();
    panel.open();
    localStorage.setItem("bitsnap-chat:demo", JSON.stringify(record));
    if (via === "on a storage event") {
      window.dispatchEvent(new win.StorageEvent("storage", { key: "bitsnap-chat:demo" }));
      assert.equal(calls[0]?.path, "/v1/visitor/thread");
    }
    for (const body of ["First", "Second"]) {
      const field = target.querySelector("textarea")!;
      field.value = body;
      field.dispatchEvent(new win.Event("input", { bubbles: true }));
      target.querySelector<HTMLButtonElement>(".composer button")!.click();
      await next();
    }
    assert.equal(calls.filter(({ path }) => path.endsWith("/identify")).length, 1);
    assert.deepEqual(calls.filter(({ path }) => path.endsWith("/messages")).map((call) => call.authorization),
      ["Bearer bvis_mock", "Bearer bvis_mock"]);
    assert.equal(target.querySelector("iframe"), null);
    panel.close();
  });
}

test("the abuse report omits tracking parameters and the menu dismisses on focus or pointer exit", (t) => {
  const win = setup(t);
  const { panel, target } = mountWidgetPanel();
  panel.open();
  const button = target.querySelector<HTMLButtonElement>(".menu-button")!;
  const menu = target.querySelector<HTMLElement>("[role=menu]")!;
  button.click();
  assert.equal(menu.hidden, false);
  const report = new URL(menu.querySelector("a")!.href);
  assert.equal(report.searchParams.get("url"), "https://shop.test/p");
  assert.equal(report.searchParams.get("locale"), "pl");
  target.querySelector("textarea")!.focus();
  assert.equal(menu.hidden, true);
  button.click();
  document.body.dispatchEvent(new win.Event("pointerdown", { bubbles: true, composed: true }));
  assert.equal(menu.hidden, true);
  assert.equal(button.getAttribute("aria-expanded"), "false");
  panel.close();
});

test("buyerSession skips empty project keys instead of reading the global * session", (t) => {
  setup(t);
  localStorage.setItem(panelSessionKey("", config.challengeOrigin), "global_token");
  localStorage.setItem(panelEmailKey("", config.challengeOrigin), "global@example.test");

  assert.equal(buyerSession({ projectKey: "", config }), undefined);
  assert.equal(buyerSession({ projectKey: "   ", config }), undefined);
  assert.equal(buyerSession({ projectKey: "pk_", config }), undefined);
  assert.equal(buyerSession({ projectKey: "demo", config }), undefined);

  localStorage.setItem(panelSessionKey("demo", config.challengeOrigin), "shop_token");
  localStorage.setItem(panelEmailKey("demo", config.challengeOrigin), "Buyer@Example.test ");
  assert.deepEqual(buyerSession({ projectKey: "demo", config }), {
    token: "shop_token",
    email: "buyer@example.test",
  });
});

const agentConfig: ChatConfig = {
  ...config,
  look: { ...config.look, logoUrl: "https://cdn.shop.test/logo.png" },
  agent: { enabled: true, uploads: true, analysis: true, version: 31 },
};

function acceptedUpload(body: BodyInit) {
  const message = body instanceof FormData
    ? { id: body.get("client_id"), author_email: "v-6162@visitor.invalid", attachment_key: "lc_" + "a".repeat(32) }
    : { id: "m" };
  return Response.json({ message }, { status: 202 });
}

function agentPanel(t: { after(fn: () => void): void }, settings = agentConfig) {
  let close = () => {};
  t.after(() => close());
  const win = setup(t);
  localStorage.setItem("bitsnap-chat:demo", JSON.stringify(record));
  const root = document.body.appendChild(document.createElement("div")).attachShadow({ mode: "open" });
  const target = root.appendChild(document.createElement("div"));
  const chat = mount({
    protocol: PROTOCOL, root, target, config: settings, locale: "pl", projectKey: "demo",
    apiOrigin: config.challengeOrigin, close() {}, clearBadge() {},
  })!;
  close = chat.close;
  const choose = (file: File) => {
    const input = target.querySelector<HTMLInputElement>("input[type=file]")!;
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    input.dispatchEvent(new win.Event("change", { bubbles: true }));
  };
  return { chat, target, choose, send: () => target.querySelector<HTMLButtonElement>(".composer [type=submit]")!.click() };
}

test("the shop logo, a labelled AI reply and a single safe offer link appear in the panel", async (t) => {
  const { chat, target } = agentPanel(t);
  globalThis.fetch = async () => Response.json({
    thread: { id: "th" },
    messages: [
      { id: "a", body: "Plakat <i>Irys</i>\n89 zł\nhttps://shop.test/irys", author_email: "shop", agent: true },
      { id: "b", body: "Tekst\nhttps://secret@shop.test/irys", author_email: "shop", agent: true },
      { id: "c", body: "Tekst\nhttps://shop.test/irys", author_email: "shop" },
      { id: "d", body: "Tekst\njavascript:alert(1)", author_email: "shop", agent: true },
    ],
  });
  chat.open();
  await next();
  assert.equal(target.querySelector<HTMLImageElement>("img.avatar")!.src, agentConfig.look.logoUrl);
  assert.match(target.querySelector('[data-id="a"] .meta')!.textContent!, /Asystent AI/);
  assert.equal(target.querySelectorAll(".bubble i").length, 0);
  assert.equal(target.querySelectorAll(".bubble a").length, 1);
  const link = target.querySelector<HTMLAnchorElement>(".bubble a")!;
  assert.equal(link.href, "https://shop.test/irys");
  assert.equal(link.rel, "noopener noreferrer");
});

test("hand-off preserves the unsent draft and the visitor's attachment can no longer go to AI", async (t) => {
  const { chat, target, choose, send } = agentPanel(t, {
    ...agentConfig, look: { ...agentConfig.look, avatarUrl: "https://shop.test/owner.png" },
  });
  const submitted: unknown[] = [];
  globalThis.fetch = async (url, init) => {
    if (init?.body) {
      submitted.push(init.body instanceof FormData ? init.body : JSON.parse(String(init.body)));
      return acceptedUpload(init.body);
    }
    return Response.json({
      thread: { id: "th", agent_paused: submitted.length > 0 },
      messages: submitted.length ? [{ id: "m", author_email: "visitor" }] : [],
    });
  };
  chat.open();
  await next();
  assert.equal(target.querySelector<HTMLImageElement>("img.avatar")!.src, "https://shop.test/owner.png");
  const field = target.querySelector("textarea")!;
  field.value = "Mój tekst";
  choose(new File(["zamówienie"], "zakup.txt", { type: "text/plain" }));
  assert.match(target.querySelector("#bchat-disclosure")!.textContent!, /AI/);
  assert.equal(submitted.length, 0);
  target.querySelector<HTMLButtonElement>(".handoff")!.click();
  await next();
  assert.equal((submitted[0] as Record<string, unknown>).request_staff, true);
  assert.equal((submitted[0] as Record<string, unknown>).body, "Chcę porozmawiać z obsługą sklepu.");
  assert.equal(field.value, "Mój tekst");
  assert.match(target.querySelector(".responder")!.textContent!, /Przekazuję/);
  assert.equal(target.querySelector<HTMLButtonElement>(".composer [type=submit]")!.disabled, true);
  chat.close();
  chat.open();
  await next();
  assert.equal(target.querySelector(".responder")!.textContent, "Obsługa sklepu");
  assert.match(target.querySelector("#bchat-disclosure")!.textContent!, /tylko obsługa/);
  send();
  await next();
  const data = submitted[1] as FormData;
  assert.equal(data.get("analysis"), "false");
  assert.equal(data.get("body"), "Mój tekst");
});

for (const mode of ["request", "photo"] as const) {
  test("a timed out hand-off restores retries and AI disclosure: " + mode, async (t) => {
    const { chat, target, choose, send } = agentPanel(t);
    const clock = Date.now;
    t.after(() => { Date.now = clock; });
    let count = 0;
    globalThis.fetch = async (_url, init) => {
      if (!init?.body) return Response.json({ thread: { id: "th", agent_paused: false }, messages: [] });
      count++;
      return acceptedUpload(init.body);
    };
    chat.open();
    await next();
    const handoff = target.querySelector<HTMLButtonElement>(".handoff")!;
    if (mode === "request") {
      choose(new File(["draft"], "info.txt", { type: "text/plain" }));
      handoff.click();
    } else {
      choose(new File(["photo"], "a.jpg", { type: "image/jpeg" }));
      send();
    }
    await next();
    const field = target.querySelector("textarea")!;
    field.value = "Chcę zapytać obsługę";
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
    assert.match(target.querySelector(".responder")!.textContent!, /Przekazuję/);
    assert.ok(handoff.disabled);
    assert.ok(target.querySelector<HTMLButtonElement>(".composer [type=submit]")!.disabled);
    send();
    assert.equal(count, 1);
    Date.now = () => clock() + 31_000;
    chat.close();
    chat.open();
    await next();
    assert.equal(target.querySelector(".responder")!.textContent, "Asystent AI");
    assert.equal(handoff.hidden || handoff.disabled, false);
    if (mode === "photo") choose(new File(["draft"], "info.txt", { type: "text/plain" }));
    assert.match(target.querySelector("#bchat-disclosure")!.textContent!, /AI/);
    target.querySelector<HTMLButtonElement>(".retry")!.click();
    await next();
    assert.equal(count, 2);
    assert.match(target.querySelector(".responder")!.textContent!, /Przekazuję/);
  });
}

for (const mode of ["staff", "paused", "photo", "ai"] as const) {
  test("visitor file policy before upload and in the multipart request: " + mode, async (t) => {
    const { chat, target, choose, send } = agentPanel(t, {
      ...agentConfig, agent: { ...agentConfig.agent!, analysis: mode !== "staff" },
    });
    let sent: { url: string; init: RequestInit } | undefined;
    globalThis.fetch = async (url, init) => {
      if (!init?.body) return Response.json({ thread: { id: "th", agent_paused: mode === "paused" } });
      sent = { url: String(url), init };
      return acceptedUpload(init.body);
    };
    chat.open();
    await next();
    choose(new File(["s"], "bad.html", { type: "text/html" }));
    assert.match(target.querySelector(".send-error")!.textContent!, /PDF/);
    const file = mode === "photo" ? new File(["photo"], "a.png", { type: "image/png" })
      : new File(["info"], "cennik.pdf", { type: "application/pdf" });
    choose(file);
    const info = target.querySelector("#bchat-disclosure")!.textContent!;
    assert.match(info, mode === "ai" ? /AI/ : /tylko obsługa/);
    assert.ok(!sent);
    send();
    await next();
    const request = sent as { url: string; init: RequestInit } | undefined;
    assert.equal(request?.url, "https://bitsnap.pl/api/live-chat/v1/demo/attachments");
    assert.equal(new Headers(request?.init.headers).get("Authorization"), "Bearer bvis_mock");
    assert.equal(request?.init.credentials, "omit");
    assert.equal(request?.init.referrerPolicy, "strict-origin");
    const data = request?.init.body as FormData;
    assert.equal(data.get("version"), "31");
    assert.equal(data.get("analysis"), String(mode === "ai"));
    assert.equal(data.get("page_url"), "https://shop.test/p");
    assert.equal((data.get("file") as File).name, file.name);
    assert.equal(localStorage.getItem("bitsnap-chat:demo")?.includes(file.name), false);
  });
}

test("a changed file policy never resends the file under a different disclosure", async (t) => {
  const { chat, target, choose, send } = agentPanel(t);
  let count = 0;
  globalThis.fetch = async (_url, init) => {
    if (!init?.body) return Response.json({ thread: null });
    count++;
    return Response.json({ error: "policy_changed" }, { status: 409 });
  };
  chat.open();
  await next();
  choose(new File(["tekst"], "a.txt", { type: "text/plain" }));
  send();
  await next();
  assert.match(target.querySelector(".send-error")!.textContent!, /Odśwież/);
  assert.equal(target.querySelector(".row.own"), null);
  assert.ok(!target.innerHTML.includes("a.txt"));
  assert.equal(target.querySelector(".retry"), null);
  assert.equal(target.querySelector<HTMLButtonElement>(".attach")!.disabled, true);
  send();
  assert.equal(count, 1);
});

test("the visitor can request only their own opaque attachment through a scoped download", async (t) => {
  const { chat, target } = agentPanel(t, config);
  const key = "lc_" + "a".repeat(32);
  const requests: { url: URL; token: string | null }[] = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("/attachments?")) {
      requests.push({ url: new URL(String(url)), token: new Headers(init?.headers).get("Authorization") });
      return Response.json({ error: "not_found" }, { status: 404 });
    }
    return Response.json({ thread: { id: "th" }, messages: [
      { id: "m", author_email: "visitor", body: "", attachment_name: "a.pdf", attachment_key: key },
      { id: "n", author_email: "visitor", body: "", attachment_name: "b.txt", attachment_key: "https://other.test" },
      { id: "p", author_email: "shop", body: "", attachment_name: "x", attachment_key: key },
    ] });
  };
  chat.open();
  await next();
  assert.equal(target.querySelectorAll(".download").length, 1);
  assert.equal(requests.length, 0);
  assert.equal(target.querySelector(".attach"), null);
  target.querySelector<HTMLButtonElement>(".download")!.click();
  await next();
  assert.equal(requests[0].url.origin, "https://bitsnap.pl");
  assert.equal(requests[0].url.searchParams.get("thread_id"), "th");
  assert.equal(requests[0].url.searchParams.get("key"), key);
  assert.equal(requests[0].token, "Bearer bvis_mock");
  assert.match(target.querySelector(".send-error")!.textContent!, /pobrać pliku/);
});

test("call invites parse defensively and drop a payload with missing or wrong fields", () => {
  const future = new Date(Date.now() + 600_000).toISOString();
  const invite = { call_id: "c1", join_url: "https://studio.bitsnap.pl/j/abc", expires_at: future };
  const parsed = mapMessage({ id: "m", author_email: "shop", kind: "call_invite", body: "", call_invite: invite });
  assert.equal(parsed.kind, "call_invite");
  assert.deepEqual(parsed.callInvite, { callId: "c1", joinUrl: invite.join_url, expiresAt: future });
  for (const bad of [null, "x", { ...invite, call_id: "" }, { ...invite, join_url: 5 }, { ...invite, expires_at: "soon" }, { call_id: "c1" }]) {
    const message = mapMessage({ id: "m", author_email: "shop", kind: "call_invite", call_invite: bad });
    assert.equal(message.kind, "call_invite");
    assert.equal(message.callInvite, undefined);
  }
  assert.equal(mapMessage({ id: "m", kind: "call_invite", call_invite: { ...invite, mode: "ring" } }).callInvite!.mode, "ring");
  for (const mode of ["join", "video", 1]) {
    assert.equal("mode" in mapMessage({ id: "m", kind: "call_invite", call_invite: { ...invite, mode } }).callInvite!, false);
  }
  assert.equal(mapMessage({ id: "m", kind: "text", call_invite: invite }).callInvite, undefined);
  assert.equal(mapMessage({ id: "m", kind: "poll" }).kind, "text");
});

test("a call invite is a shop card whose join link opens only while valid and safe", async (t) => {
  const { chat, target } = agentPanel(t);
  const future = new Date(Date.now() + 600_000).toISOString();
  const past = new Date(Date.now() - 1_000).toISOString();
  const invite = (id: string, call_invite: unknown) => ({ id, author_email: "shop", kind: "call_invite", body: "", created_at: new Date().toISOString(), call_invite });
  globalThis.fetch = async () => Response.json({
    thread: { id: "th" },
    messages: [
      invite("valid", { call_id: "1", join_url: "https://studio.bitsnap.pl/j/abc", expires_at: future }),
      invite("local", { call_id: "2", join_url: "http://studio.localhost:3000/j/abc", expires_at: future }),
      invite("expired", { call_id: "3", join_url: "https://studio.bitsnap.pl/j/abc", expires_at: past }),
      invite("http", { call_id: "4", join_url: "http://studio.bitsnap.pl/j/abc", expires_at: future }),
      invite("script", { call_id: "5", join_url: "javascript:alert(1)", expires_at: future }),
      invite("broken", { call_id: "6" }),
      { id: "empty", author_email: "shop", body: "" },
      { id: "future-kind", author_email: "shop", kind: "poll", body: "Ankieta" },
    ],
  });
  chat.open();
  await next();
  const card = (id: string) => target.querySelector<HTMLElement>(`[data-id="${id}"] .bubble`)!;
  const link = card("valid").querySelector<HTMLAnchorElement>("a")!;
  assert.ok(card("valid").classList.contains("call"));
  assert.match(card("valid").textContent!, /Rozmowa wideo.*Sklep zaprasza Cię do rozmowy wideo\./);
  assert.match(target.querySelector('[data-id="valid"] .meta')!.textContent!, /^Sklep/);
  assert.equal(link.textContent, "Dołącz do rozmowy");
  assert.equal(link.href, "https://studio.bitsnap.pl/j/abc");
  assert.equal(link.target, "_blank");
  assert.equal(link.rel, "noopener noreferrer");
  assert.equal(card("local").querySelector("a")!.getAttribute("href"), "http://studio.localhost:3000/j/abc");
  for (const id of ["expired", "http", "script", "broken"]) {
    assert.equal(card(id).querySelector("a"), null, id);
    assert.match(card(id).textContent!, /To zaproszenie wygasło\./, id);
  }
  assert.equal(target.querySelector('[data-id="empty"]'), null);
  assert.equal(card("future-kind").textContent, "Ankieta");
});

test("a ring card calls the seller through the same safe link and expires like a join card", async (t) => {
  const { chat, target } = agentPanel(t);
  const at = (ms: number) => new Date(Date.now() + ms).toISOString();
  const invite = (id: string, join_url: string, expires_at: string) => ({ id, author_email: "shop", kind: "call_invite", body: "", created_at: at(0), call_invite: { call_id: id, join_url, expires_at, mode: "ring" } });
  globalThis.fetch = async () => Response.json({
    thread: { id: "th" },
    messages: [
      invite("ring", "https://studio.bitsnap.pl/j/abc", at(600_000)),
      invite("expired", "https://studio.bitsnap.pl/j/abc", at(-1_000)),
      invite("http", "http://studio.bitsnap.pl/j/abc", at(600_000)),
    ],
  });
  chat.open();
  await next();
  const card = (id: string) => target.querySelector<HTMLElement>(`[data-id="${id}"] .bubble`)!;
  const link = card("ring").querySelector<HTMLAnchorElement>("a")!;
  assert.match(card("ring").textContent!, /Rozmowa wideo.*Sprzedawca dostanie sygnał\./);
  assert.equal(link.textContent, "Zadzwoń");
  assert.equal(link.getAttribute("aria-label"), "Zadzwoń. Otwiera się w nowej karcie");
  assert.equal(link.href, "https://studio.bitsnap.pl/j/abc");
  assert.equal(link.target, "_blank");
  assert.equal(link.rel, "noopener noreferrer");
  for (const id of ["expired", "http"]) {
    assert.equal(card(id).querySelector("a"), null, id);
    assert.match(card(id).textContent!, /To zaproszenie wygasło\./, id);
  }
});

test("official prices are distinct, and form links name the configurator", async (t) => {
  const { chat, target } = agentPanel(t);
  globalThis.fetch = async () => Response.json({
    thread: { id: "th" },
    messages: [
      { id: "a", body: "Plakat Irys\nod 89,00 PLN\nhttps://shop.test/p/irys", author_email: "shop", agent: true },
      { id: "b", body: "Wybierz format\nhttps://shop.test/f/irys?ref=chat", author_email: "shop", agent: true },
    ],
  });
  chat.open();
  await next();
  assert.equal(target.querySelector(".bubble strong")!.textContent, "od 89,00 PLN");
  assert.deepEqual([...target.querySelectorAll(".bubble a")].map((link) => link.textContent),
    ["Zobacz ofertę", "Otwórz konfigurator"]);
  assert.equal(target.querySelector(".title .identity"), null);
});

test("the privacy notice is the first message, stays above the conversation and leaves the footer free", async (t) => {
  const url = "https://shop.test/prywatnosc";
  const { chat, target } = agentPanel(t, { ...agentConfig, privacyUrl: url });
  globalThis.fetch = async () => Response.json({
    thread: { id: "th" }, messages: [{ id: "a", body: "Odpowiedź", author_email: "shop" }],
  });
  chat.open();
  await next();
  const rows = [...target.querySelectorAll<HTMLElement>("[role=log] > .row")];
  assert.deepEqual(rows.map((row) => row.dataset.id), ["privacy", "greeting", "a"]);
  assert.match(rows[0].textContent!, /Sklep przetwarza dane.*30 dni.*90 dni/);
  const link = rows[0].querySelector("a")!;
  assert.equal(link.href, url);
  assert.equal(link.target, "_blank");
  assert.equal(link.rel, "noopener noreferrer");
  assert.doesNotMatch(target.querySelector("footer")!.textContent!, /przetwarza|90 dni/);
});

/** A panel of a shop with suggestions, for a visitor without a stored session unless `stored`. */
function suggestionPanel(t: { after(fn: () => void): void }, stored = false, texts: object = {}) {
  const panel = agentPanel(t, {
    ...agentConfig, texts: { ...agentConfig.texts, suggestions: ["Ile trwa dostawa?", " <b>Zwrot</b> "], ...texts },
  });
  if (!stored) localStorage.removeItem("bitsnap-chat:demo");
  // Dots are not the subject here: this tab has already seen the greeting.
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: window.sessionStorage });
  t.after(() => { Reflect.deleteProperty(globalThis, "sessionStorage"); });
  sessionStorage.setItem("bitsnap-chat:demo:greeted", "1");
  const group = panel.target.querySelector<HTMLElement>(".suggestions")!;
  return { ...panel, group, buttons: [...group.querySelectorAll("button")] };
}

test("a suggestion is sent at once, goes away with the first message and leaves typed text alone", async (t) => {
  const { chat, target, group, buttons } = suggestionPanel(t, true);
  const sent: Record<string, unknown>[] = [];
  globalThis.fetch = async (_url, init) => {
    if (!init?.body) return Response.json({ thread: sent.length ? { id: "th" } : null, messages: [] });
    sent.push(JSON.parse(String(init.body)));
    return Response.json({ message: { id: sent[0].client_id, author_email: "visitor", status: "pending" } });
  };
  chat.open();
  assert.equal(group.hidden, true, "a stored session may have a conversation");
  await next();
  assert.equal(group.hidden, false);
  assert.deepEqual(buttons.map((button) => button.textContent), ["Ile trwa dostawa?", "<b>Zwrot</b>"]);
  assert.equal(group.querySelector("b"), null);
  const field = target.querySelector("textarea")!;
  field.value = "Mój tekst";
  buttons[0].click();
  assert.equal(group.hidden, true);
  await next();
  assert.deepEqual(sent.map(({ body }) => body), ["Ile trwa dostawa?"]);
  assert.equal(field.value, "Mój tekst");
  assert.equal((target.getRootNode() as ShadowRoot).activeElement, field);
  assert.equal(group.hidden, true);
});

test("a new visitor sees at most four suggestions, a returning conversation none", async (t) => {
  await t.test("new", (t) => {
    const { chat, group, buttons } = suggestionPanel(t, false, { suggestions: ["a", " ", 5, "b", "c"] });
    chat.open();
    assert.equal(group.hidden, false);
    assert.deepEqual(buttons.map((button) => button.textContent), ["a", "b"], "the first four, without what is not a text");
  });
  await t.test("conversation", async (t) => {
    const { chat, group } = suggestionPanel(t, true);
    globalThis.fetch = async () => Response.json({
      thread: { id: "th" }, messages: [{ id: "a", body: "Odpowiedź", author_email: "shop" }],
    });
    chat.open();
    await next();
    assert.equal(group.hidden, true);
  });
  await t.test("none set, or not a list", (t) => {
    const { chat, group } = suggestionPanel(t, false, { suggestions: "abc" });
    chat.open();
    assert.equal(group.hidden, true);
  });
});

test("suggestions wait for the greeting and do not follow a clicked proactive message", (t) => {
  const { chat, group } = suggestionPanel(t);
  sessionStorage.removeItem("bitsnap-chat:demo:greeted");
  chat.open();
  assert.equal(group.hidden, true, "dots");
  chat.close();
  chat.open();
  assert.equal(group.hidden, false);
  chat.open({ message: "Masz pytanie o rozmiar?" });
  assert.equal(group.hidden, true);
});

test("the corners follow the shop's branding, and a chat without a radius keeps its own", (t) => {
  setup(t);
  const corners = (radius?: unknown) => {
    const root = document.body.appendChild(document.createElement("div")).attachShadow({ mode: "open" });
    const target = root.appendChild(document.createElement("div"));
    mount({
      protocol: PROTOCOL, root, target, config: { ...config, look: { ...config.look, radius: radius as number } }, locale: "pl",
      projectKey: "demo", apiOrigin: config.challengeOrigin, close() {}, clearBadge() {},
    });
    return target.querySelector<HTMLElement>(".chat")!.style.getPropertyValue("--corners");
  };
  assert.equal(corners(0), "0");
  assert.equal(corners(6), "0.5");
  assert.equal(corners(12), "1");
  assert.equal(corners(48), "1.5");
  for (const wrong of [undefined, null, -4, Number.NaN, "0;}"]) assert.equal(corners(wrong), "", String(wrong));
});

test("no corner of the chat is fixed, or a shop with sharp corners would get a round one", async () => {
  const { styles } = await import("./panel/styles");
  const { styles: message } = await import("./message/styles");
  const fixed = [...(styles + message).matchAll(/([^{}]*)\{[^{}]*border-radius:([^;}]*)/g)]
    .filter(([, selector, value]) => !value.includes("--corners") && value !== "0" && !selector.includes("dots i"));
  assert.deepEqual(fixed.map(([rule]) => rule), []);
});

test("the privacy notice links nothing without a safe address", (t) => {
  const { chat, target } = agentPanel(t, { ...agentConfig, privacyUrl: "javascript:alert(1)" });
  globalThis.fetch = async () => Response.json({ thread: null });
  chat.open();
  assert.match(target.querySelector('[data-id="privacy"]')!.textContent!, /90 dni/);
  assert.equal(target.querySelector('[data-id="privacy"] a'), null);
});

for (const end of ["answer", "silence", "handoff", "backoff", "late answer", "late handoff", "another question"] as const) {
  test("AI wait feedback is bounded and follows the actual thread outcome: " + end, async (t) => {
    const { chat, target, send } = agentPanel(t);
    const timers = new Map<number, { run: () => void; delay: number }>();
    let timerId = 0;
    window.setTimeout = (run: () => void, delay = 0) => {
      timers.set(++timerId, { run, delay });
      return timerId;
    };
    window.clearTimeout = (id: number) => { timers.delete(id); };
    const elapsed = performance.now;
    let passed = 0;
    performance.now = () => elapsed.call(performance) + passed;
    t.after(() => { performance.now = elapsed; });
    const tick = async (ms: number) => {
      passed += ms;
      const match = [...timers.entries()].find(([, timer]) => timer.delay === ms);
      assert.ok(match, "expected timer " + ms + ", got " + [...timers.values()].map(({ delay }) => delay));
      timers.delete(match[0]);
      match[1].run();
      await next();
    };
    let sent = false;
    let done = false;
    let delayed = false;
    globalThis.fetch = async (_url, init) => {
      if (init?.body) {
        const id = sent ? "mine2" : "mine";
        sent = true;
        return Response.json({ message: { id } }, { status: 202 });
      }
      if (done && end === "backoff") return Response.json({ error: "rate_limited", retry_after: 25 }, { status: 429 });
      const messages = [{ id: "prior", author_email: "shop", body: "Poprzednia odpowiedź" }];
      if (sent) messages.push({ id: "mine", author_email: "me", body: "Pytanie" });
      if ((done && end === "answer") || (delayed && end === "late answer")) messages.push({ id: "reply", author_email: "shop", body: "Odpowiedź" });
      return Response.json({ thread: { id: "th", agent_paused: (done && end === "handoff") || (delayed && end === "late handoff") }, messages });
    };
    chat.open();
    await next();
    const field = target.querySelector("textarea")!;
    field.value = "Pytanie";
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
    send();
    await next();
    const status = target.querySelector<HTMLElement>(".reply-status")!;
    assert.equal(status.hidden, false);
    assert.equal(status.parentElement?.getAttribute("role"), "status");
    assert.match(status.textContent!, /Czekamy/);
    await tick(2000);
    assert.match(status.textContent!, /Czekamy/);
    done = true;
    await tick(2000);
    if (end === "backoff") {
      assert.ok([...timers.values()].some(({ delay }) => delay === 25000));
      return;
    }
    if (end !== "answer" && end !== "handoff") {
      await tick(4000);
      assert.equal(status.querySelector(".typing-dots"), null, "waiting alone must not claim the AI is typing");
      await tick(45000);
      assert.equal(status.hidden, false);
      assert.match(status.textContent!, /Odpowiedź jeszcze nie dotarła/);
      assert.equal(status.querySelector(".typing-dots"), null);
      assert.equal(target.querySelector(".responder")!.textContent, "Asystent AI");
      assert.equal(target.querySelector<HTMLButtonElement>(".handoff")!.hidden, false);
      await tick(4000);
      assert.match(status.textContent!, /Odpowiedź jeszcze nie dotarła/);
      assert.equal(timers.size, 1);
      delayed = true;
      if (end === "another question") {
        field.value = "Drugie pytanie";
        field.dispatchEvent(new window.Event("input", { bubbles: true }));
        send();
        await next();
        assert.match(status.textContent!, /Czekamy/);
        assert.equal(status.querySelector(".typing-dots"), null, "waiting alone must not claim the AI is typing");
        await tick(2000);
        return;
      }
      await tick(10000);
    }
    const transferred = end === "handoff" || end === "late handoff";
    assert.equal(status.hidden, !transferred && end !== "silence");
    if (transferred) assert.match(status.textContent!, /Odpowiedź zobaczysz tutaj/);
    if (end === "silence") assert.match(status.textContent!, /Odpowiedź jeszcze nie dotarła/);
    assert.equal(timers.size, 1);
    await tick(10000);
  });
}

test("the file picker exposes limits and upload cancellation keeps a retryable draft", async (t) => {
  const { chat, target, choose, send } = agentPanel(t);
  const ids: string[] = [];
  globalThis.fetch = async (_url, init) => {
    if (!(init?.body instanceof FormData)) return Response.json({ thread: { id: "th" } });
    ids.push(String(init.body.get("client_id")));
    if (ids.length === 1) {
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    }
    return acceptedUpload(init.body);
  };
  chat.open();
  await next();
  target.querySelector<HTMLButtonElement>(".attach")!.click();
  assert.equal(target.querySelector<HTMLElement>("#bchat-types")!.hidden, false);
  assert.match(target.querySelector("#bchat-types")!.textContent!, /10 MB/);
  choose(new File(["test"], "wymiary.txt", { type: "text/plain" }));
  send();
  await next();
  const upload = target.querySelector<HTMLElement>(".upload")!;
  assert.equal(upload.hidden, false);
  assert.ok(target.querySelector('.receipt[data-state=sending] svg circle'));
  upload.querySelector("button")!.click();
  await next();
  assert.equal(upload.hidden, true);
  assert.equal(target.querySelector(".row.own"), null, "an ambiguous upload has no false failure or retry row");
  assert.match(target.querySelector(".send-error")!.textContent!, /Przerwano/);
  assert.equal(target.querySelector(".attached b")!.textContent, "wymiary.txt");
  send();
  await next();
  assert.equal(ids.length, 2);
  assert.equal(ids[0], ids[1]);
});

for (const mode of [
  "cancel", "timeout", "new text", "new file", "offline", "lost JSON", "wrong id", "wrong key",
  "server timeout", "gateway failure", "rejection",
] as const) {
  test("first upload persists only after confirmation: " + mode, async (t) => {
    const { chat, target, choose, send } = agentPanel(t);
    const key = "bitsnap-chat:demo";
    localStorage.removeItem(key);
    let id = "";
    let confirmed = false;
    let timeout: (() => void) | undefined;
    let retryPoll: (() => void) | undefined;
    const schedule = window.setTimeout.bind(window);
    window.setTimeout = (run: () => void, delay = 0) => {
      if (delay === 45000) timeout = run;
      else if (delay === 20000) retryPoll = run;
      else return schedule(run, delay);
      return 999;
    };
    let token: string | null = null;
    globalThis.fetch = async (url, init) => {
      if (String(url).endsWith("/sessions")) return Response.json(record, { status: 201 });
      if (init?.body instanceof FormData) {
        id = String(init.body.get("client_id"));
        if (mode === "offline") throw new TypeError("disconnected after POST");
        if (mode === "lost JSON") return new Response('{"message":', { status: 202 });
        if (mode === "wrong id" || mode === "wrong key") return Response.json({
          message: { id: mode === "wrong id" ? "another" : id, author_email: "visitor",
            attachment_key: mode === "wrong key" ? "invalid" : "lc_" + "a".repeat(32) },
        }, { status: 202 });
        if (mode === "server timeout") return new Response(null, { status: 408 });
        if (mode === "gateway failure") return new Response(null, { status: 502 });
        if (mode === "rejection") return Response.json({ error: "invalid_file" }, { status: 422 });
        return new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        });
      }
      token = new Headers(init?.headers).get("Authorization");
      if (mode === "offline" && !confirmed) throw new TypeError("still offline");
      const own = { id, author_email: "v-6162@visitor.invalid", body: "Wymiary", attachment_key: "lc_" + "a".repeat(32), attachment_name: "wymiary.txt" };
      return Response.json({
        thread: { id: "th" },
        messages: confirmed ? [own] : [{ ...own, id: "unrelated" }, { ...own, author_email: "shop" }],
      });
    };
    chat.open({ seen: true });
    const field = target.querySelector("textarea")!;
    field.value = "Wymiary";
    choose(new File(["test"], "wymiary.txt", { type: "text/plain" }));
    send();
    const frame = target.querySelector("iframe")!;
    window.dispatchEvent(new window.MessageEvent("message", {
      source: frame.contentWindow, origin: config.challengeOrigin,
      data: { type: "bitsnap:turnstile", action: "live_chat_start", attempt: new URL(frame.src).searchParams.get("attempt"),
        formContext: config.captchaContext, token: "proof" },
    }));
    await next();
    assert.ok(id);
    if (mode === "timeout") timeout!();
    else if (mode === "cancel" || mode === "new text" || mode === "new file") {
      target.querySelector<HTMLButtonElement>(".upload button")!.click();
    }
    await next();
    if (mode === "rejection") {
      assert.equal(token, null, "an explicit rejection must not trigger polling");
      assert.match(target.querySelector(".send-error")!.textContent!, /Nie można przesłać/);
      confirmed = true;
      chat.close();
      chat.open();
      await next();
      assert.equal(localStorage.getItem(key), null);
      assert.equal(target.querySelector(".attached b")!.textContent, "wymiary.txt");
      return;
    }
    assert.equal(token, "Bearer bvis_mock");
    assert.equal(localStorage.getItem(key), null);
    assert.equal(target.querySelector(".attached b")!.textContent, "wymiary.txt");
    assert.equal(field.value, "Wymiary");
    const edited = mode === "new text" || mode === "offline";
    if (edited) {
      field.value = "Drugie pytanie";
      field.dispatchEvent(new window.Event("input", { bubbles: true }));
    }
    const replaced = mode === "new file" || mode === "lost JSON";
    if (replaced) choose(new File(["next"], "nowy.txt", { type: "text/plain" }));
    confirmed = true;
    if (mode === "offline") {
      assert.ok(retryPoll, "network recovery must not require closing the chat");
      retryPoll();
    } else {
      chat.close();
      chat.open();
    }
    await next();
    assert.equal(JSON.parse(localStorage.getItem(key)!).token, record.token);
    assert.equal(field.value, edited ? "Drugie pytanie" : replaced ? "Wymiary" : "");
    assert.equal(target.querySelector(".attached b")!.textContent, replaced ? "nowy.txt" : "");
    assert.equal(target.querySelector(".send-error")!.textContent, "");
    chat.close();

    token = null;
    const root = document.body.appendChild(document.createElement("div")).attachShadow({ mode: "open" });
    const fresh = root.appendChild(document.createElement("div"));
    const reloaded = mount({
      protocol: PROTOCOL, root, target: fresh, config: agentConfig, locale: "pl", projectKey: "demo",
      apiOrigin: config.challengeOrigin, close() {}, clearBadge() {},
    })!;
    reloaded.open();
    await next();
    assert.equal(token, "Bearer bvis_mock");
    assert.equal(fresh.querySelectorAll(".download").length, 1);
    reloaded.close();
  });
}

const threadID = "ec565ce6-8618-4581-9e37-62f691f91d51";
const customerID = "36e6c6d3-094e-423e-b7f2-4feb11af32bc";
const shopID = "b9c77325-5234-4dfa-9d6d-6254d0c45fa1";
const otherID = "2f6d6929-91ce-441a-932c-c2d70c096385";
const stored = { id: customerID, body: "Dzień dobry", created_at: "2026-12-23T12:15:00Z", author_email: "v-1@visitor.invalid" };

function activityClock() {
  const timers = new Map<number, { run: () => void; delay: number }>();
  let seq = 0;
  window.setTimeout = (run: () => void, delay = 0) => {
    timers.set(++seq, { run, delay });
    return seq;
  };
  window.clearTimeout = (id: number) => { timers.delete(id); };
  return {
    timers,
    async tick(delay: number) {
      const match = [...timers.entries()].find(([, timer]) => delay === timer.delay || (delay === 3500 && Math.abs(timer.delay - delay) < 10));
      assert.ok(match, "expected " + delay + ", got " + [...timers.values()].map(({ delay }) => delay));
      timers.delete(match[0]);
      match[1].run();
      await next();
    },
  };
}

test("visitor receipts advance independently, survive stale snapshots and respect the sender side", async (t) => {
  const { chat, target } = agentPanel(t, config);
  const { tick } = activityClock();
  const receipts: Record<string, string> = { [customerID]: "delivered" };
  const requests: RequestInit[] = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/activity")) {
      requests.push(init!);
      return Response.json({ statuses: receipts, latest_id: shopID, typing: "staff" });
    }
    return Response.json({ thread: { id: threadID, activity: true }, messages: [
      { ...stored, status: "sent" },
      { ...stored, id: otherID, status: "read", attachment_name: "a.pdf", attachment_key: "lc_" + "a".repeat(32) },
      { id: shopID, author_email: "shop", body: "Hej!" },
    ] });
  };
  chat.open();
  await next();
  const state = target.querySelector<HTMLElement>(".receipt")!;
  assert.match(state.textContent!, /Wysłano · \d\d:\d\d/);
  assert.equal(state.dataset.state, "sent");
  assert.equal(state.querySelector("svg")?.getAttribute("aria-hidden"), "true");
  assert.equal(target.querySelectorAll(".receipt").length, 2);
  const announcement = target.querySelector(".receipt-status")!.firstChild;
  assert.match(announcement!.textContent!, /Przeczytano/);
  assert.equal(target.querySelectorAll(".receipt")[1]!.getAttribute("data-state"), "read");
  await tick(60);
  assert.equal(requests[0]?.method, "POST");
  assert.equal(new Headers(requests[0]?.headers).get("Authorization"), "Bearer " + record.token);
  assert.equal(new Headers(requests[0]?.headers).get("X-Bitsnap-Project"), "18");
  assert.deepEqual(JSON.parse(String(requests[0]?.body)), { delivered: [shopID], watch: [customerID] });
  assert.match(state.textContent!, /Dostarczono/);
  assert.equal(target.querySelector(".receipt-status")!.firstChild, announcement, "older ticks are silent");
  assert.match(target.querySelector(".reply-status")!.textContent!, /Obsługa pisze/);
  receipts[customerID] = "read";
  await tick(1750);
  assert.match(state.textContent!, /Przeczytano/);
  assert.equal(target.querySelector(".receipt"), state);
  receipts[customerID] = "sent";
  await tick(10000);
  await tick(1750);
  assert.equal(state.dataset.state, "read");
  assert.deepEqual(JSON.parse(String(requests.at(-1)?.body)), {});
});

test("receipts cover only received shop messages and focused visible bubbles, including earlier pages", async (t) => {
  const { chat, target } = agentPanel(t);
  const { tick } = activityClock();
  const changes: Record<string, string[]>[] = [];
  let focused = false;
  document.hasFocus = () => focused;
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/activity")) {
      changes.push(JSON.parse(String(init?.body)));
      return Response.json({ statuses: {}, latest_id: "" });
    }
    if (String(url).includes("before=")) return Response.json({ messages: [
      { id: otherID, author_email: "shop", body: "Wcześniejsza", created_at: "2026-12-23T11:00:00Z" },
    ] });
    return Response.json({ thread: { id: threadID, activity: true }, has_more: true, messages: [
      stored,
      { id: shopID, author_email: "shop", agent: true, body: "Odpowiedź", created_at: "2026-12-23T12:30:00Z" },
      { id: crypto.randomUUID(), author_email: "system", system: true, body: "System" },
      { id: crypto.randomUUID(), author_email: "shop", deleted: true },
    ] });
  };
  chat.open();
  await next();
  const scroll = target.querySelector<HTMLElement>(".scroll")!;
  const box = (y: number) => new window.DOMRect(10, y, 150, 100);
  scroll.getBoundingClientRect = () => box(0);
  const shop = target.querySelector<HTMLElement>(`[data-id="${shopID}"] .bubble`)!;
  shop.getBoundingClientRect = () => box(0);
  await tick(60);
  assert.deepEqual(changes[0], { delivered: [shopID], watch: [customerID] });
  focused = true;
  shop.getBoundingClientRect = () => box(-80);
  window.dispatchEvent(new window.Event("focus"));
  await tick(1750);
  assert.deepEqual(changes[1], { watch: [customerID] });
  shop.getBoundingClientRect = () => box(20);
  scroll.dispatchEvent(new window.Event("scroll"));
  await tick(60);
  assert.deepEqual(changes[2], { read: [shopID], watch: [customerID] });
  target.querySelector<HTMLButtonElement>(".older")!.click();
  await next();
  target.querySelector<HTMLElement>(`[data-id="${otherID}"] .bubble`)!.getBoundingClientRect = () => box(0);
  await tick(60);
  assert.deepEqual(changes[3], { read: [otherID], watch: [customerID] });
  await tick(1750);
  assert.deepEqual(changes[4], { watch: [customerID] });
});

test("typing transmits booleans only and clears on blur, inactivity, submit and close", async (t) => {
  const { chat, target, send } = agentPanel(t);
  const { tick } = activityClock();
  const changes: unknown[] = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/activity")) {
      changes.push(JSON.parse(String(init?.body)));
      return Response.json({ statuses: {}, latest_id: customerID });
    }
    if (String(url).endsWith("/messages")) return Response.json({ message: { id: otherID } }, { status: 202 });
    return Response.json({ thread: { id: threadID, activity: true }, messages: [{ ...stored, status: "read" }] });
  };
  chat.open();
  await next();
  const field = target.querySelector("textarea")!;
  function input(value: string) {
    field.focus();
    field.value = value;
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
  }
  input("Pr");
  input("Prywatna treść");
  await tick(60);
  field.blur();
  await tick(60);
  input("Przykład");
  await tick(60);
  await tick(2500);
  await tick(60);
  input("Kolejne pytanie");
  await tick(60);
  send();
  await tick(60);
  input("Ostatnia");
  await tick(60);
  chat.close();
  assert.deepEqual(changes, [true, false, true, false, true, false, true, false].map(typing => ({ typing })));
});

test("AI dots need server confirmation, expire when offline, and refresh a new reply immediately", async (t) => {
  const { chat, target } = agentPanel(t);
  const { tick, timers } = activityClock();
  let failed = false;
  let answered = false;
  globalThis.fetch = async (url) => {
    if (String(url).endsWith("/activity")) {
      if (failed) throw Error("offline");
      return Response.json({ statuses: {}, typing: answered ? "" : "agent", latest_id: answered ? shopID : customerID });
    }
    return Response.json({ thread: { id: threadID, activity: true }, messages: [
      stored, ...(answered ? [{ id: shopID, author_email: "shop", agent: true, body: "Odpowiedź" }] : []),
    ] });
  };
  chat.open();
  await next();
  assert.equal(target.querySelector(".reply-status .typing-dots"), null);
  await tick(60);
  assert.ok(target.querySelector(".reply-status .typing-dots"));
  assert.match(target.querySelector(".reply-status")!.textContent!, /Asystent AI pisze/);
  failed = true;
  await tick(1750);
  await tick(5000);
  assert.equal(target.querySelector(".reply-status .typing-dots"), null);
  failed = false;
  answered = true;
  await tick(1750 * 2);
  assert.equal(target.querySelector(`[data-id="${shopID}"] .bubble`)?.textContent, "Odpowiedź");
  chat.close();
  assert.equal(timers.size, 0);
});

test("closing the panel cancels activity and ignores stale statuses, typing and callbacks", async (t) => {
  const { chat, target } = agentPanel(t);
  const { tick, timers } = activityClock();
  let release!: (response: Response) => void;
  let signal: AbortSignal | undefined;
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/activity")) {
      signal = init?.signal ?? undefined;
      return new Promise(resolve => { release = resolve; });
    }
    return Response.json({ thread: { id: threadID, activity: true }, messages: [stored] });
  };
  chat.open();
  await next();
  await tick(60);
  chat.close();
  assert.equal(signal?.aborted, true);
  release(Response.json({ typing: "staff", statuses: { [customerID]: "read" } }));
  await next();
  assert.equal(target.querySelector(".receipt")?.getAttribute("data-state"), "sent");
  assert.equal(target.querySelector(".reply-status .typing-dots"), null);
  assert.equal(timers.size, 0);
});

test("a hidden tab stops typing, keeps confirmed ticks and waits for support before resuming activity", async (t) => {
  const { chat, target } = agentPanel(t, config);
  const { tick, timers } = activityClock();
  const updates: unknown[] = [];
  let activity = true;
  let status: string | undefined;
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/activity")) {
      updates.push(JSON.parse(String(init?.body)));
      return Response.json({ typing: "staff", statuses: { [customerID]: "read" } });
    }
    return Response.json({ thread: { id: threadID, activity }, messages: [{ ...stored, status }] });
  };
  chat.open();
  await next();
  const field = target.querySelector("textarea")!;
  field.focus();
  field.value = "Pytanie";
  field.dispatchEvent(new window.Event("input", { bubbles: true }));
  await tick(60);
  assert.ok(target.querySelector(".reply-status .typing-dots"));
  function visibility(value: string) {
    Object.defineProperty(document, "visibilityState", { value });
    document.dispatchEvent(new window.Event("visibilitychange"));
  }
  visibility("hidden");
  assert.equal(target.querySelector(".reply-status .typing-dots"), null);
  assert.equal(target.querySelector(".receipt")?.getAttribute("data-state"), "read");
  assert.equal(timers.size, 0);
  activity = false;
  visibility("visible");
  await tick(0);
  assert.match(target.querySelector(".receipt")!.textContent!, /Przeczytano/);
  field.dispatchEvent(new window.Event("input", { bubbles: true }));
  status = "sent";
  await tick(10000);
  assert.match(target.querySelector(".receipt")!.textContent!, /Przeczytano/);
  assert.deepEqual(updates, [{ typing: true, watch: [customerID] }, { typing: false }]);
  assert.deepEqual([...timers.values()].map(item => item.delay), [10000]);
  chat.close();
  activity = true;
  status = "delivered";
  chat.open();
  await next();
  assert.match(target.querySelector(".receipt")!.textContent!, /Przeczytano/);
  await tick(60);
  assert.deepEqual(updates.at(-1), {}, "an already read message needs no watch");
  chat.close();
});

test("preserving confirmed receipts requires the same thread, author and visitor session", async (t) => {
  const { chat, target } = agentPanel(t, config);
  const { tick } = activityClock();
  let thread = threadID;
  let author = stored.author_email;
  let status = "delivered";
  let token = "";
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/identify")) {
      return Response.json({ ...record, token: "bvis_new", identity: { email: "new@example.test" } });
    }
    token = new Headers(init?.headers).get("Authorization")!;
    return Response.json({ thread: { id: thread }, messages: [{ ...stored, author_email: author, status }] });
  };
  const state = () => target.querySelector(".receipt")?.getAttribute("data-state");
  chat.open();
  await next();
  assert.equal(state(), "delivered");
  status = "sent";
  await tick(10000);
  assert.equal(state(), "delivered");
  author = "v-2@visitor.invalid";
  await tick(10000);
  assert.equal(state(), "sent");
  status = "read";
  await tick(10000);
  assert.equal(state(), "read");
  thread = otherID;
  status = "sent";
  await tick(10000);
  assert.equal(state(), "sent");
  status = "read";
  await tick(10000);
  assert.equal(state(), "read");
  status = "sent";
  target.querySelector<HTMLInputElement>("#bchat-email")!.value = "new@example.test";
  target.querySelector<HTMLButtonElement>(".email-card button")!.click();
  await next();
  assert.equal(token, "Bearer bvis_new");
  assert.equal(state(), "sent");
  chat.close();
});

test("long conversations rotate watched messages and batch deliveries within the server limit", async (t) => {
  const { chat } = agentPanel(t, config);
  const { tick } = activityClock();
  const mine = Array.from({ length: 53 }, () => crypto.randomUUID());
  const incoming = Array.from({ length: 52 }, () => crypto.randomUUID());
  const updates: { watch: string[]; delivered: string[] }[] = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/activity")) {
      updates.push(JSON.parse(String(init?.body)));
      return Response.json({ statuses: {} });
    }
    return Response.json({ thread: { id: threadID, activity: true }, messages: [
      ...mine.map(id => ({ ...stored, id })),
      ...incoming.map(id => ({ ...stored, id, author_email: "shop" })),
    ] });
  };
  chat.open();
  await next();
  await tick(60);
  await tick(1750);
  assert.deepEqual(updates.map(item => [item.watch.length, item.delivered.length]), [[50, 50], [3, 2]]);
  assert.deepEqual(updates.flatMap(item => item.watch), [...mine].reverse());
  assert.deepEqual(updates.flatMap(item => item.delivered), incoming);
  chat.close();
});

test("the clock starts on click, keeps its timestamp after rejection and reuses the same row on retry", async (t) => {
  const { chat, target, send } = agentPanel(t, config);
  const { tick } = activityClock();
  const now = Date.now;
  let elapsed = 0;
  Date.now = () => now() + elapsed;
  t.after(() => { Date.now = now; });
  let release!: (response: Response) => void;
  let confirmed = false;
  const ids: string[] = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/messages")) {
      ids.push(JSON.parse(String(init?.body)).client_id);
      return new Promise(resolve => { release = resolve; });
    }
    return Response.json({ thread: { id: threadID }, messages: confirmed ? [{ ...stored, id: ids[0] }] : [] });
  };
  chat.open();
  await next();
  const field = target.querySelector("textarea")!;
  field.value = stored.body;
  field.dispatchEvent(new window.Event("input", { bubbles: true }));
  send();
  const row = target.querySelector<HTMLElement>(".row.own")!;
  const bubble = row.querySelector(".bubble");
  const receipt = row.querySelector(".receipt")!;
  const label = receipt.firstChild;
  assert.equal(row.dataset.id, ids[0]);
  assert.equal(bubble!.textContent, stored.body);
  assert.ok(receipt.querySelector("svg circle"));
  assert.match(receipt.textContent!, /^Wysyłanie… · \d\d:\d\d$/);
  const stamp = receipt.textContent!.slice(-5);
  const region = target.querySelector(".receipt-status")!;
  assert.equal(region.getAttribute("role"), "status");
  assert.equal(region.getAttribute("aria-atomic"), "true");
  assert.equal(target.querySelector("[role=log]")!.getAttribute("aria-relevant"), "additions");
  assert.equal(target.querySelector("[role=log] [aria-live]"), null);
  assert.equal(region.textContent, "Twoja ostatnia wiadomość · Wysyłanie… · " + stamp);
  elapsed += 62_000;
  await tick(10000);
  assert.equal(receipt.getAttribute("data-state"), "sending", "the queue timeout starts after acceptance");
  release(Response.json({ error: "unavailable" }, { status: 503 }));
  await next();
  assert.equal(field.value, stored.body);
  assert.equal(receipt.textContent, "Nie wysłano · " + stamp);
  assert.equal(region.textContent, "Twoja ostatnia wiadomość · Nie wysłano · " + stamp);
  assert.equal(target.querySelectorAll(".retry").length, 1);
  field.value = "Kolejny szkic";
  field.dispatchEvent(new window.Event("input", { bubbles: true }));
  const retry = target.querySelector<HTMLButtonElement>(".retry")!;
  retry.click();
  retry.click();
  assert.deepEqual(ids, [ids[0], ids[0]]);
  assert.equal(target.querySelectorAll(".row.own").length, 1);
  assert.equal(target.querySelector(".retry"), null);
  assert.notEqual(receipt.textContent!.slice(-5), stamp);
  release(Response.json({ message: { id: ids[0], status: "pending" } }, { status: 202 }));
  await next();
  confirmed = true;
  await tick(10000);
  assert.equal(field.value, "Kolejny szkic");
  assert.equal(target.querySelector(".row.own"), row);
  assert.equal(row.querySelector(".bubble"), bubble);
  assert.equal(row.querySelector(".receipt")?.firstChild, label);
  assert.equal(receipt.getAttribute("data-state"), "sent");
  assert.match(region.textContent!, /Wysłano/);
});

for (const outcome of ["success", "failure", "other thread", "expired session", "file"] as const) {
  test("a poll that wins the race against the POST never produces a second row: " + outcome, async (t) => {
    const { chat, target, choose, send } = agentPanel(t);
    const { tick } = activityClock();
    let release!: (response: Response) => void;
    let id = "";
    globalThis.fetch = async (url, init) => {
      if (init?.body) {
        id = init.body instanceof FormData ? String(init.body.get("client_id")) : JSON.parse(String(init.body)).client_id;
        return new Promise(resolve => { release = resolve; });
      }
      if (id && outcome === "expired session") return Response.json({ error: "invalid_token" }, { status: 401 });
      if (id && outcome === "other thread") return Response.json({ thread: { id: otherID }, messages: [] });
      const attachment = outcome === "file" ? { attachment_key: "lc_" + "a".repeat(32), attachment_name: "a.pdf" } : {};
      return Response.json({ thread: { id: threadID }, messages: id ? [{ ...stored, ...attachment, id, status: "read" }] : [] });
    };
    chat.open();
    await next();
    const field = target.querySelector("textarea")!;
    field.value = stored.body;
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
    if (outcome === "file") choose(new File(["doc"], "a.pdf", { type: "application/pdf" }));
    send();
    assert.ok(target.querySelector(".receipt svg circle"));
    field.value = "Kolejna wiadomość";
    await tick(10000);
    const stale = outcome === "expired session" || outcome === "other thread";
    const receipt = target.querySelector(".receipt");
    assert.equal(receipt?.getAttribute("data-state"), stale ? undefined : "read");
    release(outcome === "failure" || outcome === "file" ? new Response("", { status: 503 })
      : Response.json({ message: { id, status: "pending" } }, { status: 202 }));
    await next();
    assert.equal(target.querySelector(".receipt"), receipt);
    assert.equal(target.querySelectorAll(".row.own").length, stale ? 0 : 1);
    assert.equal(target.querySelector(".retry"), null);
    assert.equal(target.querySelector(".send-error")!.textContent, "");
    assert.equal(field.value, "Kolejna wiadomość");
    if (outcome === "file") {
      assert.equal(target.querySelectorAll(".download").length, 1);
      assert.equal(target.querySelector(".attached b")!.textContent, "");
    }
    if (outcome === "expired session") assert.equal(localStorage.getItem("bitsnap-chat:demo"), null);
  });
}

for (const mode of ["remove", "replace", "keep"] as const) {
  test("a session failure leaves file retry solely with the visible composer: " + mode, async (t) => {
    const { chat, target, choose, send } = agentPanel(t);
    localStorage.removeItem("bitsnap-chat:demo");
    let sessions = 0;
    const posted: (FormData | string)[] = [];
    globalThis.fetch = async (url, init) => {
      if (String(url).endsWith("/sessions")) {
        if (++sessions === 1) {
          if (mode === "remove") throw new TypeError("disconnected before upload");
          return Response.json({ error: "unavailable" }, { status: 503 });
        }
        return Response.json(record, { status: 201 });
      }
      if (init?.body instanceof FormData || typeof init?.body === "string") {
        posted.push(init.body);
        return acceptedUpload(init.body);
      }
      return Response.json({ thread: null });
    };
    function verify() {
      const frame = target.querySelector("iframe")!;
      window.dispatchEvent(new window.MessageEvent("message", {
        source: frame.contentWindow, origin: config.challengeOrigin,
        data: { type: "bitsnap:turnstile", action: "live_chat_start", attempt: new URL(frame.src).searchParams.get("attempt"),
          formContext: config.captchaContext, token: "proof" },
      }));
    }
    chat.open({ seen: true });
    const field = target.querySelector("textarea")!;
    field.value = "Proszę o pomoc";
    choose(new File(["private"], "prywatny.pdf", { type: "application/pdf" }));
    assert.match(target.querySelector("#bchat-disclosure")!.textContent!, /AI/);
    send();
    const id = target.querySelector<HTMLElement>(".row.own")!.dataset.id;
    verify();
    await next();
    assert.equal(posted.length, 0);
    assert.equal(target.querySelector(".row.own"), null);
    assert.equal(target.querySelector(".retry"), null);
    assert.equal(target.querySelector(".attached b")!.textContent, "prywatny.pdf");
    assert.equal(field.value, "Proszę o pomoc");
    if (mode !== "keep") {
      target.querySelector<HTMLButtonElement>(".attached button")!.click();
      assert.equal(target.querySelector("#bchat-disclosure")!.textContent, "");
      if (mode === "replace") {
        choose(new File(["public"], "rama.png", { type: "image/png" }));
        assert.match(target.querySelector("#bchat-disclosure")!.textContent!, /tylko obsługa/);
      }
      assert.equal(target.querySelector(".retry"), null);
      assert.ok(!target.innerHTML.includes("prywatny.pdf"));
    }
    send();
    verify();
    await next();
    assert.equal(posted.length, 1);
    const submitted = posted[0]!;
    if (mode === "remove") {
      assert.equal(typeof submitted, "string");
      assert.equal(JSON.parse(String(submitted)).body, "Proszę o pomoc");
      assert.notEqual(JSON.parse(String(submitted)).client_id, id);
    } else {
      assert.ok(submitted instanceof FormData);
      assert.equal((submitted.get("file") as File).name, mode === "keep" ? "prywatny.pdf" : "rama.png");
      assert.equal(submitted.get("analysis"), String(mode === "keep"));
      assert.equal(submitted.get("client_id") === id, mode === "keep");
    }
  });
}

// ---- Replies that wait behind typing dots ----

/** An open panel with a hand-moved clock and a server whose thread the test edits. */
async function livePanel(t: { after(fn: () => void): void }, { stored: withSession = true, messages = [] as object[], page: hosted = false } = {}) {
  let close = () => {};
  t.after(() => close());
  const page = setupChatPage(t);
  const server = { thread: { id: threadID } as object | null, messages, activity: [] as { read?: string[] }[], typing: "", rename: "", posted: [] as string[], fail: false };
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    if (server.fail) throw new TypeError("offline");
    if (String(url).endsWith("/sessions")) return Response.json(record, { status: 201 });
    if (String(url).endsWith("/activity")) {
      server.activity.push(JSON.parse(String(init?.body)));
      return Response.json({ statuses: {}, typing: server.typing });
    }
    if (String(url).includes("before=")) return Response.json({ messages: [shopMessage("older", "Dawna")] });
    if (init?.body) {
      const id = server.rename || JSON.parse(String(init.body)).client_id;
      server.posted.push(id);
      return Response.json({ message: { id } }, { status: 202 });
    }
    return Response.json({ thread: server.thread, messages: server.messages, has_more: server.messages.length > 0 });
  }) as typeof fetch;
  if (withSession && !hosted) localStorage.setItem("bitsnap-chat:demo", JSON.stringify(record));
  const root = document.body.appendChild(document.createElement("div")).attachShadow({ mode: "open" });
  const target = root.appendChild(document.createElement("div"));
  const chat = mount({
    protocol: PROTOCOL, root, target, config: { ...agentConfig, texts: { ...agentConfig.texts, greeting: "" } }, locale: "pl", projectKey: "demo",
    apiOrigin: config.challengeOrigin, close() {}, clearBadge() {},
    ...(hosted && { mode: "page" as const, session: record }),
  })!;
  close = chat.close;
  chat.open({ seen: true });
  await flush();
  const row = (id: string) => target.querySelector<HTMLElement>(`[data-id="${id}"]`);
  return {
    page, server, chat, target, row,
    seen: () => localStorage.getItem("bitsnap-chat:demo:seen"),
    dots: () => target.querySelectorAll(".typing-dots").length,
    async pass(ms: number) { page.advance(ms); await flush(); },
    async send(body = "Pytanie") {
      const field = target.querySelector("textarea")!;
      field.value = body;
      field.dispatchEvent(new page.win.Event("input", { bubbles: true }));
      target.querySelector<HTMLButtonElement>(".composer [type=submit]")!.click();
      // Taken before the server answers: the row must stay this node.
      const row = [...target.querySelectorAll<HTMLElement>(".row.own")].at(-1)!;
      await flush();
      return row;
    },
    /** The panel asks for the thread at once, as after a return to the tab. */
    async poll() {
      document.dispatchEvent(new page.win.Event("visibilitychange"));
      page.advance(0);
      await flush();
    },
  };
}
const shopMessage = (id: string, body = "Odpowiedź", rest = {}) => ({ id, author_email: "shop", agent: true, body, created_at: "2026-12-23T12:30:00Z", ...rest });
const ownMessage = (id: string, body = "Pytanie") => ({ ...stored, id, body });

for (const reduced of [false, true]) {
  test("an instant reply waits behind dots for at least 500 ms" + (reduced ? ", also with reduced motion, which only drops the animation" : ", then enters once"), async (t) => {
    const { page, server, row, pass, send, poll, seen, dots, target, chat } = await livePanel(t, { messages: [shopMessage("prior", "Dawna")] });
    page.media.reduced = reduced;
    server.thread = { id: threadID, activity: true };
    document.hasFocus = () => true;
    const box = () => new page.win.DOMRect(10, 0, 150, 100);
    page.win.Element.prototype.getBoundingClientRect = box;
    await poll();
    await pass(60);
    assert.equal(row("prior")!.classList.contains("entering"), false, "history does not move");
    const own = await send();
    assert.equal(own.classList.contains("entering"), !reduced);
    assert.equal(own.querySelector(".bubble")!.textContent, "Pytanie");
    server.messages = [...server.messages, ownMessage(own.dataset.id!), shopMessage(shopID)];
    await pass(50);
    await poll();
    const typing = row("typing-reply")!;
    assert.equal(typing.getAttribute("aria-hidden"), "true");
    assert.equal(typing.querySelector(".meta")!.textContent, "Asystent AI");
    assert.equal(typing.classList.contains("entering"), !reduced);
    assert.equal(dots(), 1);
    assert.equal(page.win.getComputedStyle(typing.querySelector(".typing-dots")!).display, "flex", "as a block the dots have no size");
    assert.equal(target.querySelector<HTMLElement>(".reply-status")!.hidden, true);
    await pass(449);
    assert.equal(row(shopID), null, "499 ms after the click");
    assert.equal(seen(), own.dataset.id);
    assert.ok(!server.activity.some(({ read }) => read?.includes(shopID)), "a hidden reply is never read");
    await pass(60);
    assert.equal(row(shopID)!.querySelector(".bubble")!.textContent, "Odpowiedź");
    assert.equal(row(shopID)!.classList.contains("entering"), !reduced);
    assert.equal(row("typing-reply"), null);
    assert.equal(dots(), 0);
    assert.equal(seen(), shopID);
    row(shopID)!.dispatchEvent(new page.win.Event("animationend"));
    await pass(1750);
    assert.ok(server.activity.some(({ read }) => read?.includes(shopID)));
    await poll();
    assert.equal(row(shopID)!.classList.contains("entering"), false, "it enters once");
    assert.equal(target.querySelectorAll(`[data-id="${shopID}"]`).length, 1);
    chat.close();
    assert.equal(page.timers.size, 0);
  });
}

test("the first reply of a new conversation and the reply to the hand-off button wait too", async (t) => {
  const { page, server, row, pass, poll, target } = await livePanel(t, { stored: false });
  target.querySelector<HTMLButtonElement>(".handoff")!.click();
  assert.ok(target.querySelector(".row.own.entering"));
  await pass(3000);
  const frame = target.querySelector("iframe")!;
  page.win.dispatchEvent(new page.win.MessageEvent("message", {
    source: frame.contentWindow, origin: config.challengeOrigin,
    data: { type: "bitsnap:turnstile", action: "live_chat_start", attempt: new URL(frame.src).searchParams.get("attempt"),
      formContext: config.captchaContext, token: "proof" },
  }));
  await flush();
  assert.equal(server.posted.length, 1);
  server.messages = [ownMessage(server.posted[0]!), shopMessage(shopID, "Przekazuję", { agent: false, system: true, author_email: "system" })];
  await poll();
  assert.equal(row("typing-reply")!.querySelector(".meta")!.textContent, agentConfig.texts.shopName, "the wait counts from the end of the check");
  await pass(500);
  assert.equal(row(shopID), null);
  await pass(50);
  assert.ok(row(shopID)!.classList.contains("entering"));
});

test("the first reply on the hosted page waits, from an empty conversation too", async (t) => {
  const { server, row, pass, send, poll } = await livePanel(t, { page: true });
  server.thread = null;
  await poll();
  const own = await send();
  server.thread = { id: threadID };
  server.messages = [ownMessage(own.dataset.id!), shopMessage(shopID)];
  await poll();
  assert.equal(row(shopID), null);
  assert.ok(row("typing-reply"));
  await pass(550);
  assert.ok(row(shopID)!.classList.contains("entering"));
});

test("several replies come one after another, and a late or passive one does not wait", async (t) => {
  const { server, row, pass, poll } = await livePanel(t, { messages: [shopMessage("a")] });
  server.messages = ["a", "b", "c"].map((id) => shopMessage(id));
  await poll();
  assert.ok(row("b")!.classList.contains("entering"));
  assert.equal(row("c"), null);
  assert.ok(row("typing-reply"));
  await pass(500);
  assert.equal(row("c"), null);
  await pass(50);
  assert.ok(row("c")!.classList.contains("entering"));
  assert.equal(row("typing-reply"), null);
});

test("a reply that is edited or deleted while it waits shows its last state", async (t) => {
  const { server, row, pass, poll, send } = await livePanel(t);
  const own = ownMessage((await send()).dataset.id!);
  server.messages = [own, shopMessage("a"), shopMessage("b")];
  await poll();
  server.messages = [own, shopMessage("a", "", { deleted: true }), shopMessage("b", "Poprawiona")];
  await poll();
  await pass(550);
  assert.equal(row("a"), null);
  assert.equal(row("b")!.textContent!.includes("Poprawiona"), true);
  assert.equal(row("typing-reply"), null);
  server.messages = [own, shopMessage("c")];
  await send("Drugie");
  await poll();
  assert.ok(row("typing-reply"));
  server.messages = [own];
  await poll();
  assert.equal(row("typing-reply"), null, "no dots for a reply that is gone");
});

test("a waiting reply survives closing, a hidden tab and a lost connection", async (t) => {
  const { page, server, row, pass, poll, send, chat, seen, dots } = await livePanel(t);
  const own = ownMessage((await send()).dataset.id!);
  server.messages = [own, shopMessage("a")];
  await poll();
  page.setVisibility("hidden");
  document.dispatchEvent(new page.win.Event("visibilitychange"));
  assert.equal(dots(), 0);
  assert.equal(page.timers.size, 0);
  await pass(60_000);
  assert.equal(row("a"), null);
  assert.equal(seen(), own.id);
  server.fail = true;
  page.setVisibility("visible");
  document.dispatchEvent(new page.win.Event("visibilitychange"));
  assert.ok(row("a")!.classList.contains("entering"), "shown without a new answer of the server");
  assert.equal(seen(), "a");
  server.fail = false;
  await poll();

  await send("Drugie");
  server.messages = [own, shopMessage("a"), ownMessage(server.posted[1]!), shopMessage("b")];
  await poll();
  assert.equal(row("b"), null);
  chat.close();
  assert.equal(page.timers.size, 0);
  assert.equal(seen(), server.posted[1], "closed before the reply appeared: still unread");
  chat.open();
  assert.ok(row("b"), "nothing waits in an opened conversation");
  assert.equal(row("typing-reply"), null);
  await flush();
  assert.equal(row("b")!.parentElement!.querySelector(".entering"), null);
  assert.equal(seen(), "b");
});

test("earlier messages and another thread appear at once and still", async (t) => {
  const { server, row, target, poll } = await livePanel(t, { messages: [shopMessage("a", "Nowsza", { created_at: "2026-12-24T12:30:00Z" })] });
  target.querySelector<HTMLButtonElement>(".older")!.click();
  await flush();
  assert.ok(row("older"));
  server.thread = { id: otherID };
  server.messages = ["x", "y", "z"].map((id) => shopMessage(id));
  await poll();
  assert.ok(row("x") && row("y") && row("z"));
  assert.equal(row("typing-reply"), null);
  assert.equal(target.querySelector(".entering"), null);
});

test("a session adopted from another tab brings its history at once", async (t) => {
  const { page, server, row, target } = await livePanel(t, { stored: false });
  server.messages = ["x", "y", "z"].map((id) => shopMessage(id));
  localStorage.setItem("bitsnap-chat:demo", JSON.stringify(record));
  page.win.dispatchEvent(new page.win.StorageEvent("storage", { key: "bitsnap-chat:demo" }));
  await flush();
  assert.ok(row("x") && row("y") && row("z"));
  assert.equal(target.querySelector(".entering"), null);
});

test("dots confirmed by the server stay in place while the reply waits: never two pairs", async (t) => {
  const { server, row, pass, poll, send, dots, target } = await livePanel(t);
  server.thread = { id: threadID, activity: true };
  await poll();
  const own = ownMessage((await send()).dataset.id!);
  server.typing = "agent";
  server.messages = [own];
  await poll();
  await pass(60);
  assert.ok(target.querySelector(".reply-status .typing-dots"));
  server.messages = [own, shopMessage(shopID)];
  server.typing = "";
  await poll();
  assert.equal(row(shopID), null);
  assert.equal(row("typing-reply"), null);
  assert.equal(dots(), 1);
  assert.match(target.querySelector(".reply-status")!.textContent!, /Asystent AI pisze/);
  await pass(550);
  assert.ok(row(shopID));
  assert.equal(dots(), 0);

  await send("Drugie");
  server.messages = [own, shopMessage(shopID), ownMessage(server.posted[1]!), shopMessage(otherID)];
  await poll();
  assert.ok(row("typing-reply"));
  server.typing = "agent";
  await pass(60);
  assert.equal(dots(), 1, "a late signal does not add a second pair");
});

for (const pollFirst of [false, true]) {
  test("a message renamed by the server stays one row and enters once" + (pollFirst ? ", also when a poll wins" : ""), async (t) => {
    const { server, target, send, poll, row } = await livePanel(t);
    server.rename = customerID;
    if (pollFirst) {
      const answer = globalThis.fetch;
      let release!: () => void;
      globalThis.fetch = (async (url: string, init?: RequestInit) => {
        if (init?.body) await new Promise<void>((resolve) => { release = resolve; });
        return answer(url, init);
      }) as typeof fetch;
      await send();
      server.messages = [ownMessage(customerID)];
      await poll();
      const stored = row(customerID);
      release();
      await flush();
      assert.equal(row(customerID), stored);
    } else {
      const own = await send();
      assert.equal(row(customerID), own);
      assert.ok(own.classList.contains("entering"));
      server.messages = [{ ...ownMessage(customerID), attachment_key: "lc_" + "a".repeat(32), attachment_name: "a.pdf" }];
      await poll();
      assert.ok(own.querySelector(".download"));
      assert.ok(own.classList.contains("entering"), "a changed row finishes its entrance");
      own.dispatchEvent(new window.Event("animationend"));
      await poll();
    }
    assert.equal(target.querySelectorAll(`[data-id="${customerID}"]`).length, 1);
    assert.equal(target.querySelectorAll(".row.own").length, 1);
    if (!pollFirst) assert.equal(target.querySelector(".entering"), null);
  });
}

test("a retry keeps its row still, and a new greeting in an open panel enters", async (t) => {
  const { page, server, chat, target, send, row } = await livePanel(t);
  server.fail = true;
  const own = await send();
  own.dispatchEvent(new page.win.Event("animationend"));
  server.fail = false;
  target.querySelector<HTMLButtonElement>(".retry")!.click();
  await flush();
  assert.equal(target.querySelectorAll(".row.own").length, 1);
  assert.equal(own.isConnected, true);
  assert.equal(own.classList.contains("entering"), false);
  chat.open({ message: "Pomóc z rozmiarem?" });
  assert.ok(row("greeting")!.classList.contains("entering"));
  chat.close();
  assert.equal(target.querySelector(".entering"), null);
});
