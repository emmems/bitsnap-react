import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { CircleCheck, LogOut } from "lucide-react";
import { challengeOrigin } from "../../captcha/TurnstileChallenge";
import { loadPanelOrigin } from "../../captcha/panel-origin";
import { getLocale, setLocale } from "../../components/checkout/locale";
import { fillText } from "../../ui/email-code-login/texts";
import { NotificationSettings } from "../notifications/NotificationSettings";
import { usePanelConfig } from "../PanelProvider";
import { clearPanelSession, getPanelSession } from "../session-storage";
import { getPanelTexts } from "../texts";
import { hasPendingEmailChange, takeEmailChangedFlash } from "../email-change-pending";
import { rpcProvider, useQuery } from "../../rpc-provider";
import { PanelEmailChange } from "./PanelEmailChange";
import { CARD, HEADING, ROW_BUTTON } from "./profile-styles";

interface PanelProfileComponentProps {
  email: string | null;
  logout: () => void;
  /** Signs out and opens the login page at the e-mail code. */
  signInWithCode: () => void;
  onLocaleChange?: () => void;
  /** This panel's session; read from storage when not given. */
  accessToken?: string;
}

// The section and the logos are loaded only for a buyer with a connected account.
const ConnectedAccounts = lazy<typeof import("../connected-accounts/ConnectedAccounts").default>(() =>
  import("../connected-accounts/ConnectedAccounts").catch(() => ({ default: () => null as never })),
);

/**
 * The global panel's address (`<panel origin>/panel`): the panel origin the
 * server reports, or the API host while it reports none. Shop panels link to
 * it for the e-mail change; the global panel uses it for "sign in again".
 */
function useGlobalPanelURL(host?: string): string {
  const api = challengeOrigin(host);
  const [origin, setOrigin] = useState(api);
  useEffect(() => {
    let live = true;
    void loadPanelOrigin(api).then((panelOrigin) => {
      if (live) setOrigin(panelOrigin || api);
    });
    return () => {
      live = false;
    };
  }, [api]);
  return `${origin}/panel`;
}

export default function PanelProfileComponent({ email, logout, signInWithCode, onLocaleChange, accessToken }: PanelProfileComponentProps) {
  const { projectID, host } = usePanelConfig();
  const [locale, updateLocale] = useState(getLocale);
  const texts = getPanelTexts(locale);
  // Only the all-shops panel may change the address: a shop's token is refused by the server.
  const isGlobal = !projectID;
  // Kept for the life of the screen: when a disconnection ends the session, the message stays.
  const [token] = useState(() => accessToken ?? getPanelSession(projectID, host));
  const canChange = isGlobal && !!token && !!email;
  const [changing, setChanging] = useState(() => canChange && !!email && hasPendingEmailChange(host, email));
  const [changedTo] = useState(() => (isGlobal ? takeEmailChangedFlash() : null));
  const panelURL = useGlobalPanelURL(host);
  // Asked once per visit of the screen: `ConnectedAccounts` keeps the list from then on.
  // An older server, a refusal and an error all mean no section.
  const { data: connected } = useQuery(
    rpcProvider.publicApi.userPanelListLoginIdentities,
    { accessToken: token ?? "" },
    { enabled: isGlobal && !!token, retry: false, refetchOnWindowFocus: false, staleTime: Infinity, gcTime: 0 },
  );
  const accounts = connected?.result.case === "success" ? connected.result.value.identities : [];
  const [sessionEnded, setSessionEnded] = useState(false);
  const changeButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);

  useEffect(() => {
    if (!changing && returnFocus.current) {
      returnFocus.current = false;
      changeButton.current?.focus();
    }
  }, [changing]);

  const [noteBefore, noteAfter] = texts.emailChangeShopNote.split("{link}");

  return <section className="w-full max-w-xl">
    <h3 className="text-2xl">{texts.accountNavLabel}</h3>
    {changedTo != null && (
      <p role="status" className="mt-4 flex items-start gap-2 rounded-lg bg-(--panel-ok-bg) p-3 text-sm leading-5 text-(--panel-ok)">
        <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span className="min-w-0 break-words">{fillText(texts.emailChangeDone, { email: changedTo })}</span>
      </p>
    )}
    {/* After the session ended nothing else here would work. */}
    {sessionEnded ? null : changing && canChange && token && email ? (
      <>
        <h4 className={HEADING}>{texts.emailChangeHeading}</h4>
        <div className={CARD}>
          <PanelEmailChange
            accessToken={token}
            currentEmail={email}
            host={host}
            texts={texts}
            panelURL={panelURL}
            signInWithCode={signInWithCode}
            onCancel={() => {
              returnFocus.current = true;
              setChanging(false);
            }}
          />
        </div>
      </>
    ) : (
      <>
        <h4 className={HEADING}>{texts.profileHeading}</h4>
        <div className={CARD}>
          <div className="flex items-center justify-between gap-3 p-4">
            <div className="min-w-0">
              <p className="text-sm text-neutral-600 dark:text-neutral-400">{texts.emailLabel}</p>
              <p className="mt-1 break-words">{email || texts.noData}</p>
              {!isGlobal && email && (
                <p className="mt-2 text-sm leading-5 text-neutral-600 dark:text-neutral-400">
                  {noteBefore}
                  <a href={panelURL} className="text-neutral-900 underline underline-offset-4 hover:no-underline focus-visible:outline-2 focus-visible:outline-current dark:text-neutral-100">
                    {new URL(panelURL).host}
                  </a>
                  {noteAfter}
                </p>
              )}
            </div>
            {canChange && (
              <button
                ref={changeButton}
                type="button"
                aria-label={texts.emailChangeActionLabel}
                onClick={() => setChanging(true)}
                className={ROW_BUTTON}
              >
                {texts.emailChangeAction}
              </button>
            )}
          </div>
          <label className="flex min-h-11 flex-wrap items-center justify-between gap-3 p-4">
            <span>{texts.languageLabel}</span>
            <select value={locale.toLowerCase().startsWith("en") ? "en-US" : "pl-PL"} onChange={(event) => { setLocale(event.target.value); updateLocale(event.target.value); onLocaleChange?.(); }} className="min-h-11 rounded-md border border-neutral-300 bg-white px-3 focus-visible:outline-2 focus-visible:outline-current dark:border-neutral-700 dark:bg-neutral-900">
              <option value="pl-PL">{texts.polishLanguage}</option><option value="en-US">{texts.englishLanguage}</option>
            </select>
          </label>
        </div>
      </>
    )}
    {accounts.length > 0 && token && (
      <Suspense>
        <ConnectedAccounts
          accessToken={token}
          connected={accounts}
          locale={locale}
          onSessionEnded={() => {
            clearPanelSession(projectID, host);
            setSessionEnded(true);
          }}
          signInWithCode={signInWithCode}
        />
      </Suspense>
    )}
    {!sessionEnded && <NotificationSettings heading={<h4 className={HEADING}>{texts.notificationsHeading}</h4>} />}
    {!sessionEnded && <button type="button" onClick={logout} className="mt-6 flex min-h-11 w-full items-center gap-3 rounded-lg border border-neutral-200 bg-white px-4 py-3 text-red-700 hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-current dark:border-neutral-800 dark:bg-neutral-900 dark:text-red-400 dark:hover:bg-neutral-800"><LogOut className="h-5 w-5" aria-hidden="true" />{texts.logout}</button>}
  </section>;
}
