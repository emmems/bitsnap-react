import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { answerStoreKey, createMemoryAnswerStore, safeAnswerStore } from "./answer-store.ts";
import { readOpenDraft, saveOpenDraft } from "./open-drafts.ts";
import { answerSet, splitCheckQuestions } from "./inline.ts";
import { isAnswered, isKnownQuestion } from "./logic.ts";
import {
  canReviseOpen,
  clampOpenText,
  closedAnswers,
  combineOpenStatuses,
  counterAnnouncement,
  latestPercentFinal,
  createOpenTaskSession,
  criteriaMet,
  openCardAction,
  openMaxChars,
  openResultOf,
  openStatusOfAttempt,
  openTaskScreen,
} from "./open-answer.ts";
import { mapOpenStatus, mapQuestionResult, mapTest } from "./datasource.ts";
import { createTestAttempt } from "./attempt.ts";
import { CourseError } from "./types.ts";
import { OPEN_TASK_TEXT_TABLES, getOpenTaskTexts } from "./open-texts.ts";
import type {
  OpenAnswerResult,
  OpenAnswerStatus,
  TestAnswers,
  TestQuestion,
  TestResult,
  TestSubmissionState,
} from "./types.ts";

const open: TestQuestion = {
  id: "o1",
  prompt: "Napisz klientowi, co sprawdzić.",
  points: 3,
  config: {
    type: "open",
    criteria: [{ text: "Odśwież" }, { text: "Zakres" }, { text: "Suma" }],
    maxChars: 600,
  },
};
const mcq: TestQuestion = {
  id: "q1",
  prompt: "?",
  points: 1,
  config: { type: "mcq", multiple: false, choices: [{ id: "a", label: "A" }] },
};

const result = (status: OpenAnswerStatus, extra: Partial<OpenAnswerResult> = {}): OpenAnswerResult => ({
  status,
  criteria: [],
  sellerComment: "",
  reviewReason: "",
  referenceAnswer: "",
  ...extra,
});

const stored = (
  status: OpenAnswerStatus,
  extra: Partial<TestResult> = {},
  open: Partial<OpenAnswerResult> = {},
): TestResult => ({
  submission: { id: "s1", scorePercent: 25, passed: false, durationMs: 1, createdAt: new Date(0) },
  results: [
    { questionId: "q1", correct: true, points: 1 },
    { questionId: "o1", correct: false, points: 0, open: result(status, open) },
  ],
  settled: status !== "pending",
  retryAfterSeconds: status === "pending" ? 2 : 0,
  ...extra,
});

const read = (status: OpenAnswerStatus, open: Partial<OpenAnswerResult> = {}, answers: TestAnswers = {}): TestSubmissionState => ({
  testId: "c1",
  submission: { id: "s1", scorePercent: 50, passed: false, durationMs: 1 },
  submittedAt: new Date(0),
  settled: status !== "pending",
  retryAfterSeconds: status === "pending" ? 2 : 0,
  answers,
  results: stored(status, {}, open).results,
});

/** A clock the fake sleep moves. */
function clock() {
  let t = 1000;
  const sleeps: number[] = [];
  return {
    now: () => t,
    sleeps,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      t += ms;
    },
  };
}

