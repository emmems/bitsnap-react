import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { onColor } from "./contrast.ts";

describe("consent colors", () => {
  it("picks a readable text color for a custom accent", () => {
    assert.equal(onColor("#ffeb3b"), "#111111");
    assert.equal(onColor("#1d4ed8"), "#ffffff");
    assert.equal(onColor("#000"), "#ffffff");
  });
});
