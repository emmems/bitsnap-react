import type { PendingOrder, PendingOrderLine } from "./pending-order";

/**
 * What the browser keeps of a purchase, for the cart or for a button with its own products: its id, the last answer of the
 * server about its payments, and the lines of its orders. How a payment ended is the server's word alone
 * (`server/payment-gateways/purchase/attempts.ts` in Bitsnap). Here a payment that was sent is `UNKNOWN` until the server
 * tells of it, and without an answer it stays that.
 *
 * | the attempts of the purchase                | news                                        | another payment      |
 * | ------------------------------------------- | ------------------------------------------- | -------------------- |
 * | one in the way was not asked to stop        | `bank` or `page` with an address, else      | no                   |
 * |                                             | `confirming`, then `accepted` for a wallet the gateway took, |     |
 * |                                             | `checking`, then `unchecked` for any other  |                      |
 * | every one in the way was asked to stop      | `warned`                                    | yes, naming them all |
 * | more than one is paid                       | `paidTwice`                                 | of the next purchase |
 * | one is paid or placed, another can still go through | `paidWithOpen`                              | of the next purchase |
 * | any, while the buyer's question is on its way | `asking`                                | no                   |
 * | the one this page told of is over           | `paid`, `ended`, `failed`                   | yes                  |
 *
 * A paid purchase is over: its lines leave the cart once, and the next one has another id. It is made before the first
 * payment, so tabs that start at once name the same purchase and the server takes one of them. Nothing is locked here:
 * every record is written in one step, and the cart itself remembers which purchase was taken out of it.
 */

/** `PaymentAttempt.State` of the public API. */
export const State = { UNKNOWN: 0, OPEN: 1, PAID: 2, ENDED: 3, REFUSED: 4 } as const;

export type Attempt = {
  id: string;
  orderId: string;
  state: number;
  method: string;
  /** Where the buyer finishes it. */
  url?: string;
  isStopAsked?: boolean;
  isInTheWay: boolean;
  /** When it began. */
  at: number;
  /** Sent from here, and the server has not told of it yet. */
  isLocal?: true;
  /** The wallet's card was refused, and the gateway's page is left. */
  isCardRefused?: true;
};

/**
 * `code`: `null` for none, absent from an order of an older version. Of an express button the method is known, and the order
 * is made later.
 */
export type PurchaseOrder = { id?: string; method?: string; lines: PendingOrderLine[]; code?: string | null; at: number };

export type KeptPurchase = {
  /** "pu_" and a ULID, or the order of an older version. */
  id: string;
  projectId: string;
  at: number;
  /** When the answer was asked for: an older one says less. */
  askedAt: number;
  attempts: Attempt[];
  orders: PurchaseOrder[];
};

/** Nothing was charged, and the buyer can act on it; `failed` when there is nothing more to say. */
export type PurchaseRefusal = "price" | "cart" | "delivery" | "method" | "point" | "free" | "failed";

/** What the buyer reads about the purchase. */
export type PurchaseNews =
  | "asking"
  | "confirming"
  | "accepted"
  | "checking"
  | "unchecked"
  | "bank"
  | "page"
  | "warned"
  | "ended"
  | "failed"
  | "paid"
  | "paidWithOpen"
  | "paidTwice";

export type PurchaseView = {
  /** Why the last press charged nothing. It never takes the place of a warning. */
  refusal?: PurchaseRefusal;
  news?: PurchaseNews;
  /** The payments the news is about. */
  payments: Attempt[];
  /** No other payment may start. */
  isOpen: boolean;
};

export type PurchaseEnv = {
  storage(): Pick<Storage, "getItem" | "setItem">;
  projectID(): string | undefined;
  newID(prefix: "pu_"): string;
  /** An order an older version left in the browser, taken over once. */
  takeOver(): PendingOrder | undefined;
  /** The attempts as the server knows them. Rejects when there is no answer. */
  read(purchase: KeptPurchase): Promise<Attempt[]>;
  /** Ends one at its gateway, or closes an id that never came. Rejects when there is no answer. */
  end(purchase: KeptPurchase, attemptID: string): Promise<Attempt[]>;
  /** The purchase is paid. Can be called again for the same one. */
  paid(purchaseID: string, order: PurchaseOrder | undefined): void;
  /** Another tab wrote something (`changed`), or the buyer came to this one (`arrived`). */
  listen(changed: () => void, arrived: () => void): () => void;
  isVisible(): boolean;
};

