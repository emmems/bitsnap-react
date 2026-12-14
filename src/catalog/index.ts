/**
 * `bitsnap-react/catalog` subpath: the product list, the shop reviews
 * (`ShopTestimonials`), the Google reviews (`GoogleReviews`) and their hooks
 * without the
 * checkout. The "Add to cart" button loads the checkout lazily on its first
 * click; pass `onAddToCart` to the list to avoid loading it at all.
 */
export * from "../components/products";
export * from "../components/testimonials";
export * from "../components/google-reviews";
