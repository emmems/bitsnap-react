import { linkSpelling } from "./link-coupon";
import React from "react";
import { useCheckoutSlot } from "./appearance.context";
import { cartDeliveryNote } from "./cart-delivery";
import { discountLabel, type CartDiscountLine, type CartDiscountsView } from "./cart-discounts";
import { cartMoneySentence, productsLabel, walletsSentence, type MoneySentence } from "./cart-money";
import { useCartController } from "./cart-controller";
import { catalogUnitPrice } from "./cart-view";
import CountrySelector from "./CountrySelector";
import { cx } from "./lib/cx";
import { AlertIcon } from "./icons";
import { formatCurrency } from "./lib/round.number";
import { PaymentMethodChoice } from "./PaymentMethodChoice";
import { Amount, FooterSkeleton } from "./Skeleton";
import type { CheckoutTextKey } from "./texts";
import { IsInCart, PurchaseStatus } from "./PurchaseStatus";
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
      purchase,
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
      currency,
      money,
    },
    shown,
  } = useCheckoutBlock();
  const { coupon } = money;
  const walletsNoteId = React.useId();
  const text = useCheckoutTextResolver();
  const walletsRef = React.useRef<HTMLDivElement>(null);
  const names = useShownWallets(walletsRef, wallets.mounted && wallets.ignoresCoupon);
  // While the code is asked about again the buttons are inert, and what was said about them stays.
  const walletsNote = React.useRef<MoneySentence>(undefined);
  if (coupon?.status !== "checking") {
    walletsNote.current =
      wallets.ignoresCoupon && coupon != null && names.length > 0
        ? walletsSentence(money, {
            code: coupon.code,
            names,
            locale,
            text,
            format: (minor) => formatCurrency(minor, currency, locale),
          })
        : undefined;
  }
  const ignoredCode = walletsNote.current;

  // Taken once per mount: the drawer mounts this at each open, so a failed
  // chunk is retried at the next open, not at every render.
  const [CartExpressArea] = React.useState(expressAreaComponent);

  // The express chunk loads while `/products` is asked, not after it: the
  // buttons mount once the server confirmed the cart (slice 5).
  const hasLines = lines.length > 0;
  React.useEffect(() => {
    if (hasLines) {
      void loadExpressArea();
      return;
    }
    // A payment that went through emptied the cart: the text about it is not about the next cart.
    return () => purchase.say(undefined);
  }, [hasLines, purchase]);

  const options = useCheckoutSlot("options");
  const countryLabel = useCheckoutSlot("countryLabel");
  const chooseCountryText = useCheckoutText("chooseCountry");
  const walletsUpdatingText = useCheckoutText("walletsUpdating");
  const orText = useCheckoutText("orDivider");

  const hasCountries = countries != null && countries.length > 1;
  const showWalletsNote = wallets.inert && unavailable.length === 0;

  return (
    <div
      data-bitsnap-checkout-slot="options"
      data-bitsnap-checkout-empty={shown ? undefined : ""}
      className={cx("bsc-options", options.className)}
      style={options.style}
    >
      {shown && wallets.mounted && (
        // cart.css collapses this block when it shows nothing and shows the
        // "or" divider only under a real express button (`:has()`, N1, N2).
        <div className="bsc-express">
          {ignoredCode != null && (
            <p id={walletsNoteId} data-bitsnap-checkout-notice="wallets-without-coupon" className="bsc-money-note">
              <Amounts sentence={ignoredCode} />
            </p>
          )}
          {/* Inert while a line is unconfirmed or price-marked (D12, N1): no
              click or key starts a wallet; an open wallet sheet is untouched. */}
          <div
            ref={walletsRef}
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
              <IsInCart.Provider value={true}>
                <CartExpressArea
                  locale={locale}
                  isApplePayAvailable={isApplePayAvailable}
                  oneClick={wallets.oneClick}
                  items={wallets.items}
                />
              </IsInCart.Provider>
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
        </div>
      )}
      {/* One region for the whole cart, on the page also when it is empty: it says what became of the payment. */}
      <PurchaseStatus purchase={purchase} hasGoods={lines.length > 0} />
      {shown && wallets.mounted && (
        <p className="bsc-or" data-bitsnap-checkout-divider="">
          <span className="bsc-or-line" aria-hidden="true" />
          {orText}
          <span className="bsc-or-line" aria-hidden="true" />
        </p>
      )}

      {shown && hasCountries && (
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

      {shown && paymentChoice != null && (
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
      showReviewPrices,
      currency,
      isCountryMissing,
      countryHintId,
      checkout,
      isCheckingOut,
      canCheckout,
      error: shownError,
      confirmsEmail,
      money,
      total,
      countries,
      lines,
      retryCoupon,
    },
    shown,
  } = useCheckoutBlock();
  const { discounts, delivery, unavailable, isWithCode, isDiscounted, productsMinor, waits } = money;
  const whole = waits?.whole ?? money.whole;

  const noteRef = React.useRef<HTMLDivElement>(null);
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

  const showsDiscounts = discounts?.outcome != null || isDiscounted;
  // A shop with its own note (or its own language) keeps it as it wrote it.
  const hasOwnNote = ownTexts?.extrasCalculatedNext != null || ownTexts?.shippingTaxesNext != null;
  // Goods nobody delivers cannot be bought, so that is said also there. A price that could not be checked is missing only
  // where a total would have it: with a code.
  const problem: CheckoutTextKey | undefined = isCountryMissing
    ? undefined
    : unavailable === "nobody"
      ? countries != null && countries.length > 1 ? "deliveryNobodyHere" : "deliveryNobody"
      : unavailable === "failed" && isWithCode && !hasOwnNote ? "deliveryUnchecked" : undefined;
  const isNothingSent = !hasOwnNote && lines.every(({ details }) => details?.isDeliverable === false);
  const deliveryNote =
    hasOwnNote
      ? null
      : cartDeliveryNote(delivery, {
          locale,
          currency,
          text,
          money: (minor) => formatCurrency(minor, currency, locale),
        });
  const deliveryText = [deliveryNote?.pickup, deliveryNote?.cost].filter(Boolean).join(" · ");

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
          {!isWithCode ? totalText : text(productsLabel(money))}
        </p>
        <p
          data-bitsnap-checkout-slot="totalValue"
          data-bitsnap-checkout-secondary={whole != null ? "" : undefined}
          className={cx("bsc-total-value", totalValue.className)}
          style={totalValue.style}
        >
          <Amount isWaiting={productsMinor == null || waits?.products === true} like={formatCurrency(total, currency, locale)}>
            {formatCurrency(productsMinor ?? total, currency, locale)}
          </Amount>
        </p>
        {/* With a code in the cart the products are not what the buyer pays when they are sent: the whole amount stands
            under them, larger. The sentence of the code reads it out. */}
        {whole != null && (
          <div data-bitsnap-checkout-part="total-with-delivery" className="bsc-summary bsc-total-whole">
            <span className={cx("bsc-total-label", totalLabel.className)} style={totalLabel.style}>
              {text(whole.isFrom ? "totalWithDeliveryFrom" : "totalWithDelivery")}
            </span>{" "}
            <span className={cx("bsc-total-value", totalValue.className)} style={totalValue.style}>
              <Amount isWaiting={waits?.whole != null} like={formatCurrency(whole.minor, currency, locale)}>
                {formatCurrency(whole.minor, currency, locale)}
              </Amount>
            </span>
          </div>
        )}
        <div
          ref={noteRef}
          tabIndex={-1}
          data-bitsnap-checkout-slot="summaryNote"
          aria-live={isWithCode && problem == null ? undefined : "polite"}
          // A landscape phone hides the note for room, but not the reason why nothing can be delivered.
          className={cx(problem != null ? "bsc-discount-note" : "bsc-note", summaryNote.className)}
          style={summaryNote.style}
        >
          {problem != null ? (
            <div data-bitsnap-checkout-part="delivery-problem" data-bitsnap-checkout-delivery={unavailable}>
              {text(problem)}
              {unavailable === "failed" && (
                <div className="bsc-coupon-actions">
                  <button
                    type="button"
                    className="bsc-coupon-action"
                    onClick={() => {
                      // The button goes while it is checked.
                      noteRef.current?.focus();
                      retryCoupon();
                    }}
                  >
                    {text("couponRetry")}
                  </button>
                </div>
              )}
            </div>
          ) : deliveryNote == null && !isNothingSent ? (
            text(showsDiscounts ? "shippingTaxesNext" : "extrasCalculatedNext")
          ) : (
            <>
              {deliveryNote != null && (
                <div data-bitsnap-checkout-part="delivery">
                  <Amount isWaiting={waits?.delivery === "all"} like={deliveryText}>
                    {deliveryText}
                  </Amount>
                </div>
              )}
              {deliveryNote?.missing != null && (
                <div data-bitsnap-checkout-part="free-delivery">
                  <Amount isWaiting={waits?.delivery != null} like={deliveryNote.missing}>
                    {deliveryNote.missing}
                  </Amount>
                </div>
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
      {confirmsEmail && (
        <p data-bitsnap-checkout-notice="confirm-email-at-checkout" className="bsc-money-note">
          {text("confirmEmailNext")}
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
      {!confirmsEmail && discounts?.outcome?.customerWon === true && (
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

/** A sentence about money: its amounts stand out. */
function Amounts({ sentence }: { sentence: MoneySentence }) {
  return sentence.map((part, i) => (typeof part === "string" ? part : <strong key={i}>{part.amount}</strong>));
}

/** An express button that renders, as in cart.css (`.bsc-or`). */
const WALLETS = [
  ["Apple Pay", "apple-pay-button:defined"],
  ["Google Pay", ".google-pay-button-container:not(.not-ready):not(:empty)"],
  ["InPost Pay", "inpost-izi-button:defined"],
  ["Revolut Pay", '[data-bitsnap-express="revolutPay"] > :first-child:not(:empty)'],
] as const;

/** The names of the express buttons on screen. Each comes by itself, when the script of its provider is ready. */
function useShownWallets(area: React.RefObject<HTMLElement | null>, isAsked: boolean): string[] {
  const [names, setNames] = React.useState("");
  React.useEffect(() => {
    const element = area.current;
    if (!isAsked || element == null) return;
    const read = () =>
      setNames(WALLETS.flatMap(([name, selector]) => (element.querySelector(selector) != null ? name : [])).join());
    read();
    const observer = new MutationObserver(read);
    observer.observe(element, { subtree: true, childList: true, attributeFilter: ["class"] });
    for (const tag of ["apple-pay-button", "inpost-izi-button"]) void element.ownerDocument.defaultView?.customElements.whenDefined(tag).then(read);
    return () => observer.disconnect();
  }, [isAsked]);
  return names === "" ? [] : names.split(",");
}

/**
 * The coupon code in the cart: what it takes off, or in a sentence why it does not yet, and what the buyer can do about
 * it. The server says the same when the payment starts, so the drawer never shows a discount the order does not have.
 */
function CartCouponLine() {
  const { money, lines, removeCoupon, restoreCoupon, retryCoupon, currency, locale } = useCartController();
  const { coupon, removed } = money;
  const text = useCheckoutTextResolver();
  const block = React.useRef<HTMLDivElement>(null);
  const acted = React.useRef(false);
  const status = coupon?.status ?? (removed != null ? "removed" : undefined);
  // The button the buyer used may go away with what it did: focus goes to the action in its place. Before the browser
  // paints, and also when the drawer's focus trap already took the focus to the drawer itself.
  React.useLayoutEffect(() => {
    const focused = document.activeElement;
    if (!acted.current || block.current == null) return;
    if (focused == null || focused.contains(block.current)) block.current.querySelector("button")?.focus();
    acted.current = false;
  }, [status]);

  const code = coupon?.code ?? removed;
  if (code == null) return null;
  const say = (key: CheckoutTextKey) => text(key).replace("{code}", () => linkSpelling(code));
  const format = (minor: number, of: string) => formatCurrency(minor, of, locale);
  const { shown, spoken, parts } = cartMoneySentence(money, {
    currency,
    locale,
    text,
    format,
    lines: lines.flatMap(({ line, details }) =>
      details == null ? [] : [{ productID: line.productID, name: details.name }],
    ),
  });
  // While the code is asked about again, its line stays and the amount waits.
  const waitingMinor = money.waits?.couponMinor;
  const discountMinor = coupon?.status === "applied" ? coupon.discountMinor : waitingMinor;
  const actions: [CheckoutTextKey, () => void][] =
    coupon == null
      ? [["couponRestore", restoreCoupon]]
      : coupon.status === "unchecked"
        ? [["couponRetry", retryCoupon], ["couponRemove", removeCoupon]]
        : [["couponRemove", removeCoupon]];

  return (
    <div
      ref={block}
      data-bitsnap-checkout-part="coupon"
      data-bitsnap-checkout-coupon={status}
      className="bsc-discounts"
    >
      {discountMinor != null && (
        <div data-bitsnap-checkout-discount="applied" data-bitsnap-checkout-discount-kind="coupon" className="bsc-discount">
          <span>{say("discountCouponNamed")}</span>
          <span className="bsc-line-price bsc-discount-sale">
            <Amount isWaiting={waitingMinor != null} like={`\u2212${format(discountMinor, currency)}`}>
              {`\u2212${format(discountMinor, currency)}`}
            </Amount>
          </span>
        </div>
      )}
      {/* One region for the life of the block, so a screen reader hears every change, a success too. */}
      <p role="status" className={cx("bsc-coupon-note", parts != null && "bsc-money-note")} data-hidden={shown === "" || undefined}>
        {parts != null ? <Amounts sentence={parts} /> : shown}
        {spoken !== "" && <span data-bitsnap-checkout-part="sr"> {spoken}</span>}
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

/**
 * The buyer's discounts above the total, as the Bitsnap checkout shows them
 * (C5): the customer discount never adds to the club or the coupon, the better
 * one applies. The ones that apply take their amount off; the ones that lost
 * are struck through and muted, a screen reader hears "not applied", and one
 * line says why. While a newer cart is asked, bars stand in for the amounts.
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
  const text = useCheckoutTextResolver();
  const notAppliedText = useCheckoutText("discountNotApplied");
  const struckReasonText = useCheckoutText("discountStruckReason");

  const outcome = discounts.outcome;
  if (outcome == null) {
    return null;
  }
  const label = (line: CartDiscountLine) => discountLabel(line, { text, locale });
  const amount = (line: CartDiscountLine) => {
    const minus = `\u2212${formatCurrency(line.minor, currency, locale)}`;
    return (
      <Amount isWaiting={discounts.pending} like={minus}>
        {minus}
      </Amount>
    );
  };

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
