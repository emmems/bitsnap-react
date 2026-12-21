import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { attemptGate, createTestAttempt, type CaptchaRequest } from "./attempt.ts";
import { CourseError } from "./types.ts";

const ENFORCED = { required: true, enforced: true, captchaContext: "lms_abc" };
const SOFT = { required: true, enforced: false, captchaContext: "lms_abc" };

function harness(options: {
  gate?: typeof ENFORCED;
  /** What each start answers, in order; the last one repeats. */
  starts?: Array<{ attemptToken: string; expiresAt?: Date } | CourseError>;
  /** What each challenge resolves to; the last one repeats. */
  tokens?: Array<string | CourseError>;
  now?: () => number;
}) {
  const requests: CaptchaRequest[] = [];
  const startCalls: Array<{ testId: string; turnstile: string; key: string }> = [];
  const starts = options.starts ?? [{ attemptToken: "bat_1", expiresAt: new Date(2 * 3600_000) }];
  const tokens = options.tokens ?? ["ts-1", "ts-2", "ts-3"];
  const attempt = createTestAttempt({
    testId: "t1",
    gate: options.gate ?? ENFORCED,
    now: options.now ?? (() => 0),
    solve: async (request) => {
      requests.push(request);
      const next = tokens[Math.min(requests.length - 1, tokens.length - 1)]!;
      if (next instanceof CourseError) throw next;
      return next;
    },
    dataSource: {
      startTestAttempt: async (testId, turnstile, key) => {
        startCalls.push({ testId, turnstile, key });
        const next = starts[Math.min(startCalls.length - 1, starts.length - 1)]!;
        if (next instanceof CourseError) throw next;
        return next;
      },
    },
  });
  return { attempt, requests, startCalls };
}

