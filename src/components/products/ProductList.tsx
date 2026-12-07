import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { CSSProperties, FocusEvent, ReactNode, SVGProps } from "react";
import { cn } from "@/src/lib/utils";
import {
  InstrumentProvider,
  useInstrument,
  useInstrumentContext,
  withCartAnalyticsMuted,
  type AnalyticsOption,
  type Instrument,
} from "@/src/analytics/instrument";
import { DEFAULT_LOCALE } from "../checkout/locale";
import { addProductToCart, trackProductAdded } from "./add-to-cart";
import { cardBadges, discountPercent, type PublicListBadge } from "./badges";
import {
  getProductListSlotAppearance,
  resolveProductListAppearance,
  type ProductListAppearance,
  type ProductListSlotName,
  type ResolvedProductListAppearance,
} from "./appearance";
import {
  clampPageSize,
  normalizeCategoryParam,
  normalizeSortParam,
  parseCategorySlugs,
  type ProductSortKey,
  type PublicCategory,
  type PublicCategoryInit,
  type PublicCategoryList,
  type PublicListProduct,
} from "./fetch";
import { productCardPrice } from "./format";
import { createImpressionTracker } from "./impressions";
import { formatProductRating } from "./rating";
import { sanitizeCategoryHtml } from "./rich-text";
import {
  fillProductListText,
  resolveProductListTexts,
  type ProductListTexts,
} from "./texts";
import { useCategories } from "./useCategories";
import { useProducts, type UseProductsOptions } from "./useProducts";

/** What `renderItem` gets next to the product. */
export type ProductListItemContext = {
  /** Product page URL from `productHref`. */
  href: string;
  /**
   * Price formatted for the locale and currency, without the "from" prefix.
   * For a product priced by a quote with no price to show (`quote`), the
   * `quote` text ("Wyceń") instead.
   */
  price: string;
  /**
   * Formatted lowest price of the 30 days before the discount when the
   * product is discounted. Show it, struck, next to `price` with the
   * `lowestPriceCaption` text.
   */
  compareAtPrice: string | null;
  /**
   * Badges the built-in card would draw (since 1.39.0): `product.badges`
   * sanitised, without `sale` when `compareAtPrice` is `null`. Draw `sale`
   * only next to `compareAtPrice`.
   */
  badges: PublicListBadge[];
  /**
   * `true` when the card shows the `quote` text instead of a price. Such
   * products (`quoteOnly`) are never added to the cart: `addToCart` rejects.
   */
  quote: boolean;
  texts: ProductListTexts;
  locale: string;
  /** Adds the product to the cart the way the built-in button does. */
  addToCart: () => Promise<void>;
  /**
   * Reports a click on the product (`product_clicked`). Call it from the link
   * a custom card renders; the built-in card does it itself.
   */
  trackClick: () => void;
};

export type ProductListProps = UseProductsOptions & {
  /**
   * Product page URL. Defaults to the relative `/p/{uniqueSlug}`, which works
   * on a Bitsnap custom domain. Embedded on another site, return the full
   * URL of the product page.
   */
  productHref?: (product: PublicListProduct) => string;
  appearance?: ProductListAppearance;
  /** Text overrides, applied whatever the locale. */
  texts?: Partial<ProductListTexts>;
  /** Replaces the content of a card. The card frame stays. */
  renderItem?: (
    product: PublicListProduct,
    context: ProductListItemContext,
  ) => ReactNode;
  /**
   * Called by the "Add to cart" button instead of the default action
   * (`Bitsnap.addProductToCart`). A rejected promise shows the error message.
   */
  onAddToCart?: (product: PublicListProduct) => void | Promise<void>;
  /** Open the cart drawer after the default add to cart. Defaults to `true`. */
  showCartOnAdd?: boolean;
  /**
   * Show category filter chips above the grid. Hidden automatically when the
   * shop has no visible categories. Defaults to `false`.
   */
  showCategoryFilter?: boolean;
  /**
   * Show a sort selector above the grid. Defaults to `false`.
   */
  showSort?: boolean;
  /**
   * Visible categories loaded on the server for `showCategoryFilter`, skipping
   * the initial client fetch.
   */
  initialCategories?:
    | PublicCategoryList
    | { items: readonly PublicCategoryInit[] }
    | readonly PublicCategoryInit[];
  /**
   * When exactly one category is selected and it has a rich-text description
   * (`descriptionHtml`), show it above the grid. The description is sanitised
   * again in the browser and rendered only after mount, never in server HTML.
   * Loads the categories for a single selected category even without
   * `showCategoryFilter`. Defaults to `true`.
   */
  showCategoryDescription?: boolean;
  /** Called when the buyer picks a category chip (`undefined` for "All"). */
  onCategoryChange?: (category: string | undefined) => void;
  /** Called when the buyer picks a sort option (`undefined` for default). */
  onSortChange?: (sort: ProductSortKey | undefined) => void;
  className?: string;
  /**
   * Usage statistics for your Bitsnap dashboard (list views, impressions,
   * clicks, add to cart). On by default; `false` turns it off. An object
   * lets you forward every event: `{ onEvent }`. Nothing is stored on the
   * visitor's device.
   */
  analytics?: AnalyticsOption;
};

