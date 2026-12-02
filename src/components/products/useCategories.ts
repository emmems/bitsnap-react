import { useCallback, useEffect, useMemo, useState } from "react";
import { HOST } from "../checkout/constants";
import {
  fetchCategories,
  sanitizeCategoryList,
  type PublicCategory,
  type PublicCategoryInit,
  type PublicCategoryList,
} from "./fetch";

export type UseCategoriesOptions = {
  /** Project (shop) ID. */
  projectID: string;
  /**
   * Origin of the Bitsnap backend. Defaults to the library host
   * (`https://bitsnap.pl`, or what `setCustomHost` had set when the component
   * first rendered; later `setCustomHost` calls do not move an existing list).
   * On a custom domain pass the domain itself, or an empty string for
   * same-origin requests.
   */
  host?: string;
  /**
   * Categories loaded on the server. When provided, the first fetch is skipped
   * and the categories are available on the first render. Later changes of
   * `projectID` or `host` fetch again.
   */
  initialData?:
    | PublicCategoryList
    | { items: readonly PublicCategoryInit[] }
    | readonly PublicCategoryInit[];
  /**
   * Set to `false` to skip fetching until categories are needed. Defaults to
   * `true`.
   */
  enabled?: boolean;
};

export type UseCategoriesResult = {
  /**
   * Visible storefront categories ordered by position. Keeps previous items
   * while reloading. Each has `imageUrl` (https or `null`) and
   * `descriptionHtml` (server-sanitised HTML or `null`; sanitise it again
   * before rendering) since 1.38.0.
   */
  categories: PublicCategory[];
  /** `true` until the categories are available, also during server rendering when enabled without `initialData`. */
  isLoading: boolean;
  error: Error | undefined;
  /** Loads the categories again. */
  refetch: () => void;
};

type Snapshot = {
  /** Request the data belongs to; empty when it is not tied to one. */
  requestKey: string;
  items: PublicCategory[] | undefined;
  error: Error | undefined;
};

function unwrapInitialCategories(
  initialData: UseCategoriesOptions["initialData"],
): PublicCategory[] | undefined {
  if (initialData == null) {
    return undefined;
  }
  const items = Array.isArray(initialData)
    ? initialData
    : (initialData as { items: readonly PublicCategoryInit[] }).items;
  return sanitizeCategoryList({ items })?.items ?? [];
}

/**
 * Loads the shop's visible storefront categories. Uses a plain `fetch` without
 * credentials, never reads global state (`setProjectID`, `setCustomHost`) other
 * than the default host, and does nothing during server rendering — pass
 * `initialData` to render categories in the server HTML.
 */
export function useCategories(
  options: UseCategoriesOptions,
): UseCategoriesResult {
  const { projectID, initialData } = options;
  const enabled = options.enabled !== false;
  const [defaultHost] = useState(() => HOST);
  const host = options.host ?? defaultHost;

  const queryKey = JSON.stringify([projectID, host]);
  const [reloads, setReloads] = useState(0);
  const [snapshot, setSnapshot] = useState<Snapshot>(() => {
    const items = unwrapInitialCategories(initialData);
    return {
      requestKey: items != null ? `${queryKey}|0` : "",
      items,
      error: undefined,
    };
  });

  const requestKey = `${queryKey}|${reloads}`;
  const isCurrent = snapshot.requestKey === requestKey;

  useEffect(() => {
    if (!enabled || isCurrent) {
      return;
    }

    const controller = new AbortController();
    fetchCategories({ projectID, host }, controller.signal).then(
      (data) => {
        if (controller.signal.aborted) {
          return;
        }
        setSnapshot({ requestKey, items: data.items, error: undefined });
      },
      (error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        setSnapshot((previous) => ({
          requestKey,
          items: previous.items,
          error: error instanceof Error ? error : new Error(String(error)),
        }));
      },
    );

    return () => controller.abort();
    // `requestKey` carries projectID, host and the reload counter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, requestKey, isCurrent]);

  const refetch = useCallback(() => setReloads((value) => value + 1), []);

  return useMemo(
    () => ({
      categories: enabled ? (snapshot.items ?? []) : [],
      isLoading: enabled && !isCurrent,
      error: enabled && isCurrent ? snapshot.error : undefined,
      refetch,
    }),
    [enabled, snapshot, isCurrent, refetch],
  );
}
