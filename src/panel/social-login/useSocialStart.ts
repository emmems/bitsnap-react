import { useEffect, useState } from "react";
import { loadPanelOrigin } from "../../captcha/panel-origin";
import { challengeOrigin } from "../../captcha/TurnstileChallenge";
import { useLoginBranding } from "../../ui/email-code-login/LoginBrandLogo";
import { hasPersistedReturnURL } from "../return-url";
import { isInAppBrowser } from "./in-app-browser";
import { socialReturnTo } from "./return-to";
import { keepChallenge, readyChallenge, type Challenge } from "./verifier";

/** In no particular order; the server says which to show, and in what order. */
const PROVIDERS = ["google", "apple", "facebook"] as const;
export type SocialProvider = (typeof PROVIDERS)[number];

export type SocialStart = {
  providers: SocialProvider[];
  /** Address of the start link of a provider. */
  hrefOf(provider: SocialProvider): string;
  /**
   * Called when a link is about to be used. The 10 minutes of the sign-in
   * start now, not when the page was opened, and the link comes back to the
   * address the page has now.
   */
  onUse(link: HTMLAnchorElement, provider: SocialProvider): void;
};

/** The page to come back to, or `undefined` when no provider can be offered on this page. */
const currentReturnTo = () =>
  window.parent !== window ||
  isInAppBrowser(window.navigator.userAgent) ||
  hasPersistedReturnURL()
    ? undefined
    : socialReturnTo(window.location.href);

/**
 * What the "Continue with ..." links need, or `undefined` while there is
 * nothing to show: on the server and in the first render, when the server
 * lists no provider (or is too old to), and on a page that cannot finish such
 * a sign-in.
 */
export function useSocialStart(
  projectID: string | undefined,
  host: string | undefined,
  enabled: boolean,
): SocialStart | undefined {
  const [returnTo, setReturnTo] = useState<string>();
  useEffect(() => {
    if (!enabled) return setReturnTo(undefined);
    const look = () => setReturnTo(currentReturnTo());
    look();
    window.addEventListener("popstate", look);
    window.addEventListener("hashchange", look);
    return () => {
      window.removeEventListener("popstate", look);
      window.removeEventListener("hashchange", look);
    };
  }, [enabled]);

  const possible = returnTo !== undefined;
  // Also without a project (the all-shops panel): the answer depends on the page's origin.
  const project = projectID?.trim() ?? "";
  const { data } = useLoginBranding(project, possible);
  const listed = data?.loginProviders ?? [];
  const providers = PROVIDERS.filter((id) => listed.includes(id)).sort(
    (a, b) => listed.indexOf(a) - listed.indexOf(b),
  );

  const [ready, setReady] = useState<{ panelOrigin: string; challenge: Challenge }>();
  const needed = possible && providers.length > 0;
  useEffect(() => {
    if (!needed) return;
    let live = true;
    void Promise.all([loadPanelOrigin(challengeOrigin(host)), readyChallenge()]).then(
      ([panelOrigin, challenge]) => {
        if (live) setReady(panelOrigin && challenge ? { panelOrigin, challenge } : undefined);
      },
    );
    return () => {
      live = false;
    };
  }, [needed, host]);

  if (!needed || !ready) return undefined;

  const href = (provider: SocialProvider, address: string) => {
    const url = new URL(`/panel/login/social/${provider}`, ready.panelOrigin);
    if (project) url.searchParams.set("project_id", project);
    url.searchParams.set("return_to", address);
    url.searchParams.set("challenge", ready.challenge.challenge);
    return url.href;
  };
  return {
    providers,
    hrefOf: (provider) => href(provider, returnTo),
    onUse(link, provider) {
      keepChallenge(ready.challenge);
      link.href = href(provider, currentReturnTo() ?? returnTo);
    },
  };
}
