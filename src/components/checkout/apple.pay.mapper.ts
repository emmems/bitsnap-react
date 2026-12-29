import { create } from "@bufbuild/protobuf";
import { AddressSchema, BillingAddressSchema } from "src/gen/proto/common/v1/address_pb";
import { OneClickAuthorizePaymentRequest_Gateway, type DeliveryMethod } from "src/gen/proto/public/v1/public_api_pb";
import type { CheckoutTextKey } from "./texts";
import { addressLines, methodNote, sheetLines, sheetPrice, type WalletPayment, type WalletQuote } from "./wallet-session";

/** `merchantName`: the shop as the buyer knows it. Apple wants the name of who is paid next to the total. */
export type AppleWords = { text: (key: CheckoutTextKey) => string; merchantName: string | undefined };

/** `YYYY-MM-DD`, or nothing for a day that does not exist. Apple counts months and days from 1. */
function dayOf(date: string | undefined) {
  const [years, months, days] = (/^(\d{4})-(\d{2})-(\d{2})$/.exec(date ?? "") ?? []).slice(1).map(Number);
  if (years == null || months == null || days == null) return undefined;
  const day = new Date(Date.UTC(years, months - 1, days));
  return day.getUTCMonth() === months - 1 && day.getUTCDate() === days ? { years, months, days, hours: 0 } : undefined;
}

/** The days the shop delivers on. The server counts them, because the buyer's own clock can be in another time zone. */
function datesOf({ minDate, maxDate }: DeliveryMethod) {
  const startDateComponents = dayOf(minDate);
  const endDateComponents = dayOf(maxDate);
  return startDateComponents != null && endDateComponents != null && minDate! <= maxDate!
    ? { dateComponentsRange: { startDateComponents, endDateComponents } }
    : {};
}

/** What a sheet shows: the first one, and the answer to every change in it. */
export function applePaySheet(quote: WalletQuote, { text, merchantName }: AppleWords) {
  return {
    total: { amount: sheetPrice(quote.totalMinor), label: merchantName ?? text("paymentForCart"), type: "final" as const },
    lineItems: sheetLines(quote, text).map(({ label, minor }) => ({ label, amount: sheetPrice(minor), type: "final" as const })),
    shippingMethods: quote.methods.map((method) => ({
      identifier: method.id,
      label: method.name,
      detail: methodNote(quote, method, text),
      amount: sheetPrice(method.amount),
      ...datesOf(method),
    })),
  };
}

export function applePayRequest(quote: WalletQuote, words: AppleWords): ApplePayJS.ApplePayPaymentRequest {
  const { shippingMethods, ...sheet } = applePaySheet(quote, words);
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
  ...addressLines(contact?.addressLines),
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
