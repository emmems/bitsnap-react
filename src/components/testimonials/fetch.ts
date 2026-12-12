import { withClientParam } from "@/src/lib/client-header";
import { normalizeHost } from "../products/fetch";

/** A product a review is about. */
export type ShopTestimonialProduct = {
  productId: string;
  productName: string;
  /** Product image (absent when the product has none). */
  productImageUrl?: string;
};

/** The shop's public answer to a review. */
export type ShopTestimonialReply = {
  message: string;
  authorName: string;
  /** ISO 8601. */
  createdAt: string;
  /** ISO 8601, when the reply was edited. */
  updatedAt?: string;
};

/** One published review of the shop. */
export type ShopTestimonial = {
  id: string;
  /** "Anonim" when `isAnonymous`; never the buyer's real name then. */
  customerName: string;
  isAnonymous: boolean;
  /** Legacy author avatar; absent for anonymous reviews. */
  photoUrl?: string;
  /** Buyer photos (the avatar first when there is one). */
  images: string[];
  /** 1 to 5. Legacy reviews may have 0: no stars are shown then. */
  rating: number;
  message: string;
  /** ISO 8601. */
  createdAt: string;
  verifiedPurchase: boolean;
  reviewedProducts: ShopTestimonialProduct[];
  reply?: ShopTestimonialReply;
};

/** Ratings of every review matching the filter, not only the loaded page. */
export type ShopTestimonialsSummary = {
  count: number;
  /** Absent when there are no rated reviews. */
  averageRating?: number;
  countsByRating: { rating: number; count: number }[];
};

/** Body of `GET …/public-commerce/testimonials`. */
export type ShopTestimonialsResponse = {
  testimonials: ShopTestimonial[];
  /** Reviews matching the filter (for "Pokaż więcej"). */
  totalCount: number;
  summary: ShopTestimonialsSummary;
};

export type ShopTestimonialsQuery = {
  projectID: string;
  /**
   * Origin of the Bitsnap backend (or of a custom domain), without a path.
   * `""` sends same-origin requests.
   */
  host: string;
  /** Page size, 1 to 100. */
  limit: number;
  offset: number;
  /** Only reviews of this product. */
  productID?: string;
  /** Only reviews with this rating (1 to 5). */
  rating?: number;
};

export const DEFAULT_TESTIMONIALS_PAGE_SIZE = 6;
export const MAX_TESTIMONIALS_PAGE_SIZE = 100;

export class ShopTestimonialsError extends Error {
  readonly status: number | undefined;
  readonly code: string | undefined;
  /** Seconds from `Retry-After` of a 429 answer. */
  readonly retryAfter: number | undefined;

  constructor(message: string, status?: number, code?: string, retryAfter?: number) {
    super(message);
    this.name = "ShopTestimonialsError";
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

/** Page size within what the backend accepts (1 to 100, default 6). */
export function clampTestimonialsPageSize(limit?: number): number {
  if (limit == null || !Number.isFinite(limit)) {
    return DEFAULT_TESTIMONIALS_PAGE_SIZE;
  }
  return Math.min(MAX_TESTIMONIALS_PAGE_SIZE, Math.max(1, Math.floor(limit)));
}

/** A whole rating from 1 to 5, or `undefined`. */
export function normalizeRatingFilter(rating: unknown): number | undefined {
  return typeof rating === "number" && Number.isInteger(rating) && rating >= 1 && rating <= 5
    ? rating
    : undefined;
}

/** Trimmed product ID, or `undefined` when empty or longer than the backend accepts. */
export function normalizeProductFilter(productID: unknown): string | undefined {
  if (typeof productID !== "string") {
    return undefined;
  }
  const trimmed = productID.trim();
  return trimmed.length > 0 && trimmed.length <= 200 ? trimmed : undefined;
}

export function buildShopTestimonialsURL(query: ShopTestimonialsQuery): string {
  const params = new URLSearchParams();
  params.set("limit", String(clampTestimonialsPageSize(query.limit)));
  params.set("offset", String(Math.max(0, Math.floor(query.offset) || 0)));
  const rating = normalizeRatingFilter(query.rating);
  if (rating != null) {
    params.set("rating", String(rating));
  }
  const product = normalizeProductFilter(query.productID);
  if (product != null) {
    params.set("product", product);
  }
  return `${normalizeHost(query.host)}/api/integrations/${encodeURIComponent(
    query.projectID,
  )}/public-commerce/testimonials?${params.toString()}`;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value != null && !Array.isArray(value);

const text = (value: unknown): string => (typeof value === "string" ? value : "");

const optionalText = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value : undefined;

/** An http(s) URL as written, otherwise `undefined` (no `javascript:` or `data:`). */
function imageUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.trim() === "") {
    return undefined;
  }
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? value.trim() : undefined;
  } catch {
    return undefined;
  }
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}

