/**
 * The screen-reader counter of the open task's field (since 1.49.0). Its own
 * module: only the lazily loaded field uses it, so the course entry (which
 * imports `open-rules.ts` for the card) does not carry it. DOM-free:
 * exported from `bitsnap-react/course-core` too.
 */

/** Characters left at which the screen reader hears the count: once each. */
const SR_LEFT_STEPS = [50, 10] as const;

/**
 * What the polite live region says: the step the text has reached (50 left,
 * 10 left, full), or nothing. It changes only when a step is crossed, so a
 * screen reader hears it once per step, not on every key. Steps at or above
 * the cap are skipped (a short field would start "near" its end).
 */
export function counterAnnouncement(
  count: number,
  max: number,
  texts: { openCounterLeft: string; openCounterFull: string },
): string {
  const left = max - count;
  if (left <= 0) return texts.openCounterFull.replace("{max}", String(max));
  let step: number | undefined;
  for (const value of SR_LEFT_STEPS) if (value < max && left <= value) step = value;
  return step == null ? "" : texts.openCounterLeft.replace("{count}", String(step));
}