describe("open task rules", { timeout: 10_000 }, () => {
  it("maps each status to its screen; an unknown one is pending", () => {
    assert.equal(openTaskScreen("pending"), "checking");
    assert.equal(openTaskScreen("pending", true), "waiting_later");
    assert.equal(openTaskScreen("needs_review"), "waiting_author");
    assert.equal(openTaskScreen("graded"), "graded");
    assert.equal(openTaskScreen("reviewed"), "graded");
    assert.equal(openTaskScreen("rejected"), "rejected");
    assert.equal(openTaskScreen("revision"), "revision");
    assert.equal(openTaskScreen("none"), "skipped");
    assert.equal(openTaskScreen("later" as OpenAnswerStatus), "checking");
    assert.equal(mapOpenStatus(0), "pending");
    assert.equal(mapOpenStatus(99), "pending");
    assert.equal(mapOpenStatus(6), "revision");
  });

  it("counts criteria, caps the text and picks the card's action", () => {
    assert.deepEqual(
      criteriaMet(result("graded", { criteria: [
        { text: "a", covered: true, hint: "" },
        { text: "b", covered: false, hint: "h" },
        { text: "c", covered: false, hint: "" },
      ] })),
      { met: 1, total: 3 },
    );
    assert.equal(openMaxChars({ maxChars: 0 }), 600);
    assert.equal(openMaxChars({ maxChars: 900 }), 600);
    assert.equal(openMaxChars({ maxChars: 200 }), 200);
    assert.equal(clampOpenText("abcdef", 4), "abcd");
    assert.equal(canReviseOpen("rejected"), true);
    assert.equal(canReviseOpen("graded"), false);
    assert.equal(openCardAction(undefined), undefined);
    assert.equal(openCardAction("none"), undefined);
    assert.equal(openCardAction("revision"), "revise");
    assert.equal(openCardAction("rejected"), "revise");
    assert.equal(openCardAction("pending"), "view");
    assert.equal(openCardAction("reviewed"), "view");
    assert.equal(combineOpenStatuses(["graded", "revision"]), "revision");
  });

  it("is a known kind, never inline, and an empty text is never sent", () => {
    assert.equal(isKnownQuestion(open), true);
    assert.equal(isAnswered(open, { type: "open", text: "  " }), false);
    assert.equal(isAnswered(open, { type: "open", text: "x" }), true);
    const layout = splitCheckQuestions(
      { questions: [mcq, open] },
      { body: [{ kind: "question", questionId: "o1" }, { kind: "question", questionId: "q1" }] },
    );
    assert.deepEqual(layout.inline.map((q) => q.id), ["q1"]);
    assert.deepEqual(layout.end.map((q) => q.id), ["o1"]);
    const set = answerSet([mcq, open], {}, {
      q1: { type: "mcq", selectedIds: ["a"] },
      o1: { type: "open", text: "   " },
    });
    assert.deepEqual(Object.keys(set), ["q1"]);
    const trimmed = answerSet([open], {}, { o1: { type: "open", text: "  Odśwież  " } });
    assert.deepEqual(trimmed.o1, { type: "open", text: "Odśwież" });
    assert.deepEqual(
      closedAnswers({ q1: { type: "mcq", selectedIds: ["a"] }, o1: { type: "open", text: "x" } }),
      { q1: { type: "mcq", selectedIds: ["a"] } },
    );
  });

  it("reads the open state of an attempt, also from a server that sends none", () => {
    assert.equal(openResultOf({ results: [] }, "o1", false).status, "none");
    assert.equal(openResultOf({ results: [], settled: false }, "o1", true).status, "pending");
    assert.equal(openResultOf({ results: [], settled: true }, "o1", true).status, "needs_review");
    assert.equal(
      openStatusOfAttempt([mcq, open], stored("graded"), { o1: { type: "open", text: "x" } }),
      "graded",
    );
    assert.equal(openStatusOfAttempt([mcq], stored("graded"), {}), undefined);
  });
});

