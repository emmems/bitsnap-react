import { Code, ConnectError } from "@connectrpc/connect";
import type { Purchase as Answer } from "src/gen/proto/public/v1/public_api_pb";
import { PublicApiClient } from "src/public.api.client";
import { HOST } from "./constants";
import { orderStatusFromResponse } from "./pending-order";
import { State, type Attempt, type KeptPurchase } from "./purchase";
import { within } from "./within";

/** What the server knows about a purchase (`GetPurchase`, `EndPaymentAttempt`). Rejects when there is no answer. */

const nameOf = ({ id, projectId }: KeptPurchase) => ({
  projectId,
  purchase: id.startsWith("pu_") ? { case: "purchaseId" as const, value: id } : { case: "orderId" as const, value: id },
});

const attemptsOf = ({ attempts }: Answer): Attempt[] =>
  attempts.map(({ id, orderId, state, method, finishUrl: url, isStopAsked, isInTheWay, ageSeconds }) => ({
    id,
    orderId,
    state,
    method,
    ...(url ? { url } : {}),
    isStopAsked,
    isInTheWay,
    at: Date.now() - Number(ageSeconds) * 1000,
  }));

/** A Bitsnap from before the purchases. */
const isOlder = (error: unknown) => error instanceof ConnectError && error.code === Code.Unimplemented;

export async function readPurchase(purchase: KeptPurchase): Promise<Attempt[]> {
  try {
    return attemptsOf(await within(PublicApiClient.get(HOST).getPurchase(nameOf(purchase))));
  } catch (error) {
    if (!isOlder(error)) throw error;
    // It tells of one order at a time, and only that it is paid is sure.
    const { projectId, attempts, orders, at } = purchase;
    const paid = await Promise.all(
      orders.map(async ({ id, method = "page" }) => {
        if (id == null) return [];
        const status = orderStatusFromResponse(await within(PublicApiClient.get(HOST).getOrder({ id, projectId })));
        return status === "paid" || status === "placed" ? [{ id, orderId: id, state: State.PAID, method, isInTheWay: false, at }] : [];
      }),
    );
    const known = paid.flat();
    if (known.length === 0) throw error;
    return [...known, ...attempts.filter(({ id }) => !known.some((one) => one.id === id))];
  }
}

export async function endAttempt(purchase: KeptPurchase, attemptId: string): Promise<Attempt[]> {
  try {
    return attemptsOf(await within(PublicApiClient.get(HOST).endPaymentAttempt({ purchase: nameOf(purchase), attemptId })));
  } catch (error) {
    if (!isOlder(error)) throw error;
    // Nobody can end it there, so the buyer reads that both can be charged.
    return purchase.attempts.map((one) => (one.id === attemptId ? { ...one, isStopAsked: true } : one));
  }
}
