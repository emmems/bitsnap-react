import { callUnaryMethod, useTransport } from "@connectrpc/connect-query";
import { CircleCheck, UserRound } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { FailureMessage, type UserPanelLoginIdentity } from "../../gen/proto/public/v1/public_api_pb";
import { cn } from "../../lib/utils";
import { rpcProvider } from "../../rpc-provider";
import { Button } from "../../ui/button";
import { kindFromRpcError } from "../../ui/email-code-login/errors";
import { fillText } from "../../ui/email-code-login/texts";
import { Spinner } from "../../ui/spinner";
import { formatShortDate, timestampToDate } from "../components/orders/format";
import { CARD, HEADING, ROW_BUTTON } from "../components/profile-styles";
import { SignInNotice } from "../components/shared/SignInNotice";
import { ProviderLogo } from "../social-login/ProviderLogo";
import type { SocialProvider } from "../social-login/useSocialStart";
import { getConnectedAccountsTexts } from "./texts";

const NAMES: Record<SocialProvider, string> = { google: "Google", apple: "Apple", facebook: "Facebook" };
const isKnown = (provider: string): provider is SocialProvider => Object.hasOwn(NAMES, provider);
/** A provider this version does not know is listed under its id, so it can still be disconnected. */
const nameOf = (provider: string) => (isKnown(provider) ? NAMES[provider] : provider);

/** A long address on a phone breaks after the "@" first. */
function BreakableEmail({ email }: { email: string }) {
  const domain = email.lastIndexOf("@") + 1;
  return (
    <>
      {email.slice(0, domain)}
      <wbr />
      {email.slice(domain)}
    </>
  );
}

export type ConnectedAccountsProps = {
  accessToken: string;
  /** The buyer's accounts when the screen opened; at least one. */
  connected: UserPanelLoginIdentity[];
  locale: string;
  /** The session is over: this section now shows why, and the rest of the screen has to go. */
  onSessionEnded: () => void;
  /** Signs out and opens the login page at the e-mail code. */
  signInWithCode: () => void;
};

/**
 * The Google, Apple and Facebook accounts connected to the buyer's account, on
 * the all-shops panel's "Konto" screen. A disconnection ends every session that
 * came through a connected account, and the server does not say whether this is
 * one: the list, read again, does.
 */