describe("open task session", { timeout: 10_000 }, () => {
  it("enforced: a send through an attempt that cannot get a token is refused and sends nothing", async () => {
    // An Expo or custom data source without startTestAttempt, wired as the docs say.
    let submits = 0;
    let challenges = 0;
    const attempt = createTestAttempt({
      testId: "c1",
      gate: { required: true, enforced: true, captchaContext: "lms_abc" },
      dataSource: {},
      solve: async () => {
        challenges += 1;
        return "ts";
      },
    });
    const session = createOpenTaskSession({
      question: open,
      submit: () =>
        attempt.run(async () => {
          submits += 1;
          return stored("pending");
        }),
    });
    session.setText("Odśwież tabelę");
    await session.send({ q1: { type: "mcq", selectedIds: ["a"] } });
    const after = session.getState();
    assert.equal(submits, 0, "no SubmitTest without a token");
    assert.equal(challenges, 0);
    assert.equal(after.screen, "edit", "back to the field");
    assert.equal(after.text, "Odśwież tabelę", "the text is kept");
    assert.ok(after.error instanceof CourseError && after.error.code === "captcha_invalid", "explained as the security check");
    session.dispose();
  });

  it("sends the text with the closed answers, then polls at the server's pace until graded", async () => {
    const c = clock();
    const sent: TestAnswers[] = [];
    const reads = [read("pending"), read("graded", { criteria: [{ text: "Odśwież", covered: true, hint: "" }] })];
    let readCount = 0;
    const statuses: string[] = [];
    const session = createOpenTaskSession({
      question: open,
      submit: async (answers) => {
        sent.push(answers);
        return stored("pending", { submission: { id: "s1", scorePercent: 0, passed: false, durationMs: 1, createdAt: new Date(c.now()) } });
      },
      read: async () => reads[Math.min(readCount++, reads.length - 1)]!,
      onStatus: (s) => statuses.push(s),
      now: c.now,
      sleep: c.sleep,
    });
    session.setText("  Odśwież tabelę  ");
    await session.send({ q1: { type: "mcq", selectedIds: ["a"] }, o1: { type: "open", text: "ignored" } });
    assert.deepEqual(sent, [{ q1: { type: "mcq", selectedIds: ["a"] }, o1: { type: "open", text: "Odśwież tabelę" } }]);
    assert.equal(session.getState().screen, "graded");
    assert.equal(readCount, 2, "stops at once when graded");
    assert.deepEqual(c.sleeps, [2000, 2000], "the server's retry_after_seconds");
    assert.deepEqual(statuses, ["pending", "graded"]);
  });

  it("stops a minute after the send time and shows the neutral wait", async () => {
    const c = clock();
    let reads = 0;
    const session = createOpenTaskSession({
      question: open,
      submit: async () =>
        stored("pending", { submission: { id: "s1", scorePercent: 0, passed: false, durationMs: 1, createdAt: new Date(c.now()) } }),
      read: async () => {
        reads += 1;
        return { ...read("pending"), submittedAt: undefined };
      },
      now: c.now,
      sleep: c.sleep,
    });
    session.setText("x");
    await session.send();
    assert.equal(session.getState().screen, "waiting_later");
    assert.equal(c.sleeps.reduce((a, b) => a + b, 0), 60_000, "exactly the minute from the send");
    assert.ok(reads > 0 && reads <= 30);
  });

  it("counts the minute from the stored send time, not from opening the screen", async () => {
    const c = clock();
    const sentAt = new Date(c.now() - 59_000);
    const session = createOpenTaskSession({
      question: open,
      submit: async () => assert.fail("no send"),
      read: async () => ({ ...read("pending"), submittedAt: sentAt }),
      now: c.now,
      sleep: c.sleep,
    });
    await session.open("s1");
    assert.equal(session.getState().screen, "waiting_later");
    assert.ok(c.sleeps.reduce((a, b) => a + b, 0) <= 1000);
  });

  it("backs off after a failed read and keeps going", async () => {
    const c = clock();
    let n = 0;
    const session = createOpenTaskSession({
      question: open,
      submit: async () => stored("pending", { submission: { id: "s1", scorePercent: 0, passed: false, durationMs: 1, createdAt: new Date(c.now()) } }),
      read: async () => {
        n += 1;
        if (n <= 2) throw new Error("offline");
        return read("needs_review");
      },
      now: c.now,
      sleep: c.sleep,
    });
    session.setText("x");
    await session.send();
    assert.equal(session.getState().screen, "waiting_author");
    assert.deepEqual(c.sleeps, [2000, 4000, 8000], "server pace, then 4 s and 8 s after failures");
  });

  it("keeps the text and shows the error when the send fails", async () => {
    const session = createOpenTaskSession({
      question: open,
      submit: async () => {
        throw new Error("captcha_invalid");
      },
    });
    session.setText("Moja odpowiedź");
    await session.send();
    const state = session.getState();
    assert.equal(state.screen, "edit");
    assert.equal(state.text, "Moja odpowiedź");
    assert.ok(state.error instanceof Error);
  });

  it("skips: the attempt goes without the open answer and nothing is polled", async () => {
    const sent: TestAnswers[] = [];
    let reads = 0;
    const session = createOpenTaskSession({
      question: open,
      submit: async (answers) => {
        sent.push(answers);
        return { ...stored("none"), results: [{ questionId: "q1", correct: true, points: 1 }], settled: true };
      },
      read: async () => {
        reads += 1;
        return read("none");
      },
    });
    session.setText("draft");
    await session.skip({ q1: { type: "mcq", selectedIds: ["a"] } });
    assert.deepEqual(sent, [{ q1: { type: "mcq", selectedIds: ["a"] } }]);
    assert.equal(session.getState().screen, "skipped");
    assert.equal(reads, 0);
  });

  it("Popraw odpowiedź: previous text to edit, the previous closed answers go again", async () => {
    const sent: TestAnswers[] = [];
    const previous: TestAnswers = {
      q1: { type: "mcq", selectedIds: ["a"] },
      o1: { type: "open", text: "Stara odpowiedź" },
    };
    const session = createOpenTaskSession({
      question: open,
      submit: async (answers) => {
        sent.push(answers);
        return stored("needs_review");
      },
      read: async () => read("revision", { sellerComment: "Dopisz zakres." }, previous),
    });
    await session.open("s1");
    assert.equal(session.getState().screen, "revision");
    assert.equal(session.getState().result?.sellerComment, "Dopisz zakres.");
    session.revise();
    assert.equal(session.getState().screen, "edit");
    assert.equal(session.getState().revising, true);
    assert.equal(session.getState().text, "Stara odpowiedź");
    session.setText("Nowa odpowiedź");
    await session.send({ q1: { type: "mcq", selectedIds: ["other"] } });
    assert.deepEqual(sent, [{ q1: { type: "mcq", selectedIds: ["a"] }, o1: { type: "open", text: "Nowa odpowiedź" } }]);
    assert.equal(session.getState().screen, "waiting_author");
  });

  it("does not revise a graded answer", async () => {
    const session = createOpenTaskSession({
      question: open,
      submit: async () => assert.fail("no send"),
      read: async () => read("graded"),
    });
    await session.open("s1");
    session.revise();
    assert.equal(session.getState().screen, "graded");
  });

  it("dispose stops polling at once: no read, no report after it", async () => {
    let reads = 0;
    let wake: (() => void) | undefined;
    const reports: string[] = [];
    const session = createOpenTaskSession({
      question: open,
      submit: async () => stored("pending"),
      read: async () => {
        reads += 1;
        return read("graded");
      },
      onStatus: (s) => reports.push(s),
      now: () => 0,
      sleep: (_ms, signal) =>
        new Promise<void>((resolve) => {
          wake = resolve;
          signal?.addEventListener("abort", () => resolve(), { once: true });
        }),
    });
    session.setText("x");
    const sending = session.send();
    for (let i = 0; i < 50 && wake == null; i += 1) await Promise.resolve();
    assert.ok(wake, "the session waits for its first read");
    session.dispose();
    await sending;
    wake?.();
    assert.equal(reads, 0);
    assert.deepEqual(reports, ["pending"]);
    assert.equal(session.getState().screen, "checking", "no state change after dispose");
  });

  it("without getTestSubmission a pending answer is the neutral wait, not a spinner forever", async () => {
    const session = createOpenTaskSession({ question: open, submit: async () => stored("pending") });
    session.setText("x");
    await session.send();
    assert.equal(session.getState().screen, "waiting_later");
  });

  it("reports a failed read and reads again on retry", async () => {
    let n = 0;
    const session = createOpenTaskSession({
      question: open,
      submit: async () => assert.fail("no send"),
      read: async () => {
        n += 1;
        if (n === 1) throw new Error("offline");
        return read("graded");
      },
    });
    await session.open("s1");
    assert.equal(session.getState().screen, "load_error");
    await session.retry();
    assert.equal(session.getState().screen, "graded");
  });
});

