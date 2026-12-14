import { withClientParam } from "@/src/lib/client-header";
import { normalizeHost } from "../products/fetch";

/** The owner's public answer to a Google review. */
export type GoogleReviewReply = {
  comment: string;
  /** ISO 8601. */
  updateTime: string;
};

/** One Google review, as the backend copies it from the Business Profile. */
export type GoogleReview = {
  reviewID: string;
  /** `""` when the review is anonymous. */
  authorName: string;
  /** https only; `null` when anonymous or absent. */
  authorPhotoUrl: string | null;
  isAnonymous: boolean;
  /** 1 to 5; 0 when the answer carried no valid rating (no stars are shown then). */
  starRating: number;
  /** May be `""` (a rating without text). */
  comment: string;
  /** ISO 8601. */
  createTime: string;
  /** ISO 8601. */
  updateTime: string;
  reply: GoogleReviewReply | null;
};

/** The shop's Google Business Profile reviews, newest first. */
export type GoogleReviewsData = {
  locationTitle: string;
  /** Link to the place on Google Maps (https only), or `null`. */
  mapsUri: string | null;
  averageRating: number | null;
  totalReviewCount: number | null;
  /** ISO 8601: when Bitsnap last copied the reviews from Google. */
  fetchedAt: string;
  reviews: GoogleReview[];
};

/** Body of `GET …/public-commerce/google-reviews`. */
export type GoogleReviewsResponse = {
  /** `null` when there is nothing to show (not connected, switched off, stale). */
  googleReviews: GoogleReviewsData | null;
};

export type GoogleReviewsQuery = {
  projectID: string;
  /**
   * Origin of the Bitsnap backend (or of a custom domain), without a path.
   * `""` sends same-origin requests.
   */
  host: string;
  /** How many reviews, 1 to 50. Defaults to 10. */
  limit?: number;
};

export const DEFAULT_GOOGLE_REVIEWS_LIMIT = 10;
export const MAX_GOOGLE_REVIEWS_LIMIT = 50;

export class GoogleReviewsError extends Error {
  readonly status: number | undefined;
  readonly code: string | undefined;
  /** Seconds from `Retry-After` of a 429 answer. */
  readonly retryAfter: number | undefined;

  constructor(message: string, status?: number, code?: string, retryAfter?: number) {
    super(message);
    this.name = "GoogleReviewsError";
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

/** A limit the backend accepts (1 to 50, default 10); it answers 400 to anything else. */
export function clampGoogleReviewsLimit(limit?: number): number {
  if (limit == null || !Number.isFinite(limit)) {
    return DEFAULT_GOOGLE_REVIEWS_LIMIT;
  }
  return Math.min(MAX_GOOGLE_REVIEWS_LIMIT, Math.max(1, Math.floor(limit)));
}

export function buildGoogleReviewsURL(query: GoogleReviewsQuery): string {
  const params = new URLSearchParams();
  params.set("limit", String(clampGoogleReviewsLimit(query.limit)));
  return `${normalizeHost(query.host)}/api/integrations/${encodeURIComponent(
    query.projectID,
  )}/public-commerce/google-reviews?${params.toString()}`;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value != null && !Array.isArray(value);

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** An https URL as written, otherwise `null` (no http, `javascript:` or `data:`). */
function httpsUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.trim() === "") {
    return null;
  }
  try {
    return new URL(value.trim()).protocol === "https:" ? value.trim() : null;
  } catch {
    return null;
  }
}

function sanitizeReply(value: unknown): GoogleReviewReply | null {
  if (!isRecord(value)) {
    return null;
  }
  const comment = text(value.comment);
  return comment.trim() === "" ? null : { comment, updateTime: text(value.updateTime) };
}

/**
 * One review from an untrusted answer, or `undefined` when it has no id.
 * An anonymous review never keeps a name or photo, whatever the server sent.
 */
export function sanitizeGoogleReview(value: unknown): GoogleReview | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const reviewID = text(value.reviewID);
  if (reviewID === "") {
    return undefined;
  }
  const isAnonymous = value.isAnonymous === true;
  const raw = typeof value.starRating === "number" && Number.isFinite(value.starRating) ? value.starRating : 0;
  return {
    reviewID,
    authorName: isAnonymous ? "" : text(value.authorName),
    authorPhotoUrl: isAnonymous ? null : httpsUrl(value.authorPhotoUrl),
    isAnonymous,
    starRating: raw >= 1 && raw <= 5 ? Math.round(raw) : 0,
    comment: text(value.comment),
    createTime: text(value.createTime),
    updateTime: text(value.updateTime),
    reply: sanitizeReply(value.reply),
  };
}

/**
 * The `googleReviews` object, sanitized: `null` for `null` or anything that is
 * not one (no `reviews` array). Also used for `initialData` passed by the caller.
 */
export function sanitizeGoogleReviews(value: unknown): GoogleReviewsData | null {
  if (!isRecord(value) || !Array.isArray(value.reviews)) {
    return null;
  }
  const average = value.averageRating;
  const total = value.totalReviewCount;
  return {
    locationTitle: text(value.locationTitle),
    mapsUri: httpsUrl(value.mapsUri),
    averageRating:
      typeof average === "number" && Number.isFinite(average) && average > 0 && average <= 5
        ? average
        : null,
    totalReviewCount:
      typeof total === "number" && Number.isFinite(total) && total >= 0 ? Math.floor(total) : null,
    fetchedAt: text(value.fetchedAt),
    reviews: value.reviews
      .map(sanitizeGoogleReview)
      .filter((review): review is GoogleReview => review != null),
  };
}

async function readErrorCode(response: Response): Promise<string | undefined> {
  try {
    const body: unknown = await response.json();
    if (isRecord(body) && typeof body.error === "string") {
      return body.error;
    }
  } catch {
    // Empty or non-JSON error body (429, 500).
  }
  return undefined;
}

function retryAfterSeconds(response: Response): number | undefined {
  const raw = response.headers.get("Retry-After");
  if (raw == null) {
    return undefined;
  }
  const seconds = Number(raw);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}

/**
 * Loads a shop's Google reviews with a plain, credential-less `fetch` (no API
 * key, no global state). Resolves to `null` when there is nothing to show.
 * Works on the server too, to build `initialData` for `GoogleReviews`.
 */
export async function fetchGoogleReviews(
  query: GoogleReviewsQuery,
  signal?: AbortSignal,
): Promise<GoogleReviewsData | null> {
  const response = await fetch(withClientParam(buildGoogleReviewsURL(query)), {
    method: "GET",
    credentials: "omit",
    headers: { Accept: "application/json" },
    signal,
  });

  if (!response.ok) {
    const code = await readErrorCode(response);
    throw new GoogleReviewsError(
      `Could not load Google reviews (${response.status})`,
      response.status,
      code,
      retryAfterSeconds(response),
    );
  }

  const payload: unknown = await response.json();
  if (!isRecord(payload) || !("googleReviews" in payload)) {
    throw new GoogleReviewsError("Unexpected Google reviews response");
  }
  return sanitizeGoogleReviews(payload.googleReviews);
}
