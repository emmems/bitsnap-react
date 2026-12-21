/**
 * Every variable `accentVars` (./accent) can set. The Turnstile sheet is
 * portalled out of the course root, so it copies these from the root and the
 * brand colours carry over. Imported by the sheet chunk only (it is lazy, so
 * this stays out of the course's static JS); `accent.test.ts` checks the list
 * against `accentVars`.
 */
export const ACCENT_VAR_NAMES = [
  "--course-accent",
  "--course-accent-fg",
  "--course-accent-line",
  "--course-accent-dark",
  "--course-accent-dark-fg",
  "--course-accent-dark-line",
];

/**
 * The accent variables in effect on the course root: its inline style (where
 * `accentVars` puts them) or, failing that, what it inherits from the host.
 */
export function readAccent(root: HTMLElement | undefined): Record<string, string> {
  const vars: Record<string, string> = {};
  if (!root) return vars;
  const computed = root.ownerDocument.defaultView!.getComputedStyle(root);
  for (const name of ACCENT_VAR_NAMES) {
    const value = (root.style.getPropertyValue(name) || computed.getPropertyValue(name)).trim();
    if (value) vars[name] = value;
  }
  return vars;
}
