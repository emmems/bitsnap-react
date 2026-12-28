import { ChatError, createVisitorChatClient } from "../../chat/client";
import type { ChatMessage, VisitorThread } from "../../chat/types";
import { contrastRatio, ensure, onColor } from "../../consent/core/contrast";
import { PROTOCOL, type ChatConfig, type Panel, type PanelHandoff, type PanelOptions, type VisitorSession } from "../protocol";
import { avatarImage, httpsUrl, setCorners, TYPING_MS, typingDots } from "../speaker";
import { buyerSession, identityChanged, loadSession, read, sessionKey, validSession, write } from "../storage";
import { requestSession } from "./api";
import { retainReceipts, trackActivity } from "./activity";
import { downloadFile, selectUpload, uploadFile, visitorUpload, type Upload } from "./attachments";
import { challenge } from "./captcha";
import { createRevealQueue } from "./reveal";
import { styles } from "./styles";
import { texts } from "./texts";

const POLL = 10_000;
const REPLY_POLL = 2_000;
const REPLY_WINDOW = 45_000;
const IDLE = 30 * 60_000;
const SEND_TIMEOUT = 30_000;
const SUGGESTIONS = 4;
type State = "sending" | "sent" | "delivered" | "read" | "unsent";

function renderReceipt(element: HTMLElement, state: State, text: string) {
  if (element.dataset.state === state && element.textContent === text) return;
  const previous = element.dataset.state;
  element.dataset.state = state;
  // Mutate the label in place. The log announces additions, the separate status announces tick changes.
  if (element.firstChild) element.firstChild.nodeValue = text;
  else element.append(text);
  if (previous === state || (previous === "delivered" && state === "read")) return;
  element.querySelector("svg")?.remove();
  if (state === "unsent") return;
  const icon = state === "sending" ? '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'
    : state === "sent" ? '<path d="M5 12l4 4L19 6"/>' : '<path d="M2 12l4 4L16 6m-5 9 2 2L23 7"/>';
  element.insertAdjacentHTML("beforeend", `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${icon}</svg>`);
}

/** The address of a call invite that can still be opened, else "". HTTP only for local development. */
function joinUrl(invite: ChatMessage["callInvite"], now = Date.now()) {
  if (!invite || !(Date.parse(invite.expiresAt) > now)) return "";
  try {
    const url = new URL(invite.joinUrl);
    const host = url.hostname;
    const local = host === "localhost" || host === "127.0.0.1" || host.endsWith(".localhost");
    if (!url.username && !url.password && (url.protocol === "https:" || (url.protocol === "http:" && local))) return url.href;
  } catch { /* Not a URL: the invite cannot be opened. */ }
  return "";
}

/** What the log shows of a stored message, `undefined` for nothing: no empty bubble. */
function content(message: ChatMessage) {
  if (message.deleted) return;
  const own = !message.system && message.authorEmail !== "shop";
  const fileKey = own && /^lc_[0-9a-f]{32}$/.test(message.attachmentKey ?? "") ? message.attachmentKey : undefined;
  const call = message.kind === "call_invite" && !own ? joinUrl(message.callInvite) : undefined;
  if (call === undefined && !message.body && !fileKey) return;
  const ai = message.agent === true && message.authorEmail === "shop" && !message.system;
  return { own, fileKey, call, ai };
}

type Draft = { body: string; clientId: string; upload?: Upload; requestStaff?: boolean };
type Pending = { draft: Draft; id: string; clickedAt: number; acceptedAt?: number; failed?: boolean; retryable?: boolean };

