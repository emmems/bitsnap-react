import assert from "node:assert/strict";
import { describe, it } from "node:test";

// No DOM in this process: `bitsnap-react/course-core` must load and work.
describe("course-core without a DOM", () => {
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
    await store.set(core.answerStoreKey("t", "v"), { answers: {} });
    assert.deepEqual(await store.get(core.answerStoreKey("t", "v")), { answers: {} });
  });
});
