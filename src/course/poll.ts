/**
 * Polling of a stored attempt until it is settled (an open answer being
 * checked; since 1.49.0 used by the open task). DOM-free: every client polls
 * the same way through `bitsnap-react/course-core`.
 *
 * Rules:
 * - Ask again after the server's `retryAfterSeconds` (at least 1 s); without
 *   it back off: 2 s, 4 s, 8 s.
 * - Stop at once on `settled`.
 * - Give up one minute after `submittedAt` (the time the attempt was sent,
 *   not the time the screen opened, so a reload does not start a new
 *   minute): the learner sees "Czeka na sprawdzenie" and the next visit shows
 *   the real state.
 * - A failed read (network, rate limit) is not the end: back off and read
 *   again, within the same minute.
 * - `signal` stops it at once, also in the middle of a wait: nothing is read
 *   and nothing is reported after it aborts (an unmounted view, an app sent
 *   to the background).
 */

export type PollState = {
  settled: boolean;
  /** 0 or unset: the client picks the delay. */
  retryAfterSeconds?: number;
  submittedAt?: Date;
};

export const POLL_LIMIT_MS = 60_000;
/** The longest back-off between two reads. */
const MAX_BACKOFF_MS = 8000;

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
    serverDelay > 0
      ? Math.max(1000, serverDelay)
      : Math.min(MAX_BACKOFF_MS, 2000 * 2 ** attempt);
  if (startedAt == null) return delay;
  return Math.max(0, Math.min(delay, startedAt + limitMs - now));
}

/** Why polling ended. */
export type PollStop = "settled" | "timeout" | "aborted";

export type PollOptions<T> = {
  signal?: AbortSignal;
  now?: () => number;
  /** Resolves after `ms`; it should resolve early when `signal` aborts. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  limitMs?: number;
  /** Every state read after the first, as it arrives (not after an abort). */
  onState?: (state: T) => void;
};

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}

/**
 * Reads `fetch` until the state is settled, the minute passes or `signal`
 * aborts, starting from `initial` (the state already known, e.g. what
 * `submitTest` returned). Never rejects: a failed read is retried with back-off.
 */
export async function watchSubmission<T extends PollState>(
  initial: T,
  fetch: () => Promise<T>,
  options: PollOptions<T> = {},
): Promise<{ state: T; stop: PollStop }> {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? abortableSleep;
  const { signal } = options;
  let state = initial;
  let failures = 0;
  for (let attempt = 0; ; attempt += 1) {
    if (signal?.aborted) return { state, stop: "aborted" };
    if (state.settled) return { state, stop: "settled" };
    // After a failed read the server's pace is unknown: back off instead.
    const delay = nextPollDelay(
      failures > 0 ? { ...state, retryAfterSeconds: 0 } : state,
      failures > 0 ? failures : attempt,
      now(),
      options.limitMs,
    );
    if (delay == null) return { state, stop: "timeout" };
    await sleep(delay, signal);
    if (signal?.aborted) return { state, stop: "aborted" };
    try {
      const read = await fetch();
      if (signal?.aborted) return { state, stop: "aborted" };
      // Keep the send time of the first state when a read lacks it.
      state = read.submittedAt == null && state.submittedAt != null
        ? { ...read, submittedAt: state.submittedAt }
        : read;
      failures = 0;
      options.onState?.(state);
    } catch {
      failures += 1;
      // Without a send time nothing ends the wait: give up after a few failures.
      if (state.submittedAt == null && failures >= 4) return { state, stop: "timeout" };
    }
  }
}

/**
 * Reads `fetch` until the state is settled or the limit passes; resolves the
 * last state. `signal` stops it early (resolves the last state read). The
 * first read may reject; later failed reads are retried.
 */
export async function pollSubmission<T extends PollState>(
  fetch: () => Promise<T>,
  options: Omit<PollOptions<T>, "onState"> = {},
): Promise<T> {
  const first = await fetch();
  return (await watchSubmission(first, fetch, options)).state;
}
