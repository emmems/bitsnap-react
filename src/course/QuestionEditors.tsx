/**
 * The answer inputs of every question kind, shared by the test page and the
 * lesson check: one renderer, so both look and behave the same.
 */
import { ArrowDown, ArrowUp, Check, X } from "lucide-react";
import { lazy, Suspense, useId } from "react";
import { cn } from "../lib/utils";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { useCourseView } from "./context";
import { moveItem, splitGapTemplate } from "./logic";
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
      <legend id={hintId} className="mb-2 text-xs text-neutral-500 dark:text-neutral-400">
        {multiple ? texts.mcqMultiple : texts.mcqSingle}
      </legend>
      {choices.map((choice) => {
        const checked = answer.selectedIds.includes(choice.id);
        const mark =
          rightIds == null
            ? undefined
            : rightIds.has(choice.id)
              ? "right"
              : checked
                ? "wrong"
                : undefined;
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
              mark === "wrong" && CHOICE_WRONG,
              rightIds != null && !mark && "opacity-60",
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
            <span className="min-w-0 flex-1 break-words">{choice.label}</span>
            {mark && (
              <span
                role="img"
                aria-label={courseText(
                  texts,
                  mark === "right" ? "checkSrCorrect" : "checkSrWrong",
                )}
                className={cn(
                  "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-white",
                  mark === "right"
                    ? "bg-emerald-700 dark:bg-emerald-600"
                    : "bg-red-700 dark:bg-red-600",
                )}
              >
                {mark === "right" ? (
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
}: AnswerEditorProps<Extract<QuestionAnswer, { type: "fill_gap" }>>) {
  const { texts } = useCourseView();
  if (question.config.type !== "fill_gap") return null;
  const segments = splitGapTemplate(
    question.config.template,
    question.config.blanks,
  );
  return (
    <p
      role={labelledBy ? "group" : undefined}
      aria-labelledby={labelledBy}
      className={cn("break-words", large ? "text-base leading-[3rem]" : "text-sm leading-10")}
    >
      {segments.map((segment, index) =>
        segment.type === "text" ? (
          <span key={index} className="whitespace-pre-wrap">
            {segment.text}
          </span>
        ) : (
          <Input
            key={index}
            className={cn("mx-1 inline-block w-36 align-middle", large ? "h-10 text-base" : "h-8")}
            aria-label={`${texts.gapPlaceholder} ${segment.id}`}
            placeholder={texts.gapPlaceholder}
            disabled={disabled}
            value={answer.values[segment.id] ?? ""}
            onChange={(e) =>
              onChange({
                type: "fill_gap",
                values: { ...answer.values, [segment.id]: e.target.value },
              })
            }
          />
        ),
      )}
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
}: AnswerEditorProps<Extract<QuestionAnswer, { type: "sort_order" }>>) {
  const { texts } = useCourseView();
  const hintId = useId();
  if (question.config.type !== "sort_order") return null;
  const labels = new Map(question.config.items.map((i) => [i.id, i.label]));
  const move = (from: number, to: number) =>
    onChange({
      type: "sort_order",
      orderedIds: moveItem(answer.orderedIds, from, to),
    });
  return (
    <div
      role={labelledBy ? "group" : undefined}
      aria-labelledby={groupLabel(labelledBy, hintId)}
      className="flex flex-col gap-2"
    >
      <p id={hintId} className="text-xs text-neutral-500 dark:text-neutral-400">
        {texts.sortHint}
      </p>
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
            <span className="w-5 text-xs text-neutral-500">{index + 1}.</span>
            <span className="min-w-0 flex-1 break-words">{labels.get(id) ?? id}</span>
            <Button
              type="button"
              variant="ghost"
              size={large ? "icon-lg" : "icon-xs"}
              aria-label={texts.moveUp}
              disabled={disabled || index === 0}
              onClick={() => move(index, index - 1)}
            >
              <ArrowUp aria-hidden />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size={large ? "icon-lg" : "icon-xs"}
              aria-label={texts.moveDown}
              disabled={disabled || index === answer.orderedIds.length - 1}
              onClick={() => move(index, index + 1)}
            >
              <ArrowDown aria-hidden />
            </Button>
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
}) {
  const common = { question, disabled, onChange, large, labelledBy };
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
