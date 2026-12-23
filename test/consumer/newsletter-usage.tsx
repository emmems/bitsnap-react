import { FormCaptcha, useNewsletterForm, useNewsletterUnsubscribe, type NewsletterFailure, type NewsletterLanguage } from "bitsnap-react/newsletter";
import { FormCaptcha as ContactCaptcha, useContactForm } from "bitsnap-react/contact";

export function Newsletter({ language }: { language: NewsletterLanguage }) {
  const form = useNewsletterForm({ projectID: "project", language, list: "waitlist", onError: (error: NewsletterFailure) => console.log(error.code, error.fields?.email) });
  if (form.status === "unavailable" || !form.consent) return null;
  return (
    <form onSubmit={(event) => { event.preventDefault(); void form.submit(); }}>
      <input value={form.values.email} onChange={(event) => form.setValue("email", event.target.value)} />
      <input type="checkbox" checked={form.values.consent} onChange={(event) => form.setValue("consent", event.target.checked)} />
      {form.consent.text} <a href={form.consent.privacyUrl}>Privacy</a>
      {form.captcha && <FormCaptcha {...form.captcha} theme="light" className="check" />}
    </form>
  );
}

export function Unsubscribe() {
  const form = useNewsletterUnsubscribe({ projectID: "project", language: "en" });
  return <button onClick={() => { form.setValue("email", "a@example.com"); void form.submit(); }}>{form.status}</button>;
}

export function OwnContact() {
  const form = useContactForm({ projectID: "project", locale: "en" });
  return form.captcha ? <ContactCaptcha {...form.captcha} /> : null;
}
