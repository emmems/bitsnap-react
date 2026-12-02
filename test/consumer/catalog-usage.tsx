import {
  fetchCategories,
  PRODUCT_SORT_KEYS,
  ProductList,
  ProductListError,
  useCategories,
  useProducts,
  type ProductListAppearance,
  type ProductSortKey,
  type PublicCategory,
  type PublicCategoryList,
  type PublicCategoryRef,
  type PublicListBadge,
  type ProductBadgeTone,
} from "bitsnap-react";
import {
  fetchCategories as fetchCatalogCategories,
  ProductList as CatalogProductList,
  ProductListError as CatalogProductListError,
  useCategories as useCatalogCategories,
  type ProductListProps,
  type ProductListTexts,
  type PublicListProduct,
} from "bitsnap-react/catalog";
import type { BitsnapModels } from "bitsnap-react/models";

/** Consumer fixture for the product list API of this package. */

const appearance: ProductListAppearance = {
  theme: "light",
  tokens: { buttonBackground: "#111827" },
  elements: { card: { className: "shop-card" } },
};

const texts: Partial<ProductListTexts> = { addToCart: "Buy" };

const model: BitsnapModels.PublicListProduct = {} as PublicListProduct;
const rating: BitsnapModels.PublicListProductRating | undefined = model.rating;
void rating?.average;

// `rating` is an optional key of exactly `{ average, count } | undefined`
// (the `.catch(undefined)` that drops a bad rating must not widen it).
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
const ratingType: Equals<
  BitsnapModels.PublicListProduct["rating"],
  { average: number; count: number } | undefined
> = true;
const ratingKeyIsOptional: {} extends Pick<BitsnapModels.PublicListProduct, "rating">
  ? true
  : false = true;
const categoriesType: Equals<
  BitsnapModels.PublicListProduct["categories"],
  PublicCategoryRef[] | undefined
> = true;
const categoriesKeyIsOptional: {} extends Pick<BitsnapModels.PublicListProduct, "categories">
  ? true
  : false = true;
const sortKeyCheck: ProductSortKey = PRODUCT_SORT_KEYS[0];
const defaultSortType: Equals<
  BitsnapModels.PublicCategory["defaultSort"],
  ProductSortKey
> = true;
const categoryImageType: Equals<BitsnapModels.PublicCategory["imageUrl"], string | null> = true;
const categoryHtmlType: Equals<
  BitsnapModels.PublicCategory["descriptionHtml"],
  string | null
> = true;
const badgesType: Equals<
  BitsnapModels.PublicListProduct["badges"],
  PublicListBadge[] | undefined
> = true;
const badgesKeyIsOptional: {} extends Pick<BitsnapModels.PublicListProduct, "badges">
  ? true
  : false = true;
const badgeTone: ProductBadgeTone | undefined = model.badges?.[0]?.tone;
const futureBadge: PublicListBadge = { key: "bestseller", label: "Hit", tone: "neutral", kind: "manual" };
void badgesType;
void badgesKeyIsOptional;
void badgeTone;
void futureBadge;
void categoryImageType;
void categoryHtmlType;
const listError: ProductListError = new CatalogProductListError(
  "Bad request",
  400,
  "invalid_category",
);
const listErrorCode: string | undefined = listError.code;
const listErrorStatus: number | undefined = listError.status;
void ratingType;
void ratingKeyIsOptional;
void categoriesType;
void categoriesKeyIsOptional;
void sortKeyCheck;
void defaultSortType;
void listErrorCode;
void listErrorStatus;
void fetchCategories;
void fetchCatalogCategories;

export function Catalog(props: Partial<ProductListProps>) {
  const { products, totalCount, page, pageCount, setPage, isLoading, error, refetch } =
    useProducts({
      projectID: "project",
      pageSize: 12,
      search: "shirt",
      category: ["books", "courses"],
      sort: "price_asc",
    });
  const categoriesState = useCategories({ projectID: "project" });
  const catalogCategoriesState = useCatalogCategories({
    projectID: "project",
    initialData: { items: [] } satisfies PublicCategoryList,
  });
  const firstCategory: PublicCategory | undefined = categoriesState.categories[0];
  void firstCategory;
  void catalogCategoriesState;

  return (
    <>
      <ProductList
        projectID="project"
        locale="en-US"
        appearance={appearance}
        texts={texts}
        showCategoryFilter
        showSort
        category="books"
        sort="newest"
        initialCategories={categoriesState.categories}
        onCategoryChange={(slug) => void slug}
        onSortChange={(nextSort) => void nextSort}
        productHref={(product) => `/shop/${product.uniqueSlug}`}
        onAddToCart={async (product) => {
          void product.id;
        }}
        renderItem={(product, context) => <a href={context.href} data-badges={context.badges.length}>{product.name}</a>}
      />
      <CatalogProductList projectID="project" showRating appearance={{ tokens: { ratingStar: "#d97706" } }} {...props} />
      <CatalogProductList
        projectID="project"
        category="books"
        showCategoryDescription={false}
        appearance={{ tokens: { categoryIconSize: "1rem" }, elements: { categoryIntro: { className: "prose" }, categoryIcon: { className: "rounded" } } }}
        initialCategories={[
          { id: "c1", slug: "books", name: "Books", description: null, defaultSort: "manual", productCount: 1 },
        ]}
      />
      <button onClick={() => setPage(page + 1)} disabled={isLoading || page >= pageCount}>
        {products.length} / {totalCount} {error?.message} {model.name}
        <span onClick={refetch} />
      </button>
    </>
  );
}
