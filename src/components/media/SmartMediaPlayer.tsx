import React, { useEffect, useMemo, useRef, useState } from "react";
import type HlsType from "hls.js";
import {
  BookmarkPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  EyeOff,
  FastForward,
  Gauge,
  Headphones,
  Keyboard,
  Languages,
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
  ShieldCheck,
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
  buildSubtitleFetchUrl,
  fetchSubtitleCues,
  SUBTITLE_TRANSLATE_LANGUAGES,
  fetchYouTubeCaptions,
  formatDuration,
  getFastThumbnailUrl,
  resolveYouTubePlayable,
  type ResolvedYouTubeStream,
  type SubtitleCue,
  type YouTubeChapter,
  type YouTubeSubtitleTrack,
} from "../../lib/youtube";
import { toFaDigits } from "../../lib/jalali";
import { getBidiTextClasses } from "../../lib/textDir";
import { usePlannerStore } from "../../store/usePlannerStore";

interface DocumentPiP {
  requestWindow: (opts?: { width?: number; height?: number; disallowReturnToOpener?: boolean }) => Promise<Window>;
  window?: Window | null;
}

declare global {
  interface Window {
    documentPictureInPicture?: DocumentPiP;
  }
}

type ScreenOrientationLock = {
  lock?: (orientation: "portrait" | "landscape") => Promise<void>;
  unlock?: () => void;
};

function getScreenOrientationLock(): ScreenOrientationLock | null {
  return (window.screen as unknown as { orientation?: ScreenOrientationLock }).orientation || null;
}

export function preloadYouTubeIframeApi(): Promise<boolean> {
  return Promise.resolve(true);
}

function buildSameOriginPipUrl(videoId: string, playlistId?: string, startSec = 0): string {
  const base = new URL("pip-player.html", window.location.href);
  base.searchParams.set("v", videoId);
  if (playlistId) base.searchParams.set("list", playlistId);
  if (startSec > 1) base.searchParams.set("start", String(Math.floor(startSec)));
  return base.toString();
}

type SettingsPanel = "root" | "quality" | "speed" | "subtitles" | "subtitle-translate";
type SubtitleSize = "sm" | "md" | "lg";
type SubtitleBgStyle = "youtube" | "solid" | "outline";

const SUB_TLANG_KEY = "sb_yt_sub_tlang_v1";
const SUB_ENABLED_KEY = "sb_yt_sub_enabled_v1";
const SUB_SIZE_KEY = "sb_yt_sub_size_v1";
const SUB_BG_KEY = "sb_yt_sub_bg_v1";

function loadSavedSubTranslateLang(): string {
  try {
    const v = localStorage.getItem(SUB_TLANG_KEY);
    // Always default to Persian ("fa") unless the user explicitly changed it!
    if (v && v.trim()) return v.trim();
  } catch {}
  return "fa";
}

function loadSavedSubEnabled(): boolean {
  try {
    return localStorage.getItem(SUB_ENABLED_KEY) === "1";
  } catch {
    return false;
  }
}

function loadSavedSubSize(): SubtitleSize {
  try {
    const v = localStorage.getItem(SUB_SIZE_KEY);
    if (v === "sm" || v === "md" || v === "lg") return v;
  } catch {}
  return "md";
}

function loadSavedSubBg(): SubtitleBgStyle {
  try {
    const v = localStorage.getItem(SUB_BG_KEY);
    if (v === "youtube" || v === "solid" || v === "outline") return v;
  } catch {}
  return "youtube";
}

const YT_PREF_QUALITY_KEY = "sb_yt_pref_quality_v1";

const YT_QUALITY_LABELS: Record<string, string> = {
  highres: "4K+ (2160p+)",
  hd2160: "2160p 4K",
  hd1440: "1440p HD",
  hd1080: "1080p HD",
  hd720: "720p HD",
  large: "480p",
  medium: "360p",
  small: "240p",
  tiny: "144p",
  auto: "خودکار (Auto)",
};

const DEFAULT_YT_EMBED_QUALITIES = ["hd2160", "hd1440", "hd1080", "hd720", "large", "medium", "small"];

function formatYtQualityLabel(code: string): string {
  if (!code || code === "default" || code === "unknown" || code === "auto") return "خودکار";
  return YT_QUALITY_LABELS[code] || code;
}

function loadSavedYtQuality(): string {
  try {
    const v = localStorage.getItem(YT_PREF_QUALITY_KEY);
    // "auto" was the old implicit default. Migrate that legacy value to 720p;
    // users can still explicitly select Auto again from the quality menu.
    if (v === "auto") {
      localStorage.setItem(YT_PREF_QUALITY_KEY, "hd720");
      return "hd720";
    }
    if (v && YT_QUALITY_LABELS[v]) return v;
  } catch {}
  return "hd720";
}

