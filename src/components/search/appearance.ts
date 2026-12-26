import {
  resolveAppearanceCore,
  type SlotAppearance,
} from "../../lib/appearance-core";

/** `auto` follows the visitor's system setting. */
export type SearchTheme = "light" | "dark" | "auto";

/** CSS variable of each token. The page may set the variable instead of the token. */
export const SEARCH_TOKEN_VARIABLES = {
  /** Default: the font of the page. */
  fontFamily: "--bitsnap-search-font-family",
  /** Base size of the results, default 15px. The box is never below 16px, or iOS zooms in. */
  fontSize: "--bitsnap-search-font-size",
  background: "--bitsnap-search-background",
  /** Answer cards and picture placeholders. */
  surface: "--bitsnap-search-surface",
  foreground: "--bitsnap-search-foreground",
  mutedForeground: "--bitsnap-search-muted-foreground",
  /** Hairlines and the edge of the dropdown. */
  border: "--bitsnap-search-border",
  /** Outline of the box. */
  controlBorder: "--bitsnap-search-control-border",
  /** Row under the pointer. */
  hoverSurface: "--bitsnap-search-hover-surface",
  /** Row chosen with the keyboard. */
  activeSurface: "--bitsnap-search-active-surface",
  /** Links, the focus ring and the edge of the chosen row. */
  accent: "--bitsnap-search-accent",
  /** Price in a promotion. */
  sale: "--bitsnap-search-sale",
  overlay: "--bitsnap-search-overlay",
  /** Dropdown, overlay and cards. */
  radius: "--bitsnap-search-radius",
  /** The box and the button. */
  controlRadius: "--bitsnap-search-control-radius",
  controlHeight: "--bitsnap-search-control-height",
  shadow: "--bitsnap-search-shadow",
  /** Narrowest dropdown when the box itself is narrower. Default 440px. */
  panelWidth: "--bitsnap-search-panel-width",
} as const;

export type SearchTokenName = keyof typeof SEARCH_TOKEN_VARIABLES;
export type SearchAppearanceTokens = Record<SearchTokenName, string>;

/** Rendered as `data-bitsnap-search-slot`, so plain CSS can target them too. */
export const SEARCH_SLOT_NAMES = [
  "root",
  "trigger",
  "field",
  "input",
  "clearButton",
  "closeButton",
  "panel",
  "dialog",
  "results",
  "hint",
  "notice",
  "retryButton",
  "empty",
  "skeleton",
  "card",
  "cardTitle",
  "cardLink",
  "group",
  "groupTitle",
  "item",
  "itemImage",
  "itemTitle",
  "itemSnippet",
  "itemPrice",
  "itemMeta",
  "allResults",
] as const;

export type SearchSlotName = (typeof SEARCH_SLOT_NAMES)[number];
/** Inline styles of a slot. */
export type SearchSlotAppearance = Pick<SlotAppearance, "style">;
/**
 * Only `root` takes a `className`: the styles of the search are stronger than a
 * single class, so on another slot it would do nothing. In CSS, start from the
 * class of the root, which always wins:
 * `.my-search[data-bitsnap-search] [data-bitsnap-search-slot="itemTitle"] {}`.
 */
export type SearchAppearanceElements = { root?: SlotAppearance } & Partial<
  Record<Exclude<SearchSlotName, "root">, SearchSlotAppearance>
>;

export type SearchAppearance = {
  /** Default `light`, like `ProductList`. */
  theme?: SearchTheme;
  /** Any CSS value, also `var(--your-token)`. */
  tokens?: Partial<SearchAppearanceTokens>;
  elements?: SearchAppearanceElements;
};

/** The palettes live in the stylesheet (`auto` needs a media query); only the shop's own tokens go inline. */
export function resolveSearchAppearance(appearance?: SearchAppearance) {
  return resolveAppearanceCore<SearchTokenName, SearchTheme, SearchSlotName>(appearance, {
    defaultTheme: "light",
    presets: { light: {}, dark: {}, auto: {} },
    variables: SEARCH_TOKEN_VARIABLES,
    shadcnVariables: [],
  });
}
