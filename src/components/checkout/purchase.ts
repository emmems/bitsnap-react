import type { PendingOrder } from "./pending-order";

/**
 * What the browser keeps of the purchases of a cart, or of a button with its own products. What became of a payment, what the
 * buyer reads and what they may do is the server's word (`server/payment-gateways/purchase/news.ts` in Bitsnap); here it is
 * only drawn. Three things are kept apart:
 *
 * - The ledger: the last answer about each purchase, and beside it what was sent from here and the server has not told of
 *   (`sent`). Each purchase with something to say has its own part of the view (`PurchaseBlock`). One stays until nothing in
 *   it can take money any more and the buyer had its outcome on the screen (`shown`), so a second charge weeks later is news.
 * - The pointer: the purchase of the next payment is the newest that is not `isLeft`. It moves on when something is bought or
 *   the cart is emptied, and with nothing else. The id is made before the first payment, so tabs that start at once name the
 *   same purchase and the server takes one of them.
 * - What the cart handed over is remembered by the cart, for each order on its own (`handOver`, `bought`). The server keeps the
 *   name of the hand-over with the order, so nothing is matched by time or quantity.
 *
 * The server numbers its answers (`revision`): an older one changes nothing, whichever was asked for first. Only an answer
 * says where a payment is finished (`url`), and it is asked for once more before the buyer goes there.
 *
 * | a purchase that is not over                         | another payment                                               |
 * | --------------------------------------------------- | ------------------------------------------------------------- |
 * | something is in the way, or waits for a moment      | no: it is finished, or ended first (`end`)                     |
 * | the buyer has paid, and the confirmation is awaited | no; once the cart was emptied, one for something else          |
 * | its end was asked for in vain                       | yes, and it names what the buyer read (`accept`)               |
 *
 * Nothing is locked here: every record is written in one step.
 */

/** `PaymentAttempt.State` of the public API. */
export const State = { UNKNOWN: 0, OPEN: 1, PAID: 2, ENDED: 3, REFUSED: 4, ACCEPTED: 5, PLACED: 6 } as const;

/** `Purchase.News` of the public API. */
export type ServerNews =
  | "paid"
  | "paidElsewhere"
  | "paidTwice"
  | "paidAndPlaced"
  | "paidTwiceAndPlaced"
  | "placed"
  | "placedElsewhere"
  | "placedTwice"
  | "acceptedToo"
  | "mayPass"
  | "accepted"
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
  /** When it began. 0: nobody knows which payment of the order it was. */
  at: number;
  state: number;
  /** Where the buyer finishes it, or sees the order they pay for later. */
  url?: string;
  /** Tells apart two of one method and minute. */
  shortName?: string;
};
export type Attempt = Payment & { orderId: string };

/** What the news says, and what the buyer can do about it. The lists name payments. */
type Status = {
  news: ServerNews[];
  about: string[];
  /** The payments whose warning the buyer reads: the next one names them. */
  accept: string[];
  isHeld: boolean;
  /** Asking again can tell what became of these. */
  check: string[];
  /** Another payment can start when these are ended. */
  end: string[];
};

/** What was bought in the end: the lines by product or variant, and the code it was paid with. */
export type SettledOrder = {
  orderId: string;
  lines: { id: string; quantity: number }[];
  code?: string;
  /** What the cart called the goods of this order (`handOver`). Without: the order itself. */
  handOverId?: string;
};
export type PurchaseAnswer = Status & { attempts: Attempt[]; settled: SettledOrder[]; /** 0: this server has none. */ revision?: number };

/** Sent from here. `isTaken`: the gateway answered that it has it. PAID: its provider says so, and the server was not reached. */
type Sent = Payment & { isTaken?: true; isCardRefused?: true };

export type KeptPurchase = {
  /** "pu_" and a ULID, or the order of an older version. */
  id: string;
  projectId: string;
  /** The last thing that happened to its payments. */
  at: number;
  isStarted?: true;
  /** The next payment is of another purchase. */
  isLeft?: true;
  /** When the last answer was asked for: an older one says less. */
  askedAt: number;
  answer?: PurchaseAnswer;
  sent: Sent[];
  /** What was bought and is known to the buyer (`outcomeOf`). */
  shown?: string[];
  /** For a server that knows no purchases. */
  orders: SettledOrder[];
};

