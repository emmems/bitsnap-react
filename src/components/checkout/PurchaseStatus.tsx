import React from "react";
import { getProjectID, walletAvailability } from "./CartProvider";
import { getLocale } from "./locale";
import { type Payment, type Purchase, type PurchaseBlock, type PurchaseNews, type PurchaseRefusal, type PurchaseView, State } from "./purchase";
import type { CheckoutTextKey } from "./texts";
import { useCheckoutTextResolver, useCheckoutTextsConfig } from "./texts.context";

/** Around the buttons of the cart: they pay for its lines, and the cart says what became of the payment. */
export const IsInCart = React.createContext(false);

const NOTHING: PurchaseView = { blocks: [], isOpen: false, check: [], end: [] };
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
  paidTwice: "walletPaidTwice",
  paidAndPlaced: "walletPaidAndPlaced",
  paidTwiceAndPlaced: "walletPaidTwiceAndPlaced",
  placed: "walletPlaced",
  placedElsewhere: "walletPlaced",
  placedTwice: "walletPlacedTwice",
  acceptedToo: "walletAcceptedToo",
  mayPass: "walletMayPass",
};
/** What a payment came to, where the text is about several. */
const stateKey = (state: number): CheckoutTextKey =>
  state === State.PAID ? "paymentPaid" : state === State.PLACED ? "paymentLater" : state === State.ACCEPTED ? "paymentAccepted" : "paymentOpen";

const WAITING: ReadonlySet<PurchaseNews> = new Set<PurchaseNews>(["confirming", "checking", "asking"]);

/** Which payment it was says nothing more, when it is all there is to say. */
const UNNAMED: ReadonlySet<PurchaseNews> = new Set<PurchaseNews>(["paid", "ended", "failed"]);
/** Only the shop can put it right. */
const FOR_THE_SHOP: ReadonlySet<PurchaseNews | PurchaseRefusal | undefined> = new Set(["paidTwice", "paidAndPlaced", "paidTwiceAndPlaced", "placedTwice", "acceptedToo", "mayPass", "free"] as const);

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
 * What became of the payments, once for the cart, or under a button of its own: a text and a list for each purchase with
 * something to say. The region is on the page before it has something to say (one that is added with its text is often
 * silent) and stays the same through every state.
 */
export function PurchaseStatus({ purchase, hasGoods }: { purchase: Purchase; /** There is something in the cart to buy next. */ hasGoods?: boolean }) {
  const { blocks: newestFirst, refusal, check, end } = usePurchase(purchase);
  // The buttons below are about the payment that is open: it stands right above them.
  const blocks = [...newestFirst].sort((one, other) => Number(other.isLeft ?? false) - Number(one.isLeft ?? false));
  const text = useCheckoutTextResolver();
  const locale = useCheckoutTextsConfig().locale ?? getLocale();
  const place = React.useRef<HTMLDivElement>(null);
  const acted = React.useRef(false);
  const words = [...(refusal != null ? [refusal] : []), ...blocks.flatMap(({ news }) => news)];
  const said = words.join(" ");
  const contact = useContact(words.some((word) => FOR_THE_SHOP.has(word)));
  const focus = (from: Element | null) => {
    const focused = document.activeElement;
    if (focused == null || focused === document.body || focused === from || focused.contains(place.current)) place.current?.focus();
  };
  React.useEffect(() => purchase.draw(), [purchase]);
  React.useEffect(() => {
    places.set(purchase, (from) => {
      const { blocks, refusal } = purchase.view();
      if (blocks.length > 0 || refusal != null) focus(from);
    });
    return () => void places.delete(purchase);
  }, [purchase]);
  // The buttons go while the payment is asked about, and the one that was pressed may not come back.
  React.useLayoutEffect(() => {
    if (acted.current && !words.includes("asking")) {
      acted.current = false;
      focus(null);
    }
  }, [said]);
  const act = (work: () => Promise<void>) => () => {
    acted.current = true;
    void work();
  };
  // The address on the page can be from before the buyer paid another way in another tab.
  const finish = (id: string, payment: string) =>
    act(async () => {
      const url = await purchase.finish(id, payment);
      if (url != null) window.location.href = url;
    });

  const nameOf = ({ method, at, shortName }: Payment) => {
    const name = NAMES[method] ?? text(NAME_KEYS[method] ?? "paymentOnline");
    const letters = shortName ? ` (${shortName})` : "";
    // Nobody knows which one it was.
    if (at === 0) return name + letters;
    const day = new Date(at).toDateString() === new Date().toDateString() ? {} : ({ day: "numeric", month: "long" } as const);
    return `${name}, ${new Intl.DateTimeFormat(locale, { ...day, hour: "2-digit", minute: "2-digit" }).format(at)}${letters}`;
  };
  const draw = ({ id, news, payments, isLeft }: PurchaseBlock, at: number) => {
    const areAlike = new Set(payments.map(({ state }) => stateKey(state))).size < 2;
    return (
      <React.Fragment key={id}>
        <p data-bitsnap-checkout-part="wallet-busy">
          {news.some((word) => WAITING.has(word)) ? <span className="bsc-spinner" aria-hidden="true" /> : null}
          {[
            ...(at === 0 && refusal != null ? [PURCHASE_TEXTS[refusal]] : []),
            ...(isLeft && hasGoods ? ["walletEarlier" as const] : []),
            ...news.map((word) => PURCHASE_TEXTS[word]),
          ].map((key) => text(key)).join(" ")}
        </p>
        {payments.length > 0 && !(news.length === 1 && (UNNAMED.has(news[0]!) || WAITING.has(news[0]!))) && (
          <ul data-bitsnap-checkout-part="purchase-payments">
            {payments.map((payment) => {
              const name = nameOf(payment);
              const [order, last] = [text("walletOrder"), text("walletFinish")];
              return (
                <li key={payment.id} data-bitsnap-checkout-part="purchase-actions">
                  <span>{areAlike ? name : `${name} · ${text(stateKey(payment.state))}`}</span>
                  {payment.url != null &&
                    // An order that is paid later has nothing to finish: its link shows it.
                    (payment.state === State.PLACED ? (
                      <a href={payment.url} aria-label={`${order}: ${name}`}>{order}</a>
                    ) : (
                      <button type="button" aria-label={`${last}: ${name}`} onClick={finish(id, payment.id)}>{last}</button>
                    ))}
                </li>
              );
            })}
          </ul>
        )}
      </React.Fragment>
    );
  };
  return (
    <div
      ref={place}
      tabIndex={-1}
      role="status"
      aria-atomic="false"
      data-bitsnap-checkout-part="purchase"
      data-bitsnap-checkout-purchase={said || undefined}
    >
      {blocks.length > 0 || refusal == null ? blocks.map(draw) : draw({ id: "", news: [], payments: [] }, 0)}
      {(check.length > 0 || end.length > 0 || contact != null) && (
        <div data-bitsnap-checkout-part="purchase-actions">
          {check.length > 0 && <button type="button" onClick={act(purchase.check)}>{text("walletCheck")}</button>}
          {end.length > 0 && <button type="button" onClick={act(purchase.payAnotherWay)}>{text("walletAnotherWay")}</button>}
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
