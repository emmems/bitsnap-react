import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import type { CaptchaRequest, CaptchaSolver } from "./attempt";
import type { CourseTexts } from "./texts";
import { CourseError } from "./types";

export type Pending = {
  request: CaptchaRequest;
  theme: "light" | "dark";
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
        const dark =
          root?.closest(".dark") != null ||
          (root?.closest(".light") == null &&
            typeof window.matchMedia === "function" &&
            window.matchMedia("(prefers-color-scheme: dark)").matches);
        const entry: Pending = { request, theme: dark ? "dark" : "light", resolve, reject };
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

  const element = pending ? (
    <Suspense fallback={null}>
      <ChallengeSheet
        key={pending.request.attempt}
        pending={pending}
        texts={texts}
        locale={locale}
        onToken={(token) => settle(pending, { token })}
        onError={(error) => settle(pending, { error })}
      />
    </Suspense>
  ) : null;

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

// The sheet and the Turnstile frame are a separate chunk: most views never need them.
const ChallengeSheet = lazy(
  (): Promise<{ default: (props: ChallengeSheetProps) => ReactNode }> =>
    import("./CourseCaptchaSheet").catch(() => ({ default: Unloaded })),
);
