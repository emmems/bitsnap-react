import { DEFAULT_TEXTS } from "@bitsnap/core/consent";
import type { ConsentLocale } from "./core/types";

/** `Element.id` of the banner in the page; `@bitsnap/core` draws it in an open shadow root. */
const HOST_ID = "bitsnap-consent";

const SHORT_TEXTS: Record<ConsentLocale, { rejectAll: string; acceptAll: string }> = {
  pl: { rejectAll: "Odrzuć", acceptAll: "Akceptuj" },
  en: { rejectAll: "Reject", acceptAll: "Accept" },
};

/** Over the styles of the core's `bottom` banner: no shadow, one line, two plain buttons of one size. */
const STYLES = `
.bar.bottom{box-shadow:none;padding:10px 20px calc(10px + env(safe-area-inset-bottom,0px))}
.bar .inner{display:flex;flex-wrap:wrap;align-items:center;gap:8px 20px;max-width:1240px}
.bar .title{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.bar .text{flex:1 1 0;min-width:0}
.bar .desc{font-size:13.5px;line-height:20px;color:var(--fg)}
.bar .links{display:flex;flex-wrap:wrap;align-items:center;gap:0 16px;font-size:13.5px;line-height:20px;color:var(--fg)}
.bar .links>*{min-height:28px;padding:4px 0;border:0;font:inherit;color:inherit;text-decoration:underline;text-underline-offset:3px}
.bar .links>:hover{text-decoration-thickness:2px}
.bar .actions,.bar.bottom .actions{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.bar .actions>:last-child{grid-column:auto}
.bar .btn{min-width:92px;min-height:40px;padding:6px 14px;border-color:var(--off);border-radius:8px;background:transparent;color:var(--fg);font-size:13.5px}
.dialog .full{margin:0 0 12px;color:var(--muted);font-size:13px;text-wrap:pretty}
@media(max-width:860px){
.bar .text{flex-basis:100%}
.bar .links{flex:1 1 0}
}
@media(max-width:640px){
.bar.bottom{padding:10px 16px calc(12px + env(safe-area-inset-bottom,0px))}
.bar .inner{gap:6px 8px}
.bar .desc{font-size:13px;line-height:19px}
.bar .links{gap:0 10px;font-size:12px;line-height:18px}
.bar .links>*{min-height:26px}
.bar .btn{min-width:74px;padding:6px;font-size:13px}
.bar .actions{gap:6px}
}
`.replace(/\n/g, "");

/**
 * Turns the banner into a slim bar and keeps room for it at the end of the
 * page, so it never lies over the last lines. Only the look: the buttons, the
 * settings and the choice stay the core's own.
 */
function dress(host: HTMLElement, shadow: ShadowRoot, shortDescription: string | undefined): void {
  const doc = host.ownerDocument;
  const find = <T extends HTMLElement>(selector: string) => shadow.querySelector<T>(selector);
  const banner = find(".banner");
  const actions = find(".banner .actions");
  const description = find(".banner .desc");
  if (!banner || !actions || !description) return;

  const style = doc.createElement("style");
  style.textContent = STYLES;
  shadow.append(style);
  banner.classList.add("bar");

  if (shortDescription) {
    const full = doc.createElement("p");
    full.className = "full";
    full.textContent = description.textContent;
    find(".dialog .title")?.after(full);
    description.textContent = shortDescription;
  }

  const locale: ConsentLocale = find(".root")?.lang === "pl" ? "pl" : "en";
  // Reject, Accept, Settings. A text the shop has written itself stays.
  const [reject, accept, settings] = Array.from(actions.children) as HTMLElement[];
  for (const [button, key] of [[reject, "rejectAll"], [accept, "acceptAll"]] as const) {
    if (button?.textContent === DEFAULT_TEXTS[locale][key]) button.textContent = SHORT_TEXTS[locale][key];
  }

  const links = doc.createElement("div");
  links.className = "links";
  const privacy = find(".banner .privacy");
  links.append(...[settings, privacy].filter((link) => link != null));
  actions.before(links);
  find(".banner .head")?.remove();
  find(".banner .foot")?.remove();

  const Observer = doc.defaultView?.ResizeObserver;
  if (!Observer) return;
  host.style.display = "block";
  new Observer(() => {
    const height = `${banner.offsetHeight}px`;
    host.style.height = height;
    // The browser scrolls a focused field clear of the bar.
    doc.documentElement.style.scrollPaddingBottom = banner.hidden ? "" : height;
  }).observe(banner);
}

/** Shows the banner of this page as a slim bar, whenever it is drawn. Call it before the banner starts. */
export function showAsBar(doc: Document, shortDescription: string | undefined): void {
  const look = () => {
    const host = doc.getElementById(HOST_ID);
    if (!host?.shadowRoot) return false;
    dress(host, host.shadowRoot, shortDescription);
    return true;
  };
  // The core adds the banner to the body; this runs before the browser paints it.
  const start = () => {
    const observer = new doc.defaultView!.MutationObserver(() => {
      if (look()) observer.disconnect();
    });
    observer.observe(doc.body, { childList: true });
  };
  if (doc.body) start();
  else doc.addEventListener("DOMContentLoaded", start, { once: true });
}
