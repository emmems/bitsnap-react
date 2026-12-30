import type { PendingOrder } from "./pending-order";

/**
 * What the browser keeps of a purchase, for the cart or for a button with its own products: its id, the last answer of the
 * server, and the payments it sent that the server has not told of. What became of a payment, what the buyer reads and what
 * they may do is the server's word (`server/payment-gateways/purchase/news.ts` in Bitsnap); here it is only drawn. The first
 * line that fits counts:
 *
 * | what the page knows                                   | news                                        | another payment |
 * | ----------------------------------------------------- | ------------------------------------------- | --------------- |
 * | the buyer's question is on its way, nothing is paid   | `asking`                                    | no              |
 * | a payment that the server has not told of (`beside`)  | beside what is paid or placed: `paidWithOpen`, `placedWithOpen`; |
 * |                                                       | else `bank`, `page`, `confirming`, `checking`, `unchecked`       |
 * | a purchase of this cart that is not over              | the server's, when it holds or warns        | as it says      |
 * | the newest that is over, and something in it is not   | the server's                                | of the next one |
 * | settled, or no page has said its end, or this one did |                                             |                 |
 * | one that ended without a payment, spoken of here      | the server's: how it ended                  | yes             |
 *
 * A purchase that is paid or placed is over, and never goes back: the next one has another id. The id is made before the first
 * payment, so tabs that start at once name the same purchase and the server takes one of them. Nothing is locked here: every
 * record is written in one step, and the cart itself remembers which orders were taken out of it.
 */

/** `PaymentAttempt.State` of the public API. */
export const State = { UNKNOWN: 0, OPEN: 1, PAID: 2, ENDED: 3, REFUSED: 4, ACCEPTED: 5, PLACED: 6 } as const;

/** `Purchase.News` of the public API. */
export type ServerNews =
  | "paid"
  | "paidElsewhere"
  | "paidWithOpen"
  | "paidAndPlaced"
  | "paidTwice"
  | "accepted"
  | "placed"
  | "placedElsewhere"
  | "placedWithOpen"
  | "bank"
  | "page"
  | "confirming"
  | "unconfirmed"
  | "checking"
  | "unchecked"
  | "warned"
  | "ended"
  | "failed";
export type PurchaseNews = ServerNews | "asking";

export type Payment = {
  id: string;
  method: string;
  /** When it began. */
  at: number;
  /** Where the buyer finishes it, or sees the order they pay for later. */
  url?: string;
  /** Tells apart two of one method and minute. */
  shortName?: string;
};
export type Attempt = Payment & { orderId: string; state: number };

/** What the news says, and what the buyer can do about it. */
type Status = {
  news?: ServerNews;
  about: string[];
  /** The payments whose warning the buyer reads: the next one names them. */
  accept: string[];
  isHeld: boolean;
  canCheck: boolean;
  canPayAnotherWay: boolean;
};

/** What was bought in the end: the lines by product or variant, and the code it was paid with. */
export type SettledOrder = { orderId: string; lines: { id: string; quantity: number }[]; code?: string };
export type PurchaseAnswer = Status & { attempts: Attempt[]; settled: SettledOrder[] };

/** Sent from here. `isTaken`: the gateway answered that it has it. */
type Sent = Payment & { isTaken?: true; isCardRefused?: true };

export type KeptPurchase = {
  /** "pu_" and a ULID, or the order of an older version. */
  id: string;
  projectId: string;
  /** The last thing that happened to its payments. */
  at: number;
  isStarted?: true;
  /** The cart was emptied: it is asked about, and the next payment is of another purchase. */
  isLeft?: true;
  /** Over, and no page has said so: there was something newer to say. */
  isUntold?: true;
  /** When the last answer was asked for: an older one says less. */
  askedAt: number;
  answer?: PurchaseAnswer;
  sent: Sent[];
  /** For a server that knows no purchases. */
  orders: SettledOrder[];
};

/** Nothing was charged, and the buyer can act on it; `failed` when there is nothing more to say. */
export type PurchaseRefusal = "price" | "cart" | "delivery" | "method" | "point" | "free" | "failed";

