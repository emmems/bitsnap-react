import { ArrowRight, RotateCcw, X } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { scoreBucket } from "@/src/analytics/instrument";
import { cn } from "../lib/utils";
import { Button } from "../ui/button";
import { useCourseTrack } from "./analytics";
import { useCourseView } from "./context";
import type { CheckNext, LessonCheckRunnerProps } from "./LessonCheck";
import {
  describeAnswer,
  emptyAnswer,
  fillTemplate,
  isAnswered,
  isKnownQuestion,
} from "./logic";
import { answerSet } from "./inline";
import { QuestionEditor, VerdictIcon } from "./QuestionEditors";
import { courseText } from "./texts";
import type {
  AnswerFeedback,
  QuestionAnswer,
  Test,
  TestAnswers,
  TestQuestion,
  TestResult,
} from "./types";
import {
  ACCENT_BUTTON,
  ACCENT_LINE_BG,
  ErrorBox,
  HAIRLINE,
  LoadingBlock,
  MUTED,
  errorMessage,
  useObservedHeight,
} from "./ui";
import { useAsyncResource } from "./useAsyncResource";
import { attemptGate } from "./attempt";
import { useTestAttempt, type AttemptRunner } from "./useTestAttempt";

/** Bottom bar on phones (above the panel's tab bar), sticky on desktop. */
const BOTTOM_BAR = cn(
  "fixed inset-x-0 bottom-[var(--course-mobile-bottom,0px)] z-40",
  "lg:sticky lg:bottom-0 lg:z-10",
);

/**
 * The lesson check, one question per screen: "Sprawdź" grades the answer on
 * the server (`getAnswerFeedback`), the verdict sheet explains it, and the
 * summary stores the whole attempt with one `submitTest`.
 */
