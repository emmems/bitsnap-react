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
import { fillText, resolveEmailCodeTexts } from "../../ui/email-code-login/texts";
import {
  useEmailCodeLogin,
  type EmailCodeAdapter,
  type FailureKind,
  type LoginNotice,
} from "../../ui/email-code-login/useEmailCodeLogin";
import { EMAIL_CHANGED_FLASH_KEY, emailChangePendingKey } from "../email-change-pending";
import { emailChangeFailureKind } from "../login-adapter";
import { clearPanelSession, savePanelSession } from "../session-storage";
import type { PanelTexts } from "../texts";
import { SignInNotice } from "./shared/SignInNotice";

/** What the confirm call gives back: the new session, or none when minting it failed. */
type EmailChangeResult = { accessToken: string; email: string };

/** Failures of a code that a new address fixes, not a new code: back to step 1. */
const BACK_TO_ADDRESS = new Set<FailureKind>(["expired", "emailInUse", "emailBlocked"]);
/** Failures about the typed address; the field is marked invalid. */
const ADDRESS_FAILURES = new Set<FailureKind>(["invalidEmail", "emailInUse", "emailUnchanged", "emailBlocked"]);

const FIELD =
  "h-11 text-base disabled:opacity-100 disabled:text-foreground/70 dark:border-foreground/30 dark:focus-visible:border-foreground/70 dark:focus-visible:ring-foreground/25 dark:aria-invalid:border-destructive-foreground dark:aria-invalid:ring-destructive-foreground/30";
const LINK =
  "inline-flex min-h-11 items-center rounded-sm px-1 text-sm underline underline-offset-4 outline-none hover:no-underline focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:no-underline disabled:opacity-50";
const MUTED = "text-sm leading-5 text-(--panel-muted)";

export type PanelEmailChangeProps = {
  accessToken: string;
  currentEmail: string;
  host?: string;
  texts: PanelTexts;
  /** The global panel's URL, for "sign in again" when this page is not the panel host. */
  panelURL?: string;
  onCancel: () => void;
  /** Signs out and opens the login page at the e-mail code. */
  signInWithCode: () => void;
};

/**
 * The buyer's own e-mail change on the global panel's "Konto" screen
 * (bitsnap plan "buyer e-mail change", Part B 2.4): new address, then the
 * 6-digit code sent to it. On success this device keeps a session for the
 * new address and the panel reloads; the old token is already revoked on the
 * server, so it is never sent again.
 */
export function PanelEmailChange({ accessToken, currentEmail, host, texts, panelURL, onCancel, signInWithCode }: PanelEmailChangeProps) {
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
  /** The session came through a connected account: only one from the e-mail code may change the address. */
  const [codeRequired, setCodeRequired] = useState(false);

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
          if (failure === FailureMessage.EMAIL_CODE_REQUIRED) setCodeRequired(true);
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
          if (failure === FailureMessage.EMAIL_CODE_REQUIRED) setCodeRequired(true);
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
    storageKey: emailChangePendingKey(host, currentEmail),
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

  const cancel = () => {
    change.changeEmail();
    change.setEmail("");
    setCarried(undefined);
    onCancel();
  };

  if (changedWithoutSession != null) {
    return (
      <div className="grid gap-4 p-4">
        <SignInNotice tone="ok" action={texts.emailChangeSignIn} onAction={() => window.location.reload()}>
          {fillText(texts.emailChangeDoneSignIn, { email: changedWithoutSession })}
        </SignInNotice>
      </div>
    );
  }

  if (codeRequired) {
    return (
      <div className="grid gap-4 p-4">
        <SignInNotice tone="info" action={texts.emailCodeRequiredAction} onAction={signInWithCode}>
          <p className="font-medium">{texts.emailCodeRequired}</p>
          <p className="mt-1">{texts.emailCodeRequiredWhy}</p>
        </SignInNotice>
        <button type="button" className={cn(LINK, "justify-self-center")} onClick={cancel}>
          {texts.emailChangeCancel}
        </button>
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
          onClick={cancel}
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
