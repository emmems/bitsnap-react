import type { CSSProperties } from "react";
import {
  getSlotAppearance,
  resolveAppearanceCore,
  type AppearanceElements,
  type ShadcnVariableMapping,
  type SlotAppearance,
} from "@/src/lib/appearance-core";

/**
 * `ShopTestimonials` appearance API: the same shape as `ProductListAppearance`
 * (theme, tokens, elements), so a shop can reuse one brand object.
 */

export type ShopTestimonialsTheme = "light" | "dark";

export type ShopTestimonialsAppearanceTokens = {
  /** Font family. Defaults to the host page's font; the library never loads fonts. */
  fontFamily?: string;
  /** Base font size. Defaults to 16px. */
  fontSize?: string;
  /** Minimum card width in the grid. Use "100%" for one column. */
  gridMinWidth?: string;
  /** Background of the widget. Transparent by default. */
  background?: string;
  /** Cards and the summary. */
  surface?: string;
  /** Main text. */
  foreground?: string;
  /** Dates, product names, counts. */
  mutedForeground?: string;
  /** Borders of cards, thumbnails and buttons. */
  border?: string;
  /** "Show more" and retry button background. */
  buttonBackground?: string;
  buttonForeground?: string;
  buttonHoverBackground?: string;
  /** Focus ring. */
  focusRing?: string;
  /** Error text. */
  error?: string;
  /** Filled star. */
  ratingStar?: string;
  /** Empty star. */
  ratingStarEmpty?: string;
  /** "Verified purchase" badge. */
  badgeBackground?: string;
  badgeForeground?: string;
  /** Background of the shop's reply. */
  replyBackground?: string;
  /** Photo viewer backdrop. */
  overlay?: string;
  /** Corner radius of cards, images and buttons. */
  radius?: string;
};

/**
 * Stable slot names. They are exposed as `data-bitsnap-testimonials-slot`
 * attributes so they can also be targeted from plain CSS.
 */
export const SHOP_TESTIMONIALS_SLOT_NAMES = [
  "root",
  "header",
  "heading",
  "summary",
  "average",
  "count",
  "stars",
  "grid",
  "card",
  "product",
  "productImage",
  "productName",
  "meta",
  "author",
  "date",
  "badge",
  "message",
  "photos",
  "photo",
  "reply",
  "replyAuthor",
  "replyMessage",
  "footer",
  "showMoreButton",
  "emptyState",
  "error",
  "retryButton",
  "skeleton",
  "lightbox",
  "lightboxImage",
  "lightboxButton",
] as const;

export type ShopTestimonialsSlotName = (typeof SHOP_TESTIMONIALS_SLOT_NAMES)[number];

export type ShopTestimonialsSlotAppearance = SlotAppearance;

export type ShopTestimonialsAppearanceElements = AppearanceElements<ShopTestimonialsSlotName>;

export type ShopTestimonialsAppearance = {
  /** `"light"` or `"dark"`. Omitted means `"light"`. */
  theme?: ShopTestimonialsTheme;
  /** Partial overrides applied over the theme preset. */
  tokens?: ShopTestimonialsAppearanceTokens;
  /** Per element `className`/`style` overrides. */
  elements?: ShopTestimonialsAppearanceElements;
};

export type ResolvedShopTestimonialsAppearance = {
  theme: ShopTestimonialsTheme;
  tokens: ShopTestimonialsAppearanceTokens;
  elements: ShopTestimonialsAppearanceElements;
  /** Inline custom properties applied to the root. */
  boundaryStyle: CSSProperties;
};

