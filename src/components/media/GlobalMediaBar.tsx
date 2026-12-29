import React, { useEffect, useRef, useState } from "react";
import type HlsType from "hls.js";
import { Headphones, Loader2, Maximize2, Pause, Play, SkipBack, SkipForward, X, Youtube } from "lucide-react";
import clsx from "clsx";
import { getLocalMediaUrl } from "../../lib/mediaVault";
import { formatDuration, getFastThumbnailUrl, resolveYouTubePlayable } from "../../lib/youtube";
import { getBidiTextClasses } from "../../lib/textDir";
import { usePlannerStore } from "../../store/usePlannerStore";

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
  const addToast = usePlannerStore((s) => s.addToast);

  const audioRef = useRef<HTMLAudioElement>(null);
  const hlsRef = useRef<HlsType | null>(null);
  const lastSavedSecRef = useRef<number>(0);
  const [bgSrc, setBgSrc] = useState<string>("");
  const [bgHlsUrl, setBgHlsUrl] = useState<string>("");
  const [resolvingAudio, setResolvingAudio] = useState<boolean>(false);
  const [bgActive, setBgActive] = useState<boolean>(false);
  const [audioFailed, setAudioFailed] = useState<boolean>(false);
  const item = mp.activeItem;

  // Resolve background/lock-screen audio stream (supports Local, Direct URL, and YouTube Worker Audio/HLS!)
  const resolveStreamForItem = async (autoPlay: boolean) => {
    if (!item) return;
    if (item.kind === "local-audio" || item.kind === "local-video") {
      const u = await getLocalMediaUrl(item.localBlobKey || "");
      if (u) {
        setBgHlsUrl("");
        setBgSrc(u);
        setAudioFailed(false);
        if (autoPlay) setMediaPlaying(true);
      }
      return;
    }
    if (item.kind === "audio-url" || item.kind === "video-url") {
      setBgHlsUrl("");
      setBgSrc(item.url || "");
      setAudioFailed(false);
      if (autoPlay) setMediaPlaying(true);
      return;
    }
    if (item.kind === "youtube" && item.videoId) {
      setResolvingAudio(true);
      setAudioFailed(false);
      try {
        const res = await resolveYouTubePlayable(
          item.videoId,
          item.playlistId,
          "proxy",
          settings.ytProxyUrl,
          false,
          true
        );
        if (res.audioUrl || res.videoUrl) {
          setBgHlsUrl("");
          setBgSrc(res.audioUrl || res.videoUrl || "");
          if (autoPlay) setMediaPlaying(true);
        } else if (res.hlsUrl) {
          setBgSrc("");
          setBgHlsUrl(res.hlsUrl);
          if (autoPlay) setMediaPlaying(true);
        } else {
          setAudioFailed(true);
          setMediaPlaying(false);
          addToast("استریم صوتی پس‌زمینه برای این ویدیو در دسترس نیست؛ برای تماشا روی کارت بزنید.", { type: "warn" });
        }
      } catch {
        setAudioFailed(true);
        setMediaPlaying(false);
        addToast("اتصال به صوت پس‌زمینه ممکن نشد؛ دوباره تلاش کنید.", { type: "warn" });
      } finally {
        setResolvingAudio(false);
      }
    }
  };

  // Reset & auto-resolve when active item changes (if playing or local/url)
  useEffect(() => {
    setBgSrc("");
    setBgHlsUrl("");
    setBgActive(false);
    setAudioFailed(false);
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    if (!item) return;
    let cancelled = false;

    if (item.kind === "local-audio" || item.kind === "local-video") {
      getLocalMediaUrl(item.localBlobKey || "").then((u) => {
        if (!cancelled && u) setBgSrc(u);
      });
    } else if (item.kind === "audio-url" || item.kind === "video-url") {
      setBgSrc(item.url || "");
    } else if (item.kind === "youtube" && item.videoId && mp.playing) {
      // User left YouTube tab while video was playing -> seamlessly continue in background / lock-screen audio!
      setResolvingAudio(true);
      resolveYouTubePlayable(item.videoId, item.playlistId, "proxy", settings.ytProxyUrl, false, true)
        .then((res) => {
          if (cancelled) return;
          if (res.audioUrl || res.videoUrl) {
            setBgSrc(res.audioUrl || res.videoUrl || "");
          } else if (res.hlsUrl) {
            setBgHlsUrl(res.hlsUrl);
          } else {
            setAudioFailed(true);
            setMediaPlaying(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setAudioFailed(true);
            setMediaPlaying(false);
          }
        })
        .finally(() => {
          if (!cancelled) setResolvingAudio(false);
        });
    }

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id, item?.videoId, settings.ytProxyUrl]);

  // Attach HLS audio via hls.js (or native Safari HLS) when Worker returns an HLS manifest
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
          if (mp.currentTime > 1) {
            try { el.currentTime = mp.currentTime; } catch {}
          }
          if (mp.playing) el.play().catch(() => setMediaPlaying(false));
        });
        hls.on(Hls.Events.ERROR, (_e, data) => {
          if (data.fatal && !cancelled) {
            hls.destroy();
            hlsRef.current = null;
            setAudioFailed(true);
            setMediaPlaying(false);
          }
        });
        hls.loadSource(bgHlsUrl);
        hls.attachMedia(el);
      } else if (el.canPlayType("application/vnd.apple.mpegurl")) {
        el.src = bgHlsUrl;
        if (mp.currentTime > 1) {
          const onMeta = () => {
            try { el.currentTime = mp.currentTime; } catch {}
            el.removeEventListener("loadedmetadata", onMeta);
          };
          el.addEventListener("loadedmetadata", onMeta);
        }
        if (mp.playing) el.play().catch(() => setMediaPlaying(false));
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

  // Sync play/pause, volume, playbackRate & resume position on direct audio element
  useEffect(() => {
    const el = audioRef.current;
    if (!el || (!bgSrc && !bgHlsUrl)) return;
    el.volume = mp.volume;
    el.playbackRate = mp.playbackRate;
    if (bgSrc && mp.currentTime > 1 && Math.abs(el.currentTime - mp.currentTime) > 2.5) {
      try { el.currentTime = mp.currentTime; } catch {}
    }
    if (mp.playing) {
      el.play().catch(() => setMediaPlaying(false));
    } else {
      el.pause();
    }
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
        if (!bgSrc && !bgHlsUrl) {
          resolveStreamForItem(true);
        } else {
          setMediaPlaying(true);
          audioRef.current?.play().catch(() => {});
        }
      });
      ms.setActionHandler("pause", () => {
        setMediaPlaying(false);
        audioRef.current?.pause();
      });
      ms.setActionHandler("previoustrack", () => playPrevMedia());
      ms.setActionHandler("nexttrack", () => playNextMedia());
      ms.setActionHandler("seekbackward", (det) => {
        const el = audioRef.current;
        if (el) el.currentTime = Math.max(0, el.currentTime - (det?.seekOffset || 10));
      });
      ms.setActionHandler("seekforward", (det) => {
        const el = audioRef.current;
        if (el) el.currentTime = Math.min(el.duration || 99999, el.currentTime + (det?.seekOffset || 10));
      });
      ms.setActionHandler("seekto", (det) => {
        const el = audioRef.current;
        if (el && typeof det?.seekTime === "number") el.currentTime = Math.max(0, det.seekTime);
      });
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id, item?.title, item?.channel, item?.thumbnail, mp.playing, bgActive, bgSrc, bgHlsUrl]);

  if (!item) return null;

  const hasAudioReady = Boolean(bgSrc || bgHlsUrl);
  const titleBidi = getBidiTextClasses(item.title || "");

  const handleToggleBackgroundPlay = () => {
    if (resolvingAudio) return;
    if (!hasAudioReady) {
      resolveStreamForItem(true);
      return;
    }
    const el = audioRef.current;
    if (mp.playing && !el?.paused) {
      el?.pause();
      setMediaPlaying(false);
    } else {
      setMediaPlaying(true);
      el?.play().catch(() => setMediaPlaying(false));
    }
  };

  return (
    <div className="fixed bottom-20 lg:bottom-4 right-3 left-3 sm:right-4 sm:left-4 lg:left-auto lg:right-[276px] lg:w-[430px] z-40 rounded-2xl elevated-card px-3 py-2.5 flex items-center justify-between gap-2.5 animate-pop border border-line-strong/80 shadow-2xl">
      <audio
        ref={audioRef}
        src={bgSrc || undefined}
        playsInline
        preload="auto"
        onPlaying={() => {
          setBgActive(true);
          setAudioFailed(false);
          setMediaPlaying(true);
        }}
        onPause={() => {
          setBgActive(false);
          const el = audioRef.current;
          if (item.videoId && el && el.currentTime > 1.5) {
            recordVideoWatchProgress(item.videoId, el.currentTime, el.duration || item.durationSec || 0);
          }
        }}
        onTimeUpdate={(e) => {
          const cur = e.currentTarget.currentTime;
          const dur = e.currentTarget.duration || item.durationSec || 0;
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
          if (bgSrc) {
            setBgActive(false);
            setAudioFailed(true);
            setMediaPlaying(false);
          }
        }}
      />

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
              title="پخش پس‌زمینه و قفل صفحه فعال است"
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
              <span className="text-[10px] font-bold text-ok shrink-0">· قفل صفحه فعال</span>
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

        {/* ALWAYS-VISIBLE Background & Lock-Screen Play/Pause Button */}
        <button
          type="button"
          title={
            resolvingAudio
              ? "در حال اتصال صوت پس‌زمینه..."
              : bgActive && mp.playing
              ? "توقف پخش پس‌زمینه"
              : "پخش در پس‌زمینه (قابل پخش با صفحه قفل)"
          }
          aria-label={bgActive && mp.playing ? "توقف پخش پس‌زمینه" : "پخش در پس‌زمینه"}
          onClick={handleToggleBackgroundPlay}
          className={clsx(
            "w-9 h-9 rounded-xl inline-flex items-center justify-center shadow-sm transition active:scale-95",
            audioFailed
              ? "bg-warn/20 text-warn border border-warn/40 hover:bg-warn/30"
              : "bg-accent hover:bg-accent-hover text-accent-fg"
          )}
        >
          {resolvingAudio ? (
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
