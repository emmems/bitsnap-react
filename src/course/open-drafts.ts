/**
 * The drafts of open tasks in the `AnswerStore` (since 1.49.0): the text typed
 * so far, under the key of the check's other answers (`answerStoreKey`), next
 * to the inline answers and with the same spent-attempt rule. Only the open
 * task's views use it, so it stays out of the course entry.
 */
import type { SafeAnswerStore } from "./answer-store";

/**
 * The saved draft of one open task, or "" (none, or spent: an attempt was
 * stored after it, so `attemptCount` grew).
 */
export async function readOpenDraft(
  store: Pick<SafeAnswerStore, "get">,
  key: string,
  questionId: string,
  attemptCount: number,
): Promise<string> {
  const stored = await store.get(key);
  if (stored == null) return "";
  if (stored.attemptCount != null && attemptCount > stored.attemptCount) return "";
  return stored.open?.[questionId] ?? "";
}

/** Saves the draft of one open task next to the inline answers; "" removes it. */
export function saveOpenDraft(
  store: Pick<SafeAnswerStore, "update">,
  key: string,
  questionId: string,
  text: string,
  attemptCount: number,
): Promise<void> {
  return store.update(key, (current) => {
    // Answers of a spent attempt do not travel with a new draft.
    const spent =
      current?.attemptCount != null && attemptCount > current.attemptCount;
    const open = { ...(spent ? {} : current?.open) };
    if (text === "") delete open[questionId];
    else open[questionId] = text;
    return {
      answers: spent ? {} : (current?.answers ?? {}),
      attemptCount,
      ...(Object.keys(open).length > 0 ? { open } : {}),
    };
  });
}

/**
 * Where a correction ("Popraw odpowiedź") of one stored attempt is kept: apart
 * from the first draft, so it returns only with the attempt it corrects.
 */
export function revisionDraftId(questionId: string, submissionId: string): string {
  return `${questionId}@${submissionId}`;
}
