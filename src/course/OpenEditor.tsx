import { useId } from "react";
import { cn } from "../lib/utils";
import { fillTemplate } from "./logic";
import { counterAnnouncement } from "./open-counter";
import { clampOpenText, openMaxChars } from "./open-rules";
import { useOpenTaskTexts } from "./useOpenTaskTexts";
import type { AnswerEditorProps } from "./QuestionEditors";
import type { QuestionAnswer } from "./types";
import { HAIRLINE } from "./ui";

/**
 * An open task (since 1.49.0): the criteria up front ("Na co zwrócimy
 * uwagę", never behind a toggle), then the text field with its counter. Its
 * own chunk: `QuestionEditor` loads it when a question is an open task.
 */
export function OpenEditor({
  question,
  answer,
  disabled,
  onChange,
  large,
  labelledBy,
}: AnswerEditorProps<Extract<QuestionAnswer, { type: "open" }>>) {
  const t = useOpenTaskTexts();
  const criteriaId = useId();
  const counterId = useId();
  const noteId = useId();
  if (question.config.type !== "open") return null;
  const max = openMaxChars(question.config);
  const { criteria } = question.config;
  const count = answer.text.length;
  const near = count >= max * 0.9;
  return (
    <div className="flex flex-col gap-4" data-open-editor>
      {criteria.length > 0 && (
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
      )}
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
          id={`open-${question.id}`}
          data-open-text
          value={answer.text}
          maxLength={max}
          disabled={disabled}
          rows={large ? 7 : 5}
          aria-describedby={[labelledBy, criteria.length > 0 ? criteriaId : "", counterId, noteId]
            .filter(Boolean)
            .join(" ")}
          onChange={(event) =>
            onChange({ type: "open", text: clampOpenText(event.target.value, max) })
          }
          className={cn(
            "w-full resize-y rounded-xl border bg-white px-3.5 py-3 leading-relaxed text-neutral-900",
            "dark:bg-neutral-950 dark:text-neutral-50",
            "border-neutral-300 dark:border-neutral-700",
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
    </div>
  );
}

export default OpenEditor;