type ListContext = {
  appearance: ResolvedProductListAppearance;
  texts: ProductListTexts;
  locale: string;
  showRating: boolean;
};

const ProductListContext = createContext<ListContext | undefined>(undefined);

type CardAnalytics = {
  observe: (element: Element, id: string, position: number) => () => void;
  clicked: (product: PublicListProduct, position: number) => void;
};

const noCardAnalytics: CardAnalytics = {
  observe: () => () => {},
  clicked: () => {},
};

const CardAnalyticsContext = createContext<CardAnalytics>(noCardAnalytics);

function useListContext(): ListContext {
  const value = useContext(ProductListContext);
  if (value == null) {
    throw new Error("ProductList parts must be rendered inside ProductList");
  }
  return value;
}

/** Stable slot attribute, built-in classes and the caller overrides for a slot. */
function useSlot(slot: ProductListSlotName, className?: string) {
  const { appearance } = useListContext();
  const override = getProductListSlotAppearance(appearance, slot);

  return {
    "data-bitsnap-products-slot": slot,
    className: cn(className, override?.className),
    style: override?.style,
  };
}

const BUTTON_CLASS =
  "inline-flex cursor-pointer items-center justify-center px-4 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50";
const BLOCK_BUTTON_CLASS = `${BUTTON_CLASS} w-full`;
const LINK_BUTTON_CLASS = `${BLOCK_BUTTON_CLASS} no-underline`;

type AddStatus = "idle" | "adding" | "added" | "error";

function AddToCartButton({
  product,
  onAdd,
}: {
  product: PublicListProduct;
  onAdd: () => Promise<void>;
}) {
  const { texts } = useListContext();
  const [status, setStatus] = useState<AddStatus>("idle");
  const button = useSlot("addToCartButton", BLOCK_BUTTON_CLASS);
  const message = useSlot("message", "mt-2 text-xs");

  useEffect(() => {
    if (status !== "added") {
      return;
    }
    const timer = setTimeout(() => setStatus("idle"), 2000);
    return () => clearTimeout(timer);
  }, [status]);

  const click = useCallback(async () => {
    setStatus("adding");
    try {
      await onAdd();
      setStatus("added");
    } catch (error) {
      console.error("bitsnap-react: could not add to the cart", error);
      setStatus("error");
    }
  }, [onAdd]);

  const label =
    status === "adding"
      ? texts.addingToCart
      : status === "added"
        ? texts.addedToCart
        : texts.addToCart;

  return (
    <>
      <button
        type="button"
        {...button}
        disabled={status === "adding"}
        aria-label={`${label}: ${product.name}`}
        onClick={click}
      >
        {label}
      </button>
      {status === "error" ? (
        <p {...message} role="alert">
          {texts.addToCartError}
        </p>
      ) : null}
    </>
  );
}

