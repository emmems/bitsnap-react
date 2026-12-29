import React from "react";
import { getProjectID, walletAvailability } from "./CartProvider";
import { getLocale } from "./locale";
import type { Attempt, Purchase, PurchaseNews, PurchaseRefusal, PurchaseView } from "./purchase";
import type { CheckoutTextKey } from "./texts";
import { useCheckoutTextResolver, useCheckoutTextsConfig } from "./texts.context";

/** Around the buttons of the cart: they pay for its lines, and the cart says what became of the payment. */
export const IsInCart = React.createContext(false);

const NOTHING: PurchaseView = { payments: [], isOpen: false };
export const usePurchase = (purchase: Purchase): PurchaseView =>
  React.useSyncExternalStore(purchase.subscribe, purchase.view, () => NOTHING);

/** What the buyer reads, under the buttons and in the sheet. */
export const PURCHASE_TEXTS: Record<PurchaseNews | PurchaseRefusal, CheckoutTextKey> = {
  price: "walletPriceChanged",
  cart: "walletCartChanged",
  delivery: "walletNoDelivery",
  method: "walletMethodGone",
  point: "walletNoPoint",
  free: "walletFree",
  failed: "expressFailed",
  confirming: "expressPending",
  accepted: "expressPendingLong",
  checking: "walletChecking",
  unchecked: "walletUnchecked",
  asking: "walletAsking",
  bank: "walletAtBank",
  page: "walletOtherPage",
  warned: "walletTwice",
  ended: "walletEnded",
  paid: "expressConfirmed",
  paidWithOpen: "walletPaidWithOpen",
  paidTwice: "walletPaidTwice",
};

const WAITING: ReadonlySet<PurchaseNews | undefined> = new Set<PurchaseNews>(["confirming", "checking", "asking"]);

/** What the buyer can do about it. A payment that may still go through never has only a text. */
const ACTIONS: Partial<Record<PurchaseNews, readonly ("check" | "other")[]>> = {
  accepted: ["check"],
  unchecked: ["check", "other"],
  bank: ["other"],
  page: ["other"],
  warned: ["check"],
  paidWithOpen: ["check"],
};
/** Which payments they are says something when there can be more than one, or when one is to be finished. */
const NAMED: ReadonlySet<PurchaseNews | undefined> = new Set<PurchaseNews>(["unchecked", "bank", "page", "warned", "paidWithOpen", "paidTwice"]);

const NAMES: Partial<Record<string, string>> = {
  apple_pay: "Apple Pay",
  google_pay: "Google Pay",
  blik: "BLIK",
  inpost_pay: "InPost Pay",
  revolut_pay: "Revolut Pay",
};

const places = new Map<Purchase, (from: Element | null) => void>();
/** The sheet that had the focus is gone: it goes to where the payment is told of, unless the buyer moved it from `from`. */
export const showPurchase = (purchase: Purchase, from: Element | null): void => {
  // The button that was pressed goes out of use first.
  setTimeout(() => places.get(purchase)?.(from), 0);
};

/**
 * What became of the payment, once for the cart, or under a button of its own. The region is on the page before it has
 * something to say (one that is added with its text is often silent) and stays the same through every state.
 */
export function PurchaseStatus({ purchase }: { purchase: Purchase }) {
  const { news, refusal, payments } = usePurchase(purchase);
  const text = useCheckoutTextResolver();
  const locale = useCheckoutTextsConfig().locale ?? getLocale();
  const place = React.useRef<HTMLDivElement>(null);
  const acted = React.useRef(false);
  const contact = useContact(refusal === "free");
  const focus = (from: Element | null) => {
    const focused = document.activeElement;
    if (focused == null || focused === document.body || focused === from || focused.contains(place.current)) place.current?.focus();
  };
  React.useEffect(() => {
    places.set(purchase, (from) => purchase.view().news != null && focus(from));
    return () => void places.delete(purchase);
  }, [purchase]);
  // The buttons go while the payment is asked about, and the one that was pressed may not come back.
  React.useLayoutEffect(() => {
    if (acted.current && news !== "asking") {
      acted.current = false;
      focus(null);
    }
  }, [news]);
  const act = (work: () => Promise<void>) => () => {
    acted.current = true;
    void work();
  };

  const nameOf = ({ method, at }: Attempt) => {
    const day = new Date(at).toDateString() === new Date().toDateString() ? {} : ({ day: "numeric", month: "long" } as const);
    const time = new Intl.DateTimeFormat(locale, { ...day, hour: "2-digit", minute: "2-digit" }).format(at);
    return `${NAMES[method] ?? text(method === "card" ? "paymentCard" : "paymentOnline")}, ${time}`;
  };
  const actions = (news && ACTIONS[news]) ?? [];
  const said = [refusal, news].flatMap((one) => (one != null ? [text(PURCHASE_TEXTS[one])] : []));
  return (
    <div ref={place} tabIndex={-1} data-bitsnap-checkout-part="purchase" data-bitsnap-checkout-purchase={news ?? refusal}>
      <p role="status" data-bitsnap-checkout-part="wallet-busy">
        {WAITING.has(news) ? <span className="bsc-spinner" aria-hidden="true" /> : null}
        {said.join(" ")}
      </p>
      {NAMED.has(news) && (
        <ul data-bitsnap-checkout-part="purchase-payments">
          {payments.map((payment) => {
            const name = nameOf(payment);
            return (
              <li key={payment.id} data-bitsnap-checkout-part="purchase-actions">
                <span>{name}</span>
                {payment.url != null && news !== "paidWithOpen" && news !== "paidTwice" && (
                  <a href={payment.url} aria-label={`${text("walletFinish")}: ${name}`}>{text("walletFinish")}</a>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {(actions.length > 0 || contact != null) && (
        <div data-bitsnap-checkout-part="purchase-actions">
          {actions.includes("check") && <button type="button" onClick={act(purchase.check)}>{text("walletCheck")}</button>}
          {actions.includes("other") && <button type="button" onClick={act(purchase.payAnotherWay)}>{text("walletAnotherWay")}</button>}
          {contact != null && <a href={contact}>{text("walletContact")}</a>}
        </div>
      )}
    </div>
  );
}

/** The seller's e-mail as a link, asked for only when the buyer needs it. */
function useContact(isNeeded: boolean): string | undefined {
  const [email, setEmail] = React.useState<string>();
  React.useEffect(() => {
    if (isNeeded) void walletAvailability.shop(getProjectID() ?? "").then(({ contactEmail }) => setEmail(contactEmail), () => {});
  }, [isNeeded]);
  return isNeeded && email ? `mailto:${email}` : undefined;
}
