import * as z from "zod";

export namespace BitsnapModels {
  export const BaselinkerFieldsSchema = z.object({
    storageID: z.string().optional(),
  });
  export type BaselinkerFields = z.infer<typeof BaselinkerFieldsSchema>;

  export const MetadataSchema = z.record(z.string(), z.any());

  export const ProductPricingSchema = z.object({
    regularPrice: z.number(),
    effectivePrice: z.number(),
    currency: z.string(),
    discount: z.object({
      id: z.string(),
      type: z.enum(["FIXED", "PERCENTAGE"]),
      value: z.number(),
      status: z.enum(["ACTIVE", "SCHEDULED", "EXPIRED", "DISABLED"]),
      startsAt: z.number().optional(),
      endsAt: z.number().optional(),
    }).optional(),
    referencePrice: z.object({
      amount: z.number().optional(),
      windowDays: z.literal(30),
      asOf: z.number(),
      basis: z.literal("observed-history"),
      historyAvailable: z.boolean(),
    }),
    priceVersion: z.string(),
    nextPriceChangeAt: z.number().optional(),
  });
  export type ProductPricing = z.infer<typeof ProductPricingSchema>;

  export const VariantSchema = z.object({
    id: z.string(),
    name: z.string(),
    price: z.number(),
    currency: z.string(),
    metadata: MetadataSchema.optional(),
    images: z.array(z.string()),
    availableQuantity: z.number().optional(),
    isDeliverable: z.boolean().optional(),
    estimatedDeliveryAt: z.number().optional(),
    pricing: ProductPricingSchema.optional(),
  });
  export type Variant = z.infer<typeof VariantSchema>;

  export const AdditionalSchema = z.object({
    sku: z.string().optional(),
    baselinkerFields: BaselinkerFieldsSchema.optional(),
    isPresale: z.boolean().optional(),
  });
  export type Additional = z.infer<typeof AdditionalSchema>;

