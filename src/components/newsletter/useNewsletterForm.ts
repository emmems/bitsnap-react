import { useEffect, useRef, useState } from "react";

import {
  getNewsletterForm,
  subscribeToNewsletter,
  unsubscribeFromNewsletter,
  type NewsletterClientOptions,
  type NewsletterErrors,
  type NewsletterFailure,
  type NewsletterFormConfig,
  type NewsletterLanguage,
} from "./client";
import { useCaptchaForm, type CaptchaFormStatus } from "./useCaptchaForm";

type HookOptions = Pick<NewsletterClientOptions, "projectID" | "host" | "fetch"> & {
  /** Language of the consent, the e-mails and the security check. Default: `pl`. */
  language?: NewsletterLanguage;
  onError?(error: NewsletterFailure): void;
};

export type UseNewsletterFormOptions = HookOptions & {
  /** Also joins this list of the shop: a group with the key `newsletter:<list>`. */
  list?: string;
  /** The confirmation e-mail is on its way. */
  onAccepted?(): void;
};

export type UseNewsletterUnsubscribeOptions = HookOptions & { onUnsubscribed?(): void };

export type NewsletterStatus = CaptchaFormStatus | "loading" | "unavailable";
export type NewsletterValues = { email: string; consent: boolean; website: string };
export type UnsubscribeValues = { email: string; website: string };

function emailErrors(email: string): NewsletterErrors {
  const value = email.trim();
  if (!value) return { email: "required" };
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? {} : { email: "invalid_email" };
}

/** The values the security check is bound to. The server derives the same context from the project. */
const binding = (options: HookOptions) => ({
  formContext: `newsletter_${options.projectID}`,
  host: options.host || "https://bitsnap.pl",
  locale: options.language ?? "pl",
});

/** Newsletter sign-up for a form you draw yourself. The person joins after they click the link in the e-mail. */
export function useNewsletterForm(options: UseNewsletterFormOptions) {
  const { projectID, host } = options;
  const language = options.language ?? "pl";
  const latest = useRef(options);
  latest.current = options;
  const source = JSON.stringify([projectID, host, language]);
  const [loaded, setLoaded] = useState<{ source: string; config: NewsletterFormConfig } | null>(null);
  // A re-read of the same form keeps the old text on screen; another language or shop never shows it.
  const config = loaded?.source === source ? loaded.config : null;
  const [loadError, setLoadError] = useState<NewsletterFailure | null>(null);
  /** Grows when the consent changed under an open form, to read it again. */
  const [reads, setReads] = useState(0);

  const form = useCaptchaForm<NewsletterValues>({
    initial: { email: "", consent: false, website: "" },
    binding: binding(options),
    validate: (values) => ({ ...emailErrors(values.email), ...(values.consent ? {} : { consent: "required" as const }) }),
    async send(values, captchaToken) {
      if (!config) return { ok: false, error: { code: "unavailable" } };
      const result = await subscribeToNewsletter(latest.current, {
        email: values.email.trim(),
        consent: values.consent,
        consentVersion: config.consent.version,
        consentFingerprint: config.consent.fingerprint,
        captchaToken,
        language,
        ...(latest.current.list ? { list: latest.current.list } : {}),
        website: values.website,
      });
      if (!result.ok && result.error.code === "consent_version_mismatch") setReads((n) => n + 1);
      return result;
    },
    onSuccess: () => latest.current.onAccepted?.(),
    onError: (error) => latest.current.onError?.(error),
  });
  const { setValue } = form;

  useEffect(() => {
    const controller = new AbortController();
    setLoadError(null);
    void getNewsletterForm({ projectID, host, fetch: latest.current.fetch, signal: controller.signal }, language).then((result) => {
      if (controller.signal.aborted) return;
      if (result.ok) return setLoaded({ source, config: result.data });
      setLoadError(result.error);
      latest.current.onError?.(result.error);
    });
    return () => controller.abort();
  }, [projectID, host, language, reads]);

  // A tick belongs to the text it was given for.
  const shown = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!config) return;
    if (shown.current !== undefined && shown.current !== config.consent.fingerprint && form.values.consent) setValue("consent", false);
    shown.current = config.consent.fingerprint;
  }, [config]);

  const status: NewsletterStatus = loadError ? "unavailable" : !config && form.status !== "success" ? "loading" : form.status;
  return {
    ...form,
    status,
    error: loadError ?? form.error,
    /** Null until it is loaded. Show `text` word for word next to an unticked checkbox, and link `privacyUrl`. */
    consent: config?.consent ?? null,
    submit: async () => (config ? form.submit() : false),
  };
}

/** Unsubscribe by address, for a form you draw yourself. */
export function useNewsletterUnsubscribe(options: UseNewsletterUnsubscribeOptions) {
  return useCaptchaForm<UnsubscribeValues>({
    initial: { email: "", website: "" },
    binding: binding(options),
    validate: (values) => emailErrors(values.email),
    send: (values, captchaToken) =>
      unsubscribeFromNewsletter(options, { email: values.email.trim(), captchaToken, website: values.website }),
    onSuccess: options.onUnsubscribed,
    onError: options.onError,
  });
}

export type UseNewsletterFormResult = ReturnType<typeof useNewsletterForm>;
export type UseNewsletterUnsubscribeResult = ReturnType<typeof useNewsletterUnsubscribe>;