/** Nothing was charged, and the buyer can act on it; `failed` when there is nothing more to say. */
export type PurchaseRefusal = "price" | "cart" | "delivery" | "method" | "point" | "free" | "failed";

/** What there is to say of one purchase, and the payments and orders it is about. */
export type PurchaseBlock = { id: string; news: PurchaseNews[]; payments: Payment[]; /** What is in the cart now is for another one. */ isLeft?: true };
export type PurchaseView = {
  /** Why the last press charged nothing. It never takes the place of a warning. */
  refusal?: PurchaseRefusal;
  blocks: PurchaseBlock[];
  /** No other payment may start. */
  isOpen: boolean;
  /** The payments that each action is about; without any there is no such action. */
  check: string[];
  end: string[];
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
  /** What is in the cart now is what an order is for. `key`: the name of the hand-over. Without: the last one of a provider's button. */
  handOver(purchaseID: string, key?: string, method?: string): void;
  /** An order is paid or placed. Can be called again for the same one. */
  bought(order: SettledOrder): void;
  /** Another tab wrote something (`changed`), or the buyer came to this one (`arrived`). */
  listen(changed: () => void, arrived: () => void): () => void;
  isVisible(): boolean;
  /** The buyer is on this page, and not in another window. */
  hasFocus(): boolean;
};

export type Purchase = ReturnType<typeof createPurchase>;

/** For how long the server is asked about a purchase, after the last thing that happened to it. */
const KEPT_MS = 30 * 24 * 60 * 60_000;
/** For how long the buyer only waits, and when the server is asked meanwhile. */
const WAITS_MS = 45_000;
const LOOKS_MS = [2_000, 7_000, 17_000, 31_000, 47_000];
const NEXT_LOOK_MS = 60_000;
/** An answer that took longer than this may come after the buyer went on in another tab. */
export const LATE_MS = 5_000;
/** Longer than a payment waits for its answer: what the server has not heard of by then is closed. */
const MISSING_MS = 30_000;

const NOTHING: PurchaseAnswer = { news: [], about: [], accept: [], isHeld: false, check: [], end: [], attempts: [], settled: [] };

const isIn = ({ answer = NOTHING }: Pick<KeptPurchase, "answer">, ...states: number[]) => answer.attempts.some(({ state }) => states.includes(state));
const isBought = ({ state }: Payment) => state === State.PAID || state === State.PLACED;
/** It can still take money. */
const isUnknown = ({ state }: Payment) => [State.UNKNOWN, State.OPEN, State.ACCEPTED].includes(state as 0);
/** Something was bought, as the server says it: it never goes back. */
const isOver = (one: KeptPurchase) => isIn(one, State.PAID, State.PLACED);

type Asked = Pick<KeptPurchase, "answer" | "askedAt">;
/** Whether it knows less than the one we have. The higher number knows more; without a number what is paid or placed never waits again, and the later question counts. */
function isOlder({ answer = NOTHING, askedAt }: Asked, { answer: before = NOTHING, askedAt: askedBefore }: Asked): boolean {
  const newer = answer.revision && before.revision ? answer.revision - before.revision : 0;
  if (newer !== 0) return newer < 0;
  return (
    // A clock that was set back is not an older question.
    (askedAt < askedBefore && askedBefore <= Date.now()) ||
    answer.attempts.some((attempt) => isUnknown(attempt) && before.attempts.some((one) => one.id === attempt.id && isBought(one)))
  );
}

/** What the server would say of an order that is known to be paid, and of nothing else. */
export const paidAnswer = (orders: SettledOrder[]): PurchaseAnswer => ({
  ...NOTHING,
  news: ["paid"],
  about: orders.slice(0, 1).map(({ orderId }) => orderId),
  isHeld: true,
  attempts: orders.map(({ orderId }) => ({ id: orderId, orderId, state: State.PAID, method: "page", at: Date.now() })),
  settled: orders,
});

const paymentsOf = ({ sent, answer = NOTHING }: KeptPurchase, about: readonly string[]): Payment[] =>
  about.flatMap((id) => [...sent, ...answer.attempts].find((one) => one.id === id) ?? []);

/** Whether this is the payment its provider confirmed: by its order, or by its method when the order is not known. */
const isConfirmedBy = ({ id, state }: Sent, one: Attempt) => state === State.PAID && [one.id, one.orderId, one.method].includes(id);

