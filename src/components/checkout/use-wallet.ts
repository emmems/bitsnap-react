import { keepPreviousData, useQuery } from "@tanstack/react-query";
import React from "react";
import { getCheckoutSelection, getProjectID } from "./CartProvider";
import { getLocale } from "./locale";
import { useCheckoutStore } from "./state";
import { useCheckoutTextResolver, useCheckoutTextsConfig } from "./texts.context";
import { failureOf, quoteWallet, startWalletSession, type WalletQuote, type WalletSession } from "./wallet-session";
import { useWalletFailure, WalletFailures } from "./WalletStatus";

/**
 * What both wallet buttons share: the server's total of the lines they pay for, whether the button may be pressed, and the
 * text under it. A sheet opens only with the total of exactly this cart: one of another cart, or from before a price
 * changed, is never shown.
 */
export function useWallet(
  wallet: "apple" | "google",
  items: readonly { id: string; quantity: number }[],
  isAvailable: boolean,
) {
  const projectID = getProjectID() ?? "";
  const locale = useCheckoutTextsConfig().locale ?? getLocale();
  const text = useCheckoutTextResolver();
  const isCart = React.useContext(WalletFailures) != null;
  const [failure, setFailure] = useWalletFailure(wallet);
  const priceRound = useCheckoutStore((state) => state.priceRound);
  const { country, couponCode: code, selectedDeliveryMethod: deliveryMethod, postalCode: postCode, email } = getCheckoutSelection();
  const lines = items.map(({ id, quantity }) => ({ id, quantity }));
  const choice = { code: code || undefined, country, deliveryMethod, postCode };
  const { data, isPlaceholderData } = useQuery({
    queryKey: ["wallet-quote", projectID, lines, choice, locale, priceRound],
    queryFn: (): Promise<WalletQuote | "none"> => quoteWallet(projectID, lines, choice, locale).catch(() => "none" as const),
    placeholderData: keepPreviousData,
    enabled: isAvailable,
  });
  const quote = data === "none" ? undefined : data;

  return {
    text,
    locale,
    quote,
    failure,
    setFailure,
    /** `waiting`: the total is being asked, or the last payment is being looked up. `off`: no total can be had; the checkout works. */
    place: data === undefined || isPlaceholderData || failure === "unknown" ? "waiting" : quote == null ? "off" : "ready",
    /** The payment that a press starts. */
    start: (opensWith: WalletQuote) => startWalletSession({ projectID, locale, items: lines, quote: opensWith, isCart, email }),
    /** Says why a payment did not go through, and does what follows from it. */
    async explain(error: unknown, session?: WalletSession): Promise<void> {
      const why = failureOf(error);
      setFailure(why);
      if (why === "price" || why === "cart") useCheckoutStore.getState().askPricesAgain();
      if (why === "unknown" && session != null) setFailure(await session.findOut());
    },
  } as const;
}

/**
 * Around a wallet button. While it waits nothing in it can be used, and it keeps its place, dimmed like the cart's own row.
 * The wrapper is dimmed and not the button: Apple's component ignores an opacity it is given.
 */
export const waitingPlace = (place: "ready" | "waiting" | "off") =>
  place === "waiting" ? { inert: true, style: { display: "grid", opacity: 0.5 } } : { style: { display: "contents" } };
