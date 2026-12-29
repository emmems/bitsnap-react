import React from "react";
import CartProvider, { clearPaidCart, getCheckoutSelection, keepDelivery, useCartProvider } from "./CartProvider";
import { isErr } from "./lib/err";
import { currentProjectID } from "./project-id";
import { keepPreviousData, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  reportCheckoutStarted,
  walletEventItems,
} from "@/src/analytics/shop-tools";
import { sendAnalyticEvent } from "./frontent.analytics";
import { useCheckoutStore } from "./state";
import { useCheckoutText } from "./texts.context";
import { isPriceChanged, shownTotal, waitingPlace, walletButton, type WalletShown } from "./wallet-shown";
import { useWalletFailure, WalletStatus } from "./WalletStatus";
import {
  InstrumentProvider,
  useInstrument,
  useInstrumentContext,
  type AnalyticsOption,
} from "@/src/analytics/instrument";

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

/** The amount a sheet with this request shows, with the delivery it has selected. */
const shownIn = (request: google.payments.api.PaymentDataRequest) =>
  shownTotal(request.transactionInfo.totalPrice, {
    deliveryMethod: request.shippingOptionParameters?.defaultSelectedOptionId,
    country: getCheckoutSelection().country,
  });

function GooglePayButtonComponent({
  items,
  style,
  buttonColor,
  buttonSizeMode,
  test,
}: Props) {
  const {
    getGooglePayConfiguration,
    completeGooglePayPayment,
    setCountry,
    setCouponCodeIfPossible,
    setDeliveryMethod,
    setEmail,
    setPostalCode,
    clearCart,
  } = useCartProvider();

  const instrument = useInstrumentContext();
  const failedText = useCheckoutText("expressFailed");
  const queryClient = useQueryClient();
  const [failure, setFailure] = useWalletFailure("google");
  const [isSheetOpen, setIsSheetOpen] = React.useState(false);
  const shown = React.useRef<WalletShown>(undefined);
  const putBackDelivery = React.useRef<() => void>(undefined);
  const closed = () => {
    putBackDelivery.current?.();
    putBackDelivery.current = undefined;
    setIsSheetOpen(false);
  };
  // The sheet opens with the total of this cart. The choices made in an open sheet change the stored cart too: they are
  // answered to the sheet itself, and the button under it must not be taken away meanwhile.
  const selection = getCheckoutSelection();
  const cartKey = [
    items.map((el) => `${el.id}:${el.quantity}`).join(","),
    selection.country ?? "",
    selection.couponCode ?? "",
    selection.selectedDeliveryMethod ?? "",
    selection.postalCode ?? "",
  ].join("|");
  const askedKey = React.useRef(cartKey);
  if (!isSheetOpen) {
    askedKey.current = cartKey;
  }
  const { data: googlePayConfiguration, isPlaceholderData, isFetching } = useQuery({
    queryKey: ["get-google-pay-configuration", askedKey.current],
    placeholderData: keepPreviousData,
    queryFn: async () => ({
      code: selection.couponCode,
      ...(await getGooglePayConfiguration({
        items: items.map((el) => ({
          ...el,
          id: undefined,
          productID: el.id,
        })),
      })),
    }),
  });

  const { mutateAsync: completeGooglePayPaymentAsync, isPending } = useMutation(
    {
      mutationFn: completeGooglePayPayment,
    }
  );
  if (
    googlePayConfiguration == null ||
    googlePayConfiguration.isAvailable != true
  ) {
    console.log(
      "google pay configuration is not available",
      googlePayConfiguration
    );
    return null;
  }

  const button = walletButton({
    code: selection.couponCode,
    answeredCode: googlePayConfiguration.code,
    isWaiting: isPlaceholderData || (failure === "price" && isFetching),
    isAnswered: true,
  });
  const GooglePayButton = googlePayButtonComponent();
  return (
    <React.Suspense fallback={null}>
      <span {...waitingPlace(button)}>
        <GooglePayButton
          buttonSizeMode={buttonSizeMode}
          buttonColor={buttonColor}
          style={style}
          existingPaymentMethodRequired={true}
          onClick={() => {
            setFailure(undefined);
            setIsSheetOpen(true);
            putBackDelivery.current = keepDelivery();
            shown.current = shownIn(googlePayConfiguration.config);
            instrument.track("payment_method_selected", {
              gateway: "google_pay",
              method: "google_pay",
            });
          }}
          onCancel={closed}
          onError={() => {
            // Also called when the button cannot load: nobody pressed it then.
            if (putBackDelivery.current != null) setFailure("failed");
            closed();
          }}
          environment={test === true ? "TEST" : "PRODUCTION"}
          onPaymentDataChanged={async (paymentData) => {
            sendAnalyticEvent({
              event: "initiateCheckout",
              items: items.map((el) => ({
                id: el.id,
                name: el.name,
                price: el.price,
                quantity: el.quantity,
                currency: "PLN",
              })),
            });
            reportCheckoutStarted({
              currency:
                googlePayConfiguration.config.transactionInfo.currencyCode,
              items: walletEventItems(items),
            });
            console.log("payment data changed", paymentData);
            if (paymentData.shippingAddress?.postalCode != null) {
              await setPostalCode(paymentData.shippingAddress?.postalCode);
            }
            if (paymentData.shippingAddress?.countryCode != null) {
              await setCountry(paymentData.shippingAddress?.countryCode);
            }
            if (paymentData.shippingOptionData?.id != null) {
              await setDeliveryMethod(paymentData.shippingOptionData.id);
            }

            const config = await getGooglePayConfiguration({ items: [] });
            console.log("PAYMENT DATA CHANGED CONFIG", config);
            if (config.isAvailable) {
              shown.current = shownIn(config.config);
              return {
                error: undefined,
                newShippingOptionParameters:
                  config.config.shippingOptionParameters,
                newTransactionInfo: config.config.transactionInfo,
              };
            }

            // Nobody knows the total for this address: the sheet may not go on with the last one.
            return {
              error: { reason: "OTHER_ERROR", intent: "SHIPPING_ADDRESS", message: failedText },
            };
          }}
          paymentRequest={googlePayConfiguration.config}
          onLoadPaymentData={async (paymentRequest) => {
            instrument.track("payment_submitted", {
              gateway: "google_pay",
              method: "google_pay",
            });
            try {
              const result = await completeGooglePayPaymentAsync({
                paymentData: paymentRequest,
                shown: shown.current,
              });
              if (isErr(result)) {
                console.log("google pay error", result);
                setFailure(isPriceChanged(result) ? "price" : "failed");
                if (isPriceChanged(result)) {
                  void queryClient.invalidateQueries({ queryKey: ["get-google-pay-configuration"] });
                  useCheckoutStore.setState((state) => ({ walletPriceChanges: state.walletPriceChanges + 1 }));
                }
                return;
              }

              if (result.isSuccess) void clearPaidCart(clearCart);
              if (result.redirectURL) {
                open(result.redirectURL, "_self");
              }
            } catch (e) {
              console.warn("error completing google pay payment", e);
              setFailure("failed");
            } finally {
              closed();
            }
          }}
        />
      </span>
      <WalletStatus busy={isPending} failure={failure} />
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
