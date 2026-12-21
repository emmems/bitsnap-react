import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { accentVars } from "./accent.ts";
import { ACCENT_VAR_NAMES } from "./accent-names.ts";

describe("accentVars", () => {
  it("sets nothing without a brand color", () => {
    assert.deepEqual(accentVars(undefined), {});
    assert.deepEqual(accentVars({}), {});
  });

  it("derives readable foregrounds and mirrors the brand for dark mode", () => {
    assert.deepEqual(accentVars({ brand: "#ffffff" }), {
      "--course-accent": "#ffffff",
      "--course-accent-fg": "#18181b",
      // White on the white surface fails the guard: lines use the text colour.
      "--course-accent-line": "#171717",
      "--course-accent-dark": "#ffffff",
      "--course-accent-dark-fg": "#18181b",
      "--course-accent-dark-line": "#ffffff",
    });
  });

  it("uses brandDark for dark mode", () => {
    const vars = accentVars({ brand: "#000000", brandDark: "#ffffff" }) as Record<
      string,
      string
    >;
    assert.equal(vars["--course-accent-fg"], "#ffffff");
    assert.equal(vars["--course-accent-dark"], "#ffffff");
    assert.equal(vars["--course-accent-dark-fg"], "#18181b");
  });

  it("guards the dark line colour of a brand too dark for the dark surface", () => {
    const vars = accentVars({ brand: "#1e3a8a" }) as Record<string, string>;
    assert.equal(vars["--course-accent-line"], "#1e3a8a");
    // The fill keeps the brand (with a computed foreground) ...
    assert.equal(vars["--course-accent-dark"], "#1e3a8a");
    // ... but thin lines in dark mode fall back to the text colour.
    assert.equal(vars["--course-accent-dark-line"], "#fafafa");
  });

  it("leaves the foreground out for colors it cannot parse", () => {
    const vars = accentVars({ brand: "hotpink" }) as Record<string, string>;
    assert.equal(vars["--course-accent"], "hotpink");
    assert.equal("--course-accent-fg" in vars, false);
    assert.equal("--course-accent-line" in vars, false);
  });
});

describe("ACCENT_VAR_NAMES", { timeout: 10_000 }, () => {
  it("lists every variable accentVars sets, so the portalled Turnstile sheet copies them all", () => {
    for (const colors of [{ brand: "#1e3a8a" }, { brand: "#ffffff", brandDark: "#0a0a0a" }, { brand: "hotpink" }]) {
      for (const name of Object.keys(accentVars(colors))) {
        assert.ok(ACCENT_VAR_NAMES.includes(name), `${name} is listed`);
      }
    }
  });
});
