import { pickLocaleTable, type LocaleTables } from "../../lib/texts";

/** Strings of the "Połączone konta" section; `{provider}` is Google, Apple or Facebook. */
type ConnectedAccountsTexts = {
  heading: string;
  /** Placeholder `{date}`. */
  connectedOn: string;
  disconnect: string;
  /** Name of the button for screen readers; placeholder `{account}` (provider and address). */
  disconnectLabel: string;
  confirmHeading: string;
  /** What a disconnection does, as `UserPanelRemoveLoginIdentity` does it. */
  confirmSignIn: string;
  confirmSessions: string;
  confirmPhones: string;
  confirm: string;
  confirming: string;
  cancel: string;
  done: string;
  failed: string;
  offline: string;
  /** The removal ended this session too. */
  doneSessionEnded: string;
  /** The session had ended before; a lost answer of an earlier try may have disconnected the account. */
  sessionEnded: string;
  signIn: string;
};

const TEXTS: LocaleTables<keyof ConnectedAccountsTexts> = {
  pl: {
    heading: "Połączone konta",
    connectedOn: "Połączono {date}",
    disconnect: "Odłącz",
    disconnectLabel: "Odłącz {account}",
    confirmHeading: "Odłączyć konto {provider}?",
    confirmSignIn: "Zalogujesz się kodem z maila. Konto {provider} możesz później połączyć ponownie.",
    confirmSessions: "Wylogujemy wszystkie urządzenia zalogowane przez połączone konto, to też, jeśli jest jednym z nich.",
    confirmPhones: "Telefony przestaną dostawać powiadomienia z aplikacji Bitsnap, dopóki nie otworzysz jej na nich ponownie.",
    confirm: "Odłącz konto",
    confirming: "Odłączamy…",
    cancel: "Anuluj",
    done: "Konto {provider} jest odłączone.",
    failed: "Nie udało się odłączyć konta. Spróbuj ponownie.",
    offline: "Brak połączenia. Sprawdź internet i spróbuj ponownie.",
    doneSessionEnded: "Konto {provider} jest odłączone. To urządzenie było zalogowane przez połączone konto, dlatego zaloguj się ponownie kodem z maila.",
    sessionEnded: "Ta sesja już się zakończyła. Zaloguj się kodem z maila, żeby sprawdzić połączone konta.",
    signIn: "Zaloguj się",
  },
  en: {
    heading: "Connected accounts",
    connectedOn: "Connected on {date}",
    disconnect: "Disconnect",
    disconnectLabel: "Disconnect {account}",
    confirmHeading: "Disconnect your {provider} account?",
    confirmSignIn: "You will sign in with a code from your email. You can connect {provider} again later.",
    confirmSessions: "We will sign out every device signed in through a connected account, this one too if it is one of them.",
    confirmPhones: "Phones stop getting notifications from the Bitsnap app until you open it on them again.",
    confirm: "Disconnect account",
    confirming: "Disconnecting…",
    cancel: "Cancel",
    done: "Your {provider} account is disconnected.",
    failed: "We could not disconnect the account. Try again.",
    offline: "No connection. Check your internet and try again.",
    doneSessionEnded: "Your {provider} account is disconnected. This device was signed in through a connected account, so sign in again with a code from your email.",
    sessionEnded: "This session has already ended. Sign in with a code from your email to check your connected accounts.",
    signIn: "Sign in",
  },
};

export const getConnectedAccountsTexts = (locale: string): ConnectedAccountsTexts => pickLocaleTable(TEXTS, locale);
