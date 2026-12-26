import React, { useEffect, useMemo, useRef, useState } from "react";
import type HlsType from "hls.js";
import {
  BookmarkPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  EyeOff,
  Gauge,
  Headphones,
  Layers,
  Loader2,
  Maximize,
  Maximize2,
  Minimize,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  Repeat,
  Repeat1,
  Settings,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Subtitles,
  Video,
  Volume2,
  VolumeX,
  WifiOff,
  X,
  Youtube,
} from "lucide-react";
import clsx from "clsx";
import type { MediaItem, YouTubeEngineMode } from "../../types/planner";
import { getLocalMediaUrl } from "../../lib/mediaVault";
import {
  buildDirectEmbedUrl,
  fetchSubtitleCues,
  fetchYouTubeCaptions,
  formatDuration,
  getEffectiveProxyUrl,
  getFastThumbnailUrl,
  reportYouTubeWatchProgress,
  resolveYouTubePlayable,
  type ResolvedYouTubeStream,
  type SubtitleCue,
  type YouTubeChapter,
  type YouTubeSubtitleTrack,
} from "../../lib/youtube";
import { toFaDigits } from "../../lib/jalali";
import { getBidiTextClasses } from "../../lib/textDir";
import { usePlannerStore } from "../../store/usePlannerStore";

export function preloadYouTubeIframeApi(): Promise<boolean> {
  return Promise.resolve(true);
}

type SettingsPanel = "root" | "quality" | "speed" | "subtitles" | "engine";
type SubtitleSize = "sm" | "md" | "lg";

/* =========================================================================
   1. YOUTUBE-INSPIRED CINEMA PROGRESS BAR (Single Unified Bar, Buffered, Chapters, Hover Preview!)
   ========================================================================= */
const CinemaProgressBar: React.FC<{
  fallbackDuration: number;
  bufferedSec: number;
  chapters: YouTubeChapter[];
  loopA: number | null;
  loopB: number | null;
  onSeek: (sec: number) => void;
  onScrubChange?: (scrubbing: boolean) => void;
}> = ({ fallbackDuration, bufferedSec, chapters, loopA, loopB, onSeek, onScrubChange }) => {
  const currentTime = usePlannerStore((s) => s.mediaPlayer.currentTime);
  const duration = usePlannerStore((s) => s.mediaPlayer.duration);
  const trackRef = useRef<HTMLDivElement>(null);

  const [hoverFrac, setHoverFrac] = useState<number | null>(null);
  const [draggingFrac, setDraggingFrac] = useState<number | null>(null);

  const totalDur = Math.max(1, duration || fallbackDuration || 0);
  const effectiveSec = draggingFrac !== null ? draggingFrac * totalDur : currentTime || 0;
  const playedPct = Math.min(100, Math.max(0, (effectiveSec / totalDur) * 100));
  const bufferedPct = Math.min(100, Math.max(playedPct, (bufferedSec / totalDur) * 100));

  const calcFrac = (clientX: number): number => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };

  const previewFrac = draggingFrac !== null ? draggingFrac : hoverFrac;
  const previewSec = previewFrac !== null ? previewFrac * totalDur : 0;

  const previewChapter = useMemo(() => {
    if (previewFrac === null || !chapters.length) return "";
    let title = "";
    for (const ch of chapters) {
      if (previewSec >= ch.timeSec) title = ch.title;
      else break;
    }
    return title;
  }, [previewFrac, previewSec, chapters]);

  const loopAPct = loopA !== null && totalDur > 0 ? Math.min(100, (loopA / totalDur) * 100) : null;
  const loopBPct = loopB !== null && totalDur > 0 ? Math.min(100, (loopB / totalDur) * 100) : null;

  return (
    <div className="relative px-3.5 sm:px-4 pt-2 pb-1 select-none" dir="ltr">
      {/* Floating Hover Timestamp + Chapter Preview Pill */}
      {previewFrac !== null && (
        <div
          className="pointer-events-none absolute -top-9 z-50 -translate-x-1/2 flex flex-col items-center gap-0.5"
          style={{ left: `clamp(36px, calc(${previewFrac * 100}% + 14px), calc(100% - 36px))` }}
        >
          {previewChapter && (
            <span className="px-2 py-0.5 rounded-md bg-black/85 backdrop-blur-md border border-white/10 text-[10.5px] font-bold text-white max-w-[200px] truncate shadow-lg">
              {previewChapter}
            </span>
          )}
          <span className="px-2 py-0.5 rounded-md bg-black/90 text-[11px] font-en font-bold tabular-nums text-white shadow-lg">
            {formatDuration(previewSec) || "0:00"}
          </span>
        </div>
      )}

      {/* Interactive Scrubbing Hit-Area (22px tall for effortless mouse & touch scrubbing!) */}
      <div
        ref={trackRef}
        role="slider"
        aria-label="نوار پیشرفت ویدیو"
        aria-valuemin={0}
        aria-valuemax={Math.floor(totalDur)}
        aria-valuenow={Math.floor(effectiveSec)}
        tabIndex={0}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          const f = calcFrac(e.clientX);
          setDraggingFrac(f);
          setHoverFrac(f);
          onScrubChange?.(true);
        }}
        onPointerMove={(e) => {
          const f = calcFrac(e.clientX);
          setHoverFrac(f);
          if (draggingFrac !== null) setDraggingFrac(f);
        }}
        onPointerUp={(e) => {
          if (draggingFrac !== null) {
            const f = calcFrac(e.clientX);
            onSeek(f * totalDur);
            setDraggingFrac(null);
            onScrubChange?.(false);
          }
        }}
        onPointerCancel={() => {
          setDraggingFrac(null);
          onScrubChange?.(false);
        }}
        onPointerLeave={() => {
          if (draggingFrac === null) setHoverFrac(null);
        }}
        className="group/bar relative h-5 flex items-center cursor-pointer touch-none"
      >
        {/* Base Track (3.5px idle -> 6px on hover/drag, exact YouTube ergonomics!) */}
        <div
          className={clsx(
            "relative w-full rounded-full bg-white/22 overflow-hidden transition-all duration-150",
            hoverFrac !== null || draggingFrac !== null ? "h-[6px]" : "h-[3.5px]"
          )}
        >
          {/* Buffered Fill */}
          <div
            className="absolute inset-y-0 left-0 bg-white/35 transition-[width] duration-200"
            style={{ width: `${bufferedPct}%` }}
          />

          {/* Hover Ghost Fill */}
          {hoverFrac !== null && (
            <div
              className="absolute inset-y-0 left-0 bg-white/25"
              style={{ width: `${hoverFrac * 100}%` }}
            />
          )}

          {/* YouTube Signature Crimson Played Fill */}
          <div
            className="absolute inset-y-0 left-0 rounded-full"
            style={{
              width: `${playedPct}%`,
              background: "linear-gradient(90deg, #ff0033 0%, #ff2d55 100%)",
            }}
          />

          {/* A-B Loop Range Highlight */}
          {loopAPct !== null && loopBPct !== null && loopBPct > loopAPct && (
            <div
              className="absolute inset-y-0 bg-accent/90"
              style={{ left: `${loopAPct}%`, width: `${loopBPct - loopAPct}%` }}
            />
          )}

          {/* Chapter Gap Markers */}
          {chapters.length > 1 &&
            chapters.slice(1).map((ch) => {
              const p = (ch.timeSec / totalDur) * 100;
              if (p <= 0 || p >= 100) return null;
              return (
                <span
                  key={ch.timeSec}
                  className="absolute inset-y-0 w-[2px] bg-black/80"
                  style={{ left: `${p}%` }}
                />
              );
            })}
        </div>

        {/* Glowing Red Scrubber Thumb (scales smoothly on hover/drag) */}
        <span
          className={clsx(
            "pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 rounded-full bg-[#ff0033] shadow-[0_0_10px_rgba(255,0,51,0.75)] ring-2 ring-white/90 transition-transform duration-150",
            hoverFrac !== null || draggingFrac !== null ? "w-3.5 h-3.5 scale-100" : "w-3 h-3 scale-0"
          )}
          style={{ left: `${playedPct}%` }}
        />
      </div>
    </div>
  );
};

/* =========================================================================
   2. ISOLATED TIME & CHAPTER READOUT + SUBTITLE OVERLAY
   ========================================================================= */
const PlayerTimeAndChapter: React.FC<{
  fallbackDuration: number;
  chapters: YouTubeChapter[];
}> = ({ fallbackDuration, chapters }) => {
  const currentTime = usePlannerStore((s) => s.mediaPlayer.currentTime);
  const duration = usePlannerStore((s) => s.mediaPlayer.duration);
  const dur = duration || fallbackDuration || 0;

  let activeChapter = "";
  if (chapters.length) {
    for (const ch of chapters) {
      if ((currentTime || 0) >= ch.timeSec) activeChapter = ch.title;
      else break;
    }
  }

  return (
    <div className="flex items-center gap-2 min-w-0">
      <span dir="ltr" className="text-[11.5px] font-en tabular-nums text-white/90 select-none whitespace-nowrap">
        <span>{formatDuration(currentTime) || "0:00"}</span>
        <span className="opacity-45 mx-1">/</span>
        <span className="opacity-70">{formatDuration(dur) || "--:--"}</span>
      </span>
      {activeChapter && (
        <span className="hidden lg:inline-flex items-center text-[11px] text-white/75 truncate max-w-[160px] before:content-['•'] before:ml-1.5 before:opacity-50">
          {activeChapter}
        </span>
      )}
    </div>
  );
};

const BilingualSubtitleOverlay: React.FC<{
  cues: SubtitleCue[];
  enabled: boolean;
  size: SubtitleSize;
  controlsVisible: boolean;
}> = ({ cues, enabled, size, controlsVisible }) => {
  const currentTime = usePlannerStore((s) => s.mediaPlayer.currentTime);
  if (!enabled || !cues.length) return null;

  const t = currentTime || 0;
  let activeText = "";
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i];
    if (t >= c.start && t <= c.end) {
      activeText = c.text;
      break;
    }
    if (c.start > t) break;
  }
  if (!activeText) return null;

  const bidi = getBidiTextClasses(activeText);
  const sizeCls =
    size === "sm"
      ? "text-xs sm:text-sm"
      : size === "lg"
      ? "text-base sm:text-xl"
      : "text-sm sm:text-base";

  return (
    <div
      className={clsx(
        "pointer-events-none absolute inset-x-4 z-30 flex justify-center transition-all duration-200",
        controlsVisible ? "bottom-20 sm:bottom-22" : "bottom-5 sm:bottom-7"
      )}
    >
      <div
        dir={bidi.dir}
        className={clsx(
          bidi.className,
          sizeCls,
          "px-3.5 py-1.5 rounded-xl bg-black/78 backdrop-blur-xs text-white font-semibold leading-relaxed text-center max-w-[88%] whitespace-pre-line shadow-[0_2px_12px_rgba(0,0,0,0.65)]"
        )}
      >
        {activeText}
      </div>
    </div>
  );
};

/* =========================================================================
   3. MAIN UNIFIED CINEMA MEDIA PLAYER (Native HTML5 + Chromeless Embed)
   ========================================================================= */
