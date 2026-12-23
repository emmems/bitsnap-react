import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { createVisitorChatClient } from "../chat/client";
import { ensure, contrastRatio } from "../consent/core/contrast";
import { DEFAULT_TEXTS } from "../consent/core/texts";
import { panelEmailKey, panelSessionKey } from "../panel/session-storage";
import { init, originAllowed } from "./loader";
import { mount, mountHostedPage } from "./panel";
import { PROTOCOL, type ChatConfig, type PanelOptions } from "./protocol";
import { buyerSession } from "./storage";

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
  Object.defineProperty(browser.document, "visibilityState", { value: "visible" });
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
  assert.equal(target.querySelector(".bubble")?.textContent, "<em>Witaj!</em>");
  assert.equal(target.querySelector(".bubble em"), null);
  const field = target.querySelector("textarea")!;
  field.value = "Hej";
  field.dispatchEvent(new win.Event("input", { bubbles: true }));
  assert.equal(target.querySelector("iframe"), null);
  assert.equal(requests.length, 0);
  target.querySelector<HTMLButtonElement>(".composer button")!.click();
  const frame = target.querySelector("iframe")!;
  assert.ok(frame);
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
  assert.equal(root.querySelector(".bubble")?.textContent, data.greeting);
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
  const privacy = target.querySelector<HTMLButtonElement>(".privacy-toggle")!;
  assert.ok(target.querySelector<HTMLElement>(".legal")!.hidden);
  privacy.click();
  assert.equal(privacy.getAttribute("aria-expanded"), "true");
  assert.equal(target.querySelector<HTMLElement>(".legal")!.hidden, false);
  assert.match(target.querySelector(".legal")!.textContent!, /90 dni/);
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
    const tick = async (ms: number) => {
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
      assert.ok(status.querySelector(".typing-dots"));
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
        assert.ok(status.querySelector(".typing-dots"));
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
  upload.querySelector("button")!.click();
  await next();
  assert.equal(upload.hidden, true);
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
