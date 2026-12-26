import { clientHeaders, withClientParam } from "../../lib/client-header";

/**
 * The shop search API of Bitsnap: request, tolerant parser, link rule and click
 * count. No React and no state, so the hook, the component, the script embed
 * and a shop's own code share it.
 *
 * The contract may grow. Unknown keys, kinds and card types are ignored, and
 * one malformed item is dropped instead of the whole answer.
 */

const DEFAULT_HOST = "https://bitsnap.pl";

export const SHOP_SEARCH_KINDS = [
  "product",
  "category",
  "site_page",
  "site_section",
  "faq",
  "legal",
  "returns",
  "zip_page",
  "own_result",
] as const;
export type ShopSearchKind = (typeof SHOP_SEARCH_KINDS)[number];

export const SHOP_SEARCH_SORT_KEYS = ["relevance", "bestselling", "price_asc", "price_desc"] as const;
export type ShopSearchSort = (typeof SHOP_SEARCH_SORT_KEYS)[number];

const PAGE_KINDS = ["site_page", "site_section", "faq", "legal", "returns", "zip_page"] as const;

export type ShopSearchPrice = {
  /** What the buyer pays now, in minor units (grosze, cents). */
  amountMinor: number;
  currency: string;
  /** Several prices, this is the lowest: show "from". */
  from: boolean;
  /** Lowest price of the 30 days before the promotion (Omnibus). */
  compareAtMinor: number | null;
};

export type ShopSearchProduct = {
  kind: "product";
  id: string;
  slug: string;
  title: string;
  snippet: string;
  /** A path or an absolute URL; `safeSearchHref(url, answer.baseUrl)` makes it a link. */
  url: string | null;
  imageUrl: string | null;
  /** `null`: show no price, never 0. */
  price: ShopSearchPrice | null;
  inStock: boolean;
  productType: string | null;
  isRecurring: boolean;
  /** Sold by a quote: "Wyceń" instead of a cart button. */
  quoteOnly: boolean;
  categorySlugs: string[];
};

export type ShopSearchCategory = {
  kind: "category";
  id: string;
  slug: string;
  title: string;
  snippet: string;
  /** `null`: no Bitsnap address shows the category. */
  url: string | null;
  imageUrl: string | null;
};

export type ShopSearchPage = {
  kind: (typeof PAGE_KINDS)[number];
  title: string;
  snippet: string;
  url: string | null;
};

/** Reserved by the API for results the seller supplies; empty today. */
export type ShopSearchOwnResult = {
  title: string;
  snippet: string;
  url: string | null;
  imageUrl: string | null;
};

export type ShopSearchResult =
  | ShopSearchProduct
  | ShopSearchCategory
  | ShopSearchPage
  | ShopSearchOwnResult;

export type ReturnsAnswerCard = {
  type: "returns";
  /** `null`: there is no window to state, show a neutral line. */
  windowDays: number | null;
  windowKind: "physical" | "digital" | null;
  returnsUrl: string | null;
  complaints: { email: string | null; address: string | null } | null;
};

export type DeliveryAnswerMethod = {
  name: string;
  priceMinor: number;
  currency: string;
  from: boolean;
  freeOverMinor: number | null;
  minDays: number | null;
  maxDays: number | null;
};

export type DeliveryAnswerCard = { type: "delivery"; methods: DeliveryAnswerMethod[] };

export type LegalAnswerCard = {
  type: "legal";
  termsUrl: string | null;
  privacyUrl: string | null;
  seller: { name: string | null; address: string | null } | null;
};

export type ContactAnswerCard = {
  type: "contact";
  name: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  contactUrl: string | null;
};

export type ShopSearchAnswerCard =
  | ReturnsAnswerCard
  | DeliveryAnswerCard
  | LegalAnswerCard
  | ContactAnswerCard;

export type ShopSearchAnswer = {
  /** Origin that the paths in the answer are relative to. */
  baseUrl: string;
  answerCards: ShopSearchAnswerCard[];
  products: ShopSearchProduct[];
  categories: ShopSearchCategory[];
  pages: ShopSearchPage[];
  ownResults: ShopSearchOwnResult[];
  totalCount: number;
  /** Not every word had to match: say "similar results". */
  relaxedQuery: boolean;
};

export type ShopSearchRequest = {
  /** Public project ID. */
  projectID: string;
  /**
   * Origin of the API. Omitted: the page's own origin on `bitsnap.pl` and
   * `*.bitsnap.site`, `https://bitsnap.pl` everywhere else. Pass `""` on a
   * shop's own domain connected to Bitsnap (same-origin requests).
   */
  host?: string;
  /** Default `pl-PL`. */
  locale?: string;
  /** Only these kinds of results. Omitted or empty: all of them. */
  kinds?: readonly ShopSearchKind[];
  /** Only products in at least one of these categories (slugs, at most 10). */
  category?: string | readonly string[];
  sort?: ShopSearchSort;
  inStockOnly?: boolean;
  /** Results on a page, 1 to 48, all kinds together. Default 10. */
  limit?: number;
  offset?: number;
  /** `false` leaves the answer cards out. */
  answerCards?: boolean;
};

