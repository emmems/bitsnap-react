/**
 * The answer inputs of every question kind, shared by the test page and the
 * lesson check: one renderer, so both look and behave the same.
 */
import { ArrowDown, ArrowUp, Check, X } from "lucide-react";
import { lazy, Suspense, useId, useState } from "react";
import { cn } from "../lib/utils";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { useCourseView } from "./context";
import { fillTemplate, moveItem, splitGapTemplate } from "./logic";
import type { QuestionAnswer, TestQuestion } from "./types";
import { courseText } from "./texts";
import { ACCENT_BORDER, ACCENT_WASH, HAIRLINE } from "./ui";

/** A choice card: hairline border, accent border and wash once selected. */
const CHOICE = cn(
  "flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 text-sm transition-colors",
  "border-neutral-200 hover:bg-neutral-50 dark:border-neutral-800 dark:hover:bg-neutral-800/60",
  "has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50",
  "has-[:disabled]:cursor-default has-[:disabled]:hover:bg-transparent",
);
const CHOICE_SELECTED = cn(ACCENT_BORDER, ACCENT_WASH);
/** Large tap rows of the lesson check (one question per screen). */
const CHOICE_LARGE = "min-h-12 rounded-xl px-4 py-3 text-base";
const CHOICE_RIGHT =
  "border-emerald-600 bg-emerald-50 dark:border-emerald-500 dark:bg-emerald-950/50";
const CHOICE_WRONG =
  "border-red-600 bg-red-50 dark:border-red-500 dark:bg-red-950/50";
/** A right choice the learner did not pick (multi): dashed, no fill. */
const CHOICE_MISSED = "border-dashed border-emerald-600 dark:border-emerald-500";
/** The second line of a graded row: "Twój wybór", "Poprawna odpowiedź". */
const ROW_NOTE = "mt-0.5 block text-[13px] leading-snug font-medium text-neutral-700 dark:text-neutral-300";

const CHOICE_INPUT =
  "mt-0.5 size-4 shrink-0 accent-[var(--course-accent,var(--primary))] dark:accent-[var(--course-accent-dark,var(--course-accent,var(--primary)))]";

export type AnswerEditorProps<A extends QuestionAnswer> = {
  question: TestQuestion;
  answer: A;
  disabled: boolean;
  onChange: (answer: A) => void;
  large?: boolean;
  /** The graded answer key: marks the right and the wrongly chosen rows. */
  correctAnswer?: QuestionAnswer;
  /** Id of the visible prompt: the group is named by it, then by its hint. */
  labelledBy?: string;
  /**
   * The answer is graded: the inputs read as a record (no move arrows, the
   * typed gap at full contrast). `true` right, `false` wrong.
   */
  graded?: boolean;
  /** Replaces the editor's instruction (e.g. "Twoja kolejność" once graded). */
  hint?: string;
};

/** `aria-labelledby` of an editor's group: the prompt, then the hint. */
function groupLabel(labelledBy: string | undefined, hintId: string) {
  return labelledBy ? `${labelledBy} ${hintId}` : undefined;
}

function McqEditor({
  question,
  answer,
  disabled,
  onChange,
  large,
  correctAnswer,
  labelledBy,
}: AnswerEditorProps<Extract<QuestionAnswer, { type: "mcq" }>>) {
  const { texts } = useCourseView();
  const hintId = useId();
  if (question.config.type !== "mcq") return null;
  const { choices, multiple } = question.config;
  const rightIds =
    correctAnswer?.type === "mcq" ? new Set(correctAnswer.selectedIds) : undefined;
  return (
    <fieldset
      className={cn("flex flex-col", large ? "gap-2.5" : "gap-2")}
      disabled={disabled}
      aria-labelledby={groupLabel(labelledBy, hintId)}
    >
      {/* Once marked, the instruction is for screen readers only: the marks say the rest. */}
      <legend
        id={hintId}
        className={rightIds ? "sr-only" : "mb-2 text-xs text-neutral-500 dark:text-neutral-400"}
      >
        {multiple ? texts.mcqMultiple : texts.mcqSingle}
      </legend>
      {choices.map((choice) => {
        const checked = answer.selectedIds.includes(choice.id);
        const mark =
          rightIds == null
            ? undefined
            : rightIds.has(choice.id)
              ? checked || !multiple
                ? "right"
                : "missed"
              : checked
                ? "wrong"
                : undefined;
        // What the mark means for this learner: their pick, or the right one they left.
        const note =
          mark == null
            ? ""
            : checked
              ? courseText(texts, "checkYourChoice")
              : mark === "missed"
                ? courseText(texts, "checkMissed")
                : texts.testCorrectAnswer;
        return (
          <label
            key={choice.id}
            data-selected={checked || undefined}
            data-mark={mark}
            className={cn(
              CHOICE,
              large && CHOICE_LARGE,
              checked && !mark && CHOICE_SELECTED,
              mark === "right" && CHOICE_RIGHT,
              mark === "missed" && CHOICE_MISSED,
              mark === "wrong" && CHOICE_WRONG,
              rightIds != null && !mark && "text-neutral-600 dark:text-neutral-300",
            )}
          >
            <input
              className={CHOICE_INPUT}
              type={multiple ? "checkbox" : "radio"}
              name={`q-${question.id}`}
              checked={checked}
              onChange={() =>
                onChange({
                  type: "mcq",
                  selectedIds: multiple
                    ? checked
                      ? answer.selectedIds.filter((id) => id !== choice.id)
                      : [...answer.selectedIds, choice.id]
                    : [choice.id],
                })
              }
            />
            <span className="min-w-0 flex-1 break-words">
              {choice.label}
              {note !== "" && <span className={ROW_NOTE}>{note}</span>}
            </span>
            {mark && (
              <span
                role="img"
                aria-label={courseText(
                  texts,
                  mark === "wrong" ? "checkSrWrong" : "checkSrCorrect",
                )}
                className={cn(
                  "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full",
                  mark === "right" && "bg-emerald-700 text-white dark:bg-emerald-600",
                  mark === "missed" &&
                    "border-2 border-emerald-700 text-emerald-700 dark:border-emerald-400 dark:text-emerald-400",
                  mark === "wrong" && "bg-red-700 text-white dark:bg-red-600",
                )}
              >
                {mark !== "wrong" ? (
                  <Check className="size-3.5" strokeWidth={3} aria-hidden />
                ) : (
                  <X className="size-3.5" strokeWidth={3} aria-hidden />
                )}
              </span>
            )}
          </label>
        );
      })}
    </fieldset>
  );
}

