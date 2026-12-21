import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { JSDOM } from "jsdom";
import type { CaptchaRequest, CaptchaSolver } from "./attempt.ts";
import type { CourseDataSource, Lesson, Test } from "./types.ts";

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
let CourseError: typeof import("./types.ts").CourseError;
let createMemoryAnswerStore: typeof import("./answer-store.ts").createMemoryAnswerStore;

before(async () => {
  React = await import("react");
  createRoot = (await import("react-dom/client")).createRoot;
  PanelCourse = (await import("./PanelCourse.tsx")).PanelCourse;
  sampleCourse = (await import("./fixtures.ts")).sampleCourse;
  CourseError = (await import("./types.ts")).CourseError;
  createMemoryAnswerStore = (await import("./answer-store.ts")).createMemoryAnswerStore;
});

const never = new Proxy({}, { get: () => () => new Promise(() => {}) }) as CourseDataSource;

const mcq = (id: string, labels: [string, string]) => ({
  id,
  prompt: `Question ${id}`,
  points: 1,
  config: {
    type: "mcq" as const,
    multiple: false,
    choices: [
      { id: `${id}a`, label: labels[0] },
      { id: `${id}b`, label: labels[1] },
    ],
  },
});

type Gate = { attemptTokenRequired?: boolean; captchaEnforced?: boolean; captchaContext?: string };

type Calls = {
  solved: CaptchaRequest[];
  starts: Array<{ testId: string; turnstile: string; key: string }>;
  feedback: Array<{ questionId: string; args: number; token?: string }>;
  submits: Array<{ testId: string; args: number; token?: string; answers: unknown }>;
};