  function httpsUrlOrNull(value: string | null | undefined): string | null {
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

  export const PublicCategoryRefSchema = z.object({
    id: z.string().min(1),
    slug: z.string().min(1),
    name: z.string().min(1),
  });
  export type PublicCategoryRef = z.infer<typeof PublicCategoryRefSchema>;

  export const ProductSortKeySchema = z.enum([
    "manual",
    "newest",
    "updated",
    "name_asc",
    "name_desc",
    "price_asc",
    "price_desc",
    "bestselling",
  ]);
  export type ProductSortKey = z.infer<typeof ProductSortKeySchema>;

  export const PublicCategorySchema = z.object({
    id: z.string().min(1),
    slug: z.string().min(1),
    name: z.string().min(1),
    description: z.union([z.string(), z.null()]),
    defaultSort: ProductSortKeySchema.catch("newest"),
    productCount: z.number().int().min(0),
    /**
     * Category icon (https only; anything else becomes `null`). Older
     * backends omit it. Since 1.38.0.
     */
    imageUrl: z
      .string()
      .nullish()
      .transform((value) => httpsUrlOrNull(value))
      .catch(null),
    /**
     * Rich-text description, sanitised by the server (p, br, h2-h4, strong,
     * em, u, s, lists, blockquote, https/mailto links). Clients render it only
     * after sanitising it again. Older backends omit it. Since 1.38.0.
     */
    descriptionHtml: z
      .string()
      .nullish()
      .transform((value) => value ?? null)
      .catch(null),
  });
  export type PublicCategory = z.infer<typeof PublicCategorySchema>;

  export const PublicCategoryListResponseSchema = z.object({
    items: z.array(PublicCategorySchema),
  });
  export type PublicCategoryListResponse = z.infer<
    typeof PublicCategoryListResponseSchema
  >;

  export const ItemSchema = z.object({
    id: z.string(),
    ownerID: z.string().optional(),
    name: z.string(),
    description: z.union([z.string(), z.null()]).optional(),
    createdAt: z.number().optional(),
    updatedAt: z.number().optional(),
    price: z.number(),
    currency: z.string(),
    metadata: MetadataSchema.optional(),
    image_url: z.string(),
    images: z.array(z.string()),
    isDeliverable: z.boolean().optional(),
    availableQuantity: z.number().optional(),
    additional: AdditionalSchema.optional(),
    variants: z.array(VariantSchema).optional(),
    estimatedDeliveryAt: z.number().optional(),
    pricing: ProductPricingSchema.optional(),
    categories: z.array(PublicCategoryRefSchema).optional().catch(undefined),
  });
  export type Item = z.infer<typeof ItemSchema>;

  export const DataSchema = z.object({
    success: z.boolean(),
    result: z.array(ItemSchema),
    totalCount: z.number(),
  });
  export type Data = z.infer<typeof DataSchema>;

  export const ProductsResultResultSchema = z.object({
    data: DataSchema,
  });
  export type ProductsResultResult = z.infer<typeof ProductsResultResultSchema>;

  export const ProductsResultElementSchema = z.array(
    z.object({
      result: ProductsResultResultSchema,
    }),
  );
  export type ProductsResultElement = z.infer<
    typeof ProductsResultElementSchema
  >;

  export const ProductResultSchema = z.array(
    z.object({
      result: z.object({
        data: z.object({
          success: z.boolean(),
          message: z.string().optional(),
          result: ItemSchema.optional(),
        }),
      }),
    }),
  );

  export const PublicListProductImageSchema = z.object({
    url: z.string(),
    thumbnailUrl: z.union([z.string(), z.null()]),
  });
  export type PublicListProductImage = z.infer<
    typeof PublicListProductImageSchema
  >;

  export const PublicListProductRatingSchema = z.object({
    average: z.number().min(0).max(5),
    count: z.number().int().min(1),
  });
  export type PublicListProductRating = z.infer<
    typeof PublicListProductRatingSchema
  >;

  /** Badge tones a storefront maps to its palette. Since 1.39.0. */
  export const PRODUCT_BADGE_TONES = [
    "neutral",
    "info",
    "new",
    "sale",
    "warning",
  ] as const;
  export type ProductBadgeTone = (typeof PRODUCT_BADGE_TONES)[number];
  /** Badge keys the server sends today; newer servers may send others. */
  export type ProductBadgeKey =
    | "sale"
    | "sold_out"
    | "coming_soon"
    | "last_pieces"
    | "new";

  const BadgeEntrySchema = z.object({
    key: z.string().min(1),
    label: z.string().trim().min(1),
    tone: z
      .unknown()
      .transform((tone): ProductBadgeTone =>
        PRODUCT_BADGE_TONES.includes(tone as ProductBadgeTone)
          ? (tone as ProductBadgeTone)
          : "neutral",
      ),
    kind: z.string().min(1).catch("auto"),
  });

  /**
   * A badge resolved by the server ("-25%", "Wyprzedane", "Nowość"): `label`
   * is already localised. Unknown keys and kinds from a newer server pass
   * through; an unknown `tone` becomes `"neutral"`. Since 1.39.0.
   */
  export type PublicListBadge = {
    key: ProductBadgeKey | (string & {});
    label: string;
    tone: ProductBadgeTone;
    kind: "auto" | "manual" | (string & {});
  };

  /**
   * Badges of a card: invalid entries (no key or label) are dropped one by
   * one, and an empty or malformed list becomes `undefined`.
   */
  export const PublicListBadgesSchema = z
    .unknown()
    .transform((value): PublicListBadge[] | undefined => {
      if (!Array.isArray(value)) {
        return undefined;
      }
      const badges = value.flatMap((entry) => {
        const parsed = BadgeEntrySchema.safeParse(entry);
        return parsed.success ? [parsed.data] : [];
      });
      return badges.length > 0 ? badges : undefined;
    });

  /**
   * One card of the public product catalog
   * (`GET /api/integrations/{projectID}/public-commerce/product-list`).
   * `price` and `compareAtPrice` are in minor units (grosze, cents), like the
   * prices of the cart.
   */
  export const PublicListProductSchema = z.object({
    id: z.string(),
    /**
     * ID the cart should add: the variant ID for single-variant products.
     * Older backends omit it; use `cartItemId ?? id`.
     */
    cartItemId: z.string().optional(),
    uniqueSlug: z.string(),
    name: z.string(),
    shortDescription: z.union([z.string(), z.null()]),
    image: z.union([PublicListProductImageSchema, z.null()]),
    price: z.number(),
    currency: z.string(),
    compareAtPrice: z.union([z.number(), z.null()]),
    /** `true` when the variants have different prices: show "from {price}". */
    priceFrom: z.boolean(),
    variantCount: z.number(),
    isRecurring: z.boolean(),
    available: z.boolean(),
    /** `true` when the product can be added to the cart straight from the list. */
    addToCart: z.boolean(),
    /**
     * `true` when the product or one of its variants has a ready 3D model
     * (the card shows a "3D" badge). Older backends omit it.
     */
    has3d: z.boolean().optional(),
    /**
     * `true` for a product that is quoted, not bought (a 3D print, a service
     * priced by a quote). It is never added to the cart from the list. Unless
     * `quoteShowsPrice` is also `true`, `price` is not a price (it is 0) and
     * the card shows the `quote` text ("Wyceń") instead. Older backends omit it.
     */
    quoteOnly: z.boolean().optional(),
    /**
     * With `quoteOnly`: the service has an automatic price, so the card shows
     * `price` (with "from" when `priceFrom`). Older backends omit it.
     */
    quoteShowsPrice: z.boolean().optional(),
    /**
     * Published reviews: the average (one decimal, 0-5) and how many there
     * are (at least one). Sent only when the list is asked with `?rating=1`
     * (`ProductList` `showRating`) and only for products with reviews.
     * Older backends omit it. A malformed rating is dropped (`undefined`)
     * instead of failing the whole item, and with it the list.
     */
    rating: PublicListProductRatingSchema.optional().catch(undefined),
    /**
     * Visible storefront categories the product belongs to, ordered by
     * category position. Present only when the product belongs to at least
     * one visible category. Older backends omit it.
     */
    categories: z.array(PublicCategoryRefSchema).optional().catch(undefined),
    /**
     * Badges resolved by the server, highest priority first and already
     * capped per card. Present only when non-empty. A `sale` badge always
     * comes with `compareAtPrice`; draw it only next to that 30-day lowest
     * price (Omnibus). Older backends omit it. Since 1.39.0.
     */
    badges: PublicListBadgesSchema.optional(),
  });
  export type PublicListProduct = z.infer<typeof PublicListProductSchema>;

  export const ProductListResponseSchema = z.object({
    items: z.array(PublicListProductSchema),
    totalCount: z.number(),
  });
  export type ProductListResponse = z.infer<typeof ProductListResponseSchema>;
}
