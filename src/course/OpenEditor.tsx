import { useEffect, useId, useRef } from "react";
import { cn } from "../lib/utils";
import { fillTemplate } from "./logic";
import { counterAnnouncement } from "./open-counter";
import { clampOpenText, openMaxChars } from "./open-rules";
import { useOpenTaskTexts } from "./useOpenTaskTexts";
import type { AnswerEditorProps } from "./QuestionEditors";
import type { QuestionAnswer } from "./types";
import { HAIRLINE } from "./ui";

/** The caret's line in the viewport: a hidden copy of the field up to the caret. */
function caretBottom(field: HTMLTextAreaElement): number {
  const style = getComputedStyle(field);
  const mirror = document.createElement("div");
  for (const name of [
    "boxSizing", "width", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
    "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth", "borderStyle",
    "fontFamily", "fontSize", "fontWeight", "letterSpacing", "lineHeight", "tabSize",
  ] as const) {
    mirror.style[name] = style[name];
  }
  mirror.style.cssText += ";position:absolute;visibility:hidden;top:0;left:-9999px;white-space:pre-wrap;overflow-wrap:break-word;";
  mirror.textContent = field.value.slice(0, field.selectionEnd ?? field.value.length);
  const mark = document.createElement("span");
  mark.textContent = "\u200b";
  mirror.appendChild(mark);
  document.body.appendChild(mirror);
  const bottom = mark.offsetTop + mark.offsetHeight;
  mirror.remove();
  return field.getBoundingClientRect().top + bottom - field.scrollTop;
}

/**
 * Keeps the caret above a bar fixed over the bottom of the screen (the
 * check's send bar) and above a software keyboard: scrolls the page by the
 * part of the caret's line that is covered.
 */
function revealCaret(field: HTMLTextAreaElement | null, coveredBottom: number) {
  if (field == null || document.activeElement !== field) return;
  const view = window.visualViewport;
  const visibleBottom = (view ? view.offsetTop + view.height : window.innerHeight) - coveredBottom - 12;
  const covered = caretBottom(field) - visibleBottom;
  if (covered > 0) window.scrollBy(0, covered);
}

/**
 * An open task (since 1.49.0): the criteria up front ("Na co zwrócimy
 * uwagę", never behind a toggle), then the text field with its counter. Its
 * own chunk: `QuestionEditor` loads it when a question is an open task.
 * A correction (`criteriaAfter`) puts the field first, right under the
 * author's comment, and the criteria under it.
 */
export function OpenEditor({
  question,
  answer,
  disabled,
  onChange,
  large,
  labelledBy,
  criteriaAfter = false,
  coveredBottom,
}: AnswerEditorProps<Extract<QuestionAnswer, { type: "open" }>> & {
  /** The criteria under the field (a correction: the field follows the comment). */
  criteriaAfter?: boolean;
  /**
   * The height of a bar fixed over the bottom of the screen (measured): the
   * field scrolls clear of it and its caret stays above it.
   */
  coveredBottom?: number;
}) {
  const t = useOpenTaskTexts();
  const criteriaId = useId();
  const counterId = useId();
  const noteId = useId();
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const covered = useRef(0);
  covered.current = coveredBottom ?? 0;
  // A software keyboard opening (or closing) moves the bottom edge.
  useEffect(() => {
    const view = window.visualViewport;
    if (view == null) return;
    const onResize = () => revealCaret(fieldRef.current, covered.current);
    view.addEventListener("resize", onResize);
    return () => view.removeEventListener("resize", onResize);
  }, []);
  if (question.config.type !== "open") return null;
  const max = openMaxChars(question.config);
  const { criteria } = question.config;
  const count = answer.text.length;
  const near = count >= max * 0.9;
  const criteriaBox = criteria.length > 0 && (
    <section
      aria-labelledby={criteriaId}
      data-open-criteria
      className={cn("rounded-xl border p-4", HAIRLINE)}
    >
      <h3 id={criteriaId} className="text-sm font-semibold">
        {t.openCriteria}
      </h3>
      <ul className="mt-2 flex flex-col gap-1.5 text-sm leading-relaxed text-neutral-700 dark:text-neutral-300">
        {criteria.map((criterion, index) => (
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
  return (
    <div className="flex flex-col gap-4" data-open-editor>
      {!criteriaAfter && criteriaBox}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-3">
          <label htmlFor={`open-${question.id}`} className="text-sm font-medium">
            {t.openAnswerLabel}
          </label>
          <span
            aria-hidden
            data-open-counter
            className={cn(
              "text-xs tabular-nums",
              near
                ? "font-medium text-amber-800 dark:text-amber-300"
                : "text-neutral-500 dark:text-neutral-400",
            )}
          >
            {fillTemplate(t.openCounter, { count, max })}
          </span>
        </div>
        {/* Who grades, before the field: it stays in view while typing. */}
        <p id={noteId} className="mb-1 text-sm text-neutral-600 dark:text-neutral-300">
          {t.openAiNote}
        </p>
        <textarea
          ref={fieldRef}
          id={`open-${question.id}`}
          data-open-text
          value={answer.text}
          maxLength={max}
          disabled={disabled}
          rows={large ? 7 : 5}
          aria-describedby={[labelledBy, criteria.length > 0 ? criteriaId : "", counterId, noteId]
            .filter(Boolean)
            .join(" ")}
          onChange={(event) => {
            onChange({ type: "open", text: clampOpenText(event.target.value, max) });
            revealCaret(event.currentTarget, covered.current);
          }}
          // The browser scrolls a focused field into view, then the caret
          // goes above the bar (the frame after, once its scroll is done).
          onFocus={(event) => {
            const field = event.currentTarget;
            requestAnimationFrame(() => revealCaret(field, covered.current));
          }}
          style={
            coveredBottom
              ? { scrollMarginBottom: `${coveredBottom + 16}px`, scrollMarginTop: "1rem" }
              : undefined
          }
          className={cn(
            "w-full resize-y rounded-xl border bg-white px-3.5 py-3 leading-relaxed text-neutral-900",
            "dark:bg-neutral-950 dark:text-neutral-50",
            // A neutral-500 edge in both themes (over 4:1): an editable field,
            // never confused with a submitted answer, before it has focus.
            "border-neutral-500",
            "placeholder:text-neutral-500 dark:placeholder:text-neutral-400",
            // The focus edge takes the brand-safe line colour (3:1 on the surface).
            "outline-none focus-visible:border-[var(--course-accent-line,var(--course-accent,var(--primary)))] focus-visible:ring-[3px] focus-visible:ring-ring/50",
            "dark:focus-visible:border-[var(--course-accent-dark-line,var(--course-accent-dark,var(--course-accent,#fafafa)))]",
            "disabled:cursor-default disabled:opacity-70",
            large ? "min-h-40 text-base" : "min-h-32 text-sm",
          )}
        />
        <span id={counterId} className="sr-only">
          {fillTemplate(t.openCounterSr, { count, max })}
        </span>
        <span className="sr-only" aria-live="polite" data-open-counter-live>
          {counterAnnouncement(count, max, t)}
        </span>
      </div>
      {criteriaAfter && criteriaBox}
    </div>
  );
}

export default OpenEditor;