async function mount(options: {
  item: "lesson" | "test";
  gate?: Gate;
  /** Each challenge in turn; the last repeats. Unset: the web solver of the player. */
  solver?: Array<string | Error> | null;
  /** Each start in turn; the last repeats. */
  starts?: Array<string | Error>;
  /** Thrown by the first N submits. */
  submitErrors?: Error[];
  feedbackErrors?: Error[];
  /** The lesson places q1 in its text. */
  inline?: boolean;
  version?: string;
  store?: import("./answer-store.ts").AnswerStore;
}) {
  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);
  const calls: Calls = { solved: [], starts: [], feedback: [], submits: [] };
  const course = sampleCourse({ resumeItemId: options.item === "lesson" ? "l2" : "t1" });
  const gate = options.gate ?? {};
  const lesson: Lesson = {
    id: "l2",
    sectionId: "m1",
    title: "Pivot tables",
    description: "",
    contentHtml: "<p>Intro</p>",
    attachments: [],
    completed: true,
    positionSeconds: 0,
    myRating: 0,
    averageRating: 0,
    ratingCount: 0,
    next: { id: "l3", kind: "lesson" },
    check: { testId: "c1", title: "Lesson check", questionCount: 2, attemptCount: 0, ...gate, version: options.version },
    body: options.inline
      ? [
          { kind: "html", html: "<p>Intro</p>" },
          { kind: "question", questionId: "q1" },
          { kind: "html", html: "<p>More</p>" },
        ]
      : undefined,
  };
  const test = (id: string): Test => ({
    id,
    title: `Test ${id}`,
    description: "",
    gating: false,
    passThresholdPercent: 50,
    attemptsAllowed: 0,
    attemptCount: 0,
    bestScorePercent: 0,
    passed: false,
    questions: [mcq("q1", ["Alpha", "Beta"]), mcq("q2", ["Gamma", "Delta"])],
    ...gate,
    version: options.version,
  });
  const submitErrors = [...(options.submitErrors ?? [])];
  const feedbackErrors = [...(options.feedbackErrors ?? [])];
  const starts = options.starts ?? ["bat_1", "bat_2", "bat_3"];
  const source = {
    ...never,
    getCourse: async () => course,
    getLesson: async () => lesson,
    listQuestions: async () => [],
    listSubmissions: async () => ({ submissions: [], bestScorePercent: 0, attemptCount: 0 }),
    saveProgress: async (input: { completed: boolean }) => ({
      completed: input.completed,
      completedLessons: 2,
      progressPercent: 50,
    }),
    getTest: async (id: string) => test(id),
    startTestAttempt: async (testId: string, turnstile: string, key: string) => {
      calls.starts.push({ testId, turnstile, key });
      const next = starts[Math.min(calls.starts.length - 1, starts.length - 1)]!;
      if (next instanceof Error) throw next;
      return { attemptToken: next, expiresAt: new Date(Date.now() + 2 * 3600_000) };
    },
    getAnswerFeedback: async (...args: unknown[]) => {
      const [, questionId, , extra] = args as [string, string, unknown, { attemptToken?: string }?];
      calls.feedback.push({ questionId, args: args.length, token: extra?.attemptToken });
      const error = feedbackErrors.shift();
      if (error) throw error;
      return { correct: true, explanation: "" };
    },
    submitTest: async (...args: unknown[]) => {
      const [testId, answers, , extra] = args as [string, unknown, number, { attemptToken?: string }?];
      calls.submits.push({ testId, answers, args: args.length, token: extra?.attemptToken });
      const error = submitErrors.shift();
      if (error) throw error;
      return { submission: { id: "s1", scorePercent: 100, passed: true, durationMs: 1 }, results: [] };
    },
  } as unknown as CourseDataSource;
  const solutions = options.solver;
  const solver: CaptchaSolver | undefined =
    solutions === null || solutions === undefined
      ? undefined
      : async (request) => {
          calls.solved.push(request);
          const next = solutions[Math.min(calls.solved.length - 1, solutions.length - 1)]!;
          if (next instanceof Error) throw next;
          return next;
        };
  const tick = () => React.act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  await React.act(async () =>
    root.render(
      <PanelCourse
        dataSource={source}
        initialCourse={course}
        itemId={options.item === "lesson" ? "l2" : "t1"}
        onItemChange={() => {}}
        locale="en"
        accessId="learner-1"
        answerStore={options.store ?? createMemoryAnswerStore()}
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
  const choose = async (label: string, scope: ParentNode = container) => {
    const row = [...scope.querySelectorAll("label")].find((entry) => entry.textContent?.includes(label));
    await click(row?.querySelector("input"));
  };
  const startCheck = async () => {
    await click($("[data-lesson-check-start]"));
    for (let i = 0; i < 20 && $("[data-lesson-check-progress]") == null; i += 1) await tick();
    assert.ok($("[data-lesson-check-progress]"), "the runner loaded");
  };
  const submitForm = async () => {
    await React.act(async () => void container.querySelector("form")!.requestSubmit());
    await tick();
    await tick();
  };
  const unmount = () => React.act(async () => root.unmount());
  return { container, calls, $, click, choose, startCheck, submitForm, tick, unmount };
}

const ENFORCE: Gate = { attemptTokenRequired: true, captchaEnforced: true, captchaContext: "lms_abc" };
const SOFT: Gate = { attemptTokenRequired: true, captchaEnforced: false, captchaContext: "lms_abc" };

describe("Turnstile on tests", () => {
  it("lesson check, enforced: one challenge at the start, its token on every answer and the submit", async () => {
    const view = await mount({ item: "lesson", gate: ENFORCE, solver: ["ts-1"] });
    try {
      await view.startCheck();
      // The challenge runs while the learner reads question 1.
      assert.equal(view.calls.solved.length, 1);
      assert.equal(view.calls.solved[0]!.captchaContext, "lms_abc");
      assert.equal(view.calls.solved[0]!.testId, "c1");
      assert.deepEqual(view.calls.starts.map((s) => [s.testId, s.turnstile]), [["c1", "ts-1"]]);
      assert.equal(view.calls.starts[0]!.key, view.calls.solved[0]!.attempt, "the attempt id is the idempotency key");

      await view.choose("Alpha");
      await view.click(view.$("[data-lesson-check-grade]"));
      await view.click(view.$("[data-lesson-check-continue]"));
      await view.choose("Gamma");
      await view.click(view.$("[data-lesson-check-grade]"));
      await view.click(view.$("[data-lesson-check-continue]"));
      assert.deepEqual(view.calls.feedback.map((f) => f.token), ["bat_1", "bat_1"]);
      assert.equal(view.calls.submits.length, 1);
      assert.equal(view.calls.submits[0]!.token, "bat_1");
      assert.equal(view.calls.solved.length, 1, "one challenge for the whole attempt");
    } finally {
      await view.unmount();
    }
  });

  it("module test, enforced: the submit carries the token and retries once after captcha_required", async () => {
    const view = await mount({
      item: "test",
      gate: ENFORCE,
      solver: ["ts-1", "ts-2"],
      submitErrors: [new CourseError("captcha_required")],
    });
    try {
      assert.equal(view.calls.solved.length, 0, "no challenge before the first answer");
      await view.choose("Alpha");
      await view.tick();
      assert.equal(view.calls.solved.length, 1, "the first answer starts the challenge");
      await view.submitForm();
      assert.deepEqual(view.calls.submits.map((s) => s.token), ["bat_1", "bat_2"]);
      assert.equal(view.calls.solved.length, 2, "a new challenge for the retry");
      assert.ok(view.$("[data-test-result]"), "the retry was stored");
    } finally {
      await view.unmount();
    }
  });

  it("enforced: a refused challenge keeps the answers, explains, and the retry goes through", async () => {
    const view = await mount({
      item: "test",
      gate: ENFORCE,
      // The first fails silently (started by the first answer), the second at the submit.
      solver: [new CourseError("captcha_invalid"), new CourseError("captcha_invalid"), "ts-3"],
    });
    try {
      await view.choose("Beta");
      await view.submitForm();
      assert.equal(view.calls.submits.length, 0, "nothing is sent without a token");
      const alert = view.container.querySelector("form [role=alert]");
      assert.match(alert?.textContent ?? "", /could not confirm it is you\. Your answers are kept/);
      const chosen = [...view.container.querySelectorAll<HTMLInputElement>('[data-question-id="q1"] input')];
      assert.deepEqual(chosen.map((input) => input.checked), [false, true], "the answer is still there");
      await view.submitForm();
      assert.equal(view.calls.submits.length, 1);
      assert.equal(view.calls.submits[0]!.token, "bat_1");
      assert.deepEqual((view.calls.submits[0]!.answers as Record<string, unknown>).q1, {
        type: "mcq",
        selectedIds: ["q1b"],
      });
    } finally {
      await view.unmount();
    }
  });

  it("enforced: an outage keeps the answers and offers a retry", async () => {
    const view = await mount({
      item: "test",
      gate: ENFORCE,
      solver: ["ts-1"],
      starts: [new CourseError("unavailable"), new CourseError("unavailable"), "bat_9"],
    });
    try {
      await view.choose("Alpha");
      await view.submitForm();
      assert.equal(view.calls.submits.length, 0);
      assert.match(view.container.querySelector("form [role=alert]")?.textContent ?? "", /./);
      await view.submitForm();
      assert.equal(view.calls.submits[0]!.token, "bat_9");
      assert.equal(view.calls.solved.length, 1, "the solved token is sent again, no new challenge");
    } finally {
      await view.unmount();
    }
  });

  it("soft: a failed challenge goes on without a token", async () => {
    const view = await mount({ item: "lesson", gate: SOFT, solver: [new CourseError("captcha_invalid")] });
    try {
      await view.startCheck();
      await view.choose("Alpha");
      await view.click(view.$("[data-lesson-check-grade]"));
      assert.ok(view.$("[data-lesson-check-verdict]"), "graded");
      assert.deepEqual(view.calls.feedback.map((f) => [f.token, f.args]), [[undefined, 3]]);
      assert.equal(view.$("[data-lesson-check-grade-bar] [role=alert]"), null);
    } finally {
      await view.unmount();
    }
  });

  it("an older server without the fields works as before: no challenge, no token", async () => {
    const view = await mount({ item: "lesson", solver: ["ts-1"] });
    try {
      await view.startCheck();
      await view.choose("Alpha");
      await view.click(view.$("[data-lesson-check-grade]"));
      assert.equal(view.calls.solved.length, 0);
      assert.equal(view.calls.starts.length, 0);
      assert.deepEqual(view.calls.feedback.map((f) => f.args), [3], "the call has its old shape");
    } finally {
      await view.unmount();
    }
  });

  it("inline card: the first Check waits for the token; a failure keeps the draft and the stored answers", async () => {
    const store = createMemoryAnswerStore();
    const view = await mount({
      item: "lesson",
      gate: ENFORCE,
      inline: true,
      version: "5",
      store,
      solver: [new CourseError("captcha_invalid"), new CourseError("captcha_invalid"), "ts-3"],
    });
    try {
      const card = () => view.$('[data-inline-question="q1"]')!;
      assert.ok(card(), "the card shows");
      await view.choose("Alpha", card());
      await view.click(card().querySelector("[data-inline-grade]"));
      assert.equal(view.calls.feedback.length, 0, "no answer without a token");
      assert.match(card().querySelector("[role=alert]")?.textContent ?? "", /Your answers are kept/);
      assert.equal(card().querySelector<HTMLInputElement>("input")!.checked, true, "the draft stays");
      await view.click(card().querySelector("[data-inline-grade]"));
      assert.deepEqual(view.calls.feedback.map((f) => f.token), ["bat_1"]);
      assert.equal(card().getAttribute("data-inline-state"), "correct");
      // The server's version keys the kept answers.
      const kept = await store.get("bitsnap-course-check:learner-1:c1:v5");
      assert.ok(kept?.answers.q1, "kept under the server version");
    } finally {
      await view.unmount();
    }
  });

  it("the end card continues the inline attempt: one challenge for both", async () => {
    const view = await mount({ item: "lesson", gate: ENFORCE, inline: true, solver: ["ts-1", "ts-2"] });
    try {
      const card = view.$('[data-inline-question="q1"]')!;
      await view.choose("Alpha", card);
      await view.click(card.querySelector("[data-inline-grade]"));
      await view.startCheck();
      await view.choose("Gamma");
      await view.click(view.$("[data-lesson-check-grade]"));
      await view.click(view.$("[data-lesson-check-continue]"));
      assert.deepEqual(view.calls.feedback.map((f) => f.token), ["bat_1", "bat_1"]);
      assert.deepEqual(view.calls.submits.map((s) => s.token), ["bat_1"]);
      assert.equal(view.calls.solved.length, 1);
    } finally {
      await view.unmount();
    }
  });

  it("the web solver frames lms_test_start invisibly and opens a sheet only when a click is needed", async () => {
    const view = await mount({ item: "lesson", gate: ENFORCE, solver: null });
    try {
      await view.startCheck();
      const frame = () => view.$<HTMLIFrameElement>("[data-course-captcha] iframe");
      for (let i = 0; i < 20 && frame() == null; i += 1) await view.tick();
      assert.ok(frame(), "the challenge is framed");
      const src = new URL(frame()!.src);
      assert.equal(src.origin, "https://bitsnap.pl");
      assert.equal(src.pathname, "/challenge");
      assert.equal(src.searchParams.get("action"), "lms_test_start");
      assert.equal(src.searchParams.get("origin"), "https://course.test");
      assert.equal(src.searchParams.get("formContext"), "lms_abc");
      const attempt = src.searchParams.get("attempt")!;
      assert.match(attempt, /^[A-Za-z0-9]{16}$/);
      assert.equal(view.$("[data-course-captcha]")!.getAttribute("data-course-captcha"), "silent");
      assert.ok(frame()!.className.includes("h-0"), "no space until interactive");
      assert.equal(view.$("[role=dialog]"), null);

      const post = async (data: Record<string, unknown>) => {
        await React.act(async () => {
          dom.window.dispatchEvent(
            new dom.window.MessageEvent("message", {
              origin: "https://bitsnap.pl",
              source: frame()!.contentWindow,
              data: { type: "bitsnap:turnstile", action: "lms_test_start", formContext: "lms_abc", attempt, ...data },
            }),
          );
        });
        await view.tick();
      };
      // Another form's message is ignored.
      await post({ attempt: "other", interactive: true });
      assert.equal(view.$("[role=dialog]"), null);
      await post({ interactive: true });
      const dialog = view.$("[role=dialog]")!;
      assert.ok(dialog, "the sheet opens");
      assert.match(dialog.textContent ?? "", /Confirm it is you/);
      assert.equal(frame()!.className.includes("h-0"), false);
      await post({ token: "ts-web" });
      await view.tick();
      assert.deepEqual(view.calls.starts.map((s) => [s.turnstile, s.key]), [["ts-web", attempt]]);
      assert.equal(view.$("[data-course-captcha]"), null, "the sheet closes with the token");
    } finally {
      await view.unmount();
    }
  });
});
