import { callUnaryMethod, useTransport } from "@connectrpc/connect-query";
import { useAutoAnimate } from "@formkit/auto-animate/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { challengeOrigin, TurnstileChallenge } from "../../captcha/TurnstileChallenge";
import { loadPanelOrigin } from "../../captcha/panel-origin";
import {
  InstrumentProvider,
  useInstrument,
  useInstrumentContext,
  type AnalyticsOption,
} from "../../analytics/instrument";
import { getLocale } from "../../components/checkout/locale";
import { rpcProvider, useMutation } from "../../rpc-provider";
import { Button } from "../../ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../../ui/card";
import { kindFromRpcError } from "../../ui/email-code-login/errors";
import {
  LoginBrandLogo,
  type LoginLogoOptions,
} from "../../ui/email-code-login/LoginBrandLogo";
import { EmailCodeLoginForm } from "../../ui/email-code-login/EmailCodeLoginForm";
import { Spinner } from "../../ui/spinner";
import { pendingLoginKey } from "../../ui/email-code-login/pending";
import { fillText } from "../../ui/email-code-login/texts";
import {
  useEmailCodeLogin,
  type EmailCodeAdapter,
} from "../../ui/email-code-login/useEmailCodeLogin";
import {
  getAllowedReturnOrigins,
  setAllowedReturnOrigins,
} from "../config";
import { useEndSession } from "../end-session";
import { panelFailureKind } from "../login-adapter";
import { pageAfterLogin } from "../login-page";
import { resolvePanelLoginTexts, type PanelLoginAllTexts } from "../login-texts";
import { usePanelConfig } from "../PanelProvider";
import { usePanelRoot } from "../theme";
import type { PanelLoginProps } from "../types";
import {
  buildAccessTokenRedirect,
  getReturnURLFromSearch,
  persistReturnURL,
  readPersistedReturnURL,
} from "../return-url";
import { getPanelEmail, getPanelSession, savePanelSession } from "../session-storage";
import { useLinksPlace } from "../social-login/place";
import { useSocialStart } from "../social-login/useSocialStart";
import { forgetVerifier } from "../social-login/verifier";
import {
  redeemOnce,
  takeWayBack,
  wayBackHandled,
  type SocialLoginError,
} from "../social-login/way-back";

if (typeof window !== "undefined") {
  const currentOrigin = window.location.origin;
  const knownSiblings = [
    currentOrigin,
    "https://bitsnap.pl",
    "https://kursy.bitsnap.pl",
  ];
  if (getAllowedReturnOrigins().length === 0) {
    setAllowedReturnOrigins(Array.from(new Set(knownSiblings)));
  }
}


/** Props of {@link PanelLogin}; `PanelLoginProps` of the package is a superset. */
export type PanelLoginComponentProps = Pick<
  PanelLoginProps,
  | "analytics"
  | "texts"
  | "locale"
  | "showLogo"
  | "logoUrl"
  | "logoDarkUrl"
  | "socialLogin"
  | "colorScheme"
>;

type PanelLoginResult = { accessToken: string };

/** Where a sign-in through a provider is, once the buyer is back on this page. */
type SocialLoginState = "signingIn" | SocialLoginError;

const SOCIAL_ERROR_TEXT = {
  useCode: "socialUseCode",
  cancelled: "socialCancelled",
  failed: "socialFailed",
} as const satisfies Record<SocialLoginError, keyof PanelLoginAllTexts>;

/**
 * The shop of the login page that is on the screen now. The answer of a sign-in
 * is stored under it: the page may have learned its project, or been replaced,
 * while the answer was on its way.
 */
let shownFor: { projectID?: string; host?: string } = {};

/** Top-aligned: a vertically centred card moved when the step changed height. */
const MAIN = "mx-auto flex w-full max-w-sm flex-1 flex-col justify-start pt-4 sm:pt-[12vh]";