export function mount(options: PanelOptions): Panel | undefined {
  if (options.protocol !== PROTOCOL) return;
  const { target, root, config, locale } = options;
  const t = texts[locale];
  const key = sessionKey(options.projectKey);
  const page = options.mode === "page";
  const agent = config.agent;
  const uploads = agent?.uploads === true && Number.isSafeInteger(agent.version) && agent.version > 0;
  const shop = config.texts?.shopName || t.shop;
  const motion = window.matchMedia("(max-width:479px)");
  const system = window.matchMedia("(prefers-color-scheme: dark)");
  const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const template = document.createElement("template");
  template.innerHTML = `<style>${styles}</style>
    <section class="chat" id="bitsnap-chat-dialog" role="dialog" aria-labelledby="bchat-title">
      <header><span class="avatar" aria-hidden="true"></span><div class="title"><h2 id="bchat-title"></h2><small class="responder" role="status" hidden></small></div>
        <button class="icon menu-button" type="button" aria-label="${t.menu}" aria-haspopup="menu" aria-controls="bchat-menu" aria-expanded="false"><svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg></button>
        <button class="icon close" type="button" aria-label="${t.close}"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
        <div id="bchat-menu" role="menu" aria-label="${t.menu}" hidden>
          <small class="identity" hidden></small><button class="add" role="menuitem" hidden type="button">${t.add}</button>
        </div>
      </header>
      <div class="scroll"><button class="older" type="button" hidden>${t.older}</button><div role="log" aria-live="polite" aria-relevant="additions"></div>
        <div class="receipt-status" role="status" aria-live="polite" aria-atomic="true"></div>
        <div role="status" aria-atomic="true"><div class="reply-status" hidden><span></span></div></div>
        <div class="suggestions" role="group" aria-label="${t.suggestions}" hidden></div>
        <button class="handoff" type="button" hidden>${t.handoff}</button>
        <form class="email-card" hidden><p>${t.offer}</p><label for="bchat-email">${t.email}</label><input id="bchat-email" type="email" maxlength="254" autocomplete="email" required aria-describedby="bchat-email-error">
          <p id="bchat-email-error" class="error" role="alert"></p><div><button class="primary" type="submit">${t.save}</button> <button class="skip" type="button">${t.skip}</button></div>
        </form>
      </div>
      <footer>
        <div class="notice" role="status" hidden></div>
        <div class="captcha" data-title="${t.captcha}"><p class="notice">${t.captchaHint}</p><button type="button">${t.popup}</button></div>
        <div class="attached" hidden><div><b dir="auto"></b><button type="button">${t.remove}</button></div><p role="status" id="bchat-disclosure"></p></div>
        <p id="bchat-types" role="status" hidden>${t.fileTypes}</p>
        <div class="upload" hidden><div><span role="status">${t.uploading}</span><progress aria-label="${t.uploading}"></progress></div><button type="button">${t.cancel}</button></div>
        <p class="error send-error" id="bchat-error" role="alert"></p>
        <form class="composer">${uploads ? `<input hidden type="file" accept=".txt,.pdf,.png,.jpeg,.jpg">
        <button type="button" class="icon attach" aria-label="${t.attach}" aria-describedby="bchat-types bchat-error" title="${t.fileTypes}"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="m20 11-8.5 8.5a5.5 5.5 0 0 1-7.8-7.8l9.1-9.1a3.7 3.7 0 0 1 5.2 5.2l-9.1 9.1a1.9 1.9 0 1 1-2.7-2.7L14 6.4"/></svg></button>` : ""}<textarea rows="1" aria-describedby="bchat-counter bchat-error" aria-label="${t.message}" placeholder="${t.message}"></textarea><button class="primary" type="submit">${t.send}</button></form>
        <div id="bchat-counter" class="counter" hidden></div>
      </footer>
    </section>`;
  if (options.nonce) template.content.querySelector("style")!.nonce = options.nonce;
  target.replaceChildren(template.content);
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => target.querySelector<T>(selector)!;
  const dialog = find(".chat");
  const closeButton = find<HTMLButtonElement>(".close");
  const menu = find("#bchat-menu");
  const menuButton = find<HTMLButtonElement>(".menu-button");
  const scroll = find(".scroll");
  const log = find("[role=log]");
  const receiptStatus = find(".receipt-status");
  const olderButton = find<HTMLButtonElement>(".older");
  const replyStatus = find(".reply-status");
  const replyLabel = find(".reply-status span");
  const dots = typingDots("typing-dots");
  dots.setAttribute("aria-hidden", "true");
  const formats = find("#bchat-types");
  const uploadStatus = find(".upload");
  const cancel = find<HTMLButtonElement>(".upload button");
  const composer = find<HTMLFormElement>(".composer");
  const field = find<HTMLTextAreaElement>("textarea");
  const counter = find("#bchat-counter");
  const sendButton = find<HTMLButtonElement>(".composer button[type=submit]");
  const handoffButton = find<HTMLButtonElement>(".handoff");
  const suggestions = find(".suggestions");
  const attached = find(".attached");
  const remove = find<HTMLButtonElement>(".attached button");
  const picker = composer.querySelector<HTMLInputElement>("input[type=file]");
  const attach = composer.querySelector<HTMLButtonElement>(".attach");
  const captcha = find(".captcha");
  const emailCard = find<HTMLFormElement>(".email-card");
  const emailField = find<HTMLInputElement>("#bchat-email");
  const emailError = find("#bchat-email-error");
  const addEmail = find<HTMLButtonElement>(".add");
  const status = find(".notice");
  const sendError = find(".send-error");

  const makeLink = (href: string, label: string) => {
    const link = document.createElement("a");
    link.href = href;
    link.textContent = label;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    return link;
  };
  const privacy = httpsUrl(config.privacyUrl);
  if (privacy) menu.append(makeLink(privacy, t.privacy));
  // Rebuilt on every menu open: on a single-page shop the page changes after mount.
  const reportHref = () => {
    const report = new URL("https://bitsnap.pl/zglos-naruszenie");
    report.searchParams.set("shop", options.projectKey);
    report.searchParams.set("url", page ? (httpsUrl(options.shopUrl) || options.apiOrigin) : pageUrl());
    report.searchParams.set("locale", locale);
    return report.href;
  };
  const reportLink = makeLink(reportHref(), t.abuse);
  menu.append(reportLink, addEmail);
  for (const link of menu.querySelectorAll("a")) link.setAttribute("role", "menuitem");
  find("#bchat-title").textContent = shop;
  const avatar = find(".avatar");
  avatar.hidden = !config.texts?.shopName;
  avatar.textContent = Array.from(shop.trim())[0]?.toLocaleUpperCase(locale) ?? "";
  // The initial comes back when the picture does not load.
  const picture = avatarImage([config.look?.avatarUrl, config.look?.logoUrl], "avatar", avatar);
  if (picture) {
    if (!httpsUrl(config.look?.avatarUrl)) picture.classList.add("logo");
    avatar.replaceWith(picture);
  }
  dialog.toggleAttribute("data-page", page);
  setCorners(dialog, config.look);
  closeButton.hidden = page;
  const shopUrl = httpsUrl(options.shopUrl);
  if (page && shopUrl) {
    const back = makeLink(shopUrl, t.back);
    back.target = "_self";
    find("header .title").append(back);
  }

  let session: VisitorSession | undefined;
  let signals: ReturnType<typeof trackActivity> | undefined;
  let persisted = false;
  let buyer: ReturnType<typeof buyerSession>;
  let invalidBuyer: string | undefined;
  let active = false;
  let busy = false;
  let identifying = false;
  let pollInFlight = false;
  let pollAgain = false;
  let abortChallenge: AbortController | undefined;
  let life: AbortController | undefined;
  let pollTimer = 0;
  let replyId: string | undefined;
  let replyTimer = 0;
  let rapidPolls = 0;
  let upload: AbortController | undefined;
  let uploadTimer = 0;
  // A lost response or aborted POST can still mean delivery. Keep just the id until the thread confirms it.
  const interruptedUploads = new Set<string>();
  let cooldownTimer = 0;
  let cooldownUntil = 0;
  let interval = POLL;
  let lastActivity = 0;
  let previousOverflow = "";
  let scrollerLocked = false;
  let dark = false;
  let thread: VisitorThread["thread"] = null;
  let accepted = false;
  let forceEmail = false;
  let emailAlreadySet = false;
  let pageUnavailable = false;
  let draft: Draft | undefined;
  let handoffDraft: Draft | undefined;
  let selected: Upload | undefined;
  let policyChanged = false;
  // HTTP 202 only queues a request. Wait for the thread before promising a human-only conversation.
  const paused = () => thread?.agentPaused === true;
  const awaitingStaff = () => !!agent?.enabled && !paused() && pending.some(({ draft, failed }) =>
    !failed && (draft.requestStaff || (draft.upload && !draft.upload.analysis)),
  );
  let historyToken: string | undefined;
  let messages: ChatMessage[] = [];
  let olderMessages: ChatMessage[] = [];
  let olderHasMore: boolean | undefined;
  let pollingHasMore = false;
  let loadingOlder = false;
  let unreadStart: string | undefined;
  let hasRead = false;
  let pending: Pending[] = [];
  let latestOwnId: string | undefined;
  let lock: string | undefined;
  let sendFeedback = "";
  let notice = "";
  let contact = false;
  // A clicked proactive message replaces the greeting in this panel. It is never sent or stored.
  let greeting = config.texts?.greeting;
  /** Timer of the dots that stand in for the greeting; 0 when it is on screen. */
  let typing = 0;
  let typed = false;
  let max = config.limits?.messageMax || 1000;
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" });
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
  const transport = (token: string) => createVisitorChatClient({ token, baseUrl: config.chatUrl, projectId: config.projectId });
  const getBuyer = () => options.preview || page ? undefined : buyerSession(options);
  const verified = () => session?.verified || !!session?.verifiedEmail;
  const usableBuyer = () => buyer && buyer.token !== invalidBuyer ? buyer : undefined;
  const reveal = createRevealQueue({
    paused: () => document.visibilityState === "hidden",
    changed: () => {
      persistSeen();
      render();
      signals?.viewChanged();
    },
  });

  function remember() {
    if (!options.preview && !page && persisted && session) write(key, JSON.stringify(session));
  }

  /** A reply that still waits behind the dots is not seen yet, so nothing from it on counts. */
  function persistSeen() {
    if (page) return;
    const held = messages.findIndex((message) => reveal.held(message.id));
    const last = messages[(held < 0 ? messages.length : held) - 1];
    if (last) write(`${key}:seen`, last.id);
  }

  function stopActivity() {
    signals?.close();
    signals = undefined;
  }

  function syncActivity() {
    if (!session || !thread?.activity || !pollable()) {
      stopActivity();
      return;
    }
    const { token } = session;
    const threadId = thread.id;
    if (signals?.token !== token || signals.threadId !== threadId) {
      stopActivity();
      signals = trackActivity({
        token, threadId, baseUrl: config.chatUrl, projectId: config.projectId, scroll, log,
        active: () => pollable() && dialog.isConnected && validSession(session) && session.token === token && thread?.id === threadId,
        refresh: () => {
          if (interval === POLL && !pollInFlight) void poll();
        },
        changed: render,
      });
    }
    signals.update(history());
  }

  function resetSession() {
    stopActivity();
    reveal.reset();
    if (!options.preview && !page) {
      write(key, null);
      write(`${key}:seen`, null);
    }
    session = undefined;
    invalidBuyer = undefined;
    persisted = false;
    accepted = false;
    awaitReply();
    formats.hidden = true;
    forceEmail = false;
    emailAlreadySet = false;
    thread = null;
    max = config.limits?.messageMax || 1000;
    historyToken = undefined;
    messages = [];
    olderMessages = [];
    olderHasMore = undefined;
    pollingHasMore = false;
    unreadStart = undefined;
    hasRead = false;
    pending = [];
    latestOwnId = undefined;
    interruptedUploads.clear();
    selected = undefined;
    handoffDraft = undefined;
    draft = undefined;
    lock = undefined;
    emailField.value = "";
    emailError.textContent = "";
    emailField.removeAttribute("aria-invalid");
  }

  function restoreStoredSession() {
    if (!session && !page && !options.preview) {
      session = loadSession(options.projectKey);
      persisted = !!session;
    }
  }

  function syncBuyer() {
    buyer = getBuyer();
    if ((!page && session && identityChanged(session, buyer)) || (session && !validSession(session))) {
      if (page) unavailable();
      else resetSession();
    }
  }

  function setTheme() {
    dark = config.look?.theme === "dark" || (config.look?.theme !== "light" && system.matches);
    dialog.toggleAttribute("data-dark", dark);
    const base = dark ? "#171a20" : "#ffffff";
    const surface = dark ? "#252a33" : "#f2f4f7";
    const original = /^#[\da-f]{6}$/i.test(config.look?.accent) ? config.look.accent : "#2f6f4f";
    const accent = dark ? ensure(original, base, 3) : original;
    const on = onColor(accent);
    dialog.style.setProperty("--accent", accent);
    dialog.style.setProperty("--on-accent", contrastRatio(on, accent) >= 4.5 ? on : "#000");
    dialog.style.setProperty("--accent-text", ensure(accent, surface, 4.5));
  }

  function scrollBottom() { scroll.scrollTop = scroll.scrollHeight; }

  function stopTyping() {
    window.clearTimeout(typing);
    typing = 0;
  }

  /** The first greeting of a tab arrives after typing dots. A later opening shows it at once. */
  function greet(seen?: boolean) {
    if (!greeting || session || page || options.preview) return;
    const again = read(`${key}:greeted`, true);
    write(`${key}:greeted`, "1", true);
    if (again || seen || still()) return;
    typing = window.setTimeout(() => {
      typing = 0;
      typed = true;
      render();
    }, TYPING_MS);
  }

  function history() {
    const first = messages[0];
    const firstTime = Date.parse(first?.createdAt ?? "");
    return [
      ...olderMessages.filter((old) => Date.parse(old.createdAt) < firstTime && old.id !== first?.id),
      ...messages,
    ];
  }

  function downloadButton(key: string, name: string) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "download";
    button.dir = "auto";
    button.textContent = t.download + " · " + name;
    button.onclick = async () => {
      if (!session || !thread || options.preview) return;
      const { token } = session;
      const id = thread.id;
      const current = () => active && session?.token === token && thread?.id === id;
      const label = button.textContent;
      button.disabled = true;
      button.textContent = t.downloading;
      button.setAttribute("aria-busy", "true");
      try {
        await downloadFile(options, token, id, key, name, current);
      } catch {
        if (current()) { sendFeedback = t.downloadFailed; render(); }
      } finally {
        button.disabled = false;
        button.textContent = label;
        button.removeAttribute("aria-busy");
      }
    };
    return button;
  }

  function renderAnswer(bubble: HTMLElement, body: string) {
    // Only the final HTTPS URL is actionable. A price, when present, is its own server-supplied line.
    const lines = body.split("\n");
    const last = lines[lines.length - 1];
    const url = lines.length > 1 && /^https:\/\/[^\s]+$/.test(last) && httpsUrl(last);
    if (!url) { bubble.textContent = body; return; }
    lines.pop();
    const configure = /^\/f\/[^/]+\/?$/.test(new URL(url).pathname);
    const price = !configure && lines.length > 1 && /^(?:od )?\d+(?:[,.]\d{2})? (?:[A-Z]{3}|zł)$/.test(lines[lines.length - 1])
      ? lines.pop() : undefined;
    bubble.textContent = lines.join("\n");
    if (price) {
      const amount = document.createElement("strong");
      amount.textContent = price;
      bubble.append(amount);
    }
    const label = configure ? t.configure : t.open;
    const link = makeLink(url, label);
    link.setAttribute("aria-label", label + ". " + t.newTab);
    link.insertAdjacentHTML("beforeend", '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 19 19 5M6 5h13v13"/></svg>');
    bubble.append(link);
  }

  function renderCall(bubble: HTMLElement, url: string, ring?: boolean) {
    bubble.classList.add("call");
    const title = document.createElement("b");
    title.textContent = t.call;
    title.insertAdjacentHTML("afterbegin", '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="14" height="12" rx="2"/><path d="m16 10 6-3v10l-6-3"/></svg>');
    bubble.append(title, url ? ring ? t.ringHint : t.callInvite : t.callExpired);
    if (!url) return;
    const label = ring ? t.ring : t.join;
    const link = makeLink(url, label);
    link.setAttribute("aria-label", label + ". " + t.newTab);
    bubble.append(link);
  }

  /** `replying`: whose reply waits behind a bubble with typing dots. */
  function renderMessages(nearBottom: boolean, replying?: "agent" | "shop") {
    // `call`: the join address while the invite can be opened, "" for an expired or unsafe one.
    const rows: { id: string; body: string; label: string; divider?: "date" | "new-reply"; own?: boolean; state?: State; time?: string; retry?: Pending; className?: string; agent?: boolean; filename?: string; key?: string; call?: string; ring?: boolean }[] = [];
    // The first message, at once and before the visitor can send anything: what happens to their data.
    if (!pageUnavailable) rows.push({ id: "privacy", body: t.processing, label: shop, className: "row privacy" });
    // The greeting comes before the conversation, so it cannot arrive after its first message.
    if (messages.length || pending.length) stopTyping();
    if (greeting && !pageUnavailable) {
      rows.push(typing ? { id: "typing", body: "", label: shop, className: "row typing" }
        : { id: "greeting", body: greeting, label: shop, className: typed ? "row typed" : undefined });
    }
    let previousDate: string | undefined;
    for (const message of history()) {
      if (reveal.held(message.id) || (message.status === "pending" && pending.some(item => item.id === message.id))) continue;
      const shown = content(message);
      if (!shown) continue;
      const { own, fileKey, call, ai } = shown;
      const timestamp = Date.parse(message.createdAt);
      const sentAt = Number.isFinite(timestamp) ? time.format(timestamp) : undefined;
      if (sentAt) {
        const sentOn = date.format(timestamp);
        if (sentOn !== previousDate) {
          rows.push({ id: `date:${sentOn}`, body: sentOn, label: "", divider: "date" });
          previousDate = sentOn;
        }
      }
      if (message.id === unreadStart) rows.push({ id: "unread", body: t.newReply, label: "", divider: "new-reply" });
      const author = message.system ? t.system : own ? t.you : ai ? t.ai : shop;
      rows.push({
        id: message.id, body: message.body, own, agent: ai, call, ring: message.callInvite?.mode === "ring",
        key: fileKey, filename: fileKey ? message.attachmentName || t.download : undefined,
        label: sentAt && !own ? `${author} · ${sentAt}` : author,
        state: own ? (message.status === "pending" ? "sending" : message.receipt ?? "sent") : undefined, time: sentAt,
      });
    }
    for (const item of pending) {
      rows.push({
        id: item.id, body: item.draft.body, filename: item.draft.upload?.file.name, label: t.you, own: true,
        state: item.failed ? "unsent" : "sending", time: time.format(item.clickedAt),
        retry: item.failed && item.retryable && !lock ? item : undefined,
      });
    }
    if (replying) rows.push({ id: "typing-reply", body: "", label: replying === "agent" ? t.ai : shop, className: "row typing" });
    const latest = (pending.length && rows.find(row => row.own && row.id === latestOwnId)) || rows.filter(row => row.own).at(-1);
    const announcement = latest?.state ? t.latest + " · " + t[latest.state] + (latest.time ? " · " + latest.time : "") : "";
    if (receiptStatus.textContent !== announcement) receiptStatus.textContent = announcement;
    const nextIds = new Set(rows.map((row) => row.id));
    for (const child of Array.from(log.children) as HTMLElement[]) {
      if (!nextIds.has(child.dataset.id!)) child.remove();
    }
    const reduced = still();
    let cursor = log.firstElementChild;
    for (const row of rows) {
      let node = cursor as HTMLElement | null;
      if (node?.dataset.id !== row.id) {
        node = Array.from(log.children).find((child): child is HTMLElement => (child as HTMLElement).dataset.id === row.id) ?? document.createElement("div");
        node.dataset.id = row.id;
        log.insertBefore(node, cursor);
      }
      cursor = node.nextElementSibling;
      const added = !node.dataset.signature;
      const signature = JSON.stringify([row.body, row.label, row.own, !!row.agent, row.filename, row.key, !!row.state, row.call]);
      const detail = row.state ? t[row.state] + (row.time ? " · " + row.time : "") : "";
      if (node.dataset.signature !== signature) {
        node.dataset.signature = signature;
        const entering = node.classList.contains("entering");
        node.className = row.className ?? row.divider ?? (row.own ? "row own" : "row");
        // An edit during the entrance must not cut it.
        node.classList.toggle("entering", entering);
        if (row.divider) {
          node.textContent = row.body;
          continue;
        }
        const label = document.createElement("div");
        label.className = "meta";
        label.textContent = row.label;
        const bubble = document.createElement("p");
        bubble.className = "bubble";
        if (row.className === "row typing") {
          // Hidden from the live region: a screen reader hears only the message.
          node.setAttribute("aria-hidden", "true");
          bubble.append(typingDots("typing-dots"));
        } else if (row.call !== undefined) {
          renderCall(bubble, row.call, row.ring);
        } else if (row.agent) {
          renderAnswer(bubble, row.body);
        } else bubble.textContent = row.body;
        if (row.id === "privacy" && privacy) bubble.append(" ", makeLink(privacy, t.privacy));
        if (row.filename) {
          if (row.key) bubble.append(downloadButton(row.key, row.filename));
          else {
            const filename = document.createElement("span");
            filename.dir = "auto";
            filename.textContent = row.filename;
            bubble.append(filename);
          }
        }
        node.replaceChildren(label, bubble);
      }
      // Only a new row moves: a retry or a confirmed message keeps its place.
      if ((reveal.entered(row.id) || row.id === "typing-reply") && added && !reduced) {
        const entered = node;
        entered.classList.add("entering");
        entered.addEventListener("animationend", () => entered.classList.remove("entering"), { once: true });
      }
      if (row.state) {
        const state = node.querySelector("small") ?? document.createElement("small");
        if (!state.parentElement) {
          state.className = "meta receipt";
          node.append(state);
        }
        renderReceipt(state, row.state, detail);
      }
      const retry = node.querySelector<HTMLButtonElement>(".retry");
      if (row.retry) {
        const button = retry ?? document.createElement("button");
        if (!retry) {
          button.type = "button";
          button.className = "retry";
          button.textContent = t.retry;
          button.onclick = retryPending;
          node.append(button);
        }
        button.disabled = busy || awaitingStaff() || cooldownUntil > Date.now();
      } else retry?.remove();
    }
    if (nearBottom) scrollBottom();
  }

  function render() {
    // Capture this before the file disclosure or email card changes the scroll area.
    const nearBottom = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 70;
    const identity = find(".identity");
    const address = usableBuyer()?.email ?? (verified() ? session?.email ?? session?.verifiedEmail : undefined);
    identity.textContent = address ? `${t.as} ${address}` : session?.email ? `${t.saved} ${session.email}` : "";
    identity.hidden = !identity.textContent;
    // A /c/ page visitor already gave an address (the link came by e-mail) and never identifies.
    const offer = !page && !emailAlreadySet && !pageUnavailable && accepted && !session?.email && !verified() && !usableBuyer();
    addEmail.hidden = !offer || !session?.skipEmail || forceEmail;
    emailCard.hidden = !offer || (!!session?.skipEmail && !forceEmail);
    emailField.disabled = identifying;
    for (const button of emailCard.querySelectorAll("button")) button.disabled = identifying;
    olderButton.hidden = !(olderHasMore ?? pollingHasMore) || !thread;
    olderButton.disabled = loadingOlder;
    status.replaceChildren(lock || notice || (emailAlreadySet ? t.emailSet : ""));
    status.hidden = !status.textContent;
    if (contact && config.contactEmail && /^[^\s@?&]+@[^\s@?&]+$/.test(config.contactEmail)) {
      status.append(" ", makeLink(`mailto:${config.contactEmail}`, config.contactEmail));
    }
    if (sendError.textContent !== sendFeedback) sendError.textContent = sendFeedback;
    composer.hidden = pageUnavailable;
    uploadStatus.hidden = !upload;
    composer.setAttribute("aria-busy", String(busy));
    field.disabled = !!lock;
    field.readOnly = busy;
    const length = [...field.value].length;
    const seconds = Math.max(0, Math.ceil((cooldownUntil - Date.now()) / 1000));
    sendButton.textContent = seconds ? `${seconds} s` : sendFeedback === t.captchaError ? t.retry : t.send;
    const waiting = awaitingStaff();
    const restricted = busy || identifying || !!lock || !!seconds || waiting;
    const responder = find(".responder");
    const isPaused = paused();
    responder.hidden = !agent?.enabled || pageUnavailable;
    const name = isPaused ? t.staff : waiting ? t.transferring : t.ai;
    if (responder.textContent !== name) responder.textContent = name;
    const received = isPaused && messages[messages.length - 1]?.authorEmail !== "shop";
    const checking = !!replyId && !waiting && !isPaused && !lock;
    const peer = signals?.peer();
    // One pair of dots at a time: a held reply keeps those of the status line, or gets its own bubble.
    const held = reveal.typing();
    const replying = dots.parentElement ? undefined : held;
    const typingLabel = replying ? "" : held ? (held === "agent" ? t.agentTyping : t.staffTyping) : peer === "staff" ? t.staffTyping : peer === "agent" && !isPaused && !waiting && agent?.enabled ? t.agentTyping : "";
    const feedback = typingLabel || (responder.hidden || replying ? "" : received ? t.received : checking ? (replyTimer ? t.awaiting : t.delayed) : "");
    if (replyLabel.textContent !== feedback) replyLabel.textContent = feedback;
    if (typingLabel && !dots.parentElement) replyStatus.append(dots);
    else if (!typingLabel) dots.remove();
    replyStatus.hidden = !feedback;
    if (isPaused && root.activeElement === handoffButton) field.focus();
    handoffButton.hidden = responder.hidden || isPaused;
    handoffButton.disabled = restricted;
    if (attach) {
      attach.disabled = restricted || policyChanged;
      attach.hidden = !!selected;
    }
    attached.hidden = !selected || pageUnavailable;
    if (selected && isPaused) selected.analysis = false;
    const filename = find(".attached b");
    filename.title = filename.textContent = selected?.file.name ?? "";
    const disclosure = find("#bchat-disclosure");
    const recipient = !selected ? "" : selected.analysis ? t.aiFile : t.staffFile;
    if (disclosure.textContent !== recipient) disclosure.textContent = recipient;
    remove.disabled = busy;
    sendButton.setAttribute("aria-describedby", selected ? "bchat-disclosure bchat-error" : "bchat-error");
    sendButton.disabled = restricted || (!field.value.trim() && !selected) || length > max;
    counter.hidden = length < max * .8;
    counter.textContent = `${length} / ${max}`;
    // Only for a visitor with no conversation: a stored session has to say so first. A clicked
    // proactive message asks its own question, so the shop's suggestions would not fit under it.
    suggestions.hidden = !suggestions.childElementCount || page || pageUnavailable || !!lock || !!typing || accepted ||
      !!thread || !!messages.length || !!pending.length || (!!session && !hasRead) || greeting !== config.texts?.greeting;
    suggestions.classList.toggle("entering", typed);
    for (const button of suggestions.querySelectorAll("button")) button.disabled = restricted;
    renderMessages(nearBottom, replying);
  }

  function retryTime(error: ChatError) {
    return error.retryAfter ? `${t.retryAt} ${time.format(Date.now() + error.retryAfter * 1000)}.` : t.rate;
  }

  function unavailable() {
    resetSession();
    if (page) {
      pageUnavailable = true;
      lock = t.unavailable;
    } else {
      notice = t.gone;
    }
  }

  function handleError(error: unknown, polling = false) {
    if (!(error instanceof ChatError)) {
      sendFeedback = t.network;
      return;
    }
    switch (error.code) {
      case "blocked": lock = t.blocked; contact = false; break;
      case "thread_locked": lock = t.locked; contact = false; break;
      case "plan_required": unavailable(); if (!page) root.host.remove(); break;
      case "unauthorized":
      case "invalid_token":
      case "origin_not_allowed":
      case "live_chat_unavailable": unavailable(); break;
      case "visitor_limit": {
        const reason = error.data.reason;
        if (reason === "project_day") notice = t.capped;
        else if (reason === "hour") lock = error.retryAfter ? `${t.hour} ${retryTime(error)}` : t.hour;
        else lock = reason === "thread" ? t.thread : t.consecutive;
        contact = true;
        break;
      }
      case "project_capped": notice = t.capped; contact = true; break;
      case "rate_limited": notice = retryTime(error); contact = !polling; break;
      case "cooldown":
        cooldownUntil = Date.now() + 1000 * (error.retryAfter ?? 3);
        window.clearInterval(cooldownTimer);
        cooldownTimer = window.setInterval(() => {
          if (Date.now() >= cooldownUntil) window.clearInterval(cooldownTimer);
          render();
        }, 250);
        break;
      case "policy_changed":
        policyChanged = true;
        pending = pending.filter(item => !item.draft.upload);
        interruptedUploads.clear();
        draft = undefined;
        selected = undefined;
        sendFeedback = t.changed;
        break;
      case "limited": sendFeedback = t.rate; break;
      case "file_too_large": sendFeedback = t.tooLarge; break;
      case "invalid_file": sendFeedback = t.fileRejected; break;
      case "content_filtered": sendFeedback = t.filtered; break;
      case "moderation_link": sendFeedback = t.link; break;
      case "invalid":
      case "invalid_request": sendFeedback = t.invalid; break;
      case "captcha_failed":
      case "captcha_required":
      case "captcha_unavailable": sendFeedback = t.captchaError; break;
      default: sendFeedback = t.network;
    }
    if (lock) expirePending();
  }

  function expirePending() {
    for (const item of pending) {
      if (item.acceptedAt !== undefined && Date.now() - item.acceptedAt >= SEND_TIMEOUT && !item.failed) {
        item.failed = true;
        item.retryable = !lock;
      }
    }
  }

  const pollable = () => active && !options.preview && !!session && !pageUnavailable &&
    document.visibilityState !== "hidden" && Date.now() - lastActivity < IDLE;

  function awaitReply(id?: string) {
    window.clearTimeout(replyTimer);
    replyId = id;
    rapidPolls = id ? 2 : 0;
    // Keep tracking the message after the animation and faster polling end.
    replyTimer = id ? window.setTimeout(() => {
      replyTimer = 0;
      if (active) render();
    }, REPLY_WINDOW) : 0;
  }

  // Never accelerate an error backoff. Waiting alone is not evidence that the agent is typing.
  function pollDelay() {
    if (interval !== POLL || !replyTimer || lock) return interval;
    // The visitor token allows a burst of five requests, then one per three seconds.
    return rapidPolls > 0 ? REPLY_POLL : 4_000;
  }

  function schedule(delay = pollDelay()) {
    window.clearTimeout(pollTimer);
    pollTimer = 0;
    if (pollable()) pollTimer = window.setTimeout(() => void poll(), delay);
  }

  function reconcileUploads() {
    if (!thread || !interruptedUploads.size) return;
    for (const message of messages) {
      if (!interruptedUploads.has(message.id) || message.status === "pending" || !visitorUpload(message)) continue;
      interruptedUploads.delete(message.id);
      if (!persisted) {
        persisted = true;
        remember();
      }
      if (draft?.clientId !== message.id || selected !== draft.upload) continue;
      if (field.value.trim() === draft.body) field.value = "";
      selected = undefined;
      draft = undefined;
      if (sendFeedback === t.stopped) sendFeedback = "";
    }
  }

  async function poll(refresh = false) {
    if (!pollable() || !session) return;
    if (pollInFlight) {
      pollAgain ||= refresh;
      return;
    }
    window.clearTimeout(pollTimer);
    pollTimer = 0;
    if (!busy && !identifying) {
      syncBuyer();
      if (!session) { render(); return; }
    }
    pollInFlight = true;
    if (rapidPolls) rapidPolls--;
    const { token } = session;
    try {
      const result = await transport(token).getVisitorThread();
      if (!active || token !== session?.token) return;
      if (thread && result.thread && thread.id !== result.thread.id) {
        handoffDraft = undefined;
        draft = undefined;
        selected = undefined;
        pending = [];
        latestOwnId = undefined;
        interruptedUploads.clear();
        awaitReply();
      }
      if (historyToken === token && thread && thread.id === result.thread?.id) {
        retainReceipts(history(), result.messages);
      } else {
        // Another conversation or visitor. Only a thread that has just begun keeps its first reply new.
        if (thread || historyToken !== token) reveal.rehydrate();
        stopActivity();
        olderMessages = [];
        olderHasMore = undefined;
        hasRead = false;
        unreadStart = undefined;
      }
      historyToken = token;
      thread = result.thread;
      max = result.messageMax || max;
      accepted ||= !!thread;
      const seen = read(`${key}:seen`);
      if (!hasRead) {
        hasRead = true;
        const seenIndex = result.messages.findIndex((message) => message.id === seen);
        const incoming = result.messages.slice(seenIndex + 1).filter((message) => message.authorEmail === "shop");
        const unread = thread?.unread ?? (!page ? incoming.length : 0);
        if (unread) unreadStart = incoming.slice(-unread)[0]?.id;
      }
      if (olderMessages.length) {
        const returned = new Set(result.messages.map((message) => message.id));
        const first = Date.parse(result.messages[0]?.createdAt ?? "");
        olderMessages = [...olderMessages, ...messages.filter((message) =>
          !returned.has(message.id) && Date.parse(message.createdAt) < first,
        )];
      }
      messages = result.messages;
      syncActivity();
      reconcileUploads();
      if (replyId) {
        const sent = messages.findIndex((message) => message.id === replyId);
        if (paused() || (sent >= 0 && messages.slice(sent + 1).some((message) => message.authorEmail === "shop"))) {
          awaitReply();
        }
      }
      pollingHasMore = result.hasMore;
      syncReveal();
      persistSeen();
      options.clearBadge();
      if (lock !== t.blocked) {
        const left = thread?.limitsLeft;
        if (thread?.composerLocked) {
          lock = left?.thread === 0 ? t.thread : left?.hour === 0 ? t.hour : left?.consecutive === 0 ? t.consecutive : t.locked;
          contact = lock !== t.locked;
        } else {
          lock = undefined;
          contact = false;
        }
      }
      reconcilePending();
      if (sendFeedback === t.network) sendFeedback = "";
      if (notice === t.rate || notice.startsWith(t.retryAt)) notice = "";
      interval = POLL;
    } catch (error) {
      if (!active || token !== session?.token) return;
      handleError(error, true);
      if (error instanceof ChatError && [0, 429, 503].includes(error.status)) {
        interval = Math.min(60_000, Math.max(interval * 2, (error.retryAfter ?? 0) * 1000));
      }
    } finally {
      pollInFlight = false;
      if (active) {
        expirePending();
        if (replyId && pending.some((item) => item.failed && item.id === replyId)) awaitReply();
        render();
        const next = pollAgain;
        pollAgain = false;
        schedule(next ? 0 : pollDelay());
      }
    }
  }

  function syncReveal() {
    reveal.sync(history().map((message) => {
      const shown = content(message);
      return { id: message.id, from: shown ? (shown.own ? "own" : shown.ai ? "agent" : "shop") : undefined };
    }));
  }

  olderButton.onclick = async () => {
    const first = history()[0];
    if (!session || historyToken !== session.token || !thread || !first || loadingOlder) return;
    const { token } = session;
    const threadId = thread.id;
    const oldHeight = scroll.scrollHeight;
    loadingOlder = true;
    render();
    try {
      const older = await transport(token).getOlderMessages(threadId, first.id);
      if (token !== session?.token || thread?.id !== threadId) return;
      const ids = new Set(olderMessages.map((message) => message.id));
      olderMessages = [...older.messages.reverse().filter((message) => !ids.has(message.id)), ...olderMessages];
      olderHasMore = older.hasMore;
      syncReveal();
      syncActivity();
      render();
      scroll.scrollTop += scroll.scrollHeight - oldHeight;
    } catch (error) {
      if (token === session?.token) handleError(error, true);
    } finally {
      loadingOlder = false;
      render();
    }
  };

  async function upgrade(panelToken: string) {
    try {
      const current = session!;
      const identified = await requestSession(options, { panelToken }, current.token);
      if (current !== session) return;
      session = identified;
      stopActivity();
      remember();
      void poll(true);
    } catch (error) {
      // Only a refused panel session marks the buyer invalid; a network error may pass.
      if (error instanceof ChatError && [401, 403, 409].includes(error.status)) invalidBuyer = panelToken;
    }
  }

  function pageUrl() {
    return location.origin + location.pathname;
  }

  // A poll can see the stored message before the POST finishes, including after a lost response.
  function accept(item: Pending) {
    if (item.acceptedAt !== undefined) return;
    item.acceptedAt = Date.now();
    const input = item.draft;
    if (input === handoffDraft) handoffDraft = undefined;
    if (input === draft) {
      if (field.value.trim() === input.body) field.value = "";
      if (selected === input.upload) selected = undefined;
      draft = undefined;
    }
    interruptedUploads.delete(input.clientId);
    persisted = accepted = true;
    remember();
    const index = messages.findIndex(message => message.id === item.id);
    const answered = index >= 0 && messages.slice(index + 1).some(message => message.authorEmail === "shop");
    awaitReply(agent?.enabled && !paused() && !awaitingStaff() && !answered ? item.id : undefined);
  }

  function reconcilePending() {
    if (!pending.length || !thread) return;
    const stored = new Map(messages.map(message => [message.id, message]));
    pending = pending.filter(item => {
      const message = stored.get(item.id);
      if (!message || message.status === "pending") return true;
      if (!message.system && !message.deleted && message.authorEmail && message.authorEmail !== "shop" &&
        (item.draft.upload ? visitorUpload(message) : !message.agent) && (!item.failed || item.retryable)) accept(item);
      return false;
    });
  }

  /** The server may name the message anew. Its row stays the same one, unless a poll has already added the new one. */
  function renamePending(item: Pending, id: string) {
    const rows = [...log.children] as HTMLElement[];
    const row = rows.find(({ dataset }) => dataset.id === item.id);
    if (row && !rows.some(({ dataset }) => dataset.id === id)) row.dataset.id = id;
    if (item.id !== id) reveal.enter(id);
    item.id = latestOwnId = id;
  }

  function retryPending(event: MouseEvent) {
    const button = event.currentTarget as HTMLButtonElement;
    if (!button.isConnected) return;
    const item = pending.find(candidate => candidate.id === button.parentElement?.dataset.id);
    if (item?.failed && item.retryable) void send(item.draft, item);
  }

  async function send(input: Draft, retry?: Pending) {
    if (busy || identifying || awaitingStaff() || lock || !active || cooldownUntil > Date.now()) return;
    if (options.preview) { notice = t.preview; render(); return; }
    restoreStoredSession();
    const previous = session;
    syncBuyer();
    if (previous !== session || (retry && !pending.includes(retry)) || (page && !session)) { render(); return; }
    busy = true;
    signals?.typing(false);
    sendFeedback = "";
    notice = "";
    contact = false;
    const item: Pending = { draft: input, id: retry?.id ?? input.clientId, clickedAt: Date.now() };
    pending = [...pending.filter(other => other.draft.clientId !== input.clientId), item];
    latestOwnId = item.id;
    reveal.enter(item.id);
    reveal.act();
    render();
    scrollBottom();
    try {
      const customer = usableBuyer();
      if (session && !verified() && customer && !page) await upgrade(customer.token);
      if (!pending.includes(item)) return;
      if (!session) {
        abortChallenge = new AbortController();
        const proof = await challenge(options, dark ? "dark" : "light", captcha, abortChallenge.signal);
        abortChallenge = undefined;
        if (!active || !pending.includes(item)) {
          pending = pending.filter(other => other !== item);
          return;
        }
        const currentBuyer = getBuyer();
        const created = await requestSession(options, { ...proof, locale, panelToken: currentBuyer?.token });
        if (!active || !pending.includes(item)) {
          pending = pending.filter(other => other !== item);
          return;
        }
        session = created;
        if (currentBuyer && !session.verified) invalidBuyer = currentBuyer.token;
        // The check may take seconds. The message leaves only now.
        reveal.act();
      }
      const source = page ? undefined : pageUrl();
      // Only a previously accepted upload may be retried independently of the current disclosure.
      if (input.upload && (policyChanged || (retry?.acceptedAt === undefined && input.upload !== selected))) {
        throw new ChatError("policy_changed", 409);
      }
      if (input.upload && paused()) input.upload.analysis = false;
      const sendingSession = session;
      let message: ChatMessage;
      if (input.upload) {
        upload = new AbortController();
        uploadTimer = window.setTimeout(() => upload?.abort("timeout"), 45_000);
        render();
        try {
          message = await uploadFile(options, session.token, input.upload, input.clientId, input.body, source, upload.signal);
        } catch (error) {
          if (sendingSession !== session || !pending.includes(item)) return;
          // A definitive rejection keeps its specific error and cannot trigger reconciliation.
          if (error instanceof ChatError && error.status >= 400 && error.status < 500 && error.status !== 408) throw error;
          pending = pending.filter(other => other !== item);
          interruptedUploads.add(input.clientId);
          sendFeedback = t.stopped;
          void poll(true);
          return;
        }
      } else {
        if (draft === input && field.value.trim() === input.body) field.value = "";
        message = await transport(session.token).sendVisitorMessage({ ...input, pageUrl: source });
      }
      syncBuyer();
      if (sendingSession !== session || !pending.includes(item)) return;
      renamePending(item, message.id || input.clientId);
      accept(item);
      reconcilePending();
      if (interval === POLL && (!thread || replyId || awaitingStaff())) schedule(thread && replyId ? REPLY_POLL : 1000);
      else if (!pollTimer && !pollInFlight) schedule();
      requestAnimationFrame(scrollBottom);
    } catch (error) {
      syncBuyer();
      if (!pending.includes(item)) return;
      if (input.upload && !upload) {
        // The request never reached multipart. Keep only the composer's removable selection.
        pending = pending.filter(other => other !== item);
      } else {
        item.failed = true;
        item.retryable = !input.upload && (!(error instanceof ChatError) || !error.status || error.status >= 500);
      }
      if (input === draft && !field.value) field.value = input.body;
      handleError(error);
    } finally {
      window.clearTimeout(uploadTimer);
      upload = undefined;
      abortChallenge = undefined;
      busy = false;
      render();
    }
  }

  async function identifyEmail() {
    if (!session || identifying || busy || options.preview) return;
    identifying = true;
    emailError.textContent = "";
    emailField.removeAttribute("aria-invalid");
    render();
    try {
      session = await requestSession(options, { email: emailField.value.trim().toLowerCase() }, session.token);
      stopActivity();
      forceEmail = false;
      remember();
      void poll(true);
      field.focus();
    } catch (error) {
      if (error instanceof ChatError && error.code === "invalid_token") unavailable();
      else if (error instanceof ChatError && error.code === "email_already_set") { emailAlreadySet = true; field.focus(); }
      else if (error instanceof ChatError && error.status === 429) emailError.textContent = retryTime(error);
      else if (error instanceof ChatError && error.status === 400) {
        emailError.textContent = t.emailInvalid;
        emailField.setAttribute("aria-invalid", "true");
      } else emailError.textContent = t.network;
    } finally {
      identifying = false;
      render();
      if (!emailCard.hidden) emailField.focus();
    }
  }

  function activity() {
    const idle = Date.now() - lastActivity >= IDLE;
    lastActivity = Date.now();
    if (idle && !pollInFlight) schedule(0);
  }

  function viewport() {
    const mobile = motion.matches;
    if (mobile) dialog.setAttribute("aria-modal", "true");
    else dialog.removeAttribute("aria-modal");
    if (mobile && !scrollerLocked) {
      previousOverflow = document.documentElement.style.overflow;
      document.documentElement.style.overflow = "hidden";
      scrollerLocked = true;
    } else if (!mobile && scrollerLocked) {
      document.documentElement.style.overflow = previousOverflow;
      scrollerLocked = false;
    }
    const view = window.visualViewport;
    if (view) {
      dialog.style.setProperty("--viewport", `${view.height}px`);
      dialog.style.setProperty("--viewport-top", `${view.offsetTop}px`);
    }
    if (mobile) scrollBottom();
  }

  function toggleMenu(open: boolean) {
    menu.hidden = !open;
    menuButton.setAttribute("aria-expanded", String(open));
    if (open) reportLink.href = reportHref();
    if (open) menu.querySelector<HTMLElement>("[role=menuitem]:not([hidden])")?.focus();
  }

  const isMenuControl = (node: EventTarget | null) =>
    node === menuButton || (node instanceof window.Node && menu.contains(node));

  dialog.addEventListener("focusout", (event) => {
    if (!menu.hidden && !isMenuControl(event.relatedTarget)) toggleMenu(false);
  });

  menuButton.onclick = () => {
    const open = menu.hidden;
    toggleMenu(open);
    if (!open) menuButton.focus();
  };
  menu.onclick = (event) => {
    if (event.target === addEmail) return;
    toggleMenu(false);
    menuButton.focus();
  };
  closeButton.onclick = options.close;
  dialog.onkeydown = (event) => {
    if (event.key === "Escape") {
      if (!menu.hidden) { toggleMenu(false); menuButton.focus(); }
      else if (!page) options.close();
      else return;
      event.preventDefault();
      event.stopPropagation();
    }
    if (menuButton === root.activeElement && menu.hidden && event.key === "ArrowDown") {
      toggleMenu(true);
      event.preventDefault();
      return;
    }
    if (!menu.hidden && ["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      const links = [...menu.querySelectorAll<HTMLElement>("[role=menuitem]:not([hidden])")];
      const index = links.indexOf(root.activeElement as HTMLElement);
      const next = event.key === "Home" ? 0 : event.key === "End" ? links.length - 1
        : (index + (event.key === "ArrowDown" ? 1 : links.length - 1)) % links.length;
      links[next]?.focus();
      event.preventDefault();
    }
    if (event.key !== "Tab" || !motion.matches) return;
    const controls = [...dialog.querySelectorAll<HTMLElement>("button:not(:disabled),a,input:not(:disabled),textarea:not(:disabled),.interactive iframe")]
      .filter((element) => !element.closest("[hidden]") && element.getClientRects().length > 0);
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey && root.activeElement === first) { event.preventDefault(); last?.focus(); }
    if (!event.shiftKey && root.activeElement === last) { event.preventDefault(); first?.focus(); }
  };
  cancel.onclick = () => {
    upload?.abort("cancel");
    field.focus();
  };
  handoffButton.onclick = () => {
    field.focus();
    handoffDraft ??= { body: t.request, clientId: crypto.randomUUID(), requestStaff: true };
    void send(handoffDraft);
  };
  const offered = Array.isArray(config.texts?.suggestions) ? config.texts.suggestions : [];
  for (const text of offered.slice(0, SUGGESTIONS)) {
    const body = typeof text === "string" ? text.trim() : "";
    if (!body) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.dir = "auto";
    button.textContent = body;
    button.onclick = () => {
      // The button is about to disappear. Text the visitor has already typed stays in the field.
      field.focus();
      void send({ body, clientId: crypto.randomUUID() });
    };
    suggestions.append(button);
  }
  if (picker && attach && agent) {
    attach.onclick = () => {
      formats.hidden = false;
      picker.click();
    };
    picker.onchange = () => {
      const file = picker.files?.[0];
      picker.value = "";
      if (!file || busy || awaitingStaff() || policyChanged) return;
      formats.hidden = true;
      sendFeedback = "";
      try {
        selected = selectUpload(file, agent.version, !!(agent.enabled && agent.analysis && !paused()));
        draft = undefined;
      } catch (error) { handleError(error); }
      render();
      field.focus();
    };
  }
  remove.onclick = () => {
    selected = undefined;
    draft = undefined;
    sendFeedback = "";
    render();
    field.focus();
  };
  field.onblur = () => signals?.typing(false);
  field.oninput = () => {
    if (!busy) {
      signals?.typing(root.activeElement === field && !!field.value.trim() && !lock);
      sendFeedback = "";
      render();
    }
  };
  field.onkeydown = (event) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    if (!sendButton.disabled) composer.requestSubmit();
  };
  composer.onsubmit = (event) => {
    event.preventDefault();
    if (sendButton.disabled) return;
    formats.hidden = true;
    const body = field.value.trim();
    if ((!body && !selected) || [...body].length > max) return;
    if (draft?.body !== body || draft.upload !== selected) draft = { body, upload: selected, clientId: crypto.randomUUID() };
    void send(draft);
  };
  emailCard.onsubmit = (event) => { event.preventDefault(); void identifyEmail(); };
  find<HTMLButtonElement>(".skip").onclick = () => {
    if (session) session.skipEmail = true;
    forceEmail = false;
    remember();
    render();
    field.focus();
  };
  addEmail.onclick = () => {
    toggleMenu(false);
    forceEmail = true;
    render();
    emailField.focus();
    scrollBottom();
  };

  /** Prefills the composer. Text the visitor already typed wins, and nothing is sent. */
  function applyHandoff(handoff: PanelHandoff | undefined) {
    if (typeof handoff?.message === "string" && handoff.message.trim()) {
      if (active && !typing && greeting !== handoff.message) {
        // In an open panel the new text arrives as a message, it does not swap under the visitor's eyes.
        log.querySelector('[data-id="greeting"]')?.remove();
        typed = false;
        reveal.enter("greeting");
      }
      greeting = handoff.message;
    }
    if (handoff?.seen) stopTyping();
    if (typeof handoff?.draft === "string" && !field.value.trim()) field.value = handoff.draft;
  }

  function focusField() {
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }

  return {
    open(handoff) {
      applyHandoff(handoff);
      if (active) {
        render();
        if (handoff?.draft && !field.disabled) focusField();
        return;
      }
      active = true;
      life = new AbortController();
      const listener = { signal: life.signal };
      if (page && !session) session = options.session;
      restoreStoredSession();
      syncBuyer();
      if (page && !session) unavailable();
      lastActivity = Date.now();
      setTheme();
      viewport();
      greet(handoff?.seen);
      render();
      // The hosted /c/ page is a page, not a dialog: it opens with nothing focused, as any page does.
      if (!page) {
        if (field.disabled || pageUnavailable) menuButton.focus();
        else focusField();
      }
      dialog.addEventListener("input", activity, listener);
      window.addEventListener("blur", () => signals?.typing(false), listener);
      const viewChanged = () => {
        activity();
        signals?.viewChanged();
      };
      window.addEventListener("focus", viewChanged, listener);
      scroll.addEventListener("scroll", viewChanged, listener);
      dialog.addEventListener("click", activity, listener);
      dialog.addEventListener("focusin", activity, listener);
      motion.addEventListener("change", viewport, listener);
      system.addEventListener("change", setTheme, listener);
      window.visualViewport?.addEventListener("resize", viewport, listener);
      window.visualViewport?.addEventListener("scroll", viewport, listener);
      document.addEventListener("pointerdown", (event) => {
        if (!menu.hidden && !event.composedPath().some(isMenuControl)) toggleMenu(false);
      }, { ...listener, capture: true });
      window.addEventListener("storage", (event) => {
        if (busy || identifying) return;
        const previous = session;
        if (event.key === key || event.key === null) restoreStoredSession();
        syncBuyer();
        render();
        if (session && session !== previous) void poll(true);
      }, listener);
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState !== "hidden") {
          lastActivity = Date.now();
          schedule(0);
        } else {
          stopActivity();
          schedule();
        }
        reveal.wake();
        render();
      }, listener);
      if (session && !options.preview) void poll(true);
    },
    close() {
      active = false;
      stopActivity();
      life?.abort();
      abortChallenge?.abort();
      stopTyping();
      reveal.reset();
      // A hidden panel would play the entrances again when it opens.
      typed = false;
      suggestions.classList.remove("entering");
      for (const row of log.querySelectorAll(".typed,.entering")) row.classList.remove("typed", "entering");
      window.clearTimeout(pollTimer);
      pollTimer = 0;
      if (scrollerLocked) document.documentElement.style.overflow = previousOverflow;
      scrollerLocked = false;
      toggleMenu(false);
    },
  };
}

