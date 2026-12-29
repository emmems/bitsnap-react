import { create } from "@bufbuild/protobuf";
import { AddressSchema, BillingAddressSchema } from "src/gen/proto/common/v1/address_pb";
import { OneClickAuthorizePaymentRequest_Gateway } from "src/gen/proto/public/v1/public_api_pb";
import type { GooglePayConfig } from "./CartProvider";
import { formatCurrency } from "./lib/round.number";
import type { CheckoutTextKey } from "./texts";
import { sheetLines, sheetPrice, type WalletPayment, type WalletQuote } from "./wallet-session";

type Text = (key: CheckoutTextKey) => string;

const LINE_TYPES = { goods: "LINE_ITEM", delivery: "SHIPPING_OPTION", discount: "DISCOUNT" } as const;

/** What the sheet shows: the first time, and as the answer to every change in it. */
export function googlePaySheet(quote: WalletQuote, { text, locale }: { text: Text; locale: string }) {
  const { goods, methods, delivery, totalMinor, currency, country } = quote;
  const lines = sheetLines(quote, text).map(({ kind, label, minor }) => ({
    label,
    price: sheetPrice(minor),
    type: LINE_TYPES[kind],
    status: "FINAL" as const,
  }));
  lines.splice(goods.length, 0, {
    label: text("walletSubtotal"),
    price: sheetPrice(goods.reduce((sum, { minor }) => sum + minor, 0)),
    type: "SUBTOTAL" as never,
    status: "FINAL",
  });
  const transactionInfo: google.payments.api.TransactionInfo = {
    totalPriceStatus: "FINAL",
    totalPriceLabel: text("paymentForCart"),
    totalPrice: sheetPrice(totalMinor),
    currencyCode: currency,
    countryCode: country,
    checkoutOption: "COMPLETE_IMMEDIATE_PURCHASE",
    displayItems: lines,
  };
  const shippingOptionParameters: google.payments.api.ShippingOptionParameters | undefined =
    methods.length > 0
      ? {
          shippingOptions: methods.slice(0, 5).map(({ id, name, amount, description }) => ({
            id,
            label: `${name} - ${formatCurrency(amount, currency, locale)}`,
            description: description ?? "",
          })),
          defaultSelectedOptionId: delivery?.id,
        }
      : undefined;
  return { transactionInfo, shippingOptionParameters };
}

export function googlePayRequest(
  quote: WalletQuote,
  shop: GooglePayConfig,
  words: { text: Text; locale: string },
): google.payments.api.PaymentDataRequest {
  const isSent = quote.methods.length > 0;
  return {
    apiVersion: 2,
    apiVersionMinor: 0,
    // "If you use SHIPPING_ADDRESS, SHIPPING_OPTION or PAYMENT_METHOD, you must also include PAYMENT_AUTHORIZATION" (Google).
    callbackIntents: [...(isSent ? (["SHIPPING_ADDRESS", "SHIPPING_OPTION"] as const) : []), "PAYMENT_AUTHORIZATION"],
    allowedPaymentMethods: [
      {
        type: "CARD",
        parameters: {
          allowedAuthMethods: ["PAN_ONLY", "CRYPTOGRAM_3DS"],
          allowedCardNetworks: ["MASTERCARD", "VISA"],
        },
        tokenizationSpecification: {
          type: "PAYMENT_GATEWAY",
          parameters: { gateway: shop.gateway, gatewayMerchantId: shop.gatewayId },
        },
      },
    ],
    emailRequired: true,
    shippingAddressParameters: { phoneNumberRequired: isSent },
    shippingAddressRequired: isSent,
    shippingOptionRequired: isSent,
    merchantInfo: { merchantId: `${shop.merchantId}`, merchantName: shop.merchantName },
    ...googlePaySheet(quote, words),
  };
}

const addressOf = (address: google.payments.api.Address | undefined) => ({
  name: address?.name ?? "",
  line1: address?.address1 ?? "",
  city: address?.locality ?? "",
  country: address?.countryCode ?? "",
  zipCode: address?.postalCode ?? "",
});

export function googlePayment({ paymentMethodData, email, shippingAddress }: google.payments.api.PaymentData): WalletPayment {
  return {
    gateway: OneClickAuthorizePaymentRequest_Gateway.GOOGLE_PAY,
    paymentData: paymentMethodData.tokenizationData.token,
    paymentMethod: paymentMethodData.type,
    transactionIdentifier: "",
    email,
    phone: shippingAddress?.phoneNumber,
    postCode: shippingAddress?.postalCode,
    shippingAddress: create(AddressSchema, addressOf(shippingAddress)),
    billingAddress: create(BillingAddressSchema, addressOf(paymentMethodData.info?.billingAddress)),
  };
}
