import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatAverageRating, formatReviewCount, formatReviewDate } from "./format.ts";
import { resolveShopTestimonialsTexts, SHOP_TESTIMONIALS_TEXT_TABLES } from "./texts.ts";

describe("ShopTestimonials texts", () => {
  it("has the same keys in both languages", () => {
    assert.deepEqual(
      Object.keys(SHOP_TESTIMONIALS_TEXT_TABLES.en).sort(),
      Object.keys(SHOP_TESTIMONIALS_TEXT_TABLES.pl).sort(),
    );
  });

  it("is Polish by default and English for any en locale; overrides win", () => {
    assert.equal(resolveShopTestimonialsTexts("pl").anonymous, "Anonim");
    assert.equal(resolveShopTestimonialsTexts("de-DE").showMore, "Pokaż więcej");
    assert.equal(resolveShopTestimonialsTexts("en-GB").verifiedPurchase, "Verified purchase");
    assert.equal(resolveShopTestimonialsTexts("en", { showMore: "More" }).showMore, "More");
  });

  it("uses Polish plural forms and English one/other", () => {
    const pl = resolveShopTestimonialsTexts("pl");
    assert.equal(formatReviewCount(1, "pl", pl), "1 opinia");
    assert.equal(formatReviewCount(3, "pl", pl), "3 opinie");
    assert.equal(formatReviewCount(5, "pl", pl), "5 opinii");
    assert.equal(formatReviewCount(22, "pl", pl), "22 opinie");
    assert.equal(formatReviewCount(12, "pl", pl), "12 opinii");
    const en = resolveShopTestimonialsTexts("en");
    assert.equal(formatReviewCount(1, "en", en), "1 review");
    assert.equal(formatReviewCount(2, "en", en), "2 reviews");
  });

  it("formats the average with one decimal and the date in UTC for the locale", () => {
    assert.equal(formatAverageRating(4.75, "pl"), "4,8");
    assert.equal(formatAverageRating(4, "en"), "4.0");
    assert.equal(formatReviewDate("2026-12-11T23:30:00.000Z", "pl"), "11 grudnia 2026");
    assert.equal(formatReviewDate("2026-12-11T23:30:00.000Z", "en"), "December 11, 2026");
    assert.equal(formatReviewDate("not a date", "pl"), "");
    assert.equal(formatAverageRating(4.5, "xx-invalid-@"), "4,5");
  });
});
