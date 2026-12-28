import { useEffect, useRef, useSyncExternalStore } from "react";

/** The links may still move the form this long after it appeared: nobody sees it, aims and taps sooner. */
const SETTLES_AFTER_MS = 500;

const never = () => () => {};

/**
 * Where the links to the providers go. They are known only after a few
 * requests, so they stand above the form when they are ready at once, and
 * below it when the buyer may already be using it: the form never moves under
 * a finger. Decided once, when they are first shown.
 */
export function useLinksPlace(shown: boolean): "above" | "below" {
  // In a page rendered on the server the form was there before this code.
  const hydrating = useSyncExternalStore(never, () => false, () => true);
  const inUse = useRef(false);
  const appeared = useRef(0);
  const place = useRef<"above" | "below">(undefined);
  if (hydrating) inUse.current = true;

  useEffect(() => {
    appeared.current = performance.now();
    const use = () => {
      inUse.current = true;
    };
    const events = ["pointerdown", "keydown", "input"] as const;
    for (const name of events) window.addEventListener(name, use, { capture: true, passive: true });
    return () => {
      for (const name of events) window.removeEventListener(name, use, { capture: true });
    };
  }, []);

  if (shown) {
    place.current ??=
      inUse.current || performance.now() - appeared.current > SETTLES_AFTER_MS ? "below" : "above";
  }
  return place.current ?? "above";
}
