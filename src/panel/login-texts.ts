import { resolveTexts, type LocaleTables } from "../lib/texts";
import { getLocale } from "../components/checkout/locale";
import {
  resolveEmailCodeTexts,
  type EmailCodeTexts,
} from "../ui/email-code-login/texts";

type PanelLoginTitles = {
  title: string;
  description: string;
  codeTitle: string;
  codeDescription: string;
};

/** Strings since 1.60.0: the sign-in through a provider, and a buyer who is signed in already. */
type PanelLoginNewTexts = {
  /** Names of the links to the providers, which show only a logo. Google and Apple allow a translation, but not another meaning. */
  socialGoogle: string;
  socialApple: string;
  socialFacebook: string;
  /** At the foot of the page: where the links lead and what the provider learns. */
  socialNotice: string;
  /** Link to the privacy policy after {@link socialNotice}. */
  socialPrivacy: string;
  /** Between the links and the e-mail form below them. */
  socialDivider: string;
  /** While the sign-in is being finished, back on this page. */
  socialSigningIn: string;
  /** The buyer chose the code, or the provider's account cannot be used. */
  socialUseCode: string;
  socialCancelled: string;
  socialFailed: string;

  /** The buyer is signed in, and this page does not know where the panel is. */
  signedInTitle: string;
  /** Placeholder `{email}`. */
  signedInAs: string;
  /** Link to the front page of the site. */
  signedInHome: string;
  signOut: string;
};

/**
 * Strings of `PanelLogin`: the shared login texts plus its own. The later ones
 * are optional, so an object of this type written before them still fits.
 */
export type PanelLoginTexts = EmailCodeTexts &
  PanelLoginTitles &
  Partial<PanelLoginNewTexts> & {
    /** @deprecated Not shown since 1.61.0: the links always stand above the form. */
    socialDividerBelow?: string;
  };

/** The same with every string there, as the login page uses them. */
export type PanelLoginAllTexts = EmailCodeTexts & PanelLoginTitles & PanelLoginNewTexts;

const OWN_TEXTS: LocaleTables<keyof (PanelLoginTitles & PanelLoginNewTexts)> = {
  pl: {
    title: "Zaloguj się",
    description: "Wyślemy do Ciebie kod na maila, dzięki któremu się zalogujesz.",
    codeTitle: "Wpisz kod z maila",
    codeDescription: "Kod ma 6 cyfr.",
    socialGoogle: "Kontynuuj z Google",
    socialApple: "Kontynuuj z Apple",
    socialFacebook: "Kontynuuj z Facebookiem",
    socialNotice: "Przejdziesz na stronę wybranego dostawcy. Dostawca dowie się, że logujesz się do Bitsnap.",
    socialPrivacy: "Polityka prywatności",
    socialDivider: "albo kodem z maila",
    socialSigningIn: "Logujemy Cię…",
    socialUseCode: "Zaloguj się kodem z maila. Wpisz adres, na który kupujesz, a wyślemy kod.",
    socialCancelled: "Logowanie zostało przerwane. Spróbuj jeszcze raz albo użyj kodu z maila.",
    socialFailed: "Nie udało się zalogować w ten sposób. Użyj kodu z maila.",
    signedInTitle: "Zalogowano",
    signedInAs: "Korzystasz z konta {email}.",
    signedInHome: "Przejdź na stronę główną",
    signOut: "Wyloguj się",
  },
  en: {
    title: "Sign in",
    description: "We will email you a code that signs you in.",
    codeTitle: "Enter the code from the email",
    codeDescription: "The code has 6 digits.",
    socialGoogle: "Continue with Google",
    socialApple: "Continue with Apple",
    socialFacebook: "Continue with Facebook",
    socialNotice: "You will go to the provider you choose. The provider will learn that you are signing in to Bitsnap.",
    socialPrivacy: "Privacy policy",
    socialDivider: "or with a code from your e-mail",
    socialSigningIn: "Signing you in…",
    socialUseCode: "Sign in with a code from your e-mail. Enter the address you buy with and we will send it.",
    socialCancelled: "The sign-in was cancelled. Try again or use a code from your e-mail.",
    socialFailed: "We could not sign you in this way. Use a code from your e-mail.",
    signedInTitle: "Signed in",
    signedInAs: "You are using the account {email}.",
    signedInHome: "Go to the home page",
    signOut: "Sign out",
  },
};

/** Panel login texts: Polish unless the locale starts with `en`, then overrides. */
export function resolvePanelLoginTexts(
  locale: string = getLocale(),
  overrides?: Partial<PanelLoginTexts>,
): PanelLoginAllTexts {
  return {
    // The link says it all; a question before it repeats it.
    ...resolveEmailCodeTexts(locale, { haveCodePrompt: "" }, overrides),
    ...resolveTexts(OWN_TEXTS, locale, overrides),
  };
}
