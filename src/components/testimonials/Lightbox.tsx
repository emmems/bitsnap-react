import { useEffect, useId, useRef } from "react";
import type { CSSProperties, KeyboardEvent, ReactNode } from "react";
import { fillShopTestimonialsText, type ShopTestimonialsTexts } from "./texts";

type SlotProps = {
  "data-bitsnap-testimonials-slot": string;
  className?: string;
  style?: CSSProperties;
};

export type LightboxProps = {
  images: readonly string[];
  index: number;
  author: string;
  texts: ShopTestimonialsTexts;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  slots: {
    lightbox: SlotProps;
    lightboxImage: SlotProps;
    lightboxButton: SlotProps;
  };
};

const FOCUSABLE = 'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

/**
 * Modal photo viewer: Esc closes, arrow keys and the buttons switch photos,
 * Tab stays inside, and page scrolling is held while it is open. The caller
 * returns focus to the thumbnail that opened it.
 */
export function Lightbox({
  images,
  index,
  author,
  texts,
  onIndexChange,
  onClose,
  slots,
}: LightboxProps) {
  const dialog = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const count = images.length;
  const many = count > 1;

  useEffect(() => {
    closeButton.current?.focus();
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = previous;
    };
  }, []);

  const go = (delta: number) => onIndexChange((index + delta + count) % count);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    } else if (event.key === "ArrowRight" && many) {
      event.preventDefault();
      go(1);
    } else if (event.key === "ArrowLeft" && many) {
      event.preventDefault();
      go(-1);
    } else if (event.key === "Tab") {
      const focusable = [...(dialog.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !dialog.current?.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    }
  };

  const values = { author, index: index + 1, count };
  return (
    <div
      {...slots.lightbox}
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onKeyDown={onKeyDown}
      onClick={(event) => {
        // A click on the backdrop (not on the photo or a button) closes.
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <h2 id={titleId} className="bst-sr-only">
        {fillShopTestimonialsText(texts.lightboxLabel, values)}
      </h2>
      <button
        type="button"
        ref={closeButton}
        {...slots.lightboxButton}
        className={`${slots.lightboxButton.className ?? ""} bst-lightbox-close`.trim()}
        aria-label={texts.closeLightbox}
        onClick={onClose}
      >
        <Icon>
          <path d="M18 6 6 18M6 6l12 12" />
        </Icon>
      </button>
      <figure className="bst-lightbox-figure">
        <img
          {...slots.lightboxImage}
          src={images[index]}
          alt={fillShopTestimonialsText(texts.photoAlt, values)}
        />
        {many ? (
          <figcaption className="bst-lightbox-position" aria-live="polite">
            {fillShopTestimonialsText(texts.photoPosition, values)}
          </figcaption>
        ) : null}
      </figure>
      {many ? (
        <>
          <button
            type="button"
            {...slots.lightboxButton}
            className={`${slots.lightboxButton.className ?? ""} bst-lightbox-prev`.trim()}
            aria-label={texts.previousPhoto}
            onClick={() => go(-1)}
          >
            <Icon>
              <path d="m15 18-6-6 6-6" />
            </Icon>
          </button>
          <button
            type="button"
            {...slots.lightboxButton}
            className={`${slots.lightboxButton.className ?? ""} bst-lightbox-next`.trim()}
            aria-label={texts.nextPhoto}
            onClick={() => go(1)}
          >
            <Icon>
              <path d="m9 18 6-6-6-6" />
            </Icon>
          </button>
        </>
      ) : null}
    </div>
  );
}
