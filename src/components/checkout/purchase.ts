import { PENDING_ORDER_MAX_AGE_MS, type PendingOrder, type PendingOrderLine } from "./pending-order";

/**
 * Who owns a purchase, from the press until it is known what became of it: for the cart, or for a button with its own
 * products.
 *
 * Everything known about its orders is one record in the browser, so every tab, a reload and the way back from the bank
 * read the same. An order is written there before anything is sent, under a lock, and only when no other payment is open.
 * It goes away when the server says that it is paid or cannot be paid any more, never because of a page or a timer; until
 * then it is looked up. Each order has its own lines, code and address of the bank, so an older one never touches those of
 * another.
 *
 * | step       | what is known                          | the buyer can                       |
 * | ---------- | -------------------------------------- | ----------------------------------- |
 * | `buying`   | the way to the checkout is being made  | wait                                |
 * | `sending`  | the payment was sent, no answer yet    | wait                                |
 * | `accepted` | the gateway took it                    | ask again                           |
 * | `unknown`  | no answer came                         | ask again, end it and pay another way |
 * | `bank`     | the bank wants the buyer               | finish it, end it and pay another way |
 * | `page`     | the card was refused, a page is left   | the same                            |
 * | none       | an order of the checkout               | everything                          |
 *
 * `isWarned`: the buyer wanted to pay another way, the end could not be confirmed, and they read that both can be charged.
 */

export type PurchaseStep = "buying" | "sending" | "accepted" | "unknown" | "bank" | "page";

/** The fields of `PendingOrder` stay first in the record: an older version in another tab reads them. */
export type PurchaseOrder = PendingOrder & {
  /** The code it was made with, `null` for none. Absent from an older version. */
  code?: string | null;
  step?: PurchaseStep;
  /** When the step began. */
  since?: number;
  /** The tab that sends it. */
  by?: string;
  /** Where the buyer finishes it. */
  url?: string;
  /** The server has it. */
  isSeen?: true;
  isWarned?: true;
};

/** Nothing was charged, and the buyer can act on it; `failed` when there is nothing more to say. */
export type PurchaseRefusal = "price" | "cart" | "delivery" | "method" | "point" | "free" | "failed";

/** What the buyer reads about the purchase. */
export type PurchaseNews =
  | PurchaseRefusal
  | "busy"
  | "confirming"
  | "checking"
  | "asking"
  | "accepted"
  | "unchecked"
  | "bank"
  | "page"
  | "warned"
  | "ended"
  | "paid";

export type PurchaseView = {
  /** One message: about the payment that is open, else about the last one. */
  news?: PurchaseNews;
  /** No other payment may start. */
  isOpen: boolean;
  url?: string;
};

export type OrderState = "paid" | "canceled" | "missing" | "open";
export type OrderEnd = "ended" | "paid" | "open";

export type PurchaseEnv = {
  storage(): Pick<Storage, "getItem" | "setItem" | "removeItem">;
  /** Absent in an old browser: then the shared name of the order lets the server refuse the second payment. */
  locks: Pick<LockManager, "request"> | undefined;
  projectID(): string | undefined;
  newOrderID(): string;
  /** Rejects when there is no answer. */
  look(order: PurchaseOrder): Promise<OrderState>;
  /** Ends an unpaid order at the gateway. Rejects when there is no answer. */
  end(order: PurchaseOrder): Promise<OrderEnd>;
  /** Called once for an order that is paid. */
  paid(order: PurchaseOrder): void;
  /** Another tab wrote something (`changed`), the buyer came to this one (`arrived`), or its page goes (`leaving`). */
  listen(changed: () => void, arrived: () => void, leaving: () => void): () => void;
  isVisible(): boolean;
};

export type Purchase = ReturnType<typeof createPurchase>;

