import { CircleCheck, Info } from "lucide-react";
import { useEffect, useId, useMemo, useState, type FormEvent } from "react";
import { cn } from "../../lib/utils";
import { getLocale } from "../../components/checkout/locale";
import { rpcProvider, useMutation } from "../../rpc-provider";
import { FailureMessage } from "../../gen/proto/public/v1/public_api_pb";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Label } from "../../ui/label";
import { Spinner } from "../../ui/spinner";
import { kindFromRpcError } from "../../ui/email-code-login/errors";
import { OtpCodeField } from "../../ui/email-code-login/OtpCodeField";
import { pendingLoginKey, readPendingLogin } from "../../ui/email-code-login/pending";
import { fillText, resolveEmailCodeTexts } from "../../ui/email-code-login/texts";
import {
  useEmailCodeLogin,
  type EmailCodeAdapter,
  type FailureKind,
  type LoginNotice,
} from "../../ui/email-code-login/useEmailCodeLogin";
import { emailChangeFailureKind } from "../login-adapter";
import { clearPanelSession, savePanelSession } from "../session-storage";
import type { PanelTexts } from "../texts";

/** What the confirm call gives back: the new session, or none when minting it failed. */
type EmailChangeResult = { accessToken: string; email: string };

/** `sessionStorage` flag that carries the success message over the reload. */
export const EMAIL_CHANGED_FLASH_KEY = "bitsnap-panel-email-changed";

/** The pending step of a change, separate from a pending login (plan 2.4). */
export const emailChangePendingKey = (host?: string) => pendingLoginKey("email-change", undefined, host);

/** Failures of a code that a new address fixes, not a new code: back to step 1. */
const BACK_TO_ADDRESS = new Set<FailureKind>(["expired", "emailInUse", "emailBlocked"]);
/** Failures about the typed address; the field is marked invalid. */
const ADDRESS_FAILURES = new Set<FailureKind>(["invalidEmail", "emailInUse", "emailUnchanged", "emailBlocked"]);

const FIELD =
  "h-11 text-base disabled:opacity-100 disabled:text-foreground/70 dark:border-foreground/30 dark:focus-visible:border-foreground/70 dark:focus-visible:ring-foreground/25 dark:aria-invalid:border-destructive-foreground dark:aria-invalid:ring-destructive-foreground/30";
const LINK =
  "inline-flex min-h-11 items-center rounded-sm px-1 text-sm underline underline-offset-4 outline-none hover:no-underline focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:no-underline disabled:opacity-50";
const MUTED = "text-sm leading-5 text-(--panel-muted)";

/** Reads (and removes) the address the last change moved this device to. */
export function takeEmailChangedFlash(): string | null {
  try {
    if (typeof window === "undefined") return null;
    const email = window.sessionStorage.getItem(EMAIL_CHANGED_FLASH_KEY);
    if (email != null) window.sessionStorage.removeItem(EMAIL_CHANGED_FLASH_KEY);
    return email;
  } catch {
    return null;
  }
}

/** Whether a change is waiting for its code (restored after a reload or an app switch). */
export function hasPendingEmailChange(host?: string): boolean {
  return readPendingLogin(emailChangePendingKey(host)) != null;
}

export type PanelEmailChangeProps = {
  accessToken: string;
  currentEmail: string;
  host?: string;
  texts: PanelTexts;
  /** The global panel's URL, for "sign in again" when this page is not the panel host. */
  panelURL?: string;
  onCancel: () => void;
};

/**
 * The buyer's own e-mail change on the global panel's "Konto" screen
 * (bitsnap plan "buyer e-mail change", Part B 2.4): new address, then the
 * 6-digit code sent to it. On success this device keeps a session for the
 * new address and the panel reloads; the old token is already revoked on the
 * server, so it is never sent again.
 */
