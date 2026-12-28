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
 * in the light and in the dark theme: a white square with a grey edge and the
 * logo in its own colours. Fixed colours on purpose: the brand rules leave none
 * to the shop's theme.
 */
const BUTTON =
  "flex size-12 items-center justify-center rounded-lg border bg-white transition-colors hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground";
const BUTTON_STYLE = { borderColor: "#747775" };

/**
 * The links to the providers, one icon each, in a row as high as an icon.
 * Plain links: the browser leaves the page, and `referrerPolicy` tells the
 * start page which site it came from (it refuses a visit without it, so never
 * add `rel="noreferrer"`).
 */
export function SocialLoginLinks({
  start,
  texts,
}: {
  start: SocialStart;
  texts: PanelLoginAllTexts;
}) {
  return (
    <div className="flex justify-center gap-4">
      {start.providers.map((provider) => {
        const onUse = (event: MouseEvent<HTMLAnchorElement>) => start.onUse(event, provider);
        const label = texts[LABEL[provider]];
        return (
          <a
            key={provider}
            href={start.hrefOf(provider)}
            referrerPolicy="origin"
            aria-label={label}
            title={label}
            className={BUTTON}
            style={BUTTON_STYLE}
            onClick={onUse}
            // A new tab: the middle button, or the link's menu.
            onAuxClick={onUse}
            onContextMenu={onUse}
          >
            <ProviderLogo provider={provider} />
          </a>
        );
      })}
    </div>
  );
}

/** Where the links lead and what the provider learns, at the foot of the login page. */
export function SocialLoginNotice({ texts }: { texts: PanelLoginAllTexts }) {
  return (
    <p className="text-muted-foreground text-center text-xs leading-5 text-pretty">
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
  );
}