describe("open task session: lifecycle and races", { timeout: 10_000 }, () => {
  /** A submit the test resolves by hand. */
  function deferredSubmit() {
    const calls: TestAnswers[] = [];
    let resolve: ((r: TestResult) => void) | undefined;
    return {
      calls,
      submit: (answers: TestAnswers) => {
        calls.push(answers);
        return new Promise<TestResult>((done) => (resolve = done));
      },
      resolve: (r: TestResult) => resolve!(r),
    };
  }

  it("a double click sends once", async () => {
    const d = deferredSubmit();
    const session = createOpenTaskSession({ question: open, submit: d.submit });
    session.setText("Odśwież");
    const first = session.send();
    const second = session.send();
    assert.equal(session.getState().screen, "sending");
    d.resolve(stored("graded"));
    await Promise.all([first, second]);
    assert.equal(d.calls.length, 1, "one SubmitTest");
    session.dispose();
  });

  it("an empty text sends nothing (a skip is its own action)", async () => {
    let submits = 0;
    const session = createOpenTaskSession({
      question: open,
      submit: async () => {
        submits += 1;
        return stored("none");
      },
    });
    session.setText("   ");
    await session.send({ q1: { type: "mcq", selectedIds: ["a"] } });
    assert.equal(submits, 0);
    assert.equal(session.getState().screen, "edit");
  });

  it("closed during the send: the stored attempt is still reported, nothing is read", async () => {
    const d = deferredSubmit();
    const stores: string[] = [];
    let reads = 0;
    const session = createOpenTaskSession({
      question: open,
      submit: d.submit,
      read: async () => {
        reads += 1;
        return read("graded");
      },
      onStored: (r) => stores.push(r.submission.id),
      sleep: async () => {},
    });
    session.setText("Odśwież");
    const sending = session.send();
    session.dispose();
    assert.equal(session.isDisposed(), true);
    d.resolve(stored("pending"));
    await sending;
    assert.deepEqual(stores, ["s1"], "the card and the lesson completion get it");
    assert.equal(reads, 0, "no polling after dispose");
    assert.equal(session.getState().screen, "sending", "no state change after dispose");
  });

  it("closed while a pending attempt is read: no poller starts when the read finishes", async () => {
    const c = clock();
    let reads = 0;
    let resolveFirst: ((s: TestSubmissionState) => void) | undefined;
    const session = createOpenTaskSession({
      question: open,
      submit: async () => stored("pending"),
      read: (id) => {
        reads += 1;
        assert.equal(id, "s1");
        // The first read waits for the test; any later one is a leaked poller.
        if (reads === 1) return new Promise((done) => (resolveFirst = done));
        return Promise.resolve(read("pending"));
      },
      resuming: true,
      now: c.now,
      sleep: c.sleep,
    });
    const opening = session.open("s1");
    assert.equal(session.getState().screen, "loading", "Wczytujemy wynik…");
    session.dispose();
    resolveFirst!(read("pending"));
    await opening;
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
    assert.equal(reads, 1, "only the read that was on its way");
    assert.equal(c.sleeps.length, 0, "no poll wait started");
    assert.equal(session.getState().screen, "loading", "no state change after dispose");
  });

  it("closed during a send that stores a pending attempt: onStored fires, nothing is polled", async () => {
    const c = clock();
    let reads = 0;
    const stores: string[] = [];
    let resolveSubmit: ((r: TestResult) => void) | undefined;
    const session = createOpenTaskSession({
      question: open,
      submit: () => new Promise((done) => (resolveSubmit = done)),
      read: async () => {
        reads += 1;
        return read("pending");
      },
      onStored: (r) => stores.push(r.submission.id),
      now: c.now,
      sleep: c.sleep,
    });
    session.setText("Odśwież");
    const sending = session.send();
    session.dispose();
    resolveSubmit!(stored("pending"));
    await sending;
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
    assert.deepEqual(stores, ["s1"], "onStored fires after dispose (B2)");
    assert.equal(reads, 0, "no poller");
    assert.equal(c.sleeps.length, 0);
  });

  it("a failed send changes no stored state (the caller keeps the draft)", async () => {
    let stores = 0;
    const session = createOpenTaskSession({
      question: open,
      submit: async () => {
        throw new CourseError("unavailable", "down");
      },
      onStored: () => (stores += 1),
    });
    session.setText("Szkic");
    await session.send();
    assert.equal(stores, 0);
    assert.equal(session.getState().text, "Szkic");
  });

  it("overlapping reads: only the newest is shown", async () => {
    const pending: Array<(s: TestSubmissionState) => void> = [];
    const session = createOpenTaskSession({
      question: open,
      submit: async () => assert.fail("no send"),
      read: () => new Promise<TestSubmissionState>((done) => pending.push(done)),
    });
    const older = session.open("s-old");
    const newer = session.open("s-new");
    pending[1]!(read("graded"));
    await newer;
    assert.equal(session.getState().screen, "graded");
    pending[0]!(read("rejected"));
    await older;
    assert.equal(session.getState().screen, "graded", "the older read came late and is dropped");
  });

  it("revise only from the rejected or revision screen", async () => {
    let finish: ((s: TestSubmissionState) => void) | undefined;
    let n = 0;
    const session = createOpenTaskSession({
      question: open,
      submit: async () => assert.fail("no send"),
      read: (): Promise<TestSubmissionState> => {
        n += 1;
        return n === 1 ? Promise.resolve(read("rejected")) : new Promise((done) => (finish = done));
      },
    });
    await session.open("s1");
    const loading = session.open("s1");
    assert.equal(session.getState().screen, "loading");
    session.revise();
    assert.equal(session.getState().screen, "loading", "a stale rejected result does not revise");
    finish!(read("rejected"));
    await loading;
    session.revise();
    assert.equal(session.getState().screen, "edit");
  });

  it("resuming starts on loading, not on the field", () => {
    const session = createOpenTaskSession({
      question: open,
      submit: async () => assert.fail("no send"),
      read: () => new Promise(() => {}),
      resuming: true,
    });
    assert.equal(session.getState().screen, "loading");
    session.setText("x");
    assert.equal(session.getState().text, "", "no typing while loading");
  });

  it("after dispose open and send do nothing", async () => {
    let calls = 0;
    const session = createOpenTaskSession({
      question: open,
      submit: async () => {
        calls += 1;
        return stored("graded");
      },
      read: async () => {
        calls += 1;
        return read("graded");
      },
    });
    session.setText("x");
    session.dispose();
    await session.send();
    await session.open("s1");
    assert.equal(calls, 0);
  });
});

