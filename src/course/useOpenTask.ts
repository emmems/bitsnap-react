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
 * hook creates it once, renders its state and disposes it on unmount, which
 * stops polling at once. The callbacks are read through a ref, so new
 * identities never start a new session.
 */
export function useOpenTask(
  options: OpenTaskSessionOptions,
): [OpenTaskState, OpenTaskSession] {
  const latest = useRef(options);
  latest.current = options;
  const [session] = useState(() =>
    createOpenTaskSession({
      ...options,
      submit: (answers) => latest.current.submit(answers),
      read: options.read ? (id) => latest.current.read!(id) : undefined,
      onDraft: (text) => latest.current.onDraft?.(text),
      onStored: (result, answers) => latest.current.onStored?.(result, answers),
      onStatus: (status) => latest.current.onStatus?.(status),
    }),
  );
  useEffect(() => () => session.dispose(), [session]);
  const state = useSyncExternalStore(session.subscribe, session.getState, session.getState);
  return [state, session];
}
