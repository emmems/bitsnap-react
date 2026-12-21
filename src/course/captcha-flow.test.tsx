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
let setSheetLoader: typeof import("./CourseCaptcha.tsx").setSheetLoader;
let CourseViewProvider: typeof import("./context.tsx").CourseViewProvider;
let useTestAttempt: typeof import("./useTestAttempt.ts").useTestAttempt;

before(async () => {
  setSheetLoader = (await import("./CourseCaptcha.tsx")).setSheetLoader;
  React = await import("react");
  createRoot = (await import("react-dom/client")).createRoot;
  PanelCourse = (await import("./PanelCourse.tsx")).PanelCourse;
  sampleCourse = (await import("./fixtures.ts")).sampleCourse;
  CourseError = (await import("./types.ts")).CourseError;
  createMemoryAnswerStore = (await import("./answer-store.ts")).createMemoryAnswerStore;
  CourseViewProvider = (await import("./context.tsx")).CourseViewProvider;
  useTestAttempt = (await import("./useTestAttempt.ts")).useTestAttempt;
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
  /** The course theme (brand colours). */
  theme?: { colors?: { brand?: string; brandDark?: string } };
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
  const answerStore = options.store ?? createMemoryAnswerStore();
  const render = (captchaSolver: CaptchaSolver | undefined) =>
    React.act(async () =>
      root.render(
        <PanelCourse
          dataSource={source}
          initialCourse={course}
          itemId={options.item === "lesson" ? "l2" : "t1"}
          onItemChange={() => {}}
          locale="en"
          accessId="learner-1"
          answerStore={answerStore}
          captchaSolver={captchaSolver}
          theme={options.theme as never}
        />,
      ),
    );
  await render(solver);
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
  /** The sheet is portalled to the body: look in the whole document. */
  const $doc = <T extends HTMLElement = HTMLElement>(selector: string) =>
    dom.window.document.querySelector<T>(selector);
  const frame = () => $doc<HTMLIFrameElement>("[data-course-captcha] iframe");
  const waitForFrame = async () => {
    for (let i = 0; i < 20 && frame() == null; i += 1) await tick();
    assert.ok(frame(), "the challenge is framed");
    return new URL(frame()!.src).searchParams.get("attempt")!;
  };
  /** What the challenge page posts: right origin and frame unless overridden. */
  const post = async (
    data: Record<string, unknown>,
    from: { origin?: string; source?: unknown } = {},
  ) => {
    const attempt = new URL(frame()!.src).searchParams.get("attempt")!;
    await React.act(async () => {
      dom.window.dispatchEvent(
        new dom.window.MessageEvent("message", {
          origin: from.origin ?? "https://bitsnap.pl",
          source: ("source" in from ? from.source : frame()!.contentWindow) as MessageEventSource | null,
          data: { type: "bitsnap:turnstile", action: "lms_test_start", formContext: "lms_abc", attempt, ...data },
        }),
      );
    });
    await tick();
  };
  const press = async (key: string) => {
    await React.act(async () => {
      dom.window.document.dispatchEvent(
        new dom.window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
      );
    });
    await tick();
  };
  return { container, calls, $, $doc, click, choose, startCheck, submitForm, tick, unmount, render, frame, waitForFrame, post, press };
}

const ENFORCE: Gate = { attemptTokenRequired: true, captchaEnforced: true, captchaContext: "lms_abc" };
const SOFT: Gate = { attemptTokenRequired: true, captchaEnforced: false, captchaContext: "lms_abc" };

describe("Turnstile on tests", { timeout: 30_000 }, () => {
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
      assert.ok(view.$("[data-lesson-check-grade-bar] [role=alert]") == null);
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
      const frame = view.frame;
      await view.waitForFrame();
      const src = new URL(frame()!.src);
      assert.equal(src.origin, "https://bitsnap.pl");
      assert.equal(src.pathname, "/challenge");
      assert.equal(src.searchParams.get("action"), "lms_test_start");
      assert.equal(src.searchParams.get("origin"), "https://course.test");
      assert.equal(src.searchParams.get("formContext"), "lms_abc");
      const attempt = src.searchParams.get("attempt")!;
      assert.match(attempt, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      assert.equal(view.$doc("[data-course-captcha]")!.getAttribute("data-course-captcha"), "silent");
      assert.ok(frame()!.className.includes("h-0"), "no space until interactive");
      assert.ok(view.$doc("[role=dialog]") == null);
      assert.ok(view.container.querySelector("[data-course-captcha]") == null, "portalled out of the course layout");

      const post = view.post;
      // Another form's message is ignored.
      await post({ attempt: "other", interactive: true });
      assert.ok(view.$doc("[role=dialog]") == null);
      await post({ interactive: true });
      // Opening the check prepared the challenge; nobody answered yet: no dialog.
      assert.ok(view.$doc("[role=dialog]") == null, "no sheet before an answer waits");
      await view.choose("Alpha");
      await view.click(view.$("[data-lesson-check-grade]"));
      const dialog = view.$doc("[role=dialog]")!;
      assert.ok(dialog, "the sheet opens once the answer waits");
      assert.match(dialog.textContent ?? "", /Confirm it is you/);
      assert.equal(frame()!.className.includes("h-0"), false);
      await post({ token: "ts-web" });
      await view.tick();
      assert.deepEqual(view.calls.starts.map((s) => [s.turnstile, s.key]), [["ts-web", attempt]]);
      assert.ok(view.$doc("[data-course-captcha]") == null, "the sheet closes with the token");
    } finally {
      await view.unmount();
    }
  });

  it("ignores a message from another origin, and from the right origin but another frame", async () => {
    const view = await mount({ item: "lesson", gate: ENFORCE, solver: null });
    try {
      await view.startCheck();
      await view.waitForFrame();
      await view.post({ token: "ts-evil" }, { origin: "https://evil.test" });
      await view.post({ interactive: true }, { origin: "https://evil.test" });
      await view.post({ token: "ts-other-frame" }, { source: dom.window });
      await view.post({ interactive: true }, { source: null });
      assert.equal(view.calls.starts.length, 0, "no token was taken");
      assert.ok(view.$doc("[role=dialog]") == null, "no sheet was opened");
      await view.post({ token: "ts-ok" });
      assert.deepEqual(view.calls.starts.map((s) => s.turnstile), ["ts-ok"]);
    } finally {
      await view.unmount();
    }
  });

  for (const how of ["the close button", "the backdrop", "Escape"] as const) {
    it(`cancelling the sheet with ${how} keeps the answers and shows the error`, async () => {
      const view = await mount({ item: "test", gate: ENFORCE, solver: null });
      try {
        await view.choose("Beta");
        await view.waitForFrame();
        // The submit waits for the challenge the first answer started.
        await view.submitForm();
        await view.post({ interactive: true });
        assert.ok(view.$doc("[role=dialog]"), "the sheet opens");
        assert.equal(dom.window.document.body.style.overflow, "hidden", "the page does not scroll behind it");
        const dialog = view.$doc("[role=dialog]")!;
        assert.equal(
          dialog.getAttribute("aria-describedby"),
          view.$doc("[data-course-captcha] p")!.id,
          "described by the body text",
        );
        if (how === "the close button") await view.click(view.$doc("[data-course-captcha-close]"));
        else if (how === "the backdrop") await view.click(view.$doc("[data-course-captcha] > [aria-hidden]"));
        else await view.press("Escape");
        assert.ok(view.$doc("[data-course-captcha]") == null, "the sheet closes");
        assert.equal(dom.window.document.body.style.overflow, "", "scroll is restored");
        assert.equal(view.calls.submits.length, 0, "nothing was sent");
        assert.equal(view.calls.starts.length, 0);
        assert.match(
          view.container.querySelector("form [role=alert]")?.textContent ?? "",
          /could not confirm it is you\. Your answers are kept/,
        );
        const chosen = [...view.container.querySelectorAll<HTMLInputElement>('[data-question-id="q1"] input')];
        assert.deepEqual(chosen.map((input) => input.checked), [false, true], "the answer is still there");
      } finally {
        await view.unmount();
      }
    });
  }

  it("keeps Tab inside the open sheet", async () => {
    const view = await mount({ item: "test", gate: ENFORCE, solver: null });
    try {
      await view.choose("Alpha");
      await view.waitForFrame();
      await view.submitForm();
      await view.post({ interactive: true });
      const close = view.$doc<HTMLElement>("[data-course-captcha-close]")!;
      const dialog = view.$doc("[role=dialog]")!;
      // The last tabbable thing in the sheet: the frame, then the help links under it.
      const tabbable = [...dialog.querySelectorAll<HTMLElement>("a[href], button, iframe")];
      const last = tabbable[tabbable.length - 1]!;
      assert.ok(tabbable[0] === close, "the close button is first");
      // jsdom does not tab into a bare frame as a browser does.
      view.frame()!.setAttribute("tabindex", "0");
      const tab = async (shiftKey: boolean) => {
        const event = new dom.window.KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true });
        await React.act(async () => void dom.window.document.dispatchEvent(event));
        return event.defaultPrevented;
      };
      // Focus outside the dialog is pulled in.
      (view.$<HTMLElement>("[data-question-id] input"))!.focus();
      assert.equal(await tab(false), true);
      assert.ok(dom.window.document.activeElement === close, "focus is on the close element");
      // Shift+Tab on the first element wraps to the last; Tab on the last wraps to the first.
      assert.equal(await tab(true), true);
      assert.ok(dom.window.document.activeElement === last, "focus wrapped to the last element");
      assert.equal(await tab(false), true);
      assert.ok(dom.window.document.activeElement === close, "focus is on the close element");
    } finally {
      await view.unmount();
    }
  });

  it("gives up silently after 20 seconds without a word from the page", async () => {
    const view = await mount({ item: "test", gate: ENFORCE, solver: null });
    const real = dom.window.setTimeout;
    const silent: Array<() => void> = [];
    (dom.window as unknown as { setTimeout: unknown }).setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => {
      if (ms === 20_000) {
        silent.push(fn);
        return -1;
      }
      return (real as (...a: unknown[]) => number)(fn, ms, ...rest);
    }) as typeof real;
    try {
      await view.choose("Alpha");
      await view.waitForFrame();
      await view.submitForm();
      assert.equal(silent.length, 1, "one silence timer for the challenge");
      assert.equal(view.calls.submits.length, 0);
      await React.act(async () => silent[0]!());
      await view.tick();
      assert.ok(view.$doc("[data-course-captcha]") == null, "the frame is gone");
      assert.equal(view.calls.submits.length, 0, "nothing is sent without a token");
      assert.match(view.container.querySelector("form [role=alert]")?.textContent ?? "", /./);
      const chosen = [...view.container.querySelectorAll<HTMLInputElement>('[data-question-id="q1"] input')];
      assert.deepEqual(chosen.map((input) => input.checked), [true, false]);
    } finally {
      (dom.window as unknown as { setTimeout: unknown }).setTimeout = real;
      await view.unmount();
    }
  });

  it("a chunk that fails to load fails that challenge as unavailable; the next challenge imports it again", async () => {
    let imports = 0;
    setSheetLoader(() => {
      imports += 1;
      if (imports === 1) return Promise.reject(new Error("Failed to fetch dynamically imported module"));
      return import("./CourseCaptchaSheet.tsx");
    });
    const view = await mount({ item: "test", gate: ENFORCE, solver: null });
    try {
      await view.choose("Alpha");
      for (let i = 0; i < 5; i += 1) await view.tick();
      assert.equal(imports, 1);
      assert.ok(view.frame() == null, "no frame without the chunk");
      await view.submitForm();
      // The submit starts a new challenge, which imports the chunk again.
      assert.equal(await view.waitForFrame().then(() => imports), 2);
      await view.post({ token: "ts-after-retry" });
      assert.equal(view.calls.submits.length, 1);
      assert.equal(view.calls.submits[0]!.token, "bat_1");
      assert.deepEqual(view.calls.starts.map((s) => s.turnstile), ["ts-after-retry"]);
    } finally {
      setSheetLoader();
      await view.unmount();
    }
  });

  it("a new inline solver on every render neither disposes the attempt nor starts a new challenge", async () => {
    const view = await mount({ item: "test", gate: ENFORCE, solver: ["ts-1", "ts-2"] });
    try {
      await view.choose("Alpha");
      assert.equal(view.calls.solved.length, 1);
      const signal = view.calls.solved[0]!.signal;
      for (let i = 0; i < 3; i += 1) {
        await view.render((request) => {
          view.calls.solved.push(request);
          return Promise.resolve(`inline-${i}`);
        });
        await view.tick();
      }
      assert.equal(signal.aborted, false, "the attempt was not disposed");
      assert.equal(view.calls.solved.length, 1, "no new challenge");
      await view.submitForm();
      assert.equal(view.calls.solved.length, 1);
      assert.deepEqual(view.calls.starts.map((s) => s.turnstile), ["ts-1"]);
      assert.deepEqual(view.calls.submits.map((s) => s.token), ["bat_1"]);
    } finally {
      await view.unmount();
    }
  });

  it("focus, then a click on Sprawdź: one challenge, and the sheet only once the answer waits", async () => {
    const view = await mount({ item: "lesson", gate: ENFORCE, inline: true, solver: null });
    try {
      const card = () => view.$('[data-inline-question="q1"]')!;
      // A keyboard user tabs onto the card: the challenge is prepared.
      await React.act(async () => card().querySelector<HTMLInputElement>("input")!.focus());
      const attempt = await view.waitForFrame();
      await view.post({ interactive: true });
      assert.ok(view.$doc("[role=dialog]") == null, "no modal while only tabbing through");
      assert.equal(view.$doc("[data-course-captcha]")!.getAttribute("data-course-captcha"), "silent");
      await view.choose("Alpha", card());
      assert.ok(view.$doc("[role=dialog]") == null, "choosing is not answering yet");
      await view.click(card().querySelector("[data-inline-grade]"));
      assert.ok(view.$doc("[role=dialog]"), "the sheet opens for the waiting answer");
      const frames = dom.window.document.querySelectorAll("[data-course-captcha] iframe");
      assert.equal(frames.length, 1, "one frame");
      assert.equal(new URL(view.frame()!.src).searchParams.get("attempt"), attempt, "the same challenge");
      await view.post({ token: "ts-web" });
      await view.tick();
      assert.deepEqual(view.calls.starts.map((s) => [s.turnstile, s.key]), [["ts-web", attempt]], "exactly one challenge");
      assert.deepEqual(view.calls.feedback.map((f) => f.token), ["bat_1"]);
      assert.equal(card().getAttribute("data-inline-state"), "correct");
    } finally {
      await view.unmount();
    }
  });

  for (const order of ["sheet first", "drawer first"] as const) {
    it(`the sheet over the outline drawer: Escape closes only the sheet, scroll comes back (${order})`, async () => {
      const view = await mount({ item: "test", gate: ENFORCE, solver: null });
      try {
        const body = dom.window.document.body;
        await view.choose("Beta");
        await view.waitForFrame();
        await view.click(view.$("[data-course-drawer-toggle]"));
        assert.ok(view.$("[data-course-drawer]"), "the drawer is open");
        assert.equal(body.style.overflow, "hidden");
        await view.submitForm();
        await view.post({ interactive: true });
        assert.ok(view.$doc("[data-course-captcha] [role=dialog]"), "the sheet is over the drawer");
        if (order === "sheet first") {
          await view.press("Escape");
          assert.ok(view.$doc("[data-course-captcha]") == null, "Escape closed the sheet");
          assert.ok(view.$("[data-course-drawer]"), "and not the drawer");
          assert.equal(body.style.overflow, "hidden", "the drawer still holds the scroll");
          await view.press("Escape");
          assert.ok(view.$("[data-course-drawer]") == null, "the next Escape closes the drawer");
        } else {
          await view.click(view.$("[data-course-drawer-backdrop]"));
          assert.ok(view.$("[data-course-drawer]") == null, "the drawer closed");
          assert.ok(view.$doc("[data-course-captcha] [role=dialog]"), "the sheet stays");
          assert.equal(body.style.overflow, "hidden", "the sheet still holds the scroll");
          await view.click(view.$doc("[data-course-captcha-close]"));
          assert.ok(view.$doc("[data-course-captcha]") == null, "the sheet closed");
        }
        assert.equal(body.style.overflow, "", "scroll is restored");
        assert.equal(view.calls.submits.length, 0, "nothing was sent");
      } finally {
        await view.unmount();
      }
    });
  }

  it("useTestAttempt, enforced: no test yet or no startTestAttempt refuses the call with nothing sent", async () => {
    const container = dom.window.document.getElementById("root")!;
    const root = createRoot(container);
    let solved = 0;
    let calls = 0;
    const runners: Array<ReturnType<typeof useTestAttempt>> = [];
    function Probe({ testId, enforced }: { testId?: string; enforced: boolean }) {
      runners.push(useTestAttempt(testId, { required: true, enforced, captchaContext: "lms_abc" }));
      return null;
    }
    // A custom data source without startTestAttempt, with a solver.
    const view = {
      dataSource: { ...never } as CourseDataSource,
      texts: {} as import("./texts.ts").CourseTexts,
      preview: false,
      captchaSolver: async () => {
        solved += 1;
        return "ts";
      },
    };
    delete (view.dataSource as { startTestAttempt?: unknown }).startTestAttempt;
    try {
      await React.act(async () =>
        root.render(
          <CourseViewProvider value={view}>
            <Probe enforced />
            <Probe testId="c1" enforced />
            <Probe enforced={false} />
          </CourseViewProvider>,
        ),
      );
      const [noTest, noStart, soft] = runners.slice(-3);
      for (const runner of [noTest!, noStart!]) {
        runner.prepare();
        await assert.rejects(
          runner.run(async () => {
            calls += 1;
          }),
          (error: unknown) => error instanceof CourseError && error.code === "captcha_invalid",
        );
      }
      assert.equal(calls, 0, "no answer call");
      // Soft and no test: goes on without a token, as before.
      assert.equal(await soft!.run(async (token) => token ?? "none"), "none");
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.equal(solved, 0, "no challenge without a way to start the attempt");
    } finally {
      await React.act(async () => root.unmount());
    }
  });

  it("closing the view while the challenge is open sends nothing", async () => {
    const view = await mount({ item: "test", gate: ENFORCE, solver: null });
    await view.choose("Alpha");
    await view.waitForFrame();
    await view.submitForm();
    await view.post({ interactive: true });
    await view.unmount();
    await view.tick();
    assert.equal(view.calls.submits.length, 0);
    assert.equal(view.calls.starts.length, 0);
    assert.equal(dom.window.document.body.style.overflow, "", "scroll is restored on unmount");
  });
});

