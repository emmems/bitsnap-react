import { pickLocaleLanguage } from "@/src/lib/texts";
import { DEFAULT_LOCALE } from "../checkout/locale";
import { fillShopTestimonialsText, type ShopTestimonialsTexts } from "./texts";

/*
 * `Intl` objects are costly; a list formats one date per card, so they are
 * kept per locale. Locales on a page are few.
 */
const averageFormats = new Map<string, Intl.NumberFormat>();
const countFormats = new Map<string, Intl.NumberFormat>();
const dateFormats = new Map<string, Intl.DateTimeFormat>();
const pluralRules = new Map<string, Intl.PluralRules>();

function cached<T>(cache: Map<string, T>, locale: string, make: (locale: string) => T): T {
  let value = cache.get(locale);
  if (value == null) {
    try {
      value = make(locale);
    } catch {
      // RangeError: invalid locale tag.
      value = make(DEFAULT_LOCALE);
    }
    cache.set(locale, value);
  }
  return value;
}

/** Average with one decimal in the locale's notation ("4,8", "4.8"). */
export function formatAverageRating(average: number, locale: string): string {
  return cached(averageFormats, locale, (l) =>
    new Intl.NumberFormat(l, { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
  ).format(average);
}

/**
 * Date of a review ("12 grudnia 2026", "December 12, 2026"). Formatted in UTC,
 * so the server HTML and the browser render the same text. Empty for an
 * unreadable date.
 */
export function formatReviewDate(iso: string, locale: string): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) {
    return "";
  }
  return cached(dateFormats, locale, (l) =>
    new Intl.DateTimeFormat(l, { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }),
  ).format(time);
}

/** The plural templates `formatReviewCount` picks from (`{count}` is filled in). */
export type ReviewCountTexts = Pick<
  ShopTestimonialsTexts,
  "reviewsOne" | "reviewsFew" | "reviewsMany" | "reviewsOther"
>;

/** "1 opinia", "3 opinie", "12 opinii"; "1 review", "2 reviews". */
export function formatReviewCount(
  count: number,
  locale: string,
  texts: ReviewCountTexts,
): string {
  const language = pickLocaleLanguage(locale);
  let rules = pluralRules.get(language);
  if (rules == null) {
    rules = new Intl.PluralRules(language);
    pluralRules.set(language, rules);
  }
  const template = (() => {
    switch (rules.select(count)) {
      case "one":
        return texts.reviewsOne;
      case "few":
        return texts.reviewsFew;
      case "many":
        return texts.reviewsMany;
      default:
        return texts.reviewsOther;
    }
  })();
  const formatted = cached(countFormats, locale, (l) =>
    new Intl.NumberFormat(l, { maximumFractionDigits: 0 }),
  ).format(count);
  return fillShopTestimonialsText(template, { count: formatted });
}
