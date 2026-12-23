import { useEffect, useRef, useState } from "react";

import type { FormCaptchaBinding } from "../../captcha/FormCaptcha";
import type { NewsletterErrors, NewsletterFailure, NewsletterResult } from "./client";

export type CaptchaFormStatus =
  | "ready"
  /** Waiting for the security check; the form is sent as soon as it passes. */
  | "verifying"
  | "submitting"
  | "success"
  | "error";

const newAttempt = () =>
  (globalThis.crypto?.randomUUID?.() ?? `n-${Date.now()}-${Math.random().toString(36).slice(2)}`).slice(0, 64);

type Options<Values> = {
  initial: Values;
  binding: { formContext: string; host?: string; locale: string };
  validate(values: Values): NewsletterErrors;
  send(values: Values, captchaToken: string): Promise<NewsletterResult<unknown>>;
  onSuccess?(): void;
  onError?(error: NewsletterFailure): void;
};

/**
 * The state of a form guarded by one single-use security check: values, errors, and a check that loads
 * only after the visitor starts to use the form and is renewed after every failed send.
 */
export function useCaptchaForm<Values extends object>(options: Options<Values>) {
  const latest = useRef(options);
  latest.current = options;
  const [values, setValues] = useState(options.initial);
  const current = useRef(values);
  current.current = values;
  const [errors, setErrors] = useState<NewsletterErrors>({});
  const [error, setError] = useState<NewsletterFailure | null>(null);
  const [status, setStatus] = useState<CaptchaFormStatus>("ready");
  /** Empty until the visitor uses the form. */
  const [attempt, setAttempt] = useState("");
  const token = useRef("");
  const checkFailed = useRef(false);
  const sending = useRef(false);
  const waiting = useRef<((sent: boolean) => void) | null>(null);
  /** Changes when an answer still on its way no longer matters. */
  const generation = useRef(0);

  useEffect(
    () => () => {
      generation.current++;
      stopWaiting();
    },
    [],
  );

  function stopWaiting() {
    waiting.current?.(false);
    waiting.current = null;
  }

  function renewCheck() {
    token.current = "";
    checkFailed.current = false;
    setAttempt(newAttempt());
  }

  function fail(failure: NewsletterFailure) {
    setErrors(failure.fields ?? {});
    setError(failure);
    setStatus("error");
    latest.current.onError?.(failure);
  }

  async function send(captchaToken: string): Promise<boolean> {
    const mine = generation.current;
    sending.current = true;
    setStatus("submitting");
    setError(null);
    const result = await latest.current.send(current.current, captchaToken);
    if (mine !== generation.current) return false;
    sending.current = false;
    if (result.ok) {
      token.current = "";
      setAttempt("");
      setStatus("success");
      latest.current.onSuccess?.();
      return true;
    }
    renewCheck();
    fail(result.error);
    return false;
  }

  function setValue<K extends keyof Values>(field: K, value: Values[K]) {
    if (sending.current || status === "success") return;
    // An edit while the check runs takes the form back: nothing is sent behind the visitor's back.
    if (waiting.current) {
      stopWaiting();
      setStatus("ready");
    }
    if (!attempt) renewCheck();
    current.current = { ...current.current, [field]: value };
    setValues(current.current);
    setErrors((previous) => ({ ...previous, [field]: undefined }));
  }

  /** Resolves to true when Bitsnap accepted the form. */
  async function submit(): Promise<boolean> {
    if (sending.current || waiting.current || status === "success") return false;
    const found = latest.current.validate(current.current);
    setErrors(found);
    if (Object.values(found).some(Boolean)) return false;
    if (token.current) return send(token.current);
    if (!attempt || checkFailed.current) renewCheck();
    setError(null);
    setStatus("verifying");
    return new Promise((resolve) => {
      waiting.current = resolve;
    });
  }

  function reset() {
    generation.current++;
    stopWaiting();
    sending.current = false;
    token.current = "";
    checkFailed.current = false;
    setAttempt("");
    current.current = latest.current.initial;
    setValues(latest.current.initial);
    setErrors({});
    setError(null);
    setStatus("ready");
  }

  const captcha: FormCaptchaBinding | null = attempt
    ? {
        action: "newsletter_subscribe",
        ...options.binding,
        attempt,
        onToken(value) {
          token.current = value;
          checkFailed.current = false;
          const resolve = waiting.current;
          waiting.current = null;
          if (resolve) void send(value).then(resolve);
        },
        onFailure() {
          if (sending.current) return;
          token.current = "";
          checkFailed.current = true;
          if (!waiting.current) return;
          stopWaiting();
          fail({ code: "captcha_failed" });
        },
      }
    : null;

  return { values, errors, error, status, captcha, setValue, submit, reset };
}
