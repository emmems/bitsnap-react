import React from "react";
import { getProjectID, walletAvailability } from "./CartProvider";
import { getLocale } from "./locale";
import type { Payment, Purchase, PurchaseNews, PurchaseRefusal, PurchaseView } from "./purchase";
import type { CheckoutTextKey } from "./texts";
import { useCheckoutTextResolver, useCheckoutTextsConfig } from "./texts.context";

/** Around the buttons of the cart: they pay for its lines, and the cart says what became of the payment. */
export const IsInCart = React.createContext(false);

const NOTHING: PurchaseView = { payments: [], isOpen: false, canCheck: false, canPayAnotherWay: false };
export const usePurchase = (purchase: Purchase): PurchaseView =>
  React.useSyncExternalStore(purchase.subscribe, purchase.view, () => NOTHING);

/**
 * What the buyer reads, under the buttons and in the sheet. The words about a payment are those of the order page of Bitsnap
 * (`locales/<language>/purchase.ts`): a buyer can meet both.
 */
export const PURCHASE_TEXTS: Record<PurchaseNews | PurchaseRefusal, CheckoutTextKey> = {
  price: "walletPriceChanged",
  cart: "walletCartChanged",
  delivery: "walletNoDelivery",
  method: "walletMethodGone",
  point: "walletNoPoint",
  free: "walletFree",
  failed: "expressFailed",
  confirming: "expressPending",
  unconfirmed: "walletUnconfirmed",
  accepted: "expressPendingLong",
  checking: "walletChecking",
  unchecked: "walletUnchecked",
  asking: "walletAsking",
  bank: "walletAtBank",
  page: "walletOtherPage",
  warned: "walletTwice",
  ended: "walletEnded",
  paid: "expressConfirmed",
  paidElsewhere: "expressConfirmed",
  paidAndPlaced: "walletPaidAndPlaced",
  placed: "walletPlaced",
  placedElsewhere: "walletPlaced",
  placedWithOpen: "walletPlacedWithOpen",
  paidWithOpen: "walletPaidWithOpen",
  paidTwice: "walletPaidTwice",
};

const WAITING: ReadonlySet<PurchaseNews | undefined> = new Set<PurchaseNews>(["confirming", "checking", "asking"]);

/** Of these, which payment it was says nothing more. */
const UNNAMED: ReadonlySet<PurchaseNews> = new Set<PurchaseNews>(["paid", "ended", "failed"]);
/** Only the shop can put it right. */
const FOR_THE_SHOP: ReadonlySet<PurchaseNews | PurchaseRefusal | undefined> = new Set(["paidWithOpen", "paidAndPlaced", "paidTwice", "free"] as const);

const NAMES: Partial<Record<string, string>> = {
  apple_pay: "Apple Pay",
  google_pay: "Google Pay",
  blik: "BLIK",
  inpost_pay: "InPost Pay",
  revolut_pay: "Revolut Pay",
  paypal: "PayPal",
};
const NAME_KEYS: Partial<Record<string, CheckoutTextKey>> = {
  card: "paymentCard",
  bank_transfer: "paymentMethodManualTransfer",
  cash_on_delivery: "paymentMethodCod",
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
  const { news, refusal, payments, canCheck, canPayAnotherWay } = usePurchase(purchase);
  const text = useCheckoutTextResolver();
  const locale = useCheckoutTextsConfig().locale ?? getLocale();
  const place = React.useRef<HTMLDivElement>(null);
  const acted = React.useRef(false);
  const contact = useContact(FOR_THE_SHOP.has(refusal) || FOR_THE_SHOP.has(news));
  const focus = (from: Element | null) => {
    const focused = document.activeElement;
    if (focused == null || focused === document.body || focused === from || focused.contains(place.current)) place.current?.focus();
  };
  React.useEffect(() => {
    places.set(purchase, (from) => (purchase.view().news ?? purchase.view().refusal) != null && focus(from));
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

  const nameOf = ({ method, at, shortName }: Payment) => {
    const day = new Date(at).toDateString() === new Date().toDateString() ? {} : ({ day: "numeric", month: "long" } as const);
    const time = new Intl.DateTimeFormat(locale, { ...day, hour: "2-digit", minute: "2-digit" }).format(at);
    return `${NAMES[method] ?? text(NAME_KEYS[method] ?? "paymentOnline")}, ${time}${shortName ? ` (${shortName})` : ""}`;
  };
  // An order that is paid later has nothing to finish: its link shows it.
  const link = text(news === "paidAndPlaced" || news?.startsWith("placed") ? "walletOrder" : "walletFinish");
  const said = [refusal, news].flatMap((one) => (one != null ? [text(PURCHASE_TEXTS[one])] : []));
  return (
    <div ref={place} tabIndex={-1} data-bitsnap-checkout-part="purchase" data-bitsnap-checkout-purchase={news ?? refusal}>
      <p role="status" data-bitsnap-checkout-part="wallet-busy">
        {WAITING.has(news) ? <span className="bsc-spinner" aria-hidden="true" /> : null}
        {said.join(" ")}
      </p>
      {news != null && payments.length > 0 && !UNNAMED.has(news) && !WAITING.has(news) && (
        <ul data-bitsnap-checkout-part="purchase-payments">
          {payments.map((payment) => {
            const name = nameOf(payment);
            return (
              <li key={payment.id} data-bitsnap-checkout-part="purchase-actions">
                <span>{name}</span>
                {payment.url != null && (
                  <a href={payment.url} aria-label={`${link}: ${name}`}>{link}</a>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {(canCheck || canPayAnotherWay || contact != null) && (
        <div data-bitsnap-checkout-part="purchase-actions">
          {canCheck && <button type="button" onClick={act(purchase.check)}>{text("walletCheck")}</button>}
          {canPayAnotherWay && <button type="button" onClick={act(purchase.payAnotherWay)}>{text("walletAnotherWay")}</button>}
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
