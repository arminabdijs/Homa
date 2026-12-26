import React, { useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import {
  BookmarkPlus,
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
  Youtube,
} from "lucide-react";
import clsx from "clsx";
import type { MediaItem, YouTubeEngineMode } from "../../types/planner";
import { getLocalMediaUrl } from "../../lib/mediaVault";
import {
  formatDuration,
  getEffectiveProxyUrl,
  getThumbnailUrl,
  resolveYouTubePlayable,
  type ResolvedYouTubeStream,
} from "../../lib/youtube";
import { usePlannerStore } from "../../store/usePlannerStore";

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  setVolume: (vol: number) => void;
  mute: () => void;
  unMute: () => void;
  setPlaybackRate: (rate: number) => void;
  getPlayerState: () => number;
  destroy: () => void;
}

declare global {
  interface Window {
    YT?: {
      Player?: new (
        el: HTMLElement | string,
        opts: {
          videoId?: string;
          width?: string | number;
          height?: string | number;
          playerVars?: Record<string, string | number>;
          events?: {
            onReady?: (e: { target: YTPlayerInstance }) => void;
            onStateChange?: (e: { data: number; target: YTPlayerInstance }) => void;
            onError?: (e: { data: number }) => void;
          };
        }
      ) => YTPlayerInstance;
      PlayerState?: { ENDED: number; PLAYING: number; PAUSED: number; BUFFERING: number };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<boolean> | null = null;
function loadYouTubeIframeApi(): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (window.YT?.Player) return Promise.resolve(true);
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise((resolve) => {
    const timeout = window.setTimeout(() => resolve(Boolean(window.YT?.Player)), 5500);
    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      window.clearTimeout(timeout);
      try { prevReady?.(); } catch {}
      resolve(true);
    };
    if (!document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) {
      const s = document.createElement("script");
      s.src = "https://www.youtube.com/iframe_api";
      s.async = true;
      s.onerror = () => {
        window.clearTimeout(timeout);
        resolve(false);
      };
      document.head.appendChild(s);
    }
  });
  return ytApiPromise;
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
  onResolvedStream?: (stream: ResolvedYouTubeStream) => void;
  onEndedOverride?: () => void;
  onCaptureTimestamp?: (sec: number) => void;
}

const YT_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const PRO_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];