export type ShopSearchFailure = {
  /** HTTP status, `null` when there was no usable answer. */
  status: number | null;
  /**
   * The server's `error` (`not_found`, `rate_limited`, `shop_paused`,
   * `invalid_kinds`, ...), else `network` (offline, blocked by CORS, timed
   * out), `http_error` or `invalid_answer`.
   */
  code: string;
};

export type ShopSearchResponse =
  | { ok: true; answer: ShopSearchAnswer }
  | { ok: false; error: ShopSearchFailure };

/** The query as the API reads it: trimmed, at most 100 characters. */
export function normalizeSearchQuery(query: string): string {
  // The cut may leave half of a surrogate pair (an emoji) at the end.
  return query.trim().slice(0, 100).replace(/[\ud800-\udbff]$/, "").trim();
}

/** Reads `location`, so call it when a request is made, never in render. */
export function resolveSearchHost(host?: string): string {
  if (host != null) return host.trim().replace(/\/+$/, "");
  const page = typeof location === "undefined" ? undefined : location;
  const name = page?.hostname ?? "";
  return page && (name === "bitsnap.pl" || name.endsWith(".bitsnap.site")) ? page.origin : DEFAULT_HOST;
}

const endpoint = (request: Pick<ShopSearchRequest, "projectID" | "host">, name: string) =>
  `${resolveSearchHost(request.host)}/api/integrations/${encodeURIComponent(request.projectID)}/public-commerce/${name}`;

export function buildShopSearchURL(request: ShopSearchRequest & { query: string }): string {
  const params = new URLSearchParams({
    q: normalizeSearchQuery(request.query),
    locale: request.locale || "pl-PL",
  });
  const list = (value: string | readonly string[] = []) => [value].flat().filter(Boolean).join(",");
  const optional = {
    kinds: list(request.kinds),
    category: list(request.category),
    sort: request.sort,
    inStockOnly: request.inStockOnly && "1",
    limit: request.limit,
    offset: request.offset,
    answerCards: request.answerCards === false && "0",
  };
  for (const [key, value] of Object.entries(optional)) if (value) params.set(key, String(value));
  return `${endpoint(request, "search")}?${params}`;
}

type Raw = Record<string, unknown>;
const isRaw = (value: unknown): value is Raw =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);
const amount = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
const image = (value: unknown) => {
  const url = text(value);
  return url && /^https?:\/\//i.test(url) ? url : null;
};

/** Place of each result in the list of the server, which may be longer than the parsed one. */
const positions = new WeakMap<object, number>();
export const serverPosition = (result: object) => positions.get(result);

/** Parses each entry alone: one that is not usable (`null`) is dropped. */
function listOf<T extends object>(value: unknown, parse: (raw: Raw) => T | null): T[] {
  return (Array.isArray(value) ? value : []).flatMap((entry, index) => {
    const parsed = isRaw(entry) ? parse(entry) : null;
    if (!parsed) return [];
    positions.set(parsed, index);
    return [parsed];
  });
}

/** What every result has. `null` without a title. */
function common(raw: Raw) {
  const title = text(raw.title);
  return title ? { title, snippet: text(raw.snippet) ?? "", url: text(raw.url) } : null;
}

function parsePrice(value: unknown): ShopSearchPrice | null {
  if (!isRaw(value)) return null;
  const amountMinor = amount(value.amountMinor);
  const currency = text(value.currency);
  if (amountMinor === null || !currency) return null;
  return { amountMinor, currency, from: value.from === true, compareAtMinor: amount(value.compareAtMinor) };
}

function parseProduct(raw: Raw): ShopSearchProduct | null {
  const base = common(raw);
  const id = text(raw.id);
  const slug = text(raw.slug);
  if (!base || !id || !slug || raw.kind !== "product") return null;
  return {
    kind: "product",
    id,
    slug,
    ...base,
    imageUrl: image(raw.imageUrl),
    price: parsePrice(raw.price),
    inStock: raw.inStock !== false,
    productType: text(raw.productType),
    isRecurring: raw.isRecurring === true,
    quoteOnly: raw.quoteOnly === true,
    categorySlugs: Array.isArray(raw.categorySlugs)
      ? raw.categorySlugs.filter((entry): entry is string => typeof entry === "string")
      : [],
  };
}

function parseCategory(raw: Raw): ShopSearchCategory | null {
  const base = common(raw);
  const id = text(raw.id);
  const slug = text(raw.slug);
  if (!base || !id || !slug || raw.kind !== "category") return null;
  return { kind: "category", id, slug, ...base, imageUrl: image(raw.imageUrl) };
}

function parsePage(raw: Raw): ShopSearchPage | null {
  const base = common(raw);
  const kind = PAGE_KINDS.find((known) => known === raw.kind);
  return base && kind ? { kind, ...base } : null;
}

