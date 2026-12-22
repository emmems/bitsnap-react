/**
 * The result screens of an open task (since 1.49.0). Thin: what shows when
 * comes from the session of `open-answer.ts` (`OpenTaskState.screen`); this
 * file only draws it. Loaded with the lesson check runner, or lazily by a
 * course test, so the course entry does not grow.
 */
import { Check, ChevronDown, Clock, LoaderCircle, MessageSquareText, PenLine, X } from "lucide-react";
import { useEffect, useRef, type ReactNode, type Ref } from "react";
import { cn } from "../lib/utils";
import { Button } from "../ui/button";
import { useCourseView } from "./context";
import { fillTemplate } from "./logic";
import { criteriaMet, markedBy, type OpenTaskState } from "./open-answer";
import { useOpenTaskTexts } from "./useOpenTaskTexts";
import { courseText } from "./texts";
import type { TestQuestion } from "./types";
import { ACCENT_BUTTON, ErrorBox, HAIRLINE, MUTED } from "./ui";

/** "21 gru, 14:20". */
function sentAt(date: Date | undefined): string {
  if (date == null) return "";
  try {
    return date.toLocaleString(undefined, {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return date.toLocaleString();
  }
}

/** A round glyph at the head of a state: neutral, never the colour of an error. */
function StateMark({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "amber" }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-11 shrink-0 items-center justify-center rounded-full",
        tone === "amber"
          ? "bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
          : "bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200",
      )}
    >
      {children}
    </span>
  );
}

