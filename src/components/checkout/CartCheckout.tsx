import React from "react";
import { useCheckoutSlot } from "./appearance.context";
import { cartDeliveryNote } from "./cart-delivery";
import type { CartDiscountLine, CartDiscountsView } from "./cart-discounts";
import { useCartController } from "./cart-controller";
import { catalogUnitPrice } from "./cart-view";
import CountrySelector from "./CountrySelector";
import { cx } from "./lib/cx";
import { AlertIcon } from "./icons";
import { formatCurrency } from "./lib/round.number";
import { PaymentMethodChoice } from "./PaymentMethodChoice";
import { FooterSkeleton } from "./Skeleton";
import type { CheckoutTextKey } from "./texts";
import {
  useCheckoutText,
  useCheckoutTextResolver,
  useCheckoutTextsConfig,
} from "./texts.context";

type ExpressAreaModule = {
  default: (
    props: React.ComponentProps<typeof import("./CartExpressArea").default>,
  ) => React.ReactNode;
};
/** The express chunk's import. An object so a test can make it fail. */
export const expressAreaChunk = {
  load: (): Promise<ExpressAreaModule> => import("./CartExpressArea"),
};
let expressArea: Promise<ExpressAreaModule> | undefined;
let expressAreaLazy: React.LazyExoticComponent<ExpressAreaModule["default"]> | undefined;
/**
 * The express buttons' chunk, asked for once per page. A chunk that cannot
 * load (a 404 after a host deploy, a dropped network) leaves the express
 * buttons out of this drawer and is forgotten, so the next open asks again;
 * the cart and its "Next step" button keep working.
 */
function loadExpressArea(): Promise<ExpressAreaModule> {
  expressArea ??= expressAreaChunk.load().catch((error: unknown) => {
    forgetExpressArea();
    console.warn("cannot load the express buttons", error);
    return { default: () => null };
  });
  return expressArea;
}
/** Drops the cached chunk and its lazy component (`React.lazy` keeps its result). */
export function forgetExpressArea() {
  expressArea = undefined;
  expressAreaLazy = undefined;
}
/** One lazy component per page, a new one after a failed load. */
function expressAreaComponent() {
  expressAreaLazy ??= React.lazy(loadExpressArea);
  return expressAreaLazy;
}

/**
 * Whether the options and the footer show: only for a ready cart with a total.
 * A line still waiting for its price keeps them (and a mounted wallet sheet)
 * on screen; only the amount waits. Catalog prices as in 1.29, so a
 * pay-what-you-want `amount: 0` keeps the button.
 */
function useCheckoutBlock() {
  const controller = useCartController();
  const { status, lines, total, totalComplete } = controller;
  const catalogSum = lines.reduce(
    (sum, item) =>
      item.details == null
        ? sum
        : sum + catalogUnitPrice(item.details) * item.line.quantity,
    0,
  );
  const shown =
    status === "ready" && (total > 0 || catalogSum > 0 || !totalComplete);
  return { controller, shown };
}

/**
 * The options under the lines, in the scroll region (D12, R11): the express
 * row, the "or" divider (only while an express button takes space), the
 * delivery country and the payment methods.
 */