describe("the portalled Turnstile sheet carries the player's CSS scope", { timeout: 30_000 }, () => {
  /** Opens the sheet for a waiting submit; returns the portal's wrapper. */
  const openSheet = async (view: Awaited<ReturnType<typeof mount>>) => {
    await view.choose("Beta");
    await view.waitForFrame();
    await view.submitForm();
    await view.post({ interactive: true });
    const sheet = view.$doc("[data-course-captcha]");
    assert.ok(sheet, "the sheet opens");
    const layer = sheet.closest<HTMLElement>(".bitsnap-react");
    assert.ok(layer, "the sheet sits inside a .bitsnap-react element");
    assert.ok(layer.parentElement === dom.window.document.body, "the wrapper is a child of the body");
    assert.ok(!view.container.contains(layer), "outside the course root, so no host transform traps it");
    return { sheet, layer };
  };

  it("light: the wrapper is .bitsnap-react without .dark, the sheet has the brand accent; it is removed on close", async () => {
    const view = await mount({ item: "test", gate: ENFORCE, solver: null, theme: { colors: { brand: "#1e3a8a" } } });
    try {
      const { sheet, layer } = await openSheet(view);
      assert.equal(layer.classList.contains("dark"), false, "no dark class in light mode");
      assert.ok(sheet.closest(".dark") == null, "no .dark ancestor in light mode");
      assert.equal(sheet.style.getPropertyValue("--course-accent"), "#1e3a8a", "the brand accent is carried over");
      assert.equal(sheet.style.getPropertyValue("--course-accent-dark"), "#1e3a8a", "and its dark counterpart");
      assert.ok(sheet.style.getPropertyValue("--course-accent-fg") !== "", "and its foreground");
      await view.click(view.$doc("[data-course-captcha-close]"));
      assert.ok(view.$doc("[data-course-captcha]") == null, "the sheet closes");
      assert.ok(layer.isConnected === false, "the wrapper is removed with it");
      assert.equal(dom.window.document.body.querySelectorAll(":scope > .bitsnap-react").length, 0, "no wrapper is left");
    } finally {
      await view.unmount();
    }
  });

  it("dark: a .dark ancestor of the course root gives the wrapper .dark, and a .dark under .bitsnap-react for the theme variables", async () => {
    const container = dom.window.document.getElementById("root")!;
    container.classList.add("dark");
    const view = await mount({ item: "test", gate: ENFORCE, solver: null, theme: { colors: { brand: "#ffffff" } } });
    try {
      const { sheet, layer } = await openSheet(view);
      assert.ok(layer.classList.contains("dark"), "the wrapper has .dark");
      assert.ok(layer.querySelector(".dark")?.contains(sheet), "a .dark descendant of .bitsnap-react holds the sheet");
      assert.equal(sheet.style.getPropertyValue("--course-accent-dark-line"), "#ffffff", "the dark line accent is carried over");
      await view.press("Escape");
      assert.ok(layer.isConnected === false, "the wrapper is removed after Escape");
    } finally {
      await view.unmount();
      container.classList.remove("dark");
    }
  });

  it("no brand colour: no accent variable is set on the sheet", async () => {
    const view = await mount({ item: "test", gate: ENFORCE, solver: null });
    try {
      const { sheet, layer } = await openSheet(view);
      assert.equal(sheet.getAttribute("style") ?? "", "", "no accent on the sheet");
      await view.click(view.$doc("[data-course-captcha-close]"));
      assert.ok(layer.isConnected === false, "the wrapper is removed");
    } finally {
      await view.unmount();
    }
  });

  it("unmounting the course with the sheet open removes the wrapper", async () => {
    const view = await mount({ item: "test", gate: ENFORCE, solver: null });
    const { layer } = await openSheet(view);
    await view.unmount();
    assert.ok(layer.isConnected === false, "the wrapper is removed on unmount");
  });
});