function ProductCard({
  product,
  position,
  href,
  onAdd,
  renderItem,
}: {
  product: PublicListProduct;
  /** Index in the whole catalog (not in the current page). */
  position: number;
  href: string;
  onAdd: () => Promise<void>;
  renderItem?: ProductListProps["renderItem"];
}) {
  const { texts, locale, showRating } = useListContext();
  const analytics = useContext(CardAnalyticsContext);
  const element = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (element.current == null) {
      return;
    }
    return analytics.observe(element.current, product.id, position);
  }, [analytics, product.id, position]);
  const trackClick = useCallback(
    () => analytics.clicked(product, position),
    [analytics, product, position],
  );
  const card = useSlot(
    "card",
    "relative flex flex-col overflow-hidden border transition-colors",
  );
  const cardLink = useSlot("cardLink", "flex flex-1 flex-col no-underline");
  const imageFrame = useSlot("image", "aspect-square w-full overflow-hidden");
  const placeholder = useSlot("imagePlaceholder", "aspect-square w-full");
  const body = useSlot("body", "flex flex-1 flex-col gap-1 p-4");
  const name = useSlot("name", "text-base font-medium leading-snug");
  const description = useSlot("description", "line-clamp-2 text-sm");
  const rating = showRating
    ? formatProductRating(product.rating, locale, texts)
    : null;
  const cardPrice = productCardPrice(product, locale);
  const formattedPrice =
    cardPrice.kind === "quote" ? texts.quote : cardPrice.price;
  const formattedCompare =
    cardPrice.kind === "price" ? cardPrice.compareAtPrice : null;
  // The rating sits right above the price, and the two are pushed to the
  // bottom of the card together, so names and prices line up across a row
  // whether a card has a rating or not. A discounted price line wraps as
  // flex items with a column gap, so a struck price that drops under a long
  // "od …" price starts flush left; cards without a discount keep the 1.38.0
  // classes.
  const price = useSlot(
    "price",
    cn(
      rating != null
        ? "pt-1 text-base font-semibold"
        : "mt-auto pt-2 text-base font-semibold",
      formattedCompare != null && "flex flex-wrap items-baseline gap-x-2",
    ),
  );
  const ratingSlot = useSlot(
    "rating",
    "mt-auto flex items-center gap-1 pt-2 text-sm leading-none",
  );
  const ratingStar = useSlot("ratingStar", "shrink-0");
  const ratingCount = useSlot("ratingCount");
  const comparePrice = useSlot("comparePrice", "text-sm font-normal");
  const lowestPriceCaption = useSlot(
    "lowestPriceCaption",
    "pt-0.5 text-xs leading-snug",
  );
  const badge = useSlot(
    "badge",
    "absolute left-3 top-3 px-2 py-0.5 text-xs font-medium",
  );
  const badgeStack = useSlot(
    "badges",
    cn(
      "pointer-events-none absolute left-3 top-3 flex flex-col items-start gap-1",
      product.has3d === true ? "right-16" : "right-3",
    ),
  );
  const stackedBadgeClass = "max-w-full truncate px-2 py-0.5 text-xs font-medium";
  const stackedStatus = useSlot("badge", stackedBadgeClass);
  const badgeItem = useSlot("badgeItem", stackedBadgeClass);
  const badgeIdBase = useId();
  const model3dBadge = useSlot(
    "model3dBadge",
    "absolute right-3 top-3 inline-flex items-center gap-1 px-2 py-0.5 text-xs font-semibold",
  );
  const actions = useSlot("actions", "p-4 pt-0");
  const selectButton = useSlot("selectButton", LINK_BUTTON_CLASS);

  const badges = cardBadges(product, formattedCompare != null);
  // A quoted product is bought through its page, whatever `addToCart` says.
  const canAddToCart = product.addToCart && product.quoteOnly !== true;

  if (renderItem != null) {
    return (
      <li
        ref={element}
        {...card}
        data-unavailable={product.available ? undefined : ""}
      >
        {renderItem(product, {
          href,
          price: formattedPrice,
          compareAtPrice: formattedCompare,
          badges,
          quote: cardPrice.kind === "quote",
          texts,
          locale,
          addToCart: onAdd,
          trackClick,
        })}
      </li>
    );
  }

  const imageSource = product.image?.thumbnailUrl ?? product.image?.url;
  const badgeText = !product.available
    ? texts.unavailable
    : product.isRecurring
      ? texts.subscription
      : null;

  // With badges the status chip joins the stack, unless a badge already says
  // why the product cannot be bought. The stack is hidden from assistive
  // technology: the card link reads it through `aria-describedby`, so "-25%"
  // is never announced alone after the link.
  const statusInStack =
    badgeText != null &&
    !(
      !product.available &&
      badges.some((b) => b.key === "sold_out" || b.key === "coming_soon")
    );
  const statusId = `${badgeIdBase}s`;
  const badgeId = (index: number) => `${badgeIdBase}b${index}`;
  const saleDescriptionId = (index: number) => `${badgeIdBase}d${index}`;
  const salePercent =
    product.compareAtPrice != null
      ? discountPercent(product.price, product.compareAtPrice)
      : 0;
  const isDescribedSale = (badge: PublicListBadge) =>
    badge.key === "sale" && salePercent >= 1;
  function describeSale(label: string): string {
    const discount = fillProductListText(texts.saleBadgeDescription, { percent: salePercent });
    // The server localizes the whole suffix, including the preposition and optional year.
    const end = /^-\d+%(\s+.+)$/.exec(label)?.[1] ?? "";
    return discount + end;
  }
  const describedBy =
    badges.length > 0
      ? [
          ...(statusInStack ? [statusId] : []),
          ...badges.map((badge, index) =>
            isDescribedSale(badge) ? saleDescriptionId(index) : badgeId(index),
          ),
        ].join(" ")
      : undefined;

  return (
    <li ref={element} {...card} data-unavailable={product.available ? undefined : ""}>
      <a
        {...cardLink}
        href={href}
        onClick={trackClick}
        aria-describedby={describedBy}
      >
        {imageSource != null ? (
          <div {...imageFrame}>
            <img
              src={imageSource}
              alt=""
              loading="lazy"
              decoding="async"
              className="h-full w-full object-cover"
            />
          </div>
        ) : (
          <div {...placeholder} aria-hidden="true" />
        )}
        <div {...body}>
          <h3 {...name}>{product.name}</h3>
          {product.shortDescription ? (
            <p {...description}>{product.shortDescription}</p>
          ) : null}
          {rating != null ? (
            <p {...ratingSlot}>
              <span className="sr-only">{rating.label}</span>
              <StarIcon {...ratingStar} />
              <span aria-hidden="true">{rating.average}</span>
              <span {...ratingCount} aria-hidden="true">
                ({rating.count})
              </span>
            </p>
          ) : null}
          <p
            {...price}
            data-kind={cardPrice.kind === "quote" ? "quote" : undefined}
          >
            {cardPrice.kind === "price" && cardPrice.from
              ? fillProductListText(texts.priceFrom, { price: formattedPrice })
              : formattedPrice}
            {formattedCompare != null ? (
              <>
                {/* The 30-day meaning is announced here, once: the visible
                    caption below is hidden from assistive technology. */}
                <span className="sr-only">{texts.lowestPriceCaption}: </span>
                <del {...comparePrice}>{formattedCompare}</del>
              </>
            ) : null}
          </p>
          {formattedCompare != null ? (
            <p {...lowestPriceCaption} aria-hidden="true">
              {texts.lowestPriceCaption}
            </p>
          ) : null}
        </div>
      </a>
      {badges.length > 0 ? (
        <div {...badgeStack} aria-hidden="true">
          {statusInStack ? (
            <span
              {...stackedStatus}
              id={statusId}
              data-kind={product.available ? "subscription" : "unavailable"}
            >
              {badgeText}
            </span>
          ) : null}
          {badges.map((badge, index) => (
            <span
              key={`${badge.key}-${index}`}
              {...badgeItem}
              id={badgeId(index)}
              data-key={badge.key}
              data-tone={badge.tone}
              data-kind={badge.kind}
            >
              {badge.label}
              {isDescribedSale(badge) ? (
                <span id={saleDescriptionId(index)} hidden>
                  {describeSale(badge.label)}
                </span>
              ) : null}
            </span>
          ))}
        </div>
      ) : badgeText != null ? (
        <span
          {...badge}
          data-kind={product.available ? "subscription" : "unavailable"}
        >
          {badgeText}
        </span>
      ) : null}
      {product.has3d === true ? (
        <span {...model3dBadge} title={texts.model3dLabel}>
          <CubeIcon />
          <span aria-hidden="true">{texts.model3d}</span>
          <span className="sr-only">{texts.model3dLabel}</span>
        </span>
      ) : null}
      <div {...actions}>
        {!product.available ? (
          <button type="button" {...selectButton} disabled>
            {texts.unavailable}
          </button>
        ) : canAddToCart ? (
          <AddToCartButton product={product} onAdd={onAdd} />
        ) : (
          <a {...selectButton} href={href} onClick={trackClick}>
            {product.variantCount > 1 ? texts.chooseOptions : texts.viewProduct}
          </a>
        )}
      </div>
    </li>
  );
}

function StarIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      {...props}
      viewBox="0 0 24 24"
      width="14"
      height="14"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M12 2.5l2.94 5.96 6.58.96-4.76 4.64 1.12 6.55L12 17.52l-5.88 3.09 1.12-6.55L2.48 9.42l6.58-.96z" />
    </svg>
  );
}

function CubeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="12"
      height="12"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
      <path d="m3.3 7 8.7 5 8.7-5" />
      <path d="M12 22V12" />
    </svg>
  );
}

function ChevronDownIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      {...props}
      viewBox="0 0 24 24"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

const BUYER_SORT_KEYS: readonly ProductSortKey[] = [
  "newest",
  "bestselling",
  "price_asc",
  "price_desc",
  "name_asc",
  "name_desc",
];

function sortOptionLabel(key: ProductSortKey, texts: ProductListTexts): string {
  switch (key) {
    case "manual":
      return texts.sortManual;
    case "newest":
      return texts.sortNewest;
    case "updated":
      return texts.sortUpdated;
    case "name_asc":
      return texts.sortNameAsc;
    case "name_desc":
      return texts.sortNameDesc;
    case "price_asc":
      return texts.sortPriceAsc;
    case "price_desc":
      return texts.sortPriceDesc;
    case "bestselling":
      return texts.sortBestselling;
  }
}

const CHIP_CLASS =
  "inline-flex min-h-10 sm:min-h-9 shrink-0 snap-start items-center rounded-full border px-3.5 sm:px-3 text-sm font-medium leading-none whitespace-nowrap cursor-pointer transition-colors motion-reduce:transition-none";

function revealChipOnFocus(event: FocusEvent<HTMLButtonElement>) {
  event.currentTarget.scrollIntoView?.({ inline: "nearest", block: "nearest" });
}

