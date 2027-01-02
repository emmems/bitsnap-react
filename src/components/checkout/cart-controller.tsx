import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import React from "react";
import { useInstrumentContext } from "@/src/analytics/instrument";
import { buyErrorText } from "./buy-error";
import { comingSoonUrlOf, pageNavigation } from "./coming-soon";
import {
  getProjectID,
  purchaseOf,
  readLocalCartLines,
  readLocalCartSignature,
  useCartProvider,
  getCheckoutSelection,
  storedCoupon,
  warmWalletAvailability,
  type LocalCartLine,
} from "./CartProvider";
import {
  findPanelSession,
  loyaltySessionToken,
  MAX_DISCOUNT_ITEMS,
  MAX_DISCOUNT_QUANTITY,
  shortHash,
  type CartDiscountItem,
} from "./cart-discounts";
import { canCheckCoupon } from "./cart-coupon";
import {
  addDelivery,
  answerInUse,
  cartSignature as signatureOf,
  expressButtons,
  keepPlaces,
  priceProducts,
  type CartMoney,
  type CartOnScreen,
} from "./cart-money";
import { forgetLinkCoupon, restoreLinkCoupon } from "./link-coupon";
import {
  cartCountriesQuery,
  cartDeliveryQuery,
  cartDiscountsQuery,
  cartPaymentMethodsQuery,
  cartCouponQuery,
} from "./cart-queries";
import {
  catalogUnitPrice,
  hasPayWhatYouWantLine,
  walletItems,
  type CartViewLine,
  type WalletItem,
} from "./cart-view";
import { HOST } from "./constants";
import {
  reportCheckoutStarted,
  reportShopEvent,
  type ShopEventItem,
} from "@/src/analytics/shop-tools";
import { reportsHostedCheckout } from "@/src/analytics/tools-identity";
import { sendAnalyticEvent } from "./frontent.analytics";
import { isErr } from "./lib/err";
import { getLocale } from "./locale";
import {
  effectivePaymentMethod,
  withoutCod,
  type PaymentMethod,
  type PaymentMethodChoice as Choice,
} from "./payment-method";
import type { Purchase } from "./purchase";
import { usePurchase } from "./PurchaseStatus";
import { resolvePendingOrder } from "./pending-order";
import { useCheckoutStore } from "./state";
import { useCheckoutText, useCheckoutTextResolver, useCheckoutTextsConfig } from "./texts.context";
import {
  useCartView,
  type CartViewState,
  type PriceCheck,
} from "./useCartView";

/**
 * The state and the logic of the cart, with no markup (PLAN.md D1).
 *
 * `CartControllerProvider` runs it once per cart and puts the result in a
 * context; the parts of the cart (`CartLines`, `CartCheckout`, ...) read it with
 * `useCartController()`. Presentation (slots, texts shown on screen, classes)
 * stays in the parts.
 *
 * The lines come from `useCartView()`: painted at once from the local snapshot,
 * revalidated in the background, and gated on the server's `priceVersion`
 * before `/buy` (part 1 §3.3-3.6, D2, D12, D18).
 */

export type CartCountry = { name: string; code: string };

