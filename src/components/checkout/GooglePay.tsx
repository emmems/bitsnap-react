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
import { failureOf, type WalletSession } from "./wallet-session";
import { WalletStatus } from "./WalletStatus";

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

function GooglePayButtonComponent({
  items,
  style,
  buttonColor,
  buttonSizeMode,
  test,
}: Props) {
  const { getGooglePayShop } = useCartProvider();
  const instrument = useInstrumentContext();
  const { data: shop } = useQuery({ queryKey: ["google-pay-shop"], queryFn: getGooglePayShop });
  const wallet = useWallet("google", items, shop != null);
  const { quote, place, failure, setFailure, start, explain, text } = wallet;
  const [isPaying, setIsPaying] = React.useState(false);
  /** The payment of the open sheet. */
  const payment = React.useRef<WalletSession>(undefined);
  if (shop == null || quote == null) {
    return failure == null ? null : <WalletStatus failure={failure} />;
  }

  const GooglePayButton = googlePayButtonComponent();
  return (
    <React.Suspense fallback={null}>
      <span {...waitingPlace(place)}>
        <GooglePayButton
          buttonSizeMode={buttonSizeMode}
          buttonColor={buttonColor}
          style={style}
          existingPaymentMethodRequired={true}
          onClick={() => {
            setFailure(undefined);
            payment.current = start(quote);
            instrument.track("payment_method_selected", {
              gateway: "google_pay",
              method: "google_pay",
            });
          }}
          onCancel={() => {
            payment.current = undefined;
          }}
          onError={(error) => {
            // Also called when the button cannot load: nobody pressed it then.
            if (payment.current != null) void explain(error);
            payment.current = undefined;
          }}
          environment={test === true ? "TEST" : "PRODUCTION"}
          onPaymentDataChanged={async ({ shippingAddress, shippingOptionData }) => {
            sendAnalyticEvent({
              event: "initiateCheckout",
              items: items.map((el) => ({
                id: el.id,
                name: el.name,
                price: el.price,
                quantity: el.quantity,
                currency: quote.currency,
              })),
            });
            reportCheckoutStarted({
              currency: quote.currency,
              items: walletEventItems(items),
            });
            try {
              if (payment.current == null) throw new Error("the sheet is closed");
              const now = await payment.current.choose({
                ...(shippingAddress?.countryCode ? { country: shippingAddress.countryCode } : {}),
                ...(shippingAddress?.postalCode ? { postCode: shippingAddress.postalCode } : {}),
                ...(shippingOptionData?.id ? { deliveryMethod: shippingOptionData.id } : {}),
              });
              setFailure(undefined);
              const { transactionInfo, shippingOptionParameters } = googlePaySheet(now, wallet);
              return { newTransactionInfo: transactionInfo, newShippingOptionParameters: shippingOptionParameters };
            } catch (error) {
              console.warn("no total for the choice in the Google Pay sheet", error);
              // The sheet may not go on with the last total. The buyer can pick again in it, and reads the same when they leave it.
              const isUnserviceable = failureOf(error) === "delivery";
              if (isUnserviceable) setFailure("delivery");
              return {
                error: {
                  reason: isUnserviceable ? "SHIPPING_ADDRESS_UNSERVICEABLE" : "OTHER_ERROR",
                  intent: "SHIPPING_ADDRESS",
                  message: text(isUnserviceable ? "walletNoDelivery" : "expressFailed"),
                },
              };
            }
          }}
          paymentRequest={googlePayRequest(quote, shop, wallet)}
          onLoadPaymentData={async (paymentData) => {
            instrument.track("payment_submitted", {
              gateway: "google_pay",
              method: "google_pay",
            });
            const session = payment.current;
            payment.current = undefined;
            if (session == null) return;
            setIsPaying(true);
            try {
              const { redirectURL } = await session.pay(googlePayment(paymentData));
              setFailure(undefined);
              if (redirectURL != null) open(redirectURL, "_self");
            } catch (error) {
              void explain(error, session);
            } finally {
              setIsPaying(false);
            }
          }}
        />
      </span>
      <WalletStatus busy={isPaying} failure={failure} />
    </React.Suspense>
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
