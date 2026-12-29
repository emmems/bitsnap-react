import React from "react";
import { useCheckoutText } from "./texts.context";

/** `price`: nothing was charged, the amount changed since the sheet showed it. */
export type WalletFailure = "price" | "failed";

export type Failures = { apple?: WalletFailure; google?: WalletFailure };
/** Kept by the cart: it takes a button away when its price is no longer known, and the buyer still has to read why. */
export const WalletFailures = React.createContext<ReturnType<typeof React.useState<Failures>> | undefined>(undefined);

/** Why the last payment of this button did not go through: kept by the cart around it, else by the button itself. */
export function useWalletFailure(wallet: keyof Failures) {
  const own = React.useState<Failures>();
  const [failures, setFailures] = React.useContext(WalletFailures) ?? own;
  return [
    failures?.[wallet],
    (failure: WalletFailure | undefined) => setFailures((all) => ({ ...all, [wallet]: failure })),
  ] as const;
}

/**
 * The status under a wallet button: a spinner and a visually hidden "Confirming your payment…" while the payment is
 * confirmed, then why it did not go through. On the page before that, so the text is announced (a region added with
 * its text is often silent); its own attribute styles it outside the cart too.
 */
export function WalletStatus({ busy = false, failure }: { busy?: boolean; failure?: WalletFailure }) {
  const pendingText = useCheckoutText("expressPending");
  const priceText = useCheckoutText("walletPriceChanged");
  const failedText = useCheckoutText("expressFailed");
  return (
    <span role="status" data-bitsnap-checkout-part="wallet-busy">
      {busy ? (
        <>
          <span className="bsc-spinner" aria-hidden="true" />
          <span data-bitsnap-checkout-part="sr">{pendingText}</span>
        </>
      ) : failure === "price" ? (
        priceText
      ) : failure === "failed" ? (
        failedText
      ) : null}
    </span>
  );
}
