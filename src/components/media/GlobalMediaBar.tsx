import React, { useEffect, useMemo, useRef, useState } from "react";
import type HlsType from "hls.js";
import { Headphones, Loader2, Maximize2, Pause, Play, SkipBack, SkipForward, X, Youtube } from "lucide-react";
import clsx from "clsx";
import { getLocalMediaUrl } from "../../lib/mediaVault";
import {
  buildDirectEmbedUrl,
  formatDuration,
  getCachedYouTubeAudioStream,
  getFastThumbnailUrl,
  resolveYouTubePlayable,
} from "../../lib/youtube";
import { getBidiTextClasses } from "../../lib/textDir";
import { usePlannerStore } from "../../store/usePlannerStore";

let _bgEmbedWidgetId = 900;

const GlobalMediaBarInner: React.FC = () => {
  const settings = usePlannerStore((s) => s.data.settings);
  const mp = usePlannerStore((s) => s.mediaPlayer);
  const setRoute = usePlannerStore((s) => s.setRoute);
  const playNextMedia = usePlannerStore((s) => s.playNextMedia);
  const playPrevMedia = usePlannerStore((s) => s.playPrevMedia);
  const setMediaPlaying = usePlannerStore((s) => s.setMediaPlaying);
  const setMediaProgress = usePlannerStore((s) => s.setMediaProgress);
  const recordVideoWatchProgress = usePlannerStore((s) => s.recordVideoWatchProgress);
  const stopMediaPlayer = usePlannerStore((s) => s.stopMediaPlayer);

  const audioRef = useRef<HTMLAudioElement>(null);
  const embedIframeRef = useRef<HTMLIFrameElement>(null);
  const hlsRef = useRef<HlsType | null>(null);
  const widgetIdRef = useRef<number>(_bgEmbedWidgetId++);
  const lastSavedSecRef = useRef<number>(0);
  const liveSecRef = useRef<number>(mp.currentTime || 0);
  const embedStartSecRef = useRef<number>(0);
  const mpPlayingRef = useRef<boolean>(mp.playing);
  mpPlayingRef.current = mp.playing;

  const [bgSrc, setBgSrc] = useState<string>("");
  const [bgHlsUrl, setBgHlsUrl] = useState<string>("");
  const [useEmbedBg, setUseEmbedBg] = useState<boolean>(false);
  const [embedReady, setEmbedReady] = useState<boolean>(false);
  const [connectingBg, setConnectingBg] = useState<boolean>(false);
  const [bgActive, setBgActive] = useState<boolean>(false);
  const item = mp.activeItem;

  const sendBgYtCmd = (func: string, args: unknown[] = []) => {
    const win = embedIframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(JSON.stringify({ event: "command", func, args, id: widgetIdRef.current }), "*");
    } catch {}
  };

  // Start INSTANT background playback (< 0.5s):
  // 1) If Lock-Screen native audio stream is already warm-cached -> use native <audio> immediately (0ms!)
  // 2) Otherwise -> start Hidden Embed IMMEDIATELY (zero 6s spinner!) AND silently upgrade to native <audio> in parallel!
  const startInstantBackground = (autoPlay: boolean) => {
    if (!item) return;
    liveSecRef.current = mp.currentTime || liveSecRef.current || 0;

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
      const cached = getCachedYouTubeAudioStream(vid, settings.ytProxyUrl);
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

      // INSTANT START via Hidden Embed (0ms wait — user hears audio right away!)
      embedStartSecRef.current = Math.max(0, Math.floor(liveSecRef.current || 0));
      setBgSrc("");
      setBgHlsUrl("");
      setEmbedReady(false);
      setConnectingBg(true);
      setUseEmbedBg(true);
      if (autoPlay) setMediaPlaying(true);

      // Silent parallel background upgrade to native Lock-Screen <audio> (completely non-blocking!)
      resolveYouTubePlayable(vid, item.playlistId, "proxy", settings.ytProxyUrl, false, true)
        .then((res) => {
          if (usePlannerStore.getState().mediaPlayer.activeItem?.videoId !== vid) return;
          if (res.audioUrl || res.videoUrl) {
            setBgHlsUrl("");
            setBgSrc(res.audioUrl || res.videoUrl || "");
          } else if (res.hlsUrl) {
            setBgSrc("");
            setBgHlsUrl(res.hlsUrl);
          }
        })
        .catch(() => {});
    }
  };

  // Seamless auto-start when user leaves YouTube tab while video was playing
  useEffect(() => {
    setBgSrc("");
    setBgHlsUrl("");
    setUseEmbedBg(false);
    setEmbedReady(false);
    setBgActive(false);
    setConnectingBg(false);
    liveSecRef.current = mp.currentTime || 0;
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    if (!item) return;

    if (item.kind === "local-audio" || item.kind === "local-video") {
      getLocalMediaUrl(item.localBlobKey || "").then((u) => {
        if (u) setBgSrc(u);
      });
    } else if (item.kind === "audio-url" || item.kind === "video-url") {
      setBgSrc(item.url || "");
    } else if (item.kind === "youtube" && item.videoId && mp.playing) {
      startInstantBackground(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id, item?.videoId, settings.ytProxyUrl]);

  // Engine 2: Hidden YouTube Embed URL & Two-Way postMessage Bridge
  const bgEmbedUrl = useMemo(() => {
    if (!useEmbedBg || !item?.videoId) return "";
    const base = buildDirectEmbedUrl(item.videoId, item.playlistId, true, embedStartSecRef.current, undefined, false);
    return `${base}&widgetid=${widgetIdRef.current}`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useEmbedBg, item?.videoId]);

  useEffect(() => {
    if (!useEmbedBg || !item?.videoId) return;
    let gotMsg = false;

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
    }, 200);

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
        sendBgYtCmd("setVolume", [Math.round((mp.volume || 0.85) * 100)]);
        sendBgYtCmd("setPlaybackRate", [Math.min(2, mp.playbackRate || 1)]);
        if (mpPlayingRef.current) sendBgYtCmd("playVideo");
        return;
      }

      if (msg.event === "onStateChange" && typeof msg.info === "number") {
        if (msg.info === 1) {
          setConnectingBg(false);
          setBgActive(true);
          setMediaPlaying(true);
        } else if (msg.info === 2) {
          setBgActive(false);
        } else if (msg.info === 0) {
          setBgActive(false);
          playNextMedia();
        }
        return;
      }

      if (msg.event === "infoDelivery" && msg.info && typeof msg.info === "object") {
        const info = msg.info as { currentTime?: number; duration?: number; playerState?: number };
        if (info.playerState === 1) {
          setConnectingBg(false);
          setBgActive(true);
        } else if (info.playerState === 2) {
          setBgActive(false);
        }
        if (typeof info.currentTime === "number" && Number.isFinite(info.currentTime) && info.currentTime > 0) {
          liveSecRef.current = info.currentTime;
          const dur = (typeof info.duration === "number" && info.duration > 0 ? info.duration : item.durationSec) || 0;
          setMediaProgress(info.currentTime, dur);
          if (item.videoId && Math.abs(info.currentTime - lastSavedSecRef.current) >= 10) {
            lastSavedSecRef.current = info.currentTime;
            recordVideoWatchProgress(item.videoId, info.currentTime, dur);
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

  // Sync play/pause & volume to Hidden Embed Engine
  useEffect(() => {
    if (!useEmbedBg || !embedReady) return;
    sendBgYtCmd("setVolume", [Math.round((mp.volume || 0.85) * 100)]);
    sendBgYtCmd("setPlaybackRate", [Math.min(2, mp.playbackRate || 1)]);
    if (mp.playing) sendBgYtCmd("playVideo");
    else sendBgYtCmd("pauseVideo");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useEmbedBg, embedReady, mp.playing, mp.volume, mp.playbackRate]);

  // Engine 1B: Attach HLS audio via hls.js (or native Safari HLS) — seamlessly takes over from Hidden Embed on ready!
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
    el.volume = mp.volume;
    el.playbackRate = mp.playbackRate;
    if (bgSrc && liveSecRef.current > 1 && Math.abs(el.currentTime - liveSecRef.current) > 2) {
      try { el.currentTime = liveSecRef.current; } catch {}
    }
    if (mp.playing) {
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
  }, [bgSrc, bgHlsUrl, mp.playing, mp.volume, mp.playbackRate]);

  // Native OS Lock-Screen & Background Notification Controls (Media Session API)
  useEffect(() => {
    if (!item || typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    try {
      const ms = navigator.mediaSession;
      const thumb =
        item.thumbnail ||
        (item.videoId ? getFastThumbnailUrl(item.videoId, "direct", settings.ytProxyUrl, true) : "");
      ms.metadata = new MediaMetadata({
        title: item.title || "پخش پس‌زمینه مدار",
        artist: item.channel || "مدار",
        album: "پخش پس‌زمینه مدار",
        artwork: thumb
          ? [
              { src: thumb, sizes: "320x180", type: "image/jpeg" },
              { src: thumb, sizes: "480x360", type: "image/jpeg" },
            ]
          : [],
      });
      ms.playbackState = mp.playing && bgActive ? "playing" : "paused";
      ms.setActionHandler("play", () => {
        if (!bgSrc && !bgHlsUrl && !useEmbedBg) {
          startInstantBackground(true);
        } else if (useEmbedBg) {
          setMediaPlaying(true);
          sendBgYtCmd("playVideo");
        } else {
          setMediaPlaying(true);
          audioRef.current?.play().catch(() => {});
        }
      });
      ms.setActionHandler("pause", () => {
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
  }, [item?.id, item?.title, item?.channel, item?.thumbnail, mp.playing, bgActive, bgSrc, bgHlsUrl, useEmbedBg]);

  if (!item) return null;

  const isNativeLockAudio = Boolean((bgSrc || bgHlsUrl) && !useEmbedBg);
  const hasEngineReady = Boolean(bgSrc || bgHlsUrl || useEmbedBg);
  const titleBidi = getBidiTextClasses(item.title || "");

  const handleToggleBackgroundPlay = () => {
    if (!hasEngineReady) {
      startInstantBackground(true);
      return;
    }
    if (useEmbedBg) {
      if (mp.playing && bgActive) {
        sendBgYtCmd("pauseVideo");
        setBgActive(false);
        setMediaPlaying(false);
      } else {
        setMediaPlaying(true);
        sendBgYtCmd("playVideo");
      }
      return;
    }
    const el = audioRef.current;
    if (mp.playing && !el?.paused) {
      el?.pause();
      setMediaPlaying(false);
    } else {
      setMediaPlaying(true);
      el?.play().catch(() => {
        if (item.kind === "youtube") {
          embedStartSecRef.current = Math.max(0, Math.floor(liveSecRef.current || 0));
          setBgSrc("");
          setBgHlsUrl("");
          setUseEmbedBg(true);
        } else {
          setMediaPlaying(false);
        }
      });
    }
  };

  return (
    <div className="fixed bottom-20 lg:bottom-4 right-3 left-3 sm:right-4 sm:left-4 lg:left-auto lg:right-[276px] lg:w-[430px] z-40 rounded-2xl elevated-card px-3 py-2.5 flex items-center justify-between gap-2.5 animate-pop border border-line-strong/80 shadow-2xl">
      {/* Engine 1: Native <audio> for True Lock-Screen & Background Playback */}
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
          if (item.videoId && cur > 2 && Math.abs(cur - lastSavedSecRef.current) >= 10) {
            lastSavedSecRef.current = cur;
            recordVideoWatchProgress(item.videoId, cur, dur);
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
            }
          }
        }}
      />

      {/* Engine 2: Instant Zero-Wait Hidden YouTube Embed Background Audio */}
      {useEmbedBg && bgEmbedUrl && (
        <iframe
          ref={embedIframeRef}
          key={`bg-yt-${item.videoId}`}
          src={bgEmbedUrl}
          title="پخش پس‌زمینه"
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
            position: "fixed",
            width: "2px",
            height: "2px",
            bottom: 0,
            right: 0,
            opacity: 0.001,
            pointerEvents: "none",
            border: 0,
          }}
        />
      )}

      <button
        type="button"
        onClick={() => setRoute(item.kind === "youtube" ? "youtube" : "focus")}
        className="flex items-center gap-2.5 min-w-0 flex-1 text-right"
      >
        <div className="relative shrink-0">
          {item.thumbnail ? (
            <img src={item.thumbnail} alt="" className="w-10 h-10 rounded-xl object-cover border border-line" />
          ) : (
            <div className="w-10 h-10 rounded-xl bg-accent-soft text-accent flex items-center justify-center">
              {item.kind === "youtube" ? <Youtube className="w-5 h-5" /> : <Headphones className="w-5 h-5" />}
            </div>
          )}
          {bgActive && (
            <span
              title={isNativeLockAudio ? "پخش پس‌زمینه و قفل صفحه فعال است" : "پخش پس‌زمینه فعال است"}
              className="absolute -bottom-1 -left-1 w-4 h-4 rounded-full bg-ok text-white flex items-center justify-center shadow ring-2 ring-surface"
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
            {mp.currentTime > 0 && (
              <span dir="ltr" className="font-en tabular-nums shrink-0">
                · {formatDuration(mp.currentTime)}
              </span>
            )}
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
          className="w-8 h-8 rounded-lg hover:bg-surface-2 text-ink-2 hover:text-ink-1 inline-flex items-center justify-center transition"
        >
          <SkipBack className="w-4 h-4" />
        </button>

        {/* INSTANT Background & Lock-Screen Play/Pause Button */}
        <button
          type="button"
          title={
            connectingBg && !bgActive
              ? "در حال شروع پخش پس‌زمینه..."
              : bgActive && mp.playing
              ? "توقف پخش پس‌زمینه"
              : "پخش فوری در پس‌زمینه"
          }
          aria-label={bgActive && mp.playing ? "توقف پخش پس‌زمینه" : "پخش در پس‌زمینه"}
          onClick={handleToggleBackgroundPlay}
          className="w-9 h-9 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg inline-flex items-center justify-center shadow-sm transition active:scale-95"
        >
          {connectingBg && !bgActive ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : bgActive && mp.playing ? (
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
          className="w-8 h-8 rounded-lg hover:bg-surface-2 text-ink-2 hover:text-ink-1 inline-flex items-center justify-center transition"
        >
          <SkipForward className="w-4 h-4" />
        </button>

        <button
          type="button"
          title="باز کردن پلیر کامل"
          aria-label="باز کردن پلیر کامل"
          onClick={() => setRoute(item.kind === "youtube" ? "youtube" : "focus")}
          className="w-8 h-8 rounded-lg hover:bg-surface-2 text-ink-2 hover:text-ink-1 inline-flex items-center justify-center transition"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          title="بستن پلیر"
          aria-label="بستن پلیر"
          onClick={() => {
            audioRef.current?.pause();
            sendBgYtCmd("pauseVideo");
            stopMediaPlayer();
          }}
          className="w-8 h-8 rounded-lg hover:bg-danger-soft text-ink-3 hover:text-danger inline-flex items-center justify-center transition"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};

export const GlobalMediaBar: React.FC = () => {
  const route = usePlannerStore((s) => s.route);
  const hasActive = usePlannerStore((s) => Boolean(s.mediaPlayer.activeItem));
  if (!hasActive || route === "youtube" || route === "focus") return null;
  return <GlobalMediaBarInner />;
};