/** Whether the answer tells of what was sent from here. */
const isTold = (one: Sent, { attempts } = NOTHING) =>
  attempts.some((known) => (one.state === State.PAID ? known.state === State.PAID && isConfirmedBy(one, known) : known.id === one.id));

/** The server's answer. Beside a payment that it has not told of, what both come to, by the same rules. */
function statusOf(one: KeptPurchase): Status {
  const { sent, answer = NOTHING } = one;
  if (sent.length === 0) return answer;
  const told = answer.attempts.filter((known) => answer.about.includes(known.id) && !sent.some((a) => isConfirmedBy(a, known)));
  const all: Payment[] = [...sent, ...told];
  const of = (...states: number[]) => all.filter(({ state }) => states.includes(state));
  const [paid, placed, unknown, accepted] = [of(State.PAID), of(State.PLACED), all.filter(isUnknown), of(State.ACCEPTED)];
  const [first, ...others] = unknown;
  const isAnyBought = paid.length + placed.length > 0;
  const isYoung = first != null && first.url == null && Date.now() - first.at < WAITS_MS;
  const bought = (): ServerNews[] => {
    if (paid.length > 1) return [placed.length > 0 ? "paidTwiceAndPlaced" : "paidTwice"];
    if (paid.length > 0) return [placed.length > 0 ? "paidAndPlaced" : "paid"];
    return placed.length > 0 ? [placed.length > 1 ? "placedTwice" : "placed"] : [];
  };
  const waitsFor = ({ url, isCardRefused, isTaken }: Sent): ServerNews => {
    if (url != null) return isCardRefused ? "page" : "bank";
    if (isTaken) return isYoung ? "confirming" : "unconfirmed";
    return isYoung ? "checking" : "unchecked";
  };
  const notKnown = (): ServerNews[] => {
    if (first == null) return [];
    const isAll = accepted.length === unknown.length;
    if (isAnyBought) return [isAll ? "acceptedToo" : "mayPass"];
    if (accepted.length > 0) return isAll ? ["accepted"] : ["accepted", "mayPass"];
    // The newest is one that was sent from here.
    if (others.length === 0) return [waitsFor(first)];
    return [waitsFor(first), others.every(({ id }) => answer.accept.includes(id)) ? "warned" : "mayPass"];
  };
  const ids = (some: Payment[]) => some.map(({ id }) => id);
  return {
    news: [...bought(), ...notKnown()],
    about: ids([...paid, ...placed, ...unknown]),
    accept: [],
    isHeld: true,
    check: isYoung && !isAnyBought ? [] : ids(unknown),
    end: isYoung || paid.length + accepted.length > 0 ? [] : [...ids(sent), ...answer.end],
  };
}

const unknownOf = (one: KeptPurchase) => paymentsOf(one, statusOf(one).about).filter(isUnknown);
/** What was bought, as the buyer has to know it: an order that waited and is paid now is something new. */
const outcomeOf = (one: KeptPurchase) => paymentsOf(one, statusOf(one).about).filter(isBought).map(({ id, state }) => `${id}:${state}`);
const isShown = (one: KeptPurchase) => outcomeOf(one).every((what) => one.shown?.includes(what));
/** Nothing more can happen to it, and the buyer has read how it ended. An order that waits can still be paid or canceled. */
const isDone = (one: KeptPurchase) => isOver(one) && one.sent.length === 0 && !isIn(one, State.PLACED) && unknownOf(one).length === 0 && isShown(one);
/** No other payment starts. Who emptied the cart after they had paid may buy something else. */
const holds = (one: KeptPurchase) => {
  const { isHeld, news } = statusOf(one);
  return isHeld && !isOver(one) && !(one.isLeft && /^(paid|accepted)/.test(news[0] ?? ""));
};

