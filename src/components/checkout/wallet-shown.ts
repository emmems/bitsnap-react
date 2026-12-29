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

/**
 * Whether a wallet button may open its sheet. A code changes the total, so with one in the cart, or in the older answer
 * that stands in for this cart's, only the server's own total of this cart will do. `waiting`: it is being asked.
 * `off`: it cannot be had, and the checkout works. Without a code the button is as it was.
 */
export const walletButton = ({ code, answeredCode, isWaiting, isAnswered }: {
  code: string | undefined;
  answeredCode?: string;
  isWaiting: boolean;
  isAnswered: boolean;
}): "ready" | "waiting" | "off" => (!code && !answeredCode) || (isAnswered && !isWaiting) ? "ready" : isWaiting ? "waiting" : "off";

/**
 * Around a wallet button. While it waits nothing in it can be used, and it keeps its place, dimmed like the cart's own row.
 * The wrapper is dimmed and not the button: Apple's component ignores an opacity it is given.
 */
export const waitingPlace = (button: "ready" | "waiting" | "off") =>
  button === "waiting" ? { inert: true, style: { display: "grid", opacity: 0.5 } } : { style: { display: "contents" } };

/** Goods that no delivery method of the shop can bring to this buyer. */
export const CANNOT_DELIVER = "incorrect_delivery_method";

const PRICE_CHANGED = "price_changed";

/** The error of a wallet payment, with the one reason the buyer can act on kept. */
export function walletPaymentError(error: unknown): Err {
  const reason = (error as { rawMessage?: unknown } | null)?.rawMessage;
  return Err(reason === PRICE_CHANGED ? PRICE_CHANGED : "Failed to authorize payment");
}

/** The backend charged nothing: the amount to pay is not the one the sheet showed. */
export const isPriceChanged = (result: unknown): boolean => isErr(result) && result.error === PRICE_CHANGED;
