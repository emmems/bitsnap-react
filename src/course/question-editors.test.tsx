import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { JSDOM } from "jsdom";
import type { QuestionAnswer, TestQuestion } from "./types.ts";

const dom = new JSDOM("<!doctype html><div id=root></div>", { url: "https://course.test" });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});

let React: typeof import("react");
let createRoot: typeof import("react-dom/client").createRoot;
let QuestionEditor: typeof import("./QuestionEditors.tsx").QuestionEditor;
let CourseViewProvider: typeof import("./context.tsx").CourseViewProvider;
let getCourseTexts: typeof import("./texts.ts").getCourseTexts;

before(async () => {
  React = await import("react");
  createRoot = (await import("react-dom/client")).createRoot;
  QuestionEditor = (await import("./QuestionEditors.tsx")).QuestionEditor;
  CourseViewProvider = (await import("./context.tsx")).CourseViewProvider;
  getCourseTexts = (await import("./texts.ts")).getCourseTexts;
});

const SORT: TestQuestion = {
  id: "s",
  prompt: "Order the steps",
  points: 1,
  config: {
    type: "sort_order",
    items: [
      { id: "a", label: "Select the data" },
      { id: "b", label: "Insert the table" },
    ],
  },
};
const GAP: TestQuestion = {
  id: "g",
  prompt: "Fill in",
  points: 1,
  config: { type: "fill_gap", template: "Click {{button}}, then wait.", blanks: ["button"] },
};
const MULTI: TestQuestion = {
  id: "m",
  prompt: "Pick",
  points: 1,
  config: {
    type: "mcq",
    multiple: true,
    choices: [
      { id: "m1", label: "Sum" },
      { id: "m2", label: "Average" },
      { id: "m3", label: "Count" },
    ],
  },
};

async function render(props: {
  question: TestQuestion;
  answer: QuestionAnswer;
  graded?: boolean;
  hint?: string;
  correctAnswer?: QuestionAnswer;
}) {
  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);
  const changes: QuestionAnswer[] = [];
  const value = {
    dataSource: {} as never,
    texts: getCourseTexts(undefined, "en"),
    preview: false,
  };
  function Host() {
    const [answer, setAnswer] = React.useState(props.answer);
    return (
      <CourseViewProvider value={value}>
        <QuestionEditor
          {...props}
          answer={answer}
          large
          disabled={props.graded != null}
          onChange={(next) => {
            changes.push(next);
            setAnswer(next);
          }}
        />
      </CourseViewProvider>
    );
  }
  await React.act(async () => root.render(<Host />));
  return {
    container,
    changes,
    unmount: () => React.act(async () => root.unmount()),
  };
}

describe("question editors of the lesson check", { timeout: 20_000 }, () => {
  it("names each move by its item and reads out the new place", async () => {
    const view = await render({ question: SORT, answer: { type: "sort_order", orderedIds: ["a", "b"] } });
    try {
      const buttons = [...view.container.querySelectorAll("button")];
      assert.deepEqual(
        buttons.map((b) => b.getAttribute("aria-label")),
        ["Move “Select the data” up", "Move “Select the data” down", "Move “Insert the table” up", "Move “Insert the table” down"],
      );
      await React.act(async () => buttons[1]!.click());
      assert.deepEqual(view.changes.at(-1), { type: "sort_order", orderedIds: ["b", "a"] });
      const live = view.container.querySelector("[aria-live=polite]");
      assert.equal(live?.textContent, "“Select the data”: position 2 of 2");
    } finally {
      await view.unmount();
    }
  });

  it("shows a graded order as a record: no arrows, its own label", async () => {
    const view = await render({
      question: SORT,
      answer: { type: "sort_order", orderedIds: ["b", "a"] },
      graded: false,
      hint: "Your order",
    });
    try {
      assert.equal(view.container.querySelectorAll("button").length, 0);
      assert.match(view.container.textContent ?? "", /^Your order/);
    } finally {
      await view.unmount();
    }
  });

  it("keeps the punctuation after a gap with the gap, and a graded gap stays readable", async () => {
    const view = await render({ question: GAP, answer: { type: "fill_gap", values: { button: "Refresh" } }, graded: true });
    try {
      const input = view.container.querySelector("input")!;
      assert.ok(input.parentElement?.textContent === ",", "the comma sits with the field");
      assert.equal(input.readOnly, true);
      assert.equal(input.disabled, false, "full contrast, not the faded disabled field");
      assert.match(input.className, /border-emerald-700/);
    } finally {
      await view.unmount();
    }
  });

  it("tells a picked right answer from a missed one", async () => {
    const view = await render({
      question: MULTI,
      answer: { type: "mcq", selectedIds: ["m1", "m3"] },
      correctAnswer: { type: "mcq", selectedIds: ["m1", "m2"] },
      graded: false,
    });
    try {
      const marks = [...view.container.querySelectorAll("label")].map((l) => [
        l.getAttribute("data-mark"),
        l.textContent,
      ]);
      assert.deepEqual(marks, [
        ["right", "SumYour choice"],
        ["missed", "AverageCorrect answer you missed"],
        ["wrong", "CountYour choice"],
      ]);
    } finally {
      await view.unmount();
    }
  });
});
