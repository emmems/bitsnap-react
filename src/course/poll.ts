/**
 * Polling of a stored attempt until it is settled (an open answer waiting for
 * a grade). A stub of the contract for the open tasks of a later release: no
 * view uses it yet, the shape is fixed so every client polls the same way.
 *
 * Rules: ask again after the server's `retryAfterSeconds` (at least 1 s, else
 * 2 s, 4 s, 8 s...), stop once `settled`, and give up one minute after
 * `submittedAt` (the learner sees "Czeka na sprawdzenie" and can reload).
 */

export type PollState = {
  settled: boolean;
  /** 0 or unset: the client picks the delay. */
  retryAfterSeconds?: number;
  submittedAt?: Date;
};

export const POLL_LIMIT_MS = 60_000;

/** The wait before the next read, or `undefined` to stop. */
export function nextPollDelay(
  state: PollState,
  attempt: number,
  now: number,
  limitMs: number = POLL_LIMIT_MS,
): number | undefined {
  if (state.settled) return undefined;
  const startedAt = state.submittedAt?.getTime();
  if (startedAt != null && now - startedAt >= limitMs) return undefined;
  const serverDelay = (state.retryAfterSeconds ?? 0) * 1000;
  const delay =
    serverDelay > 0 ? Math.max(1000, serverDelay) : Math.min(8000, 2000 * 2 ** attempt);
  if (startedAt == null) return delay;
  return Math.max(0, Math.min(delay, startedAt + limitMs - now));
}

/**
 * Reads `fetch` until the state is settled or the limit passes; resolves the
 * last state. `signal` stops it early (resolves the last state read).
 */
export async function pollSubmission<T extends PollState>(
  fetch: () => Promise<T>,
  options: {
    signal?: AbortSignal;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
    limitMs?: number;
  } = {},
): Promise<T> {
  const now = options.now ?? Date.now;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let state = await fetch();
  for (let attempt = 0; !options.signal?.aborted; attempt += 1) {
    const delay = nextPollDelay(state, attempt, now(), options.limitMs);
    if (delay == null) break;
    await sleep(delay);
    if (options.signal?.aborted) break;
    state = await fetch();
  }
  return state;
}
