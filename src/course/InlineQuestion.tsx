import { ArrowDown, ListChecks } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "../lib/utils";
import { Button } from "../ui/button";
import { useCourseView } from "./context";
import type { InlineAnswer } from "./inline";
import { describeAnswer, emptyAnswer, fillTemplate, isAnswered } from "./logic";
import { QuestionEditor, VerdictIcon } from "./QuestionEditors";
import { courseText } from "./texts";
import { CourseError, type QuestionAnswer, type TestQuestion } from "./types";
import { ACCENT_BORDER, ACCENT_BUTTON, ACCENT_LINE_TEXT, MUTED, errorMessage } from "./ui";
import type { AttemptRunner } from "./useTestAttempt";

/**
 * Space the lesson's bottom bar takes (`--lesson-bar`, measured by the pane):
 * a focused or scrolled-to control of a card stops above the bar, never under it.
 */
export const ABOVE_LESSON_BAR = cn(
  "scroll-mt-4 scroll-mb-[calc(var(--lesson-bar,4rem)+var(--course-mobile-bottom,0px)+1rem)]",
  "lg:scroll-mb-[calc(var(--lesson-bar,4rem)+1rem)]",
  "[&_button]:scroll-mb-[calc(var(--lesson-bar,4rem)+var(--course-mobile-bottom,0px)+1rem)]",
  "[&_input]:scroll-mb-[calc(var(--lesson-bar,4rem)+var(--course-mobile-bottom,0px)+1rem)]",
  "lg:[&_button]:scroll-mb-[calc(var(--lesson-bar,4rem)+1rem)]",
  "lg:[&_input]:scroll-mb-[calc(var(--lesson-bar,4rem)+1rem)]",
);

/**
 * A "Sprawdź się" card inside the lesson: one question of the lesson check,
 * graded on the server. The first answer counts: once graded, the card shows
 * the verdict and locks. Text below the card is never hidden.
 */
