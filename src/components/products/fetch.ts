import { withClientParam } from "@/src/lib/client-header";
import type { BitsnapModels } from "@/src/models";
import { DEFAULT_HOST } from "../checkout/constants";
import { sanitizeBadges } from "./badges";

export type PublicListProduct = BitsnapModels.PublicListProduct;
export type ProductListData = BitsnapModels.ProductListResponse;
export type PublicCategoryRef = BitsnapModels.PublicCategoryRef;
export type PublicCategory = BitsnapModels.PublicCategory;
export type PublicCategoryList = BitsnapModels.PublicCategoryListResponse;
/**
 * A category as callers may pass it in (`initialData`, `initialCategories`):
 * `imageUrl` and `descriptionHtml` may be missing, as from a pre-1.38 server.
 */
export type PublicCategoryInit = Omit<
  PublicCategory,
  "imageUrl" | "descriptionHtml"
> &
  Partial<Pick<PublicCategory, "imageUrl" | "descriptionHtml">>;

/** Allowlisted product sort keys accepted by the Bitsnap public catalog API. */
export const PRODUCT_SORT_KEYS = [
  "manual",
  "newest",
  "updated",
  "name_asc",
  "name_desc",
  "price_asc",
  "price_desc",
  "bestselling",
] as const;

export type ProductSortKey = (typeof PRODUCT_SORT_KEYS)[number];

const SORT_KEY_SET: ReadonlySet<string> = new Set<string>(PRODUCT_SORT_KEYS);

export function isProductSortKey(value: unknown): value is ProductSortKey {
  return typeof value === "string" && SORT_KEY_SET.has(value);
}

export const DEFAULT_PAGE_SIZE = 24;
export const MAX_PAGE_SIZE = 48;
/** At most this many category slugs in one public `?category=` filter. */
export const MAX_CATEGORY_SLUGS = 10;
/** Longest category slug accepted by the backend. */
export const MAX_CATEGORY_SLUG_LENGTH = 80;

// C0 controls (NUL included), DEL and C1 controls.
// eslint-disable-next-line no-control-regex
const CATEGORY_CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/;

export type ProductListQuery = {
  projectID: string;
  /** Origin of the Bitsnap backend (or of a custom domain), without a path. */
  host: string;
  locale?: string;
  search?: string;
  limit: number;
  offset: number;
  /** Ask for `rating` on the products (`?rating=1`). */
  rating?: boolean;
  /** Filter by one category slug, a comma-separated list, or an array of slugs (max 10). */
  category?: string | readonly string[];
  /** Sort order. Omitted lets the single category's default or shop default apply. */
  sort?: ProductSortKey;
};

export type CategoriesQuery = {
  projectID: string;
  /**
   * Origin of the Bitsnap backend (or of a custom domain), without a path.
   * Defaults to `https://bitsnap.pl`. Pass `""` for same-origin requests.
   */
  host?: string;
};

export class ProductListError extends Error {
  readonly status: number | undefined;
  readonly code: string | undefined;

  constructor(message: string, status?: number, code?: string) {
    super(message);
    this.name = "ProductListError";
    this.status = status;
    this.code = code;
  }
}

/** Page size within what the backend accepts (1 to 48, default 24). */
export function clampPageSize(pageSize?: number): number {
  if (pageSize == null || !Number.isFinite(pageSize)) {
    return DEFAULT_PAGE_SIZE;
  }
  return Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(pageSize)));
}

export function pageCountFor(totalCount: number, pageSize: number): number {
  return Math.max(1, Math.ceil(totalCount / pageSize));
}

/** Origin without trailing slashes, so equal hosts compare equal as strings. */
export function normalizeHost(host: string): string {
  return host.replace(/\/+$/, "");
}

/**
 * Parses one slug, a comma list, or an array into canonical, sorted, unique,
 * trimmed, lowercase slugs matching the backend contract: drops slugs over 80
 * characters or containing control characters, and caps at 10 slugs.
 */