describe("open task card and counter rules", { timeout: 10_000 }, () => {
  it("shows the card's percent only once the open task is marked", () => {
    assert.equal(latestPercentFinal(undefined), true, "no open task");
    assert.equal(latestPercentFinal("none"), true, "skipped: final");
    assert.equal(latestPercentFinal("graded"), true);
    assert.equal(latestPercentFinal("reviewed"), true);
    for (const status of ["pending", "needs_review", "rejected", "revision"] as const) {
      assert.equal(latestPercentFinal(status), false, status);
    }
  });

  it("announces the counter at 50 and 10 left and at the cap, not on every key", () => {
    const t = { openCounterLeft: "{count} left", openCounterFull: "full {max}" };
    assert.equal(counterAnnouncement(0, 600, t), "");
    assert.equal(counterAnnouncement(549, 600, t), "");
    assert.equal(counterAnnouncement(550, 600, t), "50 left");
    assert.equal(counterAnnouncement(580, 600, t), "50 left", "same text: no new announcement");
    assert.equal(counterAnnouncement(590, 600, t), "10 left");
    assert.equal(counterAnnouncement(599, 600, t), "10 left");
    assert.equal(counterAnnouncement(600, 600, t), "full 600");
    assert.equal(counterAnnouncement(0, 40, t), "", "a step at or above the cap is skipped");
    assert.equal(counterAnnouncement(30, 40, t), "10 left");
  });
});

