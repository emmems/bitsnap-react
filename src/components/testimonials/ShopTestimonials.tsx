import { createContext, useCallback, useContext, useEffect, useId, useMemo, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { DEFAULT_LOCALE } from "../checkout/locale";
import {
  getShopTestimonialsSlotAppearance,
  resolveShopTestimonialsAppearance,
  type ResolvedShopTestimonialsAppearance,
  type ShopTestimonialsAppearance,
  type ShopTestimonialsSlotName,
} from "./appearance";
import { clampTestimonialsPageSize, type ShopTestimonial, type ShopTestimonialsSummary } from "./fetch";
import { formatAverageRating, formatReviewCount, formatReviewDate } from "./format";
import { Lightbox } from "./Lightbox";
import {
  fillShopTestimonialsText,
  resolveShopTestimonialsTexts,
  type ShopTestimonialsTexts,
} from "./texts";
import { useShopTestimonials, type UseShopTestimonialsOptions } from "./useShopTestimonials";

/** What `renderHeader` gets. */
export type ShopTestimonialsHeaderContext = {
  summary: ShopTestimonialsSummary | undefined;
  /** Reviews matching the filter. */
  totalCount: number;
  /** Average with one decimal for the locale ("4,8"); `null` when hidden (no reviews). */
  average: string | null;
  /** "12 opinii" / "12 reviews" of `summary.count`. */
  countText: string;
  texts: ShopTestimonialsTexts;
  locale: string;
};

/** What `renderItem` gets next to the review. */
export type ShopTestimonialsItemContext = {
  /** "Anonim" for anonymous reviews (the `anonymous` text), the buyer's name otherwise. */
  author: string;
  /** Date formatted for the locale. */
  date: string;
  /** "5 z 5"; `null` for a review without stars. */
  ratingLabel: string | null;
  /** Opens the photo viewer at a photo of `testimonial.images`. */
  openPhoto: (index: number) => void;
  texts: ShopTestimonialsTexts;
  locale: string;
};

/** What `renderError` gets. */
export type ShopTestimonialsErrorContext = {
  error: Error;
  retry: () => void;
  texts: ShopTestimonialsTexts;
};

export type ShopTestimonialsProps = UseShopTestimonialsOptions & {
  /** `"pl"` (default) or `"en"`; any `en-*` locale is English. Also formats dates and numbers. */
  locale?: string;
  appearance?: ShopTestimonialsAppearance;
  /** Text overrides, applied whatever the locale. */
  texts?: Partial<ShopTestimonialsTexts>;
  /** Replaces the header (heading, average and count). Return `null` to hide it. */
  renderHeader?: (context: ShopTestimonialsHeaderContext) => ReactNode;
  /** Replaces the content of a card. The card frame (`<li>`) stays. */
  renderItem?: (testimonial: ShopTestimonial, context: ShopTestimonialsItemContext) => ReactNode;
  /** Replaces the empty state. */
  renderEmpty?: (texts: ShopTestimonialsTexts) => ReactNode;
  /** Replaces the error state of the first page. */
  renderError?: (context: ShopTestimonialsErrorContext) => ReactNode;
  className?: string;
};

type WidgetContext = {
  appearance: ResolvedShopTestimonialsAppearance;
  texts: ShopTestimonialsTexts;
  locale: string;
};

const TestimonialsContext = createContext<WidgetContext | undefined>(undefined);

function cx(...parts: Array<string | false | null | undefined>): string | undefined {
  const value = parts.filter(Boolean).join(" ");
  return value === "" ? undefined : value;
}

/** Slot attribute, built-in class and the caller overrides of a slot. */
function useSlot(slot: ShopTestimonialsSlotName, className?: string) {
  const context = useContext(TestimonialsContext);
  if (context == null) {
    throw new Error("ShopTestimonials parts must be rendered inside ShopTestimonials");
  }
  const override = getShopTestimonialsSlotAppearance(context.appearance, slot);
  return {
    "data-bitsnap-testimonials-slot": slot,
    className: cx(className, override?.className),
    style: override?.style,
  };
}

function useWidget(): WidgetContext {
  const context = useContext(TestimonialsContext);
  if (context == null) {
    throw new Error("ShopTestimonials parts must be rendered inside ShopTestimonials");
  }
  return context;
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
function Stars({ value, label }: { value: number; label: string }) {
  const stars = useSlot("stars", "bst-stars");
  const percent = Math.max(0, Math.min(100, (value / 5) * 100));
  return (
    <span {...stars} role="img" aria-label={label}>
      <span className="bst-stars-empty" aria-hidden="true">
        <StarRow />
      </span>
      <span className="bst-stars-fill" aria-hidden="true" style={{ width: `${percent}%` }}>
        <StarRow />
      </span>
    </span>
  );
}

function Header({ context, headingId }: { context: ShopTestimonialsHeaderContext; headingId: string }) {
  const { texts } = context;
  const header = useSlot("header", "bst-header");
  const heading = useSlot("heading", "bst-heading");
  const summary = useSlot("summary", "bst-summary");
  const average = useSlot("average", "bst-average");
  const count = useSlot("count", "bst-count");
  const avg = context.summary?.averageRating;
  return (
    <div {...header}>
      <h2 {...heading} id={headingId}>
        {texts.heading}
      </h2>
      {context.average != null && avg != null ? (
        <p {...summary}>
          <span {...average} aria-hidden="true">
            {context.average}
          </span>
          <Stars
            value={avg}
            label={fillShopTestimonialsText(texts.averageLabel, { average: context.average })}
          />
          <span {...count}>{context.countText}</span>
        </p>
      ) : null}
    </div>
  );
}

function authorOf(testimonial: ShopTestimonial, texts: ShopTestimonialsTexts): string {
  if (testimonial.isAnonymous) {
    return texts.anonymous;
  }
  return testimonial.customerName.trim() || texts.anonymous;
}

function Card({
  testimonial,
  focusRef,
  onOpenPhoto,
  renderItem,
}: {
  testimonial: ShopTestimonial;
  focusRef?: (element: HTMLLIElement | null) => void;
  onOpenPhoto: (testimonial: ShopTestimonial, index: number, opener: HTMLElement | null) => void;
  renderItem?: ShopTestimonialsProps["renderItem"];
}) {
  const { texts, locale } = useWidget();
  const card = useSlot("card", "bst-card");
  const product = useSlot("product", "bst-product");
  const productImage = useSlot("productImage", "bst-product-image");
  const productName = useSlot("productName", "bst-product-name");
  const meta = useSlot("meta", "bst-meta");
  const authorSlot = useSlot("author", "bst-author");
  const dateSlot = useSlot("date", "bst-date");
  const badge = useSlot("badge", "bst-badge");
  const message = useSlot("message", "bst-message");
  const photos = useSlot("photos", "bst-photos");
  const photo = useSlot("photo", "bst-photo");
  const reply = useSlot("reply", "bst-reply");
  const replyAuthor = useSlot("replyAuthor", "bst-reply-author");
  const replyMessage = useSlot("replyMessage", "bst-reply-message");

  const author = authorOf(testimonial, texts);
  const date = formatReviewDate(testimonial.createdAt, locale);
  const hasStars = testimonial.rating >= 1 && testimonial.rating <= 5;
  const ratingLabel = hasStars
    ? fillShopTestimonialsText(texts.ratingLabel, { rating: testimonial.rating })
    : null;

  if (renderItem != null) {
    return (
      <li {...card} ref={focusRef} tabIndex={focusRef ? -1 : undefined}>
        {renderItem(testimonial, {
          author,
          date,
          ratingLabel,
          openPhoto: (index) => onOpenPhoto(testimonial, index, null),
          texts,
          locale,
        })}
      </li>
    );
  }

  const [first, ...others] = testimonial.reviewedProducts;
  const count = testimonial.images.length;

  return (
    <li {...card} ref={focusRef} tabIndex={focusRef ? -1 : undefined}>
      {first != null && first.productName !== "" ? (
        <div {...product} title={testimonial.reviewedProducts.map((p) => p.productName).join(", ")}>
          {first.productImageUrl ? (
            <img
              {...productImage}
              src={first.productImageUrl}
              alt=""
              width={40}
              height={40}
              loading="lazy"
              decoding="async"
            />
          ) : (
            <span {...productImage} aria-hidden="true" />
          )}
          <span className="bst-sr-only">
            {fillShopTestimonialsText(texts.reviewedProduct, { product: first.productName })}
          </span>
          <span {...productName} aria-hidden="true">
            {first.productName}
          </span>
          {others.length > 0 ? (
            <span className="bst-product-more">
              {fillShopTestimonialsText(texts.moreProducts, { count: others.length })}
            </span>
          ) : null}
        </div>
      ) : null}
      <div {...meta}>
        <span {...authorSlot}>{author}</span>
        {date !== "" ? (
          <time {...dateSlot} dateTime={testimonial.createdAt}>
            {date}
          </time>
        ) : null}
        {testimonial.verifiedPurchase ? (
          <span {...badge}>
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M20 6 9 17l-5-5" />
            </svg>
            {texts.verifiedPurchase}
          </span>
        ) : null}
      </div>
      {ratingLabel != null ? <Stars value={testimonial.rating} label={ratingLabel} /> : null}
      {testimonial.message.trim() !== "" ? <p {...message}>{testimonial.message}</p> : null}
      {count > 0 ? (
        <ul {...photos}>
          {testimonial.images.map((src, index) => (
            <li key={`${index}-${src}`}>
              <button
                type="button"
                {...photo}
                aria-label={fillShopTestimonialsText(texts.openPhoto, { index: index + 1, count })}
                onClick={(event) => onOpenPhoto(testimonial, index, event.currentTarget)}
              >
                <img
                  src={src}
                  alt={fillShopTestimonialsText(texts.photoAlt, { author, index: index + 1, count })}
                  loading="lazy"
                  decoding="async"
                />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {testimonial.reply != null ? (
        <div {...reply}>
          <p {...replyAuthor}>
            {testimonial.reply.authorName.trim() !== ""
              ? fillShopTestimonialsText(texts.shopReply, { author: testimonial.reply.authorName.trim() })
              : texts.shopReplyDefault}
          </p>
          <p {...replyMessage}>{testimonial.reply.message}</p>
        </div>
      ) : null}
    </li>
  );
}

function Skeleton({ count, label }: { count: number; label: string }) {
  const grid = useSlot("grid", "bst-grid");
  const skeleton = useSlot("skeleton", "bst-skeleton");
  return (
    <div {...grid} role="status" aria-busy="true" aria-label={label}>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} {...skeleton} aria-hidden="true" />
      ))}
    </div>
  );
}

type OpenPhoto = { testimonialId: string; index: number; opener: HTMLElement | null };

function Content({
  options,
  renderHeader,
  renderItem,
  renderEmpty,
  renderError,
  headingId,
}: {
  options: UseShopTestimonialsOptions;
  renderHeader?: ShopTestimonialsProps["renderHeader"];
  renderItem?: ShopTestimonialsProps["renderItem"];
  renderEmpty?: ShopTestimonialsProps["renderEmpty"];
  renderError?: ShopTestimonialsProps["renderError"];
  headingId: string;
}) {
  const { texts, locale } = useWidget();
  const {
    testimonials,
    totalCount,
    summary,
    isLoading,
    isLoadingMore,
    hasMore,
    error,
    loadMore,
    refetch,
  } = useShopTestimonials(options);

  const grid = useSlot("grid", "bst-grid");
  const empty = useSlot("emptyState", "bst-empty");
  const errorSlot = useSlot("error", "bst-error");
  const retry = useSlot("retryButton", "bst-button");
  const footer = useSlot("footer", "bst-footer");
  const showMore = useSlot("showMoreButton", "bst-button");
  const lightbox = useSlot("lightbox", "bst-lightbox");
  const lightboxImage = useSlot("lightboxImage", "bst-lightbox-image");
  const lightboxButton = useSlot("lightboxButton", "bst-lightbox-button");

  // After "show more", focus moves to the first appended review.
  const [focusIndex, setFocusIndex] = useState<number | undefined>(undefined);
  const focusFirstNew = useCallback((element: HTMLLIElement | null) => {
    if (element != null) {
      element.focus({ preventScroll: false });
      setFocusIndex(undefined);
    }
  }, []);
  const requestMore = () => {
    if (isLoadingMore || !hasMore) return;
    setFocusIndex(testimonials.length);
    loadMore();
  };
  useEffect(() => {
    if (error != null) setFocusIndex(undefined);
  }, [error]);

  const [open, setOpen] = useState<OpenPhoto | undefined>(undefined);
  const openTestimonial = open
    ? testimonials.find((t) => t.id === open.testimonialId)
    : undefined;
  const onOpenPhoto = useCallback(
    (testimonial: ShopTestimonial, index: number, opener: HTMLElement | null) => {
      if (index < 0 || index >= testimonial.images.length) return;
      setOpen({
        testimonialId: testimonial.id,
        index,
        opener: opener ?? (typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null),
      });
    },
    [],
  );
  const closeLightbox = useCallback(() => {
    setOpen((current) => {
      const opener = current?.opener;
      if (opener != null) {
        // After the dialog is gone.
        setTimeout(() => opener.focus(), 0);
      }
      return undefined;
    });
  }, []);

  const average =
    summary != null && summary.count > 0 && summary.averageRating != null
      ? formatAverageRating(summary.averageRating, locale)
      : null;
  const headerContext: ShopTestimonialsHeaderContext = {
    summary,
    totalCount,
    average,
    countText: formatReviewCount(summary?.count ?? totalCount, locale, texts),
    texts,
    locale,
  };

  let body: ReactNode;
  if (isLoading) {
    body = <Skeleton count={Math.min(clampTestimonialsPageSize(options.limit), 3)} label={texts.loading} />;
  } else if (error != null && testimonials.length === 0) {
    body =
      renderError != null ? (
        renderError({ error, retry: refetch, texts })
      ) : (
        <div {...errorSlot} role="alert">
          <p>{texts.error}</p>
          <button type="button" {...retry} onClick={refetch}>
            {texts.retry}
          </button>
        </div>
      );
  } else if (testimonials.length === 0) {
    body = renderEmpty != null ? renderEmpty(texts) : <p {...empty}>{texts.empty}</p>;
  } else {
    body = (
      <ul {...grid}>
        {testimonials.map((testimonial, index) => (
          <Card
            key={testimonial.id}
            testimonial={testimonial}
            focusRef={index === focusIndex ? focusFirstNew : undefined}
            onOpenPhoto={onOpenPhoto}
            renderItem={renderItem}
          />
        ))}
      </ul>
    );
  }

  const loadMoreFailed = error != null && testimonials.length > 0;

  return (
    <>
      {renderHeader != null ? renderHeader(headerContext) : <Header context={headerContext} headingId={headingId} />}
      {body}
      {loadMoreFailed || hasMore ? (
        <div {...footer}>
          {loadMoreFailed ? (
            <div {...errorSlot} role="alert">
              <p>{texts.loadMoreError}</p>
              <button type="button" {...retry} onClick={refetch}>
                {texts.retry}
              </button>
            </div>
          ) : (
            <button
              type="button"
              {...showMore}
              aria-busy={isLoadingMore || undefined}
              aria-disabled={isLoadingMore || undefined}
              onClick={requestMore}
            >
              {isLoadingMore ? texts.loadingMore : texts.showMore}
            </button>
          )}
        </div>
      ) : null}
      {open != null && openTestimonial != null ? (
        <Lightbox
          images={openTestimonial.images}
          index={Math.min(open.index, openTestimonial.images.length - 1)}
          author={authorOf(openTestimonial, texts)}
          texts={texts}
          onIndexChange={(index) => setOpen((current) => (current ? { ...current, index } : current))}
          onClose={closeLightbox}
          slots={{ lightbox, lightboxImage, lightboxButton }}
        />
      ) : null}
    </>
  );
}

/**
 * A shop's published reviews: average rating and count, a responsive grid of
 * cards (bought product, author, date, stars, "verified purchase", text,
 * photos in an accessible viewer, the shop's reply) and "Pokaż więcej".
 *
 * ```tsx
 * <ShopTestimonials projectID="…" initialData={firstPage} />
 * ```
 *
 * Pass `initialData` (the first page, fetched on the server) to have the
 * reviews in the server HTML with no request on mount; without it the server
 * renders a skeleton and the browser fetches. Load `bitsnap-react/testimonials.css`
 * (or `bitsnap-react/dist/index.css`, which contains it).
 */
export function ShopTestimonials(props: ShopTestimonialsProps) {
  const {
    locale: localeProp,
    appearance,
    texts,
    renderHeader,
    renderItem,
    renderEmpty,
    renderError,
    className,
    ...options
  } = props;
  const locale = localeProp?.trim() || DEFAULT_LOCALE;
  const headingId = useId();
  const resolvedAppearance = useMemo(() => resolveShopTestimonialsAppearance(appearance), [appearance]);
  const resolvedTexts = useMemo(() => resolveShopTestimonialsTexts(locale, texts), [locale, texts]);
  const context = useMemo(
    () => ({ appearance: resolvedAppearance, texts: resolvedTexts, locale }),
    [resolvedAppearance, resolvedTexts, locale],
  );
  const root = getShopTestimonialsSlotAppearance(resolvedAppearance, "root");

  return (
    <TestimonialsContext.Provider value={context}>
      <section
        data-bitsnap-testimonials="root"
        data-bitsnap-testimonials-slot="root"
        data-bitsnap-testimonials-theme={resolvedAppearance.theme}
        aria-labelledby={renderHeader == null ? headingId : undefined}
        aria-label={renderHeader != null ? resolvedTexts.heading : undefined}
        className={cx("bst-root", className, root?.className)}
        style={{ ...resolvedAppearance.boundaryStyle, ...root?.style } as CSSProperties}
      >
        <Content
          options={options}
          renderHeader={renderHeader}
          renderItem={renderItem}
          renderEmpty={renderEmpty}
          renderError={renderError}
          headingId={headingId}
        />
      </section>
    </TestimonialsContext.Provider>
  );
}
