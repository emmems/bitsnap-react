import { createPortal } from "react-dom";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { cn } from "../lib/utils";
import type { CaptchaRequest, CaptchaSolver } from "./attempt";
import type { CourseTexts } from "./texts";
import { CourseError } from "./types";

export type Pending = {
  request: CaptchaRequest;
  theme: "light" | "dark";
  /** The course root: the portalled sheet copies its accent variables. */
  root?: HTMLElement;
  resolve: (token: string) => void;
  reject: (error: unknown) => void;
};

/**
 * The web `CaptchaSolver`: frames `/challenge?action=lms_test_start` with
 * `TurnstileChallenge` (interaction-only). The iframe takes no space while
 * Turnstile decides on its own; when the learner has to click, a sheet opens
 * with the widget. `element` has to be rendered once inside the course view.
 */
export function useWebCaptchaSolver({
  texts,
  locale,
  rootRef,
}: {
  texts: CourseTexts;
  locale?: string;
  /** The course root: its `.dark` ancestor picks the widget theme. */
  rootRef: RefObject<HTMLElement | null>;
}): { solver: CaptchaSolver; element: ReactNode } {
  const [pending, setPending] = useState<Pending>();
  const queue = useRef<Pending[]>([]);
  const current = useRef<Pending | undefined>(undefined);

  const advance = useCallback(() => {
    current.current = queue.current.shift();
    setPending(current.current);
  }, []);

  const settle = useCallback(
    (entry: Pending, outcome: { token: string } | { error: unknown }) => {
      if ("token" in outcome) entry.resolve(outcome.token);
      else entry.reject(outcome.error);
      if (current.current === entry) advance();
      else queue.current = queue.current.filter((other) => other !== entry);
    },
    [advance],
  );

  const solver = useCallback<CaptchaSolver>(
    (request) =>
      new Promise<string>((resolve, reject) => {
        if (request.signal.aborted) {
          reject(new CourseError("captcha_invalid", "aborted"));
          return;
        }
        const root = rootRef.current;
        // The same signal as the sheet's `dark:` classes (`.dark *`), never the OS setting.
        const dark = root?.closest(".dark") != null;
        const entry: Pending = {
          request,
          theme: dark ? "dark" : "light",
          root: root ?? undefined,
          resolve,
          reject,
        };
        request.signal.addEventListener(
          "abort",
          () => settle(entry, { error: new CourseError("captcha_invalid", "aborted") }),
          { once: true },
        );
        queue.current.push(entry);
        if (current.current == null) advance();
      }),
    [advance, rootRef, settle],
  );

  // Portalled to the body, so no transformed or clipping ancestor of the course
  // traps the fixed sheet. The library's CSS applies only under `.bitsnap-react`
  // (Tailwind utilities, theme variables, the `dark:` variant), so the portal's
  // own wrapper carries that scope: `.bitsnap-react`, and inside it the
  // `.dark` ancestor (theme variables are `.bitsnap-react .dark`, a
  // descendant); the sheet copies the course root's accent variables
  // (`readAccent`, in its lazy chunk). The wrapper exists only while a
  // challenge is pending and is removed with it; nothing touches `document`
  // before that, so the server render is empty.
  const element =
    pending && typeof document !== "undefined"
      ? createPortal(
          <div
            data-bitsnap-course-layer=""
            className={cn("bitsnap-react", pending.theme === "dark" && "dark")}
          >
            <div className={cn("font-inter", pending.theme === "dark" && "dark")}>
              <ChallengeSlot
                key={pending.request.attempt}
                pending={pending}
                texts={texts}
                locale={locale}
                onToken={(token) => settle(pending, { token })}
                onError={(error) => settle(pending, { error })}
              />
            </div>
          </div>,
          document.body,
        )
      : null;

  return { solver, element };
}

export type ChallengeSheetProps = {
  pending: Pending;
  texts: CourseTexts;
  locale?: string;
  onToken: (token: string) => void;
  onError: (error: unknown) => void;
};

/** The chunk did not load (offline, a stale deploy): the challenge cannot run here. */
function Unloaded({ onError }: ChallengeSheetProps) {
  useEffect(() => {
    onError(new CourseError("unavailable", "challenge chunk failed to load"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

type SheetComponent = (props: ChallengeSheetProps) => ReactNode;

// The sheet and the Turnstile frame are a separate chunk: most views never need
// them. The import promise lives here, not in `React.lazy`, because `lazy`
// caches a failure for good: a failed import is forgotten, so the next
// challenge tries the chunk again.
let sheetLoader: () => Promise<{ default: SheetComponent }> = () => import("./CourseCaptchaSheet");
let sheetImport: Promise<SheetComponent | null> | undefined;
let loadedSheet: SheetComponent | undefined;

function loadSheet(): Promise<SheetComponent | null> {
  sheetImport ??= sheetLoader().then(
    (module) => (loadedSheet = module.default),
    () => {
      sheetImport = undefined;
      return null;
    },
  );
  return sheetImport;
}

/** Test seam: replaces how the sheet chunk is imported and forgets what was loaded. */
export function setSheetLoader(loader?: () => Promise<{ default: SheetComponent }>) {
  sheetLoader = loader ?? (() => import("./CourseCaptchaSheet"));
  sheetImport = undefined;
  loadedSheet = undefined;
}

/** Loads the sheet chunk for this challenge; `null` (failed) fails the challenge. */
function ChallengeSlot(props: ChallengeSheetProps) {
  const [Sheet, setSheet] = useState<SheetComponent | null | undefined>(() => loadedSheet);
  useEffect(() => {
    if (Sheet !== undefined) return;
    let live = true;
    void loadSheet().then((component) => {
      if (live) setSheet(() => component);
    });
    return () => {
      live = false;
    };
  }, [Sheet]);
  if (Sheet === undefined) return null;
  if (Sheet === null) return <Unloaded {...props} />;
  return <Sheet {...props} />;
}
