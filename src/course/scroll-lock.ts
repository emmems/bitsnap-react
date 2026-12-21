/**
 * One counted lock on the page's scroll, shared by every overlay of the
 * course view (the outline drawer, the security check sheet). The first lock
 * saves `body.style.overflow` and hides it; the last unlock puts the saved
 * value back. So overlays can close in any order and the page always scrolls
 * again once none is open. `unlock` is idempotent.
 */
let locks = 0;
let saved = "";

export function lockScroll(): () => void {
  if (typeof document === "undefined") return () => {};
  const body = document.body;
  if (locks === 0) {
    saved = body.style.overflow;
    body.style.overflow = "hidden";
  }
  locks += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    locks -= 1;
    if (locks === 0) body.style.overflow = saved;
  };
}