/** Category icon in a chip; hidden when the image fails to load. */
function CategoryChipIcon({ src }: { src: string }) {
  const icon = useSlot("categoryIcon", "shrink-0 object-contain");
  const [failedSrc, setFailedSrc] = useState<string | undefined>(undefined);
  if (failedSrc === src) {
    return null;
  }
  return (
    <img
      {...icon}
      src={src}
      alt=""
      width={20}
      height={20}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      draggable={false}
      ref={(img) => {
        // An error fired before hydration has no listener yet.
        if (img?.complete && img.naturalWidth === 0) {
          setFailedSrc(src);
        }
      }}
      onError={() => setFailedSrc(src)}
    />
  );
}

const noopSubscribe = () => () => {};

/**
 * `false` on the server and during hydration, `true` on every later client
 * render, including a fresh mount after a category switch (no blank frame).
 */
function useMounted(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
}

/**
 * Rich-text intro of the single selected category. Rendered only after
 * mount: the sanitiser needs a DOM, so server HTML never carries it.
 */
function CategoryIntro({ html }: { html: string }) {
  const mounted = useMounted();
  const intro = useSlot("categoryIntro", "bitsnap-products__intro");
  const clean = useMemo(
    () => (mounted ? sanitizeCategoryHtml(html) : ""),
    [mounted, html],
  );
  if (clean === "") {
    return null;
  }
  return <div {...intro} dangerouslySetInnerHTML={{ __html: clean }} />;
}