function TodolistEditor({
  question,
  answer,
  disabled,
  onChange,
  large,
  labelledBy,
}: AnswerEditorProps<Extract<QuestionAnswer, { type: "todolist" }>>) {
  const { texts } = useCourseView();
  const hintId = useId();
  if (question.config.type !== "todolist") return null;
  return (
    <fieldset
      className="flex flex-col gap-2"
      disabled={disabled}
      aria-labelledby={groupLabel(labelledBy, hintId)}
    >
      <legend id={hintId} className="mb-2 text-xs text-neutral-500 dark:text-neutral-400">
        {texts.todoHint}
      </legend>
      {question.config.steps.map((step) => {
        const checked = answer.checkedIds.includes(step.id);
        return (
          <label
            key={step.id}
            data-selected={checked || undefined}
            className={cn(CHOICE, large && CHOICE_LARGE, checked && CHOICE_SELECTED)}
          >
            <input
              className={CHOICE_INPUT}
              type="checkbox"
              checked={checked}
              onChange={() =>
                onChange({
                  type: "todolist",
                  checkedIds: checked
                    ? answer.checkedIds.filter((id) => id !== step.id)
                    : [...answer.checkedIds, step.id],
                })
              }
            />
            <span className="break-words">
              {step.label}
              {step.required && (
                <span className="ml-2 text-xs text-neutral-500 dark:text-neutral-400">
                  ({texts.todoRequired})
                </span>
              )}
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

function FillGapEditor({
  question,
  answer,
  disabled,
  onChange,
  large,
  labelledBy,
  graded,
}: AnswerEditorProps<Extract<QuestionAnswer, { type: "fill_gap" }>>) {
  const { texts } = useCourseView();
  if (question.config.type !== "fill_gap") return null;
  const segments = splitGapTemplate(
    question.config.template,
    question.config.blanks,
  );
  const nodes = [];
  for (let index = 0; index < segments.length; index++) {
    const segment = segments[index]!;
    if (segment.type === "text") {
      nodes.push(
        <span key={index} className="whitespace-pre-wrap">
          {segment.text}
        </span>,
      );
      continue;
    }
    // Punctuation right after a gap stays on the gap's line ("Odśwież ,").
    const after = segments[index + 1];
    const glued = after?.type === "text" ? /^[.,;:!?)»”]+/.exec(after.text)?.[0] ?? "" : "";
    if (glued !== "" && after?.type === "text") {
      segments[index + 1] = { ...after, text: after.text.slice(glued.length) };
    }
    nodes.push(
      <span key={index} className="whitespace-nowrap">
        <Input
          className={cn(
            "ml-1 inline-block w-36 align-middle",
            glued === "" && "mr-1",
            large
              ? "h-11 border-neutral-500 text-base md:text-base"
              : "h-8",
            // A graded gap is a record: the typed text at full contrast, the verdict underneath.
            graded != null &&
              cn(
                "border-b-2 text-neutral-900 dark:text-neutral-50",
                graded
                  ? "border-emerald-700 dark:border-emerald-400"
                  : "border-red-700 dark:border-red-400",
              ),
          )}
          aria-label={`${texts.gapPlaceholder} ${segment.id}`}
          placeholder={texts.gapPlaceholder}
          disabled={disabled && graded == null}
          readOnly={graded != null}
          value={answer.values[segment.id] ?? ""}
          onChange={(e) =>
            onChange({
              type: "fill_gap",
              values: { ...answer.values, [segment.id]: e.target.value },
            })
          }
        />
        {glued}
      </span>,
    );
  }
  return (
    <p
      role={labelledBy ? "group" : undefined}
      aria-labelledby={labelledBy}
      className={cn("break-words", large ? "text-base leading-[3rem]" : "text-sm leading-10")}
    >
      {nodes}
    </p>
  );
}

function SortEditor({
  question,
  answer,
  disabled,
  onChange,
  large,
  labelledBy,
  graded,
  hint,
}: AnswerEditorProps<Extract<QuestionAnswer, { type: "sort_order" }>>) {
  const { texts } = useCourseView();
  const hintId = useId();
  // Read out after a move: the item and its new place.
  const [moved, setMoved] = useState("");
  if (question.config.type !== "sort_order") return null;
  const labels = new Map(question.config.items.map((i) => [i.id, i.label]));
  const total = answer.orderedIds.length;
  const move = (from: number, to: number) => {
    const id = answer.orderedIds[from]!;
    onChange({
      type: "sort_order",
      orderedIds: moveItem(answer.orderedIds, from, to),
    });
    setMoved(
      fillTemplate(courseText(texts, "sortMoved"), {
        item: labels.get(id) ?? id,
        position: to + 1,
        total,
      }),
    );
  };
  return (
    <div
      role={labelledBy ? "group" : undefined}
      aria-labelledby={groupLabel(labelledBy, hintId)}
      className="flex flex-col gap-2"
    >
      <p
        id={hintId}
        className={cn(
          "text-xs",
          hint ? "font-semibold text-neutral-700 dark:text-neutral-300" : "text-neutral-500 dark:text-neutral-400",
        )}
      >
        {hint ?? texts.sortHint}
      </p>
      <span className="sr-only" aria-live="polite">
        {moved}
      </span>
      <ol className="flex flex-col gap-2">
        {answer.orderedIds.map((id, index) => (
          <li
            key={id}
            className={cn(
              "flex items-center gap-2 rounded-lg border px-3 py-2 text-sm",
              large && "min-h-12 rounded-xl py-1.5 pr-1.5 pl-4 text-base",
              HAIRLINE,
            )}
          >
            <span
              className={cn(
                "w-5 shrink-0 tabular-nums text-neutral-600 dark:text-neutral-300",
                large ? "text-sm" : "text-xs",
              )}
            >
              {index + 1}.
            </span>
            <span className={cn("min-w-0 flex-1 break-words", large && graded != null && "py-2")}>
              {labels.get(id) ?? id}
            </span>
            {graded == null &&
              ([-1, 1] as const).map((step) => (
                <Button
                  key={step}
                  type="button"
                  variant="ghost"
                  size={large ? "icon-lg" : "icon-xs"}
                  className={large ? "size-11" : undefined}
                  aria-label={fillTemplate(step < 0 ? texts.moveUp : texts.moveDown, {
                    item: labels.get(id) ?? id,
                  })}
                  disabled={disabled || index + step < 0 || index + step >= total}
                  onClick={() => move(index, index + step)}
                >
                  {step < 0 ? <ArrowUp aria-hidden /> : <ArrowDown aria-hidden />}
                </Button>
              ))}
          </li>
        ))}
      </ol>
    </div>
  );
}

// The open task's field: its own chunk, loaded when a test or check has one.
const LazyOpenEditor = lazy(() => import("./OpenEditor"));

export function QuestionEditor({
  question,
  answer,
  disabled,
  onChange,
  large,
  correctAnswer,
  labelledBy,
  graded,
  hint,
}: {
  question: TestQuestion;
  answer: QuestionAnswer;
  disabled: boolean;
  onChange: (answer: QuestionAnswer) => void;
  /** Large tap rows (the lesson check). */
  large?: boolean;
  /** Marks the rows of a graded choice question. */
  correctAnswer?: QuestionAnswer;
  /** Id of the visible prompt that names the answer group. */
  labelledBy?: string;
  /** The verdict once graded: the answer shows as a record. */
  graded?: boolean;
  /** Replaces the editor's instruction. */
  hint?: string;
}) {
  const common = { question, disabled, onChange, large, labelledBy, graded, hint };
  switch (answer.type) {
    case "mcq":
      return <McqEditor {...common} answer={answer} correctAnswer={correctAnswer} />;
    case "todolist":
      return <TodolistEditor {...common} answer={answer} />;
    case "fill_gap":
      return <FillGapEditor {...common} answer={answer} />;
    case "sort_order":
      return <SortEditor {...common} answer={answer} />;
    case "open":
      return (
        <Suspense fallback={null}>
          <LazyOpenEditor {...common} answer={answer} />
        </Suspense>
      );
  }
}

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
