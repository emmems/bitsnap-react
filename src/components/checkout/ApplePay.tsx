import ApplePayButtonModule from "apple-pay-button";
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
import { PublicApiClient } from "src/public.api.client";
import { applePayment, applePayRequest, applePaySheet } from "./apple.pay.mapper";
import CartProvider, { useCartProvider } from "./CartProvider";
import { HOST } from "./constants";
import { sendAnalyticEvent } from "./frontent.analytics";
import { currentProjectID } from "./project-id";
import { useWallet, waitingPlace } from "./use-wallet";
import { failureOf, within, type WalletEnd, type WalletQuote } from "./wallet-session";
import { WalletStatus } from "./WalletStatus";

// A CommonJS package with a `default` export: bundlers unwrap it, Node's own
// ESM loader (server rendering of the unbundled library) does not. Read when
// rendering, not at module load: a top-level property read cannot be
// tree-shaken, and would keep this module in every bundle that imports the
// library's entry, also when the button is never used (slice 5).
function appleButtonComponent(): typeof ApplePayButtonModule {
  return (
    (ApplePayButtonModule as unknown as { default?: typeof ApplePayButtonModule })
      .default ?? ApplePayButtonModule
  );
}

type AppleButtonType =
  | "plain"
  | "add-money"
  | "book"
  | "buy"
  | "check-out"
  | "continue"
  | "contribute"
  | "donate"
  | "order"
  | "pay"
  | "reload"
  | "rent"
  | "set-up"
  | "subscribe"
  | "support"
  | "tip"
  | "top-up";
type ColorType = "black" | "white" | "white-outline";

export type Props = {
  style?: {
    width?: string;
    height?: string;
    borderRadius?: string;
    padding?: string;
    boxSizing?: string;
  };
  buttonType?: AppleButtonType;
  colorType?: ColorType;
  items: {
    name: string;
    id: string;
    price: number;
    /** Currency of `price` (minor units); defaults to PLN. */
    currency?: string;
    quantity: number;
    isDeliverable?: boolean;
    metadata?: { [key: string]: string | undefined };
  }[];
  onClick?: () => Promise<void>;
  /**
   * Usage statistics for your Bitsnap dashboard (Apple Pay clicks and
   * results). On by default; `false` turns it off. Inside `<BitsnapCheckout>`
   * the checkout's setting applies unless this is given.
   */
  analytics?: AnalyticsOption;
};

/** The sheet says that the payment was accepted before the page of the bank opens. */
const REDIRECT_AFTER_MS = 2000;

