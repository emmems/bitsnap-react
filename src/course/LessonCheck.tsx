import { ArrowRight, ListChecks, RotateCcw } from "lucide-react";
import { lazy, Suspense, type Ref } from "react";
import { cn } from "../lib/utils";
import { Button } from "../ui/button";
import { useCourseView } from "./context";
import { fillTemplate } from "./logic";
import { checkMinutes, courseText, questionCountText } from "./texts";
import type { LessonCheck, TestResult } from "./types";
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

/** The check of a lesson under its content: what it is and the latest attempt. */
export function LessonCheckCard({
  check,
  onStart,
  startRef,
}: {
  check: LessonCheck;
  onStart: () => void;
  /** The start button; focus comes back to it when the check closes. */
  startRef?: Ref<HTMLButtonElement>;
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
  onSubmitted: (result: TestResult) => void;
  /**
   * The number of questions this player shows, once the check has loaded.
   * The card and the bar offer take it, so every count on screen is the same.
   */
  onQuestionCount?: (count: number) => void;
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
