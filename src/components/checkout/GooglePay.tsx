import { useQuery } from "@tanstack/react-query";
import React from "react";
import {
  InstrumentProvider,
  useInstrument,
  useInstrumentContext,
  type AnalyticsOption,
} from "@/src/analytics/instrument";
import {
  reportCheckoutStarted,
  walletEventItems,
} from "@/src/analytics/shop-tools";
import CartProvider, { useCartProvider } from "./CartProvider";
import { sendAnalyticEvent } from "./frontent.analytics";
import { googlePayment, googlePayRequest, googlePaySheet } from "./google.pay.mapper";
import { currentProjectID } from "./project-id";
import { useWallet, waitingPlace } from "./use-wallet";
import { formatCurrency } from "./lib/round.number";
import { PURCHASE_TEXTS, PurchaseStatus } from "./PurchaseStatus";
import { failureOf, type WalletSession } from "./wallet-session";

export type Props = {
  test?: boolean;
  buttonSizeMode?: "static" | "fill";
  buttonColor?: "white" | "black";
  style?: {
    width?: string;
    /** Height of the button; Google's default is 40px. */
    height?: string;
  };
  items: {
    name: string;
    id: string;
    price: number;
    quantity: number;
    isDeliverable?: boolean;
    metadata?: { [key: string]: string | undefined };
  }[];
  /**
   * The items are the ones of the cart, for a cart you build yourself: once they are paid they leave it. Without it the
   * button pays for its own items, and the cart stays as it is. The buttons of `<BitsnapCheckout>` need no setting.
   */
  isCart?: boolean;
  /**
   * Usage statistics for your Bitsnap dashboard. On by default; `false` turns
   * it off. Inside `<BitsnapCheckout>` the checkout's setting applies unless
   * this is given.
   */
  analytics?: AnalyticsOption;
};

// Google's button library loads with the first button that has a
// configuration to show (it already appears only after that request): a
// CommonJS package cannot be tree-shaken, so a static import would put it in
// every bundle of the library's entry (slice 5). Made on first use: a
// top-level call cannot be tree-shaken either.
type ButtonProps = React.ComponentProps<typeof import("@google-pay/button-react").default>;
let googlePayButton:
  | React.LazyExoticComponent<typeof import("@google-pay/button-react").default>
  | undefined;
function googlePayButtonComponent() {
  // A library that cannot load shows no button, like an unavailable wallet.
  googlePayButton ??= React.lazy(() =>
    import("@google-pay/button-react").catch(() => ({
      default: (() => null) as unknown as typeof import("@google-pay/button-react").default,
    })),
  );
  return googlePayButton;
}

/** The sheet stays open and says why. */
const refusal = (intent: "SHIPPING_OPTION" | "PAYMENT_AUTHORIZATION", message: string) => ({
  transactionState: "ERROR" as const,
  error: { reason: intent === "SHIPPING_OPTION" ? ("SHIPPING_OPTION_INVALID" as const) : ("OTHER_ERROR" as const), intent, message },
});

