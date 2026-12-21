import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { JSDOM } from "jsdom";
import { lockScroll } from "./scroll-lock.ts";

const dom = new JSDOM("<!doctype html><body></body>");
Object.assign(globalThis, { document: dom.window.document });

describe("shared scroll lock", { timeout: 10_000 }, () => {
  for (const order of ["first opened closes first", "last opened closes first"] as const) {
    it(`restores the page's overflow whichever overlay closes first (${order})`, () => {
      const body = dom.window.document.body;
      body.style.overflow = "auto";
      const drawer = lockScroll();
      const sheet = lockScroll();
      assert.equal(body.style.overflow, "hidden");
      const [first, second] = order === "first opened closes first" ? [drawer, sheet] : [sheet, drawer];
      first();
      assert.equal(body.style.overflow, "hidden", "one overlay is still open");
      first();
      assert.equal(body.style.overflow, "hidden", "a second unlock of the same lock counts once");
      second();
      assert.equal(body.style.overflow, "auto", "the page's own value comes back");
    });
  }
});
