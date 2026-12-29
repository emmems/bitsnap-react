import { create } from "@bufbuild/protobuf";
import { AddressSchema, BillingAddressSchema } from "src/gen/proto/common/v1/address_pb";
import { OneClickAuthorizePaymentRequest_Gateway } from "src/gen/proto/public/v1/public_api_pb";
import type { CheckoutTextKey } from "./texts";
import { sheetLines, sheetPrice, type WalletPayment, type WalletQuote } from "./wallet-session";

type Text = (key: CheckoutTextKey) => string;

const inDays = (days: number) => ({ days, hours: 0, months: 0, years: 0 });

/** What a sheet shows: the first one, and the answer to every change in it. */
export function applePaySheet(quote: WalletQuote, text: Text) {
  return {
    total: { amount: sheetPrice(quote.totalMinor), label: text("paymentForCart"), type: "final" as const },
    lineItems: sheetLines(quote, text).map(({ label, minor }) => ({ label, amount: sheetPrice(minor), type: "final" as const })),
    shippingMethods: quote.methods.map(({ id, name, description, amount, minDays, maxDays }) => ({
      identifier: id,
      label: name,
      detail: description ?? "",
      amount: sheetPrice(amount),
      // The server says -1 for days the shop has not set; the sheet would show a date in the past.
      ...(minDays! >= 0 && maxDays! > 0 && minDays! <= maxDays!
        ? { dateComponentsRange: { startDateComponents: inDays(minDays!), endDateComponents: inDays(maxDays!) } }
        : {}),
    })),
  };
}

export function applePayRequest(quote: WalletQuote, text: Text): ApplePayJS.ApplePayPaymentRequest {
  const { shippingMethods, ...sheet } = applePaySheet(quote, text);
  const address: ApplePayJS.ApplePayContactField[] = ["name", "email", "postalAddress", "phone"];
  return {
    countryCode: quote.country,
    currencyCode: quote.currency,
    merchantCapabilities: ["supports3DS", "supportsCredit", "supportsDebit"],
    supportedNetworks: ["visa", "masterCard"],
    supportsCouponCode: true,
    // Only one that takes something off: in the sheet's field any other looks as if it worked.
    ...(quote.couponMinor ? { couponCode: quote.asked.code } : {}),
    ...sheet,
    ...(shippingMethods.length > 0
      ? { shippingMethods, requiredBillingContactFields: address, requiredShippingContactFields: address }
      : // Files and codes are sent by e-mail.
        { requiredShippingContactFields: ["name", "email"] }),
  };
}

const nameOf = (contact: ApplePayJS.ApplePayPaymentContact | undefined) =>
  [contact?.givenName, contact?.familyName].filter(Boolean).join(" ");

const addressOf = (contact: ApplePayJS.ApplePayPaymentContact | undefined) => ({
  name: nameOf(contact),
  line1: contact?.addressLines?.[0] ?? "",
  city: contact?.locality ?? "",
  country: contact?.countryCode ?? "",
  zipCode: contact?.postalCode ?? "",
});

export function applePayment({ token, billingContact, shippingContact }: ApplePayJS.ApplePayPayment): WalletPayment {
  return {
    gateway: OneClickAuthorizePaymentRequest_Gateway.APPLE_PAY,
    paymentData: JSON.stringify(token.paymentData),
    paymentMethod: JSON.stringify(token.paymentMethod),
    transactionIdentifier: token.transactionIdentifier,
    email: shippingContact?.emailAddress ?? billingContact?.emailAddress,
    phone: shippingContact?.phoneNumber ?? billingContact?.phoneNumber,
    postCode: shippingContact?.postalCode,
    shippingAddress: create(AddressSchema, { ...addressOf(shippingContact), name: nameOf(shippingContact) || nameOf(billingContact) }),
    billingAddress: create(BillingAddressSchema, addressOf(billingContact)),
  };
}
