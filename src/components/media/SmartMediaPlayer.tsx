import React, { useEffect, useMemo, useRef, useState } from "react";
import type HlsType from "hls.js";
import {
  BookmarkPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  EyeOff,
  Gauge,
  Headphones,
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

interface DocumentPiP {
  requestWindow: (opts?: { width?: number; height?: number; disallowReturnToOpener?: boolean }) => Promise<Window>;
  window?: Window | null;
}

declare global {
  interface Window {
    documentPictureInPicture?: DocumentPiP;
  }
}

function buildSameOriginPipUrl(videoId: string, playlistId?: string, startSec = 0): string {
  const base = new URL("pip-player.html", window.location.href);
  base.searchParams.set("v", videoId);
  if (playlistId) base.searchParams.set("list", playlistId);
  if (startSec > 1) base.searchParams.set("start", String(Math.floor(startSec)));
  return base.toString();
}

export function preloadYouTubeIframeApi(): Promise<boolean> {
  return Promise.resolve(true);
}

type SettingsPanel = "root" | "quality" | "speed" | "subtitles";
type SubtitleSize = "sm" | "md" | "lg";

/* =========================================================================
   1. NATIVE HTML5 CINEMA PROGRESS BAR (Used ONLY on Native <video>/<audio> — NEVER duplicated over YouTube!)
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
        className="relative h-5 flex items-center cursor-pointer touch-none"
      >
        <div
          className={clsx(
            "relative w-full rounded-full bg-white/22 overflow-hidden transition-all duration-150",
            hoverFrac !== null || draggingFrac !== null ? "h-[6px]" : "h-[3.5px]"
          )}
        >
          <div className="absolute inset-y-0 left-0 bg-white/35 transition-[width] duration-200" style={{ width: `${bufferedPct}%` }} />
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
            <div className="absolute inset-y-0 bg-accent/90" style={{ left: `${loopAPct}%`, width: `${loopBPct - loopAPct}%` }} />
          )}
          {chapters.length > 1 &&
            chapters.slice(1).map((ch) => {
              const p = (ch.timeSec / totalDur) * 100;
              if (p <= 0 || p >= 100) return null;
              return <span key={ch.timeSec} className="absolute inset-y-0 w-[2px] bg-black/80" style={{ left: `${p}%` }} />;
            })}
        </div>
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

const QuickNoteTimeBadge: React.FC = () => {
  const currentTime = usePlannerStore((s) => s.mediaPlayer.currentTime);
  return (
    <span className="font-en tabular-nums text-[10.5px] opacity-85" dir="ltr">
      {formatDuration(currentTime) || "0:00"}
    </span>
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
    size === "sm" ? "text-xs sm:text-sm" : size === "lg" ? "text-base sm:text-xl" : "text-sm sm:text-base";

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
   2. MAIN SMART MEDIA PLAYER (Clean Zero-Overlap Architecture!)
      - Official YouTube Embed (0ms instant start, controls=1, Skip Ad 100% unobstructed,
        real 4K Quality, real logged-in session + slim Pro Strip BELOW iframe!)
      - Native HTML5 <video>/<audio> (local files or explicit Relay mode: full custom Cinema
        Progress Bar, Subtitles, Settings Gear & Native OS PiP!)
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

const YT_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const PRO_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];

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
  const pipWindowRef = useRef<Window | null>(null);
  const reportedStartRef = useRef<boolean>(false);
  const widgetIdRef = useRef<number>(_ytWidgetCounter++);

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
  const [fallbackIdx, setFallbackIdx] = useState<number>(0);
  const [muted, setMuted] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [ytBridgeReady, setYtBridgeReady] = useState(false);
  const [ytIframeLoaded, setYtIframeLoaded] = useState(false);
  const [bufferedSec, setBufferedSec] = useState(0);

  const [pipActive, setPipActive] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [nativeHudVisible, setNativeHudVisible] = useState(true);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsPanel, setSettingsPanel] = useState<SettingsPanel>("root");
  const [quickNoteOpen, setQuickNoteOpen] = useState(false);
  const [quickNoteText, setQuickNoteText] = useState("");
  const [quickNoteSec, setQuickNoteSec] = useState(0);
  const [autoNextCountdown, setAutoNextCountdown] = useState<number | null>(null);

  // Subtitles State (lazy loaded ONLY in Native mode when CC is toggled)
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

  // SPEED FIX: ONLY `"proxy"` runs the Worker `/api/streams` race!
  // Both `"direct"` and legacy `"auto"` start Official YouTube Embed in 0ms with ZERO stall!
  const ytMode: YouTubeEngineMode = ytModeSetting || "direct";
  const wantRelayStream = ytMode === "proxy";
  const posterThumb = item.videoId
    ? getFastThumbnailUrl(item.videoId, wantRelayStream ? "proxy" : "direct", ytProxyUrl, true)
    : item.thumbnail || "";

  // Capture saved resume timestamp ONCE per video change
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

  const bumpNativeHud = () => {
    setNativeHudVisible(true);
    if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
    hudTimerRef.current = window.setTimeout(() => {
      if (!settingsOpen && !quickNoteOpen && !isScrubbing && mpPlaying) {
        setNativeHudVisible(false);
      }
    }, 3000);
  };

  useEffect(() => {
    if (!mpPlaying || settingsOpen || quickNoteOpen || isScrubbing) {
      setNativeHudVisible(true);
      if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
    } else {
      bumpNativeHud();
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
  // 0ms INSTANT STREAM / EMBED INITIALIZATION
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
    reportedStartRef.current = false;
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

      // FAST-PATH (Default): Mount Official YouTube Embed in 0ms! ZERO /api/streams wait, ZERO /api/captions wait!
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
        if (preResolvedStream.subtitles?.length) setSubtitleTracks(preResolvedStream.subtitles);
        if (preResolvedStream.hlsUrl && !preResolvedStream.videoUrl) setPreferHls(true);
        else if (preResolvedStream.videoUrl) setSelectedQualityUrl(preResolvedStream.videoUrl);
        setLoading(false);
        return;
      }

      setLoading(true);
      resolveYouTubePlayable(vid, item.playlistId, "proxy", ytProxyUrl, reloadTick > 0)
        .then((resolved) => {
          if (cancelled) return;
          setYtStream(resolved);
          if (resolved.subtitles?.length) setSubtitleTracks(resolved.subtitles);
          if (resolved.hlsUrl && (!resolved.videoUrl || resolved.engine === "auth-web-safari")) {
            setPreferHls(true);
          } else if (resolved.videoUrl) {
            setSelectedQualityUrl(resolved.videoUrl);
          }
          onResolvedStream?.(resolved);
        })
        .catch(() => {
          if (!cancelled) {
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

  // Fetch WebVTT cues ONLY when subtitles are enabled in Native mode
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
  const nativeSrc = isLocalOrDirectAudio || isLocalOrDirectVideo
    ? localUrl || ""
    : useNativeYtAudio
    ? ytStream?.audioUrl || ytStream?.videoUrl || ""
    : useHlsPlayback
    ? ""
    : selectedQualityUrl || ytStream?.videoUrl || "";

  // Strictly memoized Official YouTube Embed URL (`controls=1`) — NEVER reloads on Theater, Fullscreen, Focus, or Speed!
  const officialEmbedSrc = useMemo(() => {
    if (!useOfficialEmbed || !item.videoId || pipActive) return "";
    const base = buildDirectEmbedUrl(item.videoId, item.playlistId, true, resumeStartRef.current);
    return `${base}&widgetid=${widgetIdRef.current}`;
  }, [useOfficialEmbed, item.videoId, item.playlistId, reloadTick, pipActive]);

  // =========================================================================
  // OFFICIAL YOUTUBE TWO-WAY POSTMESSAGE BRIDGE (Watch History + Auto-Next + A-B Loop + Speed)
  // =========================================================================
  useEffect(() => {
    if (!useOfficialEmbed || !item.videoId || pipActive) return;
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
      }

      if (msg.event === "onReady") {
        setYtBridgeReady(true);
        setYtIframeLoaded(true);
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
          if (item.videoId && !reportedStartRef.current) {
            reportedStartRef.current = true;
            const d = durRef.current || item.durationSec || 0;
            const c = Math.max(1, curTimeRef.current || resumeStartRef.current || 1);
            recordVideoWatchProgress(item.videoId, c, d);
            reportYouTubeWatchProgress(item.videoId, c, d, "start", ytProxyUrl);
          }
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
          playerState?: number;
        };
        if (typeof info.duration === "number" && info.duration > 0) {
          durRef.current = info.duration;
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
          if (item.videoId && info.currentTime > 1.5 && now - lastSaveTs > 8000) {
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
  }, [useOfficialEmbed, item.videoId, reloadTick, pipActive]);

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
        const hls = new Hls({ enableWorker: false, lowLatencyMode: false, backBufferLength: 60, maxBufferLength: 30 });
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
      curTimeRef.current = sec;
      sendYtCommand("seekTo", [sec, true]);
      sendYtCommand("playVideo");
      setMediaProgress(sec, durRef.current || item.durationSec || 0);
      setMediaPlaying(true);
    }
  }, [seekRequest?.nonce]);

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
      setIsFullscreen(Boolean(fsEl && playerContainerRef.current && fsEl === playerContainerRef.current));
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
    if (useOfficialEmbed) {
      curTimeRef.current = clamped;
      lastUiTickSecRef.current = Math.floor(clamped);
      sendYtCommand("seekTo", [clamped, true]);
      setMediaProgress(clamped, dur);
      if (item.videoId) {
        recordVideoWatchProgress(item.videoId, clamped, dur);
        reportYouTubeWatchProgress(item.videoId, clamped, dur, "seek", ytProxyUrl);
      }
    }
  };

  const togglePlay = () => {
    const el = activeMediaEl();
    if (el) {
      if (el.paused) {
        el.play().catch(() => {});
        setMediaPlaying(true);
      } else {
        el.pause();
        setMediaPlaying(false);
      }
      return;
    }
    if (useOfficialEmbed) {
      if (stateRef.current === 1 || mpPlaying) {
        sendYtCommand("pauseVideo");
        setMediaPlaying(false);
      } else {
        sendYtCommand("playVideo");
        setMediaPlaying(true);
      }
    }
  };

  // INSTANT 1-CLICK PiP: Native OS Video PiP for <video>, or Ultra-Lightweight Zero-Chrome 360x202 Always-On-Top Document PiP for YouTube Embed!
  const handleNativePiP = async () => {
    // 1. Toggle off if Document PiP window is already open
    if (pipWindowRef.current && !pipWindowRef.current.closed) {
      pipWindowRef.current.close();
      pipWindowRef.current = null;
      setPipActive(false);
      return;
    }

    // 2. Native OS borderless PiP when HTML5 <video> is mounted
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

    // 3. Instant Zero-Chrome Always-On-Top Document PiP (NO custom buttons, ONLY pure video + browser close!)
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
                reportYouTubeWatchProgress(d.videoId, d.currentTime, lastPipDur || item.durationSec || 0, "playing", ytProxyUrl);
              }
            }
          } else if (d.type === "sb-pip-ended" && d.videoId) {
            const finalD = lastPipDur || item.durationSec || lastPipSec || 60;
            recordVideoWatchProgress(d.videoId, finalD, finalD);
            reportYouTubeWatchProgress(d.videoId, finalD, finalD, "ended", ytProxyUrl);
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
            reportYouTubeWatchProgress(item.videoId, lastPipSec, lastPipDur || item.durationSec || 0, "paused", ytProxyUrl);
          }
          setPipActive(false);
        });
        return;
      } catch {
        setPipActive(false);
      }
    }

    // 4. Universal fallback for browsers without Document PiP
    if (item.videoId) {
      sendYtCommand("pauseVideo");
      window.open(buildSameOriginPipUrl(item.videoId, item.playlistId, startSec), "sb_yt_pip", "popup=yes,width=360,height=202,resizable=yes");
    }
  };

  const handleToggleNativeCC = async () => {
    if (!subtitleTracks.length && item.videoId) {
      const fetched = await fetchYouTubeCaptions(item.videoId, ytProxyUrl);
      if (fetched.length) {
        setSubtitleTracks(fetched);
        const pref = fetched.find((t) => t.code.startsWith("fa")) || fetched.find((t) => t.code.startsWith("en")) || fetched[0];
        if (pref) {
          setSelectedSubCode(pref.code);
          setSubtitlesEnabled(true);
          return;
        }
      }
      addToast("زیرنویسی برای این ویدیو یافت نشد.", { type: "warn" });
      return;
    }
    if (subtitlesEnabled) {
      setSubtitlesEnabled(false);
    } else {
      if (!selectedSubCode && subtitleTracks[0]) {
        setSelectedSubCode(subtitleTracks[0].code);
      }
      setSubtitlesEnabled(true);
    }
  };

  useEffect(() => {
    if (compact) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = (target?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.code === "Space" || e.code === "KeyK") {
        e.preventDefault();
        togglePlay();
      } else if (e.code === "KeyJ") {
        e.preventDefault();
        handleSeek(getCurrentSec() - 10);
      } else if (e.code === "KeyL") {
        e.preventDefault();
        handleSeek(getCurrentSec() + 10);
      } else if (e.code === "ArrowLeft") {
        e.preventDefault();
        handleSeek(getCurrentSec() - 5);
      } else if (e.code === "ArrowRight") {
        e.preventDefault();
        handleSeek(getCurrentSec() + 5);
      } else if (e.code === "KeyT" && onToggleTheater) {
        e.preventDefault();
        onToggleTheater();
      } else if (e.code === "KeyF") {
        e.preventDefault();
        toggleContainerFullscreen();
      } else if (e.code === "KeyI") {
        e.preventDefault();
        handleNativePiP();
      } else if (e.shiftKey && e.code === "KeyN") {
        e.preventDefault();
        if (onNextRef.current) onNextRef.current();
        else playNextMedia();
      } else if (e.shiftKey && e.code === "KeyP") {
        e.preventDefault();
        if (onPrevRef.current) onPrevRef.current();
        else playPrevMedia();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [compact, onToggleTheater]);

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
      return;
    }
    onCaptureTimestamp?.(sec);
  };

  const activeNativeQualityLabel = useMemo(() => {
    if (useHlsPlayback) {
      if (selectedHlsLevel === -1) return "خودکار";
      return hlsLevels.find((l) => l.index === selectedHlsLevel)?.label || "خودکار";
    }
    if (useNativeYtVideo && ytStream?.qualities.length) {
      return ytStream.qualities.find((q) => q.url === selectedQualityUrl)?.label || ytStream.qualities[0].label;
    }
    return "خودکار";
  }, [useHlsPlayback, selectedHlsLevel, hlsLevels, useNativeYtVideo, ytStream, selectedQualityUrl]);

  const titleBidi = useMemo(() => getBidiTextClasses(item.title), [item.title]);

  return (
    <div
      ref={playerContainerRef}
      className={clsx(
        "sb-player-shell rounded-2xl overflow-hidden border border-line bg-surface shadow-lg flex flex-col relative",
        isFullscreen && "w-screen h-screen rounded-none border-0 bg-black"
      )}
    >
      {/* =========================================================
          VIDEO STAGE (100% UNOBSTRUCTED IN EMBED MODE — ZERO OVERLAP!)
         ========================================================= */}
      <div
        onMouseMove={isNativeElement ? bumpNativeHud : undefined}
        onMouseLeave={
          isNativeElement
            ? () => {
                if (mpPlaying && !settingsOpen && !quickNoteOpen && !isScrubbing) setNativeHudVisible(false);
              }
            : undefined
        }
        className={clsx(
          "relative bg-black flex items-center justify-center overflow-hidden",
          isFullscreen
            ? "flex-1 w-full min-h-0"
            : compact
            ? "min-h-[168px]"
            : theaterMode
            ? "aspect-video max-h-[76vh] w-full"
            : "aspect-video w-full"
        )}
      >
        {((useOfficialEmbed && !ytIframeLoaded) || loading) && posterThumb && (
          <img
            src={posterThumb}
            alt=""
            className="pointer-events-none absolute inset-0 z-0 w-full h-full object-cover opacity-45"
          />
        )}

        {loading && (
          <div className="absolute inset-0 z-20 flex items-center justify-center pointer-events-none">
            <div className="px-4 py-2 rounded-full bg-black/75 backdrop-blur-md border border-white/10 flex items-center gap-2 text-xs text-white font-bold shadow-xl">
              <Loader2 className="w-4 h-4 animate-spin text-accent" />
              <span>در حال اتصال به پخش...</span>
            </div>
          </div>
        )}

        {/* Auto-Next Countdown Overlay (ONLY shown after video ends!) */}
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

        {/* Embed Restriction Recovery */}
        {embedErrorCode !== null && useOfficialEmbed && (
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
                if (isYouTube) {
                  setYtStream((prev) =>
                    prev ? { ...prev, source: "direct-embed", videoUrl: undefined, audioUrl: undefined, hlsUrl: undefined } : prev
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

            {/* Custom Subtitles Overlay for Native HTML5 Video */}
            <BilingualSubtitleOverlay
              cues={subtitleCues}
              enabled={subtitlesEnabled && !pipActive}
              size={subtitleSize}
              controlsVisible={nativeHudVisible}
            />

            {/* Full Custom Cinema Overlay Controls ONLY for Native HTML5 Video! */}
            <div
              dir="ltr"
              className={clsx(
                "absolute bottom-0 inset-x-0 z-30 flex flex-col pt-8 pb-1.5 bg-gradient-to-t from-black/92 via-black/68 to-transparent text-white transition-opacity duration-200",
                nativeHudVisible ? "opacity-100" : "opacity-0 pointer-events-none"
              )}
            >
              <CinemaProgressBar
                fallbackDuration={item.durationSec || 0}
                bufferedSec={bufferedSec}
                chapters={chapters}
                loopA={loopA}
                loopB={loopB}
                onSeek={handleSeek}
                onScrubChange={setIsScrubbing}
              />

              <div className="px-3 sm:px-4 pb-1 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
                  <button
                    type="button"
                    title={mpPlaying ? "توقف (Space)" : "پخش (Space)"}
                    onClick={togglePlay}
                    className="w-8 h-8 rounded-full hover:bg-white/15 text-white inline-flex items-center justify-center transition shrink-0"
                  >
                    {mpPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current ml-0.5" />}
                  </button>
                  <button
                    type="button"
                    title="ویدیوی قبلی (Shift+P)"
                    onClick={() => (onPrevOverride ? onPrevOverride() : playPrevMedia())}
                    className="w-7 h-7 rounded-full hover:bg-white/15 text-white/85 hover:text-white inline-flex items-center justify-center transition"
                  >
                    <SkipBack className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    title="ویدیوی بعدی (Shift+N)"
                    onClick={() => (onNextOverride ? onNextOverride() : playNextMedia())}
                    className="w-7 h-7 rounded-full hover:bg-white/15 text-white/85 hover:text-white inline-flex items-center justify-center transition"
                  >
                    <SkipForward className="w-4 h-4" />
                  </button>
                  <div className="hidden sm:flex items-center gap-1.5 px-1">
                    <button
                      type="button"
                      title={muted ? "وصل صدا" : "بی‌صدا"}
                      onClick={() => setMuted((m) => !m)}
                      className="w-7 h-7 rounded-full hover:bg-white/15 text-white/85 hover:text-white inline-flex items-center justify-center"
                    >
                      {muted || mpVolume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                    </button>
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
                      className="sb-range w-14"
                    />
                  </div>
                  <PlayerTimeAndChapter fallbackDuration={item.durationSec || 0} chapters={chapters} />
                </div>

                <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={handleToggleLoopAB}
                    title="تکرار بازه A تا B"
                    className={clsx(
                      "hidden sm:inline-flex h-7 px-2 rounded-lg text-[10.5px] font-bold font-en tabular-nums items-center transition",
                      loopA !== null && loopB !== null
                        ? "bg-accent text-accent-fg"
                        : loopA !== null
                        ? "bg-accent/25 text-accent"
                        : "text-white/80 hover:bg-white/15 hover:text-white"
                    )}
                  >
                    {loopA === null ? "A↔B" : loopB === null ? `A ${formatDuration(loopA) || "0:00"}` : `${formatDuration(loopA) || "0:00"}↔${formatDuration(loopB)}`}
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleNativeCC}
                    title="زیرنویس"
                    className="relative w-8 h-8 rounded-full hover:bg-white/15 text-white/90 hover:text-white inline-flex items-center justify-center"
                  >
                    <Subtitles className="w-4 h-4" />
                    {subtitlesEnabled && <span className="absolute bottom-1 inset-x-2 h-[2.5px] rounded-full bg-[#ff0033]" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSettingsOpen((o) => !o);
                      setSettingsPanel("root");
                    }}
                    title="تنظیمات"
                    className={clsx(
                      "w-8 h-8 rounded-full hover:bg-white/15 text-white/90 hover:text-white inline-flex items-center justify-center transition",
                      settingsOpen && "bg-white/20 rotate-45"
                    )}
                  >
                    <Settings className="w-4 h-4 transition-transform" />
                  </button>
                  <button
                    type="button"
                    onClick={handleNativePiP}
                    title="تصویر در تصویر بومی مرورگر (PiP)"
                    className={clsx(
                      "w-8 h-8 rounded-full hover:bg-white/15 inline-flex items-center justify-center",
                      pipActive ? "text-accent bg-white/15" : "text-white/90 hover:text-white"
                    )}
                  >
                    <PictureInPicture2 className="w-4 h-4" />
                  </button>
                  {onToggleTheater && !compact && !isFullscreen && (
                    <button
                      type="button"
                      onClick={onToggleTheater}
                      title="حالت تئاتر (T)"
                      className={clsx(
                        "hidden md:inline-flex w-8 h-8 rounded-full hover:bg-white/15 items-center justify-center",
                        theaterMode ? "text-accent bg-white/15" : "text-white/85 hover:text-white"
                      )}
                    >
                      {theaterMode ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={toggleContainerFullscreen}
                    title="تمام‌صفحه (F)"
                    className="w-8 h-8 rounded-full hover:bg-white/15 text-white/90 hover:text-white inline-flex items-center justify-center"
                  >
                    {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </div>

            {/* Settings Popover for Native HTML5 Video */}
            {settingsOpen && (
              <div
                dir="rtl"
                className="absolute bottom-18 right-3 sm:right-4 z-50 w-60 max-h-[68%] overflow-y-auto rounded-2xl bg-[#12141a]/95 backdrop-blur-xl border border-white/14 text-white shadow-2xl py-2 animate-pop"
              >
                {settingsPanel === "root" && (
                  <div className="flex flex-col text-xs">
                    <button
                      type="button"
                      onClick={() => setSettingsPanel("quality")}
                      className="w-full px-3.5 py-2.5 hover:bg-white/10 flex items-center justify-between"
                    >
                      <span className="inline-flex items-center gap-2 font-bold">
                        <Sliders className="w-4 h-4 text-white/75" />
                        <span>کیفیت</span>
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] text-white/70 font-en">
                        <span>{activeNativeQualityLabel}</span>
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSettingsPanel("speed")}
                      className="w-full px-3.5 py-2.5 hover:bg-white/10 flex items-center justify-between"
                    >
                      <span className="inline-flex items-center gap-2 font-bold">
                        <Gauge className="w-4 h-4 text-white/75" />
                        <span>سرعت پخش</span>
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] text-white/70 font-en">
                        <span>{mpPlaybackRate}x</span>
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSettingsPanel("subtitles")}
                      className="w-full px-3.5 py-2.5 hover:bg-white/10 flex items-center justify-between"
                    >
                      <span className="inline-flex items-center gap-2 font-bold">
                        <Subtitles className="w-4 h-4 text-white/75" />
                        <span>زیرنویس</span>
                      </span>
                      <span className="text-[11px] text-white/70">{subtitlesEnabled ? "روشن" : "خاموش"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setMediaAudioOnly(!mpAudioOnly)}
                      className="w-full px-3.5 py-2.5 hover:bg-white/10 flex items-center justify-between"
                    >
                      <span className="inline-flex items-center gap-2 font-bold">
                        {mpAudioOnly ? <Video className="w-4 h-4 text-accent" /> : <Headphones className="w-4 h-4 text-white/75" />}
                        <span>فقط صدا</span>
                      </span>
                      <span className="text-[11px] text-white/70">{mpAudioOnly ? "فعال" : "خاموش"}</span>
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
                          <span>خودکار</span>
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
                    {PRO_SPEEDS.map((sp) => (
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
                        {mpPlaybackRate === sp && <Check className="w-4 h-4 text-accent" />}
                      </button>
                    ))}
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
                      <span>زیرنویس</span>
                    </button>
                    <div className="px-3.5 py-2 border-b border-white/10 flex items-center justify-between">
                      <span className="text-[11px] text-white/70">اندازه:</span>
                      <div className="flex items-center gap-1">
                        {(["sm", "md", "lg"] as SubtitleSize[]).map((sz) => (
                          <button
                            key={sz}
                            type="button"
                            onClick={() => setSubtitleSize(sz)}
                            className={clsx(
                              "px-2 py-0.5 rounded text-[10px] font-bold",
                              subtitleSize === sz ? "bg-accent text-accent-fg" : "bg-white/10 text-white/75"
                            )}
                          >
                            {sz === "sm" ? "کوچک" : sz === "lg" ? "بزرگ" : "متوسط"}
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
                    {subtitleTracks.map((tr) => (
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
                    ))}
                  </div>
                )}
              </div>
            )}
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
        ) : useOfficialEmbed && pipActive ? (
          <div className="relative z-10 w-full h-full flex flex-col items-center justify-center gap-3 p-6 text-center bg-[#0a0b0e]">
            {posterThumb && (
              <img src={posterThumb} alt="" className="absolute inset-0 w-full h-full object-cover opacity-20 blur-md scale-105 pointer-events-none" />
            )}
            <PictureInPicture2 className="relative z-10 w-8 h-8 text-accent" />
            <div className="relative z-10 text-xs sm:text-sm font-bold text-white">در حال پخش در پنجره شناور (PiP)</div>
            <button
              type="button"
              onClick={handleNativePiP}
              className="relative z-10 h-8 px-4 rounded-full bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold transition"
            >
              بازگردانی ویدیو به صفحه
            </button>
          </div>
        ) : useOfficialEmbed && officialEmbedSrc ? (
          <div className="relative z-10 w-full h-full">
            <iframe
              ref={ytIframeRef}
              key={`${item.videoId}-${reloadTick}`}
              src={officialEmbedSrc}
              title={item.title}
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
              className="w-full h-full border-0 block"
            />
          </div>
        ) : null}

        {/* Fullscreen Side Hover Zones for Instant Previous (Left) / Next (Right) Video Switching! */}
        {isFullscreen && !pipActive && (
          <>
            <div
              dir="ltr"
              className="group/fsprev absolute left-0 top-1/2 -translate-y-1/2 z-30 h-32 w-16 flex items-center justify-start pl-3"
            >
              <button
                type="button"
                title={prevItemTitle ? `ویدیوی قبلی: ${prevItemTitle} (Shift+P)` : "ویدیوی قبلی (Shift+P)"}
                onClick={() => (onPrevOverride ? onPrevOverride() : playPrevMedia())}
                className="w-11 h-11 rounded-full bg-black/70 hover:bg-accent hover:text-accent-fg border border-white/15 backdrop-blur-md text-white inline-flex items-center justify-center shadow-2xl opacity-0 group-hover/fsprev:opacity-100 focus:opacity-100 transition-opacity duration-200"
              >
                <ChevronLeft className="w-6 h-6" />
              </button>
            </div>
            <div
              dir="ltr"
              className="group/fsnext absolute right-0 top-1/2 -translate-y-1/2 z-30 h-32 w-16 flex items-center justify-end pr-3"
            >
              <button
                type="button"
                title={nextItemTitle ? `ویدیوی بعدی: ${nextItemTitle} (Shift+N)` : "ویدیوی بعدی (Shift+N)"}
                onClick={() => (onNextOverride ? onNextOverride() : playNextMedia())}
                className="w-11 h-11 rounded-full bg-black/70 hover:bg-accent hover:text-accent-fg border border-white/15 backdrop-blur-md text-white inline-flex items-center justify-center shadow-2xl opacity-0 group-hover/fsnext:opacity-100 focus:opacity-100 transition-opacity duration-200"
              >
                <ChevronRight className="w-6 h-6" />
              </button>
            </div>
          </>
        )}

        {/* Inline Quick Timestamp Note Popover (Centered above bottom edge — works in Normal & Fullscreen!) */}
        {quickNoteOpen && onQuickSaveNote && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!quickNoteText.trim()) return;
              onQuickSaveNote(quickNoteSec, quickNoteText);
              setQuickNoteText("");
              setQuickNoteOpen(false);
            }}
            className="absolute top-3 left-1/2 -translate-x-1/2 z-50 w-[min(94%,480px)] p-2 rounded-2xl bg-[#111318]/94 backdrop-blur-xl border border-white/15 shadow-2xl flex items-center gap-2 animate-pop"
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
      </div>

      {/* =========================================================
          SLIM NON-OVERLAPPING PRO TOOLS STRIP (BELOW IFRAME — ZERO OVERLAP WITH SKIP AD OR PROGRESS BAR!)
          Shown for Official YouTube Embed & Audio-Only; works cleanly in Normal, Theater & Fullscreen!
         ========================================================= */}
      {(useOfficialEmbed || useNativeYtAudio || isLocalOrDirectAudio || (isLocalOrDirectVideo && mpAudioOnly)) && (
        <div
          dir="ltr"
          className={clsx(
            "shrink-0 px-3 sm:px-3.5 py-2 flex items-center justify-between gap-2 flex-wrap border-t",
            isFullscreen ? "bg-[#0d0f13] border-white/10 text-white" : "bg-surface border-line"
          )}
        >
          {/* LEFT: Prev · Next · Shuffle · Repeat · A↔B · Quick Note */}
          <div className="flex items-center gap-1 sm:gap-1.5 flex-wrap">
            {(useNativeYtAudio || isLocalOrDirectAudio || (isLocalOrDirectVideo && mpAudioOnly)) && (
              <button
                type="button"
                title={mpPlaying ? "توقف" : "پخش"}
                onClick={togglePlay}
                className="w-8 h-8 rounded-full bg-accent text-accent-fg inline-flex items-center justify-center shrink-0"
              >
                {mpPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current ml-0.5" />}
              </button>
            )}

            <div
              className={clsx(
                "flex items-center gap-0.5 rounded-full p-0.5 border",
                isFullscreen ? "bg-white/8 border-white/12" : "bg-surface-2/80 border-line"
              )}
            >
              <button
                type="button"
                title={prevItemTitle ? `قبلی: ${prevItemTitle} (Shift+P)` : "ویدیوی قبلی (Shift+P)"}
                onClick={() => (onPrevOverride ? onPrevOverride() : playPrevMedia())}
                className={clsx(
                  "h-7 px-2 rounded-full inline-flex items-center gap-1 text-[11px] font-bold transition",
                  isFullscreen ? "text-white/85 hover:bg-white/15 hover:text-white" : "text-ink-2 hover:bg-elevated hover:text-ink-1"
                )}
              >
                <SkipBack className="w-3.5 h-3.5" />
                {isFullscreen && <span className="hidden sm:inline font-fa">قبلی</span>}
              </button>
              <button
                type="button"
                title={nextItemTitle ? `بعدی: ${nextItemTitle} (Shift+N)` : "ویدیوی بعدی (Shift+N)"}
                onClick={() => (onNextOverride ? onNextOverride() : playNextMedia())}
                className={clsx(
                  "h-7 px-2 rounded-full inline-flex items-center gap-1 text-[11px] font-bold transition",
                  isFullscreen ? "text-white/85 hover:bg-white/15 hover:text-white" : "text-ink-2 hover:bg-elevated hover:text-ink-1"
                )}
              >
                {isFullscreen && <span className="hidden sm:inline font-fa">بعدی</span>}
                <SkipForward className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              title="تصادفی"
              onClick={toggleMediaShuffle}
              className={clsx(
                "w-7 h-7 rounded-full inline-flex items-center justify-center transition",
                mpShuffle
                  ? "bg-accent-soft text-accent"
                  : isFullscreen
                  ? "text-white/65 hover:bg-white/12 hover:text-white"
                  : "text-ink-3 hover:bg-surface-2 hover:text-ink-1"
              )}
            >
              <Shuffle className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              title={mpRepeat === "one" ? "تکرار همین ویدیو" : mpRepeat === "all" ? "تکرار کل لیست" : "بدون تکرار"}
              onClick={cycleMediaRepeat}
              className={clsx(
                "w-7 h-7 rounded-full inline-flex items-center justify-center transition",
                mpRepeat !== "off"
                  ? "bg-accent-soft text-accent"
                  : isFullscreen
                  ? "text-white/65 hover:bg-white/12 hover:text-white"
                  : "text-ink-3 hover:bg-surface-2 hover:text-ink-1"
              )}
            >
              {mpRepeat === "one" ? <Repeat1 className="w-3.5 h-3.5" /> : <Repeat className="w-3.5 h-3.5" />}
            </button>

            {!compact && (
              <button
                type="button"
                onClick={handleToggleLoopAB}
                title="تکرار بازه دلخواه A تا B"
                className={clsx(
                  "h-7 px-2.5 rounded-full text-[11px] font-bold font-en tabular-nums border transition inline-flex items-center",
                  loopA !== null && loopB !== null
                    ? "bg-accent text-accent-fg border-accent"
                    : loopA !== null
                    ? "bg-accent-soft text-accent border-accent-border"
                    : isFullscreen
                    ? "bg-white/8 text-white/85 border-white/12 hover:bg-white/15"
                    : "bg-surface-2/80 text-ink-2 border-line hover:text-ink-1"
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
                  "h-7 px-2.5 rounded-full text-[11px] font-bold border inline-flex items-center gap-1.5 transition",
                  quickNoteOpen
                    ? "bg-accent text-accent-fg border-accent"
                    : isFullscreen
                    ? "bg-white/8 border-white/15 text-white hover:bg-white/18"
                    : "bg-accent-soft border-accent-border text-accent hover:bg-accent hover:text-accent-fg"
                )}
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                <span className="hidden sm:inline font-fa">یادداشت</span>
                <QuickNoteTimeBadge />
              </button>
            )}

            {isFullscreen && (
              <span
                dir={titleBidi.dir}
                className={clsx(titleBidi.className, "hidden lg:inline text-xs font-bold text-white/75 truncate max-w-[260px] ml-2")}
              >
                {item.title}
              </span>
            )}
          </div>

          {/* RIGHT: Speed · Native PiP Tip · Focus · Theater · Pro Fullscreen · Open in YouTube */}
          <div className="flex items-center gap-1.5">
            <select
              aria-label="سرعت پخش"
              value={Math.min(2, mpPlaybackRate)}
              onChange={(e) => setMediaPlaybackRate(Number(e.target.value))}
              className={clsx(
                "h-7 rounded-full border pr-2.5 pl-7 text-[11px] font-en font-bold tabular-nums transition",
                isFullscreen
                  ? "bg-white/10 border-white/15 text-white [&>option]:text-black"
                  : "bg-surface-2/80 border-line text-ink-1 hover:border-line-strong"
              )}
            >
              {YT_SPEEDS.map((sp) => (
                <option key={sp} value={sp}>{sp}x</option>
              ))}
            </select>

            <div
              className={clsx(
                "flex items-center gap-0.5 rounded-full p-0.5 border",
                isFullscreen ? "bg-white/8 border-white/12" : "bg-surface-2/80 border-line"
              )}
            >
              {!compact && (
                <button
                  type="button"
                  title={pipActive ? "بستن PiP و بازگردانی ویدیو (I)" : "پخش شناور فوری PiP (کلید I)"}
                  onClick={handleNativePiP}
                  className={clsx(
                    "w-7 h-7 rounded-full inline-flex items-center justify-center transition",
                    pipActive
                      ? "bg-accent text-accent-fg"
                      : isFullscreen
                      ? "text-white/80 hover:bg-white/15 hover:text-white"
                      : "text-ink-2 hover:bg-elevated hover:text-ink-1"
                  )}
                >
                  <PictureInPicture2 className="w-3.5 h-3.5" />
                </button>
              )}

              {onToggleFocusCinema && !compact && !isFullscreen && (
                <button
                  type="button"
                  title={focusCinema ? "نمایش پیشنهادها و نظرات" : "حالت تمرکز (مخفی کردن حاشیه)"}
                  onClick={onToggleFocusCinema}
                  className={clsx(
                    "w-7 h-7 rounded-full inline-flex items-center justify-center transition",
                    focusCinema ? "bg-accent text-accent-fg" : "text-ink-2 hover:bg-elevated hover:text-ink-1"
                  )}
                >
                  <EyeOff className="w-3.5 h-3.5" />
                </button>
              )}

              {onToggleTheater && !compact && !isFullscreen && (
                <button
                  type="button"
                  title={theaterMode ? "خروج از حالت تئاتر (T)" : "حالت تئاتر تمام‌عرض (T)"}
                  onClick={onToggleTheater}
                  className={clsx(
                    "hidden md:inline-flex w-7 h-7 rounded-full items-center justify-center transition",
                    theaterMode ? "bg-accent text-accent-fg" : "text-ink-2 hover:bg-elevated hover:text-ink-1"
                  )}
                >
                  {theaterMode ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                </button>
              )}

              {!compact && (
                <button
                  type="button"
                  title={isFullscreen ? "خروج از تمام‌صفحه (F)" : "تمام‌صفحه با ابزارهای قبلی/بعدی و یادداشت (F)"}
                  onClick={toggleContainerFullscreen}
                  className={clsx(
                    "w-7 h-7 rounded-full inline-flex items-center justify-center transition",
                    isFullscreen
                      ? "bg-accent text-accent-fg"
                      : "text-ink-2 hover:bg-elevated hover:text-ink-1"
                  )}
                >
                  {isFullscreen ? <Minimize className="w-3.5 h-3.5" /> : <Maximize className="w-3.5 h-3.5" />}
                </button>
              )}

              {isYouTube && item.videoId && !isFullscreen && (
                <a
                  href={`https://www.youtube.com/watch?v=${item.videoId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="باز کردن در یوتیوب"
                  className="w-7 h-7 rounded-full text-ink-3 hover:bg-elevated hover:text-ink-1 inline-flex items-center justify-center transition"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
