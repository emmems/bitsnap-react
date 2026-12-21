import { ArrowRight, ListChecks, PenLine, RotateCcw } from "lucide-react";
import { lazy, Suspense, type Ref } from "react";
import { cn } from "../lib/utils";
import { Button } from "../ui/button";
import { useCourseView } from "./context";
import { fillTemplate } from "./logic";
import { latestPercentFinal, openCardAction } from "./open-rules";
import { checkMinutes, courseText, questionCountText, type CourseTexts } from "./texts";
import type { InlineAnswers } from "./inline";
import type { LessonCheck, OpenAnswerStatus, Test, TestQuestion, TestResult } from "./types";
import type { AttemptRunner } from "./useTestAttempt";
import {
  ACCENT_BUTTON,
  ACCENT_LINE_TEXT,
  ACCENT_WASH,
  LoadingBlock,
  MUTED,
  SURFACE,
} from "./ui";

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

/** The card's line about the open task of the latest attempt. */
function openCardText(texts: CourseTexts, status: OpenAnswerStatus | undefined): string {
  switch (status) {
    case undefined:
    case "none":
      return "";
    case "needs_review":
      return courseText(texts, "openCardWaiting");
    case "graded":
    case "reviewed":
      return courseText(texts, "openCardGraded");
    case "revision":
      return courseText(texts, "openRevision");
    case "rejected":
      return courseText(texts, "openCardRejected");
    case "pending":
    default:
      return courseText(texts, "openCardPending");
  }
}

/** The check of a lesson under its content: what it is and the latest attempt. */
export function LessonCheckCard({
  check,
  onStart,
  onOpenTask,
  startRef,
  retake,
  score,
}: {
  check: LessonCheck;
  onStart: () => void;
  /**
   * Opens the latest attempt on its open task (since 1.49.0): `true` for
   * "Popraw odpowiedź", `false` for "Zobacz wynik". None: not offered.
   */
  onOpenTask?: (revise: boolean) => void;
  /** The start button; focus comes back to it when the check closes. */
  startRef?: Ref<HTMLButtonElement>;
  /** "Powtórz sprawdzian" instead of "Zacznij"; by default after an attempt. */
  retake?: boolean;
  /** The attempt just stored from the lesson's own questions: "2 z 2 dobrze". */
  score?: { correct: number; total: number };
}) {
  const { texts } = useCourseView();
  const attempted = retake ?? check.attemptCount > 0;
  const headingId = `lesson-check-${check.testId}`;
  const openLine = openCardText(texts, check.openStatus);
  const openAction =
    onOpenTask != null && check.latestSubmissionId != null
      ? openCardAction(check.openStatus)
      : undefined;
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
          {score != null && (
            <span
              data-lesson-check-score
              className="block text-base font-semibold text-neutral-900 dark:text-neutral-50"
            >
              {fillTemplate(courseText(texts, "checkScore"), score)}
            </span>
          )}
          {attempted && check.latestScorePercent != null && latestPercentFinal(check.openStatus) ? (
            <>
              <span data-lesson-check-latest className="font-medium text-neutral-800 dark:text-neutral-200">
                {fillTemplate(courseText(texts, "checkLatest"), {
                  percent: check.latestScorePercent,
                })}
              </span>
              {" · "}
              {questionCountText(texts, check.questionCount)}
            </>
          ) : attempted && check.openStatus != null ? (
            // An open task still being marked: the line below says its state.
            questionCountText(texts, check.questionCount)
          ) : (
            checkSummaryText(texts, check)
          )}
        </p>
        {openLine !== "" && (
          <p
            data-lesson-check-open={check.openStatus}
            className="text-sm font-medium text-neutral-800 dark:text-neutral-200"
          >
            {openLine}
          </p>
        )}
      </div>
      {openAction != null && (
        <Button
          data-lesson-check-open-action={openAction}
          variant={openAction === "revise" ? "default" : "outline"}
          className={cn("min-h-11 w-full sm:w-auto", openAction === "revise" && ACCENT_BUTTON)}
          onClick={() => onOpenTask!(openAction === "revise")}
        >
          {openAction === "revise" ? (
            <>
              <PenLine aria-hidden />
              {courseText(texts, "openRevise")}
            </>
          ) : (
            courseText(texts, "openCardView")
          )}
        </Button>
      )}
      <Button
        ref={startRef}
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

/** What a stored attempt means for the lesson (since 1.49.0). */
export type CheckSubmitted = {
  /** The open task of this attempt; unset when the check has none. */
  openStatus?: OpenAnswerStatus;
  /** Soft completion: an attempt with an open task completes the lesson. */
  completesLesson: boolean;
};

export type CheckNext = {
  label: string;
  onNext: () => void;
};

export type LessonCheckRunnerProps = {
  check: LessonCheck;
  /** The item after the lesson, offered on the summary. */
  next?: CheckNext;
  onClose: () => void;
  /** After the attempt is stored (one `submitTest` per attempt). */
  onSubmitted: (result: TestResult, info?: CheckSubmitted) => void;
  /** A new state of the open task while its grade is polled (since 1.49.0). */
  onOpenStatus?: (status: OpenAnswerStatus) => void;
  /**
   * Opens a stored attempt instead of a new one (since 1.49.0): the card's
   * "Zobacz wynik" (`revise: false`) or "Popraw odpowiedź" (`revise: true`).
   */
  resume?: { submissionId: string; revise: boolean };
  /**
   * The number of questions this player shows, once the check has loaded.
   * The card and the bar offer take it, so every count on screen is the same.
   */
  onQuestionCount?: (count: number) => void;
  /** The check, when the lesson has loaded it already (inline questions). */
  test?: Test;
  /**
   * Only these questions get a screen (the end card of a lesson that shows
   * the others inline); all the questions this player knows by default.
   */
  questionIds?: string[];
  /**
   * The lesson's inline questions and their answers: sent with this attempt
   * and listed on its summary.
   */
  inline?: { questions: TestQuestion[]; answers: InlineAnswers };
  /**
   * The attempt token of the lesson's inline questions, which this attempt
   * continues; a new attempt of its own otherwise (and on a retake).
   */
  attempt?: AttemptRunner;
};

// The runner is a separate chunk: most lesson views never open the check.
const LazyRunner = lazy(() =>
  import("./LessonCheckRunner").then((module) => ({
    default: module.LessonCheckRunner,
  })),
);

/** The lesson check, loaded on first open. */
export function LessonCheckRunner(props: LessonCheckRunnerProps) {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <LazyRunner {...props} />
    </Suspense>
  );
}
