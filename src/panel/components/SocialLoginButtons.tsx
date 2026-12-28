import type { MouseEvent } from "react";
import type { PanelLoginAllTexts } from "../login-texts";
import { ProviderLogo } from "../social-login/ProviderLogo";
import type { SocialProvider, SocialStart } from "../social-login/useSocialStart";

const PRIVACY_POLICY_URL = "https://bitsnap.pl/regulations/polityka-prywatnosci";

const LABEL = {
  google: "socialGoogle",
  apple: "socialApple",
  facebook: "socialFacebook",
} as const satisfies Record<SocialProvider, keyof PanelLoginAllTexts>;

/**
 * One look for every provider, so none stands out, and the one all three allow
 * in the light and in the dark theme: a white button with a grey edge, dark
 * text and the logo in its own colours. Fixed colours on purpose: the brand
 * rules leave none to the shop's theme. Google asks for Roboto and Apple for
 * the system font: each device takes its own, and nothing is downloaded.
 */
const BUTTON =
  "flex min-h-11 w-full items-center rounded-md border bg-white pr-3 text-base leading-5 font-medium no-underline transition-colors hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground";
const BUTTON_STYLE = {
  borderColor: "#747775",
  color: "#1f1f1f",
  fontFamily: 'Roboto, system-ui, -apple-system, "Segoe UI", Arial, sans-serif',
};

/**
 * The links to the providers, what happens after a click, and the divider to
 * the e-mail form, which stands below or above them. Plain links: the browser
 * leaves the page, and `referrerPolicy` tells the start page which site it came
 * from (it refuses a visit without it, so never add `rel="noreferrer"`).
 */
export default function SocialLoginButtons({
  start,
  place,
  texts,
}: {
  start: SocialStart;
  /** Of the links, seen from the form. */
  place: "above" | "below";
  texts: PanelLoginAllTexts;
}) {
  const divider = (
    <div className="text-muted-foreground flex items-center gap-3 text-sm">
      <span aria-hidden="true" className="bg-foreground h-px flex-1 opacity-20" />
      {place === "above" ? texts.socialDivider : texts.socialDividerBelow}
      <span aria-hidden="true" className="bg-foreground h-px flex-1 opacity-20" />
    </div>
  );
  return (
    <div className="flex flex-col gap-4">
      {place === "below" && divider}
      <div className="flex flex-col gap-2.5">
        {start.providers.map((provider) => {
          const onUse = (event: MouseEvent<HTMLAnchorElement>) => start.onUse(event, provider);
          return (
            <a
              key={provider}
              href={start.hrefOf(provider)}
              referrerPolicy="origin"
              className={BUTTON}
              style={BUTTON_STYLE}
              onClick={onUse}
              // A new tab: the middle button, or the link's menu.
              onAuxClick={onUse}
              onContextMenu={onUse}
            >
              {/* Apple's file is as high as the button, border included. */}
              <span className="-my-px flex w-11 shrink-0 justify-center">
                <ProviderLogo provider={provider} />
              </span>
              <span className={`min-w-0 flex-1 text-center${provider === "apple" ? " text-black" : ""}`}>
                {texts[LABEL[provider]]}
              </span>
              {/* As wide as the logo, so the label is centred; a phone has no room to spare. */}
              <span aria-hidden="true" className="hidden w-8 shrink-0 sm:block" />
            </a>
          );
        })}
      </div>
      <p className="text-muted-foreground text-xs leading-5">
        {texts.socialNotice}{" "}
        <a
          href={PRIVACY_POLICY_URL}
          target="_blank"
          rel="noopener"
          className="focus-visible:ring-ring/50 rounded-sm underline underline-offset-4 outline-none hover:no-underline focus-visible:ring-[3px]"
        >
          {texts.socialPrivacy}
        </a>
      </p>
      {place === "above" && divider}
    </div>
  );
}
