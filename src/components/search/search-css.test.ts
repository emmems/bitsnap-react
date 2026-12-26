import assert from "node:assert/strict";
import { test } from "node:test";
import { contrastRatio } from "../../consent/core/contrast";
import { resolveSearchAppearance, SEARCH_SLOT_NAMES, SEARCH_TOKEN_VARIABLES } from "./appearance";
import { SEARCH_PALETTES, searchCSS } from "./styles";
import { fillText, formatMinor, resolveSearchTexts } from "./texts";

/** Commas inside `:where(...)` do not split a selector. */
const splitSelectors = (prelude: string) => prelude.split(/,(?![^(]*\))/).map((selector) => selector.trim());

test("every rule is under [data-bitsnap-search], every keyframe has its prefix", () => {
  const source = searchCSS.replace(/@keyframes ([\w-]+)\{(?:[^{}]*\{[^{}]*\})*\}/g, (_, name: string) => {
    assert.match(name, /^bitsnap-search-/);
    return "";
  });
  const preludes = [...source.matchAll(/([^{}]+)\{/g)].map(([, prelude]) => prelude.trim());
  assert.ok(preludes.length > 60);
  for (const prelude of preludes.filter((text) => !text.startsWith("@"))) {
    for (const selector of splitSelectors(prelude)) assert.ok(selector.startsWith("[data-bitsnap-search]"), selector);
  }
});

test("a rule from the class of the root beats every rule for a slot", () => {
  // `.my-search[data-bitsnap-search] [data-bitsnap-search-slot="item"]` counts 3 and the page's sheet comes first.
  const forced = /@media\(forced-colors:active\)\{(?:[^{}]*\{[^{}]*\})*\}/;
  assert.match(searchCSS, forced);
  const preludes = [...searchCSS.replace(forced, "").matchAll(/([^{}]+)\{/g)].map(([, prelude]) => prelude.trim());
  const strong = preludes
    .filter((prelude) => !prelude.startsWith("@"))
    .flatMap(splitSelectors)
    // Icons are no slots, and a closed dialog must stay closed.
    .filter((selector) => !/search-icon[^ ]*$/.test(selector) && !selector.endsWith("dialog:not([open])"))
    .filter((selector) => (selector.replace(/:where\((?:[^()]|\([^()]*(?:\([^()]*\))?[^()]*\))*\)/g, "").match(/\[|:(?!:)[a-z]/g) ?? []).length > 2)
    .filter((selector) => !/::[\w-]+$/.test(selector));
  assert.deepEqual(strong, []);
});

test("the states of a slot come after its plain rules", () => {
  // They are equally strong, so a plain rule further down would take the hover or the choice away.
  const sheet = searchCSS.slice(0, searchCSS.indexOf("@media(pointer:coarse)"));
  const selectors = [...sheet.matchAll(/([^{}]+)\{/g)].map(([, prelude]) => prelude.trim()).filter((prelude) => !prelude.startsWith("@")).flatMap(splitSelectors);
  const last = (test: (selector: string) => boolean) => selectors.findLastIndex(test);
  let states = 0;
  for (const slot of new Set(selectors.flatMap((selector) => /search-slot=(\w+)\](?::where.*)?$/.exec(selector)?.[1] ?? []))) {
    const name = `[data-bitsnap-search-slot=${slot}]`;
    const state = selectors.findIndex((selector) => selector.includes(`${name}:where(`) || (selector.endsWith(name) && selector.includes("[data-unavailable]")));
    if (state < 0) continue;
    states++;
    const plain = last((selector) => selector === `[data-bitsnap-search] ${name}`);
    assert.ok(plain < state, `${slot}: ${selectors[state]} comes before a plain rule`);
  }
  assert.ok(states >= 14, `${states} slots with states`);
});

test("the sheet needs no escaping in server HTML and is balanced", () => {
  assert.doesNotMatch(searchCSS, /["'<>&]/);
  assert.equal(searchCSS.split("{").length, searchCSS.split("}").length);
  assert.doesNotMatch(searchCSS, /undefined|NaN|\[object/);
});

test("every token and public slot is used by the sheet", () => {
  for (const variable of Object.values(SEARCH_TOKEN_VARIABLES)) assert.ok(searchCSS.includes(`var(${variable},`), variable);
  const unstyled = SEARCH_SLOT_NAMES.filter((slot) => !searchCSS.includes(`search-slot=${slot}]`));
  assert.deepEqual(unstyled, ["root"]);
});

test("both palettes meet WCAG AA", () => {
  for (const [theme, colors] of Object.entries(SEARCH_PALETTES)) {
    const least = (color: keyof typeof colors, on: keyof typeof colors, minimum: number) => {
      const ratio = contrastRatio(colors[color], colors[on]);
      assert.ok(ratio >= minimum, `${theme}: ${color} on ${on} is ${ratio.toFixed(2)}, needs ${minimum}`);
    };
    for (const surface of ["background", "surface", "hoverSurface", "activeSurface"] as const) {
      for (const text of ["foreground", "mutedForeground", "accent", "sale"] as const) least(text, surface, 4.5);
    }
    least("controlBorder", "background", 3);
  }
});

test("only the shop's own tokens go inline", () => {
  assert.deepEqual(resolveSearchAppearance().theme, "light");
  const look = resolveSearchAppearance({ theme: "auto", tokens: { radius: "0", accent: undefined } });
  assert.equal(look.theme, "auto");
  assert.deepEqual(look.boundaryStyle, { "--bitsnap-search-radius": "0" });
});

test("texts: Polish by default, English, single changes", () => {
  assert.equal(resolveSearchTexts().products, "Produkty");
  assert.equal(resolveSearchTexts("en-GB").products, "Products");
  assert.equal(resolveSearchTexts("en", { products: "Mugs", pages: undefined }).products, "Mugs");
  assert.equal(resolveSearchTexts("en", { pages: undefined }).pages, "Pages and information");
  assert.deepEqual(Object.keys(resolveSearchTexts("en")).sort(), Object.keys(resolveSearchTexts("pl")).sort());
  assert.equal(fillText("{a} {b}", { a: "$&" }), "$& {b}");
});

test("money with the decimals of its currency, whatever the locale", () => {
  const plain = (...args: Parameters<typeof formatMinor>) => formatMinor(...args).replace(/\s/g, " ");
  assert.equal(plain(4900, "PLN"), "49,00 zł");
  assert.equal(plain(4999, "EUR", "en"), "€49.99");
  assert.equal(plain(1500, "JPY", "en"), "¥1,500");
  assert.equal(plain(1500, "KWD", "en"), "KWD 1.500");
  assert.equal(plain(4900, "PLN", "not a locale"), "49,00 zł");
  assert.equal(plain(4900, "??"), "49.00 ??");
});
