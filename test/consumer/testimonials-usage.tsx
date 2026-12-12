import {
  fetchShopTestimonials,
  SHOP_TESTIMONIALS_SLOT_NAMES,
  ShopTestimonials,
  ShopTestimonialsError,
  useShopTestimonials,
  type ShopTestimonial,
  type ShopTestimonialsAppearance,
  type ShopTestimonialsProps,
  type ShopTestimonialsResponse,
  type ShopTestimonialsTexts,
} from "bitsnap-react";
import { ShopTestimonials as CatalogShopTestimonials } from "bitsnap-react/catalog";

/** Consumer fixture for the ShopTestimonials API of this package. */

const appearance: ShopTestimonialsAppearance = {
  theme: "dark",
  tokens: { ratingStar: "#f59e0b", radius: "12px" },
  elements: { card: { className: "review-card" } },
};

const texts: Partial<ShopTestimonialsTexts> = { showMore: "Więcej opinii" };

export async function loadReviews(projectID: string): Promise<ShopTestimonialsResponse> {
  try {
    return await fetchShopTestimonials({ projectID, host: "https://bitsnap.pl", limit: 6, offset: 0 });
  } catch (error) {
    if (error instanceof ShopTestimonialsError && error.status === 429) {
      void error.retryAfter;
    }
    throw error;
  }
}

export function Reviews({ initialData }: { initialData: ShopTestimonialsResponse }) {
  const props: ShopTestimonialsProps = {
    projectID: "PROJECT_ID",
    locale: "pl",
    limit: 6,
    productID: "PRODUCT_ID",
    initialData,
    appearance,
    texts,
    renderEmpty: (t) => <p>{t.empty}</p>,
    renderItem: (review: ShopTestimonial, context) => (
      <p>
        {context.author} {context.ratingLabel} {review.message}
      </p>
    ),
  };
  void SHOP_TESTIMONIALS_SLOT_NAMES;
  return (
    <>
      <ShopTestimonials {...props} />
      <CatalogShopTestimonials projectID="PROJECT_ID" host="" />
    </>
  );
}

export function Count() {
  const { totalCount, hasMore, loadMore } = useShopTestimonials({ projectID: "PROJECT_ID" });
  return (
    <button type="button" disabled={!hasMore} onClick={loadMore}>
      {totalCount}
    </button>
  );
}