/** In place of the form when the buyer is signed in and the panel's address is not known. */
const SignedIn = ({
  texts,
  locale,
  logo,
  onSignedOut,
}: {
  texts: PanelLoginAllTexts;
  locale?: string;
  logo: LoginLogoOptions;
  onSignedOut: () => void;
}) => {
  const { projectID, host } = usePanelConfig();
  const endSession = useEndSession();
  const [leaving, setLeaving] = useState(false);
  const email = getPanelEmail(projectID, host);
  return (
    <main className={MAIN}>
      <Card>
        <LoginBrandLogo projectId={projectID} locale={locale} className="px-4 sm:px-6" {...logo} />
        <CardHeader className="px-4 sm:px-6">
          <CardTitle role="heading" aria-level={1} className="text-2xl">
            {texts.signedInTitle}
          </CardTitle>
          {email && (
            <CardDescription className="[overflow-wrap:anywhere]">
              {fillText(texts.signedInAs, { email })}
            </CardDescription>
          )}
        </CardHeader>
        <CardContent className="grid gap-3 px-4 sm:px-6">
          <Button asChild className="h-11 w-full">
            <a href="/">{texts.signedInHome}</a>
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-11 w-full"
            disabled={leaving}
            aria-busy={leaving}
            onClick={() => {
              setLeaving(true);
              void endSession().then(onSignedOut);
            }}
          >
            {leaving && <Spinner aria-hidden />}
            {texts.signOut}
          </Button>
        </CardContent>
      </Card>
    </main>
  );
};

