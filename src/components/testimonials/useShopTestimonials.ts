import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HOST } from "../checkout/constants";
import {
  clampTestimonialsPageSize,
  fetchShopTestimonials,
  normalizeProductFilter,
  normalizeRatingFilter,
  sanitizeShopTestimonialsResponse,
  type ShopTestimonial,
  type ShopTestimonialsResponse,
  type ShopTestimonialsSummary,
} from "./fetch";

export type UseShopTestimonialsOptions = {
  /** Project (shop) ID. */
  projectID: string;
  /**
   * Origin of the Bitsnap backend. Defaults to the library host
   * (`https://bitsnap.pl`, or what `setCustomHost` had set when the component
   * first rendered). On a custom domain pass the domain itself, or `""` for
   * same-origin requests.
   */
  host?: string;
  /** Reviews per page ("Pokaż więcej" loads the next one), 1 to 100. Defaults to 6. */
  limit?: number;
  /** Only the reviews of this product (`&product=`). */
  productID?: string;
  /** Only reviews with this rating, 1 to 5 (`&rating=`). */
  rating?: number;
  /**
   * First page, fetched on the server with the same `limit`, `productID` and
   * `rating` and offset 0. The first render uses it (no request, no flicker),
   * so it matches the server HTML. Later changes of those props fetch again.
   */
  initialData?: ShopTestimonialsResponse;
};

export type UseShopTestimonialsResult = {
  /** Every review loaded so far (all pages, in order). */
  testimonials: ShopTestimonial[];
  /** Reviews matching the filter. */
  totalCount: number;
  summary: ShopTestimonialsSummary | undefined;
  /** `true` until the first page is available, also during server rendering. */
  isLoading: boolean;
  /** `true` while "show more" loads the next page. */
  isLoadingMore: boolean;
  /** `true` when more reviews than the loaded ones match the filter. */
  hasMore: boolean;
  /** The last request failed (the first page, or the next one when `testimonials` is not empty). */
  error: Error | undefined;
  /** Loads the next page and appends it. Does nothing while loading or when all are loaded. */
  loadMore: () => void;
  /** Repeats the request that failed (or reloads the first page). */
  refetch: () => void;
};

type Pending = { offset: number; id: number };

type State = {
  key: string;
  data: ShopTestimonialsResponse | undefined;
  pending: Pending | undefined;
  error: Error | undefined;
  /** Offset of the request that failed. */
  failedOffset: number | undefined;
  /** A page added no new review: stop offering more (the list changed under us). */
  exhausted: boolean;
};

let nextRequestId = 1;

function freshState(key: string): State {
  return {
    key,
    data: undefined,
    pending: { offset: 0, id: nextRequestId++ },
    error: undefined,
    failedOffset: undefined,
    exhausted: false,
  };
}

/** Appends a page, dropping reviews already shown (a new review shifts offsets). */
function appendPage(
  previous: ShopTestimonialsResponse,
  page: ShopTestimonialsResponse,
): { data: ShopTestimonialsResponse; added: number } {
  const seen = new Set(previous.testimonials.map((t) => t.id));
  const added = page.testimonials.filter((t) => !seen.has(t.id));
  return {
    data: {
      testimonials: [...previous.testimonials, ...added],
      totalCount: page.totalCount,
      summary: page.summary,
    },
    added: added.length,
  };
}

/**
 * Loads a shop's published reviews page by page ("show more" appends). It uses
 * a plain `fetch` without credentials, reads no global state other than the
 * default host, and does nothing during server rendering: pass `initialData`
 * to have the reviews in the server HTML.
 */
export function useShopTestimonials(
  options: UseShopTestimonialsOptions,
): UseShopTestimonialsResult {
  const { projectID } = options;
  // The library host is a mutable global; read it once so a later
  // `setCustomHost` does not move a mounted list.
  const [defaultHost] = useState(() => HOST);
  const host = options.host ?? defaultHost;
  const limit = clampTestimonialsPageSize(options.limit);
  const productID = normalizeProductFilter(options.productID);
  const rating = normalizeRatingFilter(options.rating);
  const key = JSON.stringify([projectID, host, limit, productID ?? null, rating ?? null]);

  const [state, setState] = useState<State>(() => {
    const initial =
      options.initialData != null
        ? sanitizeShopTestimonialsResponse(options.initialData)
        : undefined;
    return initial != null
      ? {
          key,
          data: initial,
          pending: undefined,
          error: undefined,
          failedOffset: undefined,
          exhausted: false,
        }
      : freshState(key);
  });

  // Another list (props changed): start again from the first page.
  let current = state;
  if (state.key !== key) {
    current = freshState(key);
    setState(current);
  }

  const queryRef = useRef({ projectID, host, limit, productID, rating });
  queryRef.current = { projectID, host, limit, productID, rating };

  const pending = current.pending;
  useEffect(() => {
    if (pending == null) {
      return;
    }
    const controller = new AbortController();
    const requestId = pending.id;
    fetchShopTestimonials(
      { ...queryRef.current, offset: pending.offset },
      controller.signal,
    ).then(
      (page) => {
        if (controller.signal.aborted) return;
        setState((previous) => {
          if (previous.pending?.id !== requestId) return previous;
          if (pending.offset === 0 || previous.data == null) {
            return { ...previous, data: page, pending: undefined, error: undefined, failedOffset: undefined, exhausted: false };
          }
          const { data, added } = appendPage(previous.data, page);
          return {
            ...previous,
            data,
            pending: undefined,
            error: undefined,
            failedOffset: undefined,
            exhausted: added === 0,
          };
        });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setState((previous) =>
          previous.pending?.id !== requestId
            ? previous
            : {
                ...previous,
                pending: undefined,
                error: error instanceof Error ? error : new Error(String(error)),
                failedOffset: pending.offset,
              },
        );
      },
    );
    return () => controller.abort();
    // `pending.id` is unique per request; the query is read from the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending?.id]);

  const data = current.data;
  const loaded = data?.testimonials.length ?? 0;
  const totalCount = data?.totalCount ?? 0;
  const hasMore = data != null && !current.exhausted && loaded < totalCount;

  const loadMore = useCallback(() => {
    setState((previous) => {
      if (
        previous.pending != null ||
        previous.data == null ||
        previous.exhausted ||
        previous.data.testimonials.length >= previous.data.totalCount
      ) {
        return previous;
      }
      return {
        ...previous,
        error: undefined,
        failedOffset: undefined,
        pending: { offset: previous.data.testimonials.length, id: nextRequestId++ },
      };
    });
  }, []);

  const refetch = useCallback(() => {
    setState((previous) =>
      previous.pending != null
        ? previous
        : {
            ...previous,
            error: undefined,
            failedOffset: undefined,
            pending: {
              offset: previous.failedOffset ?? 0,
              id: nextRequestId++,
            },
          },
    );
  }, []);

  return useMemo(
    () => ({
      testimonials: data?.testimonials ?? [],
      totalCount,
      summary: data?.summary,
      isLoading: data == null && current.error == null,
      isLoadingMore: data != null && current.pending != null && current.pending.offset > 0,
      hasMore,
      error: current.error,
      loadMore,
      refetch,
    }),
    [data, totalCount, current.error, current.pending, hasMore, loadMore, refetch],
  );
}
