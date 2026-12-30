import { cx } from "@/src/components/checkout/lib/cx";
import { useCheckoutSlot } from "@/src/components/checkout/appearance.context";
import { useCheckoutTextResolver } from "@/src/components/checkout/texts.context";
import type { CheckoutTextKey } from "@/src/components/checkout/texts";
import type { Purchase } from "@/src/components/checkout/purchase";
import { IsInCart, PurchaseStatus, usePurchase } from "@/src/components/checkout/PurchaseStatus";
import { useContext } from "react";

/** What an express button is doing, for the status line under it. */
export type ExpressPhase =
  | "idle"
  | "pending"
  | "confirmed"
  | "failed"
  | "cancelled"
  /** The provider's window closed, and the server does not say what became of the payment. */
  | "unchecked"
  | "load-failed"
  | "cart-unavailable"
  | "cart-conflict"
  | "price-changed"
  | "product-unavailable";

/** What a start that failed says here. One that another payment is in the way of is told by the purchase. */
export const phaseOfFailure = (code: string): ExpressPhase =>
  code === "payment-open" || code === "already-paid"
    ? "idle"
    : code === "revision-conflict"
      ? "cart-conflict"
      : "cart-unavailable";

const PHASE_TEXT: Record<Exclude<ExpressPhase, "idle">, CheckoutTextKey> = {
  pending: "expressPending",
  confirmed: "expressConfirmed",
  failed: "expressFailed",
  cancelled: "expressCancelled",
  unchecked: "walletUnchecked",
  "load-failed": "expressLoadFailed",
  "cart-unavailable": "expressCartUnavailable",
  "cart-conflict": "expressCartConflict",
  "price-changed": "expressPriceChanged",
  "product-unavailable": "expressProductUnavailable",
};

/** What became of a payment is the server's word (`purchase.ts`), and these are said only when it has none. */
const OUTCOMES: ExpressPhase[] = ["pending", "confirmed", "failed", "cancelled", "unchecked"];

const ALERT_PHASES: ExpressPhase[] = [
  "failed",
  "cancelled",
  "load-failed",
  "cart-unavailable",
  "cart-conflict",
  "price-changed",
  "product-unavailable",
];

/**
 * The accessible line under an express button. Confirmations and "confirming"
 * are polite statuses; failures interrupt (`role="alert"`). The cart is never
 * cleared or claimed paid here.
 */
export function ExpressStatus({ phase, purchase }: { phase: ExpressPhase; purchase: Purchase }) {
  const { blocks } = usePurchase(purchase);
  // The cart says it once, for all its buttons.
  const isAlone = !useContext(IsInCart);
  return (
    <>
      {isAlone && <PurchaseStatus purchase={purchase} />}
      <Phase phase={blocks.length > 0 && OUTCOMES.includes(phase) ? "idle" : phase} />
    </>
  );
}

function Phase({ phase }: { phase: ExpressPhase }) {
  const resolve = useCheckoutTextResolver();
  const errorSlot = useCheckoutSlot("error");
  if (phase === "idle") {
    return null;
  }
  const isAlert = ALERT_PHASES.includes(phase);
  return (
    <p
      role={isAlert ? "alert" : "status"}
      aria-live={isAlert ? "assertive" : "polite"}
      data-bitsnap-express-status={phase}
      // Styles the line on a standalone InPost or Revolut button too.
      data-bitsnap-checkout-part="status"
      className={cx(
        "bsc-express-status",
        isAlert && "bsc-express-status-alert",
        errorSlot.className,
      )}
      style={errorSlot.style}
    >
      {resolve(PHASE_TEXT[phase])}
    </p>
  );
}
