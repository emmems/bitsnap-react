import {
  ArrowRight,
  Check,
  ChevronLeft,
  Clock,
  Download,
  History,
  ListChecks,
  Paperclip,
} from "lucide-react";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import { cn } from "../lib/utils";
import { Button } from "../ui/button";
import { useCourseTrack } from "./analytics";
import { useCourseView } from "./context";
import {
  fileExtension,
  fillTemplate,
  formatBytes,
  formatDuration,
  isPlaybackComplete,
  resumePosition,
} from "./logic";
import {
  LessonCheckCard,
  LessonCheckRunner,
  checkSummaryText,
  type CheckNext,
  type CheckSubmitted,
} from "./LessonCheck";
import { LessonQuestions, LessonRatingBox } from "./LessonSocial";
import { InlineQuestion } from "./InlineQuestion";
import { dedupePlacements } from "./inline";
import { sanitizeLessonHtml } from "./sanitize";
import { answerPromptText, courseText } from "./texts";
import type {
  OpenAnswerStatus,
  Course,
  CourseItem,
  ItemRef,
  Lesson,
  LessonCheck,
  LessonSegment,
  ProgressSaved,
  TestResult,
} from "./types";
import { useInlineCheck } from "./useInlineCheck";
import {
  ACCENT_BORDER,
  ACCENT_BUTTON,
  CARD,
  HAIRLINE,
  MUTED,
  ToggleSwitch,
  errorMessage,
  useObservedHeight,
} from "./ui";
import { VideoPlayer, type PlaybackReport } from "./VideoPlayer";

/** Reading typography of the lesson text: a 68ch measure and quiet rules. */
export const PROSE = cn(
  "bitsnap-course-html max-w-[68ch] text-base leading-relaxed break-words text-neutral-800 dark:text-neutral-200",
  "[&>:first-child]:mt-0 [&_p]:my-4 [&_a]:underline [&_a]:underline-offset-2",
  "[&_h1]:mt-10 [&_h1]:mb-3 [&_h1]:text-2xl [&_h1]:font-semibold [&_h1]:tracking-tight",
  "[&_h2]:mt-8 [&_h2]:mb-3 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:tracking-tight",
  "[&_h3]:mt-6 [&_h3]:mb-2 [&_h3]:text-lg [&_h3]:font-semibold",
  "[&_ul]:my-4 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-4 [&_ol]:list-decimal [&_ol]:pl-6 [&_li]:my-1.5 [&_li]:pl-1",
  "[&_blockquote]:my-6 [&_blockquote]:border-l-2 [&_blockquote]:border-neutral-300 [&_blockquote]:pl-4 [&_blockquote]:text-neutral-600 dark:[&_blockquote]:border-neutral-700 dark:[&_blockquote]:text-neutral-300",
  "[&_code]:rounded [&_code]:bg-neutral-100 [&_code]:px-1 [&_code]:py-0.5 [&_code]:text-[0.9em] dark:[&_code]:bg-neutral-800",
  "[&_pre]:my-6 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:border [&_pre]:border-neutral-200 [&_pre]:bg-neutral-50 [&_pre]:p-4 [&_pre]:text-sm dark:[&_pre]:border-neutral-800 dark:[&_pre]:bg-neutral-950 [&_pre_code]:bg-transparent [&_pre_code]:p-0",
  "[&_hr]:my-8 [&_hr]:border-neutral-200 dark:[&_hr]:border-neutral-800",
  "[&_img]:my-6 [&_img]:h-auto [&_img]:max-w-full [&_img]:rounded-lg",
  "[&_table]:my-6 [&_table]:block [&_table]:max-w-full [&_table]:overflow-x-auto [&_table]:text-sm",
  "[&_th]:border-b [&_th]:border-neutral-200 [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_th]:font-semibold dark:[&_th]:border-neutral-800",
  "[&_td]:border-b [&_td]:border-neutral-200 [&_td]:px-3 [&_td]:py-2 dark:[&_td]:border-neutral-800",
);

const noSubscription = () => () => {};
const notHydrating = () => false;
/** True in a server render and in the hydration that follows it. */
const isHydrating = () => true;

type LessonPaneProps = {
  lesson: Lesson;
  nextItem?: CourseItem;
  /** 1-based place of the lesson among the lessons of the course. */
  position?: number;
  courseType: Course["type"];
  /** Previous / next item taken from the course structure. */
  prev?: ItemRef;
  next?: ItemRef;
  autoplay: boolean;
  onAutoplayChange: (value: boolean) => void;
  /** Start playing right away (the viewer came from autoplay). */
  startPlaying: boolean;
  onNavigate: (ref: ItemRef) => void;
  onProgressSaved: (lessonId: string, saved: ProgressSaved) => void;
  onEnded: () => void;
  /** Ask for a fresh lesson (signed URLs expired). */
  onUrlsExpired: () => void;
};

type TabId = "content" | "files" | "questions" | "rating";

// The progress RPC accepts at most 96 start/end pairs per request.
const MAX_PLAYED_RANGE_ENDPOINTS = 2 * 96;

