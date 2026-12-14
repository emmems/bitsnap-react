import {
  fetchGoogleReviews as coreFetchGoogleReviews,
  type GoogleReviewsData,
  type GoogleReviewsQuery,
} from "@bitsnap/core/catalog";
import { CLIENT_HEADER_VALUE } from "@/src/lib/client-header";

export {
  buildGoogleReviewsURL,
  clampGoogleReviewsLimit,
  DEFAULT_GOOGLE_REVIEWS_LIMIT,
  GoogleReviewsError,
  MAX_GOOGLE_REVIEWS_LIMIT,
  sanitizeGoogleReview,
  sanitizeGoogleReviews,
  type GoogleReview,
  type GoogleReviewReply,
  type GoogleReviewsData,
  type GoogleReviewsQuery,
  type GoogleReviewsResponse,
} from "@bitsnap/core/catalog";

/**
 * Loads a shop's Google reviews with a plain, credential-less `fetch` (no API
 * key, no global state). Resolves to `null` when there is nothing to show.
 * Works on the server too, to build `initialData` for `GoogleReviews`.
 */
export function fetchGoogleReviews(
  query: GoogleReviewsQuery,
  signal?: AbortSignal,
): Promise<GoogleReviewsData | null> {
  return coreFetchGoogleReviews(query, {
    signal,
    clientTag: CLIENT_HEADER_VALUE,
  });
}