/** Longer than a payment waits for its answer: after that the tab that sent it is gone. */
const CLAIM_MS = 40_000;
/** For how long the buyer only waits, and when the order is looked up meanwhile. */
const FIRST_LOOKS_MS = [2_000, 7_000, 17_000, 37_000];
const LOOK_UP_MS = 45_000;
const NEXT_LOOK_MS = 60_000;
/** The buyer came back: the answer from before may be old. */
const ARRIVED_LOOK_MS = 5_000;
/** An order the server does not know by then was never made. */
const MISSING_MS = 15_000;
/** Of orders the buyer left at the checkout, only the last ones are asked about. */
const KEPT_CHECKOUTS = 3;

const NOTHING: PurchaseView = { isOpen: false };

export function createPurchase(key: string, env: PurchaseEnv) {
  const me = Math.random().toString(36).slice(2);
  const nameKey = `${key}-name`;
  const listeners = new Set<() => void>();
  const askedAt = new Map<string, number>();
  const flights = new Map<string, Promise<void>>();
  const waiting = new Map<string, (end: "paid" | "failed") => void>();
  /** What this tab learned last. */
  let last: PurchaseNews | undefined;
  let isAsking = false;
  let shown = NOTHING;
  /** The payment as this tab told of it last. Another tab may settle it. */
  let following: PurchaseOrder | undefined;
  /** Of this tab; without locks another one can write over it. */
  let claimed: PurchaseOrder | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopListening: (() => void) | undefined;
  /** Blocked storage: the purchase lives as long as the page. */
  const memory = new Map<string, string | null>();

  const readText = (at: string) => {
    if (memory.has(at)) return memory.get(at)!;
    try {
      return env.storage().getItem(at);
    } catch {
      return null;
    }
  };
  const writeText = (at: string, text: string | null) => {
    try {
      if (text == null) env.storage().removeItem(at);
      else env.storage().setItem(at, text);
      memory.delete(at);
    } catch {
      memory.set(at, text);
    }
  };

  /** The newest first. */
  function read(): PurchaseOrder[] {
    try {
      const { earlier = [], ...order } = JSON.parse(readText(key) ?? "null") as PurchaseOrder & { earlier?: PurchaseOrder[] };
      return [order, ...earlier].filter(
        ({ orderId, projectId, ts, lines }) =>
          typeof orderId === "string" && orderId !== "" && typeof projectId === "string" && Array.isArray(lines) &&
          Date.now() - ts <= PENDING_ORDER_MAX_AGE_MS,
      );
    } catch {
      return [];
    }
  }
  function write(orders: PurchaseOrder[]) {
    let checkouts = 0;
    const [order, ...earlier] = orders.filter(({ step }) => step != null || checkouts++ < KEPT_CHECKOUTS);
    writeText(key, order == null ? null : JSON.stringify(earlier.length === 0 ? order : { ...order, earlier }));
  }

  /** One tab at a time reads and writes. `work` answers the new orders, or nothing when they stay. */
  async function change<T>(work: (orders: PurchaseOrder[]) => { orders?: PurchaseOrder[]; answer: T }): Promise<T> {
    let result: { answer: T } | undefined;
    const run = () => {
      const { orders, answer } = work(read());
      if (orders != null) write(orders);
      result = { answer };
    };
    let problem: unknown;
    try {
      await env.locks?.request(`bitsnap:${key}`, () => {
        try {
          run();
        } catch (error) {
          problem = error;
        }
      });
    } catch {
      // A frame that may not lock.
    }
    if (problem != null) throw problem;
    if (result == null) run();
    wake();
    return result!.answer;
  }

  /** What the buyer reads about this order while it is open, `undefined` when it holds nothing. */
  function stageOf({ step, since, ts, by, isWarned }: PurchaseOrder): PurchaseNews | "buying" | undefined {
    const age = Date.now() - (since ?? ts);
    if (step === "buying") return age >= CLAIM_MS ? undefined : by === me ? "buying" : "busy";
    if (isWarned) return "warned";
    if (step === "sending" && age < CLAIM_MS) return by === me ? "confirming" : "busy";
    if (step === "sending" || step === "unknown") return age < LOOK_UP_MS ? "checking" : "unchecked";
    if (step === "accepted") return age < LOOK_UP_MS ? "confirming" : "accepted";
    return step;
  }
  const isOurs = ({ cartProjectId }: PurchaseOrder) => cartProjectId == null || cartProjectId === env.projectID();
  const openOf = (orders: PurchaseOrder[]) =>
    orders.find((order) => {
      const stage = isOurs(order) ? stageOf(order) : undefined;
      return stage != null && stage !== "warned";
    });
  const currentOf = (orders: PurchaseOrder[]) => openOf(orders) ?? orders.find((order) => isOurs(order) && stageOf(order) != null);

  function view(): PurchaseView {
    const order = currentOf(read());
    const stage = order && stageOf(order);
    const isOpen = stage != null && stage !== "warned";
    const news = isAsking ? "asking" : stage === "buying" ? undefined : isOpen ? stage : (last ?? stage);
    // The same object for the same view, as React wants it.
    if (shown.news !== news || shown.isOpen !== isOpen || shown.url !== order?.url) shown = { news, isOpen, url: order?.url };
    return shown;
  }

  function say(news: PurchaseNews | undefined) {
    last = news;
    tell();
  }
  const tell = () => listeners.forEach((listener) => listener());

  function settled(order: PurchaseOrder, news: "paid" | "failed" | "ended") {
    if (following?.orderId === order.orderId) following = undefined;
    // The buyer wanted this end, and may be paying another way already.
    if (order.step != null) last = news === "failed" && order.isWarned ? "ended" : news;
    waiting.get(order.orderId)?.(news === "paid" ? "paid" : "failed");
    waiting.delete(order.orderId);
  }

  /** The end of an order is known. The cart hears of it once, whichever tab learns it, and every tab says it. */
  async function settle(order: PurchaseOrder, news: "paid" | "failed" | "ended") {
    const older = await change((orders) => {
      const at = orders.findIndex(({ orderId }) => orderId === order.orderId);
      const found = orders[at];
      if (found != null && news === "paid") env.paid(found);
      settled(found ?? order, news);
      if (found == null) return { answer: [] };
      renew(order.orderId);
      // Its lines are out of the cart, so what was ordered before has nothing left to take out of it.
      return news === "paid"
        ? { orders: orders.slice(0, at), answer: orders.slice(at + 1) }
        : { orders: orders.filter((one) => one !== found), answer: [] };
    });
    // The payment the buyer gave up can still be made at the bank: now it must not.
    for (const one of older) if (one.isWarned) void env.end(one).catch(() => undefined);
    tell();
  }

  /** The buyer reads what became of a payment that another tab settled. */
  async function learn(order: PurchaseOrder) {
    const state = await env.look(order).catch(() => undefined);
    if (state === "paid" || (order.by === me && state !== "open")) settled(order, state === "paid" ? "paid" : "failed");
    tell();
  }

  /** The next order of this purchase has another name, again one for all tabs: their sheets may be open already. */
  function renew(orderID: string) {
    const name = readText(nameKey);
    if (name?.startsWith(orderID)) writeText(nameKey, env.newOrderID() + name.slice(orderID.length));
  }

  const isSentHere = ({ step, by, since = 0 }: PurchaseOrder) => step === "sending" && by === me && Date.now() - since < CLAIM_MS;

  function ask(order: PurchaseOrder): Promise<void> {
    const { orderId } = order;
    let flight = flights.get(orderId);
    if (flight == null) {
      askedAt.set(orderId, Date.now());
      flight = lookAt(order)
        .catch((error) => console.warn("cannot find out what became of an order", error))
        .finally(() => {
          flights.delete(orderId);
          wake();
        });
      flights.set(orderId, flight);
    }
    return flight;
  }

  async function lookAt(order: PurchaseOrder) {
    const { orderId } = order;
    const state = await env.look(order);
    if (state === "paid") return settle(order, "paid");
    const now = read().find((one) => one.orderId === orderId);
    if (now?.step == null) return;
    if (state === "canceled") return settle(now, "failed");
    if (state === "open") {
      if (!now.isSeen) await patch(orderId, { isSeen: true });
      return;
    }
    // The server does not know it. It may still be on its way, so its name is closed before the buyer pays again.
    const isSure = Date.now() - now.ts >= (now.step === "sending" ? CLAIM_MS : MISSING_MS);
    if (now.isSeen || !isSure) return;
    const end = await env.end(now);
    if (end !== "open") await settle(now, end === "paid" ? "paid" : "failed");
  }

  const patch = (orderID: string, by: Partial<PurchaseOrder>) =>
    change((orders) => ({
      orders: orders.map((order) => (order.orderId === orderID ? { ...order, ...by } : order)),
      answer: undefined,
    }));

  async function whileAsking(order: PurchaseOrder | undefined, work: (order: PurchaseOrder) => Promise<void>): Promise<void> {
    if (order == null || isAsking) return;
    isAsking = true;
    tell();
    await work(order);
    isAsking = false;
    tell();
  }

  /** When this order is to be asked about next. */
  function dueAt(order: PurchaseOrder, hasArrived: boolean): number {
    const { orderId, step, since = order.ts } = order;
    if (step === "buying" || isSentHere(order) || flights.has(orderId)) return Infinity;
    const asked = askedAt.get(orderId);
    if (hasArrived) return asked == null ? 0 : asked + (step == null ? NEXT_LOOK_MS : ARRIVED_LOOK_MS);
    if (step == null) return Infinity;
    const next = FIRST_LOOKS_MS.find((pause) => since + pause > (asked ?? since));
    return next != null ? since + next : (asked ?? 0) + NEXT_LOOK_MS;
  }

  /** After every change, and when the time comes: asks what is due, and tells the page what is new. */
  function wake(hasArrived = false) {
    clearTimeout(timer);
    if (listeners.size === 0) return;
    const orders = read().filter(isOurs);
    const gone = following;
    if (gone != null && !orders.some(({ orderId }) => orderId === gone.orderId)) {
      following = undefined;
      if (!flights.has(gone.orderId)) void learn(gone);
    }
    const now = currentOf(orders);
    if (now != null && now.step !== "buying") following = now;

    const time = Date.now();
    let next = Infinity;
    for (const order of orders) {
      let due = dueAt(order, hasArrived);
      if (due <= time && env.isVisible()) {
        void ask(order);
        due = Infinity;
      }
      if (due > time) next = Math.min(next, due);
      // The words change with the time as well.
      for (const after of [CLAIM_MS, LOOK_UP_MS]) {
        const at = (order.since ?? order.ts) + after;
        if (order.step != null && at > time) next = Math.min(next, at);
      }
    }
    if (next < Infinity) timer = setTimeout(wake, next - time + 1);
    tell();
  }

  /** The way to the checkout ends with its page, so it holds nobody after a reload. No other tab writes while it is there. */
  function leave() {
    const orders = read();
    const left = orders.filter(({ step, by }) => step !== "buying" || by !== me);
    if (left.length < orders.length) write(left);
  }

  return {
    view,
    say,

    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      if (listeners.size === 1) {
        stopListening = env.listen(() => wake(), () => wake(true), leave);
        wake(true);
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        clearTimeout(timer);
        stopListening?.();
      };
    },

    /** Without locks two tabs can both start: they get one name here, before either of them pays, and the server takes one. */
    prepare(lines: readonly PendingOrderLine[]) {
      const of = JSON.stringify(lines);
      if (env.locks == null && !readText(nameKey)?.endsWith(of)) writeText(nameKey, env.newOrderID() + of);
    },

    /**
     * Takes the purchase before anything is sent; `undefined` when another payment is open. `isStillRight` throws when the
     * payment is not about the cart any more: nothing can change between that look and the claim.
     */
    async claim(
      { step, projectId, lines, code }: { step: "buying" | "sending"; projectId: string; lines: PendingOrderLine[]; code: string | undefined },
      isStillRight?: () => void,
    ): Promise<{ orderID: string; replaces: string | undefined } | undefined> {
      return change((orders) => {
        if (openOf(orders) != null) return { answer: undefined };
        isStillRight?.();
        const of = JSON.stringify(lines);
        const name = readText(nameKey);
        const shared = env.locks == null && name?.endsWith(of) ? name.slice(0, -of.length) : undefined;
        const orderID = shared != null && !orders.some(({ orderId }) => orderId === shared) ? shared : env.newOrderID();
        const now = Date.now();
        claimed = { orderId: orderID, projectId, cartProjectId: projectId, lines, ts: now, code: code ?? null, step, since: now, by: me };
        last = undefined;
        const replaces = orders.find((order) => isOurs(order) && stageOf(order) === "warned")?.orderId;
        return { orders: [claimed, ...orders], answer: { orderID, replaces } };
      });
    },

    /** The answer to the payment. */
    async advance(orderID: string, step: "accepted" | "unknown" | "bank" | "page", url?: string): Promise<void> {
      // An answer means that the server has it.
      const next = { step, since: Date.now(), ...(url != null ? { url } : {}), ...(step !== "unknown" ? { isSeen: true as const } : {}) };
      await change((orders) => {
        // With locks an order that is gone was settled. Without them another tab may have written over it.
        const isLost = env.locks == null && claimed?.orderId === orderID && !orders.some(({ orderId }) => orderId === orderID);
        return {
          orders: (isLost ? [claimed!, ...orders] : orders).map((order) =>
            order.orderId === orderID && (step !== "unknown" || order.step === "sending") ? { ...order, ...next } : order,
          ),
          answer: undefined,
        };
      });
    },

    /** Nothing was charged for it, and nothing will be. */
    async drop(orderID: string, news?: PurchaseRefusal): Promise<void> {
      await change((orders) => {
        renew(orderID);
        if (following?.orderId === orderID) following = undefined;
        waiting.delete(orderID);
        // Of two tabs with one name the other one may still be paying.
        return { orders: orders.filter(({ orderId, by }) => orderId !== orderID || by !== me), answer: undefined };
      });
      say(news);
    },

    /** The checkout has its order; `undefined` when there is none to ask about. */
    async bought(claim: string, order: PendingOrder | undefined): Promise<void> {
      await change((orders) => ({
        orders: orders.flatMap((one) =>
          one.orderId !== claim ? one : order == null ? [] : { ...order, lines: one.lines, code: one.code },
        ),
        answer: undefined,
      }));
    },

    /** Paid, as an older server says it: it names no order that could be asked about. */
    async trust(orderID: string): Promise<void> {
      const order = read().find(({ orderId }) => orderId === orderID);
      if (order != null) await settle(order, "paid");
    },

    /** Calls back once, when it is known what became of the order. */
    whenSettled(orderID: string, end: (end: "paid" | "failed") => void): void {
      waiting.set(orderID, end);
    },

    /** The buyer asks now. */
    check: () => whileAsking(currentOf(read()), ask),

    /** The buyer wants to pay another way: the payment is ended first, or they read that both can be charged. */
    payAnotherWay: () =>
      whileAsking(openOf(read()), async (order) => {
        const end = await env.end(order).catch(() => "open" as const);
        if (end !== "open") return settle(order, end);
        last = undefined;
        await patch(order.orderId, { isWarned: true });
        renew(order.orderId);
      }),

    /** Asks about the orders the buyer left, as at a page load (for tests and for a page that knows better). */
    async lookUp(): Promise<void> {
      await Promise.all(read().filter((order) => isOurs(order) && order.step !== "buying" && !isSentHere(order)).map(ask));
    },
  };
}
