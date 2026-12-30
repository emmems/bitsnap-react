import { keepPreviousData, useQuery } from "@tanstack/react-query";
import React from "react";
import { getCheckoutSelection, getProjectID, purchaseOf } from "./CartProvider";
import { getLocale } from "./locale";
import type { PurchaseRefusal } from "./purchase";
import { IsInCart, showPurchase, usePurchase } from "./PurchaseStatus";
import { useCheckoutStore } from "./state";
import { useCheckoutTextResolver, useCheckoutTextsConfig } from "./texts.context";
import { failureOf, quoteWallet, startWalletSession, type WalletQuote } from "./wallet-session";

/** A total is asked again while the page is in sight. One that is older than this was not seen for a while. */
const ASK_AGAIN_MS = 60_000;
/** And on the way to the button: the sheet of goods that are not sent cannot show a price that changed since it opened. */
const FRESH_MS = 5_000;
const OLD_MS = 90_000;

/** After these the cart shows a price that is not true any more. */
const ASKS_PRICES: ReadonlySet<PurchaseRefusal> = new Set<PurchaseRefusal>(["price", "cart", "method", "free"]);

/**
 * What both wallet buttons share: the server's total of the lines they pay for, whether the button may be pressed, and the
 * purchase they belong to. A sheet opens only with the total of exactly this cart: one of another cart, or from before a
 * price changed, is never shown.
 *
 * `isCart`: the button pays for the cart. Any other one pays for its own products and leaves the cart alone.
 */
export function useWallet({ method, items, isAvailable, isCart: isCartOfSite = false }: {
  method: "apple_pay" | "google_pay";
  items: readonly { id: string; quantity: number }[];
  isAvailable: boolean;
  isCart?: boolean;
}) {
  const projectID = getProjectID() ?? "";
  const locale = useCheckoutTextsConfig().locale ?? getLocale();
  const text = useCheckoutTextResolver();
  const isInCart = React.useContext(IsInCart);
  const isCart = isInCart || isCartOfSite;
  const purchase = purchaseOf(isCart ? undefined : `bitsnap-button-order:${items.map(({ id }) => id).sort().join()}`);
  const { isOpen } = usePurchase(purchase);
  const pressed = React.useRef<Element>(null);
  /** The purchase of the last press. */
  const pressedFor = React.useRef<string>(undefined);
  const priceRound = useCheckoutStore((state) => state.priceRound);
  const { country, couponCode: code, selectedDeliveryMethod: deliveryMethod, postalCode: postCode, email } = getCheckoutSelection();
  const lines = items.map(({ id, quantity }) => ({ id, quantity }));
  const choice = { code: code || undefined, country, deliveryMethod, postCode };
  const { data, isPlaceholderData, isFetching, dataUpdatedAt, refetch } = useQuery({
    queryKey: ["wallet-quote", projectID, lines, choice, locale, priceRound],
    queryFn: (): Promise<WalletQuote | "none"> => quoteWallet(projectID, lines, choice, locale).catch(() => "none" as const),
    placeholderData: keepPreviousData,
    enabled: isAvailable,
    refetchInterval: ASK_AGAIN_MS,
  });
  const quote = data === "none" ? undefined : data;
  const isOld = isFetching && Date.now() - dataUpdatedAt > OLD_MS;

  return {
    text,
    locale,
    quote,
    purchase,
    /** The cart says it once, for all its buttons. */
    isAlone: !isInCart,
    /** `waiting`: the total is being asked, or a payment is open. `off`: no total can be had; the checkout works. */
    place: data === undefined || isPlaceholderData || isOld || isOpen ? "waiting" : quote == null ? "off" : "ready",
    /** The pointer or the focus comes to the button. */
    approach: () => void (isAvailable && !isFetching && Date.now() - dataUpdatedAt > FRESH_MS && refetch()),
    /** The payment that a press starts, `undefined` when another one was started meanwhile. */
    start(opensWith: WalletQuote, onEnd?: (end: "paid" | "failed") => void) {
      if (purchase.view().isOpen) return undefined;
      purchase.say(undefined);
      pressed.current = document.activeElement;
      pressedFor.current = purchase.id();
      return startWalletSession({ projectID, locale, items: lines, quote: opensWith, isCart, purchase, method, email, onEnd });
    },
    /** The sheet is gone: whoever listens to the page hears what became of the payment. */
    leave: () => showPurchase(purchase, pressed.current),
    /** Says why a payment did not go through, and does what follows from it. One that is open says so itself. */
    explain(error: unknown) {
      const why = failureOf(error);
      if (why === "busy" || why === "unknown") return;
      purchase.say(why, pressedFor.current);
      if (ASKS_PRICES.has(why)) useCheckoutStore.getState().askPricesAgain();
    },
  } as const;
}

/**
 * Around a wallet button. While it waits nothing in it can be used, and it keeps its place, dimmed like the cart's own row.
 * The wrapper is dimmed and not the button: Apple's component ignores an opacity it is given.
 */
export const waitingPlace = (place: "ready" | "waiting" | "off", approach?: () => void) =>
  place === "waiting"
    ? { inert: true, style: { display: "grid", opacity: 0.5 } }
    : { onPointerEnter: approach, onFocus: approach, style: { display: "contents" } };
