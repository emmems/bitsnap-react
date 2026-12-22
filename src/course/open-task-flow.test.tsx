import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { JSDOM } from "jsdom";
import type { CaptchaSolver } from "./attempt.ts";
import { CourseError } from "./types.ts";
import type {
  CourseDataSource,
  Lesson,
  LessonCheck,
  OpenAnswerResult,
  OpenAnswerStatus,
  Test,
  TestAnswers,
  TestResult,
  TestSubmissionState,
} from "./types.ts";

const dom = new JSDOM("<!doctype html><div id=root></div>", { url: "https://course.test" });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});
dom.window.Element.prototype.scrollIntoView = () => {};
dom.window.HTMLMediaElement.prototype.load = () => {};

let React: typeof import("react");
let createRoot: typeof import("react-dom/client").createRoot;
let PanelCourse: typeof import("./PanelCourse.tsx").PanelCourse;
let sampleCourse: typeof import("./fixtures.ts").sampleCourse;
let createMemoryAnswerStore: typeof import("./answer-store.ts").createMemoryAnswerStore;

before(async () => {
  React = await import("react");
  createRoot = (await import("react-dom/client")).createRoot;
  PanelCourse = (await import("./PanelCourse.tsx")).PanelCourse;
  sampleCourse = (await import("./fixtures.ts")).sampleCourse;
  createMemoryAnswerStore = (await import("./answer-store.ts")).createMemoryAnswerStore;
});

const never = new Proxy({}, { get: () => () => new Promise(() => {}) }) as CourseDataSource;

const TEST: Test = {
  id: "c1",
  title: "Check",
  description: "",
  gating: false,
  passThresholdPercent: 0,
  attemptsAllowed: 0,
  attemptCount: 0,
  bestScorePercent: 0,
  passed: false,
  attemptTokenRequired: true,
  captchaEnforced: true,
  captchaContext: "lms_abc",
  version: "3",
  questions: [
    {
      id: "q1",
      prompt: "Question q1",
      points: 1,
      config: {
        type: "mcq",
        multiple: false,
        choices: [
          { id: "q1a", label: "Alpha" },
          { id: "q1b", label: "Beta" },
        ],
      },
    },
    {
      id: "o1",
      prompt: "Tell the client what to check.",
      points: 3,
      config: { type: "open", criteria: [{ text: "Refresh" }, { text: "Range" }, { text: "Sum" }], maxChars: 600 },
    },
  ],
};

const openResult = (status: OpenAnswerStatus, extra: Partial<OpenAnswerResult> = {}): OpenAnswerResult => ({
  status,
  criteria: [],
  sellerComment: "",
  reviewReason: "",
  referenceAnswer: "",
  ...extra,
});

const GRADED = openResult("graded", {
  criteria: [
    { text: "Refresh", covered: true, hint: "" },
    { text: "Range", covered: false, hint: "Rows under the range are left out." },
    { text: "Sum", covered: false, hint: "" },
  ],
  feedback: { text: "Add the source range.", source: "ai" },
  referenceAnswer: "Refresh, check the range, use Sum.",
});

type Calls = {
  submits: Array<{ answers: TestAnswers; token?: string }>;
  reads: string[];
  progress: boolean[];
  starts: number;
};

/** What the server allows per attempt token (`MAX_SUBMITS_PER_ATTEMPT`). */
const SUBMITS_PER_TOKEN = 3;

