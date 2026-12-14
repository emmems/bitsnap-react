import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { GOOGLE_REVIEWS_THEME_PRESETS, GOOGLE_REVIEWS_TOKEN_VARIABLES } from "./appearance.ts";

// Tests run from the package root (`node --test .test-dist/...`).
const CSS_PATH = resolve(process.cwd(), "src/components/google-reviews/google-reviews.css");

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

describe("google-reviews.css", () => {
  const css = readFileSync(CSS_PATH, "utf8");
  const code = css.replace(/\/\*[\s\S]*?\*\//g, "");

  it("scopes every rule to the widget", () => {
    const all = selectors(css);
    assert.ok(all.length > 20);
    for (const selector of all) {
      assert.ok(selector.startsWith("[data-bitsnap-google-reviews"), `unscoped selector: ${selector}`);
    }
  });

  it("is not layered and uses no rem or Tailwind theme variables", () => {
    assert.doesNotMatch(code, /@layer/);
    assert.doesNotMatch(code, /\d+(\.\d+)?rem\b/);
    assert.doesNotMatch(code, /var\(--(color|spacing|tw)-/);
  });

  it("reads only token variables the appearance API writes", () => {
    const known = new Set<string>(Object.values(GOOGLE_REVIEWS_TOKEN_VARIABLES));
    for (const [, name] of css.matchAll(/var\((--bitsnap-google-reviews-[a-z-]+)/g)) {
      assert.ok(known.has(name), `unknown variable ${name}`);
    }
  });

  it("keeps the stars as wide as their content inside the column-flex card", () => {
    const rule = /\[data-bitsnap-google-reviews\] \.bgr-stars \{([^}]*)\}/.exec(code);
    assert.ok(rule, "missing .bgr-stars rule");
    const body = rule[1] ?? "";
    assert.match(body, /align-self:\s*flex-start;/);
    assert.match(body, /width:\s*max-content;/);
    assert.match(body, /display:\s*inline-flex;/);
  });

  it("gives the link a visible focus ring", () => {
    assert.match(code, /\.bgr-link:focus-visible \{[^}]*outline:\s*2px solid/);
  });

  it("presets of both themes set the same tokens", () => {
    assert.deepEqual(
      Object.keys(GOOGLE_REVIEWS_THEME_PRESETS.light).sort(),
      Object.keys(GOOGLE_REVIEWS_THEME_PRESETS.dark).sort(),
    );
  });
});
