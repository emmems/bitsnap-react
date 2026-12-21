import assert from "node:assert/strict";
import { describe, it } from "node:test";

// No DOM in this process: `bitsnap-react/course-core` must load and work.
describe("course-core without a DOM", { timeout: 10_000 }, () => {
  it("loads with no window or document and runs its rules", async () => {
    assert.equal(typeof (globalThis as { window?: unknown }).window, "undefined");
    assert.equal(typeof (globalThis as { document?: unknown }).document, "undefined");
    const core = await import("./index.ts");
    assert.equal(typeof core.createCourseDataSource, "function");
    const texts = core.getCourseTexts(undefined, "pl");
    assert.equal(core.answerPromptText(texts, 1), "Odpowiedz na 1 pytanie");
    assert.equal(core.answerPromptText(texts, 3), "Odpowiedz na 3 pytania");
    assert.equal(core.answerPromptText(texts, 5), "Odpowiedz na 5 pytań");
    assert.equal(core.answerPromptText(texts, 22), "Odpowiedz na 22 pytania");
    const layout = core.splitCheckQuestions(
      {
        questions: [
          {
            id: "q1",
            prompt: "?",
            points: 1,
            config: { type: "mcq", multiple: false, choices: [] },
          },
        ],
      },
      { body: [{ kind: "question", questionId: "q1" }] },
    );
    assert.deepEqual(layout.inline.map((q) => q.id), ["q1"]);
    const store = core.safeAnswerStore(core.createMemoryAnswerStore());
    const key = core.answerStoreKey({ learnerId: "a", testId: "t", version: "v" });
    await store.set(key, { answers: {} });
    assert.deepEqual(await store.get(key), { answers: {} });
  });

  it("exports only the contract: no player helpers", async () => {
    const core: Record<string, unknown> = await import("./index.ts");
    for (const name of [
      "formatBytes",
      "formatDuration",
      "moveItem",
      "splitGapTemplate",
      "describeAnswer",
      "fileExtension",
      "mapLessonBody",
      "createStorageAnswerStore",
    ]) {
      assert.equal(name in core, false, `course-core exports ${name}`);
    }
    assert.equal(typeof core.createCourseClient, "function");
    assert.equal(typeof core.createTestAttempt, "function");
    assert.equal(typeof core.attemptGate, "function");
    // The open task (1.49.0): its session, rules and polling.
    for (const name of [
      "createOpenTaskSession",
      "openTaskScreen",
      "openCardAction",
      "latestPercentFinal",
      "counterAnnouncement",
      "pollSubmission",
      "watchSubmission",
      "saveOpenDraft",
      "readOpenDraft",
    ]) {
      assert.equal(typeof core[name], "function", name);
    }
    assert.equal(core.OPEN_ANSWER_MAX_CHARS, 600);
    // The web solver (an iframe) stays in the DOM layer.
    assert.equal("useWebCaptchaSolver" in core, false);
  });
});