function sanitizeProduct(value: unknown): ShopTestimonialProduct | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const productId = text(value.productId);
  const productName = text(value.productName);
  if (productId === "" && productName === "") {
    return undefined;
  }
  const image = imageUrl(value.productImageUrl);
  return image == null
    ? { productId, productName }
    : { productId, productName, productImageUrl: image };
}

function sanitizeReply(value: unknown): ShopTestimonialReply | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const message = text(value.message);
  if (message.trim() === "") {
    return undefined;
  }
  const reply: ShopTestimonialReply = {
    message,
    authorName: text(value.authorName),
    createdAt: text(value.createdAt),
  };
  const updatedAt = optionalText(value.updatedAt);
  if (updatedAt != null) {
    reply.updatedAt = updatedAt;
  }
  return reply;
}

/**
 * One review from an untrusted answer, or `undefined` when it has no id.
 * Missing fields get safe defaults; an anonymous review never keeps a name
 * or avatar, whatever the server sent.
 */
export function sanitizeShopTestimonial(value: unknown): ShopTestimonial | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const id = typeof value.id === "number" ? String(value.id) : text(value.id);
  if (id === "") {
    return undefined;
  }
  const isAnonymous = value.isAnonymous === true;
  const rawRating = typeof value.rating === "number" && Number.isFinite(value.rating) ? value.rating : 0;
  const rating = rawRating >= 1 && rawRating <= 5 ? Math.round(rawRating) : 0;
  const images = Array.isArray(value.images)
    ? value.images.map(imageUrl).filter((url): url is string => url != null)
    : [];
  const reviewedProducts = Array.isArray(value.reviewedProducts)
    ? value.reviewedProducts
        .map(sanitizeProduct)
        .filter((product): product is ShopTestimonialProduct => product != null)
    : [];
  const testimonial: ShopTestimonial = {
    id,
    customerName: isAnonymous ? "" : text(value.customerName),
    isAnonymous,
    images,
    rating,
    message: text(value.message),
    createdAt: text(value.createdAt),
    verifiedPurchase: value.verifiedPurchase === true,
    reviewedProducts,
  };
  const photo = isAnonymous ? undefined : imageUrl(value.photoUrl);
  if (photo != null) {
    testimonial.photoUrl = photo;
  }
  const reply = sanitizeReply(value.reply);
  if (reply != null) {
    testimonial.reply = reply;
  }
  return testimonial;
}

/**
 * The whole answer, sanitized, or `undefined` when it is not one (no
 * `testimonials` array). Also used for `initialData` passed by the caller.
 */
export function sanitizeShopTestimonialsResponse(
  value: unknown,
): ShopTestimonialsResponse | undefined {
  if (!isRecord(value) || !Array.isArray(value.testimonials)) {
    return undefined;
  }
  const testimonials = value.testimonials
    .map(sanitizeShopTestimonial)
    .filter((t): t is ShopTestimonial => t != null);
  const summaryRaw = isRecord(value.summary) ? value.summary : {};
  const totalCount = Math.max(count(value.totalCount), testimonials.length);
  const average = summaryRaw.averageRating;
  const summary: ShopTestimonialsSummary = {
    count: isRecord(value.summary) ? count(summaryRaw.count) : totalCount,
    countsByRating: Array.isArray(summaryRaw.countsByRating)
      ? summaryRaw.countsByRating
          .filter(isRecord)
          .map((entry) => ({ rating: count(entry.rating), count: count(entry.count) }))
          .filter((entry) => entry.rating >= 1 && entry.rating <= 5)
      : [],
  };
  if (typeof average === "number" && Number.isFinite(average) && average > 0 && average <= 5) {
    summary.averageRating = average;
  }
  return { testimonials, totalCount, summary };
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
 * Loads one page of a shop's published reviews with a plain, credential-less
 * `fetch` (no API key, no global state). Works on the server too, to build
 * `initialData` for `ShopTestimonials`.
 */
export async function fetchShopTestimonials(
  query: ShopTestimonialsQuery,
  signal?: AbortSignal,
): Promise<ShopTestimonialsResponse> {
  const response = await fetch(withClientParam(buildShopTestimonialsURL(query)), {
    method: "GET",
    credentials: "omit",
    headers: { Accept: "application/json" },
    signal,
  });

  if (!response.ok) {
    const code = await readErrorCode(response);
    throw new ShopTestimonialsError(
      `Could not load reviews (${response.status})`,
      response.status,
      code,
      retryAfterSeconds(response),
    );
  }

  const payload: unknown = await response.json();
  const data = sanitizeShopTestimonialsResponse(payload);
  if (data == null) {
    throw new ShopTestimonialsError("Unexpected reviews response");
  }
  return data;
}
