/**
 * The open task of a lesson check, learner side (since 1.49.0). DOM-free and
 * framework-free: the web player renders it, and any other client (the Expo
 * app) imports the same rules and session from `bitsnap-react/course-core`.
 *
 * The task is the last item of the check: a text of at most `maxChars`
 * (600) characters, marked against the author's criteria after the attempt is
 * stored. The session below owns the whole learner flow:
 *
 *   edit ──send──▶ sending ──▶ checking ──poll──▶ graded | waiting_author
 *     │                │            │                 | rejected | revision
 *     │                │            └─ a minute after the send ─▶ waiting_later
 *     │                └─ failure ─▶ edit (text kept, error shown)
 *     └──skip──▶ sending ──▶ skipped (no answer: 0 points, nothing marked)
 *
 *   rejected | revision ──revise──▶ edit (previous text, closed answers kept)
 *   open(submissionId) ──▶ loading ──▶ any result screen (a later visit;
 *   `resuming` starts the session on `loading`, so no field flashes first)
 *
 * Rules:
 * - Sending is one `submitTest` of the whole attempt, run by the caller
 *   (through the attempt's Turnstile gate): the session never calls the
 *   server without it.
 * - While the answer is `pending` the session polls `getTestSubmission` at
 *   the server's pace and stops at once when it is settled; a minute after
 *   the send time (not the screen's) it stops and shows the neutral
 *   "Czeka na sprawdzenie" (`waiting_later`).
 * - A status this build does not know reads as `pending`.
 * - "Popraw odpowiedź" is a new attempt: the closed answers of the previous
 *   one go again unchanged, with the edited text. The caller gives it a new
 *   attempt token too (a new `TestAttempt`): the server takes at most 3
 *   submits per token.
 * - An empty text never sends: `send` does nothing then ("Pomiń zadanie" is
 *   `skip`, an explicit choice).
 * - "Pomiń zadanie" stores the attempt without the open answer. Checks never
 *   lock the course.
 * - After `dispose()` nothing is read or polled and no state changes. One
 *   exception: an attempt already on its way when the view closed is stored
 *   on the server, so `onStored` still reports it (the lesson card and the
 *   soft completion must not lose it).
 * - Overlapping reads (a retry, a second `open`) show only the newest.
 *
 * A client that keeps no screen alive in the background (the Expo app):
 * `dispose()` the session when the app goes to the background (polling stops
 * at once), and on return create a new one and call `open(submissionId)` with
 * the stored attempt's id (the card's `latestSubmissionId`), with `resuming`
 * set. Polling then counts the minute from `submitted_at` again, so a long
 * pause shows "Czeka na sprawdzenie" at once instead of polling.
 */
import { watchSubmission, type PollStop } from "./poll";
import { OPEN_ANSWER_MAX_CHARS, clampOpenText, isOpenQuestion, openMaxChars } from "./open-rules";
export { counterAnnouncement } from "./open-counter";
import type {
  OpenAnswerResult,
  OpenAnswerStatus,
  QuestionResult,
  TestAnswers,
  TestQuestion,
  TestResult,
  TestSubmission,
  TestSubmissionState,
} from "./types";

export {
  OPEN_ANSWER_MAX_CHARS,
  clampOpenText,
  isOpenQuestion,
  latestPercentFinal,
  openCardAction,
  openMaxChars,
} from "./open-rules";

/** The answers without the open tasks: what "Popraw odpowiedź" sends again. */
export function closedAnswers(answers: TestAnswers): TestAnswers {
  const closed: TestAnswers = {};
  for (const [id, answer] of Object.entries(answers)) {
    if (answer.type !== "open") closed[id] = answer;
  }
  return closed;
}

