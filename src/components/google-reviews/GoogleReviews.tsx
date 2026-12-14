import { useId, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import { DEFAULT_LOCALE } from "../checkout/locale";
import { formatAverageRating, formatReviewDate } from "../testimonials/format";
import {
  getGoogleReviewsSlotAppearance,
  resolveGoogleReviewsAppearance,
  type GoogleReviewsAppearance,
  type GoogleReviewsSlotName,
  type ResolvedGoogleReviewsAppearance,
} from "./appearance";
import type { GoogleReview, GoogleReviewsData } from "./fetch";
import {
  fillGoogleReviewsText,
  formatGoogleReviewCount,
  resolveGoogleReviewsTexts,
  type GoogleReviewsTexts,
} from "./texts";
import { useGoogleReviews, type UseGoogleReviewsOptions } from "./useGoogleReviews";

export type GoogleReviewsProps = UseGoogleReviewsOptions & {
  /** `"pl"` (default) or `"en"`; any `en-*` locale is English. Also formats dates and numbers. */
  locale?: string;
  /** Show the owner's replies under the reviews. Defaults to `true`. */
  showReplies?: boolean;
  appearance?: GoogleReviewsAppearance;
  /** Text overrides, applied whatever the locale. */
  texts?: Partial<GoogleReviewsTexts>;
  /** Class of the root `<section>`. */
  className?: string;
};

function cx(...parts: Array<string | false | null | undefined>): string | undefined {
  const value = parts.filter(Boolean).join(" ");
  return value === "" ? undefined : value;
}

type Slot = (name: GoogleReviewsSlotName, className: string) => {
  "data-bitsnap-google-reviews-slot": GoogleReviewsSlotName;
  className: string | undefined;
  style: CSSProperties | undefined;
};

function slotsOf(appearance: ResolvedGoogleReviewsAppearance): Slot {
  return (name, className) => {
    const override = getGoogleReviewsSlotAppearance(appearance, name);
    return {
      "data-bitsnap-google-reviews-slot": name,
      className: cx(className, override?.className),
      style: override?.style,
    };
  };
}

const STAR_PATH =
  "M12 2.5l2.94 5.96 6.58.96-4.76 4.64 1.12 6.55L12 17.52l-5.88 3.09 1.12-6.55L2.48 9.42l6.58-.96z";

function StarRow() {
  return (
    <>
      {[0, 1, 2, 3, 4].map((i) => (
        <svg key={i} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d={STAR_PATH} />
        </svg>
      ))}
    </>
  );
}

/** Five stars filled to `value` (0 to 5), read as `label`. */
function Stars({ value, label, slot }: { value: number; label: string; slot: Slot }) {
  const percent = Math.max(0, Math.min(100, (value / 5) * 100));
  return (
    <span {...slot("stars", "bgr-stars")} role="img" aria-label={label}>
      <span className="bgr-stars-empty" aria-hidden="true">
        <StarRow />
      </span>
      <span className="bgr-stars-fill" aria-hidden="true" style={{ width: `${percent}%` }}>
        <StarRow />
      </span>
    </span>
  );
}

function PersonIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="bgr-avatar-icon">
      <circle cx="12" cy="8.5" r="3.5" />
      <path d="M5 19.5c1.2-3.3 3.9-5 7-5s5.8 1.7 7 5" />
    </svg>
  );
}

function ExternalIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="bgr-link-icon">
      <path d="M14 5h5v5M19 5l-8 8M17 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h4" />
    </svg>
  );
}

/** The author's photo, or their initial when there is none or it fails to load. */
function Avatar({ review, slot }: { review: GoogleReview; slot: Slot }) {
  const [failed, setFailed] = useState(false);
  const props = slot("avatar", "bgr-avatar");
  if (!review.isAnonymous && review.authorPhotoUrl != null && !failed) {
    return (
      <img
        {...props}
        src={review.authorPhotoUrl}
        alt=""
        width={40}
        height={40}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
      />
    );
  }
  const initial = review.isAnonymous ? "" : Array.from(review.authorName.trim())[0]?.toLocaleUpperCase() ?? "";
  return (
    <span {...props} aria-hidden="true">
      {initial !== "" ? initial : <PersonIcon />}
    </span>
  );
}

/**
 * Comments longer than this are cut after a few lines with "Pokaż więcej", so
 * one long review does not stretch the whole grid row. A character count (not
 * a measurement) keeps the server HTML and the first browser render equal.
 */
const GOOGLE_REVIEWS_CLAMP_CHARS = 280;

function Comment({ text, texts, slot }: { text: string; texts: GoogleReviewsTexts; slot: Slot }) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const long = text.length > GOOGLE_REVIEWS_CLAMP_CHARS;
  return (
    <>
      <p {...slot("comment", "bgr-comment")} id={id} data-clamped={long && !expanded ? "" : undefined}>
        {text}
      </p>
      {long ? (
        <button
          type="button"
          {...slot("commentToggle", "bgr-toggle")}
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? texts.showLess : texts.showMore}
        </button>
      ) : null}
    </>
  );
}

function authorOf(review: GoogleReview, texts: GoogleReviewsTexts): string {
  return review.isAnonymous ? texts.anonymous : review.authorName.trim() || texts.anonymous;
}

