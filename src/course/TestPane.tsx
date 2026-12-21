import { ArrowRight, Check, X } from "lucide-react";
import { lazy, Suspense, useRef, useState, type ReactNode } from "react";
import { cn } from "../lib/utils";
import { Button } from "../ui/button";
import { scoreBucket } from "@/src/analytics/instrument";
import { useCourseTrack } from "./analytics";
import { useCourseView } from "./context";
import {
  countUnanswered,
  describeAnswer,
  emptyAnswer,
  fillTemplate,
} from "./logic";
import { QuestionEditor } from "./QuestionEditors";
import type {
  QuestionAnswer,
  Test,
  TestAnswers,
  TestQuestion,
  TestResult,
  TestSubmissionList,
} from "./types";
import { courseText } from "./texts";
import {
  ACCENT_BUTTON,
  ErrorBox,
  HAIRLINE,
  LoadingBlock,
  MUTED,
  errorMessage,
} from "./ui";
import { useAsyncResource } from "./useAsyncResource";
import { attemptGate } from "./attempt";
import { useTestAttempt } from "./useTestAttempt";

// The result screens of an open task: only a test with one, once it is sent.
const OpenTaskTestResult = lazy(() => import("./OpenTaskTestResult"));

function Chip({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <li
      title={title}
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium tabular-nums text-neutral-700 dark:text-neutral-300",
        HAIRLINE,
      )}
    >
      {children}
    </li>
  );
}

function SubmissionHistory({ list }: { list: TestSubmissionList }) {
  const { texts } = useCourseView();
  if (list.submissions.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold">{texts.testPreviousAttempts}</h3>
      <ul className="flex flex-col gap-1 text-sm">
        {list.submissions.map((submission) => (
          <li
            key={submission.id}
            className="flex items-center gap-2 text-neutral-700 dark:text-neutral-300"
          >
            {submission.passed ? (
              <Check className="size-4 text-emerald-600" aria-hidden />
            ) : (
              <X className="size-4 text-red-600" aria-hidden />
            )}
            {fillTemplate(texts.testAttemptRow, {
              percent: submission.scorePercent,
              date: submission.createdAt?.toLocaleString() ?? "",
            })}
          </li>
        ))}
      </ul>
    </section>
  );
}

type TestFormProps = {
  test: Test;
  onSubmitted: (result: TestResult) => void;
  onTryAgain: () => void;
  onContinue?: () => void;
};