export function InlineQuestion({
  testId,
  question,
  position,
  total,
  answered,
  locked = false,
  onAnswered,
  onReadOn,
  attempt,
}: {
  testId: string;
  question: TestQuestion;
  /** 1-based place among the inline questions of the lesson. */
  position: number;
  total: number;
  /** The first answer, once given (also after a reload). */
  answered?: InlineAnswer;
  /** The attempt is stored: an unanswered card takes no answer any more. */
  locked?: boolean;
  onAnswered: (questionId: string, value: InlineAnswer) => void;
  /** "Czytaj dalej": unset when nothing follows the card. */
  onReadOn?: () => void;
  /**
   * The attempt of the lesson check: every answer goes through its Turnstile
   * gate (`run`), which decides whether a token is needed.
   */
  attempt: AttemptRunner;
}) {
  const { dataSource, texts } = useCourseView();
  const [draft, setDraft] = useState<QuestionAnswer>(() => emptyAnswer(question.config));
  const [grading, setGrading] = useState(false);
  const [error, setError] = useState<unknown>();
  // Only an answer given in this view moves the focus (not a restored one).
  const [justAnswered, setJustAnswered] = useState(false);
  const verdictRef = useRef<HTMLDivElement>(null);
  const promptId = useId();
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    // The "Sprawdź" button is gone: the verdict takes the focus.
    if (justAnswered) verdictRef.current?.focus({ preventScroll: true });
  }, [justAnswered]);

  const feedback = answered?.feedback;
  const answer = answered?.answer ?? draft;
  const canGrade =
    question.config.type === "sort_order" || isAnswered(question, draft);
  const label = courseText(texts, "inlineLabel");
  const progress = fillTemplate(courseText(texts, "checkProgress"), {
    current: position,
    total,
  });

  async function grade() {
    if (dataSource.getAnswerFeedback == null || answered != null || locked) return;
    setGrading(true);
    setError(undefined);
    try {
      const send = (attemptToken?: string) =>
        attemptToken == null
          ? dataSource.getAnswerFeedback!(testId, question.id, draft)
          : dataSource.getAnswerFeedback!(testId, question.id, draft, { attemptToken });
      const result = await attempt.run(send);
      if (!mounted.current) return;
      setJustAnswered(true);
      onAnswered(question.id, { answer: draft, feedback: result });
    } catch (e) {
      if (mounted.current) setError(e);
    } finally {
      if (mounted.current) setGrading(false);
    }
  }

  const correctText =
    feedback && !feedback.correct && feedback.correctAnswer
      ? describeAnswer(question, feedback.correctAnswer)
      : "";
  const explanation = feedback?.explanation.trim() ?? "";
  const tone =
    feedback == null ? undefined : feedback.correct ? "correct" : "wrong";

  return (
    <section
      data-inline-question={question.id}
      data-inline-state={tone ?? (locked ? "locked" : "open")}
      aria-labelledby={promptId}
      // Focusing the card starts the security check, so it is done by "Sprawdź".
      onFocusCapture={() => attempt.prepare()}
      className={cn(
        "my-8 flex max-w-[68ch] flex-col gap-3 rounded-2xl border-[1.5px] p-4 sm:p-5",
        "transition-colors duration-200 motion-reduce:transition-none",
        ABOVE_LESSON_BAR,
        tone == null && cn("bg-white dark:bg-neutral-900", ACCENT_BORDER),
        tone === "correct" &&
          "border-emerald-300 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/60",
        tone === "wrong" &&
          "border-red-300 bg-red-50 dark:border-red-800 dark:bg-red-950/60",
      )}
    >
      <p className="flex items-center justify-between gap-3 text-xs font-semibold">
        <span className="sr-only">
          {fillTemplate(courseText(texts, "inlineAria"), { current: position, total })}
        </span>
        <span
          aria-hidden
          className={cn(
            "inline-flex items-center gap-1.5",
            tone == null && ACCENT_LINE_TEXT,
            tone === "correct" && "text-emerald-800 dark:text-emerald-300",
            tone === "wrong" && "text-red-800 dark:text-red-300",
          )}
        >
          <ListChecks className="size-4" aria-hidden />
          {label}
        </span>
        <span className={cn("tabular-nums", MUTED)} aria-hidden>
          {progress}
        </span>
      </p>
      <h3
        id={promptId}
        className="text-base leading-snug font-semibold tracking-tight break-words text-neutral-900 dark:text-neutral-50"
      >
        {question.prompt}
      </h3>
      <QuestionEditor
        question={question}
        answer={answer}
        labelledBy={promptId}
        disabled={grading || answered != null || locked}
        correctAnswer={feedback?.correctAnswer}
        onChange={(value) => {
          // Fallback for a touch that did not focus (Safari does not focus radios on click).
          attempt.prepare();
          setDraft(value);
        }}
      />

      {feedback ? (
        <div
          ref={verdictRef}
          tabIndex={-1}
          role="status"
          data-inline-verdict={tone}
          className="flex items-start gap-2.5 rounded-lg text-sm leading-relaxed outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <VerdictIcon correct={feedback.correct} className="mt-0.5 size-6" />
          <div className="flex min-w-0 flex-col gap-1">
            <p
              className={cn(
                "text-base font-semibold tracking-tight",
                feedback.correct
                  ? "text-emerald-800 dark:text-emerald-300"
                  : "text-red-800 dark:text-red-300",
              )}
            >
              {courseText(texts, feedback.correct ? "checkCorrect" : "checkWrong")}
            </p>
            {correctText !== "" && (
              <p className="break-words text-neutral-900 dark:text-neutral-100">
                <span className="font-semibold">{texts.testCorrectAnswer}:</span>{" "}
                {correctText}
              </p>
            )}
            {explanation !== "" && (
              <p
                data-inline-why
                className="break-words text-neutral-800 dark:text-neutral-200"
              >
                <span className="font-semibold">{courseText(texts, "checkWhy")}</span>{" "}
                {explanation}
              </p>
            )}
          </div>
        </div>
      ) : locked ? (
        <p data-inline-locked className={cn("text-sm", MUTED)}>
          {courseText(texts, "inlineLocked")}
        </p>
      ) : (
        <div className="flex flex-col items-stretch gap-2 sm:items-start">
          {error != null && (
            <p
              role="alert"
              data-inline-error
              className={cn(
                "text-sm",
                // Too many answers at once: nothing is wrong, wait and retry.
                error instanceof CourseError && error.code === "rate_limited"
                  ? "text-neutral-700 dark:text-neutral-300"
                  : "text-red-700 dark:text-red-400",
              )}
            >
              {errorMessage(error, texts)}
            </p>
          )}
          <Button
            data-inline-grade
            className={cn(ACCENT_BUTTON, "min-h-11 sm:min-w-32")}
            disabled={!canGrade || grading}
            onClick={() => void grade()}
          >
            {grading
              ? courseText(texts, "checkGrading")
              : error != null
                ? texts.retry
                : courseText(texts, "checkSubmit")}
          </Button>
        </div>
      )}

      {feedback && onReadOn && (
        <button
          type="button"
          data-inline-read-on
          className={cn(
            "-mx-1 inline-flex min-h-11 items-center gap-1.5 self-start rounded-md px-1 text-sm font-semibold underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50",
            ACCENT_LINE_TEXT,
          )}
          onClick={onReadOn}
        >
          {courseText(texts, "inlineReadOn")}
          <ArrowDown className="size-4" aria-hidden />
        </button>
      )}
    </section>
  );
}
