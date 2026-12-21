import { ArrowRight, Check, ListChecks, RotateCcw, X } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { scoreBucket } from "@/src/analytics/instrument";
import { cn } from "../lib/utils";
import { Button } from "../ui/button";
import { useCourseTrack } from "./analytics";
import { useCourseView } from "./context";
import {
  describeAnswer,
  emptyAnswer,
  fillTemplate,
  isAnswered,
  isKnownQuestion,
} from "./logic";
import { QuestionEditor } from "./QuestionEditors";
import { checkMinutes, courseText, questionCountText } from "./texts";
import type {
  AnswerFeedback,
  LessonCheck,
  QuestionAnswer,
  Test,
  TestAnswers,
  TestQuestion,
  TestResult,
} from "./types";
import {
  ACCENT_BUTTON,
  ACCENT_LINE_BG,
  ACCENT_LINE_TEXT,
  ACCENT_WASH,
  ErrorBox,
  HAIRLINE,
  LoadingBlock,
  MUTED,
  SURFACE,
  errorMessage,
} from "./ui";
import { useAsyncResource } from "./useAsyncResource";

/** "4 pytania · ok. 1 min". */
export function checkSummaryText(
  texts: ReturnType<typeof useCourseView>["texts"],
  check: Pick<LessonCheck, "questionCount">,
): string {
  return `${questionCountText(texts, check.questionCount)} · ${fillTemplate(
    courseText(texts, "checkDuration"),
    { minutes: checkMinutes(check.questionCount) },
  )}`;
}

/** Bottom bar on phones (above the panel's tab bar), sticky on desktop. */
const BOTTOM_BAR = cn(
  "fixed inset-x-0 bottom-[var(--course-mobile-bottom,0px)] z-40",
  "lg:sticky lg:bottom-0 lg:z-10",
);

/** The verdict icon: drawn mark plus a text alternative ("dobrze" / "źle"). */
export function VerdictIcon({
  correct,
  className,
}: {
  correct: boolean;
  className?: string;
}) {
  const { texts } = useCourseView();
  return (
    <span
      role="img"
      aria-label={courseText(texts, correct ? "checkSrCorrect" : "checkSrWrong")}
      data-verdict-icon={correct ? "correct" : "wrong"}
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full text-white",
        correct ? "bg-emerald-700" : "bg-red-700",
        className,
      )}
    >
      {correct ? (
        <Check className="size-[60%]" strokeWidth={3} aria-hidden />
      ) : (
        <X className="size-[60%]" strokeWidth={3} aria-hidden />
      )}
    </span>
  );
}

/** The check of a lesson under its content: what it is and the latest attempt. */
export function LessonCheckCard({
  check,
  onStart,
}: {
  check: LessonCheck;
  onStart: () => void;
}) {
  const { texts } = useCourseView();
  const attempted = check.attemptCount > 0;
  const headingId = `lesson-check-${check.testId}`;
  return (
    <section
      data-lesson-check-card
      aria-labelledby={headingId}
      className={cn(SURFACE, "flex max-w-[68ch] flex-wrap items-center gap-x-4 gap-y-3 p-4")}
    >
      <span
        aria-hidden
        className={cn(
          "flex size-10 shrink-0 items-center justify-center rounded-lg",
          ACCENT_WASH,
          ACCENT_LINE_TEXT,
        )}
      >
        <ListChecks className="size-5" />
      </span>
      <div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
        <h3 id={headingId} className="font-semibold break-words">
          {check.title.trim() || courseText(texts, "checkTitle")}
        </h3>
        <p className={cn("text-sm tabular-nums", MUTED)}>
          {attempted && check.latestScorePercent != null ? (
            <>
              <span data-lesson-check-latest className="font-medium text-neutral-800 dark:text-neutral-200">
                {fillTemplate(courseText(texts, "checkLatest"), {
                  percent: check.latestScorePercent,
                })}
              </span>
              {" · "}
              {questionCountText(texts, check.questionCount)}
            </>
          ) : (
            checkSummaryText(texts, check)
          )}
        </p>
      </div>
      <Button
        data-lesson-check-start
        variant={attempted ? "outline" : "default"}
        className={cn(
          "min-h-11 w-full sm:w-auto",
          !attempted && ACCENT_BUTTON,
        )}
        onClick={onStart}
      >
        {attempted ? (
          <>
            <RotateCcw aria-hidden />
            {courseText(texts, "checkRetake")}
          </>
        ) : (
          <>
            {courseText(texts, "checkStart")}
            <ArrowRight aria-hidden />
          </>
        )}
      </Button>
    </section>
  );
}

