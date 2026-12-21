/**
 * Rules of the questions a lesson shows inside its text (since 1.48.0). Pure
 * and DOM-free: the web player uses them, and any other client (the Expo
 * app) imports them from `bitsnap-react/course-core`.
 *
 * The server decides where a question shows (`Lesson.body`,
 * `Lesson.videoQuestionIds`); the client only renders the result:
 * - A placed question that this build cannot show (an unknown kind, or an id
 *   that is not in the check) is skipped: no card and no answer.
 * - Every other question of the check is in the end card.
 * - The first answer counts: an inline question is answered once.
 * - Answering the last inline question completes the lesson (soft rule, once).
 * - The attempt is stored with one `submitTest` and the full answer set: right
 *   after the last inline answer when the end card has nothing, with the end
 *   card's answers otherwise.
 */
import { isKnownQuestion } from "./logic";
import type {
  AnswerFeedback,
  Lesson,
  LessonSegment,
  QuestionAnswer,
  Test,
  TestAnswers,
  TestQuestion,
} from "./types";

/**
 * The placements of the lesson with every question shown once: the first
 * appearance wins (after the video, then in the text), a later one of the same
 * id is dropped. Text segments and unknown segment kinds stay as they are.
 */
export function dedupePlacements(
  lesson: Pick<Lesson, "body" | "videoQuestionIds">,
): { videoQuestionIds: string[]; body: LessonSegment[] } {
  const seen = new Set<string>();
  const first = (id: string) => {
    if (id === "" || seen.has(id)) return false;
    seen.add(id);
    return true;
  };
  const videoQuestionIds = (lesson.videoQuestionIds ?? []).filter(first);
  const body = (lesson.body ?? []).filter(
    (segment) => segment.kind !== "question" || first(segment.questionId),
  );
  return { videoQuestionIds, body };
}

/** The ids the server placed, in the order they show: after the video, then in the text. */
export function placedQuestionIds(
  lesson: Pick<Lesson, "body" | "videoQuestionIds">,
): string[] {
  const { videoQuestionIds, body } = dedupePlacements(lesson);
  return [
    ...videoQuestionIds,
    ...body.flatMap((segment) => (segment.kind === "question" ? [segment.questionId] : [])),
  ];
}

/** Whether the lesson places any question (otherwise everything is at the end). */
export function hasPlacedQuestions(
  lesson: Pick<Lesson, "body" | "videoQuestionIds">,
): boolean {
  return placedQuestionIds(lesson).length > 0;
}

export type CheckLayout = {
  /** Inline questions this build shows, in the order they show. */
  inline: TestQuestion[];
  /** Questions of the end card, in the order of the check. */
  end: TestQuestion[];
};

/** Splits the questions of a check into the inline ones and the end card. */
export function splitCheckQuestions(
  test: Pick<Test, "questions">,
  lesson: Pick<Lesson, "body" | "videoQuestionIds">,
): CheckLayout {
  const known = test.questions.filter(isKnownQuestion);
  // An open task is always in the end card: it is sent with the attempt.
  const byId = new Map(
    known.filter((question) => question.config.type !== "open").map((question) => [question.id, question]),
  );
  const inline: TestQuestion[] = [];
  for (const id of placedQuestionIds(lesson)) {
    const question = byId.get(id);
    if (question) inline.push(question);
  }
  const placed = new Set(inline.map((question) => question.id));
  return { inline, end: known.filter((question) => !placed.has(question.id)) };
}

/** The first answer of an inline question and its verdict. */
export type InlineAnswer = {
  answer: QuestionAnswer;
  feedback: AnswerFeedback;
};

/** Inline answers by question id. */
export type InlineAnswers = Record<string, InlineAnswer>;

/** The inline questions without an answer, in the order they show. */
export function unansweredInline(
  inline: readonly Pick<TestQuestion, "id">[],
  answers: InlineAnswers,
): string[] {
  return inline.filter((question) => answers[question.id] == null).map((q) => q.id);
}