/** What one screen of the open task shows. */
export type OpenTaskScreen =
  /** The text field, the criteria, "Wyślij odpowiedź" and "Pomiń zadanie". */
  | "edit"
  /** The attempt is being stored. */
  | "sending"
  /** A stored attempt is being read (a later visit). */
  | "loading"
  /** The stored attempt could not be read. */
  | "load_error"
  /** "Sprawdzamy odpowiedź…": the answer is being marked; the screen refreshes itself. */
  | "checking"
  /** "Czeka na sprawdzenie" + "Tę odpowiedź sprawdzi autor kursu". */
  | "waiting_author"
  /** "Czeka na sprawdzenie", neutral: a minute passed, the result may still come. */
  | "waiting_later"
  /** "Ocena AI · N z M spełnione" (or the author's marks). */
  | "graded"
  /** "Nie możemy ocenić tej odpowiedzi": neutral, no marks, no reason. */
  | "rejected"
  /** "Autor kursu prosi o poprawkę" with the author's comment. */
  | "revision"
  /** The attempt was stored without the open answer. */
  | "skipped";

/** The screen of a known state. */
export function openTaskScreen(status: OpenAnswerStatus, timedOut = false): OpenTaskScreen {
  switch (status) {
    case "none":
      return "skipped";
    case "graded":
    case "reviewed":
      return "graded";
    case "needs_review":
      return "waiting_author";
    case "rejected":
      return "rejected";
    case "revision":
      return "revision";
    case "pending":
    default:
      return timedOut ? "waiting_later" : "checking";
  }
}

/** "1 z 3 spełnione": the criteria met of a marked answer. */
export function criteriaMet(result: Pick<OpenAnswerResult, "criteria">): {
  met: number;
  total: number;
} {
  return {
    met: result.criteria.filter((c) => c.covered).length,
    total: result.criteria.length,
  };
}

/** The result screen offers "Popraw odpowiedź". */
export function canReviseOpen(status: OpenAnswerStatus): boolean {
  return status === "rejected" || status === "revision";
}

/** Who marked the answer: the author once they reviewed it, else the AI. */
export function markedBy(status: OpenAnswerStatus): "ai" | "author" {
  return status === "reviewed" ? "author" : "ai";
}

const URGENCY: OpenAnswerStatus[] = [
  "pending",
  "revision",
  "needs_review",
  "rejected",
  "graded",
  "reviewed",
  "none",
];

/** One state for several open tasks (the card's), the most urgent first, as the server does. */
export function combineOpenStatuses(statuses: readonly OpenAnswerStatus[]): OpenAnswerStatus {
  for (const status of URGENCY) if (statuses.includes(status)) return status;
  return "none";
}

/**
 * The state of one open task in a stored attempt. Without an `open` result
 * (a server that does not send one): none when no answer was sent, pending
 * while the attempt is not settled, else waiting for the author.
 */
export function openResultOf(
  attempt: { results: readonly QuestionResult[]; settled?: boolean },
  questionId: string,
  sent: boolean,
): OpenAnswerResult {
  const found = attempt.results.find((r) => r.questionId === questionId)?.open;
  if (found) return found;
  return {
    status: !sent ? "none" : attempt.settled === false ? "pending" : "needs_review",
    criteria: [],
    sellerComment: "",
    reviewReason: "",
    referenceAnswer: "",
  };
}

/** The card's `openStatus` after an attempt (undefined when the check has no open task). */
export function openStatusOfAttempt(
  questions: readonly TestQuestion[],
  attempt: { results: readonly QuestionResult[]; settled?: boolean },
  answers: TestAnswers,
): OpenAnswerStatus | undefined {
  const open = questions.filter(isOpenQuestion);
  if (open.length === 0) return undefined;
  return combineOpenStatuses(
    open.map((q) => {
      const answer = answers[q.id];
      return openResultOf(attempt, q.id, answer?.type === "open" && answer.text.trim() !== "").status;
    }),
  );
}

/**
 * A stored attempt that carries an open task completes the lesson, sent or
 * skipped (soft completion: the check never holds the learner back).
 */
export function openAttemptCompletesLesson(questions: readonly TestQuestion[]): boolean {
  return questions.some(isOpenQuestion);
}

// Session

export type OpenTaskState = {
  screen: OpenTaskScreen;
  /** The text in the field (a draft, or the answer sent). */
  text: string;
  /** "Popraw odpowiedź": the closed answers of the previous attempt go again. */
  revising: boolean;
  /** The latest known state of the stored answer. */
  result?: OpenAnswerResult;
  /** The latest stored attempt. */
  submission?: TestSubmission;
  /** When it was sent (the minute of polling counts from it). */
  submittedAt?: Date;
  /** Every answer of the latest stored attempt, and the per-question results. */
  answers?: TestAnswers;
  results?: QuestionResult[];
  /** A failed send (shown on `edit`) or a failed read (`load_error`). */
  error?: unknown;
};