export function LessonCheckRunner({
  check,
  next,
  onClose,
  onSubmitted,
  onQuestionCount,
  test: loadedTest,
  questionIds,
  inline,
  attempt: inlineAttempt,
}: LessonCheckRunnerProps) {
  const { dataSource, texts } = useCourseView();
  const test = useAsyncResource<Test>(
    () => dataSource.getTest(check.testId),
    [dataSource, check.testId],
    loadedTest,
  );
  // A new attempt starts from the first question with empty answers.
  const [attempt, setAttempt] = useState(0);

  const knownCount =
    test.status === "success"
      ? test.data.questions.filter(isKnownQuestion).length
      : undefined;
  // A new attempt (Powtórz sprawdzian) runs every question, as in a lesson
  // without inline questions: the inline answers belong to the first one.
  const firstAttempt = attempt === 0;
  useEffect(() => {
    if (knownCount != null) onQuestionCount?.(knownCount);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [knownCount]);

  return (
    <section
      data-lesson-check-runner
      aria-label={check.title.trim() || courseText(texts, "checkTitle")}
      className="flex min-w-0 max-w-2xl flex-col gap-6"
    >
      {test.status === "loading" && <LoadingBlock />}
      {test.status === "error" && (
        <>
          <CloseRow onClose={onClose} />
          <ErrorBox error={test.error} onRetry={test.reload} />
        </>
      )}
      {test.status === "success" && (
        <CheckAttempt
          key={attempt}
          test={test.data}
          check={check}
          shared={firstAttempt ? inlineAttempt : undefined}
          questionIds={firstAttempt ? questionIds : undefined}
          inline={firstAttempt ? inline : undefined}
          next={next}
          onClose={onClose}
          onSubmitted={onSubmitted}
          onRetake={() => setAttempt((value) => value + 1)}
        />
      )}
    </section>
  );
}

function CloseRow({ onClose }: { onClose: () => void }) {
  const { texts } = useCourseView();
  return (
    <Button
      variant="ghost"
      size="icon-lg"
      className="-ml-2 self-start"
      aria-label={courseText(texts, "checkClose")}
      data-lesson-check-close
      onClick={onClose}
    >
      <X aria-hidden />
    </Button>
  );
}

type Verdict = AnswerFeedback & { questionId: string };

function CheckAttempt({
  test,
  check,
  shared,
  questionIds,
  inline,
  next,
  onClose,
  onSubmitted,
  onRetake,
}: {
  test: Test;
  check: LessonCheckRunnerProps["check"];
  /** The attempt this one continues (the lesson's inline answers). */
  shared?: AttemptRunner;
  questionIds?: string[];
  inline?: LessonCheckRunnerProps["inline"];
  next?: CheckNext;
  onClose: () => void;
  onSubmitted: (result: TestResult) => void;
  onRetake: () => void;
}) {
  const { dataSource, texts } = useCourseView();
  const track = useCourseTrack();
  const own = useTestAttempt(test.id, attemptGate(test, check));
  const attempt = shared ?? own;
  // The security check runs while the learner reads the first question.
  useEffect(() => {
    attempt.prepare();
  }, [attempt]);
  // Only the kinds this player knows: any other gets no screen and no answer.
  // Every count on screen (card, progress, summary) is this one.
  const questions = useRef(
    test.questions
      .filter(isKnownQuestion)
      .filter((q) => questionIds == null || questionIds.includes(q.id)),
  ).current;
  // The summary covers the whole attempt: the inline questions too.
  const summaryQuestions = useRef(
    inline == null
      ? questions
      : test.questions.filter(
          (q) =>
            questions.includes(q) || inline.questions.some((i) => i.id === q.id),
        ),
  ).current;
  const isRight = (q: TestQuestion) =>
    verdicts[q.id]?.correct ?? inline?.answers[q.id]?.feedback.correct ?? false;
  const startedAt = useRef(Date.now());
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<TestAnswers>({});
  const [verdicts, setVerdicts] = useState<Record<string, Verdict>>({});
  const [grading, setGrading] = useState(false);
  const [error, setError] = useState<unknown>();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<unknown>();
  const [stored, setStored] = useState<TestResult>();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  // The fixed bar covers the end of the question on phones: pad by its height.
  // A callback ref, because the grade bar and the verdict sheet are two
  // elements: each one is observed when it mounts.
  const [footerRef, footerHeight] = useObservedHeight();

  const total = questions.length;
  const finished = index >= total;
  const question = questions[index] as TestQuestion | undefined;
  const verdict = question ? verdicts[question.id] : undefined;

  const answerOf = (q: TestQuestion): QuestionAnswer =>
    answers[q.id] ?? emptyAnswer(q.config);

  // Focus follows the flow: the question, then "Dalej" on the verdict sheet.
  useEffect(() => {
    if (verdict) nextRef.current?.focus();
    else headingRef.current?.focus({ preventScroll: true });
  }, [index, verdict != null, finished]);

  async function grade() {
    if (question == null || dataSource.getAnswerFeedback == null) return;
    setGrading(true);
    setError(undefined);
    try {
      const getFeedback = dataSource.getAnswerFeedback;
      const answer = answerOf(question);
      const feedback = await attempt.run((attemptToken) =>
        attemptToken == null
          ? getFeedback.call(dataSource, test.id, question.id, answer)
          : getFeedback.call(dataSource, test.id, question.id, answer, { attemptToken }),
      );
      setVerdicts((current) => ({
        ...current,
        [question.id]: { ...feedback, questionId: question.id },
      }));
    } catch (e) {
      setError(e);
    } finally {
      setGrading(false);
    }
  }

  async function save() {
    setSaving(true);
    setSaveError(undefined);
    try {
      // The answers that were graded, unchanged: the inputs lock after "Sprawdź".
      const own: TestAnswers = {};
      for (const q of questions) own[q.id] = answerOf(q);
      // One attempt, the full set: the lesson's inline answers and these.
      const complete = answerSet(test.questions, inline?.answers ?? {}, own);
      const durationMs = Date.now() - startedAt.current;
      const result = await attempt.run((attemptToken) =>
        attemptToken == null
          ? dataSource.submitTest(test.id, complete, durationMs)
          : dataSource.submitTest(test.id, complete, durationMs, { attemptToken }),
      );
      setStored(result);
      // `kind` tells a lesson check from a course test once the analytics
      // contract carries it; until then the tracker drops the extra prop.
      track("test_submitted", {
        lesson_id: test.id,
        score_bucket: scoreBucket(result.submission.scorePercent),
        kind: "check",
      } as Parameters<typeof track<"test_submitted">>[1]);
      onSubmitted(result);
    } catch (e) {
      setSaveError(e);
    } finally {
      setSaving(false);
    }
  }

  function advance() {
    const following = index + 1;
    setIndex(following);
    if (following >= total) void save();
  }

  if (total === 0) {
    return (
      <>
        <CloseRow onClose={onClose} />
        <p className={cn("text-sm", MUTED)}>{texts.testNoQuestions}</p>
      </>
    );
  }

  if (finished) {
    const correct = summaryQuestions.filter(isRight).length;
    const summaryTotal = summaryQuestions.length;
    const saved = stored != null;
    return (
      <div data-lesson-check-summary className="flex flex-col gap-6">
        <CloseRow onClose={onClose} />
        <div className="-mt-2 flex flex-col gap-1">
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="text-2xl font-semibold tracking-tight tabular-nums outline-none sm:text-3xl"
          >
            {fillTemplate(courseText(texts, "checkScore"), {
              correct,
              total: summaryTotal,
            })}
          </h2>
          {/*
            The stored percent is the server's: it counts every question of
            the check, so a kind this player skips counts as 0. It is the same
            number the card shows as the latest attempt.
          */}
          <p
            role="status"
            className={cn("text-sm tabular-nums", MUTED)}
            data-lesson-check-saving={saving || undefined}
            data-lesson-check-percent={stored?.submission.scorePercent}
          >
            {saving
              ? courseText(texts, "checkSaving")
              : stored
                ? fillTemplate(texts.testScore, {
                    percent: stored.submission.scorePercent,
                  })
                : ""}
          </p>
        </div>
        <ul className={cn("flex flex-col border-y", HAIRLINE)}>
          {summaryQuestions.map((q) => {
            const right = isRight(q);
            return (
              <li
                key={q.id}
                data-question-id={q.id}
                className={cn("flex items-start gap-3 border-t py-3 first:border-t-0", HAIRLINE)}
              >
                <VerdictIcon correct={right} className="mt-0.5 size-5" />
                <span className="min-w-0 flex-1 text-sm break-words">{q.prompt}</span>
              </li>
            );
          })}
        </ul>
        {saveError != null && (
          <div
            role="alert"
            data-lesson-check-save-error
            className="flex flex-col items-start gap-2 text-sm text-red-700 dark:text-red-400"
          >
            <p>{errorMessage(saveError, texts)}</p>
            <Button
              variant="outline"
              size="sm"
              data-lesson-check-save-retry
              disabled={saving}
              onClick={() => void save()}
            >
              {texts.retry}
            </Button>
          </div>
        )}
        <p className={cn("max-w-[52ch] text-sm", MUTED)}>
          {courseText(texts, "checkSummaryNote")}
        </p>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {next ? (
            <Button
              data-lesson-check-next
              className={cn(ACCENT_BUTTON, "min-h-12 h-auto whitespace-normal")}
              disabled={!saved}
              onClick={next.onNext}
            >
              {next.label}
              <ArrowRight aria-hidden />
            </Button>
          ) : (
            <Button
              data-lesson-check-done
              className={cn(ACCENT_BUTTON, "min-h-12")}
              disabled={!saved}
              onClick={onClose}
            >
              {courseText(texts, "backToLesson")}
            </Button>
          )}
          <Button
            variant="outline"
            data-lesson-check-retake
            className="min-h-12"
            disabled={saving}
            onClick={onRetake}
          >
            <RotateCcw aria-hidden />
            {courseText(texts, "checkRetake")}
          </Button>
        </div>
      </div>
    );
  }

  const q = question!;
  const answer = answerOf(q);
  // The shown order of a sort question is an answer already.
  const canGrade =
    q.config.type === "sort_order" || isAnswered(q, answers[q.id]);
  // One number drives the bar, its value and its text: questions answered.
  const done = index + (verdict ? 1 : 0);
  const progressLabel = fillTemplate(courseText(texts, "checkProgress"), {
    current: index + 1,
    total,
  });
  const correctText =
    verdict && !verdict.correct && verdict.correctAnswer
      ? describeAnswer(q, verdict.correctAnswer)
      : "";
  const explanation = verdict?.explanation.trim() ?? "";

  return (
    <div
      className="flex flex-col gap-6 pb-[calc(var(--check-footer,7rem)+1.5rem)] lg:pb-0"
      style={
        footerHeight != null
          ? ({ "--check-footer": `${footerHeight}px` } as CSSProperties)
          : undefined
      }
    >
      <div className="flex items-center gap-3">
        <CloseRow onClose={onClose} />
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={done}
          aria-valuetext={fillTemplate(courseText(texts, "checkProgress"), {
            current: done,
            total,
          })}
          aria-label={courseText(texts, "checkTitle")}
          data-lesson-check-progressbar
          className="h-1.5 flex-1 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800"
        >
          <div
            className={cn(
              "h-full rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none",
              ACCENT_LINE_BG,
            )}
            style={{ width: `${(done / total) * 100}%` }}
          />
        </div>
        <span
          data-lesson-check-progress
          aria-hidden
          className={cn("min-w-[3.5rem] text-right text-sm font-medium tabular-nums", MUTED)}
        >
          {progressLabel}
        </span>
      </div>

      <div className="flex flex-col gap-5" data-question-id={q.id}>
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="text-xl leading-snug font-semibold tracking-tight break-words outline-none sm:text-2xl"
        >
          <span className="sr-only">{progressLabel}. </span>
          {q.prompt}
        </h2>
        <QuestionEditor
          question={q}
          answer={answer}
          large
          disabled={grading || verdict != null}
          correctAnswer={verdict?.correctAnswer}
          onChange={(value) =>
            setAnswers((current) => ({ ...current, [q.id]: value }))
          }
        />
      </div>

      <p role="status" className="sr-only">
        {verdict
          ? [
              courseText(texts, verdict.correct ? "checkCorrect" : "checkWrong"),
              correctText && `${texts.testCorrectAnswer}: ${correctText}`,
              explanation && `${courseText(texts, "checkWhy")} ${explanation}`,
            ]
              .filter(Boolean)
              .join(". ")
          : ""}
      </p>

      {verdict ? (
        <div
          ref={footerRef}
          data-lesson-check-verdict={verdict.correct ? "correct" : "wrong"}
          className={cn(
            BOTTOM_BAR,
            "max-h-[calc(100dvh-var(--course-mobile-bottom,0px)-4rem)] overflow-y-auto lg:max-h-none lg:overflow-visible",
            "rounded-t-2xl border-t px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] lg:rounded-2xl lg:border lg:p-5",
            "animate-in fade-in-0 slide-in-from-bottom-6 duration-300 ease-out motion-reduce:animate-none",
            "shadow-[0_-12px_32px_-16px_rgb(0_0_0/0.25)] lg:shadow-none",
            verdict.correct
              ? "border-emerald-200 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950"
              : "border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950",
          )}
        >
          <div className="mx-auto flex max-w-2xl flex-col gap-3 lg:mx-0">
            <p
              className={cn(
                "flex items-center gap-2.5 text-lg font-semibold tracking-tight",
                verdict.correct
                  ? "text-emerald-800 dark:text-emerald-300"
                  : "text-red-800 dark:text-red-300",
              )}
            >
              <VerdictIcon correct={verdict.correct} className="size-7" />
              {courseText(texts, verdict.correct ? "checkCorrect" : "checkWrong")}
            </p>
            {correctText !== "" && (
              <p className="text-sm leading-relaxed text-neutral-900 dark:text-neutral-100">
                <span className="font-semibold">{texts.testCorrectAnswer}:</span>{" "}
                {correctText}
              </p>
            )}
            {explanation !== "" && (
              <p
                data-lesson-check-why
                className="text-sm leading-relaxed text-neutral-800 dark:text-neutral-200"
              >
                <span className="font-semibold">{courseText(texts, "checkWhy")}</span>{" "}
                {explanation}
              </p>
            )}
            <Button
              ref={nextRef}
              data-lesson-check-continue
              className={cn(
                "mt-1 min-h-12 w-full text-base text-white",
                verdict.correct
                  ? "bg-emerald-700 hover:bg-emerald-800"
                  : "bg-red-700 hover:bg-red-800",
              )}
              onClick={advance}
            >
              {courseText(texts, "checkNext")}
            </Button>
          </div>
        </div>
      ) : (
        <div
          ref={footerRef}
          data-lesson-check-grade-bar
          className={cn(
            BOTTOM_BAR,
            "border-t bg-white px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] dark:bg-neutral-900",
            "lg:mt-2 lg:px-0 lg:py-3",
            HAIRLINE,
          )}
        >
          <div className="mx-auto flex max-w-2xl flex-col gap-2 lg:mx-0">
            {error != null && (
              <p role="alert" className="text-sm text-red-700 dark:text-red-400">
                {errorMessage(error, texts)}
              </p>
            )}
            <Button
              data-lesson-check-grade
              className={cn(ACCENT_BUTTON, "min-h-12 w-full text-base")}
              disabled={!canGrade || grading}
              onClick={() => void grade()}
            >
              {grading
                ? courseText(texts, "checkGrading")
                : courseText(texts, "checkSubmit")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
