import React, { useEffect, useRef, useState } from "react";
import {
  ExternalLink,
  Headphones,
  Loader2,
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

interface Props {
  item: MediaItem;
  compact?: boolean;
  preResolvedStream?: ResolvedYouTubeStream | null;
  onResolvedStream?: (stream: ResolvedYouTubeStream) => void;
  onEndedOverride?: () => void;
  onCaptureTimestamp?: (sec: number) => void;
}

const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2];

export const SmartMediaPlayer: React.FC<Props> = ({
  item,
  compact = false,
  preResolvedStream,
  onResolvedStream,
  onEndedOverride,
  onCaptureTimestamp,
}) => {
  const settings = usePlannerStore((s) => s.data.settings);
  const updateSettings = usePlannerStore((s) => s.updateSettings);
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

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [localUrl, setLocalUrl] = useState<string | null>(null);
  const [ytStream, setYtStream] = useState<ResolvedYouTubeStream | null>(null);
  const [selectedQualityUrl, setSelectedQualityUrl] = useState<string>("");
  const [fallbackIdx, setFallbackIdx] = useState<number>(0);
  const [muted, setMuted] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  const ytMode: YouTubeEngineMode = settings.ytMode || "auto";
  const effectiveProxy = getEffectiveProxyUrl(settings.ytProxyUrl);
  const posterThumb =
    item.thumbnail || (item.videoId ? getThumbnailUrl(item.videoId, settings.ytProxyUrl, true) : "");

  useEffect(() => {
    let cancelled = false;
    setErrorMsg("");
    setSelectedQualityUrl("");
    setFallbackIdx(0);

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
      if (preResolvedStream && preResolvedStream.videoId === item.videoId && reloadTick === 0) {
        setYtStream(preResolvedStream);
        if (preResolvedStream.videoUrl) setSelectedQualityUrl(preResolvedStream.videoUrl);
        setLoading(false);
        return;
      }
      setLoading(true);
      resolveYouTubePlayable(item.videoId, item.playlistId, ytMode, settings.ytProxyUrl, reloadTick > 0)
        .then((resolved) => {
          if (cancelled) return;
          setYtStream(resolved);
          if (resolved.videoUrl) setSelectedQualityUrl(resolved.videoUrl);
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

  const activeMediaEl = (): HTMLMediaElement | null => videoRef.current || audioRef.current;

  useEffect(() => {
    const el = activeMediaEl();
    if (!el) return;
    el.volume = muted ? 0 : mp.volume;
    el.playbackRate = mp.playbackRate;
  }, [mp.volume, mp.playbackRate, muted, localUrl, ytStream, mp.audioOnly, selectedQualityUrl]);

  const toggleNativePlay = () => {
    const el = activeMediaEl();
    if (!el) return;
    if (el.paused) {
      el.play().catch(() => {});
      setMediaPlaying(true);
    } else {
      el.pause();
      setMediaPlaying(false);
    }
  };

  const handleSeek = (sec: number) => {
    const el = activeMediaEl();
    if (!el) return;
    el.currentTime = sec;
    setMediaProgress(sec, el.duration || mp.duration);
  };

  const handlePiP = async () => {
    if (!videoRef.current) return;
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else if (document.pictureInPictureEnabled) await videoRef.current.requestPictureInPicture();
    } catch {}
  };

  const isLocalOrDirectAudio = item.kind === "local-audio" || item.kind === "audio-url";
  const isLocalOrDirectVideo = item.kind === "local-video" || item.kind === "video-url";
  const isYouTube = item.kind === "youtube";

  const ytHasNativeVideo = Boolean(isYouTube && ytStream && (selectedQualityUrl || ytStream.videoUrl));
  const ytHasNativeAudio = Boolean(isYouTube && ytStream && (ytStream.audioUrl || ytStream.videoUrl));
  const useNativeYtAudio = isYouTube && mp.audioOnly && ytHasNativeAudio;
  const useNativeYtVideo = isYouTube && !mp.audioOnly && ytHasNativeVideo;
  const useYtIframe = isYouTube && !loading && !useNativeYtAudio && !useNativeYtVideo && Boolean(ytStream?.embedUrl) && (ytMode === "direct" || !effectiveProxy);
  const showRelayUnavailable = isYouTube && !loading && !useNativeYtAudio && !useNativeYtVideo && !useYtIframe && !errorMsg;

  const isNativeElement = isLocalOrDirectAudio || isLocalOrDirectVideo || useNativeYtAudio || useNativeYtVideo;
  const nativeSrc = isLocalOrDirectAudio || isLocalOrDirectVideo
    ? localUrl || ""
    : useNativeYtAudio
    ? ytStream?.audioUrl || ytStream?.videoUrl || ""
    : selectedQualityUrl || ytStream?.videoUrl || "";

  const isRelayStream = Boolean(isYouTube && ytStream && ytStream.source !== "direct-embed");

  return (
    <div className="rounded-2xl overflow-hidden border border-line bg-surface shadow-lg flex flex-col">
      {/* Cinema Stage — NEVER a blank black void: shows crisp blurred poster immediately while loading */}
      <div className={clsx("relative bg-[#0a0b0e] flex items-center justify-center overflow-hidden", compact ? "min-h-[156px]" : "aspect-video")}>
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
              <span>در حال اتصال سریع به جریان پخش...</span>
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
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setReloadTick((t) => t + 1)}
                className="h-8 px-3.5 rounded-xl bg-accent text-accent-fg font-bold inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>تلاش مجدد</span>
              </button>
              {isYouTube && ytMode !== "direct" && (
                <button
                  type="button"
                  onClick={() => updateSettings({ ytMode: "direct" })}
                  className="h-8 px-3.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold"
                >
                  پخش مستقیم
                </button>
              )}
            </div>
          </div>
        ) : useNativeYtVideo || (isLocalOrDirectVideo && !mp.audioOnly) ? (
          <video
            ref={videoRef}
            key={nativeSrc}
            src={nativeSrc}
            poster={posterThumb}
            autoPlay={mp.playing}
            playsInline
            controls={!compact}
            onPlay={() => setMediaPlaying(true)}
            onPause={() => setMediaPlaying(false)}
            onTimeUpdate={(e) => {
              const el = e.currentTarget;
              setMediaProgress(el.currentTime, el.duration || item.durationSec || 0);
            }}
            onEnded={() => (onEndedOverride ? onEndedOverride() : playNextMedia())}
            onError={() => {
              const fbList = ytStream?.fallbackVideoUrls || [];
              if (isYouTube && fallbackIdx < fbList.length) {
                const nextUrl = fbList[fallbackIdx];
                setFallbackIdx((i) => i + 1);
                setSelectedQualityUrl(nextUrl);
                return;
              }
              if (isYouTube && ytStream?.audioUrl && !mp.audioOnly) {
                setMediaAudioOnly(true);
              } else {
                setErrorMsg("دریافت استریم این ویدیو از سرور ریلی با خطا مواجه شد. روی «تلاش مجدد» بزنید یا حالت «پخش مستقیم» را امتحان کنید.");
              }
            }}
            className={clsx("w-full h-full object-contain bg-black", compact && "max-h-[210px]")}
          />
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
              onTimeUpdate={(e) => {
                const el = e.currentTarget;
                setMediaProgress(el.currentTime, el.duration || item.durationSec || 0);
              }}
              onEnded={() => (onEndedOverride ? onEndedOverride() : playNextMedia())}
              onError={() => setErrorMsg("فایل صوتی قابل پخش نیست.")}
            />
          </div>
        ) : useYtIframe ? (
          <div className="relative w-full h-full">
            <iframe
              key={`${ytStream!.embedUrl}-${reloadTick}`}
              src={ytStream!.embedUrl}
              title={item.title}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
              className={clsx("w-full h-full border-0", compact ? "min-h-[190px]" : "aspect-video")}
            />
            {effectiveProxy && ytMode !== "direct" && (
              <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-black/75 backdrop-blur-md border border-white/10 text-[11px] text-white/85">
                <span className="truncate">
                  استریم ریلی دریافت نشد (حالت Embed مستقیم) — اگر بدون VPN تصویر سیاه است، کد Worker نسخه ۳ را دیپلوی کنید.
                </span>
                <button
                  type="button"
                  onClick={() => setReloadTick((t) => t + 1)}
                  className="px-2.5 py-1 rounded-lg bg-accent text-accent-fg font-bold shrink-0 inline-flex items-center gap-1"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>تلاش مجدد</span>
                </button>
              </div>
            )}
          </div>
        ) : showRelayUnavailable ? (
          <div className="relative z-10 w-full h-full p-6 flex flex-col items-center justify-center text-center gap-3">
            {posterThumb && (
              <img src={posterThumb} alt="" className="absolute inset-0 w-full h-full object-cover opacity-25 blur-sm -z-10" />
            )}
            <WifiOff className="w-7 h-7 text-warn" />
            <div className="text-xs font-bold text-white max-w-md leading-6">
              جریان پخش مستقیم از ریلی برای این ویدیو هنوز آماده نشد.
            </div>
            <p className="text-[11px] text-white/70 max-w-md leading-5">
              اگر کد Worker نسخه 3.1 را روی کلودفلر دیپلوی کرده‌اید، روی «تلاش مجدد» بزنید؛ در صورت داشتن VPN می‌توانید روی «پخش مستقیم» کلیک کنید.
            </p>
            <div className="flex items-center justify-center flex-wrap gap-2 mt-1">
              <button
                type="button"
                onClick={() => setReloadTick((t) => t + 1)}
                className="h-9 px-4 rounded-full bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>تلاش مجدد ریلی</span>
              </button>
              <button
                type="button"
                onClick={() => updateSettings({ ytMode: "direct" })}
                className="h-9 px-4 rounded-full bg-white/15 hover:bg-white/25 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Play className="w-3.5 h-3.5" />
                <span>پخش مستقیم (با VPN)</span>
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {/* Sleek Minimal Control Bar */}
      <div className="px-3.5 py-2.5 bg-surface border-t border-line flex flex-col gap-2">
        {isNativeElement && (
          <div className="flex items-center gap-2.5" dir="ltr">
            <span className="text-[11px] font-tnum text-ink-3 w-10 text-right">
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
            <span className="text-[11px] font-tnum text-ink-3 w-10">
              {formatDuration(mp.duration || item.durationSec) || "--:--"}
            </span>
          </div>
        )}

        <div className="flex items-center justify-between flex-wrap gap-2">
          {/* Transport Buttons */}
          <div className="flex items-center gap-1.5">
            {isNativeElement && (
              <button
                type="button"
                title={mp.playing ? "توقف" : "پخش"}
                onClick={toggleNativePlay}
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

            {isNativeElement && (
              <div className="hidden sm:flex items-center gap-1.5 mr-1">
                <button
                  type="button"
                  title={muted ? "وصل صدا" : "بی‌صدا"}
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
                    className="sb-range w-16"
                  />
                )}
              </div>
            )}

            {onCaptureTimestamp && isNativeElement && (
              <button
                type="button"
                onClick={() => onCaptureTimestamp(mp.currentTime)}
                className="h-7 px-2.5 rounded-full bg-surface-2 hover:bg-elevated text-[11px] font-bold text-ink-1"
              >
                + زمان ({formatDuration(mp.currentTime) || "0:00"})
              </button>
            )}
          </div>

          {/* Right Clean Utility Controls */}
          <div className="flex items-center gap-1.5 flex-wrap">
            {isRelayStream && (
              <span className="h-7 px-2.5 rounded-full bg-ok-soft text-ok text-[11px] font-bold inline-flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>ریلی سریع</span>
              </span>
            )}

            {(isYouTube || isLocalOrDirectVideo) && (
              <button
                type="button"
                onClick={() => setMediaAudioOnly(!mp.audioOnly)}
                className={clsx(
                  "h-7 px-2.5 rounded-full text-[11px] font-bold inline-flex items-center gap-1 transition",
                  mp.audioOnly
                    ? "bg-accent text-accent-fg"
                    : "bg-surface-2 text-ink-2 hover:text-ink-1"
                )}
              >
                {mp.audioOnly ? <Video className="w-3.5 h-3.5" /> : <Headphones className="w-3.5 h-3.5" />}
                <span>{mp.audioOnly ? "ویدیو" : "فقط صدا"}</span>
              </button>
            )}

            {isNativeElement && (
              <select
                aria-label="سرعت پخش"
                value={mp.playbackRate}
                onChange={(e) => setMediaPlaybackRate(Number(e.target.value))}
                className="h-7 rounded-full bg-surface-2 border border-line pr-3 pl-8 text-[11px] font-tnum text-ink-1"
              >
                {SPEEDS.map((sp) => (
                  <option key={sp} value={sp}>{sp}x</option>
                ))}
              </select>
            )}

            {useNativeYtVideo && ytStream && ytStream.qualities.length > 1 && (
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
                title="تغییر سریع بین ریلی و مستقیم"
                onClick={() => updateSettings({ ytMode: ytMode === "direct" ? "auto" : "direct" })}
                className="h-7 px-2.5 rounded-full bg-surface-2 hover:bg-elevated text-[11px] text-ink-2 hover:text-ink-1 transition"
              >
                {ytMode === "direct" ? "مستقیم" : "ریلی"}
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
