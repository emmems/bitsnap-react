import { ArrowRight, ChevronDown, RotateCcw, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { scoreBucket } from "@/src/analytics/instrument";
import { cn } from "../lib/utils";
import { Button } from "../ui/button";
import { useCourseTrack } from "./analytics";
import { useCourseView } from "./context";
import type { CheckNext, LessonCheckRunnerProps } from "./LessonCheck";
import {
  describeAnswer,
  emptyAnswer,
  fillTemplate,
  isAnswered,
  isKnownQuestion,
} from "./logic";
import { answerSet, checkVersion } from "./inline";
import { answerStoreKey, safeAnswerStore } from "./answer-store";
import { readOpenDraft, revisionDraftId, saveOpenDraft } from "./open-drafts";
import {
  isOpenQuestion,
  openAttemptCompletesLesson,
  openStatusOfAttempt,
} from "./open-answer";
import { OpenEditor } from "./OpenEditor";
import { OpenComment, OpenTaskResult } from "./OpenTask";
import { useOpenTaskTexts } from "./useOpenTaskTexts";
import { useOpenTask } from "./useOpenTask";
import { QuestionEditor, VerdictIcon } from "./QuestionEditors";
import { courseText } from "./texts";
import type {
  AnswerFeedback,
  QuestionAnswer,
  Test,
  TestAnswers,
  TestQuestion,
  TestResult,
} from "./types";
import {
  ACCENT_BUTTON,
  ACCENT_LINE_BG,
  ErrorBox,
  HAIRLINE,
  LoadingBlock,
  MUTED,
  errorMessage,
  useObservedHeight,
} from "./ui";
import { useAsyncResource } from "./useAsyncResource";
import { attemptGate } from "./attempt";
import { useTestAttempt, type AttemptRunner } from "./useTestAttempt";

/** Bottom bar on phones (above the panel's tab bar), sticky on desktop. */
const BOTTOM_BAR = cn(
  "fixed inset-x-0 bottom-[var(--course-mobile-bottom,0px)] z-40",
  "lg:sticky lg:bottom-0 lg:z-10",
);

/**
 * The lesson check, one question per screen: "Sprawdź" grades the answer on
 * the server (`getAnswerFeedback`), the verdict sheet explains it, and the
 * summary stores the whole attempt with one `submitTest`.
 */
export function LessonCheckRunner({
  check,
  next,
  onClose,
  onSubmitted,
  onQuestionCount,
  test: loadedTest,
  questionIds,
  inline,
  attempt: inlineAttempt,
  resume,
  onOpenStatus,
}: LessonCheckRunnerProps) {
  const { dataSource, texts } = useCourseView();
  const test = useAsyncResource<Test>(
    () => dataSource.getTest(check.testId),
    [dataSource, check.testId],
    loadedTest,
  );
  // A new attempt starts from the first question with empty answers.
  const [attempt, setAttempt] = useState(0);

  const knownCount =
    test.status === "success"
      ? test.data.questions.filter(isKnownQuestion).length
      : undefined;
  // A new attempt (Powtórz sprawdzian) runs every question, as in a lesson
  // without inline questions: the inline answers belong to the first one.
  const firstAttempt = attempt === 0;
  useEffect(() => {
    if (knownCount != null) onQuestionCount?.(knownCount);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [knownCount]);

  return (
    <section
      data-lesson-check-runner
      aria-label={check.title.trim() || courseText(texts, "checkTitle")}
      className="flex min-w-0 max-w-2xl flex-col gap-6"
    >
      {test.status === "loading" && <LoadingBlock />}
      {test.status === "error" && (
        <>
          <CloseRow onClose={onClose} />
          <ErrorBox error={test.error} onRetry={test.reload} />
        </>
      )}
      {test.status === "success" && (
        <CheckAttempt
          key={attempt}
          test={test.data}
          check={check}
          shared={firstAttempt ? inlineAttempt : undefined}
          questionIds={firstAttempt ? questionIds : undefined}
          inline={firstAttempt ? inline : undefined}
          next={next}
          onClose={onClose}
          onSubmitted={onSubmitted}
          onOpenStatus={onOpenStatus}
          resume={firstAttempt ? resume : undefined}
          onRetake={() => setAttempt((value) => value + 1)}
        />
      )}
    </section>
  );
}

function CloseRow({ onClose }: { onClose: () => void }) {
  const { texts } = useCourseView();
  return (
    <Button
      variant="ghost"
      size="icon-lg"
      className="-ml-2 self-start"
      aria-label={courseText(texts, "checkClose")}
      data-lesson-check-close
      onClick={onClose}
    >
      <X aria-hidden />
    </Button>
  );
}

/** The close button, the progress bar and "3 z 4". */
function ProgressRow({
  onClose,
  done,
  total,
  label,
}: {
  onClose: () => void;
  done: number;
  total: number;
  label: string;
}) {
  const { texts } = useCourseView();
  return (
    <div className="flex items-center gap-3">
      <CloseRow onClose={onClose} />
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        aria-valuetext={fillTemplate(courseText(texts, "checkProgress"), { current: done, total })}
        aria-label={courseText(texts, "checkTitle")}
        data-lesson-check-progressbar
        className="h-1.5 flex-1 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800"
      >
        <div
          className={cn(
            "h-full rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none",
            ACCENT_LINE_BG,
          )}
          style={{ width: `${total > 0 ? (done / total) * 100 : 0}%` }}
        />
      </div>
      <span
        data-lesson-check-progress
        aria-hidden
        className={cn("min-w-[3.5rem] text-right text-sm font-medium tabular-nums", MUTED)}
      >
        {label}
      </span>
    </div>
  );
}

type Verdict = AnswerFeedback & { questionId: string };

/** The session's question in a check without an open task (it is never used then). */
const NO_OPEN_TASK: TestQuestion = {
  id: "",
  prompt: "",
  points: 0,
  config: { type: "open", criteria: [], maxChars: 0 },
};

/**
 * "Popraw odpowiedź": the closed answers of the previous attempt, which go
 * again unchanged. Read-only and collapsed, so the field stays the focus.
 */
function ClosedAnswers({
  questions,
  answers,
  results,
}: {
  questions: TestQuestion[];
  answers: TestAnswers;
  results?: TestResult["results"];
}) {
  const t = useOpenTaskTexts();
  if (questions.length === 0) return null;
  return (
    <details data-open-closed-answers className={cn("group rounded-xl border", HAIRLINE)}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-4 text-sm font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
        {fillTemplate(t.openClosedAnswers, { count: questions.length })}
        <ChevronDown
          aria-hidden
          className={cn(
            "size-4 shrink-0 transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none",
            MUTED,
          )}
        />
      </summary>
      <ul className={cn("mx-4 mb-3 flex flex-col border-t", HAIRLINE)}>
        {questions.map((q) => {
          const correct = results?.find((r) => r.questionId === q.id)?.correct;
          const text = describeAnswer(q, answers[q.id]);
          return (
            <li
              key={q.id}
              data-question-id={q.id}
              className={cn("flex items-start gap-3 border-t py-3 first:border-t-0", HAIRLINE)}
            >
              {correct != null && <VerdictIcon correct={correct} className="mt-0.5 size-5" />}
              <span className="flex min-w-0 flex-1 flex-col gap-0.5 text-sm">
                <span className="break-words text-neutral-900 dark:text-neutral-100">{q.prompt}</span>
                <span className={cn("break-words", MUTED)}>{text || t.openClosedNone}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

/** A summary row's question; a gap question also shows its sentence, gaps blanked. */
function SummaryPrompt({ question }: { question: TestQuestion }) {
  const sentence =
    question.config.type === "fill_gap"
      ? question.config.template.replace(/\{\{[^}]*\}\}/g, "____")
      : "";
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5 text-sm break-words">
      {question.prompt}
      {sentence !== "" && <span className={MUTED}>{sentence}</span>}
    </span>
  );
}

function CheckAttempt({
  test,
  check,
  shared,
  questionIds,
  inline,
  next,
  onClose,
  onSubmitted,
  onOpenStatus,
  resume,
  onRetake,
}: {
  test: Test;
  check: LessonCheckRunnerProps["check"];
  /** The attempt this one continues (the lesson's inline answers). */
  shared?: AttemptRunner;
  questionIds?: string[];
  inline?: LessonCheckRunnerProps["inline"];
  next?: CheckNext;
  onClose: () => void;
  onSubmitted: LessonCheckRunnerProps["onSubmitted"];
  onOpenStatus?: LessonCheckRunnerProps["onOpenStatus"];
  resume?: LessonCheckRunnerProps["resume"];
  onRetake: () => void;
}) {
  const { dataSource, texts, answerStore, learnerId = "" } = useCourseView();
  const t = useOpenTaskTexts();
  const track = useCourseTrack();
  // "Popraw odpowiedź" is a new attempt: a new token and a new challenge
  // (the server takes at most 3 submits per token). Round 0 continues the
  // lesson's inline attempt when there is one.
  const [round, setRound] = useState(0);
  const own = useTestAttempt(test.id, attemptGate(test, check), round);
  const attempt = round === 0 && shared != null ? shared : own;
  // The security check runs while the learner reads the first question (or
  // the field of a revise). A stored attempt opened only to be seen needs none.
  useEffect(() => {
    if (resume == null || round > 0) attempt.prepare();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);
  // Only the kinds this player knows: any other gets no screen and no answer.
  // Every count on screen (card, progress, summary) is this one.
  const questions = useRef(
    test.questions
      .filter(isKnownQuestion)
      .filter((q) => questionIds == null || questionIds.includes(q.id)),
  ).current;
  // The summary covers the whole attempt: the inline questions too.
  // The open task has a result screen of its own, not a row.
  const summaryQuestions = useRef(
    (inline == null
      ? questions
      : test.questions.filter(
          (q) =>
            questions.includes(q) || inline.questions.some((i) => i.id === q.id),
        )
    ).filter((q) => !isOpenQuestion(q)),
  ).current;
  // The last item of the check, when it is an open task (the server puts it last).
  const openQuestion = questions.find(isOpenQuestion);
  const openIndex = openQuestion ? questions.indexOf(openQuestion) : -1;
  // The stored attempt is the record: its marks win over the immediate
  // feedback, so the rows, the count and the server's percent agree.
  const isRight = (q: TestQuestion) =>
    (stored?.results ?? openState.results)?.find((r) => r.questionId === q.id)?.correct ??
    verdicts[q.id]?.correct ??
    inline?.answers[q.id]?.feedback.correct ??
    false;
  const startedAt = useRef(Date.now());
  // A stored attempt opened from the card starts on its result.
  const [index, setIndex] = useState(resume && openIndex >= 0 ? openIndex : 0);
  const [answers, setAnswers] = useState<TestAnswers>({});
  const [verdicts, setVerdicts] = useState<Record<string, Verdict>>({});
  const [grading, setGrading] = useState(false);
  const [error, setError] = useState<unknown>();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<unknown>();
  const [stored, setStored] = useState<TestResult>();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  // The fixed bar covers the end of the question on phones: pad by its height.
  // A callback ref, because the grade bar and the verdict sheet are two
  // elements: each one is observed when it mounts.
  const [footerRef, footerHeight] = useObservedHeight();

  const store = useMemo(() => safeAnswerStore(answerStore), [answerStore]);
  const draftKey = answerStoreKey({ learnerId, testId: test.id, version: checkVersion(test) });
  const attemptCount = useRef(check.attemptCount);
  attemptCount.current = check.attemptCount;
  const [openState, openTask] = useOpenTask({
    question: openQuestion ?? NO_OPEN_TASK,
    submit: (complete) => {
      const durationMs = Date.now() - startedAt.current;
      return attempt.run(
        (attemptToken) =>
          attemptToken == null
            ? dataSource.submitTest(test.id, complete, durationMs)
            : dataSource.submitTest(test.id, complete, durationMs, { attemptToken }),
        { renewOnRateLimit: true },
      );
    },
    resuming: resume != null && openQuestion != null,
    read: dataSource.getTestSubmission
      ? (id) => dataSource.getTestSubmission!(id)
      : undefined,
    onDraft: (text) => {
      if (openQuestion == null) return;
      // A correction is kept apart, under the attempt it corrects: it comes
      // back with that attempt's "Popraw odpowiedź", never on a new attempt.
      const corrected = openTask.getState();
      const id = corrected.revising && corrected.submission
        ? revisionDraftId(openQuestion.id, corrected.submission.id)
        : openQuestion.id;
      void saveOpenDraft(store, draftKey, id, text, attemptCount.current);
    },
    onStored: (result, sentAnswers) => {
      setStored(result);
      // A sent answer spends the draft; a skip keeps what was typed for the
      // next attempt ("Powtórz sprawdzian" brings it back).
      if (openQuestion) {
        const before = openTask.getState();
        // The correction is spent too: its attempt is no longer the latest.
        if (before.revising && before.submission) {
          void saveOpenDraft(
            store,
            draftKey,
            revisionDraftId(openQuestion.id, before.submission.id),
            "",
            attemptCount.current,
          );
        }
        const kept = sentAnswers[openQuestion.id] == null ? before.text : "";
        void saveOpenDraft(store, draftKey, openQuestion.id, kept, attemptCount.current + 1);
      }
      track("test_submitted", {
        lesson_id: test.id,
        score_bucket: scoreBucket(result.submission.scorePercent),
        kind: "check",
      } as Parameters<typeof track<"test_submitted">>[1]);
      onSubmitted(result, {
        openStatus: openStatusOfAttempt(test.questions, result, sentAnswers),
        completesLesson: openAttemptCompletesLesson(test.questions),
      });
    },
    onStatus: (status) => onOpenStatus?.(status),
  });
  // The text the revise started from: sending it unchanged would only repeat the attempt.
  const [reviseBase, setReviseBase] = useState<string>();
  /** "Popraw odpowiedź": the field again, as a new attempt with its own token. */
  const revise = () => {
    openTask.revise();
    const state = openTask.getState();
    if (!state.revising) return;
    // The submitted text stays the baseline, even when a draft comes back.
    setReviseBase(state.text.trim());
    setRound((value) => value + 1);
    // A correction typed before the view closed comes back (same attempt
    // only), unless the learner has typed meanwhile.
    const submissionId = state.submission?.id;
    if (openQuestion == null || submissionId == null) return;
    const submitted = state.text;
    void readOpenDraft(
      store,
      draftKey,
      revisionDraftId(openQuestion.id, submissionId),
      attemptCount.current,
    ).then((draft) => {
      const now = openTask.getState();
      if (
        draft !== "" &&
        now.revising &&
        now.submission?.id === submissionId &&
        now.text === submitted
      ) {
        openTask.setText(draft);
      }
    });
  };
  // Both effects follow the session: a remount (StrictMode) gets a new one.
  // A draft typed before a reload comes back (not over a stored attempt).
  useEffect(() => {
    if (openQuestion == null || resume) return;
    let active = true;
    void readOpenDraft(store, draftKey, openQuestion.id, attemptCount.current).then((draft) => {
      if (active && draft !== "" && openTask.getState().text === "") openTask.setText(draft);
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openTask]);
  // "Zobacz wynik" / "Popraw odpowiedź" from the card: read the stored attempt.
  // A remounted session that already shows one (seeded from the session it
  // replaces, maybe a newer attempt) is not sent back to the card's.
  useEffect(() => {
    if (resume == null || openQuestion == null) return;
    if (openTask.getState().submission != null) return;
    let active = true;
    void openTask.open(resume.submissionId).then(() => {
      if (active && resume.revise) revise();
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openTask]);

  const total = questions.length;
  // With an open task the check ends on it: its field while it is edited,
  // its result once it is sent (or skipped).
  const openEditing = openQuestion != null && index >= openIndex && openState.screen === "edit";
  const finished = openQuestion != null ? index >= openIndex && !openEditing : index >= total;
  const question = questions[index] as TestQuestion | undefined;
  const verdict = question ? verdicts[question.id] : undefined;

  const answerOf = (q: TestQuestion): QuestionAnswer =>
    answers[q.id] ?? emptyAnswer(q.config);

  // Focus follows the flow: the question, then "Dalej" on the verdict sheet.
  useEffect(() => {
    if (verdict) nextRef.current?.focus();
    else headingRef.current?.focus({ preventScroll: true });
  }, [index, verdict != null, finished]);

  async function grade() {
    if (question == null || dataSource.getAnswerFeedback == null) return;
    setGrading(true);
    setError(undefined);
    try {
      const getFeedback = dataSource.getAnswerFeedback;
      const answer = answerOf(question);
      const feedback = await attempt.run((attemptToken) =>
        attemptToken == null
          ? getFeedback.call(dataSource, test.id, question.id, answer)
          : getFeedback.call(dataSource, test.id, question.id, answer, { attemptToken }),
      );
      setVerdicts((current) => ({
        ...current,
        [question.id]: { ...feedback, questionId: question.id },
      }));
    } catch (e) {
      setError(e);
    } finally {
      setGrading(false);
    }
  }

  async function save() {
    setSaving(true);
    setSaveError(undefined);
    try {
      // The answers that were graded, unchanged: the inputs lock after "Sprawdź".
      const own: TestAnswers = {};
      for (const q of questions) own[q.id] = answerOf(q);
      // One attempt, the full set: the lesson's inline answers and these.
      const complete = answerSet(test.questions, inline?.answers ?? {}, own);
      const durationMs = Date.now() - startedAt.current;
      const result = await attempt.run(
        (attemptToken) =>
          attemptToken == null
            ? dataSource.submitTest(test.id, complete, durationMs)
            : dataSource.submitTest(test.id, complete, durationMs, { attemptToken }),
        { renewOnRateLimit: true },
      );
      setStored(result);
      // `kind` tells a lesson check from a course test once the analytics
      // contract carries it; until then the tracker drops the extra prop.
      track("test_submitted", {
        lesson_id: test.id,
        score_bucket: scoreBucket(result.submission.scorePercent),
        kind: "check",
      } as Parameters<typeof track<"test_submitted">>[1]);
      onSubmitted(result);
    } catch (e) {
      setSaveError(e);
    } finally {
      setSaving(false);
    }
  }

  function advance() {
    const following = index + 1;
    setIndex(following);
    // An open task stores the attempt itself (send or skip).
    if (following >= total && openQuestion == null) void save();
  }

  /** Every answer of the attempt but the open task's: inline, then this screen's. */
  function closedSet(): TestAnswers {
    const own: TestAnswers = {};
    for (const q of questions) if (!isOpenQuestion(q)) own[q.id] = answerOf(q);
    return answerSet(test.questions, inline?.answers ?? {}, own);
  }

  if (total === 0) {
    return (
      <>
        <CloseRow onClose={onClose} />
        <p className={cn("text-sm", MUTED)}>{texts.testNoQuestions}</p>
      </>
    );
  }

  if (finished && openQuestion != null) {
    const correct = summaryQuestions.filter(isRight).length;
    const saved = stored != null || openState.submission != null;
    const busy = openState.screen === "sending" || openState.screen === "loading";
    // "Popraw odpowiedź" is the one primary action there; the way on is quiet.
    // After a rejection, leaving is "Pomiń zadanie" (the spec's name for it).
    const revisable = openState.screen === "rejected" || openState.screen === "revision";
    return (
      <div data-lesson-check-summary data-open-check className="flex flex-col gap-6">
        <CloseRow onClose={onClose} />
        <OpenTaskResult
          state={openState}
          question={openQuestion}
          autoFocus
          lessonDone={saved}
          onRevise={revise}
          onRetry={() => void openTask.retry()}
        />
        {summaryQuestions.length > 0 && !busy && openState.screen !== "load_error" && (
          <section className="flex flex-col gap-2" aria-labelledby={`${test.id}-closed`}>
            <h3
              id={`${test.id}-closed`}
              className="text-sm font-semibold tabular-nums text-neutral-700 dark:text-neutral-300"
            >
              {fillTemplate(t.checkClosedScore, {
                correct,
                total: summaryQuestions.length,
              })}
            </h3>
            <ul className={cn("flex flex-col border-y", HAIRLINE)}>
              {summaryQuestions.map((q) => (
                <li
                  key={q.id}
                  data-question-id={q.id}
                  className={cn("flex items-start gap-3 border-t py-3 first:border-t-0", HAIRLINE)}
                >
                  <VerdictIcon correct={isRight(q)} className="mt-0.5 size-5" />
                  <SummaryPrompt question={q} />
                </li>
              ))}
            </ul>
          </section>
        )}
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {next ? (
            <Button
              data-lesson-check-next
              variant={revisable ? "outline" : "default"}
              className={cn(!revisable && ACCENT_BUTTON, "min-h-12 h-auto whitespace-normal")}
              disabled={!saved}
              onClick={next.onNext}
            >
              {next.label}
              <ArrowRight aria-hidden />
            </Button>
          ) : (
            <Button
              data-lesson-check-done
              data-open-leave={openState.screen === "rejected" || undefined}
              variant={revisable ? "outline" : "default"}
              className={cn(!revisable && ACCENT_BUTTON, "min-h-12")}
              disabled={!saved}
              onClick={onClose}
            >
              {openState.screen === "rejected" ? t.openSkip : courseText(texts, "backToLesson")}
            </Button>
          )}
          <Button
            variant="outline"
            data-lesson-check-retake
            className="min-h-12"
            disabled={busy}
            onClick={onRetake}
          >
            <RotateCcw aria-hidden />
            {courseText(texts, "checkRetake")}
          </Button>
        </div>
      </div>
    );
  }

  if (finished) {
    const correct = summaryQuestions.filter(isRight).length;
    const summaryTotal = summaryQuestions.length;
    const saved = stored != null;
    return (
      <div data-lesson-check-summary className="flex flex-col gap-6">
        <CloseRow onClose={onClose} />
        <div className="-mt-2 flex flex-col gap-4">
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="text-2xl font-semibold tracking-tight outline-none sm:text-3xl"
          >
            {t.checkResultTitle}
          </h2>
          {/*
            Two numbers, each named: the count of right answers, and the
            stored percent, which is the server's (weighted by points; a kind
            this player skips counts as 0). The card shows that percent as the
            latest attempt.
          */}
          <dl className="flex flex-wrap gap-x-10 gap-y-3">
            <div className="flex flex-col gap-0.5">
              <dt className={cn("text-sm", MUTED)}>{t.checkResultCorrect}</dt>
              <dd
                data-lesson-check-correct
                className="text-2xl font-semibold tracking-tight tabular-nums"
              >
                {fillTemplate(courseText(texts, "checkProgress"), {
                  current: correct,
                  total: summaryTotal,
                })}
              </dd>
            </div>
            <div className="flex flex-col gap-0.5">
              <dt className={cn("text-sm", MUTED)}>{t.checkResultPoints}</dt>
              <dd
                role="status"
                className={cn(
                  "tabular-nums",
                  stored ? "text-2xl font-semibold tracking-tight" : cn("pt-2 text-sm", MUTED),
                )}
                data-lesson-check-saving={saving || undefined}
                data-lesson-check-percent={stored?.submission.scorePercent}
              >
                {saving
                  ? courseText(texts, "checkSaving")
                  : stored
                    ? `${stored.submission.scorePercent}%`
                    : "–"}
              </dd>
            </div>
          </dl>
        </div>
        <ul className={cn("flex flex-col border-y", HAIRLINE)}>
          {summaryQuestions.map((q) => {
            const right = isRight(q);
            return (
              <li
                key={q.id}
                data-question-id={q.id}
                className={cn("flex items-start gap-3 border-t py-3 first:border-t-0", HAIRLINE)}
              >
                <VerdictIcon correct={right} className="mt-0.5 size-5" />
                <SummaryPrompt question={q} />
              </li>
            );
          })}
        </ul>
        {saveError != null && (
          <div
            role="alert"
            data-lesson-check-save-error
            className="flex flex-col items-start gap-2 text-sm text-red-700 dark:text-red-400"
          >
            <p>{errorMessage(saveError, texts)}</p>
            <Button
              variant="outline"
              size="sm"
              data-lesson-check-save-retry
              disabled={saving}
              onClick={() => void save()}
            >
              {texts.retry}
            </Button>
          </div>
        )}
        <p className={cn("max-w-[52ch] text-sm", MUTED)}>
          {courseText(texts, "checkSummaryNote")}
        </p>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {next ? (
            <Button
              data-lesson-check-next
              className={cn(ACCENT_BUTTON, "min-h-12 h-auto whitespace-normal")}
              disabled={!saved}
              onClick={next.onNext}
            >
              {next.label}
              <ArrowRight aria-hidden />
            </Button>
          ) : (
            <Button
              data-lesson-check-done
              className={cn(ACCENT_BUTTON, "min-h-12")}
              disabled={!saved}
              onClick={onClose}
            >
              {courseText(texts, "backToLesson")}
            </Button>
          )}
          <Button
            variant="outline"
            data-lesson-check-retake
            className="min-h-12"
            disabled={saving}
            onClick={onRetake}
          >
            <RotateCcw aria-hidden />
            {courseText(texts, "checkRetake")}
          </Button>
        </div>
      </div>
    );
  }

  if (openEditing && openQuestion != null) {
    const text = openState.text;
    // A revise sends only a changed answer: the same text would get the same mark.
    const unchanged = openState.revising && reviseBase != null && text.trim() === reviseBase;
    const sendable = text.trim() !== "" && !unchanged;
    const progressText = fillTemplate(courseText(texts, "checkProgress"), {
      current: openIndex + 1,
      total,
    });
    return (
      <div
        data-open-step
        className="flex flex-col gap-6 pb-[calc(var(--check-footer,9rem)+1.5rem)] lg:pb-0"
        style={
          footerHeight != null
            ? ({ "--check-footer": `${footerHeight}px` } as CSSProperties)
            : undefined
        }
      >
        <ProgressRow
          onClose={onClose}
          done={openIndex}
          total={total}
          label={progressText}
        />
        <div className="flex flex-col gap-5" data-question-id={openQuestion.id}>
          <h2
            ref={headingRef}
            id={`${openQuestion.id}-prompt`}
            tabIndex={-1}
            className="text-xl leading-snug font-semibold tracking-tight break-words outline-none sm:text-2xl"
          >
            <span className="sr-only">{progressText}. </span>
            {openQuestion.prompt}
          </h2>
          {openState.revising && (
            // The author's words first, then the field, then what stays as it was.
            <div data-open-revising className="contents">
              <OpenComment text={openState.result?.sellerComment ?? ""} />
              {openState.result?.status === "rejected" && (
                <p className="text-sm text-neutral-700 dark:text-neutral-300">{t.openRejectedNote}</p>
              )}
            </div>
          )}
          <OpenEditor
            question={openQuestion}
            answer={{ type: "open", text }}
            large
            disabled={false}
            labelledBy={`${openQuestion.id}-prompt`}
            criteriaAfter={openState.revising}
            coveredBottom={footerHeight}
            onChange={(value) => {
              if (value.type === "open") openTask.setText(value.text);
            }}
          />
          {openState.revising && (
            <div className="flex flex-col gap-2">
              <p className={cn("text-sm", MUTED)}>{t.openReviseNote}</p>
              <ClosedAnswers
                questions={test.questions.filter((q) => !isOpenQuestion(q) && isKnownQuestion(q))}
                answers={openState.answers ?? {}}
                results={openState.results}
              />
            </div>
          )}
        </div>
        <div
          ref={footerRef}
          data-lesson-check-open-bar
          className={cn(
            BOTTOM_BAR,
            "border-t bg-white px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] dark:bg-neutral-900",
            "lg:mt-2 lg:px-0 lg:py-3",
            HAIRLINE,
          )}
        >
          <div className="mx-auto flex max-w-2xl flex-col gap-1.5 lg:mx-0 lg:flex-row lg:items-center lg:gap-3">
            {openState.error != null && (
              <p role="alert" className="text-sm text-red-700 lg:order-last dark:text-red-400">
                {errorMessage(openState.error, texts)}
              </p>
            )}
            {unchanged && (
              <p data-open-unchanged className={cn("text-[13px] leading-snug lg:order-last", MUTED)}>
                {t.openChangeFirst}
              </p>
            )}
            <Button
              data-open-send
              className={cn(ACCENT_BUTTON, "min-h-12 w-full text-base lg:w-auto lg:px-6")}
              disabled={!sendable}
              onClick={() => void openTask.send(closedSet())}
            >
              {openState.revising ? t.openSendRevised : t.openSend}
            </Button>
            {!openState.revising && (
              // Skipping never locks the course; the note says what it costs.
              <div className="flex items-center justify-between gap-3 lg:contents">
                <p className={cn("text-[13px] leading-snug lg:order-last", MUTED)}>
                  {t.openSkipNote}
                </p>
                <Button
                  data-open-skip
                  variant="ghost"
                  className="min-h-11 shrink-0 text-neutral-700 underline underline-offset-4 dark:text-neutral-300"
                  onClick={() => void openTask.skip(closedSet())}
                >
                  {t.openSkip}
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  const q = question!;
  const answer = answerOf(q);
  // The shown order of a sort question is an answer already.
  const canGrade =
    q.config.type === "sort_order" || isAnswered(q, answers[q.id]);
  // One number drives the bar, its value and its text: questions answered.
  const done = index + (verdict ? 1 : 0);
  const progressLabel = fillTemplate(courseText(texts, "checkProgress"), {
    current: index + 1,
    total,
  });
  const correctText =
    verdict && !verdict.correct && verdict.correctAnswer
      ? describeAnswer(q, verdict.correctAnswer)
      : "";
  // Choice rows carry their own marks and a sort shows its key in the
  // content: the sheet shows the answer only for a gap (for screen readers
  // always, with the plural name when more than one choice is right).
  const answerShown = q.config.type === "fill_gap";
  const answerLabel =
    verdict?.correctAnswer?.type === "mcq" && verdict.correctAnswer.selectedIds.length > 1
      ? t.checkCorrectAnswers
      : texts.testCorrectAnswer;
  const rightOrder =
    verdict && !verdict.correct && verdict.correctAnswer?.type === "sort_order" && q.config.type === "sort_order"
      ? verdict.correctAnswer.orderedIds.map(
          (id) => (q.config.type === "sort_order" && q.config.items.find((i) => i.id === id)?.label) || id,
        )
      : [];
  const explanation = verdict?.explanation.trim() ?? "";
  const lastStep = index === total - 1 && openQuestion == null;

  return (
    <div
      className="flex flex-col gap-6 pb-[calc(var(--check-footer,7rem)+1.5rem)] lg:pb-0"
      style={
        footerHeight != null
          ? ({ "--check-footer": `${footerHeight}px` } as CSSProperties)
          : undefined
      }
    >
      <div className="flex items-center gap-3">
        <CloseRow onClose={onClose} />
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={done}
          aria-valuetext={fillTemplate(courseText(texts, "checkProgress"), {
            current: done,
            total,
          })}
          aria-label={courseText(texts, "checkTitle")}
          data-lesson-check-progressbar
          className="h-1.5 flex-1 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800"
        >
          <div
            className={cn(
              "h-full rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none",
              ACCENT_LINE_BG,
            )}
            style={{ width: `${(done / total) * 100}%` }}
          />
        </div>
        <span
          data-lesson-check-progress
          aria-hidden
          className={cn("min-w-[3.5rem] text-right text-sm font-medium tabular-nums", MUTED)}
        >
          {progressLabel}
        </span>
      </div>

      <div className="flex flex-col gap-5" data-question-id={q.id}>
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="text-xl leading-snug font-semibold tracking-tight break-words outline-none sm:text-2xl"
        >
          <span className="sr-only">{progressLabel}. </span>
          {q.prompt}
        </h2>
        <QuestionEditor
          question={q}
          answer={answer}
          large
          disabled={grading || verdict != null}
          correctAnswer={verdict?.correctAnswer}
          graded={verdict?.correct}
          hint={verdict && q.config.type === "sort_order" ? t.checkYourOrder : undefined}
          onChange={(value) =>
            setAnswers((current) => ({ ...current, [q.id]: value }))
          }
        />
        {rightOrder.length > 0 && (
          <section data-lesson-check-right-order className="flex flex-col gap-2">
            <h3 className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
              {t.checkRightOrder}
            </h3>
            <ol className="flex flex-col gap-1 rounded-xl bg-emerald-50 p-4 text-sm leading-relaxed dark:bg-emerald-950/60">
              {rightOrder.map((label, i) => (
                <li key={i} className="flex gap-2">
                  <span className="w-5 shrink-0 tabular-nums text-neutral-600 dark:text-neutral-300">
                    {i + 1}.
                  </span>
                  <span className="min-w-0 break-words text-neutral-900 dark:text-neutral-100">{label}</span>
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>

      <p role="status" className="sr-only">
        {verdict
          ? [
              courseText(texts, verdict.correct ? "checkCorrect" : "checkWrong"),
              correctText && `${answerLabel}: ${correctText}`,
              explanation && `${courseText(texts, "checkWhy")} ${explanation}`,
            ]
              .filter(Boolean)
              .join(". ")
          : ""}
      </p>

      {verdict ? (
        <div
          ref={footerRef}
          data-lesson-check-verdict={verdict.correct ? "correct" : "wrong"}
          className={cn(
            BOTTOM_BAR,
            "max-h-[calc(100dvh-var(--course-mobile-bottom,0px)-4rem)] overflow-y-auto lg:max-h-none lg:overflow-visible",
            "rounded-t-2xl border-t px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] lg:rounded-2xl lg:border lg:p-5",
            "animate-in fade-in-0 slide-in-from-bottom-6 duration-300 ease-out motion-reduce:animate-none",
            "shadow-[0_-12px_32px_-16px_rgb(0_0_0/0.25)] lg:shadow-none",
            verdict.correct
              ? "border-emerald-200 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950"
              : "border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950",
          )}
        >
          <div className="mx-auto flex max-w-2xl flex-col gap-3 lg:mx-0">
            <p
              className={cn(
                "flex items-center gap-2.5 text-lg font-semibold tracking-tight",
                verdict.correct
                  ? "text-emerald-800 dark:text-emerald-300"
                  : "text-red-800 dark:text-red-300",
              )}
            >
              <VerdictIcon correct={verdict.correct} className="size-7" />
              {courseText(texts, verdict.correct ? "checkCorrect" : "checkWrong")}
            </p>
            {correctText !== "" && (
              <p
                className={cn(
                  "text-sm leading-relaxed text-neutral-900 dark:text-neutral-100",
                  !answerShown && "sr-only",
                )}
              >
                <span className="font-semibold">{answerLabel}:</span> {correctText}
              </p>
            )}
            {explanation !== "" && (
              <p
                data-lesson-check-why
                className="text-sm leading-relaxed text-neutral-800 dark:text-neutral-200"
              >
                <span className="font-semibold">{courseText(texts, "checkWhy")}</span>{" "}
                {explanation}
              </p>
            )}
            {/* The way on looks the same after either verdict: the course's own button. */}
            <Button
              ref={nextRef}
              data-lesson-check-continue
              className={cn(ACCENT_BUTTON, "mt-1 min-h-12 w-full text-base")}
              onClick={advance}
            >
              {lastStep ? t.checkSeeResult : courseText(texts, "checkNext")}
              {!lastStep && <ArrowRight aria-hidden />}
            </Button>
          </div>
        </div>
      ) : (
        <div
          ref={footerRef}
          data-lesson-check-grade-bar
          className={cn(
            BOTTOM_BAR,
            "border-t bg-white px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] dark:bg-neutral-900",
            "lg:mt-2 lg:px-0 lg:py-3",
            HAIRLINE,
          )}
        >
          <div className="mx-auto flex max-w-2xl flex-col gap-2 lg:mx-0">
            {error != null && (
              <p role="alert" className="text-sm text-red-700 dark:text-red-400">
                {errorMessage(error, texts)}
              </p>
            )}
            <Button
              data-lesson-check-grade
              className={cn(ACCENT_BUTTON, "min-h-12 w-full text-base")}
              disabled={!canGrade || grading}
              onClick={() => void grade()}
            >
              {grading
                ? courseText(texts, "checkGrading")
                : courseText(texts, "checkSubmit")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
