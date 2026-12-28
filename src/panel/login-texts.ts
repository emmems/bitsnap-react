import { resolveTexts, type LocaleTables } from "../lib/texts";
import { getLocale } from "../components/checkout/locale";
import {
  resolveEmailCodeTexts,
  type EmailCodeTexts,
} from "../ui/email-code-login/texts";

/** Strings only `PanelLogin` has: the titles and the sign-in through a provider. */
type PanelLoginOwnTexts = {
  title: string;
  description: string;
  codeTitle: string;
  codeDescription: string;

  /** Links to the providers. Google and Apple allow a translation, but not another meaning. */
  socialGoogle: string;
  socialApple: string;
  socialFacebook: string;
  /** Under the links: where they lead and what the provider learns. */
  socialNotice: string;
  /** Link to the privacy policy after {@link socialNotice}. */
  socialPrivacy: string;
  /** Between the links and the e-mail form. */
  socialDivider: string;
  /** While the sign-in is being finished, back on this page. */
  socialSigningIn: string;
  /** The buyer chose the code, or the provider's account cannot be used. */
  socialUseCode: string;
  socialCancelled: string;
  socialFailed: string;
};

/** Strings of `PanelLogin`: the shared login texts plus its own. */
export type PanelLoginTexts = EmailCodeTexts & PanelLoginOwnTexts;

const OWN_TEXTS: LocaleTables<keyof PanelLoginOwnTexts> = {
  pl: {
    title: "Zaloguj się",
    description: "Wyślemy do Ciebie kod na maila, dzięki któremu się zalogujesz.",
    codeTitle: "Wpisz kod z maila",
    codeDescription: "Kod ma 6 cyfr.",
    socialGoogle: "Kontynuuj z Google",
    socialApple: "Kontynuuj z Apple",
    socialFacebook: "Kontynuuj z Facebookiem",
    socialNotice: "Przejdziesz na stronę wybranego dostawcy. Dowie się on, że logujesz się do Bitsnap.",
    socialPrivacy: "Polityka prywatności",
    socialDivider: "albo kodem z maila",
    socialSigningIn: "Logujemy Cię…",
    socialUseCode: "Zaloguj się kodem z maila. Wpisz adres, na który kupujesz, a wyślemy kod.",
    socialCancelled: "Logowanie zostało przerwane. Spróbuj jeszcze raz albo użyj kodu z maila.",
    socialFailed: "Nie udało się zalogować w ten sposób. Użyj kodu z maila.",
  },
  en: {
    title: "Sign in",
    description: "We will email you a code that signs you in.",
    codeTitle: "Enter the code from the email",
    codeDescription: "The code has 6 digits.",
    socialGoogle: "Continue with Google",
    socialApple: "Continue with Apple",
    socialFacebook: "Continue with Facebook",
    socialNotice: "You will go to the provider you choose. It will learn that you are signing in to Bitsnap.",
    socialPrivacy: "Privacy policy",
    socialDivider: "or with a code from e-mail",
    socialSigningIn: "Signing you in…",
    socialUseCode: "Sign in with a code from your email. Enter the address you buy with and we will send it.",
    socialCancelled: "The sign-in was cancelled. Try again or use a code from your email.",
    socialFailed: "We could not sign you in this way. Use a code from your email.",
  },
};

/** Panel login texts: Polish unless the locale starts with `en`, then overrides. */
export function resolvePanelLoginTexts(
  locale: string = getLocale(),
  overrides?: Partial<PanelLoginTexts>,
): PanelLoginTexts {
  return {
    ...resolveEmailCodeTexts(locale, overrides),
    ...resolveTexts(OWN_TEXTS, locale, overrides),
  };
}