export function parseCategorySlugs(
  category: string | readonly string[] | undefined,
): string[] {
  if (category == null) {
    return [];
  }
  const values = typeof category === "string" ? [category] : category;
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    if (typeof value !== "string") {
      continue;
    }
    for (const part of value.split(",")) {
      const slug = part.trim().toLowerCase();
      if (
        slug.length === 0 ||
        slug.length > MAX_CATEGORY_SLUG_LENGTH ||
        CATEGORY_CONTROL_CHARS.test(slug) ||
        seen.has(slug)
      ) {
        continue;
      }
      seen.add(slug);
      result.push(slug);
      if (result.length >= MAX_CATEGORY_SLUGS) {
        return result.sort();
      }
    }
  }
  return result.sort();
}

/** Serializes category slugs for `?category=`, or `undefined` when none. */
export function normalizeCategoryParam(
  category: string | readonly string[] | undefined,
): string | undefined {
  const slugs = parseCategorySlugs(category);
  return slugs.length > 0 ? slugs.join(",") : undefined;
}

/** Returns a valid `ProductSortKey` (trimmed) or `undefined`. */
export function normalizeSortParam(
  sort: string | undefined,
): ProductSortKey | undefined {
  if (typeof sort !== "string") {
    return undefined;
  }
  const trimmed = sort.trim();
  return isProductSortKey(trimmed) ? trimmed : undefined;
}

export function buildProductListURL(query: ProductListQuery): string {
  const params = new URLSearchParams();
  params.set("limit", String(query.limit));
  params.set("offset", String(query.offset));
  if (query.locale) {
    params.set("locale", query.locale);
  }
  const search = query.search?.trim();
  if (search) {
    params.set("search", search);
  }
  if (query.rating === true) {
    // The backend turns ratings on only for the exact value "1".
    params.set("rating", "1");
  }
  const category = normalizeCategoryParam(query.category);
  if (category != null) {
    params.set("category", category);
  }
  const sort = normalizeSortParam(query.sort);
  if (sort != null) {
    params.set("sort", sort);
  }

  const host = normalizeHost(query.host);
  return `${host}/api/integrations/${encodeURIComponent(
    query.projectID,
  )}/public-commerce/product-list?${params.toString()}`;
}

export function buildCategoriesURL(query: CategoriesQuery): string {
  const host = normalizeHost(query.host ?? DEFAULT_HOST);
  return `${host}/api/integrations/${encodeURIComponent(
    query.projectID,
  )}/public-commerce/categories`;
}

/**
 * Defensively sanitizes `categories` on a public product item: keeps only
 * `{ id, slug, name }` entries with non-empty strings, and returns `undefined`
 * for non-arrays or when no valid entry remains.
 */
export function sanitizeCategoryRefs(
  value: unknown,
): PublicCategoryRef[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const valid: PublicCategoryRef[] = [];
  for (const entry of value) {
    if (typeof entry !== "object" || entry == null) {
      continue;
    }
    const { id, slug, name } = entry as Record<string, unknown>;
    if (
      typeof id === "string" &&
      id.length > 0 &&
      typeof slug === "string" &&
      slug.length > 0 &&
      typeof name === "string" &&
      name.length > 0
    ) {
      valid.push({ id, slug, name });
    }
  }
  return valid.length > 0 ? valid : undefined;
}

function sanitizeProductItem(item: PublicListProduct): PublicListProduct {
  if (typeof item !== "object" || item == null) {
    return item;
  }
  const raw = item as Record<string, unknown>;
  const copy: Record<string, unknown> = { ...raw };
  for (const [field, sanitize] of [
    ["categories", sanitizeCategoryRefs],
    ["badges", sanitizeBadges],
  ] as const) {
    if (!(field in raw)) {
      continue;
    }
    const value = sanitize(raw[field]);
    if (value != null) {
      copy[field] = value;
    } else {
      delete copy[field];
    }
  }
  return copy as PublicListProduct;
}