export type CartController = {
  locale: string;

  /**
   * - `loading`: there are lines but nothing to show for any of them yet;
   * - `error`: that, and the server could not be asked;
   * - `empty`: no lines;
   * - `ready`: at least one line can be shown.
   */
  status: "loading" | "error" | "empty" | "ready";
  /** The lines in local order; a line without `details` waits for the server. */
  lines: CartViewLine[];
  /** Lines the server did not return: shown as unavailable, out of the total, block checkout (S15). */
  unavailable: CartViewState["unavailable"];
  /** Lines are shown from the device but the server could not be asked (inline row with retry). */
  refreshFailed: boolean;
  /** Sum of the lines in minor units. */
  total: number;
  /** False while some line has no known price (the total is not shown). */
  totalComplete: boolean;
  currency: string;
  isSomeProductDeliverable: boolean;
  /** Ids of the products `/buy` answered "not found" for. */
  missingItemIds: string[];
  /** Asks the server again. */
  retry(): void;
  /** Rejects when the cart could not be changed. `0` or less removes the line. */
  setQuantity(id: string, quantity?: number): Promise<void>;
  /** The unit price a line showed before its price changed while the drawer was open. */
  priceWas(lineId: string): number | undefined;
  /** The line shows an older snapshot price while the server is asked. */
  isRefreshing(productID: string): boolean;
  /** Some price changed: the buyer checks the total and clicks again. */
  showReviewPrices: boolean;

  /**
   * The amounts of the footer, the coupon code, the buyer's discounts and the delivery: only what the server said about
   * exactly this cart (`cart-money.ts`).
   */
  money: CartMoney;
  /** The discounts shown are for this buyer alone, and the order page has to learn who they are. */
  confirmsEmail: boolean;
  removeCoupon(): void;
  /** Puts back the code the buyer has just taken off. */
  restoreCoupon(): void;
  /** Asks again after a failed check. */
  retryCoupon(): void;

  /** Express buttons (D12, N1, N2). */
  wallets: {
    /**
     * Mounted once the server confirmed the cart; kept until it is empty or the
     * drawer closes. Not mounted when they would charge another price than
     * the footer says (`expressButtons`).
     */
    mounted: boolean;
    /** No click or key starts a wallet while a line is unconfirmed or price-marked, or a discount is asked about. */
    inert: boolean;
    /** Apple Pay and Google Pay are hidden while a line is pay-what-you-want. */
    oneClick: boolean;
    /** Always the whole local cart. */
    items: WalletItem[];
    /** The code of the cart needs the buyer's e-mail, which these buttons learn too late: they charge without it. */
    ignoresCoupon: boolean;
  };
  /** Who pays for the cart now, and what became of the last payment. */
  purchase: Purchase;

  countries: CartCountry[] | undefined;
  /** The country the cart is for, `undefined` until the stored one is read or when there is none. */
  country: string | undefined;
  /** The hint waits for the answer: the country is read asynchronously. */
  isCountryMissing: boolean;
  setCountry(code: string): void;
  countrySelectorId: string;
  countryHintId: string;

  isApplePayAvailable: boolean | undefined;

  /**
   * What the seller offers for this cart and the method shown as selected (the
   * buyer's pick, or the first offered); `null` when there is nothing to choose.
   */
  paymentChoice: { choice: Choice; selected: PaymentMethod } | null;
  selectMethod(method: PaymentMethod): void;
  /** Wraps the options, so that focus can move to the selected one. */
  paymentMethodsRef: React.RefObject<HTMLDivElement | null>;

  checkout(): Promise<void>;
  /** The order is being created (the payment options are locked meanwhile). */
  isStartingCheckout: boolean;
  /** `isStartingCheckout`, or waiting for prices or the payment options (the button shows a spinner). */
  isCheckingOut: boolean;
  canCheckout: boolean;

  /** The error of the last action, else the notice raised outside of the drawer; `""` for none. */
  error: string;
  /** Raised outside of the drawer (for example a failed redirect of `window.cart.buyProduct`). */
  notice: string | undefined;
};

const CartControllerContext = React.createContext<CartController | null>(null);

export function useCartController(): CartController {
  const controller = React.useContext(CartControllerContext);
  if (controller == null) {
    throw new Error("useCartController must be used inside CartControllerProvider");
  }
  return controller;
}

export function CartControllerProvider({
  locale,
  open,
  children,
}: {
  locale?: string;
  open?: boolean;
  children: React.ReactNode;
}) {
  const controller = useCartControllerState(locale, open);
  return (
    <CartControllerContext.Provider value={controller}>
      {children}
    </CartControllerContext.Provider>
  );
}

/** How long the `/payment-methods` key lags behind quick quantity changes (P12). */
const PAYMENT_METHODS_DEBOUNCE_MS = 300;
/** `cart_opened` waits this long for the server before it reports what it has. */
const CART_OPENED_FALLBACK_MS = 2000;
/** A longer timer fires at once. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/** The lines with a known price, for the analytics tools of the shop. */
const shopEventItems = (lines: CartViewLine[]): ShopEventItem[] =>
  lines.flatMap(({ line, details, unitPrice }) =>
    details == null || unitPrice == null
      ? []
      : [
          {
            itemID: line.productID,
            name: details.name,
            priceMinor: unitPrice,
            quantity: line.quantity,
          },
        ],
  );

/** What `/buy` prices per line: id, quantity, amount, stored version (N5). */
const contentOf = (lines: LocalCartLine[]) =>
  JSON.stringify(lines.map((l) => [l.id, l.quantity, l.amount, l.priceVersion]));
const amountsOf = (lines: LocalCartLine[]) =>
  JSON.stringify(lines.map((l) => [l.id, l.amount]));

/**
 * `value`, following it with a delay. The first defined value is not delayed;
 * `flush()` catches up at once.
 */
function useDebounced(value: string | undefined, ms: number) {
  const [debounced, setDebounced] = React.useState(value);
  const latest = React.useRef(value);
  latest.current = value;
  React.useEffect(() => {
    if (value === debounced) {
      return;
    }
    if (value === undefined || debounced === undefined) {
      setDebounced(value);
      return;
    }
    const timer = setTimeout(() => setDebounced(latest.current), ms);
    return () => clearTimeout(timer);
  }, [value]);
  const flush = React.useCallback(() => setDebounced(latest.current), []);
  return [debounced, flush] as const;
}