export type Purchase = ReturnType<typeof createPurchase>;

/** For how long a payment is in the way when the server cannot be asked again, as there (`BLOCKS_SECONDS`). */
const BLOCKS_MS = 24 * 60 * 60_000;
/** For how long the server is asked about it. */
const KEPT_MS = 30 * BLOCKS_MS;
const KEPT = 6;
/** For how long the buyer only waits, and when the server is asked meanwhile. */
const WAITS_MS = 45_000;
const LOOKS_MS = [2_000, 7_000, 17_000, 31_000, 47_000];
const NEXT_LOOK_MS = 60_000;
/** Longer than a payment waits for its answer: what the server has not heard of by then is closed, so it cannot come later. */
const MISSING_MS = 30_000;
/** Nothing is paid online here, and the order is placed all the same. */
const LATER = new Set(["bank_transfer", "cash_on_delivery"]);
const WALLETS = new Set(["apple_pay", "google_pay"]);

const isPaid = ({ state }: Attempt) => state === State.PAID;
const isPlaced = ({ state, method }: Attempt) => state === State.OPEN && LATER.has(method);
const isOver = ({ attempts }: Pick<KeptPurchase, "attempts">) => attempts.some((one) => isPaid(one) || isPlaced(one));
/** Its end is not known: a charge can still be told of after it stopped being in the way. */
const isPending = (one: Attempt) => one.state < State.PAID && !isPlaced(one);
const isInTheWay = (one: Attempt) => one.isInTheWay && !isPlaced(one) && Date.now() - one.at < BLOCKS_MS;

