import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";

import { FormCaptcha } from "../../captcha/FormCaptcha";
import { getNewsletterForm, subscribeToNewsletter, unsubscribeFromNewsletter } from "./client";
import {
  useNewsletterForm,
  useNewsletterUnsubscribe,
  type UseNewsletterFormOptions,
  type UseNewsletterFormResult,
  type UseNewsletterUnsubscribeResult,
} from "./useNewsletterForm";

const consentFor = (language: string, version = 1) => ({
  language,
  consent: { version, text: `Consent ${language} ${version}`, privacyUrl: "https://shop.example/privacy", fingerprint: `${language}${version}` },
  captcha: { required: true, action: "newsletter_subscribe", formContext: "newsletter_p" },
});

type Call = { url: string; method: string; body: Record<string, unknown> | null };

/** A fake API: the form, then one answer per POST. */
function api(answers: Response[], form = (language: string) => consentFor(language)) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(init.body as string) : null });
    if (init?.method === "GET") return Response.json(form(new URL(url).searchParams.get("language")!));
    return answers.shift() ?? Response.json({ status: "accepted" });
  }) as typeof fetch;
  return { calls, posts: () => calls.filter((call) => call.method === "POST"), fetch: fetchImpl };
}

async function withDom(run: (render: (node: React.ReactNode) => Promise<void>, dom: JSDOM) => Promise<void>) {
  const dom = new JSDOM('<div id="root"></div>', { url: "https://merchant.example" });
  const old = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(document.getElementById("root")!);
  try {
    await run((node) => act(async () => root.render(node)), dom);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    Object.assign(globalThis, old);
  }
}

test("the client uses the public routes, sends no cookies and never throws", async () => {
  const seen: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    seen.push({ url, init });
    return Response.json(init.method === "GET" ? consentFor("en") : { status: "accepted" });
  }) as unknown as typeof fetch;
  const options = { projectID: "p/1", host: "https://api.example/", fetch: fetchImpl };
  assert.equal((await getNewsletterForm(options, "en")).ok, true);
  assert.deepEqual(await unsubscribeFromNewsletter(options, { email: "a@b.com", captchaToken: "t" }), { ok: true, data: { status: "accepted" } });
  assert.deepEqual(seen.map((call) => call.url), [
    "https://api.example/api/site/v1/p%2F1/form?language=en",
    "https://api.example/api/site/v1/p%2F1/unsubscribe",
  ]);
  assert.ok(seen.every((call) => call.init.credentials === "omit"));

  const input = { email: "a@b.com", consent: true, consentVersion: 1, consentFingerprint: "f", captchaToken: "t" };
  const answer = (response: () => Response) => subscribeToNewsletter({ projectID: "p", fetch: (async () => response()) as typeof fetch }, input);
  assert.deepEqual(await answer(() => Response.json({ error: "invalid", fields: { list: "unknown" } }, { status: 400 })), {
    ok: false,
    error: { code: "invalid", status: 400, fields: { list: "unknown" } },
  });
  assert.deepEqual(await answer(() => Response.json({ error: "rate_limited", retryAfter: 30 }, { status: 429 })), {
    ok: false,
    error: { code: "rate_limited", status: 429, retryAfter: 30 },
  });
  assert.deepEqual(await answer(() => new Response("<html>", { status: 502 })), { ok: false, error: { code: "unavailable", status: 502 } });
  assert.deepEqual(await answer(() => new Response("<html>")), { ok: false, error: { code: "unavailable", status: 200 } });
  assert.deepEqual(await answer(() => { throw new Error("offline"); }), { ok: false, error: { code: "network" } });
  assert.deepEqual(await getNewsletterForm({ projectID: "p", fetch: (async () => Response.json({ consent: {} })) as typeof fetch }), {
    ok: false,
    error: { code: "unavailable" },
  });
});

function Subscribe({ onForm, ...options }: UseNewsletterFormOptions & { onForm: (form: UseNewsletterFormResult) => void }) {
  const form = useNewsletterForm(options);
  onForm(form);
  return form.captcha ? <FormCaptcha {...form.captcha} theme="light" className="check" /> : null;
}

