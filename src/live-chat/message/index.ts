import { PROTOCOL, type MessageContext, type MessageRuntime } from "../protocol";
import { avatarImage, TYPING_MS, typingDots } from "../speaker";
import type { ChatMessage, ChatMessageEventDetail, ChatShowMessage } from "../types";
import { styles } from "./styles";

const WEEK = 7 * 24 * 3_600_000;
const VISIBLE = 600;
const RETRY = 1000;

type Loose = { page?: unknown; delay?: unknown; element?: unknown; scroll?: unknown; event?: unknown };
type Message = { id: string; text: string; when: Loose; frequency?: string; duration: number; replies: string[]; avatar: unknown };

const path = (value: string) => {
  let decoded = value;
  try { decoded = decodeURI(value); } catch { /* Keep a malformed path as it is. */ }
  return decoded.replace(/\/+$/, "");
};

/** `*` matches inside one path segment, `**` any depth. `/shop/**` includes `/shop`. */
export function pageMatches(page: unknown, pathname: string): boolean {
  if (page == null) return true;
  return [page].flat().some((glob) => typeof glob === "string" && new RegExp("^" +
    path(glob).replace(/^(?=[^/])/, "/").replace(/\/\*\*$|\*\*|\*|[.+?^${}()|[\]\\]/g, (part) =>
      part === "/**" ? "(?:/.*)?" : part === "**" ? ".*" : part === "*" ? "[^/]*" : "\\" + part,
    ) + "$").test(path(pathname)));
}

const finite = (value: unknown, fallback: number) => Number.isFinite(value) ? Math.max(0, value as number) : fallback;

/** The input is a page's own JSON or a call from its scripts: check every field. */
function normalize(input: Partial<ChatMessage> | null | undefined): Message | undefined {
  const { id, text, when, frequency, duration, replies, avatar } = input ?? {};
  if (typeof id !== "string" || !id || typeof text !== "string" || !text.trim()) return;
  const ready = (Array.isArray(replies) ? replies : [])
    .filter((reply): reply is string => typeof reply === "string" && !!reply.trim())
    .slice(0, 2).map((reply) => [...reply.trim()].slice(0, 40).join(""));
  return {
    id, text: text.trim(), frequency, avatar, replies: ready, when: when && typeof when === "object" ? when : {},
    duration: finite(duration, ready.length ? 0 : 12_000),
  };
}

const isVisible = (element: Element) =>
  element.checkVisibility ? element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) : element.getClientRects().length > 0;

/** A consent banner, another dialog or a hidden tab: the message waits for its turn. */
const pageBusy = () => document.visibilityState === "hidden" || !!document.querySelector("[data-bitsnap-consent-host]") ||
  [...document.querySelectorAll('[aria-modal="true"],dialog[open]')].some(isVisible);