export function CartOptions() {
  const {
    controller: {
      locale,
      lines,
      unavailable,
      wallets,
      countries,
      country,
      isCountryMissing,
      setCountry,
      countrySelectorId,
      countryHintId,
      isApplePayAvailable,
      paymentChoice,
      selectMethod,
      paymentMethodsRef,
      isStartingCheckout,
      coupon,
    },
    shown,
  } = useCheckoutBlock();
  const walletsNoteId = React.useId();
  const notInWalletsText = useCheckoutText("couponNotInWallets");
  const ignoredCode =
    wallets.ignoresCoupon && coupon != null
      ? notInWalletsText.replace("{code}", () => coupon.code.toUpperCase())
      : undefined;

  // Taken once per mount: the drawer mounts this at each open, so a failed
  // chunk is retried at the next open, not at every render.
  const [CartExpressArea] = React.useState(expressAreaComponent);

  // The express chunk loads while `/products` is asked, not after it: the
  // buttons mount once the server confirmed the cart (slice 5).
  const hasLines = lines.length > 0;
  React.useEffect(() => {
    if (hasLines) {
      void loadExpressArea();
    }
  }, [hasLines]);

  const options = useCheckoutSlot("options");
  const countryLabel = useCheckoutSlot("countryLabel");
  const chooseCountryText = useCheckoutText("chooseCountry");
  const walletsUpdatingText = useCheckoutText("walletsUpdating");
  const orText = useCheckoutText("orDivider");

  if (!shown) {
    return null;
  }
  const hasCountries = countries != null && countries.length > 1;
  const showWalletsNote = wallets.inert && unavailable.length === 0;

  return (
    <div
      data-bitsnap-checkout-slot="options"
      className={cx("bsc-options", options.className)}
      style={options.style}
    >
      {wallets.mounted && (
        // cart.css collapses this block when it shows nothing and shows the
        // "or" divider only under a real express button (`:has()`, N1, N2).
        <div className="bsc-express">
          {ignoredCode != null && (
            <p id={walletsNoteId} data-bitsnap-checkout-notice="wallets-without-coupon" className="bsc-wallets-coupon">
              {ignoredCode}
            </p>
          )}
          {/* Inert while a line is unconfirmed or price-marked (D12, N1): no
              click or key starts a wallet; an open wallet sheet is untouched. */}
          <div
            data-bitsnap-checkout-wallets=""
            role={ignoredCode != null ? "group" : undefined}
            aria-describedby={ignoredCode != null ? walletsNoteId : undefined}
            aria-disabled={wallets.inert ? "true" : undefined}
            inert={wallets.inert}
            className="bsc-wallets"
            style={
              wallets.inert ? { pointerEvents: "none", opacity: 0.5 } : undefined
            }
          >
            <React.Suspense fallback={null}>
              <CartExpressArea
                locale={locale}
                isApplePayAvailable={isApplePayAvailable}
                oneClick={wallets.oneClick}
                items={wallets.items}
              />
            </React.Suspense>
          </div>
          {showWalletsNote && (
            <p
              role="status"
              data-bitsnap-checkout-notice="wallets-updating"
              className="bsc-wallets-note"
            >
              <span className="bsc-spinner" aria-hidden="true" />
              {walletsUpdatingText}
            </p>
          )}
          <p className="bsc-or" data-bitsnap-checkout-divider="">
            <span className="bsc-or-line" aria-hidden="true" />
            {orText}
            <span className="bsc-or-line" aria-hidden="true" />
          </p>
        </div>
      )}

      {hasCountries && (
        <div className="bsc-field">
          <label
            htmlFor={countrySelectorId}
            data-bitsnap-checkout-slot="countryLabel"
            className={cx("bsc-label", countryLabel.className)}
            style={countryLabel.style}
          >
            {chooseCountryText}
          </label>
          <CountrySelector
            id={countrySelectorId}
            onChange={setCountry}
            selectedValue={country ?? ""}
            countries={countries}
            describedBy={isCountryMissing ? countryHintId : undefined}
            locale={locale}
          />
        </div>
      )}

      {paymentChoice != null && (
        <div ref={paymentMethodsRef} className="bsc-contents">
          <PaymentMethodChoice
            choice={paymentChoice.choice}
            selected={paymentChoice.selected}
            onChange={selectMethod}
            disabled={isStartingCheckout}
          />
        </div>
      )}
    </div>
  );
}

/**
 * The footer, the panel's last grid row and always visible (D7): the total
 * (small label, large amount, F-07), the note, the review notice, the plain
 * "Go to checkout" button (D10), "Continue shopping" in the dialog, and the
 * button's hint and error.
 */