type HostedPageConfig = {
  mode: "page";
  token: string;
  expiresAt: number;
  projectKey: string;
  locale: PanelOptions["locale"];
  projectId: string;
  chatUrl: string;
  shopName: string;
  greeting: string;
  accent: string;
  theme: ChatConfig["look"]["theme"];
  avatarUrl?: string;
  logoUrl?: string | null;
  radius?: number;
  agent?: ChatConfig["agent"];
  privacyUrl: string | null;
  contactEmail: string | null;
  limits: ChatConfig["limits"];
};

export function mountHostedPage() {
  const inline = document.getElementById("bitsnap-chat-page-config");
  const host = document.getElementById("bitsnap-chat-page");
  if (!inline || !host || host.shadowRoot) return;
  try {
    const data = JSON.parse(inline.textContent ?? "") as HostedPageConfig;
    const { projectKey, locale, token, expiresAt } = data;
    const apiOrigin = location.origin;
    const config: ChatConfig = {
      enabled: true,
      projectId: data.projectId,
      chatUrl: data.chatUrl,
      texts: { greeting: data.greeting, shopName: data.shopName },
      look: { accent: data.accent, theme: data.theme, position: "bottom-right", avatarUrl: data.avatarUrl, logoUrl: data.logoUrl, radius: data.radius },
      agent: data.agent,
      privacyUrl: data.privacyUrl,
      contactEmail: data.contactEmail,
      limits: data.limits,
      origins: [],
      challengeOrigin: apiOrigin,
      captchaContext: "",
    };
    const root = host.attachShadow({ mode: "open" });
    const target = root.appendChild(document.createElement("div"));
    mount({
      protocol: PROTOCOL, root, target, mode: "page", apiOrigin, projectKey, locale, config,
      session: { token, expiresAt }, close() {}, clearBadge() {},
    })?.open();
  } catch {
    // Keep the hosted credential and page URL out of diagnostics.
    console.error("[live-chat] Could not mount the hosted conversation.");
  }
}

if (typeof window !== "undefined") {
  window.BitsnapChatPanel = { protocol: PROTOCOL, mount };
  mountHostedPage();
}
