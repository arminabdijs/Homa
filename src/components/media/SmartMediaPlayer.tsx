import React, { useEffect, useRef, useState } from "react";
import type HlsType from "hls.js";
import {
  BookmarkPlus,
  ChevronLeft,
  ChevronRight,
  Maximize,
  Minimize,
  ExternalLink,
  EyeOff,
  Headphones,
  Loader2,
  Maximize2,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  Repeat,
  Repeat1,
  ShieldCheck,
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

// Browser Document Picture-in-Picture API typing (Chrome 116+, Brave, Edge — true Always-On-Top OS window!)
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
  // Kept exported for compatibility; v25 uses a zero-latency native postMessage bridge directly with the embed iframe!
  return Promise.resolve(true);
}

function buildSameOriginPipUrl(videoId: string, playlistId?: string, startSec = 0): string {
  const base = new URL("pip-player.html", window.location.href);
  base.searchParams.set("v", videoId);
  if (playlistId) base.searchParams.set("list", playlistId);
  if (startSec > 1) base.searchParams.set("start", String(Math.floor(startSec)));
  return base.toString();
}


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
}) => {
  const settings = usePlannerStore((s) => s.data.settings);
  const watchProgressMap = usePlannerStore((s) => s.data.youtubeWatchProgress);
  const updateSettings = usePlannerStore((s) => s.updateSettings);
  const recordVideoWatchProgress = usePlannerStore((s) => s.recordVideoWatchProgress);
  const addToast = usePlannerStore((s) => s.addToast);
  const mp = usePlannerStore((s) => s.mediaPlayer);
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

  // Live mutable refs so postMessage handlers never hold stale closures
  const curTimeRef = useRef<number>(0);
  const durRef = useRef<number>(item.durationSec || 0);
  const stateRef = useRef<number>(-1);
  const endedFiredRef = useRef<boolean>(false);
  const onEndedRef = useRef(onEndedOverride);
  onEndedRef.current = onEndedOverride;
  const onNextRef = useRef(onNextOverride);
  onNextRef.current = onNextOverride;
  const onPrevRef = useRef(onPrevOverride);
  onPrevRef.current = onPrevOverride;
  const autoplayNextRef = useRef(autoplayNext);
  autoplayNextRef.current = autoplayNext;
  const repeatRef = useRef(mp.repeat);
  repeatRef.current = mp.repeat;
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
  const [stallWarning, setStallWarning] = useState(false);

  // Auto-Next 3s Countdown Overlay
  const [autoNextCountdown, setAutoNextCountdown] = useState<number | null>(null);

  // A-B Segment Loop
  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const loopARef = useRef<number | null>(null);
  const loopBRef = useRef<number | null>(null);
  loopARef.current = loopA;
  loopBRef.current = loopB;

  const ytMode: YouTubeEngineMode = settings.ytMode || "direct";
  const effectiveProxy = getEffectiveProxyUrl(settings.ytProxyUrl);
  const posterThumb = item.videoId
    ? getFastThumbnailUrl(item.videoId, ytMode, settings.ytProxyUrl, true)
    : item.thumbnail || "";

  // Capture saved resume second ONCE when switching videos (so live progress updates never recreate iframe URL!)
  const resumeStartRef = useRef<number>(0);
  const lastVideoKeyRef = useRef<string>("");
  const currentVideoKey = `${item.id}_${item.videoId || ""}_${reloadTick}`;
  if (lastVideoKeyRef.current !== currentVideoKey) {
    lastVideoKeyRef.current = currentVideoKey;
    const saved = item.videoId ? watchProgressMap?.[item.videoId] : undefined;
    resumeStartRef.current =
      saved &&
      !saved.completed &&
      saved.progressSec > 5 &&
      (!saved.durationSec || saved.progressSec < saved.durationSec - 12)
        ? Math.floor(saved.progressSec)
        : 0;
  }

  // Helper to send commands to Official YouTube Embed via postMessage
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

  // Drive 3-second Auto-Next Countdown cleanly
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
    endedFiredRef.current = false;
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
        // Instant 0ms start for Official YouTube Embed (no Worker round-trip wait!)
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
      resolveYouTubePlayable(item.videoId, item.playlistId, ytMode, settings.ytProxyUrl, reloadTick > 0)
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
  }, [item.id, item.kind, item.videoId, item.playlistId, item.localBlobKey, item.url, ytMode, settings.ytProxyUrl, reloadTick, preResolvedStream]);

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
      (preferHls || !ytHasDirectVideo || (mp.audioOnly && !ytHasDirectAudio))
  );
  const useNativeYtAudio = Boolean(isYouTube && ytMode !== "direct" && mp.audioOnly && ytHasDirectAudio && !useHlsPlayback);
  const useNativeYtVideo = Boolean(
    isYouTube && ytMode !== "direct" && ((!mp.audioOnly && (ytHasDirectVideo || ytHasHls)) || useHlsPlayback)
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

  const officialEmbedSrc = useOfficialYtPlayer && item.videoId
    ? (() => {
        const base = buildDirectEmbedUrl(item.videoId, item.playlistId, true, resumeStartRef.current);
        return `${base}&widgetid=${widgetIdRef.current}`;
      })()
    : "";

  // =========================================================================
  // DIRECT TWO-WAY YOUTUBE POSTMESSAGE BRIDGE (Zero external iframe_api lag!)
  // =========================================================================
  useEffect(() => {
    if (!useOfficialYtPlayer || !item.videoId) return;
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
        sendYtCommand("setVolume", [Math.round((muted ? 0 : mp.volume) * 100)]);
        sendYtCommand("setPlaybackRate", [Math.min(2, mp.playbackRate)]);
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
            reportYouTubeWatchProgress(item.videoId, curTimeRef.current, d, "paused", settings.ytProxyUrl);
          }
        } else if (st === 0 && !endedFiredRef.current) {
          endedFiredRef.current = true;
          setMediaPlaying(false);
          if (item.videoId) {
            const d = durRef.current || item.durationSec || curTimeRef.current || 60;
            recordVideoWatchProgress(item.videoId, d, d);
            reportYouTubeWatchProgress(item.videoId, d, d, "ended", settings.ytProxyUrl);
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
          setMediaProgress(info.currentTime, durRef.current || item.durationSec || 0);

          // A-B Segment Loop enforcement
          const a = loopARef.current;
          const b = loopBRef.current;
          if (a !== null && b !== null && b > a + 0.5 && info.currentTime >= b) {
            sendYtCommand("seekTo", [a, true]);
          }

          // Real-time progress persistence every 3.5 seconds
          const now = Date.now();
          if (item.videoId && info.currentTime > 1.5 && now - lastSaveTs > 3000) {
            lastSaveTs = now;
            const d = durRef.current || item.durationSec || 0;
            recordVideoWatchProgress(item.videoId, info.currentTime, d);
            reportYouTubeWatchProgress(item.videoId, info.currentTime, d, "playing", settings.ytProxyUrl);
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
        recordVideoWatchProgress(item.videoId, curTimeRef.current, durRef.current || item.durationSec || 0);
      }
    };
  }, [useOfficialYtPlayer, item.videoId, reloadTick]);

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
          if (mp.playing) videoEl.play().catch(() => {});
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
            setErrorMsg("جریان ریلی این ویدیو آماده نبود. می‌توانید با یک کلیک به «پلیر رسمی یوتیوب» بروید.");
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError();
          } else {
            hls.destroy();
            hlsRef.current = null;
            if (ytStream?.videoUrl) {
              setPreferHls(false);
              setSelectedQualityUrl(ytStream.videoUrl);
            } else {
              setErrorMsg("خطا در پخش ریلی. به «پلیر رسمی یوتیوب» تغییر دهید یا دوباره تلاش کنید.");
            }
          }
        });

        hls.loadSource(hlsUrl);
        hls.attachMedia(videoEl);
      } else if (videoEl.canPlayType("application/vnd.apple.mpegurl")) {
        videoEl.src = hlsUrl;
        if (mp.playing) videoEl.play().catch(() => {});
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

  // Sync volume & playback rate across BOTH Native/HLS AND Official YouTube Embed
  useEffect(() => {
    const el = activeMediaEl();
    if (el) {
      el.volume = muted ? 0 : mp.volume;
      el.playbackRate = mp.playbackRate;
    }
    if (useOfficialYtPlayer && ytBridgeReady) {
      if (muted) sendYtCommand("mute");
      else {
        sendYtCommand("unMute");
        sendYtCommand("setVolume", [Math.round(mp.volume * 100)]);
      }
      sendYtCommand("setPlaybackRate", [Math.min(2, mp.playbackRate)]);
    }
  }, [mp.volume, mp.playbackRate, muted, localUrl, ytStream, mp.audioOnly, selectedQualityUrl, useHlsPlayback, useOfficialYtPlayer, ytBridgeReady]);

  // Handle imperative chapter / timestamp seek requests
  useEffect(() => {
    if (!seekRequest) return;
    const sec = Math.max(0, seekRequest.sec);
    const el = activeMediaEl();
    if (el) {
      el.currentTime = sec;
      setMediaProgress(sec, el.duration || mp.duration);
      el.play().catch(() => {});
      setMediaPlaying(true);
      return;
    }
    if (useOfficialYtPlayer) {
      curTimeRef.current = sec;
      sendYtCommand("seekTo", [sec, true]);
      sendYtCommand("playVideo");
      setMediaProgress(sec, durRef.current || mp.duration);
      setMediaPlaying(true);
    }
  }, [seekRequest?.nonce]);

  // Keep Always-On-Top Document PiP window synced if user switches videos while PiP is open!
  useEffect(() => {
    const pipWin = pipWindowRef.current;
    if (!pipWin || pipWin.closed || !item.videoId) return;
    const pipIframe = pipWin.document.getElementById("sb-pip-iframe") as HTMLIFrameElement | null;
    const pipTitle = pipWin.document.getElementById("sb-pip-title");
    if (pipTitle) pipTitle.textContent = item.title || "YouTube Pro";
    if (pipIframe && useOfficialYtPlayer) {
      pipIframe.src = buildSameOriginPipUrl(item.videoId, item.playlistId, 0);
      // Pause main tab iframe so audio never doubles
      window.setTimeout(() => sendYtCommand("pauseVideo"), 600);
    }
  }, [item.videoId, item.title, useOfficialYtPlayer]);

  const getCurrentSec = (): number => {
    const el = activeMediaEl();
    if (el) return el.currentTime || 0;
    if (useOfficialYtPlayer) return curTimeRef.current || mp.currentTime || 0;
    return mp.currentTime || 0;
  };

  const getDurationSec = (): number => {
    const el = activeMediaEl();
    if (el && Number.isFinite(el.duration) && el.duration > 0) return el.duration;
    if (useOfficialYtPlayer && durRef.current > 0) return durRef.current;
    return mp.duration || item.durationSec || 0;
  };


  // Fullscreen change listener & HUD auto-hide
  const bumpFsHud = () => {
    setFsHudVisible(true);
    if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
    hudTimerRef.current = window.setTimeout(() => {
      setFsHudVisible(false);
    }, 3000);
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

  // Black-Screen / Stall Watchdog: if Official Embed hasn't loaded after 7s, show instant recovery controls!
  useEffect(() => {
    if (!useOfficialYtPlayer || ytIframeLoaded || embedErrorCode !== null) {
      setStallWarning(false);
      return;
    }
    const tid = window.setTimeout(() => {
      if (!ytIframeLoaded) setStallWarning(true);
    }, 7000);
    return () => window.clearTimeout(tid);
  }, [useOfficialYtPlayer, ytIframeLoaded, embedErrorCode, item.videoId, reloadTick]);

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
      if (stateRef.current === 1 || mp.playing) {
        sendYtCommand("pauseVideo");
        setMediaPlaying(false);
      } else {
        sendYtCommand("playVideo");
        setMediaPlaying(true);
      }
    }
  };

  // =========================================================================
  // TRUE ALWAYS-ON-TOP OS-LEVEL PICTURE-IN-PICTURE (Floats over ALL Desktop Apps!)
  // =========================================================================
  const handleAlwaysOnTopPiP = async () => {
    // If Document PiP window is already open, close it
    if (pipWindowRef.current && !pipWindowRef.current.closed) {
      pipWindowRef.current.close();
      pipWindowRef.current = null;
      setPipActive(false);
      return;
    }

    // 1. Native <video> PiP option if Document PiP isn't available and we have an HTML5 video
    if (!window.documentPictureInPicture?.requestWindow && videoRef.current) {
      try {
        if (document.pictureInPictureElement) {
          await document.exitPictureInPicture();
          setPipActive(false);
        } else if (document.pictureInPictureEnabled) {
          await videoRef.current.requestPictureInPicture();
          setPipActive(true);
        }
        return;
      } catch {}
    }

    // 2. Document Picture-in-Picture API (Chrome / Brave / Edge — true OS-level Always-On-Top floating window!)
    if (window.documentPictureInPicture?.requestWindow) {
      try {
        const pipWin = await window.documentPictureInPicture.requestWindow({
          width: 460,
          height: 296,
        });
        pipWindowRef.current = pipWin;
        setPipActive(true);

        const doc = pipWin.document;
        doc.title = item.title || "YouTube Pro — PiP";
        doc.documentElement.dir = "rtl";
        doc.body.style.cssText =
          "margin:0;padding:0;background:#0a0b0e;color:#f3f4f6;font-family:system-ui,sans-serif;display:flex;flex-direction:column;height:100vh;overflow:hidden;";

        // Sleek compact top control bar inside the always-on-top floating window
        const bar = doc.createElement("div");
        bar.style.cssText =
          "display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 10px;background:#14161a;border-bottom:1px solid #282c34;font-size:11px;flex-shrink:0;";

        const titleEl = doc.createElement("div");
        titleEl.id = "sb-pip-title";
        titleEl.textContent = item.title || "YouTube Pro";
        titleEl.style.cssText =
          "flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:700;";

        const btnGroup = doc.createElement("div");
        btnGroup.style.cssText = "display:flex;align-items:center;gap:4px;flex-shrink:0;";

        const mkBtn = (label: string, title: string, onClick: () => void) => {
          const b = doc.createElement("button");
          b.textContent = label;
          b.title = title;
          b.style.cssText =
            "background:#22262e;color:#f3f4f6;border:1px solid #393f4b;border-radius:8px;padding:3px 8px;font-size:11px;font-weight:700;cursor:pointer;";
          b.onclick = onClick;
          return b;
        };

        btnGroup.appendChild(mkBtn("⏮", "ویدیوی قبلی", () => (onPrevRef.current ? onPrevRef.current() : playPrevMedia())));
        btnGroup.appendChild(mkBtn("⏭", "ویدیوی بعدی", () => (onNextRef.current ? onNextRef.current() : playNextMedia())));
        btnGroup.appendChild(
          mkBtn("بازگشت", "بازگشت به پنجره اصلی", () => {
            window.focus();
            pipWin.close();
          })
        );

        bar.appendChild(titleEl);
        bar.appendChild(btnGroup);
        doc.body.appendChild(bar);

        const stage = doc.createElement("div");
        stage.style.cssText = "flex:1;position:relative;background:#000;overflow:hidden;";
        doc.body.appendChild(stage);

        const startSec = Math.floor(getCurrentSec());

        let lastPipSec = startSec;
        let lastPipDur = getDurationSec();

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
              setMediaProgress(d.currentTime, lastPipDur || item.durationSec || 0);
              if (d.currentTime > 1.5 && Math.floor(d.currentTime) % 3 === 0) {
                recordVideoWatchProgress(d.videoId, d.currentTime, lastPipDur || item.durationSec || 0);
                reportYouTubeWatchProgress(d.videoId, d.currentTime, lastPipDur || item.durationSec || 0, "playing", settings.ytProxyUrl);
              }
            }
          } else if (d.type === "sb-pip-ended" && d.videoId) {
            const finalD = lastPipDur || item.durationSec || lastPipSec || 60;
            recordVideoWatchProgress(d.videoId, finalD, finalD);
            reportYouTubeWatchProgress(d.videoId, finalD, finalD, "ended", settings.ytProxyUrl);
            if (onNextRef.current) onNextRef.current();
            else if (onEndedRef.current) onEndedRef.current();
          }
        };
        pipWin.addEventListener("message", onPipMsg);

        if (useOfficialYtPlayer && item.videoId) {
          // Pause main tab so audio never doubles!
          sendYtCommand("pauseVideo");
          setMediaPlaying(false);

          // Route through same-origin pip-player.html so browser sends REAL HTTPS Referer (ZERO Error 153!)
          const iframe = doc.createElement("iframe");
          iframe.id = "sb-pip-iframe";
          iframe.src = buildSameOriginPipUrl(item.videoId, item.playlistId, startSec);
          iframe.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
          iframe.allowFullscreen = true;
          iframe.referrerPolicy = "strict-origin-when-cross-origin";
          iframe.style.cssText = "width:100%;height:100%;border:0;display:block;";
          stage.appendChild(iframe);
        } else if (videoRef.current) {
          const origVideo = videoRef.current;
          const origParent = origVideo.parentElement;
          stage.appendChild(origVideo);
          origVideo.play().catch(() => {});

          pipWin.addEventListener("pagehide", () => {
            if (origParent && origVideo.parentElement !== origParent) {
              origParent.appendChild(origVideo);
            }
          });
        }

        pipWin.addEventListener("pagehide", () => {
          pipWin.removeEventListener("message", onPipMsg);
          pipWindowRef.current = null;
          setPipActive(false);
          if (useOfficialYtPlayer && lastPipSec > 1) {
            sendYtCommand("seekTo", [Math.floor(lastPipSec), true]);
          }
        });
        return;
      } catch {
        // Fall through to popup fallback
      }
    }

    // 3. Universal Fallback: compact popup window for browsers without Document PiP
    if (item.videoId) {
      sendYtCommand("pauseVideo");
      const url = buildSameOriginPipUrl(item.videoId, item.playlistId, Math.floor(getCurrentSec()));
      window.open(url, "sb_yt_floating_pip", "popup=yes,width=480,height=300,resizable=yes");
      addToast("پنجره شناور پخش باز شد (در کروم/بریو حالت Always-On-Top مستقیم فعال است).");
    }
  };

  // Pro YouTube Keyboard Shortcuts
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
      } else if (e.code === "KeyF" && !compact) {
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
      } else if (e.code === "KeyI" && !compact) {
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
    setMediaProgress(cur, dur);
    if (loopA !== null && loopB !== null && loopB > loopA + 0.5 && cur >= loopB) {
      el.currentTime = loopA;
    }
    if (item.videoId && cur > 2 && Math.floor(cur) % 4 === 0) {
      recordVideoWatchProgress(item.videoId, cur, dur);
      reportYouTubeWatchProgress(item.videoId, cur, dur, "playing", settings.ytProxyUrl);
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

  const isRelayStream = Boolean(isYouTube && ytMode !== "direct" && ytStream && ytStream.source !== "direct-embed");
  const speedList = useOfficialYtPlayer ? YT_SPEEDS : PRO_SPEEDS;

  const fsTitleBidi = getBidiTextClasses(item.title);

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
      {/* Fullscreen Top Floating HUD (Title + PiP + Exit Fullscreen) */}
      {isFullscreen && (
        <div
          className={clsx(
            "absolute top-0 inset-x-0 z-40 px-5 py-3.5 bg-gradient-to-b from-black/85 via-black/45 to-transparent flex items-center justify-between gap-3 transition-opacity duration-200",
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
            {item.channel && <div className="text-[11px] text-white/70 truncate mt-0.5">{item.channel}</div>}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleAlwaysOnTopPiP}
              className="h-8 px-3 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-md text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <PictureInPicture2 className="w-3.5 h-3.5" />
              <span>PiP</span>
            </button>
            <button
              type="button"
              onClick={toggleContainerFullscreen}
              title="خروج از تمام‌صفحه (F / Esc)"
              className="h-8 px-3 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-md text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Minimize className="w-3.5 h-3.5" />
              <span>خروج</span>
            </button>
          </div>
        </div>
      )}

      {/* Fullscreen Side Edge Previous / Next Video Floating Controls (Item #11!) */}
      {isFullscreen && (
        <>
          <button
            type="button"
            title={prevItemTitle ? `ویدیوی قبلی: ${prevItemTitle} (Shift+P)` : "ویدیوی قبلی (Shift+P)"}
            onClick={() => (onPrevOverride ? onPrevOverride() : playPrevMedia())}
            className={clsx(
              "absolute right-4 top-1/2 -translate-y-1/2 z-40 h-12 px-3.5 rounded-full bg-black/70 hover:bg-accent hover:text-accent-fg border border-white/15 backdrop-blur-md text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-2xl transition-all duration-200",
              fsHudVisible ? "opacity-95" : "opacity-0 pointer-events-none"
            )}
          >
            <ChevronRight className="w-5 h-5" />
            <span className="hidden sm:inline">قبلی</span>
          </button>

          <button
            type="button"
            title={nextItemTitle ? `ویدیوی بعدی: ${nextItemTitle} (Shift+N)` : "ویدیوی بعدی (Shift+N)"}
            onClick={() => (onNextOverride ? onNextOverride() : playNextMedia())}
            className={clsx(
              "absolute left-4 top-1/2 -translate-y-1/2 z-40 h-12 px-3.5 rounded-full bg-black/70 hover:bg-accent hover:text-accent-fg border border-white/15 backdrop-blur-md text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-2xl transition-all duration-200",
              fsHudVisible ? "opacity-95" : "opacity-0 pointer-events-none"
            )}
          >
            <span className="hidden sm:inline max-w-[150px] truncate">{nextItemTitle ? `بعدی: ${nextItemTitle}` : "بعدی"}</span>
            <ChevronLeft className="w-5 h-5" />
          </button>
        </>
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
        {/* Crisp instant poster behind iframe so first-frame paints with ZERO artificial spinner delay */}
        {useOfficialYtPlayer && !ytIframeLoaded && posterThumb && (
          <img
            src={posterThumb}
            alt=""
            className="pointer-events-none absolute inset-0 z-0 w-full h-full object-cover opacity-50"
          />
        )}

        {(loading || (useOfficialYtPlayer && stallWarning && !embedErrorCode)) && (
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
                <span>{stallWarning ? "پاسخ پلیر یوتیوب طولانی شد..." : "در حال اتصال سریع به ریلی..."}</span>
              </div>
              {stallWarning && (
                <div className="flex items-center gap-2 flex-wrap justify-center">
                  <button
                    type="button"
                    onClick={() => {
                      setStallWarning(false);
                      updateSettings({ ytMode: "auto" });
                    }}
                    className="h-8 px-3.5 rounded-full bg-accent text-accent-fg text-xs font-bold shadow-lg"
                  >
                    سوییچ به ریلی (بدون تبلیغ و بدون صفحه سیاه)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStallWarning(false);
                      setReloadTick((t) => t + 1);
                    }}
                    className="h-8 px-3.5 rounded-full bg-white/15 hover:bg-white/25 text-white text-xs font-bold"
                  >
                    تلاش مجدد
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Auto-Next Countdown Overlay (when video finishes!) */}
        {autoNextCountdown !== null && (
          <div className="absolute inset-0 z-30 bg-black/80 backdrop-blur-md flex flex-col items-center justify-center p-5 text-center gap-3 animate-fade">
            <div className="text-[11px] font-bold text-accent uppercase tracking-wide">پخش خودکار ویدیوی بعدی</div>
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

        {/* Official YouTube Embed Error Recovery (Fixes black screen on restricted videos!) */}
        {embedErrorCode !== null && useOfficialYtPlayer && (
          <div className="absolute inset-0 z-30 bg-black/85 backdrop-blur-md p-6 text-center flex flex-col items-center justify-center gap-3">
            {posterThumb && (
              <img src={posterThumb} alt="" className="absolute inset-0 w-full h-full object-cover opacity-20 blur-sm -z-10" />
            )}
            <WifiOff className="w-7 h-7 text-warn" />
            <div className="text-xs sm:text-sm font-bold text-white max-w-md">
              {embedErrorCode === 101 || embedErrorCode === 150 || embedErrorCode === 153
                ? "صاحب این ویدیو پخش Embed رسمی را محدود کرده است."
                : "پخش رسمی این ویدیو با خطا مواجه شد."}
            </div>
            <div className="flex items-center flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setEmbedErrorCode(null);
                  updateSettings({ ytMode: "auto" });
                }}
                className="h-9 px-4 rounded-full bg-accent text-accent-fg text-xs font-bold inline-flex items-center gap-1.5"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>پخش با ریلی بدون محدودیت</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setEmbedErrorCode(null);
                  setReloadTick((t) => t + 1);
                }}
                className="h-9 px-4 rounded-full bg-white/15 hover:bg-white/25 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>تلاش مجدد</span>
              </button>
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
                  className="h-9 px-4 rounded-full bg-red-600 hover:bg-red-500 text-white font-bold inline-flex items-center gap-1.5"
                >
                  <Youtube className="w-3.5 h-3.5" />
                  <span>پلیر رسمی یوتیوب (4K + تاریخچه)</span>
                </button>
              )}
            </div>
          </div>
        ) : useNativeYtVideo || (isLocalOrDirectVideo && !mp.audioOnly) ? (
          <div className="relative w-full h-full flex items-center justify-center">
            {useHlsPlayback && mp.audioOnly && (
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
              autoPlay={mp.playing}
              playsInline
              controls={!compact && !(useHlsPlayback && mp.audioOnly)}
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
                if (isYouTube && ytStream?.audioUrl && ytStream.audioUrl !== nativeSrc && !mp.audioOnly) {
                  setMediaAudioOnly(true);
                  return;
                }
                setErrorMsg("پخش از سرور ریلی با خطا مواجه شد. روی «پلیر رسمی یوتیوب» کلیک کنید.");
              }}
              className={clsx(
                "w-full h-full object-contain bg-black",
                compact && "max-h-[210px]",
                useHlsPlayback && mp.audioOnly && "opacity-0 pointer-events-none"
              )}
            />
          </div>
        ) : useNativeYtAudio || isLocalOrDirectAudio || (isLocalOrDirectVideo && mp.audioOnly) ? (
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
              autoPlay={mp.playing}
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
              جریان پخش از ریلی برای این ویدیو در دسترس نبود.
            </div>
            <p className="text-[11px] text-white/70 max-w-md leading-5">
              روی «پلیر رسمی یوتیوب» بزنید تا با کیفیت 4K و ثبت آنی در تاریخچه اکانت یوتیوب شما پخش شود.
            </p>
            <div className="flex items-center justify-center flex-wrap gap-2 mt-1">
              <button
                type="button"
                onClick={() => updateSettings({ ytMode: "direct" })}
                className="h-9 px-4 rounded-full bg-red-600 hover:bg-red-500 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Youtube className="w-3.5 h-3.5" />
                <span>پلیر رسمی یوتیوب (4K + تاریخچه)</span>
              </button>
              <button
                type="button"
                onClick={() => setReloadTick((t) => t + 1)}
                className="h-9 px-4 rounded-full bg-white/15 hover:bg-white/25 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>تلاش مجدد ریلی</span>
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {/* Pro Studio Control Bar — Docks as Translucent Auto-Hiding Bar in Fullscreen! */}
      <div
        className={clsx(
          "px-3 sm:px-3.5 py-2.5 flex flex-col gap-2 transition-opacity duration-200",
          isFullscreen
            ? clsx(
                "absolute bottom-0 inset-x-0 z-40 bg-black/80 backdrop-blur-md border-t border-white/15 text-white",
                fsHudVisible ? "opacity-100" : "opacity-0 pointer-events-none"
              )
            : "bg-surface border-t border-line"
        )}
      >
        {hasControllablePlayer && (
          <div className="flex items-center gap-2.5" dir="ltr">
            <span className="text-[11px] font-tnum text-ink-3 w-11 text-right shrink-0">
              {formatDuration(mp.currentTime) || "0:00"}
            </span>
            <input
              type="range"
              min={0}
              max={Math.max(1, Math.floor(mp.duration || item.durationSec || 100))}
              value={Math.min(Math.floor(mp.currentTime), Math.floor(mp.duration || item.durationSec || 100))}
              onChange={(e) => handleSeek(Number(e.target.value))}
              className="sb-range flex-1"
            />
            <span className="text-[11px] font-tnum text-ink-3 w-11 shrink-0">
              {formatDuration(mp.duration || item.durationSec) || "--:--"}
            </span>
          </div>
        )}

        <div className="flex items-center justify-between flex-wrap gap-2">
          {/* Transport + Pro Study Controls */}
          <div className="flex items-center gap-1 sm:gap-1.5 flex-wrap">
            {hasControllablePlayer && (
              <button
                type="button"
                title={mp.playing ? "توقف (Space)" : "پخش (Space)"}
                onClick={togglePlay}
                className="w-8 h-8 rounded-full bg-accent hover:bg-accent-hover text-accent-fg inline-flex items-center justify-center transition"
              >
                {mp.playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              </button>
            )}

            <button
              type="button"
              title="ویدیوی قبلی"
              onClick={() => (onPrevOverride ? onPrevOverride() : playPrevMedia())}
              className="w-8 h-8 rounded-full hover:bg-surface-2 text-ink-2 hover:text-ink-1 inline-flex items-center justify-center transition"
            >
              <SkipForward className="w-4 h-4" />
            </button>

            <button
              type="button"
              title="ویدیوی بعدی"
              onClick={() => (onNextOverride ? onNextOverride() : playNextMedia())}
              className="w-8 h-8 rounded-full hover:bg-surface-2 text-ink-2 hover:text-ink-1 inline-flex items-center justify-center transition"
            >
              <SkipBack className="w-4 h-4" />
            </button>

            <button
              type="button"
              title="تصادفی"
              onClick={toggleMediaShuffle}
              className={clsx(
                "w-8 h-8 rounded-full inline-flex items-center justify-center transition",
                mp.shuffle ? "bg-accent-soft text-accent" : "text-ink-3 hover:bg-surface-2 hover:text-ink-1"
              )}
            >
              <Shuffle className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              title={mp.repeat === "one" ? "تکرار همین مورد" : mp.repeat === "all" ? "تکرار کل لیست" : "بدون تکرار"}
              onClick={cycleMediaRepeat}
              className={clsx(
                "w-8 h-8 rounded-full inline-flex items-center justify-center transition",
                mp.repeat !== "off" ? "bg-accent-soft text-accent" : "text-ink-3 hover:bg-surface-2 hover:text-ink-1"
              )}
            >
              {mp.repeat === "one" ? <Repeat1 className="w-3.5 h-3.5" /> : <Repeat className="w-3.5 h-3.5" />}
            </button>

            {hasControllablePlayer && !compact && (
              <button
                type="button"
                onClick={handleToggleLoopAB}
                title="تکرار بازه دلخواه A تا B"
                className={clsx(
                  "h-7 px-2.5 rounded-full text-[11px] font-bold font-tnum border transition inline-flex items-center gap-1",
                  loopA !== null && loopB !== null
                    ? "bg-accent text-accent-fg border-accent"
                    : loopA !== null
                    ? "bg-accent-soft text-accent border-accent-border"
                    : "bg-surface-2 text-ink-2 border-line hover:text-ink-1"
                )}
              >
                <span>
                  {loopA === null
                    ? "A↔B"
                    : loopB === null
                    ? `A: ${formatDuration(loopA) || "0:00"} ← B؟`
                    : `${formatDuration(loopA) || "0:00"} ↔ ${formatDuration(loopB)}`}
                </span>
              </button>
            )}

            {hasControllablePlayer && (
              <div className="hidden sm:flex items-center gap-1.5 mr-1">
                <button
                  type="button"
                  title={muted ? "وصل صدا (M)" : "بی‌صدا (M)"}
                  onClick={() => setMuted((m) => !m)}
                  className="w-7 h-7 rounded-full hover:bg-surface-2 text-ink-2 hover:text-ink-1 inline-flex items-center justify-center"
                >
                  {muted || mp.volume === 0 ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                </button>
                {!compact && (
                  <input
                    type="range"
                    aria-label="بلندی صدا"
                    min={0}
                    max={100}
                    value={Math.round((muted ? 0 : mp.volume) * 100)}
                    onChange={(e) => {
                      setMuted(false);
                      setMediaVolume(Number(e.target.value) / 100);
                    }}
                    className="sb-range w-14"
                  />
                )}
              </div>
            )}

            {onCaptureTimestamp && hasControllablePlayer && (
              <button
                type="button"
                onClick={() => onCaptureTimestamp(getCurrentSec())}
                className="h-7 px-2.5 rounded-full bg-accent-soft border border-accent-border text-accent hover:bg-accent hover:text-accent-fg text-[11px] font-bold inline-flex items-center gap-1 transition"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                <span>یادداشت ({formatDuration(mp.currentTime) || "0:00"})</span>
              </button>
            )}
          </div>

          {/* Right Pro Controls: Always-On-Top PiP, Speed, Quality, Theater, Focus Cinema, Engine Switch */}
          <div className="flex items-center gap-1.5 flex-wrap">
            {useOfficialYtPlayer && (
              <span
                title="پخش با پلیر رسمی یوتیوب — در لحظه در تاریخچه اکانت یوتیوب شما ثبت می‌شود"
                className="h-7 px-2.5 rounded-full bg-red-500/15 text-red-400 text-[11px] font-bold inline-flex items-center gap-1"
              >
                <Youtube className="w-3.5 h-3.5" />
                <span className="hidden md:inline">ثبت آنی در یوتیوب</span>
              </span>
            )}

            {isRelayStream && (
              <span className="h-7 px-2.5 rounded-full bg-ok-soft text-ok text-[11px] font-bold inline-flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{useHlsPlayback ? "ریلی HD (بدون تبلیغ)" : "ریلی بدون تبلیغ"}</span>
              </span>
            )}

            {(isLocalOrDirectVideo || (isYouTube && ytMode !== "direct")) && (
              <button
                type="button"
                onClick={() => setMediaAudioOnly(!mp.audioOnly)}
                className={clsx(
                  "h-7 px-2.5 rounded-full text-[11px] font-bold inline-flex items-center gap-1 transition",
                  mp.audioOnly ? "bg-accent text-accent-fg" : "bg-surface-2 text-ink-2 hover:text-ink-1"
                )}
              >
                {mp.audioOnly ? <Video className="w-3.5 h-3.5" /> : <Headphones className="w-3.5 h-3.5" />}
                <span>{mp.audioOnly ? "ویدیو" : "فقط صدا"}</span>
              </button>
            )}

            {hasControllablePlayer && (
              <select
                aria-label="سرعت پخش"
                value={useOfficialYtPlayer ? Math.min(2, mp.playbackRate) : mp.playbackRate}
                onChange={(e) => setMediaPlaybackRate(Number(e.target.value))}
                className="h-7 rounded-full bg-surface-2 border border-line pr-3 pl-8 text-[11px] font-tnum text-ink-1"
              >
                {speedList.map((sp) => (
                  <option key={sp} value={sp}>{sp}x</option>
                ))}
              </select>
            )}

            {useHlsPlayback && !mp.audioOnly && hlsLevels.length > 1 && (
              <select
                aria-label="کیفیت ویدیو HLS"
                value={selectedHlsLevel}
                onChange={(e) => {
                  const lvl = Number(e.target.value);
                  setSelectedHlsLevel(lvl);
                  if (hlsRef.current) hlsRef.current.currentLevel = lvl;
                }}
                className="h-7 rounded-full bg-surface-2 border border-line pr-3 pl-8 text-[11px] font-tnum text-ink-1"
              >
                <option value={-1}>خودکار</option>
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
                className="h-7 rounded-full bg-surface-2 border border-line pr-3 pl-8 text-[11px] font-tnum text-ink-1"
              >
                {ytStream.qualities.map((q) => (
                  <option key={q.url} value={q.url}>{q.label}</option>
                ))}
              </select>
            )}

            {/* TRUE ALWAYS-ON-TOP OS-LEVEL PiP (Works in BOTH Official YouTube & Relay/Local!) */}
            {!compact && (useOfficialYtPlayer || useNativeYtVideo || isLocalOrDirectVideo) && (
              <button
                type="button"
                title="پنجره شناور روی همه برنامه‌ها (Picture-in-Picture · کلید I)"
                onClick={handleAlwaysOnTopPiP}
                className={clsx(
                  "h-7 px-2.5 rounded-full text-[11px] font-bold inline-flex items-center gap-1 transition",
                  pipActive
                    ? "bg-accent text-accent-fg"
                    : "bg-surface-2 hover:bg-elevated border border-line text-ink-1"
                )}
              >
                <PictureInPicture2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{pipActive ? "بستن PiP" : "PiP شناور"}</span>
              </button>
            )}

            {!compact && (useOfficialYtPlayer || useNativeYtVideo || isLocalOrDirectVideo) && (
              <button
                type="button"
                title={isFullscreen ? "خروج از تمام‌صفحه (F)" : "تمام‌صفحه حرفه‌ای با دکمه قبلی/بعدی (F)"}
                onClick={toggleContainerFullscreen}
                className={clsx(
                  "h-7 px-2.5 rounded-full text-[11px] font-bold inline-flex items-center gap-1 transition",
                  isFullscreen
                    ? "bg-accent text-accent-fg"
                    : "bg-surface-2 hover:bg-elevated border border-line text-ink-1"
                )}
              >
                {isFullscreen ? <Minimize className="w-3.5 h-3.5" /> : <Maximize className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">{isFullscreen ? "خروج" : "تمام‌صفحه"}</span>
              </button>
            )}

            {onToggleTheater && !compact && !isFullscreen && (
              <button
                type="button"
                title={theaterMode ? "خروج از حالت تئاتر (T)" : "حالت تئاتر تمام‌عرض (T)"}
                onClick={onToggleTheater}
                className={clsx(
                  "hidden md:inline-flex w-7 h-7 rounded-full items-center justify-center transition",
                  theaterMode ? "bg-accent text-accent-fg" : "bg-surface-2 text-ink-2 hover:text-ink-1"
                )}
              >
                {theaterMode ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              </button>
            )}

            {onToggleFocusCinema && !compact && (
              <button
                type="button"
                title={focusCinema ? "نمایش پیشنهادها و نظرات" : "حالت تمرکز (مخفی کردن پیشنهادها و حاشیه)"}
                onClick={onToggleFocusCinema}
                className={clsx(
                  "h-7 px-2.5 rounded-full text-[11px] font-bold inline-flex items-center gap-1 transition",
                  focusCinema ? "bg-accent text-accent-fg" : "bg-surface-2 text-ink-2 hover:text-ink-1"
                )}
              >
                <EyeOff className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">تمرکز</span>
              </button>
            )}

            {isYouTube && (
              <button
                type="button"
                title="تغییر بین پلیر رسمی یوتیوب (4K + تاریخچه) و ریلی بدون تبلیغ"
                onClick={() => updateSettings({ ytMode: ytMode === "direct" ? "auto" : "direct" })}
                className="h-7 px-2.5 rounded-full bg-surface-2 hover:bg-elevated border border-line text-[11px] font-bold text-ink-1 transition"
              >
                {ytMode === "direct" ? "ریلی (بدون تبلیغ)" : "پلیر رسمی YT"}
              </button>
            )}

            {isYouTube && item.videoId && (
              <a
                href={`https://www.youtube.com/watch?v=${item.videoId}`}
                target="_blank"
                rel="noopener noreferrer"
                title="باز کردن در یوتیوب"
                className="w-7 h-7 rounded-full bg-surface-2 text-ink-3 hover:text-ink-1 inline-flex items-center justify-center"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
