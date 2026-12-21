/**
 * Where a lesson keeps the inline answers of its check until the attempt is
 * stored, so a reload brings the answered cards back (since 1.48.0).
 *
 * The web player keeps them in `sessionStorage` (the same tab; a new tab
 * starts empty, as practice). Another client brings its own adapter, e.g.
 * AsyncStorage in React Native: methods may return a promise.
 *
 * Every call may fail (private mode, a full or blocked storage): the player
 * wraps each one with `safeAnswerStore` and works without it.
 */
import type { InlineAnswers } from "./inline";

/** What a store keeps under one key. */
export type StoredInlineAnswers = {
  answers: InlineAnswers;
  /**
   * `LessonCheck.attemptCount` when the answers were given. A higher count on
   * a later load means an attempt was stored since: the answers are spent.
   */
  attemptCount?: number;
  /**
   * Drafts of open tasks by question id (since 1.49.0): the text typed so
   * far, kept until the attempt is stored. Same key and same spent-attempt
   * rule as `answers`.
   */
  open?: Record<string, string>;
};

type MaybePromise<T> = T | Promise<T>;

export interface AnswerStore {
  get(key: string): MaybePromise<StoredInlineAnswers | undefined>;
  set(key: string, value: StoredInlineAnswers): MaybePromise<void>;
  clear(key: string): MaybePromise<void>;
}

/**
 * The key of one learner's answers to one check version:
 * `bitsnap-course-check:<learnerId>:<testId>:<version>`. `learnerId` is the
 * access id of the purchased course (or another id of the learner), so a
 * second account in the same tab never gets the answers of the first.
 */
export function answerStoreKey(input: {
  learnerId: string;
  testId: string;
  version: string;
}): string {
  return `bitsnap-course-check:${input.learnerId}:${input.testId}:${input.version}`;
}

function isStored(value: unknown): value is StoredInlineAnswers {
  if (value == null || typeof value !== "object") return false;
  const answers = (value as { answers?: unknown }).answers;
  if (answers == null || typeof answers !== "object" || Array.isArray(answers)) {
    return false;
  }
  const count = (value as { attemptCount?: unknown }).attemptCount;
  if (count != null && typeof count !== "number") return false;
  const open = (value as { open?: unknown }).open;
  if (
    open != null &&
    (typeof open !== "object" ||
      Array.isArray(open) ||
      !Object.values(open).every((text) => typeof text === "string"))
  ) {
    return false;
  }
  return Object.values(answers).every(
    (entry) =>
      entry != null &&
      typeof entry === "object" &&
      typeof (entry as { answer?: { type?: unknown } }).answer?.type === "string" &&
      typeof (entry as { feedback?: { correct?: unknown } }).feedback?.correct ===
        "boolean",
  );
}

export type SafeAnswerStore = {
  get(key: string): Promise<StoredInlineAnswers | undefined>;
  set(key: string, value: StoredInlineAnswers): Promise<void>;
  clear(key: string): Promise<void>;
  /**
   * Read, change, write: the inline answers and the open drafts share one
   * key, so neither write may drop the other. Writes to one key run in order.
   */
  update(
    key: string,
    change: (current: StoredInlineAnswers | undefined) => StoredInlineAnswers,
  ): Promise<void>;
};

/** A store whose calls never throw or reject; a failed read reads as empty. */
export function safeAnswerStore(store: AnswerStore | undefined): SafeAnswerStore {
  const attempt = async <T>(run: () => MaybePromise<T>, fallback: T): Promise<T> => {
    if (store == null) return fallback;
    try {
      return await run();
    } catch {
      return fallback;
    }
  };
  const get = async (key: string) => {
    const value = await attempt(() => store!.get(key), undefined);
    return isStored(value) ? value : undefined;
  };
  // One queue per key, so two updates never read the same old value.
  const queues = new Map<string, Promise<void>>();
  return {
    get,
    set: (key, value) => attempt(() => store!.set(key, value), undefined),
    clear: (key) => attempt(() => store!.clear(key), undefined),
    update(key, change) {
      const run = (queues.get(key) ?? Promise.resolve()).then(async () => {
        const next = change(await get(key));
        await attempt(() => store!.set(key, next), undefined);
      });
      const tail = run.catch(() => undefined);
      queues.set(key, tail);
      void tail.then(() => {
        if (queues.get(key) === tail) queues.delete(key);
      });
      return tail;
    },
  };
}

/** The part of the Web Storage API the adapter uses. */
export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/**
 * An adapter over a Web Storage object (JSON values). `storage` is read on
 * every call, so a blocked `window.sessionStorage` getter only fails that call.
 */
export function createStorageAnswerStore(
  storage: () => StorageLike | undefined,
): AnswerStore {
  return {
    get(key) {
      const raw = storage()?.getItem(key);
      if (raw == null) return undefined;
      const value: unknown = JSON.parse(raw);
      return isStored(value) ? value : undefined;
    },
    set(key, value) {
      storage()?.setItem(key, JSON.stringify(value));
    },
    clear(key) {
      storage()?.removeItem(key);
    },
  };
}

/** The web adapter: `sessionStorage` of the current tab. */
export function createSessionAnswerStore(): AnswerStore {
  return createStorageAnswerStore(() =>
    typeof window === "undefined" ? undefined : window.sessionStorage,
  );
}

/** A store in memory, for tests and clients without storage. */
export function createMemoryAnswerStore(): AnswerStore {
  const values = new Map<string, StoredInlineAnswers>();
  return {
    get: (key) => values.get(key),
    set: (key, value) => void values.set(key, value),
    clear: (key) => void values.delete(key),
  };
}
