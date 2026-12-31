import { create, fromBinary, toBinary, type DescMessage, type MessageInitShape } from "@bufbuild/protobuf";
import {
  EndPaymentAttemptRequestSchema,
  GetPurchaseRequestSchema,
  type GetPurchaseRequest,
  type OneClickAuthorizePaymentRequest,
  PaymentAttempt_State as State,
  Purchase_News as News,
  PurchaseSchema,
} from "src/gen/proto/public/v1/public_api_pb";

/**
 * The purchases of a shop as Bitsnap keeps them, for tests of the cart: the rules of `purchase/attempts.ts` and `news.ts` of
 * its server without a database. That the answers are the server's is checked against a recording (`purchase-answers.json`).
 */

export type FakeAttempt = {
  id: string;
  orderId: string;
  state: State;
  method: string;
  finishUrl?: string;
  isStopAsked: boolean;
  isCardRefused?: boolean;
  /** What was in the order in the end, and the code it was made with. */
  lines?: { id: string; quantity: number }[];
  code?: string;
  /** What the cart called the goods of its order. */
  handOverId?: string;
  at: number;
};

const DAY_MS = 24 * 60 * 60_000;
const WALLETS = ["apple_pay", "google_pay"];
const age = ({ at }: FakeAttempt) => Date.now() - at;
const isPending = ({ state }: FakeAttempt) => state === State.UNKNOWN || state === State.OPEN;
/** It took money, or can still take it. */
const isUnknown = (one: FakeAttempt) => (isPending(one) || one.state === State.ACCEPTED) && age(one) < 30 * DAY_MS;
const isLive = (one: FakeAttempt) => isUnknown(one) || one.state === State.PLACED;
/** The buyer may go on beside it once they have read of it. */
const isAcceptable = (one: FakeAttempt) => one.state === State.PLACED || (isPending(one) && one.isStopAsked) || (isUnknown(one) && age(one) >= DAY_MS);

/** Where the buyer finishes it, or sees the order they pay for later. */
const wayTo = (one: FakeAttempt, attempts: readonly FakeAttempt[]) =>
  one.state === State.PLACED ||
  (one.state === State.OPEN && isUnknown(one) && !one.isStopAsked && !attempts.some((a) => a.state === State.PAID || (a.state === State.ACCEPTED && isUnknown(a) && !isAcceptable(a))))
    ? one.finishUrl
    : undefined;

/** `purchase/news.ts`, for a buyer who is in the cart. */
export function newsOf(attempts: readonly FakeAttempt[], about?: string) {
  const inState = (state: State) => attempts.filter((one) => one.state === state);
  const [paid, placed, open] = [inState(State.PAID), inState(State.PLACED), attempts.filter(isUnknown)];
  const isBought = paid.length + placed.length > 0;
  const accepted = open.filter((one) => one.state === State.ACCEPTED && (isBought || !isAcceptable(one)));
  const holding = open.filter((one) => !isAcceptable(one));
  const waiting = holding.find(({ state }) => state !== State.ACCEPTED);
  const isYoung = waiting != null && waiting.finishUrl == null && age(waiting) < 45_000;
  const isAll = accepted.length === open.length;

  const bought = () => {
    if (paid.length > 1) return placed.length > 0 ? News.PAID_TWICE_AND_PLACED : News.PAID_TWICE;
    if (paid.length === 1) return placed.length > 0 ? News.PAID_AND_PLACED : News.PAID;
    return placed.length > 1 ? News.PLACED_TWICE : News.PLACED;
  };
  const waits = (one: FakeAttempt) => {
    const { isCardRefused, state, method } = one;
    if (wayTo(one, attempts) != null) return isCardRefused ? News.PAGE : News.BANK;
    if (state === State.OPEN && WALLETS.includes(method)) return isYoung ? News.CONFIRMING : News.UNCONFIRMED;
    return isYoung ? News.CHECKING : News.UNCHECKED;
  };
  const news: News[] = isBought ? [bought()] : [];
  if (open.length > 0) {
    if (isBought) news.push(isAll ? News.ACCEPTED_TOO : News.MAY_PASS);
    else if (accepted.length > 0) news.push(News.ACCEPTED, ...(isAll ? [] : [News.MAY_PASS]));
    else news.push(...(waiting != null ? [waits(waiting)] : []), ...(open.some(isAcceptable) ? [News.WARNED] : []));
  }
  const last = attempts.find(({ id }) => id === about);
  const isEnd = news.length === 0 && (last?.state === State.ENDED || last?.state === State.REFUSED);
  const isHeld = paid.length > 0 || holding.length > 0;
  return {
    news: isEnd ? [last.state === State.ENDED ? News.ENDED : News.FAILED] : news,
    about: isEnd ? [last] : [...paid, ...placed, ...open],
    isHeld,
    accept: isHeld ? [] : [...placed, ...open].filter(isAcceptable),
    check: isYoung && !isBought && accepted.length === 0 ? [] : open,
    end: paid.length > 0 || accepted.length > 0 || isYoung ? [] : holding,
  };
}

export const proto = <T extends DescMessage>(schema: T, init: MessageInitShape<T>) =>
  new Response(toBinary(schema, create(schema, init)) as BodyInit, { status: 200, headers: { "Content-Type": "application/proto" } });
export const refusal = (code: string, message: string) =>
  new Response(JSON.stringify({ code, message }), { status: 400, headers: { "Content-Type": "application/json" } });
export const readRequest = async <T extends DescMessage>(schema: T, init?: RequestInit) =>
  fromBinary(schema, new Uint8Array(await new Response(init?.body).arrayBuffer()));

