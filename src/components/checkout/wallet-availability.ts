/**
 * Whether the shop takes Apple Pay and Google Pay (plan part 1, slice 5).
 *
 * One `isOneClickPaymentAvailable` answer serves the drawer, the Apple Pay
 * button and the Google Pay button: callers that overlap share one request,
 * and an answer is reused for 10 minutes in memory. The wallet buttons have
 * their own short-lived query clients (they die with the drawer), so the cache
 * lives here, not in React Query.
 *
 * Google Pay's answer is also kept on the device, in `googlePayConfig` of the
 * stored cart, for 10 minutes, stamped with `checkedAt` and the shop it is for
 * (`checkedFor`), whether it is a yes or a no. An answer without a usable
 * stamp, for another host or project, or older than the TTL, is expired: an
 * older SDK in another tab rewrites the cart and drops the stamp, which must
 * not make "no Google Pay" permanent (P18), and a stored "yes" must not be
 * trusted for another shop.
 */

/** How long an answer is reused, and a stored "no Google Pay" trusted. */
export const WALLET_AVAILABILITY_TTL_MS = 10 * 60_000;

/** What `googlePayConfig` of the stored cart holds. */
export type StoredGooglePayConfig = {
  isAvailable: boolean;
  merchantId: string;
  merchantName: string;
  gateway: string;
  gatewayId: string;
  /** When the answer was given (ms since epoch). */
  checkedAt?: number;
  /** `host|projectID` the answer is for. */
  checkedFor?: string;
};

/** The part of the RPC answer the cart reads. */
export type OneClickAnswer = {
  applePay: boolean;
  googlePay: boolean;
  googlePayConfig?: {
    gateway: string;
    gatewayMerchantId: string;
    merchantName: string;
    merchantId: string;
  };
  applePayMerchantName?: string;
  contactEmail?: string;
};

export type WalletAvailabilityDeps = {
  /** Asks the server for `projectID` on `host`. */
  ask(host: string, projectID: string): Promise<OneClickAnswer>;
  /** The host requests go to now (it can change with `setCustomHost`). */
  host(): string;
  /** `googlePayConfig` of the stored cart, read fresh. */
  readStored(): StoredGooglePayConfig | undefined;
  /** Writes `googlePayConfig` into the stored cart, keeping everything else. */
  writeStored(config: StoredGooglePayConfig): void;
  now?: () => number;
};

export type WalletAvailability = {
  /** Apple Pay is on for the shop (the caller checks `ApplePaySession`). Rejects when the server could not be asked. */
  applePay(projectID: string): Promise<boolean>;
  /** Who is paid, and where the buyer can write to. Rejects when the server could not be asked. */
  shop(projectID: string): Promise<{ merchantName: string | undefined; contactEmail: string | undefined }>;
  /** Google Pay's settings, `isAvailable: false` when it is off. Rejects when the server could not be asked. */
  googlePay(projectID: string): Promise<StoredGooglePayConfig>;
  /** Forgets every answer kept in memory (tests, and a new project). */
  reset(): void;
};

const NO_GOOGLE_PAY = {
  isAvailable: false,
  gateway: "",
  gatewayId: "",
  merchantName: "",
  merchantId: "",
} as const;

const CONFIG_FIELDS = [
  "isAvailable",
  "merchantId",
  "merchantName",
  "gateway",
  "gatewayId",
  "checkedAt",
  "checkedFor",
] as const;

function sameConfig(
  a: StoredGooglePayConfig | undefined,
  b: StoredGooglePayConfig,
): boolean {
  return a != null && CONFIG_FIELDS.every((field) => a[field] === b[field]);
}

export function createWalletAvailability(
  deps: WalletAvailabilityDeps,
): WalletAvailability {
  const now = deps.now ?? (() => Date.now());
  const answers = new Map<string, { at: number; answer: OneClickAnswer }>();
  const flights = new Map<string, Promise<{ at: number; answer: OneClickAnswer }>>();

  /** The answer for `key`, from memory while it is young, else one shared request. */
  function answerFor(host: string, projectID: string) {
    const key = `${host}|${projectID}`;
    const kept = answers.get(key);
    const at = now();
    if (kept != null && at - kept.at >= 0 && at - kept.at < WALLET_AVAILABILITY_TTL_MS) {
      return Promise.resolve(kept);
    }
    let flight = flights.get(key);
    if (flight == null) {
      flight = deps
        .ask(host, projectID)
        .then((answer) => {
          const entry = { at: now(), answer };
          answers.set(key, entry);
          return entry;
        })
        .finally(() => {
          flights.delete(key);
        });
      flights.set(key, flight);
    }
    return flight;
  }

  function storedAnswerIsFresh(stored: StoredGooglePayConfig, key: string) {
    const age = now() - (stored.checkedAt ?? NaN);
    return (
      stored.checkedFor === key &&
      Number.isFinite(age) &&
      age >= 0 &&
      age < WALLET_AVAILABILITY_TTL_MS
    );
  }

  return {
    async applePay(projectID) {
      const { answer } = await answerFor(deps.host(), projectID);
      return answer.applePay === true;
    },

    async shop(projectID) {
      const { answer } = await answerFor(deps.host(), projectID);
      return { merchantName: answer.applePayMerchantName || undefined, contactEmail: answer.contactEmail || undefined };
    },

    async googlePay(projectID) {
      const host = deps.host();
      const key = `${host}|${projectID}`;
      const stored = deps.readStored();
      // A stored answer, yes or no, counts only when it is stamped for this
      // host and project and is younger than the TTL; otherwise ask again.
      if (stored != null && storedAnswerIsFresh(stored, key)) {
        return stored;
      }
      const { at, answer } = await answerFor(host, projectID);
      const config: StoredGooglePayConfig =
        answer.googlePay === true && answer.googlePayConfig != null
          ? {
              isAvailable: true,
              gateway: answer.googlePayConfig.gateway,
              gatewayId: answer.googlePayConfig.gatewayMerchantId,
              merchantName: answer.googlePayConfig.merchantName,
              merchantId: answer.googlePayConfig.merchantId,
              checkedAt: at,
              checkedFor: key,
            }
          : // The time of the answer, not of this read: a reuse from memory
            // does not stretch the 10 minutes.
            { ...NO_GOOGLE_PAY, checkedAt: at, checkedFor: key };
      // Written only when it changes; a write with nothing new is not made.
      if (!sameConfig(deps.readStored(), config)) {
        try {
          deps.writeStored(config);
        } catch {
          // A full storage only costs a request on the next page.
        }
      }
      return config;
    },

    reset() {
      answers.clear();
      flights.clear();
    },
  };
}