const PanelLoginForm = ({
  texts,
  projectID,
  host,
  locale,
  logo,
  socialLogin,
  socialState,
  onSocialStateSeen,
}: {
  texts: PanelLoginAllTexts;
  projectID?: string;
  host?: string;
  locale?: string;
  logo: LoginLogoOptions;
  socialLogin: boolean;
  socialState: SocialLoginState | undefined;
  /** The buyer went on with the code: what the way back said is old. */
  onSocialStateSeen: () => void;
}) => {
  const [challengeVisible, setChallengeVisible] = useState(false);
  // Learn where the security check is framed from before the buyer asks for a code, so it opens at once.
  // The same origin the challenge below is given (its `host`), so the preload answers the challenge's lookup.
  useEffect(() => { void loadPanelOrigin(challengeOrigin(host)); }, [host]);
  const challengeWaiter = useRef<((token: string | null) => void) | undefined>(undefined);
  const captchaToken = useRef("");
  const beforeSend = useMemo(() => () => new Promise<boolean>((resolve) => {
    setChallengeVisible(true);
    const timer = window.setTimeout(() => { challengeWaiter.current = undefined; setChallengeVisible(false); resolve(false); }, 5 * 60 * 1000);
    challengeWaiter.current = (token) => { window.clearTimeout(timer); challengeWaiter.current = undefined; setChallengeVisible(false); captchaToken.current = token ?? ""; resolve(token !== null); };
  }), []);
  const instrument = useInstrumentContext();
  // The hashed id of the shop, so the server scopes the buyer token to it. The
  // all-shops panel (no project, stored under `*`) sends none.
  const shopID = projectID || undefined;
  const { mutateAsync: loginUserAsync } = useMutation(
    rpcProvider.publicApi.userPanelLogin,
  );
  const { mutateAsync: verifyCodeAsync } = useMutation(
    rpcProvider.publicApi.userPanelLoginWithCode,
  );

  const adapter = useMemo<EmailCodeAdapter<PanelLoginResult>>(
    () => ({
      async send(email) {
        try {
          const response = await loginUserAsync({ email, turnstileToken: captchaToken.current, projectId: shopID });
          captchaToken.current = "";
          if (response.result.case === "success") {
            return {
              ok: true,
              retryIn: response.result.value.retryIn || undefined,
              challengeId: response.result.value.challengeId || undefined,
            };
          }
          return {
            ok: false,
            kind: panelFailureKind(
              response.result.case === "failure" ? response.result.value : 0,
              "send",
            ),
          };
        } catch (cause) {
          return { ok: false, kind: kindFromRpcError(cause), cause };
        }
      },
      async verify({ email, code, challengeId }) {
        try {
          const response = await verifyCodeAsync({
            code: parseInt(code, 10),
            email,
            challengeId,
            projectId: shopID,
          });
          if (response.result.case === "accessToken" && response.result.value) {
            return { ok: true, value: { accessToken: response.result.value } };
          }
          return {
            ok: false,
            kind: panelFailureKind(
              response.result.case === "failure" ? response.result.value : 0,
            ),
          };
        } catch (cause) {
          return { ok: false, kind: kindFromRpcError(cause), cause };
        }
      },
    }),
    [loginUserAsync, verifyCodeAsync, shopID],
  );

  const login = useEmailCodeLogin<PanelLoginResult>({
    adapter,
    texts,
    beforeSend,
    storageKey: pendingLoginKey("panel", projectID, host),
    onVerified: ({ accessToken }, email) => {
      instrument.track("panel_login", {});
      savePanelSession(projectID, accessToken, email, host);
      const returnURL =
        typeof window !== "undefined" ? readPersistedReturnURL() : null;
      setTimeout(() => {
        if (returnURL) {
          window.location.href = buildAccessTokenRedirect(returnURL, accessToken);
          return;
        }
        window.location.reload();
      }, 100);
    },
  });

  const onCodeStep = login.step === "code";
  const title = onCodeStep && !login.needsEmail ? texts.codeTitle : texts.title;
  const description =
    onCodeStep && !login.needsEmail ? texts.codeDescription : texts.description;

  useEffect(() => {
    if (onCodeStep) onSocialStateSeen();
  }, [onCodeStep, onSocialStateSeen]);

  const start = useSocialStart(projectID, host, socialLogin);
  const socialStart = onCodeStep || socialState === "signingIn" ? undefined : start;
  const place = useLinksPlace(socialStart != null);
  const linksAbove = socialStart != null && place === "above";
  // The form's own message is newer than what the way back brought.
  const socialMessage =
    socialState == null || onCodeStep || login.notice != null || login.isBusy
      ? undefined
      : socialState === "signingIn"
        ? texts.socialSigningIn
        : texts[SOCIAL_ERROR_TEXT[socialState]];

  return (
    <main className={MAIN}>
      <Card>
        <LoginBrandLogo
          projectId={projectID}
          locale={locale}
          className="px-4 sm:px-6"
          {...logo}
        />
        <CardHeader className="px-4 sm:px-6">
          <CardTitle role="heading" aria-level={1} className="text-2xl">
            {title}
          </CardTitle>
          {/* It is about the code, so it moves to the form when the links stand above it. */}
          {!linksAbove && <CardDescription>{description}</CardDescription>}
        </CardHeader>
        <CardContent className="px-4 sm:px-6">
          {linksAbove && (
            <div className="mb-4 flex flex-col gap-4">
              <socialStart.Buttons start={socialStart} place="above" texts={texts} />
              <CardDescription>{description}</CardDescription>
            </div>
          )}
          {/* Mounted before it has a text, so screen readers announce it. */}
          <p
            role="status"
            className={
              socialMessage
                ? "bg-muted text-foreground mb-4 flex items-start gap-2 rounded-md px-3 py-2.5 text-sm leading-5"
                : "sr-only"
            }
          >
            {socialMessage && socialState === "signingIn" && (
              <Spinner aria-hidden className="mt-0.5 shrink-0" />
            )}
            {socialMessage}
          </p>
          <EmailCodeLoginForm
            login={login}
            texts={texts}
            emailInputId="email"
            codeInputId="verify-code"
          />
          {challengeVisible && <TurnstileChallenge action="panel_login" locale={locale} host={host} onToken={(token) => challengeWaiter.current?.(token)} onFailure={() => challengeWaiter.current?.(null)} />}
          {socialStart && !linksAbove && (
            <div className="mt-4">
              <socialStart.Buttons start={socialStart} place="below" texts={texts} />
            </div>
          )}
        </CardContent>
      </Card>
    </main>
  );
};

