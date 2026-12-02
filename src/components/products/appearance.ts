import type { CSSProperties } from "react";
import {
  getSlotAppearance,
  resolveAppearanceCore,
  type AppearanceElements,
  type ShadcnVariableMapping,
  type SlotAppearance,
} from "@/src/lib/appearance-core";

/**
 * Product list appearance API.
 *
 * It mirrors `CheckoutAppearance` and `ReturnsAppearance` (theme, tokens,
 * elements) so a shop can reuse one brand object for all of them. The resolver
 * is pure: it turns the caller input into a theme name, the tokens in effect,
 * the slot overrides and the inline style for the theme boundary.
 */

export type ProductListTheme = "light" | "dark";

export type ProductListAppearanceTokens = {
  /** Font family of the list. The library never loads fonts. */
  fontFamily?: string;
  /** Minimum grid track width. Use "100%" for one column. */
  gridMinWidth?: string;
  /** Base font size. */
  fontSize?: string;
  /** List background. */
  background?: string;
  /** Raised surfaces: cards, image placeholders, skeletons. */
  surface?: string;
  /** Main text color. */
  foreground?: string;
  /** Secondary text: descriptions, the struck-through price. */
  mutedForeground?: string;
  /** Borders of cards and buttons. */
  border?: string;
  /** "Add to cart" button background. */
  buttonBackground?: string;
  /** "Add to cart" button text. */
  buttonForeground?: string;
  /** "Add to cart" button background on hover. */
  buttonHoverBackground?: string;
  /** Hover surface of cards and secondary buttons. */
  hoverSurface?: string;
  /** Focus ring color. */
  focusRing?: string;
  /** Error and unavailable state color. */
  error?: string;
  /** Badge background (subscription, unavailable). */
  badgeBackground?: string;
  /** Badge text. */
  badgeForeground?: string;
  /**
   * Product badges (`badges`, since 1.39.0), background and text per tone.
   * `neutral` falls back to `badgeBackground` / `badgeForeground`. The other
   * tones have light and dark defaults in the stylesheet (like `ratingStar`),
   * so the list root keeps its variables. Light: info `#e0f2fe` / `#075985`,
   * new `#dcfce7` / `#166534`, sale `#b91c1c` / `#ffffff`, warning `#fef3c7` /
   * `#92400e`. Dark: info `#0c4a6e` / `#e0f2fe`, new `#14532d` / `#dcfce7`,
   * sale `#f87171` / `#18181b`, warning `#78350f` / `#fef3c7`.
   */
  badgeNeutralBackground?: string;
  badgeNeutralForeground?: string;
  /** "Wkrótce" (coming soon). */
  badgeInfoBackground?: string;
  badgeInfoForeground?: string;
  /** "Nowość" (new). */
  badgeNewBackground?: string;
  badgeNewForeground?: string;
  /** "-25%" (discount against the 30-day lowest price). */
  badgeSaleBackground?: string;
  badgeSaleForeground?: string;
  /** "Ostatnie sztuki" (last pieces). */
  badgeWarningBackground?: string;
  badgeWarningForeground?: string;
  /** Corner radius of cards, images and buttons. */
  radius?: string;
  /**
   * Star of the card rating (`showRating`). Not in the presets, so the list
   * root keeps its variables; the stylesheet uses amber per theme.
   */
  ratingStar?: string;
  /**
   * Width and height of the icon in a category chip (`imageUrl`). Capped at
   * 1.75rem so chips keep one height. Defaults to 1.25rem. Since 1.38.0.
   */
  categoryIconSize?: string;
};

/**
 * Stable slot names. They are exposed as `data-bitsnap-products-slot`
 * attributes so they can also be targeted from plain CSS.
 */