/** CSS custom property used for each token. */
export const SHOP_TESTIMONIALS_TOKEN_VARIABLES = {
  fontFamily: "--bitsnap-testimonials-font-family",
  fontSize: "--bitsnap-testimonials-font-size",
  gridMinWidth: "--bitsnap-testimonials-grid-min-width",
  background: "--bitsnap-testimonials-background",
  surface: "--bitsnap-testimonials-surface",
  foreground: "--bitsnap-testimonials-foreground",
  mutedForeground: "--bitsnap-testimonials-muted-foreground",
  border: "--bitsnap-testimonials-border",
  buttonBackground: "--bitsnap-testimonials-button-background",
  buttonForeground: "--bitsnap-testimonials-button-foreground",
  buttonHoverBackground: "--bitsnap-testimonials-button-hover-background",
  focusRing: "--bitsnap-testimonials-focus-ring",
  error: "--bitsnap-testimonials-error",
  ratingStar: "--bitsnap-testimonials-rating-star",
  ratingStarEmpty: "--bitsnap-testimonials-rating-star-empty",
  badgeBackground: "--bitsnap-testimonials-badge-background",
  badgeForeground: "--bitsnap-testimonials-badge-foreground",
  replyBackground: "--bitsnap-testimonials-reply-background",
  overlay: "--bitsnap-testimonials-overlay",
  radius: "--bitsnap-testimonials-radius",
} as const;

export type ShopTestimonialsTokenName = keyof typeof SHOP_TESTIMONIALS_TOKEN_VARIABLES;

/**
 * Complete palettes (colours and radius only, typography stays the host's).
 * `testimonials.css` falls back to the light values when a variable is unset.
 */
export const SHOP_TESTIMONIALS_THEME_PRESETS: Record<
  ShopTestimonialsTheme,
  ShopTestimonialsAppearanceTokens
> = {
  light: {
    surface: "#ffffff",
    foreground: "#18181b",
    mutedForeground: "#52525b",
    border: "#e4e4e7",
    buttonBackground: "#18181b",
    buttonForeground: "#fafafa",
    buttonHoverBackground: "#000000",
    focusRing: "#71717a",
    error: "#b91c1c",
    ratingStar: "#d97706",
    ratingStarEmpty: "#d4d4d8",
    badgeBackground: "#dcfce7",
    badgeForeground: "#166534",
    replyBackground: "#f4f4f5",
    overlay: "rgba(9, 9, 11, 0.88)",
    radius: "8px",
  },
  dark: {
    surface: "#27272a",
    foreground: "#fafafa",
    mutedForeground: "#a1a1aa",
    border: "#3f3f46",
    buttonBackground: "#fafafa",
    buttonForeground: "#18181b",
    buttonHoverBackground: "#e4e4e7",
    focusRing: "#a1a1aa",
    error: "#f87171",
    ratingStar: "#fbbf24",
    ratingStarEmpty: "#52525b",
    badgeBackground: "#14532d",
    badgeForeground: "#dcfce7",
    replyBackground: "#18181b",
    overlay: "rgba(0, 0, 0, 0.9)",
    radius: "8px",
  },
};

/** The widget renders its own elements: no shadcn variable is written. */
const SHOP_TESTIMONIALS_SHADCN_VARIABLES: ShadcnVariableMapping<ShopTestimonialsTokenName> = [];

export function resolveShopTestimonialsAppearance(
  appearance?: ShopTestimonialsAppearance,
): ResolvedShopTestimonialsAppearance {
  const resolved = resolveAppearanceCore<
    ShopTestimonialsTokenName,
    ShopTestimonialsTheme,
    ShopTestimonialsSlotName
  >(appearance, {
    defaultTheme: "light",
    presets: SHOP_TESTIMONIALS_THEME_PRESETS,
    variables: SHOP_TESTIMONIALS_TOKEN_VARIABLES,
    shadcnVariables: SHOP_TESTIMONIALS_SHADCN_VARIABLES,
  });
  return {
    theme: resolved.theme,
    tokens: resolved.tokens,
    elements: resolved.elements,
    boundaryStyle: resolved.boundaryStyle,
  };
}

/** Caller overrides for a single slot, if any were provided. */
export function getShopTestimonialsSlotAppearance(
  resolved: ResolvedShopTestimonialsAppearance,
  slot: ShopTestimonialsSlotName,
): ShopTestimonialsSlotAppearance | undefined {
  return getSlotAppearance(resolved.elements, slot);
}
