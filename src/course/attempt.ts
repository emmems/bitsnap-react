/**
 * The Turnstile gate of a test attempt (since 1.48.0). DOM-free: the web
 * player and any other client (the Expo app) share it through
 * `bitsnap-react/course-core`.
 *
 * When the server asks for it (`attemptTokenRequired` on the test or the
 * lesson check), the first answer of an attempt waits for one `lms_test_start`
 * challenge, solved by a `CaptchaSolver`, and `startTestAttempt` exchanges the
 * Turnstile token for an attempt token. Every `getAnswerFeedback` and
 * `submitTest` of the attempt then carries that token. The rules:
 * - One challenge per attempt; concurrent calls share it.
 * - The token is renewed with a new challenge shortly before it expires.
 * - `captcha_required` (no, expired or foreign token) runs the challenge
 *   again and retries the call once.
 * - `rate_limited` on a call run with `renewOnRateLimit` (a `submitTest`:
 *   the server takes at most 3 per token) does the same once: a new
 *   challenge, a new token, one retry. Only when the call carried a token;
 *   a refused retry is the call's error.
 * - Not enforced (`captchaEnforced` false, the server's soft mode): when the
 *   challenge or the start fails, the attempt goes on without a token.
 * - Enforced: the failure is the call's failure; the next call runs a new
 *   challenge. Nothing here touches the answers: the caller keeps them.
 * - No token needed, or not enforced and no way to get one (a data source
 *   without `startTestAttempt`, such as an older preview, or no solver):
 *   calls go out without a token, as before.
 * - Enforced but no `startTestAttempt` or no solver: no token can be had, so
 *   a call fails with `captcha_invalid` and nothing is sent. Whatever the data
 *   source, an enforced call never goes out without a token.
 * - A challenge started ahead (`prepare`) may finish silently; its `needed`
 *   resolves only once a call waits for it, so a client opens an interactive
 *   step (a sheet) only when the learner has chosen to answer.
 * - After `dispose()` every call rejects with `captcha_invalid` ("disposed")
 *   and sends nothing: the caller is gone.
 */
import { CourseError, type CourseDataSource, type LessonCheck, type Test } from "./types";

/** What one `lms_test_start` challenge is bound to. */
export type CaptchaRequest = {
  testId: string;
  /** The Turnstile cData (`formContext` of `/challenge`): `captchaContext` of the test. */
  captchaContext: string;
  /** A new id per challenge, `[A-Za-z0-9_-]{1,64}` (`attempt` of `/challenge`). */
  attempt: string;
  /** Aborted when the attempt is no longer needed (the view closed). */
  signal: AbortSignal;
  /**
   * Resolves once a call of the attempt waits for this challenge. A challenge
   * started by `prepare` (on focus) has not resolved it yet: Turnstile may
   * decide silently, but an interactive step (a sheet or a modal) should wait
   * for it, so nobody gets a dialog before choosing to answer. A solver that
   * shows nothing can ignore it.
   */
  needed: Promise<void>;
};

/**
 * Solves one challenge and resolves to its Turnstile token. Rejects when it
 * fails (a `CourseError("captcha_invalid")` reads best) or when `signal`
 * aborts. The web player frames `/challenge` (interaction-only); a React
 * Native client shows the same page in a WebView.
 */
export type CaptchaSolver = (request: CaptchaRequest) => Promise<string>;

/** Whether a test needs an attempt token, as the server tells it. */
export type AttemptGate = {
  required: boolean;
  /** Only then does a failed start block the answer. */
  enforced: boolean;
  captchaContext: string;
};

/**
 * The gate of a test. Either the test or the lesson check asking for a token
 * is enough (`||`: the RPC always sends the test's booleans, `false` included,
 * so "unset" cannot mean "ask the check").
 */
export function attemptGate(
  test: Pick<Test, "attemptTokenRequired" | "captchaEnforced" | "captchaContext"> | undefined,
  check?: Pick<LessonCheck, "attemptTokenRequired" | "captchaEnforced" | "captchaContext">,
): AttemptGate {
  const required = Boolean(test?.attemptTokenRequired || check?.attemptTokenRequired);
  return {
    required,
    enforced: required && Boolean(test?.captchaEnforced || check?.captchaEnforced),
    captchaContext: test?.captchaContext || check?.captchaContext || "",
  };
}

/** A new token is fetched this long before the current one expires. */
export const ATTEMPT_TOKEN_MARGIN_MS = 60_000;
/** A solved Turnstile token is reused for a failed start this long (it lives about 5 minutes). */
const TURNSTILE_REUSE_MS = 4 * 60_000;

export interface TestAttempt {
  /** Whether calls of this attempt need a token. */
  readonly required: boolean;
  /**
   * Starts the challenge now, so it is done by the first answer. A failure
   * here is not reported: the next `run` tries again.
   */
  prepare(): void;
  /**
   * Runs one call of the attempt with its token (`undefined`: send none).
   * Rejects with the call's error, or with the challenge's in enforced mode.
   */
  run<T>(call: (attemptToken: string | undefined) => Promise<T>, options?: RunOptions): Promise<T>;
  /** Aborts a challenge in flight; later calls reject with `captcha_invalid` and send nothing. */
  dispose(): void;
}

export type RunOptions = {
  /**
   * `rate_limited` from the call means the token's budget is spent (a
   * `submitTest`): get a new token once and retry.
   */
  renewOnRateLimit?: boolean;
};

