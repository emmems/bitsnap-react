import { ChatError, visitorActivity, type ChatClientOptions } from "../../chat/client";
import type { ChatMessage } from "../../chat/types";

type Options = ChatClientOptions & {
  threadId: string;
  scroll: HTMLElement;
  log: HTMLElement;
  active: () => boolean;
  refresh: () => void;
  changed: () => void;
};
const HEARTBEAT = 1750;
const BATCH = 50;
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/;

function stored(message: ChatMessage) {
  return uuid.test(message.id) && !message.system && !message.deleted && message.status !== "pending";
}

function advance(message: ChatMessage, value: unknown) {
  if (message.receipt === "read" || message.receipt === value) return false;
  if (value !== "read" && value !== "delivered") return false;
  message.receipt = value;
  return true;
}

/** Preserve confirmed receipts across stale history responses, including from older servers. */
export function retainReceipts(previous: ChatMessage[], next: ChatMessage[]) {
  const prior = new Map(previous.map(message => [message.id, message]));
  for (const message of next) {
    const old = prior.get(message.id);
    if (old && old.authorEmail === message.authorEmail && message.authorEmail !== "shop" && stored(old) && stored(message)) {
      advance(message, old.receipt);
    }
  }
}

/** One instance per authenticated visitor, thread and open panel. No draft or page data crosses this boundary. */
export function trackActivity(options: Options) {
  const post = visitorActivity(options, options.threadId);
  const own = new Map<string, ChatMessage>();
  const incoming = new Set<string>();
  const delivered = new Set<string>();
  const read = new Set<string>();
  let latest = "";
  let watching = 0;
  let peer = "";
  let local = false;
  let announced = false;
  let closed = false;
  let request: AbortController | undefined;
  let timer = 0;
  let expires = 0;
  let idle = 0;
  let retryAt = 0;
  let backoff = HEARTBEAT;
  let expedited = false;
  let followUp = false;

  function setPeer(value: string) {
    window.clearTimeout(expires);
    if (value) expires = window.setTimeout(() => setPeer(""), 5000);
    if (peer === value) return;
    peer = value;
    options.changed();
  }

  function update(history: ChatMessage[]) {
    const first = !timer && !request;
    const previous = latest;
    latest = history.at(-1)?.id ?? "";
    incoming.clear();
    own.clear();
    for (const message of history) {
      if (!stored(message)) continue;
      if (message.authorEmail === "shop") {
        if (!read.has(message.id)) incoming.add(message.id);
      } else {
        own.set(message.id, message);
      }
    }
    if (first || previous !== latest || [...incoming].some(id => !delivered.has(id))) soon();
  }

  // Read only bubbles actually in view in the focused tab. A long reply can exceed the viewport.
  function visibleIds() {
    const ids: string[] = [];
    if (!incoming.size || !document.hasFocus()) return ids;
    const box = options.scroll.getBoundingClientRect();
    const top = Math.max(box.top, 0);
    const bottom = Math.min(box.bottom, window.innerHeight);
    for (const row of options.log.children as HTMLCollectionOf<HTMLElement>) {
      const id = row.dataset.id!;
      if (!incoming.has(id)) continue;
      const bubble = row.querySelector(".bubble")?.getBoundingClientRect();
      if (!bubble?.height || !bubble.width || bubble.left >= window.innerWidth || bubble.right <= 0) continue;
      const height = Math.min(bubble.bottom, bottom) - Math.max(bubble.top, top);
      if (height > 0 && height >= Math.min(bubble.height, bottom - top) / 2) ids.push(id);
      if (ids.length === BATCH) break;
    }
    return ids;
  }

  function schedule(delay: number) {
    window.clearTimeout(timer);
    timer = window.setTimeout(sync, Math.max(delay, retryAt - Date.now()));
  }

  function soon() {
    if (closed) return;
    if (request) followUp = true;
    else if (!expedited) {
      expedited = true;
      schedule(60);
    }
  }

  async function sync() {
    timer = 0;
    expedited = false;
    if (closed || !options.active()) return;
    const seen = visibleIds();
    const received = [...incoming].filter(id => !delivered.has(id) && !seen.includes(id)).slice(0, BATCH);
    const waiting = [...own.values()].filter(message => message.receipt !== "read").reverse();
    if (watching >= waiting.length) watching = 0;
    const watch = waiting.slice(watching, watching + BATCH);
    watching += watch.length;
    const typing = local;
    const signal = typing || announced ? typing : undefined;
    announced ||= typing;
    const controller = new AbortController();
    request = controller;
    const timeout = window.setTimeout(() => controller.abort(), 4500);
    try {
      const result = await post({
        ...(signal !== undefined && { typing: signal }),
        ...(seen.length && { read: seen }),
        ...(received.length && { delivered: received }),
        ...(watch.length && { watch: watch.map(message => message.id) }),
      }, controller.signal);
      if (closed || !options.active()) return;
      backoff = HEARTBEAT;
      retryAt = 0;
      announced = typing;
      for (const id of received) delivered.add(id);
      for (const id of seen) {
        incoming.delete(id);
        read.add(id);
      }
      let changed = false;
      for (const { id, authorEmail } of watch) {
        const message = own.get(id);
        if (message && message.authorEmail === authorEmail && advance(message, result.statuses[id])) changed = true;
      }
      if (changed) options.changed();
      setPeer(result.typing);
      if (result.latest && result.latest !== latest && uuid.test(result.latest)) options.refresh();
    } catch (error) {
      // The independent history poll remains available on older servers and during failures.
      if (closed) return;
      backoff = Math.min(60_000, backoff * 2);
      retryAt = Date.now() + Math.max(backoff, error instanceof ChatError ? (error.retryAfter ?? 0) * 1000 : 0);
    } finally {
      window.clearTimeout(timeout);
      request = undefined;
      if (!closed && options.active()) schedule(followUp ? 100 : HEARTBEAT);
      followUp = false;
    }
  }

  function typing(value: boolean) {
    window.clearTimeout(idle);
    if (value) idle = window.setTimeout(() => typing(false), 2500);
    if (local === value) return;
    local = value;
    soon();
  }

  return {
    token: options.token, threadId: options.threadId,
    update, typing,
    viewChanged() {
      if (incoming.size && !request && !expedited && visibleIds().length) soon();
    },
    peer: () => peer,
    close() {
      closed = true;
      window.clearTimeout(timer);
      window.clearTimeout(idle);
      window.clearTimeout(expires);
      request?.abort();
      // The server expires abandoned indicators even if this best-effort stop cannot arrive.
      if (announced) void post({ typing: false }, AbortSignal.timeout(3000)).catch(() => {});
    },
  };
}