export default function ConnectedAccounts({
  accessToken,
  connected,
  locale,
  onSessionEnded,
  signInWithCode,
}: ConnectedAccountsProps) {
  const texts = getConnectedAccountsTexts(locale);
  const transport = useTransport();
  const uid = useId();
  const [accounts, setAccounts] = useState(connected);
  /** Id of the account whose disconnection is being confirmed. */
  const [asked, setAsked] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"failed" | "offline">();
  /** Name of the provider disconnected last. */
  const [done, setDone] = useState<string>();
  /** The session is over, after this disconnection (its provider) or before one. */
  const [ended, setEnded] = useState<{ after?: string }>();

  const question = useRef<HTMLDivElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const doneMessage = useRef<HTMLParagraphElement>(null);
  const rowButtons = useRef(new Map<string, HTMLButtonElement | null>());
  const cancelled = useRef<string>(undefined);

  // What had the focus is gone or was disabled: move it to what took its place.
  useEffect(() => {
    if (asked != null) question.current?.focus();
    else if (cancelled.current != null) rowButtons.current.get(cancelled.current)?.focus();
    cancelled.current = undefined;
  }, [asked]);
  useEffect(() => {
    if (error != null) confirmButton.current?.focus();
  }, [error]);
  useEffect(() => {
    if (done != null) doneMessage.current?.focus();
  }, [done, accounts]);

  const ask = (id: string) => {
    setError(undefined);
    setDone(undefined);
    setAsked(id);
  };
  const cancel = () => {
    if (busy) return;
    cancelled.current = asked;
    setAsked(undefined);
  };

  async function disconnect({ id, provider }: UserPanelLoginIdentity) {
    const end = (after?: string) => {
      setEnded({ after });
      onSessionEnded();
    };
    setBusy(true);
    setError(undefined);
    try {
      const { result } = await callUnaryMethod(transport, rpcProvider.publicApi.userPanelRemoveLoginIdentity, {
        accessToken,
        id,
      });
      if (result.case !== "success") {
        if (result.value === FailureMessage.UNAUTHORIZED) return end();
        // Disconnected before, in another tab or by a try whose answer was lost.
        if (result.value !== FailureMessage.LOGIN_IDENTITY_NOT_FOUND) return setError("failed");
      }
      const left = await callUnaryMethod(transport, rpcProvider.publicApi.userPanelListLoginIdentities, {
        accessToken,
      }).then((list) => list.result, () => undefined);
      if (left?.case === "failure" && left.value === FailureMessage.UNAUTHORIZED) return end(nameOf(provider));
      setAccounts((shown) =>
        left?.case === "success" ? left.value.identities : shown.filter((account) => account.id !== id),
      );
      setAsked(undefined);
      setDone(nameOf(provider));
    } catch (cause) {
      setError(kindFromRpcError(cause) === "network" ? "offline" : "failed");
    } finally {
      setBusy(false);
    }
  }

  if (ended) {
    return (
      <div className="mt-6 grid gap-4">
        <SignInNotice tone={ended.after ? "ok" : "info"} action={texts.signIn} onAction={signInWithCode}>
          {ended.after ? fillText(texts.doneSessionEnded, { provider: ended.after }) : texts.sessionEnded}
        </SignInNotice>
      </div>
    );
  }

  const headingId = `${uid}-heading`;
  return (
    <section aria-labelledby={headingId}>
      <h4 id={headingId} className={HEADING}>
        {texts.heading}
      </h4>
      {done != null && (
        <p
          ref={doneMessage}
          tabIndex={-1}
          className="mb-2 flex items-start gap-2 rounded-lg bg-(--panel-ok-bg) p-3 text-sm leading-5 text-(--panel-ok) outline-none"
        >
          <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0">{fillText(texts.done, { provider: done })}</span>
        </p>
      )}
      {accounts.length > 0 && (
        // Safari drops the list semantics of a list without markers; the role brings them back.
        <ul role="list" className={CARD}>
          {accounts.map((account) => {
            const provider = nameOf(account.provider);
            const connectedAt = timestampToDate(account.createdAt);
            const asking = asked === account.id;
            const questionId = `${uid}-question`;
            return (
              <li key={account.id} className="p-4">
                <div className="flex items-start gap-3 sm:items-center">
                  {/* White in both themes: the logos are made for it. */}
                  <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md border border-neutral-300 bg-white text-neutral-900">
                    {isKnown(account.provider) ? (
                      <ProviderLogo provider={account.provider} />
                    ) : (
                      <UserRound aria-hidden className="size-5" />
                    )}
                  </span>
                  {/* On a phone the button goes under the text, which needs the width. */}
                  <div className="flex min-w-0 flex-1 flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p>{provider}</p>
                      {account.providerEmail && (
                        <p className="text-sm leading-5 [overflow-wrap:anywhere]">
                          <BreakableEmail email={account.providerEmail} />
                        </p>
                      )}
                      {connectedAt && (
                        <p className="text-sm leading-5 text-neutral-600 dark:text-neutral-400">
                          {fillText(texts.connectedOn, { date: formatShortDate(connectedAt, locale) })}
                        </p>
                      )}
                    </div>
                    {!asking && (
                      <button
                        ref={(button) => void rowButtons.current.set(account.id, button)}
                        type="button"
                        aria-label={fillText(texts.disconnectLabel, {
                          account: [provider, account.providerEmail].filter(Boolean).join(", "),
                        })}
                        disabled={busy}
                        className={cn(ROW_BUTTON, "disabled:opacity-50")}
                        onClick={() => ask(account.id)}
                      >
                        {texts.disconnect}
                      </button>
                    )}
                  </div>
                </div>
                {asking && (
                  // The scroll margin keeps the buttons above the navigation of a phone.
                  <div
                    ref={question}
                    role="group"
                    tabIndex={-1}
                    aria-labelledby={questionId}
                    aria-describedby={`${questionId}-effects`}
                    className="mt-4 grid gap-3 outline-none"
                    style={{ scrollMarginBottom: "6rem" }}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") cancel();
                    }}
                  >
                    <p id={questionId} className="font-medium">
                      {fillText(texts.confirmHeading, { provider })}
                    </p>
                    <ul id={`${questionId}-effects`} className="grid list-disc gap-1 pl-5 text-sm leading-5">
                      <li>{fillText(texts.confirmSignIn, { provider })}</li>
                      <li>{texts.confirmSessions}</li>
                      <li>{texts.confirmPhones}</li>
                    </ul>
                    {/* Mounted while empty, so screen readers announce the text; the margin takes back its gap. */}
                    <p role="alert" className={cn("text-sm font-medium text-(--panel-danger)", !error && "-mt-3")}>
                      {error && texts[error]}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        ref={confirmButton}
                        type="button"
                        variant="destructive"
                        className="h-11"
                        disabled={busy}
                        aria-busy={busy}
                        onClick={() => void disconnect(account)}
                      >
                        {busy && <Spinner aria-hidden />}
                        {busy ? texts.confirming : texts.confirm}
                      </Button>
                      <button type="button" disabled={busy} className={cn(ROW_BUTTON, "disabled:opacity-50")} onClick={cancel}>
                        {texts.cancel}
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
