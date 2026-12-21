import type HlsType from "hls.js";
import { useEffect, useRef, useState } from "react";
import { cn } from "../lib/utils";
import { Button } from "../ui/button";
import { newMilestones } from "@/src/analytics/instrument";
import { useCourseTrack } from "./analytics";
import { useCourseView } from "./context";
import { PROGRESS_SAVE_INTERVAL_MS } from "./logic";

export type PlaybackReport = {
  positionSeconds: number;
  durationSeconds: number;
  reason: "periodic" | "pause" | "ended" | "leave";
  coverage?: { progressVideoRef: string; playedRangesMs: number[] };
};

type VideoPlayerProps = {
  /** HLS manifest URL. */
  src: string;
  poster?: string;
  /** Position to resume from, seconds. */
  startAt?: number;
  /** Length known from the lesson, used until the player knows it. */
  durationHint?: number;
  autoPlay?: boolean;
  /** Lesson the video belongs to; enables the `video_progress` statistics. */
  lessonId?: string;
  /** Enables playback coverage for the video identified by this reference. */
  progressVideoRef?: string;
  /** Reports playback every ~15 s while playing, on pause, at the end and on leave. */
  onReport?: (report: PlaybackReport) => void;
  onEnded?: () => void;
  /** The signed URL was refused; the owner should load a fresh one. */
  onExpired?: () => void;
  className?: string;
};

function canPlayNativeHls(video: HTMLVideoElement): boolean {
  return video.canPlayType("application/vnd.apple.mpegurl") !== "";
}

/** Media Source Extensions exist: the precondition for hls.js, checked without loading it. */
function hasMediaSource(): boolean {
  const w = window as unknown as Record<string, unknown>;
  return Boolean(w.MediaSource || w.ManagedMediaSource || w.WebKitMediaSource);
}

/**
 * HLS player: hls.js where there is Media Source support, the native player
 * of Safari otherwise. hls.js is imported on first use, so the video starts
 * a moment later the first time.
 */
