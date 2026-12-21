import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  createOpenTaskSession,
  type OpenTaskSession,
  type OpenTaskSessionOptions,
  type OpenTaskState,
} from "./open-answer";

/**
 * The open task session (`createOpenTaskSession`) for the life of the
 * component: the web binding only. Every rule lives in the session; this
 * hook renders its state and disposes it on unmount, which stops polling at
 * once. The callbacks are read through a ref, so new identities never start a
 * new session.
 *
 * A remount (StrictMode's mount, unmount, mount, or a hidden `<Activity>`
 * shown again) finds the session disposed and creates a new one, so the view
 * never holds a dead session. Effects that drive the session must depend on
 * the returned session, so they run again on the new one.
 */
export function useOpenTask(
  options: OpenTaskSessionOptions,
): [OpenTaskState, OpenTaskSession] {
  const latest = useRef(options);
  latest.current = options;
  const create = () => {
    const current = latest.current;
    return createOpenTaskSession({
      ...current,
      submit: (answers) => latest.current.submit(answers),
      read: current.read ? (id) => latest.current.read!(id) : undefined,
      onDraft: (text) => latest.current.onDraft?.(text),
      onStored: (result, answers) => latest.current.onStored?.(result, answers),
      onStatus: (status) => latest.current.onStatus?.(status),
    });
  };
  const [session, setSession] = useState(create);
  useEffect(() => {
    if (session.isDisposed()) {
      setSession(create);
      return;
    }
    return () => session.dispose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);
  const state = useSyncExternalStore(session.subscribe, session.getState, session.getState);
  return [state, session];
}
