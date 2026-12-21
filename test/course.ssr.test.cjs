const assert = require("node:assert/strict");
const test = require("node:test");
const React = require("react");
const { renderToString } = require("react-dom/server");
const course = require("../dist/course.js");

const item = (id, overrides = {}) => ({
  id,
  kind: "lesson",
  title: `Lesson ${id}`,
  isFree: false,
  locked: false,
  completed: false,
  durationSeconds: 0,
  gating: false,
  ...overrides,
});

const initialCourse = (type) => ({
  id: "c1",
  type,
  title: "Learn the thing",
  description: "",
  totalLessons: 2,
  completedLessons: 1,
  progressPercent: 50,
  resumeItemId: "l2",
  sections: [
    {
      id: "s1",
      title: "Basics",
      description: "",
      items: [
        item("l1", { completed: true, durationSeconds: 125 }),
        item("l2", { durationSeconds: 60 }),
        item("t1", { kind: "test", title: "Gate test", gating: true }),
      ],
    },
    {
      id: "s2",
      title: "Advanced",
      description: "",
      items: [
        item("l3", {
          locked: true,
          lockReason: { gatingTestId: "t1", gatingTestTitle: "Gate test" },
        }),
      ],
    },
  ],
  finalItems: [],
});

// The data source of a server render is never called: effects do not run.
const dataSource = new Proxy(
  {},
  {
    get() {
      return () => new Promise(() => {});
    },
  },
);

test("course module exposes the public API", () => {
  assert.equal(typeof course.PanelCourse, "function");
  assert.equal(typeof course.createRpcCourseDataSource, "function");
  assert.equal(typeof course.createCourseDataSource, "function");
  assert.equal(typeof course.sanitizeLessonHtml, "function");
  assert.equal(typeof course.CourseError, "function");
  assert.equal(typeof course.getCourseTexts, "function");
});

test("renders the loading state of a course on the server", () => {
  const html = renderToString(
    React.createElement(course.PanelCourse, { dataSource }),
  );
  assert.match(html, /data-bitsnap-course/);
  assert.match(html, /Ładowanie kursu/);
});