function CategoryFilterBar({
  categories,
  activeCategory,
  onSelect,
}: {
  categories: readonly PublicCategory[];
  activeCategory: string | undefined;
  onSelect: (category: string | undefined) => void;
}) {
  const { texts } = useListContext();
  const group = useSlot(
    "categories",
    "flex min-w-0 max-w-full flex-1 basis-60 items-center gap-2 overflow-x-auto snap-x snap-proximity py-1 sm:flex-wrap sm:overflow-visible",
  );
  const chip = useSlot("categoryChip", CHIP_CLASS);
  const activeSlugs = parseCategorySlugs(activeCategory);
  const isAll = activeSlugs.length === 0;

  return (
    <div
      {...group}
      role="group"
      aria-label={texts.categoriesLabel}
    >
      <button
        type="button"
        {...chip}
        aria-pressed={isAll}
        data-category=""
        onFocus={revealChipOnFocus}
        onClick={() => onSelect(undefined)}
      >
        <span className="max-w-[14rem] truncate">{texts.allCategories}</span>
      </button>
      {categories.map((cat) => {
        const selected = activeSlugs.includes(cat.slug.trim().toLowerCase());
        return (
          <button
            key={cat.id}
            type="button"
            {...chip}
            aria-pressed={selected}
            data-category={cat.slug}
            onFocus={revealChipOnFocus}
            onClick={() => onSelect(cat.slug)}
          >
            {cat.imageUrl ? <CategoryChipIcon src={cat.imageUrl} /> : null}
            <span className="max-w-[14rem] truncate" title={cat.name}>
              {cat.name}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function SortControl({
  value,
  onChange,
  alignEnd,
}: {
  value: ProductSortKey | undefined;
  onChange: (sort: ProductSortKey | undefined) => void;
  alignEnd: boolean;
}) {
  const { texts } = useListContext();
  const selectId = useId();
  const sortSlot = useSlot(
    "sort",
    cn("inline-flex max-w-full min-w-0 shrink-0 items-center gap-2", alignEnd && "ml-auto"),
  );
  const labelSlot = useSlot("sortLabel", "text-sm font-medium whitespace-nowrap");
  const selectSlot = useSlot(
    "sortSelect",
    "min-h-10 sm:min-h-9 max-w-full min-w-0 appearance-none pl-3 pr-8 text-sm font-medium cursor-pointer transition-colors motion-reduce:transition-none",
  );
  const extraSort =
    value != null && !BUYER_SORT_KEYS.includes(value) ? value : undefined;

  return (
    <div {...sortSlot}>
      <label {...labelSlot} htmlFor={selectId}>
        {texts.sortLabel}
      </label>
      <span className="relative inline-flex max-w-full min-w-0 items-center">
        <select
          id={selectId}
          {...selectSlot}
          value={value ?? ""}
          onChange={(event) => {
            const next = normalizeSortParam(event.target.value);
            onChange(next);
          }}
        >
          <option value="">{texts.sortDefault}</option>
          {BUYER_SORT_KEYS.map((key) => (
            <option key={key} value={key}>
              {sortOptionLabel(key, texts)}
            </option>
          ))}
          {extraSort != null ? (
            <option value={extraSort}>{sortOptionLabel(extraSort, texts)}</option>
          ) : null}
        </select>
        <ChevronDownIcon className="pointer-events-none absolute right-2.5 opacity-70" />
      </span>
    </div>
  );
}

function CatalogToolbar({
  showChips,
  categories,
  activeCategory,
  onCategoryChange,
  showSort,
  activeSort,
  onSortChange,
}: {
  showChips: boolean;
  categories: readonly PublicCategory[];
  activeCategory: string | undefined;
  onCategoryChange: (category: string | undefined) => void;
  showSort: boolean;
  activeSort: ProductSortKey | undefined;
  onSortChange: (sort: ProductSortKey | undefined) => void;
}) {
  const toolbar = useSlot(
    "toolbar",
    "mb-5 flex flex-wrap items-center justify-between gap-3",
  );

  return (
    <div {...toolbar}>
      {showChips ? (
        <CategoryFilterBar
          categories={categories}
          activeCategory={activeCategory}
          onSelect={onCategoryChange}
        />
      ) : null}
      {showSort ? (
        <SortControl
          value={activeSort}
          onChange={onSortChange}
          alignEnd={!showChips}
        />
      ) : null}
    </div>
  );
}

const GRID_CLASS =
  "m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(100%,var(--bitsnap-products-grid-min-width,9rem)),1fr))] gap-5 p-0";

function SkeletonGrid({ count, label }: { count: number; label: string }) {
  const grid = useSlot("grid", GRID_CLASS);
  const skeleton = useSlot("skeleton", "aspect-[3/4] animate-pulse");

  return (
    <div {...grid} role="status" aria-busy="true" aria-label={label}>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} {...skeleton} aria-hidden="true" />
      ))}
    </div>
  );
}

function Pagination({
  page,
  pageCount,
  isLoading,
  onPage,
}: {
  page: number;
  pageCount: number;
  isLoading: boolean;
  onPage: (page: number) => void;
}) {
  const { texts } = useListContext();
  const nav = useSlot(
    "pagination",
    "mt-8 flex items-center justify-center gap-4",
  );
  const button = useSlot("paginationButton", BUTTON_CLASS);
  const indicator = useSlot("pageIndicator", "text-sm");

  return (
    <nav {...nav} aria-label={texts.pagination}>
      <button
        type="button"
        {...button}
        aria-disabled={isLoading || page <= 1}
        onClick={() => {
          if (!isLoading && page > 1) {
            onPage(page - 1);
          }
        }}
      >
        {texts.previousPage}
      </button>
      <span {...indicator} aria-live="polite">
        {fillProductListText(texts.pageOf, { page, pageCount })}
      </span>
      <button
        type="button"
        {...button}
        aria-disabled={isLoading || page >= pageCount}
        onClick={() => {
          if (!isLoading && page < pageCount) {
            onPage(page + 1);
          }
        }}
      >
        {texts.nextPage}
      </button>
    </nav>
  );
}

function ProductListContent({
  options,
  productHref,
  renderItem,
  onAddToCart,
  showCartOnAdd,
  showCategoryFilter,
  showSort,
  showCategoryDescription,
  initialCategories,
  activeCategory,
  activeSort,
  onCategoryChange,
  onSortChange,
}: {
  options: UseProductsOptions;
  productHref: (product: PublicListProduct) => string;
  renderItem?: ProductListProps["renderItem"];
  onAddToCart?: ProductListProps["onAddToCart"];
  showCartOnAdd: boolean;
  showCategoryFilter: boolean;
  showSort: boolean;
  showCategoryDescription: boolean;
  initialCategories?: ProductListProps["initialCategories"];
  activeCategory: string | undefined;
  activeSort: ProductSortKey | undefined;
  onCategoryChange: (category: string | undefined) => void;
  onSortChange: (sort: ProductSortKey | undefined) => void;
}) {
  const { texts } = useListContext();
  const { products, page, pageCount, setPage, isLoading, error, refetch } =
    useProducts(options);

  // The intro follows the category whose products are on screen: while the
  // next category loads, the previous intro (and grid) stay, so the layout
  // moves once, when the new products arrive.
  const [shownCategory, setShownCategory] = useState(activeCategory);
  if (!isLoading && shownCategory !== activeCategory) {
    setShownCategory(activeCategory);
  }
  const shownSlugs = parseCategorySlugs(shownCategory);
  const activeSlugs = parseCategorySlugs(activeCategory);
  const wantsIntro =
    showCategoryDescription &&
    (activeSlugs.length === 1 || shownSlugs.length === 1);

  const { categories } = useCategories({
    projectID: options.projectID,
    host: options.host,
    initialData: initialCategories,
    enabled: showCategoryFilter || wantsIntro,
  });
  const introCategory =
    showCategoryDescription && shownSlugs.length === 1
      ? categories.find(
          (cat) => cat.slug.trim().toLowerCase() === shownSlugs[0],
        )
      : undefined;
  const introHtml = introCategory?.descriptionHtml ?? null;
  const instrument = useInstrumentContext();
  // The search text is never reported, only that the list was searched.
  const listId = options.search?.trim() ? "search" : "catalog";
  const pageSize = clampPageSize(options.pageSize);

  const viewed = useRef(false);
  useEffect(() => {
    if (viewed.current || isLoading || error != null) {
      return;
    }
    viewed.current = true;
    instrument.track("product_list_viewed", {
      list_id: listId,
      item_count: products.length,
    });
  }, [instrument, isLoading, error, listId, products.length]);

  const impressions = useMemo(
    () =>
      createImpressionTracker(({ productIds, positions }) =>
        instrument.track("product_impression", {
          list_id: listId,
          product_ids: productIds,
          positions,
        }),
      ),
    [instrument, listId],
  );
  useEffect(() => () => impressions.destroy(), [impressions]);
  const cardAnalytics = useMemo<CardAnalytics>(
    () => ({
      observe: impressions.observe,
      clicked: (product, position) =>
        instrument.track(
          "product_clicked",
          { list_id: listId, position },
          { product_id: product.id },
        ),
    }),
    [impressions, instrument, listId],
  );

  // After a page change by the user, move focus to the products (the button
  // that was pressed stays where it is, but the content above it changes) and
  // bring them into view once the page has loaded.
  const content = useRef<HTMLDivElement>(null);
  const movedPage = useRef(false);
  const changePage = useCallback(
    (next: number) => {
      movedPage.current = true;
      setPage(next);
    },
    [setPage],
  );
  useEffect(() => {
    if (isLoading || !movedPage.current) {
      return;
    }
    movedPage.current = false;
    content.current?.focus({ preventScroll: true });
    content.current?.scrollIntoView({ block: "start" });
  }, [isLoading]);

  const grid = useSlot("grid", GRID_CLASS);
  const empty = useSlot("emptyState", "py-12 text-center text-sm");
  const errorSlot = useSlot("error", "flex flex-col items-center gap-3 py-12 text-center text-sm");
  const retry = useSlot("retryButton", BUTTON_CLASS);

  const { projectID, host } = options;
  const addFor = useCallback(
    (product: PublicListProduct, href: string) => async () => {
      if (product.quoteOnly === true) {
        // Priced by a quote: the buyer asks for one on the product page.
        throw new Error("bitsnap-react: a quote-only product is not added to the cart");
      }
      if (onAddToCart != null) {
        // The list reports the add itself; a cart helper called inside must not report it again.
        await withCartAnalyticsMuted(() => onAddToCart(product));
        trackProductAdded(instrument, product);
        return;
      }
      await addProductToCart(product, {
        projectID,
        host,
        showCart: showCartOnAdd,
        analytics: instrument,
        url: href,
      });
    },
    [onAddToCart, projectID, host, showCartOnAdd, instrument],
  );

  let body: ReactNode;
  if (isLoading && products.length === 0) {
    body = (
      <SkeletonGrid
        count={Math.min(clampPageSize(options.pageSize), 8)}
        label={texts.loading}
      />
    );
  } else if (error != null) {
    body = (
      <div {...errorSlot} role="alert">
        <p>{texts.error}</p>
        <button type="button" {...retry} onClick={refetch}>
          {texts.retry}
        </button>
      </div>
    );
  } else if (products.length === 0) {
    body = <p {...empty}>{texts.empty}</p>;
  } else {
    body = (
      <ul
        {...grid}
        aria-busy={isLoading || undefined}
        className={cn(grid.className, isLoading && "opacity-60")}
      >
        {products.map((product, index) => {
          const href = productHref(product);
          return (
            <ProductCard
              key={product.id}
              product={product}
              position={(page - 1) * pageSize + index}
              href={href}
              onAdd={addFor(product, href)}
              renderItem={renderItem}
            />
          );
        })}
      </ul>
    );
  }

  const showChips = showCategoryFilter && categories.length > 0;
  const showToolbar = showChips || showSort;

  return (
    <CardAnalyticsContext.Provider value={cardAnalytics}>
      <div
        ref={content}
        tabIndex={-1}
        className="p-1 outline-none scroll-mt-4"
      >
        {showToolbar ? (
          <CatalogToolbar
            showChips={showChips}
            categories={categories}
            activeCategory={activeCategory}
            onCategoryChange={onCategoryChange}
            showSort={showSort}
            activeSort={activeSort}
            onSortChange={onSortChange}
          />
        ) : null}
        {introHtml != null ? (
          <CategoryIntro key={introCategory?.id} html={introHtml} />
        ) : null}
        {body}
        {pageCount > 1 && error == null ? (
          <Pagination
            page={page}
            pageCount={pageCount}
            isLoading={isLoading}
            onPage={changePage}
          />
        ) : null}
      </div>
    </CardAnalyticsContext.Provider>
  );
}

const defaultProductHref = (product: PublicListProduct) =>
  `/p/${encodeURIComponent(product.uniqueSlug)}`;

/**
 * Responsive grid of the shop's products with pagination, loading, empty and
 * error states. Cards link to the product page and can add to the cart.
 *
 * ```tsx
 * <ProductList projectID="…" locale="pl-PL" initialData={firstPage} />
 * ```
 *
 * It renders on the server: pass `initialData` (the first page, fetched on the
 * server) to have the products in the HTML; without it the server renders the
 * loading skeleton and the browser fetches the first page.
 */
export function ProductList(props: ProductListProps) {
  const hasCategoryProp = "category" in props;
  const hasSortProp = "sort" in props;
  const {
    productHref = defaultProductHref,
    appearance,
    texts,
    renderItem,
    onAddToCart,
    showCartOnAdd = true,
    showCategoryFilter = false,
    showSort = false,
    showCategoryDescription = true,
    initialCategories,
    onCategoryChange,
    onSortChange,
    className,
    analytics,
    category,
    sort,
    ...restOptions
  } = props;

  const isCategoryControlled = hasCategoryProp && onCategoryChange != null;
  const isSortControlled = hasSortProp && onSortChange != null;
  const propCategory = normalizeCategoryParam(category);
  const propSort = normalizeSortParam(sort);

  const [internalCategory, setInternalCategory] = useState<string | undefined>(
    propCategory,
  );
  const [prevCategoryProp, setPrevCategoryProp] = useState(propCategory);
  if (!isCategoryControlled && propCategory !== prevCategoryProp) {
    setPrevCategoryProp(propCategory);
    setInternalCategory(propCategory);
  }

  const [internalSort, setInternalSort] = useState<ProductSortKey | undefined>(
    propSort,
  );
  const [prevSortProp, setPrevSortProp] = useState(propSort);
  if (!isSortControlled && propSort !== prevSortProp) {
    setPrevSortProp(propSort);
    setInternalSort(propSort);
  }

  const activeCategory = isCategoryControlled ? propCategory : internalCategory;
  const activeSort = isSortControlled ? propSort : internalSort;

  const handleCategoryChange = useCallback(
    (next: string | undefined) => {
      if (!isCategoryControlled) {
        setInternalCategory(next);
      }
      onCategoryChange?.(next);
    },
    [isCategoryControlled, onCategoryChange],
  );

  const handleSortChange = useCallback(
    (next: ProductSortKey | undefined) => {
      if (!isSortControlled) {
        setInternalSort(next);
      }
      onSortChange?.(next);
    },
    [isSortControlled, onSortChange],
  );

  const options: UseProductsOptions = {
    ...restOptions,
    category: activeCategory,
    sort: activeSort,
  };

  const showRating = options.showRating === true;
  const instrument: Instrument = useInstrument(
    options.projectID,
    analytics,
    "catalog",
  );
  const locale = options.locale ?? DEFAULT_LOCALE;
  const resolvedAppearance = useMemo(
    () => resolveProductListAppearance(appearance),
    [appearance],
  );
  const resolvedTexts = useMemo(
    () => resolveProductListTexts(locale, texts),
    [locale, texts],
  );
  const context = useMemo(
    () => ({
      appearance: resolvedAppearance,
      texts: resolvedTexts,
      locale,
      showRating,
    }),
    [resolvedAppearance, resolvedTexts, locale, showRating],
  );
  const root = getProductListSlotAppearance(resolvedAppearance, "root");

  return (
    <InstrumentProvider value={instrument}>
    <ProductListContext.Provider value={context}>
      <div
        data-bitsnap-products="root"
        data-bitsnap-products-slot="root"
        className={cn(
          "bitsnap-react",
          resolvedAppearance.boundaryClassName,
          className,
          root?.className,
        )}
        style={
          { ...resolvedAppearance.boundaryStyle, ...root?.style } as CSSProperties
        }
      >
        <ProductListContent
          options={options}
          productHref={productHref}
          renderItem={renderItem}
          onAddToCart={onAddToCart}
          showCartOnAdd={showCartOnAdd}
          showCategoryFilter={showCategoryFilter}
          showSort={showSort}
          showCategoryDescription={showCategoryDescription}
          initialCategories={initialCategories}
          activeCategory={activeCategory}
          activeSort={activeSort}
          onCategoryChange={handleCategoryChange}
          onSortChange={handleSortChange}
        />
      </div>
    </ProductListContext.Provider>
    </InstrumentProvider>
  );
}
