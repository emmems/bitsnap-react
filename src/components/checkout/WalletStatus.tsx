import React from "react";
import type { CheckoutTextKey } from "./texts";
import { useCheckoutTextResolver } from "./texts.context";
import type { WalletEnd, WalletFailure } from "./wallet-session";

/** `confirming`: the gateway took the payment, and it is not paid yet. */
export type WalletNews = WalletFailure | WalletEnd | "confirming";

export type Failures = { apple?: WalletNews; google?: WalletNews };
/** Kept by the cart: it takes a button away when its price is no longer known, and the buyer still has to read why. */
export const WalletFailures = React.createContext<ReturnType<typeof React.useState<Failures>> | undefined>(undefined);

/** Why the last payment of this button did not go through: kept by the cart around it, else by the button itself. */
export function useWalletFailure(wallet: keyof Failures) {
  const own = React.useState<Failures>();
  const [failures, setFailures] = React.useContext(WalletFailures) ?? own;
  return [
    failures?.[wallet],
    (failure: WalletNews | undefined) => setFailures((all) => ({ ...all, [wallet]: failure })),
  ] as const;
}

/** What the buyer reads, under the button and in the sheet. */
export const WALLET_TEXTS: Record<WalletNews, CheckoutTextKey> = {
  price: "walletPriceChanged",
  cart: "walletCartChanged",
  delivery: "walletNoDelivery",
  method: "walletMethodGone",
  free: "walletFree",
  failed: "expressFailed",
  busy: "walletBusy",
  unknown: "walletChecking",
  unchecked: "walletUnchecked",
  confirming: "expressPending",
  accepted: "expressPendingLong",
  paid: "expressConfirmed",
};

const WAITING: ReadonlySet<WalletNews | undefined> = new Set<WalletNews>(["busy", "unknown", "confirming"]);

/**
 * The status under a wallet button: a spinner and a visually hidden "Confirming your payment…" while the payment is
 * confirmed, then why it did not go through. On the page before that, so the text is announced (a region added with
 * its text is often silent); its own attribute styles it outside the cart too.
 */
export function WalletStatus({ busy = false, failure }: { busy?: boolean; failure?: WalletNews }) {
  const text = useCheckoutTextResolver();
  return (
    <span role="status" data-bitsnap-checkout-part="wallet-busy">
      {busy || WAITING.has(failure) ? <span className="bsc-spinner" aria-hidden="true" /> : null}
      {busy ? <span data-bitsnap-checkout-part="sr">{text("expressPending")}</span> : failure != null ? text(WALLET_TEXTS[failure]) : null}
    </span>
  );
}
