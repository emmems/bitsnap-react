import { useCallback, useEffect, useMemo, useRef } from "react";
import { createTestAttempt, type AttemptGate, type TestAttempt } from "./attempt";
import { useCourseView } from "./context";

/** The token side of an attempt as a component uses it. */
export type AttemptRunner = Pick<TestAttempt, "prepare" | "run">;

/**
 * One attempt of a test (`createTestAttempt`) for the life of the component:
 * a new mount (a retake, a new form) is a new attempt. The challenge in
 * flight is aborted on unmount.
 */
export function useTestAttempt(
  testId: string | undefined,
  gate: AttemptGate,
): AttemptRunner {
  const { dataSource, captchaSolver } = useCourseView();
  const key = `${testId ?? ""}|${gate.required}|${gate.enforced}|${gate.captchaContext}`;
  const current = useRef<{ key: string; attempt: TestAttempt } | undefined>(undefined);
  const gateRef = useRef(gate);
  gateRef.current = gate;

  const get = useCallback((): TestAttempt | undefined => {
    if (testId == null) return undefined;
    if (current.current?.key !== key) {
      current.current?.attempt.dispose();
      current.current = {
        key,
        attempt: createTestAttempt({
          dataSource,
          testId,
          gate: gateRef.current,
          solve: captchaSolver,
        }),
      };
    }
    return current.current.attempt;
  }, [key, testId, dataSource, captchaSolver]);

  useEffect(
    () => () => {
      current.current?.attempt.dispose();
      current.current = undefined;
    },
    [get],
  );

  return useMemo(
    () => ({
      prepare: () => get()?.prepare(),
      run: <T>(call: (attemptToken: string | undefined) => Promise<T>) => {
        const attempt = get();
        return attempt ? attempt.run(call) : call(undefined);
      },
    }),
    [get],
  );
}