export type PurchaseView = {
  /** Why the last press charged nothing. It never takes the place of a warning. */
  refusal?: PurchaseRefusal;
  news?: PurchaseNews;
  /** The payments the news is about. */
  payments: Payment[];
  /** No other payment may start. */
  isOpen: boolean;
  canCheck: boolean;
  canPayAnotherWay: boolean;
};

export type PurchaseEnv = {
  storage(): Pick<Storage, "getItem" | "setItem">;
  projectID(): string | undefined;
  newID(prefix: "pu_"): string;
  /** An order an older version left in the browser, taken over once. */
  takeOver(): PendingOrder | undefined;
  /** What the server knows. `about`: the payment this page spoke of last. Rejects when there is no answer. */
  read(purchase: KeptPurchase, about: string | undefined): Promise<PurchaseAnswer>;
  /** Ends one at its gateway. Rejects when there is no answer. */
  end(purchase: KeptPurchase, attemptID: string): Promise<PurchaseAnswer>;
  /** Closes an id that never came, so that it cannot come later. One that came is left as it is. */
  close(purchase: KeptPurchase, attemptID: string): Promise<PurchaseAnswer>;
  /** What is in the cart now is what the purchase is for. */
  handOver(purchaseID: string): void;
  /** An order of the purchase is paid or placed. Can be called again for the same one. */
  bought(purchaseID: string, order: SettledOrder): void;
  /** Another tab wrote something (`changed`), or the buyer came to this one (`arrived`). */
  listen(changed: () => void, arrived: () => void): () => void;
  isVisible(): boolean;
};

export type Purchase = ReturnType<typeof createPurchase>;

/** For how long the server is asked about a purchase that is not over, after the last thing that happened to it. */
const KEPT_MS = 30 * 24 * 60 * 60_000;
/** For how long the buyer only waits, and when the server is asked meanwhile. */
const WAITS_MS = 45_000;
const LOOKS_MS = [2_000, 7_000, 17_000, 31_000, 47_000];
const NEXT_LOOK_MS = 60_000;
/** An answer that took longer than this may come after the buyer went on in another tab. */
export const LATE_MS = 5_000;
/** Longer than a payment waits for its answer: what the server has not heard of by then is closed. */
const MISSING_MS = 30_000;

const NOTHING: Status = { about: [], accept: [], isHeld: false, canCheck: false, canPayAnotherWay: false };
/** Over, and somebody has to act or to wait: it is told whether this page spoke of it or not. */
const TOLD_ALWAYS: ReadonlySet<ServerNews | undefined> = new Set<ServerNews>(["paidWithOpen", "paidAndPlaced", "paidTwice", "placedWithOpen"]);
/** Nothing more comes by itself. */
const LAST: ReadonlySet<ServerNews | undefined> = new Set<ServerNews | undefined>([
  undefined, "paid", "paidElsewhere", "paidAndPlaced", "paidTwice", "placed", "placedElsewhere", "ended", "failed",
]);

const isIn = ({ answer }: Pick<KeptPurchase, "answer">, ...states: number[]) => answer?.attempts.some(({ state }) => states.includes(state)) === true;
const isOver = (one: KeptPurchase) => isIn(one, State.PAID, State.PLACED);
/** Something can still be told of it: a charge can come long after a payment stopped being in the way, or beside an order that waits. */
const isPending = (one: KeptPurchase) => one.sent.length > 0 || isIn(one, State.UNKNOWN, State.OPEN, State.ACCEPTED, State.PLACED);

/** Read before the one we have, whichever was asked for first: what is paid or placed never waits again. */
const isOlder = (answer: PurchaseAnswer, before: PurchaseAnswer | undefined) =>
  answer.attempts.some(
    ({ id, state }) =>
      [State.UNKNOWN, State.OPEN, State.ACCEPTED].includes(state as 0) &&
      before?.attempts.some((one) => one.id === id && [State.PAID, State.PLACED].includes(one.state as 2)),
  );

/** What the server would say of an order that is known to be paid, and of nothing else. */
export const paidAnswer = (orders: SettledOrder[]): PurchaseAnswer => ({
  ...NOTHING,
  news: "paid",
  about: orders.slice(0, 1).map(({ orderId }) => orderId),
  isHeld: true,
  attempts: orders.map(({ orderId }) => ({ id: orderId, orderId, state: State.PAID, method: "page", at: Date.now() })),
  settled: orders,
});

