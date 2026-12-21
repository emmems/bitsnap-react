import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { JSDOM } from "jsdom";
import type { CaptchaSolver } from "./attempt.ts";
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
};

async function mount(options: {
  check?: Partial<LessonCheck>;
  /** What each submit returns for the open task. */
  submitOpen?: OpenAnswerStatus;
  /** Each read in turn; the last repeats. */
  reads?: TestSubmissionState[];
  store?: import("./answer-store.ts").AnswerStore;
  lessonCompleted?: boolean;
}) {
  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);
  const calls: Calls = { submits: [], reads: [], progress: [] };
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
    startTestAttempt: async () => ({ attemptToken: "bat_1", expiresAt: new Date(Date.now() + 3600_000) }),
    getAnswerFeedback: async () => ({ correct: true, explanation: "" }),
    submitTest: async (...args: unknown[]) => {
      const [, answers, , extra] = args as [string, TestAnswers, number, { attemptToken?: string }?];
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
  await React.act(async () =>
    root.render(
      <PanelCourse
        dataSource={source}
        initialCourse={course}
        itemId="l2"
        onItemChange={() => {}}
        locale="en"
        accessId="learner-1"
        answerStore={answerStore}
        captchaSolver={solver}
      />,
    ),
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
  return { container, calls, $, click, waitFor, type, toOpenTask, unmount, tick, answerStore };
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
      await view.type("Old answer, plus the range.");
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