export type CheckNext = {
  label: string;
  onNext: () => void;
};

type RunnerProps = {
  check: LessonCheck;
  /** The item after the lesson, offered on the summary. */
  next?: CheckNext;
  onClose: () => void;
  /** After the attempt is stored (one `submitTest` per attempt). */
  onSubmitted: (result: TestResult) => void;
};

/**
 * The lesson check, one question per screen: "Sprawdź" grades the answer on
 * the server (`getAnswerFeedback`), the verdict sheet explains it, and the
 * summary stores the whole attempt with one `submitTest`.
 */
export function LessonCheckRunner({ check, next, onClose, onSubmitted }: RunnerProps) {
  const { dataSource } = useCourseView();
  const test = useAsyncResource<Test>(
    () => dataSource.getTest(check.testId),
    [dataSource, check.testId],
  );
  // A new attempt starts from the first question with empty answers.
  const [attempt, setAttempt] = useState(0);

  return (
    <section
      data-lesson-check-runner
      aria-label={check.title.trim() || undefined}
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
  next,
  onClose,
  onSubmitted,
  onRetake,
}: {
  test: Test;
  next?: CheckNext;
  onClose: () => void;
  onSubmitted: (result: TestResult) => void;
  onRetake: () => void;
}) {
  const { dataSource, texts } = useCourseView();
  const track = useCourseTrack();
  // Only the kinds this player knows: an unknown one gets no screen and no answer.
  const questions = useRef(test.questions.filter(isKnownQuestion)).current;
  const startedAt = useRef(Date.now());
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<TestAnswers>({});
  const [verdicts, setVerdicts] = useState<Record<string, Verdict>>({});
  const [grading, setGrading] = useState(false);
  const [error, setError] = useState<unknown>();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<unknown>();
  const [saved, setSaved] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);
  const [footerHeight, setFooterHeight] = useState<number>();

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

  // The fixed bar covers the end of the question on phones: pad by its height.
  useLayoutEffect(() => {
    const element = footerRef.current;
    if (element == null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() =>
      setFooterHeight(element.getBoundingClientRect().height),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [finished]);

  async function grade() {
    if (question == null || dataSource.getAnswerFeedback == null) return;
    setGrading(true);
    setError(undefined);
    try {
      const feedback = await dataSource.getAnswerFeedback(
        test.id,
        question.id,
        answerOf(question),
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
      const complete: TestAnswers = {};
      for (const q of questions) complete[q.id] = answerOf(q);
      const result = await dataSource.submitTest(
        test.id,
        complete,
        Date.now() - startedAt.current,
      );
      setSaved(true);
      track("test_submitted", {
        lesson_id: test.id,
        score_bucket: scoreBucket(result.submission.scorePercent),
      });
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
    const correct = questions.filter((q) => verdicts[q.id]?.correct).length;
    return (
      <div data-lesson-check-summary className="flex flex-col gap-6">
        <CloseRow onClose={onClose} />
        <div className="-mt-2 flex flex-col gap-1">
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="text-2xl font-semibold tracking-tight tabular-nums outline-none sm:text-3xl"
          >
            {fillTemplate(courseText(texts, "checkScore"), { correct, total })}
          </h2>
          <p
            role="status"
            className={cn("text-sm", MUTED)}
            data-lesson-check-saving={saving || undefined}
          >
            {saving ? courseText(texts, "checkSaving") : ""}
          </p>
        </div>
        <ul className={cn("flex flex-col border-y", HAIRLINE)}>
          {questions.map((q) => {
            const right = verdicts[q.id]?.correct ?? false;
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
          <div role="alert" className="flex flex-col items-start gap-2 text-sm text-red-700 dark:text-red-400">
            <p>{errorMessage(saveError, texts)}</p>
            <Button variant="outline" size="sm" onClick={() => void save()}>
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
          aria-valuetext={progressLabel}
          aria-label={courseText(texts, "checkTitle")}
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
