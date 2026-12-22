import { ArrowDown, ListChecks, PlayCircle } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "../lib/utils";
import { Button } from "../ui/button";
import { useCourseView } from "./context";
import type { InlineAnswer } from "./inline";
import { describeAnswer, emptyAnswer, fillTemplate, isAnswered } from "./logic";
import { QuestionEditor, VerdictIcon } from "./QuestionEditors";
import { courseText } from "./texts";
import { CourseError, type QuestionAnswer, type TestQuestion } from "./types";
import { ACCENT_BORDER, ACCENT_BUTTON, ACCENT_LINE_TEXT, HAIRLINE, MUTED, errorMessage } from "./ui";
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
  afterVideo = false,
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
  /** Placed under the video: "Pytanie do filmu", and reading on leads to the text. */
  afterVideo?: boolean;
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
  const label = courseText(texts, afterVideo ? "inlineVideoLabel" : "inlineLabel");
  const progress = fillTemplate(courseText(texts, "inlinePosition"), {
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
      // The card stays a lesson surface; only the verdict carries the colour.
      className={cn(
        "my-8 flex max-w-[68ch] flex-col gap-3 rounded-2xl border-[1.5px] bg-white p-4 sm:p-5 dark:bg-neutral-900",
        "transition-colors duration-200 motion-reduce:transition-none",
        ABOVE_LESSON_BAR,
        tone == null ? ACCENT_BORDER : HAIRLINE,
      )}
    >
      <p className="flex items-center justify-between gap-3 text-[13px] leading-snug font-semibold">
        <span className="sr-only">
          {fillTemplate(courseText(texts, "inlineAria"), { current: position, total })}
        </span>
        <span
          aria-hidden
          className={cn(
            "inline-flex items-center gap-1.5",
            tone == null ? ACCENT_LINE_TEXT : "text-neutral-700 dark:text-neutral-300",
          )}
        >
          {afterVideo ? (
            <PlayCircle className="size-4" aria-hidden />
          ) : (
            <ListChecks className="size-4" aria-hidden />
          )}
          {label}
        </span>
        <span className={cn("font-medium tabular-nums", MUTED)} aria-hidden>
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
        graded={feedback?.correct}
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
          className={cn(
            "flex items-start gap-2.5 rounded-xl p-3 text-sm leading-relaxed outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
            feedback.correct
              ? "bg-emerald-50 dark:bg-emerald-950/60"
              : "bg-red-50 dark:bg-red-950/60",
          )}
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
              // A choice row already says which one is right: here only for screen readers.
              <p
                className={cn(
                  "break-words text-neutral-900 dark:text-neutral-100",
                  question.config.type === "mcq" && "sr-only",
                )}
              >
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
          className="-mx-1 -mt-1 inline-flex min-h-11 items-center gap-1.5 self-start rounded-md px-1 text-sm font-semibold text-neutral-900 underline underline-offset-4 outline-none hover:decoration-2 focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:text-neutral-50"
          onClick={onReadOn}
        >
          {courseText(texts, afterVideo ? "inlineReadOnVideo" : "inlineReadOn")}
          <ArrowDown className={cn("size-4", ACCENT_LINE_TEXT)} aria-hidden />
        </button>
      )}
    </section>
  );
}
