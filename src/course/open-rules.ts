/**
 * The few rules of an open task that the static course view needs (the card,
 * the field's cap), apart from the session in `open-answer.ts`, so the card
 * does not pull the session and the polling into the course entry. Exported
 * again from `open-answer.ts` and `bitsnap-react/course-core`.
 */
import type { OpenAnswerStatus, TestQuestion } from "./types";

/** The cap of every open answer; an item may set a lower one. */
export const OPEN_ANSWER_MAX_CHARS = 600;

type OpenConfig = Extract<TestQuestion["config"], { type: "open" }>;

/** Whether a question is an open task. */
export function isOpenQuestion(
  question: TestQuestion,
): question is TestQuestion & { config: OpenConfig } {
  return question.config.type === "open";
}

/** The character cap of an open task: its own, at most 600. */
export function openMaxChars(config: Pick<OpenConfig, "maxChars">): number {
  const max = config.maxChars;
  return max > 0 ? Math.min(max, OPEN_ANSWER_MAX_CHARS) : OPEN_ANSWER_MAX_CHARS;
}

/** The text as it may be typed: cut at the cap (a paste longer than it). */
export function clampOpenText(text: string, maxChars: number): string {
  return text.length > maxChars ? text.slice(0, maxChars) : text;
}


/**
 * What the lesson's check card offers for the open task of the latest
 * attempt: `revise` ("Popraw odpowiedź"), `view` ("Zobacz wynik"), or nothing
 * (no open task, or it was skipped: "Powtórz sprawdzian" covers it).
 */
export function openCardAction(status: OpenAnswerStatus | undefined): "revise" | "view" | undefined {
  switch (status) {
    case undefined:
    case "none":
      return undefined;
    case "rejected":
    case "revision":
      return "revise";
    default:
      return "view";
  }
}

/**
 * Whether the latest attempt's percent is final. With an open task it is
 * not until the answer is marked: pending, waiting for the author, rejected
 * or sent back count it as 0, so "33%" would read as a fail. A skipped task
 * (`none`) is final (0 points by choice).
 */
export function latestPercentFinal(status: OpenAnswerStatus | undefined): boolean {
  return status == null || status === "none" || status === "graded" || status === "reviewed";
}