export function mount(context: MessageContext): MessageRuntime | undefined {
  if (context.protocol !== PROTOCOL) return;
  const { root, launcher, projectKey, locale, preview, tools: { read, write, loadSession, paint } } = context;
  const { setTimeout, clearTimeout } = window;
  const pl = locale === "pl";
  const key = `bitsnap-chat:${projectKey}`;
  const dismissedKey = `${key}:dismissed`;
  const shownKey = `${key}:shown`;
  const onceKey = `${key}:once`;
  // One id per line.
  const onceShown = () => read(onceKey) ?? "";
  const style = document.createElement("style");
  if (context.nonce) style.nonce = context.nonce;
  style.textContent = styles;
  const live = document.createElement("div");
  live.className = "message-live";
  live.setAttribute("aria-live", "polite");
  root.append(style, live);

  let current: { message: Message; element: HTMLElement; stop(): void } | undefined;

  const emit = (id: string, action: ChatMessageEventDetail["action"]) =>
    window.dispatchEvent(new CustomEvent("bitsnap:chat:message", { detail: { id, action } }));

  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { if (current) paint(current.element); });

  function close(action?: "opened" | "dismissed") {
    if (!current) return;
    const { message, element, stop } = current;
    current = undefined;
    stop();
    live.textContent = "";
    // The keyboard user keeps a place on the page after the message goes.
    if (element.contains(root.activeElement)) launcher.focus();
    element.dataset.closing = "";
    setTimeout(() => element.remove(), 170);
    if (action) emit(message.id, action);
    return message.text;
  }

  /** The visitor said no: automatic messages stay away for a week. */
  function dismiss() {
    if (!preview) write(dismissedKey, String(Date.now()));
    close("dismissed");
  }

  /** Children are text or nodes, never markup. */
  function box(tag: string, className: string, ...children: (Node | string)[]) {
    const node = document.createElement(tag);
    node.className = className;
    node.append(...children);
    return node;
  }

  function button(className: string, click: () => void, ...children: (Node | string)[]) {
    const node = box("button", className, ...children);
    node.onclick = click;
    return node;
  }

  function display(message: Message) {
    close();
    const { text, replies, duration } = message;
    const open = (draft?: string) => context.open({ message: text, draft });
    const dismissButton = button("dismiss", dismiss);
    dismissButton.setAttribute("aria-label", pl ? "Zamknij wiadomość" : "Dismiss message");
    dismissButton.append(launcher.querySelector(".open-icon")!.cloneNode(true));
    const { texts, look } = context.config();
    const shop = texts?.shopName?.trim();
    const face = (fallback?: Node) => avatarImage([message.avatar, look?.avatarUrl, look?.logoUrl], "face", fallback) ?? fallback ?? "";
    const says = box(replies.length ? "p" : "span", "says", text);
    const dots = typingDots("dots");
    dots.setAttribute("role", "img");
    dots.setAttribute("aria-label", pl ? "Pisze…" : "Typing…");
    /** What the dots stand in for. */
    const late = [says];
    let element: HTMLElement;
    if (replies.length) {
      const initial = shop ? box("span", "initial", [...shop][0].toLocaleUpperCase(locale)) : undefined;
      initial?.setAttribute("aria-hidden", "true");
      late.push(box("div", "replies", ...replies.map((reply) => button("", () => open(reply), reply))),
        button("ask", () => open(), pl ? "Napisz własne pytanie" : "Write your own question"));
      element = box("div", "message card",
        box("div", "from", face(initial), box("span", "shop", shop ?? ""), dismissButton), dots, ...late);
    } else {
      element = box("div", "message brief", button("say", () => open(), face(), dots, says), dismissButton);
    }
    element.setAttribute("role", "group");
    // Without a shop name: the launcher's own label, "Chat with the shop".
    element.setAttribute("aria-label", shop || launcher.getAttribute("aria-label")!);

    // The countdown stops while the visitor points at the message or has focus in it.
    let left = duration;
    let started = 0;
    let timer = 0;
    // Not a counter: under a resting cursor a leave can come without its enter.
    const holds = new Set<string>();
    let typing = 0;
    let announce = 0;
    const pause = () => {
      if (timer) left = Math.max(RETRY, left - Date.now() + started);
      clearTimeout(timer);
      timer = 0;
    };
    const resume = () => {
      if (!left || timer || holds.size || typing) return;
      started = Date.now();
      timer = setTimeout(() => close(), left);
    };
    for (const [start, end] of [["pointerenter", "pointerleave"], ["focusin", "focusout"]]) {
      element.addEventListener(start, () => { holds.add(start); pause(); context.prefetch(); });
      element.addEventListener(end, () => { holds.delete(start); resume(); });
    }

    const reveal = () => {
      typing = 0;
      dots.remove();
      for (const node of late) node.hidden = false;
      // Announced after the region is empty for a moment, so the same text is read again.
      announce = setTimeout(() => { live.textContent = shop ? `${shop}: ${text}` : text; }, 100);
      resume();
    };
    current = { message, element, stop: () => { pause(); left = 0; clearTimeout(typing); clearTimeout(announce); } };
    paint(element);
    root.insertBefore(element, launcher);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) reveal();
    else {
      const easing = "cubic-bezier(.16,1,.3,1)";
      launcher.animate?.({ transform: ["none", "scale(.92)", "none"] }, { duration: 320, easing });
      for (const node of late) node.hidden = true;
      typing = setTimeout(() => {
        const { offsetWidth, offsetHeight } = element;
        reveal();
        // The shell grows out of the dots around its avatar and ×, and the text keeps its final line breaks.
        const timing = { duration: 300, easing };
        const px = (from: number, to: number) => [`${from}px`, `${to}px`];
        says.animate?.({ minWidth: px(says.offsetWidth, says.offsetWidth) }, timing);
        element.animate?.({
          width: px(offsetWidth, element.offsetWidth), height: px(offsetHeight, element.offsetHeight), overflow: ["hidden", "hidden"],
        }, timing);
      }, TYPING_MS);
    }
    emit(message.id, "shown");
  }

  root.addEventListener("keydown", (event) => {
    if ((event as KeyboardEvent).key !== "Escape" || !current) return;
    event.stopPropagation();
    dismiss();
    launcher.focus();
  });

  const refused = () => !root.host.isConnected || context.opened() || context.unread();

  function blocked({ id, frequency }: Message) {
    if (refused()) return true;
    if (preview) return false;
    if (loadSession(projectKey) || Date.now() - Number(read(dismissedKey)) < WEEK) return true;
    if (frequency === "once" && onceShown().split("\n").includes(id)) return true;
    const shown = read(shownKey, true);
    return !!shown && (shown !== id || frequency !== "always");
  }

  function remember({ id, frequency }: Message) {
    if (preview) return;
    write(shownKey, id, true);
    if (frequency === "once") write(onceKey, `${onceShown()}\n${id}`);
  }

  const onPage = ({ when }: Message) => pageMatches(when.page, location.pathname);

  /** Waits for the trigger of a message on the current page. Returns the clean-up. Throws on an invalid selector. */
  function arm(message: Message): () => void {
    const { when } = message;
    if (!onPage(message)) return () => {};
    // One pending step at a time: the element is in view, the delay, or a busy page.
    let timer = 0;
    const life = new AbortController();
    const stop = () => { clearTimeout(timer); life.abort(); };
    const listen = (name: string, run: () => void) => window.addEventListener(name, run, { passive: true, signal: life.signal });
    const wait = (run: () => void, ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(run, ms);
    };
    const attempt = () => {
      if (blocked(message) || !onPage(message)) return;
      if (current || pageBusy()) { wait(attempt, RETRY); return; }
      remember(message);
      display(message);
    };
    const hit = (fallback = 0) => wait(attempt, finite(when.delay, fallback));

    if (typeof when.element === "string") {
      const selector = when.element;
      let found: Element | null = null;
      const inView = new IntersectionObserver((entries) => {
        if (!entries[entries.length - 1].isIntersecting) { clearTimeout(timer); return; }
        wait(() => { stop(); hit(); }, VISIBLE);
      });
      const find = () => {
        if (found?.isConnected) return;
        clearTimeout(timer);
        inView.disconnect();
        found = document.querySelector(selector);
        if (found) inView.observe(found);
      };
      // Finds an element that a framework renders later, or replaces.
      const mounted = new MutationObserver(find);
      find();
      mounted.observe(document.documentElement, { childList: true, subtree: true });
      life.signal.addEventListener("abort", () => { inView.disconnect(); mounted.disconnect(); });
    } else if (when.scroll != null) {
      const depth = String(when.scroll);
      const target = parseFloat(depth);
      const onScroll = () => {
        const { scrollY, innerHeight } = window;
        const length = Math.max(1, document.documentElement.scrollHeight - innerHeight);
        if ((depth.endsWith("%") ? scrollY / length * 100 : scrollY) >= target) { stop(); hit(); }
      };
      listen("scroll", onScroll);
    } else if (typeof when.event === "string") {
      listen(when.event, () => hit());
    } else hit(5000);
    return stop;
  }

  /** Every registered message with the clean-up of its trigger. */
  const rules = new Map<Message, () => void>();
  const register = (message: Message) => {
    // An invalid selector in the page's settings: this message never shows, the others still do.
    let stop = () => {};
    try { stop = arm(message); } catch { /* The message stays unarmed. */ }
    rules.set(message, stop);
  };
  let pathname = location.pathname;
  const navigated = () => {
    if (pathname === location.pathname) return;
    pathname = location.pathname;
    if (current && !onPage(current.message)) close();
    for (const [message, stop] of rules) {
      const { page, element, scroll } = message.when;
      // A shop-wide delay or event does not start again on every page.
      if (page == null && element == null && scroll == null) continue;
      stop();
      register(message);
    }
  };
  window.addEventListener("popstate", navigated);
  (window as { navigation?: EventTarget }).navigation?.addEventListener("currententrychange", navigated);

  return {
    show(input: ChatShowMessage) {
      const message = normalize({ ...input, id: input?.id || "message" });
      if (!message || refused()) return false;
      message.when = {};
      display(message);
      return true;
    },
    add(input) {
      const message = normalize(input);
      if (!message) return () => {};
      register(message);
      return () => {
        rules.get(message)?.();
        rules.delete(message);
        if (current?.message === message) close();
      };
    },
    close,
  };
}

if (typeof window !== "undefined") window.BitsnapChatMessage = { protocol: PROTOCOL, mount };
