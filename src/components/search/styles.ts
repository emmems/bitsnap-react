/** Light and dark defaults. `search-css.test.ts` checks their contrast. */
export const SEARCH_PALETTES = {
  light: {
    background: "#ffffff",
    surface: "#f4f4f5",
    foreground: "#18181b",
    mutedForeground: "#5b5b64",
    border: "#dcdce0",
    controlBorder: "#85858f",
    hoverSurface: "#f4f4f5",
    activeSurface: "#e9e9ec",
    accent: "#18181b",
    sale: "#b91c1c",
    overlay: "rgb(0 0 0/.45)",
  },
  dark: {
    background: "#18181b",
    surface: "#27272a",
    foreground: "#fafafa",
    mutedForeground: "#a9a9b2",
    border: "#3f3f46",
    controlBorder: "#7b7b86",
    hoverSurface: "#27272a",
    activeSurface: "#34343a",
    accent: "#fafafa",
    sale: "#fca5a5",
    overlay: "rgb(0 0 0/.6)",
  },
} as const;

const kebab = (name: string) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
/** `--bss-*` is the value in effect: the shop's variable, else the theme's. */
const palette = (theme: keyof typeof SEARCH_PALETTES) =>
  Object.entries(SEARCH_PALETTES[theme])
    .map(([name, value]) => `--bss-${kebab(name)}:var(--bitsnap-search-${kebab(name)},${value})`)
    .join(";") + `;color-scheme:${theme}`;

const R = "[data-bitsnap-search]";
/**
 * Slots, each with the suffix, `inside` another one. As specific as two
 * attributes, so a rule of the page for elements never wins, and the documented
 * `.my-search[data-bitsnap-search] [data-bitsnap-search-slot="item"]` always
 * does. So states go into `:where()` and win by their order: after every plain
 * rule of their slot. Stronger on purpose:
 * a closed dialog and the chosen row in forced colours.
 */
const s = (names: string, suffix = "", inside = "") =>
  names
    .split(" ")
    .map((name) => {
      const parent = inside && `:where([data-bitsnap-search-slot=${inside}]) `;
      return `${R} ${parent}[data-bitsnap-search-slot=${name}]${suffix}`;
    })
    .join(",");

/**
 * Everything is under `[data-bitsnap-search]`, so nothing reaches the page.
 *
 * The root has no layout of its own: a class or a style on it (`hidden md:block`,
 * a width) always works. Inside it `surface` stops what the page would hand
 * down (text-align, letter-spacing, colour) except the font and visibility, and
 * a reset stops the page's rules for elements (`a {}`, `button {}`).
 *
 * `panel::after` covers a seam: at a fractional screen scale the sticky last row
 * ends one device pixel early and the row under it shines through. It lies over
 * the last pixel of "all results", so it takes its colour and the outline stays clear.
 *
 * No quotes and no `>`: React's server renderer writes the text as it is, and
 * so must every other one.
 */
