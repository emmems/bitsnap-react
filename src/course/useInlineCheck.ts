import { useEffect, useMemo, useRef, useState } from "react";
import { scoreBucket } from "@/src/analytics/instrument";
import { answerStoreKey, safeAnswerStore } from "./answer-store";
import { useCourseTrack } from "./analytics";
import { useCourseView } from "./context";
import {
  answerSet,
  checkVersion,
  hasPlacedQuestions,
  inlineAnswerEvent,
  recordInlineAnswer,
  splitCheckQuestions,
  unansweredInline,
  type CheckLayout,
  type InlineAnswer,
  type InlineAnswers,
} from "./inline";
import type { Lesson, LessonCheck, Test, TestResult } from "./types";
import { useAsyncResource } from "./useAsyncResource";

export type InlineCheck = {
  /** The check, loaded when the lesson places questions. */
  test?: Test;
  /** Unset while loading, on a load failure, or when nothing shows inline. */
  layout?: CheckLayout;
  answers: InlineAnswers;
  /** Ids of the inline questions still without an answer, in order. */
  unanswered: string[];
  answer: (questionId: string, value: InlineAnswer) => void;
  /** Storing the attempt of a check that has only inline questions. */
  submitting: boolean;
  submitError?: unknown;
  retrySubmit: () => void;
  /** An attempt was stored in this view (inline or from the end card). */
  attemptStored: boolean;
  /** The end card stored the attempt: the kept inline answers are done with. */
  markStored: () => void;
};

/**
 * The inline questions of a lesson check: which ones show where, the first
 * answer of each (kept in the `AnswerStore` until the attempt is stored),
 * the soft completion and the one `submitTest` of an inline-only check. The
 * rules are the pure functions of `inline.ts`.
 */
export function useInlineCheck({
  lesson,
  check,
  enabled,
  lessonCompleted,
  complete,
  onSubmitted,
}: {
  lesson: Lesson;
  check?: LessonCheck;
  /** The data source can grade single answers. */
  enabled: boolean;
  lessonCompleted: () => boolean;
  /** Sends `saveProgress(completed: true)`. */
  complete: () => void;
  onSubmitted: (result: TestResult) => void;
}): InlineCheck {
  const { dataSource, answerStore } = useCourseView();
  const track = useCourseTrack();
  const store = useMemo(() => safeAnswerStore(answerStore), [answerStore]);
  const testId = check?.testId;
  const placed = enabled && testId != null && hasPlacedQuestions(lesson);
  const loaded = useAsyncResource<Test | null>(
    () => (placed && testId ? dataSource.getTest(testId) : Promise.resolve(null)),
    [dataSource, placed, testId],
  );
  const test = loaded.status === "success" ? (loaded.data ?? undefined) : undefined;

  const layout = useMemo(() => {
    if (test == null) return undefined;
    const split = splitCheckQuestions(test, lesson);
    // Nothing this build can show inline: the whole check is at the end.
    return split.inline.length > 0 ? split : undefined;
  }, [test, lesson]);
  const key = test ? answerStoreKey(test.id, checkVersion(test)) : undefined;

  const [answers, setAnswers] = useState<InlineAnswers>({});
  const answersRef = useRef<InlineAnswers>({});
  const completionSent = useRef(false);
  const storedRef = useRef(false);
  const [attemptStored, setAttemptStored] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<unknown>();
  const startedAt = useRef(Date.now());
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Answers of this check version given before a reload come back.
  useEffect(() => {
    if (key == null || layout == null) return;
    let active = true;
    void store.get(key).then((stored) => {
      if (!active || stored == null) return;
      const ids = new Set(layout.inline.map((q) => q.id));
      let restored = answersRef.current;
      for (const [id, value] of Object.entries(stored.answers)) {
        if (ids.has(id)) restored = recordInlineAnswer(restored, id, value);
      }
      answersRef.current = restored;
      setAnswers(restored);
    });
    return () => {
      active = false;
    };
  }, [key, layout, store]);

  function markStored() {
    storedRef.current = true;
    setAttemptStored(true);
    if (key) void store.clear(key);
  }

  async function submit(set: InlineAnswers) {
    if (test == null) return;
    setSubmitting(true);
    setSubmitError(undefined);
    try {
      const result = await dataSource.submitTest(
        test.id,
        answerSet(test.questions, set),
        Date.now() - startedAt.current,
      );
      if (!mounted.current) return;
      markStored();
      track("test_submitted", {
        lesson_id: test.id,
        score_bucket: scoreBucket(result.submission.scorePercent),
        kind: "check",
      } as Parameters<typeof track<"test_submitted">>[1]);
      onSubmitted(result);
    } catch (error) {
      if (mounted.current) setSubmitError(error);
    } finally {
      if (mounted.current) setSubmitting(false);
    }
  }

  function answer(questionId: string, value: InlineAnswer) {
    if (layout == null) return;
    const before = answersRef.current;
    const after = recordInlineAnswer(before, questionId, value);
    if (after === before) return;
    answersRef.current = after;
    setAnswers(after);
    if (key && !storedRef.current) void store.set(key, { answers: after });
    const event = inlineAnswerEvent({
      inline: layout.inline,
      before,
      after,
      endCount: layout.end.length,
      lessonCompleted: lessonCompleted(),
      completionSent: completionSent.current,
      attemptStored: storedRef.current,
    });
    if (event.complete) {
      completionSent.current = true;
      complete();
    }
    if (event.submit) void submit(after);
  }

  return {
    test,
    layout,
    answers,
    unanswered: layout ? unansweredInline(layout.inline, answers) : [],
    answer,
    submitting,
    submitError,
    retrySubmit: () => void submit(answersRef.current),
    attemptStored,
    markStored,
  };
}