test("the check loads after the first input, and the form is sent as soon as it passes", async () => {
  await withDom(async (render, dom) => {
    const server = api([]);
    let form!: UseNewsletterFormResult;
    let accepted = 0;
    const node = <Subscribe projectID="p" language="en" list="waitlist-en" fetch={server.fetch} onAccepted={() => accepted++} onForm={(value) => { form = value; }} />;
    await render(node);
    assert.equal(form.status, "ready");
    assert.equal(form.consent?.text, "Consent en 1");
    assert.equal(document.querySelector("iframe"), null);

    await act(async () => { assert.equal(await form.submit(), false); });
    assert.deepEqual(form.errors, { email: "required", consent: "required" });
    await act(async () => { form.setValue("email", " a@b "); form.setValue("consent", true); });
    await act(async () => { await form.submit(); });
    assert.deepEqual(form.errors, { email: "invalid_email" });
    assert.equal(server.posts().length, 0);

    const frame = document.querySelector("iframe")!;
    const url = new URL(frame.src);
    assert.equal(url.origin + url.pathname, "https://bitsnap.pl/challenge");
    assert.equal(url.searchParams.get("action"), "newsletter_subscribe");
    assert.equal(url.searchParams.get("formContext"), "newsletter_p");
    assert.equal(url.searchParams.get("theme"), "light");
    assert.equal(url.searchParams.get("locale"), "en");
    assert.equal(document.querySelector("[data-bitsnap-captcha]")?.className, "check");

    await act(async () => { form.setValue("email", " a@b.com "); });
    let sent: Promise<boolean>;
    await act(async () => { sent = form.submit(); });
    assert.equal(form.status, "verifying");
    // The message the challenge page posts.
    await act(async () => {
      dom.window.dispatchEvent(new dom.window.MessageEvent("message", {
        origin: "https://bitsnap.pl",
        source: frame.contentWindow,
        data: { type: "bitsnap:turnstile", action: "newsletter_subscribe", formContext: "newsletter_p", attempt: url.searchParams.get("attempt"), token: "tok" },
      }));
    });
    assert.equal(await sent!, true);
    assert.equal(form.status, "success");
    assert.equal(accepted, 1);
    assert.equal(document.querySelector("iframe"), null);
    assert.deepEqual(server.posts(), [{
      url: "https://bitsnap.pl/api/site/v1/p/subscribe",
      method: "POST",
      body: { email: "a@b.com", consent: true, consentVersion: 1, consentFingerprint: "en1", captchaToken: "tok", language: "en", list: "waitlist-en", website: "" },
    }]);
    await act(async () => { form.reset(); });
    assert.equal(form.status, "ready");
    assert.deepEqual(form.values, { email: "", consent: false, website: "" });
  });
});

test("a failed send keeps the values and asks for a new check; a used token is never sent twice", async () => {
  await withDom(async (render) => {
    const server = api([Response.json({ error: "captcha_failed" }, { status: 422 })]);
    let form!: UseNewsletterFormResult;
    await render(<Subscribe projectID="p" fetch={server.fetch} onForm={(value) => { form = value; }} />);
    await act(async () => { form.setValue("email", "a@b.com"); form.setValue("consent", true); });
    const first = form.captcha!.attempt;
    await act(async () => { form.captcha!.onToken("one"); });
    await act(async () => { assert.equal(await form.submit(), false); });
    assert.equal(form.status, "error");
    assert.equal(form.error?.code, "captcha_failed");
    assert.equal(form.values.email, "a@b.com");
    assert.notEqual(form.captcha!.attempt, first);
    await act(async () => { void form.submit(); });
    assert.equal(form.status, "verifying");
    await act(async () => { form.captcha!.onToken("two"); });
    assert.equal(form.status, "success");
    assert.deepEqual(server.posts().map((call) => call.body!.captchaToken), ["one", "two"]);
  });
});

