import { panelBackKey } from "./session-storage";

/**
 * The way from the panel to its login page and back. A login page is not told
 * where the panel is: the panel sends the buyer here, and usually the address
 * says it (`/panel/login` belongs to `/panel/`).
 */

/** The address as an absolute one, or `undefined` when it is this page. */
function anotherPage(address: string): string | undefined {
  const { href } = new URL(address, window.location.href);
  return href === window.location.href ? undefined : href;
}

/** Opens the login page from a page of the panel, and remembers that page for the way back. */
export function openLoginPage(loginURL = "/panel/login", projectID?: string, host?: string): void {
  // With a hash router the page is the login page before the panel is gone.
  if (anotherPage(loginURL)) {
    const panel = new URL(window.location.href);
    // The login page decides itself whether a token may be handed on.
    if (panel.searchParams.has("return_url")) panel.searchParams.delete("return_url");
    try {
      window.sessionStorage.setItem(panelBackKey(projectID, host), panel.href);
    } catch {
      // The browser blocks storage: the page is not remembered.
    }
  }
  window.location.href = loginURL;
}

/** The page of the panel that sent the buyer here, in this tab. Given once, so two pages cannot send the buyer round. */
function takePanelPage(projectID?: string, host?: string): string | undefined {
  try {
    const key = panelBackKey(projectID, host);
    const kept = window.sessionStorage.getItem(key);
    window.sessionStorage.removeItem(key);
    if (kept && new URL(kept).origin === window.location.origin) return anotherPage(kept);
  } catch {
    // Blocked storage, or not an address.
  }
  return undefined;
}

/**
 * Where a signed-in buyer goes from the login page: `setPanelURL`; else this
 * address without the word "login"; else the page of the panel that sent the
 * buyer here. `undefined` when none of them is another page: loading this one
 * again would never end.
 */
export function pageAfterLogin(
  { panelURL, projectID, host }: { panelURL?: string; projectID?: string; host?: string },
): string | undefined {
  const { href, origin } = window.location;
  if (panelURL && anotherPage(panelURL)) return panelURL;
  // Never in the host name: that would be another site.
  const start = href.startsWith(origin) ? origin.length : 0;
  const withoutLogin = href.slice(0, start) + href.slice(start).replaceAll("login", "");
  return withoutLogin === href ? takePanelPage(projectID, host) : withoutLogin;
}