/** A payment was sent, and the server has not told of it. Beside it, only what is over or accepted is still said. */
function beside(server: Status, sent: Sent): Status {
  const { news, about } = server;
  const with_ = (news: ServerNews, about: string[]): Status => ({ ...NOTHING, isHeld: true, canCheck: true, news, about });
  if (news === "accepted") return server;
  if (news?.startsWith("paid")) return with_("paidWithOpen", [...(news === "paidWithOpen" ? about : []), sent.id]);
  if (news?.startsWith("placed")) return with_("placedWithOpen", [...about, sent.id]);
  const act = { canPayAnotherWay: true };
  if (sent.url != null) return { ...with_(sent.isCardRefused ? "page" : "bank", [sent.id]), ...act };
  return Date.now() - sent.at < WAITS_MS
    ? { ...with_(sent.isTaken ? "confirming" : "checking", [sent.id]), canCheck: false }
    : { ...with_(sent.isTaken ? "unconfirmed" : "unchecked", [sent.id]), ...act };
}
const statusOf = ({ answer = { ...NOTHING, attempts: [], settled: [] }, sent }: KeptPurchase): Status =>
  sent.length > 0 ? beside(answer, sent[0]!) : answer;

export function createPurchase(key: string, env: PurchaseEnv) {
  const listeners = new Set<() => void>();
  const waiting = new Map<string, (end: "paid" | "failed") => void>();
  let refusal: { why: PurchaseRefusal; of: string | undefined } | undefined;
  let isAsking = false;
  /** The payment this page spoke of last, and the purchases it saw before they were over: how they ended is said here. */
  let spokenOf: string | undefined;
  const seen = new Set<string>();
  let told: string | undefined;
  /** The purchase that is over and that the view speaks of. */
  let toldNow: string | undefined;
  /** When something began to be open: from then on the looks are counted. */
  let since = 0;
  let lookedAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopListening: (() => void) | undefined;
  let shown: PurchaseView = { payments: [], isOpen: false, canCheck: false, canPayAnotherWay: false };
  let shownAs = "";
  /** Blocked storage: the purchase lives as long as the page, and so does the cart. */
  let memory: KeptPurchase[] | undefined;

  function stored(): KeptPurchase[] {
    if (memory != null) return memory;
    try {
      const kept = JSON.parse(env.storage().getItem(key) ?? "[]") as KeptPurchase[];
      return Array.isArray(kept) ? kept.filter(({ at, sent }) => Date.now() - at < KEPT_MS && Array.isArray(sent)) : [];
    } catch {
      return [];
    }
  }
  function write(kept: KeptPurchase[]) {
    try {
      env.storage().setItem(key, JSON.stringify(kept));
    } catch {
      memory = kept;
    }
  }
  /** The newest first. */
  const read = () => stored().filter(({ projectId }) => projectId === env.projectID());

  /** The one the cart is for, and an order of an older version that can still be paid. */
  const ofCart = () => read().filter((one) => !isOver(one) && !one.isLeft);
  const openOne = () => ofCart().find(({ id }) => id.startsWith("pu_"));
  /** The purchase of the next payment. It is there before anybody presses. */
  function current(): KeptPurchase {
    const kept = openOne();
    if (kept != null) return kept;
    const made = { id: env.newID("pu_"), projectId: env.projectID() ?? "", at: Date.now(), askedAt: 0, sent: [], orders: [] };
    write([made, ...stored()]);
    return made;
  }

  function change(id: string, work: (purchase: KeptPurchase) => KeptPurchase) {
    write(stored().map((one) => (one.id === id ? work(one) : one)));
    settle();
    wake();
  }

  /** What is bought leaves the cart, and whoever waits for the end of a payment hears of it once. */
  function settle() {
    for (const { id, answer } of read()) {
      for (const order of answer?.settled ?? []) env.bought(id, order);
      for (const { id, state } of answer?.attempts ?? []) {
        if (![State.PAID, State.ENDED, State.REFUSED].includes(state as 2)) continue;
        waiting.get(id)?.(state === State.PAID ? "paid" : "failed");
        waiting.delete(id);
      }
    }
  }

  /** An answer of the server. What was sent after the question, or has not reached it, stays. */
  const take = ({ id }: KeptPurchase, answer: PurchaseAnswer, askedAt: number) =>
    change(id, (before) => {
      // A clock that was set back is not an older question.
      if (askedAt < before.askedAt && before.askedAt <= Date.now()) return before;
      if (isOlder(answer, before.answer)) return before;
      return {
        ...before,
        ...(before.isStarted && !isOver(before) && isIn({ answer }, State.PAID, State.PLACED) ? { isUntold: true as const } : {}),
        ...(answer.attempts.length > (before.answer?.attempts.length ?? 0) ? { at: Date.now() } : {}),
        askedAt,
        answer,
        sent: before.sent.filter((one) => !answer.attempts.some((known) => known.id === one.id)),
      };
    });

  async function ask(purchase: KeptPurchase, question: Promise<PurchaseAnswer>): Promise<boolean> {
    const askedAt = Date.now();
    try {
      take(purchase, await question, askedAt);
      return true;
    } catch (error) {
      console.warn("nobody knows what became of a payment", error);
      return false;
    }
  }

  const now = (id: string) => read().find((one) => one.id === id);

  const askAbout = (one: KeptPurchase) => ask(one, env.read(one, spokenOf));
  /** What the server has not heard of is closed there. */
  async function closeLost({ id }: KeptPurchase, olderThanMs = 0) {
    for (const lost of now(id)?.sent ?? [])
      if (Date.now() - lost.at >= olderThanMs) await ask(now(id)!, env.close(now(id)!, lost.id));
  }

  /** `false`: at least one question has no answer. `isRefused`: the server knows of a payment that this browser does not. */
  async function look(isRefused = false): Promise<boolean> {
    lookedAt = Date.now();
    const kept = read().filter((one) => (isOver(one) ? isPending(one) : isRefused || one.isStarted));
    const answers = await Promise.all(
      kept.map(async (one) => {
        const isAnswered = await askAbout(one);
        if (isAnswered) await closeLost(one, MISSING_MS);
        return isAnswered;
      }),
    );
    wake();
    return answers.every(Boolean);
  }

  function compute(): PurchaseView {
    const kept = read().map((one) => ({ one, isOver: isOver(one), status: statusOf(one) }));
    for (const { one, isOver } of kept) {
      if (!isOver && one.isStarted) seen.add(one.id);
      else if (isOver && seen.delete(one.id)) {
        told = one.id;
        // It speaks of a payment before the purchase was paid.
        if (refusal?.of === one.id) refusal = undefined;
      }
    }
    const say = (some: typeof kept): PurchaseView => {
      const { one, isOver, status } = some[0]!;
      const { news, canCheck, canPayAnotherWay } = status;
      const about = some.flatMap(({ status }) => status.about);
      // Beside a purchase that is over nobody is sent to finish anything.
      const sent = one.sent.map(({ url, ...rest }) => (news === "bank" || news === "page" ? { ...rest, url } : rest));
      const known: Payment[] = [...sent, ...some.flatMap(({ one }) => one.answer?.attempts ?? [])];
      return {
        ...(refusal != null ? { refusal: refusal.why } : {}),
        news,
        payments: about.flatMap((id) => known.find((payment) => payment.id === id) ?? []),
        isOpen: status.isHeld && !isOver,
        canCheck,
        canPayAnotherWay,
      };
    };
    const ofCart = kept.filter(({ one, isOver }) => !isOver && !one.isLeft);
    const held = ofCart.find(({ status }) => status.isHeld);
    const warned = ofCart.filter(({ status }) => status.accept.length > 0);
    const about = held?.status.about[0] ?? warned[0]?.status.about[0];
    if (about != null && spokenOf !== about) {
      spokenOf = about;
      since = Date.now();
    }
    toldNow = undefined;
    if (held != null) {
      refusal = undefined;
      return say([held]);
    }
    if (warned.length > 0) return say(warned);
    const last =
      kept.find(({ one, isOver, status }) => isOver && (one.isUntold || one.id === told || TOLD_ALWAYS.has(status.news))) ??
      (refusal == null
        ? ofCart.find(({ status: { news, about } }) => (news === "ended" || news === "failed") && about[0] === spokenOf)
        : undefined);
    if (last?.isOver) toldNow = last.one.id;
    return last != null
      ? say([last])
      : { ...(refusal != null ? { refusal: refusal.why } : {}), payments: [], isOpen: false, canCheck: false, canPayAnotherWay: false };
  }

  /** The same object for the same view, as React wants it. */
  function view(): PurchaseView {
    const now = compute();
    // A question is on its way, so what the buyer would accept now is not on the screen. That it is paid is told at once: the
    // question can wait for its answer longer than the page is open.
    if (isAsking && !now.news?.startsWith("paid")) Object.assign(now, { news: "asking", isOpen: true, canCheck: false, canPayAnotherWay: false });
    const as = JSON.stringify(now);
    if (as !== shownAs) [shown, shownAs] = [now, as];
    return shown;
  }

  const tell = () => {
    // What is open now is remembered, so that its end can be told, also when nothing is drawn.
    const { news } = view();
    if (news !== "asking" && toldNow != null && now(toldNow)?.isUntold) {
      told = toldNow;
      write(stored().map((one) => (one.id === told ? { ...one, isUntold: undefined } : one)));
    }
    listeners.forEach((listener) => listener());
  };

  /** Tells what is new, and asks again when the time comes: also about a payment the buyer gave up. */
  function wake() {
    clearTimeout(timer);
    tell();
    if (listeners.size === 0 || read().every((one) => LAST.has(statusOf(one).news))) return;
    const age = Date.now() - since;
    const next = LOOKS_MS.find((at) => at > age);
    timer = setTimeout(() => (env.isVisible() ? void look() : wake()), next != null ? next - age : NEXT_LOOK_MS);
  }

  function arrive() {
    const old = env.takeOver();
    if (old != null) {
      const { orderId: id, projectId, cartProjectId = projectId, lines, ts: at } = old;
      write([{ id, projectId: cartProjectId, at, isStarted: true, askedAt: 0, sent: [], orders: [{ orderId: id, lines }] }, ...stored()]);
      env.handOver(id);
    }
    current();
    since = Date.now();
    settle();
    // What was open when the page came is told of when it is over.
    tell();
    if (since - lookedAt >= 5_000) void look();
    else wake();
  }

  async function whileAsking(work: () => Promise<unknown>): Promise<void> {
    if (isAsking) return;
    isAsking = true;
    tell();
    await work();
    isAsking = false;
    tell();
  }

  /** Whether another payment than one of this method is open. */
  const isHeldFor = (method: string | undefined) => {
    const { isOpen, payments } = view();
    return isOpen && (isAsking || payments.some((one) => one.method !== method));
  };

  /** An order was made for it. A server that knows no purchases is asked about the order. */
  const ordered = (purchaseID: string, order: SettledOrder) =>
    change(purchaseID, (one) => ({ ...one, at: Date.now(), orders: [order, ...one.orders].slice(0, 10) }));

  /** The payments whose warning the buyer reads now. */
  const accepted = (): string[] => (view().isOpen ? [] : ofCart().flatMap((one) => statusOf(one).accept));

  return {
    view,
    isHeldFor,
    accepted,

    say(why: PurchaseRefusal | undefined) {
      refusal = why && { why, of: openOne()?.id };
      if (why == null) told = spokenOf = undefined;
      tell();
    },

    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      if (listeners.size === 1) {
        stopListening = env.listen(() => (settle(), wake()), arrive);
        arrive();
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        clearTimeout(timer);
        stopListening?.();
      };
    },

    /**
     * What a request that starts a payment names; `undefined` while another one is open, and the server refuses it then as
     * well. `payment` is one that is sent now, under the id of its order; a button without one goes on with its own order.
     * `accepted`: what was accepted when the sheet opened. A warning that came behind the sheet was read by nobody.
     */
    start(method?: string, payment?: Omit<SettledOrder, "orderId"> & { id: string; accepted: readonly string[] }) {
      if (payment != null ? view().isOpen : isHeldFor(method)) return undefined;
      const acceptedAttemptIds = accepted();
      if (payment != null && acceptedAttemptIds.some((id) => !payment.accepted.includes(id))) return undefined;
      // What was paid is told of until the next purchase, or until the end of its other payments is known.
      write(stored().filter((one) => !isOver(one) || isPending(one) || one.isUntold));
      const { id: purchaseId } = current();
      refusal = told = spokenOf = undefined;
      env.handOver(purchaseId);
      const at = Date.now();
      change(purchaseId, (one) => ({
        ...one,
        at,
        isStarted: true,
        ...(payment != null ? { sent: [{ id: payment.id, method: method!, at }, ...one.sent] } : {}),
      }));
      if (payment != null) ordered(purchaseId, { orderId: payment.id, lines: payment.lines, code: payment.code });
      return { purchaseId, acceptedAttemptIds };
    },

    ordered,

    /** The provider changed the cart in its own app, and that is what it takes the money for. */
    changed() {
      const one = openOne();
      if (one?.isStarted) env.handOver(one.id);
    },

    /** The gateway has the payment. What the server told meanwhile is newer. */
    answered(purchaseID: string, id: string, answer: Pick<Sent, "url" | "isCardRefused">) {
      change(purchaseID, (one) => ({ ...one, sent: one.sent.map((a) => (a.id === id ? { ...a, ...answer, isTaken: true } : a)) }));
    },

    /** Paid, as somebody else than the purchase says it: an older server, or the provider's status. */
    trust(purchaseID: string, order: SettledOrder) {
      const one = now(purchaseID);
      if (one != null) take({ ...one, sent: [] }, paidAnswer([order]), Date.now());
      change(purchaseID, (kept) => ({ ...kept, sent: kept.sent.filter(({ id }) => id !== order.orderId) }));
    },

    /** The server took nothing for it. */
    drop(purchaseID: string, id: string, why: PurchaseRefusal | undefined) {
      waiting.delete(id);
      refusal = why && { why, of: purchaseID };
      change(purchaseID, (one) => ({ ...one, sent: one.sent.filter((a) => a.id !== id) }));
    },

    /** Whether the buyer may go to the bank for this payment now: it is still the one to be paid. No answer, or a late one, is a no. */
    async mayLeave(purchaseID: string, id: string): Promise<boolean> {
      const askedAt = Date.now();
      await look();
      if (Date.now() - askedAt >= LATE_MS) return false;
      const one = now(purchaseID);
      return one != null && !isOver(one) && !isIn(one, State.ACCEPTED) && one.answer?.attempts.find((a) => a.id === id)?.state === State.OPEN;
    },

    /** Calls back once, when it is known what became of the payment. */
    whenSettled(id: string, end: (end: "paid" | "failed") => void) {
      waiting.set(id, end);
    },

    /** The cart is empty: what comes next is another purchase, unless a payment of this one is open. */
    emptied() {
      const left = ofCart().filter((one) => !statusOf(one).isHeld && statusOf(one).accept.length === 0).map(({ id }) => id);
      if (left.length === 0) return;
      write(stored().flatMap((one) => (!left.includes(one.id) ? [one] : one.isStarted ? [{ ...one, isLeft: true as const }] : [])));
      if (listeners.size > 0) current();
    },

    look,
    /** The buyer asks now. */
    check: () => whileAsking(look),

    /** The buyer wants to pay another way: what is open is ended first, or they read that both can be charged. */
    payAnotherWay: () =>
      whileAsking(async () => {
        refusal = undefined;
        for (const one of ofCart()) {
          if (one.sent.length > 0) {
            await askAbout(one);
            await closeLost(one);
          }
          const asked = new Set<string>();
          for (;;) {
            const kept = now(one.id);
            const { canPayAnotherWay, about } = kept != null ? statusOf(kept) : NOTHING;
            const id = canPayAnotherWay ? about.find((id) => !asked.has(id)) : undefined;
            if (kept == null || id == null) break;
            asked.add(id);
            await ask(kept, env.end(kept, id));
          }
        }
      }),
  };
}