/**
 * The lesson: video stage, tabs (content, attachments, questions, rating) and
 * a sticky action bar that completes the lesson and moves on in one click.
 * The owner gives it a `key` of the lesson id, so a lesson never reports the
 * progress of another one.
 */
export function LessonPane({
  lesson,
  nextItem,
  position = 0,
  prev,
  next,
  autoplay,
  onAutoplayChange,
  startPlaying,
  onNavigate,
  onProgressSaved,
  onEnded,
  onUrlsExpired,
}: LessonPaneProps) {
  const { dataSource, texts, preview } = useCourseView();
  const track = useCourseTrack();
  const [completed, setCompleted] = useState(lesson.completed);
  const completedRef = useRef(lesson.completed);
  const lastSavedPosition = useRef<number | undefined>(undefined);
  const lastSavedCoverage = useRef<string | undefined>(undefined);
  const lastKnownPosition = useRef(lesson.positionSeconds);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<unknown>();
  const [ended, setEnded] = useState(false);
  const [announced, setAnnounced] = useState(false);
  const [questionCount, setQuestionCount] = useState<number>();
  const tabId = useId();
  const [activeTab, setActiveTab] = useState<TabId>("content");
  const mountedRef = useRef(true);
  const articleRef = useRef<HTMLElement>(null);
  const nextButtonRef = useRef<HTMLButtonElement>(null);
  // The check of the lesson; the card shows the attempt just stored.
  const [check, setCheck] = useState<LessonCheck | undefined>(lesson.check);
  const [checkOpen, setCheckOpen] = useState(false);
  const [offerSkipped, setOfferSkipped] = useState(false);
  // Completed by playback during this view (the video passed 80 %), with no
  // navigation: only then does the bar offer the check. A revisit of a
  // completed lesson or a text lesson starts from the card under the content.
  const [completedHere, setCompletedHere] = useState(false);
  const checkStartRef = useRef<HTMLButtonElement>(null);
  const [focusRequest, setFocusRequest] = useState<
    { target: "next" | "check"; id: number } | undefined
  >();
  const [barRef, barHeight] = useObservedHeight();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // The pane lives as long as one view of the lesson.
  useEffect(() => {
    track("lesson_started", { lesson_id: lesson.id, position });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lesson.id]);

  // The signed URLs of a long-open lesson expire; refresh them before then.
  const expiresAt = lesson.urlsExpireAt?.getTime();
  useEffect(() => {
    if (expiresAt == null) return;
    const delay = expiresAt - Date.now() - 60_000;
    if (delay <= 0 || delay > 2 ** 31 - 1) return;
    const timer = setTimeout(onUrlsExpired, delay);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expiresAt]);

  // Sanitised in the browser; the server renders no lesson HTML.
  const html = useMemo(
    () => sanitizeLessonHtml(lesson.contentHtml),
    [lesson.contentHtml],
  );
  // Every question shows once: where it shows first.
  const placements = useMemo(
    () => dedupePlacements(lesson),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lesson.body, lesson.videoQuestionIds],
  );
  const hydrating = useSyncExternalStore(noSubscription, notHydrating, isHydrating);
  // The lesson text cut where check questions show (`body`). The server
  // sanitizes every piece; the browser sanitizes it again, piece by piece, as
  // it does `contentHtml` (each piece is a run of whole blocks). A server
  // render and its hydration use the server's pieces as they are (the same
  // markup on both sides); right after hydration the client's sanitized
  // pieces replace them. A render in the browser sanitizes from the start.
  const segments = useMemo<LessonSegment[] | undefined>(
    () =>
      placements.body.length > 0
        ? placements.body.map((segment) =>
            segment.kind === "html"
              ? {
                  kind: "html",
                  html: hydrating ? segment.html : sanitizeLessonHtml(segment.html),
                }
              : segment,
          )
        : undefined,
    [placements.body, hydrating],
  );

  /** Saves the progress; resolves whether this save completed the lesson. */
  async function save(
    positionSeconds: number,
    durationSeconds: number,
    markCompleted: boolean,
    coverage?: PlaybackReport["coverage"],
  ): Promise<boolean> {
    if (preview) return false;
    const input = {
      lessonId: lesson.id,
      completed: markCompleted,
      positionSeconds,
      durationSeconds,
    };
    let saved: ProgressSaved;
    let offset = 0;
    let watchAccepted = true;
    do {
      saved = await dataSource.saveProgress({
        ...input,
        ...(coverage && {
          progressVideoRef: coverage.progressVideoRef,
          playedRangesMs: coverage.playedRangesMs.slice(offset, offset + MAX_PLAYED_RANGE_ENDPOINTS),
        }),
      });
      if (saved.watchAccepted === false) watchAccepted = false;
      offset += MAX_PLAYED_RANGE_ENDPOINTS;
    } while (coverage && offset < coverage.playedRangesMs.length);
    // Keep rejected coverage eligible for retry in the next cumulative report.
    if (coverage && watchAccepted) lastSavedCoverage.current = JSON.stringify(coverage);
    lastSavedPosition.current = positionSeconds;
    if (saved.completed && !completedRef.current) {
      completedRef.current = true;
      setCompleted(true);
      setAnnounced(true);
      track("lesson_completed", { lesson_id: lesson.id, position });
      onProgressSaved(lesson.id, saved);
      return true;
    }
    onProgressSaved(lesson.id, saved);
    return false;
  }

  function handleReport(report: PlaybackReport) {
    lastKnownPosition.current = report.positionSeconds;
    if (preview) return;
    const coverage = report.coverage;
    const hasNewCoverage = coverage && JSON.stringify(coverage) !== lastSavedCoverage.current;
    if (
      (report.reason === "periodic" || (report.reason === "leave" && coverage != null)) &&
      report.positionSeconds === lastSavedPosition.current &&
      !hasNewCoverage
    ) {
      return;
    }
    const reachedEnd =
      report.reason === "ended" ||
      isPlaybackComplete(report.positionSeconds, report.durationSeconds);
    save(
      report.positionSeconds,
      report.durationSeconds,
      reachedEnd && !completedRef.current,
      hasNewCoverage ? coverage : undefined,
    ).then((justCompleted) => {
      if (justCompleted && mountedRef.current) setCompletedHere(true);
    }, (error: unknown) => {
      // Progress is saved again on the next tick; it must not interrupt the video.
      console.warn("Saving the progress of the lesson failed", error);
    });
  }

  const nextLocked = nextItem?.locked ?? false;
  const canAdvance = next != null && !nextLocked;

  /** Marks the lesson completed, then opens the next unlocked item. */
  async function completeAndContinue() {
    setSaving(true);
    setSaveError(undefined);
    try {
      if (!completedRef.current) {
        await save(
          lastKnownPosition.current,
          lesson.video?.durationSeconds ?? 0,
          true,
        );
      }
    } catch (error) {
      if (!mountedRef.current) return;
      console.warn("Marking the lesson as completed failed", error);
      setSaveError(error);
      setSaving(false);
      return;
    }
    // The learner may have opened another item while the save was in flight.
    if (!mountedRef.current) return;
    setSaving(false);
    if (canAdvance) onNavigate(next);
  }

  // A data source without per-answer feedback (an older preview) shows no check.
  const hasCheck =
    check != null &&
    check.questionCount > 0 &&
    dataSource.getAnswerFeedback != null;
  const recordAttempt = (result: TestResult, info?: CheckSubmitted) => {
    setCheck((current) =>
      current && {
        ...current,
        attemptCount: current.attemptCount + 1,
        latestSubmissionId: result.submission.id,
        latestScorePercent: result.submission.scorePercent,
        ...(info?.openStatus != null ? { openStatus: info.openStatus } : {}),
      },
    );
    // Soft completion: an attempt with an open task completes the lesson,
    // sent or skipped. The check never holds the learner back.
    if (info?.completesLesson && !completedRef.current) {
      save(lastKnownPosition.current, lesson.video?.durationSeconds ?? 0, true).catch(
        (error: unknown) => {
          console.warn("Completing the lesson after its check failed", error);
          if (mountedRef.current) setSaveError(error);
        },
      );
    }
  };
  const recordOpenStatus = (openStatus: OpenAnswerStatus) =>
    setCheck((current) => current && { ...current, openStatus });

  // Questions inside the lesson: the server placed them in `body` or after
  // the video; the rest stay in the end card.
  const inline = useInlineCheck({
    lesson,
    check,
    enabled: hasCheck,
    lessonCompleted: () => completedRef.current,
    // Answering the last inline question completes the lesson, right or
    // wrong, with the hint "Ukończ i przejdź dalej" sends.
    complete: () => {
      save(lastKnownPosition.current, lesson.video?.durationSeconds ?? 0, true).catch(
        (error: unknown) => {
          console.warn("Completing the lesson after its questions failed", error);
          if (mountedRef.current) setSaveError(error);
        },
      );
    },
    onSubmitted: recordAttempt,
  });
  const layout = inline.layout;
  const inlineIndex = (questionId: string) =>
    layout ? layout.inline.findIndex((q) => q.id === questionId) : -1;
  const endCount = layout ? layout.end.length : (check?.questionCount ?? 0);

  const answeredInline = layout ? layout.inline.length - inline.unanswered.length : 0;
  // The end card continues this view's attempt (its inline answers) unless
  // an attempt was stored already; "Powtórz sprawdzian" runs every question.
  const endContinues =
    layout != null &&
    endCount > 0 &&
    !inline.attemptStored &&
    (check?.attemptCount === 0 || answeredInline > 0);
  // The card counts what its button runs: the rest of this view's attempt,
  // or every question for "Powtórz sprawdzian".
  const endCheck: LessonCheck | undefined =
    check && layout
      ? {
          ...check,
          questionCount: endContinues ? endCount : layout.inline.length + endCount,
        }
      : check;
  // Every question is inline: the card is only the summary of a stored attempt.
  const inlineOnly = layout != null && endCount === 0;
  const inlinePendingSave =
    inlineOnly && inline.unanswered.length === 0 && !inline.attemptStored;
  // A full set with no save in flight and no failure: it came back after a
  // reload. Restoring never stores it; the learner saves it.
  const attemptStatus = !inlinePendingSave || inline.submitError != null
    ? ""
    : inline.submitting
      ? courseText(texts, "checkSaving")
      : courseText(texts, "checkNotSaved");
  const showCard =
    hasCheck && (!inlineOnly || inline.attemptStored || (check?.attemptCount ?? 0) > 0);
  const [checkMode, setCheckMode] = useState<"end" | "all">("all");
  // The card's "Zobacz wynik" / "Popraw odpowiedź": the latest stored attempt.
  const [checkResume, setCheckResume] = useState<{ submissionId: string; revise: boolean }>();
  function openStoredCheck(revise: boolean) {
    const submissionId = check?.latestSubmissionId;
    if (submissionId == null) return;
    setCheckResume({ submissionId, revise });
    setCheckMode("all");
    setCheckOpen(true);
    articleRef.current?.scrollIntoView({ block: "start" });
  }
  const [scrollTarget, setScrollTarget] = useState<{ id: string; n: number }>();
  const inlinePending =
    layout != null && inline.unanswered.length > 0 && !completed && !preview;

  // "Odpowiedz na N pytań": the first unanswered card, above the bar.
  useEffect(() => {
    if (scrollTarget == null) return;
    const card = [
      ...(articleRef.current?.querySelectorAll<HTMLElement>("[data-inline-question]") ?? []),
    ].find((element) => element.dataset.inlineQuestion === scrollTarget.id);
    if (card == null) return;
    card.scrollIntoView({ block: "start" });
    card.querySelector<HTMLElement>("input, button")?.focus({ preventScroll: true });
  }, [scrollTarget]);

  function goToUnanswered() {
    const id = inline.unanswered[0];
    if (id == null) return;
    setActiveTab("content");
    setScrollTarget((current) => ({ id, n: (current?.n ?? 0) + 1 }));
  }

  // The bar offers the check once, above Prev / Next; it never blocks.
  const offerCheck =
    hasCheck &&
    endCount > 0 &&
    completedHere &&
    !offerSkipped &&
    check.attemptCount === 0;

  // Focus after the offer or the check goes away: the next item when it can
  // be opened, the card's start button otherwise (the last lesson).
  useEffect(() => {
    if (focusRequest == null) return;
    const nextButton = nextButtonRef.current;
    const target =
      focusRequest.target === "next" && nextButton != null && !nextButton.disabled
        ? nextButton
        : checkStartRef.current;
    target?.focus();
  }, [focusRequest]);

  function openCheck() {
    setCheckResume(undefined);
    setCheckMode(endContinues ? "end" : "all");
    setCheckOpen(true);
    articleRef.current?.scrollIntoView({ block: "start" });
  }

  function closeCheck() {
    setCheckOpen(false);
    // The card lives on the content tab.
    setActiveTab("content");
    setFocusRequest((current) => ({ target: "check", id: (current?.id ?? 0) + 1 }));
    articleRef.current?.scrollIntoView({ block: "start" });
  }

  function skipOffer() {
    setOfferSkipped(true);
    setFocusRequest((current) => ({ target: "next", id: (current?.id ?? 0) + 1 }));
  }

  const description = lesson.description.trim();
  const hasBody =
    description !== "" ||
    (segments
      ? segments.some((segment) => segment.kind === "html" && segment.html !== "")
      : html !== "");
  const resumeAt = lesson.video
    ? resumePosition(lesson.positionSeconds, lesson.video.durationSeconds)
    : 0;

  const withCount = (label: string, count?: number) =>
    count ? `${label} (${count})` : label;
  const tabs: { id: TabId; label: string }[] = [
    { id: "content", label: texts.descriptionTab ?? texts.contents },
    ...(lesson.attachments.length
      ? [
          {
            id: "files" as const,
            label: withCount(
              texts.filesTab ?? texts.attachments,
              lesson.attachments.length,
            ),
          },
        ]
      : []),
    {
      id: "questions",
      label: withCount(texts.questionsTab ?? texts.questionsTitle, questionCount),
    },
    { id: "rating", label: courseText(texts, "ratingTab") },
  ];
  const selectedTab = tabs.some((tab) => tab.id === activeTab)
    ? activeTab
    : "content";
  const panelProps = (id: TabId) => ({
    id: `${tabId}-panel-${id}`,
    role: "tabpanel" as const,
    "aria-labelledby": `${tabId}-tab-${id}`,
    tabIndex: 0,
    // Every panel stays mounted: the questions count fills the tab label.
    className: cn(
      "outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 rounded-lg",
      selectedTab !== id && "hidden",
    ),
  });

  const titleId = `lesson-${lesson.id}`;
  const nextLabel =
    next?.kind === "test"
      ? (texts.openNext ?? texts.nextItem)
      : courseText(texts, "nextLesson");

  /** "Czytaj dalej": the content right under the card. */
  function readOn(questionId: string) {
    const card = [
      ...(articleRef.current?.querySelectorAll<HTMLElement>("[data-inline-question]") ?? []),
    ].find((element) => element.dataset.inlineQuestion === questionId);
    const following = card?.nextElementSibling ?? card?.parentElement?.nextElementSibling;
    following?.scrollIntoView({ block: "start" });
  }

  function inlineCard(questionId: string, followed: boolean, afterVideo = false) {
    // The check is loading: hold the card's place, so the text does not jump.
    if (layout == null && inline.loading) {
      return (
        <div
          key={`q-${questionId}`}
          aria-hidden="true"
          data-inline-skeleton={questionId}
          className={cn(
            "my-8 flex max-w-[68ch] flex-col gap-3 rounded-2xl border-[1.5px] p-4 sm:p-5",
            "border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900",
          )}
        >
          <div className="h-3 w-24 rounded bg-neutral-100 motion-safe:animate-pulse dark:bg-neutral-800" />
          <div className="h-5 w-3/4 rounded bg-neutral-100 motion-safe:animate-pulse dark:bg-neutral-800" />
          <div className="h-11 rounded-lg bg-neutral-100 motion-safe:animate-pulse dark:bg-neutral-800" />
          <div className="h-11 rounded-lg bg-neutral-100 motion-safe:animate-pulse dark:bg-neutral-800" />
        </div>
      );
    }
    const index = inlineIndex(questionId);
    if (layout == null || check == null || index < 0) return null;
    const question = layout.inline[index]!;
    return (
      <InlineQuestion
        key={`q-${questionId}`}
        testId={check.testId}
        question={question}
        position={index + 1}
        total={layout.inline.length}
        answered={inline.answers[questionId]}
        locked={inline.attemptStored}
        onAnswered={inline.answer}
        onReadOn={followed ? () => readOn(questionId) : undefined}
        afterVideo={afterVideo}
        attempt={inline.attempt}
      />
    );
  }

  const videoCards =
    layout != null
      ? placements.videoQuestionIds.filter((id) => inlineIndex(id) >= 0)
      : inline.loading
        ? placements.videoQuestionIds
        : [];

  if (checkOpen && check) {
    const checkNext: CheckNext | undefined =
      canAdvance && next
        ? {
            label:
              next.kind === "test" || nextItem == null
                ? (texts.openNext ?? texts.nextItem)
                : fillTemplate(texts.upNext ?? `${texts.nextItem}: {title}`, {
                    title: nextItem.title,
                  }),
            onNext: () => onNavigate(next),
          }
        : undefined;
    return (
      <article
        ref={articleRef}
        data-lesson-id={lesson.id}
        className="flex min-w-0 flex-col gap-6"
        aria-labelledby={titleId}
      >
        <h2 id={titleId} className="sr-only">
          {lesson.title}
        </h2>
        <LessonCheckRunner
          check={check}
          next={checkNext}
          onClose={closeCheck}
          test={inline.test}
          questionIds={
            layout && checkMode === "end" ? layout.end.map((q) => q.id) : undefined
          }
          inline={
            layout && checkMode === "end"
              ? { questions: layout.inline, answers: inline.answers }
              : undefined
          }
          attempt={layout && checkMode === "end" ? inline.attempt : undefined}
          resume={checkResume}
          onOpenStatus={recordOpenStatus}
          onQuestionCount={
            layout
              ? undefined
              : (questionCount) =>
                  setCheck((current) => current && { ...current, questionCount })
          }
          onSubmitted={(result, info) => {
            if (layout) inline.markStored();
            recordAttempt(result, info);
          }}
        />
      </article>
    );
  }

  return (
    <article
      ref={articleRef}
      data-lesson-id={lesson.id}
      // The fixed bar covers the end of the lesson on phones: pad by its height.
      className="flex min-w-0 flex-col gap-6 pb-[calc(var(--lesson-bar,calc(4rem+env(safe-area-inset-bottom)))+var(--course-mobile-bottom,0px)+1rem)] lg:pb-0"
      style={
        barHeight != null
          ? ({ "--lesson-bar": `${barHeight}px` } as CSSProperties)
          : undefined
      }
      aria-labelledby={titleId}
    >
      {lesson.video ? (
        <div className="flex flex-col gap-4">
          <VideoPlayer
            key={lesson.video.progressVideoRef}
            src={lesson.video.hlsUrl}
            progressVideoRef={preview ? undefined : lesson.video.progressVideoRef}
            poster={lesson.video.posterUrl}
            lessonId={lesson.id}
            startAt={resumePosition(
              lastKnownPosition.current,
              lesson.video.durationSeconds,
            )}
            durationHint={lesson.video.durationSeconds}
            autoPlay={startPlaying}
            onReport={handleReport}
            onEnded={() => {
              setEnded(true);
              onEnded();
            }}
            onExpired={onUrlsExpired}
          />
          <div
            data-course-video-bar
            className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2"
          >
            <div className="flex min-w-0 flex-col gap-1">
              <h2
                id={titleId}
                className="text-xl font-semibold tracking-tight break-words sm:text-2xl"
              >
                {lesson.title}
              </h2>
              <p
                className={cn(
                  "flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums",
                  MUTED,
                )}
              >
                {lesson.video.durationSeconds > 0 && (
                  <span className="inline-flex items-center gap-1">
                    <Clock className="size-3.5" aria-hidden />
                    {formatDuration(lesson.video.durationSeconds)}
                  </span>
                )}
                {resumeAt > 0 && (
                  <span
                    data-course-resume
                    className="inline-flex items-center gap-1"
                  >
                    <History className="size-3.5" aria-hidden />
                    {fillTemplate(courseText(texts, "resumeFrom"), {
                      time: formatDuration(resumeAt),
                    })}
                  </span>
                )}
                {completed && (
                  <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                    <Check className="size-3.5" aria-hidden />
                    {texts.completed}
                  </span>
                )}
              </p>
            </div>
            <ToggleSwitch
              checked={autoplay}
              onChange={onAutoplayChange}
              label={texts.autoplay}
              className={cn("shrink-0", MUTED)}
            />
          </div>
        </div>
      ) : (
        <header className="flex flex-col items-start gap-1">
          <h2
            id={titleId}
            className="max-w-[68ch] text-2xl font-semibold tracking-tight break-words sm:text-3xl"
          >
            {lesson.title}
          </h2>
          {completed && (
            <p className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
              <Check className="size-3.5" aria-hidden />
              {texts.completed}
            </p>
          )}
        </header>
      )}

      {videoCards.length > 0 && (
        <div data-lesson-video-questions className="flex flex-col gap-4 [&>section]:my-0">
          {videoCards.map((id) => inlineCard(id, true, true))}
        </div>
      )}

      <div
        role="tablist"
        aria-label={texts.contents}
        className={cn("flex overflow-x-auto border-b", HAIRLINE)}
      >
        {tabs.map((tab, index) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`${tabId}-tab-${tab.id}`}
            aria-selected={selectedTab === tab.id}
            aria-controls={`${tabId}-panel-${tab.id}`}
            tabIndex={selectedTab === tab.id ? 0 : -1}
            className={cn(
              "-mb-px min-h-11 shrink-0 border-b-2 px-3 text-sm font-medium whitespace-nowrap tabular-nums outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:px-4",
              selectedTab === tab.id
                ? cn(ACCENT_BORDER, "text-neutral-900 dark:text-neutral-50")
                : "border-transparent text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200",
            )}
            onClick={() => setActiveTab(tab.id)}
            onKeyDown={(event) => {
              const offset =
                event.key === "ArrowRight"
                  ? 1
                  : event.key === "ArrowLeft"
                    ? -1
                    : 0;
              if (!offset && event.key !== "Home" && event.key !== "End")
                return;
              event.preventDefault();
              const target =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? tabs.length - 1
                    : (index + offset + tabs.length) % tabs.length;
              setActiveTab(tabs[target].id);
              event.currentTarget.parentElement
                ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
                [target]?.focus();
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div {...panelProps("content")}>
        <div className="flex flex-col gap-4">
          {description !== "" && (
            <p
              className={cn(
                "max-w-[68ch] text-base leading-relaxed break-words whitespace-pre-wrap",
                "text-neutral-700 dark:text-neutral-300",
              )}
            >
              {description}
            </p>
          )}
          {segments ? (
            // Block flow, not flex: the margins of the text and the cards collapse.
            <div data-lesson-body className="min-w-0 [&>:first-child]:mt-0">
              {segments.map((segment, index) =>
                segment.kind === "html" ? (
                  segment.html !== "" && (
                    <div
                      key={`h-${index}`}
                      data-lesson-segment
                      className={PROSE}
                      // Sanitised by the server and again by DOMPurify (see sanitize.ts).
                      dangerouslySetInnerHTML={{ __html: segment.html }}
                    />
                  )
                ) : segment.kind === "question" ? (
                  inlineCard(
                    segment.questionId,
                    segments
                      .slice(index + 1)
                      .some((next) => next.kind === "html" && next.html !== ""),
                  )
                ) : null,
              )}
            </div>
          ) : (
            html !== "" && (
              <div
                className={PROSE}
                // Sanitised by DOMPurify (see sanitize.ts).
                dangerouslySetInnerHTML={{ __html: html }}
              />
            )
          )}
          {!hasBody && !hasCheck && (
            <p className={cn("text-sm", MUTED)}>{texts.noContent}</p>
          )}
          {showCard && endCheck && (
            <div className={cn(hasBody && "mt-4")}>
              <LessonCheckCard
                check={endCheck}
                onStart={openCheck}
                onOpenTask={
                  dataSource.getTestSubmission != null ? openStoredCheck : undefined
                }
                startRef={checkStartRef}
                retake={layout ? !endContinues : undefined}
                score={
                  inlineOnly && inline.attemptStored && layout
                    ? {
                        correct: layout.inline.filter(
                          (q) => inline.answers[q.id]?.feedback.correct,
                        ).length,
                        total: layout.inline.length,
                      }
                    : undefined
                }
              />
            </div>
          )}
          {inlineOnly && (
            // One live region for the progress of the save, mounted before it
            // has anything to say; a failure is a separate alert.
            <p
              role="status"
              data-inline-attempt-status
              className={cn("max-w-[68ch] text-sm", MUTED, attemptStatus === "" && "sr-only")}
            >
              {attemptStatus}
            </p>
          )}
          {inlinePendingSave && (
            <div
              data-inline-attempt
              className="flex max-w-[68ch] flex-wrap items-center gap-3 text-sm"
            >
              {inline.submitError != null && (
                <p
                  role="alert"
                  data-inline-attempt-error
                  className="text-red-700 dark:text-red-400"
                >
                  {errorMessage(inline.submitError, texts)}
                </p>
              )}
              {!inline.submitting && (
                <Button
                  variant="outline"
                  size="sm"
                  data-inline-attempt-retry
                  className="min-h-11"
                  onClick={inline.retrySubmit}
                >
                  {inline.submitError != null
                    ? texts.retry
                    : courseText(texts, "checkSaveResult")}
                </Button>
              )}
            </div>
          )}
        </div>
      </div>

      {lesson.attachments.length > 0 && (
        <div {...panelProps("files")}>
          <section aria-labelledby={`files-${lesson.id}`} className="flex flex-col gap-3">
            <h3
              id={`files-${lesson.id}`}
              className="flex items-center gap-2 text-base font-semibold"
            >
              <Paperclip className="size-4" aria-hidden />
              {texts.attachments}
            </h3>
            <ul className="grid max-w-3xl gap-2 sm:grid-cols-2">
              {lesson.attachments.map((file) => {
                const extension = fileExtension(file.name);
                return (
                  <li key={file.id}>
                    <a
                      href={file.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      download={file.name}
                      data-course-attachment
                      className={cn(
                        "flex min-h-14 items-center gap-3 rounded-lg border bg-white px-3 py-2.5 text-sm outline-none transition-colors hover:bg-neutral-50 focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-neutral-900 dark:hover:bg-neutral-800/60",
                        HAIRLINE,
                      )}
                    >
                      <span
                        aria-hidden
                        className="flex h-9 w-11 shrink-0 items-center justify-center rounded-md bg-neutral-100 text-[10px] font-semibold tracking-wide text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200"
                      >
                        {extension || <Paperclip className="size-4" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span
                          className="block truncate font-medium"
                          title={file.name}
                        >
                          {file.name}
                        </span>
                        <span className={cn("block text-xs tabular-nums", MUTED)}>
                          {extension && <span className="sr-only">{extension} · </span>}
                          {formatBytes(file.size)}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1 text-xs font-medium">
                        <span className="hidden sm:inline">{texts.download}</span>
                        <Download className="size-4" aria-hidden />
                      </span>
                    </a>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      )}

      <div {...panelProps("questions")}>
        <div className="max-w-3xl">
          <LessonQuestions lessonId={lesson.id} onCount={setQuestionCount} />
        </div>
      </div>

      <div {...panelProps("rating")}>
        <div className="max-w-[68ch]">
          <LessonRatingBox
            lessonId={lesson.id}
            initial={{
              myRating: lesson.myRating,
              averageRating: lesson.averageRating,
              ratingCount: lesson.ratingCount,
            }}
          />
        </div>
      </div>

      <p
        role="status"
        aria-live="polite"
        className="text-sm text-emerald-700 empty:hidden dark:text-emerald-400"
      >
        {announced ? texts.markedComplete : ""}
      </p>

      {nextItem && next && (ended || (completed && nextLocked)) && (
        <section data-course-up-next className={cn(CARD, "flex flex-col items-start gap-3")}>
          <h3 className="font-semibold break-words">
            {fillTemplate(texts.upNext ?? `${texts.nextItem}: {title}`, {
              title: nextItem.title,
            })}
          </h3>
          {nextLocked && (
            <p className={cn("text-sm", MUTED)}>
              {nextItem.lockReason
                ? fillTemplate(texts.lockedByTest, {
                    test: nextItem.lockReason.gatingTestTitle,
                  })
                : texts.locked}
            </p>
          )}
          {nextLocked ? (
            nextItem.lockReason && (
              <Button
                className={cn(ACCENT_BUTTON, "min-h-11 h-auto whitespace-normal")}
                onClick={() =>
                  nextItem.lockReason &&
                  onNavigate({ id: nextItem.lockReason.gatingTestId, kind: "test" })
                }
              >
                {fillTemplate(courseText(texts, "goToTest"), {
                  test: nextItem.lockReason.gatingTestTitle,
                })}
                <ArrowRight aria-hidden />
              </Button>
            )
          ) : (
            <Button
              className={cn(ACCENT_BUTTON, "min-h-11")}
              onClick={() => onNavigate(next)}
            >
              {texts.openNext ?? texts.nextItem}
              <ArrowRight aria-hidden />
            </Button>
          )}
        </section>
      )}

      <nav
        ref={barRef}
        aria-label={texts.lessonNavigation ?? texts.contents}
        data-lesson-navigation="bar"
        className={cn(
          "fixed inset-x-0 bottom-[var(--course-mobile-bottom,0px)] z-40 border-t bg-white px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] dark:bg-neutral-900",
          "lg:sticky lg:bottom-0 lg:z-10 lg:mt-4 lg:px-0 lg:py-3",
          HAIRLINE,
        )}
      >
        {offerCheck && (
          <div
            data-course-check-offer
            className={cn(
              "mb-2 flex items-center gap-2 border-b pb-2 lg:mb-3 lg:justify-end lg:pb-3",
              HAIRLINE,
            )}
          >
            <Button
              size="sm"
              data-course-check-start
              className={cn(
                ACCENT_BUTTON,
                "min-h-11 h-auto min-w-0 flex-1 whitespace-normal tabular-nums lg:flex-none",
              )}
              onClick={openCheck}
            >
              {courseText(texts, "checkOffer")} · {checkSummaryText(texts, check)}
            </Button>
            <Button
              size="sm"
              variant="outline"
              data-course-check-skip
              className="min-h-11 shrink-0 px-4"
              onClick={skipOffer}
            >
              {courseText(texts, "checkSkip")}
            </Button>
          </div>
        )}
        {inlinePending ? (
          // Questions wait in the lesson, softly: the cards' "Sprawdź" is the
          // filled action; the bar jumps to the first unanswered one, and
          // "Pomiń pytania i przejdź dalej" completes the lesson as
          // "Ukończ i przejdź dalej" would.
          <div
            data-course-inline-prompt
            className="flex flex-col gap-2 lg:flex-row lg:items-center"
          >
            <div className="flex items-center justify-between gap-2 lg:contents">
              <Button
                variant="ghost"
                size="sm"
                className="min-h-11 lg:mr-auto"
                disabled={prev == null}
                onClick={() => prev && onNavigate(prev)}
              >
                <ChevronLeft aria-hidden />
                <span className="sm:hidden">{texts.mobilePrev ?? texts.prevItem}</span>
                <span className="hidden sm:inline">{texts.prevItem}</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                data-course-answer-prompt
                className="min-h-11 tabular-nums"
                onClick={goToUnanswered}
              >
                <ListChecks aria-hidden />
                {answerPromptText(texts, inline.unanswered.length)}
              </Button>
            </div>
            {saveError != null && (
              <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                {errorMessage(saveError, texts)}
              </p>
            )}
            <Button
              variant="outline"
              size="sm"
              data-course-skip-questions
              className="min-h-11 h-auto w-full whitespace-normal lg:w-auto"
              disabled={saving}
              onClick={completeAndContinue}
            >
              {courseText(texts, "inlineSkip")}
              <ArrowRight aria-hidden />
            </Button>
          </div>
        ) : (
        <div className="flex items-center justify-between gap-2">
          <Button
            variant="ghost"
            size="sm"
            className="min-h-11"
            disabled={prev == null}
            onClick={() => prev && onNavigate(prev)}
          >
            <ChevronLeft aria-hidden />
            <span className="sm:hidden">{texts.mobilePrev ?? texts.prevItem}</span>
            <span className="hidden sm:inline">{texts.prevItem}</span>
          </Button>
          <div className="flex min-w-0 items-center gap-3">
            {saveError != null && (
              <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                {errorMessage(saveError, texts)}
              </p>
            )}
            {completed && (
              <span
                data-course-completed
                className="hidden items-center gap-1 text-sm text-emerald-700 sm:inline-flex dark:text-emerald-400"
              >
                <Check className="size-4" aria-hidden />
                {texts.completed}
                {layout != null &&
                  ` · ${fillTemplate(courseText(texts, "inlineAnswered"), {
                    answered: answeredInline,
                    total: layout.inline.length,
                  })}`}
              </span>
            )}
            {completed || preview ? (
              <Button
                ref={nextButtonRef}
                size="sm"
                data-course-next
                className={cn(ACCENT_BUTTON, "min-h-11 h-auto whitespace-normal")}
                disabled={!canAdvance}
                onClick={() => canAdvance && onNavigate(next)}
              >
                {nextLabel}
                <ArrowRight aria-hidden />
              </Button>
            ) : (
              <Button
                size="sm"
                data-course-complete
                className={cn(ACCENT_BUTTON, "min-h-11 h-auto whitespace-normal")}
                disabled={saving}
                onClick={completeAndContinue}
              >
                {canAdvance
                  ? courseText(texts, "completeAndNext")
                  : texts.markComplete}
                {canAdvance && <ArrowRight aria-hidden />}
              </Button>
            )}
          </div>
        </div>
        )}
      </nav>
    </article>
  );
}