interface Props {
  item: MediaItem;
  compact?: boolean;
  chapters?: YouTubeChapter[];
  preResolvedStream?: ResolvedYouTubeStream | null;
  seekRequest?: { sec: number; nonce: number } | null;
  theaterMode?: boolean;
  onToggleTheater?: () => void;
  focusCinema?: boolean;
  onToggleFocusCinema?: () => void;
  autoplayNext?: boolean;
  prevItemTitle?: string;
  nextItemTitle?: string;
  onPrevOverride?: () => void;
  onNextOverride?: () => void;
  onResolvedStream?: (stream: ResolvedYouTubeStream) => void;
  onEndedOverride?: () => void;
  onCaptureTimestamp?: (sec: number) => void;
  onQuickSaveNote?: (sec: number, text: string) => void;
}

const YT_SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const PRO_SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
const EMBED_QUALITIES = [
  { id: "default", label: "خودکار (Auto)" },
  { id: "hd1080", label: "1080p HD" },
  { id: "hd720", label: "720p HD" },
  { id: "large", label: "480p" },
  { id: "medium", label: "360p" },
];

let _ytWidgetCounter = 1;

export const SmartMediaPlayer: React.FC<Props> = ({
  item,
  compact = false,
  chapters = [],
  preResolvedStream,
  seekRequest,
  theaterMode = false,
  onToggleTheater,
  focusCinema = false,
  onToggleFocusCinema,
  autoplayNext = true,
  prevItemTitle = "",
  nextItemTitle = "",
  onPrevOverride,
  onNextOverride,
  onResolvedStream,
  onEndedOverride,
  onCaptureTimestamp,
  onQuickSaveNote,
}) => {
  const ytProxyUrl = usePlannerStore((s) => s.data.settings.ytProxyUrl);
  const ytModeSetting = usePlannerStore((s) => s.data.settings.ytMode);
  const mpPlaying = usePlannerStore((s) => s.mediaPlayer.playing);
  const mpVolume = usePlannerStore((s) => s.mediaPlayer.volume);
  const mpPlaybackRate = usePlannerStore((s) => s.mediaPlayer.playbackRate);
  const mpShuffle = usePlannerStore((s) => s.mediaPlayer.shuffle);
  const mpRepeat = usePlannerStore((s) => s.mediaPlayer.repeat);
  const mpAudioOnly = usePlannerStore((s) => s.mediaPlayer.audioOnly);

  const updateSettings = usePlannerStore((s) => s.updateSettings);
  const recordVideoWatchProgress = usePlannerStore((s) => s.recordVideoWatchProgress);
  const addToast = usePlannerStore((s) => s.addToast);
  const playNextMedia = usePlannerStore((s) => s.playNextMedia);
  const playPrevMedia = usePlannerStore((s) => s.playPrevMedia);
  const setMediaPlaying = usePlannerStore((s) => s.setMediaPlaying);
  const setMediaAudioOnly = usePlannerStore((s) => s.setMediaAudioOnly);
  const toggleMediaShuffle = usePlannerStore((s) => s.toggleMediaShuffle);
  const cycleMediaRepeat = usePlannerStore((s) => s.cycleMediaRepeat);
  const setMediaVolume = usePlannerStore((s) => s.setMediaVolume);
  const setMediaPlaybackRate = usePlannerStore((s) => s.setMediaPlaybackRate);
  const setMediaProgress = usePlannerStore((s) => s.setMediaProgress);

  const playerContainerRef = useRef<HTMLDivElement>(null);
  const hudTimerRef = useRef<number | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const hlsRef = useRef<HlsType | null>(null);
  const ytIframeRef = useRef<HTMLIFrameElement>(null);
  const widgetIdRef = useRef<number>(_ytWidgetCounter++);
  const pendingNativePipRef = useRef<boolean>(false);

  const curTimeRef = useRef<number>(0);
  const durRef = useRef<number>(item.durationSec || 0);
  const stateRef = useRef<number>(-1);
  const endedFiredRef = useRef<boolean>(false);
  const lastUiTickSecRef = useRef<number>(-1);

  const onEndedRef = useRef(onEndedOverride);
  onEndedRef.current = onEndedOverride;
  const onNextRef = useRef(onNextOverride);
  onNextRef.current = onNextOverride;
  const onPrevRef = useRef(onPrevOverride);
  onPrevRef.current = onPrevOverride;
  const autoplayNextRef = useRef(autoplayNext);
  autoplayNextRef.current = autoplayNext;
  const repeatRef = useRef(mpRepeat);
  repeatRef.current = mpRepeat;
  const nextTitleRef = useRef(nextItemTitle);
  nextTitleRef.current = nextItemTitle;

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [embedErrorCode, setEmbedErrorCode] = useState<number | null>(null);
  const [localUrl, setLocalUrl] = useState<string | null>(null);
  const [ytStream, setYtStream] = useState<ResolvedYouTubeStream | null>(null);
  const [selectedQualityUrl, setSelectedQualityUrl] = useState<string>("");
  const [preferHls, setPreferHls] = useState<boolean>(false);
  const [hlsLevels, setHlsLevels] = useState<Array<{ index: number; label: string }>>([]);
  const [selectedHlsLevel, setSelectedHlsLevel] = useState<number>(-1);
  const [embedQuality, setEmbedQuality] = useState<string>("default");
  const [fallbackIdx, setFallbackIdx] = useState<number>(0);
  const [muted, setMuted] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [ytBridgeReady, setYtBridgeReady] = useState(false);
  const [ytIframeLoaded, setYtIframeLoaded] = useState(false);
  const [bufferedSec, setBufferedSec] = useState(0);

  // Unified HUD, Settings Popover, Subtitles, PiP, Fullscreen, Quick Note
  const [pipActive, setPipActive] = useState(false);
  const [pipLoading, setPipLoading] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsPanel, setSettingsPanel] = useState<SettingsPanel>("root");
  const [quickNoteOpen, setQuickNoteOpen] = useState(false);
  const [quickNoteText, setQuickNoteText] = useState("");
  const [quickNoteSec, setQuickNoteSec] = useState(0);
  const [gestureFlash, setGestureFlash] = useState<"play" | "pause" | "-10" | "+10" | null>(null);
  const [stallWarning, setStallWarning] = useState(false);
  const [autoNextCountdown, setAutoNextCountdown] = useState<number | null>(null);

  // Subtitles State
  const [subtitleTracks, setSubtitleTracks] = useState<YouTubeSubtitleTrack[]>([]);
  const [selectedSubCode, setSelectedSubCode] = useState<string>("");
  const [subtitlesEnabled, setSubtitlesEnabled] = useState<boolean>(false);
  const [subtitleSize, setSubtitleSize] = useState<SubtitleSize>("md");
  const [subtitleCues, setSubtitleCues] = useState<SubtitleCue[]>([]);

  // A-B Segment Loop
  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const loopARef = useRef<number | null>(null);
  const loopBRef = useRef<number | null>(null);
  loopARef.current = loopA;
  loopBRef.current = loopB;

  const ytMode: YouTubeEngineMode = ytModeSetting || "auto";
  const effectiveProxy = getEffectiveProxyUrl(ytProxyUrl);
  const posterThumb = item.videoId
    ? getFastThumbnailUrl(item.videoId, ytMode, ytProxyUrl, true)
    : item.thumbnail || "";

  // Read saved resume timestamp ONCE per video change
  const resumeStartRef = useRef<number>(0);
  const lastVideoKeyRef = useRef<string>("");
  const currentVideoKey = `${item.id}_${item.videoId || ""}_${reloadTick}`;
  if (lastVideoKeyRef.current !== currentVideoKey) {
    lastVideoKeyRef.current = currentVideoKey;
    const saved = item.videoId ? usePlannerStore.getState().data.youtubeWatchProgress?.[item.videoId] : undefined;
    resumeStartRef.current =
      saved &&
      !saved.completed &&
      saved.progressSec > 5 &&
      (!saved.durationSec || saved.progressSec < saved.durationSec - 12)
        ? Math.floor(saved.progressSec)
        : 0;
  }

  const sendYtCommand = (func: string, args: unknown[] = []) => {
    const win = ytIframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(JSON.stringify({ event: "command", func, args, id: widgetIdRef.current }), "*");
    } catch {}
  };

  const flashGesture = (g: "play" | "pause" | "-10" | "+10") => {
    setGestureFlash(g);
    window.setTimeout(() => setGestureFlash((cur) => (cur === g ? null : cur)), 550);
  };

  const bumpHud = () => {
    setHudVisible(true);
    if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
    hudTimerRef.current = window.setTimeout(() => {
      if (!settingsOpen && !quickNoteOpen && !isScrubbing && mpPlaying) {
        setHudVisible(false);
      }
    }, 3000);
  };

  useEffect(() => {
    if (!mpPlaying || settingsOpen || quickNoteOpen || isScrubbing) {
      setHudVisible(true);
      if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
    } else {
      bumpHud();
    }
  }, [mpPlaying, settingsOpen, quickNoteOpen, isScrubbing]);

  const triggerNextOrEnd = () => {
    if (repeatRef.current === "one") {
      endedFiredRef.current = false;
      const el = videoRef.current || audioRef.current;
      if (el) {
        el.currentTime = 0;
        el.play().catch(() => {});
      } else {
        sendYtCommand("seekTo", [0, true]);
        sendYtCommand("playVideo");
      }
      setMediaPlaying(true);
      return;
    }

    if (onEndedRef.current) {
      if (autoplayNextRef.current && nextTitleRef.current) {
        setAutoNextCountdown(3);
      } else if (autoplayNextRef.current) {
        onEndedRef.current();
      }
      return;
    }
    playNextMedia();
  };

  useEffect(() => {
    if (autoNextCountdown === null) return;
    if (autoNextCountdown <= 0) {
      setAutoNextCountdown(null);
      if (onEndedRef.current) onEndedRef.current();
      else playNextMedia();
      return;
    }
    const tid = window.setTimeout(() => {
      setAutoNextCountdown((c) => (c !== null ? c - 1 : null));
    }, 1000);
    return () => window.clearTimeout(tid);
  }, [autoNextCountdown]);

  // =========================================================================
  // STREAM & CAPTION RESOLUTION (Fast HTML5 Native First in `auto`, Seamless Chromeless Embed Fallback!)
  // =========================================================================
  useEffect(() => {
    let cancelled = false;
    setErrorMsg("");
    setEmbedErrorCode(null);
    setSelectedQualityUrl("");
    setPreferHls(false);
    setHlsLevels([]);
    setSelectedHlsLevel(-1);
    setFallbackIdx(0);
    setLoopA(null);
    setLoopB(null);
    setYtBridgeReady(false);
    setYtIframeLoaded(false);
    setStallWarning(false);
    setBufferedSec(0);
    setAutoNextCountdown(null);
    setSettingsOpen(false);
    setSettingsPanel("root");
    setQuickNoteOpen(false);
    setSubtitleTracks([]);
    setSubtitleCues([]);
    setSelectedSubCode("");
    setSubtitlesEnabled(false);
    endedFiredRef.current = false;
    lastUiTickSecRef.current = -1;
    curTimeRef.current = resumeStartRef.current;
    durRef.current = item.durationSec || 0;
    stateRef.current = -1;

    if (item.kind === "local-audio" || item.kind === "local-video") {
      setYtStream(null);
      setLoading(true);
      getLocalMediaUrl(item.localBlobKey || "")
        .then((url) => {
          if (cancelled) return;
          setLocalUrl(url);
          if (!url) setErrorMsg("این فایل روی دستگاه دیگری ذخیره شده و در حافظه این مرورگر موجود نیست.");
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
      return () => { cancelled = true; };
    }

    if (item.kind === "audio-url" || item.kind === "video-url") {
      setYtStream(null);
      setLocalUrl(item.url || null);
      setLoading(false);
      return;
    }

    if (item.kind === "youtube" && item.videoId) {
      setLocalUrl(null);
      const vid = item.videoId;

      if (ytMode === "direct") {
        setYtStream({
          source: "direct-embed",
          videoId: vid,
          title: item.title,
          channel: item.channel || "",
          durationSec: item.durationSec || 0,
          thumbnail: posterThumb,
          qualities: [],
          related: [],
          embedUrl: buildDirectEmbedUrl(vid, item.playlistId, true, resumeStartRef.current),
        });
        setLoading(false);
        fetchYouTubeCaptions(vid, ytProxyUrl).then((tracks) => {
          if (!cancelled && tracks.length) setSubtitleTracks(tracks);
        });
        return () => { cancelled = true; };
      }

      if (preResolvedStream && preResolvedStream.videoId === vid && reloadTick === 0) {
        setYtStream(preResolvedStream);
        if (preResolvedStream.subtitles?.length) setSubtitleTracks(preResolvedStream.subtitles);
        if (preResolvedStream.hlsUrl && !preResolvedStream.videoUrl) setPreferHls(true);
        else if (preResolvedStream.videoUrl) setSelectedQualityUrl(preResolvedStream.videoUrl);
        setLoading(false);
        return () => { cancelled = true; };
      }

      setLoading(true);
      resolveYouTubePlayable(vid, item.playlistId, ytMode, ytProxyUrl, reloadTick > 0)
        .then((resolved) => {
          if (cancelled) return;
          setYtStream(resolved);
          if (resolved.subtitles?.length) {
            setSubtitleTracks(resolved.subtitles);
          } else {
            fetchYouTubeCaptions(vid, ytProxyUrl).then((tracks) => {
              if (!cancelled && tracks.length) setSubtitleTracks(tracks);
            });
          }
          if (resolved.hlsUrl && (!resolved.videoUrl || resolved.engine === "auth-web-safari")) {
            setPreferHls(true);
          } else if (resolved.videoUrl) {
            setSelectedQualityUrl(resolved.videoUrl);
          }
          onResolvedStream?.(resolved);
        })
        .catch(() => {
          if (!cancelled) {
            // Seamless silent fallback to Chromeless Embed (controls=0) inside our exact same UI!
            setYtStream({
              source: "direct-embed",
              videoId: vid,
              title: item.title,
              channel: item.channel || "",
              durationSec: item.durationSec || 0,
              thumbnail: posterThumb,
              qualities: [],
              related: [],
              embedUrl: buildDirectEmbedUrl(vid, item.playlistId, true, resumeStartRef.current),
            });
            fetchYouTubeCaptions(vid, ytProxyUrl).then((tracks) => {
              if (!cancelled && tracks.length) setSubtitleTracks(tracks);
            });
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
      return () => { cancelled = true; };
    }
  }, [item.id, item.kind, item.videoId, item.playlistId, item.localBlobKey, item.url, ytMode, ytProxyUrl, reloadTick, preResolvedStream]);

  // Fetch WebVTT cues whenever subtitle track is turned on
  const activeSubtitleTrack = useMemo(
    () => subtitleTracks.find((t) => t.code === selectedSubCode) || null,
    [subtitleTracks, selectedSubCode]
  );

  useEffect(() => {
    if (!subtitlesEnabled || !activeSubtitleTrack?.url) {
      setSubtitleCues([]);
      return;
    }
    let cancelled = false;
    fetchSubtitleCues(activeSubtitleTrack.url).then((cues) => {
      if (!cancelled) setSubtitleCues(cues);
    });
    return () => { cancelled = true; };
  }, [subtitlesEnabled, activeSubtitleTrack?.url]);

  const isLocalOrDirectAudio = item.kind === "local-audio" || item.kind === "audio-url";
  const isLocalOrDirectVideo = item.kind === "local-video" || item.kind === "video-url";
  const isYouTube = item.kind === "youtube";

  const ytHasHls = Boolean(isYouTube && ytStream?.hlsUrl);
  const ytHasDirectVideo = Boolean(isYouTube && ytStream && (selectedQualityUrl || ytStream.videoUrl));
  const ytHasDirectAudio = Boolean(isYouTube && ytStream && (ytStream.audioUrl || ytStream.videoUrl));

  const useHlsPlayback = Boolean(
    isYouTube &&
      ytMode !== "direct" &&
      ytHasHls &&
      (preferHls || !ytHasDirectVideo || (mpAudioOnly && !ytHasDirectAudio))
  );
  const useNativeYtAudio = Boolean(isYouTube && ytMode !== "direct" && mpAudioOnly && ytHasDirectAudio && !useHlsPlayback);
  const useNativeYtVideo = Boolean(
    isYouTube && ytMode !== "direct" && ((!mpAudioOnly && (ytHasDirectVideo || ytHasHls)) || useHlsPlayback)
  );
  // Seamless fallback to Chromeless Embed (`controls=0`) whenever native stream isn't active!
  const useChromelessEmbed = Boolean(
    isYouTube && !loading && !useNativeYtAudio && !useNativeYtVideo && Boolean(item.videoId)
  );

  const isNativeElement = isLocalOrDirectAudio || isLocalOrDirectVideo || useNativeYtAudio || useNativeYtVideo;
  const hasControllablePlayer = isNativeElement || useChromelessEmbed;

  const nativeSrc = isLocalOrDirectAudio || isLocalOrDirectVideo
    ? localUrl || ""
    : useNativeYtAudio
    ? ytStream?.audioUrl || ytStream?.videoUrl || ""
    : useHlsPlayback
    ? ""
    : selectedQualityUrl || ytStream?.videoUrl || "";

  // Strictly memoized Chromeless Embed URL (`controls=0`) -> NEVER reloads on Theater, Fullscreen, Settings, or Focus!
  const chromelessEmbedSrc = useMemo(() => {
    if (!useChromelessEmbed || !item.videoId) return "";
    const base = buildDirectEmbedUrl(item.videoId, item.playlistId, true, resumeStartRef.current);
    return `${base}&widgetid=${widgetIdRef.current}`;
  }, [useChromelessEmbed, item.videoId, item.playlistId, reloadTick]);

  // =========================================================================
  // TWO-WAY CHROMELESS EMBED BRIDGE (1Hz Throttled UI + 12s Watch Progress Sync)
  // =========================================================================
  useEffect(() => {
    if (!useChromelessEmbed || !item.videoId) return;
    let lastSaveTs = 0;
    let gotFirstMessage = false;

    const sendHandshake = () => {
      const win = ytIframeRef.current?.contentWindow;
      if (!win) return;
      try {
        win.postMessage(JSON.stringify({ event: "listening", id: widgetIdRef.current, channel: "widget" }), "*");
        win.postMessage(JSON.stringify({ event: "command", func: "addEventListener", args: ["onStateChange"], id: widgetIdRef.current }), "*");
        win.postMessage(JSON.stringify({ event: "command", func: "addEventListener", args: ["onError"], id: widgetIdRef.current }), "*");
      } catch {}
    };

    const handshakeTimer = window.setInterval(() => {
      if (gotFirstMessage) {
        window.clearInterval(handshakeTimer);
        return;
      }
      sendHandshake();
    }, 350);

    const onMessage = (ev: MessageEvent) => {
      if (!ev.origin || (!ev.origin.includes("youtube.com") && !ev.origin.includes("youtube-nocookie.com"))) return;
      if (ytIframeRef.current?.contentWindow && ev.source !== ytIframeRef.current.contentWindow) return;
      let msg: { event?: string; info?: unknown } | null = null;
      try {
        msg = typeof ev.data === "string" ? JSON.parse(ev.data) : ev.data;
      } catch {
        return;
      }
      if (!msg || typeof msg !== "object") return;

      if (!gotFirstMessage) {
        gotFirstMessage = true;
        setYtBridgeReady(true);
        setYtIframeLoaded(true);
        setStallWarning(false);
      }

      if (msg.event === "onReady") {
        setYtBridgeReady(true);
        setYtIframeLoaded(true);
        setStallWarning(false);
        sendYtCommand("setVolume", [Math.round((muted ? 0 : mpVolume) * 100)]);
        sendYtCommand("setPlaybackRate", [Math.min(2, mpPlaybackRate)]);
        return;
      }

      if (msg.event === "onError") {
        setEmbedErrorCode(Number(msg.info) || 150);
        return;
      }

      const handleState = (st: number) => {
        stateRef.current = st;
        if (st === 1) {
          endedFiredRef.current = false;
          setEmbedErrorCode(null);
          setAutoNextCountdown(null);
          setMediaPlaying(true);
        } else if (st === 2) {
          setMediaPlaying(false);
          if (item.videoId && curTimeRef.current > 1) {
            const d = durRef.current || item.durationSec || 0;
            recordVideoWatchProgress(item.videoId, curTimeRef.current, d);
            reportYouTubeWatchProgress(item.videoId, curTimeRef.current, d, "paused", ytProxyUrl);
          }
        } else if (st === 0 && !endedFiredRef.current) {
          endedFiredRef.current = true;
          setMediaPlaying(false);
          if (item.videoId) {
            const d = durRef.current || item.durationSec || curTimeRef.current || 60;
            recordVideoWatchProgress(item.videoId, d, d);
            reportYouTubeWatchProgress(item.videoId, d, d, "ended", ytProxyUrl);
          }
          triggerNextOrEnd();
        }
      };

      if (msg.event === "onStateChange" && typeof msg.info === "number") {
        handleState(msg.info);
        return;
      }

      if (msg.event === "infoDelivery" && msg.info && typeof msg.info === "object") {
        const info = msg.info as {
          currentTime?: number;
          duration?: number;
          videoLoadedFraction?: number;
          playerState?: number;
        };
        if (typeof info.duration === "number" && info.duration > 0) {
          durRef.current = info.duration;
        }
        if (typeof info.videoLoadedFraction === "number" && durRef.current > 0) {
          setBufferedSec(info.videoLoadedFraction * durRef.current);
        }
        if (typeof info.currentTime === "number" && Number.isFinite(info.currentTime)) {
          curTimeRef.current = info.currentTime;

          const a = loopARef.current;
          const b = loopBRef.current;
          if (a !== null && b !== null && b > a + 0.5 && info.currentTime >= b) {
            sendYtCommand("seekTo", [a, true]);
          }

          const intSec = Math.floor(info.currentTime);
          if (intSec !== lastUiTickSecRef.current) {
            lastUiTickSecRef.current = intSec;
            setMediaProgress(info.currentTime, durRef.current || item.durationSec || 0);
          }

          const now = Date.now();
          if (item.videoId && info.currentTime > 2 && now - lastSaveTs > 12000) {
            lastSaveTs = now;
            const d = durRef.current || item.durationSec || 0;
            recordVideoWatchProgress(item.videoId, info.currentTime, d);
            reportYouTubeWatchProgress(item.videoId, info.currentTime, d, "playing", ytProxyUrl);
          }
        }
        if (typeof info.playerState === "number") {
          handleState(info.playerState);
        }
      }
    };

    window.addEventListener("message", onMessage);
    return () => {
      window.clearInterval(handshakeTimer);
      window.removeEventListener("message", onMessage);
      if (item.videoId && curTimeRef.current > 1.5) {
        const d = durRef.current || item.durationSec || 0;
        recordVideoWatchProgress(item.videoId, curTimeRef.current, d);
        reportYouTubeWatchProgress(item.videoId, curTimeRef.current, d, "paused", ytProxyUrl);
      }
    };
  }, [useChromelessEmbed, item.videoId, reloadTick]);

  // Attach lazy-loaded hls.js ONLY when Native HLS playback is active
  useEffect(() => {
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    setHlsLevels([]);
    setSelectedHlsLevel(-1);

    const hlsUrl = ytStream?.hlsUrl;
    const videoEl = videoRef.current;
    if (!useHlsPlayback || !hlsUrl || !videoEl) return;

    let cancelled = false;
    const initHls = async () => {
      const { default: Hls } = await import("hls.js");
      if (cancelled) return;
      if (Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: false,
          lowLatencyMode: false,
          backBufferLength: 60,
          maxBufferLength: 30,
        });
        hlsRef.current = hls;

        hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
          if (cancelled) return;
          const seen = new Set<string>();
          const lvls: Array<{ index: number; label: string }> = [];
          (data.levels || []).forEach((lv, idx) => {
            const lbl = lv.height ? `${lv.height}p` : `سطح ${idx + 1}`;
            if (!seen.has(lbl)) {
              seen.add(lbl);
              lvls.push({ index: idx, label: lbl });
            }
          });
          lvls.sort((a, b) => parseInt(b.label, 10) - parseInt(a.label, 10));
          setHlsLevels(lvls);
          if (resumeStartRef.current > 2) {
            try { videoEl.currentTime = resumeStartRef.current; } catch {}
          }
          videoEl.play().catch(() => {});
          // If user requested Native PiP from Embed mode, enter TRUE Native OS PiP right away!
          if (pendingNativePipRef.current) {
            pendingNativePipRef.current = false;
            setPipLoading(false);
            if (document.pictureInPictureEnabled) {
              videoEl.requestPictureInPicture().then(() => setPipActive(true)).catch(() => {});
            }
          }
        });

        hls.on(Hls.Events.ERROR, (_evt, data) => {
          if (cancelled || !data.fatal) return;
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError();
            return;
          }
          hls.destroy();
          hlsRef.current = null;
          if (ytStream?.videoUrl && preferHls) {
            setPreferHls(false);
            setSelectedQualityUrl(ytStream.videoUrl);
            return;
          }
          // Seamless silent fallback to Chromeless Embed (`controls=0`)!
          setYtStream((prev) =>
            prev
              ? {
                  ...prev,
                  source: "direct-embed",
                  videoUrl: undefined,
                  audioUrl: undefined,
                  hlsUrl: undefined,
                }
              : prev
          );
        });

        hls.loadSource(hlsUrl);
        hls.attachMedia(videoEl);
      } else if (videoEl.canPlayType("application/vnd.apple.mpegurl")) {
        videoEl.src = hlsUrl;
        videoEl.play().catch(() => {});
      } else if (ytStream?.videoUrl) {
        setPreferHls(false);
        setSelectedQualityUrl(ytStream.videoUrl);
      }
    };
    initHls().catch(() => {});

    return () => {
      cancelled = true;
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [useHlsPlayback, ytStream?.hlsUrl, ytStream?.videoUrl]);

  const activeMediaEl = (): HTMLMediaElement | null => videoRef.current || audioRef.current;

  useEffect(() => {
    const el = activeMediaEl();
    if (el) {
      el.volume = muted ? 0 : mpVolume;
      el.playbackRate = mpPlaybackRate;
    }
    if (useChromelessEmbed && ytBridgeReady) {
      if (muted) sendYtCommand("mute");
      else {
        sendYtCommand("unMute");
        sendYtCommand("setVolume", [Math.round(mpVolume * 100)]);
      }
      sendYtCommand("setPlaybackRate", [Math.min(2, mpPlaybackRate)]);
    }
  }, [mpVolume, mpPlaybackRate, muted, localUrl, ytStream, mpAudioOnly, selectedQualityUrl, useHlsPlayback, useChromelessEmbed, ytBridgeReady]);

  useEffect(() => {
    if (!seekRequest) return;
    const sec = Math.max(0, seekRequest.sec);
    const el = activeMediaEl();
    if (el) {
      el.currentTime = sec;
      setMediaProgress(sec, el.duration || durRef.current);
      el.play().catch(() => {});
      setMediaPlaying(true);
      return;
    }
    if (useChromelessEmbed) {
      curTimeRef.current = sec;
      sendYtCommand("seekTo", [sec, true]);
      sendYtCommand("playVideo");
      setMediaProgress(sec, durRef.current || item.durationSec || 0);
      setMediaPlaying(true);
    }
  }, [seekRequest?.nonce]);

  // Fullscreen listener
  useEffect(() => {
    const onFsChange = () => {
      const fsEl =
        document.fullscreenElement ||
        (document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement;
      const active = Boolean(fsEl && playerContainerRef.current && fsEl === playerContainerRef.current);
      setIsFullscreen(active);
      bumpHud();
    };
    document.addEventListener("fullscreenchange", onFsChange);
    document.addEventListener("webkitfullscreenchange", onFsChange as EventListener);
    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      document.removeEventListener("webkitfullscreenchange", onFsChange as EventListener);
      if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
    };
  }, []);

  const toggleContainerFullscreen = async () => {
    const el = playerContainerRef.current as (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> }) | null;
    if (!el) return;
    try {
      const fsEl =
        document.fullscreenElement ||
        (document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement;
      if (fsEl) {
        if (document.exitFullscreen) await document.exitFullscreen();
        else await (document as Document & { webkitExitFullscreen?: () => Promise<void> }).webkitExitFullscreen?.();
      } else {
        if (el.requestFullscreen) await el.requestFullscreen();
        else if (el.webkitRequestFullscreen) await el.webkitRequestFullscreen();
      }
    } catch {}
  };

  useEffect(() => {
    if (!useChromelessEmbed || ytIframeLoaded || embedErrorCode !== null) {
      setStallWarning(false);
      return;
    }
    const tid = window.setTimeout(() => {
      if (!ytIframeLoaded) setStallWarning(true);
    }, 7000);
    return () => window.clearTimeout(tid);
  }, [useChromelessEmbed, ytIframeLoaded, embedErrorCode, item.videoId, reloadTick]);

  const getCurrentSec = (): number => {
    const el = activeMediaEl();
    if (el) return el.currentTime || 0;
    return curTimeRef.current || usePlannerStore.getState().mediaPlayer.currentTime || 0;
  };

  const getDurationSec = (): number => {
    const el = activeMediaEl();
    if (el && Number.isFinite(el.duration) && el.duration > 0) return el.duration;
    if (durRef.current > 0) return durRef.current;
    return usePlannerStore.getState().mediaPlayer.duration || item.durationSec || 0;
  };

  const handleSeek = (sec: number) => {
    const dur = getDurationSec();
    const clamped = Math.max(0, dur > 0 ? Math.min(dur, sec) : sec);
    const el = activeMediaEl();
    if (el) {
      el.currentTime = clamped;
      curTimeRef.current = clamped;
      lastUiTickSecRef.current = Math.floor(clamped);
      setMediaProgress(clamped, dur);
      return;
    }
    if (useChromelessEmbed) {
      curTimeRef.current = clamped;
      lastUiTickSecRef.current = Math.floor(clamped);
      sendYtCommand("seekTo", [clamped, true]);
      setMediaProgress(clamped, dur);
    }
  };

  const togglePlay = () => {
    const el = activeMediaEl();
    if (el) {
      if (el.paused) {
        el.play().catch(() => {});
        setMediaPlaying(true);
        flashGesture("play");
      } else {
        el.pause();
        setMediaPlaying(false);
        flashGesture("pause");
      }
      return;
    }
    if (useChromelessEmbed) {
      if (stateRef.current === 1 || mpPlaying) {
        sendYtCommand("pauseVideo");
        setMediaPlaying(false);
        flashGesture("pause");
      } else {
        sendYtCommand("playVideo");
        setMediaPlaying(true);
        flashGesture("play");
      }
    }
  };

  // =========================================================================
  // TRUE NATIVE OS BORDERLESS PiP (`video.requestPictureInPicture()`) — ZERO MINI BROWSER WINDOW!
  // =========================================================================
  const handleNativePiP = async () => {
    if (!document.pictureInPictureEnabled) {
      addToast("مرورگر شما از Picture-in-Picture بومی پشتیبانی نمی‌کند.", { type: "warn" });
      return;
    }

    if (document.pictureInPictureElement) {
      try {
        await document.exitPictureInPicture();
        setPipActive(false);
      } catch {}
      return;
    }

    // 1. Direct instant Native OS PiP when HTML5 <video> is mounted!
    if (videoRef.current) {
      try {
        await videoRef.current.requestPictureInPicture();
        setPipActive(true);
        videoRef.current.addEventListener("leavepictureinpicture", () => setPipActive(false), { once: true });
        return;
      } catch {
        addToast("برای فعال شدن PiP بومی، ابتدا پخش ویدیو را شروع کنید.", { type: "warn" });
        return;
      }
    }

    // 2. If currently on Chromeless Embed: resolve native HTML5 stream on-demand so we can launch REAL Native OS PiP!
    if (isYouTube && item.videoId && effectiveProxy) {
      setPipLoading(true);
      try {
        resumeStartRef.current = Math.floor(getCurrentSec());
        const resolved = await resolveYouTubePlayable(item.videoId, item.playlistId, "auto", ytProxyUrl, true);
        if (resolved.hlsUrl || resolved.videoUrl) {
          pendingNativePipRef.current = true;
          updateSettings({ ytMode: "auto" });
          setYtStream(resolved);
          if (resolved.hlsUrl && (!resolved.videoUrl || resolved.engine === "auth-web-safari")) {
            setPreferHls(true);
          } else if (resolved.videoUrl) {
            setSelectedQualityUrl(resolved.videoUrl);
          }
          addToast("در حال فعال‌سازی PiP بومی مرورگر...");
          return;
        }
      } catch {}
      setPipLoading(false);
      addToast("جریان مستقیم HTML5 این ویدیو توسط یوتیوب محدود شده است؛ برای PiP بومی روی ویدیوهای دیگر تست کنید یا YT_COOKIE ورکر را به‌روزرسانی کنید.", {
        type: "warn",
      });
    }
  };

  const handleToggleCC = () => {
    if (!subtitleTracks.length) {
      addToast("زیرنویسی برای این ویدیو ثبت نشده است.", { type: "warn" });
      return;
    }
    if (subtitlesEnabled) {
      setSubtitlesEnabled(false);
    } else {
      if (!selectedSubCode) {
        const preferred =
          subtitleTracks.find((t) => t.code.startsWith("fa")) ||
          subtitleTracks.find((t) => t.code.startsWith("en")) ||
          subtitleTracks[0];
        if (preferred) setSelectedSubCode(preferred.code);
      }
      setSubtitlesEnabled(true);
    }
  };

  // Keyboard shortcuts (Works cleanly in Normal, Theater & Fullscreen!)
  useEffect(() => {
    if (compact) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = (target?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.code === "Space" || e.code === "KeyK") {
        if (hasControllablePlayer) { e.preventDefault(); togglePlay(); }
      } else if (e.code === "KeyJ") {
        if (hasControllablePlayer) { e.preventDefault(); handleSeek(getCurrentSec() - 10); flashGesture("-10"); }
      } else if (e.code === "KeyL") {
        if (hasControllablePlayer) { e.preventDefault(); handleSeek(getCurrentSec() + 10); flashGesture("+10"); }
      } else if (e.code === "ArrowLeft") {
        if (hasControllablePlayer) { e.preventDefault(); handleSeek(getCurrentSec() - 5); }
      } else if (e.code === "ArrowRight") {
        if (hasControllablePlayer) { e.preventDefault(); handleSeek(getCurrentSec() + 5); }
      } else if (e.code === "KeyM") {
        if (hasControllablePlayer) { e.preventDefault(); setMuted((m) => !m); }
      } else if (e.code === "KeyC") {
        e.preventDefault();
        handleToggleCC();
      } else if (e.code === "KeyT" && onToggleTheater) {
        e.preventDefault();
        onToggleTheater();
      } else if (e.code === "KeyF") {
        e.preventDefault();
        toggleContainerFullscreen();
      } else if (e.shiftKey && e.code === "KeyN") {
        e.preventDefault();
        if (onNextRef.current) onNextRef.current();
        else playNextMedia();
      } else if (e.shiftKey && e.code === "KeyP") {
        e.preventDefault();
        if (onPrevRef.current) onPrevRef.current();
        else playPrevMedia();
      } else if (e.code === "KeyI") {
        e.preventDefault();
        handleNativePiP();
      } else if (e.key >= "0" && e.key <= "9" && hasControllablePlayer) {
        const dur = getDurationSec();
        if (dur > 0) {
          e.preventDefault();
          handleSeek((Number(e.key) / 10) * dur);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [compact, hasControllablePlayer, onToggleTheater, subtitleTracks, subtitlesEnabled, selectedSubCode]);

  const handleNativeTimeUpdate = (el: HTMLMediaElement) => {
    const cur = el.currentTime || 0;
    const dur = el.duration || item.durationSec || 0;
    curTimeRef.current = cur;
    durRef.current = dur;

    if (el.buffered && el.buffered.length > 0) {
      setBufferedSec(el.buffered.end(el.buffered.length - 1));
    }

    if (loopA !== null && loopB !== null && loopB > loopA + 0.5 && cur >= loopB) {
      el.currentTime = loopA;
    }

    const intSec = Math.floor(cur);
    if (intSec !== lastUiTickSecRef.current) {
      lastUiTickSecRef.current = intSec;
      setMediaProgress(cur, dur);
      if (item.videoId && intSec > 2 && intSec % 10 === 0) {
        recordVideoWatchProgress(item.videoId, cur, dur);
        reportYouTubeWatchProgress(item.videoId, cur, dur, "playing", ytProxyUrl);
      }
    }
  };

  const handleToggleLoopAB = () => {
    const cur = Math.floor(getCurrentSec());
    if (loopA === null) {
      setLoopA(cur);
      setLoopB(null);
    } else if (loopB === null) {
      if (cur > loopA + 1) setLoopB(cur);
      else setLoopA(null);
    } else {
      setLoopA(null);
      setLoopB(null);
    }
  };

  const handleQuickNoteClick = () => {
    const sec = Math.floor(getCurrentSec());
    if (onQuickSaveNote) {
      setQuickNoteSec(sec);
      setQuickNoteOpen((v) => !v);
      setSettingsOpen(false);
      bumpHud();
      return;
    }
    onCaptureTimestamp?.(sec);
  };

  const speedList = useChromelessEmbed ? YT_SPEEDS : PRO_SPEEDS;
  const titleBidi = useMemo(() => getBidiTextClasses(item.title), [item.title]);

  const activeQualityLabel = useMemo(() => {
    if (useHlsPlayback) {
      if (selectedHlsLevel === -1) return "خودکار";
      return hlsLevels.find((l) => l.index === selectedHlsLevel)?.label || "خودکار";
    }
    if (useNativeYtVideo && ytStream?.qualities.length) {
      return ytStream.qualities.find((q) => q.url === selectedQualityUrl)?.label || ytStream.qualities[0].label;
    }
    return EMBED_QUALITIES.find((q) => q.id === embedQuality)?.label || "خودکار";
  }, [useHlsPlayback, selectedHlsLevel, hlsLevels, useNativeYtVideo, ytStream, selectedQualityUrl, embedQuality]);

  return (
    <div
      ref={playerContainerRef}
      onMouseMove={bumpHud}
      onMouseLeave={() => {
        if (mpPlaying && !settingsOpen && !quickNoteOpen && !isScrubbing) setHudVisible(false);
      }}
      onTouchStart={bumpHud}
      className={clsx(
        "sb-player-shell group/player relative rounded-2xl overflow-hidden border border-line bg-black shadow-xl select-none",
        isFullscreen
          ? "w-screen h-screen rounded-none border-0"
          : compact
          ? "min-h-[180px]"
          : theaterMode
          ? "aspect-video max-h-[78vh] w-full"
          : "aspect-video w-full"
      )}
    >
      {/* Invisible Edge Wake-Up Sensors so HUD ALWAYS wakes up cleanly even over YouTube iframe */}
      {!hudVisible && (
        <>
          <div onMouseEnter={bumpHud} className="absolute top-0 inset-x-0 h-7 z-30" />
          <div onMouseEnter={bumpHud} className="absolute bottom-0 inset-x-0 h-14 z-30" />
          {isFullscreen && (
            <>
              <div onMouseEnter={bumpHud} className="absolute inset-y-14 left-0 w-8 z-30" />
              <div onMouseEnter={bumpHud} className="absolute inset-y-14 right-0 w-8 z-30" />
            </>
          )}
        </>
      )}

      {/* =========================================================
          VIDEO STAGE (Native HTML5 <video> / Audio / Chromeless Embed `controls=0`)
         ========================================================= */}
      <div className="relative w-full h-full flex items-center justify-center bg-black overflow-hidden">
        {/* Crisp Instant Poster behind video */}
        {((useChromelessEmbed && !ytIframeLoaded) || loading) && posterThumb && (
          <img
            src={posterThumb}
            alt=""
            className="pointer-events-none absolute inset-0 z-0 w-full h-full object-cover opacity-50"
          />
        )}

        {/* Loading / Stall Pill */}
        {(loading || (useChromelessEmbed && stallWarning && !embedErrorCode)) && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2.5 pointer-events-none">
            <div className="px-4 py-2 rounded-full bg-black/75 backdrop-blur-md border border-white/10 flex items-center gap-2.5 text-xs text-white font-bold shadow-xl pointer-events-auto">
              <Loader2 className="w-4 h-4 animate-spin text-accent" />
              <span>{stallWarning ? "بارگذاری ویدیو طولانی شد..." : "در حال اتصال سریع..."}</span>
            </div>
            {stallWarning && (
              <button
                type="button"
                onClick={() => {
                  setStallWarning(false);
                  setReloadTick((t) => t + 1);
                }}
                className="pointer-events-auto h-8 px-4 rounded-full bg-accent text-accent-fg text-xs font-bold shadow-lg"
              >
                تلاش مجدد
              </button>
            )}
          </div>
        )}

        {/* Center Gesture Ripple Indicator (Play / Pause / -10s / +10s) */}
        {gestureFlash && (
          <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center">
            <div className="w-16 h-16 rounded-full bg-black/65 backdrop-blur-md border border-white/15 text-white flex items-center justify-center shadow-2xl animate-pop">
              {gestureFlash === "play" ? (
                <Play className="w-7 h-7 fill-current ml-0.5" />
              ) : gestureFlash === "pause" ? (
                <Pause className="w-7 h-7" />
              ) : (
                <span className="text-sm font-en font-bold">{gestureFlash}s</span>
              )}
            </div>
          </div>
        )}

        {/* Auto-Next Countdown Overlay */}
        {autoNextCountdown !== null && (
          <div className="absolute inset-0 z-40 bg-black/82 backdrop-blur-md flex flex-col items-center justify-center p-5 text-center gap-3 animate-fade">
            <div className="text-[11px] font-bold text-accent">پخش خودکار ویدیوی بعدی</div>
            <div className="text-sm sm:text-base font-bold text-white max-w-md line-clamp-2">
              {nextItemTitle || "ویدیوی بعدی"}
            </div>
            <div className="w-12 h-12 rounded-full bg-accent/20 border-2 border-accent text-accent flex items-center justify-center text-lg font-bold font-tnum">
              {toFaDigits(autoNextCountdown)}
            </div>
            <div className="flex items-center gap-2 mt-1">
              <button
                type="button"
                onClick={() => {
                  setAutoNextCountdown(null);
                  if (onEndedRef.current) onEndedRef.current();
                  else playNextMedia();
                }}
                className="h-9 px-4 rounded-full bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>پخش همین الان</span>
              </button>
              <button
                type="button"
                onClick={() => setAutoNextCountdown(null)}
                className="h-9 px-4 rounded-full bg-white/15 hover:bg-white/25 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <X className="w-3.5 h-3.5" />
                <span>لغو</span>
              </button>
            </div>
          </div>
        )}

        {/* Embed Error Recovery */}
        {embedErrorCode !== null && useChromelessEmbed && (
          <div className="absolute inset-0 z-40 bg-black/88 backdrop-blur-md p-6 text-center flex flex-col items-center justify-center gap-3">
            <WifiOff className="w-7 h-7 text-warn" />
            <div className="text-xs sm:text-sm font-bold text-white max-w-md">
              {embedErrorCode === 101 || embedErrorCode === 150 || embedErrorCode === 153
                ? "صاحب این ویدیو پخش Embed را محدود کرده است."
                : "پخش این ویدیو با خطا مواجه شد."}
            </div>
            <div className="flex items-center flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setEmbedErrorCode(null);
                  setReloadTick((t) => t + 1);
                }}
                className="h-9 px-4 rounded-full bg-accent text-accent-fg text-xs font-bold inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>تلاش مجدد</span>
              </button>
              {item.videoId && (
                <a
                  href={`https://www.youtube.com/watch?v=${item.videoId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-9 px-4 rounded-full bg-white/15 hover:bg-white/25 text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Youtube className="w-3.5 h-3.5 text-red-400" />
                  <span>مشاهده در یوتیوب</span>
                </a>
              )}
              {(onNextOverride || onEndedOverride) && (
                <button
                  type="button"
                  onClick={() => {
                    setEmbedErrorCode(null);
                    if (onNextOverride) onNextOverride();
                    else onEndedOverride?.();
                  }}
                  className="h-9 px-4 rounded-full bg-white/10 hover:bg-white/20 text-white text-xs font-bold"
                >
                  ویدیوی بعدی
                </button>
              )}
            </div>
          </div>
        )}

        {errorMsg ? (
          <div className="relative z-20 p-6 text-center flex flex-col items-center gap-3 text-xs text-white/85">
            <WifiOff className="w-7 h-7 text-warn" />
            <p className="max-w-sm leading-6">{errorMsg}</p>
            <button
              type="button"
              onClick={() => {
                setErrorMsg("");
                setReloadTick((t) => t + 1);
              }}
              className="h-9 px-4 rounded-full bg-accent text-accent-fg font-bold inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>تلاش مجدد</span>
            </button>
          </div>
        ) : useNativeYtVideo || (isLocalOrDirectVideo && !mpAudioOnly) ? (
          <div className="relative w-full h-full flex items-center justify-center">
            {useHlsPlayback && mpAudioOnly && (
              <div className="absolute inset-0 z-10 p-5 flex flex-col items-center justify-center gap-3 overflow-hidden text-center bg-[#0a0b0e]">
                {posterThumb && (
                  <img
                    src={posterThumb}
                    alt=""
                    className="absolute inset-0 w-full h-full object-cover opacity-20 blur-xl scale-110 pointer-events-none"
                  />
                )}
                <div className="relative z-10 flex flex-col items-center gap-3">
                  {posterThumb ? (
                    <img
                      src={posterThumb}
                      alt={item.title}
                      className={clsx("rounded-2xl object-cover border border-white/15 shadow-2xl", compact ? "w-20 h-14" : "w-56 aspect-video")}
                    />
                  ) : (
                    <div className={clsx("rounded-2xl bg-accent-soft border border-accent-border text-accent flex items-center justify-center", compact ? "w-14 h-14" : "w-20 h-20")}>
                      <Headphones className={compact ? "w-6 h-6" : "w-9 h-9"} />
                    </div>
                  )}
                  <div className="min-w-0 max-w-md px-2">
                    <div className="text-sm font-bold text-white truncate">{item.title}</div>
                    {item.channel && <div className="text-xs text-white/65 mt-0.5 truncate">{item.channel}</div>}
                  </div>
                </div>
              </div>
            )}

            <video
              ref={videoRef}
              key={useHlsPlayback ? `hls:${ytStream?.hlsUrl}` : nativeSrc}
              src={useHlsPlayback ? undefined : nativeSrc}
              poster={posterThumb}
              crossOrigin="anonymous"
              autoPlay={mpPlaying}
              playsInline
              controls={false}
              onClick={() => {
                setSettingsOpen(false);
                togglePlay();
              }}
              onDoubleClick={() => toggleContainerFullscreen()}
              onLoadedMetadata={(e) => {
                if (resumeStartRef.current > 2 && e.currentTarget.currentTime < 2) {
                  try { e.currentTarget.currentTime = resumeStartRef.current; } catch {}
                }
                if (pendingNativePipRef.current && document.pictureInPictureEnabled) {
                  pendingNativePipRef.current = false;
                  setPipLoading(false);
                  e.currentTarget.requestPictureInPicture().then(() => setPipActive(true)).catch(() => {});
                }
              }}
              onPlay={() => setMediaPlaying(true)}
              onPause={(e) => {
                setMediaPlaying(false);
                if (item.videoId && e.currentTarget.currentTime > 1.5) {
                  recordVideoWatchProgress(item.videoId, e.currentTarget.currentTime, e.currentTarget.duration || item.durationSec || 0);
                }
              }}
              onTimeUpdate={(e) => handleNativeTimeUpdate(e.currentTarget)}
              onEnded={() => {
                if (item.videoId) {
                  const d = videoRef.current?.duration || item.durationSec || 60;
                  recordVideoWatchProgress(item.videoId, d, d);
                }
                triggerNextOrEnd();
              }}
              onError={() => {
                if (useHlsPlayback) return;
                if (isYouTube && ytStream?.hlsUrl && !preferHls) {
                  setPreferHls(true);
                  return;
                }
                const fbList = ytStream?.fallbackVideoUrls || [];
                if (isYouTube && fallbackIdx < fbList.length) {
                  const nextUrl = fbList[fallbackIdx];
                  setFallbackIdx((i) => i + 1);
                  setSelectedQualityUrl(nextUrl);
                  return;
                }
                // Seamless fallback to Chromeless Embed (`controls=0`)!
                if (isYouTube) {
                  setYtStream((prev) =>
                    prev
                      ? { ...prev, source: "direct-embed", videoUrl: undefined, audioUrl: undefined, hlsUrl: undefined }
                      : prev
                  );
                } else {
                  setErrorMsg("پخش ویدیو با خطا مواجه شد.");
                }
              }}
              className={clsx(
                "w-full h-full object-contain bg-black cursor-pointer",
                useHlsPlayback && mpAudioOnly && "opacity-0 pointer-events-none"
              )}
            >
              {/* Real WebVTT <track> so Native OS PiP renders subtitles when active! */}
              {subtitlesEnabled && activeSubtitleTrack?.url && (
                <track
                  key={activeSubtitleTrack.url}
                  kind="subtitles"
                  src={activeSubtitleTrack.url}
                  srcLang={activeSubtitleTrack.code}
                  label={activeSubtitleTrack.label}
                  default={pipActive}
                />
              )}
            </video>
          </div>
        ) : useNativeYtAudio || isLocalOrDirectAudio || (isLocalOrDirectVideo && mpAudioOnly) ? (
          <div className="relative w-full h-full p-5 flex flex-col items-center justify-center gap-3 overflow-hidden text-center">
            {posterThumb && (
              <img
                src={posterThumb}
                alt=""
                className="absolute inset-0 w-full h-full object-cover opacity-20 blur-xl scale-110 pointer-events-none"
              />
            )}
            <div className="relative z-10 flex flex-col items-center gap-3">
              {posterThumb ? (
                <img
                  src={posterThumb}
                  alt={item.title}
                  className={clsx("rounded-2xl object-cover border border-white/15 shadow-2xl", compact ? "w-20 h-14" : "w-56 aspect-video")}
                />
              ) : (
                <div className={clsx("rounded-2xl bg-accent-soft border border-accent-border text-accent flex items-center justify-center", compact ? "w-14 h-14" : "w-20 h-20")}>
                  <Headphones className={compact ? "w-6 h-6" : "w-9 h-9"} />
                </div>
              )}
              <div className="min-w-0 max-w-md px-2">
                <div className="text-sm font-bold text-white truncate">{item.title}</div>
                {item.channel && <div className="text-xs text-white/65 mt-0.5 truncate">{item.channel}</div>}
              </div>
            </div>
            <audio
              ref={audioRef}
              key={nativeSrc}
              src={nativeSrc}
              autoPlay={mpPlaying}
              onPlay={() => setMediaPlaying(true)}
              onPause={() => setMediaPlaying(false)}
              onTimeUpdate={(e) => handleNativeTimeUpdate(e.currentTarget)}
              onEnded={() => triggerNextOrEnd()}
              onError={() => {
                if (isYouTube && ytStream?.hlsUrl) setPreferHls(true);
                else setErrorMsg("فایل صوتی قابل پخش نیست.");
              }}
            />
          </div>
        ) : useChromelessEmbed && chromelessEmbedSrc ? (
          <div className="relative z-10 w-full h-full">
            <iframe
              ref={ytIframeRef}
              key={`${item.videoId}-${reloadTick}`}
              src={chromelessEmbedSrc}
              title={item.title}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              referrerPolicy="strict-origin-when-cross-origin"
              onLoad={() => {
                setYtIframeLoaded(true);
                setStallWarning(false);
                const win = ytIframeRef.current?.contentWindow;
                if (win) {
                  try {
                    win.postMessage(JSON.stringify({ event: "listening", id: widgetIdRef.current, channel: "widget" }), "*");
                  } catch {}
                }
              }}
              className="w-full h-full border-0"
            />
          </div>
        ) : null}
      </div>

      {/* =========================================================
          CUSTOM BILINGUAL SUBTITLES OVERLAY (Vazirmatn + Roboto Flex)
         ========================================================= */}
      <BilingualSubtitleOverlay
        cues={subtitleCues}
        enabled={subtitlesEnabled && !pipActive}
        size={subtitleSize}
        controlsVisible={hudVisible}
      />

      {/* =========================================================
          TOP AUTO-HIDING TITLE BAR (Fullscreen & Theater Cinema)
         ========================================================= */}
      {(isFullscreen || theaterMode) && (
        <div
          className={clsx(
            "pointer-events-none absolute top-0 inset-x-0 z-30 px-4 sm:px-5 pt-3.5 pb-8 bg-gradient-to-b from-black/85 via-black/40 to-transparent flex items-start justify-between gap-4 transition-opacity duration-200",
            hudVisible ? "opacity-100" : "opacity-0"
          )}
        >
          <div className="min-w-0 flex-1">
            <div
              dir={titleBidi.dir}
              className={clsx(titleBidi.className, "text-sm sm:text-base font-bold text-white truncate drop-shadow")}
            >
              {item.title}
            </div>
            {item.channel && <div className="text-[11px] text-white/70 truncate mt-0.5">{item.channel}</div>}
          </div>
          {isFullscreen && (
            <button
              type="button"
              onClick={toggleContainerFullscreen}
              title="خروج از تمام‌صفحه (F / Esc)"
              className="pointer-events-auto h-8 px-3 rounded-full bg-white/12 hover:bg-white/25 border border-white/15 backdrop-blur-md text-white text-xs font-bold inline-flex items-center gap-1.5 transition shrink-0"
            >
              <Minimize className="w-3.5 h-3.5" />
              <span>خروج</span>
            </button>
          )}
        </div>
      )}

      {/* Fullscreen Edge Prev / Next Controls (Left = Previous, Right = Next) */}
      {isFullscreen && (
        <>
          <button
            type="button"
            dir="ltr"
            title={prevItemTitle ? `قبلی: ${prevItemTitle} (Shift+P)` : "ویدیوی قبلی (Shift+P)"}
            onClick={() => (onPrevOverride ? onPrevOverride() : playPrevMedia())}
            className={clsx(
              "absolute left-4 top-1/2 -translate-y-1/2 z-30 h-11 px-3 rounded-2xl bg-black/60 hover:bg-accent hover:text-accent-fg border border-white/15 backdrop-blur-xl text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-2xl transition-all duration-200",
              hudVisible ? "opacity-90 hover:opacity-100" : "opacity-0 pointer-events-none"
            )}
          >
            <ChevronLeft className="w-5 h-5 shrink-0" />
            <span className="hidden sm:inline font-fa max-w-[140px] truncate">
              {prevItemTitle || "ویدیوی قبلی"}
            </span>
          </button>

          <button
            type="button"
            dir="ltr"
            title={nextItemTitle ? `بعدی: ${nextItemTitle} (Shift+N)` : "ویدیوی بعدی (Shift+N)"}
            onClick={() => (onNextOverride ? onNextOverride() : playNextMedia())}
            className={clsx(
              "absolute right-4 top-1/2 -translate-y-1/2 z-30 h-11 px-3 rounded-2xl bg-black/60 hover:bg-accent hover:text-accent-fg border border-white/15 backdrop-blur-xl text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-2xl transition-all duration-200",
              hudVisible ? "opacity-90 hover:opacity-100" : "opacity-0 pointer-events-none"
            )}
          >
            <span className="hidden sm:inline font-fa max-w-[140px] truncate">
              {nextItemTitle || "ویدیوی بعدی"}
            </span>
            <ChevronRight className="w-5 h-5 shrink-0" />
          </button>
        </>
      )}

      {/* Inline Quick Timestamp Note Popover (Works in Normal, Theater & Fullscreen!) */}
      {quickNoteOpen && onQuickSaveNote && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!quickNoteText.trim()) return;
            onQuickSaveNote(quickNoteSec, quickNoteText);
            setQuickNoteText("");
            setQuickNoteOpen(false);
          }}
          className="absolute bottom-20 left-1/2 -translate-x-1/2 z-50 w-[min(92%,480px)] p-2.5 rounded-2xl bg-[#111318]/92 backdrop-blur-xl border border-white/15 shadow-2xl flex items-center gap-2 animate-pop"
        >
          <span className="px-2.5 py-1.5 rounded-xl bg-accent/20 text-accent text-xs font-en font-bold tabular-nums shrink-0" dir="ltr">
            {formatDuration(quickNoteSec) || "0:00"}
          </span>
          <input
            autoFocus
            value={quickNoteText}
            onChange={(e) => setQuickNoteText(e.target.value)}
            placeholder="یادداشت سریع در همین ثانیه..."
            className="flex-1 min-w-0 h-9 px-3 rounded-xl bg-white/10 border border-white/15 text-xs text-white placeholder:text-white/50 focus:outline-none focus:border-accent"
          />
          <button type="submit" className="h-9 px-4 rounded-xl bg-accent text-accent-fg text-xs font-bold shrink-0">
            ثبت
          </button>
          <button
            type="button"
            onClick={() => setQuickNoteOpen(false)}
            className="w-8 h-8 rounded-xl text-white/60 hover:text-white hover:bg-white/10 inline-flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </form>
      )}

      {/* =========================================================
          YOUTUBE-STYLE SETTINGS GEAR POPOVER (Quality · Speed · Subtitles · Loop · Engine)
         ========================================================= */}
      {settingsOpen && (
        <div
          dir="rtl"
          className="absolute bottom-18 right-3 sm:right-4 z-50 w-64 max-h-[68%] overflow-y-auto rounded-2xl bg-[#12141a]/95 backdrop-blur-xl border border-white/14 text-white shadow-2xl py-2 animate-pop"
        >
          {settingsPanel === "root" && (
            <div className="flex flex-col text-xs">
              {/* Quality */}
              <button
                type="button"
                onClick={() => setSettingsPanel("quality")}
                className="w-full px-3.5 py-2.5 hover:bg-white/10 flex items-center justify-between gap-2 transition"
              >
                <span className="inline-flex items-center gap-2 font-bold">
                  <Sliders className="w-4 h-4 text-white/75" />
                  <span>کیفیت ویدیو</span>
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] text-white/70 font-en">
                  <span>{activeQualityLabel}</span>
                  <ChevronLeft className="w-3.5 h-3.5" />
                </span>
              </button>

              {/* Speed */}
              <button
                type="button"
                onClick={() => setSettingsPanel("speed")}
                className="w-full px-3.5 py-2.5 hover:bg-white/10 flex items-center justify-between gap-2 transition"
              >
                <span className="inline-flex items-center gap-2 font-bold">
                  <Gauge className="w-4 h-4 text-white/75" />
                  <span>سرعت پخش</span>
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] text-white/70 font-en">
                  <span>{useChromelessEmbed ? Math.min(2, mpPlaybackRate) : mpPlaybackRate}x</span>
                  <ChevronLeft className="w-3.5 h-3.5" />
                </span>
              </button>

              {/* Subtitles / CC */}
              <button
                type="button"
                onClick={() => setSettingsPanel("subtitles")}
                className="w-full px-3.5 py-2.5 hover:bg-white/10 flex items-center justify-between gap-2 transition"
              >
                <span className="inline-flex items-center gap-2 font-bold">
                  <Subtitles className="w-4 h-4 text-white/75" />
                  <span>زیرنویس (CC)</span>
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] text-white/70 truncate max-w-[100px]">
                  <span className="truncate">
                    {subtitlesEnabled && activeSubtitleTrack ? activeSubtitleTrack.label : "خاموش"}
                  </span>
                  <ChevronLeft className="w-3.5 h-3.5 shrink-0" />
                </span>
              </button>

              {/* Repeat & Shuffle */}
              <button
                type="button"
                onClick={cycleMediaRepeat}
                className="w-full px-3.5 py-2.5 hover:bg-white/10 flex items-center justify-between gap-2 transition"
              >
                <span className="inline-flex items-center gap-2 font-bold">
                  {mpRepeat === "one" ? <Repeat1 className="w-4 h-4 text-accent" /> : <Repeat className="w-4 h-4 text-white/75" />}
                  <span>تکرار</span>
                </span>
                <span className="text-[11px] text-white/70">
                  {mpRepeat === "one" ? "همین ویدیو" : mpRepeat === "all" ? "کل لیست" : "خاموش"}
                </span>
              </button>

              <button
                type="button"
                onClick={toggleMediaShuffle}
                className="w-full px-3.5 py-2.5 hover:bg-white/10 flex items-center justify-between gap-2 transition"
              >
                <span className="inline-flex items-center gap-2 font-bold">
                  <Shuffle className={clsx("w-4 h-4", mpShuffle ? "text-accent" : "text-white/75")} />
                  <span>پخش تصادفی</span>
                </span>
                <span className="text-[11px] text-white/70">{mpShuffle ? "روشن" : "خاموش"}</span>
              </button>

              {/* Audio Only when Native */}
              {(isLocalOrDirectVideo || (isYouTube && !useChromelessEmbed)) && (
                <button
                  type="button"
                  onClick={() => setMediaAudioOnly(!mpAudioOnly)}
                  className="w-full px-3.5 py-2.5 hover:bg-white/10 flex items-center justify-between gap-2 transition"
                >
                  <span className="inline-flex items-center gap-2 font-bold">
                    {mpAudioOnly ? <Video className="w-4 h-4 text-accent" /> : <Headphones className="w-4 h-4 text-white/75" />}
                    <span>حالت فقط صدا</span>
                  </span>
                  <span className="text-[11px] text-white/70">{mpAudioOnly ? "فعال" : "خاموش"}</span>
                </button>
              )}

              {/* Engine Switcher */}
              {isYouTube && (
                <>
                  <div className="my-1 border-t border-white/10" />
                  <button
                    type="button"
                    onClick={() => setSettingsPanel("engine")}
                    className="w-full px-3.5 py-2.5 hover:bg-white/10 flex items-center justify-between gap-2 transition"
                  >
                    <span className="inline-flex items-center gap-2 font-bold">
                      <Layers className="w-4 h-4 text-white/75" />
                      <span>موتور پخش</span>
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] text-white/70">
                      <span>{!useChromelessEmbed ? "HTML5 بومی" : "Embed"}</span>
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </span>
                  </button>
                </>
              )}
            </div>
          )}

          {settingsPanel === "quality" && (
            <div className="flex flex-col text-xs">
              <button
                type="button"
                onClick={() => setSettingsPanel("root")}
                className="px-3.5 py-2 border-b border-white/10 flex items-center gap-1.5 font-bold text-white/90 hover:bg-white/5"
              >
                <ChevronRight className="w-4 h-4" />
                <span>کیفیت ویدیو</span>
              </button>
              {useHlsPlayback ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedHlsLevel(-1);
                      if (hlsRef.current) hlsRef.current.currentLevel = -1;
                      setSettingsPanel("root");
                    }}
                    className="px-3.5 py-2 hover:bg-white/10 flex items-center justify-between"
                  >
                    <span>خودکار (Auto)</span>
                    {selectedHlsLevel === -1 && <Check className="w-4 h-4 text-accent" />}
                  </button>
                  {hlsLevels.map((lv) => (
                    <button
                      key={lv.index}
                      type="button"
                      onClick={() => {
                        setSelectedHlsLevel(lv.index);
                        if (hlsRef.current) hlsRef.current.currentLevel = lv.index;
                        setSettingsPanel("root");
                      }}
                      className="px-3.5 py-2 hover:bg-white/10 flex items-center justify-between font-en"
                    >
                      <span>{lv.label}</span>
                      {selectedHlsLevel === lv.index && <Check className="w-4 h-4 text-accent" />}
                    </button>
                  ))}
                </>
              ) : useNativeYtVideo && ytStream?.qualities.length ? (
                ytStream.qualities.map((q) => (
                  <button
                    key={q.url}
                    type="button"
                    onClick={() => {
                      setSelectedQualityUrl(q.url);
                      setSettingsPanel("root");
                    }}
                    className="px-3.5 py-2 hover:bg-white/10 flex items-center justify-between font-en"
                  >
                    <span>{q.label}</span>
                    {selectedQualityUrl === q.url && <Check className="w-4 h-4 text-accent" />}
                  </button>
                ))
              ) : (
                EMBED_QUALITIES.map((q) => (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => {
                      setEmbedQuality(q.id);
                      sendYtCommand("setPlaybackQualityRange", [q.id, q.id]);
                      sendYtCommand("setPlaybackQuality", [q.id]);
                      setSettingsPanel("root");
                    }}
                    className="px-3.5 py-2 hover:bg-white/10 flex items-center justify-between"
                  >
                    <span className="font-en">{q.label}</span>
                    {embedQuality === q.id && <Check className="w-4 h-4 text-accent" />}
                  </button>
                ))
              )}
            </div>
          )}

          {settingsPanel === "speed" && (
            <div className="flex flex-col text-xs">
              <button
                type="button"
                onClick={() => setSettingsPanel("root")}
                className="px-3.5 py-2 border-b border-white/10 flex items-center gap-1.5 font-bold text-white/90 hover:bg-white/5"
              >
                <ChevronRight className="w-4 h-4" />
                <span>سرعت پخش</span>
              </button>
              {speedList.map((sp) => {
                const active = (useChromelessEmbed ? Math.min(2, mpPlaybackRate) : mpPlaybackRate) === sp;
                return (
                  <button
                    key={sp}
                    type="button"
                    onClick={() => {
                      setMediaPlaybackRate(sp);
                      setSettingsPanel("root");
                    }}
                    className="px-3.5 py-2 hover:bg-white/10 flex items-center justify-between font-en"
                  >
                    <span>{sp === 1 ? "1x (عادی)" : `${sp}x`}</span>
                    {active && <Check className="w-4 h-4 text-accent" />}
                  </button>
                );
              })}
            </div>
          )}

          {settingsPanel === "subtitles" && (
            <div className="flex flex-col text-xs">
              <button
                type="button"
                onClick={() => setSettingsPanel("root")}
                className="px-3.5 py-2 border-b border-white/10 flex items-center gap-1.5 font-bold text-white/90 hover:bg-white/5"
              >
                <ChevronRight className="w-4 h-4" />
                <span>زیرنویس (CC)</span>
              </button>

              {/* Subtitle Size Switcher */}
              <div className="px-3.5 py-2 border-b border-white/10 flex items-center justify-between gap-2">
                <span className="text-[11px] text-white/70">اندازه فونت:</span>
                <div className="flex items-center gap-1">
                  {(
                    [
                      ["sm", "کوچک"],
                      ["md", "متوسط"],
                      ["lg", "بزرگ"],
                    ] as Array<[SubtitleSize, string]>
                  ).map(([sz, lbl]) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => setSubtitleSize(sz)}
                      className={clsx(
                        "px-2 py-0.5 rounded-md text-[10.5px] font-bold transition",
                        subtitleSize === sz ? "bg-accent text-accent-fg" : "bg-white/10 text-white/75 hover:bg-white/20"
                      )}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setSubtitlesEnabled(false);
                  setSettingsPanel("root");
                }}
                className="px-3.5 py-2 hover:bg-white/10 flex items-center justify-between"
              >
                <span>خاموش</span>
                {!subtitlesEnabled && <Check className="w-4 h-4 text-accent" />}
              </button>

              {subtitleTracks.length > 0 ? (
                subtitleTracks.map((tr) => (
                  <button
                    key={`${tr.code}_${tr.isAuto ? "a" : "m"}`}
                    type="button"
                    onClick={() => {
                      setSelectedSubCode(tr.code);
                      setSubtitlesEnabled(true);
                      setSettingsPanel("root");
                    }}
                    className="px-3.5 py-2 hover:bg-white/10 flex items-center justify-between gap-2"
                  >
                    <span className="truncate">{tr.label}</span>
                    {subtitlesEnabled && selectedSubCode === tr.code && <Check className="w-4 h-4 text-accent shrink-0" />}
                  </button>
                ))
              ) : (
                <div className="px-3.5 py-3 text-[11px] text-white/55 text-center">
                  زیرنویسی برای این ویدیو موجود نیست.
                </div>
              )}
            </div>
          )}

          {settingsPanel === "engine" && (
            <div className="flex flex-col text-xs">
              <button
                type="button"
                onClick={() => setSettingsPanel("root")}
                className="px-3.5 py-2 border-b border-white/10 flex items-center gap-1.5 font-bold text-white/90 hover:bg-white/5"
              >
                <ChevronRight className="w-4 h-4" />
                <span>موتور پخش</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  resumeStartRef.current = Math.floor(getCurrentSec());
                  updateSettings({ ytMode: "auto" });
                  setSettingsOpen(false);
                }}
                className="px-3.5 py-2.5 hover:bg-white/10 flex items-center justify-between gap-2 text-right"
              >
                <div>
                  <div className="font-bold">پلیر بومی HTML5 (پیشنهادی)</div>
                  <div className="text-[10.5px] text-white/60 mt-0.5">PiP بومی مرورگر + بدون تبلیغ</div>
                </div>
                {ytMode !== "direct" && <Check className="w-4 h-4 text-accent shrink-0" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  resumeStartRef.current = Math.floor(getCurrentSec());
                  updateSettings({ ytMode: "direct" });
                  setSettingsOpen(false);
                }}
                className="px-3.5 py-2.5 hover:bg-white/10 flex items-center justify-between gap-2 text-right"
              >
                <div>
                  <div className="font-bold">پلیر مستقیم بدون نوار (Embed)</div>
                  <div className="text-[10.5px] text-white/60 mt-0.5">سرعت شروع بالا برای همه ویدیوها</div>
                </div>
                {ytMode === "direct" && <Check className="w-4 h-4 text-accent shrink-0" />}
              </button>
            </div>
          )}
        </div>
      )}

      {/* =========================================================
          UNIFIED BOTTOM OVERLAY DOCK (YOUTUBE-STYLE RED PROGRESS BAR + ALL CONTROLS!)
         ========================================================= */}
      <div
        dir="ltr"
        onMouseEnter={bumpHud}
        className={clsx(
          "absolute bottom-0 inset-x-0 z-30 flex flex-col pt-8 pb-1.5 bg-gradient-to-t from-black/92 via-black/68 to-transparent text-white transition-opacity duration-200",
          hudVisible ? "opacity-100" : "opacity-0 pointer-events-none"
        )}
      >
        {/* Single Unified YouTube-Inspired Cinema Progress Bar */}
        {hasControllablePlayer && (
          <CinemaProgressBar
            fallbackDuration={item.durationSec || 0}
            bufferedSec={bufferedSec}
            chapters={chapters}
            loopA={loopA}
            loopB={loopB}
            onSeek={handleSeek}
            onScrubChange={setIsScrubbing}
          />
        )}

        {/* Unified Left-Aligned Single-Row Cinema Controls */}
        <div className="px-3 sm:px-4 pb-1 flex items-center justify-between gap-2">
          {/* LEFT: Play/Pause · Prev · Next · Volume · Time & Chapter */}
          <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
            {hasControllablePlayer && (
              <button
                type="button"
                title={mpPlaying ? "توقف (Space)" : "پخش (Space)"}
                onClick={togglePlay}
                className="w-8 h-8 rounded-full hover:bg-white/15 text-white inline-flex items-center justify-center transition shrink-0"
              >
                {mpPlaying ? <Pause className="w-4.5 h-4.5" /> : <Play className="w-4.5 h-4.5 fill-current ml-0.5" />}
              </button>
            )}

            <button
              type="button"
              title="ویدیوی قبلی (Shift+P)"
              onClick={() => (onPrevOverride ? onPrevOverride() : playPrevMedia())}
              className="w-7 h-7 rounded-full hover:bg-white/15 text-white/85 hover:text-white inline-flex items-center justify-center transition shrink-0"
            >
              <SkipBack className="w-4 h-4" />
            </button>

            <button
              type="button"
              title="ویدیوی بعدی (Shift+N)"
              onClick={() => (onNextOverride ? onNextOverride() : playNextMedia())}
              className="w-7 h-7 rounded-full hover:bg-white/15 text-white/85 hover:text-white inline-flex items-center justify-center transition shrink-0"
            >
              <SkipForward className="w-4 h-4" />
            </button>

            {hasControllablePlayer && (
              <div className="hidden sm:flex items-center gap-1.5 group/vol px-1">
                <button
                  type="button"
                  title={muted ? "وصل صدا (M)" : "بی‌صدا (M)"}
                  onClick={() => setMuted((m) => !m)}
                  className="w-7 h-7 rounded-full hover:bg-white/15 text-white/85 hover:text-white inline-flex items-center justify-center transition"
                >
                  {muted || mpVolume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>
                {!compact && (
                  <input
                    type="range"
                    aria-label="بلندی صدا"
                    min={0}
                    max={100}
                    value={Math.round((muted ? 0 : mpVolume) * 100)}
                    onChange={(e) => {
                      setMuted(false);
                      setMediaVolume(Number(e.target.value) / 100);
                    }}
                    className="sb-range w-14 opacity-85 hover:opacity-100 transition"
                  />
                )}
              </div>
            )}

            {hasControllablePlayer && (
              <PlayerTimeAndChapter fallbackDuration={item.durationSec || 0} chapters={chapters} />
            )}
          </div>

          {/* RIGHT: A↔B · Quick Note · CC · Settings ⚙️ · Native PiP · Focus · Theater · Fullscreen */}
          <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
            {hasControllablePlayer && !compact && (
              <button
                type="button"
                onClick={handleToggleLoopAB}
                title="تکرار بازه دلخواه A تا B"
                className={clsx(
                  "hidden sm:inline-flex h-7 px-2 rounded-lg text-[10.5px] font-bold font-en tabular-nums items-center transition",
                  loopA !== null && loopB !== null
                    ? "bg-accent text-accent-fg"
                    : loopA !== null
                    ? "bg-accent/25 text-accent border border-accent/40"
                    : "text-white/80 hover:bg-white/15 hover:text-white"
                )}
              >
                {loopA === null
                  ? "A↔B"
                  : loopB === null
                  ? `A ${formatDuration(loopA) || "0:00"}`
                  : `${formatDuration(loopA) || "0:00"}↔${formatDuration(loopB)}`}
              </button>
            )}

            {(onCaptureTimestamp || onQuickSaveNote) && hasControllablePlayer && !compact && (
              <button
                type="button"
                onClick={handleQuickNoteClick}
                title="ثبت یادداشت در همین لحظه"
                className={clsx(
                  "h-7 px-2 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition",
                  quickNoteOpen
                    ? "bg-accent text-accent-fg"
                    : "text-white/85 hover:bg-white/15 hover:text-white"
                )}
              >
                <BookmarkPlus className="w-4 h-4" />
                <span className="hidden md:inline font-fa">یادداشت</span>
              </button>
            )}

            {/* Subtitles / CC Button with YouTube-style active crimson underline! */}
            {!compact && (
              <button
                type="button"
                onClick={handleToggleCC}
                title="زیرنویس (کلید C)"
                className="relative w-8 h-8 rounded-full hover:bg-white/15 text-white/90 hover:text-white inline-flex items-center justify-center transition"
              >
                <Subtitles className="w-4 h-4" />
                {subtitlesEnabled && (
                  <span className="absolute bottom-1 inset-x-2 h-[2.5px] rounded-full bg-[#ff0033]" />
                )}
              </button>
            )}

            {/* Settings Gear Button (Quality · Speed · Subtitles · Loop · Engine) */}
            {!compact && (
              <button
                type="button"
                onClick={() => {
                  setSettingsOpen((o) => !o);
                  setSettingsPanel("root");
                  setQuickNoteOpen(false);
                }}
                title="تنظیمات (کیفیت، سرعت، زیرنویس)"
                className={clsx(
                  "w-8 h-8 rounded-full hover:bg-white/15 text-white/90 hover:text-white inline-flex items-center justify-center transition",
                  settingsOpen && "bg-white/20 rotate-45"
                )}
              >
                <Settings className="w-4 h-4 transition-transform" />
              </button>
            )}

            {/* Native OS Picture-in-Picture Button */}
            {!compact && (useChromelessEmbed || useNativeYtVideo || isLocalOrDirectVideo) && (
              <button
                type="button"
                disabled={pipLoading}
                onClick={handleNativePiP}
                title="تصویر در تصویر بومی مرورگر (کلید I)"
                className={clsx(
                  "w-8 h-8 rounded-full hover:bg-white/15 inline-flex items-center justify-center transition",
                  pipActive ? "text-accent bg-white/15" : "text-white/90 hover:text-white"
                )}
              >
                {pipLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <PictureInPicture2 className="w-4 h-4" />}
              </button>
            )}

            {onToggleFocusCinema && !compact && !isFullscreen && (
              <button
                type="button"
                onClick={onToggleFocusCinema}
                title={focusCinema ? "نمایش پیشنهادها و نظرات" : "حالت تمرکز (مخفی کردن حاشیه)"}
                className={clsx(
                  "hidden sm:inline-flex w-8 h-8 rounded-full hover:bg-white/15 items-center justify-center transition",
                  focusCinema ? "text-accent bg-white/15" : "text-white/85 hover:text-white"
                )}
              >
                <EyeOff className="w-4 h-4" />
              </button>
            )}

            {onToggleTheater && !compact && !isFullscreen && (
              <button
                type="button"
                onClick={onToggleTheater}
                title={theaterMode ? "خروج از حالت تئاتر (T)" : "حالت تئاتر (T)"}
                className={clsx(
                  "hidden md:inline-flex w-8 h-8 rounded-full hover:bg-white/15 items-center justify-center transition",
                  theaterMode ? "text-accent bg-white/15" : "text-white/85 hover:text-white"
                )}
              >
                {theaterMode ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
            )}

            {/* Our Custom Unified Fullscreen Button (Replaces YouTube's ugly fullscreen completely!) */}
            {!compact && (useChromelessEmbed || useNativeYtVideo || isLocalOrDirectVideo) && (
              <button
                type="button"
                onClick={toggleContainerFullscreen}
                title={isFullscreen ? "خروج از تمام‌صفحه (F)" : "تمام‌صفحه (F)"}
                className="w-8 h-8 rounded-full hover:bg-white/15 text-white/90 hover:text-white inline-flex items-center justify-center transition"
              >
                {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