describe("open task drafts in the answer store", { timeout: 10_000 }, () => {
  it("shares the key of the inline answers without dropping them", async () => {
    const store = safeAnswerStore(createMemoryAnswerStore());
    const key = answerStoreKey({ learnerId: "a", testId: "c1", version: "v1" });
    const inline = {
      q1: { answer: { type: "mcq" as const, selectedIds: ["a"] }, feedback: { correct: true, explanation: "" } },
    };
    await store.update(key, (current) => ({ ...current, answers: inline, attemptCount: 0 }));
    await saveOpenDraft(store, key, "o1", "Szkic", 0);
    assert.deepEqual(await store.get(key), { answers: inline, attemptCount: 0, open: { o1: "Szkic" } });
    // An inline answer after it keeps the draft.
    await store.update(key, (current) => ({ ...current, answers: inline, attemptCount: 0 }));
    assert.equal(await readOpenDraft(store, key, "o1", 0), "Szkic");
    // A stored attempt since then: the draft is spent.
    assert.equal(await readOpenDraft(store, key, "o1", 1), "");
    await saveOpenDraft(store, key, "o1", "", 0);
    assert.deepEqual(await store.get(key), { answers: inline, attemptCount: 0 });
  });

  it("orders concurrent writes to one key", async () => {
    const store = safeAnswerStore(createMemoryAnswerStore());
    const key = "k";
    await Promise.all([
      saveOpenDraft(store, key, "o1", "a", 0),
      saveOpenDraft(store, key, "o2", "b", 0),
      saveOpenDraft(store, key, "o1", "c", 0),
    ]);
    assert.deepEqual((await store.get(key))?.open, { o1: "c", o2: "b" });
  });

  it("ignores a stored value with a malformed draft", async () => {
    const memory = createMemoryAnswerStore();
    await memory.set("k", { answers: {}, open: { o1: 5 as unknown as string } });
    assert.equal(await safeAnswerStore(memory).get("k"), undefined);
  });
});

