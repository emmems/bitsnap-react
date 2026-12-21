import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  COURSE_TEXT_TABLES,
  checkMinutes,
  courseText,
  getCourseTexts,
  pluralForm,
  questionCountText,
  type CourseTexts,
} from "./texts.ts";

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();
}

describe("course texts", () => {
  it("has the same keys and placeholders in Polish and English", () => {
    assert.deepEqual(
      Object.keys(COURSE_TEXT_TABLES.pl).sort(),
      Object.keys(COURSE_TEXT_TABLES.en).sort(),
    );
    for (const key of Object.keys(COURSE_TEXT_TABLES.pl) as Array<
      keyof typeof COURSE_TEXT_TABLES.pl
    >) {
      assert.deepEqual(
        placeholders(COURSE_TEXT_TABLES.pl[key]),
        placeholders(COURSE_TEXT_TABLES.en[key]),
        key,
      );
      assert.notEqual(COURSE_TEXT_TABLES.pl[key].trim(), "", key);
    }
  });

  it("picks the language by locale and applies overrides", () => {
    assert.equal(getCourseTexts(undefined, "en-US").previewBadge, "Preview");
    assert.equal(getCourseTexts(undefined, "pl-PL").previewBadge, "Podgląd");
    assert.equal(getCourseTexts(undefined, "de-DE").previewBadge, "Podgląd");
    assert.equal(
      getCourseTexts({ previewBadge: "Draft" }, "pl-PL").previewBadge,
      "Draft",
    );
  });

  it("has the strings of the player shell, overview and tests in both languages", () => {
    const keys = [
      "courseOverview",
      "hideOutline",
      "showOutline",
      "theaterMode",
      "outlineButton",
      "progressCompact",
      "previewNote",
      "previewQuestionsNote",
      "goToTest",
      "ratingTab",
      "completeAndNext",
      "nextLesson",
      "resumeFrom",
      "hubStart",
      "hubContinue",
      "hubSolveTest",
      "testChipThreshold",
      "testChipRequired",
      "testContinue",
    ] as const;
    for (const key of keys) {
      assert.ok(COURSE_TEXT_TABLES.pl[key], `pl ${key}`);
      assert.ok(COURSE_TEXT_TABLES.en[key], `en ${key}`);
    }
    assert.equal(getCourseTexts(undefined, "pl").completeAndNext, "Ukończ i przejdź dalej");
    assert.equal(getCourseTexts(undefined, "pl").descriptionTab, "Treść");
    assert.equal(getCourseTexts(undefined, "en").goToTest, "Go to the test: {test}");
  });

  it("fills a string missing from an older complete texts object", () => {
    const old = { ...getCourseTexts(undefined, "en") } as CourseTexts;
    delete old.completeAndNext;
    assert.equal(courseText(old, "completeAndNext"), "Ukończ i przejdź dalej");
    assert.equal(courseText(old, "back"), "Back");
  });

  it("uses the Polish plural forms of the question count", () => {
    const pl = getCourseTexts(undefined, "pl");
    const forms: Array<[number, string]> = [
      [1, "1 pytanie"],
      [2, "2 pytania"],
      [3, "3 pytania"],
      [4, "4 pytania"],
      [5, "5 pytań"],
      [11, "11 pytań"],
      [12, "12 pytań"],
      [14, "14 pytań"],
      [21, "21 pytań"],
      [22, "22 pytania"],
      [25, "25 pytań"],
      [0, "0 pytań"],
    ];
    for (const [count, text] of forms) {
      assert.equal(questionCountText(pl, count), text, String(count));
    }
    assert.equal(pluralForm(104), "few");
    assert.equal(pluralForm(112), "many");
    const en = getCourseTexts(undefined, "en");
    assert.equal(questionCountText(en, 1), "1 question");
    assert.equal(questionCountText(en, 3), "3 questions");
    assert.equal(questionCountText(en, 5), "5 questions");
  });

  it("estimates about a minute for a short check", () => {
    assert.equal(checkMinutes(1), 1);
    assert.equal(checkMinutes(4), 1);
    assert.equal(checkMinutes(8), 2);
    assert.equal(fillTemplateLike(getCourseTexts(undefined, "pl").checkDuration!, 1), "ok. 1 min");
  });
});

function fillTemplateLike(template: string, minutes: number): string {
  return template.replace("{minutes}", String(minutes));
}
