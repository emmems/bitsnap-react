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
    confirmSignIn: "Zalogujesz się kodem z maila albo innym połączonym kontem. Konto {provider} możesz później połączyć ponownie.",
    confirmSessions: "Wylogujemy wszystkie urządzenia zalogowane przez połączone konto, także to, jeśli jest tak zalogowane.",
    confirmPhones: "Telefony przestaną dostawać powiadomienia z aplikacji Bitsnap. Wrócą, gdy zamkniesz aplikację i otworzysz ją ponownie.",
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
    confirmSignIn: "You will sign in with a code from your e-mail or with another connected account. You can connect {provider} again later.",
    confirmSessions: "We will sign out every device signed in through a connected account, including this one if it is signed in that way.",
    confirmPhones: "Phones stop getting notifications from the Bitsnap app. They come back when you close the app and open it again.",
    confirm: "Disconnect account",
    confirming: "Disconnecting…",
    cancel: "Cancel",
    done: "Your {provider} account is disconnected.",
    failed: "We could not disconnect the account. Try again.",
    offline: "No connection. Check your internet and try again.",
    doneSessionEnded: "Your {provider} account is disconnected. This device was signed in through a connected account, so sign in again with a code from your e-mail.",
    sessionEnded: "This session has already ended. Sign in with a code from your e-mail to check your connected accounts.",
    signIn: "Sign in",
  },
};

export const getConnectedAccountsTexts = (locale: string): ConnectedAccountsTexts => pickLocaleTable(TEXTS, locale);