export const PRODUCT_LIST_SLOT_NAMES = [
  "root",
  "toolbar",
  "categories",
  "categoryChip",
  "categoryIcon",
  "categoryIntro",
  "sort",
  "sortLabel",
  "sortSelect",
  "grid",
  "card",
  "cardLink",
  "image",
  "imagePlaceholder",
  "body",
  "name",
  "description",
  "price",
  "comparePrice",
  "lowestPriceCaption",
  "rating",
  "ratingStar",
  "ratingCount",
  "badge",
  "badges",
  "badgeItem",
  "model3dBadge",
  "actions",
  "addToCartButton",
  "selectButton",
  "message",
  "pagination",
  "paginationButton",
  "pageIndicator",
  "emptyState",
  "error",
  "retryButton",
  "skeleton",
] as const;

export type ProductListSlotName = (typeof PRODUCT_LIST_SLOT_NAMES)[number];

export type ProductListSlotAppearance = SlotAppearance;

export type ProductListAppearanceElements =
  AppearanceElements<ProductListSlotName>;

export type ProductListAppearance = {
  /** `"light"` or `"dark"`. Omitted means `"light"`. */
  theme?: ProductListTheme;
  /** Partial overrides applied over the theme preset. */
  tokens?: ProductListAppearanceTokens;
  /** Per element `className`/`style` overrides. */
  elements?: ProductListAppearanceElements;
};

export type ResolvedProductListAppearance = {
  theme: ProductListTheme;
  /** Tokens that are in effect (the theme preset plus caller overrides). */
  tokens: ProductListAppearanceTokens;
  elements: ProductListAppearanceElements;
  /** Theme marker class for the theme boundary. */
  boundaryClassName: string;
  /** Inline custom properties applied to the list root. */
  boundaryStyle: CSSProperties;
};

/** CSS custom property used for each token. */
export const PRODUCT_LIST_TOKEN_VARIABLES = {
  fontFamily: "--bitsnap-products-font-family",
  gridMinWidth: "--bitsnap-products-grid-min-width",
  fontSize: "--bitsnap-products-font-size",
  background: "--bitsnap-products-background",
  surface: "--bitsnap-products-surface",
  foreground: "--bitsnap-products-foreground",
  mutedForeground: "--bitsnap-products-muted-foreground",
  border: "--bitsnap-products-border",
  buttonBackground: "--bitsnap-products-button-background",
  buttonForeground: "--bitsnap-products-button-foreground",
  buttonHoverBackground: "--bitsnap-products-button-hover-background",
  hoverSurface: "--bitsnap-products-hover-surface",
  focusRing: "--bitsnap-products-focus-ring",
  error: "--bitsnap-products-error",
  badgeBackground: "--bitsnap-products-badge-background",
  badgeForeground: "--bitsnap-products-badge-foreground",
  badgeNeutralBackground: "--bitsnap-products-badge-neutral-background",
  badgeNeutralForeground: "--bitsnap-products-badge-neutral-foreground",
  badgeInfoBackground: "--bitsnap-products-badge-info-background",
  badgeInfoForeground: "--bitsnap-products-badge-info-foreground",
  badgeNewBackground: "--bitsnap-products-badge-new-background",
  badgeNewForeground: "--bitsnap-products-badge-new-foreground",
  badgeSaleBackground: "--bitsnap-products-badge-sale-background",
  badgeSaleForeground: "--bitsnap-products-badge-sale-foreground",
  badgeWarningBackground: "--bitsnap-products-badge-warning-background",
  badgeWarningForeground: "--bitsnap-products-badge-warning-foreground",
  radius: "--bitsnap-products-radius",
  ratingStar: "--bitsnap-products-rating-star",
  categoryIconSize: "--bitsnap-products-category-icon-size",
} as const;

export type ProductListTokenName = keyof typeof PRODUCT_LIST_TOKEN_VARIABLES;

/**
 * Complete palettes. They carry colors and radius only, so typography is never
 * reset implicitly. `products.css` falls back to the light values, which keeps
 * the list usable even when the boundary style is missing.
 */
export const PRODUCT_LIST_THEME_PRESETS: Record<
  ProductListTheme,
  ProductListAppearanceTokens
