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
import CartProvider, { useCartProvider, walletAvailability } from "./CartProvider";
import { HOST } from "./constants";
import { sendAnalyticEvent } from "./frontent.analytics";
import { currentProjectID } from "./project-id";
import { useWallet, waitingPlace } from "./use-wallet";
import { PurchaseStatus } from "./PurchaseStatus";
import { failureOf, type WalletQuote } from "./wallet-session";
import { within } from "./within";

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
   * The items are the ones of the cart, for a cart you build yourself: once they are paid they leave it. Without it the
   * button pays for its own items, and the cart stays as it is. The buttons of `<BitsnapCheckout>` need no setting.
   */
  isCart?: boolean;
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
  isCart,
}: Props) {
  const { checkIfApplePayIsAvailable } = useCartProvider();
  const instrument = useInstrumentContext();
  const { data: isAvailable = false } = useQuery({
    queryKey: ["is-apple-pay-available"],
    queryFn: checkIfApplePayIsAvailable,
  });
  const { data: merchantName } = useQuery({
    queryKey: ["apple-pay-merchant"],
    queryFn: async () => (await walletAvailability.shop(currentProjectID() ?? "")).merchantName ?? null,
    enabled: isAvailable,
  });
  const { quote, place, approach, purchase, isAlone, start, leave, explain, text } = useWallet({ method: "apple_pay", items, isAvailable, isCart });
  if (!isAvailable) {
    return null;
  }
  const status = isAlone ? <PurchaseStatus purchase={purchase} /> : null;
  if (place === "off") {
    return status;
  }
  const words = { text, merchantName: merchantName ?? undefined };

  async function pay(opensWith: WalletQuote) {
    let isReported = false;
    const report = (outcome: "success" | "fail" | "cancel") => {
      if (isReported) {
        return;
      }
      isReported = true;
      instrument.track("apple_pay_result", { outcome });
    };
    // Only what is known: a payment that is not confirmed yet is neither.
    const payment = start(opensWith, (end) => report(end === "paid" ? "success" : "fail"));
    if (payment == null) return;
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

    const sheetOf = (quote: WalletQuote) => {
      const { total, lineItems, shippingMethods } = applePaySheet(quote, words);
      return { newTotal: total, newLineItems: lineItems, newShippingMethods: shippingMethods };
    };
    let sheet: ApplePaySession | undefined;
    let isOver = false;
    /** The sheet goes, and the text under the button says why. */
    const stop = (error: unknown) => {
      if (isOver) return;
      isOver = true;
      console.error("Apple Pay cannot go on:", error);
      explain(error);
      if (failureOf(error) !== "unknown") report("fail");
      try {
        sheet?.abort();
      } catch {
        // It was not open.
      }
      leave();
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
      const session = (sheet = new ApplePaySession(14, applePayRequest(opensWith, words)));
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
          purchase.say(undefined);
          session.completeShippingContactSelection(sheetOf(quote));
        } catch (error) {
          if (failureOf(error) !== "delivery" || isOver) throw error;
          // The buyer can pick another address in the sheet, and reads the same under the button when they leave it.
          explain(error);
          session.completeShippingContactSelection({
            ...sheetOf(payment.quote()),
            newShippingMethods: [],
            errors: [new ApplePayError("addressUnserviceable", undefined, text("walletNoDelivery"))],
          });
        }
      });
      session.oncouponcodechanged = answering(async ({ couponCode }) => {
        const answer = await payment.tryCode(couponCode ?? "");
        session.completeCouponCodeChange({
          ...sheetOf(payment.quote()),
          errors:
            answer === "works"
              ? undefined
              : [new ApplePayError("couponCodeInvalid", undefined, text(answer === "refused" ? "walletCodeInvalid" : "walletCodeUnchecked"))],
        });
      });
      session.onpaymentauthorized = async (event) => {
        instrument.track("payment_submitted", {
          gateway: "apple_pay",
          method: "apple_pay",
        });
        try {
          const { url, isAccepted } = await payment.pay(applePayment(event.payment));
          if (!isAccepted) {
            // The card was refused. The text under the button says so, and the buyer opens the other page themselves.
            isOver = true;
            session.abort();
            return leave();
          }
          // "STATUS_SUCCESS to indicate when the payment authorization succeeds" (Apple). It is not paid yet.
          session.completePayment({ status: ApplePaySession.STATUS_SUCCESS });
          if (url != null) setTimeout(() => open(url, "_self"), REDIRECT_AFTER_MS);
          else leave();
        } catch (error) {
          // Another card can be tried in the sheet. After any other reason its amount is old, or nobody knows what happened.
          if (failureOf(error) !== "failed") return stop(error);
          report("fail");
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
      <span {...waitingPlace(place, approach)}>
        <ApplePayButton
          style={style}
          buttonStyle={colorType}
          type={buttonType}
          onClick={() => {
            if (quote != null) void pay(quote);
          }}
        />
      </span>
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
        <ApplePayButtonComponent {...props} />
      </CartProvider>
    </InstrumentProvider>
  );
}
export default Wrapper;
