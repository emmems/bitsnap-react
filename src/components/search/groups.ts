import { safeSearchHref } from "./client";

/** One result of the shop's own group. */
export type SearchGroupItem = {
  title: string;
  /** `http`, `https` or relative. Anything else is shown without a link. */
  href: string;
  snippet?: string;
  imageUrl?: string;
};

export type SearchGroupSource = (
  query: string,
  signal: AbortSignal,
) => readonly SearchGroupItem[] | Promise<readonly SearchGroupItem[]>;

/** The shop's own group of results ("Blog", "Projektanci"), independent of the Bitsnap API. */
export type SearchGroup = {
  /** Unique among the groups. */
  id: string;
  title: string;
  /**
   * A list, filtered here by the query (every word, in the title or snippet,
   * whatever the case and accents), or a function that finds the items itself.
   * The function runs once per query, and again when the search is repeated
   * after a 429 or an error. Data that you load yourself belongs in a
   * list: a list that changes is filtered again for the query in the box.
   * A function that throws or rejects hides only its group.
   */
  items: readonly SearchGroupItem[] | SearchGroupSource;
  /** Items shown at most. Default 6. */
  limit?: number;
};

export type SearchGroupResult = { id: string; title: string; items: SearchGroupItem[] };

/** Lower case without accents, so "zolty" finds "Żółty". */
function fold(text: string): string {
  // "ł" has no decomposition, the other Polish letters do.
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/ł/g, "l");
}

export function filterGroupItems(items: readonly SearchGroupItem[], query: string): SearchGroupItem[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    const text = fold(`${item?.title} ${item?.snippet ?? ""}`);
    return words.every((word) => text.includes(word));
  });
}

/** Items that can be shown, whatever the shop's function returned. */
export function usableGroupItems(items: unknown, limit = 6): SearchGroupItem[] {
  return (Array.isArray(items) ? (items as SearchGroupItem[]) : [])
    .filter((item) => typeof item?.title === "string" && item.title.trim())
    .slice(0, limit)
    .map(({ title, href, snippet, imageUrl }) => ({
      title,
      href: safeSearchHref(href) ?? "",
      ...(snippet ? { snippet: String(snippet) } : {}),
      // Relative pictures are fine here: the shop's own page wrote them.
      ...(safeSearchHref(imageUrl) ? { imageUrl } : {}),
    }));
}
