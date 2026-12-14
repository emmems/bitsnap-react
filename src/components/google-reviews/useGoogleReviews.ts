import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HOST } from "../checkout/constants";
import {
  clampGoogleReviewsLimit,
  fetchGoogleReviews,
  sanitizeGoogleReviews,
  type GoogleReviewsData,
} from "./fetch";

export type UseGoogleReviewsOptions = {
  /** Project (shop) ID. */
  projectID: string;
  /**
   * Origin of the Bitsnap backend. Defaults to the library host
   * (`https://bitsnap.pl`, or what `setCustomHost` had set when the component
   * first rendered). On a custom domain pass the domain itself, or `""` for
   * same-origin requests.
   */
  host?: string;
  /** How many reviews, 1 to 50. Defaults to 10. */
  limit?: number;
  /**
   * The answer fetched on the server with the same `limit`
   * (`fetchGoogleReviews`): the reviews, or `null` for "nothing to show". The
   * first render uses it (no request), so it matches the server HTML. Leave it
   * out to fetch in the browser. Later changes of `projectID`, `host` or
   * `limit` fetch again.
   */
  initialData?: GoogleReviewsData | null;
};

export type UseGoogleReviewsResult = {
  /** The reviews; `null` when there is nothing to show; `undefined` while loading or after an error. */
  googleReviews: GoogleReviewsData | null | undefined;
  /** `true` until the answer is available, also during server rendering. */
  isLoading: boolean;
  /** The request failed. */
  error: Error | undefined;
  /** Fetches again. */
  refetch: () => void;
};

type State = {
  key: string;
  data: GoogleReviewsData | null | undefined;
  /** Id of the request in flight. */
  pending: number | undefined;
  error: Error | undefined;
};

let nextRequestId = 1;

const freshState = (key: string): State => ({
  key,
  data: undefined,
  pending: nextRequestId++,
  error: undefined,
});

/**
 * Loads a shop's Google reviews. It uses a plain `fetch` without credentials,
 * reads no global state other than the default host, and does nothing during
 * server rendering: pass `initialData` to have the reviews in the server HTML.
 */
export function useGoogleReviews(options: UseGoogleReviewsOptions): UseGoogleReviewsResult {
  const { projectID } = options;
  // The library host is a mutable global; read it once so a later
  // `setCustomHost` does not move a mounted block.
  const [defaultHost] = useState(() => HOST);
  const host = options.host ?? defaultHost;
  const limit = clampGoogleReviewsLimit(options.limit);
  const key = JSON.stringify([projectID, host, limit]);

  const [state, setState] = useState<State>(() =>
    options.initialData !== undefined
      ? { key, data: sanitizeGoogleReviews(options.initialData), pending: undefined, error: undefined }
      : freshState(key),
  );

  // Another shop or limit (props changed): fetch again.
  let current = state;
  if (state.key !== key) {
    current = freshState(key);
    setState(current);
  }

  const queryRef = useRef({ projectID, host, limit });
  queryRef.current = { projectID, host, limit };

  const pending = current.pending;
  useEffect(() => {
    if (pending == null) {
      return;
    }
    const controller = new AbortController();
    fetchGoogleReviews(queryRef.current, controller.signal).then(
      (data) => {
        if (controller.signal.aborted) return;
        setState((previous) =>
          previous.pending !== pending ? previous : { ...previous, data, pending: undefined, error: undefined },
        );
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setState((previous) =>
          previous.pending !== pending
            ? previous
            : {
                ...previous,
                data: undefined,
                pending: undefined,
                error: error instanceof Error ? error : new Error(String(error)),
              },
        );
      },
    );
    return () => controller.abort();
  }, [pending]);

  const refetch = useCallback(() => {
    setState((previous) =>
      previous.pending != null ? previous : { ...previous, error: undefined, pending: nextRequestId++ },
    );
  }, []);

  return useMemo(
    () => ({
      googleReviews: current.data,
      isLoading: current.data === undefined && current.error == null,
      error: current.error,
      refetch,
    }),
    [current.data, current.error, refetch],
  );
}
