import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatGoogleReviewCount, GOOGLE_REVIEWS_TEXT_TABLES, resolveGoogleReviewsTexts } from "./texts.ts";

describe("GoogleReviews texts", () => {
  it("has the same keys in both languages", () => {
    assert.deepEqual(
      Object.keys(GOOGLE_REVIEWS_TEXT_TABLES.en).sort(),
      Object.keys(GOOGLE_REVIEWS_TEXT_TABLES.pl).sort(),
    );
  });

  it("is Polish by default and English for any en locale; overrides win", () => {
    assert.equal(resolveGoogleReviewsTexts("pl").heading, "Opinie z Google");
    assert.equal(resolveGoogleReviewsTexts("de-DE").mapsLink, "Zobacz w Google");
    assert.equal(resolveGoogleReviewsTexts("en-GB").heading, "Google reviews");
    assert.equal(resolveGoogleReviewsTexts("en").mapsLink, "View on Google");
    assert.equal(resolveGoogleReviewsTexts("pl").ownerReply, "Odpowiedź właściciela");
    assert.equal(resolveGoogleReviewsTexts("en", { anonymous: "Someone" }).anonymous, "Someone");
  });

  it("uses Polish plural forms and English one/other", () => {
    const pl = resolveGoogleReviewsTexts("pl");
    assert.equal(formatGoogleReviewCount(1, "pl", pl), "1 opinia w Google");
    assert.equal(formatGoogleReviewCount(3, "pl", pl), "3 opinie w Google");
    assert.equal(formatGoogleReviewCount(5, "pl", pl), "5 opinii w Google");
    assert.equal(formatGoogleReviewCount(12, "pl", pl), "12 opinii w Google");
    assert.equal(formatGoogleReviewCount(22, "pl", pl), "22 opinie w Google");
    assert.equal(formatGoogleReviewCount(123, "pl", pl), "123 opinie w Google");
    assert.equal(formatGoogleReviewCount(0, "pl", pl), "0 opinii w Google");
    const en = resolveGoogleReviewsTexts("en");
    assert.equal(formatGoogleReviewCount(1, "en", en), "1 review on Google");
    assert.equal(formatGoogleReviewCount(1234, "en", en), "1,234 reviews on Google");
  });
});
