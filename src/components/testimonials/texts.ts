import { resolveTexts, type LocaleTables } from "@/src/lib/texts";

/**
 * Every string `ShopTestimonials` renders. Pass a partial object through the
 * `texts` prop to override any of them, whatever the locale. Placeholders are
 * filled by the component: `{average}`, `{count}`, `{rating}`, `{author}`,
 * `{index}`.
 */
export type ShopTestimonialsTexts = {
  /** Heading above the summary. */
  heading: string;
  /** Shown instead of the name of an anonymous review. */
  anonymous: string;
  /** Badge of reviews from a confirmed order. */
  verifiedPurchase: string;
  /** Accessible text of a review's stars. `{rating}` is the rating. */
  ratingLabel: string;
  /** Accessible text of the average. `{average}` is formatted with one decimal. */
  averageLabel: string;
  /**
   * Number of reviews by plural form (`Intl.PluralRules`); `{count}` is filled
   * in. English uses `reviewsOne` and `reviewsOther`; Polish also `reviewsFew`
   * ("2 opinie") and `reviewsMany` ("5 opinii").
   */
  reviewsOne: string;
  reviewsFew: string;
  reviewsMany: string;
  reviewsOther: string;
  /** Accessible label of the bought product. `{product}` is its name. */
  reviewedProduct: string;
  /** Marker of more reviewed products than the one shown. `{count}` is how many more. */
  moreProducts: string;
  /** Heading of the shop's reply. `{author}` is the reply's author name. */
  shopReply: string;
  /** Heading of the shop's reply without an author name. */
  shopReplyDefault: string;
  /** Button appending the next page. */
  showMore: string;
  /** "Show more" label while the next page loads. */
  loadingMore: string;
  /** Accessible label of the loading skeleton. */
  loading: string;
  /** Shown when there are no reviews. */
  empty: string;
  /** Shown when the reviews could not be loaded. */
  error: string;
  /** Shown under the list when the next page could not be loaded. */
  loadMoreError: string;
  /** Retry button of both error states. */
  retry: string;
  /** Alt text of a buyer photo. `{author}`, `{index}` and `{count}` are filled in. */
  photoAlt: string;
  /** Label of a thumbnail button. `{index}` and `{count}` are filled in. */
  openPhoto: string;
  /** Accessible name of the photo viewer. `{author}` is filled in. */
  lightboxLabel: string;
  closeLightbox: string;
  previousPhoto: string;
  nextPhoto: string;
  /** Photo position in the viewer. `{index}` and `{count}` are filled in. */
  photoPosition: string;
};

export type ShopTestimonialsTextKey = keyof ShopTestimonialsTexts;

export const SHOP_TESTIMONIALS_TEXT_TABLES: LocaleTables<ShopTestimonialsTextKey> = {
  en: {
    heading: "Customer reviews",
    anonymous: "Anonymous",
    verifiedPurchase: "Verified purchase",
    ratingLabel: "Rated {rating} out of 5",
    averageLabel: "Average rating {average} out of 5",
    reviewsOne: "{count} review",
    reviewsFew: "{count} reviews",
    reviewsMany: "{count} reviews",
    reviewsOther: "{count} reviews",
    reviewedProduct: "Review of {product}",
    moreProducts: "+{count}",
    shopReply: "Reply from {author}",
    shopReplyDefault: "Reply from the shop",
    showMore: "Show more",
    loadingMore: "Loading…",
    loading: "Loading reviews",
    empty: "There are no reviews yet.",
    error: "Could not load the reviews.",
    loadMoreError: "Could not load more reviews.",
    retry: "Try again",
    photoAlt: "Photo from {author}, {index} of {count}",
    openPhoto: "Open photo {index} of {count}",
    lightboxLabel: "Photos from {author}",
    closeLightbox: "Close",
    previousPhoto: "Previous photo",
    nextPhoto: "Next photo",
    photoPosition: "{index} / {count}",
  },
  pl: {
    heading: "Opinie klientów",
    anonymous: "Anonim",
    verifiedPurchase: "Zweryfikowany zakup",
    ratingLabel: "{rating} z 5",
    averageLabel: "Średnia ocena {average} z 5",
    reviewsOne: "{count} opinia",
    reviewsFew: "{count} opinie",
    reviewsMany: "{count} opinii",
    reviewsOther: "{count} opinii",
    reviewedProduct: "Opinia o produkcie {product}",
    moreProducts: "+{count}",
    shopReply: "Odpowiedź: {author}",
    shopReplyDefault: "Odpowiedź sklepu",
    showMore: "Pokaż więcej",
    loadingMore: "Ładowanie…",
    loading: "Ładowanie opinii",
    empty: "Nie ma jeszcze opinii.",
    error: "Nie udało się załadować opinii.",
    loadMoreError: "Nie udało się załadować kolejnych opinii.",
    retry: "Spróbuj ponownie",
    photoAlt: "Zdjęcie od: {author}, {index} z {count}",
    openPhoto: "Powiększ zdjęcie {index} z {count}",
    lightboxLabel: "Zdjęcia od: {author}",
    closeLightbox: "Zamknij",
    previousPhoto: "Poprzednie zdjęcie",
    nextPhoto: "Następne zdjęcie",
    photoPosition: "{index} / {count}",
  },
};

/** Default texts for a locale merged with the caller overrides. */
export function resolveShopTestimonialsTexts(
  locale: string,
  overrides?: Partial<ShopTestimonialsTexts>,
): ShopTestimonialsTexts {
  return resolveTexts(SHOP_TESTIMONIALS_TEXT_TABLES, locale, overrides);
}

/** Replaces `{name}` placeholders. Unknown placeholders stay untouched. */
export function fillShopTestimonialsText(
  text: string,
  values: Record<string, string | number>,
): string {
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match,
  );
}
