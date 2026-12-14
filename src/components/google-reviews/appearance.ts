import type { CSSProperties } from "react";
import {
  getSlotAppearance,
  resolveAppearanceCore,
  type AppearanceElements,
  type ShadcnVariableMapping,
  type SlotAppearance,
} from "@/src/lib/appearance-core";

/**
 * `GoogleReviews` appearance API: the same shape as `ShopTestimonialsAppearance`
 * (theme, tokens, elements), so a shop can reuse one brand object.
 */

export type GoogleReviewsTheme = "light" | "dark";

export type GoogleReviewsAppearanceTokens = {
  /** Font family. Defaults to the host page's font; the library never loads fonts. */
  fontFamily?: string;
  /** Base font size. Defaults to 16px. */
  fontSize?: string;
  /** Minimum card width in the grid. Use "100%" for one column. */
  gridMinWidth?: string;
  /** Background of the widget. Transparent by default. */
  background?: string;
  /** Cards. */
  surface?: string;
  /** Main text. */
  foreground?: string;
  /** Dates, counts. */
  mutedForeground?: string;
  /** Card borders. */
  border?: string;
  /** "Zobacz w Google" link. */
  link?: string;
  /** Focus ring. */
  focusRing?: string;
  /** Filled star. */
  ratingStar?: string;
  /** Empty star. */
  ratingStarEmpty?: string;
  /** Initial avatar of a review without a photo. */
  avatarBackground?: string;
  avatarForeground?: string;
  /** Background of the owner's reply. */
  replyBackground?: string;
  /** Corner radius of cards and the reply. */
  radius?: string;
};

/**
 * Stable slot names. They are exposed as `data-bitsnap-google-reviews-slot`
 * attributes so they can also be targeted from plain CSS.
 */
export const GOOGLE_REVIEWS_SLOT_NAMES = [
  "root",
  "header",
  "heading",
  "summary",
  "average",
  "stars",
  "count",
  "mapsLink",
  "list",
  "card",
  "avatar",
  "author",
  "date",
  "comment",
  "commentToggle",
  "reply",
  "replyLabel",
  "replyComment",
] as const;

export type GoogleReviewsSlotName = (typeof GOOGLE_REVIEWS_SLOT_NAMES)[number];

export type GoogleReviewsSlotAppearance = SlotAppearance;

export type GoogleReviewsAppearanceElements = AppearanceElements<GoogleReviewsSlotName>;

export type GoogleReviewsAppearance = {
  /** `"light"` or `"dark"`. Omitted means `"light"`. */
  theme?: GoogleReviewsTheme;
  /** Partial overrides applied over the theme preset. */
  tokens?: GoogleReviewsAppearanceTokens;
  /** Per element `className`/`style` overrides. */
  elements?: GoogleReviewsAppearanceElements;
};

export type ResolvedGoogleReviewsAppearance = {
  theme: GoogleReviewsTheme;
  tokens: GoogleReviewsAppearanceTokens;
  elements: GoogleReviewsAppearanceElements;
  /** Inline custom properties applied to the root. */
  boundaryStyle: CSSProperties;
};

/** CSS custom property used for each token. */
export const GOOGLE_REVIEWS_TOKEN_VARIABLES = {
  fontFamily: "--bitsnap-google-reviews-font-family",
  fontSize: "--bitsnap-google-reviews-font-size",
  gridMinWidth: "--bitsnap-google-reviews-grid-min-width",
  background: "--bitsnap-google-reviews-background",
  surface: "--bitsnap-google-reviews-surface",
  foreground: "--bitsnap-google-reviews-foreground",
  mutedForeground: "--bitsnap-google-reviews-muted-foreground",
  border: "--bitsnap-google-reviews-border",
  link: "--bitsnap-google-reviews-link",
  focusRing: "--bitsnap-google-reviews-focus-ring",
  ratingStar: "--bitsnap-google-reviews-rating-star",
  ratingStarEmpty: "--bitsnap-google-reviews-rating-star-empty",
  avatarBackground: "--bitsnap-google-reviews-avatar-background",
  avatarForeground: "--bitsnap-google-reviews-avatar-foreground",
  replyBackground: "--bitsnap-google-reviews-reply-background",
  radius: "--bitsnap-google-reviews-radius",
} as const;

export type GoogleReviewsTokenName = keyof typeof GOOGLE_REVIEWS_TOKEN_VARIABLES;

/**
 * Complete palettes (colours and radius only, typography stays the host's),
 * the same zinc scale as `ShopTestimonials`. `google-reviews.css` falls back to
 * the light values when a variable is unset.
 */
export const GOOGLE_REVIEWS_THEME_PRESETS: Record<GoogleReviewsTheme, GoogleReviewsAppearanceTokens> = {
  light: {
    surface: "#ffffff",
    foreground: "#18181b",
    mutedForeground: "#52525b",
    border: "#e4e4e7",
    link: "#18181b",
    focusRing: "#71717a",
    ratingStar: "#d97706",
    ratingStarEmpty: "#d4d4d8",
    avatarBackground: "#f4f4f5",
    avatarForeground: "#3f3f46",
    replyBackground: "#f4f4f5",
    radius: "8px",
  },
  dark: {
    surface: "#27272a",
    foreground: "#fafafa",
    mutedForeground: "#a1a1aa",
    border: "#3f3f46",
    link: "#fafafa",
    focusRing: "#a1a1aa",
    ratingStar: "#fbbf24",
    ratingStarEmpty: "#52525b",
    avatarBackground: "#3f3f46",
    avatarForeground: "#e4e4e7",
    replyBackground: "#18181b",
    radius: "8px",
  },
};

/** The widget renders its own elements: no shadcn variable is written. */
const GOOGLE_REVIEWS_SHADCN_VARIABLES: ShadcnVariableMapping<GoogleReviewsTokenName> = [];

export function resolveGoogleReviewsAppearance(
  appearance?: GoogleReviewsAppearance,
): ResolvedGoogleReviewsAppearance {
  const resolved = resolveAppearanceCore<GoogleReviewsTokenName, GoogleReviewsTheme, GoogleReviewsSlotName>(
    appearance,
    {
      defaultTheme: "light",
      presets: GOOGLE_REVIEWS_THEME_PRESETS,
      variables: GOOGLE_REVIEWS_TOKEN_VARIABLES,
      shadcnVariables: GOOGLE_REVIEWS_SHADCN_VARIABLES,
    },
  );
  return {
    theme: resolved.theme,
    tokens: resolved.tokens,
    elements: resolved.elements,
    boundaryStyle: resolved.boundaryStyle,
  };
}

/** Caller overrides for a single slot, if any were provided. */
export function getGoogleReviewsSlotAppearance(
  resolved: ResolvedGoogleReviewsAppearance,
  slot: GoogleReviewsSlotName,
): GoogleReviewsSlotAppearance | undefined {
  return getSlotAppearance(resolved.elements, slot);
}
