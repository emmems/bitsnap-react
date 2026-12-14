import {
  fetchShopTestimonials as coreFetchShopTestimonials,
  type ShopTestimonialsQuery,
  type ShopTestimonialsResponse,
} from "@bitsnap/core/catalog";
import { CLIENT_HEADER_VALUE } from "@/src/lib/client-header";

export {
  buildShopTestimonialsURL,
  clampTestimonialsPageSize,
  DEFAULT_TESTIMONIALS_PAGE_SIZE,
  MAX_TESTIMONIALS_PAGE_SIZE,
  normalizeProductFilter,
  normalizeRatingFilter,
  sanitizeShopTestimonial,
  sanitizeShopTestimonialsResponse,
  ShopTestimonialsError,
  type ShopTestimonial,
  type ShopTestimonialProduct,
  type ShopTestimonialReply,
  type ShopTestimonialsQuery,
  type ShopTestimonialsResponse,
  type ShopTestimonialsSummary,
} from "@bitsnap/core/catalog";

/**
 * Loads one page of a shop's published reviews with a plain, credential-less
 * `fetch` (no API key, no global state). Works on the server too, to build
 * `initialData` for `ShopTestimonials`.
 */
export function fetchShopTestimonials(
  query: ShopTestimonialsQuery,
  signal?: AbortSignal,
): Promise<ShopTestimonialsResponse> {
  return coreFetchShopTestimonials(query, {
    signal,
    clientTag: CLIENT_HEADER_VALUE,
  });
}
