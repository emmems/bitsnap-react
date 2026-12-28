import { AUTH_ERROR_PARAM, AUTH_PARAM, withoutAuthParams } from "./return-to";
import { verifierOf } from "./verifier";

/** Why the buyer came back from the provider without a sign-in. */
export type SocialLoginError = "useCode" | "cancelled" | "failed";

/** What the provider's way back brought to this page. */
export type WayBack =
  | { error: SocialLoginError }
  | { error?: undefined; code: string; verifier: string | undefined };

/**
 * Kept outside React: the address is cleaned at the first look, and StrictMode
 * or a remount looks a second time.
 */
let arrived: WayBack | undefined;
const redemptions = new Map<string, Promise<unknown>>();

function parse(auth: string | null, error: string | null): WayBack {
  if (auth != null) {
    const [code = "", short = ""] = auth.split(".");
    // Anything else was not made by the server, so there is no code to use up.
    if (!/^[\w-]{1,200}$/.test(code)) return { error: "failed" };
    return { code, verifier: verifierOf(short) };
  }
  if (error === "use_code") return { error: "useCode" };
  return { error: error === "cancelled" ? "cancelled" : "failed" };
}

/**
 * Reads `bs_auth` / `bs_auth_error` and removes them from the address at once,
 * so no reload, bookmark or script finds them. Answers the same until
 * {@link wayBackHandled}.
 */
export function takeWayBack(): WayBack | undefined {
  const params = new URLSearchParams(window.location.search);
  const auth = params.get(AUTH_PARAM);
  const error = params.get(AUTH_ERROR_PARAM);
  if (auth != null || error != null) {
    arrived = parse(auth, error);
    // The state stays: it belongs to the page's router.
    window.history.replaceState(window.history.state, "", withoutAuthParams(window.location.href));
  }
  return arrived;
}

/** The result reached the mounted login pages; the next look starts afresh. */
export function wayBackHandled(): void {
  arrived = undefined;
}

/** Runs `redeem` once per code for the life of the page; every caller gets the one result. */
export function redeemOnce<T>(code: string, redeem: () => Promise<T>): Promise<T> {
  let running = redemptions.get(code) as Promise<T> | undefined;
  if (!running) {
    running = redeem();
    redemptions.set(code, running);
  }
  return running;
}