test("renders the structure of a standard course from initialCourse", () => {
  const html = renderToString(
    React.createElement(course.PanelCourse, {
      dataSource,
      initialCourse: initialCourse("standard"),
      locale: "en-US",
      theme: { colors: { brand: "#336699" } },
    }),
  );
  assert.match(html, /data-course-type="standard"/);
  assert.match(html, /Learn the thing/);
  assert.match(html, /Basics/);
  assert.match(html, /Advanced/);
  assert.match(html, /1 of 2 lessons/);
  assert.match(html, /Pass the test to unlock it: Gate test/);
  assert.match(html, /aria-disabled="true"/);
  assert.match(html, /--course-accent:#336699/);
  // the open lesson (resume item) loads on the client
  assert.match(html, /role="status"/);
  assert.doesNotMatch(html, /Preview/);
});

test("renders a video course as a playlist with durations and the preview badge", () => {
  const html = renderToString(
    React.createElement(course.PanelCourse, {
      dataSource,
      initialCourse: initialCourse("video"),
      preview: true,
    }),
  );
  assert.match(html, /data-course-type="video"/);
  assert.match(html, /Podgląd/);
  assert.match(html, /2:05/);
  assert.match(html, /Zablokowane|Odblokuje je zaliczenie testu: Gate test/);
});

test("shows a locked lesson page when a deep link points at a locked item", () => {
  const html = renderToString(
    React.createElement(course.PanelCourse, {
      dataSource,
      initialCourse: initialCourse("standard"),
      itemId: "l3",
      locale: "en-US",
    }),
  );
  assert.match(html, /This lesson is locked\. Pass the test “Gate test” to unlock it\./);
});

test("never renders lesson html on the server", () => {
  assert.equal(course.sanitizeLessonHtml("<p>hi</p>"), "");
});

// The card of a lesson check, rendered on the server from the source (it is
// not a public export): what the learner sees before opening the check.
function loadFromSource(lines) {
  const path = require("node:path");
  const { buildSync } = require("esbuild");
  const root = path.resolve(__dirname, "..");
  const out = buildSync({
    stdin: {
      contents: lines.join("\n"),
      resolveDir: root,
      loader: "ts",
    },
    bundle: true,
    write: false,
    format: "cjs",
    platform: "node",
    jsx: "automatic",
    tsconfig: path.join(root, "tsconfig.json"),
    external: ["react", "react-dom", "react/jsx-runtime"],
    logLevel: "silent",
  });
  const module = { exports: {} };
  new Function("module", "exports", "require", out.outputFiles[0].text)(
    module,
    module.exports,
    require,
  );
  return module.exports;
}

function loadCheckCard() {
  return loadFromSource([
    'export { LessonCheckCard } from "./src/course/LessonCheck";',
    'export { CourseViewProvider } from "./src/course/context";',
    'export { getCourseTexts } from "./src/course/texts";',
  ]);
}

test("renders the lesson check card on the server, before and after an attempt", () => {
  const { LessonCheckCard, CourseViewProvider, getCourseTexts } = loadCheckCard();
  const render = (check, locale) =>
    renderToString(
      React.createElement(
        CourseViewProvider,
        {
          value: { dataSource, texts: getCourseTexts(undefined, locale), preview: false },
        },
        React.createElement(LessonCheckCard, { check, onStart: () => {} }),
      ),
    );
  const fresh = render(
    { testId: "c1", title: "", questionCount: 4, attemptCount: 0 },
    "pl",
  );
  assert.match(fresh, /data-lesson-check-card/);
  assert.match(fresh, /Sprawdzian po lekcji/);
  assert.match(fresh, /4 pytania · ok\. 1 min/);
  assert.match(fresh, /Zacznij/);
  assert.match(fresh, /aria-labelledby="lesson-check-c1"/);

  const attempted = render(
    { testId: "c1", title: "Pivot check", questionCount: 5, attemptCount: 2, latestScorePercent: 75 },
    "en-US",
  );
  assert.match(attempted, /Pivot check/);
  assert.match(attempted, /Latest attempt: 75%/);
  assert.match(attempted, /5 questions/);
  assert.match(attempted, /Retake the check/);
  assert.doesNotMatch(attempted, /data-lesson-check-runner/);
});

test("course-core loads in plain Node and shares the course rules", () => {
  const core = require("../dist/course-core.js");
  assert.equal(typeof core.createCourseDataSource, "function");
  assert.equal(typeof core.splitCheckQuestions, "function");
  const texts = core.getCourseTexts(undefined, "pl");
  assert.equal(core.answerPromptText(texts, 5), "Odpowiedz na 5 pytań");
  assert.equal(typeof window, "undefined");
});

test("renders the server-sanitized lesson body with card slots on the server", () => {
  const { LessonPane, CourseViewProvider, getCourseTexts } = loadFromSource([
    'export { LessonPane } from "./src/course/LessonPane";',
    'export { CourseViewProvider } from "./src/course/context";',
    'export { getCourseTexts } from "./src/course/texts";',
  ]);
  const lesson = {
    id: "l2",
    sectionId: "s1",
    title: "Pivot tables",
    description: "",
    contentHtml: "<p>Whole text.</p>",
    attachments: [],
    completed: false,
    positionSeconds: 0,
    myRating: 0,
    averageRating: 0,
    ratingCount: 0,
    check: { testId: "c1", title: "", questionCount: 2, attemptCount: 0, inlineCount: 1 },
    body: [
      { kind: "html", html: "<p>Intro paragraph.</p>" },
      { kind: "question", questionId: "q1" },
      { kind: "html", html: "<p>Grouping paragraph.</p>" },
    ],
    videoQuestionIds: [],
  };
  const html = renderToString(
    React.createElement(
      CourseViewProvider,
      {
        value: {
          dataSource: { ...dataSource, getAnswerFeedback: () => new Promise(() => {}) },
          texts: getCourseTexts(undefined, "en"),
          preview: false,
        },
      },
      React.createElement(LessonPane, {
        lesson,
        courseType: "standard",
        autoplay: false,
        onAutoplayChange: () => {},
        startPlaying: false,
        onNavigate: () => {},
        onProgressSaved: () => {},
        onEnded: () => {},
        onUrlsExpired: () => {},
      }),
    ),
  );
  assert.match(html, /data-lesson-body/);
  assert.match(html, /<p>Intro paragraph\.<\/p>/);
  assert.match(html, /<p>Grouping paragraph\.<\/p>/);
  assert.match(html, /data-inline-skeleton="q1"/);
  assert.ok(html.indexOf("Intro paragraph") < html.indexOf("data-inline-skeleton"));
});
