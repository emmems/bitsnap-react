import { Err, isErr } from "./lib/err";

/** What the sheet of Apple Pay or Google Pay shows: the buyer approves exactly this. */
export type WalletShown = {
  totalMinor: number;
  deliveryMethod?: string;
  /** The country the amount was asked for: the payment has to ask for the same one. */
  country?: string;
};

/** The price on a sheet (major units, as the wallets want them) in minor units. */
export function shownTotal(
  amount: string | undefined,
  { deliveryMethod, country }: Pick<WalletShown, "deliveryMethod" | "country">,
): WalletShown | undefined {
  const totalMinor = Math.round(Number(amount) * 100);
  return amount != null && Number.isSafeInteger(totalMinor)
    ? { totalMinor, ...(deliveryMethod ? { deliveryMethod } : {}), ...(country ? { country } : {}) }
    : undefined;
}

/**
 * The delivery the payment asks for: the one in the amount of the sheet. Without a sheet amount, the one the wallet or
 * the cart names.
 */
export const paidDelivery = (
  shown: WalletShown | undefined,
  chosen: string | undefined,
  country: string | undefined,
): { selectedDeliveryMethod: string | undefined; countryCode: string | undefined } => ({
  selectedDeliveryMethod: shown?.deliveryMethod ?? chosen,
  countryCode: shown == null ? country : shown.country,
});

const PRICE_CHANGED = "price_changed";

/** The error of a wallet payment, with the one reason the buyer can act on kept. */
export function walletPaymentError(error: unknown): Err {
  const reason = (error as { rawMessage?: unknown } | null)?.rawMessage;
  return Err(reason === PRICE_CHANGED ? PRICE_CHANGED : "Failed to authorize payment");
}

/** The backend charged nothing: the amount to pay is not the one the sheet showed. */
export const isPriceChanged = (result: unknown): boolean => isErr(result) && result.error === PRICE_CHANGED;