/** A new id per challenge and start: a UUID (36 characters, within `{1,36}` and `{1,64}`). */
function randomId(): string {
  const crypto = (
    globalThis as {
      crypto?: { randomUUID?: () => string; getRandomValues?: (a: Uint8Array) => Uint8Array };
    }
  ).crypto;
  if (crypto?.randomUUID) return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (crypto?.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function codeOf(error: unknown): string | undefined {
  return error instanceof CourseError ? error.code : undefined;
}

/** The token state of one attempt. */
export function createTestAttempt(options: {
  dataSource: Pick<CourseDataSource, "startTestAttempt">;
  testId: string;
  gate: AttemptGate;
  /**
   * No solver: no challenge can run. Enforced, every call then fails with
   * `captcha_invalid`; otherwise the attempt goes without a token.
   */
  solve?: CaptchaSolver;
  now?: () => number;
}): TestAttempt {
  const { dataSource, testId, gate, solve, now = Date.now } = options;
  const required =
    gate.required && dataSource.startTestAttempt != null && solve != null;
  const controller = new AbortController();
  // Enforced and nothing can solve the challenge: sending without a token would only be refused.
  const unsolvable = gate.enforced && (dataSource.startTestAttempt == null || solve == null);
  const gone = () => new CourseError("captcha_invalid", "disposed");
  // `null`: go on without a token (not needed, or the soft fallback).
  let token: { value: string; expiresAt?: number } | null | undefined = required ? undefined : null;
  let pending: Promise<string | undefined> | undefined;
  // A solved Turnstile token whose start failed on the way (network, outage):
  // the same token and idempotency key go out again instead of a new challenge.
  let solved: { token: string; key: string; at: number } | undefined;
  let prepared = false;
  // The challenge cycle in flight: resolved once a `run` waits for it.
  let demand: { promise: Promise<void>; resolve: () => void } | undefined;

  const fresh = () =>
    token === null ||
    (token != null &&
      (token.expiresAt == null || token.expiresAt - ATTEMPT_TOKEN_MARGIN_MS > now()));

  async function start(needed: Promise<void>): Promise<string | undefined> {
    let challengeAgain = true;
    for (;;) {
      if (solved == null || now() - solved.at > TURNSTILE_REUSE_MS) {
        const attempt = randomId();
        const turnstile = await solve!({
          testId,
          captchaContext: gate.captchaContext,
          attempt,
          signal: controller.signal,
          needed,
        });
        // Disposed while the challenge was open: no start goes out after that.
        if (controller.signal.aborted) throw gone();
        if (turnstile === "") throw new CourseError("captcha_invalid", "empty Turnstile token");
        solved = { token: turnstile, key: attempt, at: now() };
      }
      const { token: turnstile, key } = solved;
      try {
        const started = await dataSource.startTestAttempt!(testId, turnstile, key);
        solved = undefined;
        // An empty token: the server needs none for this test.
        return (token = started.attemptToken === ""
          ? null
          : { value: started.attemptToken, expiresAt: started.expiresAt?.getTime() })?.value;
      } catch (error) {
        const code = codeOf(error);
        // A refused Turnstile token is spent. An outage, a network blip or a start
        // budget (checked before Cloudflare) leaves it unused: the retry sends it again.
        if (code != null && code !== "unavailable" && code !== "unknown" && code !== "rate_limited") {
          solved = undefined;
        }
        if (code === "captcha_required" && challengeAgain) {
          challengeAgain = false;
          solved = undefined;
          continue;
        }
        throw error;
      }
    }
  }

  /** `wanted`: a call waits for the token (not a `prepare`). */
  function acquire(wanted: boolean): Promise<string | undefined> {
    if (fresh()) return Promise.resolve(token?.value);
    if (controller.signal.aborted) return Promise.resolve(undefined);
    token = undefined;
    if (pending == null) {
      let resolve!: () => void;
      const promise = new Promise<void>((done) => (resolve = done));
      const cycle = (demand = { promise, resolve });
      pending = start(promise)
        .catch((error: unknown) => {
          if (controller.signal.aborted) return undefined;
          // Soft mode: the server takes answers without a token.
          if (!gate.enforced) {
            token = null;
            return undefined;
          }
          throw error;
        })
        .finally(() => {
          pending = undefined;
          if (demand === cycle) demand = undefined;
        });
    }
    if (wanted) demand?.resolve();
    return pending;
  }

  return {
    required,
    prepare() {
      if (!required || prepared) return;
      prepared = true;
      acquire(false).catch(() => undefined);
    },
    async run(call, options) {
      if (controller.signal.aborted) throw gone();
      if (unsolvable) throw new CourseError("captcha_invalid", "no way to get an attempt token");
      const first = await acquire(true);
      // Disposed while the challenge was in flight: the caller is gone, send nothing.
      if (controller.signal.aborted) throw gone();
      try {
        return await call(first);
      } catch (error) {
        const code = codeOf(error);
        // A spent per-token budget: a new token has a new one (only a call that carried a token).
        const spent = code === "rate_limited" && options?.renewOnRateLimit === true && first != null;
        if (!required || (code !== "captcha_required" && !spent)) throw error;
        if (controller.signal.aborted) throw gone();
        // The token was not taken (expired, rotated, foreign): one new challenge, one retry.
        // A soft fallback the server now refuses gets a challenge too.
        if (token === null || token?.value === first) token = undefined;
        const next = await acquire(true);
        if (controller.signal.aborted) throw gone();
        return call(next);
      }
    },
    dispose() {
      controller.abort();
      token = null;
    },
  };
}