/* =========================================================================
   1. UNIFIED YOUTUBE-INSPIRED CINEMA PROGRESS BAR (v30 Signature Design — Polished & Glitch-Free)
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

  const knownDur = duration || fallbackDuration || 0;
  const hasDur = knownDur > 0;
  const effectiveSec = draggingFrac !== null && hasDur ? draggingFrac * knownDur : currentTime || 0;
  const playedPct = hasDur ? Math.min(100, Math.max(0, (effectiveSec / knownDur) * 100)) : 0;
  const bufferedPct = hasDur ? Math.min(100, Math.max(playedPct, (bufferedSec / knownDur) * 100)) : 0;

  const calcFrac = (clientX: number): number => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };

  const previewFrac = hasDur ? (draggingFrac !== null ? draggingFrac : hoverFrac) : null;
  const previewSec = previewFrac !== null ? previewFrac * knownDur : 0;

  const previewChapter = useMemo(() => {
    if (previewFrac === null || !chapters.length) return "";
    let title = "";
    for (const ch of chapters) {
      if (previewSec >= ch.timeSec) title = ch.title;
      else break;
    }
    return title;
  }, [previewFrac, previewSec, chapters]);

  const loopAPct = loopA !== null && hasDur ? Math.min(100, (loopA / knownDur) * 100) : null;
  const loopBPct = loopB !== null && hasDur ? Math.min(100, (loopB / knownDur) * 100) : null;

  return (
    <div className="relative px-3.5 sm:px-4 pt-1.5 pb-0.5 select-none" dir="ltr">
      {previewFrac !== null && (
        <div
          className="pointer-events-none absolute -top-10 z-50 -translate-x-1/2 flex flex-col items-center gap-0.5"
          style={{ left: `clamp(42px, calc(${previewFrac * 100}% + 14px), calc(100% - 42px))` }}
        >
          {previewChapter && (
            <span className="px-2 py-0.5 rounded-md bg-black/90 border border-white/15 text-[10.5px] font-fa font-bold text-white max-w-[210px] truncate shadow-lg">
              {previewChapter}
            </span>
          )}
          <span className="px-2 py-0.5 rounded-md bg-black/92 text-[11px] font-en font-bold tabular-nums text-white shadow-lg">
            {formatDuration(previewSec) || "0:00"}
          </span>
        </div>
      )}

      <div
        ref={trackRef}
        role="slider"
        aria-label="نوار پیشرفت ویدیو"
        aria-valuemin={0}
        aria-valuemax={Math.floor(knownDur)}
        aria-valuenow={Math.floor(effectiveSec)}
        tabIndex={0}
        onPointerDown={(e) => {
          if (!hasDur) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          const f = calcFrac(e.clientX);
          setDraggingFrac(f);
          setHoverFrac(f);
          onScrubChange?.(true);
        }}
        onPointerMove={(e) => {
          if (!hasDur) return;
          const f = calcFrac(e.clientX);
          setHoverFrac(f);
          if (draggingFrac !== null) setDraggingFrac(f);
        }}
        onPointerUp={(e) => {
          if (draggingFrac !== null && hasDur) {
            const f = calcFrac(e.clientX);
            onSeek(f * knownDur);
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
        className="relative h-5 flex items-center cursor-pointer touch-none"
      >
        <div
          className={clsx(
            "relative w-full rounded-full bg-white/25 overflow-hidden transition-all duration-150",
            hoverFrac !== null || draggingFrac !== null ? "h-[6px]" : "h-[3.5px]"
          )}
        >
          <div
            className="absolute inset-y-0 left-0 bg-white/35 transition-[width] duration-200"
            style={{ width: `${bufferedPct}%` }}
          />
          {hoverFrac !== null && (
            <div className="absolute inset-y-0 left-0 bg-white/25" style={{ width: `${hoverFrac * 100}%` }} />
          )}
          <div
            className="absolute inset-y-0 left-0 rounded-full"
            style={{
              width: `${playedPct}%`,
              background: "linear-gradient(90deg, #ff0033 0%, #ff2d55 100%)",
            }}
          />
          {loopAPct !== null && loopBPct !== null && loopBPct > loopAPct && (
            <div
              className="absolute inset-y-0 bg-accent/90"
              style={{ left: `${loopAPct}%`, width: `${loopBPct - loopAPct}%` }}
            />
          )}
          {chapters.length > 1 &&
            hasDur &&
            chapters.slice(1).map((ch) => {
              const p = (ch.timeSec / knownDur) * 100;
              if (p <= 0 || p >= 100) return null;
              return <span key={ch.timeSec} className="absolute inset-y-0 w-[2px] bg-black/80" style={{ left: `${p}%` }} />;
            })}
        </div>

        {/* Glowing Red Scrubber Thumb */}
        {hasDur && (
          <span
            className={clsx(
              "pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 rounded-full bg-[#ff0033] shadow-[0_0_10px_rgba(255,0,51,0.85)] ring-2 ring-white/90 transition-transform duration-150",
              hoverFrac !== null || draggingFrac !== null ? "w-3.5 h-3.5 scale-100" : "w-3 h-3 scale-0"
            )}
            style={{ left: `${playedPct}%` }}
          />
        )}
      </div>
    </div>
  );
};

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
      <span dir="ltr" className="text-[11.5px] font-en tabular-nums text-white/95 select-none whitespace-nowrap">
        <span>{formatDuration(currentTime) || "0:00"}</span>
        <span className="opacity-45 mx-1">/</span>
        <span className="opacity-70">{formatDuration(dur) || "--:--"}</span>
      </span>
      {activeChapter && (
        <span className="hidden lg:inline-flex items-center text-[11px] font-fa text-white/75 truncate max-w-[165px] before:content-['•'] before:ml-1.5 before:opacity-50">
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
  bgStyle: SubtitleBgStyle;
  isFullscreen: boolean;
  controlsVisible: boolean;
  curTimeRef: React.RefObject<number>;
  curTimeUpdatedAtRef: React.RefObject<number>;
  playing: boolean;
  playbackRate: number;
  getNativeMediaEl: () => HTMLMediaElement | null;
  forceRtl?: boolean;
}> = ({
  cues,
  enabled,
  size,
  bgStyle,
  isFullscreen,
  controlsVisible,
  curTimeRef,
  curTimeUpdatedAtRef,
  playing,
  playbackRate,
  getNativeMediaEl,
  forceRtl,
}) => {
  const [activeText, setActiveText] = useState<string>("");

  // Zero-re-render subtitle clock: samples every 120ms and ONLY re-renders when displayed line changes!
  useEffect(() => {
    if (!enabled || !cues.length) {
      setActiveText("");
      return;
    }
    const sample = () => {
      const el = getNativeMediaEl();
      let t = 0;
      if (el && Number.isFinite(el.currentTime)) {
        t = el.currentTime;
      } else {
        const base = curTimeRef.current || 0;
        const updatedAt = curTimeUpdatedAtRef.current || 0;
        t = base;
        if (playing && updatedAt > 0) {
          const elapsedSec = Math.min(0.45, Math.max(0, (performance.now() - updatedAt) / 1000));
          t = base + elapsedSec * (playbackRate || 1);
        }
      }
      let lo = 0;
      let hi = cues.length - 1;
      let idx = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (cues[mid].start <= t) {
          idx = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      const nextText = idx >= 0 && t <= cues[idx].end + 0.08 ? cues[idx].text : "";
      setActiveText((prev) => (prev === nextText ? prev : nextText));
    };
    sample();
    const tid = window.setInterval(sample, 120);
    return () => window.clearInterval(tid);
  }, [enabled, cues, playing, playbackRate, curTimeRef, curTimeUpdatedAtRef, getNativeMediaEl]);

  if (!enabled || !activeText) return null;

  const bidi = getBidiTextClasses(activeText);
  const dir = forceRtl ? "rtl" : bidi.dir;
  const fontCls = dir === "rtl" ? "font-fa" : "font-en";
  const lines = activeText
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 3);
  if (!lines.length) return null;

  // Authentic YouTube responsive caption typography (scales cleanly in Theater & Fullscreen!)
  const sizeCls = isFullscreen
    ? size === "sm"
      ? "text-[16px] sm:text-[18px] leading-[1.55]"
      : size === "lg"
      ? "text-[24px] sm:text-[28px] leading-[1.45]"
      : "text-[20px] sm:text-[23px] leading-[1.5]"
    : size === "sm"
    ? "text-[12.5px] sm:text-[14px] leading-[1.55]"
    : size === "lg"
    ? "text-[18px] sm:text-[21px] leading-[1.45]"
    : "text-[14.5px] sm:text-[17px] leading-[1.5]";

  const lineBgCls =
    bgStyle === "solid"
      ? "bg-black/95 px-2.5 py-[2px] rounded-[4px]"
      : bgStyle === "outline"
      ? "bg-transparent px-1 py-0 [text-shadow:0_2px_4px_rgba(0,0,0,0.95),0_0_8px_rgba(0,0,0,0.95),1px_1px_0_#000,-1px_-1px_0_#000]"
      : "bg-[#080808]/[0.78] px-2.5 py-[2px] rounded-[4px] [text-shadow:0_1px_2px_rgba(0,0,0,0.8)]";

  return (
    <div
      className={clsx(
        "pointer-events-none absolute inset-x-3 sm:inset-x-6 z-30 flex flex-col items-center transition-all duration-200 select-none",
        controlsVisible ? "bottom-[76px] sm:bottom-[86px]" : "bottom-4 sm:bottom-6"
      )}
    >
      <div dir={dir} className={clsx(fontCls, sizeCls, "flex flex-col items-center gap-[3px] max-w-[92%] text-center")}>
        {lines.map((line, i) => (
          <span
            key={i}
            className={clsx(
              "inline-block text-white font-medium tracking-normal",
              lineBgCls
            )}
          >
            {line}
          </span>
        ))}
      </div>
    </div>
  );
};

/* =========================================================================
   2. MAIN UNIFIED CINEMA MEDIA PLAYER (v34 — v30 Design Perfected!)
      - Exact v30 unified Cinema look (single crimson progress bar, floating glass dock,
        bilingual subtitles, settings gear, A-B loop, quick notes, 100% edge-to-edge Fullscreen)
      - ALL v30 bugs fixed:
        1. Zero "More videos" pause clash (sleek Cinema Pause Shield masks YouTube's shelf)
        2. Skip Ad 100% clickable ALWAYS (4-signal ad detector + Skip-Ad safe cutout in gesture layer)
        3. Official www.youtube.com/embed (logged-in session -> normal ad rate + 0ms startup!)
        4. Play/Pause checks real YouTube playerState === 1 (never inverted on first click)
        5. CC button auto-falls back to YouTube's built-in captions if Worker returns 0 tracks
        6. Instant 1-click PiP (Native OS PiP on HTML5 <video>, zero-chrome 360x202 Document PiP on Embed)
        7. Optional 1-click switch to Ad-Free Native HTML5 inside Settings Gear (zero startup penalty!)
   ========================================================================= */
interface Props {
  item: MediaItem;
  compact?: boolean;
  chapters?: YouTubeChapter[];
  preResolvedStream?: ResolvedYouTubeStream | null;
  seekRequest?: { sec: number; nonce: number } | null;
  reloadNonce?: number;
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

let _ytWidgetCounter = 1;

export const SmartMediaPlayer: React.FC<Props> = ({
  item,
  compact = false,
  chapters = [],
  preResolvedStream,
  seekRequest,
  reloadNonce = 0,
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
  const portraitLockRequestedRef = useRef(false);
  const nativeStallTimerRef = useRef<number | null>(null);
  const nativeStallRecoveryAttemptsRef = useRef(0);
  const nativeStallRecoveryVideoKeyRef = useRef("");
  const hudTimerRef = useRef<number | null>(null);
  const clickTimerRef = useRef<number | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const hlsRef = useRef<HlsType | null>(null);
  const ytIframeRef = useRef<HTMLIFrameElement>(null);
  const pipWindowRef = useRef<Window | null>(null);
  const widgetIdRef = useRef<number>(_ytWidgetCounter++);

  const curTimeRef = useRef<number>(0);
  const curTimeUpdatedAtRef = useRef<number>(0);
  // Track real iframe time movement; YouTube can report PLAYING while stuck at a frozen frame.
  const lastEmbedProgressAtRef = useRef<number>(Date.now());
  const lastEmbedProgressSecRef = useRef<number>(0);
  const durRef = useRef<number>(item.durationSec || 0);
  const maxMainDurRef = useRef<number>(item.durationSec || 0);
  const lastSeekAtRef = useRef<number>(0);
  const manualAdTimerRef = useRef<number | null>(null);
  const resumeWatchdogRef = useRef<number | null>(null);
  const adActiveRef = useRef<boolean>(false);
  const lastMainTimeRef = useRef<number>(0);
  const adRecoveryTimerRef = useRef<number | null>(null);
  const stateRef = useRef<number>(-1);
  const mpPlayingRef = useRef<boolean>(mpPlaying);
  mpPlayingRef.current = mpPlaying;
  // Distinguish an explicit user pause from the iframe's own paused/buffering state.
  const userPausedRef = useRef<boolean>(false);
  const settingsOpenRef = useRef<boolean>(false);
  const quickNoteOpenRef = useRef<boolean>(false);
  const isScrubbingRef = useRef<boolean>(false);
  const endedFiredRef = useRef<boolean>(false);
  const reportedStartRef = useRef<boolean>(false);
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
  const [relayErrorMsg, setRelayErrorMsg] = useState("");
  const [embedErrorCode, setEmbedErrorCode] = useState<number | null>(null);
  const [localUrl, setLocalUrl] = useState<string | null>(null);
  const [ytStream, setYtStream] = useState<ResolvedYouTubeStream | null>(null);
  const [selectedQualityUrl, setSelectedQualityUrl] = useState<string>("");
  const [preferHls, setPreferHls] = useState<boolean>(false);
  const [hlsLevels, setHlsLevels] = useState<Array<{ index: number; label: string }>>([]);
  const [selectedHlsLevel, setSelectedHlsLevel] = useState<number>(-1);
  const [fallbackIdx, setFallbackIdx] = useState<number>(0);
  const [muted, setMuted] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [ytBridgeReady, setYtBridgeReady] = useState(false);
  const [ytIframeLoaded, setYtIframeLoaded] = useState(false);
  const [hasRealVideoStarted, setHasRealVideoStarted] = useState(false);
  const [isAdPlaying, setIsAdPlaying] = useState(false);
  const [isAdPaused, setIsAdPaused] = useState(false);
  const [manualAdMode, setManualAdMode] = useState(false);
  const [ytAvailableQualities, setYtAvailableQualities] = useState<string[]>([]);
  const [ytCurrentQuality, setYtCurrentQuality] = useState<string>("");
  const [ytPreferredQuality, setYtPreferredQuality] = useState<string>(() => loadSavedYtQuality());
  const ytPrefQualityRef = useRef<string>(ytPreferredQuality);
  ytPrefQualityRef.current = ytPreferredQuality;
  const [bufferedSec, setBufferedSec] = useState(0);

  // Unified Cinema HUD, Settings, Subtitles, PiP, Fullscreen, Quick Note
  const [pipActive, setPipActive] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPseudoFullscreen, setIsPseudoFullscreen] = useState(false);
  const [needsLandscapeHint, setNeedsLandscapeHint] = useState(false);
  const isPlayerFullscreen = isFullscreen || isPseudoFullscreen;
  const [playerStageSize, setPlayerStageSize] = useState({ width: 0, height: 0 });
  const iframeFitWidth = Math.min(playerStageSize.width, playerStageSize.height * (16 / 9));
  const iframeFitHeight = Math.min(playerStageSize.height, playerStageSize.width * (9 / 16));
  const [actualPlaybackQuality, setActualPlaybackQuality] = useState("");
  const [hudVisible, setHudVisible] = useState(true);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsPanel, setSettingsPanel] = useState<SettingsPanel>("root");
  const [quickNoteOpen, setQuickNoteOpen] = useState(false);
  settingsOpenRef.current = settingsOpen;
  quickNoteOpenRef.current = quickNoteOpen;
  isScrubbingRef.current = isScrubbing;
  const [quickNoteText, setQuickNoteText] = useState("");
  const [quickNoteSec, setQuickNoteSec] = useState(0);
  const [gestureFlash, setGestureFlash] = useState<"play" | "pause" | "-10" | "+10" | "-5" | "+5" | null>(null);
  const [osdBadge, setOsdBadge] = useState<string>("");
  const [boost2xActive, setBoost2xActive] = useState<boolean>(false);
  const [shortcutsOpen, setShortcutsOpen] = useState<boolean>(false);
  const [forceRelayForVid, setForceRelayForVid] = useState<string | null>(null);
  const [relayBypassing, setRelayBypassing] = useState<boolean>(false);
  const [stalledBlackScreen, setStalledBlackScreen] = useState<boolean>(false);
  const stallTimerRef = useRef<number | null>(null);
  const autoRelayAttemptedRef = useRef<boolean>(false);
  const osdTimerRef = useRef<number | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const prevSpeedBeforeBoostRef = useRef<number>(1);
  const spaceHeldRef = useRef<boolean>(false);
  const suppressStageClickRef = useRef<boolean>(false);
  const [autoNextCountdown, setAutoNextCountdown] = useState<number | null>(null);

  useEffect(() => {
    const el = playerContainerRef.current;
    if (!el) return;
    const measure = () => {
      if (window.innerWidth > window.innerHeight) setNeedsLandscapeHint(false);
      // getBoundingClientRect() reports post-transform dimensions for a rotated
      // portrait fullscreen canvas. Read layout dimensions before CSS transforms.
      const width = el.clientWidth || el.offsetWidth;
      const height = el.clientHeight || el.offsetHeight;
      if (width > 0 && height > 0) {
        setPlayerStageSize((current) =>
          Math.abs(current.width - width) < 1 && Math.abs(current.height - height) < 1
            ? current
            : { width, height }
        );
      }
    };
    measure();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    observer?.observe(el);
    window.addEventListener("resize", measure);
    window.addEventListener("orientationchange", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("orientationchange", measure);
    };
  }, [isPlayerFullscreen, compact, theaterMode]);

  useEffect(() => {
    if (!isPseudoFullscreen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsPseudoFullscreen(false);
        setNeedsLandscapeHint(false);
        try { getScreenOrientationLock()?.unlock?.(); } catch {}
        portraitLockRequestedRef.current = false;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isPseudoFullscreen]);

  // Subtitles State — exact YouTube captions + persistent Auto-Translate defaulted ALWAYS to Persian ("fa")!
  const [subtitleTracks, setSubtitleTracks] = useState<YouTubeSubtitleTrack[]>([]);
  const [captionsFetched, setCaptionsFetched] = useState(false);
  const [loadingCaptions, setLoadingCaptions] = useState(false);
  const [selectedSubCode, setSelectedSubCode] = useState<string>("");
  const [subtitlesEnabled, setSubtitlesEnabled] = useState<boolean>(() => loadSavedSubEnabled());
  const [translateLang, setTranslateLang] = useState<string>(() => loadSavedSubTranslateLang());
  const [ytNativeCcActive, setYtNativeCcActive] = useState<boolean>(false);
  const [subtitleSize, setSubtitleSize] = useState<SubtitleSize>(() => loadSavedSubSize());
  const [subtitleBg, setSubtitleBg] = useState<SubtitleBgStyle>(() => loadSavedSubBg());
  const [subtitleCues, setSubtitleCues] = useState<SubtitleCue[]>([]);
  const [loadingSubCues, setLoadingSubCues] = useState(false);

  const updateSubtitlesEnabled = (next: boolean) => {
    setSubtitlesEnabled(next);
    try { localStorage.setItem(SUB_ENABLED_KEY, next ? "1" : "0"); } catch {}
  };

  const updateTranslateLang = (lang: string) => {
    setTranslateLang(lang);
    try { localStorage.setItem(SUB_TLANG_KEY, lang); } catch {}
  };

  const updateSubtitleSize = (sz: SubtitleSize) => {
    setSubtitleSize(sz);
    try { localStorage.setItem(SUB_SIZE_KEY, sz); } catch {}
  };

  const updateSubtitleBg = (bg: SubtitleBgStyle) => {
    setSubtitleBg(bg);
    try { localStorage.setItem(SUB_BG_KEY, bg); } catch {}
  };

  // A-B Segment Loop
  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const loopARef = useRef<number | null>(null);
  const loopBRef = useRef<number | null>(null);
  loopARef.current = loopA;
  loopBRef.current = loopB;

  const ytMode: YouTubeEngineMode = ytModeSetting || "proxy";
  const wantRelayStream = ytMode === "proxy" || (Boolean(item.videoId) && forceRelayForVid === item.videoId);
  const posterThumb = item.videoId
    ? getFastThumbnailUrl(item.videoId, wantRelayStream ? "proxy" : "direct", ytProxyUrl, true)
    : item.thumbnail || "";

  // Read saved resume timestamp ONCE per video change
  const resumeStartRef = useRef<number>(0);
  const lastVideoKeyRef = useRef<string>("");
  const currentVideoKey = `${item.id}_${item.videoId || ""}`;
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

  const flashGesture = (g: "play" | "pause" | "-10" | "+10" | "-5" | "+5") => {
    setGestureFlash(g);
    window.setTimeout(() => setGestureFlash((cur) => (cur === g ? null : cur)), 520);
  };

  const showOsdBadge = (text: string, durationMs = 1100) => {
    setOsdBadge(text);
    if (osdTimerRef.current) window.clearTimeout(osdTimerRef.current);
    osdTimerRef.current = window.setTimeout(() => {
      osdTimerRef.current = null;
      setOsdBadge("");
    }, durationMs);
  };

  const start2xBoost = () => {
    if (boost2xActive) return;
    prevSpeedBeforeBoostRef.current = mpPlaybackRate || 1;
    setBoost2xActive(true);
    const el = activeMediaEl();
    if (el) el.playbackRate = 2;
    else if (useOfficialEmbed) sendYtCommand("setPlaybackRate", [2]);
  };

  const stop2xBoost = () => {
    if (!boost2xActive) return;
    const prev = prevSpeedBeforeBoostRef.current || mpPlaybackRate || 1;
    setBoost2xActive(false);
    setStalledBlackScreen(false);
    if (stallTimerRef.current) { window.clearTimeout(stallTimerRef.current); stallTimerRef.current = null; }
    const el = activeMediaEl();
    if (el) el.playbackRate = prev;
    else if (useOfficialEmbed) sendYtCommand("setPlaybackRate", [Math.min(2, prev)]);
  };

  const triggerRelayBypass = (reasonToast?: string) => {
    if (!item.videoId) return;
    const safeSec = Math.max(0, Math.floor(lastMainTimeRef.current || curTimeRef.current || resumeStartRef.current || 0));
    resumeStartRef.current = safeSec;
    autoRelayAttemptedRef.current = true;
    adActiveRef.current = false;
    setIsAdPlaying(false);
    setIsAdPaused(false);
    setManualAdMode(false);
    setEmbedErrorCode(null);
    setErrorMsg("");
    setRelayErrorMsg("");
    setRelayBypassing(true);
    setForceRelayForVid(item.videoId);
    if (reasonToast) addToast(reasonToast);
  };

  const bumpHud = () => {
    setHudVisible(true);
    if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
    hudTimerRef.current = window.setTimeout(() => {
      if (!settingsOpenRef.current && !quickNoteOpenRef.current && !isScrubbingRef.current && mpPlayingRef.current) {
        setHudVisible(false);
      }
    }, (typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches) ? 4800 : 2200);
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
      reportedStartRef.current = false;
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
  // 0ms INSTANT VIDEO INITIALIZATION
  // =========================================================================
  useEffect(() => {
    let cancelled = false;
    setErrorMsg("");
    setRelayErrorMsg("");
    setEmbedErrorCode(null);
    setShortcutsOpen(false);
    setBoost2xActive(false);
    setStalledBlackScreen(false);
    if (stallTimerRef.current) { window.clearTimeout(stallTimerRef.current); stallTimerRef.current = null; }
    if (nativeStallTimerRef.current) { window.clearTimeout(nativeStallTimerRef.current); nativeStallTimerRef.current = null; }
    const currentRecoveryVideoKey = `${item.id}_${item.videoId || ""}`;
    if (nativeStallRecoveryVideoKeyRef.current !== currentRecoveryVideoKey) {
      nativeStallRecoveryVideoKeyRef.current = currentRecoveryVideoKey;
      nativeStallRecoveryAttemptsRef.current = 0;
    }
    if (forceRelayForVid && forceRelayForVid !== item.videoId) {
      setForceRelayForVid(null);
      setRelayBypassing(false);
      autoRelayAttemptedRef.current = false;
    }
    setSelectedQualityUrl("");
    setActualPlaybackQuality("");
    setPreferHls(false);
    setHlsLevels([]);
    setSelectedHlsLevel(-1);
    setFallbackIdx(0);
    setLoopA(null);
    setLoopB(null);
    setYtBridgeReady(false);
    setYtIframeLoaded(false);
    setHasRealVideoStarted(false);
    setYtCurrentQuality("");
    setActualPlaybackQuality("");
    adActiveRef.current = false;
    lastMainTimeRef.current = resumeStartRef.current;
    if (adRecoveryTimerRef.current) { window.clearTimeout(adRecoveryTimerRef.current); adRecoveryTimerRef.current = null; }
    setIsAdPlaying(false);
    setIsAdPaused(false);
    setManualAdMode(false);
    setYtAvailableQualities([]);
    setYtCurrentQuality("");
    if (manualAdTimerRef.current) { window.clearTimeout(manualAdTimerRef.current); manualAdTimerRef.current = null; }
    if (resumeWatchdogRef.current) { window.clearTimeout(resumeWatchdogRef.current); resumeWatchdogRef.current = null; }
    setBufferedSec(0);
    setAutoNextCountdown(null);
    setSettingsOpen(false);
    setSettingsPanel("root");
    setQuickNoteOpen(false);
    setSubtitleTracks([]);
    setCaptionsFetched(false);
    setSubtitleCues([]);
    setSelectedSubCode("");
    setYtNativeCcActive(false);
    curTimeUpdatedAtRef.current = 0;
    endedFiredRef.current = false;
    reportedStartRef.current = false;
    lastUiTickSecRef.current = -1;
    curTimeRef.current = resumeStartRef.current;
    userPausedRef.current = false;
    lastEmbedProgressSecRef.current = resumeStartRef.current;
    lastEmbedProgressAtRef.current = Date.now();
    durRef.current = item.durationSec || 0;
    maxMainDurRef.current = item.durationSec || 0;
    lastSeekAtRef.current = 0;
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

      if (!wantRelayStream) {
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
        return;
      }

      if (preResolvedStream && preResolvedStream.videoId === vid && reloadTick === 0) {
        setYtStream(preResolvedStream);
        if (preResolvedStream.subtitles?.length) {
          setSubtitleTracks(preResolvedStream.subtitles);
          setCaptionsFetched(true);
        }
        if (preResolvedStream.hlsUrl) setPreferHls(true);
        if (preResolvedStream.videoUrl) setSelectedQualityUrl(preResolvedStream.videoUrl);
        setLoading(false);
        return;
      }

      setLoading(true);
      resolveYouTubePlayable(vid, item.playlistId, "proxy", ytProxyUrl, reloadTick > 0)
        .then((resolved) => {
          if (cancelled) return;
          const hasPlayable = Boolean(resolved.videoUrl || resolved.audioUrl || resolved.hlsUrl);
          setRelayBypassing(false);
          if (!hasPlayable && wantRelayStream) {
            // The stream Worker is the primary route, but do not leave the user
            // on a black error screen if the Worker/CDN is temporarily unavailable.
            setRelayErrorMsg(resolved.relayError || "");
            setForceRelayForVid(null);
            setEmbedErrorCode(null);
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
            addToast("مسیر استریم در دسترس نبود؛ پخش رسمی فعال شد.", { type: "warn" });
            return;
          }
          setYtStream(resolved);
          if (resolved.subtitles?.length) {
            setSubtitleTracks(resolved.subtitles);
            setCaptionsFetched(true);
          }
          if (resolved.hlsUrl) setPreferHls(true);
          if (resolved.videoUrl) setSelectedQualityUrl(resolved.videoUrl);
          onResolvedStream?.(resolved);
        })
        .catch((error: unknown) => {
          if (!cancelled) {
            const relayWasRequested = wantRelayStream;
            setRelayBypassing(false);
            if (relayWasRequested) {
              setRelayErrorMsg(error instanceof Error ? error.message.slice(0, 220) : "درخواست سرور رله ناموفق بود.");
              setForceRelayForVid(null);
              setEmbedErrorCode(null);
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
              addToast("سرور استریم پاسخ نداد؛ پخش رسمی به‌عنوان مسیر جایگزین فعال شد.", { type: "warn" });
              return;
            }
            // Silent graceful fallback to instant Official Embed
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
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
      return () => { cancelled = true; };
    }
  }, [item.id, item.kind, item.videoId, item.playlistId, item.localBlobKey, item.url, wantRelayStream, ytProxyUrl, reloadTick, preResolvedStream]);

  useEffect(() => {
    autoRelayAttemptedRef.current = false;
    setForceRelayForVid(null);
    setRelayBypassing(false);
  }, [item.videoId]);

  const pickBestSubtitleTrack = (tracks: YouTubeSubtitleTrack[], targetLang: string): YouTubeSubtitleTrack | null => {
    if (!tracks.length) return null;
    const tgt = (targetLang || "").toLowerCase();
    // 1. If a manual track already exists in the exact target language (e.g. native Persian), use it directly!
    if (tgt && tgt !== "off") {
      const nativeManual = tracks.find((t) => !t.isAuto && t.code.toLowerCase().startsWith(tgt));
      if (nativeManual) return nativeManual;
      const nativeAny = tracks.find((t) => t.code.toLowerCase().startsWith(tgt));
      if (nativeAny) return nativeAny;
    }
    // 2. Otherwise pick the cleanest source track (manual English > any manual > auto English > first track) for YouTube Auto-Translate!
    return (
      tracks.find((t) => !t.isAuto && t.code.toLowerCase().startsWith("en")) ||
      tracks.find((t) => !t.isAuto) ||
      tracks.find((t) => t.code.toLowerCase().startsWith("en")) ||
      tracks[0]
    );
  };

  const ensureCaptionsLoaded = async (): Promise<YouTubeSubtitleTrack[]> => {
    if (captionsFetched) return subtitleTracks;
    if (!item.videoId) return [];
    setLoadingCaptions(true);
    try {
      const tracks = await fetchYouTubeCaptions(item.videoId, ytProxyUrl);
      setSubtitleTracks(tracks);
      setCaptionsFetched(true);
      return tracks;
    } finally {
      setLoadingCaptions(false);
    }
  };

  // Auto-load captions on video switch whenever the user has CC turned ON (exact YouTube behavior!)
  useEffect(() => {
    if (!subtitlesEnabled || !item.videoId || captionsFetched) return;
    let cancelled = false;
    setLoadingCaptions(true);
    fetchYouTubeCaptions(item.videoId, ytProxyUrl)
      .then((tracks) => {
        if (cancelled) return;
        setSubtitleTracks(tracks);
        setCaptionsFetched(true);
        if (tracks.length > 0) {
          const best = pickBestSubtitleTrack(tracks, translateLang);
          if (best) setSelectedSubCode(best.code);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingCaptions(false);
      });
    return () => { cancelled = true; };
  }, [subtitlesEnabled, item.videoId, captionsFetched, ytProxyUrl, translateLang]);

  const activeSubtitleTrack = useMemo(
    () => subtitleTracks.find((t) => t.code === selectedSubCode) || pickBestSubtitleTrack(subtitleTracks, translateLang),
    [subtitleTracks, selectedSubCode, translateLang]
  );

  const effectiveSubtitleUrl = useMemo(() => {
    if (!activeSubtitleTrack?.url) return "";
    return buildSubtitleFetchUrl(activeSubtitleTrack.url, activeSubtitleTrack.code, translateLang);
  }, [activeSubtitleTrack?.url, activeSubtitleTrack?.code, translateLang]);

  const isSubtitleTranslated = Boolean(
    activeSubtitleTrack &&
      translateLang &&
      translateLang !== "off" &&
      !activeSubtitleTrack.code.toLowerCase().startsWith(translateLang.toLowerCase())
  );

  const activeTranslateMeta = useMemo(
    () => SUBTITLE_TRANSLATE_LANGUAGES.find((l) => l.code === translateLang) || SUBTITLE_TRANSLATE_LANGUAGES[0],
    [translateLang]
  );

  useEffect(() => {
    if (!subtitlesEnabled || !effectiveSubtitleUrl) {
      setSubtitleCues([]);
      return;
    }
    let cancelled = false;
    setLoadingSubCues(true);
    fetchSubtitleCues(effectiveSubtitleUrl)
      .then((cues) => {
        if (!cancelled) setSubtitleCues(cues);
      })
      .finally(() => {
        if (!cancelled) setLoadingSubCues(false);
      });
    return () => { cancelled = true; };
  }, [subtitlesEnabled, effectiveSubtitleUrl]);

  const isLocalOrDirectAudio = item.kind === "local-audio" || item.kind === "audio-url";
  const isLocalOrDirectVideo = item.kind === "local-video" || item.kind === "video-url";
  const isYouTube = item.kind === "youtube";

  const ytHasHls = Boolean(isYouTube && ytStream?.hlsUrl);
  const ytHasDirectVideo = Boolean(isYouTube && ytStream && (selectedQualityUrl || ytStream.videoUrl));
  const ytHasDirectAudio = Boolean(isYouTube && ytStream && (ytStream.audioUrl || ytStream.videoUrl));

  const useHlsPlayback = Boolean(
    isYouTube && wantRelayStream && ytHasHls && (preferHls || !ytHasDirectVideo || (mpAudioOnly && !ytHasDirectAudio))
  );
  const useNativeYtAudio = Boolean(isYouTube && wantRelayStream && mpAudioOnly && ytHasDirectAudio && !useHlsPlayback);
  const useNativeYtVideo = Boolean(
    isYouTube && wantRelayStream && ((!mpAudioOnly && (ytHasDirectVideo || ytHasHls)) || useHlsPlayback)
  );
  const useOfficialEmbed = Boolean(
    isYouTube && !loading && !useNativeYtAudio && !useNativeYtVideo && Boolean(item.videoId)
  );

  const isNativeElement = isLocalOrDirectAudio || isLocalOrDirectVideo || useNativeYtAudio || useNativeYtVideo;
  const hasControllablePlayer = isNativeElement || useOfficialEmbed;

  const nativeSrc = isLocalOrDirectAudio || isLocalOrDirectVideo
    ? localUrl || ""
    : useNativeYtAudio
    ? ytStream?.audioUrl || ytStream?.videoUrl || ""
    : useHlsPlayback
    ? ""
    : selectedQualityUrl || ytStream?.videoUrl || "";

  // Strictly memoized Official YouTube Embed URL (`controls=0&fs=0`) -> ZERO reload on Theater/Fullscreen/Focus!
  const officialEmbedSrc = useMemo(() => {
    if (!useOfficialEmbed || !item.videoId || pipActive) return "";
    const base = buildDirectEmbedUrl(item.videoId, item.playlistId, true, resumeStartRef.current, ytPrefQualityRef.current);
    return `${base}&widgetid=${widgetIdRef.current}`;
  }, [useOfficialEmbed, item.videoId, item.playlistId, reloadTick, pipActive]);

  // =========================================================================
  // TWO-WAY YOUTUBE POSTMESSAGE BRIDGE + 4-SIGNAL AD DETECTOR + HISTORY SYNC
  // =========================================================================
  useEffect(() => {
    if (!useOfficialEmbed || !item.videoId || pipActive) return;
    let lastSaveTs = 0;
    let gotFirstMessage = false;
    adActiveRef.current = false;
    let hasRealStartedLocal = false;
    let confirmedMainVidLocal = false;
    let lastReportedDurLocal = 0;

    const sendHandshake = () => {
      const win = ytIframeRef.current?.contentWindow;
      if (!win) return;
      try {
        win.postMessage(JSON.stringify({ event: "listening", id: widgetIdRef.current, channel: "widget" }), "*");
        win.postMessage(JSON.stringify({ event: "command", func: "addEventListener", args: ["onStateChange"], id: widgetIdRef.current }), "*");
        win.postMessage(JSON.stringify({ event: "command", func: "addEventListener", args: ["onError"], id: widgetIdRef.current }), "*");
        win.postMessage(JSON.stringify({ event: "command", func: "addEventListener", args: ["onPlaybackQualityChange"], id: widgetIdRef.current }), "*");
      } catch {}
    };

    const handshakeTimer = window.setInterval(() => {
      if (gotFirstMessage) {
        window.clearInterval(handshakeTimer);
        return;
      }
      sendHandshake();
    }, 320);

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
      }

      if (msg.event === "onReady") {
        setYtBridgeReady(true);
        setYtIframeLoaded(true);
        sendYtCommand("setVolume", [Math.round((muted ? 0 : mpVolume) * 100)]);
        sendYtCommand("setPlaybackRate", [Math.min(2, mpPlaybackRate)]);
        const prefQ = ytPrefQualityRef.current;
        if (prefQ && prefQ !== "auto") {
          sendYtCommand("setPlaybackQualityRange", [prefQ, prefQ]);
          sendYtCommand("setPlaybackQuality", [prefQ]);
        }
        return;
      }

      if (msg.event === "onPlaybackQualityChange" && typeof msg.info === "string" && msg.info) {
        setYtCurrentQuality(msg.info);
        return;
      }

      if (msg.event === "onError") {
        const code = Number(msg.info) || 150;
        if (!autoRelayAttemptedRef.current && item.videoId && (code === 101 || code === 150 || code === 153 || code === 5)) {
          autoRelayAttemptedRef.current = true;
          const safeSec = Math.max(0, Math.floor(lastMainTimeRef.current || curTimeRef.current || resumeStartRef.current || 0));
          resumeStartRef.current = safeSec;
          setEmbedErrorCode(null);
          setRelayBypassing(true);
          setForceRelayForVid(item.videoId);
          addToast("محدودیت Embed تشخیص داده شد — در حال پخش مستقیم از سرور رله...");
          return;
        }
        setEmbedErrorCode(code);
        return;
      }

      const markRealVideoStarted = () => {
        if (adActiveRef.current) return;
        if (!hasRealStartedLocal) {
          hasRealStartedLocal = true;
          setHasRealVideoStarted(true);
        }
        if (item.videoId && !reportedStartRef.current) {
          reportedStartRef.current = true;
          const d = durRef.current || item.durationSec || 0;
          const c = Math.max(1, curTimeRef.current || resumeStartRef.current || 1);
          recordVideoWatchProgress(item.videoId, c, d);
        }
      };

      const handleState = (st: number) => {
        stateRef.current = st;
        // Mid-roll ad transition: YouTube emits -1 (unstarted) mid-video right before an ad!
        if (st === -1 && hasRealStartedLocal && !adActiveRef.current) {
          adActiveRef.current = true;
          setIsAdPlaying(true);
          return;
        }
        if (st === 1) {
          if (resumeWatchdogRef.current) {
            window.clearTimeout(resumeWatchdogRef.current);
            resumeWatchdogRef.current = null;
          }
          if (adRecoveryTimerRef.current) {
            window.clearTimeout(adRecoveryTimerRef.current);
            adRecoveryTimerRef.current = null;
          }
          setIsAdPaused(false);
          endedFiredRef.current = false;
          setEmbedErrorCode(null);
          setAutoNextCountdown(null);
          setMediaPlaying(true);
          if (!adActiveRef.current && (confirmedMainVidLocal || curTimeRef.current > 0.25)) {
            markRealVideoStarted();
          }
        } else if (st === 2) {
          setMediaPlaying(false);
          // If paused during an active ad, flag `isAdPaused` so 1-click Rescue / Space immediately resumes!
          if (adActiveRef.current) {
            setIsAdPaused(true);
            return;
          }
          if (item.videoId && curTimeRef.current > 1) {
            const d = durRef.current || item.durationSec || 0;
            recordVideoWatchProgress(item.videoId, curTimeRef.current, d);
          }
        } else if (st === 0 && !adActiveRef.current && hasRealStartedLocal && !endedFiredRef.current) {
          endedFiredRef.current = true;
          setMediaPlaying(false);
          if (item.videoId) {
            const d = durRef.current || item.durationSec || curTimeRef.current || 60;
            recordVideoWatchProgress(item.videoId, d, d);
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
          videoUrl?: string;
          adState?: number;
          adVideoId?: string;
          playbackQuality?: string;
          availableQualityLevels?: string[];
          videoData?: { video_id?: string; isAd?: boolean; isPlayable?: boolean };
        };

        if (typeof info.playbackQuality === "string" && info.playbackQuality) {
          setYtCurrentQuality(info.playbackQuality);
        }
        if (Array.isArray(info.availableQualityLevels) && info.availableQualityLevels.length > 0) {
          const filtered = info.availableQualityLevels.filter((q) => typeof q === "string" && q !== "auto" && q !== "default");
          if (filtered.length > 0) {
            setYtAvailableQualities((prev) =>
              prev.length === filtered.length && prev.every((x, i) => x === filtered[i]) ? prev : filtered
            );
          }
        }

        // INSTANT ZERO-FALSE-POSITIVE AD DETECTOR:
        // - Remembers `lastReportedDurLocal` across ticks (YouTube omits `duration` on routine currentTime ticks!)
        // - NEVER triggers false ad mode on `videoLoadedFraction: 0` at t=0.0s (fixes needing pause+play to see controls!)
        // - Still detects real pre-roll & mid-roll ads via explicit flags, videoId mismatch, short-duration mismatch & mid-roll reset!
        const deliveredVid = info.videoData?.video_id || "";
        const knownMainDur = Math.max(item.durationSec || 0, maxMainDurRef.current);
        const reportedDur = typeof info.duration === "number" && info.duration > 0 ? info.duration : 0;
        if (reportedDur > 0) {
          lastReportedDurLocal = reportedDur;
        }
        const effDur = reportedDur > 0 ? reportedDur : lastReportedDurLocal || durRef.current;
        const reportedCur = typeof info.currentTime === "number" && Number.isFinite(info.currentTime) ? info.currentTime : -1;
        const pState = typeof info.playerState === "number" ? info.playerState : stateRef.current;

        let detectedAd: boolean | null = null;

        // 1. Explicit ad signals
        if (
          info.videoData?.isAd === true ||
          info.adState === 1 ||
          Boolean(info.adVideoId) ||
          (deliveredVid && item.videoId && deliveredVid !== item.videoId) ||
          (typeof info.videoUrl === "string" && info.videoUrl.includes("watch?v=") && item.videoId && !info.videoUrl.includes(item.videoId))
        ) {
          detectedAd = true;
        }

        // 2. Duration mismatch signal:
        //    (a) Short ad duration <= 65s while main video is > 75s
        //    (b) Classic pre-roll ad (<= 32s like 0:00/0:09) before main video starts when knownMainDur wasn't loaded yet!
        const isShortAdDuration = Boolean(
          (effDur > 0 && effDur <= 65 && knownMainDur > 75 && Math.abs(effDur - knownMainDur) > 25) ||
          (!hasRealStartedLocal && knownMainDur === 0 && reportedDur > 0 && reportedDur <= 32 && reportedCur <= 0.5)
        );
        if (detectedAd === null && isShortAdDuration) {
          detectedAd = true;
        }

        // 3. Mid-roll sudden reset to 0s without user seek
        if (
          detectedAd === null &&
          hasRealStartedLocal &&
          !adActiveRef.current &&
          curTimeRef.current > 12 &&
          reportedCur >= 0 &&
          reportedCur < 2.2 &&
          Date.now() - lastSeekAtRef.current > 2500
        ) {
          detectedAd = true;
        }

        // 4. Confirming main video is playing (works even on ticks that omit `duration` because we use `effDur`!)
        if (detectedAd === null) {
          const explicitAdEnded = info.videoData?.isAd === false || info.adState === 0;
          const durMatchesMain =
            knownMainDur > 75
              ? effDur > 65 && Math.abs(effDur - knownMainDur) <= Math.max(22, knownMainDur * 0.16)
              : effDur > 0 || knownMainDur > 0;

          if (explicitAdEnded && pState === 1) {
            confirmedMainVidLocal = true;
            detectedAd = false;
          } else if (durMatchesMain && pState === 1 && (reportedCur > 0.18 || curTimeRef.current > 0.18)) {
            confirmedMainVidLocal = true;
            detectedAd = false;
          }
        }

        // Never drop out of ad mode while paused (prevents paused-ad freeze!)
        if (detectedAd === false && pState === 2 && adActiveRef.current) {
          detectedAd = null;
        }

        if (detectedAd !== null && detectedAd !== adActiveRef.current) {
          adActiveRef.current = detectedAd;
          setIsAdPlaying(detectedAd);
          if (!detectedAd) {
            setManualAdMode(false);
          }
        }

        if (adActiveRef.current) {
          if (typeof info.playerState === "number") {
            stateRef.current = info.playerState;
            if (info.playerState === 2) {
              setIsAdPaused(true);
              setMediaPlaying(false);
            } else if (info.playerState === 1) {
              setIsAdPaused(false);
              setMediaPlaying(true);
            }
          }
          return;
        }

        if (reportedDur > 0) {
          durRef.current = reportedDur;
          if (reportedDur > maxMainDurRef.current) maxMainDurRef.current = reportedDur;
        }

        if (reportedCur >= 0) {
          const prevCur = curTimeRef.current;
          curTimeRef.current = reportedCur;
          curTimeUpdatedAtRef.current = performance.now();
          if (reportedCur > lastEmbedProgressSecRef.current + 0.22) {
            lastEmbedProgressSecRef.current = reportedCur;
            lastEmbedProgressAtRef.current = Date.now();
          }
          if (hasRealStartedLocal && reportedCur > 1) {
            lastMainTimeRef.current = reportedCur;
          }
          if (reportedCur > 0.18 && !isShortAdDuration && (pState === 1 || reportedCur > prevCur + 0.08)) {
            confirmedMainVidLocal = true;
            setStalledBlackScreen(false);
            markRealVideoStarted();
          }
          if (reportedCur > prevCur + 0.12 && resumeWatchdogRef.current) {
            window.clearTimeout(resumeWatchdogRef.current);
            resumeWatchdogRef.current = null;
          }
          if (info.currentTime > prevCur + 0.12 && info.playerState !== 2 && info.playerState !== 0) {
            stateRef.current = 1;
            if (!mpPlayingRef.current) setMediaPlaying(true);
          }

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
          const d = durRef.current || item.durationSec || 0;
          if (item.videoId && info.currentTime >= 4.5 && lastSaveTs === 0) {
            // Early 5-second confirmation ping so YouTube registers the view & resume % immediately!
            lastSaveTs = now;
            recordVideoWatchProgress(item.videoId, info.currentTime, d);
          } else if (item.videoId && info.currentTime > 1.5 && now - lastSaveTs > 12000) {
            lastSaveTs = now;
            recordVideoWatchProgress(item.videoId, info.currentTime, d);
          }
        }
        if (typeof info.playerState === "number") {
          handleState(info.playerState);
        }
      }
    };

    const flushBeforeHide = () => {
      if (document.visibilityState === "hidden" && !adActiveRef.current && item.videoId && curTimeRef.current > 1.5) {
        const d = durRef.current || item.durationSec || 0;
        recordVideoWatchProgress(item.videoId, curTimeRef.current, d);
      }
    };
    window.addEventListener("message", onMessage);
    document.addEventListener("visibilitychange", flushBeforeHide);
    return () => {
      window.clearInterval(handshakeTimer);
      window.removeEventListener("message", onMessage);
      document.removeEventListener("visibilitychange", flushBeforeHide);
      if (!adActiveRef.current && item.videoId && curTimeRef.current > 1.5) {
        const d = durRef.current || item.durationSec || 0;
        recordVideoWatchProgress(item.videoId, curTimeRef.current, d);
      }
    };
  }, [useOfficialEmbed, item.videoId, item.durationSec, reloadTick, pipActive]);

  // Attach lazy-loaded hls.js ONLY when Relay HLS playback is active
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
          enableWorker: true,
          lowLatencyMode: false,
          startLevel: -1,
          // Do not cap auto quality to the small inline player box; choose by measured bandwidth.
          capLevelToPlayerSize: false,
          capLevelOnFPSDrop: true,
          abrEwmaDefaultEstimate: 1_200_000,
          abrEwmaDefaultEstimateMax: 8_000_000,
          startFragPrefetch: true,
          backBufferLength: 30,
          maxBufferLength: 60,
          maxMaxBufferLength: 120,
          maxBufferSize: 60 * 1000 * 1000,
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
          setActualPlaybackQuality("");
          // Default to 720p (or the closest available rendition at/below 720p).
          // The quality menu remains available for explicit user overrides.
          const availableLevels = (data.levels || [])
            .map((level, index) => ({ index, height: Number(level.height) || 0 }))
            .filter((level) => level.height > 0);
          const default720 = availableLevels.find((level) => level.height === 720)
            || availableLevels.filter((level) => level.height < 720).sort((a, b) => b.height - a.height)[0]
            || availableLevels.slice().sort((a, b) => a.height - b.height)[0];
          if (default720) {
            hls.startLevel = default720.index;
            hls.loadLevel = default720.index;
          }
          if (resumeStartRef.current > 2) {
            try { videoEl.currentTime = resumeStartRef.current; } catch {}
          }
          videoEl.play().catch(() => {});
        });

        hls.on(Hls.Events.LEVEL_SWITCHED, (_evt, data) => {
          if (cancelled) return;
          const activeLevel = hls.levels[data.level];
          setActualPlaybackQuality(activeLevel?.height ? `${activeLevel.height}p` : "");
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
          setYtStream((prev) =>
            prev ? { ...prev, source: "direct-embed", videoUrl: undefined, audioUrl: undefined, hlsUrl: undefined } : prev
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
    if (useOfficialEmbed && ytBridgeReady) {
      if (muted) sendYtCommand("mute");
      else {
        sendYtCommand("unMute");
        sendYtCommand("setVolume", [Math.round(mpVolume * 100)]);
      }
      sendYtCommand("setPlaybackRate", [Math.min(2, mpPlaybackRate)]);
    }
  }, [mpVolume, mpPlaybackRate, muted, localUrl, ytStream, mpAudioOnly, selectedQualityUrl, useHlsPlayback, useOfficialEmbed, ytBridgeReady]);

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
    if (useOfficialEmbed) {
      lastSeekAtRef.current = Date.now();
      curTimeRef.current = sec;
      curTimeUpdatedAtRef.current = performance.now();
      lastEmbedProgressSecRef.current = sec;
      lastEmbedProgressAtRef.current = Date.now();
      sendYtCommand("seekTo", [sec, true]);
      sendYtCommand("playVideo");
      setMediaProgress(sec, durRef.current || item.durationSec || 0);
      setMediaPlaying(true);
    }
  }, [seekRequest?.nonce]);

  // Respond to top-bar `[↻]` Refresh button: reload player cleanly at the EXACT current second!
  const lastReloadNonceRef = useRef<number>(reloadNonce);
  useEffect(() => {
    if (reloadNonce === lastReloadNonceRef.current) return;
    lastReloadNonceRef.current = reloadNonce;
    const safeSec = Math.max(0, Math.floor(lastMainTimeRef.current || curTimeRef.current || resumeStartRef.current || 0));
    resumeStartRef.current = safeSec;
    adActiveRef.current = false;
    setIsAdPlaying(false);
    setIsAdPaused(false);
    setManualAdMode(false);
    setEmbedErrorCode(null);
    setErrorMsg("");
    setCaptionsFetched(false);
    setReloadTick((t) => t + 1);
  }, [reloadNonce]);

  // Watch actual currentTime movement rather than YouTube's PLAYING state.
  // The iframe may report PLAYING while the video is frozen/buffering indefinitely.
  // This watchdog covers both startup stalls and freezes after playback has begun.
  useEffect(() => {
    if (
      !useOfficialEmbed ||
      !item.videoId ||
      isAdPlaying ||
      adActiveRef.current ||
      embedErrorCode !== null ||
      pipActive ||
      userPausedRef.current
    ) {
      setStalledBlackScreen(false);
      if (stallTimerRef.current !== null) {
        window.clearTimeout(stallTimerRef.current);
        stallTimerRef.current = null;
      }
      return;
    }

    let cancelled = false;
    let nudgeTimer: number | null = null;

    if (!hasRealVideoStarted) {
      nudgeTimer = window.setTimeout(() => {
        if (
          !cancelled &&
          curTimeRef.current <= lastEmbedProgressSecRef.current + 0.15 &&
          stateRef.current !== 2
        ) {
          sendYtCommand("playVideo");
        }
      }, 2600);
    }

    const checkProgress = () => {
      if (cancelled) return;
      if (isAdPlaying || adActiveRef.current || userPausedRef.current) return;

      const idleMs = Date.now() - lastEmbedProgressAtRef.current;
      const stalledThresholdMs = hasRealVideoStarted ? 7000 : 5000;

      if (idleMs >= stalledThresholdMs) {
        if (!autoRelayAttemptedRef.current) {
          triggerRelayBypass(
            hasRealVideoStarted
              ? "پخش یوتیوب متوقف شده؛ در حال تلاش برای ادامه از مسیر جایگزین..."
              : "ویدئو شروع نشد؛ در حال تلاش خودکار برای مسیر جایگزین..."
          );
          return;
        }
        setStalledBlackScreen(true);
        return;
      }

      stallTimerRef.current = window.setTimeout(
        checkProgress,
        Math.max(900, stalledThresholdMs - idleMs)
      );
    };

    stallTimerRef.current = window.setTimeout(checkProgress, 1200);

    return () => {
      cancelled = true;
      if (nudgeTimer !== null) window.clearTimeout(nudgeTimer);
      if (stallTimerRef.current !== null) {
        window.clearTimeout(stallTimerRef.current);
        stallTimerRef.current = null;
      }
    };
  }, [
    useOfficialEmbed,
    hasRealVideoStarted,
    isAdPlaying,
    embedErrorCode,
    pipActive,
    item.videoId,
    reloadTick,
    mpPlaying,
  ]);

  // Keep instant PiP window synced when switching videos while PiP is open
  useEffect(() => {
    const pipWin = pipWindowRef.current;
    if (!pipWin || pipWin.closed || !item.videoId) return;
    pipWin.document.title = item.title || "PiP";
    const pipIframe = pipWin.document.getElementById("sb-pip-iframe") as HTMLIFrameElement | null;
    if (pipIframe && useOfficialEmbed) {
      pipIframe.src = buildSameOriginPipUrl(item.videoId, item.playlistId, 0);
    }
  }, [item.videoId, item.title, useOfficialEmbed]);

  useEffect(() => {
    const onFsChange = () => {
      const fsEl =
        document.fullscreenElement ||
        (document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement;
      const playerIsFullscreen = Boolean(fsEl && playerContainerRef.current && fsEl === playerContainerRef.current);
      setIsFullscreen(playerIsFullscreen);
      if (playerIsFullscreen) {
        // Keep the rotated canvas if fullscreen succeeded but orientation lock did not.
        if (window.innerWidth > window.innerHeight || portraitLockRequestedRef.current) {
          setIsPseudoFullscreen(false);
        }
      } else {
        setIsPseudoFullscreen(false);
        setNeedsLandscapeHint(false);
      }
      if (!playerIsFullscreen && portraitLockRequestedRef.current) {
        try { getScreenOrientationLock()?.unlock?.(); } catch {}
        portraitLockRequestedRef.current = false;
      }
      bumpHud();
    };
    document.addEventListener("fullscreenchange", onFsChange);
    document.addEventListener("webkitfullscreenchange", onFsChange as EventListener);
    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      document.removeEventListener("webkitfullscreenchange", onFsChange as EventListener);
      if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
      if (clickTimerRef.current) window.clearTimeout(clickTimerRef.current);
      if (manualAdTimerRef.current) window.clearTimeout(manualAdTimerRef.current);
      if (resumeWatchdogRef.current) window.clearTimeout(resumeWatchdogRef.current);
      if (adRecoveryTimerRef.current) window.clearTimeout(adRecoveryTimerRef.current);
      if (osdTimerRef.current) window.clearTimeout(osdTimerRef.current);
      if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
      if (stallTimerRef.current) window.clearTimeout(stallTimerRef.current);
      if (nativeStallTimerRef.current) window.clearTimeout(nativeStallTimerRef.current);
      if (portraitLockRequestedRef.current) {
        try { getScreenOrientationLock()?.unlock?.(); } catch {}
        portraitLockRequestedRef.current = false;
      }
    };
  }, []);

  const toggleContainerFullscreen = async () => {
    const el = playerContainerRef.current as (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> }) | null;
    if (!el) return;

    const fsEl =
      document.fullscreenElement ||
      (document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement;

    if (fsEl) {
      try {
        if (document.exitFullscreen) await document.exitFullscreen();
        else await (document as Document & { webkitExitFullscreen?: () => Promise<void> }).webkitExitFullscreen?.();
      } catch {}
      return;
    }

    if (isPseudoFullscreen) {
      setIsPseudoFullscreen(false);
      setNeedsLandscapeHint(false);
      try { getScreenOrientationLock()?.unlock?.(); } catch {}
      portraitLockRequestedRef.current = false;
      return;
    }

    const startsPortrait = window.innerHeight > window.innerWidth;
    const orientation = getScreenOrientationLock();
    let enteredNativeFullscreen = false;

    // Ask the browser for real fullscreen first. It hides browser chrome and,
    // where supported, permits a landscape orientation lock.
    try {
      if (el.requestFullscreen) await el.requestFullscreen();
      else if (el.webkitRequestFullscreen) await el.webkitRequestFullscreen();
    } catch {
      // Fall back to the CSS fullscreen canvas below.
    }
    enteredNativeFullscreen = Boolean(
      document.fullscreenElement ||
      (document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement
    );

    if (startsPortrait) {
      try {
        await orientation?.lock?.("landscape");
        portraitLockRequestedRef.current = true;
        setIsPseudoFullscreen(false);
      } catch {
        portraitLockRequestedRef.current = false;
        // Browser rejected orientation lock: rotate the entire player canvas.
        setIsPseudoFullscreen(true);
      }
    } else {
      try {
        await orientation?.lock?.("landscape");
        portraitLockRequestedRef.current = true;
      } catch {
        portraitLockRequestedRef.current = false;
      }
    }

    if (!enteredNativeFullscreen) setIsPseudoFullscreen(true);
    setNeedsLandscapeHint(false);
  };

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
      curTimeUpdatedAtRef.current = performance.now();
      lastUiTickSecRef.current = Math.floor(clamped);
      setMediaProgress(clamped, dur);
      return;
    }
    if (useOfficialEmbed) {
      lastSeekAtRef.current = Date.now();
      curTimeRef.current = clamped;
      curTimeUpdatedAtRef.current = performance.now();
      lastEmbedProgressSecRef.current = clamped;
      lastEmbedProgressAtRef.current = Date.now();
      lastUiTickSecRef.current = Math.floor(clamped);
      sendYtCommand("seekTo", [clamped, true]);
      setMediaProgress(clamped, dur);
      if (item.videoId) {
        recordVideoWatchProgress(item.videoId, clamped, dur);
      }
    }
  };

  // Fixed Play/Pause: Checks actual stateRef.current === 1 (never inverted on initial unstarted load!)
  // Bulletproof 2-Stage Paused-Ad Unfreezer:
  // 1. Preserves the exact main video second (`lastMainTimeRef.current`) into `resumeStartRef.current`
  // 2. Resets YouTube's stuck IMA ad player inside the iframe via `loadVideoById` (~250ms)
  // 3. 750ms nuclear fallback -> remounts the iframe cleanly right at `resumeStartRef.current` if still stuck!
  const recoverFromPausedAd = (forceHardReload = false) => {
    if (!useOfficialEmbed || !item.videoId) return;
    if (adRecoveryTimerRef.current) {
      window.clearTimeout(adRecoveryTimerRef.current);
      adRecoveryTimerRef.current = null;
    }
    if (resumeWatchdogRef.current) {
      window.clearTimeout(resumeWatchdogRef.current);
      resumeWatchdogRef.current = null;
    }
    const safeResumeSec = Math.max(0, Math.floor(lastMainTimeRef.current || resumeStartRef.current || 0));
    resumeStartRef.current = safeResumeSec;
    adActiveRef.current = false;
    setIsAdPlaying(false);
    setIsAdPaused(false);
    setManualAdMode(false);
    setMediaPlaying(true);

    if (forceHardReload) {
      setReloadTick((t) => t + 1);
      return;
    }

    // Stage 1: Soft reset inside iframe via YouTube IFrame API `loadVideoById`
    sendYtCommand("loadVideoById", [{ videoId: item.videoId, startSeconds: safeResumeSec }]);
    sendYtCommand("playVideo");

    // Stage 2: 750ms nuclear fallback -> remount iframe cleanly at exact saved timestamp if still stuck!
    adRecoveryTimerRef.current = window.setTimeout(() => {
      adRecoveryTimerRef.current = null;
      if (stateRef.current !== 1 && stateRef.current !== 3) {
        setReloadTick((t) => t + 1);
      }
    }, 750);
  };

  const applyYtEmbedQuality = (qCode: string) => {
    setYtPreferredQuality(qCode);
    ytPrefQualityRef.current = qCode;
    try { localStorage.setItem(YT_PREF_QUALITY_KEY, qCode); } catch {}
    setSettingsPanel("root");

    if (qCode === "auto") {
      sendYtCommand("setPlaybackQualityRange", ["tiny", "highres"]);
      sendYtCommand("setPlaybackQuality", ["default"]);
      addToast("کیفیت ویدیو روی حالت خودکار (Auto) تنظیم شد.");
      return;
    }

    sendYtCommand("setPlaybackQualityRange", [qCode, qCode]);
    sendYtCommand("setPlaybackQuality", [qCode]);
    if (hasRealVideoStarted && !adActiveRef.current && curTimeRef.current > 1) {
      const targetSec = curTimeRef.current;
      lastSeekAtRef.current = Date.now();
      sendYtCommand("seekTo", [targetSec, true]);
    }
    addToast(`کیفیت ترجیحی روی ${formatYtQualityLabel(qCode)} تنظیم شد.`);
  };

  const togglePlay = () => {
    const el = activeMediaEl();
    if (el) {
      if (el.paused) {
        userPausedRef.current = false;
        el.play().catch(() => {});
        setMediaPlaying(true);
        flashGesture("play");
      } else {
        userPausedRef.current = true;
        el.pause();
        setMediaPlaying(false);
        flashGesture("pause");
      }
      return;
    }
    if (useOfficialEmbed) {
      if (resumeWatchdogRef.current) {
        window.clearTimeout(resumeWatchdogRef.current);
        resumeWatchdogRef.current = null;
      }
      if (isAdPaused || adActiveRef.current) {
        recoverFromPausedAd(true);
        return;
      }
      if (stateRef.current === 1) {
        userPausedRef.current = true;
        sendYtCommand("pauseVideo");
        setMediaPlaying(false);
      } else {
        userPausedRef.current = false;
        const beforeSec = curTimeRef.current;
        sendYtCommand("playVideo");
        setMediaPlaying(true);
        // Smart 850ms Strict-Paused-Ad Watchdog:
        // - Normal video on slow internet transitions immediately from 2 -> 3 (buffering) -> never triggers!
        // - Frozen paused YouTube ad IGNORES `playVideo` and stays strictly at state === 2 (paused)!
        // -> Auto-recovers cleanly at exact saved timestamp so paused ads NEVER stay stuck!
        resumeWatchdogRef.current = window.setTimeout(() => {
          resumeWatchdogRef.current = null;
          if (stateRef.current === 2 && Math.abs(curTimeRef.current - beforeSec) < 0.05) {
            recoverFromPausedAd(true);
          }
        }, 850);
      }
    }
  };

  const handleStagePointerDown = () => {
    if (settingsOpen || shortcutsOpen) return;
    if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null;
      suppressStageClickRef.current = true;
      start2xBoost();
    }, 320);
  };

  const handleStagePointerUp = () => {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (boost2xActive) {
      stop2xBoost();
    }
  };

  const handleStageClick = (e?: React.MouseEvent<HTMLElement>) => {
    const nativeClick = e?.nativeEvent as (MouseEvent & { sourceCapabilities?: { firesTouchEvents?: boolean } }) | undefined;
    const touchActivation = Boolean(
      nativeClick?.sourceCapabilities?.firesTouchEvents ||
      (typeof navigator !== "undefined" &&
        navigator.maxTouchPoints > 0 &&
        typeof window !== "undefined" &&
        window.matchMedia?.("(pointer: coarse)").matches)
    );
    if (touchActivation) {
      // On phones, tapping the picture reveals the time/progress controls only.
      // Playback changes exclusively through the explicit Play/Pause control.
      bumpHud();
      return;
    }
    if (suppressStageClickRef.current) {
      suppressStageClickRef.current = false;
      return;
    }
    if (shortcutsOpen) {
      setShortcutsOpen(false);
      return;
    }
    if (settingsOpen) {
      setSettingsOpen(false);
      return;
    }
    const rect = e?.currentTarget?.getBoundingClientRect();
    const relX = rect && e ? (e.clientX - rect.left) / Math.max(1, rect.width) : 0.5;

    if (clickTimerRef.current) {
      window.clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
      if (relX < 0.3) {
        handleSeek(getCurrentSec() - 10);
        flashGesture("-10");
      } else if (relX > 0.7) {
        handleSeek(getCurrentSec() + 10);
        flashGesture("+10");
      } else {
        toggleContainerFullscreen();
      }
      return;
    }
    clickTimerRef.current = window.setTimeout(() => {
      clickTimerRef.current = null;
      togglePlay();
    }, 200);
  };

  // =========================================================================
  // INSTANT 1-CLICK ZERO-CHROME PiP (Native OS PiP for <video>, Pure 360x202 Document PiP for Embed!)
  // =========================================================================
  const handleInstantPiP = async () => {
    if (pipWindowRef.current && !pipWindowRef.current.closed) {
      pipWindowRef.current.close();
      pipWindowRef.current = null;
      setPipActive(false);
      return;
    }

    if (videoRef.current && document.pictureInPictureEnabled) {
      try {
        if (document.pictureInPictureElement) {
          await document.exitPictureInPicture();
          setPipActive(false);
        } else {
          await videoRef.current.requestPictureInPicture();
          setPipActive(true);
          videoRef.current.addEventListener("leavepictureinpicture", () => setPipActive(false), { once: true });
        }
        return;
      } catch {}
    }

    const startSec = Math.floor(getCurrentSec());
    const startDur = getDurationSec();

    if (window.documentPictureInPicture?.requestWindow && item.videoId) {
      try {
        const pipWin = await window.documentPictureInPicture.requestWindow({
          width: 360,
          height: 202,
        });
        pipWindowRef.current = pipWin;
        resumeStartRef.current = startSec;
        setPipActive(true);

        const doc = pipWin.document;
        doc.title = item.title || "PiP";
        doc.body.style.cssText = "margin:0;padding:0;width:100vw;height:100vh;background:#000;overflow:hidden;";

        let lastPipSec = startSec;
        let lastPipDur = startDur;
        let lastPipSave = 0;

        const onPipMsg = (ev: MessageEvent) => {
          const d = ev.data as { type?: string; videoId?: string; currentTime?: number; duration?: number } | null;
          if (!d || typeof d !== "object") return;
          if (d.type === "sb-pip-progress" && d.videoId) {
            if (typeof d.duration === "number" && d.duration > 0) {
              lastPipDur = d.duration;
              durRef.current = d.duration;
            }
            if (typeof d.currentTime === "number" && Number.isFinite(d.currentTime)) {
              lastPipSec = d.currentTime;
              curTimeRef.current = d.currentTime;
              const now = Date.now();
              if (d.currentTime > 1.5 && now - lastPipSave > 8000) {
                lastPipSave = now;
                recordVideoWatchProgress(d.videoId, d.currentTime, lastPipDur || item.durationSec || 0);
              }
            }
          } else if (d.type === "sb-pip-ended" && d.videoId) {
            const finalD = lastPipDur || item.durationSec || lastPipSec || 60;
            recordVideoWatchProgress(d.videoId, finalD, finalD);
            if (onNextRef.current) onNextRef.current();
            else if (onEndedRef.current) onEndedRef.current();
          }
        };
        pipWin.addEventListener("message", onPipMsg);

        const iframe = doc.createElement("iframe");
        iframe.id = "sb-pip-iframe";
        iframe.src = buildSameOriginPipUrl(item.videoId, item.playlistId, startSec);
        iframe.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
        iframe.referrerPolicy = "strict-origin-when-cross-origin";
        iframe.style.cssText = "width:100%;height:100%;border:0;display:block;";
        doc.body.appendChild(iframe);

        pipWin.addEventListener("pagehide", () => {
          pipWin.removeEventListener("message", onPipMsg);
          pipWindowRef.current = null;
          resumeStartRef.current = Math.floor(lastPipSec);
          if (item.videoId && lastPipSec > 1.5) {
            recordVideoWatchProgress(item.videoId, lastPipSec, lastPipDur || item.durationSec || 0);
          }
          setPipActive(false);
        });
        return;
      } catch {
        setPipActive(false);
      }
    }

    if (item.videoId) {
      sendYtCommand("pauseVideo");
      window.open(buildSameOriginPipUrl(item.videoId, item.playlistId, startSec), "sb_yt_pip", "popup=yes,width=360,height=202,resizable=yes");
    }
  };

  // Subtitles toggle: Exact YouTube captions with Auto-Translate (default Persian) + native YouTube CC fallback!
  const handleToggleCC = async () => {
    if (subtitlesEnabled) {
      updateSubtitlesEnabled(false);
      return;
    }
    if (ytNativeCcActive) {
      sendYtCommand("unloadModule", ["captions"]);
      setYtNativeCcActive(false);
      return;
    }

    const tracks = await ensureCaptionsLoaded();
    if (tracks.length > 0) {
      const pref =
        (selectedSubCode ? tracks.find((t) => t.code === selectedSubCode) : null) ||
        pickBestSubtitleTrack(tracks, translateLang);
      if (pref) setSelectedSubCode(pref.code);
      updateSubtitlesEnabled(true);
      return;
    }

    addToast("این ویدیو در یوتیوب زیرنویس ثبت‌شده‌ای ندارد.", { type: "warn" });
  };

  // Only unclip iframe during an active/paused ad or manual mode — ZERO startup resize = ZERO black screen!
  const adPassThrough = Boolean(useOfficialEmbed && (isAdPlaying || isAdPaused || manualAdMode));

  useEffect(() => {
    if (compact) return;
    const stepSpeed = (dir: 1 | -1) => {
      const list = useOfficialEmbed ? YT_SPEEDS : PRO_SPEEDS;
      const curRate = useOfficialEmbed ? Math.min(2, mpPlaybackRate) : mpPlaybackRate;
      let idx = list.findIndex((s) => Math.abs(s - curRate) < 0.01);
      if (idx === -1) idx = list.indexOf(1);
      const next = list[Math.max(0, Math.min(list.length - 1, idx + dir))];
      setMediaPlaybackRate(next);
      showOsdBadge(`سرعت ${next}x`);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = (target?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      // `?` (Shift+/) toggles full Keyboard Shortcuts cheat sheet
      if ((e.shiftKey && e.code === "Slash") || e.key === "?" || e.key === "؟") {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }
      if (e.key === "Escape" && shortcutsOpen) {
        e.preventDefault();
        setShortcutsOpen(false);
        return;
      }

      // Space: tap = Play/Pause, hold > 280ms = 2x Speed Boost (exact YouTube!)
      if (e.code === "Space") {
        if (useOfficialEmbed && isAdPaused) {
          e.preventDefault();
          recoverFromPausedAd(true);
          return;
        }
        if (hasControllablePlayer && !adPassThrough) {
          e.preventDefault();
          if (e.repeat) {
            if (!spaceHeldRef.current) {
              spaceHeldRef.current = true;
              start2xBoost();
            }
            return;
          }
          spaceHeldRef.current = false;
        }
        return;
      }

      if (e.code === "KeyK") {
        if (useOfficialEmbed && isAdPaused) { e.preventDefault(); recoverFromPausedAd(true); }
        else if (hasControllablePlayer && !adPassThrough) { e.preventDefault(); togglePlay(); }
      } else if (e.code === "KeyJ") {
        if (hasControllablePlayer && !adPassThrough) { e.preventDefault(); handleSeek(getCurrentSec() - 10); flashGesture("-10"); }
      } else if (e.code === "KeyL") {
        if (hasControllablePlayer && !adPassThrough) { e.preventDefault(); handleSeek(getCurrentSec() + 10); flashGesture("+10"); }
      } else if (e.code === "ArrowLeft") {
        if (hasControllablePlayer && !adPassThrough) { e.preventDefault(); handleSeek(getCurrentSec() - 5); flashGesture("-5"); }
      } else if (e.code === "ArrowRight") {
        if (hasControllablePlayer && !adPassThrough) { e.preventDefault(); handleSeek(getCurrentSec() + 5); flashGesture("+5"); }
      } else if (e.code === "ArrowUp") {
        if (hasControllablePlayer) {
          e.preventDefault();
          const nextVol = Math.min(1, Math.round((mpVolume + 0.05) * 100) / 100);
          setMuted(false);
          setMediaVolume(nextVol);
          showOsdBadge(`صدا ${toFaDigits(Math.round(nextVol * 100))}٪`);
        }
      } else if (e.code === "ArrowDown") {
        if (hasControllablePlayer) {
          e.preventDefault();
          const nextVol = Math.max(0, Math.round((mpVolume - 0.05) * 100) / 100);
          setMuted(nextVol === 0);
          setMediaVolume(nextVol);
          showOsdBadge(nextVol === 0 ? "بی‌صدا" : `صدا ${toFaDigits(Math.round(nextVol * 100))}٪`);
        }
      } else if (e.shiftKey && e.code === "Period") {
        if (hasControllablePlayer) { e.preventDefault(); stepSpeed(1); }
      } else if (e.shiftKey && e.code === "Comma") {
        if (hasControllablePlayer) { e.preventDefault(); stepSpeed(-1); }
      } else if (!e.shiftKey && e.code === "Period") {
        if (hasControllablePlayer && !adPassThrough) { e.preventDefault(); handleSeek(getCurrentSec() + 1); showOsdBadge("+1s"); }
      } else if (!e.shiftKey && e.code === "Comma") {
        if (hasControllablePlayer && !adPassThrough) { e.preventDefault(); handleSeek(getCurrentSec() - 1); showOsdBadge("-1s"); }
      } else if (e.code === "Home") {
        if (hasControllablePlayer && !adPassThrough) { e.preventDefault(); handleSeek(0); showOsdBadge("ابتدای ویدیو"); }
      } else if (e.code === "End") {
        const dur = getDurationSec();
        if (hasControllablePlayer && !adPassThrough && dur > 2) { e.preventDefault(); handleSeek(Math.max(0, dur - 2)); showOsdBadge("انتهای ویدیو"); }
      } else if (e.code === "KeyM") {
        if (hasControllablePlayer) {
          e.preventDefault();
          setMuted((m) => {
            showOsdBadge(!m ? "بی‌صدا" : `صدا ${toFaDigits(Math.round(mpVolume * 100))}٪`);
            return !m;
          });
        }
      } else if (e.code === "KeyC") {
        e.preventDefault();
        handleToggleCC();
      } else if (e.code === "KeyT" && onToggleTheater) {
        e.preventDefault();
        onToggleTheater();
      } else if (e.code === "KeyF") {
        e.preventDefault();
        toggleContainerFullscreen();
      } else if (e.code === "KeyI") {
        e.preventDefault();
        handleInstantPiP();
      } else if (e.code === "KeyS" && useOfficialEmbed) {
        e.preventDefault();
        toggleManualAdMode();
      } else if (e.shiftKey && e.code === "KeyN") {
        e.preventDefault();
        if (onNextRef.current) onNextRef.current();
        else playNextMedia();
      } else if (e.shiftKey && e.code === "KeyP") {
        e.preventDefault();
        if (onPrevRef.current) onPrevRef.current();
        else playPrevMedia();
      } else if (hasControllablePlayer && !isAdPlaying && (/^Digit[0-9]$/.test(e.code) || /^Numpad[0-9]$/.test(e.code))) {
        const digit = Number(e.code.slice(-1));
        const dur = getDurationSec();
        if (dur > 0 && !Number.isNaN(digit)) {
          e.preventDefault();
          handleSeek((digit / 10) * dur);
          showOsdBadge(`${toFaDigits(digit * 10)}٪`);
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      const target = e.target as HTMLElement | null;
      const tag = (target?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) return;
      if (spaceHeldRef.current || boost2xActive) {
        spaceHeldRef.current = false;
        stop2xBoost();
      } else if (hasControllablePlayer && !adPassThrough && !isAdPaused) {
        togglePlay();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [compact, hasControllablePlayer, adPassThrough, isAdPaused, isAdPlaying, boost2xActive, shortcutsOpen, mpVolume, mpPlaybackRate, useOfficialEmbed, onToggleTheater, subtitleTracks, subtitlesEnabled, ytNativeCcActive, selectedSubCode, captionsFetched]);

  const clearNativeStallRecovery = () => {
    if (nativeStallTimerRef.current) window.clearTimeout(nativeStallTimerRef.current);
    nativeStallTimerRef.current = null;
    nativeStallRecoveryAttemptsRef.current = 0;
  };

  const scheduleNativeStallRecovery = () => {
    const el = videoRef.current;
    if (!el || el.paused || el.ended) return;
    if (nativeStallTimerRef.current) window.clearTimeout(nativeStallTimerRef.current);

    const stalledAt = el.currentTime;
    nativeStallTimerRef.current = window.setTimeout(() => {
      nativeStallTimerRef.current = null;
      if (el.paused || el.ended || el.currentTime > stalledAt + 0.25) {
        nativeStallRecoveryAttemptsRef.current = 0;
        return;
      }

      const safeSec = Math.max(0, Math.floor(el.currentTime || curTimeRef.current || resumeStartRef.current || 0));
      resumeStartRef.current = safeSec;
      curTimeRef.current = safeSec;
      nativeStallRecoveryAttemptsRef.current += 1;

      // First recovery: restart HLS loading at the last known position.
      if (useHlsPlayback && hlsRef.current && nativeStallRecoveryAttemptsRef.current === 1) {
        try { hlsRef.current.startLoad(); } catch {}
        scheduleNativeStallRecovery();
        return;
      }

      // If HLS is still stalled, switch to the direct video stream.
      if (useHlsPlayback && ytStream?.videoUrl) {
        setPreferHls(false);
        setSelectedQualityUrl(ytStream.videoUrl);
        return;
      }

      // Try the next known muxed format before resolving the entire stream again.
      const nextFallback = ytStream?.fallbackVideoUrls?.[fallbackIdx];
      if (isYouTube && nextFallback) {
        setFallbackIdx((index) => index + 1);
        setPreferHls(false);
        setSelectedQualityUrl(nextFallback);
        return;
      }

      // Re-resolve once with cache bypass while preserving the last good second.
      if (isYouTube && nativeStallRecoveryAttemptsRef.current <= 2) {
        setReloadTick((tick) => tick + 1);
        return;
      }

      setErrorMsg("اتصال استریم ناپایدار است. موقعیت پخش حفظ شده؛ اتصال شبکه را بررسی و دوباره تلاش کن.");
    }, 5500);
  };

  const handleNativeTimeUpdate = (el: HTMLMediaElement) => {
    clearNativeStallRecovery();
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
      if (item.videoId && (intSec === 5 || (intSec > 2 && intSec % 10 === 0))) {
        recordVideoWatchProgress(item.videoId, cur, dur);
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

  const toggleManualAdMode = () => {
    if (manualAdTimerRef.current) {
      window.clearTimeout(manualAdTimerRef.current);
      manualAdTimerRef.current = null;
    }
    setManualAdMode((prev) => {
      const next = !prev;
      if (next) {
        setSettingsOpen(false);
        setQuickNoteOpen(false);
      }
      return next;
    });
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

  const speedList = useOfficialEmbed ? YT_SPEEDS : PRO_SPEEDS;

  const activeNativeQualityLabel = useMemo(() => {
    if (useOfficialEmbed) {
      if (ytCurrentQuality && ytCurrentQuality !== "unknown" && ytCurrentQuality !== "default") {
        return `در حال پخش: ${formatYtQualityLabel(ytCurrentQuality)}`;
      }
      return ytPreferredQuality && ytPreferredQuality !== "auto"
        ? `درخواست ${formatYtQualityLabel(ytPreferredQuality)} · تأییدنشده`
        : "در حال تشخیص کیفیت واقعی";
    }
    if (useHlsPlayback || useNativeYtVideo) {
      return actualPlaybackQuality
        ? `در حال پخش: ${actualPlaybackQuality}`
        : "در حال تشخیص کیفیت واقعی";
    }
    return "در حال تشخیص کیفیت واقعی";
  }, [useOfficialEmbed, ytPreferredQuality, ytCurrentQuality, useHlsPlayback, useNativeYtVideo, actualPlaybackQuality]);

  // Unclip & hand full click access to YouTube whenever an Ad is playing, manual Skip-Ad mode is on,
  // or before the real main video has confirmed playback (protects pre-roll Skip Ad 100%!)

  // Gesture layer activates ONLY once real main video is playing (NEVER blocks Skip Ad!)
  const enableEmbedGestureLayer = Boolean(
    useOfficialEmbed && !adPassThrough && !embedErrorCode && !pipActive
  );

  // Sleek Cinema Pause Shield masks YouTube's messy "More videos" pause shelf cleanly!
  const showEmbedPauseShield = Boolean(
    useOfficialEmbed && hasRealVideoStarted && !mpPlaying && !adPassThrough && !pipActive && !embedErrorCode && autoNextCountdown === null
  );

  const showCinemaHud = Boolean(hasControllablePlayer && !adPassThrough && !pipActive && !embedErrorCode && !errorMsg);
  const ccAnyActive = subtitlesEnabled || ytNativeCcActive;

  return (
    <div
      ref={playerContainerRef}
      onMouseMove={bumpHud}
      onMouseLeave={() => {
        if (mpPlaying && !settingsOpen && !quickNoteOpen && !isScrubbing) setHudVisible(false);
      }}
      onTouchStart={bumpHud}
      className={clsx(
        "sb-player-shell relative rounded-2xl overflow-hidden border border-line bg-black shadow-xl select-none",
        isPseudoFullscreen && "sb-player-pseudo-fullscreen",
        isPlayerFullscreen
          ? "w-screen h-screen rounded-none border-0"
          : compact
          ? "min-h-[180px]"
          : theaterMode
          ? "aspect-video max-h-[78vh] w-full"
          : "aspect-video w-full"
      )}
    >
      {/* =========================================================
          EDGE-TO-EDGE VIDEO STAGE (100% Fullscreen — ZERO Squeeze, ZERO Black Side Bars!)
         ========================================================= */}
      <div className="relative w-full h-full flex items-center justify-center bg-black overflow-hidden">
        {isPlayerFullscreen && posterThumb && (
          <img
            src={posterThumb}
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-0 h-full w-full scale-110 object-cover opacity-55 blur-2xl"
          />
        )}
        {((useOfficialEmbed && !hasRealVideoStarted && !isAdPlaying && !pipActive) || loading) && posterThumb && (
          <img
            src={posterThumb}
            alt=""
            className="pointer-events-none absolute inset-0 z-0 w-full h-full object-cover opacity-50"
          />
        )}

        {loading && (
          <div className="absolute inset-0 z-20 flex items-center justify-center pointer-events-none">
            <div className="px-4 py-2 rounded-full bg-black/75 border border-white/10 flex items-center gap-2 text-xs text-white font-bold shadow-xl">
              <Loader2 className="w-4 h-4 animate-spin text-accent" />
              <span>{relayBypassing ? "در حال دور زدن محدودیت Embed از طریق سرور رله..." : "در حال اتصال به پخش..."}</span>
            </div>
          </div>
        )}
        {isPlayerFullscreen && needsLandscapeHint && (
          <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-40 max-w-[90%] rounded-xl border border-white/15 bg-black/80 px-3 py-2 text-center text-xs font-bold text-white shadow-xl">
            مرورگر اجازهٔ چرخش خودکار نداد؛ برای نمایش افقی، گوشی را بچرخانید.
          </div>
        )}



        {/* Top Floating 2x Hold-to-Speed Pill (Exact YouTube Experience!) */}
        {boost2xActive && (
          <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-40 px-3.5 py-1.5 rounded-full bg-black/80 border border-white/20 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xl animate-pop">
            <FastForward className="w-3.5 h-3.5 text-[#ff0033]" />
            <span className="font-en">2x</span>
            <span>سرعت موقت</span>
          </div>
        )}

        {/* Top Floating OSD Feedback Badge (Volume %, Speed, Jump %) */}
        {osdBadge && !boost2xActive && (
          <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-40 px-3.5 py-1.5 rounded-full bg-black/78 border border-white/15 text-white text-xs font-bold font-tnum shadow-xl animate-pop">
            {osdBadge}
          </div>
        )}

        {/* Center Gesture Ripple Indicator */}
        {gestureFlash && !isAdPlaying && (
          <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center">
            <div className="w-16 h-16 rounded-full bg-black/65 border border-white/15 text-white flex items-center justify-center shadow-2xl animate-pop">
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

        {/* Full Official YouTube Keyboard Shortcuts Cheat Sheet Overlay (Press `?`) */}
        {shortcutsOpen && (
          <div
            onClick={() => setShortcutsOpen(false)}
            dir="rtl"
            className="absolute inset-0 z-50 bg-black/86 p-4 sm:p-6 flex items-center justify-center animate-fade"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg max-h-full overflow-y-auto rounded-2xl bg-[#12141a]/95 border border-white/15 text-white p-4 sm:p-5 shadow-2xl flex flex-col gap-3"
            >
              <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
                <div className="text-xs sm:text-sm font-bold flex items-center gap-2">
                  <Keyboard className="w-4 h-4 text-accent" />
                  <span>میانبرهای کامل کیبورد پلیر (سازگار با کیبورد فارسی و انگلیسی)</span>
                </div>
                <button
                  type="button"
                  onClick={() => setShortcutsOpen(false)}
                  className="w-7 h-7 rounded-lg hover:bg-white/10 inline-flex items-center justify-center"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-2 text-[11.5px]">
                {[
                  ["Space / K", "پخش یا توقف"],
                  ["نگه داشتن Space / کلیک", "سرعت موقت 2x (مثل یوتیوب)"],
                  ["J / L", "۱۰ ثانیه عقب / جلو"],
                  ["← / →", "۵ ثانیه عقب / جلو"],
                  ["↑ / ↓", "کم و زیاد کردن صدا (۵٪)"],
                  ["Shift + > / <", "تغییر سرعت پخش"],
                  [", / .", "۱ ثانیه عقب / جلو"],
                  ["0 تا 9", "پرش به ۰٪ تا ۹۰٪ ویدیو"],
                  ["Home / End", "ابتدا / انتهای ویدیو"],
                  ["M / C", "بی‌صدا / زیرنویس فارسی"],
                  ["F / T / I", "تمام‌صفحه / تئاتر / پنجره PiP"],
                  ["Shift + N / P", "ویدیوی بعدی / قبلی"],
                  ["S", "باز کردن حالت کلیک مستقیم تبلیغ"],
                  ["?", "باز و بسته کردن همین راهنما"],
                ].map(([k, desc]) => (
                  <div key={k} className="flex items-center justify-between gap-2 py-1 border-b border-white/5">
                    <span className="text-white/80">{desc}</span>
                    <kbd dir="ltr" className="px-2 py-0.5 rounded-md bg-white/10 border border-white/15 font-en text-[10.5px] font-bold text-white shrink-0">
                      {k}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Auto-Next Countdown Overlay */}
        {autoNextCountdown !== null && (
          <div className="absolute inset-0 z-40 bg-black/82 flex flex-col items-center justify-center p-5 text-center gap-3 animate-fade">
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

        {/* Embed Error Recovery (100% Opaque — ZERO YouTube broken text bleed-through!) */}
        {embedErrorCode !== null && useOfficialEmbed && (
          <div className="absolute inset-0 z-40 bg-surface p-6 text-center flex flex-col items-center justify-center gap-3.5">
            {posterThumb && (
              <img src={posterThumb} alt="" className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-12" />
            )}
            <div className="relative z-10 w-12 h-12 rounded-2xl bg-warn-soft border border-warn-border text-warn flex items-center justify-center">
              <WifiOff className="w-6 h-6" />
            </div>
            <div className="relative z-10 flex flex-col gap-1 max-w-md">
              <div className="text-sm font-bold text-ink-1">
                {embedErrorCode === 101 || embedErrorCode === 150 || embedErrorCode === 153
                  ? "صاحب این ویدیو پخش داخل سایت‌های دیگر (Embed) را بسته است"
                  : "در بارگذاری پخش این ویدیو خطا رخ داد"}
              </div>
              <p className="text-xs text-ink-2 leading-6">
                {relayErrorMsg
                  ? `جزئیات خطای مسیر جایگزین: ${relayErrorMsg}`
                  : "این ویدئو در پلیر رسمی داخل برنامه اجرا نشد. مسیر جایگزین را امتحان کنید یا آن را مستقیماً در یوتیوب باز کنید."}
              </p>
            </div>
            <div className="relative z-10 flex items-center flex-wrap justify-center gap-2 pt-1">
              {item.videoId && (
                <button
                  type="button"
                  onClick={() => triggerRelayBypass("در حال دریافت استریم مستقیم از سرور رله...")}
                  className="h-9 px-4 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold inline-flex items-center gap-1.5 transition"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>تلاش پخش از سرور رله</span>
                </button>
              )}
              {item.videoId && (
                <button
                  type="button"
                  onClick={() => {
                    const w = 920;
                    const h = 560;
                    const left = Math.max(0, Math.round((window.screen.width - w) / 2));
                    const top = Math.max(0, Math.round((window.screen.height - h) / 2));
                    window.open(
                      `https://www.youtube.com/watch?v=${item.videoId}`,
                      "madar_yt_popup",
                      `width=${w},height=${h},left=${left},top=${top},noopener,noreferrer`
                    );
                  }}
                  className="h-9 px-4 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-ink-1 text-xs font-bold inline-flex items-center gap-1.5 transition"
                >
                  <Youtube className="w-3.5 h-3.5 text-red-500" />
                  <span>پخش در پنجره پاپ‌آپ</span>
                </button>
              )}
              {(onNextOverride || onEndedOverride) && (
                <button
                  type="button"
                  onClick={() => {
                    setEmbedErrorCode(null);
                    if (onNextOverride) onNextOverride();
                    else onEndedOverride?.();
                  }}
                  className="h-9 px-4 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-ink-2 hover:text-ink-1 text-xs font-bold transition"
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
                  <img src={posterThumb} alt="" className="absolute inset-0 w-full h-full object-cover opacity-20 blur-xl scale-110 pointer-events-none" />
                )}
                <div className="relative z-10 flex flex-col items-center gap-3">
                  {posterThumb ? (
                    <img src={posterThumb} alt={item.title} className={clsx("rounded-2xl object-cover border border-white/15 shadow-2xl", compact ? "w-20 h-14" : "w-56 aspect-video")} />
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
              preload="auto"
              playsInline
              controls={false}
              onClick={handleStageClick}
              onLoadedMetadata={(e) => {
                const media = e.currentTarget;
                if (media.videoWidth > 0 && media.videoHeight > 0) {
                  setActualPlaybackQuality(`${media.videoHeight}p`);
                }
                if (resumeStartRef.current > 2 && media.currentTime < 2) {
                  try { media.currentTime = resumeStartRef.current; } catch {}
                }
              }}
              onResize={(e) => {
                const media = e.currentTarget;
                if (media.videoWidth > 0 && media.videoHeight > 0) {
                  setActualPlaybackQuality(`${media.videoHeight}p`);
                }
              }}
              onPlay={() => {
                if (nativeStallTimerRef.current) window.clearTimeout(nativeStallTimerRef.current);
                nativeStallTimerRef.current = null;
                nativeStallRecoveryAttemptsRef.current = 0;
                setMediaPlaying(true);
              }}
              onWaiting={scheduleNativeStallRecovery}
              onStalled={scheduleNativeStallRecovery}
              onPlaying={() => {
                if (nativeStallTimerRef.current) window.clearTimeout(nativeStallTimerRef.current);
                nativeStallTimerRef.current = null;
                nativeStallRecoveryAttemptsRef.current = 0;
                setMediaPlaying(true);
              }}
              onPause={(e) => {
                setMediaPlaying(false);
                if (item.videoId && e.currentTarget.currentTime > 1.5) {
                  const dur = e.currentTarget.duration || item.durationSec || 0;
                  recordVideoWatchProgress(item.videoId, e.currentTarget.currentTime, dur);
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
                if (isYouTube) {
                  setYtStream((prev) =>
                    prev ? { ...prev, source: "direct-embed", videoUrl: undefined, audioUrl: undefined, hlsUrl: undefined } : prev
                  );
                } else {
                  setErrorMsg("پخش ویدیو با خطا مواجه شد.");
                }
              }}
              className={clsx(
                clsx(
                  "relative z-10 w-full h-full bg-transparent cursor-pointer",
                  isPlayerFullscreen ? "object-cover" : "object-contain"
                ),
                useHlsPlayback && mpAudioOnly && "opacity-0 pointer-events-none"
              )}
            >
              {subtitlesEnabled && effectiveSubtitleUrl && activeSubtitleTrack && (
                <track
                  key={effectiveSubtitleUrl}
                  kind="subtitles"
                  src={effectiveSubtitleUrl}
                  srcLang={isSubtitleTranslated ? translateLang : activeSubtitleTrack.code}
                  label={isSubtitleTranslated ? activeTranslateMeta.nativeName : activeSubtitleTrack.label}
                  default={pipActive}
                />
              )}
            </video>
          </div>
        ) : useNativeYtAudio || isLocalOrDirectAudio || (isLocalOrDirectVideo && mpAudioOnly) ? (
          <div className="relative w-full h-full p-5 flex flex-col items-center justify-center gap-3 overflow-hidden text-center">
            {posterThumb && (
              <img src={posterThumb} alt="" className="absolute inset-0 w-full h-full object-cover opacity-20 blur-xl scale-110 pointer-events-none" />
            )}
            <div className="relative z-10 flex flex-col items-center gap-3">
              {posterThumb ? (
                <img src={posterThumb} alt={item.title} className={clsx("rounded-2xl object-cover border border-white/15 shadow-2xl", compact ? "w-20 h-14" : "w-56 aspect-video")} />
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
        ) : useOfficialEmbed && pipActive ? (
          <div className="relative z-10 w-full h-full flex flex-col items-center justify-center gap-3 p-6 text-center bg-[#0a0b0e]">
            {posterThumb && (
              <img src={posterThumb} alt="" className="absolute inset-0 w-full h-full object-cover opacity-20 blur-md scale-105 pointer-events-none" />
            )}
            <PictureInPicture2 className="relative z-10 w-8 h-8 text-accent" />
            <div className="relative z-10 text-xs sm:text-sm font-bold text-white">در حال پخش در پنجره شناور (PiP)</div>
            <button
              type="button"
              onClick={handleInstantPiP}
              className="relative z-10 h-8 px-4 rounded-full bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold transition"
            >
              بازگردانی ویدیو به صفحه
            </button>
          </div>
        ) : useOfficialEmbed && officialEmbedSrc && embedErrorCode === null ? (
          <div
            className="relative z-10 w-full h-full overflow-hidden bg-transparent"
            style={
              isPlayerFullscreen
                ? { width: "100%", height: "100%", maxWidth: "none", aspectRatio: "auto" }
                : theaterMode
                ? { aspectRatio: "16 / 9", height: "100%", maxWidth: "100%" }
                : { width: "100%", height: "100%" }
            }
          >
            {/* Zero-Crop Vertical Overflow Clip (mounted from t=0 -> ZERO startup resize & ZERO black flash!):
                In a strictly 16:9 wrapper, extending iframe height by +440px (top: -220px) keeps the 16:9 video
                100% pixel-exact & uncropped in the center while clipping YouTube's top title, channel avatar,
                (i) AI disclosure badge, bottom Share/Watch Later icons, YouTube logo, and More Videos shelf
                completely out of view! Only snaps back to 100% during a detected ad (`adPassThrough`) so Skip Ad works. */}
            <iframe
              ref={ytIframeRef}
              key={`${item.videoId}-${reloadTick}`}
              src={officialEmbedSrc}
              aria-label={item.title}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              referrerPolicy="strict-origin-when-cross-origin"
              onLoad={() => {
                setYtIframeLoaded(true);
                const win = ytIframeRef.current?.contentWindow;
                if (win) {
                  try {
                    win.postMessage(JSON.stringify({ event: "listening", id: widgetIdRef.current, channel: "widget" }), "*");
                  } catch {}
                }
              }}
              style={
                adPassThrough
                  ? { position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "auto" }
                  : {
                      position: "absolute",
                      left: "50%",
                      top: "50%",
                      width: playerStageSize.width > 0 ? `${Math.ceil(Math.max(playerStageSize.width, playerStageSize.height * (16 / 9)))}px` : "100%",
                      height: playerStageSize.height > 0 ? `${Math.ceil(Math.max(playerStageSize.height, playerStageSize.width * (9 / 16)))}px` : "100%",
                      transform: "translate(-50%, -50%)",
                      pointerEvents: "none",
                    }
              }
              className="relative z-10 border-0 block"
            />

            {(isAdPaused || manualAdMode || stalledBlackScreen) && (
              <div className="absolute top-2.5 left-2.5 right-2.5 z-30 flex items-center gap-2 pointer-events-none">
                {isAdPaused && (
                  <button
                    type="button"
                    onClick={() => recoverFromPausedAd(true)}
                    className="pointer-events-auto h-8 px-3.5 rounded-full bg-black/80 hover:bg-[#ff0033] border border-white/20 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-lg transition"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>ادامه تبلیغ</span>
                  </button>
                )}
                {stalledBlackScreen && !isAdPaused && (
                  <div className="rounded-full bg-black/75 border border-white/15 px-3 py-1.5 text-[11px] text-white/80">
                    اتصال ناپایدار است؛ موقعیت پخش حفظ شده است.
                  </div>
                )}
                {manualAdMode && (
                  <button
                    type="button"
                    onClick={() => {
                      adActiveRef.current = false;
                      setIsAdPlaying(false);
                      setIsAdPaused(false);
                      setManualAdMode(false);
                    }}
                    className="pointer-events-auto h-7 px-2.5 rounded-full bg-black/78 hover:bg-accent hover:text-accent-fg border border-white/20 text-white text-[10.5px] font-bold shadow-lg transition"
                  >
                    بازگشت به پلیر
                  </button>
                )}
              </div>
            )}

            {/* Full-Stage Gesture Layer while real video plays (prevents stray hover from waking YouTube's internal overlays!) */}
            {enableEmbedGestureLayer && !showEmbedPauseShield && (
              <div
                onClick={(e) => handleStageClick(e)}
                onPointerDown={handleStagePointerDown}
                onPointerUp={handleStagePointerUp}
                onPointerLeave={handleStagePointerUp}
                onPointerCancel={handleStagePointerUp}
                onMouseMove={bumpHud}
                className={clsx(
                  "absolute inset-0 z-20",
                  isPlayerFullscreen && !hudVisible ? "cursor-none" : "cursor-pointer"
                )}
              />
            )}

            {/* Clean Minimal Pause Overlay */}
            {showEmbedPauseShield && (
              <div
                onClick={handleStageClick}
                onMouseMove={bumpHud}
                className="absolute inset-0 z-20 cursor-pointer flex items-center justify-center bg-black/48 animate-fade"
              >
                <button
                  type="button"
                  aria-label="ادامه پخش"
                  onClick={(e) => {
                    e.stopPropagation();
                    togglePlay();
                  }}
                  className="relative z-10 w-16 h-16 rounded-full bg-black/72 hover:bg-[#ff0033] border border-white/25 text-white flex items-center justify-center shadow-[0_8px_32px_rgba(0,0,0,0.65)] transition-all duration-150 hover:scale-105"
                >
                  <Play className="w-7 h-7 fill-current ml-1" />
                </button>
              </div>
            )}
          </div>
        ) : null}
      </div>

      {/* =========================================================
          CUSTOM BILINGUAL SUBTITLES OVERLAY (Vazirmatn + Roboto Flex)
         ========================================================= */}
      <BilingualSubtitleOverlay
        cues={subtitleCues}
        enabled={subtitlesEnabled && !pipActive && !adPassThrough}
        size={subtitleSize}
        bgStyle={subtitleBg}
        isFullscreen={isPlayerFullscreen}
        controlsVisible={hudVisible}
        curTimeRef={curTimeRef}
        curTimeUpdatedAtRef={curTimeUpdatedAtRef}
        playing={mpPlaying}
        playbackRate={useOfficialEmbed ? Math.min(2, mpPlaybackRate) : mpPlaybackRate}
        getNativeMediaEl={activeMediaEl}
        forceRtl={isSubtitleTranslated ? /^(fa|ar|he|ku|ur)/.test(translateLang) : undefined}
      />





      {/* Inline Quick Timestamp Note Popover */}
      {quickNoteOpen && onQuickSaveNote && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!quickNoteText.trim()) return;
            onQuickSaveNote(quickNoteSec, quickNoteText);
            setQuickNoteText("");
            setQuickNoteOpen(false);
          }}
          className="absolute bottom-[88px] left-1/2 -translate-x-1/2 z-50 w-[min(92%,480px)] p-2.5 rounded-2xl bg-[#111318]/94 border border-white/15 shadow-2xl flex items-center gap-2 animate-pop"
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
          SETTINGS GEAR POPOVER (100% Working Controls Only!)
         ========================================================= */}
      {settingsOpen && showCinemaHud && (
        <div
          dir="rtl"
          className="absolute bottom-[76px] right-3 sm:right-4 z-50 w-64 max-h-[68%] overflow-y-auto rounded-2xl bg-[#12141a]/95 border border-white/15 text-white shadow-2xl py-2 animate-pop"
        >
          {settingsPanel === "root" && (
            <div className="flex flex-col text-xs">
              {(useOfficialEmbed || useHlsPlayback || (useNativeYtVideo && ytStream && ytStream.qualities.length > 1)) && (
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
                    <span>{activeNativeQualityLabel}</span>
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </span>
                </button>
              )}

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
                  <span>{useOfficialEmbed ? Math.min(2, mpPlaybackRate) : mpPlaybackRate}x</span>
                  <ChevronLeft className="w-3.5 h-3.5" />
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setSettingsPanel("subtitles");
                  ensureCaptionsLoaded();
                }}
                className="w-full px-3.5 py-2.5 hover:bg-white/10 flex items-center justify-between gap-2 transition"
              >
                <span className="inline-flex items-center gap-2 font-bold">
                  <Subtitles className="w-4 h-4 text-white/75" />
                  <span>زیرنویس (CC)</span>
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] text-white/70 truncate max-w-[100px]">
                  <span className="truncate">
                    {subtitlesEnabled && activeSubtitleTrack
                      ? isSubtitleTranslated
                        ? `${activeTranslateMeta.nativeName} (ترجمه)`
                        : activeSubtitleTrack.label
                      : ytNativeCcActive
                      ? "زیرنویس یوتیوب"
                      : `خاموش · ${activeTranslateMeta.nativeName}`}
                  </span>
                  <ChevronLeft className="w-3.5 h-3.5 shrink-0" />
                </span>
              </button>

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

              {(isLocalOrDirectVideo || (isYouTube && !useOfficialEmbed)) && (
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

              {isYouTube && item.videoId && (
                <button
                  type="button"
                  onClick={() => {
                    setSettingsOpen(false);
                    if (useOfficialEmbed) {
                      triggerRelayBypass("در حال اتصال به پخش مستقیم بدون تبلیغ (سرور رله)...");
                    } else {
                      const safeSec = Math.max(0, Math.floor(curTimeRef.current || 0));
                      resumeStartRef.current = safeSec;
                      setForceRelayForVid(null);
                      setYtStream({
                        source: "direct-embed",
                        videoId: item.videoId,
                        title: item.title,
                        channel: item.channel || "",
                        durationSec: item.durationSec || 0,
                        thumbnail: posterThumb,
                        qualities: [],
                        related: [],
                        embedUrl: buildDirectEmbedUrl(item.videoId, item.playlistId, true, safeSec),
                      });
                    }
                  }}
                  className="w-full px-3.5 py-2.5 hover:bg-white/10 flex items-center justify-between gap-2 border-t border-white/10 mt-1 pt-2.5 transition"
                >
                  <span className="inline-flex items-center gap-2 font-bold">
                    <ShieldCheck className={clsx("w-4 h-4", !useOfficialEmbed ? "text-ok" : "text-white/75")} />
                    <span>موتور پخش</span>
                  </span>
                  <span className="text-[11px] text-white/75">
                    {useOfficialEmbed ? "Embed ← رله بدون تبلیغ" : "سرور رله (فعال)"}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setSettingsOpen(false);
                  setShortcutsOpen(true);
                }}
                className="w-full px-3.5 py-2.5 hover:bg-white/10 flex items-center justify-between gap-2 transition"
              >
                <span className="inline-flex items-center gap-2 font-bold">
                  <Keyboard className="w-4 h-4 text-white/75" />
                  <span>میانبرهای کیبورد</span>
                </span>
                <kbd dir="ltr" className="px-1.5 py-0.5 rounded bg-white/10 text-[10px] font-en text-white/75">?</kbd>
              </button>
            </div>
          )}

          {settingsPanel === "quality" && (
            <div className="flex flex-col text-xs">
              <button
                type="button"
                onClick={() => setSettingsPanel("root")}
                className="px-3.5 py-2 border-b border-white/10 flex items-center gap-1.5 font-bold"
              >
                <ChevronRight className="w-4 h-4" />
                <span>کیفیت ویدیو</span>
              </button>
              {useOfficialEmbed ? (
                <>
                  <button
                    type="button"
                    onClick={() => applyYtEmbedQuality("auto")}
                    className="px-3.5 py-2 hover:bg-white/10 flex items-center justify-between gap-2"
                  >
                    <span>
                      خودکار (Auto)
                      {ytPreferredQuality === "auto" && ytCurrentQuality && ytCurrentQuality !== "unknown" && ytCurrentQuality !== "default"
                        ? ` · ${formatYtQualityLabel(ytCurrentQuality)}`
                        : ""}
                    </span>
                    {ytPreferredQuality === "auto" && <Check className="w-4 h-4 text-accent shrink-0" />}
                  </button>
                  {(ytAvailableQualities.length > 0 ? ytAvailableQualities : DEFAULT_YT_EMBED_QUALITIES).map((qCode) => (
                    <button
                      key={qCode}
                      type="button"
                      onClick={() => applyYtEmbedQuality(qCode)}
                      className="px-3.5 py-2 hover:bg-white/10 flex items-center justify-between gap-2 font-en"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <span>{formatYtQualityLabel(qCode)}</span>
                        {ytCurrentQuality === qCode && ytPreferredQuality === "auto" && (
                          <span className="text-[9.5px] font-fa text-white/55">(فعال)</span>
                        )}
                      </span>
                      {ytPreferredQuality === qCode && <Check className="w-4 h-4 text-accent shrink-0" />}
                    </button>
                  ))}
                  <div className="mt-1 pt-1 border-t border-white/10 px-2 pb-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setSettingsOpen(false);
                        recoverFromPausedAd(true);
                      }}
                      className="w-full px-2.5 py-2 rounded-xl bg-white/8 hover:bg-white/15 text-[11px] font-bold text-white/85 text-center transition"
                    >
                      اعمال فوری کیفیت با رفرش در همین ثانیه
                    </button>
                  </div>
                </>
              ) : useHlsPlayback ? (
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
              ) : (
                (ytStream?.qualities || []).map((q) => (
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
              )}
            </div>
          )}

          {settingsPanel === "speed" && (
            <div className="flex flex-col text-xs">
              <button
                type="button"
                onClick={() => setSettingsPanel("root")}
                className="px-3.5 py-2 border-b border-white/10 flex items-center gap-1.5 font-bold"
              >
                <ChevronRight className="w-4 h-4" />
                <span>سرعت پخش</span>
              </button>
              {speedList.map((sp) => {
                const active = (useOfficialEmbed ? Math.min(2, mpPlaybackRate) : mpPlaybackRate) === sp;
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
                className="px-3.5 py-2 border-b border-white/10 flex items-center gap-1.5 font-bold"
              >
                <ChevronRight className="w-4 h-4" />
                <span>زیرنویس (CC)</span>
              </button>

              {/* Auto-Translate Row — ALWAYS defaults to Persian ("fa") unless user changes it! */}
              <button
                type="button"
                onClick={() => setSettingsPanel("subtitle-translate")}
                className="px-3.5 py-2.5 border-b border-white/10 bg-accent/10 hover:bg-accent/20 flex items-center justify-between gap-2 transition"
              >
                <span className="inline-flex items-center gap-2 font-bold text-white">
                  <Languages className="w-4 h-4 text-accent shrink-0" />
                  <span>ترجمه خودکار</span>
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-accent">
                  <span>{activeTranslateMeta.nativeName}</span>
                  <ChevronLeft className="w-3.5 h-3.5" />
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  updateSubtitlesEnabled(false);
                  if (ytNativeCcActive) {
                    sendYtCommand("unloadModule", ["captions"]);
                    setYtNativeCcActive(false);
                  }
                  setSettingsPanel("root");
                }}
                className="px-3.5 py-2 hover:bg-white/10 flex items-center justify-between"
              >
                <span>خاموش</span>
                {!ccAnyActive && <Check className="w-4 h-4 text-accent" />}
              </button>

              {loadingCaptions || loadingSubCues ? (
                <div className="px-3.5 py-3 flex items-center justify-center gap-2 text-[11px] text-white/70">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" />
                  <span>{loadingSubCues ? "در حال ترجمه و بارگذاری زیرنویس..." : "در حال دریافت زیرنویس‌ها..."}</span>
                </div>
              ) : subtitleTracks.length > 0 ? (
                subtitleTracks.map((tr) => {
                  const isActiveTr = subtitlesEnabled && activeSubtitleTrack?.code === tr.code;
                  return (
                    <button
                      key={`${tr.code}_${tr.isAuto ? "a" : "m"}`}
                      type="button"
                      onClick={() => {
                        if (ytNativeCcActive) {
                          sendYtCommand("unloadModule", ["captions"]);
                          setYtNativeCcActive(false);
                        }
                        setSelectedSubCode(tr.code);
                        updateSubtitlesEnabled(true);
                        setSettingsPanel("root");
                      }}
                      className="px-3.5 py-2 hover:bg-white/10 flex items-center justify-between gap-2"
                    >
                      <span className="truncate">
                        {tr.label}
                        {translateLang && translateLang !== "off" && !tr.code.toLowerCase().startsWith(translateLang.toLowerCase())
                          ? ` ← ${activeTranslateMeta.nativeName}`
                          : ""}
                      </span>
                      {isActiveTr && <Check className="w-4 h-4 text-accent shrink-0" />}
                    </button>
                  );
                })
              ) : useOfficialEmbed ? (
                <button
                  type="button"
                  onClick={() => {
                    sendYtCommand("loadModule", ["captions"]);
                    if (translateLang && translateLang !== "off") {
                      sendYtCommand("setOption", ["captions", "track", { languageCode: translateLang }]);
                    }
                    sendYtCommand("setOption", ["captions", "reload", true]);
                    setYtNativeCcActive(true);
                    setSettingsPanel("root");
                  }}
                  className="px-3.5 py-2.5 hover:bg-white/10 flex items-center justify-between gap-2"
                >
                  <span>زیرنویس خودکار یوتیوب</span>
                  {ytNativeCcActive && <Check className="w-4 h-4 text-accent shrink-0" />}
                </button>
              ) : (
                <div className="px-3.5 py-3 text-[11px] text-white/55 text-center">
                  زیرنویسی برای این ویدیو موجود نیست.
                </div>
              )}

              {/* Font Size & YouTube Background Style Controls */}
              <div className="px-3.5 py-2 border-t border-white/10 flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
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
                        onClick={() => updateSubtitleSize(sz)}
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
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-white/70">ظاهر زیرنویس:</span>
                  <div className="flex items-center gap-1">
                    {(
                      [
                        ["youtube", "یوتیوب"],
                        ["solid", "تیره"],
                        ["outline", "ساده"],
                      ] as Array<[SubtitleBgStyle, string]>
                    ).map(([bg, lbl]) => (
                      <button
                        key={bg}
                        type="button"
                        onClick={() => updateSubtitleBg(bg)}
                        className={clsx(
                          "px-2 py-0.5 rounded-md text-[10.5px] font-bold transition",
                          subtitleBg === bg ? "bg-accent text-accent-fg" : "bg-white/10 text-white/75 hover:bg-white/20"
                        )}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {settingsPanel === "subtitle-translate" && (
            <div className="flex flex-col text-xs">
              <button
                type="button"
                onClick={() => setSettingsPanel("subtitles")}
                className="px-3.5 py-2 border-b border-white/10 flex items-center gap-1.5 font-bold"
              >
                <ChevronRight className="w-4 h-4" />
                <span>زبان ترجمه خودکار</span>
              </button>
              <div className="max-h-56 overflow-y-auto flex flex-col">
                {SUBTITLE_TRANSLATE_LANGUAGES.map((lang) => (
                  <button
                    key={lang.code}
                    type="button"
                    onClick={() => {
                      updateTranslateLang(lang.code);
                      if (subtitleTracks.length > 0) {
                        const best = pickBestSubtitleTrack(subtitleTracks, lang.code);
                        if (best) setSelectedSubCode(best.code);
                        updateSubtitlesEnabled(true);
                      }
                      setSettingsPanel("subtitles");
                    }}
                    className="px-3.5 py-2 hover:bg-white/10 flex items-center justify-between gap-2"
                  >
                    <span className="truncate">{lang.label}</span>
                    {translateLang === lang.code && <Check className="w-4 h-4 text-accent shrink-0" />}
                  </button>
                ))}
              </div>
            </div>
          )}


        </div>
      )}

      {/* =========================================================
          UNIFIED AUTO-HIDING BOTTOM CINEMA OVERLAY DOCK (Normal · Theater · 100% Fullscreen!)
         ========================================================= */}
      {showCinemaHud && (
        <div
          dir="ltr"
          onMouseEnter={bumpHud}
          className={clsx(
            "absolute bottom-0 inset-x-0 z-30 flex flex-col pt-7 pb-1.5 text-white bg-gradient-to-t from-black/95 via-black/70 to-transparent transition-all duration-200",
            hudVisible ? "opacity-100 translate-y-0" : "opacity-0 translate-y-1 pointer-events-none"
          )}
        >
          {/* Single Unified YouTube-Inspired Crimson Scrubber Bar */}
          <CinemaProgressBar
            fallbackDuration={item.durationSec || 0}
            bufferedSec={bufferedSec}
            chapters={chapters}
            loopA={loopA}
            loopB={loopB}
            onSeek={handleSeek}
            onScrubChange={setIsScrubbing}
          />

          {/* Left-Aligned Single-Row Cinema Control Bar */}
          <div className="px-3 sm:px-4 pb-1 flex items-center justify-between gap-2">
            {/* LEFT: Play/Pause · Prev · Next · Volume · Time & Chapter */}
            <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
              <button
                type="button"
                title={mpPlaying ? "توقف (Space)" : "پخش (Space)"}
                onClick={togglePlay}
                className="w-8 h-8 rounded-full hover:bg-white/15 text-white inline-flex items-center justify-center transition shrink-0"
              >
                {mpPlaying ? <Pause className="w-[18px] h-[18px]" /> : <Play className="w-[18px] h-[18px] fill-current ml-0.5" />}
              </button>

              <button
                type="button"
                title={prevItemTitle ? `قبلی: ${prevItemTitle} (Shift+P)` : "ویدیوی قبلی (Shift+P)"}
                onClick={() => (onPrevOverride ? onPrevOverride() : playPrevMedia())}
                className="w-7 h-7 rounded-full hover:bg-white/15 text-white/85 hover:text-white inline-flex items-center justify-center transition shrink-0"
              >
                <SkipBack className="w-4 h-4" />
              </button>

              <button
                type="button"
                title={nextItemTitle ? `بعدی: ${nextItemTitle} (Shift+N)` : "ویدیوی بعدی (Shift+N)"}
                onClick={() => (onNextOverride ? onNextOverride() : playNextMedia())}
                className="w-7 h-7 rounded-full hover:bg-white/15 text-white/85 hover:text-white inline-flex items-center justify-center transition shrink-0"
              >
                <SkipForward className="w-4 h-4" />
              </button>

              <div className="hidden sm:flex items-center gap-1.5 px-1">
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

              <PlayerTimeAndChapter fallbackDuration={item.durationSec || 0} chapters={chapters} />
            </div>

            {/* RIGHT: Skip-Ad Safety Valve · A↔B · Quick Note · CC · Settings ⚙️ · Instant PiP · Focus · Theater · Fullscreen */}
            <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
              {useOfficialEmbed && !compact && (
                <button
                  type="button"
                  onClick={toggleManualAdMode}
                  title="نمایش دکمه Skip تبلیغ یوتیوب (کلید S)"
                  className="w-7 h-7 rounded-full hover:bg-white/15 text-white/75 hover:text-white inline-flex items-center justify-center transition"
                >
                  <FastForward className="w-3.5 h-3.5" />
                </button>
              )}
              {!compact && (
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

              {(onCaptureTimestamp || onQuickSaveNote) && !compact && (
                <button
                  type="button"
                  onClick={handleQuickNoteClick}
                  title="ثبت یادداشت در همین لحظه"
                  className={clsx(
                    "h-7 px-2 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition",
                    quickNoteOpen ? "bg-accent text-accent-fg" : "text-white/85 hover:bg-white/15 hover:text-white"
                  )}
                >
                  <BookmarkPlus className="w-4 h-4" />
                  <span className="hidden md:inline font-fa">یادداشت</span>
                </button>
              )}

              {!compact && (
                <button
                  type="button"
                  onClick={handleToggleCC}
                  title="زیرنویس (کلید C)"
                  className="relative w-8 h-8 rounded-full hover:bg-white/15 text-white/90 hover:text-white inline-flex items-center justify-center transition"
                >
                  {loadingCaptions || loadingSubCues ? <Loader2 className="w-4 h-4 animate-spin" /> : <Subtitles className="w-4 h-4" />}
                  {ccAnyActive && <span className="absolute bottom-1 inset-x-2 h-[2.5px] rounded-full bg-[#ff0033]" />}
                </button>
              )}

              {!compact && (
                <button
                  type="button"
                  onClick={() => {
                    setSettingsOpen((o) => !o);
                    setSettingsPanel("root");
                    setQuickNoteOpen(false);
                  }}
                  title="تنظیمات (سرعت، زیرنویس، تکرار)"
                  className={clsx(
                    "w-8 h-8 rounded-full hover:bg-white/15 text-white/90 hover:text-white inline-flex items-center justify-center transition",
                    settingsOpen && "bg-white/20 rotate-45"
                  )}
                >
                  <Settings className="w-4 h-4 transition-transform" />
                </button>
              )}

              {!compact && (
                <button
                  type="button"
                  onClick={handleInstantPiP}
                  title="پنجره شناور فوری PiP (کلید I)"
                  className="w-8 h-8 rounded-full hover:bg-white/15 text-white/90 hover:text-white inline-flex items-center justify-center transition"
                >
                  <PictureInPicture2 className="w-4 h-4" />
                </button>
              )}

              {onToggleFocusCinema && !compact && !isPlayerFullscreen && (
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

              {onToggleTheater && !compact && !isPlayerFullscreen && (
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

              {!compact && (
                <button
                  type="button"
                  onClick={toggleContainerFullscreen}
                  title={isPlayerFullscreen ? "خروج از تمام‌صفحه (F)" : "تمام‌صفحه کامل (F)"}
                  className="w-8 h-8 rounded-full hover:bg-white/15 text-white/90 hover:text-white inline-flex items-center justify-center transition"
                >
                  {isPlayerFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
