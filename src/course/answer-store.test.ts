import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  answerStoreKey,
  createMemoryAnswerStore,
  createStorageAnswerStore,
  safeAnswerStore,
  type AnswerStore,
  type StorageLike,
} from "./answer-store.ts";

const value = {
  answers: {
    q1: {
      answer: { type: "mcq" as const, selectedIds: ["a"] },
      feedback: { correct: true, explanation: "" },
    },
  },
};

function memoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, item) => void data.set(key, item),
    removeItem: (key) => void data.delete(key),
  };
}

describe("answer store", () => {
  it("keys a check by learner, test id and version", () => {
    assert.equal(
      answerStoreKey({ learnerId: "acc-1", testId: "t1", version: "abc" }),
      "bitsnap-course-check:acc-1:t1:abc",
    );
    assert.notEqual(
      answerStoreKey({ learnerId: "acc-1", testId: "t1", version: "abc" }),
      answerStoreKey({ learnerId: "acc-2", testId: "t1", version: "abc" }),
      "another account never reads the answers of the first",
    );
  });

  it("keeps, reads and clears answers in a Web Storage", async () => {
    const storage = memoryStorage();
    const store = safeAnswerStore(createStorageAnswerStore(() => storage));
    await store.set("k", value);
    assert.deepEqual(JSON.parse(storage.data.get("k")!), value);
    assert.deepEqual(await store.get("k"), value);
    await store.clear("k");
    assert.equal(await store.get("k"), undefined);
  });

  it("reads a damaged entry as empty", async () => {
    const storage = memoryStorage();
    storage.data.set("bad-json", "{");
    storage.data.set("bad-shape", JSON.stringify({ answers: { q1: { answer: 1 } } }));
    const store = safeAnswerStore(createStorageAnswerStore(() => storage));
    assert.equal(await store.get("bad-json"), undefined);
    assert.equal(await store.get("bad-shape"), undefined);
  });

  it("never throws or rejects when the storage fails", async () => {
    const throwing = createStorageAnswerStore(() => {
      throw new Error("SecurityError");
    });
    const rejecting: AnswerStore = {
      get: () => Promise.reject(new Error("down")),
      set: () => Promise.reject(new Error("down")),
      clear: () => Promise.reject(new Error("down")),
    };
    for (const raw of [throwing, rejecting, undefined]) {
      const store = safeAnswerStore(raw);
      assert.equal(await store.get("k"), undefined);
      await store.set("k", value);
      await store.clear("k");
    }
  });

  it("works with an async adapter and in memory", async () => {
    const memory = createMemoryAnswerStore();
    const asyncStore: AnswerStore = {
      get: async (key) => memory.get(key),
      set: async (key, v) => memory.set(key, v),
      clear: async (key) => memory.clear(key),
    };
    const store = safeAnswerStore(asyncStore);
    await store.set("k", value);
    assert.deepEqual(await store.get("k"), value);
  });
});
