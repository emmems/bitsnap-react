import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { SHOP_TESTIMONIALS_THEME_PRESETS, SHOP_TESTIMONIALS_TOKEN_VARIABLES } from "./appearance.ts";

// Tests run from the package root (`node --test .test-dist/...`).
const CSS_PATH = resolve(process.cwd(), "src/components/testimonials/testimonials.css");

/** Selectors of every style rule (outside `@keyframes`). */
function selectors(css: string): string[] {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const result: string[] = [];
  const stack: string[] = [];
  let buffer = "";
  for (const char of source) {
    if (char === "{") {
      const prelude = buffer.trim();
      const inKeyframes = stack.some((p) => p.startsWith("@keyframes"));
      if (!prelude.startsWith("@") && !inKeyframes) {
        result.push(...prelude.split(",").map((s) => s.trim()));
      }
      stack.push(prelude);
      buffer = "";
    } else if (char === "}") {
      stack.pop();
      buffer = "";
    } else if (char === ";") {
      buffer = "";
    } else {
      buffer += char;
    }
  }
  assert.equal(stack.length, 0, "unbalanced braces");
  return result;
}

describe("testimonials.css", () => {
  const css = readFileSync(CSS_PATH, "utf8");

  it("scopes every rule to the widget", () => {
    const all = selectors(css);
    assert.ok(all.length > 20);
    for (const selector of all) {
      assert.ok(selector.startsWith("[data-bitsnap-testimonials"), `unscoped selector: ${selector}`);
    }
  });

  it("is not layered and uses no rem or Tailwind theme variables", () => {
    const code = css.replace(/\/\*[\s\S]*?\*\//g, "");
    assert.doesNotMatch(code, /@layer/);
    assert.doesNotMatch(code, /\d+(\.\d+)?rem\b/);
    assert.doesNotMatch(code, /var\(--(color|spacing|tw)-/);
  });

  it("reads only token variables the appearance API writes", () => {
    const known = new Set<string>(Object.values(SHOP_TESTIMONIALS_TOKEN_VARIABLES));
    for (const [, name] of css.matchAll(/var\((--bitsnap-testimonials-[a-z-]+)/g)) {
      assert.ok(known.has(name), `unknown variable ${name}`);
    }
  });

  it("keeps the stars as wide as their content inside the column-flex card", () => {
    // Stretched stars make the fill (a % of the box) cover all five stars: 4★ looks like 5★.
    const code = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const rule = /\[data-bitsnap-testimonials\] \.bst-stars \{([^}]*)\}/.exec(code);
    assert.ok(rule, "missing .bst-stars rule");
    const body = rule[1] ?? "";
    assert.match(body, /align-self:\s*flex-start;/);
    assert.match(body, /width:\s*max-content;/);
    assert.match(body, /display:\s*inline-flex;/);
  });

  it("presets of both themes set the same tokens", () => {
    assert.deepEqual(
      Object.keys(SHOP_TESTIMONIALS_THEME_PRESETS.light).sort(),
      Object.keys(SHOP_TESTIMONIALS_THEME_PRESETS.dark).sort(),
    );
  });
});
