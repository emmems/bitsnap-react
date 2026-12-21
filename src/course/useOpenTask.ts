import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  createOpenTaskSession,
  type OpenTaskSession,
  type OpenTaskSessionOptions,
  type OpenTaskState,
} from "./open-answer";
import type { TestResult } from "./types";

/**
 * The open task session (`createOpenTaskSession`) for the life of the
 * component: the web binding only. Every rule lives in the session; this
 * hook renders its state and disposes it on unmount, which stops polling at
 * once. The callbacks are read through a ref, so new identities never start a
 * new session.
 *
 * A remount (StrictMode's mount, unmount, mount, or a hidden `<Activity>`
 * shown again) finds the session disposed and creates a new one, so the view
 * never holds a dead session. The new one starts from the old one's last
 * state: the text in the field, and a stored attempt's result (polled again
 * while it is pending, from its send time), so a remount after a send never
 * falls back to an empty field. Effects that drive the session must depend
 * on the returned session, so they run again on the new one.
 */
export function useOpenTask(
  options: OpenTaskSessionOptions,
): [OpenTaskState, OpenTaskSession] {
  const latest = useRef(options);
  latest.current = options;
  const create = (previous?: OpenTaskState) => {
    const current = latest.current;
    const seed = previous != null && showsStoredAttempt(previous) ? previous : undefined;
    const session = createOpenTaskSession({
      ...current,
      text: previous != null ? previous.text : current.text,
      resuming: current.resuming || seed != null,
      submit: (answers) => latest.current.submit(answers),
      read: current.read ? (id) => latest.current.read!(id) : undefined,
      onDraft: (text) => latest.current.onDraft?.(text),
      onStored: (result, answers) => latest.current.onStored?.(result, answers),
      onStatus: (status) => latest.current.onStatus?.(status),
    });
    if (seed != null) {
      void session.show(
        {
          submission: seed.submission!,
          results: seed.results ?? [],
          settled: seed.result?.status !== "pending",
          ...(seed.submittedAt ? { submittedAt: seed.submittedAt } : {}),
        } as TestResult,
        seed.answers ?? {},
      );
      // "Popraw odpowiedź" was open: the field again, with the edited text.
      if (previous!.revising) {
        session.revise();
        session.setText(previous!.text);
      }
    }
    return session;
  };
  const [session, setSession] = useState(() => create());
  useEffect(() => {
    if (session.isDisposed()) {
      // Created here, not in a state updater: StrictMode runs updaters twice.
      const next = create(session.getState());
      setSession(() => next);
      return;
    }
    return () => session.dispose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);
  const state = useSyncExternalStore(session.subscribe, session.getState, session.getState);
  return [state, session];
}

/** A stored attempt is on screen (its result, or its field again while revising). */
function showsStoredAttempt(state: OpenTaskState): boolean {
  if (state.submission == null || state.result == null) return false;
  switch (state.screen) {
    case "sending":
    case "loading":
    case "load_error":
      return false;
    case "edit":
      return state.revising;
    default:
      return true;
  }
}