export function createPurchase(key: string, env: PurchaseEnv) {
  const listeners = new Set<() => void>();
  const waiting = new Map<string, (end: "paid" | "failed") => void>();
  let refusal: { why: PurchaseRefusal; of: string | undefined } | undefined;
  let isAsking = false;
  /** The purchases this page speaks of, with the payment it spoke of last: how they ended is said here. */
  const spokenOf = new Map<string, string | undefined>();
  /** How many places draw the view. */
  let drawn = 0;
  /** When something began to be open: from then on the looks are counted. */
  let since = 0;
  let lookedAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopListening: (() => void) | undefined;
  let shown: PurchaseView = { blocks: [], isOpen: false, check: [], end: [] };
  let shownAs = "";
  /** Blocked storage: the purchase lives as long as the page, and so does the cart. */
  let memory: KeptPurchase[] | undefined;
  /** What this tab knew last, and the payments that it sent: `false` when the server took nothing for one. */
  let known: KeptPurchase[] = [];
  /** Purchases that are done: a tab that knows less can write one again. */
  const done = new Set<string>();
  const mine = new Map<string, boolean>();

  /** A tab that writes at the same moment writes over what this one wrote: nothing of that goes back. */
  function restored(one: KeptPurchase): KeptPurchase {
    const before = known.find(({ id }) => id === one.id);
    if (before == null) return one;
    const { answer, askedAt } = isOlder(one, before) ? before : one;
    const lost = before.sent.filter((a) => mine.get(a.id) && !one.sent.some(({ id }) => id === a.id));
    const sent = [...lost, ...one.sent].filter((a) => mine.get(a.id) !== false && !isTold(a, answer));
    return { ...before, ...one, answer, askedAt, at: Math.max(one.at, before.at), sent };
  }

  function stored(): KeptPurchase[] {
    if (memory != null) return memory;
    let kept: KeptPurchase[] | null = null;
    try {
      kept = JSON.parse(env.storage().getItem(key) ?? "null") as KeptPurchase[] | null;
    } catch {
      // Nothing readable.
    }
    if (!Array.isArray(kept)) return (known = []);
    const lost = known.filter((one) => one.isStarted && (!isDone(one) || spokenOf.has(one.id)) && !kept!.some(({ id }) => id === one.id));
    return (known = [...lost, ...kept.filter(({ sent }) => Array.isArray(sent)).map(restored)].filter((one) => {
      if (isDone(one)) done.add(one.id);
      return Date.now() - one.at < KEPT_MS && isDone(one) === done.has(one.id);
    }));
  }
  function write(kept: KeptPurchase[]) {
    known = kept;
    try {
      env.storage().setItem(key, JSON.stringify(kept));
    } catch {
      memory = kept;
    }
  }
  /** The newest first. */
  const read = () => stored().filter(({ projectId }) => projectId === env.projectID());
  const now = (id: string | undefined) => read().find((one) => one.id === id);

  /** The one the cart is for, and an order of an older version that can still be paid. */
  const ofCart = () => read().filter((one) => !one.isLeft);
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
    for (const { answer = NOTHING } of read()) {
      answer.settled.forEach(env.bought);
      for (const { id, state } of answer.attempts) {
        if (![State.PAID, State.ENDED, State.REFUSED].includes(state as 2)) continue;
        waiting.get(id)?.(state === State.PAID ? "paid" : "failed");
        waiting.delete(id);
      }
    }
  }

  /** An answer of the server. What was sent after the question, or has not reached it, stays. */
  const take = ({ id }: KeptPurchase, answer: PurchaseAnswer, askedAt: number) =>
    change(id, (before) => {
      if (isOlder({ answer, askedAt }, before)) return before;
      return {
        ...before,
        ...(isIn({ answer }, State.PAID, State.PLACED) ? { isLeft: true as const } : {}),
        ...(answer.attempts.length > (before.answer?.attempts.length ?? 0) ? { at: Date.now() } : {}),
        askedAt,
        answer,
        sent: before.sent.filter((one) => !isTold(one, answer)),
      };
    });

  /** `false`: there was no answer, so what is kept is not from now. */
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

  const askAbout = (one: KeptPurchase) => ask(one, env.read(one, spokenOf.get(one.id)));
  /** What the server has not heard of is closed there. */
  async function closeLost(id: string, olderThanMs = 0) {
    for (const lost of now(id)?.sent.filter(isUnknown) ?? []) {
      const one = now(id);
      if (one != null && Date.now() - lost.at >= olderThanMs) await ask(one, env.close(one, lost.id));
    }
  }

  /** `false`: at least one question has no answer. `isRefused`: the server knows of a payment that this browser does not. */
  async function look(isRefused = false): Promise<boolean> {
    lookedAt = Date.now();
    const answers = await Promise.all(
      read()
        .filter((one) => (isRefused || one.isStarted) && !isDone(one))
        .map(async (one) => {
          const isAnswered = await askAbout(one);
          if (isAnswered) await closeLost(one.id, MISSING_MS);
          return isAnswered;
        }),
    );
    wake();
    return answers.every(Boolean);
  }

  function compute(): PurchaseView {
    const kept = read();
    const holding = kept.filter(holds);
    if (holding.length > 0 || kept.some((one) => one.id === refusal?.of && isOver(one))) refusal = undefined;
    const blocks = kept.flatMap((one): PurchaseBlock[] => {
      const { news, about } = statusOf(one);
      const payments = paymentsOf(one, about);
      const [open] = payments.filter(isUnknown);
      if (open != null && spokenOf.get(one.id) !== open.id) {
        spokenOf.set(one.id, open.id);
        since = Date.now();
      }
      const bought = payments.filter(isBought).length;
      const isSaid =
        bought > 1 || (bought > 0 && !isShown(one)) || open != null || (bought > 0 ? spokenOf.has(one.id) : refusal == null && about[0] === spokenOf.get(one.id));
      if (news.length === 0 || !isSaid) {
        // It is told here when it is bought, also when another tab says it first.
        if (one.isStarted && !one.isLeft) spokenOf.set(one.id, spokenOf.get(one.id));
        return [];
      }
      if (bought > 0) spokenOf.set(one.id, spokenOf.get(one.id));
      // Beside a warning about it nobody is sent to finish anything.
      const isToFinish = bought === 0 && (news[0] === "bank" || news[0] === "page");
      return [{ id: one.id, ...(one.isLeft && { isLeft: one.isLeft }), news, payments: payments.map(({ url, ...rest }) => (url != null && (isToFinish || rest.state === State.PLACED) ? { ...rest, url } : rest)) }];
    });
    return {
      ...(refusal != null ? { refusal: refusal.why } : {}),
      blocks,
      isOpen: holding.length > 0,
      check: kept.flatMap((one) => statusOf(one).check),
      // Ending some of them while another one stays in the way would let nobody pay.
      end: holding.every((one) => statusOf(one).end.length > 0) ? holding.flatMap((one) => statusOf(one).end) : [],
    };
  }

  /** The same object for the same view, as React wants it. */
  function view(): PurchaseView {
    const now = compute();
    if (isAsking) {
      // A question is on its way, so what the buyer would accept now is not on the screen. That something is paid is told at
      // once: the question can wait for its answer longer than the page is open.
      const paid = now.blocks.filter(({ news }) => news[0]!.startsWith("paid"));
      const asked = now.blocks.find((one) => !paid.includes(one));
      Object.assign(now, { blocks: [...(asked != null ? [{ id: asked.id, news: ["asking"], payments: [] }] : []), ...paid], isOpen: now.isOpen || asked != null, check: [], end: [] });
    }
    const as = JSON.stringify(now);
    if (as !== shownAs) [shown, shownAs] = [now, as];
    return shown;
  }

  const tell = () => {
    const { blocks } = view();
    listeners.forEach((listener) => listener());
    // It is on the screen now, so it is no news on the next page.
    if (drawn === 0 || !env.isVisible()) return;
    const isNew = (one: KeptPurchase) => !isShown(one) && blocks.some(({ id, news }) => id === one.id && news[0] !== "asking");
    if (read().some(isNew)) write(stored().map((one) => (isNew(one) ? { ...one, shown: outcomeOf(one) } : one)));
  };

  /** Tells what is new, and asks again when the time comes: also about a payment the buyer gave up. */
  function wake() {
    clearTimeout(timer);
    if (listeners.size > 0) current();
    tell();
    // A payment of a provider's own page is known here only from the server.
    const isToAsk = (one: KeptPurchase) => one.sent.length > 0 || unknownOf(one).length > 0 || (one.isStarted === true && one.askedAt < one.at);
    if (listeners.size === 0 || !read().some(isToAsk)) return;
    const age = Date.now() - since;
    const next = LOOKS_MS.find((at) => at > age);
    timer = setTimeout(() => (env.isVisible() ? void look() : wake()), next != null ? next - age : NEXT_LOOK_MS);
  }

  function arrive() {
    const old = env.takeOver();
    if (old != null) {
      const { orderId: id, projectId, cartProjectId = projectId, lines, ts: at } = old;
      write([{ id, projectId: cartProjectId, at, isStarted: true, askedAt: 0, sent: [], orders: [{ orderId: id, lines }] }, ...stored()]);
      env.handOver(id, id);
    }
    since = Date.now();
    settle();
    wake();
    if (since - lookedAt >= 5_000) void look();
  }

  async function whileAsking(work: () => Promise<unknown>): Promise<void> {
    if (isAsking) return;
    isAsking = true;
    tell();
    try {
      await work();
    } finally {
      isAsking = false;
      tell();
    }
  }

  /** Whether something else than a payment of this method for the same cart is open. */
  const isHeldFor = (method: string | undefined) => {
    const { isOpen, blocks, end } = view();
    if (!isOpen || isAsking) return isOpen;
    return read().filter(holds).some((held) =>
      held.isLeft || blocks.some(({ id, payments }) => id === held.id && payments.some((one) => (end.length === 0 || end.includes(one.id)) && one.method !== method)),
    );
  };

  /** An order was made for it. A server that knows no purchases is asked about the order. */
  const ordered = (purchaseID: string, order: SettledOrder) =>
    change(purchaseID, (one) => ({ ...one, at: Date.now(), orders: [order, ...one.orders].slice(0, 10) }));

  const told = (purchaseID: string, id: string) => now(purchaseID)?.answer?.attempts.find((one) => one.id === id);
  /** Where this payment is finished, by an answer from now. Without one, or without a way, `undefined`. */
  async function wayTo(purchaseID: string, id: string, isHere = () => false): Promise<string | undefined> {
    const askedAt = Date.now();
    const one = now(purchaseID);
    spokenOf.set(purchaseID, id);
    // Who waited longer can have gone on somewhere else.
    if (one == null || !(await askAbout(one)) || !(Date.now() - askedAt < LATE_MS || isHere())) return undefined;
    return told(purchaseID, id)?.url;
  }

  /** What the buyer reads of now. */
  const readNow = (): string[] => {
    const { isOpen, blocks } = view();
    return isOpen ? [] : blocks.flatMap(({ payments }) => payments.map(({ id }) => id));
  };

  return {
    view,
    isHeldFor,
    readNow,
    /** The purchase of the next payment. */
    id: () => current().id,

    /** `of`: the purchase that a payment was for. One that is paid by now takes no refusal. */
    say(why: PurchaseRefusal | undefined, of = openOne()?.id) {
      refusal = why && { why, of };
      if (why == null) spokenOf.clear();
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

    /** From now on the buyer sees the view: what it says of an end is not told again on the next page. */
    draw(): () => void {
      drawn++;
      tell();
      return () => void drawn--;
    },

    /**
     * What a request that starts a payment names; `undefined` while another one is open, and the server refuses it then as
     * well. `payment` is one that is sent now, under the id of its order, which is the name of its hand-over too. `isAgain`:
     * a provider's button is pressed while its own payment is open. `read`: what the buyer had read when the sheet opened. A
     * warning that came behind the sheet was read by nobody.
     */
    start(method?: string, payment?: Omit<SettledOrder, "orderId"> & { id: string; read: readonly string[] }) {
      const { isOpen } = view();
      if (payment != null ? isOpen : isHeldFor(method)) return undefined;
      const acceptedAttemptIds = ofCart().flatMap((one) => statusOf(one).accept);
      if (payment != null && [...acceptedAttemptIds, ...read().flatMap(unknownOf).map(({ id }) => id)].some((id) => !payment.read.includes(id)))
        return undefined;
      write(stored().filter((one) => !isDone(one)));
      const { id: purchaseId } = current();
      refusal = undefined;
      spokenOf.clear();
      const handOverId = payment?.id ?? env.newID("pu_");
      env.handOver(purchaseId, handOverId, method);
      const at = Date.now();
      if (payment != null) mine.set(payment.id, true);
      change(purchaseId, (one) => ({
        ...one,
        at,
        isStarted: true,
        ...(payment != null ? { sent: [{ id: payment.id, method: method!, at, state: State.OPEN }, ...one.sent] } : {}),
      }));
      if (payment != null) ordered(purchaseId, { orderId: payment.id, lines: payment.lines, code: payment.code });
      return { isAgain: isOpen, request: { purchaseId, acceptedAttemptIds, handOverId } };
    },

    ordered,

    /**
     * What the provider takes the money for is what is in the cart now: it was changed in its app.
     */
    changed() {
      const one = openOne();
      if (one?.isStarted) env.handOver(one.id);
    },

    /** The gateway has the payment. What the server told meanwhile is newer. */
    answered(purchaseID: string, id: string, answer: Pick<Sent, "url" | "isCardRefused">) {
      change(purchaseID, (one) => ({ ...one, sent: one.sent.map((a) => (a.id === id ? { ...a, ...answer, isTaken: true } : a)) }));
    },

    /**
     * Its provider says that it is paid. Until the server tells of it, it stands beside the server's answer; then the lines
     * and the code leave the cart. Without the `order` any payment of this method is the one.
     */
    confirmed(purchaseID: string, method: string, { orderId, lines = [], ...rest }: Partial<SettledOrder>) {
      const its = now(purchaseID)?.answer?.attempts.filter((one) => (orderId != null ? [one.id, one.orderId].includes(orderId) : one.method === method)) ?? [];
      const known = its.find(isUnknown) ?? its.find(({ state }) => orderId != null || state === State.PAID);
      const paid: Sent = { id: orderId != null ? (known?.id ?? orderId) : method, method, at: known?.at ?? Date.now(), state: State.PAID };
      mine.set(paid.id, true);
      change(purchaseID, (kept) => ({
        ...kept,
        sent: [paid, ...kept.sent.filter(({ id }) => id !== paid.id)],
        orders: [{ ...rest, orderId: orderId ?? known?.orderId ?? method, lines }, ...kept.orders],
      }));
    },

    /** An older server took the payment and names no order, so nobody could ask about it: it is paid. */
    trust(purchaseID: string, order: SettledOrder) {
      const one = now(purchaseID);
      if (one != null) take(one, paidAnswer([order]), Date.now());
    },

    /** The server took nothing for it. */
    drop(purchaseID: string, id: string, why: PurchaseRefusal | undefined) {
      waiting.delete(id);
      mine.set(id, false);
      refusal = why && { why, of: purchaseID };
      change(purchaseID, (one) => ({ ...one, sent: one.sent.filter((a) => a.id !== id) }));
    },

    /**
     * Whether the buyer may go to the bank for this payment now: it is still the one to be paid. `isSure`: the gateway has
     * just given the address, and nothing newer is known here. Else the server is asked about this very payment.
     */
    async mayLeave(purchaseID: string, id: string, isSure: boolean): Promise<boolean> {
      const isPaid = now(purchaseID)?.sent.some(isBought);
      return (isSure && !isPaid && told(purchaseID, id) == null) || (await wayTo(purchaseID, id)) != null;
    },

    /** The buyer wants to finish this payment: its address, when the server says now that it is still to be paid. */
    async finish(purchaseID: string, id: string): Promise<string | undefined> {
      let url: string | undefined;
      await whileAsking(async () => void (url = await wayTo(purchaseID, id, env.hasFocus)));
      return url;
    },

    /** Calls back once, when it is known what became of the payment. */
    whenSettled(id: string, end: (end: "paid" | "failed") => void) {
      waiting.set(id, end);
    },

    /** The cart is empty: what comes next is another purchase. What became of this one is still told of. */
    emptied() {
      const left = ofCart().filter(({ isStarted }) => isStarted).map(({ id }) => id);
      if (left.length === 0) return;
      write(stored().map((one) => (left.includes(one.id) ? { ...one, isLeft: true as const } : one)));
      wake();
      void look();
    },

    look,
    /** The server took nothing: because of another payment, the buyer reads of it, or that they can press again when it is gone. */
    async refused(code: string) {
      if (code !== "payment-open" && code !== "already-paid") return;
      await look(true);
      if (view().blocks.length > 0) return;
      refusal = { why: "failed", of: openOne()?.id };
      tell();
    },
    /** The buyer asks now. */
    check: () => whileAsking(look),

    /** The buyer wants to pay another way: what they read of is ended first, or they read that both can be charged. */
    payAnotherWay() {
      const { end } = view();
      return whileAsking(async () => {
        refusal = undefined;
        for (const { id: purchaseID } of read()) {
          // Another tab can have told of its end meanwhile, and forgotten it.
          const toEnd = (one = now(purchaseID)) => (one == null ? [] : statusOf(one).end.filter((id) => end.includes(id)));
          if (toEnd().length === 0) continue;
          if (now(purchaseID)!.sent.length > 0) {
            await askAbout(now(purchaseID)!);
            await closeLost(purchaseID);
          }
          for (const id of end) if (toEnd().includes(id)) await ask(now(purchaseID)!, env.end(now(purchaseID)!, id));
        }
      });
    },
  };
}