export const searchCSS = `
${R}{${palette("light")};--bss-radius:var(--bitsnap-search-radius,10px);--bss-control-radius:var(--bitsnap-search-control-radius,8px);--bss-height:var(--bitsnap-search-control-height,44px);--bss-size:var(--bitsnap-search-font-size,15px);--bss-shadow:var(--bitsnap-search-shadow,0 10px 28px -10px rgb(0 0 0/.22));--bss-panel-width:var(--bitsnap-search-panel-width,440px)}
${R}[data-bitsnap-search-theme=dark]{${palette("dark")}}
@media(prefers-color-scheme:dark){${R}[data-bitsnap-search-theme=auto]{${palette("dark")}}}
${s("surface")}{all:initial;display:block;box-sizing:border-box;visibility:inherit;pointer-events:inherit;color-scheme:inherit;font-family:var(--bitsnap-search-font-family,inherit);font-size:var(--bss-size);line-height:1.4;color:var(--bss-foreground);-webkit-text-size-adjust:100%;-webkit-tap-highlight-color:transparent}
${s("surface", " :where(:not(style,svg,svg *))")}{all:unset;box-sizing:border-box;-webkit-tap-highlight-color:transparent}
${s("surface", " :where(div,ul,li,details,summary,dialog)")}{display:block}
${s("surface", " dialog:not([open])")}{display:none}
${R} [data-bitsnap-search-icon]{display:block;flex:none;width:20px;height:20px;max-width:none;margin:0;padding:0;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round;overflow:visible}
${R} [data-bitsnap-search-icon] *{fill:none;stroke:inherit}
${s("live")}{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}

${s("field")}{position:relative;display:flex;align-items:center;gap:10px;width:100%;min-width:0;height:var(--bss-height);padding:0 4px 0 12px;border:1px solid var(--bss-control-border);border-radius:var(--bss-control-radius);background:var(--bss-background);color:var(--bss-muted-foreground);cursor:text}
${s("field", ":where(:focus-within)")}{border-color:var(--bss-accent);outline:2px solid var(--bss-accent);outline-offset:-1px}
${s("input")}{flex:1;min-width:0;width:100%;height:100%;padding:0;font-size:max(16px,var(--bss-size));line-height:1.25;color:var(--bss-foreground);caret-color:var(--bss-accent);text-overflow:ellipsis}
${s("input", "::placeholder")}{color:var(--bss-muted-foreground);opacity:1}
${s("clearButton closeButton trigger retryButton")}{display:inline-flex;align-items:center;justify-content:center;flex:none;border-radius:var(--bss-control-radius);cursor:pointer}
${s("clearButton closeButton trigger")}{width:36px;height:36px;color:var(--bss-muted-foreground)}
${s("trigger")}{width:var(--bss-height);height:var(--bss-height);color:var(--bss-foreground)}
${s("closeButton")}{width:auto;height:44px;padding:0 10px;font-weight:500;color:var(--bss-foreground)}
${s("clearButton closeButton trigger", ":where(:hover)")}{background:var(--bss-hover-surface);color:var(--bss-foreground)}
${s("clearButton", " [data-bitsnap-search-icon]")}{width:18px;height:18px}
${s("field", "[data-loading] [data-bitsnap-search-icon=search]")}{animation:bitsnap-search-busy 1s ease-in-out .4s infinite alternate}

${s("panel")}{position:fixed;z-index:2147483000;inset:auto;margin:0;display:flex;flex-direction:column;max-height:70vh;overflow:hidden;border:1px solid var(--bss-border);border-radius:var(--bss-radius);background:var(--bss-background);color:var(--bss-foreground);box-shadow:var(--bss-shadow);animation:bitsnap-search-in .12s ease-out}
${s("dialog")}{position:fixed;z-index:2147483000;inset:0;margin:0 auto;top:min(12vh,96px);width:min(640px,calc(100vw - 32px));max-width:none;height:auto;max-height:min(720px,76vh);overflow:hidden;border-radius:var(--bss-radius);background:var(--bss-background);color:var(--bss-foreground);box-shadow:var(--bss-shadow)}
${s("panel dialog")}{padding-bottom:1px}
${s("dialog", ":where([open])")}{display:flex;flex-direction:column;bottom:auto;animation:bitsnap-search-in .14s ease-out}
${s("dialog", "::backdrop")}{background:var(--bss-overlay,rgb(0 0 0/.45))}
${s("panel dialog", "::after")}{content:attr(data-none);position:absolute;z-index:1;inset:auto 0 0;height:2px;background:var(--bss-background);pointer-events:none}
${s("bar")}{display:flex;align-items:center;gap:6px;flex:none;padding:12px;border-bottom:1px solid var(--bss-border)}

${s("results")}{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:8px 8px 0;scrollbar-width:thin;scrollbar-color:var(--bss-control-border) transparent}
${s("hint")}{padding:12px;color:var(--bss-muted-foreground);max-width:60ch}
${s("notice")}{display:flex;flex-wrap:wrap;align-items:center;column-gap:12px;padding:8px 8px 10px;color:var(--bss-muted-foreground)}
${s("retryButton")}{min-height:32px;color:var(--bss-accent);font-weight:600;text-decoration:underline;text-underline-offset:3px}
${s("empty")}{padding:16px 8px 18px}
${s("emptyTitle")}{font-weight:600;overflow-wrap:anywhere}
${s("emptyHelp")}{margin-top:4px;color:var(--bss-muted-foreground);max-width:60ch}

${s("skeleton")}{animation:bitsnap-search-show .01s linear .15s backwards}
${s("skeletonRow")}{display:flex;align-items:center;gap:12px;height:64px;padding:8px}
${s("skeletonBlock")}{height:12px;width:45%;border-radius:4px;background:var(--bss-active-surface);animation:bitsnap-search-busy 1s ease-in-out infinite alternate}
${s("skeletonBlock", ":where(:first-child)")}{flex:none;width:48px;height:48px;border-radius:min(6px,var(--bss-radius));background:var(--bss-surface)}

${s("group")}{padding-bottom:6px}
${s("groupTitle")}{padding:10px 8px 4px;font-size:.87em;font-weight:600;color:var(--bss-muted-foreground)}
${s("item")}{display:grid;grid-template-columns:48px minmax(0,1fr) auto;align-items:center;column-gap:12px;min-height:52px;padding:6px 8px;border-radius:max(0px,calc(var(--bss-radius) - 4px));color:var(--bss-foreground);scroll-margin:8px 0 60px}
${s("allResults")}{position:sticky;bottom:0;display:flex;align-items:center;justify-content:center;min-height:48px;margin:0 -8px;padding:0 16px;border-top:1px solid var(--bss-border);background:var(--bss-background);color:var(--bss-foreground);font-weight:600}
${s("item allResults", ":where([href])")}{cursor:pointer}
${s("item allResults", ":where([href]:hover)")}{background:var(--bss-hover-surface);color:var(--bss-foreground)}
${s("item allResults", ":where([aria-selected=true])")}{background:var(--bss-active-surface);outline:2px solid var(--bss-accent);outline-offset:-2px}
${s("allResults", ":where([aria-selected=true])")}{outline-offset:-3px}
${s("panel dialog", ":where(:has([data-bitsnap-search-slot=allResults]:hover))::after")}{background:var(--bss-hover-surface)}
${s("panel dialog", ":where(:has([data-bitsnap-search-slot=allResults][aria-selected=true]))::after")}{background:var(--bss-active-surface)}
${s("itemImage")}{position:relative;display:grid;place-items:center;justify-self:center;width:40px;height:40px;overflow:hidden;border-radius:min(6px,var(--bss-radius));color:var(--bss-muted-foreground)}
${s("itemImage", ":where([data-tile])")}{background:var(--bss-surface)}
${s("itemImage", ":where([data-tile=product])")}{width:48px;height:48px}
${s("itemImage", " img")}{position:absolute;inset:0;display:block;width:100%;height:100%;max-width:none;object-fit:cover;background:var(--bss-surface)}
${s("itemBody")}{display:block;min-width:0}
${s("itemTitle")}{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere;font-weight:500}
${s("itemSnippet itemMeta")}{display:block;margin-top:1px;font-size:.87em;color:var(--bss-muted-foreground)}
${s("itemSnippet")}{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
${s("itemMeta", " s")}{text-decoration:line-through;white-space:nowrap}
${s("itemPrice")}{align-self:center;text-align:right;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}
${s("itemPrice", ":where([data-sale])")}{color:var(--bss-sale)}
${s("itemImage", "", "item][data-unavailable")}{opacity:.55}
${s("itemPrice", "", "item][data-unavailable")}{color:var(--bss-muted-foreground);font-weight:500}

${s("card")}{margin-bottom:8px;padding:12px 14px;border-radius:max(0px,calc(var(--bss-radius) - 4px));background:var(--bss-surface);overflow-wrap:anywhere}
${s("cardTitle")}{font-weight:600}
${s("cardText")}{margin-top:2px;max-width:65ch}
${s("cardText", ":where([data-muted])")}{color:var(--bss-muted-foreground);font-size:.93em}
${s("cardLinks")}{display:flex;flex-wrap:wrap;column-gap:20px;margin:4px 0 -4px}
${s("cardLink")}{color:var(--bss-accent);text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:3px;cursor:pointer;border-radius:2px}
${s("cardLink", ":where(:hover)")}{text-decoration-thickness:2px}
${s("cardLink", "", "cardLinks")}{display:inline-flex;align-items:center;min-height:28px;font-weight:600}
${s("cardRow")}{display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:16px;padding:7px 0;border-top:1px solid var(--bss-border)}
${s("cardTitle", "+ul")}{margin-top:6px}
${s("cardRowNote")}{grid-column:1;font-size:.87em;color:var(--bss-muted-foreground)}
${s("cardRowValue")}{text-align:right;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}
${s("more")}{display:flex;align-items:center;min-height:36px;border-top:1px solid var(--bss-border);color:var(--bss-accent);font-weight:600;text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:3px;cursor:pointer;list-style:none}
${s("more", "::-webkit-details-marker")}{display:none}
${s("clearButton closeButton trigger retryButton cardLink more", ":where(:focus-visible)")}{outline:2px solid var(--bss-accent);outline-offset:-2px}

@media(pointer:coarse){${s("clearButton")}{width:44px;height:44px;margin-right:-4px}${s("cardLink")}{padding-block:12px}${s("retryButton more")},${s("cardLink", "", "cardLinks")}{min-height:44px}${s("cardLinks more")}{margin:0 0 -10px}}
@media(max-width:639.98px){${s("dialog")}{top:var(--bss-viewport-top,0);width:100%;height:var(--bss-viewport-height,100dvh);max-height:none;border-radius:0;box-shadow:none}${s("bar")}{padding:calc(8px + env(safe-area-inset-top)) 4px 8px 12px}${s("results", "", "dialog")}{padding-bottom:env(safe-area-inset-bottom)}}
@media(max-height:500px){${s("dialog")}{top:var(--bss-viewport-top,0);max-height:var(--bss-viewport-height,100dvh)}}
@media(forced-colors:active){${s("item allResults", "[aria-selected=true]")}{forced-color-adjust:none;background:Highlight;color:HighlightText;outline-color:Highlight}${s("item allResults", "[aria-selected=true] *")}{color:HighlightText}${s("dialog")}{border:1px solid CanvasText}${s("card")}{border:1px solid CanvasText}}
@media(prefers-reduced-motion:reduce){${s("panel dialog skeletonBlock")},${s("field", "[data-loading] [data-bitsnap-search-icon=search]")}{animation:none}}
@keyframes bitsnap-search-in{from{opacity:0;transform:translateY(-4px)}}
@keyframes bitsnap-search-show{from{opacity:0}}
@keyframes bitsnap-search-busy{to{opacity:.4}}
`;
