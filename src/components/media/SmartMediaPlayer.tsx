import React, { useEffect, useMemo, useRef, useState } from "react";
import type HlsType from "hls.js";
import {
  BookmarkPlus,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  EyeOff,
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
  Shuffle,
  SkipBack,
  SkipForward,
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
  formatDuration,
  getEffectiveProxyUrl,
  getFastThumbnailUrl,
  reportYouTubeWatchProgress,
  resolveYouTubePlayable,
  type ResolvedYouTubeStream,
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

/* =========================================================================
   ISOLATED TIME-SUBSCRIBING LEAF COMPONENTS (Prevents re-rendering the player!)
   ========================================================================= */
const PlayerSeekBar: React.FC<{
  fallbackDuration: number;
  isFullscreen: boolean;
  onSeek: (sec: number) => void;
}> = ({ fallbackDuration, isFullscreen, onSeek }) => {
  const currentTime = usePlannerStore((s) => s.mediaPlayer.currentTime);
  const duration = usePlannerStore((s) => s.mediaPlayer.duration);
  const maxDur = Math.max(1, Math.floor(duration || fallbackDuration || 100));
  const curVal = Math.min(Math.floor(currentTime || 0), maxDur);

  return (
    <div className={clsx("px-3.5 pt-2 pb-0.5 flex items-center gap-2.5", isFullscreen && "px-5 pt-3")} dir="ltr">
      <input
        type="range"
        aria-label="موقعیت پخش"
        min={0}
        max={maxDur}
        value={curVal}
        onChange={(e) => onSeek(Number(e.target.value))}
        className="sb-range flex-1"
      />
    </div>
  );
};

const PlayerTimeReadout: React.FC<{
  fallbackDuration: number;
  isFullscreen: boolean;
}> = ({ fallbackDuration, isFullscreen }) => {
  const currentTime = usePlannerStore((s) => s.mediaPlayer.currentTime);
  const duration = usePlannerStore((s) => s.mediaPlayer.duration);
  const dur = duration || fallbackDuration || 0;

  return (
    <span
      dir="ltr"
      className={clsx(
        "text-[11.5px] font-en tabular-nums select-none px-1.5 whitespace-nowrap",
        isFullscreen ? "text-white/85" : "text-ink-2"
      )}
    >
      <span>{formatDuration(currentTime) || "0:00"}</span>
      <span className="opacity-45 mx-1">/</span>
      <span className="opacity-70">{formatDuration(dur) || "--:--"}</span>
    </span>
  );
};

const PlayerCaptureNoteBtn: React.FC<{
  isFullscreen: boolean;
  onClick: () => void;
}> = ({ isFullscreen, onClick }) => {
  const currentTime = usePlannerStore((s) => s.mediaPlayer.currentTime);
  return (
    <button
      type="button"
      onClick={onClick}
      title="ثبت یادداشت در همین لحظه"
      className={clsx(
        "h-8 px-2.5 rounded-full text-[11px] font-bold inline-flex items-center gap-1.5 transition shrink-0",
        isFullscreen
          ? "bg-white/12 hover:bg-accent hover:text-accent-fg border border-white/15 text-white"
          : "bg-accent-soft border border-accent-border text-accent hover:bg-accent hover:text-accent-fg"
      )}
    >
      <BookmarkPlus className="w-3.5 h-3.5" />
      <span className="hidden sm:inline font-fa">یادداشت</span>
      <span className="font-en tabular-nums text-[10.5px]" dir="ltr">
        {formatDuration(currentTime) || "0:00"}
      </span>
    </button>
  );
};

interface Props {
  item: MediaItem;
  compact?: boolean;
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
  // Fine-grained Zustand subscriptions: NEVER subscribe to `mediaPlayer.currentTime` here!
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
  const widgetIdRef = useRef<number>(_ytWidgetCounter++);

  // Live mutable refs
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
  const [pipActive, setPipActive] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fsHudVisible, setFsHudVisible] = useState(true);
  const [fsNoteOpen, setFsNoteOpen] = useState(false);
  const [fsNoteText, setFsNoteText] = useState("");
  const [fsNoteSec, setFsNoteSec] = useState(0);
  const [stallWarning, setStallWarning] = useState(false);
  const [autoNextCountdown, setAutoNextCountdown] = useState<number | null>(null);

  // A-B Segment Loop
  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const loopARef = useRef<number | null>(null);
  const loopBRef = useRef<number | null>(null);
  loopARef.current = loopA;
  loopBRef.current = loopB;

  const ytMode: YouTubeEngineMode = ytModeSetting || "direct";
  const effectiveProxy = getEffectiveProxyUrl(ytProxyUrl);
  const posterThumb = item.videoId
    ? getFastThumbnailUrl(item.videoId, ytMode, ytProxyUrl, true)
    : item.thumbnail || "";

  // Read saved resume timestamp ONCE per video change (never re-subscribe to youtubeWatchProgress!)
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
    setAutoNextCountdown(null);
    setFsNoteOpen(false);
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
      if (ytMode === "direct") {
        setYtStream({
          source: "direct-embed",
          videoId: item.videoId,
          title: item.title,
          channel: item.channel || "",
          durationSec: item.durationSec || 0,
          thumbnail: posterThumb,
          qualities: [],
          related: [],
          embedUrl: buildDirectEmbedUrl(item.videoId, item.playlistId, true, resumeStartRef.current),
        });
        setLoading(false);
        return;
      }

      if (preResolvedStream && preResolvedStream.videoId === item.videoId && reloadTick === 0) {
        setYtStream(preResolvedStream);
        if (preResolvedStream.hlsUrl && !preResolvedStream.videoUrl) setPreferHls(true);
        else if (preResolvedStream.videoUrl) setSelectedQualityUrl(preResolvedStream.videoUrl);
        setLoading(false);
        return;
      }

      setLoading(true);
      resolveYouTubePlayable(item.videoId, item.playlistId, ytMode, ytProxyUrl, reloadTick > 0)
        .then((resolved) => {
          if (cancelled) return;
          setYtStream(resolved);
          if (resolved.hlsUrl && (!resolved.videoUrl || resolved.engine === "auth-web-safari")) {
            setPreferHls(true);
          } else if (resolved.videoUrl) {
            setSelectedQualityUrl(resolved.videoUrl);
          }
          onResolvedStream?.(resolved);
        })
        .catch(() => {
          if (!cancelled) setErrorMsg("خطا در دریافت جریان پخش ویدیو.");
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
      return () => { cancelled = true; };
    }
  }, [item.id, item.kind, item.videoId, item.playlistId, item.localBlobKey, item.url, ytMode, ytProxyUrl, reloadTick, preResolvedStream]);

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
  const useOfficialYtPlayer = Boolean(
    isYouTube && !loading && !useNativeYtAudio && !useNativeYtVideo && (ytMode === "direct" || !effectiveProxy)
  );
  const showRelayUnavailable =
    isYouTube && !loading && !useNativeYtAudio && !useNativeYtVideo && !useOfficialYtPlayer && !errorMsg;

  const isNativeElement = isLocalOrDirectAudio || isLocalOrDirectVideo || useNativeYtAudio || useNativeYtVideo;
  const hasControllablePlayer = isNativeElement || useOfficialYtPlayer;

  const nativeSrc = isLocalOrDirectAudio || isLocalOrDirectVideo
    ? localUrl || ""
    : useNativeYtAudio
    ? ytStream?.audioUrl || ytStream?.videoUrl || ""
    : useHlsPlayback
    ? ""
    : selectedQualityUrl || ytStream?.videoUrl || "";

  // STRICTLY MEMOIZED Embed URL — NEVER recalculates on Theater, Fullscreen, Focus, Volume, or Speed changes!
  const officialEmbedSrc = useMemo(() => {
    if (!useOfficialYtPlayer || !item.videoId || pipActive) return "";
    const base = buildDirectEmbedUrl(item.videoId, item.playlistId, true, resumeStartRef.current);
    return `${base}&widgetid=${widgetIdRef.current}`;
  }, [useOfficialYtPlayer, item.videoId, item.playlistId, reloadTick, pipActive]);

  // =========================================================================
  // DIRECT TWO-WAY POSTMESSAGE BRIDGE (1Hz Throttled UI + 12s Store Persistence)
  // =========================================================================
  useEffect(() => {
    if (!useOfficialYtPlayer || !item.videoId || pipActive) return;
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
        const code = Number(msg.info) || 150;
        setEmbedErrorCode(code);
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
          playerState?: number;
        };
        if (typeof info.duration === "number" && info.duration > 0) {
          durRef.current = info.duration;
        }
        if (typeof info.currentTime === "number" && Number.isFinite(info.currentTime)) {
          curTimeRef.current = info.currentTime;

          // A-B Segment Loop check (instant precision)
          const a = loopARef.current;
          const b = loopBRef.current;
          if (a !== null && b !== null && b > a + 0.5 && info.currentTime >= b) {
            sendYtCommand("seekTo", [a, true]);
          }

          // Throttle Zustand seekbar updates to 1Hz (once per integer second) -> eliminates 4x/sec overhead!
          const intSec = Math.floor(info.currentTime);
          if (intSec !== lastUiTickSecRef.current) {
            lastUiTickSecRef.current = intSec;
            setMediaProgress(info.currentTime, durRef.current || item.durationSec || 0);
          }

          // Persist watch progress every 12s during playback (plus immediately on pause/end/unmount)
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
  }, [useOfficialYtPlayer, item.videoId, reloadTick, pipActive]);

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
          if (mpPlaying) videoEl.play().catch(() => {});
        });

        hls.on(Hls.Events.ERROR, (_evt, data) => {
          if (cancelled || !data.fatal) return;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            if (ytStream?.videoUrl && preferHls) {
              hls.destroy();
              hlsRef.current = null;
              setPreferHls(false);
              setSelectedQualityUrl(ytStream.videoUrl);
              return;
            }
            setErrorMsg("جریان ریلی این ویدیو آماده نبود.");
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError();
          } else {
            hls.destroy();
            hlsRef.current = null;
            if (ytStream?.videoUrl) {
              setPreferHls(false);
              setSelectedQualityUrl(ytStream.videoUrl);
            } else {
              setErrorMsg("خطا در پخش جریان ویدیو.");
            }
          }
        });

        hls.loadSource(hlsUrl);
        hls.attachMedia(videoEl);
      } else if (videoEl.canPlayType("application/vnd.apple.mpegurl")) {
        videoEl.src = hlsUrl;
        if (mpPlaying) videoEl.play().catch(() => {});
      } else if (ytStream?.videoUrl) {
        setPreferHls(false);
        setSelectedQualityUrl(ytStream.videoUrl);
      } else {
        setErrorMsg("مرورگر شما از پخش HLS پشتیبانی نمی‌کند.");
      }
    };
    initHls().catch(() => {
      if (!cancelled) setErrorMsg("خطا در بارگذاری ماژول پخش HLS.");
    });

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
    if (useOfficialYtPlayer && ytBridgeReady) {
      if (muted) sendYtCommand("mute");
      else {
        sendYtCommand("unMute");
        sendYtCommand("setVolume", [Math.round(mpVolume * 100)]);
      }
      sendYtCommand("setPlaybackRate", [Math.min(2, mpPlaybackRate)]);
    }
  }, [mpVolume, mpPlaybackRate, muted, localUrl, ytStream, mpAudioOnly, selectedQualityUrl, useHlsPlayback, useOfficialYtPlayer, ytBridgeReady]);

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
    if (useOfficialYtPlayer) {
      curTimeRef.current = sec;
      sendYtCommand("seekTo", [sec, true]);
      sendYtCommand("playVideo");
      setMediaProgress(sec, durRef.current || item.durationSec || 0);
      setMediaPlaying(true);
    }
  }, [seekRequest?.nonce]);

  // Keep lightweight PiP window synced if user switches videos while PiP is open
  useEffect(() => {
    const pipWin = pipWindowRef.current;
    if (!pipWin || pipWin.closed || !item.videoId) return;
    pipWin.document.title = item.title || "PiP";
    const pipIframe = pipWin.document.getElementById("sb-pip-iframe") as HTMLIFrameElement | null;
    if (pipIframe && useOfficialYtPlayer) {
      pipIframe.src = buildSameOriginPipUrl(item.videoId, item.playlistId, 0);
    }
  }, [item.videoId, item.title, useOfficialYtPlayer]);

  // Fullscreen HUD auto-hide
  const bumpFsHud = () => {
    setFsHudVisible(true);
    if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
    hudTimerRef.current = window.setTimeout(() => {
      if (!fsNoteOpen) setFsHudVisible(false);
    }, 3200);
  };

  useEffect(() => {
    const onFsChange = () => {
      const fsEl =
        document.fullscreenElement ||
        (document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement;
      const active = Boolean(fsEl && playerContainerRef.current && fsEl === playerContainerRef.current);
      setIsFullscreen(active);
      if (active) bumpFsHud();
      else {
        setFsNoteOpen(false);
        if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
        setFsHudVisible(true);
      }
    };
    document.addEventListener("fullscreenchange", onFsChange);
    document.addEventListener("webkitfullscreenchange", onFsChange as EventListener);
    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      document.removeEventListener("webkitfullscreenchange", onFsChange as EventListener);
      if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
    };
  }, [fsNoteOpen]);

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
    if (!useOfficialYtPlayer || ytIframeLoaded || embedErrorCode !== null || pipActive) {
      setStallWarning(false);
      return;
    }
    const tid = window.setTimeout(() => {
      if (!ytIframeLoaded) setStallWarning(true);
    }, 7000);
    return () => window.clearTimeout(tid);
  }, [useOfficialYtPlayer, ytIframeLoaded, embedErrorCode, item.videoId, reloadTick, pipActive]);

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
      setMediaProgress(clamped, dur);
      return;
    }
    if (useOfficialYtPlayer) {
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
      } else {
        el.pause();
        setMediaPlaying(false);
      }
      return;
    }
    if (useOfficialYtPlayer) {
      if (stateRef.current === 1 || mpPlaying) {
        sendYtCommand("pauseVideo");
        setMediaPlaying(false);
      } else {
        sendYtCommand("playVideo");
        setMediaPlaying(true);
      }
    }
  };

  // =========================================================================
  // ULTRA-LIGHTWEIGHT PURE PiP (ZERO Custom Buttons — Browser Default Close Only!)
  // =========================================================================
  const handleAlwaysOnTopPiP = async () => {
    if (pipWindowRef.current && !pipWindowRef.current.closed) {
      pipWindowRef.current.close();
      pipWindowRef.current = null;
      setPipActive(false);
      return;
    }

    // 1. Native Browser Video PiP (for HTML5 <video> — 0ms, zero chrome, zero reload)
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

    // 2. Ultra-Lightweight Zero-Chrome Document PiP (360x202, pure video only — browser default close button!)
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
              if (d.currentTime > 2 && now - lastPipSave > 10000) {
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
        iframe.allowFullscreen = true;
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
      setPipActive(false);
      sendYtCommand("pauseVideo");
      window.open(buildSameOriginPipUrl(item.videoId, item.playlistId, startSec), "sb_yt_pip", "popup=yes,width=360,height=202,resizable=yes");
      addToast("پنجره شناور سبک باز شد.");
    }
  };

  // Keyboard shortcuts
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
        if (hasControllablePlayer) { e.preventDefault(); handleSeek(getCurrentSec() - 10); }
      } else if (e.code === "KeyL") {
        if (hasControllablePlayer) { e.preventDefault(); handleSeek(getCurrentSec() + 10); }
      } else if (e.code === "ArrowLeft") {
        if (hasControllablePlayer) { e.preventDefault(); handleSeek(getCurrentSec() - 5); }
      } else if (e.code === "ArrowRight") {
        if (hasControllablePlayer) { e.preventDefault(); handleSeek(getCurrentSec() + 5); }
      } else if (e.code === "KeyM") {
        if (hasControllablePlayer) { e.preventDefault(); setMuted((m) => !m); }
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
        handleAlwaysOnTopPiP();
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
  }, [compact, hasControllablePlayer, onToggleTheater]);

  const handleNativeTimeUpdate = (el: HTMLMediaElement) => {
    const cur = el.currentTime || 0;
    const dur = el.duration || item.durationSec || 0;
    curTimeRef.current = cur;
    durRef.current = dur;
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

  const handleCaptureClick = () => {
    const sec = Math.floor(getCurrentSec());
    if (isFullscreen && onQuickSaveNote) {
      setFsNoteSec(sec);
      setFsNoteOpen((v) => !v);
      bumpFsHud();
      return;
    }
    onCaptureTimestamp?.(sec);
  };

  const speedList = useOfficialYtPlayer ? YT_SPEEDS : PRO_SPEEDS;
  const fsTitleBidi = useMemo(() => getBidiTextClasses(item.title), [item.title]);

  return (
    <div
      ref={playerContainerRef}
      onMouseMove={isFullscreen ? bumpFsHud : undefined}
      onTouchStart={isFullscreen ? bumpFsHud : undefined}
      className={clsx(
        "sb-player-shell rounded-2xl overflow-hidden border border-line bg-surface shadow-lg flex flex-col relative",
        isFullscreen && "w-screen h-screen rounded-none border-0 bg-black"
      )}
    >
      {/* Invisible Edge Wake-Up Sensors in Fullscreen (Guarantees HUD wakes up even over YouTube iframe!) */}
      {isFullscreen && !fsHudVisible && (
        <>
          <div onMouseEnter={bumpFsHud} className="absolute top-0 inset-x-0 h-6 z-30" />
          <div onMouseEnter={bumpFsHud} className="absolute bottom-0 inset-x-0 h-10 z-30" />
          <div onMouseEnter={bumpFsHud} className="absolute inset-y-12 left-0 w-7 z-30" />
          <div onMouseEnter={bumpFsHud} className="absolute inset-y-12 right-0 w-7 z-30" />
        </>
      )}

      {/* Fullscreen Top Glass Bar */}
      {isFullscreen && (
        <div
          className={clsx(
            "absolute top-0 inset-x-0 z-40 px-5 py-4 bg-gradient-to-b from-black/90 via-black/45 to-transparent flex items-center justify-between gap-4 transition-opacity duration-200",
            fsHudVisible ? "opacity-100" : "opacity-0 pointer-events-none"
          )}
        >
          <div className="min-w-0 flex-1">
            <div
              dir={fsTitleBidi.dir}
              className={clsx(fsTitleBidi.className, "text-sm sm:text-base font-bold text-white truncate drop-shadow")}
            >
              {item.title}
            </div>
            {item.channel && <div className="text-[11.5px] text-white/70 truncate mt-0.5">{item.channel}</div>}
          </div>
          <div className="flex items-center gap-2 shrink-0" dir="ltr">
            <button
              type="button"
              onClick={handleAlwaysOnTopPiP}
              title="PiP (I)"
              className="h-8 px-3 rounded-full bg-white/12 hover:bg-white/25 border border-white/15 backdrop-blur-md text-white text-xs font-bold inline-flex items-center gap-1.5 transition"
            >
              <PictureInPicture2 className="w-3.5 h-3.5" />
              <span>PiP</span>
            </button>
            <button
              type="button"
              onClick={toggleContainerFullscreen}
              title="خروج از تمام‌صفحه (F / Esc)"
              className="h-8 px-3.5 rounded-full bg-white/12 hover:bg-white/25 border border-white/15 backdrop-blur-md text-white text-xs font-bold inline-flex items-center gap-1.5 transition"
            >
              <Minimize className="w-3.5 h-3.5" />
              <span className="font-fa">خروج</span>
            </button>
          </div>
        </div>
      )}

      {/* Fullscreen Edge Prev / Next Cards (Standard LTR: Left = Previous, Right = Next!) */}
      {isFullscreen && (
        <>
          <button
            type="button"
            dir="ltr"
            title={prevItemTitle ? `قبلی: ${prevItemTitle} (Shift+P)` : "ویدیوی قبلی (Shift+P)"}
            onClick={() => (onPrevOverride ? onPrevOverride() : playPrevMedia())}
            className={clsx(
              "group/nav absolute left-4 top-1/2 -translate-y-1/2 z-40 h-11 px-3 rounded-2xl bg-black/65 hover:bg-accent hover:text-accent-fg border border-white/15 backdrop-blur-xl text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-2xl transition-all duration-200",
              fsHudVisible ? "opacity-90 hover:opacity-100" : "opacity-0 pointer-events-none"
            )}
          >
            <ChevronLeft className="w-5 h-5 shrink-0" />
            <span className="hidden sm:inline font-fa max-w-[140px] truncate">
              {prevItemTitle ? prevItemTitle : "ویدیوی قبلی"}
            </span>
          </button>

          <button
            type="button"
            dir="ltr"
            title={nextItemTitle ? `بعدی: ${nextItemTitle} (Shift+N)` : "ویدیوی بعدی (Shift+N)"}
            onClick={() => (onNextOverride ? onNextOverride() : playNextMedia())}
            className={clsx(
              "group/nav absolute right-4 top-1/2 -translate-y-1/2 z-40 h-11 px-3 rounded-2xl bg-black/65 hover:bg-accent hover:text-accent-fg border border-white/15 backdrop-blur-xl text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-2xl transition-all duration-200",
              fsHudVisible ? "opacity-90 hover:opacity-100" : "opacity-0 pointer-events-none"
            )}
          >
            <span className="hidden sm:inline font-fa max-w-[140px] truncate">
              {nextItemTitle ? nextItemTitle : "ویدیوی بعدی"}
            </span>
            <ChevronRight className="w-5 h-5 shrink-0" />
          </button>
        </>
      )}

      {/* Fullscreen Inline Quick Timestamp Note Popover */}
      {isFullscreen && fsNoteOpen && onQuickSaveNote && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!fsNoteText.trim()) return;
            onQuickSaveNote(fsNoteSec, fsNoteText);
            setFsNoteText("");
            setFsNoteOpen(false);
          }}
          className="absolute bottom-24 left-1/2 -translate-x-1/2 z-50 w-[min(92vw,520px)] p-2.5 rounded-2xl bg-black/85 backdrop-blur-xl border border-white/15 shadow-2xl flex items-center gap-2 animate-pop"
        >
          <span className="px-2.5 py-1.5 rounded-xl bg-accent/20 text-accent text-xs font-en font-bold tabular-nums shrink-0" dir="ltr">
            {formatDuration(fsNoteSec) || "0:00"}
          </span>
          <input
            autoFocus
            value={fsNoteText}
            onChange={(e) => setFsNoteText(e.target.value)}
            placeholder="یادداشت سریع در همین ثانیه..."
            className="flex-1 min-w-0 h-9 px-3 rounded-xl bg-white/10 border border-white/15 text-xs text-white placeholder:text-white/50 focus:outline-none focus:border-accent"
          />
          <button
            type="submit"
            className="h-9 px-4 rounded-xl bg-accent text-accent-fg text-xs font-bold shrink-0"
          >
            ثبت
          </button>
          <button
            type="button"
            onClick={() => setFsNoteOpen(false)}
            className="w-8 h-8 rounded-xl text-white/60 hover:text-white hover:bg-white/10 inline-flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </form>
      )}

      {/* Cinema Stage */}
      <div
        className={clsx(
          "relative bg-[#0a0b0e] flex items-center justify-center overflow-hidden",
          isFullscreen
            ? "flex-1 w-full h-full"
            : compact
            ? "min-h-[156px]"
            : theaterMode
            ? "aspect-video max-h-[76vh] w-full"
            : "aspect-video"
        )}
      >
        {useOfficialYtPlayer && !ytIframeLoaded && !pipActive && posterThumb && (
          <img
            src={posterThumb}
            alt=""
            className="pointer-events-none absolute inset-0 z-0 w-full h-full object-cover opacity-50"
          />
        )}

        {(loading || (useOfficialYtPlayer && stallWarning && !embedErrorCode && !pipActive)) && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center pointer-events-none">
            {loading && posterThumb && (
              <img
                src={posterThumb}
                alt=""
                className="absolute inset-0 w-full h-full object-cover opacity-40 blur-[2px] scale-105"
              />
            )}
            <div className="relative z-10 flex flex-col items-center gap-2.5 pointer-events-auto">
              <div className="px-4 py-2.5 rounded-full bg-black/75 backdrop-blur-md border border-white/10 flex items-center gap-2.5 text-xs text-white font-bold shadow-xl">
                <Loader2 className="w-4 h-4 animate-spin text-accent" />
                <span>{stallWarning ? "بارگذاری ویدیو طولانی شد..." : "در حال اتصال به پخش..."}</span>
              </div>
              {stallWarning && (
                <button
                  type="button"
                  onClick={() => {
                    setStallWarning(false);
                    setReloadTick((t) => t + 1);
                  }}
                  className="h-8 px-4 rounded-full bg-accent text-accent-fg text-xs font-bold shadow-lg"
                >
                  تلاش مجدد
                </button>
              )}
            </div>
          </div>
        )}

        {/* Auto-Next Countdown Overlay */}
        {autoNextCountdown !== null && (
          <div className="absolute inset-0 z-30 bg-black/80 backdrop-blur-md flex flex-col items-center justify-center p-5 text-center gap-3 animate-fade">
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
        {embedErrorCode !== null && useOfficialYtPlayer && (
          <div className="absolute inset-0 z-30 bg-black/85 backdrop-blur-md p-6 text-center flex flex-col items-center justify-center gap-3">
            {posterThumb && (
              <img src={posterThumb} alt="" className="absolute inset-0 w-full h-full object-cover opacity-20 blur-sm -z-10" />
            )}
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
          <div className="relative z-10 p-6 text-center flex flex-col items-center gap-3 text-xs text-white/85">
            {posterThumb && (
              <img src={posterThumb} alt="" className="absolute inset-0 w-full h-full object-cover opacity-20 blur-sm -z-10" />
            )}
            <WifiOff className="w-7 h-7 text-warn" />
            <p className="max-w-sm leading-6">{errorMsg}</p>
            <div className="flex items-center flex-wrap justify-center gap-2">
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
              {isYouTube && ytMode !== "direct" && (
                <button
                  type="button"
                  onClick={() => updateSettings({ ytMode: "direct" })}
                  className="h-9 px-4 rounded-full bg-white/15 hover:bg-white/25 text-white font-bold inline-flex items-center gap-1.5"
                >
                  <Youtube className="w-3.5 h-3.5 text-red-400" />
                  <span>پخش مستقیم</span>
                </button>
              )}
            </div>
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
              autoPlay={mpPlaying}
              playsInline
              controls={!compact && !(useHlsPlayback && mpAudioOnly)}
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
                if (isYouTube && ytStream?.audioUrl && ytStream.audioUrl !== nativeSrc && !mpAudioOnly) {
                  setMediaAudioOnly(true);
                  return;
                }
                setErrorMsg("پخش ویدیو با خطا مواجه شد.");
              }}
              className={clsx(
                "w-full h-full object-contain bg-black",
                compact && "max-h-[210px]",
                useHlsPlayback && mpAudioOnly && "opacity-0 pointer-events-none"
              )}
            />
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
        ) : useOfficialYtPlayer && pipActive ? (
          <div className="relative z-10 w-full h-full flex flex-col items-center justify-center gap-3 p-6 text-center bg-[#0a0b0e]">
            {posterThumb && (
              <img src={posterThumb} alt="" className="absolute inset-0 w-full h-full object-cover opacity-20 blur-md scale-105 pointer-events-none" />
            )}
            <PictureInPicture2 className="relative z-10 w-8 h-8 text-accent" />
            <div className="relative z-10 text-xs sm:text-sm font-bold text-white">در حال پخش در پنجره شناور (PiP)</div>
            <button
              type="button"
              onClick={handleAlwaysOnTopPiP}
              className="relative z-10 h-8 px-4 rounded-full bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold transition"
            >
              بازگردانی به صفحه
            </button>
          </div>
        ) : useOfficialYtPlayer && officialEmbedSrc ? (
          <div className="relative z-10 w-full h-full">
            <iframe
              ref={ytIframeRef}
              key={`${item.videoId}-${reloadTick}`}
              src={officialEmbedSrc}
              title={item.title}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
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
              className={clsx("w-full h-full border-0", isFullscreen ? "h-full" : compact ? "min-h-[190px]" : "aspect-video")}
            />
          </div>
        ) : showRelayUnavailable ? (
          <div className="relative z-10 w-full h-full p-6 flex flex-col items-center justify-center text-center gap-3">
            {posterThumb && (
              <img src={posterThumb} alt="" className="absolute inset-0 w-full h-full object-cover opacity-25 blur-sm -z-10" />
            )}
            <WifiOff className="w-7 h-7 text-warn" />
            <div className="text-xs font-bold text-white max-w-md leading-6">
              جریان پخش این ویدیو در دسترس نبود.
            </div>
            <button
              type="button"
              onClick={() => updateSettings({ ytMode: "direct" })}
              className="h-9 px-4 rounded-full bg-accent text-accent-fg text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>پخش مستقیم ویدیو</span>
            </button>
          </div>
        ) : null}
      </div>

      {/* =========================================================
          CLEAN LEFT-ALIGNED (LTR) CONTROL DOCK — Normal & Fullscreen Glass HUD!
         ========================================================= */}
      <div
        dir="ltr"
        className={clsx(
          "flex flex-col transition-opacity duration-200",
          isFullscreen
            ? clsx(
                "absolute bottom-0 inset-x-0 z-40 bg-gradient-to-t from-black/92 via-black/75 to-transparent pt-5 pb-2 text-white",
                fsHudVisible ? "opacity-100" : "opacity-0 pointer-events-none"
              )
            : "bg-surface border-t border-line"
        )}
      >
        {hasControllablePlayer && (
          <PlayerSeekBar
            fallbackDuration={item.durationSec || 0}
            isFullscreen={isFullscreen}
            onSeek={handleSeek}
          />
        )}

        <div className={clsx("px-3 sm:px-3.5 py-2 flex items-center justify-between gap-2 flex-wrap", isFullscreen && "px-5")}>
          {/* LEFT GROUP: Play/Pause · Prev · Next · Volume · Time · Shuffle · Repeat */}
          <div className="flex items-center gap-1.5">
            {hasControllablePlayer && (
              <button
                type="button"
                title={mpPlaying ? "توقف (Space)" : "پخش (Space)"}
                onClick={togglePlay}
                className="w-8 h-8 rounded-full bg-accent hover:bg-accent-hover text-accent-fg inline-flex items-center justify-center shadow-xs transition shrink-0"
              >
                {mpPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current ml-0.5" />}
              </button>
            )}

            <div
              className={clsx(
                "flex items-center gap-0.5 rounded-full p-0.5 border",
                isFullscreen ? "bg-white/10 border-white/15" : "bg-surface-2/80 border-line"
              )}
            >
              <button
                type="button"
                title="ویدیوی قبلی (Shift+P)"
                onClick={() => (onPrevOverride ? onPrevOverride() : playPrevMedia())}
                className={clsx(
                  "w-7 h-7 rounded-full inline-flex items-center justify-center transition",
                  isFullscreen ? "text-white/85 hover:bg-white/15 hover:text-white" : "text-ink-2 hover:bg-elevated hover:text-ink-1"
                )}
              >
                <SkipBack className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title="ویدیوی بعدی (Shift+N)"
                onClick={() => (onNextOverride ? onNextOverride() : playNextMedia())}
                className={clsx(
                  "w-7 h-7 rounded-full inline-flex items-center justify-center transition",
                  isFullscreen ? "text-white/85 hover:bg-white/15 hover:text-white" : "text-ink-2 hover:bg-elevated hover:text-ink-1"
                )}
              >
                <SkipForward className="w-3.5 h-3.5" />
              </button>
            </div>

            {hasControllablePlayer && (
              <div
                className={clsx(
                  "hidden sm:flex items-center gap-1.5 px-2.5 h-8 rounded-full border",
                  isFullscreen ? "bg-white/10 border-white/15" : "bg-surface-2/70 border-line"
                )}
              >
                <button
                  type="button"
                  title={muted ? "وصل صدا (M)" : "بی‌صدا (M)"}
                  onClick={() => setMuted((m) => !m)}
                  className={clsx(
                    "inline-flex items-center justify-center",
                    isFullscreen ? "text-white/85 hover:text-white" : "text-ink-2 hover:text-ink-1"
                  )}
                >
                  {muted || mpVolume === 0 ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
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
                    className="sb-range w-14"
                  />
                )}
              </div>
            )}

            {hasControllablePlayer && (
              <PlayerTimeReadout fallbackDuration={item.durationSec || 0} isFullscreen={isFullscreen} />
            )}

            <div className="hidden md:flex items-center gap-0.5">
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
                title={mpRepeat === "one" ? "تکرار همین مورد" : mpRepeat === "all" ? "تکرار کل لیست" : "بدون تکرار"}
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
            </div>
          </div>

          {/* RIGHT GROUP: A↔B Loop · Timestamp Note · Speed · Quality · View Controls */}
          <div className="flex items-center gap-1.5 flex-wrap">
            {hasControllablePlayer && !compact && (
              <button
                type="button"
                onClick={handleToggleLoopAB}
                title="تکرار بازه دلخواه A تا B"
                className={clsx(
                  "h-8 px-2.5 rounded-full text-[11px] font-bold font-en tabular-nums border transition inline-flex items-center",
                  loopA !== null && loopB !== null
                    ? "bg-accent text-accent-fg border-accent"
                    : loopA !== null
                    ? "bg-accent-soft text-accent border-accent-border"
                    : isFullscreen
                    ? "bg-white/10 text-white/85 border-white/15 hover:bg-white/20"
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

            {(onCaptureTimestamp || onQuickSaveNote) && hasControllablePlayer && (
              <PlayerCaptureNoteBtn isFullscreen={isFullscreen} onClick={handleCaptureClick} />
            )}

            {(isLocalOrDirectVideo || (isYouTube && ytMode !== "direct")) && (
              <button
                type="button"
                onClick={() => setMediaAudioOnly(!mpAudioOnly)}
                title={mpAudioOnly ? "حالت ویدیو" : "فقط صدا"}
                className={clsx(
                  "h-8 px-2.5 rounded-full text-[11px] font-bold inline-flex items-center gap-1 transition",
                  mpAudioOnly
                    ? "bg-accent text-accent-fg"
                    : isFullscreen
                    ? "bg-white/10 border border-white/15 text-white"
                    : "bg-surface-2/80 border border-line text-ink-2 hover:text-ink-1"
                )}
              >
                {mpAudioOnly ? <Video className="w-3.5 h-3.5" /> : <Headphones className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline font-fa">{mpAudioOnly ? "ویدیو" : "فقط صدا"}</span>
              </button>
            )}

            {hasControllablePlayer && (
              <select
                aria-label="سرعت پخش"
                value={useOfficialYtPlayer ? Math.min(2, mpPlaybackRate) : mpPlaybackRate}
                onChange={(e) => setMediaPlaybackRate(Number(e.target.value))}
                className={clsx(
                  "h-8 rounded-full border pr-2.5 pl-7 text-[11px] font-en font-bold tabular-nums transition",
                  isFullscreen
                    ? "bg-white/12 border-white/15 text-white [&>option]:text-black"
                    : "bg-surface-2/80 border-line text-ink-1 hover:border-line-strong"
                )}
              >
                {speedList.map((sp) => (
                  <option key={sp} value={sp}>{sp}x</option>
                ))}
              </select>
            )}

            {useHlsPlayback && !mpAudioOnly && hlsLevels.length > 1 && (
              <select
                aria-label="کیفیت ویدیو HLS"
                value={selectedHlsLevel}
                onChange={(e) => {
                  const lvl = Number(e.target.value);
                  setSelectedHlsLevel(lvl);
                  if (hlsRef.current) hlsRef.current.currentLevel = lvl;
                }}
                className={clsx(
                  "h-8 rounded-full border pr-2.5 pl-7 text-[11px] font-en font-bold",
                  isFullscreen
                    ? "bg-white/12 border-white/15 text-white [&>option]:text-black"
                    : "bg-surface-2/80 border-line text-ink-1"
                )}
              >
                <option value={-1}>Auto</option>
                {hlsLevels.map((lv) => (
                  <option key={lv.index} value={lv.index}>{lv.label}</option>
                ))}
              </select>
            )}

            {!useHlsPlayback && useNativeYtVideo && ytStream && ytStream.qualities.length > 1 && (
              <select
                aria-label="کیفیت ویدیو"
                value={selectedQualityUrl}
                onChange={(e) => setSelectedQualityUrl(e.target.value)}
                className={clsx(
                  "h-8 rounded-full border pr-2.5 pl-7 text-[11px] font-en font-bold",
                  isFullscreen
                    ? "bg-white/12 border-white/15 text-white [&>option]:text-black"
                    : "bg-surface-2/80 border-line text-ink-1"
                )}
              >
                {ytStream.qualities.map((q) => (
                  <option key={q.url} value={q.url}>{q.label}</option>
                ))}
              </select>
            )}

            {/* Unified View Controls Group (Focus · PiP · Theater · Fullscreen · YouTube) */}
            <div
              className={clsx(
                "flex items-center gap-0.5 rounded-full p-0.5 border",
                isFullscreen ? "bg-white/10 border-white/15" : "bg-surface-2/80 border-line"
              )}
            >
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

              {!compact && (useOfficialYtPlayer || useNativeYtVideo || isLocalOrDirectVideo) && (
                <button
                  type="button"
                  title={pipActive ? "بستن پنجره شناور (I)" : "پنجره شناور سبک PiP (کلید I)"}
                  onClick={handleAlwaysOnTopPiP}
                  className={clsx(
                    "w-7 h-7 rounded-full inline-flex items-center justify-center transition",
                    pipActive
                      ? "bg-accent text-accent-fg"
                      : isFullscreen
                      ? "text-white/85 hover:bg-white/15 hover:text-white"
                      : "text-ink-2 hover:bg-elevated hover:text-ink-1"
                  )}
                >
                  <PictureInPicture2 className="w-3.5 h-3.5" />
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

              {!compact && (useOfficialYtPlayer || useNativeYtVideo || isLocalOrDirectVideo) && (
                <button
                  type="button"
                  title={isFullscreen ? "خروج از تمام‌صفحه (F)" : "تمام‌صفحه حرفه‌ای (F)"}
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
      </div>
    </div>
  );
};