export const SmartMediaPlayer: React.FC<Props> = ({
  item,
  compact = false,
  preResolvedStream,
  seekRequest,
  theaterMode = false,
  onToggleTheater,
  focusCinema = false,
  onToggleFocusCinema,
  onResolvedStream,
  onEndedOverride,
  onCaptureTimestamp,
}) => {
  const settings = usePlannerStore((s) => s.data.settings);
  const watchProgressMap = usePlannerStore((s) => s.data.youtubeWatchProgress);
  const updateSettings = usePlannerStore((s) => s.updateSettings);
  const recordVideoWatchProgress = usePlannerStore((s) => s.recordVideoWatchProgress);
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

  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const ytHostRef = useRef<HTMLDivElement>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const onEndedRef = useRef(onEndedOverride);
  onEndedRef.current = onEndedOverride;

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [localUrl, setLocalUrl] = useState<string | null>(null);
  const [ytStream, setYtStream] = useState<ResolvedYouTubeStream | null>(null);
  const [selectedQualityUrl, setSelectedQualityUrl] = useState<string>("");
  const [preferHls, setPreferHls] = useState<boolean>(false);
  const [hlsLevels, setHlsLevels] = useState<Array<{ index: number; label: string }>>([]);
  const [selectedHlsLevel, setSelectedHlsLevel] = useState<number>(-1);
  const [fallbackIdx, setFallbackIdx] = useState<number>(0);
  const [muted, setMuted] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [ytApiFallbackIframe, setYtApiFallbackIframe] = useState(false);
  const [ytApiReady, setYtApiReady] = useState(false);

  // A-B Segment Loop (Superpower beyond official YouTube!)
  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const loopARef = useRef<number | null>(null);
  const loopBRef = useRef<number | null>(null);
  loopARef.current = loopA;
  loopBRef.current = loopB;

  const ytMode: YouTubeEngineMode = settings.ytMode || "direct";
  const effectiveProxy = getEffectiveProxyUrl(settings.ytProxyUrl);
  const posterThumb =
    item.thumbnail || (item.videoId ? getThumbnailUrl(item.videoId, settings.ytProxyUrl, true) : "");

  // Saved resume timestamp for this video (if previously watched partially)
  const savedProgress = item.videoId ? watchProgressMap?.[item.videoId] : undefined;
  const resumeStartSec =
    savedProgress &&
    !savedProgress.completed &&
    savedProgress.progressSec > 5 &&
    (!savedProgress.durationSec || savedProgress.progressSec < savedProgress.durationSec - 15)
      ? savedProgress.progressSec
      : 0;

  useEffect(() => {
    let cancelled = false;
    setErrorMsg("");
    setSelectedQualityUrl("");
    setPreferHls(false);
    setHlsLevels([]);
    setSelectedHlsLevel(-1);
    setFallbackIdx(0);
    setLoopA(null);
    setLoopB(null);
    setYtApiFallbackIframe(false);
    setYtApiReady(false);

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
      if (preResolvedStream && preResolvedStream.videoId === item.videoId && reloadTick === 0 && ytMode !== "direct") {
        setYtStream(preResolvedStream);
        if (preResolvedStream.hlsUrl && !preResolvedStream.videoUrl) setPreferHls(true);
        else if (preResolvedStream.videoUrl) setSelectedQualityUrl(preResolvedStream.videoUrl);
        setLoading(false);
        return;
      }
      setLoading(ytMode !== "direct");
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
  const hasControllablePlayer = isNativeElement || (useOfficialYtPlayer && ytApiReady);

  const nativeSrc = isLocalOrDirectAudio || isLocalOrDirectVideo
    ? localUrl || ""
    : useNativeYtAudio
    ? ytStream?.audioUrl || ytStream?.videoUrl || ""
    : useHlsPlayback
    ? ""
    : selectedQualityUrl || ytStream?.videoUrl || "";

  // =========================================================================
  // OFFICIAL YOUTUBE IFRAME PLAYER API (Records REAL Watch History + 4K + Full API Control!)
  // =========================================================================
  useEffect(() => {
    if (!useOfficialYtPlayer || !item.videoId || !ytHostRef.current) return;
    let cancelled = false;
    let pollId: number | null = null;
    let lastSaveTs = 0;

    setYtApiReady(false);
    setYtApiFallbackIframe(false);

    const mountPlayer = async () => {
      const ok = await loadYouTubeIframeApi();
      if (cancelled || !ytHostRef.current) return;
      if (!ok || !window.YT?.Player) {
        setYtApiFallbackIframe(true);
        return;
      }

      // Mount inside a fresh inner node so React never collides with YouTube's iframe DOM replacement
      ytHostRef.current.innerHTML = "";
      const targetDiv = document.createElement("div");
      targetDiv.style.width = "100%";
      targetDiv.style.height = "100%";
      ytHostRef.current.appendChild(targetDiv);

      const playerVars: Record<string, string | number> = {
        autoplay: 1,
        rel: 0,
        modestbranding: 1,
        iv_load_policy: 3,
        playsinline: 1,
        enablejsapi: 1,
        origin: window.location.origin,
      };
      if (resumeStartSec > 2) playerVars.start = Math.floor(resumeStartSec);

      const player = new window.YT.Player(targetDiv, {
        videoId: item.videoId,
        width: "100%",
        height: "100%",
        playerVars,
        events: {
          onReady: (ev) => {
            if (cancelled) return;
            ytPlayerRef.current = ev.target;
            setYtApiReady(true);
            try {
              ev.target.setVolume(Math.round((muted ? 0 : mp.volume) * 100));
              ev.target.setPlaybackRate(Math.min(2, mp.playbackRate));
              const dur = ev.target.getDuration() || item.durationSec || 0;
              setMediaProgress(resumeStartSec, dur);
            } catch {}

            // Poll currentTime cleanly (500ms) for smooth A-B loop, chapters highlight & watch progress save
            pollId = window.setInterval(() => {
              const p = ytPlayerRef.current;
              if (!p) return;
              try {
                const cur = Number(p.getCurrentTime?.()) || 0;
                const dur = Number(p.getDuration?.()) || item.durationSec || 0;
                setMediaProgress(cur, dur);

                // A-B Loop enforcement
                const a = loopARef.current;
                const b = loopBRef.current;
                if (a !== null && b !== null && b > a + 0.5 && cur >= b) {
                  p.seekTo(a, true);
                }

                // Persist watch progress every 5 seconds
                const now = Date.now();
                if (item.videoId && cur > 2 && now - lastSaveTs > 5000) {
                  lastSaveTs = now;
                  recordVideoWatchProgress(item.videoId, cur, dur);
                }
              } catch {}
            }, 500);
          },
          onStateChange: (ev) => {
            if (cancelled) return;
            const st = ev.data;
            if (st === 1) setMediaPlaying(true);
            else if (st === 2) {
              setMediaPlaying(false);
              try {
                if (item.videoId) {
                  recordVideoWatchProgress(item.videoId, ev.target.getCurrentTime(), ev.target.getDuration() || item.durationSec || 0);
                }
              } catch {}
            } else if (st === 0) {
              // Ended
              setMediaPlaying(false);
              try {
                if (item.videoId) {
                  const dur = ev.target.getDuration() || item.durationSec || 0;
                  recordVideoWatchProgress(item.videoId, dur, dur);
                }
              } catch {}
              if (onEndedRef.current) onEndedRef.current();
              else playNextMedia();
            }
          },
        },
      });
      ytPlayerRef.current = player;
    };

    mountPlayer();

    return () => {
      cancelled = true;
      if (pollId) window.clearInterval(pollId);
      try {
        if (ytPlayerRef.current && item.videoId) {
          const cur = ytPlayerRef.current.getCurrentTime?.() || 0;
          const dur = ytPlayerRef.current.getDuration?.() || item.durationSec || 0;
          if (cur > 2) recordVideoWatchProgress(item.videoId, cur, dur);
        }
        ytPlayerRef.current?.destroy();
      } catch {}
      ytPlayerRef.current = null;
      if (ytHostRef.current) ytHostRef.current.innerHTML = "";
    };
  }, [useOfficialYtPlayer, item.videoId, reloadTick]);

  // Attach hls.js whenever Relay HLS playback is active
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
        if (resumeStartSec > 2) {
          try { videoEl.currentTime = resumeStartSec; } catch {}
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

    return () => {
      cancelled = true;
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [useHlsPlayback, ytStream?.hlsUrl, ytStream?.videoUrl]);

  const activeMediaEl = (): HTMLMediaElement | null => videoRef.current || audioRef.current;

  // Sync volume & playback rate across BOTH Native/HLS AND Official YouTube IFrame API
  useEffect(() => {
    const el = activeMediaEl();
    if (el) {
      el.volume = muted ? 0 : mp.volume;
      el.playbackRate = mp.playbackRate;
    }
    if (ytPlayerRef.current && ytApiReady) {
      try {
        if (muted) ytPlayerRef.current.mute();
        else {
          ytPlayerRef.current.unMute();
          ytPlayerRef.current.setVolume(Math.round(mp.volume * 100));
        }
        ytPlayerRef.current.setPlaybackRate(Math.min(2, mp.playbackRate));
      } catch {}
    }
  }, [mp.volume, mp.playbackRate, muted, localUrl, ytStream, mp.audioOnly, selectedQualityUrl, useHlsPlayback, ytApiReady]);

  // Handle imperative chapter / timestamp seek requests from YouTubeView!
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
    if (ytPlayerRef.current && ytApiReady) {
      try {
        ytPlayerRef.current.seekTo(sec, true);
        ytPlayerRef.current.playVideo();
        setMediaProgress(sec, ytPlayerRef.current.getDuration() || mp.duration);
        setMediaPlaying(true);
      } catch {}
    }
  }, [seekRequest?.nonce]);

  const getCurrentSec = (): number => {
    const el = activeMediaEl();
    if (el) return el.currentTime || 0;
    if (ytPlayerRef.current && ytApiReady) {
      try { return ytPlayerRef.current.getCurrentTime() || 0; } catch {}
    }
    return mp.currentTime || 0;
  };

  const getDurationSec = (): number => {
    const el = activeMediaEl();
    if (el && Number.isFinite(el.duration) && el.duration > 0) return el.duration;
    if (ytPlayerRef.current && ytApiReady) {
      try {
        const d = ytPlayerRef.current.getDuration();
        if (d > 0) return d;
      } catch {}
    }
    return mp.duration || item.durationSec || 0;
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
    if (ytPlayerRef.current && ytApiReady) {
      try {
        ytPlayerRef.current.seekTo(clamped, true);
        setMediaProgress(clamped, dur);
      } catch {}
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
    if (ytPlayerRef.current && ytApiReady) {
      try {
        const st = ytPlayerRef.current.getPlayerState();
        if (st === 1) {
          ytPlayerRef.current.pauseVideo();
          setMediaPlaying(false);
        } else {
          ytPlayerRef.current.playVideo();
          setMediaPlaying(true);
        }
      } catch {}
    }
  };

  const handlePiP = async () => {
    if (!videoRef.current) return;
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else if (document.pictureInPictureEnabled) await videoRef.current.requestPictureInPicture();
    } catch {}
  };

  // Pro YouTube Keyboard Shortcuts (Space/K, J/L, Arrows, M, T, 0-9) when not focused in a form field
  useEffect(() => {
    if (compact) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = (target?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.code === "Space" || e.code === "KeyK") {
        if (hasControllablePlayer) {
          e.preventDefault();
          togglePlay();
        }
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
    if (item.videoId && cur > 2 && Math.floor(cur) % 5 === 0) {
      recordVideoWatchProgress(item.videoId, cur, dur);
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

  return (
    <div className="rounded-2xl overflow-hidden border border-line bg-surface shadow-lg flex flex-col">
      {/* Cinema Stage */}
      <div
        className={clsx(
          "relative bg-[#0a0b0e] flex items-center justify-center overflow-hidden",
          compact ? "min-h-[156px]" : theaterMode ? "aspect-video max-h-[76vh] w-full" : "aspect-video"
        )}
      >
        {loading && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center">
            {posterThumb && (
              <img
                src={posterThumb}
                alt=""
                className="absolute inset-0 w-full h-full object-cover opacity-35 blur-[2px] scale-105"
              />
            )}
            <div className="relative z-10 px-4 py-2.5 rounded-full bg-black/70 backdrop-blur-md border border-white/10 flex items-center gap-2.5 text-xs text-white font-bold shadow-xl">
              <Loader2 className="w-4 h-4 animate-spin text-accent" />
              <span>در حال اتصال به جریان پخش...</span>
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
                if (resumeStartSec > 2 && e.currentTarget.currentTime < 2) {
                  try { e.currentTarget.currentTime = resumeStartSec; } catch {}
                }
              }}
              onPlay={() => setMediaPlaying(true)}
              onPause={(e) => {
                setMediaPlaying(false);
                if (item.videoId && e.currentTarget.currentTime > 2) {
                  recordVideoWatchProgress(item.videoId, e.currentTarget.currentTime, e.currentTarget.duration || item.durationSec || 0);
                }
              }}
              onTimeUpdate={(e) => handleNativeTimeUpdate(e.currentTarget)}
              onEnded={() => {
                if (item.videoId) {
                  const d = videoRef.current?.duration || item.durationSec || 0;
                  recordVideoWatchProgress(item.videoId, d, d);
                }
                if (onEndedOverride) onEndedOverride();
                else playNextMedia();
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
              onEnded={() => (onEndedOverride ? onEndedOverride() : playNextMedia())}
              onError={() => {
                if (isYouTube && ytStream?.hlsUrl) setPreferHls(true);
                else setErrorMsg("فایل صوتی قابل پخش نیست.");
              }}
            />
          </div>
        ) : useOfficialYtPlayer ? (
          <div className="relative w-full h-full">
            {ytApiFallbackIframe && ytStream?.embedUrl ? (
              <iframe
                key={`${ytStream.embedUrl}-${reloadTick}`}
                src={ytStream.embedUrl}
                title={item.title}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
                referrerPolicy="strict-origin-when-cross-origin"
                className={clsx("w-full h-full border-0", compact ? "min-h-[190px]" : "aspect-video")}
              />
            ) : (
              <div ref={ytHostRef} className={clsx("w-full h-full", compact ? "min-h-[190px]" : "aspect-video")} />
            )}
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
              روی «پلیر رسمی یوتیوب» بزنید تا با کیفیت 4K و ثبت خودکار در تاریخچه اکانت یوتیوب شما پخش شود.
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

      {/* Pro Studio Control Bar (Works for BOTH Official YouTube API & Relay/Local!) */}
      <div className="px-3 sm:px-3.5 py-2.5 bg-surface border-t border-line flex flex-col gap-2">
        {hasControllablePlayer && (
          <div className="flex items-center gap-2.5" dir="ltr">
            <span className="text-[11px] font-tnum text-ink-3 w-10 text-right shrink-0">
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
            <span className="text-[11px] font-tnum text-ink-3 w-10 shrink-0">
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
              title="قبلی"
              onClick={playPrevMedia}
              className="w-8 h-8 rounded-full hover:bg-surface-2 text-ink-2 hover:text-ink-1 inline-flex items-center justify-center transition"
            >
              <SkipForward className="w-4 h-4" />
            </button>

            <button
              type="button"
              title="بعدی"
              onClick={playNextMedia}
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

            {/* A-B Segment Loop Button (Beyond Official YouTube!) */}
            {hasControllablePlayer && !compact && (
              <button
                type="button"
                onClick={handleToggleLoopAB}
                title="تکرار بازه دلخواه A تا B (عالی برای یادگیری و زبان)"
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

          {/* Right Pro Controls: Engine Badge, Speed, Quality, Theater, Focus Cinema, PiP */}
          <div className="flex items-center gap-1.5 flex-wrap">
            {useOfficialYtPlayer && (
              <span
                title="پخش با پلیر رسمی یوتیوب — در تاریخچه اکانت یوتیوب شما ثبت می‌شود"
                className="h-7 px-2.5 rounded-full bg-red-500/15 text-red-400 text-[11px] font-bold inline-flex items-center gap-1"
              >
                <Youtube className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">ثبت در تاریخچه یوتیوب</span>
                <span className="sm:hidden">رسمی YT</span>
              </span>
            )}

            {isRelayStream && (
              <span className="h-7 px-2.5 rounded-full bg-ok-soft text-ok text-[11px] font-bold inline-flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{useHlsPlayback ? "ریلی HD (HLS)" : "ریلی سریع"}</span>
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

            {onToggleTheater && !compact && (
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

            {!mp.audioOnly && (useNativeYtVideo || isLocalOrDirectVideo) && (
              <button
                type="button"
                title="تصویر در تصویر (PiP)"
                onClick={handlePiP}
                className="w-7 h-7 rounded-full bg-surface-2 text-ink-2 hover:text-ink-1 inline-flex items-center justify-center"
              >
                <PictureInPicture2 className="w-3.5 h-3.5" />
              </button>
            )}

            {isYouTube && (
              <button
                type="button"
                title="تغییر بین پلیر رسمی یوتیوب (4K + تاریخچه) و ریلی بدون فیلتر"
                onClick={() => updateSettings({ ytMode: ytMode === "direct" ? "auto" : "direct" })}
                className="h-7 px-2.5 rounded-full bg-surface-2 hover:bg-elevated border border-line text-[11px] font-bold text-ink-1 transition"
              >
                {ytMode === "direct" ? "سوییچ به ریلی" : "پلیر رسمی YT"}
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
