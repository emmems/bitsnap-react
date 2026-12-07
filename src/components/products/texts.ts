import {
  lookupText,
  resolveTexts,
  type LocaleTables,
} from "@/src/lib/texts";

/**
 * Every string `ProductList` renders. Pass a partial object through the
 * `texts` prop to override any of them, whatever the locale. Placeholders
 * are filled by the component: `{price}`, `{page}`, `{pageCount}`, and for
 * the rating `{average}` (formatted average), `{count}` (number of reviews)
 * and `{reviews}` (in `ratingLabel`: the filled `reviews*` text, "12 opinii").
 */
export type ProductListTexts = {
  /** "Add to cart" button of products that can be bought straight from the list. */
  addToCart: string;
  /** Button label while the product is being added. */
  addingToCart: string;
  /** Button label after the product was added. */
  addedToCart: string;
  /** Message shown when adding to the cart failed. */
  addToCartError: string;
  /** Link of products with variants, to pick one on the product page. */
  chooseOptions: string;
  /** Link of products that cannot be added from the list (subscriptions). */
  viewProduct: string;
  /** Label of products that are out of stock. */
  unavailable: string;
  /** Badge of subscription products. */
  subscription: string;
  /** Badge of products with a 3D model. */
  model3d: string;
  /** Screen reader label of the 3D badge. */
  model3dLabel: string;
  /** Price of products whose variants differ in price. `{price}` is the lowest one. */
  priceFrom: string;
  /**
   * Screen reader label of the struck-through regular price. Since 1.39.0
   * the built-in card reads `lowestPriceCaption` before the struck price
   * instead; this text stays for `renderItem`.
   */
  originalPrice: string;
  /**
   * Caption under the price of a discounted card: the struck price is the
   * lowest price of the 30 days before the discount (Omnibus). Since 1.39.0.
   */
  lowestPriceCaption: string;
  /**
   * Screen reader text of the `sale` badge ("-25%"); `{percent}` is the
   * whole percent. A timed sale appends the server-localized end date.
   * The price line already reads what the discount is
   * measured against (`lowestPriceCaption`). Since 1.39.0.
   */
  saleBadgeDescription: string;
  /** Shown instead of the price of products priced by a quote (3D prints, services). */
  quote: string;
  /**
   * Screen reader label of a card's rating (`showRating`). `{average}` is the
   * formatted average and `{reviews}` one of the `reviews*` texts.
   */
  ratingLabel: string;
  /**
   * Number of reviews by plural form (`Intl.PluralRules`); `{count}` is filled
   * in. English uses `reviewsOne` and `reviewsOther`; Polish also `reviewsFew`
   * ("2 opinie") and `reviewsMany` ("5 opinii").
   */
  reviewsOne: string;
  reviewsFew: string;
  reviewsMany: string;
  reviewsOther: string;
  /** Accessible label of the loading skeleton. */
  loading: string;
  /** Shown when the shop has no products (or none matches the search). */
  empty: string;
  /** Shown when the products could not be loaded. */
  error: string;
  /** Retry button of the error state. */
  retry: string;
  /** Accessible label of the pagination. */
  pagination: string;
  previousPage: string;
  nextPage: string;
  /** Page indicator. `{page}` and `{pageCount}` are filled in. */
  pageOf: string;
  /** Accessible label of the category filter group (`showCategoryFilter`). */
  categoriesLabel: string;
  /** Label of the "all products" chip in the category filter. */
  allCategories: string;
  /** Visible label of the sort selector (`showSort`). */
  sortLabel: string;
  /** Option for the shop / category default order (no `sort` query param). */
  sortDefault: string;
  /** Option label for `manual` sort. */
  sortManual: string;
  /** Option label for `newest` sort. */
  sortNewest: string;
  /** Option label for `updated` sort. */
  sortUpdated: string;
  /** Option label for `name_asc` sort. */
  sortNameAsc: string;
  /** Option label for `name_desc` sort. */
  sortNameDesc: string;
  /** Option label for `price_asc` sort. */
  sortPriceAsc: string;
  /** Option label for `price_desc` sort. */
  sortPriceDesc: string;
  /** Option label for `bestselling` sort. */
  sortBestselling: string;
};

export type ProductListTextKey = keyof ProductListTexts;

