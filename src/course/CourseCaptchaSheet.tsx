import { ShieldCheck, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { TurnstileChallenge } from "../captcha/TurnstileChallenge";
import { cn } from "../lib/utils";
import { Button } from "../ui/button";
import { readAccent } from "./accent-names";
import type { ChallengeSheetProps } from "./CourseCaptcha";
import { courseText } from "./texts";
import { lockScroll } from "./scroll-lock";
import { CourseError } from "./types";
import { HAIRLINE, MUTED } from "./ui";

/** The page never answered (blocked, offline) and nobody has to click: give up. */
const SILENT_TIMEOUT_MS = 20_000;

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), iframe, [tabindex]:not([tabindex="-1"])';

/**
 * One `lms_test_start` challenge: no space while Turnstile decides on its
 * own, a sheet with the widget when the learner has to click. A challenge
 * started ahead (focus on a question) that needs a click waits, hidden, until
 * an answer waits for it (`request.needed`): tabbing through a lesson never
 * opens a dialog. It is the same challenge, so there is never a second one.
 * A separate chunk: most course views never run a challenge.
 */
export default function ChallengeSheet({
  pending,
  texts,
  locale,
  onToken,
  onError,
}: ChallengeSheetProps) {
  // Turnstile asks for a click.
  const [clickNeeded, setClickNeeded] = useState(false);
  // An answer waits for this challenge (not only a prepare on focus).
  const [wanted, setWanted] = useState(false);
  const interactive = clickNeeded && wanted;
  const titleId = `course-captcha-${pending.request.attempt}`;
  const bodyId = `${titleId}-body`;
  const sheetRef = useRef<HTMLDivElement>(null);
  // Portalled out of the course root: its brand colours come along.
  const [accent] = useState(() => readAccent(pending.root));
  const returnFocus = useRef<Element | null>(null);

  useEffect(() => {
    let live = true;
    void (pending.request.needed ?? Promise.resolve()).then(() => {
      if (live) setWanted(true);
    });
    return () => {
      live = false;
    };
  }, [pending.request]);

  // Nothing came back and nobody has to click: the page cannot run here.
  useEffect(() => {
    if (clickNeeded) return;
    const timer = window.setTimeout(
      () => onError(new CourseError("unavailable", "challenge timed out")),
      SILENT_TIMEOUT_MS,
    );
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clickNeeded]);

  useEffect(() => {
    if (!interactive) return;
    returnFocus.current = document.activeElement;
    sheetRef.current?.focus({ preventScroll: true });
    return () => {
      if (returnFocus.current instanceof HTMLElement) returnFocus.current.focus({ preventScroll: true });
    };
  }, [interactive]);

  const cancel = () => onError(new CourseError("captcha_invalid", "dismissed"));
  const cancelRef = useRef(cancel);
  cancelRef.current = cancel;

  // Escape closes, Tab stays inside the dialog (the Turnstile frame is
  // cross-origin: its own keys are its business), and the page behind does not
  // scroll while the sheet is up. The keys are taken in the capture phase and
  // stop there: the sheet is on top, so Escape closes only the sheet and never
  // the outline drawer under it, and the drawer's Tab trap never pulls focus.
  useEffect(() => {
    if (!interactive) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        cancelRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      event.stopImmediatePropagation();
      const sheet = sheetRef.current;
      if (!sheet) return;
      const items = [...sheet.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const active = document.activeElement;
      const first = items[0];
      const last = items[items.length - 1];
      if (first == null || last == null) {
        event.preventDefault();
        sheet.focus({ preventScroll: true });
      } else if (!sheet.contains(active) || active === sheet) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus({ preventScroll: true });
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };
    document.addEventListener("keydown", onKeyDown, { capture: true });
    const unlock = lockScroll();
    return () => {
      document.removeEventListener("keydown", onKeyDown, { capture: true });
      unlock();
    };
  }, [interactive]);

  return (
    <div
      data-course-captcha={interactive ? "interactive" : "silent"}
      style={accent}
      className={interactive ? "fixed inset-0 z-50" : "pointer-events-none fixed bottom-0 left-0 h-0 w-full overflow-hidden"}
    >
      {interactive && (
        <div
          aria-hidden
          className="absolute inset-0 bg-neutral-950/50 animate-in fade-in-0 motion-reduce:animate-none"
          onClick={cancel}
        />
      )}
      <div
        ref={sheetRef}
        role={interactive ? "dialog" : undefined}
        aria-modal={interactive || undefined}
        aria-labelledby={interactive ? titleId : undefined}
        aria-describedby={interactive ? bodyId : undefined}
        tabIndex={interactive ? -1 : undefined}
        className={
          interactive
            ? cn(
                "absolute inset-x-0 bottom-0 flex max-h-[calc(100dvh-16px)] flex-col gap-4 overflow-y-auto overscroll-contain rounded-t-2xl border-t bg-white px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-neutral-900 outline-none dark:bg-neutral-900 dark:text-neutral-50",
                "sm:inset-x-auto sm:bottom-auto sm:top-1/2 sm:left-1/2 sm:w-[26rem] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl sm:border sm:p-6",
                "animate-in slide-in-from-bottom-6 duration-300 ease-out motion-reduce:animate-none sm:slide-in-from-bottom-0 sm:fade-in-0",
                HAIRLINE,
              )
            : undefined
        }
      >
        {interactive && (
          <div className="flex items-start gap-3">
            <span
              aria-hidden
              className="flex size-10 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200"
            >
              <ShieldCheck className="size-5" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <h2 id={titleId} className="text-base font-semibold tracking-tight">
                {courseText(texts, "captchaTitle")}
              </h2>
              <p id={bodyId} className={cn("text-sm leading-relaxed", MUTED)}>
                {courseText(texts, "captchaBody")}
              </p>
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="-mt-1 -mr-2 size-11 shrink-0"
              aria-label={courseText(texts, "close")}
              data-course-captcha-close
              onClick={cancel}
            >
              <X aria-hidden />
            </Button>
          </div>
        )}
        <TurnstileChallenge
          action="lms_test_start"
          interactionOnly
          locale={locale}
          theme={pending.theme}
          formContext={pending.request.captchaContext}
          attempt={pending.request.attempt}
          onInteractive={() => setClickNeeded(true)}
          onToken={(token) =>
            token === ""
              ? onError(new CourseError("captcha_invalid", "challenge disabled"))
              : onToken(token)
          }
          onFailure={() => onError(new CourseError("captcha_invalid"))}
        />
      </div>
    </div>
  );
}
