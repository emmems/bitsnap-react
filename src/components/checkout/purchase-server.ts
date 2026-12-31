import { Code, ConnectError } from "@connectrpc/connect";
import { type Purchase as Answer, Purchase_News as News } from "src/gen/proto/public/v1/public_api_pb";
import { PublicApiClient } from "src/public.api.client";
import { HOST } from "./constants";
import { orderStatusFromResponse } from "./pending-order";
import { type KeptPurchase, paidAnswer, type PurchaseAnswer, type ServerNews, State } from "./purchase";
import { within } from "./within";

/** What the server knows about a purchase (`GetPurchase`, `EndPaymentAttempt`). Rejects when there is no answer. */

const nameOf = ({ id, projectId }: KeptPurchase) => ({
  projectId,
  purchase: id.startsWith("pu_") ? { case: "purchaseId" as const, value: id } : { case: "orderId" as const, value: id },
});

/** `PAID_TWICE` is `paidTwice`. What a newer server says in a word that is not known here is not known here. */
const wordOf = (news: News) => (News[news]?.toLowerCase().replace(/_./g, ([, letter]) => letter!.toUpperCase()) ?? "unchecked") as ServerNews;

export const answerOf = ({ attempts, news, aboutAttemptIds: about, acceptAttemptIds: accept, isHeld, checkAttemptIds: check, endAttemptIds: end, settled, revision }: Answer): PurchaseAnswer => ({
  news: news.map(wordOf),
  about,
  accept,
  isHeld,
  check,
  end,
  attempts: attempts.map(({ id, orderId, state, method, finishUrl: url, beganAt, shortName }) => ({
    id,
    orderId,
    state,
    method,
    ...(url ? { url } : {}),
    ...(shortName ? { shortName } : {}),
    at: Number(beganAt) * 1000,
  })),
  revision: Number(revision),
  settled: settled.map(({ orderId, lines, couponCode: code, handOverId }) => ({
    orderId,
    lines: lines.map(({ id, quantity }) => ({ id, quantity })),
    ...(code ? { code } : {}),
    ...(handOverId ? { handOverId } : {}),
  })),
});

/** A Bitsnap from before the purchases. */
const isOlder = (error: unknown) => error instanceof ConnectError && error.code === Code.Unimplemented;

export async function readPurchase(purchase: KeptPurchase, aboutAttemptId: string | undefined): Promise<PurchaseAnswer> {
  try {
    return answerOf(await within(PublicApiClient.get(HOST).getPurchase({ ...nameOf(purchase), aboutAttemptId })));
  } catch (error) {
    if (!isOlder(error)) throw error;
    // It tells of one order at a time, and only that it is paid is sure.
    const { projectId, orders } = purchase;
    const paid = await Promise.all(
      orders.map(async (order) => {
        const status = orderStatusFromResponse(await within(PublicApiClient.get(HOST).getOrder({ id: order.orderId, projectId })));
        return status === "paid" || status === "placed" ? [order] : [];
      }),
    );
    if (paid.flat().length === 0) throw error;
    return paidAnswer(paid.flat());
  }
}

async function end(purchase: KeptPurchase, attemptId: string, onlyUnused: boolean): Promise<PurchaseAnswer> {
  try {
    return answerOf(await within(PublicApiClient.get(HOST).endPaymentAttempt({ purchase: nameOf(purchase), attemptId, onlyUnused })));
  } catch (error) {
    if (!isOlder(error)) throw error;
    // Nobody can end it there, so the buyer reads that both can be charged.
    const one = purchase.sent.find(({ id }) => id === attemptId) ?? { id: attemptId, method: "page", at: Date.now() };
    return {
      news: ["warned"],
      about: [attemptId],
      accept: [attemptId],
      isHeld: false,
      check: [attemptId],
      end: [],
      attempts: [{ ...one, orderId: attemptId, state: State.UNKNOWN }],
      settled: [],
    };
  }
}
export const endAttempt = (purchase: KeptPurchase, attemptID: string) => end(purchase, attemptID, false);
export const closeAttempt = (purchase: KeptPurchase, attemptID: string) => end(purchase, attemptID, true);