test("an edit or a failed check stops the waiting send", async () => {
  await withDom(async (render) => {
    const server = api([]);
    let form!: UseNewsletterFormResult;
    await render(<Subscribe projectID="p" fetch={server.fetch} onForm={(value) => { form = value; }} />);
    await act(async () => { form.setValue("email", "a@b.com"); form.setValue("consent", true); });
    let sent!: Promise<boolean>;
    await act(async () => { sent = form.submit(); });
    await act(async () => { form.setValue("email", "other@b.com"); });
    assert.equal(await sent, false);
    assert.equal(form.status, "ready");
    await act(async () => { form.captcha!.onToken("kept"); });
    assert.equal(server.posts().length, 0);

    // The token expired: the next submit starts a new check.
    const expired = form.captcha!.attempt;
    await act(async () => { form.captcha!.onFailure(); });
    assert.equal(form.status, "ready");
    await act(async () => { sent = form.submit(); });
    assert.notEqual(form.captcha!.attempt, expired);
    await act(async () => { form.captcha!.onFailure(); });
    assert.equal(await sent, false);
    assert.equal(form.error?.code, "captcha_failed");
    assert.equal(server.posts().length, 0);
  });
});

test("a changed consent is read again, unticked, without hiding the form", async () => {
  await withDom(async (render) => {
    let version = 1;
    const server = api([Response.json({ error: "consent_version_mismatch" }, { status: 409 })], (language) => consentFor(language, version));
    let form!: UseNewsletterFormResult;
    const statuses: string[] = [];
    await render(<Subscribe projectID="p" fetch={server.fetch} onForm={(value) => { form = value; statuses.push(value.status); }} />);
    await act(async () => { form.setValue("email", "a@b.com"); form.setValue("consent", true); form.captcha?.onToken("t"); });
    await act(async () => { form.captcha!.onToken("t"); });
    version = 2;
    statuses.length = 0;
    await act(async () => { await form.submit(); });
    assert.equal(form.error?.code, "consent_version_mismatch");
    assert.equal(form.consent?.text, "Consent pl 2");
    assert.equal(form.values.consent, false);
    assert.equal(form.values.email, "a@b.com");
    assert.ok(!statuses.includes("loading"));
  });
});

test("another language loads its own consent and never shows the old one", async () => {
  await withDom(async (render) => {
    const server = api([]);
    const seen: [string, string | undefined][] = [];
    let form!: UseNewsletterFormResult;
    const node = (language: "pl" | "en") => <Subscribe projectID="p" language={language} fetch={server.fetch} onForm={(value) => { form = value; seen.push([language, value.consent?.text]); }} />;
    await render(node("pl"));
    await act(async () => { form.setValue("consent", true); });
    await render(node("en"));
    assert.equal(form.consent?.text, "Consent en 1");
    assert.equal(form.values.consent, false);
    assert.ok(seen.every(([language, text]) => text === undefined || text.includes(` ${language} `)));
  });
});

test("a form the shop does not have is unavailable and says why", async () => {
  await withDom(async (render) => {
    const errors: string[] = [];
    let form!: UseNewsletterFormResult;
    const fetchImpl = (async () => Response.json({ error: "origin_not_allowed" }, { status: 403 })) as typeof fetch;
    await render(<Subscribe projectID="p" fetch={fetchImpl} onError={(error) => errors.push(error.code)} onForm={(value) => { form = value; }} />);
    assert.equal(form.status, "unavailable");
    assert.equal(form.error?.code, "origin_not_allowed");
    assert.equal(form.consent, null);
    assert.equal(await form.submit(), false);
    assert.deepEqual(errors, ["origin_not_allowed"]);
  });
});

test("unsubscribe needs only the address, and reads nothing first", async () => {
  await withDom(async (render) => {
    const server = api([]);
    let form!: UseNewsletterUnsubscribeResult;
    let done = 0;
    function Probe() {
      form = useNewsletterUnsubscribe({ projectID: "p", fetch: server.fetch, onUnsubscribed: () => done++ });
      return null;
    }
    await render(<Probe />);
    assert.equal(server.calls.length, 0);
    await act(async () => { form.setValue("email", "a@b.com"); });
    assert.equal(form.captcha!.formContext, "newsletter_p");
    await act(async () => { void form.submit(); });
    await act(async () => { form.captcha!.onToken("t"); });
    assert.equal(form.status, "success");
    assert.equal(done, 1);
    assert.deepEqual(server.posts(), [{ url: "https://bitsnap.pl/api/site/v1/p/unsubscribe", method: "POST", body: { email: "a@b.com", captchaToken: "t", website: "" } }]);
  });
});
