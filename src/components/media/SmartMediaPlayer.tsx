import React, { memo, useEffect, useMemo, useRef, useState } from "react";
import type HlsType from "hls.js";
import {
  BookmarkPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  EyeOff,
  FastForward,
  Gauge,
  Headphones,
  Keyboard,
  Languages,
  Loader2,
  Upload,
  Maximize,
  Maximize2,
  Minimize,
  Minimize2,
  Minus,
  Pause,
  Plus,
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
  SlidersHorizontal,
  Subtitles,
  Video,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from "lucide-react";
import clsx from "clsx";
import type { MediaItem, YouTubeEngineMode } from "../../types/planner";
import { getLocalMediaUrl } from "../../lib/mediaVault";
import { getBidiTextClasses } from "../../lib/textDir";
import {
  buildDirectEmbedUrl,
  buildSubtitleFetchUrl,
  fetchDirectFallbackSubtitles,
  fetchSubtitleCues,
  fetchSubtitleCuesWithMeta,
  SUBTITLE_TRANSLATE_LANGUAGES,
  fetchYouTubeCaptions,
  getEffectiveProxyUrl,
  formatDuration,
  getFastThumbnailUrl,
  cuesNeedTranslation,
  fetchBrowserDirectSubtitles,
  parseWebVttCues,
  polishPersianSubtitleText,
  stripNonDialogueSubtitleTags,
  translateSubtitleCuesProgressively,
  evictCachedAdFreeStream,
  fetchSponsorSegments,
  getCachedAdFreeStream,
  prefetchAdFreeStream,
  resolveYouTubePlayable,
  type SponsorSegment,
  type ResolvedYouTubeStream,
  type SubtitleCue,
  type YouTubeChapter,
  type YouTubeSubtitleTrack,
} from "../../lib/youtube";
import { toFaDigits } from "../../lib/jalali";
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

export function preloadYouTubeIframeApi(): Promise<boolean> {
  return Promise.resolve(true);
}

function buildSameOriginPipUrl(videoId: string, playlistId?: string, startSec = 0, title = ""): string {
  const base = new URL("pip-player.html", window.location.href);
  base.searchParams.set("v", videoId);
  if (playlistId) base.searchParams.set("list", playlistId);
  if (startSec > 1) base.searchParams.set("start", String(Math.floor(startSec)));
  if (title) base.searchParams.set("title", title.slice(0, 90));
  return base.toString();
}

type SettingsPanel = "root" | "quality" | "speed" | "subtitles" | "subtitle-translate";
type QualityLockMode = "720" | "480" | "360" | "auto";
type SubtitleSize = "sm" | "md" | "lg";
type SubtitleBgStyle = "youtube" | "solid" | "outline";
type SubtitleColor = "white" | "yellow" | "cyan" | "lime" | "amber" | "pink";

const SUB_TLANG_KEY = "sb_yt_sub_tlang_v2";
const SUB_ENABLED_KEY = "sb_yt_sub_enabled_v1";
const SUB_SIZE_KEY = "sb_yt_sub_size_v1";
const SUB_BG_KEY = "sb_yt_sub_bg_v1";
const SUB_COLOR_KEY = "sb_yt_sub_color_v1";
const SUB_BILINGUAL_KEY = "sb_yt_sub_bilingual_v1";

const SUBTITLE_COLOR_PRESETS: Array<{ id: SubtitleColor; label: string; hex: string }> = [
  { id: "white", label: "سفید", hex: "#ffffff" },
  { id: "yellow", label: "زرد", hex: "#fde047" },
  { id: "cyan", label: "آبی روشن", hex: "#67e8f9" },
  { id: "lime", label: "سبز", hex: "#86efac" },
  { id: "amber", label: "نارنجی", hex: "#fdba74" },
  { id: "pink", label: "صورتی", hex: "#f9a8d4" },
];

const SUBTITLE_COLOR_HEX: Record<SubtitleColor, string> = {
  white: "#ffffff",
  yellow: "#fde047",
  cyan: "#67e8f9",
  lime: "#86efac",
  amber: "#fdba74",
  pink: "#f9a8d4",
};

function loadSavedSubColor(): SubtitleColor {
  try {
    const v = localStorage.getItem(SUB_COLOR_KEY) as SubtitleColor | null;
    if (v && SUBTITLE_COLOR_HEX[v]) return v;
  } catch {}
  return "white";
}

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

function loadSavedSubBilingual(): boolean {
  try {
    return localStorage.getItem(SUB_BILINGUAL_KEY) === "1";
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

const QUALITY_LOCK_KEY = "sb_yt_quality_lock_v4";

function loadSavedQualityLock(): QualityLockMode {
  try {
    const v = localStorage.getItem(QUALITY_LOCK_KEY);
    if (v === "720" || v === "480" || v === "360" || v === "auto") return v;
  } catch {}
  return "720";
}

const QUALITY_LOCK_OPTIONS: Array<{ mode: QualityLockMode; label: string; shortLabel: string; embedCode: string; height: number }> = [
  { mode: "720", label: "قفل 720p (HD · سریع و باکیفیت)", shortLabel: "قفل 720p", embedCode: "hd720", height: 720 },
  { mode: "480", label: "قفل 480p (اقتصادی)", shortLabel: "قفل 480p", embedCode: "large", height: 480 },
  { mode: "360", label: "قفل 360p (اینترنت ضعیف)", shortLabel: "قفل 360p", embedCode: "medium", height: 360 },
  { mode: "auto", label: "خودکار (هوشمند تا 720p)", shortLabel: "خودکار", embedCode: "default", height: 720 },
];

const EMBED_QUALITY_LABELS: Record<string, string> = {
  highres: "4K",
  hd2160: "2160p",
  hd1440: "1440p",
  hd1080: "1080p",
  hd720: "720p",
  large: "480p",
  medium: "360p",
  small: "240p",
  tiny: "144p",
};

// Strict Step-Down Quality Lock (1080p removed for blazing speed!): 720p -> 480p -> 360p -> 240p -> 144p
const QUALITY_CASCADE_CODES = ["hd720", "large", "medium", "small", "tiny"] as const;
const QUALITY_LADDER_TIERS = [720, 480, 360, 240, 144] as const;

function qualityLockToMaxHeight(mode: QualityLockMode): number {
  if (mode === "480") return 480;
  if (mode === "360") return 360;
  return 720;
}

function qualityLockToEmbedCode(mode: QualityLockMode): string {
  if (mode === "480") return "large";
  if (mode === "360") return "medium";
  if (mode === "auto") return "default";
  return "hd720";
}

function classifyResolutionTier(width?: number, height?: number): number {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  const shortSide = w > 0 && h > 0 ? Math.min(w, h) : h;
  const longSide = w > 0 && h > 0 ? Math.max(w, h) : w;
  if (shortSide > 1150 || longSide > 2100) return shortSide;
  if (shortSide >= 960 || longSide >= 1800) return 1080;
  if (shortSide >= 640 || longSide >= 1200) return 720;
  if (shortSide >= 420 || longSide >= 800) return 480;
  if (shortSide >= 300 || longSide >= 600) return 360;
  if (shortSide >= 200 || longSide >= 400) return 240;
  return shortSide > 0 ? 144 : 0;
}

function pickCascadeEmbedQuality(available: string[], lockMode: QualityLockMode = "720"): string {
  if (lockMode === "auto") return "";
  const startCode = qualityLockToEmbedCode(lockMode);
  const startIdx = Math.max(0, QUALITY_CASCADE_CODES.indexOf(startCode as (typeof QUALITY_CASCADE_CODES)[number]));
  const allowedCascade = QUALITY_CASCADE_CODES.slice(startIdx);
  if (!Array.isArray(available) || !available.length) return startCode;
  for (const code of allowedCascade) {
    if (available.includes(code)) return code;
  }
  return startCode;
}

function pickBestHlsLevelForTarget(
  levels: Array<{ width?: number; height?: number; bitrate?: number }>,
  targetH = 720
): number {
  if (!levels.length) return -1;
  const parsed = levels
    .map((lv, index) => ({
      index,
      tier: classifyResolutionTier(lv?.width, lv?.height),
      bw: Number(lv?.bitrate) || 0,
    }))
    .filter((x) => x.tier > 0);
  if (!parsed.length) return -1;
  const ladder = QUALITY_LADDER_TIERS.filter((t) => t <= targetH);
  for (const step of ladder) {
    const matches = parsed.filter((x) => x.tier === step).sort((a, b) => b.bw - a.bw);
    if (matches.length) return matches[0].index;
  }
  const lowerOrEq = parsed.filter((x) => x.tier <= targetH).sort((a, b) => (b.tier - a.tier) || (b.bw - a.bw));
  if (lowerOrEq.length) return lowerOrEq[0].index;
  return parsed.sort((a, b) => a.tier - b.tier)[0].index;
}

function pickBestQualityForTarget(
  qualities: Array<{ label: string; height?: number; url: string; hasAudio: boolean }>,
  targetH = 720
): { label: string; height?: number; url: string; hasAudio: boolean } | null {
  if (!qualities.length) return null;
  const parsed = qualities.map((q) => ({
    q,
    tier: classifyResolutionTier(0, q.height || parseInt(q.label, 10) || 360),
  }));
  const ladder = QUALITY_LADDER_TIERS.filter((t) => t <= targetH);
  for (const step of ladder) {
    const hit = parsed.find((x) => x.tier === step);
    if (hit) return hit.q;
  }
  const lowerOrEq = parsed.filter((x) => x.tier > 0 && x.tier <= targetH).sort((a, b) => b.tier - a.tier);
  if (lowerOrEq.length) return lowerOrEq[0].q;
  return parsed.sort((a, b) => a.tier - b.tier)[0].q;
}

function appendHlsQualityParam(rawUrl: string, lockMode: QualityLockMode): string {
  if (!rawUrl) return rawUrl;
  try {
    const u = new URL(rawUrl, window.location.origin);
    u.searchParams.delete("targetH");
    u.searchParams.delete("maxH");
    if (lockMode === "auto") {
      u.searchParams.set("maxH", "720");
    } else {
      // Strict step-down cascade lock in Worker: 1080 -> 720 -> 480 -> 360 -> 240 -> 144 (independent of bandwidth!)
      u.searchParams.set("targetH", String(qualityLockToMaxHeight(lockMode)));
    }
    return u.toString();
  } catch {
    return rawUrl;
  }
}

function formatShortSubtitleLabel(raw?: string): string {
  if (!raw) return "خودکار";
  return raw
    .replace(/\s*\(auto-generated\)/gi, " (خودکار)")
    .replace(/\bEnglish\b/gi, "انگلیسی")
    .replace(/\bPersian\b/gi, "فارسی")
    .replace(/\bArabic\b/gi, "عربی")
    .replace(/\bTurkish\b/gi, "ترکی")
    .replace(/\bGerman\b/gi, "آلمانی")
    .replace(/\bFrench\b/gi, "فرانسوی")
    .trim();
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
  const currentTime = usePlannerStore((s) => Math.floor(s.mediaPlayer.currentTime || 0));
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
  const currentTime = usePlannerStore((s) => Math.floor(s.mediaPlayer.currentTime || 0));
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

function findActiveCueText(list: SubtitleCue[], t: number): string {
  if (!list.length) return "";
  let lo = 0;
  let hi = list.length - 1;
  let idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].start <= t) {
      idx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return idx >= 0 && t <= list[idx].end + 0.12 ? list[idx].text : "";
}

const EMPTY_SUBTITLE_CUES: SubtitleCue[] = [];

const BilingualSubtitleOverlay: React.FC<{
  cues: SubtitleCue[];
  secondaryCues?: SubtitleCue[];
  enabled: boolean;
  size: SubtitleSize;
  bgStyle: SubtitleBgStyle;
  textColor: SubtitleColor;
  isFullscreen: boolean;
  controlsVisible: boolean;
  curTimeRef: React.RefObject<number>;
  curTimeUpdatedAtRef: React.RefObject<number>;
  playing: boolean;
  playbackRate: number;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  offsetSec?: number;
  forceRtl?: boolean;
  loading?: boolean;
}> = memo(({
  cues,
  secondaryCues = [],
  enabled,
  size,
  bgStyle,
  textColor,
  isFullscreen,
  controlsVisible,
  curTimeRef,
  curTimeUpdatedAtRef,
  playing,
  playbackRate,
  videoRef,
  audioRef,
  offsetSec = 0,
  forceRtl,
  loading = false,
}) => {
  const [activeText, setActiveText] = useState<string>("");
  const [secondaryText, setSecondaryText] = useState<string>("");

  // Zero-re-render subtitle clock: stable refs (NEVER restarts interval on parent re-renders!)
  useEffect(() => {
    if (!enabled || !cues.length) {
      setActiveText("");
      setSecondaryText("");
      return;
    }
    const sample = () => {
      const el: HTMLMediaElement | null = videoRef.current || audioRef.current;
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
      const adj = Math.max(0, t + (offsetSec || 0));
      const nextText = findActiveCueText(cues, adj);
      const nextSec = secondaryCues.length ? findActiveCueText(secondaryCues, adj) : "";
      setActiveText((prev) => (prev === nextText ? prev : nextText));
      setSecondaryText((prev) => (prev === nextSec ? prev : nextSec));
    };
    sample();
    const tid = window.setInterval(sample, playing ? 150 : 350);
    return () => window.clearInterval(tid);
  }, [enabled, cues, secondaryCues, playing, playbackRate, offsetSec, curTimeRef, curTimeUpdatedAtRef, videoRef, audioRef]);

  if (!enabled) return null;
  if (!activeText) {
    if (!loading) return null;
    return (
      <div
        dir="rtl"
        className={clsx(
          "pointer-events-none absolute inset-x-0 z-[35] flex justify-center px-3 transition-all duration-200",
          controlsVisible ? "bottom-[54px] sm:bottom-[72px]" : "bottom-3 sm:bottom-5"
        )}
      >
        <span className="px-3 py-1 rounded-full bg-black/78 border border-white/15 text-[11px] font-bold text-white/90">
          در حال بارگذاری زیرنویس...
        </span>
      </div>
    );
  }

  const bidi = getBidiTextClasses(activeText);
  const dir = forceRtl ? "rtl" : bidi.dir;
  const fontCls = dir === "rtl" ? "font-fa" : "font-en";
  const lines = activeText
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 3);
  if (!lines.length) return null;

  // Responsive caption typography (crisp & compact on mobile portrait, cinema-sized in Fullscreen!)
  const sizeCls = isFullscreen
    ? size === "sm"
      ? "text-[14px] sm:text-[17px] leading-[1.5]"
      : size === "lg"
      ? "text-[21px] sm:text-[26px] leading-[1.42]"
      : "text-[17px] sm:text-[21px] leading-[1.48]"
    : size === "sm"
    ? "text-[11px] sm:text-[13.5px] leading-[1.45]"
    : size === "lg"
    ? "text-[15px] sm:text-[19.5px] leading-[1.4]"
    : "text-[12.5px] sm:text-[16px] leading-[1.45]";

  const lineBgCls =
    bgStyle === "solid"
      ? "bg-black/92 px-3.5 py-1 rounded-xl font-medium shadow-[0_2px_10px_rgba(0,0,0,0.65)]"
      : bgStyle === "outline"
      ? "bg-transparent px-1.5 py-0.5 font-bold [text-shadow:0_1px_2px_rgba(0,0,0,0.98),0_2px_8px_rgba(0,0,0,0.85),0_0_2px_rgba(0,0,0,0.95)]"
      : "bg-black/76  px-3.5 py-1 rounded-xl font-medium border border-white/[0.06] shadow-[0_2px_10px_rgba(0,0,0,0.45)]";

  return (
    <div
      className={clsx(
        "pointer-events-none absolute inset-x-3 sm:inset-x-6 z-[35] flex flex-col items-center transition-all duration-200 select-none",
        controlsVisible ? "bottom-[50px] sm:bottom-[70px]" : "bottom-3 sm:bottom-5"
      )}
    >
      <div
        dir={dir}
        style={{ textWrap: "balance" }}
        className={clsx(fontCls, sizeCls, "flex flex-col items-center gap-1 max-w-[88%] sm:max-w-[82%] text-center")}
      >
        {lines.map((line, i) => (
          <span
            key={i}
            style={{
              color: SUBTITLE_COLOR_HEX[textColor] || "#ffffff",
              unicodeBidi: "plaintext",
              textShadow: bgStyle === "outline" ? undefined : "0 1px 2px rgba(0,0,0,0.7)",
            }}
            className={clsx(
              "inline-block tracking-normal",
              lineBgCls
            )}
          >
            {line}
          </span>
        ))}
        {secondaryText && secondaryText !== activeText && (() => {
          const secBidi = getBidiTextClasses(secondaryText);
          const secLine = secondaryText.replace(/\n+/g, " ").trim();
          return (
            <span
              dir={secBidi.dir}
              style={{ color: "#e5e7eb" }}
              className={clsx(
                "inline-block tracking-normal text-[11px] sm:text-[13px] opacity-90",
                secBidi.dir === "rtl" ? "font-fa" : "font-en",
                lineBgCls
              )}
            >
              {secLine}
            </span>
          );
        })()}
      </div>
    </div>
  );
});

/* =========================================================================
   2. MAIN UNIFIED CINEMA MEDIA PLAYER (v34 — v30 Design Perfected!)
      - Exact v30 unified Cinema look (single crimson progress bar, floating glass dock,
        bilingual subtitles, settings gear, A-B loop, quick notes, 100% edge-to-edge Fullscreen)
      - ALL v30 bugs fixed:
        1. Zero "More videos" pause clash (sleek Cinema Pause Shield masks YouTube's shelf)
        2. Skip Ad 100% clickable ALWAYS (4-signal ad detector + Skip-Ad safe cutout in gesture layer)
        3. Official www.youtube.com/embed (logged-in session -> normal ad rate + 0ms startup!)
        4. Play/Pause checks real YouTube playerState === 1 (never inverted on first click)
        5. 100% Madar Custom Subtitle Template ONLY (YouTube native captions strictly disabled)
        6. Instant 1-click PiP (Native OS PiP on HTML5 <video>, zero-chrome 360x202 Document PiP on Embed)
        7. Optional 1-click switch to Ad-Free Native HTML5 inside Settings Gear (zero startup penalty!)
   ========================================================================= */
interface Props {
  item: MediaItem;
  compact?: boolean;
  standby?: boolean;
  preCueVideoId?: string;
  preCueImmediate?: boolean;
  floatingPip?: boolean;
  onToggleFloatingPip?: () => void;
  onExpandFromPip?: () => void;
  onCloseFloatingPip?: () => void;
  nextVideoId?: string;
  upcomingVideoIds?: string[];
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
  onPlaybackStarted?: (videoId: string) => void;
  onEndedOverride?: () => void;
  onCaptureTimestamp?: (sec: number) => void;
  onQuickSaveNote?: (sec: number, text: string) => void;
}

const YT_SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const PRO_SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];

let _ytWidgetCounter = 1;
let _sessionUserUnlockedAudio = false;
let _sessionHadAds = false;
const _adFreeStreamCache = new Map<string, { stream: ResolvedYouTubeStream; exp: number }>();

export const SmartMediaPlayer: React.FC<Props> = ({
  item,
  compact = false,
  standby = false,
  preCueVideoId = "",
  preCueImmediate = false,
  floatingPip = false,
  onToggleFloatingPip,
  onExpandFromPip,
  onCloseFloatingPip,
  nextVideoId = "",
  upcomingVideoIds = [],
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
  onPlaybackStarted,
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
  const stageRef = useRef<HTMLDivElement>(null);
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
  const durRef = useRef<number>(item.durationSec || 0);
  const maxMainDurRef = useRef<number>(item.durationSec || 0);
  const lastSeekAtRef = useRef<number>(0);
  const resumeWatchdogRef = useRef<number | null>(null);
  const adActiveRef = useRef<boolean>(false);
  const manualAdDismissUntilRef = useRef<number>(0);
  const lastMainTimeRef = useRef<number>(0);
  const adRecoveryTimerRef = useRef<number | null>(null);
  const stateRef = useRef<number>(-1);
  const mpPlayingRef = useRef<boolean>(mpPlaying);
  mpPlayingRef.current = mpPlaying;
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
  const onPlaybackStartedRef = useRef(onPlaybackStarted);
  onPlaybackStartedRef.current = onPlaybackStarted;
  const autoplayNextRef = useRef(autoplayNext);
  autoplayNextRef.current = autoplayNext;
  const repeatRef = useRef(mpRepeat);
  repeatRef.current = mpRepeat;
  const nextTitleRef = useRef(nextItemTitle);
  nextTitleRef.current = nextItemTitle;
  const itemDurationRef = useRef(item.durationSec || 0);
  itemDurationRef.current = item.durationSec || 0;

  const [loading, setLoading] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [ytPlayerState, setYtPlayerState] = useState<number>(-1);
  const [autoplayMutedFallback, setAutoplayMutedFallback] = useState<boolean>(false);
  const autoplayMutedFallbackRef = useRef<boolean>(false);
  autoplayMutedFallbackRef.current = autoplayMutedFallback;
  const [forceMutedEmbed, setForceMutedEmbed] = useState<boolean>(false);
  const embedStartedMutedRef = useRef<boolean>(false);
  const iframeAudioUnlockedRef = useRef<boolean>(false);
  const standbyRef = useRef<boolean>(standby);
  standbyRef.current = standby;
  const prevStandbyRef = useRef<boolean>(standby);
  const preCuedVidRef = useRef<string>("");
  const pendingActiveLoadRef = useRef<{ videoId: string; startSeconds: number } | null>(null);
  const adPauseDebounceRef = useRef<number | null>(null);
  const adExitGraceUntilRef = useRef<number>(0);
  const lastMediaProgressAtRef = useRef<number>(0);
  const sponsorSegmentsRef = useRef<SponsorSegment[]>([]);
  const skippedSponsorKeysRef = useRef<Set<string>>(new Set());
  const mutedReloadTriedRef = useRef<boolean>(false);
  const startupPlayAttemptRef = useRef<number>(0);
  const autoplayFallbackTimerRef = useRef<number | null>(null);
  const bufferingDelayRef = useRef<number | null>(null);
  const bufferingSafetyRef = useRef<number | null>(null);

  const startBuffering = (maxMs = 15000, delayMs = 250) => {
    if (bufferingDelayRef.current) {
      window.clearTimeout(bufferingDelayRef.current);
      bufferingDelayRef.current = null;
    }
    if (bufferingSafetyRef.current) {
      window.clearTimeout(bufferingSafetyRef.current);
      bufferingSafetyRef.current = null;
    }
    const showNow = () => {
      setIsBuffering(true);
      bufferingSafetyRef.current = window.setTimeout(() => {
        bufferingSafetyRef.current = null;
        setIsBuffering(false);
      }, maxMs);
    };
    if (delayMs <= 0) {
      showNow();
    } else {
      bufferingDelayRef.current = window.setTimeout(() => {
        bufferingDelayRef.current = null;
        showNow();
      }, delayMs);
    }
  };

  const stopBuffering = () => {
    if (bufferingDelayRef.current) {
      window.clearTimeout(bufferingDelayRef.current);
      bufferingDelayRef.current = null;
    }
    if (bufferingSafetyRef.current) {
      window.clearTimeout(bufferingSafetyRef.current);
      bufferingSafetyRef.current = null;
    }
    setIsBuffering(false);
  };
  const [errorMsg, setErrorMsg] = useState("");
  const [embedErrorCode, setEmbedErrorCode] = useState<number | null>(null);
  const [localUrl, setLocalUrl] = useState<string | null>(null);
  const [ytStream, setYtStream] = useState<ResolvedYouTubeStream | null>(null);
  const [selectedQualityUrl, setSelectedQualityUrl] = useState<string>("");
  const [qualityLock, setQualityLock] = useState<QualityLockMode>(() => loadSavedQualityLock());
  const qualityLockRef = useRef<QualityLockMode>(qualityLock);
  qualityLockRef.current = qualityLock;
  const [currentQualityLabel, setCurrentQualityLabel] = useState<string>("");
  const availableEmbedQualitiesRef = useRef<string[]>([]);
  const lastQualityEnforceAtRef = useRef<number>(0);
  const qualityEnforceCountRef = useRef<number>(0);
  const prevReloadTickRef = useRef<number>(0);
  const [forceNativeCaptions, setForceNativeCaptions] = useState<boolean>(false);
  const [preferHls, setPreferHls] = useState<boolean>(false);
  const [fallbackIdx, setFallbackIdx] = useState<number>(0);
  const [muted, setMuted] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [ytBridgeReady, setYtBridgeReady] = useState(false);
  const ytBridgeReadyRef = useRef<boolean>(false);
  ytBridgeReadyRef.current = ytBridgeReady;
  const [ytIframeLoaded, setYtIframeLoaded] = useState(false);
  const [hasRealVideoStarted, setHasRealVideoStarted] = useState(false);
  const hasRealVideoStartedRef = useRef<boolean>(false);
  const realVideoStartedAtRef = useRef<number>(0);
  hasRealVideoStartedRef.current = hasRealVideoStarted;
  const [isAdPlaying, setIsAdPlaying] = useState(false);
  const [isAdPaused, setIsAdPaused] = useState(false);
  const [adElapsedSec, setAdElapsedSec] = useState(0);
  const [adDurationSec, setAdDurationSec] = useState(0);
  const adLastInfoTickRef = useRef<number>(0);
  const [iframeEpoch, setIframeEpoch] = useState(0);
  const warmIframeVidRef = useRef<string>("");
  const prevWarmVidRef = useRef<string>("");
  const warmSwitchStartedAtRef = useRef<number>(0);
  const userUnlockedAudioRef = useRef<boolean>(_sessionUserUnlockedAudio);
  const userExplicitlyPausedRef = useRef<boolean>(false);
  const warmReloadTriedRef = useRef<boolean>(false);
  const autoplayMuteDelayRef = useRef<number | null>(null);
  const warmPlayTimerRef = useRef<number | null>(null);
  const [startupNeedsTap, setStartupNeedsTap] = useState<boolean>(false);
  const startupNeedsTapRef = useRef<boolean>(false);
  startupNeedsTapRef.current = startupNeedsTap;
  const [startupBypassed, setStartupBypassed] = useState<boolean>(false);
  const startupTapTimerRef = useRef<number | null>(null);
  const bufUnstickTimerRef = useRef<number | null>(null);
  const bufUnstickCountRef = useRef<number>(0);
  const [bufferedSec, setBufferedSec] = useState(0);

  // Unified Cinema HUD, Settings, Subtitles, PiP, Fullscreen, Quick Note
  const [pipActive, setPipActive] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [pseudoFullscreen, setPseudoFullscreen] = useState(false);
  const [isPortraitViewport, setIsPortraitViewport] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerHeight > window.innerWidth : false
  );
  const [isCompactViewport, setIsCompactViewport] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth < 640 : false
  );
  const [fsFillMode, setFsFillMode] = useState<"ambient" | "fill">(() => {
    try { return localStorage.getItem("sb_yt_fs_fill_v5") === "ambient" ? "ambient" : "fill"; } catch { return "fill"; }
  });
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const lastPointerTypeRef = useRef<string>("mouse");
  const lastTouchAtRef = useRef<number>(0);
  const hudVisibleRef = useRef<boolean>(false);
  const [hudVisible, setHudVisible] = useState(false);
  hudVisibleRef.current = hudVisible;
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
  const [relayFirstMode, setRelayFirstMode] = useState<boolean>(() => {
    try { return localStorage.getItem("sb_yt_relay_first_v1") === "1"; } catch { return false; }
  });
  const toggleRelayFirstMode = () => {
    setRelayFirstMode((prev) => {
      const next = !prev;
      try { localStorage.setItem("sb_yt_relay_first_v1", next ? "1" : "0"); } catch {}
      if (next && item.kind === "youtube" && item.videoId) {
        triggerRelayBypass("حالت پخش مستقل هَما (بدون یوتیوب و تبلیغ) فعال شد...");
      } else if (!next && item.kind === "youtube" && item.videoId) {
        const safeSec = Math.max(0, Math.floor(curTimeRef.current || 0));
        resumeStartRef.current = safeSec;
        setForceRelayForVid(null);
        setMediaAudioOnly(false);
        addToast("حالت پخش سریع استاندارد فعال شد.");
      }
      return next;
    });
  };
  const [forceRelayForVid, setForceRelayForVid] = useState<string | null>(null);
  const [relayRetryTick, setRelayRetryTick] = useState<number>(0);
  // Use official `www.youtube.com/embed/` by default so YouTube's ad frequency-cap cookie & browser/Brave adblock shields apply cleanly!
  // (`youtube-nocookie.com` resets ad cooldown on every video; keep it strictly as Error 153 fallback!)
  const [useNoCookieEmbed, setUseNoCookieEmbed] = useState<boolean>(false);
  const [altEmbedMirrorIdx, setAltEmbedMirrorIdx] = useState<number>(-1);
  const noCookieTriedRef = useRef<boolean>(false);
  const silentAdBypassVidRef = useRef<string>("");
  const silentAdStreamRef = useRef<ResolvedYouTubeStream | null>(null);
  const [pipOffset, setPipOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [pipWidth, setPipWidth] = useState<number>(() => {
    try {
      const saved = parseInt(localStorage.getItem("homa_inapp_pip_w_v1") || "412", 10);
      return Number.isFinite(saved) && saved >= 280 && saved <= 740 ? saved : 412;
    } catch {
      return 412;
    }
  });
  const pendingNativePipRef = useRef<boolean>(false);
  const stepInAppPipSize = (delta: number) => {
    const presets = [320, 420, 560, 720];
    setPipWidth((cur) => {
      let bestIdx = 1;
      let minD = 99999;
      presets.forEach((p, idx) => {
        const d = Math.abs(p - cur);
        if (d < minD) { minD = d; bestIdx = idx; }
      });
      const nextIdx = Math.max(0, Math.min(presets.length - 1, bestIdx + (delta > 0 ? 1 : -1)));
      const maxW = typeof window !== "undefined" ? Math.min(740, window.innerWidth - 24) : 720;
      const nextW = Math.min(maxW, presets[nextIdx]);
      try { localStorage.setItem("homa_inapp_pip_w_v1", String(nextW)); } catch {}
      return nextW;
    });
  };
  const handlePipResizeStart = (e: React.PointerEvent) => {
    if (!floatingPip || effectiveFullscreen) return;
    e.stopPropagation();
    e.preventDefault();
    const startX = e.clientX;
    const startW = pipWidth;
    const onMove = (mv: PointerEvent) => {
      const dx = mv.clientX - startX;
      const maxW = Math.min(740, window.innerWidth - 24);
      const nextW = Math.max(280, Math.min(maxW, Math.round(startW + dx)));
      setPipWidth(nextW);
    };
    const onUp = () => {
      suppressStageClickRef.current = true;
      window.setTimeout(() => { suppressStageClickRef.current = false; }, 120);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      setPipWidth((cur) => {
        try { localStorage.setItem("homa_inapp_pip_w_v1", String(cur)); } catch {}
        return cur;
      });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };
  const pipDragRef = useRef<{ active: boolean; sx: number; sy: number; ox: number; oy: number; moved: boolean }>({
    active: false,
    sx: 0,
    sy: 0,
    ox: 0,
    oy: 0,
    moved: false,
  });
  const handlePipDragStart = (e: React.PointerEvent) => {
    if (!floatingPip || effectiveFullscreen) return;
    if ((e.target as HTMLElement)?.closest("button, input, a")) return;
    e.stopPropagation();
    pipDragRef.current = {
      active: true,
      sx: e.clientX,
      sy: e.clientY,
      ox: pipOffset.x,
      oy: pipOffset.y,
      moved: false,
    };
    const onMove = (mv: PointerEvent) => {
      if (!pipDragRef.current.active) return;
      const dx = mv.clientX - pipDragRef.current.sx;
      const dy = mv.clientY - pipDragRef.current.sy;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) pipDragRef.current.moved = true;
      const maxX = Math.max(0, window.innerWidth - 430);
      const maxY = Math.max(0, window.innerHeight - 255);
      const nx = Math.max(0, Math.min(maxX, pipDragRef.current.ox + dx));
      const ny = Math.max(-maxY, Math.min(0, pipDragRef.current.oy + dy));
      setPipOffset({ x: nx, y: ny });
    };
    const onUp = () => {
      if (pipDragRef.current.moved) {
        suppressStageClickRef.current = true;
        window.setTimeout(() => { suppressStageClickRef.current = false; }, 120);
      }
      pipDragRef.current.active = false;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };
  const relayOriginErrorRef = useRef<number | null>(null);
  const embedRetryCountRef = useRef<number>(0);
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

  // Subtitles State — exact YouTube captions + persistent Auto-Translate defaulted ALWAYS to Persian ("fa")!
  const [subtitleTracks, setSubtitleTracks] = useState<YouTubeSubtitleTrack[]>([]);
  const [captionsFetched, setCaptionsFetched] = useState(false);
  const [loadingCaptions, setLoadingCaptions] = useState(false);
  const [selectedSubCode, setSelectedSubCode] = useState<string>("");
  const [subtitlesEnabled, setSubtitlesEnabled] = useState<boolean>(() => loadSavedSubEnabled());
  const [translateLang, setTranslateLang] = useState<string>(() => loadSavedSubTranslateLang());
  const [subtitleSize, setSubtitleSize] = useState<SubtitleSize>(() => loadSavedSubSize());
  const [subtitleBg, setSubtitleBg] = useState<SubtitleBgStyle>(() => loadSavedSubBg());
  const [subtitleColor, setSubtitleColor] = useState<SubtitleColor>(() => loadSavedSubColor());
  const [subtitleCues, setSubtitleCues] = useState<SubtitleCue[]>([]);
  const [originalSubtitleCues, setOriginalSubtitleCues] = useState<SubtitleCue[]>([]);
  const [subBilingual, setSubBilingual] = useState<boolean>(() => loadSavedSubBilingual());
  const [subOffsetSec, setSubOffsetSec] = useState<number>(0);
  const subFileInputRef = useRef<HTMLInputElement | null>(null);
  const [loadingSubCues, setLoadingSubCues] = useState(false);
  const [subTranslatingBg, setSubTranslatingBg] = useState(false);
  const [localSubNonce, setLocalSubNonce] = useState(0);
  const [nativeCaptionFallback, setNativeCaptionFallback] = useState(false);
  const nativeCaptionFallbackRef = useRef(false);
  const nativeFallbackSrcRef = useRef<string>("");
  nativeCaptionFallbackRef.current = nativeCaptionFallback;
  const rawLocalSubCuesRef = useRef<{ vid: string; cues: SubtitleCue[]; code?: string } | null>(null);
  const subTransJobIdRef = useRef(0);
  const activeRawCuesForWindowRef = useRef<{ vid: string; cues: SubtitleCue[]; origCues: SubtitleCue[]; targetLang: string; sourceCode: string; cacheTag: string; lastWinSec: number } | null>(null);

  const updateSubtitlesEnabled = (next: boolean) => {
    setSubtitlesEnabled(next);
    try { localStorage.setItem(SUB_ENABLED_KEY, next ? "1" : "0"); } catch {}
    killYtNativeCaptions();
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

  const updateSubtitleColor = (clr: SubtitleColor) => {
    setSubtitleColor(clr);
    try { localStorage.setItem(SUB_COLOR_KEY, clr); } catch {}
  };

  const updateSubBilingual = (next: boolean) => {
    setSubBilingual(next);
    try { localStorage.setItem(SUB_BILINGUAL_KEY, next ? "1" : "0"); } catch {}
  };

  const deliverCuesWithFluentTranslation = async (
    cues: SubtitleCue[],
    origCues: SubtitleCue[],
    targetLang: string,
    opts?: { sourceCode?: string; cacheTag?: string; isCancelled?: () => boolean }
  ) => {
    const jobId = ++subTransJobIdRef.current;
    const isStale = () => Boolean(opts?.isCancelled?.() || subTransJobIdRef.current !== jobId);
    const tl = (targetLang || "").trim().toLowerCase();
    const isFa = tl.startsWith("fa");

    nativeCaptionFallbackRef.current = false;
    setNativeCaptionFallback(false);
    killYtNativeCaptions(true);

    if (!tl || tl === "off" || !cuesNeedTranslation(cues, tl, opts?.sourceCode || "")) {
      const ready = (isFa ? cues.map((c) => ({ ...c, text: polishPersianSubtitleText(c.text) })) : cues.map((c) => ({ ...c, text: stripNonDialogueSubtitleTags(c.text) }))).filter((c) => Boolean(c.text.trim()));
      if (!isStale()) {
        setSubTranslatingBg(false);
        setSubtitleCues(ready);
        setOriginalSubtitleCues(origCues.map((c) => ({ ...c, text: stripNonDialogueSubtitleTags(c.text) })).filter((c) => Boolean(c.text.trim())));
      }
      return;
    }

    // Cues are NOT yet in target language (e.g. English video while Persian is active!) ->
    // Translate progressively to fluent Persian (current timestamp + start in ~0.6s, rest of video seamlessly in background!)
    if (!isStale()) {
      setSubTranslatingBg(true);
      setLoadingSubCues(true);
      // Show cleaned source cues immediately so user NEVER stares at an empty screen while Persian waves stream in!
      const instantSource = cues
        .map((c) => ({ ...c, text: stripNonDialogueSubtitleTags(c.text) }))
        .filter((c) => Boolean(c.text.trim()));
      if (instantSource.length > 0) {
        setSubtitleCues(instantSource);
        setOriginalSubtitleCues(instantSource);
      }
    }
    let firstChunkDelivered = false;
    const startPrioritySec = curTimeRef.current || 0;
    activeRawCuesForWindowRef.current = {
      vid: item.videoId || "local",
      cues,
      origCues,
      targetLang: tl,
      sourceCode: opts?.sourceCode || "",
      cacheTag: opts?.cacheTag || item.videoId || "local",
      lastWinSec: startPrioritySec,
    };
    await translateSubtitleCuesProgressively(cues, tl, ytProxyUrl, {
      sourceCode: opts?.sourceCode,
      cacheKey: opts?.cacheTag || item.videoId || "local",
      priorityTimeSec: startPrioritySec,
      maxBatches: 5,
      isCancelled: isStale,
      onProgress: (partialTranslated, cleanOrig, done) => {
        if (isStale()) return;
        killYtNativeCaptions();
        setSubtitleCues(partialTranslated.filter((c) => Boolean(c.text.trim())));
        setOriginalSubtitleCues(origCues.length ? origCues : cleanOrig);
        if (!firstChunkDelivered) {
          firstChunkDelivered = true;
          setLoadingSubCues(false);
        }
        if (done) setSubTranslatingBg(false);
      },
    });
    if (!isStale()) {
      setLoadingSubCues(false);
      setSubTranslatingBg(false);
    }
  };

  const handleLocalSubtitleFile = (file: File | null) => {
    if (!file) return;
    file.text().then((raw) => {
      const cues = parseWebVttCues(raw);
      if (!cues.length) {
        addToast("فایل زیرنویس معتبر نیست (فرمت .srt یا .vtt پشتیبانی می‌شود).", { type: "warn" });
        return;
      }
      killYtNativeCaptions();
      setSubtitleTracks([{
        code: "local",
        label: `فایل محلی (${file.name.slice(0, 20)})`,
        isAuto: false,
        isTranslatable: false,
        url: "local://file",
      }]);
      rawLocalSubCuesRef.current = { vid: item.videoId || "local", cues, code: "local" };
      setSelectedSubCode("local");
      setCaptionsFetched(true);
      updateSubtitlesEnabled(true);
      setLocalSubNonce((n) => n + 1);
      addToast(`زیرنویس محلی (${file.name}) با ${cues.length} خط بارگذاری شد.`);
    }).catch(() => {
      addToast("خواندن فایل زیرنویس ممکن نشد.", { type: "error" });
    });
  };

  // A-B Segment Loop
  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const loopARef = useRef<number | null>(null);
  const loopBRef = useRef<number | null>(null);
  loopARef.current = loopA;
  loopBRef.current = loopB;

  const isMobileTouchDevice =
    typeof window !== "undefined" &&
    (Boolean(window.matchMedia?.("(pointer: coarse)").matches) || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || ""));
  const startEmbedMuted = Boolean(isMobileTouchDevice && !userUnlockedAudioRef.current);
  const ytMode: YouTubeEngineMode = ytModeSetting || "direct";
  const wantRelayStream = Boolean(item.videoId && forceRelayForVid === item.videoId);
  const posterThumb = item.videoId
    ? getFastThumbnailUrl(item.videoId, wantRelayStream ? "proxy" : "direct", ytProxyUrl, true)
    : item.thumbnail || "";

  // Read saved resume timestamp ONCE per video change
  const resumeStartRef = useRef<number>(0);
  const lastVideoKeyRef = useRef<string>("");
  const currentVideoKey = `${standby ? "sb" : "act"}_${item.id}_${item.videoId || ""}`;
  if (!standby && lastVideoKeyRef.current !== currentVideoKey) {
    lastVideoKeyRef.current = currentVideoKey;
    const storeSnap = usePlannerStore.getState();
    const saved = item.videoId ? storeSnap.data.youtubeWatchProgress?.[item.videoId] : undefined;
    const rawMiniSec =
      item.videoId && storeSnap.mediaPlayer.activeItem?.videoId === item.videoId
        ? Math.floor(storeSnap.mediaPlayer.currentTime || 0)
        : 0;
    const itemDur = item.durationSec || saved?.durationSec || 0;
    const liveMiniSec = rawMiniSec > 5 && (!itemDur || rawMiniSec < itemDur - 12) ? rawMiniSec : 0;
    const savedSec =
      saved &&
      !saved.completed &&
      saved.progressSec > 5 &&
      (!saved.durationSec || saved.progressSec < saved.durationSec - 12)
        ? Math.floor(saved.progressSec)
        : 0;
    resumeStartRef.current = Math.max(savedSec, liveMiniSec);
  }

  const sendYtCommand = (func: string, args: unknown[] = []) => {
    const win = ytIframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(JSON.stringify({ event: "command", func, args, id: widgetIdRef.current }), "*");
    } catch {}
  };

  // Suppress YouTube's built-in captions cleanly WITHOUT calling `unloadModule("captions")`
  // (destroying the module permanently breaks subsequent caption fallback in YouTube's 2025/2026 embed player!).
  const killYtNativeCaptions = (force = false) => {
    if (!force && nativeCaptionFallbackRef.current) return;
    sendYtCommand("setOption", ["captions", "track", {}]);
    sendYtCommand("setOption", ["cc", "track", {}]);
  };

  // Clean Single-Shot Step-Down Quality Lock: 1080p -> 720p -> 480p -> 360p -> 240p -> 144p
  // Applies ONCE when `availableQualityLevels` is known (prevents multi-flush DASH stalls!) and immediately on manual change.
  const applyEmbedQualityLock = (availOverride?: string[], manual = false) => {
    const mode = qualityLockRef.current;
    if (mode === "auto") return;
    if (!manual && qualityEnforceCountRef.current >= 1) return;
    const avail = availOverride && availOverride.length ? availOverride : availableEmbedQualitiesRef.current;
    if (!manual && !avail.length) return;
    const targetCode = pickCascadeEmbedQuality(avail, mode);
    if (!targetCode) return;
    if (!manual) qualityEnforceCountRef.current++;
    lastQualityEnforceAtRef.current = Date.now();
    // Set ceiling to exact targetCode (`<=720p` / `<=480p` / `<=360p`) & request targetCode without deadlocking DASH on slow connections!
    const minFloor = mode === "720" ? "medium" : "tiny";
    sendYtCommand("setPlaybackQualityRange", [minFloor, targetCode]);
    sendYtCommand("setPlaybackQuality", [targetCode]);
  };

  const updateQualityLock = (next: QualityLockMode) => {
    qualityLockRef.current = next;
    setQualityLock(next);
    try { localStorage.setItem(QUALITY_LOCK_KEY, next); } catch {}
    const opt = QUALITY_LOCK_OPTIONS.find((o) => o.mode === next);
    if (useOfficialEmbed && ytBridgeReadyRef.current) {
      if (next === "auto") {
        sendYtCommand("setPlaybackQualityRange", ["tiny", "hd720"]);
        sendYtCommand("setPlaybackQuality", ["default"]);
      } else {
        qualityEnforceCountRef.current = 0;
        applyEmbedQualityLock(undefined, true);
        window.setTimeout(() => applyEmbedQualityLock(undefined, true), 600);
      }
    } else if (ytStream?.qualities?.length && !useHlsPlayback) {
      const picked = pickBestQualityForTarget(ytStream.qualities, qualityLockToMaxHeight(next));
      if (picked?.url) {
        resumeStartRef.current = Math.max(0, Math.floor(curTimeRef.current || 0));
        setSelectedQualityUrl(picked.url);
      }
    } else if (useHlsPlayback) {
      resumeStartRef.current = Math.max(0, Math.floor(curTimeRef.current || 0));
    }
    if (opt) addToast(`کیفیت پخش روی «${opt.shortLabel}» تنظیم شد.`);
  };

  // Residential-IP Caption Fallback: if YouTube blocks Cloudflare/mirror IPs for this video,
  // seamlessly activate YouTube's built-in captions (auto-translated to Persian/targetLang) inside the iframe
  // while keeping pointerEvents="none" and Homa's Cinema HUD intact!
  const activateNativeYtCaptionFallback = (srcCode = "", targetLang = "fa") => {
    if (!useOfficialEmbed) return false;
    nativeCaptionFallbackRef.current = true;
    setNativeCaptionFallback(true);
    const tl = (targetLang || "").trim().toLowerCase();
    const cleanSrc = srcCode && srcCode !== "auto" && srcCode !== "local" ? srcCode : "";
    nativeFallbackSrcRef.current = cleanSrc;
    const applyTrack = () => {
      if (!nativeCaptionFallbackRef.current) return;
      sendYtCommand("loadModule", ["captions"]);
      sendYtCommand("loadModule", ["cc"]);
      const primaryCode = cleanSrc || (tl && tl !== "off" ? tl : "en");
      const trackOpt: Record<string, unknown> = { languageCode: primaryCode };
      if (tl && tl !== "off" && !primaryCode.toLowerCase().startsWith(tl)) {
        trackOpt.translationLanguage = { languageCode: tl };
      }
      sendYtCommand("setOption", ["captions", "reload", true]);
      sendYtCommand("setOption", ["captions", "track", trackOpt]);
      sendYtCommand("setOption", ["cc", "track", trackOpt]);
      if (!cleanSrc && tl && tl !== "off" && tl !== "en") {
        window.setTimeout(() => {
          if (nativeCaptionFallbackRef.current) {
            const enOpt = { languageCode: "en", translationLanguage: { languageCode: tl } };
            sendYtCommand("setOption", ["captions", "track", enOpt]);
            sendYtCommand("setOption", ["cc", "track", enOpt]);
          }
        }, 280);
      }
      sendYtCommand("setOption", ["captions", "fontSize", 0]);
    };
    // If iframe was booted with `cc_load_policy=0`, YouTube may not have loaded its captions module ->
    // remount ONCE right at current second with `cc_load_policy=1&cc_lang_pref=...` so captions render 100% from user's residential IP!
    if (!forceNativeCaptions && item.videoId) {
      const safeSec = Math.max(0, Math.floor(curTimeRef.current || resumeStartRef.current || 0));
      resumeStartRef.current = safeSec;
      setForceNativeCaptions(true);
      setYtBridgeReady(false);
      setYtIframeLoaded(false);
      setIframeEpoch((e) => e + 1);
      return true;
    }
    applyTrack();
    window.setTimeout(applyTrack, 500);
    window.setTimeout(applyTrack, 1500);
    return true;
  };

  // 100% Guaranteed Cross-Platform Autoplay Engine (Desktop Chrome/Brave/Safari/Firefox + Android + iOS):
  // - Tries unmuted autoplay first on Desktop; if ANY browser policy blocks unmuted playback,
  //   IMMEDIATELY switches to browser-guaranteed muted autoplay (`mute` + `playVideo`) with ZERO Play icon!
  const triggerStaggeredMutedAutoplay = () => {
    if (standbyRef.current || userExplicitlyPausedRef.current || hasRealVideoStartedRef.current || adActiveRef.current) return;
    const mustMuteNow = Boolean(
      muted ||
        (!userUnlockedAudioRef.current &&
          (isMobileTouchDevice || embedStartedMutedRef.current || autoplayMutedFallbackRef.current || startupPlayAttemptRef.current >= 1))
    );
    if (mustMuteNow) {
      embedStartedMutedRef.current = true;
      if (!muted) {
        autoplayMutedFallbackRef.current = true;
        setAutoplayMutedFallback(true);
      }
      sendYtCommand("mute");
    } else {
      setAutoplayMutedFallback(false);
      sendYtCommand("unMute");
      sendYtCommand("setVolume", [Math.round((mpVolume || 0.85) * 100)]);
    }
    sendYtCommand("playVideo");
    if (autoplayMuteDelayRef.current) window.clearTimeout(autoplayMuteDelayRef.current);
    autoplayMuteDelayRef.current = window.setTimeout(() => {
      autoplayMuteDelayRef.current = null;
      if (standbyRef.current || userExplicitlyPausedRef.current || hasRealVideoStartedRef.current || adActiveRef.current) return;
      if (stateRef.current !== 1 && stateRef.current !== 3) {
        // Browser blocked unmuted autoplay -> immediately guarantee playback via muted autoplay!
        embedStartedMutedRef.current = true;
        if (!muted) {
          autoplayMutedFallbackRef.current = true;
          setAutoplayMutedFallback(true);
        }
        sendYtCommand("mute");
        sendYtCommand("playVideo");
      }
    }, 360);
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
    stopBuffering();
    if (stallTimerRef.current) { window.clearTimeout(stallTimerRef.current); stallTimerRef.current = null; }
    const el = activeMediaEl();
    if (el) el.playbackRate = prev;
    else if (useOfficialEmbed) sendYtCommand("setPlaybackRate", [Math.min(2, prev)]);
  };

  const triggerRelayBypass = (reasonToast?: string, fromEmbedErrorCode: number | null = null) => {
    if (!item.videoId) return;
    const safeSec = Math.max(0, Math.floor(lastMainTimeRef.current || curTimeRef.current || resumeStartRef.current || 0));
    resumeStartRef.current = safeSec;
    relayOriginErrorRef.current = fromEmbedErrorCode ?? embedErrorCode;
    autoRelayAttemptedRef.current = true;
    adActiveRef.current = false;
    setIsAdPlaying(false);
    setIsAdPaused(false);
    setAdElapsedSec(0);
    setAdDurationSec(0);
    setEmbedErrorCode(null);
    setErrorMsg("");
    setRelayBypassing(true);
    setForceRelayForVid(item.videoId);
    setRelayRetryTick((t) => t + 1);
    if (reasonToast) addToast(reasonToast);
  };

  const bumpHud = (stayMs = 4500) => {
    setHudVisible(true);
    if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
    hudTimerRef.current = window.setTimeout(() => {
      if (!settingsOpenRef.current && !quickNoteOpenRef.current && !isScrubbingRef.current && mpPlayingRef.current) {
        setHudVisible(false);
      }
    }, stayMs);
  };

  // Ignore synthetic `mousemove` events fired by mobile browsers right after a touch tap!
  const handleMouseMove = () => {
    if (Date.now() - lastTouchAtRef.current < 900) return;
    lastPointerTypeRef.current = "mouse";
    bumpHud(4500);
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

  // Smooth 1s fallback ticker while an Ad is playing so the 5s Skip countdown always stays live
  useEffect(() => {
    if (!isAdPlaying || isAdPaused) return;
    const tid = window.setInterval(() => {
      if (Date.now() - adLastInfoTickRef.current >= 950) {
        setAdElapsedSec((prev) => prev + 1);
      }
    }, 1000);
    return () => window.clearInterval(tid);
  }, [isAdPlaying, isAdPaused]);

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
  // 0ms INSTANT VIDEO INITIALIZATION & PERSISTENT WARM-STANDBY ENGINE
  // - Never unmounts YouTube's 2.4MB `base.js` runtime when navigating Home <-> Watch!
  // - Switching from Home/Search/Channel -> Watch uses instant ~250ms `loadVideoById` (or ~150ms `playVideo` if hover pre-cued)!
  useEffect(() => {
    let cancelled = false;
    const wasStandby = prevStandbyRef.current;
    prevStandbyRef.current = standby;

    // Entering or staying in invisible Standby Warmup mode:
    // Pause & mute silently, flush previous progress, and keep iframe warm in RAM with 0 bandwidth!
    if (standby) {
      if (!wasStandby && !adActiveRef.current && warmIframeVidRef.current && curTimeRef.current > 1.5) {
        const d = durRef.current || itemDurationRef.current || 0;
        recordVideoWatchProgress(warmIframeVidRef.current, curTimeRef.current, d);
      }
      pendingActiveLoadRef.current = null;
      if (autoplayFallbackTimerRef.current) { window.clearTimeout(autoplayFallbackTimerRef.current); autoplayFallbackTimerRef.current = null; }
      if (autoplayMuteDelayRef.current) { window.clearTimeout(autoplayMuteDelayRef.current); autoplayMuteDelayRef.current = null; }
      if (warmPlayTimerRef.current) { window.clearTimeout(warmPlayTimerRef.current); warmPlayTimerRef.current = null; }
      if (startupTapTimerRef.current) { window.clearTimeout(startupTapTimerRef.current); startupTapTimerRef.current = null; }
      if (stallTimerRef.current) { window.clearTimeout(stallTimerRef.current); stallTimerRef.current = null; }
      if (bufUnstickTimerRef.current) { window.clearTimeout(bufUnstickTimerRef.current); bufUnstickTimerRef.current = null; }
      if (adPauseDebounceRef.current) { window.clearTimeout(adPauseDebounceRef.current); adPauseDebounceRef.current = null; }
      if (ytBridgeReadyRef.current) {
        sendYtCommand("pauseVideo");
        sendYtCommand("mute");
      }
      stopBuffering();
      hasRealVideoStartedRef.current = false;
    realVideoStartedAtRef.current = 0;
      realVideoStartedAtRef.current = 0;
      setHasRealVideoStarted(false);
      setStartupNeedsTap(false);
      setStalledBlackScreen(false);
      setIsAdPlaying(false);
      setIsAdPaused(false);
      adActiveRef.current = false;
      return;
    }

    setErrorMsg("");
    setEmbedErrorCode(null);
    setShortcutsOpen(false);
    setBoost2xActive(false);
    setStalledBlackScreen(false);
    if (stallTimerRef.current) { window.clearTimeout(stallTimerRef.current); stallTimerRef.current = null; }
    autoRelayAttemptedRef.current = false;
    relayOriginErrorRef.current = null;
    embedRetryCountRef.current = 0;
    noCookieTriedRef.current = false;
    setUseNoCookieEmbed(false);
    silentAdBypassVidRef.current = "";
    silentAdStreamRef.current = null;
    setAltEmbedMirrorIdx(-1);
    const localCachedAdFree =
      item.kind === "youtube" && item.videoId ? _adFreeStreamCache.get(item.videoId) : undefined;
    const sharedCachedAdFree =
      item.kind === "youtube" && item.videoId ? getCachedAdFreeStream(item.videoId, ytProxyUrl) : null;
    const warmAdFreeStream =
      (localCachedAdFree && localCachedAdFree.exp > Date.now() && (localCachedAdFree.stream.hlsUrl || localCachedAdFree.stream.videoUrl)
        ? localCachedAdFree.stream
        : null) || sharedCachedAdFree;
    const hasWarmAdFree = Boolean(warmAdFreeStream);
    const keepNativeAudioOrRelay = Boolean(
      item.kind === "youtube" && item.videoId && relayFirstMode
    );
    if (warmAdFreeStream) {
      silentAdStreamRef.current = warmAdFreeStream;
    }
    if (keepNativeAudioOrRelay && item.videoId) {
      setForceRelayForVid(item.videoId);
      setRelayBypassing(!hasWarmAdFree);
    } else {
      setForceRelayForVid(null);
      setRelayBypassing(false);
    }
    userExplicitlyPausedRef.current = false;
    warmReloadTriedRef.current = false;
    mutedReloadTriedRef.current = false;
    startupPlayAttemptRef.current = 0;
    setForceMutedEmbed(false);
    if (hudTimerRef.current) { window.clearTimeout(hudTimerRef.current); hudTimerRef.current = null; }
    setHudVisible(false);
    if (autoplayFallbackTimerRef.current) { window.clearTimeout(autoplayFallbackTimerRef.current); autoplayFallbackTimerRef.current = null; }
    if (autoplayMuteDelayRef.current) { window.clearTimeout(autoplayMuteDelayRef.current); autoplayMuteDelayRef.current = null; }
    if (warmPlayTimerRef.current) { window.clearTimeout(warmPlayTimerRef.current); warmPlayTimerRef.current = null; }

    setSelectedQualityUrl("");
    setPreferHls(false);
    setFallbackIdx(0);
    setLoopA(null);
    setLoopB(null);

    const reloadTickChanged = prevReloadTickRef.current !== reloadTick;
    prevReloadTickRef.current = reloadTick;

    const canWarmSwitch = Boolean(
      item.kind === "youtube" &&
        item.videoId &&
        !pipActive &&
        !keepNativeAudioOrRelay &&
        !wantRelayStream &&
        embedErrorCode === null &&
        !reloadTickChanged &&
        ytBridgeReadyRef.current &&
        ytIframeRef.current?.contentWindow &&
        (warmIframeVidRef.current !== item.videoId || wasStandby)
    );

    // Standby iframe is currently mid-boot (`!ytBridgeReadyRef.current` yet) while user clicked a video:
    // Queue the exact target video so `onReady` starts it at 0ms without wasting the ongoing iframe boot!
    const bootingStandbyHandoff = Boolean(
      !canWarmSwitch &&
        wasStandby &&
        item.kind === "youtube" &&
        item.videoId &&
        !pipActive &&
        !keepNativeAudioOrRelay &&
        !wantRelayStream &&
        reloadTick === 0 &&
        ytIframeRef.current?.contentWindow
    );

    // ALWAYS play with full sound (unless user explicitly clicked Mute!)
    setAutoplayMutedFallback(false);
    adExitGraceUntilRef.current = 0;
    lastMediaProgressAtRef.current = 0;
    sponsorSegmentsRef.current = [];
    skippedSponsorKeysRef.current.clear();
    if (adPauseDebounceRef.current) { window.clearTimeout(adPauseDebounceRef.current); adPauseDebounceRef.current = null; }
    if (!canWarmSwitch && !bootingStandbyHandoff) {
      iframeAudioUnlockedRef.current = false;
      setYtBridgeReady(false);
      setYtIframeLoaded(false);
    }
    hasRealVideoStartedRef.current = false;
    setHasRealVideoStarted(false);
    adActiveRef.current = false;
    manualAdDismissUntilRef.current = 0;
    lastMainTimeRef.current = resumeStartRef.current;
    if (adRecoveryTimerRef.current) { window.clearTimeout(adRecoveryTimerRef.current); adRecoveryTimerRef.current = null; }
    setIsAdPlaying(false);
    setIsAdPaused(false);
    setAdElapsedSec(0);
    setAdDurationSec(0);
    setStartupNeedsTap(false);
    setStartupBypassed(false);
    bufUnstickCountRef.current = 0;
    if (bufUnstickTimerRef.current) { window.clearTimeout(bufUnstickTimerRef.current); bufUnstickTimerRef.current = null; }
    if (startupTapTimerRef.current) { window.clearTimeout(startupTapTimerRef.current); startupTapTimerRef.current = null; }
    if (resumeWatchdogRef.current) { window.clearTimeout(resumeWatchdogRef.current); resumeWatchdogRef.current = null; }
    setBufferedSec(0);
    setAutoNextCountdown(null);
    setSettingsOpen(false);
    setSettingsPanel("root");
    setQuickNoteOpen(false);
    captionsInflightRef.current = null;
    captionsDiscoveryDoneVidRef.current = "";
    subTransJobIdRef.current++;
    activeRawCuesForWindowRef.current = null;
    setSubtitleTracks([]);
    setCaptionsFetched(false);
    setLoadingCaptions(false);
    setLoadingSubCues(false);
    setSubTranslatingBg(false);
    nativeCaptionFallbackRef.current = false;
    setNativeCaptionFallback(false);
    setForceNativeCaptions(false);
    availableEmbedQualitiesRef.current = [];
    qualityEnforceCountRef.current = 0;
    setCurrentQualityLabel("");
    setSubtitleCues([]);
    setOriginalSubtitleCues([]);
    setSelectedSubCode("");
    curTimeUpdatedAtRef.current = 0;
    endedFiredRef.current = false;
    reportedStartRef.current = false;
    lastUiTickSecRef.current = -1;
    curTimeRef.current = resumeStartRef.current;
    durRef.current = item.durationSec || 0;
    maxMainDurRef.current = item.durationSec || 0;
    lastSeekAtRef.current = 0;
    stateRef.current = -1;
    setYtPlayerState(-1);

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
      const targetStart = resumeStartRef.current || 0;
      setYtStream({
        source: "direct-embed",
        videoId: vid,
        title: item.title,
        channel: item.channel || "",
        durationSec: item.durationSec || 0,
        thumbnail: posterThumb,
        qualities: [],
        related: [],
        embedUrl: buildDirectEmbedUrl(vid, item.playlistId, true, targetStart, undefined, startEmbedMuted, false),
      });
      setLoading(false);

      if (canWarmSwitch) {
        pendingActiveLoadRef.current = null;
        const keepMobileMuteOnSwitch = Boolean(isMobileTouchDevice && !userUnlockedAudioRef.current);
        embedStartedMutedRef.current = Boolean(muted || keepMobileMuteOnSwitch);
        if (muted || keepMobileMuteOnSwitch) {
          sendYtCommand("mute");
          if (!muted && keepMobileMuteOnSwitch) {
            autoplayMutedFallbackRef.current = true;
            setAutoplayMutedFallback(true);
          }
        } else {
          sendYtCommand("unMute");
          sendYtCommand("setVolume", [Math.round((mpVolume || 0.85) * 100)]);
        }

        const wasPreCuedHit = Boolean(preCuedVidRef.current === vid && targetStart <= 2);
        const sameWarmVid = Boolean(warmIframeVidRef.current === vid);
        prevWarmVidRef.current = sameWarmVid ? "" : warmIframeVidRef.current;
        warmSwitchStartedAtRef.current = Date.now();
        warmIframeVidRef.current = vid;
        preCuedVidRef.current = "";
        setMediaPlaying(true);
        startBuffering(10000, 120);

        if (wasPreCuedHit) {
          // `cueVideoById` ALREADY fetched this video's DASH manifest -> play immediately (~150ms) without duplicate ad request!
          sendYtCommand("playVideo");
          warmPlayTimerRef.current = window.setTimeout(() => {
            warmPlayTimerRef.current = null;
            if (!standbyRef.current && !userExplicitlyPausedRef.current && !hasRealVideoStartedRef.current && !adActiveRef.current && stateRef.current !== 1 && stateRef.current !== 3) {
              sendYtCommand("loadVideoById", [{ videoId: vid, startSeconds: targetStart, ...(qualityLockRef.current !== "auto" ? { suggestedQuality: qualityLockToEmbedCode(qualityLockRef.current) } : {}) }]);
              sendYtCommand("playVideo");
            }
          }, 450);
        } else if (wasStandby && sameWarmVid) {
          if (targetStart > 2 && Math.abs(curTimeRef.current - targetStart) > 3) {
            sendYtCommand("seekTo", [targetStart, true]);
          }
          sendYtCommand("playVideo");
          warmPlayTimerRef.current = window.setTimeout(() => {
            warmPlayTimerRef.current = null;
            if (!standbyRef.current && !userExplicitlyPausedRef.current && !hasRealVideoStartedRef.current && !adActiveRef.current && stateRef.current !== 1 && stateRef.current !== 3) {
              sendYtCommand("loadVideoById", [{ videoId: vid, startSeconds: targetStart, ...(qualityLockRef.current !== "auto" ? { suggestedQuality: qualityLockToEmbedCode(qualityLockRef.current) } : {}) }]);
              sendYtCommand("playVideo");
            }
          }, 220);
        } else {
          // `loadVideoById` natively starts playback immediately; avoid redundant same-tick `playVideo` that can interrupt DASH init!
          sendYtCommand("loadVideoById", [{ videoId: vid, startSeconds: targetStart, ...(qualityLockRef.current !== "auto" ? { suggestedQuality: qualityLockToEmbedCode(qualityLockRef.current) } : {}) }]);
          warmPlayTimerRef.current = window.setTimeout(() => {
            warmPlayTimerRef.current = null;
            if (!standbyRef.current && !userExplicitlyPausedRef.current && !hasRealVideoStartedRef.current && !adActiveRef.current && stateRef.current !== 1 && stateRef.current !== 3) {
              sendYtCommand("playVideo");
            }
          }, 150);
        }
        killYtNativeCaptions();
      } else if (bootingStandbyHandoff) {
        // Standby iframe is already mid-boot: hand off cleanly to `onReady` with ZERO iframe restart!
        pendingActiveLoadRef.current = { videoId: vid, startSeconds: targetStart };
        setMediaPlaying(true);
        startBuffering(10000, 120);
      } else if (warmIframeVidRef.current && warmIframeVidRef.current !== vid) {
        pendingActiveLoadRef.current = null;
        prevWarmVidRef.current = "";
        warmSwitchStartedAtRef.current = 0;
        warmIframeVidRef.current = vid;
        setIframeEpoch((e) => e + 1);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.kind, item.videoId, item.localBlobKey, item.url, reloadTick, standby]);

  // =========================================================================
  // ISOLATED RELAY STREAM BYPASS (NEVER resets Embed or loops on failure!)
  // =========================================================================
  useEffect(() => {
    if (standby || item.kind !== "youtube" || !item.videoId || forceRelayForVid !== item.videoId) return;
    let cancelled = false;
    const vid = item.videoId;

    const silentResolved =
      silentAdStreamRef.current && silentAdStreamRef.current.videoId === vid
        ? silentAdStreamRef.current
        : null;
    if (silentResolved) {
      silentAdStreamRef.current = null;
      setEmbedErrorCode(null);
      setYtStream(silentResolved);
      if (silentResolved.subtitles?.length) {
        setSubtitleTracks(silentResolved.subtitles);
        setCaptionsFetched(true);
      }
      if (mpAudioOnly && (silentResolved.audioUrl || silentResolved.videoUrl)) {
        setPreferHls(false);
        setSelectedQualityUrl(silentResolved.audioUrl || silentResolved.videoUrl || "");
      } else if (silentResolved.hlsUrl) {
        setPreferHls(true);
      } else if (silentResolved.qualities?.length) {
        const picked = pickBestQualityForTarget(silentResolved.qualities, qualityLockToMaxHeight(qualityLockRef.current));
        setSelectedQualityUrl(picked?.url || silentResolved.videoUrl || "");
      } else if (silentResolved.videoUrl) {
        setSelectedQualityUrl(silentResolved.videoUrl);
      }
      setRelayBypassing(false);
      setLoading(false);
      onResolvedStream?.(silentResolved);
      return;
    }

    if (preResolvedStream && preResolvedStream.videoId === vid && reloadTick === 0 && relayRetryTick === 0) {
      setYtStream(preResolvedStream);
      if (preResolvedStream.subtitles?.length) {
        setSubtitleTracks(preResolvedStream.subtitles);
        setCaptionsFetched(true);
      }
      if (preResolvedStream.hlsUrl) setPreferHls(true);
      else if (preResolvedStream.qualities?.length) {
        const picked = pickBestQualityForTarget(preResolvedStream.qualities, qualityLockToMaxHeight(qualityLockRef.current));
        setSelectedQualityUrl(picked?.url || preResolvedStream.videoUrl || "");
      } else if (preResolvedStream.videoUrl) {
        setSelectedQualityUrl(preResolvedStream.videoUrl);
      }
      setRelayBypassing(false);
      setLoading(false);
      return;
    }

    setLoading(true);
    resolveYouTubePlayable(vid, item.playlistId, "proxy", ytProxyUrl, reloadTick > 0 || relayRetryTick > 0, false)
      .then((resolved) => {
        if (cancelled) return;
        const hasPlayable = Boolean(resolved.videoUrl || resolved.audioUrl || resolved.hlsUrl);
        setRelayBypassing(false);
        if (!hasPlayable) {
          setForceRelayForVid(null);
          if (mpAudioOnly) {
            setMediaAudioOnly(false);
            addToast("استریم صوتی مستقیم برای این ویدیو محدود شده است؛ پخش عادی ادامه می‌یابد.", { type: "warn" });
          } else if (relayOriginErrorRef.current !== null) {
            // Stay cleanly on error recovery screen — ZERO iframe remount loop!
            setEmbedErrorCode(relayOriginErrorRef.current);
          } else {
            addToast("استریم مستقیم سرور رله برای این ویدیو موقتاً محدود است؛ پخش استاندارد ادامه می‌یابد.", { type: "warn" });
          }
          return;
        }
        setEmbedErrorCode(null);
        setYtStream(resolved);
        if (resolved.subtitles?.length) {
          setSubtitleTracks(resolved.subtitles);
          setCaptionsFetched(true);
        }
        if (mpAudioOnly && (resolved.audioUrl || resolved.videoUrl)) {
          setPreferHls(false);
          setSelectedQualityUrl(resolved.audioUrl || resolved.videoUrl || "");
        } else if (resolved.hlsUrl) {
          setPreferHls(true);
        } else if (resolved.qualities?.length) {
          const picked = pickBestQualityForTarget(resolved.qualities, qualityLockToMaxHeight(qualityLockRef.current));
          setSelectedQualityUrl(picked?.url || resolved.videoUrl || "");
        } else if (resolved.videoUrl) {
          setSelectedQualityUrl(resolved.videoUrl);
        }
        onResolvedStream?.(resolved);
      })
      .catch(() => {
        if (cancelled) return;
        setRelayBypassing(false);
        setForceRelayForVid(null);
        if (mpAudioOnly) {
          setMediaAudioOnly(false);
          addToast("استریم صوتی مستقیم برای این ویدیو محدود شده است؛ پخش عادی ادامه می‌یابد.", { type: "warn" });
        } else if (relayOriginErrorRef.current !== null) {
          setEmbedErrorCode(relayOriginErrorRef.current);
        } else {
          addToast("اتصال به سرور رله انجام نشد؛ پخش استاندارد ادامه می‌یابد.", { type: "warn" });
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forceRelayForVid, relayRetryTick, item.videoId, ytProxyUrl]);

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

  const captionsInflightRef = useRef<{ vid: string; promise: Promise<YouTubeSubtitleTrack[]> } | null>(null);
  const captionsDiscoveryDoneVidRef = useRef<string>("");

  const ensureCaptionsLoaded = async (): Promise<YouTubeSubtitleTrack[]> => {
    if (captionsFetched && subtitleTracks.length > 0) return subtitleTracks;
    const vid = item.videoId;
    if (!vid) return [];
    if (captionsInflightRef.current && captionsInflightRef.current.vid === vid) {
      return captionsInflightRef.current.promise;
    }
    setLoadingCaptions(true);
    const p = fetchYouTubeCaptions(vid, ytProxyUrl)
      .then((tracks) => {
        if (tracks.length > 0) {
          setSubtitleTracks(tracks);
          setCaptionsFetched(true);
        }
        return tracks;
      })
      .finally(() => {
        if (captionsInflightRef.current?.vid === vid) captionsInflightRef.current = null;
        setLoadingCaptions(false);
      });
    captionsInflightRef.current = { vid, promise: p };
    return p;
  };

  // Quiet background caption-track pre-warm after video starts (so tapping CC skips discovery RTT & loads 3x faster!)
  useEffect(() => {
    if (standby || subtitlesEnabled || !hasRealVideoStarted || !item.videoId || captionsFetched) return;
    const vid = item.videoId;
    const tid = window.setTimeout(() => {
      fetchYouTubeCaptions(vid, ytProxyUrl)
        .then((tracks) => {
          if (tracks.length > 0 && warmIframeVidRef.current === vid) {
            setSubtitleTracks((prev) => (prev.length ? prev : tracks));
            setCaptionsFetched(true);
          }
        })
        .catch(() => {});
    }, 2200);
    return () => window.clearTimeout(tid);
  }, [subtitlesEnabled, hasRealVideoStarted, item.videoId, captionsFetched, ytProxyUrl]);

  // 100% Reliable Subtitle Discovery (NEVER self-cancels on `captionsFetched` or `hasRealVideoStarted`!)
  useEffect(() => {
    if (standby || !subtitlesEnabled || !item.videoId) return;
    const vid = item.videoId;
    if (captionsDiscoveryDoneVidRef.current === vid) return;
    let cancelled = false;
    const delayId = window.setTimeout(() => {
      if (cancelled) return;
      ensureCaptionsLoaded().then(async (tracks) => {
        if (cancelled) return;
        if (tracks.length > 0) {
          captionsDiscoveryDoneVidRef.current = vid;
          const best = pickBestSubtitleTrack(tracks, translateLang);
          if (best) setSelectedSubCode(best.code);
          return;
        }
        setLoadingSubCues(true);
        try {
          let cues: SubtitleCue[] = [];
          let srcCode = "";
          try {
            const winFb = await Promise.any([
              fetchBrowserDirectSubtitles(vid, translateLang, ytProxyUrl).then((br) => {
                if (!br.cues.length) throw new Error("0 br");
                return { cues: br.cues, code: br.code || "" };
              }),
              fetchDirectFallbackSubtitles(vid, translateLang, ytProxyUrl).then((wc) => {
                if (!wc.length) throw new Error("0 worker");
                return { cues: wc, code: "" };
              }),
            ]);
            cues = winFb.cues;
            srcCode = winFb.code;
          } catch {}
          if (cancelled) return;
          captionsDiscoveryDoneVidRef.current = vid;
          if (cues.length > 0) {
            rawLocalSubCuesRef.current = { vid, cues, code: srcCode || "auto" };
            setSubtitleTracks([{
              code: "auto",
              label: "زیرنویس خودکار",
              isAuto: true,
              isTranslatable: true,
              url: "local://direct",
            }]);
            setSelectedSubCode("auto");
            setCaptionsFetched(true);
            setLocalSubNonce((n) => n + 1);
          } else {
            setCaptionsFetched(true);
            if (useOfficialEmbed) {
              activateNativeYtCaptionFallback("", translateLang);
            }
          }
        } finally {
          if (!cancelled) setLoadingSubCues(false);
        }
      });
    }, hasRealVideoStartedRef.current ? 0 : 400);
    return () => {
      cancelled = true;
      window.clearTimeout(delayId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [standby, subtitlesEnabled, item.videoId, ytProxyUrl, translateLang, reloadTick]);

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

  // Fetch cues for selected track & enforce fluent Persian translation into Bordar's custom BilingualSubtitleOverlay
  // Includes multi-track auto-retry, silent music-only detection & zero-limitation native-iframe caption fallback!
  useEffect(() => {
    if (standby || !subtitlesEnabled) {
      subTransJobIdRef.current++;
      nativeCaptionFallbackRef.current = false;
      setNativeCaptionFallback(false);
      setForceNativeCaptions(false);
      killYtNativeCaptions(true);
      setSubTranslatingBg(false);
      setSubtitleCues([]);
      setOriginalSubtitleCues([]);
      setLoadingSubCues(false);
      return;
    }
    if (!effectiveSubtitleUrl) {
      // Even if track discovery returned 0 tracks from datacenter IP, keep native-iframe fallback synced if active!
      if (nativeCaptionFallbackRef.current && useOfficialEmbed) {
        activateNativeYtCaptionFallback("", translateLang);
      }
      return;
    }
    if (effectiveSubtitleUrl.startsWith("local://")) {
      const saved = rawLocalSubCuesRef.current;
      if (saved && saved.cues.length > 0 && (!item.videoId || saved.vid === item.videoId || saved.vid === "local")) {
        let cancelledLocal = false;
        void deliverCuesWithFluentTranslation(saved.cues, [], translateLang, {
          sourceCode: saved.code,
          cacheTag: `local:${saved.vid}`,
          isCancelled: () => cancelledLocal,
        });
        return () => { cancelledLocal = true; };
      }
      return;
    }
    let cancelled = false;
    setLoadingSubCues(true);
    const needOrig = Boolean(subBilingual && isSubtitleTranslated && activeSubtitleTrack?.url && activeSubtitleTrack.url !== effectiveSubtitleUrl);
    Promise.all([
      fetchSubtitleCuesWithMeta(effectiveSubtitleUrl),
      needOrig ? fetchSubtitleCues(activeSubtitleTrack!.url) : Promise.resolve([] as SubtitleCue[]),
    ])
      .then(async ([mainRes, origCues]) => {
        if (cancelled) return;
        if (mainRes.cues.length > 0) {
          await deliverCuesWithFluentTranslation(mainRes.cues, origCues, translateLang, {
            sourceCode: activeSubtitleTrack?.code,
            cacheTag: `yt:${item.videoId || ""}:${activeSubtitleTrack?.code || ""}`,
            isCancelled: () => cancelled,
          });
          return;
        }

        // Only try 1 alternate track if the primary track was music-only (when `status === "empty"`, the Worker
        // already ran its full multi-client/transcript/federated pipeline for this videoId -> jump straight to fallback!)
        let sawMusicOnly = mainRes.status === "music-only";
        if (sawMusicOnly) {
          const alt = subtitleTracks.find(
            (t) => t.url && t.url !== activeSubtitleTrack?.url && !t.url.startsWith("local://")
          );
          if (alt && !cancelled) {
            const altUrl = buildSubtitleFetchUrl(alt.url, alt.code, translateLang);
            const altRes = await fetchSubtitleCuesWithMeta(altUrl);
            if (cancelled) return;
            if (altRes.cues.length > 0) {
              await deliverCuesWithFluentTranslation(altRes.cues, [], translateLang, {
                sourceCode: alt.code,
                cacheTag: `yt:${item.videoId || ""}:${alt.code}`,
                isCancelled: () => cancelled,
              });
              return;
            }
          }
        }

        // If YouTube's track was successfully fetched and contained ONLY `[Music]`/`[Applause]` (e.g. EDM remix),
        // stay cleanly silent — ZERO false "restricted by YouTube" alarm!
        if (sawMusicOnly) {
          nativeCaptionFallbackRef.current = false;
          setNativeCaptionFallback(false);
          setSubtitleCues([]);
          setOriginalSubtitleCues([]);
          killYtNativeCaptions(true);
          return;
        }

        // Parallel Zero-Intermittent Recovery: race fresh cache-bypassed Worker extraction + Browser-IP mirrors simultaneously!
        if (item.videoId && !cancelled) {
          let fbCues: SubtitleCue[] = [];
          let fbOrig: SubtitleCue[] = [];
          let fbCode = "";
          try {
            const br = await fetchBrowserDirectSubtitles(item.videoId, translateLang, ytProxyUrl);
            fbCues = br.cues;
            fbOrig = br.origCues;
            fbCode = br.code || "";
          } catch {}
          if (cancelled) return;
          if (fbCues.length > 0) {
            rawLocalSubCuesRef.current = { vid: item.videoId, cues: fbCues, code: fbCode || "auto" };
            await deliverCuesWithFluentTranslation(fbCues, fbOrig, translateLang, {
              sourceCode: fbCode,
              cacheTag: `fb:${item.videoId}:${fbCode}`,
              isCancelled: () => cancelled,
            });
            return;
          }
        }

        // ZERO-LIMITATION LAST-RESORT FALLBACK:
        // If all external servers were blocked on this video, seamlessly activate YouTube's own residential-IP captions
        // (auto-translated to Persian/targetLang) inside the embed iframe while keeping Bordar's Cinema HUD intact!
        setSubtitleCues([]);
        setOriginalSubtitleCues([]);
        if (useOfficialEmbed && activateNativeYtCaptionFallback(activeSubtitleTrack?.code || "", translateLang)) {
          return;
        }
        killYtNativeCaptions(true);
        addToast("برای این ویدیو زیرنویس متنی در دسترس نبود؛ می‌توانید فایل .srt/.vtt بارگذاری کنید.", { type: "warn" });
      })
      .finally(() => {
        if (!cancelled) setLoadingSubCues(false);
      });
    return () => {
      cancelled = true;
      setLoadingSubCues(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [standby, subtitlesEnabled, effectiveSubtitleUrl, subBilingual, isSubtitleTranslated, item.videoId, translateLang, ytProxyUrl, localSubNonce]);

  const isLocalOrDirectAudio = item.kind === "local-audio" || item.kind === "audio-url";
  const isLocalOrDirectVideo = item.kind === "local-video" || item.kind === "video-url";
  const isYouTube = item.kind === "youtube";

  const ytHasHls = Boolean(isYouTube && ytStream?.hlsUrl);
  const ytHasDirectVideo = Boolean(isYouTube && ytStream && (selectedQualityUrl || ytStream.videoUrl));
  const ytHasDirectAudio = Boolean(isYouTube && ytStream && (ytStream.audioUrl || ytStream.videoUrl));

  const useHlsPlayback = Boolean(
    isYouTube && wantRelayStream && ytHasHls && (preferHls || !ytHasDirectVideo)
  );
  const useNativeYtVideo = Boolean(
    isYouTube && wantRelayStream && (ytHasDirectVideo || ytHasHls)
  );
  const useOfficialEmbed = Boolean(
    isYouTube && !useNativeYtVideo && Boolean(item.videoId)
  );

  const isNativeElement = isLocalOrDirectAudio || isLocalOrDirectVideo || useNativeYtVideo;
  const hasControllablePlayer = isNativeElement || useOfficialEmbed;

  const nativeSrc = isLocalOrDirectAudio || isLocalOrDirectVideo
    ? localUrl || ""
    : useHlsPlayback
    ? ""
    : selectedQualityUrl || ytStream?.videoUrl || "";

  // Persistent Warm YouTube Embed URL:
  // Computed ONLY on cold mount / reloadTick / iframeEpoch -> switching videos uses instant `loadVideoById` (~300ms, ZERO 2MB JS reload!)
  const officialEmbedSrc = useMemo(() => {
    if (!useOfficialEmbed || !item.videoId || pipActive) return "";
    const bootInStandby = standbyRef.current;
    warmIframeVidRef.current = item.videoId;
    const shouldStartMuted = Boolean(bootInStandby || muted || startEmbedMuted || forceMutedEmbed);
    embedStartedMutedRef.current = Boolean(muted || startEmbedMuted || forceMutedEmbed);
    const vqParam = undefined;
    const ccLang = translateLang && translateLang !== "off" ? translateLang : "fa";
    const base = buildDirectEmbedUrl(
      item.videoId,
      item.playlistId,
      !bootInStandby,
      bootInStandby ? 0 : resumeStartRef.current,
      vqParam,
      shouldStartMuted,
      useNoCookieEmbed,
      !bootInStandby && forceNativeCaptions,
      ccLang
    );
    return `${base}&widgetid=${widgetIdRef.current}`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useOfficialEmbed, reloadTick, iframeEpoch, pipActive, useNoCookieEmbed, forceMutedEmbed, forceNativeCaptions]);

  // Instant PointerDown Pre-Cue Engine (ONLY on actual press in standby — 0ms head-start with ZERO hover ad-pacing spam!):
  useEffect(() => {
    if (!standby || !preCueImmediate || !preCueVideoId || !ytBridgeReady || !useOfficialEmbed) return;
    if (preCuedVidRef.current === preCueVideoId || warmIframeVidRef.current === preCueVideoId) return;
    preCuedVidRef.current = preCueVideoId;
    warmIframeVidRef.current = preCueVideoId;
    sendYtCommand("mute");
    sendYtCommand("cueVideoById", [{ videoId: preCueVideoId, startSeconds: 0 }]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [standby, preCueVideoId, preCueImmediate, ytBridgeReady, useOfficialEmbed]);

  // Always-Active Parallel Ad-Shield + Multi-Track Pre-Warmer + SponsorBlock Loader:
  // 1. Even on Video #1, silently races our Worker's 0-ad stream at +120ms (zero playback delay!):
  //    - If a pre-roll ad is playing, kills the ad the instant the stream resolves!
  //    - If no pre-roll occurred, keeps the stream warm in RAM to kill any future mid-roll ad at 0ms!
  // 2. Stagger-warms the next 3 upcoming tracks in Mix/Queue/Related so subsequent tracks launch at 0ms with 0 ads!
  // 3. Loads verified SponsorBlock `"sponsor"` segments non-blockingly so in-video sponsor reads skip automatically!
  // Reuse already-warm ad-free stream from RAM if present (ZERO idle background network fetches on normal playback!)
  useEffect(() => {
    if (standby || !useOfficialEmbed || relayFirstMode || !item.videoId) return;
    const vid = item.videoId;
    const existing =
      (_adFreeStreamCache.get(vid)?.exp || 0) > Date.now()
        ? _adFreeStreamCache.get(vid)?.stream || null
        : getCachedAdFreeStream(vid, ytProxyUrl);
    if (existing && (existing.hlsUrl || existing.videoUrl)) {
      silentAdStreamRef.current = existing;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [standby, useOfficialEmbed, relayFirstMode, item.videoId, ytProxyUrl]);

  const upcomingSig = upcomingVideoIds.join(",");
  useEffect(() => {
    if (standby || !hasRealVideoStarted || !relayFirstMode) return;
    const queueIds = upcomingVideoIds.length
      ? upcomingVideoIds
      : nextVideoId
      ? [nextVideoId]
      : [];
    const targets = queueIds.filter((id) => Boolean(id && id !== item.videoId)).slice(0, 3);
    if (!targets.length) return;
    const timers: number[] = [];
    targets.forEach((tidVid, idx) => {
      if (getCachedAdFreeStream(tidVid, ytProxyUrl)) return;
      const delay = idx === 0 ? 1000 : idx === 1 ? 2600 : 4400;
      const t = window.setTimeout(() => {
        if (standbyRef.current || !hasRealVideoStartedRef.current) return;
        prefetchAdFreeStream(tidVid, ytProxyUrl)
          .then((resolved) => {
            if (resolved && (resolved.hlsUrl || resolved.videoUrl)) {
              _adFreeStreamCache.set(tidVid, { stream: resolved, exp: Date.now() + 5 * 60 * 1000 });
            }
          })
          .catch(() => {});
      }, delay);
      timers.push(t);
    });
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [standby, hasRealVideoStarted, nextVideoId, upcomingSig, item.videoId, relayFirstMode, ytProxyUrl]);

  // Non-blocking SponsorBlock `"sponsor"` lookup (waits until video is already playing smoothly!)
  useEffect(() => {
    if (standby || !hasRealVideoStarted || item.kind !== "youtube" || !item.videoId) return;
    const vid = item.videoId;
    let cancelled = false;
    const tid = window.setTimeout(() => {
      fetchSponsorSegments(vid)
        .then((segs) => {
          if (!cancelled) sponsorSegmentsRef.current = segs;
        })
        .catch(() => {});
    }, 2500);
    return () => {
      cancelled = true;
      window.clearTimeout(tid);
    };
  }, [standby, hasRealVideoStarted, item.kind, item.videoId]);

  // =========================================================================
  // TWO-WAY YOUTUBE POSTMESSAGE BRIDGE + 4-SIGNAL AD DETECTOR + HISTORY SYNC
  // =========================================================================
  const lastBridgeEpochRef = useRef<number>(iframeEpoch);
  useEffect(() => {
    if (!useOfficialEmbed || !item.videoId || pipActive) return;
    const isFreshIframeRemount = lastBridgeEpochRef.current !== iframeEpoch;
    lastBridgeEpochRef.current = iframeEpoch;
    if (isFreshIframeRemount) {
      setYtBridgeReady(false);
    }
    let lastSaveTs = 0;
    let gotFirstMessage = isFreshIframeRemount ? false : ytBridgeReadyRef.current;
    adActiveRef.current = false;
    let confirmedMainVidLocal = false;
    let lockedQualityApplied = false;
    let bestCascadeCodeLocal = "";
    let lastHandledStateLocal = -99;
    let lastPlayingCurLocal = -1;
    let playingConfirmedTicks = 0;
    let adPeakCurLocal = 0;
    let adEnteredAtLocal = 0;
    let adKnownDurLocal = 0;
    let lastLoadedFracLocal = -1;
    let lastSeenCurLocal = -1;
    let zeroLoadedAdTicks = 0;
    let adExitCooldownUntil = 0;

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

    let hsTries = 0;
    sendHandshake();
    const handshakeTimer = window.setInterval(() => {
      if (gotFirstMessage || ++hsTries > 40) {
        window.clearInterval(handshakeTimer);
        return;
      }
      sendHandshake();
    }, 250);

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
        if (nativeCaptionFallbackRef.current) {
          const tlNow = (translateLang || "").trim().toLowerCase();
          const srcNow = nativeFallbackSrcRef.current || "";
          const pCode = srcNow || (tlNow && tlNow !== "off" ? tlNow : "en");
          const tOpt: Record<string, unknown> = { languageCode: pCode };
          if (tlNow && tlNow !== "off" && !pCode.toLowerCase().startsWith(tlNow)) {
            tOpt.translationLanguage = { languageCode: tlNow };
          }
          sendYtCommand("loadModule", ["captions"]);
          sendYtCommand("setOption", ["captions", "track", tOpt]);
          sendYtCommand("setOption", ["cc", "track", tOpt]);
        } else {
          killYtNativeCaptions();
        }
        // If parked in invisible Standby Warmup mode, keep player silent & paused ready for 0ms launch!
        if (standbyRef.current) {
          sendYtCommand("mute");
          sendYtCommand("pauseVideo");
          return;
        }
        // If user clicked a video while standby iframe was mid-boot, hand off immediately at 0ms!
        if (pendingActiveLoadRef.current) {
          const pending = pendingActiveLoadRef.current;
          pendingActiveLoadRef.current = null;
          const pendMute = Boolean(muted || (isMobileTouchDevice && !userUnlockedAudioRef.current));
          embedStartedMutedRef.current = pendMute;
          if (pendMute) {
            sendYtCommand("mute");
            if (!muted) {
              autoplayMutedFallbackRef.current = true;
              setAutoplayMutedFallback(true);
            }
          } else {
            sendYtCommand("unMute");
            sendYtCommand("setVolume", [Math.round((mpVolume || 0.85) * 100)]);
          }
          if (mpPlaybackRate && mpPlaybackRate !== 1) {
            sendYtCommand("setPlaybackRate", [Math.min(2, mpPlaybackRate)]);
          }
          if (pending.videoId !== warmIframeVidRef.current) {
            warmIframeVidRef.current = pending.videoId;
            sendYtCommand("loadVideoById", [{ videoId: pending.videoId, startSeconds: pending.startSeconds, ...(qualityLockRef.current !== "auto" ? { suggestedQuality: qualityLockToEmbedCode(qualityLockRef.current) } : {}) }]);
          } else if (pending.startSeconds > 2) {
            sendYtCommand("seekTo", [pending.startSeconds, true]);
          }
          sendYtCommand("playVideo");
          return;
        }
        if (muted || (embedStartedMutedRef.current && !userUnlockedAudioRef.current)) {
          sendYtCommand("mute");
          if (!muted) {
            autoplayMutedFallbackRef.current = true;
            setAutoplayMutedFallback(true);
          }
        } else {
          sendYtCommand("unMute");
          sendYtCommand("setVolume", [Math.round((mpVolume || 0.85) * 100)]);
        }
        if (mpPlaybackRate && mpPlaybackRate !== 1) {
          sendYtCommand("setPlaybackRate", [Math.min(2, mpPlaybackRate)]);
        }
        // Clean Non-Interruptive Autoplay Nudge:
        // Lets URL `autoplay=1` enter BUFFERING (3) / PLAYING (1) naturally without interrupting DASH seek!
        // Only fires a single nudge if player is still strictly idle (-1 / 5 / 2).
        if (!userExplicitlyPausedRef.current && mpPlayingRef.current) {
          if (stateRef.current === -1 || stateRef.current === 5 || stateRef.current === 2) {
            sendYtCommand("playVideo");
          }
          if (autoplayFallbackTimerRef.current) window.clearTimeout(autoplayFallbackTimerRef.current);
          autoplayFallbackTimerRef.current = window.setTimeout(() => {
            autoplayFallbackTimerRef.current = null;
            if (
              !userExplicitlyPausedRef.current &&
              !hasRealVideoStartedRef.current &&
              !adActiveRef.current &&
              stateRef.current !== 1 &&
              stateRef.current !== 3
            ) {
              triggerStaggeredMutedAutoplay();
            }
          }, 420);
        }
        return;
      }

      if (msg.event === "onError") {
        const code = Number(msg.info) || 150;
        // 1. Mobile HTML5 transient glitch (code 5) -> clean 1x Embed retry before touching Relay!
        if (code === 5 && embedRetryCountRef.current < 1) {
          embedRetryCountRef.current++;
          setIframeEpoch((e) => e + 1);
          return;
        }
        // 2. YouTube Error 153 -> clean 1x alternate host retry (`nocookie` <-> `youtube.com`) before Relay (ref-guarded, never loops!)
        if (code === 153 && !noCookieTriedRef.current) {
          noCookieTriedRef.current = true;
          setUseNoCookieEmbed((prev) => !prev);
          setIframeEpoch((e) => e + 1);
          return;
        }
        // 3. Creator Embed-block (101/150) or persistent 153/5 -> auto-bypass via Worker Relay (`fresh=1`)!
        if (!autoRelayAttemptedRef.current && item.videoId && (code === 101 || code === 150 || code === 153 || code === 5)) {
          autoRelayAttemptedRef.current = true;
          relayOriginErrorRef.current = code;
          const safeSec = Math.max(0, Math.floor(lastMainTimeRef.current || curTimeRef.current || resumeStartRef.current || 0));
          resumeStartRef.current = safeSec;
          setEmbedErrorCode(null);
          setRelayBypassing(true);
          setForceRelayForVid(item.videoId);
          setRelayRetryTick((t) => t + 1);
          addToast("در حال پخش مستقیم از سرور رله...");
          return;
        }
        stopBuffering();
        setEmbedErrorCode(code);
        return;
      }

      const markRealVideoStarted = () => {
        if (adActiveRef.current) return;
        if (!hasRealVideoStartedRef.current) {
          hasRealVideoStartedRef.current = true;
          realVideoStartedAtRef.current = Date.now();
          setMediaPlaying(true);
          const keepAutoplayMuted = Boolean(
            !userUnlockedAudioRef.current && (embedStartedMutedRef.current || autoplayMutedFallbackRef.current)
          );
          if (keepAutoplayMuted && !muted) {
            autoplayMutedFallbackRef.current = true;
            setAutoplayMutedFallback(true);
          } else {
            autoplayMutedFallbackRef.current = false;
            setAutoplayMutedFallback(false);
            if (!muted) {
              sendYtCommand("unMute");
              sendYtCommand("setVolume", [Math.round((mpVolume || 0.85) * 100)]);
            }
          }
          setHasRealVideoStarted(true);
          setStartupNeedsTap(false);
          setStartupBypassed(false);
          if (hudTimerRef.current) { window.clearTimeout(hudTimerRef.current); hudTimerRef.current = null; }
          setHudVisible(false);
          if (startupTapTimerRef.current) { window.clearTimeout(startupTapTimerRef.current); startupTapTimerRef.current = null; }
          prevWarmVidRef.current = "";
          stopBuffering();
          if (bufUnstickTimerRef.current) { window.clearTimeout(bufUnstickTimerRef.current); bufUnstickTimerRef.current = null; }
          killYtNativeCaptions();
          window.setTimeout(killYtNativeCaptions, 1600);
          window.setTimeout(killYtNativeCaptions, 3000);
          if (autoplayFallbackTimerRef.current) { window.clearTimeout(autoplayFallbackTimerRef.current); autoplayFallbackTimerRef.current = null; }
          if (autoplayMuteDelayRef.current) { window.clearTimeout(autoplayMuteDelayRef.current); autoplayMuteDelayRef.current = null; }
          if (warmPlayTimerRef.current) { window.clearTimeout(warmPlayTimerRef.current); warmPlayTimerRef.current = null; }
          if (item.videoId) {
            onPlaybackStartedRef.current?.(item.videoId);

          }

        }
        if (item.videoId && !reportedStartRef.current) {
          reportedStartRef.current = true;
          const d = durRef.current || itemDurationRef.current || 0;
          const c = Math.max(1, curTimeRef.current || resumeStartRef.current || 1);
          recordVideoWatchProgress(item.videoId, c, d);
        }
      };

      const handleState = (st: number) => {
        lastHandledStateLocal = st;
        stateRef.current = st;
        setYtPlayerState(st);
        // Never flip into ad mode on a bare `st === -1` blip (prevents iframe resize tearing during buffer/quality shifts!)
        if (st === -1) {
          return;
        }
        if (st === 3) {
          // Real YouTube BUFFERING -> clear tap prompt immediately & show sleek ring loader
          setStartupNeedsTap(false);
          if (!adActiveRef.current) {
            startBuffering(15000, 250);
            if (hasRealVideoStartedRef.current && bufUnstickCountRef.current < 2) {
              if (bufUnstickTimerRef.current) window.clearTimeout(bufUnstickTimerRef.current);
              bufUnstickTimerRef.current = window.setTimeout(() => {
                bufUnstickTimerRef.current = null;
                if (stateRef.current === 3 && !adActiveRef.current && mpPlayingRef.current) {
                  bufUnstickCountRef.current++;
                  const resumeAt = Math.max(0, curTimeRef.current + 0.08);
                  sendYtCommand("seekTo", [resumeAt, true]);
                  sendYtCommand("playVideo");
                }
              }, 6500);
            }
          }
          return;
        }
        if (st === 5) {
          // Video cued (e.g. after `loadVideoById` or autoplay-policy cue): NEVER show a Play button — guarantee autoplay!
          stopBuffering();
          if (!userExplicitlyPausedRef.current && !hasRealVideoStartedRef.current && !adActiveRef.current && mpPlayingRef.current) {
            startupPlayAttemptRef.current++;
            if (startupPlayAttemptRef.current === 1 && !isMobileTouchDevice && !embedStartedMutedRef.current && !muted) {
              sendYtCommand("unMute");
              sendYtCommand("setVolume", [Math.round((mpVolume || 0.85) * 100)]);
              sendYtCommand("playVideo");
            } else if (startupPlayAttemptRef.current <= 4) {
              embedStartedMutedRef.current = true;
              if (!muted) {
                autoplayMutedFallbackRef.current = true;
                setAutoplayMutedFallback(true);
              }
              sendYtCommand("mute");
              sendYtCommand("playVideo");
            } else if (!mutedReloadTriedRef.current) {
              // Nuclear browser-spec guarantee: remount iframe with `autoplay=1&mute=1&playsinline=1` in URL!
              mutedReloadTriedRef.current = true;
              embedStartedMutedRef.current = true;
              if (!muted) {
                autoplayMutedFallbackRef.current = true;
                setAutoplayMutedFallback(true);
              }
              setForceMutedEmbed(true);
              setIframeEpoch((e) => e + 1);
            }
          }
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
          stopBuffering();
          killYtNativeCaptions();
          setIsAdPaused(false);
          endedFiredRef.current = false;
          setEmbedErrorCode(null);
          setAutoNextCountdown(null);
          setMediaPlaying(true);
          if (!adActiveRef.current) {
            // ZERO-DEAD-ZONE REAL VIDEO CONFIRMATION:
            // - Distinguish `lastLoadedFracLocal === -1` (unreported by YouTube -> NOT an ad!) from explicit `0` (IMA ad)!
            // - Confirm at 0ms if buffered/verified; if unreported (`-1`), confirm after 150ms unless an explicit ad signal arrives!
            const effMainDurNow = durRef.current || itemDurationRef.current || 0;
            const bufferedSecNowSt = lastLoadedFracLocal > 0 && effMainDurNow > 0 ? lastLoadedFracLocal * effMainDurNow : 0;
            const explicitZeroLoadNow =
              lastLoadedFracLocal >= 0 && lastLoadedFracLocal <= 0.000001 && bufferedSecNowSt < 0.2 && effMainDurNow <= 120;
            if (confirmedMainVidLocal || curTimeRef.current >= 0.08) {
              confirmedMainVidLocal = true;
              markRealVideoStarted();
            } else if (!explicitZeroLoadNow) {
              window.setTimeout(() => {
                const curEffDur = durRef.current || itemDurationRef.current || 0;
                const curBufSec = lastLoadedFracLocal > 0 && curEffDur > 0 ? lastLoadedFracLocal * curEffDur : 0;
                const stillExplicitZero =
                  lastLoadedFracLocal >= 0 && lastLoadedFracLocal <= 0.000001 && curBufSec < 0.2 && curEffDur <= 120;
                if (stateRef.current === 1 && !adActiveRef.current && !hasRealVideoStartedRef.current && !stillExplicitZero) {
                  confirmedMainVidLocal = true;
                  markRealVideoStarted();
                }
              }, 110);
            }
          }
        } else if (st === 2) {
          stopBuffering();
          if (adActiveRef.current) {
            // Do NOT flash a Pause/Stop button on transient ad-pod transitions (e.g. Ad 1 -> Ad 2 or Ad -> Video)!
            sendYtCommand("playVideo");
            if (adPauseDebounceRef.current) window.clearTimeout(adPauseDebounceRef.current);
            adPauseDebounceRef.current = window.setTimeout(() => {
              adPauseDebounceRef.current = null;
              if (adActiveRef.current && stateRef.current === 2) {
                setMediaPlaying(false);
                setIsAdPaused(true);
              }
            }, 1800);
            return;
          }
          // Post-ad handoff grace: if an ad just finished and YouTube emitted a brief PAUSED blip, auto-resume with sound!
          if (!userExplicitlyPausedRef.current && Date.now() < adExitGraceUntilRef.current) {
            if (!muted) {
              sendYtCommand("unMute");
              sendYtCommand("setVolume", [Math.round((mpVolume || 0.85) * 100)]);
            }
            sendYtCommand("playVideo");
            setMediaPlaying(true);
            return;
          }
          // Startup & Early-Playback Autoplay Guard:
          // If YouTube emitted PAUSED (`2`) before start OR within 2.8s of starting AND user NEVER clicked Pause,
          // NEVER show a Play button — immediately resume via browser-guaranteed muted autoplay!
          const isUnexpectedEarlyPause = Boolean(
            !userExplicitlyPausedRef.current &&
              (!hasRealVideoStartedRef.current || (realVideoStartedAtRef.current > 0 && Date.now() - realVideoStartedAtRef.current < 2800))
          );
          if (isUnexpectedEarlyPause) {
            startupPlayAttemptRef.current++;
            if (startupPlayAttemptRef.current === 1 && !isMobileTouchDevice && !embedStartedMutedRef.current && !muted) {
              sendYtCommand("unMute");
              sendYtCommand("setVolume", [Math.round((mpVolume || 0.85) * 100)]);
              sendYtCommand("playVideo");
            } else if (startupPlayAttemptRef.current <= 4) {
              embedStartedMutedRef.current = true;
              if (!muted) {
                autoplayMutedFallbackRef.current = true;
                setAutoplayMutedFallback(true);
              }
              sendYtCommand("mute");
              sendYtCommand("playVideo");
            } else if (!mutedReloadTriedRef.current && !hasRealVideoStartedRef.current) {
              mutedReloadTriedRef.current = true;
              embedStartedMutedRef.current = true;
              if (!muted) {
                autoplayMutedFallbackRef.current = true;
                setAutoplayMutedFallback(true);
              }
              setForceMutedEmbed(true);
              setIframeEpoch((e) => e + 1);
            }
            setMediaPlaying(true);
            return;
          }
          setMediaPlaying(false);
          if (item.videoId && curTimeRef.current > 1) {
            const d = durRef.current || itemDurationRef.current || 0;
            recordVideoWatchProgress(item.videoId, curTimeRef.current, d);
          }
        } else if (st === 0 && !adActiveRef.current && hasRealVideoStartedRef.current && !endedFiredRef.current && Date.now() - warmSwitchStartedAtRef.current > 1800) {
          stopBuffering();
          endedFiredRef.current = true;
          setMediaPlaying(false);
          if (item.videoId) {
            const d = durRef.current || itemDurationRef.current || curTimeRef.current || 60;
            recordVideoWatchProgress(item.videoId, d, d);
          }
          triggerNextOrEnd();
        }
      };

      if (standbyRef.current) {
        lastLoadedFracLocal = -1;
        lastSeenCurLocal = -1;
        confirmedMainVidLocal = false;
        zeroLoadedAdTicks = 0;
        if (msg.event === "onStateChange" && msg.info === 1) {
          sendYtCommand("pauseVideo");
          sendYtCommand("mute");
        }
        return;
      }

      if (msg.event === "onStateChange" && typeof msg.info === "number") {
        handleState(msg.info);
        return;
      }

      if (msg.event === "onPlaybackQualityChange" && typeof msg.info === "string" && !adActiveRef.current) {
        const qCode = msg.info;
        const lbl = EMBED_QUALITY_LABELS[qCode] || qCode;
        setCurrentQualityLabel((prev) => (prev === lbl ? prev : lbl));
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

        if (typeof info.playerState === "number" && info.playerState !== stateRef.current) {
          stateRef.current = info.playerState;
          setYtPlayerState(info.playerState);
        }
        if (Array.isArray(info.availableQualityLevels) && info.availableQualityLevels.length > 0 && !adActiveRef.current) {
          availableEmbedQualitiesRef.current = info.availableQualityLevels;
          const mode = qualityLockRef.current;
          if (mode !== "auto") {
            const bestCode = pickCascadeEmbedQuality(info.availableQualityLevels, mode);
            if (bestCode && bestCode !== bestCascadeCodeLocal) {
              bestCascadeCodeLocal = bestCode;
              if (info.playbackQuality !== bestCode) {
                applyEmbedQualityLock(info.availableQualityLevels);
              }
            }
          }
        }
        if (typeof info.playbackQuality === "string" && info.playbackQuality && !adActiveRef.current) {
          const qCode = info.playbackQuality;
          const lbl = EMBED_QUALITY_LABELS[qCode] || "";
          if (lbl) setCurrentQualityLabel((prev) => (prev === lbl ? prev : lbl));
        }

        // ZERO-POISONING AD DETECTOR:
        // - NEVER lets a previous ad's short duration poison `effDur` on subsequent main-video ticks!
        // - If `reportedCur > 65` (e.g. 5:26) or `deliveredVid === item.videoId` (with isAd !== true), ALWAYS exits ad mode immediately!
        const deliveredVid = info.videoData?.video_id || "";
        // Warm-switch stale-tick guard: ignore trailing ticks from the previous video before YouTube finishes switching!
        if (deliveredVid && item.videoId && deliveredVid === item.videoId) {
          prevWarmVidRef.current = "";
        } else if (
          prevWarmVidRef.current &&
          item.videoId &&
          prevWarmVidRef.current !== item.videoId
        ) {
          const switchAgeMs = Date.now() - warmSwitchStartedAtRef.current;
          const urlMatchesPrev = Boolean(
            typeof info.videoUrl === "string" && info.videoUrl.includes(prevWarmVidRef.current)
          );
          if (deliveredVid === prevWarmVidRef.current || urlMatchesPrev || (!deliveredVid && switchAgeMs < 1200)) {
            return;
          }
          if (switchAgeMs < 4500 && pState !== 1) {
            return;
          }
        }
        const knownMainDur = Math.max(itemDurationRef.current || 0, maxMainDurRef.current);
        const reportedDur = typeof info.duration === "number" && info.duration > 0 ? info.duration : 0;
        const reportedCur = typeof info.currentTime === "number" && Number.isFinite(info.currentTime) ? info.currentTime : -1;
        const pState = typeof info.playerState === "number" ? info.playerState : stateRef.current;

        let detectedAd: boolean | null = null;
        if (typeof info.videoLoadedFraction === "number" && Number.isFinite(info.videoLoadedFraction)) {
          lastLoadedFracLocal = info.videoLoadedFraction;
        }
        const loadedFrac = lastLoadedFracLocal;

        // Track live playback progress FIRST so unstarted/cued YouTube posters NEVER trigger false Ad Mode!
        const curMovedNow = Boolean(
          reportedCur >= 0 && lastSeenCurLocal >= 0 && reportedCur > lastSeenCurLocal + 0.04 && reportedCur - lastSeenCurLocal < 4.5
        );
        const adPlaybackActuallyActive = Boolean(
          pState === 1 || (curMovedNow && reportedCur > 0.15)
        );
        const isStalePrevVideoId = Boolean(
          prevWarmVidRef.current &&
            (deliveredVid === prevWarmVidRef.current ||
              (typeof info.videoUrl === "string" && info.videoUrl.includes(prevWarmVidRef.current)))
        );

        // 1. Explicit high-confidence YouTube ad signals (ONLY while actively playing — NEVER on unstarted/cued poster!)
        const explicitAdSignal = Boolean(
          adPlaybackActuallyActive &&
            !isStalePrevVideoId &&
            (info.videoData?.isAd === true ||
              info.adState === 1 ||
              Boolean(info.adVideoId) ||
              (deliveredVid && item.videoId && deliveredVid !== item.videoId) ||
              (typeof info.videoUrl === "string" && info.videoUrl.includes("watch?v=") && item.videoId && !info.videoUrl.includes(item.videoId)))
        );

        // 2. Short ad duration (ONLY while actively playing — NEVER on unstarted/cued poster!)
        const isShortAdDuration = Boolean(
          adPlaybackActuallyActive &&
            !isStalePrevVideoId &&
            reportedDur > 0 &&
            reportedDur <= 120 &&
            (reportedCur < 0 || reportedCur <= Math.max(65, reportedDur + 2)) &&
            ((knownMainDur > 45 && Math.abs(reportedDur - knownMainDur) > 15) ||
              (!hasRealVideoStartedRef.current && knownMainDur <= 0 && reportedDur <= 65 && info.videoData?.isAd !== false))
        );

        // Track live playback progress timestamp on EVERY tick where `currentTime` advances (protects ads & playback from false Stall error!)
        const curMovedForward = Boolean(
          reportedCur >= 0 && lastSeenCurLocal >= 0 && reportedCur > lastSeenCurLocal + 0.04 && reportedCur - lastSeenCurLocal < 4.5
        );
        // LONG-VIDEO SAFE BUFFER MATH (fixes false Ad Mode on 1-hour to 12-hour courses where 20s/36000s = 0.00055!):
        const effMainDur = reportedDur || knownMainDur || durRef.current || 0;
        const bufferedSecNow = loadedFrac > 0 && effMainDur > 0 ? loadedFrac * effMainDur : 0;
        // Truly ZERO buffer ONLY when `loadedFrac <= 0.000001` (literally 0 bytes) — NEVER when 15-30s of a long course are buffered!
        const hasExplicitZeroLoad = loadedFrac >= 0 && loadedFrac <= 0.000001 && bufferedSecNow < 0.2;
        const hasBufferOrUnreported = loadedFrac < 0 || loadedFrac > 0.000001 || bufferedSecNow >= 0.2;
        const deliveredMatchesMain = Boolean(
          deliveredVid && item.videoId && deliveredVid === item.videoId && info.videoData?.isAd !== true
        );

        // Pre-roll Ad #1 -> Ad #2 reset (`0:15 -> 0:00`) works ONLY while duration is short/unknown (never on a confirmed long main video!)
        const isMainLongVideo = Boolean(
          reportedDur > 120 ||
            (reportedDur > 65 && (knownMainDur <= 0 || Math.abs(reportedDur - knownMainDur) <= Math.max(25, knownMainDur * 0.2)))
        );
        const isKnownShortMainVideo = Boolean(
          knownMainDur > 0 && knownMainDur <= 65 && reportedDur > 0 && Math.abs(reportedDur - knownMainDur) <= 3
        );
        const isPreRollPodReset = Boolean(
          !hasRealVideoStartedRef.current &&
            !isMainLongVideo &&
            !isKnownShortMainVideo &&
            lastSeenCurLocal >= 2.0 &&
            reportedCur >= 0 &&
            reportedCur < 2.0 &&
            reportedCur < lastSeenCurLocal - 1.5
        );
        if (curMovedForward || (reportedCur > 0.25 && lastSeenCurLocal < 0)) {
          lastMediaProgressAtRef.current = Date.now();
        }
        if (reportedCur >= 0) {
          lastSeenCurLocal = reportedCur;
        }

        // 3. Zero-Dead-Zone Pre-Roll IMA Ad Signatures (STRICTLY guarded against long courses & verified main video IDs!):
        const isLiveStream = Boolean(item.isLive || itemDurationRef.current === -1);
        const isResumingMainPos = Boolean(
          resumeStartRef.current > 5 && Math.abs(reportedCur - resumeStartRef.current) <= 5
        );
        const isUnstartedSlotAd = Boolean(
          !isLiveStream &&
            !hasRealVideoStartedRef.current &&
            !isResumingMainPos &&
            !isMainLongVideo &&
            !isKnownShortMainVideo &&
            pState !== 1 &&
            pState !== 2 &&
            reportedCur > 0.15 &&
            reportedCur < 120 &&
            curMovedForward
        );
        const isZeroLoadedPreRollAd = Boolean(
          !isLiveStream &&
            !hasRealVideoStartedRef.current &&
            !isResumingMainPos &&
            !isMainLongVideo &&
            !isKnownShortMainVideo &&
            !deliveredMatchesMain &&
            pState === 1 &&
            hasExplicitZeroLoad &&
            reportedCur > 0.35 &&
            reportedCur < 120 &&
            (reportedDur <= 0 || reportedDur <= 120) &&
            info.videoData?.isAd !== false
        );

        // 4. Mid-roll ad sudden reset to 0s without user seek
        const isMidRollReset = Boolean(
          hasRealVideoStartedRef.current &&
            !adActiveRef.current &&
            !isMainLongVideo &&
            lastMainTimeRef.current > 10 &&
            reportedCur >= 0 &&
            reportedCur < 2.5 &&
            Date.now() - lastSeekAtRef.current > 2500
        );

        if (isZeroLoadedPreRollAd || isUnstartedSlotAd) zeroLoadedAdTicks++;
        else zeroLoadedAdTicks = 0;

        const nowMs = Date.now();
        const inExitCooldown = nowMs < adExitCooldownUntil || nowMs < manualAdDismissUntilRef.current;
        const confirmedHeuristicAd = Boolean(
          isShortAdDuration ||
            isUnstartedSlotAd ||
            isPreRollPodReset ||
            zeroLoadedAdTicks >= 2 ||
            isMidRollReset
        );

        if ((explicitAdSignal && nowMs >= manualAdDismissUntilRef.current) || (!inExitCooldown && confirmedHeuristicAd)) {
          detectedAd = true;
        } else if (adActiveRef.current) {
          // LONG-VIDEO SAFE AD-EXIT: exits immediately when real video (`>120s` or `>=1.5s` buffered) is playing!
          const adAgeMs = adEnteredAtLocal > 0 ? nowMs - adEnteredAtLocal : 0;
          const mainHasBuffer = loadedFrac > 0.005 || bufferedSecNow >= 1.5;
          const explicitAdEnded = info.videoData?.isAd === false || info.adState === 0;
          const verifiedMainPlaying = Boolean(
            pState === 1 && !explicitAdSignal && !isShortAdDuration && (isMainLongVideo || deliveredMatchesMain)
          );
          const playingBufferedMain = Boolean(pState === 1 && mainHasBuffer && adAgeMs >= 650 && !isShortAdDuration);
          const durBackToMain = Boolean(
            pState === 1 &&
              (mainHasBuffer || isMainLongVideo) &&
              adAgeMs >= 500 &&
              (reportedDur > 120 ||
                (reportedDur > 65 && (knownMainDur <= 0 || Math.abs(reportedDur - knownMainDur) <= Math.max(25, knownMainDur * 0.18))) ||
                (knownMainDur > 0 && knownMainDur <= 65 && reportedDur > 0 && Math.abs(reportedDur - knownMainDur) <= 2))
          );
          const curBackToMain = Boolean(
            pState === 1 &&
              (mainHasBuffer || reportedCur > 65) &&
              (reportedCur > Math.max(adKnownDurLocal + 2, 65) ||
                (lastMainTimeRef.current > 12 && reportedCur >= lastMainTimeRef.current - 3))
          );
          const preRollSkippedToStart = Boolean(
            pState === 1 &&
              mainHasBuffer &&
              adPeakCurLocal >= 1.5 &&
              reportedCur >= 0 &&
              reportedCur < 2.5 &&
              reportedCur < adPeakCurLocal - 1.2
          );

          if (explicitAdEnded || verifiedMainPlaying || playingBufferedMain || durBackToMain || curBackToMain || preRollSkippedToStart) {
            confirmedMainVidLocal = true;
            detectedAd = false;
          }
        } else if (pState === 1 && reportedCur > 0.25 && (hasBufferOrUnreported || isMainLongVideo)) {
          confirmedMainVidLocal = true;
          detectedAd = false;
        }

        if (detectedAd !== null && detectedAd !== adActiveRef.current) {
          adActiveRef.current = detectedAd;
          setIsAdPlaying(detectedAd);
          setStalledBlackScreen(false);
          if (stallTimerRef.current) { window.clearTimeout(stallTimerRef.current); stallTimerRef.current = null; }
          if (detectedAd) {
            _sessionHadAds = true;
            adEnteredAtLocal = nowMs;
            adPeakCurLocal = Math.max(0, reportedCur);
            adKnownDurLocal = reportedDur > 0 && reportedDur <= 120 ? reportedDur : 0;
            adLastInfoTickRef.current = nowMs;

            const targetVid = item.videoId;
            const safeSec = Math.max(0, Math.floor(lastMainTimeRef.current || resumeStartRef.current || 0));

            // INSTANT 0ms AD-FREE CACHE HIT -> bypass the ad immediately into Homa's native ad-free player!
            const cachedEntry = targetVid ? _adFreeStreamCache.get(targetVid) : undefined;
            const instantStream =
              (silentAdStreamRef.current && silentAdStreamRef.current.videoId === targetVid
                ? silentAdStreamRef.current
                : null) ||
              (cachedEntry && cachedEntry.exp > nowMs ? cachedEntry.stream : null) ||
              (targetVid ? getCachedAdFreeStream(targetVid, ytProxyUrl) : null);

            if (targetVid && instantStream && !relayFirstMode && !standbyRef.current) {
              resumeStartRef.current = safeSec;
              silentAdStreamRef.current = instantStream;
              adActiveRef.current = false;
              setIsAdPlaying(false);
              setIsAdPaused(false);
              setStalledBlackScreen(false);
              setStartupNeedsTap(false);
              setMediaPlaying(true);
              setForceRelayForVid(targetVid);
              return;
            }

            // Otherwise keep Ad #1 cleanly visible (NEVER hidden behind spinner, Skip Ad 100% clickable!)
            // while silently racing our Worker for a verified ad-free stream to kill the ad the instant it resolves!
            if (targetVid && !relayFirstMode && silentAdBypassVidRef.current !== targetVid && !standbyRef.current) {
              silentAdBypassVidRef.current = targetVid;
              prefetchAdFreeStream(targetVid, ytProxyUrl, item.playlistId)
                .then((resolved) => {
                  const hasPlayable = Boolean(resolved && (resolved.hlsUrl || resolved.videoUrl));
                  if (!resolved) return;
                  if (!hasPlayable) return;
                  _adFreeStreamCache.set(targetVid, { stream: resolved, exp: Date.now() + 4 * 60 * 1000 });
                  silentAdStreamRef.current = resolved;
                  if (
                    standbyRef.current ||
                    !adActiveRef.current ||
                    warmIframeVidRef.current !== targetVid
                  ) {
                    return;
                  }
                  const curSafe = Math.max(0, Math.floor(lastMainTimeRef.current || resumeStartRef.current || 0));
                  resumeStartRef.current = curSafe;
                  adActiveRef.current = false;
                  setIsAdPlaying(false);
                  setIsAdPaused(false);
                  setStalledBlackScreen(false);
                  setStartupNeedsTap(false);
                  setMediaPlaying(true);
                  setForceRelayForVid(targetVid);
                })
                .catch(() => {});
            }
          } else {
            adExitCooldownUntil = nowMs + 2600;
            adExitGraceUntilRef.current = nowMs + 2600;
            if (adPauseDebounceRef.current) { window.clearTimeout(adPauseDebounceRef.current); adPauseDebounceRef.current = null; }
            zeroLoadedAdTicks = 0;
            adEnteredAtLocal = 0;
            adPeakCurLocal = 0;
            adKnownDurLocal = 0;
            setIsAdPaused(false);
            setAdElapsedSec(0);
            setAdDurationSec(0);
            setStalledBlackScreen(false);
            setStartupNeedsTap(false);
            setMediaPlaying(true);
            // Ad just finished -> transition straight into main video WITH SOUND & zero Pause shield!
            if (!muted) {
              sendYtCommand("unMute");
              sendYtCommand("setVolume", [Math.round((mpVolume || 0.85) * 100)]);
            }
            sendYtCommand("playVideo");
            killYtNativeCaptions();
            window.setTimeout(killYtNativeCaptions, 500);
            if (confirmedMainVidLocal) {
              markRealVideoStarted();
            }
          }
        }

        if (adActiveRef.current) {
          stopBuffering();
          setStalledBlackScreen(false);
          setStartupNeedsTap(false);
          if (startupTapTimerRef.current) { window.clearTimeout(startupTapTimerRef.current); startupTapTimerRef.current = null; }
          if (autoplayFallbackTimerRef.current) { window.clearTimeout(autoplayFallbackTimerRef.current); autoplayFallbackTimerRef.current = null; }
          if (autoplayMuteDelayRef.current) { window.clearTimeout(autoplayMuteDelayRef.current); autoplayMuteDelayRef.current = null; }
          if (warmPlayTimerRef.current) { window.clearTimeout(warmPlayTimerRef.current); warmPlayTimerRef.current = null; }
          if (reportedCur >= 0) {
            if (reportedCur > adPeakCurLocal) adPeakCurLocal = reportedCur;
            adLastInfoTickRef.current = Date.now();
            setAdElapsedSec(Math.floor(reportedCur));
          }
          if (reportedDur > 0 && reportedDur <= 120) {
            adKnownDurLocal = reportedDur;
            setAdDurationSec(Math.ceil(reportedDur));
          }
          if (typeof info.playerState === "number") {
            stateRef.current = info.playerState;
            setYtPlayerState(info.playerState);
            if (info.playerState === 1) {
              if (adPauseDebounceRef.current) { window.clearTimeout(adPauseDebounceRef.current); adPauseDebounceRef.current = null; }
              setIsAdPaused(false);
              setMediaPlaying(true);
            } else if (info.playerState === 2 && !adPauseDebounceRef.current) {
              adPauseDebounceRef.current = window.setTimeout(() => {
                adPauseDebounceRef.current = null;
                if (adActiveRef.current && stateRef.current === 2) {
                  setIsAdPaused(true);
                  setMediaPlaying(false);
                }
              }, 1800);
            }
          }
          return;
        }

        if (reportedDur > 0) {
          durRef.current = reportedDur;
          if (reportedDur > maxMainDurRef.current) maxMainDurRef.current = reportedDur;
        }

        if (reportedCur >= 0) {
          // Ignore transient `0:00` jitter emitted by YouTube while seeking to `start=N` before real playback begins!
          const isTransientStartZero =
            !hasRealVideoStartedRef.current && resumeStartRef.current > 5 && reportedCur < 1 && pState !== 1;
          if (!isTransientStartZero) {
            const prevCur = curTimeRef.current;
            const delta = reportedCur - prevCur;
            curTimeRef.current = reportedCur;
            curTimeUpdatedAtRef.current = performance.now();
            if (hasRealVideoStartedRef.current && reportedCur > 1) {
              lastMainTimeRef.current = reportedCur;
            }

            // Confirm real playback IMMEDIATELY on frame #1 when state === 1 and NOT an ad (zero waiting for loadedFrac!)
            if (pState === 1 && !isShortAdDuration && !isZeroLoadedPreRollAd && !isUnstartedSlotAd && (hasBufferOrUnreported || reportedCur > 65)) {
              const validResumePos =
                resumeStartRef.current <= 5 || reportedCur >= Math.max(1, resumeStartRef.current - 3);
              const smoothAdvance =
                lastPlayingCurLocal >= 0 &&
                reportedCur > lastPlayingCurLocal + 0.05 &&
                reportedCur - lastPlayingCurLocal < 3.5;
              lastPlayingCurLocal = reportedCur;
              playingConfirmedTicks++;
              if (smoothAdvance || (validResumePos && reportedCur >= 0.05) || playingConfirmedTicks >= 1) {
                confirmedMainVidLocal = true;
                setStalledBlackScreen(false);
                markRealVideoStarted();
                stopBuffering();
                if (!mpPlayingRef.current) setMediaPlaying(true);
              }
            } else if (delta > 0.08 && delta < 2.2 && pState !== 2 && pState !== 0 && pState !== 5 && pState !== -1 && !isShortAdDuration && !isZeroLoadedPreRollAd && !isUnstartedSlotAd && hasBufferOrUnreported) {
              // Smooth real-time frame advance (0.08s..2.2s) even if playerState omitted on this tick
              confirmedMainVidLocal = true;
              setStalledBlackScreen(false);
              markRealVideoStarted();
              stateRef.current = 1;
              setYtPlayerState(1);
              stopBuffering();
              if (!mpPlayingRef.current) setMediaPlaying(true);
            }

            if (delta > 0.12 && delta < 3.5 && resumeWatchdogRef.current) {
              window.clearTimeout(resumeWatchdogRef.current);
              resumeWatchdogRef.current = null;
            }

            const a = loopARef.current;
            const b = loopBRef.current;
            if (a !== null && b !== null && b > a + 0.5 && reportedCur >= b) {
              sendYtCommand("seekTo", [a, true]);
            }

            // Auto-skip verified in-video SponsorBlock `"sponsor"` segments (never re-skips if user manually seeks back!)
            if (
              hasRealVideoStartedRef.current &&
              !adActiveRef.current &&
              sponsorSegmentsRef.current.length > 0 &&
              Date.now() - lastSeekAtRef.current > 2000
            ) {
              for (const seg of sponsorSegmentsRef.current) {
                const segKey = `${seg.start.toFixed(1)}_${seg.end.toFixed(1)}`;
                if (
                  reportedCur >= seg.start &&
                  reportedCur < seg.end - 0.8 &&
                  !skippedSponsorKeysRef.current.has(segKey)
                ) {
                  skippedSponsorKeysRef.current.add(segKey);
                  lastSeekAtRef.current = Date.now();
                  curTimeRef.current = seg.end;
                  sendYtCommand("seekTo", [seg.end, true]);
                  showOsdBadge("اسپانسر رد شد");
                  break;
                }
              }
            }

            const intSec = Math.floor(reportedCur);
            if ((hasRealVideoStartedRef.current || pState === 1) && intSec !== lastUiTickSecRef.current) {
              lastUiTickSecRef.current = intSec;
              setMediaProgress(reportedCur, durRef.current || itemDurationRef.current || 0);
            }

            const now = Date.now();
            const d = durRef.current || itemDurationRef.current || 0;
            if (hasRealVideoStartedRef.current && item.videoId && reportedCur >= 4.5 && lastSaveTs === 0) {
              lastSaveTs = now;
              recordVideoWatchProgress(item.videoId, reportedCur, d);
            } else if (hasRealVideoStartedRef.current && item.videoId && reportedCur > 1.5 && now - lastSaveTs > 45000) {
              lastSaveTs = now;
              recordVideoWatchProgress(item.videoId, reportedCur, d);
            }
          }
        }
        if (typeof info.playerState === "number" && info.playerState !== lastHandledStateLocal) {
          handleState(info.playerState);
        }
      }
    };

    const flushBeforeHide = () => {
      if (document.visibilityState === "hidden" && !adActiveRef.current && item.videoId && curTimeRef.current > 1.5) {
        const d = durRef.current || itemDurationRef.current || 0;
        recordVideoWatchProgress(item.videoId, curTimeRef.current, d);
      }
    };
    window.addEventListener("message", onMessage);
    document.addEventListener("visibilitychange", flushBeforeHide);
    return () => {
      window.clearInterval(handshakeTimer);
      if (autoplayFallbackTimerRef.current) { window.clearTimeout(autoplayFallbackTimerRef.current); autoplayFallbackTimerRef.current = null; }
          if (autoplayMuteDelayRef.current) { window.clearTimeout(autoplayMuteDelayRef.current); autoplayMuteDelayRef.current = null; }
          if (warmPlayTimerRef.current) { window.clearTimeout(warmPlayTimerRef.current); warmPlayTimerRef.current = null; }
      window.removeEventListener("message", onMessage);
      document.removeEventListener("visibilitychange", flushBeforeHide);
      if (!standbyRef.current && !adActiveRef.current && item.videoId && curTimeRef.current > 1.5) {
        const d = durRef.current || itemDurationRef.current || 0;
        recordVideoWatchProgress(item.videoId, curTimeRef.current, d);
      }
    };
  }, [useOfficialEmbed, item.videoId, reloadTick, iframeEpoch, pipActive]);

  // hls.js loads strictly on-demand when Relay HLS is active (0KB bandwidth stolen from initial video startup!)

  // Attach lazy-loaded hls.js ONLY when Relay HLS playback is active
  useEffect(() => {
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    const hlsUrl = ytStream?.hlsUrl;
    const videoEl = videoRef.current;
    if (!useHlsPlayback || !hlsUrl || !videoEl) return;

    let cancelled = false;
    const initHls = async () => {
      const { default: Hls } = await import("hls.js");
      if (cancelled) return;

      const curLockMode = qualityLockRef.current;
      const lockedHlsUrl = appendHlsQualityParam(hlsUrl, curLockMode);
      const targetH = qualityLockToMaxHeight(curLockMode);
      if (Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          capLevelToPlayerSize: curLockMode === "auto",
          startLevel: -1,
          startFragPrefetch: true,
          abrEwmaDefaultEstimate: curLockMode === "auto" ? 1200000 : 5000000,
          abrBandWidthFactor: 0.85,
          abrBandWidthUpFactor: 0.7,
          backBufferLength: 25,
          maxBufferLength: 18,
          maxMaxBufferLength: 40,
          maxBufferHole: 0.5,
        });
        hlsRef.current = hls;

        hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
          if (cancelled) return;
          const bestIdx = pickBestHlsLevelForTarget(data.levels || [], targetH);
          if (bestIdx >= 0) {
            hls.autoLevelCapping = bestIdx;
            if (curLockMode !== "auto") {
              hls.currentLevel = bestIdx;
              hls.nextLevel = bestIdx;
              hls.loadLevel = bestIdx;
            }
            const lv = (data.levels || [])[bestIdx];
            if (lv?.height) setCurrentQualityLabel(`${classifyResolutionTier(lv.width, lv.height)}p`);
          }

          if (resumeStartRef.current > 2) {
            try { videoEl.currentTime = resumeStartRef.current; } catch {}
          }
          tryPlayNativeEl(videoEl);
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
          setForceRelayForVid(null);
          setRelayBypassing(false);
          if (relayOriginErrorRef.current !== null) {
            setEmbedErrorCode(relayOriginErrorRef.current);
          } else {
            setYtStream((prev) =>
              prev ? { ...prev, source: "direct-embed", videoUrl: undefined, audioUrl: undefined, hlsUrl: undefined } : prev
            );
          }
        });

        hls.loadSource(lockedHlsUrl);
        hls.attachMedia(videoEl);
      } else if (videoEl.canPlayType("application/vnd.apple.mpegurl")) {
        videoEl.src = lockedHlsUrl;
        if (resumeStartRef.current > 2) {
          const onMeta = () => {
            try { videoEl.currentTime = resumeStartRef.current; } catch {}
            videoEl.removeEventListener("loadedmetadata", onMeta);
          };
          videoEl.addEventListener("loadedmetadata", onMeta);
        }
        tryPlayNativeEl(videoEl);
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
  }, [useHlsPlayback, ytStream?.hlsUrl, ytStream?.videoUrl, qualityLock]);

  const activeMediaEl = (): HTMLMediaElement | null => videoRef.current || audioRef.current;

  const tryPlayNativeEl = (el: HTMLMediaElement) => {
    const p = el.play();
    if (p && typeof p.catch === "function") {
      p.catch(() => {
        if (!el.muted) {
          el.muted = true;
          autoplayMutedFallbackRef.current = true;
          setAutoplayMutedFallback(true);
          el.play().catch(() => {});
        }
      });
    }
  };

  useEffect(() => {
    const el = activeMediaEl();
    const effMuted = Boolean(muted || autoplayMutedFallback);
    if (el) {
      el.muted = effMuted;
      el.volume = effMuted ? 0 : mpVolume;
      el.playbackRate = mpPlaybackRate;
      if (nativeSrc && mpPlaying && el.paused && el.readyState >= 2) {
        tryPlayNativeEl(el);
      }
    }
    if (useOfficialEmbed && ytBridgeReady && hasRealVideoStarted) {
      if (effMuted) {
        sendYtCommand("mute");
      } else {
        sendYtCommand("unMute");
        sendYtCommand("setVolume", [Math.round(mpVolume * 100)]);
      }
      sendYtCommand("setPlaybackRate", [Math.min(2, mpPlaybackRate)]);
    }
  }, [mpVolume, mpPlaybackRate, muted, autoplayMutedFallback, localUrl, ytStream, mpAudioOnly, selectedQualityUrl, useHlsPlayback, useOfficialEmbed, ytBridgeReady, hasRealVideoStarted]);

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
    setEmbedErrorCode(null);
    setErrorMsg("");
    captionsDiscoveryDoneVidRef.current = "";
    captionsInflightRef.current = null;
    setCaptionsFetched(false);
    setReloadTick((t) => t + 1);
  }, [reloadNonce]);

  // 100% Guaranteed Autoplay Watchdog (NEVER shows a startup Play icon — automatically guarantees playback on ALL browsers!):
  useEffect(() => {
    if (standby || !useOfficialEmbed || !ytIframeLoaded || hasRealVideoStarted || isAdPlaying || embedErrorCode !== null || pipActive || relayBypassing || loading || altEmbedMirrorIdx >= 0) {
      setStalledBlackScreen(false);
      if (stallTimerRef.current) {
        window.clearTimeout(stallTimerRef.current);
        stallTimerRef.current = null;
      }
      return;
    }

    if (!ytBridgeReady) {
      // If bridge hasn't fired within 5.5s on a non-muted embed, reload ONCE with explicit `autoplay=1&mute=1`!
      const bridgeMutedRetryId = !mutedReloadTriedRef.current
        ? window.setTimeout(() => {
            if (!standbyRef.current && !hasRealVideoStartedRef.current && !adActiveRef.current && !ytBridgeReadyRef.current && stateRef.current !== 1) {
              mutedReloadTriedRef.current = true;
              embedStartedMutedRef.current = true;
              if (!muted) {
                autoplayMutedFallbackRef.current = true;
                setAutoplayMutedFallback(true);
              }
              setForceMutedEmbed(true);
              setIframeEpoch((e) => e + 1);
            }
          }, 5500)
        : null;
      stallTimerRef.current = window.setTimeout(() => {
        if (!hasRealVideoStartedRef.current && !adActiveRef.current && !ytBridgeReadyRef.current && stateRef.current !== 1) {
          setStalledBlackScreen(true);
        }
      }, 22000);
      return () => {
        if (bridgeMutedRetryId) window.clearTimeout(bridgeMutedRetryId);
        if (stallTimerRef.current) {
          window.clearTimeout(stallTimerRef.current);
          stallTimerRef.current = null;
        }
      };
    }

    // Stage 1 (t=450ms): Kick off smart autoplay nudge (auto-switches to muted if unmuted is rejected!)
    const nudgeId = window.setTimeout(() => {
      const recentlyProgressed = Date.now() - lastMediaProgressAtRef.current < 3500;
      if (!standbyRef.current && !userExplicitlyPausedRef.current && !hasRealVideoStartedRef.current && !adActiveRef.current && !recentlyProgressed && (stateRef.current === -1 || stateRef.current === 5 || stateRef.current === 2)) {
        triggerStaggeredMutedAutoplay();

        // Stage 2 (t=1800ms after nudge): If STILL idle (`-1`/`5`/`2`), force URL-level `autoplay=1&mute=1&playsinline=1` once!
        if (startupTapTimerRef.current) window.clearTimeout(startupTapTimerRef.current);
        startupTapTimerRef.current = window.setTimeout(() => {
          startupTapTimerRef.current = null;
          const stillActive = Date.now() - lastMediaProgressAtRef.current < 4000;
          if (!standbyRef.current && !userExplicitlyPausedRef.current && !hasRealVideoStartedRef.current && !adActiveRef.current && !stillActive && stateRef.current !== 1 && stateRef.current !== 3) {
            if (!mutedReloadTriedRef.current) {
              mutedReloadTriedRef.current = true;
              embedStartedMutedRef.current = true;
              if (!muted) {
                autoplayMutedFallbackRef.current = true;
                setAutoplayMutedFallback(true);
              }
              setForceMutedEmbed(true);
              setIframeEpoch((e) => e + 1);
            } else {
              sendYtCommand("mute");
              sendYtCommand("playVideo");
            }
          }
        }, 1800);
      }
    }, 450);

    // Stage 3: Gentle periodic muted-play nudge while waiting for slow networks (stops as soon as video starts!)
    let retryTicks = 0;
    const autoNudgeLoop = window.setInterval(() => {
      if (standbyRef.current || userExplicitlyPausedRef.current || hasRealVideoStartedRef.current || adActiveRef.current || ++retryTicks > 6) {
        window.clearInterval(autoNudgeLoop);
        return;
      }
      if (stateRef.current !== 1 && stateRef.current !== 3) {
        embedStartedMutedRef.current = true;
        if (!muted) {
          autoplayMutedFallbackRef.current = true;
          setAutoplayMutedFallback(true);
        }
        sendYtCommand("mute");
        sendYtCommand("playVideo");
      }
    }, 1800);

    // Only show network recovery screen if completely dead with ZERO progress for 26s (never a Play icon!)
    stallTimerRef.current = window.setTimeout(() => {
      const recentlyProgressed = Date.now() - lastMediaProgressAtRef.current < 5000;
      if (!standbyRef.current && !hasRealVideoStartedRef.current && !adActiveRef.current && !recentlyProgressed && stateRef.current !== 1 && stateRef.current !== 3) {
        setStalledBlackScreen(true);
      }
    }, 26000);

    return () => {
      window.clearTimeout(nudgeId);
      window.clearInterval(autoNudgeLoop);
      if (startupTapTimerRef.current) { window.clearTimeout(startupTapTimerRef.current); startupTapTimerRef.current = null; }
      if (stallTimerRef.current) {
        window.clearTimeout(stallTimerRef.current);
        stallTimerRef.current = null;
      }
    };
  }, [standby, useOfficialEmbed, ytIframeLoaded, ytBridgeReady, hasRealVideoStarted, isAdPlaying, embedErrorCode, pipActive, relayBypassing, loading, altEmbedMirrorIdx, item.videoId, reloadTick, iframeEpoch]);

  // Keep modern Homa PiP window synced smoothly via warm `sb-pip-load` (ZERO popup reload flash!)
  useEffect(() => {
    const pipWin = pipWindowRef.current;
    if (!pipWin || pipWin.closed || !item.videoId) return;
    pipWin.document.title = `${item.title || "پخش شناور"} · هَما`;
    const pipIframe = pipWin.document.getElementById("sb-pip-iframe") as HTMLIFrameElement | null;
    if (pipIframe?.contentWindow) {
      try {
        pipIframe.contentWindow.postMessage(
          { type: "sb-pip-load", videoId: item.videoId, title: item.title || "", startSec: 0 },
          "*"
        );
      } catch {
        pipIframe.src = buildSameOriginPipUrl(item.videoId, item.playlistId, 0, item.title || "");
      }
    }
  }, [item.videoId, item.title]);

  const effectiveFullscreen = isFullscreen || pseudoFullscreen;
  const forceLandscapeCss = effectiveFullscreen && isPortraitViewport;

  const toggleFsFillMode = () => {
    setFsFillMode((prev) => {
      const next = prev === "ambient" ? "fill" : "ambient";
      try { localStorage.setItem("sb_yt_fs_fill_v5", next); } catch {}
      showOsdBadge(next === "fill" ? "پر کردن کامل ویوپرت (بدون برش)" : "نسبت اصلی ۱۶:۹ (بدون برش)");
      return next;
    });
  };

  // Track exact unrotated stage layout dimensions (`clientWidth` × `clientHeight`) for 0px-crop full-viewport fill!
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const syncSize = () => {
      const w = el.clientWidth || 0;
      const h = el.clientHeight || 0;
      if (w > 0 && h > 0) {
        setStageSize((prev) => (Math.abs(prev.w - w) > 1 || Math.abs(prev.h - h) > 1 ? { w, h } : prev));
      }
    };
    syncSize();
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(syncSize);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", syncSize);
    return () => window.removeEventListener("resize", syncSize);
  }, [standby, effectiveFullscreen, theaterMode, forceLandscapeCss]);

  useEffect(() => {
    const updateViewportMetrics = () => {
      setIsPortraitViewport(window.innerHeight > window.innerWidth);
      setIsCompactViewport(window.innerWidth < 640);
    };
    const onFsChange = () => {
      const fsEl =
        document.fullscreenElement ||
        (document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement;
      const active = Boolean(fsEl && playerContainerRef.current && fsEl === playerContainerRef.current);
      setIsFullscreen(active);
      if (!active) {
        const orient = (screen as Screen & { orientation?: { unlock?: () => void } }).orientation;
        try { orient?.unlock?.(); } catch {}
      }
      updateViewportMetrics();
      bumpHud();
    };
    window.addEventListener("resize", updateViewportMetrics);
    window.addEventListener("orientationchange", updateViewportMetrics);
    document.addEventListener("fullscreenchange", onFsChange);
    document.addEventListener("webkitfullscreenchange", onFsChange as EventListener);
    return () => {
      window.removeEventListener("resize", updateViewportMetrics);
      window.removeEventListener("orientationchange", updateViewportMetrics);
      document.removeEventListener("fullscreenchange", onFsChange);
      document.removeEventListener("webkitfullscreenchange", onFsChange as EventListener);
      if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
      if (clickTimerRef.current) window.clearTimeout(clickTimerRef.current);
      if (resumeWatchdogRef.current) window.clearTimeout(resumeWatchdogRef.current);
      if (adRecoveryTimerRef.current) window.clearTimeout(adRecoveryTimerRef.current);
      if (osdTimerRef.current) window.clearTimeout(osdTimerRef.current);
      if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
      if (stallTimerRef.current) window.clearTimeout(stallTimerRef.current);
      if (bufferingDelayRef.current) window.clearTimeout(bufferingDelayRef.current);
      if (bufferingSafetyRef.current) window.clearTimeout(bufferingSafetyRef.current);
      if (autoplayFallbackTimerRef.current) window.clearTimeout(autoplayFallbackTimerRef.current);
      if (startupTapTimerRef.current) window.clearTimeout(startupTapTimerRef.current);
      if (bufUnstickTimerRef.current) window.clearTimeout(bufUnstickTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!pseudoFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [pseudoFullscreen]);

  const toggleContainerFullscreen = async () => {
    const el = playerContainerRef.current as (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> }) | null;
    if (!el) return;
    const orient = (screen as Screen & { orientation?: { lock?: (o: string) => Promise<void>; unlock?: () => void } }).orientation;
    const fsEl =
      document.fullscreenElement ||
      (document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement;

    if (fsEl || pseudoFullscreen) {
      setPseudoFullscreen(false);
      try {
        if (fsEl) {
          if (document.exitFullscreen) await document.exitFullscreen();
          else await (document as Document & { webkitExitFullscreen?: () => Promise<void> }).webkitExitFullscreen?.();
        }
      } catch {}
      try { orient?.unlock?.(); } catch {}
      return;
    }

    let enteredNative = false;
    try {
      if (el.requestFullscreen) {
        await el.requestFullscreen();
        enteredNative = true;
      } else if (el.webkitRequestFullscreen) {
        await el.webkitRequestFullscreen();
        enteredNative = true;
      }
    } catch {
      enteredNative = false;
    }

    if (enteredNative) {
      try {
        await orient?.lock?.("landscape");
      } catch {}
    } else {
      setPseudoFullscreen(true);
      try { await orient?.lock?.("landscape"); } catch {}
    }
    setIsPortraitViewport(window.innerHeight > window.innerWidth);
    bumpHud();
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
    const winCtx = activeRawCuesForWindowRef.current;
    if (
      winCtx &&
      subtitlesEnabled &&
      !nativeCaptionFallbackRef.current &&
      winCtx.vid === (item.videoId || "local") &&
      winCtx.cues.length > 140 &&
      Math.abs(clamped - winCtx.lastWinSec) > 210
    ) {
      winCtx.lastWinSec = clamped;
      const seekJobId = ++subTransJobIdRef.current;
      void translateSubtitleCuesProgressively(winCtx.cues, winCtx.targetLang, ytProxyUrl, {
        sourceCode: winCtx.sourceCode,
        cacheKey: winCtx.cacheTag,
        priorityTimeSec: clamped,
        maxBatches: 5,
        isCancelled: () => subTransJobIdRef.current !== seekJobId,
        onProgress: (partialTranslated, cleanOrig, done) => {
          if (subTransJobIdRef.current !== seekJobId) return;
          setSubtitleCues(partialTranslated.filter((c) => Boolean(c.text.trim())));
          setOriginalSubtitleCues(winCtx.origCues.length ? winCtx.origCues : cleanOrig);
          if (done) setSubTranslatingBg(false);
        },
      });
    }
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
      if (mpPlayingRef.current) startBuffering(5000);
      curTimeUpdatedAtRef.current = performance.now();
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

  const togglePlay = () => {
    const el = activeMediaEl();
    if (el) {
      if (el.paused) {
        if (el.readyState < 3) startBuffering(9000);
        el.play().catch(() => stopBuffering());
        setMediaPlaying(true);
        bumpHud(4500);
      } else {
        stopBuffering();
        el.pause();
        setMediaPlaying(false);
        setHudVisible(true);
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
      const isCurrentlyPlaying =
        stateRef.current === 1 ||
        (hasRealVideoStartedRef.current && mpPlayingRef.current && stateRef.current !== 2 && stateRef.current !== 0);
      if (isCurrentlyPlaying) {
        userExplicitlyPausedRef.current = true;
        stopBuffering();
        stateRef.current = 2;
        setYtPlayerState(2);
        sendYtCommand("pauseVideo");
        setMediaPlaying(false);
        setHudVisible(true);
      } else {
        userExplicitlyPausedRef.current = false;
        // Gentle 300ms delay: instant resume never flashes a spinner; real network buffering shows clean ring smoothly
        startBuffering(12000, 300);
        sendYtCommand("playVideo");
        setMediaPlaying(true);
        bumpHud(4500);
      }
    }
  };

  const handleStagePointerDown = (e?: React.PointerEvent<HTMLElement>) => {
    if (e?.pointerType) {
      lastPointerTypeRef.current = e.pointerType;
      if (e.pointerType === "touch") lastTouchAtRef.current = Date.now();
    }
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
    const isTouchInput =
      lastPointerTypeRef.current === "touch" ||
      (typeof window !== "undefined" && Boolean(window.matchMedia?.("(pointer: coarse)").matches));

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
      // If video autoplayed muted due to browser policy, 1st click/tap ANYWHERE immediately restores full sound WITHOUT pausing!
      if (autoplayMutedFallbackRef.current) {
        userUnlockedAudioRef.current = true; _sessionUserUnlockedAudio = true; iframeAudioUnlockedRef.current = true; embedStartedMutedRef.current = false; autoplayMutedFallbackRef.current = false;
        setAutoplayMutedFallback(false);
        setMuted(false);
        const elNow = activeMediaEl();
        if (elNow) {
          elNow.muted = false;
          elNow.volume = mpVolume || 0.85;
          elNow.play().catch(() => {});
        } else {
          sendYtCommand("unMute");
          sendYtCommand("setVolume", [Math.round((mpVolume || 0.85) * 100)]);
          sendYtCommand("playVideo");
        }
        setMediaPlaying(true);
        bumpHud(4500);
        return;
      }
      // On touch devices: single tap toggles HUD (stays 4.5s) without pausing!
      if (isTouchInput) {
        if (hudVisibleRef.current && mpPlayingRef.current) {
          if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
          setHudVisible(false);
        } else {
          bumpHud(4500);
        }
        return;
      }
      togglePlay();
    }, 200);
  };

  // =========================================================================
  // Helper: Optional OS Document PiP over other desktop apps (used ONLY when explicitly requested via button in Floating PiP!)
  const openOsDocumentPip = async () => {
    const startSec = Math.floor(getCurrentSec());
    const startDur = getDurationSec();

    if (pipWindowRef.current && !pipWindowRef.current.closed) {
      pipWindowRef.current.close();
      pipWindowRef.current = null;
      setPipActive(false);
      return;
    }

    if (window.documentPictureInPicture?.requestWindow && item.videoId) {
      try {
        if (effectiveFullscreen) await toggleContainerFullscreen();
        if (floatingPip) onCloseFloatingPip?.();

        const SIZE_PRESETS: Array<[number, number]> = [
          [320, 180],
          [440, 248],
          [600, 338],
          [768, 432],
        ];
        let savedW = 440;
        let savedH = 248;
        try {
          const raw = JSON.parse(localStorage.getItem("homa_pip_size_v1") || "null") as { w?: number; h?: number } | null;
          if (raw?.w && raw?.h && raw.w >= 260 && raw.w <= 960 && raw.h >= 150 && raw.h <= 560) {
            savedW = Math.round(raw.w);
            savedH = Math.round(raw.h);
          }
        } catch {}

        const pipWin = await window.documentPictureInPicture.requestWindow({
          width: savedW,
          height: savedH,
          disallowReturnToOpener: true,
        });
        pipWindowRef.current = pipWin;
        resumeStartRef.current = startSec;
        setPipActive(true);
        if (videoRef.current && !videoRef.current.paused) {
          try { videoRef.current.pause(); } catch {}
        } else {
          sendYtCommand("pauseVideo");
        }

        const doc = pipWin.document;
        doc.title = `${item.title || "پخش شناور"} · هَما`;
        doc.documentElement.style.cssText = "margin:0;padding:0;width:100%;height:100%;background:#000;overflow:hidden;";
        doc.body.style.cssText = "margin:0;padding:0;width:100vw;height:100vh;background:#000;overflow:hidden;";

        let lastPipSec = startSec;
        let lastPipDur = startDur;
        let lastPipSave = 0;

        const onPipResize = () => {
          const w = Math.round(pipWin.innerWidth || 0);
          const h = Math.round(pipWin.innerHeight || 0);
          if (w >= 260 && h >= 150) {
            try { localStorage.setItem("homa_pip_size_v1", JSON.stringify({ w, h })); } catch {}
          }
        };
        pipWin.addEventListener("resize", onPipResize);

        const onPipMsg = (ev: MessageEvent) => {
          const d = ev.data as { type?: string; videoId?: string; currentTime?: number; duration?: number; delta?: number } | null;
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
          } else if (d.type === "sb-pip-resize" && typeof d.delta === "number") {
            const curW = pipWin.innerWidth || savedW;
            let bestIdx = 1;
            let minDiff = 99999;
            SIZE_PRESETS.forEach(([pw], i) => {
              const diff = Math.abs(pw - curW);
              if (diff < minDiff) { minDiff = diff; bestIdx = i; }
            });
            const nextIdx = Math.max(0, Math.min(SIZE_PRESETS.length - 1, bestIdx + (d.delta > 0 ? 1 : -1)));
            const [tw, th] = SIZE_PRESETS[nextIdx];
            const chromeW = Math.max(0, (pipWin.outerWidth || tw) - (pipWin.innerWidth || tw));
            const chromeH = Math.max(0, (pipWin.outerHeight || th) - (pipWin.innerHeight || th));
            try {
              pipWin.resizeTo(tw + chromeW, th + chromeH);
              localStorage.setItem("homa_pip_size_v1", JSON.stringify({ w: tw, h: th }));
            } catch {}
          } else if (d.type === "sb-pip-next") {
            if (onNextRef.current) onNextRef.current();
            else playNextMedia();
          } else if (d.type === "sb-pip-prev") {
            if (onPrevRef.current) onPrevRef.current();
            else playPrevMedia();
          } else if (d.type === "sb-pip-restore" || d.type === "sb-pip-close") {
            if (typeof d.currentTime === "number" && d.currentTime > 0) {
              lastPipSec = d.currentTime;
              resumeStartRef.current = Math.floor(d.currentTime);
            }
            if (d.type === "sb-pip-restore") {
              try { window.focus(); } catch {}
            }
            try { pipWin.close(); } catch {}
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
        iframe.src = buildSameOriginPipUrl(item.videoId, item.playlistId, startSec, item.title || "");
        iframe.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
        iframe.referrerPolicy = "strict-origin-when-cross-origin";
        iframe.style.cssText = "width:100%;height:100%;border:0;display:block;overflow:hidden;";
        doc.body.appendChild(iframe);

        pipWin.addEventListener("pagehide", () => {
          pipWin.removeEventListener("resize", onPipResize);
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
      window.open(
        buildSameOriginPipUrl(item.videoId, item.playlistId, startSec, item.title || ""),
        "homa_yt_pip",
        "popup=yes,width=440,height=248,resizable=yes"
      );
    }
  };

  // ALWAYS-ON-TOP OS-LEVEL RESIZABLE HOMA PiP (floats over ALL browser tabs & ALL desktop programs!):
  // 1A) Already playing native `<video>` -> Frameless Zero-Top-Bar Rounded Resizable OS Video PiP (stays over ALL apps!)
  // 1B) Direct stream in RAM (or resolves within 900ms) -> Promote to `<video>` + Frameless Zero-Top-Bar OS Video PiP!
  // 2)  Restricted YouTube Embed (no direct stream) -> OS Always-on-Top Resizable Document PiP (`openOsDocumentPip`)
  //     with custom Homa player UI, edge-drag resize + `−`/`+` buttons, Prev/Next/Close (stays over ALL apps & tabs!)
  // 3)  Browsers without OS PiP (Mobile / Firefox) -> Resizable & Draggable In-App Floating Homa PiP
  const handleInstantPiP = async () => {
    if (pipWindowRef.current && !pipWindowRef.current.closed) {
      pipWindowRef.current.close();
      pipWindowRef.current = null;
      setPipActive(false);
      return;
    }

    if (document.pictureInPictureElement) {
      try { await document.exitPictureInPicture(); } catch {}
      setPipActive(false);
      return;
    }

    if (floatingPip) {
      onCloseFloatingPip?.();
    }

    // Priority 1A: Already playing native `<video>` -> Frameless Zero-Top-Bar Always-On-Top OS Video PiP!
    if (videoRef.current && document.pictureInPictureEnabled && !useOfficialEmbed) {
      try {
        if ("mediaSession" in navigator) {
          try {
            navigator.mediaSession.metadata = new MediaMetadata({
              title: item.title || "هَما",
              artist: item.channel || "هَما",
              artwork: posterThumb ? [{ src: posterThumb, sizes: "480x360", type: "image/jpeg" }] : [],
            });
            navigator.mediaSession.setActionHandler("previoustrack", () => {
              if (onPrevRef.current) onPrevRef.current();
              else playPrevMedia();
            });
            navigator.mediaSession.setActionHandler("nexttrack", () => {
              if (onNextRef.current) onNextRef.current();
              else playNextMedia();
            });
            navigator.mediaSession.setActionHandler("play", () => { videoRef.current?.play().catch(() => {}); });
            navigator.mediaSession.setActionHandler("pause", () => { videoRef.current?.pause(); });
          } catch {}
        }
        await videoRef.current.requestPictureInPicture();
        setPipActive(true);
        videoRef.current.addEventListener("leavepictureinpicture", () => setPipActive(false), { once: true });
        return;
      } catch {}
    }

    // Priority 1B: Currently on YouTube Embed -> try RAM cache or fast 900ms race for direct `<video>` stream
    // so we can launch Frameless Zero-Top-Bar OS Video PiP over ALL desktop apps!
    if (useOfficialEmbed && item.videoId && document.pictureInPictureEnabled) {
      const vid = item.videoId;
      const localC = _adFreeStreamCache.get(vid);
      let warmStream: ResolvedYouTubeStream | null =
        (silentAdStreamRef.current && silentAdStreamRef.current.videoId === vid ? silentAdStreamRef.current : null) ||
        (localC && localC.exp > Date.now() ? localC.stream : null) ||
        getCachedAdFreeStream(vid, ytProxyUrl);

      if (!warmStream) {
        try {
          warmStream = await Promise.race([
            prefetchAdFreeStream(vid, ytProxyUrl, item.playlistId),
            new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 900)),
          ]);
        } catch {
          warmStream = null;
        }
      }

      if (warmStream && (warmStream.hlsUrl || warmStream.videoUrl)) {
        const startSec = Math.floor(getCurrentSec());
        resumeStartRef.current = startSec;
        silentAdStreamRef.current = warmStream;
        _adFreeStreamCache.set(vid, { stream: warmStream, exp: Date.now() + 5 * 60 * 1000 });
        pendingNativePipRef.current = true;
        sendYtCommand("pauseVideo");
        setForceRelayForVid(vid);
        // If native `<video>` metadata takes > 1.8s, fall back cleanly to OS Always-on-Top Document PiP (still inside 5s gesture!)
        window.setTimeout(() => {
          if (pendingNativePipRef.current) {
            pendingNativePipRef.current = false;
            if (!document.pictureInPictureElement && !(pipWindowRef.current && !pipWindowRef.current.closed)) {
              void openOsDocumentPip();
            }
          }
        }, 1800);
        return;
      }
    }

    // Priority 2: OS-Level Always-on-Top Resizable Document PiP (floats over ALL other programs & tabs!)
    if (window.documentPictureInPicture?.requestWindow && item.videoId) {
      await openOsDocumentPip();
      return;
    }

    // Priority 3: Resizable & Draggable In-App Floating Homa PiP (Firefox / Safari / Mobile fallback)
    if (onToggleFloatingPip) {
      if (effectiveFullscreen) {
        await toggleContainerFullscreen();
      }
      onToggleFloatingPip();
      return;
    }

    await openOsDocumentPip();
  };

  // Unified Subtitle Toggle: cleanly turns CC off OR triggers the single unified discovery/fallback pipeline (ZERO race!)
  const handleToggleCC = () => {
    if (subtitlesEnabled) {
      nativeCaptionFallbackRef.current = false;
      setNativeCaptionFallback(false);
      setForceNativeCaptions(false);
      killYtNativeCaptions(true);
      updateSubtitlesEnabled(false);
      return;
    }
    killYtNativeCaptions(true);
    captionsDiscoveryDoneVidRef.current = "";
    updateSubtitlesEnabled(true);
    setLocalSubNonce((n) => n + 1);
  };

  // Only unclip iframe during an active/paused ad or manual mode — ZERO startup resize = ZERO black screen!
  const adPassThrough = Boolean(useOfficialEmbed && isAdPlaying && ytPlayerState === 1 && !isAdPaused);
  // Only unclip the bottom-right Skip Ad hitbox once a real playing ad reaches Skip readiness (>=4s)!
  const adSkipInteractive = Boolean(adPassThrough && adElapsedSec >= 5);

  useEffect(() => {
    if (compact || standby) return;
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
      if (e.key === "Escape" && pseudoFullscreen) {
        e.preventDefault();
        toggleContainerFullscreen();
        return;
      }
      if (e.key === "Escape" && floatingPip && !effectiveFullscreen) {
        e.preventDefault();
        onCloseFloatingPip?.();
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
  }, [compact, standby, floatingPip, effectiveFullscreen, hasControllablePlayer, adPassThrough, isAdPaused, isAdPlaying, boost2xActive, shortcutsOpen, mpVolume, mpPlaybackRate, useOfficialEmbed, onToggleTheater, subtitleTracks, subtitlesEnabled, selectedSubCode, captionsFetched]);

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

    // Auto-skip verified in-video SponsorBlock `"sponsor"` segments on native ad-free player too!
    if (sponsorSegmentsRef.current.length > 0 && Date.now() - lastSeekAtRef.current > 2000) {
      for (const seg of sponsorSegmentsRef.current) {
        const segKey = `${seg.start.toFixed(1)}_${seg.end.toFixed(1)}`;
        if (cur >= seg.start && cur < seg.end - 0.8 && !skippedSponsorKeysRef.current.has(segKey)) {
          skippedSponsorKeysRef.current.add(segKey);
          lastSeekAtRef.current = Date.now();
          el.currentTime = seg.end;
          showOsdBadge("اسپانسر رد شد");
          break;
        }
      }
    }

    const intSec = Math.floor(cur);
    if (intSec !== lastUiTickSecRef.current) {
      lastUiTickSecRef.current = intSec;
      setMediaProgress(cur, dur);
      try {
        if ("mediaSession" in navigator) {
          navigator.mediaSession.setActionHandler("previoustrack", () => {
            if (onPrevRef.current) onPrevRef.current();
            else playPrevMedia();
          });
          navigator.mediaSession.setActionHandler("nexttrack", () => {
            if (onNextRef.current) onNextRef.current();
            else playNextMedia();
          });
          if (typeof navigator.mediaSession.setPositionState === "function" && Number.isFinite(dur) && dur > 0) {
            navigator.mediaSession.setPositionState({
              duration: dur,
              playbackRate: el.playbackRate || 1,
              position: Math.min(dur, Math.max(0, cur)),
            });
          }
        }
      } catch {}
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

  // Unclip & hand full click access to YouTube whenever an Ad is playing, manual Skip-Ad mode is on,
  // or before the real main video has confirmed playback (protects pre-roll Skip Ad 100%!)

  // Sleek Homa Startup Curtain (NEVER drops until real video frame #1 or a verified moving ad is playing — ZERO YouTube red Play button!):
  const showStartupCurtain = Boolean(
    useOfficialEmbed &&
      !hasRealVideoStarted &&
      !adPassThrough &&
      !embedErrorCode &&
      !pipActive &&
      !errorMsg
  );

  // Direct native iframe touch/click ONLY when a real playing ad has reached Skip-Ad readiness (>=4s)
  const allowDirectIframeAccess = Boolean(
    useOfficialEmbed && adSkipInteractive
  );

  // Gesture layer activates immediately once real main video is playing (blocks hover from waking YouTube's UI!)
  const enableEmbedGestureLayer = Boolean(
    useOfficialEmbed && hasRealVideoStarted && !adPassThrough && !embedErrorCode && !pipActive
  );

  // Sleek Cinema Pause Shield masks YouTube's pause overlay, end shelf & cued state 100% of the time!
  const showEmbedPauseShield = Boolean(
    useOfficialEmbed &&
      hasRealVideoStarted &&
      (!mpPlaying || ytPlayerState === 0 || (ytPlayerState === 2 && userExplicitlyPausedRef.current)) &&
      !adPassThrough &&
      !pipActive &&
      !embedErrorCode &&
      autoNextCountdown === null
  );

  // Cinema HUD activates seamlessly once main video is playing on Embed (or immediately on Native/Relay)
  const showCinemaHud = Boolean(
    hasControllablePlayer &&
      (!useOfficialEmbed || hasRealVideoStarted) &&
      !adPassThrough &&
      !pipActive &&
      !embedErrorCode &&
      !errorMsg
  );

  // Lightweight, truthful loader (ONLY during iframe fetch, Relay/Local load, or genuine buffering)
  const showVisualLoader = Boolean(
    !embedErrorCode &&
      !pipActive &&
      !errorMsg &&
      !isAdPlaying &&
      !stalledBlackScreen &&
      (loading || isBuffering || (useOfficialEmbed && !ytIframeLoaded) || (useOfficialEmbed && ytPlayerState === 3))
  );
  const showTopShimmer = Boolean(showVisualLoader || (showStartupCurtain && !startupNeedsTap && !stalledBlackScreen));
  const showMidBufferingRing = Boolean(showVisualLoader && !showStartupCurtain);
  // ZERO-CROP Embed Video Frame Geometry:
  // - Always sizes the inner clip box to exact 16:9 (`fitW × fitH`) so YouTube's `-180px` vertical chrome clip crops 0px of video!
  // - In `fill` mode, scales that exact uncropped 16:9 frame to `stageSize.w × stageSize.h` (fills 100% of viewport with 0px crop!)
  // - Startup Curtain, Subtitles & HUD sit OUTSIDE this scaled box so UI elements remain 100% crisp & unstretched!
  const embedIframeFrameStyle = useMemo<React.CSSProperties>(() => {
    if (floatingPip && !effectiveFullscreen) {
      return { position: "relative", width: "100%", height: "100%" };
    }
    const sw = stageSize.w;
    const sh = stageSize.h;
    if (effectiveFullscreen) {
      if (sw > 0 && sh > 0) {
        const fitW = Math.min(sw, (sh * 16) / 9);
        const fitH = Math.min(sh, (sw * 9) / 16);
        if (fsFillMode === "fill") {
          const sx = fitW > 0 ? sw / fitW : 1;
          const sy = fitH > 0 ? sh / fitH : 1;
          if (Math.abs(sx - 1) <= 0.012 && Math.abs(sy - 1) <= 0.012) {
            return { position: "relative", width: "100%", height: "100%" };
          }
          return {
            position: "relative",
            width: `${Math.round(fitW)}px`,
            height: `${Math.round(fitH)}px`,
            transform: `scale(${sx.toFixed(5)}, ${sy.toFixed(5)})`,
            transformOrigin: "center center",
          };
        }
        return { position: "relative", width: `${fitW}px`, height: `${fitH}px` };
      }
      return {
        position: "relative",
        width: "min(100cqw, calc(100cqh * 16 / 9))",
        height: "min(100cqh, calc(100cqw * 9 / 16))",
      };
    }
    if (theaterMode) {
      if (sw > 0 && sh > 0) {
        const fitW = Math.min(sw, (sh * 16) / 9);
        const fitH = Math.min(sh, (sw * 9) / 16);
        return { position: "relative", width: `${fitW}px`, height: `${fitH}px` };
      }
      return {
        position: "relative",
        width: "min(100cqw, calc(100cqh * 16 / 9))",
        height: "min(100cqh, calc(100cqw * 9 / 16))",
      };
    }
    return { position: "relative", width: "100%", height: "100%" };
  }, [floatingPip, effectiveFullscreen, theaterMode, fsFillMode, stageSize.w, stageSize.h]);

  const ccAnyActive = subtitlesEnabled;

  return (
    <div
      ref={playerContainerRef}
      onMouseMove={handleMouseMove}
      onPointerDown={floatingPip && !effectiveFullscreen ? handlePipDragStart : undefined}
      onMouseLeave={() => {
        // NEVER let synthetic mobile touch `mouseleave` hide controls immediately!
        if (lastPointerTypeRef.current === "touch" || Date.now() - lastTouchAtRef.current < 1500) return;
        if (mpPlaying && !settingsOpen && !quickNoteOpen && !isScrubbing) setHudVisible(false);
      }}
      style={
        floatingPip && !effectiveFullscreen
          ? {
              width: `min(${pipWidth}px, calc(100vw - 24px))`,
              transform: `translate3d(${pipOffset.x}px, ${pipOffset.y}px, 0)`,
              isolation: "isolate",
            }
          : undefined
      }
      className={clsx(
        "sb-player-shell group/pip select-none bg-black overflow-hidden",
        floatingPip && !effectiveFullscreen
          ? "fixed bottom-5 left-5 z-[75] aspect-video rounded-[16px] ring-1 ring-white/15 shadow-[0_22px_60px_rgba(0,0,0,0.82)] cursor-grab active:cursor-grabbing"
          : clsx(
              "relative rounded-2xl border border-line shadow-xl",
              forceLandscapeCss
                ? "sb-player-shell-force-landscape"
                : pseudoFullscreen
                ? "sb-player-shell-pseudo-fs"
                : isFullscreen
                ? "w-screen h-screen rounded-none border-0"
                : compact
                ? "min-h-[180px]"
                : theaterMode
                ? "aspect-video max-h-[78vh] w-full"
                : "aspect-video w-full"
            )
      )}
    >
      {/* FULL-VIEWPORT VIDEO STAGE */}
      <div
        ref={stageRef}
        style={
          floatingPip && !effectiveFullscreen
            ? { clipPath: "inset(0 round 16px)", WebkitClipPath: "inset(0 round 16px)" }
            : undefined
        }
        className={clsx(
          "absolute inset-0 flex items-center justify-center bg-black overflow-hidden",
          floatingPip && !effectiveFullscreen && "rounded-[16px]",
          (effectiveFullscreen || theaterMode) && "sb-player-stage-cq"
        )}
      >
        {/* Cinema Ambient Edge Fill in Fullscreen: fills ultrawide 20:9 side areas smoothly with the video's natural tones — ZERO black bars, ZERO crop, ZERO distortion! */}
        {effectiveFullscreen && fsFillMode === "ambient" && posterThumb && (
          <img
            src={posterThumb}
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-0 w-full h-full object-cover scale-110 blur-xl opacity-35"
          />
        )}
        {((useOfficialEmbed && !ytIframeLoaded && !pipActive) || loading) && posterThumb && (
          <img
            src={posterThumb}
            alt=""
            className="pointer-events-none absolute inset-0 z-0 w-full h-full object-cover opacity-55"
          />
        )}

        {/* Sleek Top-Edge Indeterminate Shimmer Bar (Continuous until playback/ad begins!) */}
        {showTopShimmer && (
          <div className="pointer-events-none absolute top-0 inset-x-0 z-40 h-[3px] overflow-hidden bg-white/10">
            <div className="sb-top-shimmer h-full w-1/2 bg-gradient-to-r from-transparent via-[#ff0033] to-transparent" />
          </div>
        )}

        {/* Ultra-Clean Floating Ring Loader (Mid-playback buffering ONLY — startup curtain has its own single loader!) */}
        {showMidBufferingRing && (
          <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center animate-fade">
            <div className="w-16 h-16 rounded-full bg-[#0a0b0e]/95 border border-white/15 flex items-center justify-center shadow-[0_8px_28px_rgba(0,0,0,0.85)]">
              <svg
                className="sb-ring-svg w-10 h-10"
                viewBox="0 0 50 50"
                aria-label="در حال بارگذاری"
              >
                <circle cx="25" cy="25" r="20" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="3.2" />
                <circle className="sb-ring-circle" cx="25" cy="25" r="20" fill="none" stroke="#ffffff" strokeWidth="3.2" />
              </svg>
            </div>
          </div>
        )}



        {/* Sleek 1-Tap Unmute Pill when Mobile Browser Autoplay Started Muted */}
        {autoplayMutedFallback && !muted && (!useOfficialEmbed || hasRealVideoStarted) && !isAdPlaying && !pipActive && (
          <button
            type="button"
            dir="rtl"
            onClick={(e) => {
              e.stopPropagation();
              userUnlockedAudioRef.current = true;
              _sessionUserUnlockedAudio = true;
              iframeAudioUnlockedRef.current = true;
              embedStartedMutedRef.current = false;
              autoplayMutedFallbackRef.current = false;
              setAutoplayMutedFallback(false);
              setMuted(false);
              const el = activeMediaEl();
              if (el) {
                el.muted = false;
                el.volume = mpVolume || 0.85;
                el.play().catch(() => {});
              } else {
                sendYtCommand("unMute");
                sendYtCommand("setVolume", [Math.round((mpVolume || 0.85) * 100)]);
                sendYtCommand("playVideo");
              }
              setMediaPlaying(true);
            }}
            className="pointer-events-auto absolute top-3 left-3 z-[38] h-9 px-3.5 rounded-full bg-[#0e1015]/92 hover:bg-accent hover:text-accent-fg border border-white/25 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-[0_8px_24px_rgba(0,0,0,0.65)] active:scale-95 transition animate-pop"
          >
            <VolumeX className="w-4 h-4 text-accent" />
            <span>لمس برای فعال‌سازی صدا</span>
          </button>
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
        {gestureFlash && gestureFlash !== "play" && gestureFlash !== "pause" && !isAdPlaying && (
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
                  ["نگه داشتن Space / کلیک", "سرعت موقت 2x"],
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
          <div className="absolute inset-0 z-40 bg-[#0a0b0e] flex flex-col items-center justify-center p-5 text-center gap-3 animate-fade">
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

        {/* Inline Alternate Mirror Player (plays Embed-blocked videos right inside Madar!) */}
        {altEmbedMirrorIdx >= 0 && item.videoId && (() => {
          const mirrors = [
            { name: "پلیر جایگزین ۱ (Invidious)", url: `https://inv.nadeko.net/embed/${encodeURIComponent(item.videoId)}?autoplay=1&local=true` },
            { name: "پلیر جایگزین ۲ (Yewtu)", url: `https://yewtu.be/embed/${encodeURIComponent(item.videoId)}?autoplay=1&local=true` },
            { name: "پلیر جایگزین ۳ (Piped)", url: `https://piped.video/embed/${encodeURIComponent(item.videoId)}?autoplay=1` },
          ];
          const curM = mirrors[altEmbedMirrorIdx % mirrors.length];
          return (
            <div className="absolute inset-0 z-50 bg-black flex flex-col">
              <iframe
                key={`alt-mirror-${altEmbedMirrorIdx}-${item.videoId}`}
                src={curM.url}
                title={item.title}
                allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
                allowFullScreen
                referrerPolicy="no-referrer"
                className="w-full h-full border-0"
              />
              <div className="absolute top-2.5 right-2.5 left-2.5 z-10 flex items-center justify-between gap-2 pointer-events-none">
                <div className="pointer-events-auto flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setAltEmbedMirrorIdx((i) => (i + 1) % mirrors.length)}
                    className="h-7 px-2.5 rounded-full bg-black/80 hover:bg-black border border-white/20 text-white text-[11px] font-bold  transition"
                  >
                    تعویض سرور ({curM.name})
                  </button>
                  <button
                    type="button"
                    onClick={() => setAltEmbedMirrorIdx(-1)}
                    className="h-7 px-2.5 rounded-full bg-black/80 hover:bg-black border border-white/20 text-white/90 text-[11px] font-bold  transition"
                  >
                    بستن
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

        {/* Embed Error Recovery (100% Opaque — ZERO YouTube broken text bleed-through!) */}
        {altEmbedMirrorIdx < 0 && embedErrorCode !== null && useOfficialEmbed && (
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
                <span dir="ltr" className="inline-block mr-1.5 text-[10px] font-en px-1.5 py-0.5 rounded bg-surface-2 text-ink-3 align-middle">
                  #{embedErrorCode}
                </span>
              </div>
              <p className="text-xs text-ink-2 leading-6">
                برای تماشای این ویدیو داخل هَما، یکی از حالت‌های پخش مستقل زیر را انتخاب کنید:
              </p>
            </div>
            <div className="relative z-10 flex items-center flex-wrap justify-center gap-2 pt-1">
              {item.videoId && (
                <button
                  type="button"
                  onClick={() => triggerRelayBypass("در حال دریافت استریم مستقیم از سرور رله...", embedErrorCode)}
                  className="h-9 px-4 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold inline-flex items-center gap-1.5 transition"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>تلاش پخش از سرور رله</span>
                </button>
              )}
              {item.videoId && (
                <button
                  type="button"
                  onClick={() => setAltEmbedMirrorIdx(0)}
                  className="h-9 px-4 rounded-xl bg-ok/15 hover:bg-ok/25 border border-ok/40 text-ok text-xs font-bold inline-flex items-center gap-1.5 transition"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>پلیر جایگزین داخل برنامه</span>
                </button>
              )}
              {item.videoId && (
                <button
                  type="button"
                  onClick={() => {
                    autoRelayAttemptedRef.current = false;
                    relayOriginErrorRef.current = null;
                    noCookieTriedRef.current = false;
                    setEmbedErrorCode(null);
                    setReloadTick((t) => t + 1);
                  }}
                  className="h-9 px-4 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-ink-1 text-xs font-bold inline-flex items-center gap-1.5 transition"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>تلاش مجدد پخش</span>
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
                      "homa_yt_popup",
                      `width=${w},height=${h},left=${left},top=${top},noopener,noreferrer`
                    );
                  }}
                  className="h-9 px-4 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-ink-1 text-xs font-bold inline-flex items-center gap-1.5 transition"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-accent" />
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
              src={useHlsPlayback ? undefined : nativeSrc || undefined}
              poster={posterThumb}
              crossOrigin="anonymous"
              autoPlay={mpPlaying}
              preload="metadata"
              playsInline
              controls={false}
              onClick={handleStageClick}
              onPointerDown={handleStagePointerDown}
              onPointerUp={handleStagePointerUp}
              onPointerCancel={handleStagePointerUp}
              onLoadedMetadata={(e) => {
                const el = e.currentTarget;
                if (resumeStartRef.current > 2 && el.currentTime < 2) {
                  try { el.currentTime = resumeStartRef.current; } catch {}
                }
                if (pendingNativePipRef.current && document.pictureInPictureEnabled && !document.pictureInPictureElement) {
                  pendingNativePipRef.current = false;
                  el.requestPictureInPicture()
                    .then(() => {
                      setPipActive(true);
                      el.addEventListener("leavepictureinpicture", () => setPipActive(false), { once: true });
                    })
                    .catch(() => {
                      void openOsDocumentPip();
                    });
                }
              }}
              muted={muted}
              onLoadStart={() => { if (mpPlayingRef.current) startBuffering(12000); }}
              onWaiting={() => startBuffering(12000)}
              onSeeking={() => { if (mpPlayingRef.current) startBuffering(8000); }}
              onStalled={() => { if (mpPlayingRef.current) startBuffering(12000); }}
              onCanPlay={() => stopBuffering()}
              onPlaying={() => {
                stopBuffering();
                setMediaPlaying(true);
              }}
              onSeeked={() => stopBuffering()}
              onPlay={() => setMediaPlaying(true)}
              onPause={(e) => {
                stopBuffering();
                setMediaPlaying(false);
                if (item.videoId && e.currentTarget.currentTime > 1.5) {
                  const dur = e.currentTarget.duration || item.durationSec || 0;
                  recordVideoWatchProgress(item.videoId, e.currentTarget.currentTime, dur);
                }
              }}
              onTimeUpdate={(e) => handleNativeTimeUpdate(e.currentTarget)}
              onEnded={() => {
                stopBuffering();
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
                  if (item.videoId) { _adFreeStreamCache.delete(item.videoId); evictCachedAdFreeStream(item.videoId, ytProxyUrl); }
                  setForceRelayForVid(null);
                  setRelayBypassing(false);
                  if (relayOriginErrorRef.current !== null) {
                    setEmbedErrorCode(relayOriginErrorRef.current);
                  } else {
                    setYtStream((prev) =>
                      prev ? { ...prev, source: "direct-embed", videoUrl: undefined, audioUrl: undefined, hlsUrl: undefined } : prev
                    );
                  }
                } else {
                  setErrorMsg("پخش ویدیو با خطا مواجه شد.");
                }
              }}
              className={clsx(
                clsx("relative z-10 w-full h-full cursor-pointer", effectiveFullscreen && fsFillMode === "fill" ? "object-fill" : "object-contain", !effectiveFullscreen && "bg-black"),
                useHlsPlayback && mpAudioOnly && "opacity-0 pointer-events-none"
              )}
            >
              {pipActive && subtitlesEnabled && effectiveSubtitleUrl && activeSubtitleTrack && (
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
        ) : isLocalOrDirectAudio || (isLocalOrDirectVideo && mpAudioOnly) ? (
          <div className="relative w-full h-full p-5 flex flex-col items-center justify-center gap-3 overflow-hidden text-center">
            {posterThumb && (
              <img src={posterThumb} alt="" className="absolute inset-0 w-full h-full object-cover opacity-20 blur-lg scale-105 pointer-events-none" />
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
              preload="metadata"
              key={nativeSrc}
              src={nativeSrc}
              autoPlay={mpPlaying}
              onPlay={() => setMediaPlaying(true)}
              onPause={() => setMediaPlaying(false)}
              onTimeUpdate={(e) => handleNativeTimeUpdate(e.currentTarget)}
              onEnded={() => triggerNextOrEnd()}
              onError={() => setErrorMsg("فایل صوتی قابل پخش نیست.")}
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
          <div className="relative z-10 w-full h-full flex items-center justify-center overflow-hidden bg-black">
            {/* ZERO-CROP Full-Viewport IFrame Frame:
                - Exact 16:9 clip box (`fitW × fitH`) with `-180px` vertical chrome clip -> 0px of video ever cropped!
                - In Fullscreen Fill mode, scales cleanly to 100% of viewport (`stageSize.w × stageSize.h`) with ZERO cropping!
                - Startup Curtain & Ad HUD sit as siblings outside this scaled box so buttons/spinners stay 100% crisp! */}
            <div className="overflow-hidden bg-black shrink-0" style={embedIframeFrameStyle}>
              <iframe
                ref={ytIframeRef}
                key={`yt-persist-${reloadTick}-${iframeEpoch}`}
                src={officialEmbedSrc}
                aria-label={item.title}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
                referrerPolicy="strict-origin-when-cross-origin"
                onLoad={() => {
                  setYtIframeLoaded(true);
                  const ping = () => {
                    const win = ytIframeRef.current?.contentWindow;
                    if (!win) return;
                    try {
                      win.postMessage(JSON.stringify({ event: "listening", id: widgetIdRef.current, channel: "widget" }), "*");
                      win.postMessage(JSON.stringify({ event: "command", func: "addEventListener", args: ["onStateChange"], id: widgetIdRef.current }), "*");
                      win.postMessage(JSON.stringify({ event: "command", func: "addEventListener", args: ["onError"], id: widgetIdRef.current }), "*");
                      win.postMessage(JSON.stringify({ event: "command", func: "addEventListener", args: ["onPlaybackQualityChange"], id: widgetIdRef.current }), "*");

                      if (!nativeCaptionFallbackRef.current) {
                        win.postMessage(JSON.stringify({ event: "command", func: "setOption", args: ["captions", "track", {}], id: widgetIdRef.current }), "*");
                        win.postMessage(JSON.stringify({ event: "command", func: "setOption", args: ["cc", "track", {}], id: widgetIdRef.current }), "*");
                      }
                    } catch {}
                  };
                  ping();
                  window.setTimeout(ping, 400);
                }}
                style={
                  adSkipInteractive
                    ? {
                        position: "absolute",
                        inset: 0,
                        width: "100%",
                        height: "100%",
                        pointerEvents: "auto",
                        opacity: showEmbedPauseShield || autoNextCountdown !== null || (isAdPaused && isAdPlaying) ? 0 : 1,
                      }
                    : nativeCaptionFallback
                    ? {
                        position: "absolute",
                        inset: 0,
                        width: "100%",
                        height: "100%",
                        pointerEvents: "none",
                        opacity: showEmbedPauseShield || autoNextCountdown !== null || (isAdPaused && isAdPlaying) ? 0 : 1,
                      }
                    : {
                        position: "absolute",
                        left: 0,
                        width: "100%",
                        top: "-220px",
                        height: "calc(100% + 440px)",
                        pointerEvents: "none",
                        opacity: showEmbedPauseShield || autoNextCountdown !== null || (isAdPaused && isAdPlaying) ? 0 : 1,
                      }
                }
                className="border-0 block"
              />
            </div>

            {/* MADAR SEAMLESS CINEMA STARTUP CURTAIN:
                100% hides YouTube's red Play button & boot frames until real video frame #1 or an Ad starts! */}
            {showStartupCurtain && (
              <div
                dir="rtl"
                className="absolute inset-0 z-[25] bg-[#0a0b0e] flex flex-col items-center justify-center overflow-hidden"
              >
                {posterThumb && (
                  <img
                    src={posterThumb}
                    alt=""
                    className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-55 scale-[1.01]"
                  />
                )}
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/35 to-black/45" />

                {relayBypassing || loading ? (
                  <div className="relative z-10 flex flex-col items-center gap-2.5 px-4 text-center">
                    <svg
                      className="sb-ring-svg w-11 h-11 sm:w-12 sm:h-12 drop-shadow-[0_2px_10px_rgba(0,0,0,0.85)]"
                      viewBox="0 0 50 50"
                      aria-label="در حال اتصال به سرور رله"
                    >
                      <circle cx="25" cy="25" r="20" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="3.2" />
                      <circle className="sb-ring-circle" cx="25" cy="25" r="20" fill="none" stroke="#ffffff" strokeWidth="3.2" />
                    </svg>
                    <span className="text-[11px] font-bold text-white/90 bg-black/65 px-3 py-1 rounded-full border border-white/15">
                      در حال اتصال به سرور رله...
                    </span>
                  </div>
                ) : stalledBlackScreen ? (
                  <div className="relative z-10 flex flex-col items-center gap-3 px-4 text-center animate-pop">
                    <div className="text-xs font-bold text-white/90 bg-black/70 px-3.5 py-1.5 rounded-full border border-white/15">
                      اتصال به سرور ویدیو طولانی شد
                    </div>
                    <div className="flex items-center gap-2 flex-wrap justify-center">
                      <button
                        type="button"
                        onClick={() => {
                          setStalledBlackScreen(false);
                          mutedReloadTriedRef.current = false;
                          recoverFromPausedAd(true);
                        }}
                        className="h-9 px-4 rounded-full bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold inline-flex items-center gap-1.5 shadow-lg transition"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>تلاش مجدد</span>
                      </button>
                      {item.videoId && (
                        <button
                          type="button"
                          onClick={() => triggerRelayBypass("در حال اتصال به پخش مستقیم سرور رله...")}
                          className="h-9 px-3.5 rounded-full bg-white/14 hover:bg-white/22 border border-white/20 text-white text-xs font-bold inline-flex items-center gap-1.5 transition"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                          <span>پخش از سرور رله</span>
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="relative z-10 flex items-center justify-center">
                    <svg
                      className="sb-ring-svg w-11 h-11 sm:w-12 sm:h-12 drop-shadow-[0_2px_10px_rgba(0,0,0,0.85)]"
                      viewBox="0 0 50 50"
                      aria-label="در حال بارگذاری ویدیو"
                    >
                      <circle cx="25" cy="25" r="20" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="3.2" />
                      <circle className="sb-ring-circle" cx="25" cy="25" r="20" fill="none" stroke="#ffffff" strokeWidth="3.2" />
                    </svg>
                  </div>
                )}
              </div>
            )}



            {/* HOMA ZERO-TRACE AD HUD:
                - NEVER exposes YouTube's top title bar, Watch Later, Share, red Play button, or bottom-left YouTube watermark!
                - While ad is actively playing (`adPassThrough`), top 68px & bottom-left YouTube logo are 100% masked!
                - If an ad pauses (`isAdPaused`), an opaque full-frame Homa shield covers the stage completely! */}
            {isAdPaused && isAdPlaying && (
              <div
                dir="rtl"
                className="absolute inset-0 z-30 bg-[#0a0b0e]/94  flex flex-col items-center justify-center gap-3 p-4"
              >
                <div className="flex items-center gap-2 flex-wrap justify-center">
                  <button
                    type="button"
                    onClick={() => recoverFromPausedAd(true)}
                    className="h-10 px-4 rounded-full bg-[#ff0033] hover:bg-[#e0002d] text-white text-xs font-bold inline-flex items-center gap-2 shadow-2xl transition"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    <span>ادامه پخش</span>
                  </button>
                  {item.videoId && (
                    <button
                      type="button"
                      onClick={() => triggerRelayBypass("در حال انتقال به پخش مستقیم هَما (بدون تبلیغ)...")}
                      className="h-10 px-4 rounded-full bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold inline-flex items-center gap-1.5 shadow-xl transition"
                    >
                      <ShieldCheck className="w-4 h-4" />
                      <span>پخش بدون تبلیغ</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {adPassThrough && (
              <>
                {/* 100% Solid Opaque Top Chrome Mask (ZERO YouTube title, channel icon, Watch Later or Share bleed!) */}
                <div
                  dir="rtl"
                  className="absolute top-0 inset-x-0 z-30 h-[62px] px-3 pt-2.5 bg-[#0a0b0e] border-b border-white/10 flex items-start justify-between gap-2 pointer-events-none"
                >
                  <div className="flex items-center gap-1.5 pointer-events-auto flex-wrap">
                    {item.videoId && (
                      <button
                        type="button"
                        onClick={() => triggerRelayBypass("در حال انتقال به پخش بدون تبلیغ...")}
                        className="h-7.5 px-2.5 rounded-full bg-white/12 hover:bg-accent hover:text-accent-fg  border border-white/20 text-white text-[10.5px] font-bold inline-flex items-center gap-1 shadow-lg transition"
                      >
                        <ShieldCheck className="w-3 h-3" />
                        <span>پخش بدون تبلیغ</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        manualAdDismissUntilRef.current = Date.now() + 30000;
                        adActiveRef.current = false;
                        hasRealVideoStartedRef.current = true;
                        setIsAdPlaying(false);
                        setIsAdPaused(false);
                        setHasRealVideoStarted(true);
                      }}
                      className="h-7.5 px-2.5 rounded-full bg-white/12 hover:bg-white/22  border border-white/20 text-white text-[10.5px] font-bold shadow-lg transition"
                    >
                      بازگشت به پلیر
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5 pointer-events-auto shrink-0">
                    <button
                      type="button"
                      title={muted ? "وصل صدا" : "بی‌صدا کردن تبلیغ"}
                      aria-label={muted ? "وصل صدا" : "بی‌صدا"}
                      onClick={() => {
                        userUnlockedAudioRef.current = true; _sessionUserUnlockedAudio = true; iframeAudioUnlockedRef.current = true;
                        setAutoplayMutedFallback(false);
                        setMuted((m) => {
                          const next = !m;
                          sendYtCommand(next ? "mute" : "unMute");
                          return next;
                        });
                      }}
                      className="w-8 h-8 rounded-full bg-white/12 hover:bg-white/22  border border-white/20 text-white inline-flex items-center justify-center shadow-lg transition"
                    >
                      {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      type="button"
                      title={effectiveFullscreen ? "خروج از تمام‌صفحه" : "تمام‌صفحه"}
                      aria-label={effectiveFullscreen ? "خروج از تمام‌صفحه" : "تمام‌صفحه"}
                      onClick={toggleContainerFullscreen}
                      className="w-8 h-8 rounded-full bg-white/12 hover:bg-white/22  border border-white/20 text-white inline-flex items-center justify-center shadow-lg transition"
                    >
                      {effectiveFullscreen ? <Minimize className="w-3.5 h-3.5" /> : <Maximize className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                {/* 100% Solid Bottom-Right Logo Strip Mask (hides bottom YouTube watermark while keeping Skip button above it 100% clickable!) */}
                <div className="pointer-events-none absolute bottom-0 right-0 z-30 w-36 h-9 bg-[#0a0b0e]" />

                {/* 100% Solid Opaque Bottom-Left Corner Mask + Ad Countdown */}
                <div
                  dir="rtl"
                  className={clsx(
                    "pointer-events-none absolute bottom-0 left-0 z-30 min-w-[204px] h-12 px-3.5 flex items-center gap-2 rounded-tr-2xl border-t border-r text-white shadow-lg transition-all",
                    adElapsedSec >= 5
                      ? "bg-[#0a0b0e] border-amber-400/55"
                      : "bg-[#0a0b0e] border-white/15"
                  )}
                >
                  <span className="px-1.5 py-0.5 rounded bg-amber-400 text-black text-[10px] font-extrabold leading-none">
                    تبلیغ
                  </span>
                  {adDurationSec > 0 && (
                    <span dir="ltr" className="text-[11px] font-en tabular-nums text-white/90 font-semibold">
                      {formatDuration(Math.max(0, adDurationSec - adElapsedSec)) || "0:00"}
                    </span>
                  )}
                  {adElapsedSec < 5 ? (
                    <span className="text-[10.5px] text-white/80">
                      · رد کردن پس از {toFaDigits(Math.max(1, 5 - adElapsedSec))} ثانیه
                    </span>
                  ) : (
                    <span className="text-[10.5px] text-amber-300 font-bold">
                      · دکمه Skip آماده است ←
                    </span>
                  )}
                </div>

                {/* Thin Amber Ad Progress Bar */}
                {adDurationSec > 0 && (
                  <div className="pointer-events-none absolute bottom-0 inset-x-0 z-30 h-[3px] bg-white/15">
                    <div
                      className="h-full bg-amber-400 transition-all duration-300"
                      style={{ width: `${Math.min(100, Math.max(2, (adElapsedSec / Math.max(1, adDurationSec)) * 100))}%` }}
                    />
                  </div>
                )}
              </>
            )}

            {/* Full-Stage Gesture Layer while real video plays (prevents stray hover from waking YouTube's internal overlays!) */}
            {enableEmbedGestureLayer && !showEmbedPauseShield && (
              <div
                onClick={(e) => handleStageClick(e)}
                onPointerDown={handleStagePointerDown}
                onPointerUp={handleStagePointerUp}
                onPointerLeave={handleStagePointerUp}
                onPointerCancel={handleStagePointerUp}
                onMouseMove={handleMouseMove}
                className={clsx(
                  "absolute inset-0 z-20",
                  effectiveFullscreen && !hudVisible ? "cursor-none" : "cursor-pointer"
                )}
              />
            )}

            {/* 100% Opaque Homa Pause Shield (ZERO YouTube pause shelf, red button or "More Videos" bleed!) */}
            {showEmbedPauseShield && (
              <div
                onClick={handleStageClick}
                onPointerDown={handleStagePointerDown}
                onPointerUp={handleStagePointerUp}
                onMouseMove={handleMouseMove}
                className="absolute inset-0 z-20 cursor-pointer flex items-center justify-center bg-[#0a0b0e] overflow-hidden animate-fade"
              >
                {posterThumb && (
                  <img
                    src={posterThumb}
                    alt=""
                    className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-35 blur-[2px] scale-[1.02]"
                  />
                )}
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/35 to-black/55" />
                <button
                  type="button"
                  aria-label="ادامه پخش"
                  onClick={(e) => {
                    e.stopPropagation();
                    togglePlay();
                  }}
                  className="relative z-10 w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-[#0e1015] hover:bg-[#ff0033] border border-white/25 text-white flex items-center justify-center shadow-[0_8px_28px_rgba(0,0,0,0.75)] transition-all duration-150 hover:scale-105"
                >
                  <Play className="w-5 h-5 sm:w-6 sm:h-6 fill-current ml-0.5" />
                </button>
              </div>
            )}
          </div>
        ) : null}
      </div>

      {/* =========================================================
          CUSTOM BILINGUAL SUBTITLES OVERLAY (Vazirmatn + Roboto Flex)
         ========================================================= */}
      {/* Dedicated Center Play/Pause Button for Touch HUD while playing (positioned cleanly above subtitles!) */}
      {showCinemaHud && (!floatingPip || effectiveFullscreen) && (!useOfficialEmbed || hasRealVideoStarted) && hudVisible && !showEmbedPauseShield && !showVisualLoader && !settingsOpen && !shortcutsOpen && (isCompactViewport || lastPointerTypeRef.current === "touch") && (
        <div className="pointer-events-none absolute inset-0 z-26 flex items-center justify-center">
          <button
            type="button"
            aria-label={mpPlaying ? "توقف" : "پخش"}
            onClick={(e) => {
              e.stopPropagation();
              togglePlay();
              bumpHud(4500);
            }}
            className="pointer-events-auto w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-[#0e1015] hover:bg-[#1a1d26] border border-white/25 text-white flex items-center justify-center shadow-[0_8px_28px_rgba(0,0,0,0.75)] transition active:scale-95"
          >
            {(useOfficialEmbed ? hasRealVideoStarted && mpPlaying : mpPlaying) ? <Pause className="w-6 h-6" /> : <Play className="w-6 h-6 fill-current ml-0.5" />}
          </button>
        </div>
      )}

      <BilingualSubtitleOverlay
        cues={subtitleCues}
        secondaryCues={subBilingual ? originalSubtitleCues : EMPTY_SUBTITLE_CUES}
        enabled={subtitlesEnabled && !nativeCaptionFallback && (!useOfficialEmbed || hasRealVideoStarted) && !pipActive && !isAdPlaying && !isAdPaused && !adPassThrough}
        size={subtitleSize}
        bgStyle={subtitleBg}
        textColor={subtitleColor}
        isFullscreen={effectiveFullscreen}
        controlsVisible={hudVisible}
        curTimeRef={curTimeRef}
        curTimeUpdatedAtRef={curTimeUpdatedAtRef}
        playing={mpPlaying || ytPlayerState === 1}
        playbackRate={useOfficialEmbed ? Math.min(2, mpPlaybackRate) : mpPlaybackRate}
        videoRef={videoRef}
        audioRef={audioRef}
        offsetSec={subOffsetSec}
        forceRtl={translateLang && translateLang !== "off" && /^(fa|ar|he|ku|ur)/.test(translateLang) ? true : undefined}
        loading={loadingCaptions || loadingSubCues}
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
          onClick={(e) => {
            if (isCompactViewport && !effectiveFullscreen && e.target === e.currentTarget) {
              setSettingsOpen(false);
            }
          }}
          className={
            isCompactViewport && !effectiveFullscreen
              ? "fixed inset-0 z-[90] bg-black/65  flex items-end justify-center p-2.5 animate-fade"
              : "contents"
          }
        >
        <div
          dir="rtl"
          onClick={(e) => e.stopPropagation()}
          className={clsx(
            "text-white shadow-[0_18px_52px_rgba(0,0,0,0.78)] overflow-y-auto border border-white/14",
            isCompactViewport && !effectiveFullscreen
              ? "w-full max-w-md max-h-[76vh] rounded-3xl bg-[#14161c] pb-3 pt-1.5 animate-pop"
              : "absolute bottom-[64px] right-3 sm:right-4 z-50 w-[276px] max-h-[min(355px,calc(100%-72px))] rounded-2xl bg-[#14161c]/98  py-2 animate-pop"
          )}
        >
          {isCompactViewport && !effectiveFullscreen && (
            <div className="flex flex-col items-center pt-1 pb-2 px-4 border-b border-white/10 mb-1">
              <div className="w-10 h-1 rounded-full bg-white/25 mb-2" />
              <div className="w-full flex items-center justify-between">
                <span className="text-xs font-bold text-white/90">تنظیمات پخش ویدیو</span>
                <button
                  type="button"
                  onClick={() => setSettingsOpen(false)}
                  className="w-7 h-7 rounded-full bg-white/10 text-white/80 inline-flex items-center justify-center"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
          {settingsPanel === "root" && (
            <div className="flex flex-col text-xs">
              {isYouTube && (
                <button
                  type="button"
                  onClick={() => setSettingsPanel("quality")}
                  className="w-full px-3.5 py-2.5 hover:bg-white/10 flex items-center justify-between gap-2 transition"
                >
                  <span className="inline-flex items-center gap-2 font-bold">
                    <SlidersHorizontal className="w-4 h-4 text-accent" />
                    <span>کیفیت (قفل کیفیت)</span>
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] text-white/75">
                    <span>
                      {QUALITY_LOCK_OPTIONS.find((o) => o.mode === qualityLock)?.shortLabel || "قفل 720p"}
                      {currentQualityLabel ? ` · ${currentQualityLabel}` : ""}
                    </span>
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
                        : formatShortSubtitleLabel(activeSubtitleTrack.label)
                      : subtitlesEnabled && subtitleCues.length > 0
                      ? `${activeTranslateMeta.nativeName} (فعال)`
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
                onClick={toggleFsFillMode}
                className="w-full px-3.5 py-2.5 hover:bg-white/10 flex items-center justify-between gap-2 transition"
              >
                <span className="inline-flex items-center gap-2 font-bold">
                  <Maximize2 className="w-4 h-4 text-white/75" />
                  <span>نمای تمام‌صفحه</span>
                </span>
                <span className="text-[11px] text-white/70">
                  {fsFillMode === "fill" ? "پر کردن کامل (بدون برش)" : "نسبت اصلی 16:9"}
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

              {isLocalOrDirectVideo && (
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

              {isYouTube && (
                <button
                  type="button"
                  onClick={() => {
                    setSettingsOpen(false);
                    toggleRelayFirstMode();
                  }}
                  className="w-full px-3.5 py-2.5 hover:bg-white/10 flex items-center justify-between gap-2 border-t border-white/10 mt-1 pt-2.5 transition"
                >
                  <span className="inline-flex items-center gap-2 font-bold">
                    <ShieldCheck className={clsx("w-4 h-4", relayFirstMode ? "text-ok" : "text-white/75")} />
                    <span>پخش مستقل (بدون یوتیوب)</span>
                  </span>
                  <span className={clsx("text-[11px] font-bold", relayFirstMode ? "text-ok" : "text-white/60")}>
                    {relayFirstMode ? "فعال" : "خاموش"}
                  </span>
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
                <span>قفل کیفیت ویدیو</span>
              </button>
              <div className="px-3.5 py-1.5 text-[10.5px] text-white/60 border-b border-white/10 leading-5">
                قفل کیفیت مستقل از سرعت اینترنت، دقیقاً بالاترین کیفیت موجود تا سقف انتخابی را قفل می‌کند (اول 720p، اگر نبود 480p، بعد 360p و...).
              </div>
              {QUALITY_LOCK_OPTIONS.map((opt) => {
                const isAct = qualityLock === opt.mode;
                return (
                  <button
                    key={opt.mode}
                    type="button"
                    onClick={() => {
                      updateQualityLock(opt.mode);
                      setSettingsPanel("root");
                    }}
                    className="px-3.5 py-2.5 hover:bg-white/10 flex items-center justify-between gap-2 transition"
                  >
                    <span className={clsx("font-bold", isAct ? "text-accent" : "text-white/90")}>
                      {opt.label}
                    </span>
                    {isAct && <Check className="w-4 h-4 text-accent shrink-0" />}
                  </button>
                );
              })}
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
                  killYtNativeCaptions();
                  setSettingsPanel("root");
                }}
                className="px-3.5 py-2 hover:bg-white/10 flex items-center justify-between"
              >
                <span>خاموش</span>
                {!ccAnyActive && <Check className="w-4 h-4 text-accent" />}
              </button>

              <button
                type="button"
                onClick={() => updateSubBilingual(!subBilingual)}
                className="px-3.5 py-2 border-b border-white/10 hover:bg-white/10 flex items-center justify-between gap-2"
              >
                <span className="font-bold text-white/90">حالت دوزبانه (اصلی + فارسی)</span>
                <span className={clsx("text-[10.5px] font-bold", subBilingual ? "text-accent" : "text-white/55")}>
                  {subBilingual ? "روشن" : "خاموش"}
                </span>
              </button>

              {loadingCaptions || loadingSubCues ? (
                <div className="px-3.5 py-3 flex items-center justify-center gap-2 text-[11px] text-white/70">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" />
                  <span>{loadingSubCues || subTranslatingBg ? "در حال ترجمه روان به فارسی..." : "در حال دریافت زیرنویس‌ها..."}</span>
                </div>
              ) : subtitleTracks.length > 0 ? (
                subtitleTracks.map((tr) => {
                  const isActiveTr = subtitlesEnabled && activeSubtitleTrack?.code === tr.code;
                  return (
                    <button
                      key={`${tr.code}_${tr.isAuto ? "a" : "m"}`}
                      type="button"
                      onClick={() => {
                        killYtNativeCaptions();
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
              ) : subtitleCues.length > 0 ? (
                <div className="px-3.5 py-2.5 flex items-center justify-between text-[11px] text-ok font-bold">
                  <span>زیرنویس اختصاصی فعال ({subtitleCues.length} خط)</span>
                  <Check className="w-4 h-4 shrink-0" />
                </div>

              ) : nativeCaptionFallback ? (
                <div className="px-3.5 py-2.5 flex items-center justify-between text-[11px] text-ok font-bold">
                  <span>زیرنویس مستقیم پلیر فعال است</span>
                  <Check className="w-4 h-4 shrink-0" />
                </div>
              ) : (
                <div className="px-3.5 py-3 flex flex-col items-center gap-2 text-center">
                  <span className="text-[11px] text-white/60">زیرنویسی دریافت نشد.</span>
                  {item.videoId && (
                    <button
                      type="button"
                      onClick={() => {
                        captionsDiscoveryDoneVidRef.current = "";
                        captionsInflightRef.current = null;
                        setCaptionsFetched(false);
                        updateSubtitlesEnabled(true);
                        setLocalSubNonce((n) => n + 1);
                      }}
                      className="h-7 px-3 rounded-lg bg-accent/20 hover:bg-accent/30 border border-accent/40 text-accent text-[11px] font-bold inline-flex items-center gap-1.5 transition"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>تلاش مجدد دریافت زیرنویس</span>
                    </button>
                  )}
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
                        ["youtube", "سینمایی"],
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

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="text-[11px] text-white/65">رنگ متن</span>
                  <div className="flex items-center gap-1.5">
                    {SUBTITLE_COLOR_PRESETS.map((clr) => (
                      <button
                        key={clr.id}
                        type="button"
                        title={clr.label}
                        aria-label={`رنگ زیرنویس: ${clr.label}`}
                        onClick={() => updateSubtitleColor(clr.id)}
                        style={{ backgroundColor: clr.hex }}
                        className={clsx(
                          "w-5 h-5 rounded-full border transition inline-flex items-center justify-center",
                          subtitleColor === clr.id
                            ? "ring-2 ring-accent ring-offset-1 ring-offset-[#14161c] border-black/40 scale-110"
                            : "border-white/30 opacity-85 hover:opacity-100 hover:scale-105"
                        )}
                      >
                        {subtitleColor === clr.id && <Check className="w-3 h-3 text-black stroke-[3]" />}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="text-[11px] text-white/65">هماهنگی زمان:</span>
                  <div className="flex items-center gap-1 font-en" dir="ltr">
                    {([-1, -0.5, 0, 0.5, 1] as number[]).map((off) => (
                      <button
                        key={off}
                        type="button"
                        onClick={() => setSubOffsetSec(off)}
                        className={clsx(
                          "px-1.5 py-0.5 rounded-md text-[10px] font-bold transition",
                          subOffsetSec === off ? "bg-accent text-accent-fg" : "bg-white/10 text-white/75 hover:bg-white/20"
                        )}
                      >
                        {off > 0 ? `+${off}s` : `${off}s`}
                      </button>
                    ))}
                  </div>
                </div>

                <input
                  ref={subFileInputRef}
                  type="file"
                  accept=".vtt,.srt,text/vtt,application/x-subrip"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    handleLocalSubtitleFile(f);
                    e.currentTarget.value = "";
                  }}
                />
                <button
                  type="button"
                  onClick={() => subFileInputRef.current?.click()}
                  className="mt-1 w-full h-8 rounded-lg bg-white/10 hover:bg-white/18 border border-white/15 text-[11px] font-bold text-white/90 inline-flex items-center justify-center gap-1.5 transition"
                >
                  <Upload className="w-3.5 h-3.5 text-accent" />
                  <span>بارگذاری فایل زیرنویس (.srt / .vtt)</span>
                </button>
                {item.videoId && subtitleCues.length === 0 && (
                  <a
                    href={`${getEffectiveProxyUrl(ytProxyUrl)}/api/debug-captions/${encodeURIComponent(item.videoId)}?tlang=${encodeURIComponent(translateLang || "fa")}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full h-7 rounded-lg bg-white/5 hover:bg-white/12 border border-white/10 text-[10.5px] font-medium text-white/70 hover:text-white inline-flex items-center justify-center gap-1.5 transition"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>گزارش فنی زیرنویس این ویدیو</span>
                  </a>
                )}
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
        </div>
      )}

      {/* =========================================================
          UNIFIED AUTO-HIDING BOTTOM CINEMA OVERLAY DOCK (Normal · Theater · 100% Fullscreen!)
         ========================================================= */}
      {/* =========================================================
          MODERN BORDERLESS FLOATING HOMA PiP HOVER HUD
          (ZERO browser top bar, ZERO overflow, crisp 16px rounded corners, Hover Close ×, Prev/Play/Next!)
         ========================================================= */}
      {floatingPip && !effectiveFullscreen && !adPassThrough && !embedErrorCode && !errorMsg && (
        <>
          {/* Corner Drag-Resize Handle for Borderless Rounded Homa Floating PiP */}
          <div
            onPointerDown={handlePipResizeStart}
            aria-label="کشیدن برای تغییر اندازه"
            className="absolute top-0 right-0 z-40 w-5 h-5 cursor-nesw-resize flex items-start justify-end p-1 opacity-0 group-hover/pip:opacity-100 transition-opacity"
          >
            <span className="w-2 h-2 border-t-2 border-r-2 border-white/70 rounded-tr-[3px]" />
          </div>
          {/* 100% opaque mask when paused inside floating PiP so YouTube pause shelf stays 100% invisible */}
          {useOfficialEmbed && hasRealVideoStarted && (!mpPlaying || ytPlayerState === 0 || ytPlayerState === 2) && (
            <div className="pointer-events-none absolute inset-0 z-25 bg-[#0a0b0e] overflow-hidden">
              {posterThumb && (
                <img src={posterThumb} alt="" className="w-full h-full object-cover opacity-35 blur-[1px]" />
              )}
            </div>
          )}

          <div
            onMouseEnter={() => bumpHud(4500)}
            className={clsx(
              "absolute inset-0 z-30 flex flex-col justify-between p-2.5 text-white bg-gradient-to-b from-black/75 via-black/10 to-black/85 transition-opacity duration-150 pointer-events-none",
              hudVisible || !mpPlaying ? "opacity-100" : "opacity-0 group-hover/pip:opacity-100"
            )}
          >
            {/* Top Row: Clean Truncated Title + Resize (− / +) + OS Popout + Expand (⤢) + Close (×) directly on video */}
            <div dir="rtl" className="flex items-center justify-between gap-1.5 min-w-0">
              <div className="flex items-center gap-1.5 min-w-0 flex-1 max-w-[52%] px-2.5 py-1 rounded-full bg-black/65  border border-white/12 pointer-events-auto overflow-hidden">
                <span className="w-1.5 h-1.5 rounded-full bg-[#E5BC5E] shrink-0" />
                <span className="text-[11px] font-bold text-white/95 truncate">{item.title || "پخش شناور هَما"}</span>
              </div>

              <div className="flex items-center gap-1 shrink-0 pointer-events-auto">
                <button
                  type="button"
                  aria-label="کوچک‌تر کردن پنجره"
                  onClick={(e) => {
                    e.stopPropagation();
                    stepInAppPipSize(-1);
                  }}
                  className="w-6.5 h-6.5 rounded-full bg-black/70 hover:bg-white/22 border border-white/18 text-white inline-flex items-center justify-center  transition active:scale-95"
                >
                  <Minus className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  aria-label="بزرگ‌تر کردن پنجره"
                  onClick={(e) => {
                    e.stopPropagation();
                    stepInAppPipSize(1);
                  }}
                  className="w-6.5 h-6.5 rounded-full bg-black/70 hover:bg-white/22 border border-white/18 text-white inline-flex items-center justify-center  transition active:scale-95"
                >
                  <Plus className="w-3 h-3" />
                </button>
                {Boolean(window.documentPictureInPicture?.requestWindow && item.videoId) && (
                  <button
                    type="button"
                    title="پنجره سیستمی روی سایر برنامه‌ها"
                    aria-label="پنجره سیستمی روی سایر برنامه‌ها"
                    onClick={(e) => {
                      e.stopPropagation();
                      void openOsDocumentPip();
                    }}
                    className="w-6.5 h-6.5 rounded-full bg-black/70 hover:bg-white/22 border border-white/18 text-white inline-flex items-center justify-center  transition active:scale-95"
                  >
                    <ExternalLink className="w-3 h-3" />
                  </button>
                )}
                <button
                  type="button"
                  aria-label="بازگشت به صفحه کامل"
                  onClick={(e) => {
                    e.stopPropagation();
                    onExpandFromPip?.();
                  }}
                  className="w-6.5 h-6.5 rounded-full bg-black/70 hover:bg-white/22 border border-white/18 text-white inline-flex items-center justify-center  transition active:scale-95"
                >
                  <Maximize2 className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  aria-label="بستن پنجره شناور"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseFloatingPip?.();
                  }}
                  className="w-6.5 h-6.5 rounded-full bg-black/70 hover:bg-red-500 border border-white/18 hover:border-red-400 text-white inline-flex items-center justify-center  transition active:scale-95"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Center Row: Prev / Play-Pause / Next */}
            <div dir="ltr" className="flex items-center justify-center gap-3.5 pointer-events-none">
              <button
                type="button"
                aria-label="ویدیوی قبلی"
                onClick={(e) => {
                  e.stopPropagation();
                  if (onPrevRef.current) onPrevRef.current();
                  else playPrevMedia();
                }}
                className="pointer-events-auto w-9 h-9 rounded-full bg-black/72 hover:bg-white/22 border border-white/18 text-white inline-flex items-center justify-center  shadow-lg transition hover:scale-105 active:scale-95"
              >
                <SkipBack className="w-4 h-4 fill-current" />
              </button>

              <button
                type="button"
                aria-label={mpPlaying ? "توقف" : "پخش"}
                onClick={(e) => {
                  e.stopPropagation();
                  togglePlay();
                }}
                className="pointer-events-auto w-11 h-11 rounded-full bg-[#0e1015]/88 hover:bg-[#E5BC5E] hover:text-[#0b0d11] border border-[#E5BC5E]/45 text-white inline-flex items-center justify-center  shadow-xl transition hover:scale-105 active:scale-95"
              >
                {mpPlaying ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current ml-0.5" />}
              </button>

              <button
                type="button"
                aria-label="ویدیوی بعدی"
                onClick={(e) => {
                  e.stopPropagation();
                  if (onNextRef.current) onNextRef.current();
                  else playNextMedia();
                }}
                className="pointer-events-auto w-9 h-9 rounded-full bg-black/72 hover:bg-white/22 border border-white/18 text-white inline-flex items-center justify-center  shadow-lg transition hover:scale-105 active:scale-95"
              >
                <SkipForward className="w-4 h-4 fill-current" />
              </button>
            </div>

            {/* Bottom Row: Sleek Seek Bar + Time + Mute */}
            <div dir="ltr" className="flex flex-col gap-1 pointer-events-auto" onClick={(e) => e.stopPropagation()}>
              <CinemaProgressBar
                fallbackDuration={item.durationSec || 0}
                bufferedSec={bufferedSec}
                chapters={[]}
                loopA={null}
                loopB={null}
                onSeek={handleSeek}
                onScrubChange={setIsScrubbing}
              />
              <div className="flex items-center justify-between px-1.5 text-[10.5px] font-en font-semibold tabular-nums text-white/90">
                <PlayerTimeAndChapter fallbackDuration={item.durationSec || 0} chapters={[]} />
                <div className="flex items-center gap-1">
                  {videoRef.current && document.pictureInPictureEnabled && (
                    <button
                      type="button"
                      aria-label="پنجره سیستمی"
                      onClick={async (e) => {
                        e.stopPropagation();
                        try {
                          if (videoRef.current && !document.pictureInPictureElement) {
                            await videoRef.current.requestPictureInPicture();
                          }
                        } catch {}
                      }}
                      className="w-6 h-6 rounded-full hover:bg-white/18 text-white/85 hover:text-white inline-flex items-center justify-center transition"
                    >
                      <PictureInPicture2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={muted ? "وصل صدا" : "بی‌صدا"}
                    onClick={(e) => {
                      e.stopPropagation();
                      userUnlockedAudioRef.current = true; _sessionUserUnlockedAudio = true; iframeAudioUnlockedRef.current = true;
                      setAutoplayMutedFallback(false);
                      setMuted((m) => !m);
                    }}
                    className="w-6 h-6 rounded-full hover:bg-white/18 text-white/90 hover:text-white inline-flex items-center justify-center transition"
                  >
                    {muted || mpVolume === 0 ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {showCinemaHud && (!floatingPip || effectiveFullscreen) && (
        <div
          dir="ltr"
          onMouseEnter={() => bumpHud(4500)}
          onPointerDown={() => bumpHud(4500)}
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
                onClick={(e) => {
                  e.stopPropagation();
                  togglePlay();
                }}
                className="w-8 h-8 rounded-full hover:bg-white/15 active:scale-90 text-white inline-flex items-center justify-center transition-all duration-150 shrink-0"
              >
                {showVisualLoader && mpPlaying ? (
                  <Loader2 className="w-[18px] h-[18px] animate-spin text-accent" />
                ) : mpPlaying ? (
                  <Pause className="w-[18px] h-[18px]" />
                ) : (
                  <Play className="w-[18px] h-[18px] fill-current ml-0.5" />
                )}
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
                  onClick={() => { userUnlockedAudioRef.current = true; _sessionUserUnlockedAudio = true; iframeAudioUnlockedRef.current = true; setAutoplayMutedFallback(false); setMuted((m) => !m); }}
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
                      setAutoplayMutedFallback(false);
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
                  {loadingCaptions || loadingSubCues ? <Loader2 className="w-4 h-4 animate-spin text-accent" /> : <Subtitles className="w-4 h-4" />}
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

              {!compact && onToggleFloatingPip && !effectiveFullscreen && (
                <button
                  type="button"
                  onClick={() => onToggleFloatingPip()}
                  title="مینی‌پلیر درون‌برنامه‌ای هَما (بدون نوار بالا)"
                  className="hidden sm:inline-flex w-8 h-8 rounded-full hover:bg-white/15 text-white/85 hover:text-white items-center justify-center transition"
                >
                  <Minimize className="w-3.5 h-3.5" />
                </button>
              )}

              {!compact && (
                <button
                  type="button"
                  onClick={handleInstantPiP}
                  title="پنجره شناور روی همه برنامه‌ها PiP (کلید I)"
                  className="w-8 h-8 rounded-full hover:bg-white/15 text-white/90 hover:text-white inline-flex items-center justify-center transition"
                >
                  <PictureInPicture2 className="w-4 h-4" />
                </button>
              )}

              {onToggleFocusCinema && !compact && !effectiveFullscreen && (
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

              {onToggleTheater && !compact && !effectiveFullscreen && (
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

              {effectiveFullscreen && !compact && (
                <button
                  type="button"
                  onClick={toggleFsFillMode}
                  title={fsFillMode === "fill" ? "تغییر به نسبت اصلی ۱۶:۹ (بدون برش)" : "پر کردن کامل ویوپرت (بدون برش)"}
                  className={clsx(
                    "w-8 h-8 rounded-full hover:bg-white/15 inline-flex items-center justify-center transition",
                    fsFillMode === "fill" ? "text-accent bg-white/15" : "text-white/85 hover:text-white"
                  )}
                >
                  {fsFillMode === "fill" ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                </button>
              )}

              {!compact && (
                <button
                  type="button"
                  onClick={toggleContainerFullscreen}
                  title={effectiveFullscreen ? "خروج از تمام‌صفحه (F)" : "تمام‌صفحه افقی کامل (F)"}
                  className="w-8 h-8 rounded-full hover:bg-white/15 text-white/90 hover:text-white inline-flex items-center justify-center transition"
                >
                  {effectiveFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
