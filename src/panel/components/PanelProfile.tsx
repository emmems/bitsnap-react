import { useEffect, useRef, useState } from "react";
import { CircleCheck, LogOut } from "lucide-react";
import { challengeOrigin } from "../../captcha/TurnstileChallenge";
import { loadPanelOrigin } from "../../captcha/panel-origin";
import { getLocale, setLocale } from "../../components/checkout/locale";
import { fillText } from "../../ui/email-code-login/texts";
import { NotificationSettings } from "../notifications/NotificationSettings";
import { usePanelConfig } from "../PanelProvider";
import { getPanelSession } from "../session-storage";
import { getPanelTexts } from "../texts";
import { hasPendingEmailChange, takeEmailChangedFlash } from "../email-change-pending";
import { PanelEmailChange } from "./PanelEmailChange";

interface PanelProfileComponentProps {
  email: string | null;
  logout: () => void;
  onLocaleChange?: () => void;
  /** This panel's session; read from storage when not given. */
  accessToken?: string;
}

const HEADING = "mt-6 mb-2 text-sm font-medium text-neutral-600 dark:text-neutral-400";
const CARD = "divide-y divide-neutral-200 rounded-lg border border-neutral-200 bg-white dark:divide-neutral-800 dark:border-neutral-800 dark:bg-neutral-900";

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

export default function PanelProfileComponent({ email, logout, onLocaleChange, accessToken }: PanelProfileComponentProps) {
  const { projectID, host } = usePanelConfig();
  const [locale, updateLocale] = useState(getLocale);
  const texts = getPanelTexts(locale);
  // Only the all-shops panel may change the address: a shop's token is refused by the server.
  const isGlobal = !projectID;
  const token = accessToken ?? getPanelSession(projectID, host);
  const canChange = isGlobal && !!token && !!email;
  const [changing, setChanging] = useState(() => canChange && !!email && hasPendingEmailChange(host, email));
  const [changedTo] = useState(() => (isGlobal ? takeEmailChangedFlash() : null));
  const panelURL = useGlobalPanelURL(host);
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
    {changing && canChange && token && email ? (
      <>
        <h4 className={HEADING}>{texts.emailChangeHeading}</h4>
        <div className={CARD}>
          <PanelEmailChange
            accessToken={token}
            currentEmail={email}
            host={host}
            texts={texts}
            panelURL={panelURL}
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
                className="min-h-11 shrink-0 rounded-md border border-neutral-300 bg-white px-3 text-sm font-medium hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current dark:border-neutral-700 dark:bg-neutral-900 dark:hover:bg-neutral-800"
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
    <NotificationSettings heading={<h4 className={HEADING}>{texts.notificationsHeading}</h4>} />
    <button type="button" onClick={logout} className="mt-6 flex min-h-11 w-full items-center gap-3 rounded-lg border border-neutral-200 bg-white px-4 py-3 text-red-700 hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-current dark:border-neutral-800 dark:bg-neutral-900 dark:text-red-400 dark:hover:bg-neutral-800"><LogOut className="h-5 w-5" aria-hidden="true" />{texts.logout}</button>
  </section>;
}