> = {
  light: {
    background: "#ffffff",
    surface: "#f9fafb",
    foreground: "#18181b",
    mutedForeground: "#71717a",
    border: "#e4e4e7",
    buttonBackground: "#18181b",
    buttonForeground: "#fafafa",
    buttonHoverBackground: "#000000",
    hoverSurface: "#f4f4f5",
    focusRing: "#71717a",
    error: "#dc2626",
    badgeBackground: "#f4f4f5",
    badgeForeground: "#3f3f46",
    radius: "8px",
    gridMinWidth: "9rem",
  },
  dark: {
    background: "#18181b",
    surface: "#27272a",
    foreground: "#fafafa",
    mutedForeground: "#a1a1aa",
    border: "#3f3f46",
    buttonBackground: "#fafafa",
    buttonForeground: "#18181b",
    buttonHoverBackground: "#e4e4e7",
    hoverSurface: "#3f3f46",
    focusRing: "#a1a1aa",
    error: "#f87171",
    badgeBackground: "#3f3f46",
    badgeForeground: "#e4e4e7",
    radius: "8px",
    gridMinWidth: "9rem",
  },
};

/**
 * Light and dark defaults of the badge tone tokens (since 1.39.0). They are
 * not in `PRODUCT_LIST_THEME_PRESETS`: `products.css` has the same values as
 * the fallbacks of its variables per theme, so the root style of 1.38.0 stays.
 * Every pair reaches WCAG AA (4.5:1) at `text-xs`. `neutral` is
 * `badgeBackground` / `badgeForeground` of the theme preset.
 *
 * Internal, like `PRODUCT_LIST_THEME_PRESETS`: not exported from the package
 * entry. It is the source the contrast test checks; the README lists the
 * values for sellers.
 */
export const PRODUCT_LIST_BADGE_TONE_PRESETS: Record<
  ProductListTheme,
  Required<
    Pick<
      ProductListAppearanceTokens,
      | "badgeInfoBackground"
      | "badgeInfoForeground"
      | "badgeNewBackground"
      | "badgeNewForeground"
      | "badgeSaleBackground"
      | "badgeSaleForeground"
      | "badgeWarningBackground"
      | "badgeWarningForeground"
    >
  >
> = {
  light: {
    badgeInfoBackground: "#e0f2fe",
    badgeInfoForeground: "#075985",
    badgeNewBackground: "#dcfce7",
    badgeNewForeground: "#166534",
    badgeSaleBackground: "#b91c1c",
    badgeSaleForeground: "#ffffff",
    badgeWarningBackground: "#fef3c7",
    badgeWarningForeground: "#92400e",
  },
  dark: {
    badgeInfoBackground: "#0c4a6e",
    badgeInfoForeground: "#e0f2fe",
    badgeNewBackground: "#14532d",
    badgeNewForeground: "#dcfce7",
    badgeSaleBackground: "#f87171",
    badgeSaleForeground: "#18181b",
    badgeWarningBackground: "#78350f",
    badgeWarningForeground: "#fef3c7",
  },
};

/** The list renders its own elements, so no shared primitive needs remapping. */
const PRODUCT_LIST_SHADCN_VARIABLES: ShadcnVariableMapping<ProductListTokenName> =
  [];

export function resolveProductListAppearance(
  appearance?: ProductListAppearance,
): ResolvedProductListAppearance {
  const resolved = resolveAppearanceCore<
    ProductListTokenName,
    ProductListTheme,
    ProductListSlotName
  >(appearance, {
    defaultTheme: "light",
    presets: PRODUCT_LIST_THEME_PRESETS,
    variables: PRODUCT_LIST_TOKEN_VARIABLES,
    shadcnVariables: PRODUCT_LIST_SHADCN_VARIABLES,
  });

  return {
    theme: resolved.theme,
    tokens: resolved.tokens,
    elements: resolved.elements,
    boundaryClassName: resolved.theme,
    boundaryStyle: resolved.boundaryStyle,
  };
}

/** Caller overrides for a single slot, if any were provided. */
export function getProductListSlotAppearance(
  resolved: ResolvedProductListAppearance,
  slot: ProductListSlotName,
): ProductListSlotAppearance | undefined {
  return getSlotAppearance(resolved.elements, slot);
}
