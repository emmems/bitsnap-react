// @ts-expect-error jsdom has no types here; only tests import this file.
import { JSDOM } from "jsdom";
import { paint } from "./loader";
import { mount } from "./message";
import { PROTOCOL, type ChatConfig, type MessageContext } from "./protocol";
import { loadSession, read, write } from "./storage";
import type { ChatMessageEventDetail, ChatOpenOptions } from "./types";

export const config: ChatConfig = {
  enabled: true, projectId: "18", chatUrl: "https://chat.bitsnap.pl", challengeOrigin: "https://bitsnap.pl",
  captchaContext: "live_chat_demo", texts: { shopName: "sklep Anny", greeting: "Witaj!" },
  look: { theme: "light", accent: "#a3462a", position: "bottom-right" },
  origins: ["https://shop.test"], limits: { messageMax: 1000 },
};

export const flush = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

/** A shop page in jsdom with a clock the test moves by hand. */
export function setupChatPage(t: { after(fn: () => void): void }, url = "https://shop.test/products/mug") {
  const dom = new JSDOM('<!doctype html><html lang="pl"><head></head><body></body></html>', { url });
  const win = dom.window;
  const media = { dark: false, reduced: false, listeners: new Set<() => void>() };
  win.matchMedia = ((query: string) => ({
    get matches() { return query.includes("reduce") ? media.reduced : query.includes("dark") && media.dark; },
    addEventListener: (_: string, run: () => void) => media.listeners.add(run),
    removeEventListener: (_: string, run: () => void) => media.listeners.delete(run),
  })) as unknown as typeof win.matchMedia;
  let visibility = "visible";
  Object.defineProperty(win.document, "visibilityState", { configurable: true, get: () => visibility });

  const observers: { targets: Set<Element>; notify(visible: boolean): void }[] = [];
  class FakeIntersectionObserver {
    targets = new Set<Element>();
    constructor(private callback: (entries: { isIntersecting: boolean }[]) => void) { observers.push(this); }
    observe(element: Element) { this.targets.add(element); }
    unobserve(element: Element) { this.targets.delete(element); }
    disconnect() { this.targets.clear(); }
    notify(isIntersecting: boolean) { if (this.targets.size) this.callback([{ isIntersecting }]); }
  }

  const globals: Record<string, unknown> = {
    window: win, document: win.document, location: win.location, navigator: win.navigator,
    localStorage: win.localStorage, sessionStorage: win.sessionStorage,
    AbortController: win.AbortController, CustomEvent: win.CustomEvent, MutationObserver: win.MutationObserver,
    IntersectionObserver: FakeIntersectionObserver, requestAnimationFrame: (run: () => void) => run(),
  };
  const restore = Object.entries(globals).map(([key, value]) => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true });
    return () => previous ? Object.defineProperty(globalThis, key, previous) : Reflect.deleteProperty(globalThis, key);
  });

  const realNow = Date.now;
  const realElapsed = performance.now;
  let now = realNow();
  const start = now;
  Date.now = () => now;
  performance.now = () => 1000 + now - start;
  const timers = new Map<number, { run: () => void; at: number }>();
  let sequence = 0;
  const realTimers = [win.setTimeout, win.clearTimeout] as const;
  win.setTimeout = ((run: () => void, delay = 0) => {
    timers.set(++sequence, { run, at: now + delay });
    return sequence;
  }) as unknown as typeof win.setTimeout;
  win.clearTimeout = ((id: number) => { timers.delete(id); }) as typeof win.clearTimeout;

  const oldFetch = globalThis.fetch;
  t.after(() => {
    Date.now = realNow;
    performance.now = realElapsed;
    globalThis.fetch = oldFetch;
    [win.setTimeout, win.clearTimeout] = realTimers;
    win.close();
    restore.forEach((run) => run());
  });

  const events: ChatMessageEventDetail[] = [];
  win.addEventListener("bitsnap:chat:message", (event: CustomEvent<ChatMessageEventDetail>) => events.push(event.detail));

  return {
    win, media, observers, timers, events,
    setVisibility(value: "visible" | "hidden") { visibility = value; },
    /** Moves the clock and runs what became due, in order. */
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const due = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = Math.max(now, due[1].at);
        due[1].run();
      }
      now = end;
    },
    scrollTo(y: number, height = 3000) {
      Object.defineProperty(win.document.documentElement, "scrollHeight", { configurable: true, value: height });
      Object.defineProperty(win, "innerHeight", { configurable: true, value: 1000 });
      Object.defineProperty(win, "scrollY", { configurable: true, value: y });
      win.dispatchEvent(new win.Event("scroll"));
    },
    navigate(path: string) {
      win.history.pushState(null, "", path);
      win.dispatchEvent(new win.Event("popstate"));
    },
  };
}

/** The message runtime on a bare launcher, with a recorded context instead of the loader. */
export function mountMessages(overrides: Partial<MessageContext> = {}) {
  const host = document.body.appendChild(document.createElement("bitsnap-chat"));
  const root = host.attachShadow({ mode: "open" });
  const launcher = root.appendChild(document.createElement("button"));
  launcher.className = "launcher";
  launcher.setAttribute("aria-label", "Czat ze sklepem");
  launcher.innerHTML = '<svg class="open-icon"></svg>';
  const state = { opened: false, unread: false, prefetches: 0, handoffs: [] as ChatOpenOptions[], config };
  const context: MessageContext = {
    protocol: PROTOCOL, root, launcher, projectKey: "demo", locale: "pl", preview: false,
    config: () => state.config, opened: () => state.opened, unread: () => state.unread,
    tools: { read, write, loadSession, paint: (element) => paint(element, state.config.look) },
    prefetch: () => { state.prefetches++; },
    open: (handoff) => { state.handoffs.push(handoff); runtime.close("opened"); },
    ...overrides,
  };
  const runtime = mount(context)!;
  return {
    runtime, root, launcher, state, host,
    /** The visible message (one that is leaving does not count). */
    message: () => root.querySelector<HTMLElement>(".message:not([data-closing])"),
  };
}