async function mount(options: {
  check?: Partial<LessonCheck>;
  /** What each submit returns for the open task. */
  submitOpen?: OpenAnswerStatus;
  /** Each read in turn; the last repeats. */
  reads?: TestSubmissionState[];
  store?: import("./answer-store.ts").AnswerStore;
  lessonCompleted?: boolean;
  /** Render inside `<StrictMode>` (mount, unmount, mount). */
  strict?: boolean;
  /** Each submit's failure, in order (`undefined`: stored); the server's per-token cap applies too. */
  submitErrors?: Array<Error | undefined>;
}) {
  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);
  const calls: Calls = { submits: [], reads: [], progress: [], starts: 0 };
  const perToken = new Map<string, number>();
  let submitCount = 0;
  const course = sampleCourse({ resumeItemId: "l2" });
  const lesson: Lesson = {
    id: "l2",
    sectionId: "m1",
    title: "Pivot tables",
    description: "",
    contentHtml: "<p>Intro</p>",
    attachments: [],
    completed: options.lessonCompleted ?? true,
    positionSeconds: 0,
    myRating: 0,
    averageRating: 0,
    ratingCount: 0,
    next: { id: "l3", kind: "lesson" },
    check: {
      testId: "c1",
      title: "Lesson check",
      questionCount: 2,
      attemptCount: 0,
      attemptTokenRequired: true,
      captchaEnforced: true,
      captchaContext: "lms_abc",
      version: "3",
      ...options.check,
    },
  };
  const reads = options.reads ?? [];
  const source = {
    ...never,
    getCourse: async () => course,
    getLesson: async () => lesson,
    listQuestions: async () => [],
    listSubmissions: async () => ({ submissions: [], bestScorePercent: 0, attemptCount: 0 }),
    saveProgress: async (input: { completed: boolean }) => {
      calls.progress.push(input.completed);
      return { completed: input.completed, completedLessons: 2, progressPercent: 50 };
    },
    getTest: async () => TEST,
    startTestAttempt: async () => {
      calls.starts += 1;
      return { attemptToken: `bat_${calls.starts}`, expiresAt: new Date(Date.now() + 3600_000) };
    },
    getAnswerFeedback: async () => ({ correct: true, explanation: "" }),
    submitTest: async (...args: unknown[]) => {
      const [, answers, , extra] = args as [string, TestAnswers, number, { attemptToken?: string }?];
      const failure = options.submitErrors?.[submitCount];
      submitCount += 1;
      const token = extra?.attemptToken ?? "";
      const used = (perToken.get(token) ?? 0) + 1;
      perToken.set(token, used);
      if (used > SUBMITS_PER_TOKEN) throw new CourseError("rate_limited", "submits per attempt");
      if (failure) throw failure;
      calls.submits.push({ answers, token: extra?.attemptToken });
      const status = options.submitOpen ?? "pending";
      const sent = answers.o1 != null;
      const result: TestResult = {
        submission: { id: `s${calls.submits.length}`, scorePercent: 25, passed: false, durationMs: 1, createdAt: new Date() },
        results: [
          { questionId: "q1", correct: true, points: 1 },
          ...(sent ? [{ questionId: "o1", correct: false, points: 0, open: openResult(status) }] : []),
        ],
        settled: !sent || status !== "pending",
        retryAfterSeconds: sent && status === "pending" ? 1 : 0,
      };
      return result;
    },
    getTestSubmission: async (id: string) => {
      calls.reads.push(id);
      return reads[Math.min(calls.reads.length - 1, reads.length - 1)]!;
    },
  } as unknown as CourseDataSource;
  const solver: CaptchaSolver = async () => "ts-1";
  const answerStore = options.store ?? createMemoryAnswerStore();
  const tick = () => React.act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  const view = (
    <PanelCourse
      dataSource={source}
      initialCourse={course}
      itemId="l2"
      onItemChange={() => {}}
      locale="en"
      accessId="learner-1"
      answerStore={answerStore}
      captchaSolver={solver}
    />
  );
  await React.act(async () =>
    root.render(options.strict ? <React.StrictMode>{view}</React.StrictMode> : view),
  );
  await tick();
  await tick();
  const $ = <T extends HTMLElement = HTMLElement>(selector: string) => container.querySelector<T>(selector);
  const click = async (element: Element | null | undefined) => {
    assert.ok(element, "element to click");
    await React.act(async () => (element as HTMLElement).click());
    await tick();
    await tick();
  };
  const waitFor = async (selector: string, ms = 3000) => {
    const end = Date.now() + ms;
    while ($(selector) == null && Date.now() < end) {
      await React.act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    }
    assert.ok($(selector), `${selector} shows`);
  };
  const type = async (text: string) => {
    const field = $<HTMLTextAreaElement>("[data-open-text]");
    assert.ok(field, "the text field");
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value")!.set!;
    await React.act(async () => {
      setter.call(field, text);
      field.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    await tick();
  };
  /** Answers q1 and goes on to the open task. */
  const toOpenTask = async () => {
    await click($("[data-lesson-check-start]"));
    await waitFor("[data-lesson-check-grade]");
    const row = [...container.querySelectorAll("label")].find((l) => l.textContent?.includes("Alpha"));
    await click(row?.querySelector("input"));
    await click($("[data-lesson-check-grade]"));
    await click($("[data-lesson-check-continue]"));
    await waitFor("[data-open-step]");
  };
  const unmount = () => React.act(async () => root.unmount());
  return { container, calls, $, click, waitFor, type, toOpenTask, unmount, tick, answerStore, lesson };
}

const state = (status: OpenAnswerStatus, open: OpenAnswerResult, answers: TestAnswers = {}): TestSubmissionState => ({
  testId: "c1",
  submission: { id: "s1", scorePercent: 58, passed: false, durationMs: 1 },
  submittedAt: new Date(),
  settled: status !== "pending",
  retryAfterSeconds: status === "pending" ? 1 : 0,
  answers,
  results: [
    { questionId: "q1", correct: true, points: 1 },
    { questionId: "o1", correct: false, points: 1, open },
  ],
});

describe("open task in the lesson check", { timeout: 30_000 }, () => {
  it("sends the text with the attempt token, polls and shows the marks", async () => {
    const view = await mount({ reads: [state("graded", GRADED)] });
    try {
      await view.toOpenTask();
      assert.equal(view.$("[data-open-criteria]")?.textContent?.includes("Range"), true, "criteria up front");
      const send = view.$<HTMLButtonElement>("[data-open-send]")!;
      assert.equal(send.disabled, true, "nothing to send yet");
      await view.type("Refresh the table.");
      assert.equal(view.$("[data-open-counter]")?.textContent, "18 / 600");
      await view.click(view.$("[data-open-send]"));
      assert.equal(view.calls.submits.length, 1);
      assert.equal(view.calls.submits[0]!.token, "bat_1", "through the attempt's Turnstile gate");
      assert.deepEqual(view.calls.submits[0]!.answers, {
        q1: { type: "mcq", selectedIds: ["q1a"] },
        o1: { type: "open", text: "Refresh the table." },
      });
      assert.ok(view.$("[data-open-result='checking']"), "Checking your answer");
      await view.waitFor("[data-open-result='graded']");
      assert.equal(view.calls.reads.length, 1, "one read, then settled");
      assert.equal(view.container.querySelectorAll("[data-covered='true']").length, 1);
      assert.equal(view.container.querySelectorAll("[data-covered='false']").length, 2);
      assert.equal(view.$("[data-open-feedback='ai']")?.textContent?.includes("Add the source range."), true);
      assert.ok(view.$("[data-open-reference]"));
      await view.click(view.$("[data-lesson-check-close]"));
      await view.waitFor("[data-lesson-check-open]");
      assert.equal(view.$("[data-lesson-check-open]")?.getAttribute("data-lesson-check-open"), "graded");
      assert.equal(view.$("[data-lesson-check-open-action]")?.getAttribute("data-lesson-check-open-action"), "view");
    } finally {
      await view.unmount();
    }
  });

  it("Pomiń zadanie: stores the attempt without the open answer and completes the lesson", async () => {
    const view = await mount({ lessonCompleted: false });
    try {
      await view.toOpenTask();
      await view.type("half a draft");
      await view.click(view.$("[data-open-skip]"));
      assert.equal(view.calls.submits.length, 1);
      assert.equal("o1" in view.calls.submits[0]!.answers, false, "no open answer, nothing to mark");
      await view.waitFor("[data-open-result='skipped']");
      assert.ok(view.calls.progress.includes(true), "soft completion of the lesson");
      assert.equal(view.calls.reads.length, 0);
    } finally {
      await view.unmount();
    }
  });

  it("Popraw odpowiedź from the card: previous text to edit, closed answers sent again", async () => {
    const previous: TestAnswers = {
      q1: { type: "mcq", selectedIds: ["q1b"] },
      o1: { type: "open", text: "Old answer" },
    };
    const view = await mount({
      check: { attemptCount: 1, latestSubmissionId: "s0", latestScorePercent: 25, openStatus: "revision" },
      reads: [state("revision", openResult("revision", { sellerComment: "Add the range." }), previous)],
      submitOpen: "needs_review",
    });
    try {
      await view.waitFor("[data-lesson-check-open-action='revise']");
      await view.click(view.$("[data-lesson-check-open-action]"));
      await view.waitFor("[data-open-revising]");
      assert.deepEqual(view.calls.reads, ["s0"]);
      assert.equal(view.$<HTMLTextAreaElement>("[data-open-text]")?.value, "Old answer");
      assert.equal(view.$("[data-open-revising]")?.textContent?.includes("Add the range."), true);
      assert.equal(view.$("[data-open-skip]"), null, "no skip while revising");
      // The same text again would only repeat the attempt: send waits for a change.
      const send = view.$<HTMLButtonElement>("[data-open-send]")!;
      assert.equal(send.disabled, true, "unchanged answer: nothing to send");
      assert.match(send.textContent ?? "", /Send the corrected answer/);
      assert.ok(view.$("[data-open-unchanged]"), "says why");
      await view.type("  Old answer  ");
      assert.equal(view.$<HTMLButtonElement>("[data-open-send]")!.disabled, true, "whitespace is no change");
      await view.type("Old answer, plus the range.");
      assert.equal(view.$<HTMLButtonElement>("[data-open-send]")!.disabled, false);
      assert.equal(view.$("[data-open-unchanged]"), null);
      // The author's comment comes before the field, the closed answers after it.
      const comment = view.$("[data-open-comment]")!;
      const field = view.$("[data-open-text]")!;
      const closed = view.$("[data-open-closed-answers]")!;
      assert.ok(comment.compareDocumentPosition(field) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING);
      assert.ok(field.compareDocumentPosition(closed) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING);
      await view.click(view.$("[data-open-send]"));
      assert.equal(view.calls.submits.length, 1);
      assert.equal(view.calls.submits[0]!.token, "bat_1");
      assert.deepEqual(view.calls.submits[0]!.answers, {
        q1: { type: "mcq", selectedIds: ["q1b"] },
        o1: { type: "open", text: "Old answer, plus the range." },
      });
      await view.waitFor("[data-open-result='waiting_author']");
    } finally {
      await view.unmount();
    }
  });

  it("rejected, from the card: Popraw odpowiedź opens the field with the previous text", async () => {
    const view = await mount({
      check: { attemptCount: 1, latestSubmissionId: "s0", openStatus: "rejected" },
      reads: [state("rejected", openResult("rejected"), { o1: { type: "open", text: "buy now" } })],
    });
    try {
      await view.click(view.$("[data-lesson-check-open-action='revise']"));
      await view.waitFor("[data-open-step]");
      assert.equal(view.$<HTMLTextAreaElement>("[data-open-text]")?.value, "buy now");
    } finally {
      await view.unmount();
    }
  });

  it("keeps the draft in the answer store across a reload", async () => {
    const store = createMemoryAnswerStore();
    const first = await mount({ store });
    try {
      await first.toOpenTask();
      await first.type("Draft before reload");
      await first.tick();
    } finally {
      await first.unmount();
    }
    const second = await mount({ store });
    try {
      await second.toOpenTask();
      for (let i = 0; i < 10 && second.$<HTMLTextAreaElement>("[data-open-text]")?.value === ""; i += 1) {
        await second.tick();
      }
      assert.equal(second.$<HTMLTextAreaElement>("[data-open-text]")?.value, "Draft before reload");
    } finally {
      await second.unmount();
    }
  });

  it("stops polling when the view unmounts", async () => {
    const view = await mount({ reads: [state("pending", openResult("pending"))] });
    await view.toOpenTask();
    await view.type("x");
    await view.click(view.$("[data-open-send]"));
    assert.ok(view.$("[data-open-result='checking']"));
    await view.unmount();
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.equal(view.calls.reads.length, 0, "no read after unmount");
  });
});

/** The open draft kept for the check (the store's `open` map). */
async function storedDraft(store: import("./answer-store.ts").AnswerStore): Promise<string | undefined> {
  const { answerStoreKey, safeAnswerStore } = await import("./answer-store.ts");
  const { checkVersion } = await import("./inline.ts");
  const key = answerStoreKey({ learnerId: "learner-1", testId: "c1", version: checkVersion(TEST) });
  return (await safeAnswerStore(store).get(key))?.open?.o1;
}

async function storedOpen(store: import("./answer-store.ts").AnswerStore) {
  const { answerStoreKey, safeAnswerStore } = await import("./answer-store.ts");
  const { checkVersion } = await import("./inline.ts");
  const key = answerStoreKey({ learnerId: "learner-1", testId: "c1", version: checkVersion(TEST) });
  return (await safeAnswerStore(store).get(key))?.open;
}

describe("open task: attempts, drafts and screens", { timeout: 30_000 }, () => {
  it("works under StrictMode: the remount gets a live session", async () => {
    const view = await mount({ strict: true, reads: [state("graded", GRADED)] });
    try {
      await view.toOpenTask();
      await view.type("Refresh the table.");
      assert.equal(view.$<HTMLTextAreaElement>("[data-open-text]")?.value, "Refresh the table.", "typing reaches the session");
      await view.click(view.$("[data-open-send]"));
      assert.equal(view.calls.submits.length, 1, "one SubmitTest");
      await view.waitFor("[data-open-result='graded']");
    } finally {
      await view.unmount();
    }
  });

  it("each Popraw odpowiedź is a new attempt: a new token, never past the server's 3 per token", async () => {
    const view = await mount({
      check: { attemptCount: 1, latestSubmissionId: "s0", openStatus: "rejected" },
      reads: [state("rejected", openResult("rejected"), { q1: { type: "mcq", selectedIds: ["q1a"] }, o1: { type: "open", text: "spam" } })],
      submitOpen: "rejected",
    });
    try {
      await view.click(view.$("[data-lesson-check-open-action='revise']"));
      for (let round = 1; round <= SUBMITS_PER_TOKEN + 1; round += 1) {
        await view.waitFor("[data-open-step]");
        await view.type(`Answer ${round}`);
        await view.click(view.$("[data-open-send]"));
        await view.waitFor("[data-open-result='rejected']");
        assert.equal(view.calls.submits.length, round, `send ${round} stored`);
        if (round <= SUBMITS_PER_TOKEN) await view.click(view.$("[data-open-revise]"));
      }
      const tokens = view.calls.submits.map((c) => c.token);
      assert.deepEqual(tokens, ["bat_1", "bat_2", "bat_3", "bat_4"], "one token per attempt");
      assert.ok(tokens.every((t) => t != null), "never without a token");
      assert.equal(view.calls.starts, 4, "one challenge per attempt, none for opening the stored one");
    } finally {
      await view.unmount();
    }
  });

  it("rate_limited from the submit gets a fresh token once", async () => {
    const view = await mount({
      reads: [state("graded", GRADED)],
      submitErrors: [new CourseError("rate_limited", "spent")],
    });
    try {
      await view.toOpenTask();
      await view.type("Refresh.");
      await view.click(view.$("[data-open-send]"));
      await view.waitFor("[data-open-result]");
      assert.equal(view.calls.submits.length, 1);
      assert.equal(view.calls.submits[0]!.token, "bat_2", "the retry carries the new token");
      assert.equal(view.calls.starts, 2);
    } finally {
      await view.unmount();
    }
  });

  it("the draft: kept after a failed send, cleared once stored", async () => {
    const store = createMemoryAnswerStore();
    const view = await mount({
      store,
      reads: [state("graded", GRADED)],
      submitErrors: [new CourseError("unavailable", "down")],
    });
    try {
      await view.toOpenTask();
      await view.type("My answer");
      await view.click(view.$("[data-open-send]"));
      await view.waitFor("[data-open-step] [role='alert']");
      assert.equal(view.$<HTMLTextAreaElement>("[data-open-text]")?.value, "My answer", "the field keeps it");
      assert.equal(await storedDraft(store), "My answer", "the store keeps it");
      await view.click(view.$("[data-open-send]"));
      await view.waitFor("[data-open-result='graded']");
      await view.tick();
      assert.equal(await storedDraft(store), undefined, "spent by the stored attempt");
    } finally {
      await view.unmount();
    }
  });

  it("Pomiń zadanie keeps the typed draft for the next attempt", async () => {
    const store = createMemoryAnswerStore();
    const view = await mount({ store });
    try {
      await view.toOpenTask();
      await view.type("Half a thought");
      await view.click(view.$("[data-open-skip]"));
      await view.waitFor("[data-open-result='skipped']");
      await view.tick();
      assert.equal(await storedDraft(store), "Half a thought");
      // "Powtórz sprawdzian": the next attempt starts from it.
      await view.click(view.$("[data-lesson-check-retake]"));
      await view.waitFor("[data-lesson-check-grade]");
      const row = [...view.container.querySelectorAll("label")].find((l) => l.textContent?.includes("Alpha"));
      await view.click(row?.querySelector("input"));
      await view.click(view.$("[data-lesson-check-grade]"));
      await view.click(view.$("[data-lesson-check-continue]"));
      await view.waitFor("[data-open-step]");
      for (let i = 0; i < 10 && view.$<HTMLTextAreaElement>("[data-open-text]")?.value === ""; i += 1) await view.tick();
      assert.equal(view.$<HTMLTextAreaElement>("[data-open-text]")?.value, "Half a thought");
    } finally {
      await view.unmount();
    }
  });

  it("rejected: one primary action, and leaving is Pomiń zadanie", async () => {
    const view = await mount({ submitOpen: "rejected" });
    try {
      await view.toOpenTask();
      await view.type("buy now");
      await view.click(view.$("[data-open-send]"));
      await view.waitFor("[data-open-result='rejected']");
      assert.equal(view.container.querySelectorAll("[data-open-revise]").length, 1);
      assert.equal(view.$("[data-open-revise]")?.getAttribute("data-variant"), "default", "the primary");
      const leave = view.$("[data-lesson-check-done], [data-lesson-check-next]");
      assert.ok(leave, "the way on");
      assert.equal(leave.getAttribute("data-variant"), "outline", "not a second primary");
      const done = view.$("[data-lesson-check-done]");
      if (done) assert.equal(done.textContent?.trim(), "Skip this task");
      const section = view.$("[data-open-result]")!;
      assert.equal(section.getAttribute("aria-live"), null, "no live section: the focused heading is announced");
    } finally {
      await view.unmount();
    }
  });

  it("a correction survives closing: Popraw odpowiedź brings the edit back, scoped to its attempt", async () => {
    const store = createMemoryAnswerStore();
    const previous: TestAnswers = {
      q1: { type: "mcq", selectedIds: ["q1b"] },
      o1: { type: "open", text: "Old answer" },
    };
    const view = await mount({
      store,
      check: { attemptCount: 1, latestSubmissionId: "s0", openStatus: "revision" },
      reads: [state("revision", openResult("revision", { sellerComment: "Add the range." }), previous)],
      submitOpen: "needs_review",
    });
    const field = () => view.$<HTMLTextAreaElement>("[data-open-text]");
    try {
      await view.click(view.$("[data-lesson-check-open-action='revise']"));
      await view.waitFor("[data-open-revising]");
      // A correction: the field right under the comment, the criteria under the field.
      const criteria = view.$("[data-open-criteria]");
      assert.ok(criteria, "criteria still shown");
      assert.ok(field()!.compareDocumentPosition(criteria!) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING);
      // History open, then an edit, then the view closes before sending.
      view.$<HTMLDetailsElement>("[data-open-closed-answers]")!.open = true;
      await view.type("Old answer, plus the range.");
      await view.tick();
      const drafts = await storedOpen(store);
      assert.equal(drafts?.["o1@s1"], "Old answer, plus the range.", "kept under the attempt it corrects");
      assert.equal(drafts?.o1, undefined, "never as a first-attempt draft");
      await view.click(view.$("[data-lesson-check-close]"));
      await view.waitFor("[data-lesson-check-open-action='revise']");
      await view.click(view.$("[data-lesson-check-open-action='revise']"));
      await view.waitFor("[data-open-revising]");
      for (let i = 0; i < 10 && field()?.value !== "Old answer, plus the range."; i += 1) await view.tick();
      assert.equal(field()?.value, "Old answer, plus the range.", "the edit came back");
      assert.equal(view.$<HTMLButtonElement>("[data-open-send]")!.disabled, false);
      // The submitted text stays the baseline: back to it (plus spaces) is no change.
      await view.type("  Old answer ");
      assert.equal(view.$<HTMLButtonElement>("[data-open-send]")!.disabled, true, "whitespace is no change");
      assert.ok(view.$("[data-open-unchanged]"));
      await view.type("Old answer, plus the range and Sum.");
      await view.click(view.$("[data-open-send]"));
      assert.equal(view.calls.submits.length, 1);
      assert.ok(view.calls.submits[0]!.token, "through the attempt's Turnstile gate");
      assert.deepEqual(view.calls.submits[0]!.answers, {
        q1: { type: "mcq", selectedIds: ["q1b"] },
        o1: { type: "open", text: "Old answer, plus the range and Sum." },
      });
      await view.waitFor("[data-open-result='waiting_author']");
      await view.tick();
      const after = await storedOpen(store);
      assert.equal(after?.["o1@s1"], undefined, "spent by the sent correction");
      assert.equal(after?.o1, undefined);
    } finally {
      await view.unmount();
    }
  });

  it("a restored correction never overwrites what the learner typed first", async () => {
    const store = createMemoryAnswerStore();
    const { answerStoreKey } = await import("./answer-store.ts");
    const { checkVersion } = await import("./inline.ts");
    const key = answerStoreKey({ learnerId: "learner-1", testId: "c1", version: checkVersion(TEST) });
    // A slow store: the read answers after the learner has typed.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await store.set(key, { answers: {}, attemptCount: 1, open: { "o1@s1": "Stale correction" } });
    let hold = false;
    const slow: typeof store = {
      get: async (k) => {
        if (hold) await gate;
        return store.get(k);
      },
      set: (k, v) => store.set(k, v),
      clear: (k) => store.clear(k),
    };
    const view = await mount({
      store: slow,
      check: { attemptCount: 1, latestSubmissionId: "s0", openStatus: "revision" },
      reads: [state("revision", openResult("revision"), { o1: { type: "open", text: "Old" } })],
    });
    try {
      hold = true;
      await view.click(view.$("[data-lesson-check-open-action='revise']"));
      await view.waitFor("[data-open-revising]");
      await view.type("Fresh typing");
      release();
      for (let i = 0; i < 5; i += 1) await view.tick();
      assert.equal(view.$<HTMLTextAreaElement>("[data-open-text]")?.value, "Fresh typing");
    } finally {
      release();
      await view.unmount();
    }
  });

  it("Popraw odpowiedź lists the closed answers read-only and collapsed", async () => {
    const view = await mount({
      check: { attemptCount: 1, latestSubmissionId: "s0", openStatus: "revision" },
      reads: [state("revision", openResult("revision"), { q1: { type: "mcq", selectedIds: ["q1b"] }, o1: { type: "open", text: "Old" } })],
    });
    try {
      await view.click(view.$("[data-lesson-check-open-action='revise']"));
      await view.waitFor("[data-open-closed-answers]");
      const list = view.$<HTMLDetailsElement>("[data-open-closed-answers]")!;
      assert.equal(list.open, false, "collapsed");
      assert.ok(list.textContent?.includes("Question q1"));
      assert.ok(list.textContent?.includes("Beta"), "the answer given");
      assert.equal(list.querySelectorAll("input, textarea, select").length, 0, "read-only");
    } finally {
      await view.unmount();
    }
  });

  it("Zobacz wynik on a graded attempt starts no challenge", async () => {
    const view = await mount({
      check: { attemptCount: 1, latestSubmissionId: "s0", openStatus: "graded" },
      reads: [state("graded", GRADED, { q1: { type: "mcq", selectedIds: ["q1a"] }, o1: { type: "open", text: "Refresh." } })],
    });
    try {
      await view.click(view.$("[data-lesson-check-open-action='view']"));
      await view.waitFor("[data-open-result='graded']");
      await view.tick();
      assert.deepEqual(view.calls.reads, ["s0"]);
      assert.equal(view.calls.starts, 0, "viewing needs no StartTestAttempt");
    } finally {
      await view.unmount();
    }
  });

  it("Popraw odpowiedź lists an unanswered closed question as bez odpowiedzi", async () => {
    const view = await mount({
      check: { attemptCount: 1, latestSubmissionId: "s0", openStatus: "revision" },
      reads: [state("revision", openResult("revision"), { o1: { type: "open", text: "Old" } })],
    });
    try {
      await view.click(view.$("[data-lesson-check-open-action='revise']"));
      await view.waitFor("[data-open-closed-answers]");
      const list = view.$<HTMLDetailsElement>("[data-open-closed-answers]")!;
      assert.equal(list.querySelectorAll("li").length, 1, "the unanswered question is listed");
      assert.ok(list.querySelector("li[data-question-id='q1']") != null, "q1 is the row");
      assert.ok(list.textContent?.includes("no answer"), "shown as no answer");
      assert.ok(list.querySelector("summary")?.textContent?.includes("(1)"), "and counted");
    } finally {
      await view.unmount();
    }
  });

  it("StrictMode, resuming a pending attempt: polling ends with the view", async () => {
    const view = await mount({
      strict: true,
      check: { attemptCount: 1, latestSubmissionId: "s0", openStatus: "pending" },
      reads: [state("pending", openResult("pending"), { o1: { type: "open", text: "Refresh." } })],
    });
    await view.click(view.$("[data-lesson-check-open-action='view']"));
    await view.waitFor("[data-open-result='checking']");
    await view.unmount();
    // The poller's pace is the server's 1 s: two waits would read twice more.
    await new Promise((resolve) => setTimeout(resolve, 300));
    const atClose = view.calls.reads.length;
    await new Promise((resolve) => setTimeout(resolve, 2500));
    assert.equal(view.calls.reads.length, atClose, "no read after the view closed (StrictMode's first session leaked a poller)");
  });

  it("the card shows no percent until the open task is marked", async () => {
    const waiting = await mount({
      check: { attemptCount: 1, latestSubmissionId: "s0", latestScorePercent: 33, openStatus: "needs_review" },
    });
    try {
      await waiting.waitFor("[data-lesson-check-open]");
      assert.equal(waiting.$("[data-lesson-check-latest]"), null, "no 33% while it waits");
    } finally {
      await waiting.unmount();
    }
    const graded = await mount({
      check: { attemptCount: 1, latestSubmissionId: "s0", latestScorePercent: 67, openStatus: "graded" },
    });
    try {
      await graded.waitFor("[data-lesson-check-latest]");
      assert.ok(graded.$("[data-lesson-check-latest]")?.textContent?.includes("67"));
    } finally {
      await graded.unmount();
    }
  });
});

describe("useOpenTask: a remount gets a session seeded from the old one", { timeout: 30_000 }, () => {
  const QUESTION = TEST.questions[1]!;

  /** The hook inside `<Activity>`: hiding it cleans up its effects (the session is disposed), showing it again remounts them. */
  async function probe(submitOpen: OpenAnswerStatus) {
    const { useOpenTask } = await import("./useOpenTask.ts");
    const container = dom.window.document.getElementById("root")!;
    const root = createRoot(container);
    const seen: { state?: import("./open-answer.ts").OpenTaskState; session?: import("./open-answer.ts").OpenTaskSession } = {};
    let submits = 0;
    let reads = 0;
    function Probe() {
      const [state, session] = useOpenTask({
        question: QUESTION,
        submit: async (answers) => {
          submits += 1;
          return {
            submission: { id: `s${submits}`, scorePercent: 25, passed: false, durationMs: 1, createdAt: new Date() },
            results: [{ questionId: "o1", correct: false, points: 0, open: openResult(submitOpen) }],
            settled: submitOpen !== "pending",
            retryAfterSeconds: 0,
          };
        },
        read: async () => {
          reads += 1;
          return state0(submitOpen);
        },
        // Polling, if any, never waits on a real timer.
        sleep: async () => {},
      });
      seen.state = state;
      seen.session = session;
      return null;
    }
    const render = (hidden: boolean) =>
      React.act(async () =>
        root.render(<React.Activity mode={hidden ? "hidden" : "visible"}><Probe /></React.Activity>),
      );
    await render(false);
    return {
      seen,
      counts: () => ({ submits, reads }),
      remount: async () => {
        await render(true);
        await render(false);
        await React.act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
      },
      unmount: () => React.act(async () => root.unmount()),
    };
  }
  const state0 = (status: OpenAnswerStatus) => state(status, openResult(status), { o1: { type: "open", text: "Refresh." } });

  it("after a send: the result again, not an empty field", async () => {
    const p = await probe("graded");
    try {
      await React.act(async () => p.seen.session!.setText("Refresh the table."));
      await React.act(async () => p.seen.session!.send());
      assert.equal(p.seen.state!.screen, "graded");
      const before = p.seen.session!;
      await p.remount();
      assert.ok(p.seen.session !== before, "a new session");
      assert.equal(p.seen.session!.isDisposed(), false);
      assert.equal(p.seen.state!.screen, "graded", "the result screen again");
      assert.equal(p.seen.state!.text, "Refresh the table.");
      assert.equal(p.seen.state!.submission?.id, "s1");
      assert.deepEqual(p.counts(), { submits: 1, reads: 0 }, "nothing sent or read again");
    } finally {
      await p.unmount();
    }
  });

  it("while editing: the typed text again", async () => {
    const p = await probe("graded");
    try {
      await React.act(async () => p.seen.session!.setText("Half typed"));
      await p.remount();
      assert.equal(p.seen.state!.screen, "edit");
      assert.equal(p.seen.state!.text, "Half typed");
    } finally {
      await p.unmount();
    }
  });

  it("while revising: the field again with the edited text, still a revise", async () => {
    const p = await probe("rejected");
    try {
      await React.act(async () => p.seen.session!.setText("buy now"));
      await React.act(async () => p.seen.session!.send());
      assert.equal(p.seen.state!.screen, "rejected");
      await React.act(async () => {
        p.seen.session!.revise();
        p.seen.session!.setText("A real answer");
      });
      await p.remount();
      assert.equal(p.seen.state!.screen, "edit");
      assert.equal(p.seen.state!.revising, true, "the closed answers still go again");
      assert.equal(p.seen.state!.text, "A real answer");
    } finally {
      await p.unmount();
    }
  });
});