export type OpenTaskSessionOptions = {
  /** The open task. */
  question: TestQuestion;
  /**
   * Stores one attempt: `submitTest` through the attempt's Turnstile gate
   * (`TestAttempt.run`). Rejects with the call's error.
   */
  submit: (answers: TestAnswers) => Promise<TestResult>;
  /** `CourseDataSource.getTestSubmission`; without it nothing is polled. */
  read?: (submissionId: string) => Promise<TestSubmissionState>;
  /** The draft to start from (from the `AnswerStore`). */
  text?: string;
  /** Every change of the draft, to keep it (e.g. `saveOpenDraft`). */
  onDraft?: (text: string) => void;
  /** After every stored attempt. */
  onStored?: (result: TestResult, answers: TestAnswers) => void;
  /** Every new state of the stored answer (the card's `openStatus`). */
  onStatus?: (status: OpenAnswerStatus) => void;
  /**
   * A stored attempt is about to be shown (`open` or `show`): start on
   * `loading`, not on the field.
   */
  resuming?: boolean;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  limitMs?: number;
};

export interface OpenTaskSession {
  getState(): OpenTaskState;
  /** Called after every change; returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
  /** Whether `dispose()` ran (a binding that remounts creates a new session). */
  isDisposed(): boolean;
  /** Types in the field (cut at the cap). Only on `edit`. */
  setText(text: string): void;
  /**
   * Stores the attempt with the text. `closed`: the other answers of the
   * attempt (ignored while revising: the previous ones go again). An empty
   * text does nothing (a skip is `skip`).
   */
  send(closed?: TestAnswers): Promise<void>;
  /** "Pomiń zadanie" before sending: stores the attempt without the open answer. */
  skip(closed?: TestAnswers): Promise<void>;
  /** Shows a stored attempt (the card's "Zobacz wynik"); polls while it is pending. */
  open(submissionId: string): Promise<void>;
  /** Shows an attempt the caller stored itself (a course test); polls while it is pending. */
  show(result: TestResult, answers: TestAnswers): Promise<void>;
  /** "Popraw odpowiedź": back to the field with the previous text. Only from the rejected or revision screen. */
  revise(): void;
  /** Reads the stored attempt again after `load_error`. */
  retry(): Promise<void>;
  /** Stops polling and every state change; later calls do nothing. A send already on its way still reports `onStored`. */
  dispose(): void;
}

