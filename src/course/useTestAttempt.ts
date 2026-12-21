import { useCallback, useEffect, useMemo, useRef } from "react";
import { createTestAttempt, type AttemptGate, type RunOptions, type TestAttempt } from "./attempt";
import { useCourseView } from "./context";
import { CourseError } from "./types";

/** The token side of an attempt as a component uses it. */
export type AttemptRunner = Pick<TestAttempt, "prepare" | "run">;

/**
 * One attempt of a test (`createTestAttempt`) for the life of the component:
 * a new mount (a retake, a new form) is a new attempt. The challenge in
 * flight is aborted on unmount.
 *
 * `round` starts a new attempt in the same component: a new token and a new
 * challenge (the lesson check's "Popraw odpowiedź", which the spec calls a new
 * attempt; the server takes at most 3 submits per token).
 *
 * The attempt is keyed on the test, its gate and `round` only. The data source and the
 * `captchaSolver` of the course view are read through refs on every call, so a
 * new identity of either never starts a new attempt (and never a new
 * challenge). Still, pass a stable solver (`useCallback`, or a module-level
 * function): the latest one is used for challenges started later.
 *
 * Whether a token can be had is read at call time too: with no test yet, no
 * `startTestAttempt` or no solver, an enforced gate refuses the call with
 * `captcha_invalid` before any challenge or request (no answer goes out
 * without a token when the server asks for one, whatever the data source),
 * while a soft gate sends it without a token and `prepare` does nothing. Both
 * are wrapped all the same: one gone by the time the challenge needs it fails
 * that challenge with `captcha_invalid`.
 */
export function useTestAttempt(
  testId: string | undefined,
  gate: AttemptGate,
  round = 0,
): AttemptRunner {
  const view = useCourseView();
  const viewRef = useRef(view);
  viewRef.current = view;
  const key = `${testId ?? ""}|${gate.required}|${gate.enforced}|${gate.captchaContext}|${round}`;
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
            startTestAttempt: async (...args) => {
              const { dataSource } = viewRef.current;
              if (dataSource.startTestAttempt == null) {
                throw new CourseError("captcha_invalid", "no startTestAttempt");
              }
              return dataSource.startTestAttempt(...args);
            },
          },
          testId,
          gate: gateRef.current,
          solve: async (request) => {
            const solver = viewRef.current.captchaSolver;
            if (solver == null) throw new CourseError("captcha_invalid", "no captcha solver");
            return solver(request);
          },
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

  return useMemo(() => {
    // Whether a token can be had now: a test, `startTestAttempt` and a solver.
    const able = () =>
      testId != null &&
      viewRef.current.dataSource.startTestAttempt != null &&
      viewRef.current.captchaSolver != null;
    return {
      prepare: () => {
        if (able()) get()?.prepare();
      },
      run: <T>(call: (attemptToken: string | undefined) => Promise<T>, options?: RunOptions) => {
        if (!able() && gateRef.current.required) {
          // Enforced: refused before any challenge or call. Soft (or an older
          // preview without `startTestAttempt`): goes without a token, as before.
          if (gateRef.current.enforced) {
            return Promise.reject(new CourseError("captcha_invalid", "no way to get an attempt token"));
          }
          return call(undefined);
        }
        const attempt = get();
        return attempt ? attempt.run(call, options) : call(undefined);
      },
    };
  }, [get, testId]);
}