/** The URL when it is an absolute https URL, otherwise `null`. */
export function httpsUrlOrNull(value: unknown): string | null {
  if (typeof value !== "string" || value.trim() === "") {
    return null;
  }
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Defensively sanitizes a categories answer (or caller-provided categories):
 * drops entries without an id, slug or name, fills fields older servers omit
 * and maps a non-https `imageUrl` to `null`.
 */
export function sanitizeCategoryList(
  value: unknown,
): PublicCategoryList | undefined {
  if (
    typeof value !== "object" ||
    value == null ||
    !Array.isArray((value as { items?: unknown }).items)
  ) {
    return undefined;
  }
  const items: PublicCategory[] = [];
  for (const entry of (value as { items: unknown[] }).items) {
    if (typeof entry !== "object" || entry == null) {
      continue;
    }
    const raw = entry as Record<string, unknown>;
    if (
      typeof raw.id !== "string" ||
      raw.id.length === 0 ||
      typeof raw.slug !== "string" ||
      raw.slug.length === 0 ||
      typeof raw.name !== "string" ||
      raw.name.length === 0
    ) {
      continue;
    }
    const description =
      typeof raw.description === "string" ? raw.description : null;
    const defaultSort = isProductSortKey(raw.defaultSort)
      ? raw.defaultSort
      : "newest";
    const productCount =
      typeof raw.productCount === "number" &&
      Number.isFinite(raw.productCount) &&
      raw.productCount >= 0
        ? Math.floor(raw.productCount)
        : 0;
    items.push({
      id: raw.id,
      slug: raw.slug,
      name: raw.name,
      description,
      defaultSort,
      productCount,
      imageUrl: httpsUrlOrNull(raw.imageUrl),
      descriptionHtml:
        typeof raw.descriptionHtml === "string" ? raw.descriptionHtml : null,
    });
  }
  return { items };
}

function isProductListData(value: unknown): value is ProductListData {
  return (
    typeof value === "object" &&
    value != null &&
    Array.isArray((value as ProductListData).items) &&
    typeof (value as ProductListData).totalCount === "number"
  );
}

async function readErrorCode(response: Response): Promise<string | undefined> {
  try {
    const body: unknown = await response.json();
    if (
      typeof body === "object" &&
      body != null &&
      typeof (body as { error?: unknown }).error === "string"
    ) {
      return (body as { error: string }).error;
    }
  } catch {
    // Non-JSON or empty error body.
  }
  return undefined;
}

/**
 * Loads one page of the catalog with a plain, credential-less `fetch`. It does
 * not touch the global project ID or host.
 */
export async function fetchProductList(
  query: ProductListQuery,
  signal?: AbortSignal,
): Promise<ProductListData> {
  const response = await fetch(withClientParam(buildProductListURL(query)), {
    method: "GET",
    credentials: "omit",
    headers: { Accept: "application/json" },
    signal,
  });

  if (!response.ok) {
    const code = await readErrorCode(response);
    throw new ProductListError(
      `Could not load products (${response.status})`,
      response.status,
      code,
    );
  }

  const payload: unknown = await response.json();
  if (!isProductListData(payload)) {
    throw new ProductListError("Unexpected product list response");
  }

  const needsSanitizing = payload.items.some(
    (item) =>
      typeof item === "object" &&
      item != null &&
      ("categories" in item || "badges" in item),
  );
  if (!needsSanitizing) {
    return payload;
  }

  return {
    ...payload,
    items: payload.items.map(sanitizeProductItem),
  };
}

/**
 * Loads visible storefront categories of a shop with a plain, credential-less
 * `fetch`. It does not touch the global project ID or host.
 */
export async function fetchCategories(
  query: CategoriesQuery,
  signal?: AbortSignal,
): Promise<PublicCategoryList> {
  const response = await fetch(withClientParam(buildCategoriesURL(query)), {
    method: "GET",
    credentials: "omit",
    headers: { Accept: "application/json" },
    signal,
  });

  if (!response.ok) {
    const code = await readErrorCode(response);
    throw new ProductListError(
      `Could not load categories (${response.status})`,
      response.status,
      code,
    );
  }

  const payload: unknown = await response.json();
  const sanitized = sanitizeCategoryList(payload);
  if (sanitized == null) {
    throw new ProductListError("Unexpected categories response");
  }

  return sanitized;
}
