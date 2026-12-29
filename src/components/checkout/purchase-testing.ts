import { create, fromBinary, toBinary, type DescMessage, type MessageInitShape } from "@bufbuild/protobuf";
import {
  EndPaymentAttemptRequestSchema,
  GetPurchaseRequestSchema,
  type GetPurchaseRequest,
  type OneClickAuthorizePaymentRequest,
  PaymentAttempt_State as State,
  PurchaseSchema,
} from "src/gen/proto/public/v1/public_api_pb";

/**
 * The purchases of a shop as Bitsnap keeps them, for tests of the cart: the state table of
 * `server/payment-gateways/purchase/attempts.ts` without a database. That the two agree is checked against the real server.
 */

export type FakeAttempt = {
  id: string;
  orderId: string;
  state: State;
  method: string;
  finishUrl?: string;
  isStopAsked: boolean;
  at: number;
};

const DAY_MS = 24 * 60 * 60_000;
const isPending = ({ state }: FakeAttempt) => state === State.UNKNOWN || state === State.OPEN;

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
  attempt = (id: string) => this.all().find((one) => one.id === id);

  /** Takes the purchase for a payment, or says why not. */
  take(
    purchaseID: string,
    attempt: Pick<FakeAttempt, "id" | "method"> & Partial<FakeAttempt>,
    accepted: readonly string[] = [],
  ): "already_paid" | "payment_open" | undefined {
    const attempts = this.of(purchaseID);
    if (attempts.some(({ state }) => state === State.PAID)) return "already_paid";
    const isInTheWay = (one: FakeAttempt) =>
      isPending(one) && Date.now() - one.at < DAY_MS && !(one.isStopAsked && accepted.includes(one.id));
    if (this.attempt(attempt.id) != null || attempts.some(isInTheWay)) return "payment_open";
    attempts.unshift({ orderId: attempt.id, state: State.UNKNOWN, isStopAsked: false, at: Date.now(), ...attempt });
    return undefined;
  }

  end(purchaseID: string, id: string) {
    const known = this.attempt(id);
    if (known == null) this.of(purchaseID).unshift({ id, orderId: id, state: State.ENDED, method: "page", isStopAsked: false, at: Date.now() });
    else if (isPending(known)) Object.assign(known, this.canEnd ? { state: State.ENDED, finishUrl: undefined } : { isStopAsked: true });
  }

  answer(id: string) {
    const attempts = this.of(id);
    const isPaid = attempts.some(({ state }) => state === State.PAID);
    return {
      purchaseId: id,
      attempts: attempts.map(({ at, finishUrl, ...one }) => ({
        ...one,
        finishUrl: isPaid ? undefined : finishUrl,
        isInTheWay: isPending({ at, ...one }) && Date.now() - at < DAY_MS,
        ageSeconds: BigInt(Math.floor((Date.now() - at) / 1000)),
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
      return proto(PurchaseSchema, this.answer(this.nameOf(await readRequest(GetPurchaseRequestSchema, init))));
    }
    if (method !== "EndPaymentAttempt") return undefined;
    const { purchase, attemptId } = await readRequest(EndPaymentAttemptRequestSchema, init);
    const id = this.nameOf(purchase);
    this.end(id, attemptId);
    return proto(PurchaseSchema, this.answer(id));
  }

  /** What `AuthorizeOneClickPayment` does first. */
  takeRequest = ({ purchaseId, orderId, acceptedAttemptIds, gateway }: OneClickAuthorizePaymentRequest) =>
    this.take(purchaseId ?? orderId!, { id: orderId!, method: gateway === 1 ? "google_pay" : "apple_pay" }, acceptedAttemptIds);
}
