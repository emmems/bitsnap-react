import { useEffect, useState, type MouseEvent } from "react";
import type SocialLoginButtons from "../components/SocialLoginButtons";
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
  /** The links themselves, loaded only on a page that shows them. */
  Buttons: typeof SocialLoginButtons;
  providers: SocialProvider[];
  /** Address of the start link of a provider. */
  hrefOf(provider: SocialProvider): string;
  /**
   * Called when a link is about to be used. The secret's lifetime starts now,
   * not when the page was opened, and the link comes back to the address the
   * page has now.
   */
  onUse(event: MouseEvent<HTMLAnchorElement>, provider: SocialProvider): void;
};

/** Makes the link tell the start page which site it came from. */
function showOrigin(link: HTMLAnchorElement) {
  link.removeAttribute("rel");
  link.setAttribute("referrerpolicy", "origin");
}

/**
 * The start page refuses a visit without the site it came from, and plugins
 * for SEO or security put `rel="noreferrer"` on every link. WebKit does not
 * forget it when the attribute is taken off again, so a plain click goes
 * through a fresh link.
 */
function sendWithOrigin(event: MouseEvent<HTMLAnchorElement>) {
  const link = event.currentTarget;
  const plainClick =
    event.type === "click" && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
  if (!plainClick || event.defaultPrevented || !/noreferrer/i.test(link.rel)) return showOrigin(link);
  event.preventDefault();
  // Not `cloneNode`: the clone would remember it too.
  const fresh = document.createElement("a");
  fresh.href = link.href;
  fresh.target = link.target;
  showOrigin(fresh);
  document.body.append(fresh);
  fresh.click();
  fresh.remove();
}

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

  const [ready, setReady] = useState<{
    panelOrigin: string;
    challenge: Challenge;
    Buttons: SocialStart["Buttons"];
  }>();
  const needed = possible && providers.length > 0;
  useEffect(() => {
    if (!needed) return;
    let live = true;
    void Promise.all([
      loadPanelOrigin(challengeOrigin(host)),
      readyChallenge(),
      // If this fails, the page simply has no links.
      import("../components/SocialLoginButtons").then((file) => file.default, () => undefined),
    ]).then(([panelOrigin, challenge, Buttons]) => {
      if (live) setReady(panelOrigin && challenge && Buttons ? { panelOrigin, challenge, Buttons } : undefined);
    });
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
    Buttons: ready.Buttons,
    providers,
    hrefOf: (provider) => href(provider, returnTo),
    onUse(event, provider) {
      keepChallenge(ready.challenge);
      event.currentTarget.href = href(provider, currentReturnTo() ?? returnTo);
      sendWithOrigin(event);
    },
  };
}
