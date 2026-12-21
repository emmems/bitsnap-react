import { useCallback, useEffect, useMemo, useRef } from "react";
import { createTestAttempt, type AttemptGate, type TestAttempt } from "./attempt";
import { useCourseView } from "./context";

/** The token side of an attempt as a component uses it. */
export type AttemptRunner = Pick<TestAttempt, "prepare" | "run">;

/**
 * One attempt of a test (`createTestAttempt`) for the life of the component:
 * a new mount (a retake, a new form) is a new attempt. The challenge in
 * flight is aborted on unmount.
 *
 * The attempt is keyed on the test and its gate only. The data source and the
 * `captchaSolver` of the course view are read through refs on every call, so a
 * new identity of either never starts a new attempt (and never a new
 * challenge). Still, pass a stable solver (`useCallback`, or a module-level
 * function): the latest one is used for challenges started later.
 */
export function useTestAttempt(
  testId: string | undefined,
  gate: AttemptGate,
): AttemptRunner {
  const view = useCourseView();
  const viewRef = useRef(view);
  viewRef.current = view;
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
          // Read at call time: the latest data source and solver, same attempt.
          dataSource: {
            startTestAttempt: viewRef.current.dataSource.startTestAttempt
              ? (...args) => viewRef.current.dataSource.startTestAttempt!(...args)
              : undefined,
          },
          testId,
          gate: gateRef.current,
          solve: viewRef.current.captchaSolver
            ? (request) => viewRef.current.captchaSolver!(request)
            : undefined,
        }),
      };
    }
    return current.current.attempt;
  }, [key, testId]);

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
