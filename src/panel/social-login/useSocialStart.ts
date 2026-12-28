import { useEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from "react";
import type { SocialLoginLinks, SocialLoginNotice } from "../components/SocialLoginButtons";
import { useIsomorphicLayoutEffect } from "../../lib/isomorphic-layout-effect";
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
  /** The links themselves and the note about them, loaded only on a page that shows them. */
  Links: typeof SocialLoginLinks;
  Notice: typeof SocialLoginNotice;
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
 * Why there are no links (yet):
 * - `waiting`: they may still come, so the page keeps room for them,
 * - `none`: they will not come, but the page has shown that room,
 * - `off`: known before anything was on the screen, so no room is needed.
 */
export type NoSocialStart = "waiting" | "none" | "off";

const never = () => () => {};

/**
 * What the "Continue with ..." links need, or why there are none: the server
 * lists no provider (or is too old to), or this page cannot finish such a
 * sign-in. `waiting` on the server and in the first render.
 */
export function useSocialStart(
  projectID: string | undefined,
  host: string | undefined,
  enabled: boolean,
  /** What the server would answer, when the page was given it. */
  known?: readonly SocialProvider[],
): SocialStart | NoSocialStart {
  // `null`: this page cannot offer it. Known before the first paint, so such a page never shows the room.
  const [returnTo, setReturnTo] = useState<string | null>();
  useIsomorphicLayoutEffect(() => {
    if (!enabled) return setReturnTo(undefined);
    const look = () => setReturnTo(currentReturnTo() ?? null);
    look();
    window.addEventListener("popstate", look);
    window.addEventListener("hashchange", look);
    return () => {
      window.removeEventListener("popstate", look);
      window.removeEventListener("hashchange", look);
    };
  }, [enabled]);

  const possible = enabled && returnTo != null;
  // A page rendered on the server had the room on the screen before this code ran.
  const hydrating = useSyncExternalStore(never, () => false, () => true);
  const roomShown = useRef(false);
  if (hydrating || (possible && known?.length !== 0)) roomShown.current = true;

  // Also without a project (the all-shops panel): the answer depends on the page's origin.
  const project = projectID?.trim() ?? "";
  const asks = possible && known == null;
  const { data, isPending } = useLoginBranding(project, asks);
  const listed: readonly string[] = known ?? data?.loginProviders ?? [];
  const providers = PROVIDERS.filter((id) => listed.includes(id)).sort(
    (a, b) => listed.indexOf(a) - listed.indexOf(b),
  );

  // `null`: something it needs could not be had.
  const [ready, setReady] = useState<
    { panelOrigin: string; challenge: Challenge } & Pick<SocialStart, "Links" | "Notice"> | null
  >();
  const needed = possible && providers.length > 0;
  useEffect(() => {
    if (!needed) return;
    let live = true;
    void Promise.all([
      loadPanelOrigin(challengeOrigin(host)),
      readyChallenge(),
      // If this fails, the page simply has no links.
      import("../components/SocialLoginButtons").catch(() => undefined),
    ]).then(([panelOrigin, challenge, file]) => {
      if (!live) return;
      setReady(
        panelOrigin && challenge && file
          ? { panelOrigin, challenge, Links: file.SocialLoginLinks, Notice: file.SocialLoginNotice }
          : null,
      );
    });
    return () => {
      live = false;
    };
  }, [needed, host]);

  if (!enabled) return "off";
  if (returnTo === undefined || (asks && isPending) || (needed && ready === undefined)) return "waiting";
  if (!needed || !ready) return roomShown.current ? "none" : "off";

  const href = (provider: SocialProvider, address: string) => {
    const url = new URL(`/panel/login/social/${provider}`, ready.panelOrigin);
    if (project) url.searchParams.set("project_id", project);
    url.searchParams.set("return_to", address);
    url.searchParams.set("challenge", ready.challenge.challenge);
    return url.href;
  };
  return {
    Links: ready.Links,
    Notice: ready.Notice,
    providers,
    hrefOf: (provider) => href(provider, returnTo!),
    onUse(event, provider) {
      keepChallenge(ready.challenge);
      event.currentTarget.href = href(provider, currentReturnTo() ?? returnTo!);
      sendWithOrigin(event);
    },
  };
}
