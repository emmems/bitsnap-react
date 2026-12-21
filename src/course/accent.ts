import type { CSSProperties } from "react";
import { readableForeground } from "../components/returns/color";
import {
  ACCENT_MIN_CONTRAST,
  PANEL_TOKENS,
  contrastRatio,
  type PanelMode,
} from "../panel/theme/tokens";

/**
 * Brand-safe line colour of one mode (the panel's contrast guard): the brand
 * when it reaches 3:1 against the surface, otherwise the text colour. Used by
 * thin accents (selected borders, the check's progress bar) that would
 * disappear in a brand too close to the surface. `undefined` when the colour
 * does not parse (the plain accent applies then).
 */
function lineColor(color: string, mode: PanelMode): string | undefined {
  const ratio = contrastRatio(color, PANEL_TOKENS[mode].surface);
  if (ratio == null) return undefined;
  return ratio >= ACCENT_MIN_CONTRAST ? color : PANEL_TOKENS[mode].fg;
}

/**
 * CSS variables of the accent (brand) color of the course view. Without a
 * brand color nothing is set and the library's `--primary` applies.
 */
export function accentVars(colors?: {
  brand?: string;
  brandDark?: string;
}): CSSProperties {
  const vars: Record<string, string> = {};
  const brand = colors?.brand?.trim();
  const brandDark = colors?.brandDark?.trim() || brand;
  if (brand) {
    vars["--course-accent"] = brand;
    const foreground = readableForeground(brand);
    if (foreground) vars["--course-accent-fg"] = foreground;
    const line = lineColor(brand, "light");
    if (line) vars["--course-accent-line"] = line;
  }
  if (brandDark) {
    vars["--course-accent-dark"] = brandDark;
    const foreground = readableForeground(brandDark);
    if (foreground) vars["--course-accent-dark-fg"] = foreground;
    const line = lineColor(brandDark, "dark");
    if (line) vars["--course-accent-dark-line"] = line;
  }
  return vars as CSSProperties;
}
