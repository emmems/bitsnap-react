export type NewsletterLanguage = "pl" | "en";

export type NewsletterClientOptions = {
  /** Public project ID. */
  projectID: string;
  /** Backend origin. Default: `https://bitsnap.pl`. */
  host?: string;
  /** For tests. */
  fetch?: typeof globalThis.fetch;
  signal?: AbortSignal;
};

/** The consent to show word for word: it is the evidence Bitsnap stores. */
export type NewsletterConsent = {
  version: number;
  text: string;
  privacyUrl: string;
  fingerprint: string;
};

export type NewsletterFormConfig = {
  language: NewsletterLanguage;
  consent: NewsletterConsent;
  captcha: { required: boolean; action: "newsletter_subscribe"; formContext: string };
};

export type NewsletterErrorCode =
  | "invalid"
  | "origin_not_allowed"
  | "not_found"
  | "consent_version_mismatch"
  | "captcha_required"
  | "captcha_failed"
  | "captcha_unavailable"
  | "rate_limited"
  | "unavailable"
  | "network";

export type NewsletterFieldError = "required" | "invalid_email" | "invalid" | "unknown";
export type NewsletterErrors = Partial<Record<"email" | "consent" | "list" | "language", NewsletterFieldError>>;

export type NewsletterFailure = {
  code: NewsletterErrorCode;
  fields?: NewsletterErrors;
  status?: number;
  /** Seconds. */
  retryAfter?: number;
};

export type NewsletterResult<T> = { ok: true; data: T } | { ok: false; error: NewsletterFailure };

export type SubscribeInput = {
  email: string;
  consent: boolean;
  consentVersion: number;
  consentFingerprint: string;
  captchaToken: string;
  language?: NewsletterLanguage;
  /** Name of a list the shop has: a group with the key `newsletter:<list>`. */
  list?: string;
  /** Honeypot: leave empty. */
  website?: string;
};

export type UnsubscribeInput = { email: string; captchaToken: string; website?: string };

const CODES: readonly string[] = [
  "invalid",
  "origin_not_allowed",
  "not_found",
  "consent_version_mismatch",
  "captcha_required",
  "captcha_failed",
  "captcha_unavailable",
  "rate_limited",
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

async function request(options: NewsletterClientOptions, path: string, body?: unknown): Promise<NewsletterResult<unknown>> {
  const host = (options.host || "https://bitsnap.pl").replace(/\/+$/, "");
  let response: Response;
  let data: unknown;
  try {
    response = await (options.fetch ?? globalThis.fetch)(
      `${host}/api/site/v1/${encodeURIComponent(options.projectID)}/${path}`,
      {
        method: body === undefined ? "GET" : "POST",
        credentials: "omit",
        signal: options.signal,
        ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
      },
    );
  } catch {
    return { ok: false, error: { code: "network" } };
  }
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (response.ok && isRecord(data)) return { ok: true, data };
  const answer = isRecord(data) ? data : {};
  return {
    ok: false,
    error: {
      code: typeof answer.error === "string" && CODES.includes(answer.error) ? (answer.error as NewsletterErrorCode) : "unavailable",
      status: response.status,
      ...(isRecord(answer.fields) ? { fields: answer.fields as NewsletterErrors } : {}),
      ...(typeof answer.retryAfter === "number" ? { retryAfter: answer.retryAfter } : {}),
    },
  };
}

/** The consent to show and the captcha to solve. */
export async function getNewsletterForm(
  options: NewsletterClientOptions,
  language: NewsletterLanguage = "pl",
): Promise<NewsletterResult<NewsletterFormConfig>> {
  const result = await request(options, `form?language=${language}`);
  if (!result.ok) return result;
  const { consent, captcha } = result.data as Partial<NewsletterFormConfig>;
  // Without the consent text there is nothing to agree to.
  if (!isRecord(consent) || typeof consent.text !== "string" || !consent.text || !isRecord(captcha)) {
    return { ok: false, error: { code: "unavailable" } };
  }
  return { ok: true, data: result.data as NewsletterFormConfig };
}

const accepted = (result: NewsletterResult<unknown>): NewsletterResult<{ status: "accepted" }> =>
  result.ok ? { ok: true, data: { status: "accepted" } } : result;

/** Sends the confirmation e-mail. The answer is the same for a new and a known address. */
export async function subscribeToNewsletter(options: NewsletterClientOptions, input: SubscribeInput) {
  return accepted(await request(options, "subscribe", input));
}

/** Withdraws the newsletter and all other marketing e-mail. The answer is the same for an unknown address. */
export async function unsubscribeFromNewsletter(options: NewsletterClientOptions, input: UnsubscribeInput) {
  return accepted(await request(options, "unsubscribe", input));
}
