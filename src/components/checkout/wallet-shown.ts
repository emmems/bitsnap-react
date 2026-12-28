import { Err, isErr } from "./lib/err";

/** What the sheet of Apple Pay or Google Pay shows: the buyer approves exactly this. */
export type WalletShown = {
  totalMinor: number;
  deliveryMethod?: string;
};

/** The price on a sheet (major units, as the wallets want them) in minor units. */
export function shownTotal(amount: string | undefined, deliveryMethod?: string): WalletShown | undefined {
  const totalMinor = Math.round(Number(amount) * 100);
  return amount != null && Number.isSafeInteger(totalMinor)
    ? { totalMinor, ...(deliveryMethod ? { deliveryMethod } : {}) }
    : undefined;
}

const PRICE_CHANGED = "price_changed";

/** The error of a wallet payment, with the one reason the buyer can act on kept. */
export function walletPaymentError(error: unknown): Err {
  const reason = (error as { rawMessage?: unknown } | null)?.rawMessage;
  return Err(reason === PRICE_CHANGED ? PRICE_CHANGED : "Failed to authorize payment");
}

/** The backend charged nothing: the amount to pay is not the one the sheet showed. */
export const isPriceChanged = (result: unknown): boolean => isErr(result) && result.error === PRICE_CHANGED;
