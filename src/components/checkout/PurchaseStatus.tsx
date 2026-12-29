import React from "react";
import { getProjectID, walletAvailability } from "./CartProvider";
import type { Purchase, PurchaseNews, PurchaseView } from "./purchase";
import type { CheckoutTextKey } from "./texts";
import { useCheckoutTextResolver } from "./texts.context";

/** Around the buttons of the cart: they pay for its lines, and the cart says what became of the payment. */
export const IsInCart = React.createContext(false);

const NOTHING: PurchaseView = { isOpen: false };
export const usePurchase = (purchase: Purchase): PurchaseView =>
  React.useSyncExternalStore(purchase.subscribe, purchase.view, () => NOTHING);

/** What the buyer reads, under the buttons and in the sheet. */
export const PURCHASE_TEXTS: Record<PurchaseNews, CheckoutTextKey> = {
  price: "walletPriceChanged",
  cart: "walletCartChanged",
  delivery: "walletNoDelivery",
  method: "walletMethodGone",
  point: "walletNoPoint",
  free: "walletFree",
  failed: "expressFailed",
  busy: "walletBusy",
  confirming: "expressPending",
  checking: "walletChecking",
  asking: "walletAsking",
  accepted: "expressPendingLong",
  unchecked: "walletUnchecked",
  bank: "walletAtBank",
  page: "walletOtherPage",
  warned: "walletTwice",
  ended: "walletEnded",
  paid: "expressConfirmed",
};

const WAITING: ReadonlySet<PurchaseNews | undefined> = new Set<PurchaseNews>(["busy", "confirming", "checking", "asking"]);

/** What the buyer can do about it. A payment that may still go through never has only a text. */
const ACTIONS: Partial<Record<PurchaseNews, readonly ("finish" | "check" | "other" | "contact")[]>> = {
  accepted: ["check"],
  unchecked: ["check", "other"],
  bank: ["finish", "other"],
  page: ["finish", "other"],
  warned: ["finish", "check"],
  free: ["contact"],
};

/**
 * What became of the payment, once for the cart, or under a button of its own. The region is on the page before it has
 * something to say (one that is added with its text is often silent) and stays the same through every state.
 */
export function PurchaseStatus({ purchase }: { purchase: Purchase }) {
  const { news, url } = usePurchase(purchase);
  const text = useCheckoutTextResolver();
  const place = React.useRef<HTMLDivElement>(null);
  const acted = React.useRef(false);
  const contact = useContact(news === "free");
  // The buttons go while the payment is asked about, and the one that was pressed may not come back.
  React.useLayoutEffect(() => {
    if (acted.current && news !== "asking") {
      acted.current = false;
      const focused = document.activeElement;
      if (focused == null || focused === document.body || focused.contains(place.current)) place.current?.focus();
    }
  }, [news]);
  const act = (work: () => Promise<void>) => () => {
    acted.current = true;
    void work();
  };

  const actions = ((news && ACTIONS[news]) ?? []).flatMap((action) => {
    if (action === "check") return <button key={action} type="button" onClick={act(purchase.check)}>{text("walletCheck")}</button>;
    if (action === "other") return <button key={action} type="button" onClick={act(purchase.payAnotherWay)}>{text("walletAnotherWay")}</button>;
    const href = action === "finish" ? url : contact;
    return href == null ? [] : <a key={action} href={href}>{text(action === "finish" ? "walletFinish" : "walletContact")}</a>;
  });
  return (
    <div ref={place} tabIndex={-1} data-bitsnap-checkout-part="purchase" data-bitsnap-checkout-purchase={news}>
      <p role="status" data-bitsnap-checkout-part="wallet-busy">
        {WAITING.has(news) ? <span className="bsc-spinner" aria-hidden="true" /> : null}
        {news != null ? text(PURCHASE_TEXTS[news]) : null}
      </p>
      {actions.length > 0 && <div data-bitsnap-checkout-part="purchase-actions">{actions}</div>}
    </div>
  );
}

/** The seller's e-mail as a link, asked for only when the buyer needs it. */
function useContact(isNeeded: boolean): string | undefined {
  const [email, setEmail] = React.useState<string>();
  React.useEffect(() => {
    if (isNeeded) void walletAvailability.shop(getProjectID() ?? "").then(({ contactEmail }) => setEmail(contactEmail), () => {});
  }, [isNeeded]);
  return email ? `mailto:${email}` : undefined;
}