export function VideoPlayer({
  src,
  poster,
  startAt = 0,
  durationHint = 0,
  autoPlay = false,
  lessonId,
  progressVideoRef,
  onReport,
  onEnded,
  onExpired,
  className,
}: VideoPlayerProps) {
  const { texts } = useCourseView();
  const track = useCourseTrack();
  const trackRef = useRef(track);
  trackRef.current = track;
  const videoRef = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // Callbacks change on every render of the owner; the player must not reload.
  const callbacks = useRef({ onReport, onEnded, onExpired, durationHint });
  callbacks.current = { onReport, onEnded, onExpired, durationHint };
  useEffect(() => {
    const video = videoRef.current;
    if (video == null) {
      return;
    }
    setFailed(false);
    let hls: HlsType | undefined;
    // Set by the cleanup: an unmount before the hls.js chunk arrived must not attach.
    let cancelled = false;
    let retriedNetwork = false;
    let retriedMedia = false;
    let timer: ReturnType<typeof setInterval> | undefined;

    // A source can be torn down while the owner switches to another data source.
    // Keep that source's report handler with the video it was attached to.
    const sourceReport = callbacks.current.onReport;
    const report = (reason: PlaybackReport["reason"]) => {
      if (sourceReport == null) return;

      const playedRangesMs: number[] = [];
      if (progressVideoRef) {
        const played = video.played;
        for (let i = 0; i < played.length; i++) {
          const start = Math.round(played.start(i) * 1000);
          const end = Math.round(played.end(i) * 1000);
          if (start >= 0 && end > start && end <= 0xffffffff) {
            playedRangesMs.push(start, end);
          }
        }
      }

      const positionSeconds = Math.floor(video.currentTime);
      if (positionSeconds <= 0 && reason !== "ended" && playedRangesMs.length === 0) {
        return;
      }
      const duration = Number.isFinite(video.duration)
        ? video.duration
        : callbacks.current.durationHint;
      sourceReport({
        positionSeconds,
        durationSeconds: Math.floor(duration || 0),
        reason,
        ...(progressVideoRef && playedRangesMs.length > 0 && {
          coverage: { progressVideoRef, playedRangesMs },
        }),
      });
    };

    const start = () => {
      if (startAt > 0) {
        video.currentTime = startAt;
      }
      if (autoPlay) {
        void video.play().catch(() => {
          // The browser blocked autoplay; the viewer presses play.
        });
      }
    };

    if (canPlayNativeHls(video)) {
      video.src = src;
      video.addEventListener("loadedmetadata", start, { once: true });
    } else if (hasMediaSource()) {
      import("hls.js").then(
        ({ default: Hls }) => {
          if (cancelled) {
            return;
          }
          if (!Hls.isSupported()) {
            // Media Source exists but not for these codecs: let the browser try.
            video.src = src;
            return;
          }
          const instance = new Hls();
          hls = instance;
          instance.attachMedia(video);
          instance.loadSource(src);
          instance.on(Hls.Events.MANIFEST_PARSED, start);
          instance.on(Hls.Events.ERROR, (_event, data) => {
            if (!data.fatal) {
              return;
            }
            const status = data.response?.code;
            if (status === 401 || status === 403) {
              callbacks.current.onExpired?.();
              setFailed(true);
            } else if (data.type === Hls.ErrorTypes.NETWORK_ERROR && !retriedNetwork) {
              retriedNetwork = true;
              instance.startLoad();
            } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !retriedMedia) {
              retriedMedia = true;
              instance.recoverMediaError();
            } else {
              setFailed(true);
            }
          });
        },
        () => {
          // The chunk did not arrive (offline, blocked): offer the retry button.
          if (!cancelled) {
            setFailed(true);
          }
        },
      );
    } else {
      video.src = src;
    }

    const onPlay = () => {
      clearInterval(timer);
      timer = setInterval(() => report("periodic"), PROGRESS_SAVE_INTERVAL_MS);
    };
    const onPause = () => {
      clearInterval(timer);
      // `ended` has its own report.
      if (!video.ended) report("pause");
    };
    // Milestones count only what was played through: a jump forward does not
    // report the parts that were skipped, and each one is sent once per view.
    const milestones = new Set<number>();
    let lastTime = video.currentTime;
    let watchedTo = 0;
    const sendMilestones = (percent: number) => {
      if (lessonId == null) {
        return;
      }
      for (const milestone of newMilestones(percent, milestones)) {
        trackRef.current("video_progress", { lesson_id: lessonId, milestone });
      }
    };
    const onTimeUpdate = () => {
      const now = video.currentTime;
      const duration = Number.isFinite(video.duration)
        ? video.duration
        : callbacks.current.durationHint;
      if (duration > 0 && !video.seeking && now >= lastTime && now - lastTime <= 2) {
        watchedTo = Math.max(watchedTo, now);
        sendMilestones((watchedTo / duration) * 100);
      }
      lastTime = now;
    };
    const onVideoEnded = () => {
      clearInterval(timer);
      // Reaching the end counts even after a jump, but only as 100.
      if (lessonId != null && !milestones.has(100)) {
        milestones.add(100);
        trackRef.current("video_progress", { lesson_id: lessonId, milestone: 100 });
      }
      report("ended");
      callbacks.current.onEnded?.();
    };
    const onVideoError = () => {
      if (hls == null) {
        setFailed(true);
      }
    };

    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);
    video.addEventListener("ended", onVideoEnded);
    video.addEventListener("error", onVideoError);
    video.addEventListener("timeupdate", onTimeUpdate);

    return () => {
      cancelled = true;
      clearInterval(timer);
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("ended", onVideoEnded);
      video.removeEventListener("error", onVideoError);
      video.removeEventListener("timeupdate", onTimeUpdate);
      video.removeEventListener("loadedmetadata", start);
      // Capture the current source before destroying it, including clips under a second.
      if (!video.ended || progressVideoRef) report("leave");
      hls?.destroy();
      video.removeAttribute("src");
      video.load();
    };
    // `startAt` and `autoPlay` only matter when a video starts loading.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, attempt, progressVideoRef]);

  return (
    <div
      data-course-stage
      className={cn(
        "relative aspect-video w-full overflow-hidden rounded-xl bg-neutral-950 ring-1 ring-black/5 dark:ring-white/10",
        className,
      )}
    >
      <video
        ref={videoRef}
        className="size-full bg-neutral-950 object-contain"
        poster={poster}
        controls
        playsInline
        preload="metadata"
        controlsList="nodownload"
      />
      {failed && (
        <div
          role="alert"
          className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-neutral-950 p-4 text-center text-sm text-white"
        >
          <p>{texts.videoError}</p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              callbacks.current.onExpired?.();
              setAttempt((n) => n + 1);
            }}
          >
            {texts.videoRetry}
          </Button>
        </div>
      )}
    </div>
  );
}