function TestForm({ test, onSubmitted, onTryAgain, onContinue }: TestFormProps) {
  const { dataSource, texts } = useCourseView();
  const [answers, setAnswers] = useState<TestAnswers>({});
  const [result, setResult] = useState<TestResult>();
  const [sent, setSent] = useState<TestAnswers>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>();
  const startedAt = useRef(Date.now());
  // One attempt per form: the security check starts with the first answer.
  const attempt = useTestAttempt(test.id, attemptGate(test));
  // The questions as they were shown: a refreshed test would shuffle again.
  const questions = useRef(test.questions).current;

  const outOfAttempts = test.attemptsLeft != null && test.attemptsLeft <= 0;
  const attemptsLeft = result ? result.attemptsLeft : test.attemptsLeft;
  const unanswered = countUnanswered(questions, answers);

  const answerOf = (q: TestQuestion): QuestionAnswer =>
    answers[q.id] ?? emptyAnswer(q.config);

  async function submit() {
    setSubmitting(true);
    setError(undefined);
    try {
      // The shuffled order of a sort question that was not touched is an answer too.
      const complete: TestAnswers = {};
      for (const question of questions) {
        const answer = answerOf(question);
        // An open task without text is not sent: it scores 0 and is not marked.
        if (answer.type === "open") {
          if (answer.text.trim() !== "") complete[question.id] = { type: "open", text: answer.text.trim() };
          continue;
        }
        complete[question.id] = answer;
      }
      // Stays enabled in `preview` so creators can try the quiz; preview callers pass a non-writing `submitTest`.
      const durationMs = Date.now() - startedAt.current;
      const submitted = await attempt.run((attemptToken) =>
        attemptToken == null
          ? dataSource.submitTest(test.id, complete, durationMs)
          : dataSource.submitTest(test.id, complete, durationMs, { attemptToken }),
      );
      setSent(complete);
      setResult(submitted);
      onSubmitted(submitted);
    } catch (e) {
      setError(e);
    } finally {
      setSubmitting(false);
    }
  }

  const resultByQuestion = new Map(result?.results.map((r) => [r.questionId, r]));

  if (questions.length === 0) {
    return (
      <p className="text-sm text-neutral-500 dark:text-neutral-400">
        {texts.testNoQuestions}
      </p>
    );
  }

  return (
    <form
      className="flex flex-col items-stretch gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        if (result == null && !outOfAttempts) void submit();
      }}
    >
      {result && (
        <div
          data-test-result={result.submission.passed ? "passed" : "failed"}
          className={cn(
            "flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 text-sm",
            result.submission.passed
              ? "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-200"
              : "border-red-200 bg-red-50 text-red-900 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-200",
          )}
        >
          <div role="status" className="flex items-start gap-3">
            {result.submission.passed ? (
              <Check className="mt-0.5 size-5 shrink-0" aria-hidden />
            ) : (
              <X className="mt-0.5 size-5 shrink-0" aria-hidden />
            )}
            <div>
              <p className="text-base font-semibold">
                {result.submission.passed ? texts.testPassed : texts.testFailed}
              </p>
              <p className="tabular-nums">
                {fillTemplate(texts.testScore, {
                  percent: result.submission.scorePercent,
                })}
              </p>
            </div>
          </div>
          {result.submission.passed && onContinue && (
            <Button
              type="button"
              data-test-continue
              className={cn(ACCENT_BUTTON, "min-h-11")}
              onClick={onContinue}
            >
              {courseText(texts, "testContinue")}
              <ArrowRight aria-hidden />
            </Button>
          )}
        </div>
      )}

      <ol>
        {questions.map((question, index) => {
          const questionResult = resultByQuestion.get(question.id);
          const correctText =
            questionResult?.correctAnswer != null
              ? describeAnswer(question, questionResult.correctAnswer)
              : "";
          const explanation = questionResult?.explanation?.trim() ?? "";
          return (
            <li
              key={question.id}
              className={cn("flex flex-col gap-3 border-t py-5 first:border-t-0 first:pt-0", HAIRLINE)}
              data-question-id={question.id}
              onFocusCapture={() => attempt.prepare()}
            >
              <p className="font-medium break-words">
                <span className={cn("mr-1 tabular-nums", MUTED)}>{index + 1}.</span>
                {question.prompt}
              </p>
              <QuestionEditor
                question={question}
                answer={answerOf(question)}
                disabled={result != null || submitting || outOfAttempts}
                onChange={(answer) => {
                  // Fallback for a touch that did not focus (Safari does not focus radios on click).
                  attempt.prepare();
                  setAnswers((current) => ({ ...current, [question.id]: answer }));
                }}
              />
              {questionResult && question.config.type === "open" && result && (
                <Suspense fallback={null}>
                  <OpenTaskTestResult question={question} result={result} answers={sent} />
                </Suspense>
              )}
              {questionResult && question.config.type !== "open" && (
                <div
                  className={cn(
                    "flex items-start gap-2 text-sm",
                    questionResult.correct
                      ? "text-emerald-700 dark:text-emerald-400"
                      : "text-red-700 dark:text-red-400",
                  )}
                >
                  {questionResult.correct ? (
                    <Check className="mt-0.5 size-4 shrink-0" aria-hidden />
                  ) : (
                    <X className="mt-0.5 size-4 shrink-0" aria-hidden />
                  )}
                  <span>
                    {questionResult.correct ? texts.testCorrect : texts.testIncorrect}
                    {correctText !== "" && !questionResult.correct && (
                      <span className="block text-neutral-700 dark:text-neutral-300">
                        {texts.testCorrectAnswer}: {correctText}
                      </span>
                    )}
                    {explanation !== "" && (
                      <span
                        data-test-why
                        className="mt-1 block text-neutral-700 dark:text-neutral-300"
                      >
                        <span className="font-semibold">{courseText(texts, "checkWhy")}</span>{" "}
                        {explanation}
                      </span>
                    )}
                  </span>
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {error != null && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {errorMessage(error, texts)}
        </p>
      )}

      {result == null ? (
        <div className="flex flex-col items-start gap-2">
          {unanswered > 0 && !outOfAttempts && (
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              {fillTemplate(texts.testUnanswered, { count: unanswered })}
            </p>
          )}
          <Button
            type="submit"
            className={ACCENT_BUTTON}
            disabled={submitting || outOfAttempts}
          >
            {submitting ? texts.testSubmitting : texts.testSubmit}
          </Button>
        </div>
      ) : (
        attemptsLeft !== 0 &&
        !result.submission.passed && (
          <Button type="button" variant="outline" className="self-start" onClick={onTryAgain}>
            {texts.testTryAgain}
          </Button>
        )
      )}
    </form>
  );
}

/** A test: intro, questions, submission and result. */
export function TestPane({
  testId,
  title,
  onSubmitted,
  onContinue,
}: {
  testId: string;
  /** Title from the course structure, shown while the test loads. The owner gives this component a `key` of the test id. */
  title: string;
  /** Called after a submission so the owner can reload the unlocked structure. */
  onSubmitted: (result: TestResult) => void;
  /** Opens the item after the test; offered on the pass banner. */
  onContinue?: () => void;
}) {
  const { dataSource, texts } = useCourseView();
  const track = useCourseTrack();
  const test = useAsyncResource<Test>(
    () => dataSource.getTest(testId),
    [dataSource, testId],
  );
  const history = useAsyncResource<TestSubmissionList | undefined>(
    () => dataSource.listSubmissions(testId).catch(() => undefined),
    [dataSource, testId],
  );
  // A new form (new shuffle, empty answers) after "try again".
  const [formKey, setFormKey] = useState(0);

  return (
    <article data-test-id={testId} className="flex min-w-0 max-w-3xl flex-col gap-6">
      <h2 className="text-2xl font-semibold tracking-tight break-words sm:text-3xl">
        {test.status === "success" ? test.data.title : title}
      </h2>

      {test.status === "loading" && <LoadingBlock />}
      {test.status === "error" && (
        <ErrorBox error={test.error} onRetry={test.reload} />
      )}
      {test.status === "success" && (
        <>
          {test.data.description.trim() !== "" && (
            <p className="max-w-[68ch] text-base leading-relaxed break-words whitespace-pre-wrap text-neutral-700 dark:text-neutral-300">
              {test.data.description}
            </p>
          )}
          <ul data-test-chips className="flex flex-wrap gap-2">
            <Chip
              title={fillTemplate(texts.testPassThreshold, {
                percent: test.data.passThresholdPercent,
              })}
            >
              {fillTemplate(courseText(texts, "testChipThreshold"), {
                percent: test.data.passThresholdPercent,
              })}
            </Chip>
            <Chip
              title={
                test.data.attemptsLeft == null
                  ? texts.testAttemptsUnlimited
                  : fillTemplate(texts.testAttemptsLeft, {
                      count: test.data.attemptsLeft,
                    })
              }
            >
              {test.data.attemptsLeft == null
                ? courseText(texts, "testChipUnlimited")
                : fillTemplate(courseText(texts, "testChipAttempts"), {
                    count: test.data.attemptsLeft,
                  })}
            </Chip>
            {test.data.gating && (
              <Chip title={texts.testGating}>
                {courseText(texts, "testChipRequired")}
              </Chip>
            )}
            {test.data.attemptCount > 0 && (
              <Chip>
                {fillTemplate(texts.testBestScore, {
                  percent: test.data.bestScorePercent,
                })}
              </Chip>
            )}
          </ul>
          {test.data.gating && (
            <p className={cn("text-sm", MUTED)}>{texts.testGating}</p>
          )}
          {test.data.attemptsLeft != null && test.data.attemptsLeft <= 0 && (
            <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-400">
              {texts.testNoAttemptsLeft}
            </p>
          )}
          <TestForm
            key={formKey}
            test={test.data}
            onSubmitted={(result) => {
              track("test_submitted", {
                lesson_id: testId,
                score_bucket: scoreBucket(result.submission.scorePercent),
              });
              onSubmitted(result);
              history.refresh();
              test.refresh();
            }}
            onTryAgain={() => setFormKey((key) => key + 1)}
            onContinue={onContinue}
          />
          {history.status === "success" && history.data && (
            <SubmissionHistory list={history.data} />
          )}
        </>
      )}
    </article>
  );
}