/** Every inline question is answered (false when the lesson has none). */
export function allInlineAnswered(
  inline: readonly Pick<TestQuestion, "id">[],
  answers: InlineAnswers,
): boolean {
  return inline.length > 0 && unansweredInline(inline, answers).length === 0;
}

/**
 * Records the first answer of a question. A second answer to the same
 * question changes nothing (no retry inside the lesson).
 */
export function recordInlineAnswer(
  answers: InlineAnswers,
  questionId: string,
  value: InlineAnswer,
): InlineAnswers {
  if (answers[questionId] != null) return answers;
  return { ...answers, [questionId]: value };
}

export type InlineEvent = {
  /** Send `saveProgress(completed: true)` now. */
  complete: boolean;
  /** Store the attempt now (`submitTest` with `answerSet`). */
  submit: boolean;
};

/**
 * What an inline answer triggers. Only the answer that makes the set complete
 * triggers anything, so a restored set or a repeated render triggers nothing.
 * - `complete`: the lesson is not completed yet and nothing was sent before.
 * - `submit`: the check has no end-card question and no attempt was stored
 *   in this view.
 */
export function inlineAnswerEvent(input: {
  inline: readonly Pick<TestQuestion, "id">[];
  before: InlineAnswers;
  after: InlineAnswers;
  endCount: number;
  lessonCompleted: boolean;
  completionSent: boolean;
  attemptStored: boolean;
}): InlineEvent {
  const justFinished =
    !allInlineAnswered(input.inline, input.before) &&
    allInlineAnswered(input.inline, input.after);
  return {
    complete: justFinished && !input.lessonCompleted && !input.completionSent,
    submit: justFinished && input.endCount === 0 && !input.attemptStored,
  };
}

/**
 * The answers of one attempt: the inline answers given, then the end card's.
 * An inline question left unanswered is not sent (the server counts it 0).
 * Only questions of the check that this build shows are sent. An open task
 * with no text is not sent either: that is "Pomiń zadanie" (no grade, 0
 * points, nothing goes to the author).
 */
export function answerSet(
  questions: readonly TestQuestion[],
  inline: InlineAnswers,
  end: TestAnswers = {},
): TestAnswers {
  const set: TestAnswers = {};
  for (const question of questions) {
    if (!isKnownQuestion(question)) continue;
    const value = end[question.id] ?? inline[question.id]?.answer;
    if (value == null) continue;
    if (value.type === "open" && value.text.trim() === "") continue;
    set[question.id] = value.type === "open" ? { type: "open", text: value.text.trim() } : value;
  }
  return set;
}

/** The items of a question, sorted: the server may shuffle their order per load. */
function sortedItems(question: TestQuestion): [string, string][] {
  const config = question.config;
  const items: { id: string; label: string }[] =
    config.type === "mcq"
      ? config.choices
      : config.type === "sort_order"
        ? config.items
        : config.type === "todolist"
          ? config.steps
          : config.type === "fill_gap"
            ? config.blanks.map((id) => ({ id, label: config.template }))
            : [];
  return items
    .map((item): [string, string] => [item.id, item.label])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * The `version` of the answer-store key: an edited check never restores
 * answers to other questions. The server's `Test.version` (`v<n>`) when it
 * sends one; otherwise a hash of what does not change between two loads of
 * the same check: question ids, kinds, prompts and the items sorted by id
 * (the server shuffles sort items and may shuffle choices on every
 * `getTest`, so their order is left out).
 */
export function checkVersion(test: Pick<Test, "questions" | "version">): string {
  if (test.version != null && test.version !== "") return `v${test.version}`;
  const source = JSON.stringify(
    test.questions
      .map((question) => [
        question.id,
        (question.config as { type?: unknown }).type ?? "",
        question.prompt,
        sortedItems(question),
      ])
      .sort(([a], [b]) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)),
  );
  // FNV-1a, 32 bits.
  let hash = 0x811c9dc5;
  for (let i = 0; i < source.length; i += 1) {
    hash ^= source.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}