export class FakePurchases {
  private kept = new Map<string, FakeAttempt[]>();
  /** The gateway confirms the end of a payment. */
  canEnd = true;
  looks = 0;

  of = (id: string): FakeAttempt[] => {
    const attempts = this.kept.get(id) ?? [];
    this.kept.set(id, attempts);
    return attempts;
  };
  all = () => [...this.kept.values()].flat();
  /** The payments that can be paid. */
  live = () => this.all().filter((one) => isPending(one) && isUnknown(one));
  /** And those whose end is not known. */
  unfinished = () => this.all().filter((one) => isPending(one) || one.state === State.ACCEPTED);
  attempt = (id: string) => this.all().find((one) => one.id === id);

  /** Takes the purchase for a payment, or says why not. */
  take(
    purchaseID: string,
    attempt: Pick<FakeAttempt, "id" | "method"> & Partial<FakeAttempt>,
    accepted: readonly string[] = [],
  ): "already_paid" | "payment_open" | undefined {
    const attempts = this.of(purchaseID);
    if (attempts.some(({ state }) => state === State.PAID)) return "already_paid";
    const isInTheWay = (one: FakeAttempt) => isLive(one) && !(isAcceptable(one) && accepted.includes(one.id));
    if (this.attempt(attempt.id) != null || attempts.some(isInTheWay)) return "payment_open";
    // The buyer has read of these and goes another way.
    for (const one of attempts) if (isPending(one) && isAcceptable(one) && accepted.includes(one.id)) one.isStopAsked = true;
    attempts.unshift({ orderId: attempt.id, state: State.UNKNOWN, isStopAsked: false, at: Date.now(), ...attempt });
    return undefined;
  }

  end(purchaseID: string, id: string) {
    const known = this.attempt(id);
    if (known == null) this.close(purchaseID, id);
    else if (isPending(known)) Object.assign(known, this.canEnd ? { state: State.ENDED, finishUrl: undefined } : { isStopAsked: true });
  }
  /** An id that never came. */
  close(purchaseID: string, id: string) {
    if (this.attempt(id) == null)
      this.of(purchaseID).unshift({ id, orderId: id, state: State.ENDED, method: "page", isStopAsked: false, at: Date.now() });
  }

  answer(id: string, about?: string) {
    const attempts = this.of(id);
    const { news, about: told, accept, check, end, isHeld } = newsOf(attempts, about);
    const settled = attempts.filter(({ state }) => state === State.PAID || state === State.PLACED);
    const minute = ({ at }: FakeAttempt) => Math.floor(at / 60_000);
    return {
      purchaseId: id,
      revision: this.numberOf(id, attempts),
      news,
      aboutAttemptIds: told.map(({ id }) => id),
      acceptAttemptIds: accept.map(({ id }) => id),
      checkAttemptIds: check.map(({ id }) => id),
      endAttemptIds: end.map(({ id }) => id),
      isHeld,
      settled: settled
        .filter(({ orderId }, at) => settled.findIndex((one) => one.orderId === orderId) === at)
        .map(({ orderId, lines = [], code: couponCode, handOverId }) => ({ orderId, lines, couponCode, handOverId })),
      attempts: attempts.map((one) => ({
        id: one.id,
        orderId: one.orderId,
        state: one.state,
        method: one.method,
        finishUrl: wayTo(one, attempts),
        beganAt: BigInt(Math.floor(one.at / 1000)),
        shortName: attempts.some((other) => other !== one && other.method === one.method && minute(other) === minute(one))
          ? one.id.slice(-4)
          : undefined,
      })),
    };
  }

  private numbers = new Map<string, { seen: string; at: number }>();
  /** Higher with every change, also one that only the time makes. */
  private numberOf(id: string, attempts: FakeAttempt[]) {
    const { seen, at } = this.numbers.get(id) ?? { seen: "", at: 0 };
    const now = JSON.stringify(attempts.map((one) => [one, isUnknown(one), isAcceptable(one), age(one) < 45_000]));
    if (now !== seen) this.numbers.set(id, { seen: now, at: at + 1 });
    return BigInt(attempts.length === 0 ? 0 : now === seen ? at : at + 1);
  }

  private nameOf = (request?: GetPurchaseRequest) => {
    const { value = "" } = request?.purchase ?? {};
    return [...this.kept].find(([, attempts]) => attempts.some(({ orderId }) => orderId === value))?.[0] ?? value;
  };

  /** The answers of `GetPurchase` and `EndPaymentAttempt`; `undefined` for any other method. */
  async fetch(method: string, init?: RequestInit): Promise<Response | undefined> {
    if (method === "GetPurchase") {
      this.looks++;
      const request = await readRequest(GetPurchaseRequestSchema, init);
      return proto(PurchaseSchema, this.answer(this.nameOf(request), request.aboutAttemptId));
    }
    if (method !== "EndPaymentAttempt") return undefined;
    const { purchase, attemptId, onlyUnused } = await readRequest(EndPaymentAttemptRequestSchema, init);
    const id = this.nameOf(purchase);
    if (onlyUnused) this.close(id, attemptId);
    else this.end(id, attemptId);
    return proto(PurchaseSchema, this.answer(id, attemptId));
  }

  /** What `AuthorizeOneClickPayment` does first. */
  takeRequest = ({ purchaseId, orderId, acceptedAttemptIds, gateway, order }: OneClickAuthorizePaymentRequest) =>
    this.take(
      purchaseId ?? orderId!,
      {
        id: orderId!,
        method: gateway === 1 ? "google_pay" : "apple_pay",
        lines: order?.items.map(({ id, quantity }) => ({ id, quantity: Number(quantity) })),
        code: order?.couponCode || undefined,
      },
      acceptedAttemptIds,
    );
}
