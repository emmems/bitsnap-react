import {
  fetchGoogleReviews,
  GOOGLE_REVIEWS_SLOT_NAMES,
  GoogleReviews,
  GoogleReviewsError,
  useGoogleReviews,
  type GoogleReview,
  type GoogleReviewsAppearance,
  type GoogleReviewsData,
  type GoogleReviewsProps,
  type GoogleReviewsTexts,
} from "bitsnap-react";
import { GoogleReviews as CatalogGoogleReviews } from "bitsnap-react/catalog";

/** Consumer fixture for the GoogleReviews API of this package. */

const appearance: GoogleReviewsAppearance = {
  theme: "dark",
  tokens: { ratingStar: "#f59e0b", radius: "12px", link: "#2563eb" },
  elements: { card: { className: "google-card" } },
};

const texts: Partial<GoogleReviewsTexts> = { mapsLink: "Wszystkie opinie w Google" };

export async function loadGoogleReviews(projectID: string): Promise<GoogleReviewsData | null> {
  try {
    return await fetchGoogleReviews({ projectID, host: "https://bitsnap.pl", limit: 10 });
  } catch (error) {
    if (error instanceof GoogleReviewsError && error.status === 429) {
      void error.retryAfter;
    }
    return null;
  }
}

export function Reviews({ initialData }: { initialData: GoogleReviewsData | null }) {
  const props: GoogleReviewsProps = {
    projectID: "PROJECT_ID",
    locale: "pl",
    limit: 10,
    showReplies: false,
    initialData,
    appearance,
    texts,
    className: "my-google-reviews",
  };
  void GOOGLE_REVIEWS_SLOT_NAMES;
  return (
    <>
      <GoogleReviews {...props} />
      <CatalogGoogleReviews projectID="PROJECT_ID" host="" />
    </>
  );
}

export function Average() {
  const { googleReviews, isLoading } = useGoogleReviews({ projectID: "PROJECT_ID" });
  const first: GoogleReview | undefined = googleReviews?.reviews[0];
  return <span>{isLoading ? "…" : `${googleReviews?.averageRating ?? "-"} ${first?.authorName ?? ""}`}</span>;
}