function ApplePayButtonComponent({
  style,
  buttonType,
  colorType,
  items,
  onClick,
}: Props) {
  const { checkIfApplePayIsAvailable } = useCartProvider();
  const instrument = useInstrumentContext();
  const { data: isAvailable = false } = useQuery({
    queryKey: ["is-apple-pay-available"],
    queryFn: checkIfApplePayIsAvailable,
  });
  const { quote, place, failure, setFailure, start, follow, explain, text } = useWallet("apple", items, isAvailable);
  if (!isAvailable) {
    return null;
  }
  if (place === "off") {
    return failure == null ? null : <WalletStatus failure={failure} />;
  }

  async function pay(opensWith: WalletQuote) {
    let isReported = false;
    const report = (outcome: "success" | "fail" | "cancel") => {
      if (isReported) {
        return;
      }
      isReported = true;
      instrument.track("apple_pay_result", { outcome });
    };
    instrument.track("apple_pay_clicked", {});
    instrument.track("payment_method_selected", {
      gateway: "apple_pay",
      method: "apple_pay",
    });
    const { currency } = opensWith;
    sendAnalyticEvent({
      event: "initiateCheckout",
      items: items.map(({ id, name, price, quantity }) => ({ id, name, price, quantity, currency })),
    });
    reportCheckoutStarted({ currency, items: walletEventItems(items) });
    setFailure(undefined);

    const payment = start(opensWith);
    const sheetOf = (quote: WalletQuote) => {
      const { total, lineItems, shippingMethods } = applePaySheet(quote, text);
      return { newTotal: total, newLineItems: lineItems, newShippingMethods: shippingMethods };
    };
    let sheet: ApplePaySession | undefined;
    let isOver = false;
    /** Only what is known: a payment that is not confirmed yet is neither. */
    const reportEnd = (end: WalletEnd) => {
      if (end === "paid") report("success");
      if (end === "failed") report("fail");
    };
    /** The sheet goes, and the text under the button says why. */
    const stop = (error: unknown) => {
      if (isOver) return;
      isOver = true;
      console.error("Apple Pay cannot go on:", error);
      void explain(error, payment).then(reportEnd);
      try {
        sheet?.abort();
      } catch {
        // It was not open.
      }
    };
    /** A question of the open sheet: one that cannot be answered closes it. */
    const answering =
      <E,>(answer: (event: E) => Promise<void>) =>
      async (event: E) => {
        try {
          await answer(event);
        } catch (error) {
          stop(error);
        }
      };

    try {
      // Safari wants the session inside the press, so it is made with the total from before.
      const session = (sheet = new ApplePaySession(14, applePayRequest(opensWith, text)));
      await onClick?.();
      await payment.confirm();

      session.oncancel = () => {
        isOver = true;
        report("cancel");
      };
      session.onvalidatemerchant = answering(async ({ validationURL }) => {
        const { merchantSession } = await within(
          PublicApiClient.get(HOST).applePayValidateMerchant({ validationUrl: validationURL, projectId: currentProjectID() }),
        );
        session.completeMerchantValidation(JSON.parse(merchantSession));
      });
      session.onshippingmethodselected = answering(async ({ shippingMethod: { identifier } }) => {
        instrument.track("delivery_method_selected", { method: identifier });
        session.completeShippingMethodSelection(sheetOf(await payment.choose({ deliveryMethod: identifier })));
      });
      session.onshippingcontactselected = answering(async ({ shippingContact: { countryCode, postalCode } }) => {
        try {
          const quote = await payment.choose({
            ...(countryCode ? { country: countryCode } : {}),
            ...(postalCode ? { postCode: postalCode } : {}),
          });
          setFailure(undefined);
          session.completeShippingContactSelection(sheetOf(quote));
        } catch (error) {
          if (failureOf(error) !== "delivery" || isOver) throw error;
          // The buyer can pick another address in the sheet, and reads the same under the button when they leave it.
          setFailure("delivery");
          session.completeShippingContactSelection({
            ...sheetOf(payment.quote()),
            newShippingMethods: [],
            errors: [new ApplePayError("addressUnserviceable", undefined, text("walletNoDelivery"))],
          });
        }
      });
      session.oncouponcodechanged = answering(async ({ couponCode }) => {
        const code = await payment.tryCode(couponCode ?? "");
        session.completeCouponCodeChange({
          ...sheetOf(payment.quote()),
          errors:
            code === "works"
              ? undefined
              : [new ApplePayError("couponCodeInvalid", undefined, text(code === "free" ? "walletFree" : "walletCodeInvalid"))],
        });
      });
      session.onpaymentauthorized = async (event) => {
        instrument.track("payment_submitted", {
          gateway: "apple_pay",
          method: "apple_pay",
        });
        try {
          const { redirectURL } = await payment.pay(applePayment(event.payment));
          // "STATUS_SUCCESS to indicate when the payment authorization succeeds" (Apple). It is not paid yet.
          session.completePayment({ status: ApplePaySession.STATUS_SUCCESS });
          if (redirectURL == null) return void follow(payment, "confirming").then(reportEnd);
          setFailure(undefined);
          setTimeout(() => open(redirectURL, "_self"), REDIRECT_AFTER_MS);
        } catch (error) {
          // Another card can be tried in the sheet. After any other reason its amount is old, or nobody knows what happened.
          if (failureOf(error) !== "failed") return stop(error);
          report("fail");
          void explain(error);
          session.completePayment({ status: ApplePaySession.STATUS_FAILURE });
        }
      };
      session.begin();
    } catch (error) {
      stop(error);
    }
  }

  const ApplePayButton = appleButtonComponent();
  return (
    <>
      <span {...waitingPlace(place)}>
        <ApplePayButton
          style={style}
          buttonStyle={colorType}
          type={buttonType}
          onClick={() => {
            if (quote != null) void pay(quote);
          }}
        />
      </span>
      <WalletStatus failure={failure} />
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
        <ApplePayButtonComponent {...props} />
      </CartProvider>
    </InstrumentProvider>
  );
}
export default Wrapper;