describe("open task mapping", { timeout: 10_000 }, () => {
  it("maps the open kind and its result from the proto", () => {
    const test = mapTest({
      id: "c1",
      title: "",
      description: "",
      gating: false,
      passThresholdPercent: 0,
      attemptsAllowed: 0,
      attemptCount: 0,
      bestScorePercent: 0,
      passed: false,
      questions: [
        {
          id: "o1",
          prompt: "P",
          points: 3,
          config: { case: "openAnswer", value: { criteria: [{ text: "A" }], maxChars: 600 } },
        },
      ],
      attemptTokenRequired: false,
      captchaContext: "",
      version: BigInt(0),
      captchaEnforced: false,
    } as unknown as Parameters<typeof mapTest>[0]);
    assert.deepEqual(test.questions[0]!.config, { type: "open", criteria: [{ text: "A" }], maxChars: 600 });
    const mapped = mapQuestionResult({
      questionId: "o1",
      correct: false,
      points: 0,
      explanation: "",
      open: {
        status: 3,
        criteria: [{ text: "A", covered: false, hint: "H" }],
        feedback: { text: " ", source: "ai" },
        sellerComment: "",
        reviewReason: "",
        referenceAnswer: "R",
      },
    } as unknown as Parameters<typeof mapQuestionResult>[0]);
    assert.equal(mapped.open?.status, "graded");
    assert.equal(mapped.open?.feedback, undefined, "a blank tip is no tip");
    assert.equal(mapped.open?.referenceAnswer, "R");
  });
});

describe("open task texts", { timeout: 10_000 }, () => {
  it("has the same keys and placeholders in Polish and English, none empty", () => {
    const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();
    assert.deepEqual(Object.keys(OPEN_TASK_TEXT_TABLES.pl).sort(), Object.keys(OPEN_TASK_TEXT_TABLES.en).sort());
    for (const key of Object.keys(OPEN_TASK_TEXT_TABLES.pl) as Array<keyof typeof OPEN_TASK_TEXT_TABLES.pl>) {
      assert.deepEqual(placeholders(OPEN_TASK_TEXT_TABLES.pl[key]), placeholders(OPEN_TASK_TEXT_TABLES.en[key]), key);
      assert.notEqual(OPEN_TASK_TEXT_TABLES.pl[key].trim(), "", key);
    }
  });

  it("follows the locale and takes overrides", () => {
    assert.equal(getOpenTaskTexts(undefined, "pl-PL").openSkip, "Pomiń zadanie");
    assert.equal(getOpenTaskTexts(undefined, "en-US").openSkip, "Skip this task");
    assert.equal(getOpenTaskTexts({ openSkip: "Później" }, "pl").openSkip, "Później");
  });
});