export const PRODUCT_LIST_TEXT_TABLES: LocaleTables<ProductListTextKey> = {
  en: {
    addToCart: "Add to cart",
    addingToCart: "Adding…",
    addedToCart: "Added to cart",
    addToCartError: "Could not add to the cart. Try again.",
    chooseOptions: "Choose",
    viewProduct: "View",
    unavailable: "Unavailable",
    subscription: "Subscription",
    model3d: "3D",
    model3dLabel: "3D model",
    priceFrom: "from {price}",
    originalPrice: "Original price",
    lowestPriceCaption: "Lowest price in the 30 days before the discount",
    saleBadgeDescription: "{percent}% off",
    quote: "Get a quote",
    ratingLabel: "Rated {average} out of 5, {reviews}",
    reviewsOne: "{count} review",
    reviewsFew: "{count} reviews",
    reviewsMany: "{count} reviews",
    reviewsOther: "{count} reviews",
    loading: "Loading products",
    empty: "There are no products to show.",
    error: "Could not load the products.",
    retry: "Try again",
    pagination: "Pagination",
    previousPage: "Previous",
    nextPage: "Next",
    pageOf: "Page {page} of {pageCount}",
    categoriesLabel: "Product categories",
    allCategories: "All",
    sortLabel: "Sort",
    sortDefault: "Default",
    sortManual: "Manual order",
    sortNewest: "Newest",
    sortUpdated: "Recently updated",
    sortNameAsc: "Name: A–Z",
    sortNameDesc: "Name: Z–A",
    sortPriceAsc: "Price: low to high",
    sortPriceDesc: "Price: high to low",
    sortBestselling: "Bestselling",
  },
  pl: {
    addToCart: "Dodaj do koszyka",
    addingToCart: "Dodawanie…",
    addedToCart: "Dodano do koszyka",
    addToCartError: "Nie udało się dodać do koszyka. Spróbuj ponownie.",
    chooseOptions: "Wybierz",
    viewProduct: "Zobacz",
    unavailable: "Niedostępny",
    subscription: "Subskrypcja",
    model3d: "3D",
    model3dLabel: "Model 3D",
    priceFrom: "od {price}",
    originalPrice: "Cena przed obniżką",
    lowestPriceCaption: "Najniższa cena z 30 dni przed obniżką",
    saleBadgeDescription: "Obniżka {percent}%",
    quote: "Wyceń",
    ratingLabel: "Ocena {average} na 5, {reviews}",
    reviewsOne: "{count} opinia",
    reviewsFew: "{count} opinie",
    reviewsMany: "{count} opinii",
    reviewsOther: "{count} opinii",
    loading: "Ładowanie produktów",
    empty: "Brak produktów do wyświetlenia.",
    error: "Nie udało się załadować produktów.",
    retry: "Spróbuj ponownie",
    pagination: "Paginacja",
    previousPage: "Poprzednia",
    nextPage: "Następna",
    pageOf: "Strona {page} z {pageCount}",
    categoriesLabel: "Kategorie produktów",
    allCategories: "Wszystkie",
    sortLabel: "Sortuj",
    sortDefault: "Domyślne",
    sortManual: "Kolejność ręczna",
    sortNewest: "Najnowsze",
    sortUpdated: "Ostatnio edytowane",
    sortNameAsc: "Nazwa: A–Z",
    sortNameDesc: "Nazwa: Z–A",
    sortPriceAsc: "Cena: od najniższej",
    sortPriceDesc: "Cena: od najwyższej",
    sortBestselling: "Najlepiej sprzedające",
  },
};

/** Default texts for a locale merged with the caller overrides. */
export function resolveProductListTexts(
  locale: string,
  overrides?: Partial<ProductListTexts>,
): ProductListTexts {
  return resolveTexts(PRODUCT_LIST_TEXT_TABLES, locale, overrides);
}

export function getProductListText(
  key: ProductListTextKey,
  locale: string,
  overrides?: Partial<ProductListTexts>,
): string {
  return lookupText(resolveProductListTexts(locale, overrides), key);
}

/** Replaces `{name}` placeholders. Unknown placeholders stay untouched. */
export function fillProductListText(
  text: string,
  values: Record<string, string | number>,
): string {
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match,
  );
}