function parseOwnResult(raw: Raw): ShopSearchOwnResult | null {
  const base = common(raw);
  return base && { ...base, imageUrl: image(raw.imageUrl) };
}

function parseMethod(raw: Raw): DeliveryAnswerMethod | null {
  const name = text(raw.name);
  const priceMinor = amount(raw.priceMinor);
  const currency = text(raw.currency);
  if (!name || priceMinor === null || !currency) return null;
  return {
    name,
    priceMinor,
    currency,
    from: raw.from === true,
    freeOverMinor: amount(raw.freeOverMinor),
    minDays: amount(raw.minDays),
    maxDays: amount(raw.maxDays),
  };
}

function parseCard(raw: Raw): ShopSearchAnswerCard | null {
  /** The object with these text keys, or `null` when none of them has a value. */
  const texts = <K extends string>(value: unknown, ...keys: K[]) => {
    const entries = keys.map((key) => [key, isRaw(value) ? text(value[key]) : null] as const);
    return entries.some(([, found]) => found)
      ? (Object.fromEntries(entries) as Record<K, string | null>)
      : null;
  };
  switch (raw.type) {
    case "returns":
      return {
        type: "returns",
        windowDays: amount(raw.windowDays) || null,
        windowKind: raw.windowKind === "physical" || raw.windowKind === "digital" ? raw.windowKind : null,
        returnsUrl: text(raw.returnsUrl),
        complaints: texts(raw.complaints, "email", "address"),
      };
    case "delivery": {
      const methods = listOf(raw.methods, parseMethod);
      return methods.length > 0 ? { type: "delivery", methods } : null;
    }
    case "legal": {
      const links = texts(raw, "termsUrl", "privacyUrl");
      return links && { type: "legal", ...links, seller: texts(raw.seller, "name", "address") };
    }
    case "contact": {
      const contact = texts(raw, "name", "address", "phone", "email", "contactUrl");
      return contact && { type: "contact", ...contact };
    }
    default:
      return null;
  }
}

/** Reads an answer of the API. `null` when it is not one at all. */
export function parseShopSearchAnswer(value: unknown): ShopSearchAnswer | null {
  if (!isRaw(value) || !["products", "categories", "pages"].some((key) => Array.isArray(value[key]))) {
    return null;
  }
  const lists = {
    products: listOf(value.products, parseProduct),
    categories: listOf(value.categories, parseCategory),
    pages: listOf(value.pages, parsePage),
    ownResults: listOf(value.ownResults, parseOwnResult),
  };
  const shown = Object.values(lists).reduce((sum, list) => sum + list.length, 0);
  return {
    baseUrl: safeSearchHref(text(value.baseUrl), DEFAULT_HOST) ?? DEFAULT_HOST,
    answerCards: listOf(value.answerCards, parseCard),
    ...lists,
    totalCount: amount(value.totalCount) ?? shown,
    relaxedQuery: value.relaxedQuery === true,
  };
}

/**
 * The link when it is safe to render: `http`, `https`, or relative. With `base`
 * a relative one becomes absolute, without it stays as written. `null` for
 * `javascript:`, `data:` and anything that is not a URL.
 */
export function safeSearchHref(href: string | null | undefined, base?: string): string | null {
  if (typeof href !== "string" || !href.trim()) return null;
  try {
    const url = new URL(href, base ?? DEFAULT_HOST);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return base ? url.href : href.trim();
  } catch {
    return null;
  }
}

/** Never throws: a failure is a value. An aborted request counts as `network`. */
export async function fetchShopSearch(
  request: ShopSearchRequest & { query: string },
  signal?: AbortSignal,
): Promise<ShopSearchResponse> {
  let status: number | null = null;
  const fail = (code: string): ShopSearchResponse => ({ ok: false, error: { status, code } });
  try {
    const response = await fetch(withClientParam(buildShopSearchURL(request)), {
      credentials: "omit",
      headers: { Accept: "application/json" },
      signal,
    });
    status = response.status;
    // The network in front of Bitsnap can answer with HTML, also with a 200.
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) return fail((isRaw(body) && text(body.error)) || "http_error");
    const answer = parseShopSearchAnswer(body);
    return answer ? { ok: true, answer } : fail("invalid_answer");
  } catch {
    return fail("network");
  }
}

export type ShopSearchClick = {
  /** The query of the answer the result was in. */
  query: string;
  /** Place of the result in its own list of the server's answer, the first one is 0. */
  position: number;
  kind: ShopSearchKind;
};

/** Counts a click on a result. Fire and forget: it outlives the page and never fails. */
export function sendShopSearchClick(
  request: Pick<ShopSearchRequest, "projectID" | "host">,
  click: ShopSearchClick,
): void {
  try {
    fetch(endpoint(request, "search-click"), {
      method: "POST",
      credentials: "omit",
      headers: { "Content-Type": "application/json", ...clientHeaders },
      body: JSON.stringify({ q: click.query, position: click.position, result_kind: click.kind }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Counting must never get in the way of opening the result.
  }
}