function useCartControllerState(
  localeProp?: string,
  open?: boolean,
): CartController {
  const provider = useCartProvider();
  const instrument = useInstrumentContext();
  const locale = localeProp ?? getLocale();
  const cart = useCartView(locale, open);
  const { view } = cart;

  const unavailableProductsText = useCheckoutText("unavailableProducts");
  const updateFailedText = useCheckoutText("updateFailed");
  const resolveCheckoutText = useCheckoutTextResolver();
  const countrySelectorId = React.useId();
  const countryHintId = React.useId();

  const { mutateAsync: setCountryAsync } = useMutation({
    mutationFn: provider.setCountry,
  });
  const { mutateAsync: clearCart } = useMutation({
    mutationFn: provider.clearCart,
  });

  const [errMsg, setErrMsg] = React.useState("");
  // Raised outside of the drawer (for example a failed redirect of `window.cart.buyProduct`).
  const notice = useCheckoutStore((state) => state.notice);
  React.useEffect(
    () => () => useCheckoutStore.getState().setNotice(undefined),
    [],
  );
  const { unavailable } = cart;
  const shownError =
    errMsg || notice || (unavailable.length > 0 ? unavailableProductsText : "");
  const [missingItemIds, setMissingItemIds] = React.useState<string[]>([]);
  const [showReviewPrices, setShowReviewPrices] = React.useState(false);
  const [gateFailed, setGateFailed] = React.useState(false);
  const [isCheckingPrices, setIsCheckingPrices] = React.useState(false);

  const {
    mutateAsync: continueToCheckoutAsync,
    isPending: isContinueToCheckoutLoading,
  } = useMutation({
    mutationFn: provider.redirectToNextStep,
    // Offline fails like any network error: a paused mutation would resume
    // later, maybe after the drawer closed (S12).
    networkMode: "always",
  });

  const { data: availableCountries } = useQuery(
    cartCountriesQuery(provider.getAvailableCountries),
  );
  // Apple Pay and Google Pay are asked about at the open, next to `/products`,
  // not once their buttons mount after it; one shared, cached answer serves
  // the buttons too (slice 5). Not for a cart whose one-click buttons are
  // hidden (a pay-what-you-want line, N2) or that is empty.
  const oneClick = !hasPayWhatYouWantLine(view);
  const projectID = getProjectID();
  const askWallets =
    open !== false && view.lines.length > 0 && oneClick && projectID != null;
  React.useEffect(() => {
    if (askWallets && projectID != null) {
      warmWalletAvailability(projectID);
    }
  }, [askWallets, projectID]);
  const { data: isApplePayAvailable } = useQuery({
    queryKey: ["cart-one-click-payment", projectID],
    queryFn: provider.checkIfApplePayIsAvailable,
    enabled: askWallets,
  });
  const { data: countryData, refetch: refetchCountry } = useQuery({
    queryKey: ["cart-country"],
    queryFn: provider.getCountry,
  });

  const selectedCountry =
    countryData != null && !isErr(countryData) && countryData != ""
      ? countryData
      : undefined;

  // Whether the shop lets the buyer pay by hand (transfer / BLIK to a phone)
  // or on delivery for this cart. Asked once per cart content and country
  // (cash on delivery is for Poland only); any failure means "no choice".
  // Without a country "Next step" is disabled, so there is nothing to ask yet.
  // Until a new country or cart is answered, the last choice stays on screen
  // without cash on delivery, which the new answer may not offer. The key
  // follows the local lines (the request body is built from them), debounced
  // so quick quantity changes send one request (P12).
  const queryClient = useQueryClient();
  const [cartSignature, flushCartSignature] = useDebounced(
    cart.localSignature.length === 0 || selectedCountry == null
      ? undefined
      : cart.localSignature,
    PAYMENT_METHODS_DEBOUNCE_MS,
  );
  const paymentMethodsQuery = (signature: string | undefined) =>
    cartPaymentMethodsQuery(
      getProjectID(),
      locale,
      selectedCountry,
      signature,
      provider.getPaymentMethodChoice,
    );
  const {
    data: paymentMethodChoiceData,
    isPlaceholderData: isPaymentMethodChoicePlaceholder,
  } = useQuery({
    ...paymentMethodsQuery(cartSignature),
    enabled: cartSignature != null,
    placeholderData: (previous: Choice | null | undefined) =>
      previous === undefined ? undefined : withoutCod(previous),
  });
  const paymentMethodChoice =
    cartSignature != null ? (paymentMethodChoiceData ?? null) : null;
  const [selectedPaymentMethod, setSelectedPaymentMethod] = React.useState<
    PaymentMethod | undefined
  >(undefined);
  const [isWaitingForChoice, setIsWaitingForChoice] = React.useState(false);
  const paymentMethodsRef = React.useRef<HTMLDivElement>(null);

  const countries = isErr(availableCountries) ? [] : availableCountries;

  // The buyer's discounts (customer, club, coupon), asked once the drawer is
  // open with lines the server can price. The panel session is read
  // synchronously at each opening, so a signed-in buyer is never asked
  // anonymously first and the express buttons are held from the first render.
  // The lines follow quantity changes with the same delay as the payment
  // methods; until the new answer, the last one keeps its labels and bars
  // stand in for its amounts.
  const [visits, setVisits] = React.useState(0);
  React.useEffect(() => {
    // They may have signed in or out in another tab.
    const onReturn = () => {
      if (document.visibilityState === "visible") setVisits((count) => count + 1);
    };
    document.addEventListener("visibilitychange", onReturn);
    return () => document.removeEventListener("visibilitychange", onReturn);
  }, []);
  const panelSession = React.useMemo(
    () =>
      open === false || projectID == null
        ? undefined
        : findPanelSession(projectID, HOST),
    [open, projectID, visits],
  );
  const couponCode = getCheckoutSelection().couponCode || undefined;

  const discountItems: CartDiscountItem[] = view.lines.map((item) => {
    // The amount `/buy` sends: the buyer's own, else the shown suggested price.
    const amount =
      item.payWhatYouWant === "amount"
        ? item.line.amount
        : item.payWhatYouWant === "suggested"
          ? item.unitPrice
          : undefined;
    return {
      productId: item.line.productID,
      quantity: item.line.quantity,
      ...(amount != null ? { amount } : {}),
    };
  });
  const discountItemsSignature =
    open !== false &&
    cart.unavailable.length === 0 &&
    discountItems.length > 0 &&
    discountItems.length <= MAX_DISCOUNT_ITEMS &&
    discountItems.every(
      (item) => item.quantity >= 1 && item.quantity <= MAX_DISCOUNT_QUANTITY,
    )
      ? JSON.stringify(discountItems)
      : undefined;
  const [askedDiscountItems] = useDebounced(
    discountItemsSignature,
    PAYMENT_METHODS_DEBOUNCE_MS,
  );
  const {
    data: discountData,
    dataUpdatedAt: discountsAnsweredAt,
    isPlaceholderData: isDiscountPlaceholder,
    isFetching: isDiscountFetching,
  } = useQuery({
      ...cartDiscountsQuery(
        askedDiscountItems != null && projectID != null
          ? {
              host: HOST,
              projectID,
              locale,
              items: JSON.parse(askedDiscountItems) as CartDiscountItem[],
              ...(couponCode != null ? { couponCode } : {}),
              ...(panelSession != null ? { panelSession } : {}),
            }
          : undefined,
      ),
      placeholderData: keepPreviousData,
    });
  // The previous answer stands in for a new one only within one opening: a
  // reopened drawer (maybe with another cart) waits for its own first answer.
  const discountsAnswered = React.useRef(false);
  const discountsOpen = React.useRef(open);
  if (discountsOpen.current !== open) {
    discountsOpen.current = open;
    discountsAnswered.current = false;
  }
  if (discountData !== undefined && !isDiscountPlaceholder) {
    discountsAnswered.current = true;
  }
  const discountContext =
    isDiscountPlaceholder && !discountsAnswered.current
      ? undefined
      : discountData;
  // The coupon of the cart for a buyer who is not signed in: the answer above has
  // it for one who is (and an older server does not).
  const hasBuyerCoupon = panelSession != null && discountContext?.coupon != null;
  const waitsForBuyer = panelSession != null && discountItemsSignature != null && discountContext === undefined;
  const askedCouponItems =
    couponCode != null && askedDiscountItems != null
      ? (JSON.parse(askedDiscountItems) as CartDiscountItem[])
      : undefined;
  const canAskCoupon = askedCouponItems != null && canCheckCoupon(askedCouponItems);
  // Lines without a price yet are not a cart the server cannot check.
  const waitsForLines =
    askedCouponItems == null && view.status !== "fresh" && view.status !== "unavailable-refresh";
  const {
    data: couponData,
    dataUpdatedAt: couponAnsweredAt,
    isFetching: isCouponFetching,
  } = useQuery(
    cartCouponQuery(
      canAskCoupon && !hasBuyerCoupon && !waitsForBuyer && projectID != null && couponCode != null
        ? { host: HOST, projectID, code: couponCode, items: askedCouponItems }
        : undefined,
    ),
  );
  const [removed, setRemoved] = React.useState<{ code: string; isFromLink: boolean }>();
  React.useEffect(() => setRemoved(undefined), [open]);

  const signature = (items: string | undefined, localLines: string | undefined) =>
    signatureOf({
      items,
      lines: localLines,
      country: selectedCountry,
      code: couponCode,
      locale,
      session: panelSession == null ? undefined : `${panelSession.host}:${shortHash(panelSession.token)}`,
    });
  const onScreen: CartOnScreen = {
    signature: signature(discountItemsSignature, cart.localSignature),
    code: couponCode,
    removed: couponCode == null ? removed?.code : undefined,
    totalMinor: view.sum,
    isComplete: view.sumComplete,
    isSettled: view.status === "fresh" || view.status === "unavailable-refresh",
    currency: view.currency,
    isSignedIn: panelSession != null,
    now: Date.now(),
  };
  const askedItemsSignature = signature(askedDiscountItems, cart.localSignature);
  const answers = {
    coupon: {
      askedFor: canAskCoupon || waitsForLines ? askedItemsSignature : undefined,
      value: couponData,
      isAsking: waitsForLines || isCouponFetching,
      at: couponAnsweredAt,
    },
    discounts: {
      askedFor: discountItemsSignature == null ? undefined : askedItemsSignature,
      value: discountContext,
      isAsking: isDiscountFetching,
      isOld: isDiscountPlaceholder,
      at: discountsAnsweredAt,
    },
  };
  const products = priceProducts(onScreen, answers);
  const codeAnswer = answerInUse(onScreen.isSignedIn, answers);

  // The hint waits for the answer: the country is read asynchronously.
  const isCountryMissing = countryData !== undefined && selectedCountry == null;

  // What the delivery costs, for a cart with something to ship. Asked with the
  // same delayed key as the payment methods; nothing waits for the answer.
  // With a coupon code it is asked when the price of the products is known:
  // "free delivery over X" counts them after the discount.
  // Who the buyer is matters to the delivery only through what their code does.
  const deliveryBuyer = couponCode != null ? panelSession : undefined;
  const {
    data: deliveryData,
    isPlaceholderData: isDeliveryPlaceholder,
    isFetching: isDeliveryFetching,
  } = useQuery({
    ...cartDeliveryQuery(
      projectID,
      locale,
      selectedCountry,
      couponCode,
      cartSignature,
      async () =>
        provider.getDelivery(
          deliveryBuyer != null && projectID != null
            ? { sessionToken: await loyaltySessionToken(deliveryBuyer.host, projectID, deliveryBuyer.token) }
            : undefined,
        ),
      deliveryBuyer != null ? `${products.deliveryKey}:${shortHash(deliveryBuyer.token)}` : products.deliveryKey,
    ),
    enabled:
      open !== false && cartSignature != null && view.isSomeProductDeliverable && products.deliveryKey != null,
  });
  const { texts: ownTexts } = useCheckoutTextsConfig();
  // A shop with its own note about the delivery keeps it as it wrote it.
  const isDeliveryShown = ownTexts?.extrasCalculatedNext == null && ownTexts?.shippingTaxesNext == null;
  const money = addDelivery(
    products,
    onScreen,
    {
      // `undefined`: nothing to send. The delayed cart is not the one on screen while the country is being read or the
      // lines have just changed: the question comes in a moment. Without a country nobody can answer it.
      askedFor: view.isSomeProductDeliverable
        ? signature(discountItemsSignature, isCountryMissing ? cart.localSignature : cartSignature)
        : undefined,
      value: isCountryMissing ? null : deliveryData,
      isAsking: isDeliveryFetching,
      isOld: isDeliveryPlaceholder,
    },
    { isShown: isDeliveryShown },
  );
  // What the footer shows: while the price is asked, the places of the last one. Another opening has its own.
  const lastMoney = React.useRef<{ open: boolean | undefined; money: CartMoney }>(undefined);
  if (money.isAsking !== true) lastMoney.current = { open, money };
  const footerMoney = keepPlaces(
    money,
    onScreen,
    lastMoney.current?.open === open ? lastMoney.current?.money : undefined,
    isDeliveryShown && view.isSomeProductDeliverable && !isCountryMissing,
  );

  // Everything the price is made of, asked again together: one new part next to an old one is the price of no cart. The
  // wallet buttons follow the same number.
  const askPriceAgain = useCheckoutStore((state) => state.askPricesAgain);
  const priceRound = useCheckoutStore((state) => state.priceRound);
  const seenPriceRound = React.useRef(priceRound);
  React.useEffect(() => {
    if (seenPriceRound.current === priceRound) return;
    seenPriceRound.current = priceRound;
    // The answer may be about newer prices than the ones on screen.
    cart.retry();
    for (const part of ["cart-coupon", "cart-discounts", "cart-delivery"]) {
      void queryClient.invalidateQueries({ queryKey: [part] });
    }
  }, [priceRound, cart, queryClient]);
  // The code ends: ask then. A server that still takes it, by its own clock, is asked again a little later.
  const couponExpiresAt = couponCode == null || open === false ? undefined : codeAnswer.value?.expiresAtMs;
  React.useEffect(() => {
    if (couponExpiresAt == null) return;
    let timer: ReturnType<typeof setTimeout>;
    const wait = () => {
      const left = couponExpiresAt - Date.now();
      timer = setTimeout(left > MAX_TIMER_MS ? wait : askPriceAgain, left > 0 ? Math.min(left + 1000, MAX_TIMER_MS) : 30_000);
    };
    wait();
    return () => clearTimeout(timer);
  }, [couponExpiresAt, codeAnswer.at, askPriceAgain]);
  const removeCoupon = () => {
    if (couponCode == null) return;
    const isFromLink = projectID != null && forgetLinkCoupon(projectID, couponCode, { tell: true });
    setRemoved({ code: couponCode, isFromLink });
    storedCoupon.write(undefined);
  };
  const restoreCoupon = () => {
    if (removed == null) return;
    storedCoupon.write(removed.code);
    if (removed.isFromLink && projectID != null) restoreLinkCoupon(projectID, removed.code);
    setRemoved(undefined);
  };

  const express = expressButtons(onScreen, money, answers.discounts);

  const lines = view.lines;
  const itemCount = lines.reduce((sum, item) => sum + item.line.quantity, 0);

  // A stored country the shop does not ship to (or none at all) would leave the checkout button disabled.
  const autoSelectedCountry = React.useRef(false);
  React.useEffect(() => {
    if (
      autoSelectedCountry.current ||
      countries == null ||
      countries.length === 0 ||
      countryData == null ||
      (selectedCountry != null &&
        countries.some((el) => el.code === selectedCountry))
    ) {
      return;
    }
    autoSelectedCountry.current = true;
    setCountryAsync(countries[0].code)
      .then(() => refetchCountry())
      .catch(() => {});
  }, [countries, countryData, selectedCountry]);

  // One `cart_opened` per opening of the drawer: when the server confirmed the
  // cart, or after 2 s with what is known then (offline).
  const opened = React.useRef(false);
  const latestView = React.useRef(view);
  latestView.current = view;
  const reportOpened = React.useCallback(() => {
    if (opened.current) {
      return;
    }
    opened.current = true;
    const current = latestView.current;
    instrument.track("cart_opened", {
      item_count: current.lines.reduce((sum, item) => sum + item.line.quantity, 0),
      value_minor: current.sum,
      currency: current.currency,
    });
    const items = shopEventItems(current.lines);
    if (items.length > 0) {
      reportShopEvent({ type: "cart_viewed", currency: current.currency, items });
    }
  }, [instrument]);
  React.useEffect(() => {
    if (view.status === "fresh" || view.status === "empty") {
      reportOpened();
    }
  }, [view.status, reportOpened]);
  React.useEffect(() => {
    const timer = setTimeout(reportOpened, CART_OPENED_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [reportOpened]);

  /** `add_to_cart` / `remove_from_cart` for a quantity change in the drawer. */
  function trackQuantityChange(
    item: CartViewLine,
    previousQuantity: number,
    newQuantity: number,
  ) {
    const details = item.details;
    const delta = newQuantity - previousQuantity;
    if (details == null || delta === 0) {
      return;
    }
    const price = item.unitPrice ?? catalogUnitPrice(details);
    const productID =
      cart.catalogProductID(item.line.productID) ?? item.line.productID;
    instrument.track(
      delta > 0 ? "add_to_cart" : "remove_from_cart",
      {
        qty: Math.abs(delta),
        value_minor: Math.round(price * Math.abs(delta)),
        currency: details.currency,
      },
      {
        product_id: productID,
        variant_id: productID !== item.line.productID ? item.line.productID : null,
      },
    );
    reportShopEvent({
      type: delta > 0 ? "cart_added" : "cart_removed",
      currency: details.currency,
      items: [
        {
          itemID: item.line.productID,
          name: details.name,
          priceMinor: price,
          quantity: Math.abs(delta),
        },
      ],
    });
  }

  const startedCheckout = React.useRef(false);
  const purchase = purchaseOf();
  const { isOpen: isPaymentOpen } = usePurchase(purchase);

  /**
   * A local, synchronous write (D2): the line, the total and the count follow
   * in the same render, nothing is refetched. Rejects (and shows
   * `updateFailed`) when the storage refused the write; the stored cart, and
   * so the view, stays as it was.
   */
  async function shouldUpdate(id: string, newQuantity?: number) {
    if (newQuantity == null) {
      return;
    }
    const item = lines.find((entry) => entry.line.id === id);
    const previousQuantity =
      readLocalCartLines().find((line) => line.id === id)?.quantity ??
      item?.line.quantity ??
      0;
    try {
      const result =
        newQuantity <= 0
          ? await provider.removeProductFromCart({ id })
          : await provider.updateQuantity({ id, quantity: newQuantity });
      if (isErr(result)) {
        throw new Error(`cannot change the cart: ${result.error}`);
      }
    } catch (e) {
      setErrMsg(updateFailedText);
      throw e;
    }
    setErrMsg((message) => (message === updateFailedText ? "" : message));
    if (item != null) {
      trackQuantityChange(item, previousQuantity, Math.max(0, newQuantity));
    }
  }

  async function continueToCheckout() {
    // Also from a button of the site: the order would stand next to a payment that may still go through.
    if (purchase.view().isOpen) return;
    try {
      setErrMsg("");
      setMissingItemIds([]);
      setGateFailed(false);
      useCheckoutStore.getState().setNotice(undefined);

      // The buyer must have seen every price they pay (D18): "Next step" never
      // sends `/buy` on snapshot data or on a price shown too briefly. `/buy`
      // is built from storage, so a change from another tab while the payment
      // options load runs the gate again, and a second one stops (N5). A
      // changed `amount` stops at once: it was not on screen when approved.
      const opening = cart.opening();
      let paymentMethod: PaymentMethod | undefined;
      let shownAmounts: Record<string, number> = {};
      let content = "";
      for (let attempt = 0; ; attempt++) {
        setIsCheckingPrices(true);
        let gate: PriceCheck;
        try {
          gate = await cart.checkPrices();
        } finally {
          setIsCheckingPrices(false);
        }
        if (gate.result === "cancelled") {
          return;
        }
        if (gate.result === "failed") {
          setGateFailed(true);
          return;
        }
        if (gate.result === "marked") {
          setShowReviewPrices(true);
          return;
        }
        if (gate.result !== "pass") {
          return;
        }
        shownAmounts = gate.shownAmounts;
        setShowReviewPrices(false);
        // What the gate approved, not a later read: a write in between must not
        // become the accepted content (S12).
        const gated = gate.lines;

        // A click before the choice arrived waits for it (at most the request
        // timeout); a choice the buyer has not seen yet is shown, not used. The
        // last choice shown in the meantime is used if the new one still offers
        // the selected method. A key that still lags behind a quantity change
        // is caught up first (N7).
        const signature = readLocalCartSignature();
        const localSignature =
          signature.length === 0 || selectedCountry == null ? undefined : signature;
        let choice = paymentMethodChoice;
        paymentMethod =
          choice != null
            ? effectivePaymentMethod(choice, selectedPaymentMethod)
            : undefined;
        if (
          localSignature != null &&
          (paymentMethodChoiceData === undefined ||
            isPaymentMethodChoicePlaceholder ||
            cartSignature !== localSignature)
        ) {
          flushCartSignature();
          setIsWaitingForChoice(true);
          try {
            choice = await queryClient
              .fetchQuery(paymentMethodsQuery(localSignature))
              .catch(() => null);
          } finally {
            setIsWaitingForChoice(false);
          }
          if (choice == null) {
            paymentMethod = undefined;
          } else if (paymentMethod == null || !choice.methods.includes(paymentMethod)) {
            // Let the buyer see the options first; focus moves to the selected one.
            window.setTimeout(() => {
              paymentMethodsRef.current
                ?.querySelector<HTMLInputElement>("input:checked")
                ?.focus();
            }, 0);
            return;
          }
        }
        const current = readLocalCartLines();
        content = contentOf(current);
        if (content === contentOf(gated)) {
          break;
        }
        if (attempt > 0 || amountsOf(current) !== amountsOf(gated)) {
          setShowReviewPrices(true);
          return;
        }
      }

      if (lines.length > 0) {
        if (!startedCheckout.current) {
          startedCheckout.current = true;
          instrument.track("checkout_started", {
            item_count: itemCount,
            checkout_type: "cart",
            value_minor: view.sum,
            currency: view.currency,
          });
        }
        try {
          sendAnalyticEvent({
            event: "initiateCheckout",
            items: lines.map((item) => ({
              id: item.line.productID,
              name: item.details?.name ?? "",
              price: item.unitPrice ?? 0,
              quantity: item.line.quantity,
              currency: item.details?.currency ?? "PLN",
            })),
          });
        } catch (e) {}
        if (projectID != null && reportsHostedCheckout(projectID))
          reportCheckoutStarted({
            currency: view.currency,
            items: shopEventItems(lines),
          });
      }

      // Closed since the click (S3).
      if (opening == null || cart.opening() !== opening) {
        return;
      }
      const response = await continueToCheckoutAsync({
        ...(paymentMethod != null ? { paymentMethod } : {}),
        shownAmounts,
        // Checked again right before the request (S12).
        accept: (stored) =>
          cart.opening() === opening && contentOf(stored) === content,
      });

      if (isErr(response)) {
        // Another payment has this purchase: the text about it is in the cart.
        if (response.error == "payment-open" || response.error == "already-paid") return;
        if (response.error == "cart-changed") {
          setShowReviewPrices(cart.opening() === opening);
          return;
        }
        // The shop takes no payments yet: its "payments soon" page lets the
        // buyer leave an e-mail. The cart stays, nothing is remembered as paid.
        const comingSoonUrl = comingSoonUrlOf(response);
        if (comingSoonUrl != null) {
          // Closed while the request ran (S3): the buyer stays on the page.
          if (cart.opening() === opening) {
            pageNavigation.open(comingSoonUrl);
          }
          return;
        }
        // The seller may have changed the payment methods in the meantime.
        void queryClient.invalidateQueries({ queryKey: ["cart-payment-methods"] });
        if (response.error == "price-changed") {
          // The server won the race: ask again past the HTTP cache, mark what
          // changed and let the next click go through the gate (D18, N3).
          setShowReviewPrices(true);
          if ((await cart.recheckPrices()) === "failed") {
            setGateFailed(true);
          }
        } else if (response.error == "item-ids-not-found") {
          setErrMsg(unavailableProductsText);
          if ("data" in response && Array.isArray(response.data)) {
            setMissingItemIds(response.data as string[]);
          }
        } else if (
          paymentMethod === "cod" &&
          response.error == "gateway-not-configured"
        ) {
          // The shop turned cash on delivery off, or this cart does not qualify.
          setErrMsg(resolveCheckoutText("paymentMethodCodUnavailable"));
        } else {
          setErrMsg(buyErrorText(response, resolveCheckoutText));
        }
        return;
      }

      // The cart stays until the order is paid (or placed, for cash on
      // delivery); without an order to ask about it is cleared now.
      if (resolvePendingOrder(response) == null) await clearCart();
      window.location.href = response.url;
    } catch (e: unknown) {
      console.warn("checkout failed", e);
      setErrMsg(resolveCheckoutText("checkoutFailed"));
    }
  }

  // Express buttons mount the first time the server confirmed the cart and
  // stay mounted (an open wallet sheet is never unmounted) until it is empty.
  const walletsMounted = React.useRef(false);
  if (lines.length === 0) {
    walletsMounted.current = false;
  } else if (view.status === "fresh") {
    walletsMounted.current = true;
  }

  const hasDetails = lines.some((item) => item.details != null);
  const status: CartController["status"] =
    lines.length + unavailable.length === 0
      ? "empty"
      : !hasDetails && unavailable.length === 0
        ? view.failed
          ? "error"
          : "loading"
        : "ready";

  const isCheckingOut =
    isContinueToCheckoutLoading || isWaitingForChoice || isCheckingPrices;

  // The header's count leaves out what cannot be bought: lines the server did
  // not return and lines `/buy` reported missing (both show "unavailable").
  const unavailableQuantity =
    unavailable.reduce((sum, { line }) => sum + line.quantity, 0) +
    lines.reduce(
      (sum, item) =>
        missingItemIds.includes(item.line.productID)
          ? sum + item.line.quantity
          : sum,
      0,
    );
  // A layout effect: the header re-renders with the new count before the frame
  // that shows the unavailable row is painted, never one frame later.
  React.useLayoutEffect(() => {
    useCheckoutStore.setState({ unavailableInCart: unavailableQuantity });
  }, [unavailableQuantity]);
  React.useEffect(
    () => () => useCheckoutStore.setState({ unavailableInCart: 0 }),
    [],
  );

  return {
    locale,
    status,
    lines,
    unavailable,
    refreshFailed:
      status === "ready" && (view.status === "unavailable-refresh" || gateFailed),
    total: view.sum,
    totalComplete: view.sumComplete,
    currency: view.currency,
    isSomeProductDeliverable: view.isSomeProductDeliverable,
    missingItemIds,
    retry: () => {
      setGateFailed(false);
      cart.retry();
    },
    setQuantity: shouldUpdate,
    priceWas: cart.priceWas,
    isRefreshing: cart.isRefreshing,
    showReviewPrices: showReviewPrices && lines.length > 0,
    money: footerMoney,
    confirmsEmail:
      footerMoney.discounts?.outcome != null && (footerMoney.confirmsEmail ?? discountContext?.confirmsEmail ?? false),
    removeCoupon,
    restoreCoupon,
    retryCoupon: askPriceAgain,
    purchase,
    wallets: {
      mounted: walletsMounted.current && express !== "held",
      inert: cart.walletsInert || unavailable.length > 0 || express === "inert",
      oneClick,
      items: walletItems(view),
      // The wallet gives the e-mail only with the payment, after the sheet showed the price.
      ignoresCoupon: money.isOnlyForBuyer,
    },
    countries,
    country: selectedCountry,
    isCountryMissing,
    setCountry: (code) => {
      setCountryAsync(code).then(() => {
        refetchCountry().then().catch();
      });
    },
    countrySelectorId,
    countryHintId,
    isApplePayAvailable,
    paymentChoice:
      paymentMethodChoice != null
        ? {
            choice: paymentMethodChoice,
            selected: effectivePaymentMethod(
              paymentMethodChoice,
              selectedPaymentMethod,
            ),
          }
        : null,
    selectMethod: setSelectedPaymentMethod,
    paymentMethodsRef,
    checkout: continueToCheckout,
    isStartingCheckout: isContinueToCheckoutLoading,
    isCheckingOut,
    canCheckout: !(
      status !== "ready" ||
      isCheckingOut ||
      isPaymentOpen ||
      selectedCountry == null ||
      unavailable.length > 0
    ),
    error: shownError,
    notice,
  };
}