export function CartFooter({
  onContinueShopping,
}: {
  /** Renders "Continue shopping" under the checkout button; it closes the cart (the dialog). */
  onContinueShopping?: () => void;
} = {}) {
  const {
    controller: {
      status,
      locale,
      total,
      totalComplete,
      showReviewPrices,
      currency,
      isCountryMissing,
      countryHintId,
      checkout,
      isCheckingOut,
      canCheckout,
      error: shownError,
      discounts,
      delivery,
      coupon,
      removedCoupon,
    },
    shown,
  } = useCheckoutBlock();

  const footer = useCheckoutSlot("footer");
  const skeleton = useCheckoutSlot("skeleton");
  const summary = useCheckoutSlot("summary");
  const totalLabel = useCheckoutSlot("totalLabel");
  const totalValue = useCheckoutSlot("totalValue");
  const summaryNote = useCheckoutSlot("summaryNote");
  const checkoutButton = useCheckoutSlot("checkoutButton");
  const error = useCheckoutSlot("error");
  const continueButton = useCheckoutSlot("continueShopping");

  const totalText = useCheckoutText("total");
  const continueShoppingText = useCheckoutText("continueShopping");
  const nextStepText = useCheckoutText("nextStep");
  const countryRequiredText = useCheckoutText("countryRequired");
  const reviewPricesText = useCheckoutText("reviewPrices");
  const text = useCheckoutTextResolver();
  const { texts: ownTexts } = useCheckoutTextsConfig();
  const signInHintText = useCheckoutText("customerDiscountSignInHint");
  const discountAtCheckoutText = useCheckoutText("customerDiscountAtCheckout");

  if (status === "loading") {
    return <FooterSkeleton footer={footer} skeleton={skeleton} />;
  }
  if (!shown) {
    return null;
  }

  const appliedCoupon = coupon?.status === "applied" ? coupon : undefined;
  const couponMinor = appliedCoupon?.discountMinor ?? 0;
  const showsDiscounts = discounts?.outcome != null || couponMinor > 0;
  // What the buyer pays for the products: a signed-in buyer's discounts decide it, else the coupon.
  const discountedTotal = discounts?.outcome != null ? discounts.totalAfterDiscounts : Math.max(0, total - couponMinor);
  const isTotalKnown = discounts?.outcome != null ? !discounts.pending : totalComplete;
  // A shop with its own note (or its own language) keeps it as it wrote it.
  const deliveryNote =
    ownTexts?.extrasCalculatedNext != null || ownTexts?.shippingTaxesNext != null
      ? null
      : cartDeliveryNote(delivery, {
          locale,
          currency,
          discountedTotal: showsDiscounts ? discountedTotal : undefined,
          text,
          money: (minor) => formatCurrency(minor, currency, locale),
        });
  // With a code in the cart the products are not what the buyer pays when they are sent: the whole amount stands under
  // them, larger. Nothing when only the payment can work it out. Also right after the buyer took the code off: a sum
  // without the delivery in the same place would look like a lower price.
  const isWithCode = coupon != null || removedCoupon != null;
  const whole =
    !isWithCode || appliedCoupon?.includesDelivery === true || !isTotalKnown || delivery == null || deliveryNote == null
      ? undefined
      : {
          label: text(delivery.from ? "totalWithDeliveryFrom" : "totalWithDelivery"),
          amount: formatCurrency(discountedTotal + (delivery.free ? 0 : delivery.amount), currency, locale),
        };
  const isDiscounted = coupon != null && isTotalKnown && discountedTotal < total;

  return (
    <div
      data-bitsnap-checkout-slot="footer"
      className={cx("bsc-footer", footer.className)}
      style={footer.style}
    >
      {discounts?.outcome != null && (
        <CartDiscountLines discounts={discounts} currency={currency} locale={locale} />
      )}
      <CartCouponLine />
      <div
        data-bitsnap-checkout-slot="summary"
        className={cx("bsc-summary", summary.className)}
        style={summary.style}
      >
        <p
          data-bitsnap-checkout-slot="totalLabel"
          className={cx("bsc-total-label", totalLabel.className)}
          style={totalLabel.style}
        >
          {!isWithCode ? totalText : text(isDiscounted ? "productsAfterDiscount" : "products")}
        </p>
        <p
          data-bitsnap-checkout-slot="totalValue"
          data-bitsnap-checkout-secondary={whole != null ? "" : undefined}
          className={cx("bsc-total-value", totalValue.className)}
          style={totalValue.style}
        >
          {isTotalKnown ? formatCurrency(discountedTotal, currency, locale) : "…"}
        </p>
        {/* On the page before its text, so a new total is announced. */}
        <div data-bitsnap-checkout-part="total-with-delivery" aria-live="polite" className="bsc-summary bsc-total-whole">
          {whole != null && (
            <>
              <span className={cx("bsc-total-label", totalLabel.className)} style={totalLabel.style}>
                {whole.label}
              </span>{" "}
              <span className={cx("bsc-total-value", totalValue.className)} style={totalValue.style}>
                {whole.amount}
              </span>
            </>
          )}
        </div>
        <div
          data-bitsnap-checkout-slot="summaryNote"
          aria-live="polite"
          className={cx("bsc-note", summaryNote.className)}
          style={summaryNote.style}
        >
          {deliveryNote == null ? (
            text(showsDiscounts ? "shippingTaxesNext" : "extrasCalculatedNext")
          ) : (
            <>
              <div data-bitsnap-checkout-part="delivery">{deliveryNote.cost}</div>
              {deliveryNote.missing != null && (
                <div data-bitsnap-checkout-part="free-delivery">{deliveryNote.missing}</div>
              )}
              <div>{text(showsDiscounts ? "taxesNext" : "discountsTaxesNext")}</div>
            </>
          )}
        </div>
        {discounts?.signInHint === true && (
          <p data-bitsnap-checkout-notice="customer-discount-sign-in" className="bsc-discount-note">
            {signInHintText}
          </p>
        )}
      </div>
      {showReviewPrices && (
        <p
          role="status"
          data-bitsnap-checkout-notice="review-prices"
          className="bsc-notice"
        >
          <AlertIcon />
          <span>{reviewPricesText}</span>
        </p>
      )}
      <button
        type="button"
        data-bitsnap-checkout-slot="checkoutButton"
        onClick={checkout}
        disabled={!canCheckout}
        aria-busy={isCheckingOut ? "true" : undefined}
        aria-describedby={isCountryMissing ? countryHintId : undefined}
        className={cx("bsc-cta", checkoutButton.className)}
        style={checkoutButton.style}
      >
        {isCheckingOut && <span className="bsc-spinner" aria-hidden="true" />}
        <span className="bsc-cta-label">{nextStepText}</span>
      </button>
      {discounts?.outcome?.customerWon === true && (
        <p data-bitsnap-checkout-notice="customer-discount-at-checkout" className="bsc-hint">
          {discountAtCheckoutText}
        </p>
      )}
      {onContinueShopping != null && (
        <button
          type="button"
          data-bitsnap-checkout-slot="continueShopping"
          onClick={onContinueShopping}
          className={cx("bsc-continue", continueButton.className)}
          style={continueButton.style}
        >
          {continueShoppingText}
        </button>
      )}
      {isCountryMissing && (
        <p id={countryHintId} className="bsc-hint">
          {countryRequiredText}
        </p>
      )}
      {shownError.length > 0 && (
        <p
          role="alert"
          data-bitsnap-checkout-slot="error"
          className={cx("bsc-error-text", error.className)}
          style={error.style}
        >
          {shownError}
        </p>
      )}
    </div>
  );
}