function StateHead({
  mark,
  title,
  children,
  headingRef,
}: {
  mark: ReactNode;
  title: string;
  children?: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  return (
    <div className="flex items-start gap-3.5">
      {mark}
      <div className="flex min-w-0 flex-col gap-1 pt-1">
        <h3
          ref={headingRef}
          tabIndex={-1}
          className="text-lg leading-snug font-semibold tracking-tight text-balance outline-none"
        >
          {title}
        </h3>
        {children}
      </div>
    </div>
  );
}

/** The learner's own text, quoted, with the time it was sent. */
function SentAnswer({ text, date }: { text: string; date?: Date }) {
  const t = useOpenTaskTexts();
  if (text.trim() === "") return null;
  const when = sentAt(date);
  return (
    <figure data-open-sent className={cn("flex flex-col gap-1.5 rounded-xl border p-4", HAIRLINE)}>
      <figcaption className={cn("text-xs font-medium", MUTED)}>
        {t.openAnswerLabel}
      </figcaption>
      <blockquote className="text-sm leading-relaxed break-words whitespace-pre-wrap text-neutral-800 dark:text-neutral-200">
        {text}
      </blockquote>
      {when !== "" && (
        <p className={cn("text-xs tabular-nums", MUTED)}>
          {fillTemplate(t.openSent, { date: when })}
        </p>
      )}
    </figure>
  );
}

function Reference({ text }: { text: string }) {
  const t = useOpenTaskTexts();
  if (text.trim() === "") return null;
  return (
    <details data-open-reference className={cn("group rounded-xl border", HAIRLINE)}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-4 text-sm font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
        {t.openReference}
        <ChevronDown
          aria-hidden
          className={cn("size-4 shrink-0 transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none", MUTED)}
        />
      </summary>
      <p className="px-4 pb-4 text-sm leading-relaxed break-words whitespace-pre-wrap text-neutral-700 dark:text-neutral-300">
        {text}
      </p>
    </details>
  );
}

/** The course author's comment: its own heading, the amber of the author. */
export function OpenComment({ text }: { text: string }) {
  const t = useOpenTaskTexts();
  if (text.trim() === "") return null;
  return (
    <div
      data-open-comment
      className="flex flex-col gap-1.5 rounded-xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-900/70 dark:bg-amber-950/40"
    >
      <p className="flex items-center gap-2 text-sm font-semibold text-amber-900 dark:text-amber-200">
        <MessageSquareText className="size-4" aria-hidden />
        {t.openRevisionComment}
      </p>
      <p className="text-sm leading-relaxed break-words whitespace-pre-wrap text-amber-950 dark:text-amber-50">
        {text}
      </p>
    </div>
  );
}

/** The criteria before marks: what is being checked. */
function PlainCriteria({ question }: { question: TestQuestion }) {
  const t = useOpenTaskTexts();
  if (question.config.type !== "open" || question.config.criteria.length === 0) return null;
  return (
    <section className="flex flex-col gap-2" data-open-criteria-plain>
      <h4 className={cn("text-xs font-medium", MUTED)}>{t.openCriteria}</h4>
      <ul className="flex flex-col gap-1.5 text-sm text-neutral-700 dark:text-neutral-300">
        {question.config.criteria.map((criterion, index) => (
          <li key={index} className="flex gap-2.5">
            <span
              aria-hidden
              className="mt-[0.6em] size-1.5 shrink-0 rounded-full bg-neutral-400 dark:bg-neutral-500"
            />
            <span className="min-w-0 break-words">{criterion.text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The heading of a screen, as plain text (the status line). */
function screenTitle(
  screen: OpenTaskState["screen"],
  t: ReturnType<typeof useOpenTaskTexts>,
  revision: string,
  result: OpenTaskState["result"],
): string {
  switch (screen) {
    case "sending":
      return t.openSending;
    case "loading":
      return t.openLoading;
    case "checking":
      return t.openChecking;
    case "waiting_author":
    case "waiting_later":
      return t.openWaiting;
    case "graded": {
      const { met, total } = criteriaMet(result ?? { criteria: [] });
      const title = t[markedBy(result?.status ?? "graded") === "author" ? "openMarkedAuthor" : "openMarkedAi"];
      return total > 0 ? `${title} · ${fillTemplate(t.openMet, { met, total })}` : title;
    }
    case "rejected":
      return t.openRejected;
    case "revision":
      return revision;
    case "skipped":
      return t.openSkipped;
    default:
      return "";
  }
}

export type OpenTaskResultProps = {
  state: OpenTaskState;
  question: TestQuestion;
  /**
   * "Popraw odpowiedź", the one primary action of the rejected and revision
   * screens; none: not offered (a course test retries as a whole). "Pomiń
   * zadanie" after a rejection is the caller's way out of the check.
   */
  onRevise?: () => void;
  /** Reads the stored attempt again after a failure. */
  onRetry?: () => void;
  /** "Możesz iść dalej, lekcja jest już ukończona." under the waiting states. */
  lessonDone?: boolean;
  /** Focus the heading when the screen changes (the check's flow). */
  autoFocus?: boolean;
};

/** One state of a sent (or skipped) open task. */
export function OpenTaskResult({
  state,
  question,
  onRevise,
  onRetry,
  lessonDone,
  autoFocus,
}: OpenTaskResultProps) {
  const { texts } = useCourseView();
  const t = useOpenTaskTexts();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const { screen, result } = state;
  useEffect(() => {
    if (autoFocus) headingRef.current?.focus({ preventScroll: true });
  }, [autoFocus, screen]);

  const goOn = lessonDone ? (
    <p className={cn("text-sm", MUTED)}>{t.openGoOn}</p>
  ) : null;
  const sent = <SentAnswer text={state.text} date={state.submittedAt} />;

  let body: ReactNode;
  switch (screen) {
    case "loading":
    case "sending":
      body = (
        <StateHead
          headingRef={headingRef}
          mark={
            <StateMark>
              <LoaderCircle className="size-5 animate-spin motion-reduce:animate-none" />
            </StateMark>
          }
          title={t[screen === "sending" ? "openSending" : "openLoading"]}
        />
      );
      break;
    case "load_error":
      body = <ErrorBox error={state.error} onRetry={onRetry} />;
      break;
    case "checking":
      body = (
        <>
          <StateHead
            headingRef={headingRef}
            mark={
              <StateMark>
                <LoaderCircle className="size-5 animate-spin motion-reduce:animate-none" />
              </StateMark>
            }
            title={t.openChecking}
          >
            <p className={cn("text-sm", MUTED)}>{t.openCheckingNote}</p>
            {goOn}
          </StateHead>
          <PlainCriteria question={question} />
          {sent}
        </>
      );
      break;
    case "waiting_author":
    case "waiting_later":
      body = (
        <>
          <StateHead
            headingRef={headingRef}
            mark={
              <StateMark tone="amber">
                <Clock className="size-5" />
              </StateMark>
            }
            title={t.openWaiting}
          >
            <p className="text-sm text-neutral-700 dark:text-neutral-300">
              {t[screen === "waiting_author" ? "openWaitingAuthor" : "openWaitingLater"]}
            </p>
            {goOn}
          </StateHead>
          {sent}
          <Reference text={result?.referenceAnswer ?? ""} />
        </>
      );
      break;
    case "graded": {
      const { met, total } = criteriaMet(result ?? { criteria: [] });
      const feedback = result?.feedback;
      const by = markedBy(result?.status ?? "graded");
      body = (
        <>
          {/* Who marked it, then what was met: one grade, never a second number. */}
          <div className="flex flex-col gap-1">
            <h3
              ref={headingRef}
              tabIndex={-1}
              data-open-graded={by}
              className="text-lg font-semibold tracking-tight outline-none"
            >
              {t[by === "author" ? "openMarkedAuthor" : "openMarkedAi"]}
            </h3>
            {total > 0 && (
              <p
                data-open-met
                className="text-base leading-snug font-medium tabular-nums text-neutral-800 dark:text-neutral-200"
              >
                {fillTemplate(t.openMet, { met, total })}
              </p>
            )}
          </div>
          {total > 0 && (
            <ul className={cn("flex flex-col border-y", HAIRLINE)} data-open-marks>
              {result!.criteria.map((criterion, index) => (
                <li
                  key={index}
                  data-covered={criterion.covered}
                  className={cn("flex items-start gap-3 border-t py-3 first:border-t-0", HAIRLINE)}
                >
                  <span
                    role="img"
                    aria-label={t[criterion.covered ? "openCriterionMet" : "openCriterionMissed"]}
                    className={cn(
                      "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full",
                      criterion.covered
                        ? "bg-emerald-700 text-white dark:bg-emerald-600"
                        : "border-2 border-neutral-400 text-neutral-500 dark:border-neutral-500 dark:text-neutral-400",
                    )}
                  >
                    {criterion.covered ? (
                      <Check className="size-3.5" strokeWidth={3} aria-hidden />
                    ) : (
                      <X className="size-3" strokeWidth={3} aria-hidden />
                    )}
                  </span>
                  <span className="flex min-w-0 flex-col gap-1 text-sm">
                    <span className="break-words text-neutral-900 dark:text-neutral-100">{criterion.text}</span>
                    {!criterion.covered && criterion.hint.trim() !== "" && (
                      <span className="leading-relaxed break-words text-neutral-600 dark:text-neutral-400">
                        <span className="font-semibold text-neutral-800 dark:text-neutral-200">
                          {t.openAuthorHint}
                        </span>{" "}
                        {criterion.hint}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {feedback && (
            <section
              data-open-feedback={feedback.source}
              className="flex flex-col gap-1.5 rounded-xl bg-neutral-100 p-4 dark:bg-neutral-800/70"
            >
              <h4 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                {t[feedback.source === "author" ? "openFeedbackAuthor" : "openFeedbackAi"]}
              </h4>
              <p className="max-w-[60ch] text-sm leading-relaxed break-words whitespace-pre-wrap text-neutral-800 dark:text-neutral-200">
                {feedback.text}
              </p>
            </section>
          )}
          <OpenComment text={result?.sellerComment ?? ""} />
          {sent}
          <Reference text={result?.referenceAnswer ?? ""} />
        </>
      );
      break;
    }
    case "rejected":
      body = (
        <>
          <StateHead
            headingRef={headingRef}
            mark={
              <StateMark>
                <PenLine className="size-5" />
              </StateMark>
            }
            title={t.openRejected}
          >
            <p className="text-sm text-neutral-700 dark:text-neutral-300">
              {t.openRejectedNote}
            </p>
          </StateHead>
          <div className={cn("flex flex-col gap-1 rounded-xl border p-4", HAIRLINE)}>
            <p className={cn("text-xs font-medium", MUTED)}>{t.openTask}</p>
            <p className="text-sm leading-relaxed break-words">{question.prompt}</p>
          </div>
        </>
      );
      break;
    case "revision":
      body = (
        <>
          <StateHead
            headingRef={headingRef}
            mark={
              <StateMark tone="amber">
                <PenLine className="size-5" />
              </StateMark>
            }
            title={courseText(texts, "openRevision")}
          >
            <p className="text-sm text-neutral-700 dark:text-neutral-300">
              {t.openReviseNote}
            </p>
          </StateHead>
          <OpenComment text={result?.sellerComment ?? ""} />
          <PlainCriteria question={question} />
          {sent}
        </>
      );
      break;
    case "skipped":
      body = (
        <StateHead
          headingRef={headingRef}
          mark={
            <StateMark>
              <PenLine className="size-5" />
            </StateMark>
          }
          title={t.openSkipped}
        >
          <p className={cn("text-sm", MUTED)}>{t.openSkippedNote}</p>
        </StateHead>
      );
      break;
    case "edit":
    default:
      return null;
  }

  const revisable = (screen === "rejected" || screen === "revision") && onRevise != null;
  // One announcement per screen: with `autoFocus` the focused heading is read
  // out; without it (a course test) the status line says the new title.
  return (
    <section
      data-open-result={screen}
      aria-busy={screen === "checking" || screen === "loading" || screen === "sending"}
      className="flex flex-col gap-4"
    >
      <p role="status" className="sr-only" data-open-status>
        {autoFocus ? "" : screenTitle(screen, t, courseText(texts, "openRevision"), result)}
      </p>
      {body}
      {revisable && (
        <Button
          data-open-revise
          className={cn(ACCENT_BUTTON, "min-h-12 w-full sm:w-auto sm:self-start sm:px-6")}
          onClick={onRevise}
        >
          <PenLine aria-hidden />
          {courseText(texts, "openRevise")}
        </Button>
      )}
    </section>
  );
}
