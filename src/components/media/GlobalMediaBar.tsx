import React, { memo, useEffect, useMemo, useRef, useState } from "react";
import type HlsType from "hls.js";
import { Headphones, Loader2, Lock, Maximize2, Pause, Play, SkipBack, SkipForward, X, Youtube } from "lucide-react";
import clsx from "clsx";
import { getLocalMediaUrl } from "../../lib/mediaVault";
import {
  buildDirectEmbedUrl,
  formatDuration,
  getCachedAdFreeStream,
  getCachedYouTubeAudioStream,
  getFastThumbnailUrl,
  resolveYouTubePlayable,
} from "../../lib/youtube";
import { getBidiTextClasses } from "../../lib/textDir";
import { usePlannerStore } from "../../store/usePlannerStore";

let _bgEmbedWidgetId = 900;

// Isolated 1Hz time badge — prevents GlobalMediaBar & buttons from re-rendering every second!
const MiniBarTimeBadge = memo(() => {
  const curSec = usePlannerStore((s) => Math.floor(s.mediaPlayer.currentTime || 0));
  if (curSec <= 0) return null;
  return (
    <span dir="ltr" className="font-en tabular-nums shrink-0">
      · {formatDuration(curSec)}
    </span>
  );
});

const GlobalMediaBarInner: React.FC = () => {
  // Granular Zustand selectors — ZERO re-renders on `currentTime` updates!
  const ytProxyUrl = usePlannerStore((s) => s.data.settings.ytProxyUrl);
  const item = usePlannerStore((s) => s.mediaPlayer.activeItem);
  const mpPlaying = usePlannerStore((s) => s.mediaPlayer.playing);
  const mpVolume = usePlannerStore((s) => s.mediaPlayer.volume);
  const mpPlaybackRate = usePlannerStore((s) => s.mediaPlayer.playbackRate);
  const setRoute = usePlannerStore((s) => s.setRoute);
  const playNextMedia = usePlannerStore((s) => s.playNextMedia);
  const playPrevMedia = usePlannerStore((s) => s.playPrevMedia);
  const setMediaPlaying = usePlannerStore((s) => s.setMediaPlaying);
  const setMediaProgress = usePlannerStore((s) => s.setMediaProgress);
  const recordVideoWatchProgress = usePlannerStore((s) => s.recordVideoWatchProgress);
  const stopMediaPlayer = usePlannerStore((s) => s.stopMediaPlayer);
  const addToast = usePlannerStore((s) => s.addToast);

  const isMobileTouch =
    typeof window !== "undefined" &&
    (Boolean(window.matchMedia?.("(pointer: coarse)").matches) || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || ""));

  const audioRef = useRef<HTMLAudioElement>(null);
  const embedIframeRef = useRef<HTMLIFrameElement>(null);
  const hlsRef = useRef<HlsType | null>(null);
  const widgetIdRef = useRef<number>(_bgEmbedWidgetId++);
  const lastSavedSecRef = useRef<number>(0);
  const lastUiSecRef = useRef<number>(-1);
  const liveSecRef = useRef<number>(usePlannerStore.getState().mediaPlayer.currentTime || 0);
  const embedStartSecRef = useRef<number>(0);
  const embedReadyRef = useRef<boolean>(false);
  const userToggleLockUntilRef = useRef<number>(0);
  const itemRef = useRef(item);
  itemRef.current = item;
  const mpPlayingRef = useRef<boolean>(mpPlaying);
  mpPlayingRef.current = mpPlaying;

  const [bgSrc, setBgSrc] = useState<string>("");
  const [bgHlsUrl, setBgHlsUrl] = useState<string>("");
  const [useEmbedBg, setUseEmbedBg] = useState<boolean>(false);
  const [embedReady, setEmbedReady] = useState<boolean>(false);
  embedReadyRef.current = embedReady;
  const [embedMountEpoch, setEmbedMountEpoch] = useState<number>(0);
  const [connectingBg, setConnectingBg] = useState<boolean>(false);
  const [switchingLockAudio, setSwitchingLockAudio] = useState<boolean>(false);
  const [bgActive, setBgActive] = useState<boolean>(false);

  const sendBgYtCmd = (func: string, args: unknown[] = []) => {
    const win = embedIframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(JSON.stringify({ event: "command", func, args, id: widgetIdRef.current }), "*");
    } catch {}
  };

  // Flush exact current second when leaving GlobalMediaBar (so returning to YouTube NEVER jumps backwards!)
  const flushCurrentPosition = () => {
    const curItem = itemRef.current;
    const sec = liveSecRef.current;
    if (curItem?.videoId && sec > 1) {
      setMediaProgress(sec, curItem.durationSec || 0);
      recordVideoWatchProgress(curItem.videoId, sec, curItem.durationSec || 0);
    }
  };

  useEffect(() => {
    return () => {
      flushCurrentPosition();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Explicit 1-tap Lock-Screen Audio activation (primarily for mobile when user wants screen-off playback)
  const activateLockScreenAudio = async () => {
    if (!item?.videoId || switchingLockAudio) return;
    const vid = item.videoId;
    setSwitchingLockAudio(true);
    try {
      const res = await resolveYouTubePlayable(vid, item.playlistId, "proxy", ytProxyUrl, false, true);
      if (usePlannerStore.getState().mediaPlayer.activeItem?.videoId !== vid) return;
      if (res.audioUrl || res.videoUrl) {
        setBgHlsUrl("");
        setBgSrc(res.audioUrl || res.videoUrl || "");
        setMediaPlaying(true);
        addToast("حالت صوتی قفل صفحه فعال شد — حتی با قفل گوشی پخش ادامه می‌یابد.");
      } else if (res.hlsUrl) {
        setBgSrc("");
        setBgHlsUrl(res.hlsUrl);
        setMediaPlaying(true);
        addToast("حالت صوتی قفل صفحه فعال شد.");
      } else {
        addToast("استریم صوتی مستقیم برای این ویدیو محدود شده است؛ پخش پس‌زمینه معمولی ادامه دارد.", { type: "warn" });
      }
    } catch {
      addToast("اتصال به حالت قفل صفحه ممکن نشد؛ پخش پس‌زمینه معمولی ادامه دارد.", { type: "warn" });
    } finally {
      setSwitchingLockAudio(false);
    }
  };

  // INSTANT ZERO-LAG BACKGROUND START:
  // 1) Local / direct URL -> native `<audio>` immediately
  // 2) Mobile with warm-cached native audio -> native `<audio>` at 0ms (instant Lock-Screen survival!)
  // 3) Otherwise -> VISIBLE unthrottled mini-thumbnail YouTube Embed (warm `loadVideoById` ~250ms, <20ms Pause/Play, ZERO Worker stall!)
  const startInstantBackground = (autoPlay: boolean) => {
    if (!item) return;
    liveSecRef.current = usePlannerStore.getState().mediaPlayer.currentTime || liveSecRef.current || 0;

    if (item.kind === "local-audio" || item.kind === "local-video") {
      setConnectingBg(true);
      getLocalMediaUrl(item.localBlobKey || "")
        .then((u) => {
          if (u) {
            setUseEmbedBg(false);
            setBgHlsUrl("");
            setBgSrc(u);
            if (autoPlay) setMediaPlaying(true);
          }
        })
        .finally(() => setConnectingBg(false));
      return;
    }

    if (item.kind === "audio-url" || item.kind === "video-url") {
      setUseEmbedBg(false);
      setBgHlsUrl("");
      setBgSrc(item.url || "");
      if (autoPlay) setMediaPlaying(true);
      return;
    }

    if (item.kind === "youtube" && item.videoId) {
      const vid = item.videoId;
      // Use pre-warmed 0-ad native audio/stream from shared RAM cache at 0ms on BOTH desktop & mobile (zero ads in background!)
      const warmStream = getCachedYouTubeAudioStream(vid, ytProxyUrl) || getCachedAdFreeStream(vid, ytProxyUrl);
      if (warmStream) {
        const cached = warmStream;
        if (cached && (cached.audioUrl || cached.videoUrl)) {
          setUseEmbedBg(false);
          setBgHlsUrl("");
          setBgSrc(cached.audioUrl || cached.videoUrl || "");
          setConnectingBg(false);
          if (autoPlay) setMediaPlaying(true);
          return;
        }
        if (cached && cached.hlsUrl) {
          setUseEmbedBg(false);
          setBgSrc("");
          setBgHlsUrl(cached.hlsUrl);
          setConnectingBg(false);
          if (autoPlay) setMediaPlaying(true);
          return;
        }
      }

      const startAt = Math.max(0, Math.floor(liveSecRef.current || 0));
      setBgSrc("");
      setBgHlsUrl("");

      // Warm-switch existing VISIBLE mini-iframe (~250ms, ZERO 2MB JS reload!)
      if (useEmbedBg && embedReadyRef.current && embedIframeRef.current?.contentWindow) {
        setConnectingBg(true);
        sendBgYtCmd("loadVideoById", [{ videoId: vid, startSeconds: startAt }]);
        if (autoPlay) setMediaPlaying(true);
      } else {
        embedStartSecRef.current = startAt;
        setEmbedReady(false);
        setConnectingBg(true);
        setUseEmbedBg(true);
        setEmbedMountEpoch((e) => e + 1);
        if (autoPlay) setMediaPlaying(true);
      }
    }
  };

  // Seamless auto-start & warm-switch when active item changes
  useEffect(() => {
    lastUiSecRef.current = -1;
    lastSavedSecRef.current = 0;
    liveSecRef.current = usePlannerStore.getState().mediaPlayer.currentTime || 0;
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    if (!item) {
      setBgSrc("");
      setBgHlsUrl("");
      setUseEmbedBg(false);
      setEmbedReady(false);
      setBgActive(false);
      setConnectingBg(false);
      return;
    }

    if (item.kind === "local-audio" || item.kind === "local-video") {
      setUseEmbedBg(false);
      setBgHlsUrl("");
      getLocalMediaUrl(item.localBlobKey || "").then((u) => {
        if (u) setBgSrc(u);
      });
    } else if (item.kind === "audio-url" || item.kind === "video-url") {
      setUseEmbedBg(false);
      setBgHlsUrl("");
      setBgSrc(item.url || "");
    } else if (item.kind === "youtube" && item.videoId) {
      if (mpPlayingRef.current) {
        startInstantBackground(true);
      } else {
        setBgSrc("");
        setBgHlsUrl("");
        setUseEmbedBg(false);
        setBgActive(false);
        setConnectingBg(false);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id, item?.videoId, ytProxyUrl]);

  // Persistent Visible Mini-Embed URL (only recomputes on cold mount epoch!)
  const bgEmbedUrl = useMemo(() => {
    if (!useEmbedBg || !item?.videoId) return "";
    const base = buildDirectEmbedUrl(item.videoId, item.playlistId, true, embedStartSecRef.current, undefined, false);
    return `${base}&widgetid=${widgetIdRef.current}`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useEmbedBg, embedMountEpoch]);

  useEffect(() => {
    if (!useEmbedBg || !item?.videoId) return;
    let gotMsg = embedReadyRef.current;

    const ping = () => {
      const win = embedIframeRef.current?.contentWindow;
      if (!win) return;
      try {
        win.postMessage(JSON.stringify({ event: "listening", id: widgetIdRef.current, channel: "widget" }), "*");
        win.postMessage(JSON.stringify({ event: "command", func: "addEventListener", args: ["onStateChange"], id: widgetIdRef.current }), "*");
      } catch {}
    };

    const hsId = window.setInterval(() => {
      if (gotMsg) {
        window.clearInterval(hsId);
        return;
      }
      ping();
    }, 160);

    const onMsg = (ev: MessageEvent) => {
      if (!ev.origin || !ev.origin.includes("youtube.com")) return;
      if (embedIframeRef.current?.contentWindow && ev.source !== embedIframeRef.current.contentWindow) return;
      let msg: { event?: string; info?: unknown } | null = null;
      try {
        msg = typeof ev.data === "string" ? JSON.parse(ev.data) : ev.data;
      } catch {
        return;
      }
      if (!msg || typeof msg !== "object") return;
      gotMsg = true;

      if (msg.event === "onReady") {
        setEmbedReady(true);
        setConnectingBg(false);
        sendBgYtCmd("setVolume", [Math.round((mpVolume || 0.85) * 100)]);
        sendBgYtCmd("setPlaybackRate", [Math.min(2, mpPlaybackRate || 1)]);
        if (mpPlayingRef.current) sendBgYtCmd("playVideo");
        return;
      }

      const lockedByUserToggle = Date.now() < userToggleLockUntilRef.current;

      if (msg.event === "onStateChange" && typeof msg.info === "number") {
        if (msg.info === 1 && !lockedByUserToggle) {
          setConnectingBg(false);
          setBgActive(true);
          if (!mpPlayingRef.current) setMediaPlaying(true);
        } else if (msg.info === 2 && !lockedByUserToggle) {
          setBgActive(false);
        } else if (msg.info === 0) {
          setBgActive(false);
          playNextMedia();
        }
        return;
      }

      if (msg.event === "infoDelivery" && msg.info && typeof msg.info === "object") {
        const info = msg.info as { currentTime?: number; duration?: number; playerState?: number };
        if (!lockedByUserToggle) {
          if (info.playerState === 1) {
            setConnectingBg(false);
            setBgActive(true);
          } else if (info.playerState === 2) {
            setBgActive(false);
          }
        }
        if (typeof info.currentTime === "number" && Number.isFinite(info.currentTime) && info.currentTime > 0) {
          liveSecRef.current = info.currentTime;
          const intSec = Math.floor(info.currentTime);
          if (intSec !== lastUiSecRef.current) {
            lastUiSecRef.current = intSec;
            const dur = (typeof info.duration === "number" && info.duration > 0 ? info.duration : item.durationSec) || 0;
            setMediaProgress(info.currentTime, dur);
            if (item.videoId && Math.abs(info.currentTime - lastSavedSecRef.current) >= 15) {
              lastSavedSecRef.current = info.currentTime;
              recordVideoWatchProgress(item.videoId, info.currentTime, dur);
            }
          }
        }
      }
    };

    window.addEventListener("message", onMsg);
    return () => {
      window.clearInterval(hsId);
      window.removeEventListener("message", onMsg);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useEmbedBg, item?.videoId]);

  // Sync play/pause & volume to Visible Mini-Embed Engine
  useEffect(() => {
    if (!useEmbedBg || !embedReady) return;
    sendBgYtCmd("setVolume", [Math.round((mpVolume || 0.85) * 100)]);
    sendBgYtCmd("setPlaybackRate", [Math.min(2, mpPlaybackRate || 1)]);
    if (mpPlaying) sendBgYtCmd("playVideo");
    else sendBgYtCmd("pauseVideo");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useEmbedBg, embedReady, mpPlaying, mpVolume, mpPlaybackRate]);

  // Engine 1B: Attach HLS audio via hls.js (or native Safari HLS)
  useEffect(() => {
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    const el = audioRef.current;
    if (!bgHlsUrl || !el) return;
    let cancelled = false;

    const bootHls = async () => {
      const { default: Hls } = await import("hls.js");
      if (cancelled) return;
      if (Hls.isSupported()) {
        const hls = new Hls({ enableWorker: false, lowLatencyMode: false, maxBufferLength: 24 });
        hlsRef.current = hls;
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (cancelled) return;
          if (liveSecRef.current > 1) {
            try { el.currentTime = liveSecRef.current; } catch {}
          }
          if (mpPlayingRef.current) {
            el.play()
              .then(() => {
                sendBgYtCmd("pauseVideo");
                setUseEmbedBg(false);
                setConnectingBg(false);
              })
              .catch(() => {});
          }
        });
        hls.on(Hls.Events.ERROR, (_e, data) => {
          if (data.fatal && !cancelled) {
            hls.destroy();
            hlsRef.current = null;
            setBgHlsUrl("");
          }
        });
        hls.loadSource(bgHlsUrl);
        hls.attachMedia(el);
      } else if (el.canPlayType("application/vnd.apple.mpegurl")) {
        el.src = bgHlsUrl;
        const onMeta = () => {
          if (liveSecRef.current > 1) {
            try { el.currentTime = liveSecRef.current; } catch {}
          }
          if (mpPlayingRef.current) {
            el.play()
              .then(() => {
                sendBgYtCmd("pauseVideo");
                setUseEmbedBg(false);
                setConnectingBg(false);
              })
              .catch(() => {});
          }
          el.removeEventListener("loadedmetadata", onMeta);
        };
        el.addEventListener("loadedmetadata", onMeta);
      }
    };
    bootHls().catch(() => {});

    return () => {
      cancelled = true;
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bgHlsUrl]);

  // Engine 1A: Sync play/pause, volume & seamless handoff on direct `<audio>`
  useEffect(() => {
    const el = audioRef.current;
    if (!el || (!bgSrc && !bgHlsUrl)) return;
    el.volume = mpVolume;
    el.playbackRate = mpPlaybackRate;
    if (bgSrc && liveSecRef.current > 1 && Math.abs(el.currentTime - liveSecRef.current) > 2) {
      try { el.currentTime = liveSecRef.current; } catch {}
    }
    if (mpPlaying) {
      el.play()
        .then(() => {
          if (useEmbedBg) {
            sendBgYtCmd("pauseVideo");
            setUseEmbedBg(false);
          }
          setConnectingBg(false);
        })
        .catch(() => {});
    } else {
      el.pause();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bgSrc, bgHlsUrl, mpPlaying, mpVolume, mpPlaybackRate]);

  // Native OS Lock-Screen & Media Key Controls (Media Session API)
  useEffect(() => {
    if (!item || typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    try {
      const ms = navigator.mediaSession;
      const thumb =
        item.thumbnail ||
        (item.videoId ? getFastThumbnailUrl(item.videoId, "direct", ytProxyUrl, true) : "");
      ms.metadata = new MediaMetadata({
        title: item.title || "پخش پس‌زمینه هَما",
        artist: item.channel || "هَما",
        album: "پخش پس‌زمینه هَما",
        artwork: thumb
          ? [
              { src: thumb, sizes: "320x180", type: "image/jpeg" },
              { src: thumb, sizes: "480x360", type: "image/jpeg" },
            ]
          : [],
      });
      ms.playbackState = mpPlaying && bgActive ? "playing" : "paused";
      ms.setActionHandler("play", () => {
        userToggleLockUntilRef.current = Date.now() + 1200;
        if (!bgSrc && !bgHlsUrl && !useEmbedBg) {
          startInstantBackground(true);
        } else if (useEmbedBg) {
          setBgActive(true);
          setMediaPlaying(true);
          sendBgYtCmd("playVideo");
        } else {
          setBgActive(true);
          setMediaPlaying(true);
          audioRef.current?.play().catch(() => {});
        }
      });
      ms.setActionHandler("pause", () => {
        userToggleLockUntilRef.current = Date.now() + 1200;
        setBgActive(false);
        setMediaPlaying(false);
        if (useEmbedBg) sendBgYtCmd("pauseVideo");
        else audioRef.current?.pause();
      });
      ms.setActionHandler("previoustrack", () => playPrevMedia());
      ms.setActionHandler("nexttrack", () => playNextMedia());
      ms.setActionHandler("seekbackward", (det) => {
        const offset = det?.seekOffset || 10;
        if (useEmbedBg) sendBgYtCmd("seekTo", [Math.max(0, liveSecRef.current - offset), true]);
        else if (audioRef.current) audioRef.current.currentTime = Math.max(0, audioRef.current.currentTime - offset);
      });
      ms.setActionHandler("seekforward", (det) => {
        const offset = det?.seekOffset || 10;
        if (useEmbedBg) sendBgYtCmd("seekTo", [liveSecRef.current + offset, true]);
        else if (audioRef.current) audioRef.current.currentTime = Math.min(audioRef.current.duration || 99999, audioRef.current.currentTime + offset);
      });
      ms.setActionHandler("seekto", (det) => {
        if (typeof det?.seekTime !== "number") return;
        if (useEmbedBg) sendBgYtCmd("seekTo", [Math.max(0, det.seekTime), true]);
        else if (audioRef.current) audioRef.current.currentTime = Math.max(0, det.seekTime);
      });
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id, item?.title, item?.channel, item?.thumbnail, mpPlaying, bgActive, bgSrc, bgHlsUrl, useEmbedBg]);

  if (!item) return null;

  const isNativeLockAudio = Boolean((bgSrc || bgHlsUrl) && !useEmbedBg);
  const hasEngineReady = Boolean(bgSrc || bgHlsUrl || useEmbedBg);
  const titleBidi = getBidiTextClasses(item.title || "");

  const handleToggleBackgroundPlay = () => {
    userToggleLockUntilRef.current = Date.now() + 1200;
    if (!hasEngineReady) {
      startInstantBackground(true);
      return;
    }
    if (useEmbedBg) {
      if (mpPlaying) {
        sendBgYtCmd("pauseVideo");
        setBgActive(false);
        setConnectingBg(false);
        setMediaPlaying(false);
      } else {
        setBgActive(true);
        setMediaPlaying(true);
        sendBgYtCmd("playVideo");
      }
      return;
    }
    const el = audioRef.current;
    if (mpPlaying && !el?.paused) {
      el?.pause();
      setBgActive(false);
      setMediaPlaying(false);
    } else {
      setMediaPlaying(true);
      setBgActive(true);
      el?.play().catch(() => {
        if (item.kind === "youtube") {
          embedStartSecRef.current = Math.max(0, Math.floor(liveSecRef.current || 0));
          setBgSrc("");
          setBgHlsUrl("");
          setUseEmbedBg(true);
          setEmbedMountEpoch((e) => e + 1);
        } else {
          setBgActive(false);
          setMediaPlaying(false);
        }
      });
    }
  };

  const handleOpenFullPlayer = () => {
    flushCurrentPosition();
    setRoute(item.kind === "youtube" ? "youtube" : "focus");
  };

  return (
    <div className="fixed bottom-20 lg:bottom-4 right-3 left-3 sm:right-4 sm:left-4 lg:left-auto lg:right-[276px] lg:w-[460px] z-40 rounded-2xl elevated-card px-3 py-2.5 flex items-center justify-between gap-2.5 animate-pop border border-line-strong/80 shadow-2xl">
      {/* Engine 1: Native <audio> for Local Files & Mobile Lock-Screen Playback */}
      <audio
        ref={audioRef}
        src={bgSrc || undefined}
        playsInline
        preload="auto"
        onPlaying={() => {
          setConnectingBg(false);
          setBgActive(true);
          setMediaPlaying(true);
          if (useEmbedBg) {
            sendBgYtCmd("pauseVideo");
            setUseEmbedBg(false);
          }
        }}
        onPause={() => {
          if (!useEmbedBg) setBgActive(false);
          const el = audioRef.current;
          if (item.videoId && el && el.currentTime > 1.5) {
            recordVideoWatchProgress(item.videoId, el.currentTime, el.duration || item.durationSec || 0);
          }
        }}
        onTimeUpdate={(e) => {
          const cur = e.currentTarget.currentTime;
          const dur = e.currentTarget.duration || item.durationSec || 0;
          liveSecRef.current = cur;
          const intSec = Math.floor(cur);
          if (intSec !== lastUiSecRef.current) {
            lastUiSecRef.current = intSec;
            setMediaProgress(cur, dur);
            try {
              if ("mediaSession" in navigator && typeof navigator.mediaSession.setPositionState === "function" && Number.isFinite(dur) && dur > 0) {
                navigator.mediaSession.setPositionState({
                  duration: dur,
                  playbackRate: e.currentTarget.playbackRate || 1,
                  position: Math.min(dur, Math.max(0, cur)),
                });
              }
            } catch {}
            if (item.videoId && cur > 2 && Math.abs(cur - lastSavedSecRef.current) >= 15) {
              lastSavedSecRef.current = cur;
              recordVideoWatchProgress(item.videoId, cur, dur);
            }
          }
        }}
        onEnded={() => {
          setBgActive(false);
          if (item.videoId) {
            const d = audioRef.current?.duration || item.durationSec || 60;
            recordVideoWatchProgress(item.videoId, d, d);
          }
          playNextMedia();
        }}
        onError={() => {
          if (bgSrc && item.kind === "youtube") {
            setBgSrc("");
            if (!useEmbedBg) {
              embedStartSecRef.current = Math.max(0, Math.floor(liveSecRef.current || 0));
              setUseEmbedBg(true);
              setEmbedMountEpoch((e) => e + 1);
            }
          }
        }}
      />

      <button
        type="button"
        onClick={handleOpenFullPlayer}
        className="flex items-center gap-2.5 min-w-0 flex-1 text-right"
      >
        {/* LIVE UNTHROTTLED 16:9 MINI-PREVIEW SLOT (opacity: 1, in-viewport 224x126 scaled -> ZERO Chrome throttling!) */}
        <div className="relative w-16 h-10 rounded-xl overflow-hidden border border-line bg-black shrink-0">
          {item.thumbnail ? (
            <img src={item.thumbnail} alt="" className="w-full h-full object-cover" />
          ) : (
            <div className="w-full h-full bg-accent-soft text-accent flex items-center justify-center">
              {item.kind === "youtube" ? <Youtube className="w-5 h-5" /> : <Headphones className="w-5 h-5" />}
            </div>
          )}

          {useEmbedBg && bgEmbedUrl && (
            <iframe
              ref={embedIframeRef}
              key={`bg-yt-live-${embedMountEpoch}`}
              src={bgEmbedUrl}
              title="پخش زنده پس‌زمینه"
              allow="autoplay; encrypted-media"
              referrerPolicy="strict-origin-when-cross-origin"
              onLoad={() => {
                const win = embedIframeRef.current?.contentWindow;
                if (!win) return;
                try {
                  win.postMessage(JSON.stringify({ event: "listening", id: widgetIdRef.current, channel: "widget" }), "*");
                  win.postMessage(JSON.stringify({ event: "command", func: "addEventListener", args: ["onStateChange"], id: widgetIdRef.current }), "*");
                } catch {}
              }}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "224px",
                height: "126px",
                transform: "scale(0.286)",
                transformOrigin: "top left",
                pointerEvents: "none",
                border: 0,
                opacity: 1,
              }}
            />
          )}

          {bgActive && (
            <span
              title={isNativeLockAudio ? "پخش پس‌زمینه و قفل صفحه فعال است" : "پخش زنده پس‌زمینه فعال است"}
              className="absolute bottom-0.5 left-0.5 w-4 h-4 rounded-full bg-ok text-white flex items-center justify-center shadow ring-1 ring-black/60 pointer-events-none"
            >
              <Headphones className="w-2.5 h-2.5" />
            </span>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div dir={titleBidi.dir} className={clsx(titleBidi.className, "text-xs font-bold text-ink-1 truncate")}>
            {item.title}
          </div>
          <div className="text-[11px] text-ink-3 truncate flex items-center gap-1">
            <span className="truncate">{item.channel || "پخش پس‌زمینه"}</span>
            <MiniBarTimeBadge />
            {bgActive && (
              <span className="text-[10px] font-bold text-ok shrink-0">
                {isNativeLockAudio ? "· قفل صفحه فعال" : "· در حال پخش"}
              </span>
            )}
          </div>
        </div>
      </button>

      <div className="flex items-center gap-1 shrink-0" dir="ltr">
        <button
          type="button"
          title="قبلی"
          aria-label="قبلی"
          onClick={playPrevMedia}
          className="w-8 h-8 rounded-lg hover:bg-surface-2 text-ink-2 hover:text-ink-1 inline-flex items-center justify-center active:scale-90 transition"
        >
          <SkipBack className="w-4 h-4" />
        </button>

        {/* INSTANT (<20ms) Background Play/Pause Button */}
        <button
          type="button"
          title={
            connectingBg && !bgActive
              ? "در حال شروع پخش پس‌زمینه..."
              : mpPlaying && bgActive
              ? "توقف پخش پس‌زمینه"
              : "پخش فوری در پس‌زمینه"
          }
          aria-label={mpPlaying && bgActive ? "توقف پخش پس‌زمینه" : "پخش در پس‌زمینه"}
          onClick={handleToggleBackgroundPlay}
          className="w-9 h-9 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg inline-flex items-center justify-center shadow-sm active:scale-90 transition"
        >
          {connectingBg && !bgActive ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : mpPlaying && bgActive ? (
            <Pause className="w-4 h-4" />
          ) : (
            <Play className="w-4 h-4 fill-current ml-0.5" />
          )}
        </button>

        <button
          type="button"
          title="بعدی"
          aria-label="بعدی"
          onClick={playNextMedia}
          className="w-8 h-8 rounded-lg hover:bg-surface-2 text-ink-2 hover:text-ink-1 inline-flex items-center justify-center active:scale-90 transition"
        >
          <SkipForward className="w-4 h-4" />
        </button>

        {/* Dedicated 1-Tap Lock-Screen Audio Upgrade Button for YouTube items */}
        {item.kind === "youtube" && !isNativeLockAudio && (
          <button
            type="button"
            disabled={switchingLockAudio}
            title="فعال‌سازی حالت صوتی قفل صفحه (ادامه پخش با صفحه خاموش)"
            aria-label="حالت صوتی قفل صفحه"
            onClick={activateLockScreenAudio}
            className="w-8 h-8 rounded-lg hover:bg-surface-2 text-ink-2 hover:text-ok inline-flex items-center justify-center active:scale-90 transition disabled:opacity-60"
          >
            {switchingLockAudio ? <Loader2 className="w-3.5 h-3.5 animate-spin text-ok" /> : <Lock className="w-3.5 h-3.5" />}
          </button>
        )}

        <button
          type="button"
          title="باز کردن پلیر کامل"
          aria-label="باز کردن پلیر کامل"
          onClick={handleOpenFullPlayer}
          className="w-8 h-8 rounded-lg hover:bg-surface-2 text-ink-2 hover:text-ink-1 inline-flex items-center justify-center active:scale-90 transition"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          title="بستن پلیر"
          aria-label="بستن پلیر"
          onClick={() => {
            flushCurrentPosition();
            audioRef.current?.pause();
            sendBgYtCmd("pauseVideo");
            stopMediaPlayer();
          }}
          className="w-8 h-8 rounded-lg hover:bg-danger-soft text-ink-3 hover:text-danger inline-flex items-center justify-center active:scale-90 transition"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};

export const GlobalMediaBar: React.FC = () => {
  const route = usePlannerStore((s) => s.route);
  const activeKind = usePlannerStore((s) => s.mediaPlayer.activeItem?.kind || "");
  // YouTube items stay alive seamlessly inside Keep-Alive SmartMediaPlayer (miniBarMode) with 0ms gap!
  if (!activeKind || activeKind === "youtube" || route === "youtube" || route === "focus") return null;
  return <GlobalMediaBarInner />;
};
