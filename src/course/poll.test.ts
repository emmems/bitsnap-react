import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { nextPollDelay, pollSubmission, watchSubmission } from "./poll.ts";

describe("submission polling", { timeout: 10_000 }, () => {
  it("stops on a settled state and a minute after the submission", () => {
    const submittedAt = new Date(0);
    assert.equal(nextPollDelay({ settled: true }, 0, 0), undefined);
    assert.equal(nextPollDelay({ settled: false, submittedAt }, 0, 60_000), undefined);
    assert.equal(nextPollDelay({ settled: false, submittedAt }, 0, 59_500), 500);
  });

  it("takes the server's delay, else backs off up to 8 s", () => {
    assert.equal(nextPollDelay({ settled: false, retryAfterSeconds: 3 }, 0, 0), 3000);
    assert.equal(nextPollDelay({ settled: false }, 0, 0), 2000);
    assert.equal(nextPollDelay({ settled: false }, 1, 0), 4000);
    assert.equal(nextPollDelay({ settled: false }, 5, 0), 8000);
  });

  it("reads until settled", async () => {
    const states = [{ settled: false }, { settled: false }, { settled: true }];
    let reads = 0;
    const sleeps: number[] = [];
    const last = await pollSubmission(async () => states[reads++]!, {
      sleep: async (ms) => void sleeps.push(ms),
      now: () => 0,
    });
    assert.equal(last.settled, true);
    assert.equal(reads, 3);
    assert.deepEqual(sleeps, [2000, 4000]);
  });

  it("aborts in the middle of a wait: no read after it", async () => {
    const controller = new AbortController();
    let reads = 0;
    const started = Date.now();
    const watching = watchSubmission(
      { settled: false, retryAfterSeconds: 30 },
      async () => {
        reads += 1;
        return { settled: true };
      },
      { signal: controller.signal },
    );
    setTimeout(() => controller.abort(), 10);
    const outcome = await watching;
    assert.equal(outcome.stop, "aborted");
    assert.equal(reads, 0);
    assert.ok(Date.now() - started < 5000, "the 30 s wait was cut short");
  });

  it("gives up after repeated failures when there is no send time", async () => {
    const outcome = await watchSubmission(
      { settled: false },
      async () => {
        throw new Error("offline");
      },
      { sleep: async () => {}, now: () => 0 },
    );
    assert.equal(outcome.stop, "timeout");
  });
});