export function createOpenTaskSession(options: OpenTaskSessionOptions): OpenTaskSession {
  const { question, submit, read } = options;
  const now = options.now ?? Date.now;
  const max = isOpenQuestion(question) ? openMaxChars(question.config) : OPEN_ANSWER_MAX_CHARS;
  const listeners = new Set<() => void>();
  let state: OpenTaskState = {
    screen: options.resuming ? "loading" : "edit",
    text: clampOpenText(options.text ?? "", max),
    revising: false,
  };
  let disposed = false;
  // A newer send or read aborts the polling of the older one.
  let polling: AbortController | undefined;
  let lastRead: string | undefined;
  // Each send, read or revise takes a new number: a slower, older one that
  // finishes later shows nothing.
  let generation = 0;

  function set(patch: Partial<OpenTaskState>) {
    if (disposed) return;
    const before = state.result?.status;
    state = { ...state, ...patch };
    for (const listener of [...listeners]) listener();
    const after = state.result?.status;
    if (after != null && after !== before) options.onStatus?.(after);
  }

  function stopPolling() {
    polling?.abort();
    polling = undefined;
  }

  /** Shows a known attempt and polls it while it is pending. */
  async function settle(
    attempt: {
      submission: TestSubmission;
      submittedAt?: Date;
      settled?: boolean;
      retryAfterSeconds?: number;
      results: QuestionResult[];
    },
    answers: TestAnswers,
  ) {
    // A read that finished after `dispose()` (StrictMode's first session, a
    // view closed on "Wczytujemy wynik…") starts no poller.
    if (disposed) return;
    const answer = answers[question.id];
    const sent = answer?.type === "open" && answer.text.trim() !== "";
    const result = openResultOf(attempt, question.id, sent);
    const submittedAt = attempt.submittedAt ?? attempt.submission.createdAt ?? new Date(now());
    set({
      screen: openTaskScreen(result.status),
      result,
      submission: attempt.submission,
      submittedAt,
      answers,
      results: attempt.results,
      text: sent ? answer.text : state.text,
      revising: false,
      error: undefined,
    });
    if (result.status !== "pending") return;
    if (read == null) {
      set({ screen: "waiting_later" });
      return;
    }
    stopPolling();
    const controller = new AbortController();
    polling = controller;
    const id = attempt.submission.id;
    const outcome: { stop: PollStop } = await watchSubmission<
      TestSubmissionState | (typeof attempt & { settled: boolean })
    >(
      { ...attempt, submittedAt, settled: attempt.settled ?? false },
      () => read(id),
      {
        signal: controller.signal,
        now,
        sleep: options.sleep,
        limitMs: options.limitMs,
        onState: (next) => {
          const nextResult = openResultOf(next, question.id, sent);
          set({
            screen: openTaskScreen(nextResult.status),
            result: nextResult,
            submission: next.submission,
            results: next.results,
          });
        },
      },
    );
    if (polling === controller) polling = undefined;
    if (outcome.stop === "timeout" && state.result?.status === "pending") {
      set({ screen: "waiting_later" });
    }
  }

  async function store(answers: TestAnswers) {
    if (disposed) return;
    const mine = ++generation;
    stopPolling();
    set({ screen: "sending", error: undefined });
    let result: TestResult;
    try {
      result = await submit(answers);
    } catch (error) {
      if (mine === generation) set({ screen: "edit", error });
      return;
    }
    // Stored on the server: always reported, even when the view closed
    // meanwhile (the card and the soft completion of the lesson need it).
    options.onStored?.(result, answers);
    if (disposed || mine !== generation) return;
    await settle(result, answers);
  }

  async function load(submissionId: string) {
    if (read == null || disposed) return;
    const mine = ++generation;
    lastRead = submissionId;
    stopPolling();
    set({ screen: "loading", error: undefined });
    let attempt: TestSubmissionState;
    try {
      attempt = await read(submissionId);
    } catch (error) {
      if (mine === generation) set({ screen: "load_error", error });
      return;
    }
    if (mine !== generation) return;
    await settle(attempt, attempt.answers);
  }

  const editable = () => state.screen === "edit";

  return {
    getState: () => state,
    isDisposed: () => disposed,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setText(text) {
      if (!editable()) return;
      const next = clampOpenText(text, max);
      if (next === state.text) return;
      set({ text: next });
      options.onDraft?.(next);
    },
    async send(closed = {}) {
      if (!editable()) return;
      const text = state.text.trim();
      if (text === "") return;
      const base = state.revising ? closedAnswers(state.answers ?? {}) : closedAnswers(closed);
      await store({ ...base, [question.id]: { type: "open", text } });
    },
    async skip(closed = {}) {
      if (!editable()) return;
      const base = state.revising ? closedAnswers(state.answers ?? {}) : closedAnswers(closed);
      await store(base);
    },
    open: load,
    async show(result, answers) {
      if (disposed) return;
      generation += 1;
      stopPolling();
      await settle(result, answers);
    },
    revise() {
      if (state.screen !== "rejected" && state.screen !== "revision") return;
      if (state.result == null || !canReviseOpen(state.result.status)) return;
      generation += 1;
      stopPolling();
      const previous = state.answers?.[question.id];
      set({
        screen: "edit",
        revising: true,
        error: undefined,
        text: clampOpenText(previous?.type === "open" ? previous.text : state.text, max),
      });
    },
    async retry() {
      if (state.screen === "load_error" && lastRead != null) await load(lastRead);
    },
    dispose() {
      disposed = true;
      // A read or send still on its way finds a newer generation and stops.
      generation += 1;
      stopPolling();
      listeners.clear();
    },
  };
}