/**
 * The coupon code in the cart: what it takes off, or in a sentence why it does not yet, and what the buyer can do about
 * it. The server says the same when the payment starts, so the drawer never shows a discount the order does not have.
 */
function CartCouponLine() {
  const { coupon, removeCoupon, restoreCoupon, retryCoupon, removedCoupon, delivery, currency, locale } =
    useCartController();
  const text = useCheckoutTextResolver();
  const block = React.useRef<HTMLDivElement>(null);
  const acted = React.useRef(false);
  const status = coupon?.status ?? (removedCoupon != null ? "removed" : undefined);
  // The button the buyer used may go away with what it did: focus goes to the action in its place. Before the browser
  // paints, and also when the drawer's focus trap already took the focus to the drawer itself.
  React.useLayoutEffect(() => {
    const focused = document.activeElement;
    if (!acted.current || block.current == null) return;
    if (focused == null || focused.contains(block.current)) block.current.querySelector("button")?.focus();
    acted.current = false;
  }, [status]);

  const code = coupon?.code ?? removedCoupon;
  if (code == null) return null;
  const say = (key: CouponText, amount = "") =>
    text(key).replace("{code}", () => code.toUpperCase()).replace("{amount}", () => amount);
  const money = (minor: number, of = currency) => formatCurrency(minor, of, locale);

  let message = "";
  if (coupon == null) message = say("couponRemoved");
  else if (coupon.status === "checking") message = say("couponChecking");
  else if (coupon.status === "unchecked") message = say("couponUnchecked");
  else if (coupon.status === "refused") message = say(coupon.reason === "products" ? "couponProducts" : "couponRefused");
  else if (coupon.status === "waiting" && coupon.reason !== "minimum") message = say(WAITING_TEXTS[coupon.reason]);
  else if (coupon.status === "waiting") {
    // The delivery counts to the minimum as well: with its price when that is known, else in words.
    const deliveryMinor =
      coupon.deliveryCounts && delivery != null && !delivery.from && delivery.currency === coupon.currency
        ? delivery.free
          ? 0
          : delivery.amount
        : undefined;
    const missing = coupon.missingMinor - (deliveryMinor ?? 0);
    message = [
      say("couponMinimum", money(coupon.minimumMinor, coupon.currency)),
      coupon.missingMinor > 0 &&
        (missing <= 0
          ? say("couponEnoughWithDelivery")
          : say(deliveryMinor != null ? "couponMissingWithDelivery" : "couponMissing", money(missing, coupon.currency))),
      coupon.deliveryCounts && deliveryMinor == null && say("couponDeliveryCounts"),
    ]
      .filter(Boolean)
      .join(" ");
  }
  const actions: [CouponText, () => void][] =
    coupon == null
      ? [["couponRestore", restoreCoupon]]
      : coupon.status === "unchecked" && retryCoupon != null
        ? [["couponRetry", retryCoupon], ["couponRemove", removeCoupon]]
        : [["couponRemove", removeCoupon]];

  return (
    <div
      ref={block}
      data-bitsnap-checkout-part="coupon"
      data-bitsnap-checkout-coupon={status}
      className="bsc-discounts"
    >
      {coupon?.status === "applied" && (
        <div data-bitsnap-checkout-discount="applied" data-bitsnap-checkout-discount-kind="coupon" className="bsc-discount">
          <span>{say("discountCouponNamed")}</span>
          <span className="bsc-line-price bsc-discount-sale">{`\u2212${money(coupon.discountMinor)}`}</span>
        </div>
      )}
      {/* One region for the life of the block, so a screen reader hears every change, a success too. */}
      <p role="status" className="bsc-coupon-note" data-hidden={message === "" || undefined}>
        {coupon?.status === "applied" ? say("couponApplied", money(coupon.discountMinor)) : message}
      </p>
      <div className="bsc-coupon-actions">
        {actions.map(([label, press]) => (
          <button
            key={label}
            type="button"
            className="bsc-coupon-action"
            data-bitsnap-checkout-action={label}
            onClick={() => {
              acted.current = true;
              press();
            }}
          >
            {say(label)}
          </button>
        ))}
      </div>
    </div>
  );
}

