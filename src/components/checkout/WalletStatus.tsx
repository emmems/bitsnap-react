import { useCheckoutText } from "./texts.context";

/** `price`: nothing was charged, the amount changed since the sheet showed it. */
export type WalletFailure = "price" | "failed";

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