export function PanelEmailChange({ accessToken, currentEmail, host, texts, panelURL, onCancel }: PanelEmailChangeProps) {
  const uid = useId();
  const locale = getLocale();
  const codeTexts = useMemo(
    () =>
      resolveEmailCodeTexts(locale, {
        emailLabel: texts.emailChangeNewLabel,
        verify: texts.emailChangeConfirm,
        verifying: texts.emailChangeConfirming,
        stepEmail: texts.emailChangeStepEmail,
      }),
    [locale, texts],
  );
  const { mutateAsync: requestChange } = useMutation(rpcProvider.publicApi.userPanelRequestEmailChange);
  const { mutateAsync: confirmChange } = useMutation(rpcProvider.publicApi.userPanelConfirmEmailChange);

  /** A message carried back to step 1 (the code step's notice is cleared on the way). */
  const [carried, setCarried] = useState<LoginNotice>();
  /** The address changed but no session came back: this device signs in again. */
  const [changedWithoutSession, setChangedWithoutSession] = useState<string>();

  const adapter = useMemo<EmailCodeAdapter<EmailChangeResult>>(
    () => ({
      async send(newEmail) {
        try {
          const response = await requestChange({ accessToken, newEmail, locale });
          if (response.result.case === "success") {
            return {
              ok: true,
              retryIn: response.result.value.retryIn || undefined,
              challengeId: response.result.value.challengeId || undefined,
            };
          }
          const failure = response.result.case === "failure" ? response.result.value : FailureMessage.UNKNOWN;
          return { ok: false, kind: emailChangeFailureKind(failure, "send") };
        } catch (cause) {
          return { ok: false, kind: kindFromRpcError(cause), cause };
        }
      },
      async verify({ email, code, challengeId }) {
        try {
          const response = await confirmChange({ accessToken, challengeId: challengeId ?? "", code: parseInt(code, 10) });
          if (response.result.case === "success" && response.result.value.accessToken) {
            return { ok: true, value: { accessToken: response.result.value.accessToken, email: response.result.value.email || email } };
          }
          const failure = response.result.case === "failure" ? response.result.value : FailureMessage.UNKNOWN;
          // The change stands; only this device's new session is missing.
          if (failure === FailureMessage.GENERATE_ACCESS_TOKEN_FAILED) {
            return { ok: true, value: { accessToken: "", email } };
          }
          return { ok: false, kind: emailChangeFailureKind(failure) };
        } catch (cause) {
          return { ok: false, kind: kindFromRpcError(cause), cause };
        }
      },
    }),
    [accessToken, confirmChange, locale, requestChange],
  );

  const change = useEmailCodeLogin<EmailChangeResult>({
    adapter,
    texts: codeTexts,
    storageKey: emailChangePendingKey(host),
    onVerified: ({ accessToken: token, email }) => {
      if (!token) {
        // The old session was revoked with the change: drop it, then offer a new sign-in.
        clearPanelSession(undefined, host);
        setChangedWithoutSession(email);
        return;
      }
      savePanelSession(undefined, token, email, host);
      try {
        window.sessionStorage.setItem(EMAIL_CHANGED_FLASH_KEY, email);
      } catch {
        // Blocked storage: the change still worked, the message is just not shown.
      }
      window.location.reload();
    },
  });

  const { notice, step, changeEmail } = change;
  // A code that a new address fixes (expired, address taken or blocked): back
  // to step 1 with the message, the typed address kept for editing.
  useEffect(() => {
    if (step !== "code" || notice?.kind !== "error" || notice.failure == null) return;
    if (!BACK_TO_ADDRESS.has(notice.failure)) return;
    setCarried(notice);
    changeEmail();
  }, [notice, step, changeEmail]);

  const shown = notice ?? (step === "email" ? carried : undefined);
  const isError = shown?.kind === "error";
  const noticeId = `${uid}-notice`;
  const hintId = `${uid}-hint`;
  const emailId = `${uid}-email`;
  const codeId = `${uid}-code`;

  const signInAgain = () => {
    if (panelURL && typeof window !== "undefined" && new URL(panelURL).origin !== window.location.origin) {
      window.location.href = panelURL;
      return;
    }
    clearPanelSession(undefined, host);
    window.location.reload();
  };

  if (changedWithoutSession != null) {
    return (
      <div className="grid gap-4 p-4">
        <p role="status" className="flex items-start gap-2 rounded-md bg-(--panel-ok-bg) p-3 text-sm leading-5 text-(--panel-ok)">
          <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 break-words">{fillText(texts.emailChangeDoneSignIn, { email: changedWithoutSession })}</span>
        </p>
        <Button type="button" className="h-11 w-full" onClick={() => window.location.reload()}>
          {texts.emailChangeSignIn}
        </Button>
      </div>
    );
  }

  // Both live regions stay mounted (and displayed, at zero height while empty)
  // so a screen reader has registered them before a message arrives. While
  // empty, the negative margin takes back the grid gap they would leave.
  const noticeArea = (
    <div id={noticeId} className={cn("grid text-sm leading-5", shown == null && "-mt-4")}>
      <p role="alert" className="font-medium text-(--panel-danger)">
        {isError ? shown.text : null}
      </p>
      <p role="status" className={cn("flex items-start gap-1.5", shown?.kind === "success" && "font-medium text-(--panel-ok)")}>
        {shown != null && !isError ? (
          <>
            {shown.kind === "success" && <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0" />}
            <span>{shown.text}</span>
          </>
        ) : null}
      </p>
      {isError && shown.failure === "signInAgain" && (
        <button type="button" className={cn(LINK, "-ml-1 justify-self-start font-medium")} onClick={signInAgain}>
          {texts.emailChangeSignInAgain}
        </button>
      )}
    </div>
  );

  const announcer = (
    <p className="sr-only" role="status" aria-live="polite">
      {change.announcement}
    </p>
  );

  if (step === "email") {
    const sending = change.busy === "send";
    const addressInvalid = isError && (shown.failure == null || ADDRESS_FAILURES.has(shown.failure));
    return (
      <form
        noValidate
        aria-labelledby={`${uid}-step`}
        className="grid gap-4 p-4"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          setCarried(undefined);
          void change.sendCode();
        }}
      >
        {announcer}
        <p id={`${uid}-step`} className={MUTED}>{texts.emailChangeStepEmail}</p>
        <div className="grid gap-1">
          <p className={MUTED}>{texts.emailChangeCurrent}</p>
          <p className="break-words">{currentEmail}</p>
        </div>
        <div className="grid gap-2">
          <Label htmlFor={emailId}>{texts.emailChangeNewLabel}</Label>
          <Input
            id={emailId}
            ref={change.emailRef}
            name="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            required
            className={FIELD}
            placeholder={codeTexts.emailPlaceholder}
            value={change.email}
            disabled={change.isBusy}
            aria-invalid={addressInvalid ? true : undefined}
            aria-describedby={`${hintId} ${noticeId}`}
            onChange={(event) => {
              setCarried(undefined);
              change.setEmail(event.target.value);
            }}
          />
        </div>
        <p id={hintId} className="text-sm leading-6 text-pretty">{texts.emailChangeHint}</p>
        {noticeArea}
        <Button type="submit" disabled={change.isBusy} aria-busy={sending} className="h-11 w-full">
          {sending && <Spinner aria-hidden />}
          {sending ? codeTexts.sending : codeTexts.sendCode}
        </Button>
        <button
          type="button"
          className={cn(LINK, "justify-self-center")}
          disabled={change.isBusy}
          onClick={() => {
            change.changeEmail();
            change.setEmail("");
            setCarried(undefined);
            onCancel();
          }}
        >
          {texts.emailChangeCancel}
        </button>
      </form>
    );
  }

  const [before, after] = codeTexts.codeSentTo.split("{email}");
  const dead = change.dead != null;
  const verifying = change.busy === "verify";
  const resending = change.busy === "resend";
  return (
    <form
      noValidate
      aria-labelledby={`${uid}-step`}
      className="grid gap-4 p-4"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        void change.submitCode();
      }}
    >
      {announcer}
      <p id={`${uid}-step`} className={MUTED}>{codeTexts.stepCode}</p>
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <p className="min-w-0 flex-[1_1_14rem] text-sm leading-5 break-words">
          {before}
          <strong className="font-semibold">{change.email}</strong>
          {"⁠"}
          {after}
        </p>
        <button type="button" className={cn(LINK, "-ml-1 shrink-0")} disabled={change.isBusy} onClick={change.changeEmail}>
          {codeTexts.changeEmail}
        </button>
      </div>
      <p className="flex items-start gap-2 rounded-md bg-(--panel-info-bg) p-3 text-sm leading-5 text-(--panel-fg)">
        <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-(--panel-info)" />
        <span className="text-pretty">{texts.emailChangeWhatMoves}</span>
      </p>
      <div className="grid gap-2">
        <Label htmlFor={codeId}>{codeTexts.codeLabel}</Label>
        <OtpCodeField
          id={codeId}
          name="code"
          inputRef={change.codeRef}
          value={change.code}
          onChange={change.setCode}
          onComplete={(value) => void change.submitCode(value)}
          disabled={change.isBusy || dead}
          invalid={isError}
          aria-describedby={`${noticeId} ${hintId}`}
        />
        <p id={hintId} className={MUTED}>
          {codeTexts.validity} {codeTexts.spamHint}
        </p>
      </div>
      {noticeArea}
      {dead ? (
        <Button type="button" disabled={change.isBusy} aria-busy={resending} className="h-11 w-full" onClick={() => void change.resend()}>
          {resending && <Spinner aria-hidden />}
          {codeTexts.resendNew}
        </Button>
      ) : (
        <>
          <Button type="submit" disabled={change.isBusy} aria-busy={verifying} className="h-11 w-full">
            {verifying && <Spinner aria-hidden />}
            {verifying ? codeTexts.verifying : codeTexts.verify}
          </Button>
          <button
            type="button"
            className={cn(LINK, "justify-self-center")}
            disabled={change.isBusy || change.resendBlocked || change.secondsLeft > 0}
            aria-busy={resending}
            onClick={() => void change.resend()}
          >
            {change.secondsLeft > 0 ? fillText(codeTexts.resendIn, { seconds: change.secondsLeft }) : codeTexts.resend}
          </button>
        </>
      )}
    </form>
  );
}