function GooglePayButtonComponent({
  items,
  style,
  buttonColor,
  buttonSizeMode,
  test,
  isCart,
}: Props) {
  const { getGooglePayShop } = useCartProvider();
  const instrument = useInstrumentContext();
  const { data: shop } = useQuery({ queryKey: ["google-pay-shop"], queryFn: getGooglePayShop });
  const wallet = useWallet({ method: "google_pay", items, isAvailable: shop != null, isCart });
  const { quote, place, approach, purchase, isAlone, start, leave: show, explain, text, locale } = wallet;
  /** The payment of the open sheet, and where the buyer finishes it once the sheet is gone. */
  const payment = React.useRef<WalletSession>(undefined);
  const finishAt = React.useRef<string>(undefined);
  // Google's button keeps the callbacks it was made with, so what changes later is read from here.
  const now = React.useRef({ items, quote });
  now.current = { items, quote };
  const status = isAlone ? <PurchaseStatus purchase={purchase} /> : null;
  if (shop == null || quote == null) {
    return shop == null ? null : status;
  }

  /** The sheet is gone. */
  function leave() {
    payment.current = undefined;
    const url = finishAt.current;
    finishAt.current = undefined;
    if (url != null) open(url, "_self");
    else show();
  }

  /** What the sheet says about a payment that did not go through. */
  async function reasonInSheet(error: unknown, session: WalletSession): Promise<string> {
    const why = failureOf(error);
    if (why === "unknown") return text("walletChecking");
    if (why === "busy") return (purchase.view().blocks[0]?.news ?? ["checking" as const]).map((word) => text(PURCHASE_TEXTS[word])).join(" ");
    if (why !== "price") return text(PURCHASE_TEXTS[why]);
    try {
      // The sheet of goods that are not sent has no way to show another total.
      const { totalMinor, currency } = await session.priceNow();
      return text("walletNewPrice").replace("{amount}", formatCurrency(totalMinor, currency, locale));
    } catch {
      return text("walletPriceChanged");
    }
  }

  /** The buyer picked an address or a delivery, also what the sheet opens with. */
  const onChange: ButtonProps["onPaymentDataChanged"] = async ({ shippingAddress, shippingOptionData }) => {
    try {
      if (payment.current == null) throw new Error("the sheet is closed");
      const answer = await payment.current.choose({
        ...(shippingAddress?.countryCode ? { country: shippingAddress.countryCode } : {}),
        ...(shippingAddress?.postalCode ? { postCode: shippingAddress.postalCode } : {}),
        ...(shippingOptionData?.id ? { deliveryMethod: shippingOptionData.id } : {}),
      });
      purchase.say(undefined);
      const { transactionInfo, shippingOptionParameters } = googlePaySheet(answer, wallet);
      return { newTransactionInfo: transactionInfo, newShippingOptionParameters: shippingOptionParameters };
    } catch (error) {
      console.warn("no total for the choice in the Google Pay sheet", error);
      // The sheet may not go on with the last total. The buyer can pick again in it, and reads the same when they leave it.
      const why = failureOf(error);
      if (why !== "failed") explain(error);
      return {
        error: {
          reason: why === "delivery" ? "SHIPPING_ADDRESS_UNSERVICEABLE" : "OTHER_ERROR",
          intent: "SHIPPING_ADDRESS",
          message: text(why === "unknown" || why === "busy" ? "expressFailed" : PURCHASE_TEXTS[why]),
        },
      };
    }
  };

  const GooglePayButton = googlePayButtonComponent();
  return (
    <>
    <React.Suspense fallback={null}>
      <span {...waitingPlace(place, approach)}>
        <GooglePayButton
          buttonSizeMode={buttonSizeMode}
          buttonColor={buttonColor}
          style={style}
          existingPaymentMethodRequired={true}
          onClick={() => {
            const { items, quote: opensWith = quote } = now.current;
            payment.current = start(opensWith);
            if (payment.current == null) return;
            const { currency } = opensWith;
            sendAnalyticEvent({
              event: "initiateCheckout",
              items: items.map(({ id, name, price, quantity }) => ({ id, name, price, quantity, currency })),
            });
            reportCheckoutStarted({ currency, items: walletEventItems(items) });
            instrument.track("payment_method_selected", {
              gateway: "google_pay",
              method: "google_pay",
            });
          }}
          onCancel={leave}
          onError={(error) => {
            // Also called when the button cannot load: nobody pressed it then. The payment itself ends in the sheet.
            if (payment.current != null && finishAt.current == null) explain(error);
            leave();
          }}
          environment={test === true ? "TEST" : "PRODUCTION"}
          // Google opens no sheet when this is set for goods without a delivery: it wants a shipping intent with it.
          onPaymentDataChanged={quote.methods.length > 0 ? onChange : undefined}
          paymentRequest={googlePayRequest(quote, shop, wallet)}
          onPaymentAuthorized={async (paymentData) => {
            instrument.track("payment_submitted", {
              gateway: "google_pay",
              method: "google_pay",
            });
            const session = payment.current;
            if (session == null) return { transactionState: "ERROR" };
            try {
              const { url, isAccepted } = await session.pay(googlePayment(paymentData));
              // The card was refused. The sheet and the text under the button say so, and the buyer opens the other page.
              if (!isAccepted) return refusal("PAYMENT_AUTHORIZATION", text("walletOtherPage"));
              finishAt.current = url;
              return { transactionState: "SUCCESS" };
            } catch (error) {
              explain(error);
              return refusal(failureOf(error) === "method" || failureOf(error) === "point" ? "SHIPPING_OPTION" : "PAYMENT_AUTHORIZATION", await reasonInSheet(error, session));
            }
          }}
          onLoadPaymentData={leave}
        />
      </span>
    </React.Suspense>
    {status}
    </>
  );
}

function Wrapper(props: Props) {
  const instrument = useInstrument(
    currentProjectID(),
    props.analytics,
    "cart",
  );
  return (
    <InstrumentProvider value={instrument}>
      <CartProvider>
        <GooglePayButtonComponent {...props} />
      </CartProvider>
    </InstrumentProvider>
  );
}

export default Wrapper;