export function createPurchase(key: string, env: PurchaseEnv) {
  const listeners = new Set<() => void>();
  const waiting = new Map<string, (end: "paid" | "failed") => void>();
  let refusal: PurchaseRefusal | undefined;
  let isAsking = false;
  /** The attempt this page told of last: its end is said here. */
  let told: string | undefined;
  /** When something began to be open: from then on the looks are counted. */
  let since = 0;
  let lookedAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopListening: (() => void) | undefined;
  let shown: PurchaseView = { payments: [], isOpen: false };
  let shownAs = "";
  /** Blocked storage: the purchase lives as long as the page, and so does the cart. */
  let memory: KeptPurchase[] | undefined;

  function stored(): KeptPurchase[] {
    if (memory != null) return memory;
    try {
      const kept = JSON.parse(env.storage().getItem(key) ?? "[]") as KeptPurchase[];
      return Array.isArray(kept) ? kept.filter(({ at }) => Date.now() - at < KEPT_MS) : [];
    } catch {
      return [];
    }
  }
  function write(kept: KeptPurchase[]) {
    try {
      env.storage().setItem(key, JSON.stringify(kept.slice(0, KEPT)));
    } catch {
      memory = kept;
    }
  }
  /** The newest first. */
  const read = () => stored().filter(({ projectId }) => projectId === env.projectID());

  const openOne = () => read().find((one) => one.id.startsWith("pu_") && !isOver(one));
  /** The purchase of the next payment. It is there before anybody presses. */
  function current(): KeptPurchase {
    const kept = openOne();
    if (kept != null) return kept;
    const made = { id: env.newID("pu_"), projectId: env.projectID() ?? "", at: Date.now(), askedAt: 0, attempts: [], orders: [] };
    write([made, ...stored()]);
    return made;
  }

  function change(id: string, work: (purchase: KeptPurchase) => KeptPurchase) {
    write(stored().map((one) => (one.id === id ? work(one) : one)));
    settle();
    wake();
  }
  const changeAttempt = (id: string, work: (attempt: Attempt) => Attempt[]) => {
    const purchase = read().find(({ attempts }) => attempts.some((one) => one.id === id));
    if (purchase != null)
      change(purchase.id, (one) => ({ ...one, attempts: one.attempts.flatMap((a) => (a.id === id ? work(a) : [a])) }));
  };

  /** Whoever waits for the end of a payment hears of it once. */
  function settle() {
    if (waiting.size === 0) return;
    for (const { id, state } of read().flatMap(({ attempts }) => attempts)) {
      if (state < State.PAID) continue;
      waiting.get(id)?.(state === State.PAID ? "paid" : "failed");
      waiting.delete(id);
    }
  }

  /** An answer of the server. What was sent after the question, or has not reached it, stays. */
  function take({ id }: KeptPurchase, attempts: Attempt[], askedAt: number) {
    change(id, (before) => {
      if (askedAt < before.askedAt) return before;
      const known = (one: Attempt) => attempts.some((other) => other.id === one.id);
      const after = {
        ...before,
        askedAt,
        attempts: [
          ...before.attempts.filter((one) => one.isLocal && !known(one)),
          ...attempts.map((one) =>
            before.attempts.some((other) => other.id === one.id && other.isCardRefused) ? { ...one, isCardRefused: true as const } : one,
          ),
        ],
      };
      if (isOver(after) && !isOver(before)) {
        const paid = after.attempts.find(isPaid) ?? after.attempts.find(isPlaced)!;
        // The lines go now, so the buyer hears why, also about a payment that was not on this page before.
        told = paid.id;
        env.paid(id, after.orders.find((one) => one.id === paid.orderId) ?? after.orders.find(({ method }) => method === paid.method));
      }
      return after;
    });
  }

  async function ask(purchase: KeptPurchase, question: Promise<Attempt[]>): Promise<boolean> {
    const askedAt = Date.now();
    try {
      take(purchase, await question, askedAt);
      return true;
    } catch (error) {
      console.warn("nobody knows what became of a payment", error);
      return false;
    }
  }

  /** `false`: at least one question has no answer. `isRefused`: the server knows of a payment that this browser does not. */
  async function look(isRefused = false): Promise<boolean> {
    lookedAt = Date.now();
    const kept = read().filter((one) => (isOver(one) ? one.attempts.some(isPending) : isRefused || one.attempts.length + one.orders.length > 0));
    const answers = await Promise.all(
      kept.map(async (one) => {
        const isAnswered = await ask(one, env.read(one));
        const now = read().find(({ id }) => id === one.id);
        for (const lost of now?.attempts ?? [])
          if (now!.askedAt >= lookedAt && lost.isLocal && Date.now() - lost.at >= MISSING_MS) await ask(now!, env.end(now!, lost.id));
        return isAnswered;
      }),
    );
    wake();
    return answers.every(Boolean);
  }

  function newsOf(one: Attempt): PurchaseNews {
    if (one.url != null) return one.isCardRefused ? "page" : "bank";
    const waits = Date.now() - one.at < WAITS_MS;
    if (one.state === State.OPEN && WALLETS.has(one.method)) return waits ? "confirming" : "accepted";
    return waits ? "checking" : "unchecked";
  }

  function compute(): PurchaseView {
    const kept = read();
    const inTheWay = kept.filter((one) => !isOver(one)).flatMap(({ attempts }) => attempts.filter(isInTheWay));
    const open = inTheWay.find(({ isStopAsked }) => !isStopAsked);
    const about = open ?? inTheWay[0];
    if (about != null && told !== about.id) {
      told = about.id;
      since = Date.now();
    }
    if (open != null) return { news: newsOf(open), payments: [open], isOpen: true };
    const free = { refusal, isOpen: false };
    if (inTheWay.length > 0) return { ...free, news: "warned", payments: inTheWay };
    for (const { attempts } of kept) {
      const paid = attempts.filter(isPaid);
      if (paid.length > 1) return { ...free, news: "paidTwice", payments: paid };
      const late = attempts.filter(isInTheWay);
      if (isOver({ attempts }) && late.length > 0) return { ...free, news: "paidWithOpen", payments: late };
    }
    const last = kept.flatMap(({ attempts }) => attempts).find(({ id }) => id === told);
    const news = last && ({ [State.PAID]: "paid", [State.ENDED]: "ended", [State.REFUSED]: "failed" } as const)[last.state as 2];
    return news == null || (refusal != null && news !== "paid") ? { ...free, payments: [] } : { ...free, news, payments: [last!] };
  }

  /** The same object for the same view, as React wants it. */
  function view(): PurchaseView {
    const now = compute();
    // A question is on its way, so what the buyer would accept now is not on the screen.
    if (isAsking) Object.assign(now, { news: "asking", isOpen: true });
    const as = JSON.stringify(now);
    if (as !== shownAs) [shown, shownAs] = [now, as];
    return shown;
  }

  const tell = () => {
    // What is open now is remembered, so that its end can be told, also when nothing is drawn.
    view();
    listeners.forEach((listener) => listener());
  };

  /** Tells what is new, and asks again when the time comes: also about a payment the buyer gave up. */
  function wake() {
    clearTimeout(timer);
    tell();
    if (listeners.size === 0 || !read().some(({ attempts }) => attempts.some(isInTheWay))) return;
    const age = Date.now() - since;
    const next = LOOKS_MS.find((at) => at > age);
    timer = setTimeout(() => (env.isVisible() ? void look() : wake()), next != null ? next - age : NEXT_LOOK_MS);
  }

  function arrive() {
    const old = env.takeOver();
    if (old != null) {
      const { orderId: id, projectId, cartProjectId = projectId, lines, ts: at } = old;
      write([{ id, projectId: cartProjectId, at, askedAt: 0, attempts: [], orders: [{ id, lines, at }] }, ...stored()]);
    }
    current();
    since = Date.now();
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
  const isHeldFor = (method: string | undefined) =>
    isAsking ||
    (compute().isOpen &&
      !read().filter((one) => !isOver(one)).every(({ attempts }) => attempts.every((one) => !isInTheWay(one) || one.isStopAsked || one.method === method)));

  /** The payments whose warning the buyer reads now. */
  const accepted = (): string[] => {
    const { news, payments } = view();
    return news === "warned" ? payments.map(({ id }) => id) : [];
  };

  return {
    view,
    isHeldFor,
    accepted,

    say(why: PurchaseRefusal | undefined) {
      refusal = why;
      if (why == null) told = undefined;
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
    start(
      method?: string,
      payment?: { id: string; lines: PendingOrderLine[]; code: string | undefined; accepted: readonly string[] },
    ) {
      const { isOpen } = view();
      if (payment != null ? isOpen : isHeldFor(method)) return undefined;
      const acceptedAttemptIds = accepted();
      if (payment != null && acceptedAttemptIds.some((id) => !payment.accepted.includes(id))) return undefined;
      // What was paid is told of until the next purchase, or until the end of its other payments is known.
      write(stored().filter((one) => !isOver(one) || one.attempts.some(isPending)));
      const { id: purchaseId } = current();
      refusal = told = undefined;
      if (payment != null) {
        const at = Date.now();
        const { id, lines, code = null } = payment;
        change(purchaseId, (one) => ({
          ...one,
          attempts: [{ id, orderId: id, state: State.UNKNOWN, method: method!, isInTheWay: true, at, isLocal: true }, ...one.attempts],
          orders: [{ id, lines, code, at }, ...one.orders],
        }));
      }
      return { purchaseId, acceptedAttemptIds };
    },

    /** An order was made for it, or will be: these lines leave the cart when it is paid. */
    ordered(purchaseID: string, order: Omit<PurchaseOrder, "at">) {
      const isSame = (one: PurchaseOrder) => (order.id != null ? one.id === order.id : one.method === order.method);
      change(purchaseID, (one) => ({ ...one, orders: [{ ...order, at: Date.now() }, ...one.orders.filter((other) => !isSame(other))] }));
    },

    /** The gateway has the payment. */
    answered(id: string, answer: { url?: string; isCardRefused?: true }) {
      changeAttempt(id, ({ isLocal: _, ...one }) => [{ ...one, ...answer, state: State.OPEN }]);
    },

    /** Paid, as an older server says it: it names no order that could be asked about. */
    trust(id: string) {
      const purchase = read().find(({ attempts }) => attempts.some((one) => one.id === id));
      if (purchase != null)
        take(purchase, purchase.attempts.map((one) => (one.id === id ? { ...one, state: State.PAID, isInTheWay: false } : one)), Date.now());
    },

    /** The server took nothing for it. */
    drop(id: string, why: PurchaseRefusal | undefined) {
      waiting.delete(id);
      refusal = why;
      changeAttempt(id, () => []);
    },

    /** Calls back once, when it is known what became of the payment. */
    whenSettled(id: string, end: (end: "paid" | "failed") => void) {
      waiting.set(id, end);
    },

    /** The cart is empty: what comes next is another purchase, unless this one can still be paid. */
    emptied() {
      const kept = openOne();
      if (kept == null || kept.attempts.some(isInTheWay)) return;
      write(stored().filter(({ id }) => id !== kept.id));
      if (listeners.size > 0) current();
    },

    look,
    /** The buyer asks now. */
    check: () => whileAsking(look),

    /** The buyer wants to pay another way: what is open is ended first, or they read that both can be charged. */
    payAnotherWay: () =>
      whileAsking(async () => {
        refusal = undefined;
        for (const purchase of read().filter((one) => !isOver(one)))
          for (const one of purchase.attempts)
            if (isInTheWay(one) && !one.isStopAsked) await ask(purchase, env.end(purchase, one.id));
      }),
  };
}