describe("test attempt token", { timeout: 30_000 }, () => {
  it("reads the gate from the test, then from the lesson check", () => {
    assert.deepEqual(attemptGate(undefined), { required: false, enforced: false, captchaContext: "" });
    assert.deepEqual(
      attemptGate({ attemptTokenRequired: true, captchaEnforced: true, captchaContext: "lms_x" }),
      { required: true, enforced: true, captchaContext: "lms_x" },
    );
    assert.deepEqual(
      attemptGate(undefined, { attemptTokenRequired: true, captchaEnforced: false, captchaContext: "lms_y" }),
      { required: true, enforced: false, captchaContext: "lms_y" },
    );
    // Not required: never enforced.
    assert.equal(attemptGate({ attemptTokenRequired: false, captchaEnforced: true }).enforced, false);
  });

  it("runs one challenge per attempt and sends its token on every call", async () => {
    const h = harness({});
    const sent: Array<string | undefined> = [];
    await Promise.all([
      h.attempt.run(async (token) => void sent.push(token)),
      h.attempt.run(async (token) => void sent.push(token)),
    ]);
    await h.attempt.run(async (token) => void sent.push(token));
    assert.deepEqual(sent, ["bat_1", "bat_1", "bat_1"]);
    assert.equal(h.requests.length, 1, "concurrent calls share one challenge");
    assert.equal(h.requests[0]!.captchaContext, "lms_abc");
    assert.match(h.requests[0]!.attempt, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.deepEqual(h.startCalls, [{ testId: "t1", turnstile: "ts-1", key: h.requests[0]!.attempt }]);
  });

  it("starts the challenge on prepare, once", async () => {
    const h = harness({});
    h.attempt.prepare();
    h.attempt.prepare();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(h.requests.length, 1);
    const sent: Array<string | undefined> = [];
    await h.attempt.run(async (token) => void sent.push(token));
    assert.deepEqual(sent, ["bat_1"]);
    assert.equal(h.requests.length, 1, "the prepared token is used");
  });

  it("sends none when the server needs none, or there is no way to solve", async () => {
    const off = createTestAttempt({
      testId: "t1",
      gate: { required: false, enforced: false, captchaContext: "" },
      solve: async () => assert.fail("no challenge when not required"),
      dataSource: { startTestAttempt: async () => assert.fail("no start") },
    });
    assert.equal(off.required, false);
    assert.equal(await off.run(async (token) => token), undefined);
    // An older data source without startTestAttempt, not enforced (a legacy preview).
    const legacy = createTestAttempt({ testId: "t1", gate: SOFT, solve: async () => assert.fail("no challenge"), dataSource: {} });
    assert.equal(await legacy.run(async (token) => token), undefined);
    // An empty attempt token from the server: send none.
    const h = harness({ starts: [{ attemptToken: "" }] });
    assert.equal(await h.attempt.run(async (token) => token), undefined);
    assert.equal(await h.attempt.run(async (token) => token), undefined);
    assert.equal(h.requests.length, 1);
  });

  it("renews the token with a new challenge shortly before it expires", async () => {
    let now = 0;
    const h = harness({
      now: () => now,
      starts: [
        { attemptToken: "bat_1", expiresAt: new Date(10 * 60_000) },
        { attemptToken: "bat_2", expiresAt: new Date(130 * 60_000) },
      ],
    });
    assert.equal(await h.attempt.run(async (token) => token), "bat_1");
    now = 8 * 60_000;
    assert.equal(await h.attempt.run(async (token) => token), "bat_1", "still fresh");
    now = 9.5 * 60_000;
    assert.equal(await h.attempt.run(async (token) => token), "bat_2", "renewed a minute before");
    assert.equal(h.requests.length, 2);
  });

  it("a submit's rate_limited gets a fresh token once (per-token budget spent)", async () => {
    const h = harness({
      starts: [
        { attemptToken: "bat_1", expiresAt: new Date(2 * 3600_000) },
        { attemptToken: "bat_2", expiresAt: new Date(2 * 3600_000) },
      ],
    });
    const sent: Array<string | undefined> = [];
    const result = await h.attempt.run(async (token) => {
      sent.push(token);
      if (token === "bat_1") throw new CourseError("rate_limited", "3 submits");
      return "stored";
    }, { renewOnRateLimit: true });
    assert.equal(result, "stored");
    assert.deepEqual(sent, ["bat_1", "bat_2"]);
    assert.equal(h.requests.length, 2, "a new challenge for the new token");
  });

  it("rate_limited: only once, and never without the option", async () => {
    const h = harness({
      starts: [
        { attemptToken: "bat_1", expiresAt: new Date(2 * 3600_000) },
        { attemptToken: "bat_2", expiresAt: new Date(2 * 3600_000) },
      ],
    });
    const sent: Array<string | undefined> = [];
    const limited = async (token: string | undefined) => {
      sent.push(token);
      throw new CourseError("rate_limited", "busy");
    };
    await assert.rejects(h.attempt.run(limited), (e: unknown) => e instanceof CourseError && e.code === "rate_limited");
    assert.deepEqual(sent, ["bat_1"], "a feedback call is not renewed");
    await assert.rejects(
      h.attempt.run(limited, { renewOnRateLimit: true }),
      (e: unknown) => e instanceof CourseError && e.code === "rate_limited",
    );
    assert.deepEqual(sent, ["bat_1", "bat_1", "bat_2"], "one renewal, then the error");
  });

  it("rate_limited on a call sent without a token is not renewed", async () => {
    const h = harness({ gate: SOFT, tokens: [new CourseError("captcha_invalid", "no")] });
    const sent: Array<string | undefined> = [];
    await assert.rejects(
      h.attempt.run(async (token) => {
        sent.push(token);
        throw new CourseError("rate_limited", "ip");
      }, { renewOnRateLimit: true }),
    );
    assert.deepEqual(sent, [undefined]);
    assert.equal(h.requests.length, 1);
  });

  it("runs the challenge again and retries once after captcha_required", async () => {
    const h = harness({
      starts: [{ attemptToken: "bat_1" }, { attemptToken: "bat_2" }],
    });
    const sent: Array<string | undefined> = [];
    const result = await h.attempt.run(async (token) => {
      sent.push(token);
      if (token === "bat_1") throw new CourseError("captcha_required");
      return "graded";
    });
    assert.equal(result, "graded");
    assert.deepEqual(sent, ["bat_1", "bat_2"]);
    assert.equal(h.requests.length, 2);

    // A second refusal is the call's failure: only one retry.
    const again = harness({ starts: [{ attemptToken: "bat_1" }, { attemptToken: "bat_2" }] });
    let calls = 0;
    await assert.rejects(
      again.attempt.run(async () => {
        calls += 1;
        throw new CourseError("captcha_required");
      }),
      (error: unknown) => error instanceof CourseError && error.code === "captcha_required",
    );
    assert.equal(calls, 2);
  });

  it("challenges again when StartTestAttempt says captcha_required", async () => {
    const h = harness({ starts: [new CourseError("captcha_required"), { attemptToken: "bat_2" }] });
    assert.equal(await h.attempt.run(async (token) => token), "bat_2");
    assert.equal(h.requests.length, 2);
  });

  it("enforced: a failed challenge fails the call, and the next call challenges again", async () => {
    const h = harness({ tokens: [new CourseError("captcha_invalid"), "ts-2"] });
    let sent = 0;
    await assert.rejects(
      h.attempt.run(async () => {
        sent += 1;
      }),
      (error: unknown) => error instanceof CourseError && error.code === "captcha_invalid",
    );
    assert.equal(sent, 0, "nothing is sent without a token");
    assert.equal(await h.attempt.run(async (token) => token), "bat_1");
    assert.equal(h.requests.length, 2);
  });

  it("enforced: an outage at the start keeps the solved token for the retry", async () => {
    const h = harness({ starts: [new CourseError("unavailable"), { attemptToken: "bat_1" }] });
    await assert.rejects(h.attempt.run(async (token) => token));
    assert.equal(await h.attempt.run(async (token) => token), "bat_1");
    assert.equal(h.requests.length, 1, "no second challenge");
    assert.equal(h.startCalls[0]!.key, h.startCalls[1]!.key, "same idempotency key");
    assert.equal(h.startCalls[1]!.turnstile, "ts-1");
  });

  it("soft: a failed challenge or start goes on without a token", async () => {
    const failedChallenge = harness({ gate: SOFT, tokens: [new CourseError("captcha_invalid")] });
    assert.equal(await failedChallenge.attempt.run(async (token) => token), undefined);
    assert.equal(await failedChallenge.attempt.run(async (token) => token), undefined);
    assert.equal(failedChallenge.requests.length, 1, "one try per attempt");

    const failedStart = harness({ gate: SOFT, starts: [new CourseError("unavailable")] });
    assert.equal(await failedStart.attempt.run(async (token) => token), undefined);

    // The server switched to enforce meanwhile: one challenge, one retry.
    const switched = harness({ gate: SOFT, tokens: [new CourseError("captcha_invalid"), "ts-2"] });
    const sent: Array<string | undefined> = [];
    await switched.attempt.run(async (token) => {
      sent.push(token);
      if (token == null) throw new CourseError("captcha_required");
    });
    assert.deepEqual(sent, [undefined, "bat_1"]);
  });

  it("aborts the challenge on dispose and sends nothing", async () => {
    let signal: AbortSignal | undefined;
    const sent: Array<string | undefined> = [];
    const attempt = createTestAttempt({
      testId: "t1",
      gate: ENFORCED,
      solve: (request) =>
        new Promise((_, reject) => {
          signal = request.signal;
          request.signal.addEventListener("abort", () => reject(new CourseError("captcha_invalid")));
        }),
      dataSource: { startTestAttempt: async () => ({ attemptToken: "bat" }) },
    });
    const running = attempt.run(async (token) => {
      sent.push(token);
      return token;
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    attempt.dispose();
    assert.equal(signal?.aborted, true);
    await assert.rejects(running, (error: unknown) => {
      assert.ok(error instanceof CourseError);
      assert.equal(error.code, "captcha_invalid");
      assert.match(error.message, /disposed/);
      return true;
    });
    assert.deepEqual(sent, [], "no call went out");
    // A later call is refused the same way, soft mode or not needed included.
    await assert.rejects(attempt.run(async (token) => token), /disposed/);
    const plain = createTestAttempt({
      testId: "t1",
      gate: { required: false, enforced: false, captchaContext: "" },
      dataSource: {},
    });
    assert.equal(await plain.run(async () => "ok"), "ok");
    plain.dispose();
    await assert.rejects(plain.run(async () => "ok"), /disposed/);
  });

  it("dispose while a call is in flight: no retry after captcha_required", async () => {
    const h = harness({});
    const sent: Array<string | undefined> = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const running = h.attempt.run(async (token) => {
      sent.push(token);
      await gate;
      throw new CourseError("captcha_required");
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    h.attempt.dispose();
    release();
    await assert.rejects(running, /disposed/);
    assert.deepEqual(sent, ["bat_1"], "the retry was never sent");
    assert.equal(h.requests.length, 1, "no second challenge");
  });

  it("enforced without a solver fails fast and sends nothing", async () => {
    const sent: unknown[] = [];
    const attempt = createTestAttempt({
      testId: "t1",
      gate: ENFORCED,
      dataSource: { startTestAttempt: async () => ({ attemptToken: "bat" }) },
    });
    await assert.rejects(
      attempt.run(async (token) => sent.push(token)),
      (error: unknown) => error instanceof CourseError && error.code === "captcha_invalid",
    );
    assert.deepEqual(sent, []);
    // Soft mode still sends without a token.
    const soft = createTestAttempt({ testId: "t1", gate: SOFT, dataSource: { startTestAttempt: async () => ({ attemptToken: "bat" }) } });
    assert.equal(await soft.run(async (token) => token ?? "none"), "none");
    // Enforced on a data source without startTestAttempt (Expo, a custom one): refused too.
    const legacy = createTestAttempt({ testId: "t1", gate: ENFORCED, dataSource: {}, solve: async () => "ts" });
    await assert.rejects(
      legacy.run(async (token) => sent.push(token)),
      (error: unknown) => error instanceof CourseError && error.code === "captcha_invalid",
    );
    assert.deepEqual(sent, []);
  });

  it("enforced without startTestAttempt rejects with zero calls", async () => {
    let solved = 0;
    let calls = 0;
    const attempt = createTestAttempt({
      testId: "t1",
      gate: ENFORCED,
      dataSource: {},
      solve: async () => {
        solved += 1;
        return "ts";
      },
    });
    attempt.prepare();
    for (const _ of [1, 2]) {
      await assert.rejects(
        attempt.run(async () => {
          calls += 1;
        }),
        (error: unknown) => error instanceof CourseError && error.code === "captcha_invalid",
      );
    }
    assert.equal(solved, 0, "no challenge");
    assert.equal(calls, 0, "no answer call");
  });

  it("a prepared challenge is needed only once a call waits for it, and stays one challenge", async () => {
    let finish!: (token: string) => void;
    const requests: CaptchaRequest[] = [];
    const starts: string[] = [];
    const attempt = createTestAttempt({
      testId: "t1",
      gate: ENFORCED,
      solve: (request) => {
        requests.push(request);
        return new Promise<string>((resolve) => (finish = resolve));
      },
      dataSource: {
        startTestAttempt: async (_id, turnstile) => {
          starts.push(turnstile);
          return { attemptToken: "bat_1" };
        },
      },
    });
    attempt.prepare();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(requests.length, 1);
    let needed = false;
    void requests[0]!.needed.then(() => (needed = true));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(needed, false, "a prepare alone does not need the sheet");
    const sent: Array<string | undefined> = [];
    const run = attempt.run(async (token) => void sent.push(token));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(needed, true, "the waiting call needs it");
    finish("ts-1");
    await run;
    assert.equal(requests.length, 1, "one challenge for focus and answer");
    assert.deepEqual(starts, ["ts-1"]);
    assert.deepEqual(sent, ["bat_1"]);
  });

  it("dispose while the challenge is open: no start goes out after it is solved", async () => {
    let finish!: (token: string) => void;
    let starts = 0;
    const attempt = createTestAttempt({
      testId: "t1",
      gate: ENFORCED,
      // A solver that ignores the abort signal and answers anyway.
      solve: () => new Promise<string>((resolve) => (finish = resolve)),
      dataSource: {
        startTestAttempt: async () => {
          starts += 1;
          return { attemptToken: "bat" };
        },
      },
    });
    const run = attempt.run(async () => assert.fail("no answer after dispose"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    attempt.dispose();
    finish("ts-late");
    await assert.rejects(run, (error: unknown) => error instanceof CourseError && error.code === "captcha_invalid");
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(starts, 0, "no StartTestAttempt after dispose");
  });

  it("uses a UUID as the challenge id and idempotency key", async () => {
    const h = harness({});
    await h.attempt.run(async (token) => token);
    const id = h.requests[0]!.attempt;
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(h.startCalls[0]!.key, id);
    // Without randomUUID the fallback is UUID-shaped too (at most 36 characters).
    const original = Object.getOwnPropertyDescriptor(globalThis, "crypto");
    Object.defineProperty(globalThis, "crypto", {
      configurable: true,
      value: { getRandomValues: (bytes: Uint8Array) => bytes.fill(171) },
    });
    try {
      const fallback = harness({});
      await fallback.attempt.run(async (token) => token);
      const key = fallback.requests[0]!.attempt;
      assert.ok(key.length <= 36);
      assert.match(key, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    } finally {
      if (original) Object.defineProperty(globalThis, "crypto", original);
      else delete (globalThis as { crypto?: unknown }).crypto;
    }
  });

  it("either the test or the lesson check can ask for a token", () => {
    // The RPC sends the test's booleans as false, never unset.
    assert.deepEqual(
      attemptGate(
        { attemptTokenRequired: false, captchaEnforced: false, captchaContext: "" },
        { attemptTokenRequired: true, captchaEnforced: true, captchaContext: "lms_c" },
      ),
      { required: true, enforced: true, captchaContext: "lms_c" },
    );
  });
});
