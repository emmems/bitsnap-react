import { resolveTexts, type LocaleTables } from "@/src/lib/texts";
import { formatReviewCount } from "../testimonials/format";
import { fillShopTestimonialsText } from "../testimonials/texts";

/**
 * Every string `GoogleReviews` renders. Pass a partial object through the
 * `texts` prop to override any of them, whatever the locale. Placeholders are
 * filled by the component: `{average}`, `{count}`, `{rating}`.
 */
export type GoogleReviewsTexts = {
  /** Heading of the block; it is also the attribution Google requires. */
  heading: string;
  /** Link to the place on Google Maps. */
  mapsLink: string;
  /** Screen-reader hint after the link text. */
  opensInNewTab: string;
  /** Shown instead of the name of an anonymous review. */
  anonymous: string;
  /** Accessible text of a review's stars. `{rating}` is the rating. */
  ratingLabel: string;
  /** Accessible text of the average. `{average}` is formatted with one decimal. */
  averageLabel: string;
  /**
   * Number of Google reviews by plural form (`Intl.PluralRules`); `{count}` is
   * filled in. English uses `reviewsOne` and `reviewsOther`; Polish also
   * `reviewsFew` ("2 opinie w Google") and `reviewsMany` ("5 opinii w Google").
   */
  reviewsOne: string;
  reviewsFew: string;
  reviewsMany: string;
  reviewsOther: string;
  /** Heading of the owner's reply. */
  ownerReply: string;
  /** Button under a long comment that is cut after a few lines. */
  showMore: string;
  /** The same button once the comment is expanded. */
  showLess: string;
};

export type GoogleReviewsTextKey = keyof GoogleReviewsTexts;

export const GOOGLE_REVIEWS_TEXT_TABLES: LocaleTables<GoogleReviewsTextKey> = {
  en: {
    heading: "Google reviews",
    mapsLink: "View on Google",
    opensInNewTab: "(opens in a new tab)",
    anonymous: "Anonymous",
    ratingLabel: "Rated {rating} out of 5",
    averageLabel: "Average rating {average} out of 5",
    reviewsOne: "{count} review on Google",
    reviewsFew: "{count} reviews on Google",
    reviewsMany: "{count} reviews on Google",
    reviewsOther: "{count} reviews on Google",
    ownerReply: "Response from the owner",
    showMore: "Show more",
    showLess: "Show less",
  },
  pl: {
    heading: "Opinie z Google",
    mapsLink: "Zobacz w Google",
    opensInNewTab: "(otwiera się w nowej karcie)",
    anonymous: "Anonim",
    ratingLabel: "Ocena {rating} z 5",
    averageLabel: "Średnia ocena {average} z 5",
    reviewsOne: "{count} opinia w Google",
    reviewsFew: "{count} opinie w Google",
    reviewsMany: "{count} opinii w Google",
    reviewsOther: "{count} opinii w Google",
    ownerReply: "Odpowiedź właściciela",
    showMore: "Pokaż więcej",
    showLess: "Pokaż mniej",
  },
};

/** Default texts for a locale merged with the caller overrides. */
export function resolveGoogleReviewsTexts(
  locale: string,
  overrides?: Partial<GoogleReviewsTexts>,
): GoogleReviewsTexts {
  return resolveTexts(GOOGLE_REVIEWS_TEXT_TABLES, locale, overrides);
}

/** Replaces `{name}` placeholders. Unknown placeholders stay untouched. */
export const fillGoogleReviewsText = fillShopTestimonialsText;

/** "1 opinia w Google", "3 opinie w Google", "123 opinie w Google", "12 opinii w Google". */
export function formatGoogleReviewCount(
  count: number,
  locale: string,
  texts: GoogleReviewsTexts,
): string {
  return formatReviewCount(count, locale, texts);
}