const WAITING_TEXTS = { email: "couponEmail", club: "couponClub", delivery: "couponDelivery" } as const;

type CouponText = Extract<CheckoutTextKey, `coupon${string}`> | "discountCouponNamed";

/** Basis points as a percentage: 1000 → "10", 1250 → "12,5" (Polish), "12.5" (English). */
function formatPercent(bp: number, locale: string): string {
  try {
    return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(bp / 100);
  } catch {
    return String(bp / 100);
  }
}

/**
 * The buyer's discounts above the total, as the Bitsnap checkout shows them
 * (C5): the customer discount never adds to the club or the coupon, the better
 * one applies. The ones that apply take their amount off; the ones that lost
 * are struck through and muted, a screen reader hears "not applied", and one
 * line says why. While a newer cart is asked, the amounts show "…".
 */
function CartDiscountLines({
  discounts,
  currency,
  locale,
}: {
  discounts: CartDiscountsView;
  currency: string;
  locale: string;
}) {
  const slot = useCheckoutSlot("discounts");
  const customerText = useCheckoutText("discountCustomer");
  const customerNoPercentText = useCheckoutText("discountCustomerNoPercent");
  const clubText = useCheckoutText("discountClub");
  const clubNamedText = useCheckoutText("discountClubNamed");
  const couponText = useCheckoutText("discountCoupon");
  const couponNamedText = useCheckoutText("discountCouponNamed");
  const notAppliedText = useCheckoutText("discountNotApplied");
  const struckReasonText = useCheckoutText("discountStruckReason");

  const outcome = discounts.outcome;
  if (outcome == null) {
    return null;
  }
  const label = (line: CartDiscountLine) =>
    line.kind === "customer"
      ? line.bp != null
        ? customerText.replace("{percent}", formatPercent(line.bp, locale))
        : customerNoPercentText
      : line.kind === "club"
        ? line.name != null
          ? clubNamedText.replace("{name}", line.name)
          : clubText
        : line.code != null
          ? couponNamedText.replace("{code}", line.code.toUpperCase())
          : couponText;
  const amount = (line: CartDiscountLine) =>
    discounts.pending ? "…" : `\u2212${formatCurrency(line.minor, currency, locale)}`;

  return (
    <div
      data-bitsnap-checkout-slot="discounts"
      className={cx("bsc-discounts", slot.className)}
      style={slot.style}
    >
      <ul>
        {outcome.applied.map((line, i) => (
          <li
            key={`applied-${line.kind}-${i}`}
            data-bitsnap-checkout-discount="applied"
            data-bitsnap-checkout-discount-kind={line.kind}
            className="bsc-discount"
          >
            <span>{label(line)}</span>
            <span className="bsc-line-price bsc-discount-sale">{amount(line)}</span>
          </li>
        ))}
        {outcome.struck.map((line, i) => (
          <li
            key={`struck-${line.kind}-${i}`}
            data-bitsnap-checkout-discount="struck"
            data-bitsnap-checkout-discount-kind={line.kind}
            className="bsc-discount bsc-discount-struck"
          >
            <span>{label(line)}</span>
            <span className="bsc-line-price">
              <s className="bsc-price-regular">{amount(line)}</s>
              <span data-bitsnap-checkout-part="sr"> ({notAppliedText})</span>
            </span>
          </li>
        ))}
      </ul>
      {outcome.struck.length > 0 && (
        <p data-bitsnap-checkout-notice="discount-struck-reason" className="bsc-discount-note">
          {struckReasonText}
        </p>
      )}
    </div>
  );
}
