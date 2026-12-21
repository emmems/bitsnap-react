import { useEffect } from "react";
import { useCourseView } from "./context";
import { OpenTaskResult } from "./OpenTask";
import type { TestAnswers, TestQuestion, TestResult } from "./types";
import { useOpenTask } from "./useOpenTask";

/**
 * The state of an open task in a stored course test (since 1.49.0), polled
 * while it is checked. A course test is retried as a whole ("Spróbuj
 * ponownie"), so it offers no "Popraw odpowiedź". Its own chunk: loaded only
 * when a test has an open task and was sent.
 */
export default function OpenTaskTestResult({
  question,
  result,
  answers,
}: {
  question: TestQuestion;
  result: TestResult;
  answers: TestAnswers;
}) {
  const { dataSource } = useCourseView();
  const [state, session] = useOpenTask({
    question,
    resuming: true,
    // The form stored the attempt: this view never sends.
    submit: () => Promise.reject(new Error("a course test is sent by its form")),
    read: dataSource.getTestSubmission
      ? (id) => dataSource.getTestSubmission!(id)
      : undefined,
  });
  useEffect(() => {
    void session.show(result, answers);
  }, [session, result, answers]);
  return <OpenTaskResult state={state} question={question} />;
}
