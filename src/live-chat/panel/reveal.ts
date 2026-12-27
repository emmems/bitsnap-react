/** The shortest wait from the visitor's action to a reply, and between two replies. The aim is 500 ms, plus late timers. */
export const REPLY_DELAY = 550;
/** Dots on screen for less than this only flicker. */
export const MIN_DOTS = 260;
/** After a longer absence only the last replies come one by one. */
export const MAX_STEPS = 4;

/** Who a message in the log is from. `undefined`: it shows nothing (deleted or empty). */
export type From = "own" | "agent" | "shop" | undefined;
export type Entry = { id: string; from: From };

/**
 * Decides when a new message appears. A reply that comes right after the visitor's
 * action waits behind typing dots, and several replies come one after another.
 * History and the visitor's own messages never wait. It holds ids only: a held
 * message that is edited or deleted needs no care here.
 *
 * `changed` runs when messages appear outside of `sync`.
 */
export function createRevealQueue({ paused, changed }: { paused: () => boolean; changed: () => void }) {
  const known = new Set<string>();
  const entering = new Set<string>();
  let queue: { id: string; from: "agent" | "shop" }[] = [];
  let hydrated = false;
  /** When the next reply may appear. `performance.now()`, so a changed system clock cannot hold a message. */
  let nextAt = 0;
  let timer = 0;

  function enter(id: string) {
    known.add(id);
    entering.add(id);
  }

  function release(count: number) {
    for (const { id } of queue.splice(0, count)) entering.add(id);
  }

  /** Releases what is due and plans the rest. Returns whether something appeared. */
  function run() {
    window.clearTimeout(timer);
    timer = 0;
    if (paused()) return false;
    const now = performance.now();
    const held = queue.length;
    while (queue.length && nextAt <= now) {
      release(Math.max(1, queue.length - MAX_STEPS + 1));
      nextAt += REPLY_DELAY;
    }
    if (queue.length) {
      timer = window.setTimeout(() => {
        // Early by a fraction or late on a busy page: one reply now, the next after a full pause.
        nextAt = performance.now();
        wake();
      }, nextAt - now);
    }
    return queue.length < held;
  }

  /** Call when the tab is hidden or shown. */
  function wake() {
    if (run()) changed();
  }

  return {
    enter,
    wake,
    /** The visitor sent something. Replies to the previous message do not wait for the new one. */
    act() {
      nextAt = performance.now() + REPLY_DELAY;
      if (!queue.length) return;
      window.clearTimeout(timer);
      release(queue.length);
      changed();
    },
    /** The next list may be another conversation: without a known message in it, all of it is history. */
    rehydrate() { hydrated = false; },
    /** Takes the whole list, oldest first. */
    sync(entries: Entry[]) {
      // What comes before the first known message is older history.
      const first = entries.findIndex(({ id }) => known.has(id));
      const start = first < 0 && !hydrated ? entries.length : first;
      hydrated = true;
      const shown = new Set(entries.filter(({ from }) => from).map(({ id }) => id));
      queue = queue.filter(({ id }) => shown.has(id));
      const idle = !queue.length;
      entries.forEach(({ id, from }, index) => {
        if (known.has(id)) return;
        known.add(id);
        if (index < start || !from) return;
        if (from === "own") entering.add(id);
        else queue.push({ id, from });
      });
      if (idle && queue.length) {
        const now = performance.now();
        nextAt = nextAt > now ? Math.max(nextAt, now + MIN_DOTS) : now;
      }
      run();
    },
    held: (id: string) => queue.some((item) => item.id === id),
    /** True once for a message that should play its entrance. */
    entered: (id: string) => entering.delete(id),
    /** Who the typing dots stand for while a reply waits. */
    typing: () => paused() ? undefined : queue[0]?.from,
    /** Forgets everything, so nothing stays hidden. */
    reset() {
      window.clearTimeout(timer);
      timer = 0;
      queue = [];
      known.clear();
      entering.clear();
      hydrated = false;
      nextAt = 0;
    },
  };
}
