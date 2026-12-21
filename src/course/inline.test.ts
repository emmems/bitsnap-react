import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  allInlineAnswered,
  answerSet,
  checkVersion,
  inlineAnswerEvent,
  placedQuestionIds,
  recordInlineAnswer,
  splitCheckQuestions,
  unansweredInline,
  type InlineAnswers,
} from "./inline.ts";
import type { TestQuestion } from "./types.ts";

const mcq = (id: string): TestQuestion => ({
  id,
  prompt: `Question ${id}`,
  points: 1,
  config: { type: "mcq", multiple: false, choices: [{ id: "a", label: "A" }] },
});
const unknown = (id: string) =>
  ({ id, prompt: "Open", points: 1, config: { type: "open" } }) as unknown as TestQuestion;

const answered = (correct: boolean) => ({
  answer: { type: "mcq" as const, selectedIds: ["a"] },
  feedback: { correct, explanation: "" },
});

describe("inline questions of a lesson check", () => {
  it("lists the placed ids once, video questions first", () => {
    assert.deepEqual(
      placedQuestionIds({
        videoQuestionIds: ["v1", ""],
        body: [
          { kind: "html", html: "<p>a</p>" },
          { kind: "question", questionId: "q2" },
          { kind: "question", questionId: "v1" },
          { kind: "question", questionId: "q3" },
        ],
      }),
      ["v1", "q2", "q3"],
    );
    assert.deepEqual(placedQuestionIds({}), []);
  });

  it("keeps unplaced questions at the end and skips what it cannot show", () => {
    const test = { questions: [mcq("q1"), mcq("q2"), unknown("q3"), mcq("q4")] };
    const layout = splitCheckQuestions(test, {
      body: [
        { kind: "question", questionId: "q4" },
        { kind: "question", questionId: "q3" },
        { kind: "question", questionId: "missing" },
      ],
      videoQuestionIds: ["q2"],
    });
    assert.deepEqual(layout.inline.map((q) => q.id), ["q2", "q4"]);
    assert.deepEqual(layout.end.map((q) => q.id), ["q1"]);
  });

  it("without placement every known question is at the end", () => {
    const layout = splitCheckQuestions({ questions: [mcq("q1"), unknown("q2")] }, {});
    assert.deepEqual(layout.inline, []);
    assert.deepEqual(layout.end.map((q) => q.id), ["q1"]);
  });

  it("counts the first answer only", () => {
    const first = recordInlineAnswer({}, "q1", answered(false));
    const second = recordInlineAnswer(first, "q1", answered(true));
    assert.equal(second, first);
    assert.equal(second.q1!.feedback.correct, false);
  });

  it("knows the unanswered and the all-answered state", () => {
    const inline = [mcq("q1"), mcq("q2")];
    assert.deepEqual(unansweredInline(inline, { q2: answered(true) }), ["q1"]);
    assert.equal(allInlineAnswered(inline, { q2: answered(true) }), false);
    assert.equal(allInlineAnswered(inline, { q1: answered(true), q2: answered(false) }), true);
    assert.equal(allInlineAnswered([], {}), false, "no inline questions trigger nothing");
  });

  it("completes the lesson once, on the answer that finishes the set", () => {
    const inline = [mcq("q1"), mcq("q2")];
    const base = {
      inline,
      endCount: 1,
      lessonCompleted: false,
      completionSent: false,
      attemptStored: false,
    };
    const one: InlineAnswers = { q1: answered(true) };
    const both: InlineAnswers = { ...one, q2: answered(false) };
    assert.deepEqual(inlineAnswerEvent({ ...base, before: {}, after: one }), {
      complete: false,
      submit: false,
    });
    assert.deepEqual(inlineAnswerEvent({ ...base, before: one, after: both }), {
      complete: true,
      submit: false,
    });
    // Already complete before (a restored set): nothing again.
    assert.deepEqual(inlineAnswerEvent({ ...base, before: both, after: both }), {
      complete: false,
      submit: false,
    });
    assert.equal(
      inlineAnswerEvent({ ...base, before: one, after: both, completionSent: true }).complete,
      false,
    );
    assert.equal(
      inlineAnswerEvent({ ...base, before: one, after: both, lessonCompleted: true }).complete,
      false,
    );
  });

  it("stores the attempt after the last inline answer only when the end card is empty", () => {
    const inline = [mcq("q1")];
    const event = (endCount: number, attemptStored = false) =>
      inlineAnswerEvent({
        inline,
        before: {},
        after: { q1: answered(true) },
        endCount,
        lessonCompleted: true,
        completionSent: false,
        attemptStored,
      }).submit;
    assert.equal(event(0), true);
    assert.equal(event(2), false);
    assert.equal(event(0, true), false);
  });

  it("sends inline and end answers together, nothing for unknown kinds or skipped ones", () => {
    const questions = [mcq("q1"), mcq("q2"), unknown("q3"), mcq("q4")];
    const set = answerSet(
      questions,
      { q1: answered(true), q3: answered(true) },
      { q4: { type: "mcq", selectedIds: ["a"] } },
    );
    assert.deepEqual(Object.keys(set), ["q1", "q4"]);
  });

  it("changes the version when the questions change", () => {
    const a = checkVersion({ questions: [mcq("q1"), mcq("q2")] });
    assert.equal(a, checkVersion({ questions: [mcq("q1"), mcq("q2")] }));
    assert.notEqual(a, checkVersion({ questions: [mcq("q1")] }));
    assert.notEqual(a, checkVersion({ questions: [mcq("q1"), { ...mcq("q2"), prompt: "Edited" }] }));
  });
});
