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
  at: number;
};

const DAY_MS = 24 * 60 * 60_000;
const WALLETS = ["apple_pay", "google_pay"];
const isPending = ({ state }: FakeAttempt) => state === State.UNKNOWN || state === State.OPEN;
const isLive = (one: FakeAttempt) => isPending(one) || one.state === State.ACCEPTED || one.state === State.PLACED;
/** The buyer may go on beside it once they have read of it. */
const isAcceptable = (one: FakeAttempt) =>
  one.state === State.PLACED || (isPending(one) && (one.isStopAsked || Date.now() - one.at >= DAY_MS));

/** `purchase/news.ts`, for a buyer who is in the cart. */
export function newsOf(attempts: readonly FakeAttempt[], about?: string) {
  const NOBODY = { isHeld: false, accept: [] as FakeAttempt[], canCheck: false, canPayAnotherWay: false };
  const say = (news: News, about: FakeAttempt[], can: Partial<typeof NOBODY> = {}) => ({ ...NOBODY, isHeld: true, news, about, ...can });
  const inState = (...states: State[]) => attempts.filter(({ state }) => states.includes(state));
  const age = ({ at }: FakeAttempt) => Date.now() - at;
  const [paid, placed, accepted] = [inState(State.PAID), inState(State.PLACED), inState(State.ACCEPTED)];
  const goingOn = [
    ...accepted,
    ...inState(State.OPEN, State.UNKNOWN).filter(
      (one) => age(one) < DAY_MS && !(one.method === "blik" && one.finishUrl == null && age(one) >= 5 * 60_000),
    ),
  ];
  if (paid.length > 1) return say(News.PAID_TWICE, paid);
  if (paid.length === 1) {
    if (goingOn.length > 0) return say(News.PAID_WITH_OPEN, goingOn, { canCheck: true });
    const other = placed.filter(({ orderId }) => orderId !== paid[0]!.orderId);
    return other.length > 0 ? say(News.PAID_AND_PLACED, [paid[0]!, ...other]) : say(News.PAID, paid);
  }
  if (accepted.length > 0) return say(News.ACCEPTED, accepted, { canCheck: true });
  const inTheWay = attempts.filter(isLive);
  const waiting = inTheWay.find((one) => !isAcceptable(one));
  const free = { isHeld: false, accept: inTheWay };
  const unsure = inTheWay.filter(({ state }) => state !== State.PLACED);
  if (placed.length > 0 && unsure.length > 0)
    return say(News.PLACED_WITH_OPEN, [...placed, ...unsure], { canCheck: true, ...(waiting != null ? { canPayAnotherWay: true } : free) });
  if (waiting != null) {
    const act = { canCheck: true, canPayAnotherWay: true };
    if (waiting.finishUrl != null) return say(waiting.isCardRefused ? News.PAGE : News.BANK, [waiting], act);
    const isKnown = waiting.state === State.OPEN && WALLETS.includes(waiting.method);
    return age(waiting) < 45_000
      ? say(isKnown ? News.CONFIRMING : News.CHECKING, [waiting])
      : say(isKnown ? News.UNCONFIRMED : News.UNCHECKED, [waiting], act);
  }
  if (unsure.length > 0) return say(News.WARNED, unsure, { ...free, canCheck: true });
  if (placed.length > 0) return say(News.PLACED, placed, free);
  const last = attempts.find(({ id }) => id === about);
  if (last?.state === State.ENDED) return say(News.ENDED, [last], { isHeld: false });
  if (last?.state === State.REFUSED) return say(News.FAILED, [last], { isHeld: false });
  return { ...NOBODY, news: News.NOTHING, about: [] };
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
  live = () => this.all().filter(isPending);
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
    const { news, about: told, accept, ...can } = newsOf(attempts, about);
    const settled = attempts.filter(({ state }) => state === State.PAID || state === State.PLACED);
    const isOver = settled.length > 0 || attempts.some(({ state }) => state === State.ACCEPTED);
    const minute = ({ at }: FakeAttempt) => Math.floor(at / 60_000);
    return {
      purchaseId: id,
      news,
      aboutAttemptIds: told.map(({ id }) => id),
      acceptAttemptIds: accept.map(({ id }) => id),
      ...can,
      settled: settled
        .filter(({ orderId }, at) => settled.findIndex((one) => one.orderId === orderId) === at)
        .map(({ orderId, lines = [], code: couponCode }) => ({ orderId, lines, couponCode })),
      attempts: attempts.map((one) => ({
        id: one.id,
        orderId: one.orderId,
        state: one.state,
        method: one.method,
        finishUrl: isOver && one.state !== State.PLACED ? undefined : one.finishUrl,
        beganAt: BigInt(Math.floor(one.at / 1000)),
        shortName: attempts.some((other) => other !== one && other.method === one.method && minute(other) === minute(one))
          ? one.id.slice(-4)
          : undefined,
      })),
    };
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