function Card({
  review,
  showReply,
  texts,
  locale,
  slot,
}: {
  review: GoogleReview;
  showReply: boolean;
  texts: GoogleReviewsTexts;
  locale: string;
  slot: Slot;
}) {
  // Google shows when a review was last edited.
  const when = Number.isFinite(Date.parse(review.updateTime)) ? review.updateTime : review.createTime;
  const date = formatReviewDate(when, locale);
  return (
    <li {...slot("card", "bgr-card")}>
      <div className="bgr-byline">
        <Avatar review={review} slot={slot} />
        <div className="bgr-byline-text">
          <span {...slot("author", "bgr-author")}>{authorOf(review, texts)}</span>
          {date !== "" ? (
            <time {...slot("date", "bgr-date")} dateTime={when}>
              {date}
            </time>
          ) : null}
        </div>
      </div>
      {review.starRating >= 1 ? (
        <Stars
          value={review.starRating}
          label={fillGoogleReviewsText(texts.ratingLabel, { rating: review.starRating })}
          slot={slot}
        />
      ) : null}
      {review.comment.trim() !== "" ? <Comment text={review.comment.trim()} texts={texts} slot={slot} /> : null}
      {showReply && review.reply != null ? (
        <div {...slot("reply", "bgr-reply")}>
          <p {...slot("replyLabel", "bgr-reply-label")}>{texts.ownerReply}</p>
          <p {...slot("replyComment", "bgr-reply-comment")}>{review.reply.comment.trim()}</p>
        </div>
      ) : null}
    </li>
  );
}

function Block({
  data,
  showReplies,
  texts,
  locale,
  slot,
  headingId,
}: {
  data: GoogleReviewsData;
  showReplies: boolean;
  texts: GoogleReviewsTexts;
  locale: string;
  slot: Slot;
  headingId: string;
}) {
  const average = data.averageRating != null ? formatAverageRating(data.averageRating, locale) : null;
  const total = data.totalReviewCount;
  return (
    <>
      <div {...slot("header", "bgr-header")}>
        <div className="bgr-title">
          <h2 {...slot("heading", "bgr-heading")} id={headingId}>
            {texts.heading}
          </h2>
          {average != null || total != null ? (
            <p {...slot("summary", "bgr-summary")}>
              {average != null && data.averageRating != null ? (
                <>
                  <span {...slot("average", "bgr-average")} aria-hidden="true">
                    {average}
                  </span>
                  <Stars
                    value={data.averageRating}
                    label={fillGoogleReviewsText(texts.averageLabel, { average })}
                    slot={slot}
                  />
                </>
              ) : null}
              {total != null ? (
                <span {...slot("count", "bgr-count")}>{formatGoogleReviewCount(total, locale, texts)}</span>
              ) : null}
            </p>
          ) : null}
        </div>
        {data.mapsUri != null ? (
          <a
            {...slot("mapsLink", "bgr-link")}
            href={data.mapsUri}
            target="_blank"
            rel="noopener noreferrer"
          >
            {texts.mapsLink}
            <ExternalIcon />
            <span className="bgr-sr-only"> {texts.opensInNewTab}</span>
          </a>
        ) : null}
      </div>
      {data.reviews.length > 0 ? (
        <ul {...slot("list", "bgr-list")}>
          {data.reviews.map((review) => (
            <Card
              key={review.reviewID}
              review={review}
              showReply={showReplies}
              texts={texts}
              locale={locale}
              slot={slot}
            />
          ))}
        </ul>
      ) : null}
    </>
  );
}

/**
 * A shop's Google reviews in their own clearly attributed block: "Opinie z
 * Google", the average and count from Google, "Zobacz w Google", and the
 * newest reviews with the owner's replies.
 *
 * ```tsx
 * <GoogleReviews projectID="…" initialData={fromServer} />
 * ```
 *
 * Renders nothing while loading, when there is nothing to show (`null`), or on
 * an error. Pass `initialData` (fetched on the server with
 * `fetchGoogleReviews`) to have the reviews in the server HTML with no request
 * and no layout shift. Load `bitsnap-react/google-reviews.css` (or
 * `bitsnap-react/dist/index.css`, which contains it).
 */
export function GoogleReviews(props: GoogleReviewsProps) {
  const { locale: localeProp, showReplies = true, appearance, texts, className, ...options } = props;
  const locale = localeProp?.trim() || DEFAULT_LOCALE;
  const headingId = useId();
  const resolvedAppearance = useMemo(() => resolveGoogleReviewsAppearance(appearance), [appearance]);
  const resolvedTexts = useMemo(() => resolveGoogleReviewsTexts(locale, texts), [locale, texts]);
  const slot = useMemo(() => slotsOf(resolvedAppearance), [resolvedAppearance]);
  const { googleReviews } = useGoogleReviews(options);

  // Nothing to show, still loading, or failed: no block at all (an empty
  // "Opinie z Google" frame would be worse than none).
  if (
    googleReviews == null ||
    (googleReviews.reviews.length === 0 &&
      googleReviews.averageRating == null &&
      !googleReviews.totalReviewCount)
  ) {
    return null;
  }

  const root = getGoogleReviewsSlotAppearance(resolvedAppearance, "root");
  return (
    <section
      data-bitsnap-google-reviews="root"
      data-bitsnap-google-reviews-slot="root"
      data-bitsnap-google-reviews-theme={resolvedAppearance.theme}
      aria-labelledby={headingId}
      className={cx("bgr-root", "ph-no-capture", className, root?.className)}
      style={{ ...resolvedAppearance.boundaryStyle, ...root?.style } as CSSProperties}
    >
      <Block
        data={googleReviews}
        showReplies={showReplies}
        texts={resolvedTexts}
        locale={locale}
        slot={slot}
        headingId={headingId}
      />
    </section>
  );
}