const PanelLoginComponentWrapper = ({
  analytics,
  texts: textOverrides,
  locale,
  showLogo,
  logoUrl,
  logoDarkUrl,
  socialLogin = true,
  colorScheme,
}: PanelLoginComponentProps) => {
  const { theme, allowedReturnOrigins, projectID, host, panelURL } = usePanelConfig();
  const { rootProps } = usePanelRoot(theme, colorScheme);
  const instrument = useInstrument(projectID, analytics, "panel");
  const texts = useMemo(
    () => resolvePanelLoginTexts(locale ?? getLocale(), textOverrides),
    [locale, textOverrides],
  );

  const [parent] = useAutoAnimate({
    duration: 300,
    easing: "ease-in-out",
    disrespectUserMotionPreference: false,
  });

  const transport = useTransport();
  const [socialState, setSocialState] = useState<SocialLoginState>();
  const forgetSocialError = useCallback(
    () => setSocialState((state) => (state === "signingIn" ? state : undefined)),
    [],
  );
  // While the way back is being handled, the two effects below wait for it.
  const finishing = useRef(false);
  /** Signed in, and there is no other page to go to. */
  const [staying, setStaying] = useState(false);
  const leaveLoginPage = () => {
    const page = pageAfterLogin({ panelURL, projectID, host });
    if (page) window.location.href = page;
    else setStaying(true);
  };

  // Back from Google, Apple or Facebook. First of the effects, so the one-time
  // code is out of the address before anything else reads or leaves the page.
  // The token never goes to a `return_url`: this sign-in ends on this page.
  useEffect(() => {
    shownFor = { projectID, host };
    const back = takeWayBack();
    if (!back) return;
    if (back.error) {
      // Not at once: a second login page on this page says it too.
      setTimeout(wayBackHandled);
      setSocialState(back.error);
      return;
    }
    const { code, verifier = "" } = back;
    let live = true;
    finishing.current = true;
    setSocialState("signingIn");
    // Also without the verifier (another browser, blocked storage): the server uses up the code.
    void redeemOnce(code, async () => {
      try {
        const { result, email } = await callUnaryMethod(
          transport,
          rpcProvider.publicApi.userPanelLoginWithProvider,
          { code, verifier },
        );
        if (result.case !== "accessToken" || !result.value) return false;
        savePanelSession(shownFor.projectID, result.value, email ?? "", shownFor.host);
        forgetVerifier(verifier);
        instrument.track("panel_login", {});
        return true;
      } catch {
        return false;
      }
    }).then((signedIn) => {
      if (!live) return;
      wayBackHandled();
      if (signedIn) {
        persistReturnURL(null);
        setTimeout(() => window.location.reload(), 100);
        return;
      }
      finishing.current = false;
      setSocialState("failed");
      // Signed in before, for example in another tab.
      if (getPanelSession(projectID, host) != null) leaveLoginPage();
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectID, host]);

  // Already signed in: leave the login page. Declared before the return URL
  // effect below, so that one (a token redirect) wins when both apply.
  useEffect(() => {
    if (typeof window === "undefined" || finishing.current) return;
    if (getPanelSession(projectID, host) != null) leaveLoginPage();
    else setStaying(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectID, host]);

  useEffect(() => {
    if (typeof window === "undefined" || finishing.current) return;
    if (window.parent !== window) return;

    const queryReturnURL = getReturnURLFromSearch(window.location.search);
    if (queryReturnURL) {
      persistReturnURL(queryReturnURL);
    }

    const returnURL = queryReturnURL ?? readPersistedReturnURL();
    if (!returnURL) return;

    const existingToken = getPanelSession(projectID, host);
    if (!existingToken) return;

    window.location.href = buildAccessTokenRedirect(returnURL, existingToken);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowedReturnOrigins, projectID, host]);

  const logo = {
    showLogo,
    logoUrl: logoUrl ?? theme?.logoURL,
    logoDarkUrl: logoDarkUrl ?? theme?.logoDarkURL,
  };

  return (
    <InstrumentProvider value={instrument}>
      <div
        {...rootProps}
        className={`bg-(--panel-bg) text-(--panel-fg)${
          rootProps.className ? ` ${rootProps.className}` : ""
        }`}
      >
        <div className="flex min-h-screen w-full flex-col p-4" ref={parent}>
          {staying ? (
            <SignedIn texts={texts} locale={locale} logo={logo} onSignedOut={() => setStaying(false)} />
          ) : (
            <PanelLoginForm
              texts={texts}
              projectID={projectID}
              host={host}
              locale={locale}
              logo={logo}
              socialLogin={socialLogin}
              socialState={socialState}
              onSocialStateSeen={forgetSocialError}
            />
          )}
        </div>
      </div>
    </InstrumentProvider>
  );
};

export const PanelLogin = (props: PanelLoginComponentProps = {}) => {
  return <PanelLoginComponentWrapper {...props} />;
};
