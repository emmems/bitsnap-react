import type { BitsnapModels } from "@/src/models";
import type { PublicListProduct } from "./fetch";

export type PublicListBadge = BitsnapModels.PublicListBadge;
export type ProductBadgeTone = BitsnapModels.ProductBadgeTone;
export type ProductBadgeKey = BitsnapModels.ProductBadgeKey;

const TONES: readonly string[] = ["neutral", "info", "new", "sale", "warning"];

/**
 * Badges of a card as the list draws them. Keeps only entries with a key and
 * a label, maps an unknown tone to `neutral` and an absent kind to `auto`.
 * `undefined` for a missing, malformed or empty list. Runs on fetched pages
 * and again on `initialData`, which the caller passes unparsed.
 */
export function sanitizeBadges(value: unknown): PublicListBadge[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const badges: PublicListBadge[] = [];
  for (const entry of value) {
    if (typeof entry !== "object" || entry == null) {
      continue;
    }
    const { key, label, tone, kind } = entry as Record<string, unknown>;
    if (typeof key !== "string" || key === "" || typeof label !== "string") {
      continue;
    }
    const text = label.trim();
    if (text === "") {
      continue;
    }
    badges.push({
      key,
      label: text,
      tone: TONES.includes(tone as string) ? (tone as ProductBadgeTone) : "neutral",
      kind: typeof kind === "string" && kind !== "" ? kind : "auto",
    });
  }
  return badges.length > 0 ? badges : undefined;
}

/**
 * Whole percent of a discount against the 30-day lowest price, floored on
 * minor units as the server computes the `sale` label.
 */
export function discountPercent(price: number, compareAtPrice: number): number {
  return Math.floor(((compareAtPrice - price) * 100) / compareAtPrice);
}

/**
 * The badges a card draws. `sale` is dropped when the card does not show the
 * struck 30-day lowest price (`compareShown`): a discount figure without its
 * reference is misleading under Omnibus, whatever the payload says.
 */
export function cardBadges(
  product: Pick<PublicListProduct, "badges">,
  compareShown: boolean,
): PublicListBadge[] {
  const badges = sanitizeBadges(product.badges) ?? [];
  return compareShown ? badges : badges.filter((badge) => badge.key !== "sale");
}
