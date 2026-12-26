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
  Shield,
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

export const SmartMediaPlayer: React.FC<Props> = ({ item, compact = false, preResolvedStream, onResolvedStream, onEndedOverride, onCaptureTimestamp }) => {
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
  const [muted, setMuted] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  const ytMode: YouTubeEngineMode = settings.ytMode || "auto";
  const effectiveProxy = getEffectiveProxyUrl(settings.ytProxyUrl);

  // Load media source whenever item, ytMode, proxy, or manual retry changes
  useEffect(() => {
    let cancelled = false;
    setErrorMsg("");
    setSelectedQualityUrl("");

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
      resolveYouTubePlayable(item.videoId, item.playlistId, ytMode, settings.ytProxyUrl)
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

  // Sync volume & playback rate with active native HTML5 element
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
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (document.pictureInPictureEnabled) {
        await videoRef.current.requestPictureInPicture();
      }
    } catch {}
  };

  const isLocalOrDirectAudio = item.kind === "local-audio" || item.kind === "audio-url";
  const isLocalOrDirectVideo = item.kind === "local-video" || item.kind === "video-url";
  const isYouTube = item.kind === "youtube";

  // Determine whether we can use native HTML5 stream for YouTube
  const ytHasNativeVideo = Boolean(isYouTube && ytStream && (selectedQualityUrl || ytStream.videoUrl));
  const ytHasNativeAudio = Boolean(isYouTube && ytStream && (ytStream.audioUrl || ytStream.videoUrl));
  const useNativeYtAudio = isYouTube && mp.audioOnly && ytHasNativeAudio;
  const useNativeYtVideo = isYouTube && !mp.audioOnly && ytHasNativeVideo;
  const useYtIframe = isYouTube && !useNativeYtAudio && !useNativeYtVideo && Boolean(ytStream?.embedUrl);

  const isNativeElement = isLocalOrDirectAudio || isLocalOrDirectVideo || useNativeYtAudio || useNativeYtVideo;
  const nativeSrc = isLocalOrDirectAudio || isLocalOrDirectVideo
    ? localUrl || ""
    : useNativeYtAudio
    ? ytStream?.audioUrl || ytStream?.videoUrl || ""
    : selectedQualityUrl || ytStream?.videoUrl || "";

  const sourceBadge =
    isYouTube && ytStream
      ? ytStream.source === "worker"
        ? { text: "پروکسی اختصاصی (بدون فیلتر)", cls: "bg-ok-soft text-ok" }
        : ytStream.source === "piped" || ytStream.source === "invidious"
        ? { text: "ریلی آزاد (بدون فیلتر)", cls: "bg-ok-soft text-ok" }
        : { text: "پخش مستقیم یوتیوب", cls: "bg-surface-2 text-ink-2" }
      : isLocalOrDirectAudio || isLocalOrDirectVideo
      ? { text: item.kind.startsWith("local") ? "فایل آفلاین" : "استریم مستقیم", cls: "bg-accent-soft text-accent" }
      : null;

  return (
    <div className="rounded-2xl surface-card overflow-hidden flex flex-col">
      {/* Visual Stage */}
      <div className={clsx("relative bg-black/90 flex items-center justify-center", compact ? "min-h-[150px]" : "aspect-video")}>
        {loading && (
          <div className="absolute inset-0 z-10 bg-black/75 flex flex-col items-center justify-center gap-2 text-xs text-white/80">
            <Loader2 className="w-6 h-6 animate-spin text-accent" />
            <span>در حال آماده‌سازی جریان پخش...</span>
          </div>
        )}

        {errorMsg ? (
          <div className="p-6 text-center flex flex-col items-center gap-2.5 text-xs text-white/80">
            <WifiOff className="w-7 h-7 text-warn" />
            <p className="max-w-sm leading-6">{errorMsg}</p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setReloadTick((t) => t + 1)}
                className="h-8 px-3 rounded-lg bg-accent text-accent-fg font-bold inline-flex items-center gap-1"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>تلاش مجدد</span>
              </button>
              {isYouTube && ytMode !== "direct" && (
                <button
                  type="button"
                  onClick={() => updateSettings({ ytMode: "direct" })}
                  className="h-8 px-3 rounded-lg bg-white/10 text-white font-bold"
                >
                  تغییر به پخش مستقیم
                </button>
              )}
            </div>
          </div>
        ) : useNativeYtVideo || (isLocalOrDirectVideo && !mp.audioOnly) ? (
          <video
            ref={videoRef}
            key={nativeSrc}
            src={nativeSrc}
            poster={item.thumbnail}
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
              if (isYouTube && ytStream?.embedUrl && ytMode !== "direct") {
                // Smooth auto-fallback to iframe embed if stream URL expired
                setYtStream({ ...ytStream, source: "direct-embed", videoUrl: undefined, audioUrl: undefined });
              } else {
                setErrorMsg("پخش این ویدیو با خطا مواجه شد. موتور پخش را تغییر دهید یا دوباره تلاش کنید.");
              }
            }}
            className={clsx("w-full h-full object-contain bg-black", compact && "max-h-[210px]")}
          />
        ) : useNativeYtAudio || isLocalOrDirectAudio || (isLocalOrDirectVideo && mp.audioOnly) ? (
          <div className="w-full h-full p-5 flex flex-col items-center justify-center gap-3 bg-gradient-to-b from-surface-2 to-app text-center">
            {item.thumbnail ? (
              <img
                src={item.thumbnail}
                alt={item.title}
                className={clsx("rounded-xl object-cover border border-line shadow-md", compact ? "w-16 h-16" : "w-32 h-32")}
              />
            ) : (
              <div className={clsx("rounded-2xl bg-accent-soft border border-accent-border text-accent flex items-center justify-center", compact ? "w-14 h-14" : "w-24 h-24")}>
                <Headphones className={compact ? "w-6 h-6" : "w-10 h-10"} />
              </div>
            )}
            <div className="min-w-0 max-w-md">
              <div className="text-sm font-bold text-ink-1 truncate">{item.title}</div>
              {item.channel && <div className="text-xs text-ink-3 mt-0.5 truncate">{item.channel}</div>}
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
              onError={() => {
                if (isYouTube && ytStream?.embedUrl) {
                  setMediaAudioOnly(false);
                  setYtStream({ ...ytStream, source: "direct-embed", videoUrl: undefined, audioUrl: undefined });
                } else {
                  setErrorMsg("فایل صوتی قابل پخش نیست.");
                }
              }}
            />
          </div>
        ) : useYtIframe ? (
          <iframe
            key={`${ytStream!.embedUrl}-${reloadTick}`}
            src={ytStream!.embedUrl}
            title={item.title}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            className={clsx("w-full h-full border-0", compact ? "min-h-[190px]" : "aspect-video")}
          />
        ) : null}
      </div>

      {/* Transport Controls & Engine Switcher */}
      <div className="p-3.5 bg-surface border-t border-line flex flex-col gap-2.5">
        {/* Progress Scrubber for Native Audio/Video */}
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

        {/* Controls Row */}
        <div className="flex items-center justify-between flex-wrap gap-2">
          {/* Playback Buttons */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              title="قبلی"
              onClick={playPrevMedia}
              className="w-8 h-8 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-ink-1 inline-flex items-center justify-center transition"
            >
              <SkipForward className="w-4 h-4" />
            </button>

            {isNativeElement && (
              <button
                type="button"
                title={mp.playing ? "توقف" : "پخش"}
                onClick={toggleNativePlay}
                className="w-9 h-9 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg inline-flex items-center justify-center transition"
              >
                {mp.playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              </button>
            )}

            <button
              type="button"
              title="بعدی"
              onClick={playNextMedia}
              className="w-8 h-8 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-ink-1 inline-flex items-center justify-center transition"
            >
              <SkipBack className="w-4 h-4" />
            </button>

            <button
              type="button"
              title="پخش تصادفی (Shuffle)"
              onClick={toggleMediaShuffle}
              className={clsx(
                "w-8 h-8 rounded-xl border inline-flex items-center justify-center transition",
                mp.shuffle ? "bg-accent-soft border-accent-border text-accent" : "bg-app border-line text-ink-3 hover:text-ink-1"
              )}
            >
              <Shuffle className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              title={mp.repeat === "one" ? "تکرار همین مورد" : mp.repeat === "all" ? "تکرار کل لیست" : "بدون تکرار"}
              onClick={cycleMediaRepeat}
              className={clsx(
                "w-8 h-8 rounded-xl border inline-flex items-center justify-center transition",
                mp.repeat !== "off" ? "bg-accent-soft border-accent-border text-accent" : "bg-app border-line text-ink-3 hover:text-ink-1"
              )}
            >
              {mp.repeat === "one" ? <Repeat1 className="w-3.5 h-3.5" /> : <Repeat className="w-3.5 h-3.5" />}
            </button>

            {onCaptureTimestamp && isNativeElement && (
              <button
                type="button"
                onClick={() => onCaptureTimestamp(mp.currentTime)}
                className="h-8 px-2.5 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-[11px] font-bold text-ink-1 transition"
              >
                + ثبت زمان ({formatDuration(mp.currentTime) || "0:00"})
              </button>
            )}
          </div>

          {/* Right Utility Controls: Audio-Only, Speed, Quality, PiP, Engine Mode */}
          <div className="flex items-center gap-1.5 flex-wrap">
            {sourceBadge && (
              <span className={clsx("px-2 py-0.5 rounded-full text-[10.5px] font-bold inline-flex items-center gap-1", sourceBadge.cls)}>
                <Shield className="w-3 h-3" />
                <span>{sourceBadge.text}</span>
              </span>
            )}

            {(isYouTube || isLocalOrDirectVideo) && (
              <button
                type="button"
                title={mp.audioOnly ? "نمایش ویدیو" : "حالت فقط صدا (مصرف اینترنت کمتر)"}
                onClick={() => setMediaAudioOnly(!mp.audioOnly)}
                className={clsx(
                  "h-8 px-2.5 rounded-xl border text-[11px] font-bold inline-flex items-center gap-1 transition",
                  mp.audioOnly
                    ? "bg-accent-soft border-accent-border text-accent"
                    : "bg-app border-line text-ink-2 hover:text-ink-1"
                )}
              >
                {mp.audioOnly ? <Video className="w-3.5 h-3.5" /> : <Headphones className="w-3.5 h-3.5" />}
                <span>{mp.audioOnly ? "ویدیو" : "فقط صدا"}</span>
              </button>
            )}

            {isNativeElement && (
              <>
                <select
                  aria-label="سرعت پخش"
                  value={mp.playbackRate}
                  onChange={(e) => setMediaPlaybackRate(Number(e.target.value))}
                  className="h-8 rounded-xl bg-app border border-line px-2 text-[11px] font-tnum text-ink-1"
                >
                  {SPEEDS.map((sp) => (
                    <option key={sp} value={sp}>{sp}x</option>
                  ))}
                </select>

                <button
                  type="button"
                  title={muted ? "وصل صدا" : "بی‌صدا"}
                  onClick={() => setMuted((m) => !m)}
                  className="w-8 h-8 rounded-xl bg-app border border-line text-ink-2 hover:text-ink-1 inline-flex items-center justify-center"
                >
                  {muted || mp.volume === 0 ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                </button>
              </>
            )}

            {!compact && isNativeElement && (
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
                className="sb-range w-20"
              />
            )}

            {useNativeYtVideo && ytStream && ytStream.qualities.length > 1 && (
              <select
                aria-label="کیفیت ویدیو"
                value={selectedQualityUrl}
                onChange={(e) => setSelectedQualityUrl(e.target.value)}
                className="h-8 rounded-xl bg-app border border-line px-2 text-[11px] font-tnum text-ink-1"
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
                className="w-8 h-8 rounded-xl bg-app border border-line text-ink-2 hover:text-ink-1 inline-flex items-center justify-center"
              >
                <PictureInPicture2 className="w-3.5 h-3.5" />
              </button>
            )}

            {isYouTube && (
              <select
                aria-label="موتور پخش یوتیوب"
                value={ytMode}
                onChange={(e) => updateSettings({ ytMode: e.target.value as YouTubeEngineMode })}
                className="h-8 rounded-xl bg-app border border-line px-2 text-[11px] text-ink-2"
              >
                <option value="auto">موتور: خودکار {effectiveProxy ? "(ریلی فعال)" : ""}</option>
                <option value="proxy">موتور: پروکسی بدون فیلتر</option>
                <option value="direct">موتور: مستقیم یوتیوب</option>
              </select>
            )}

            {isYouTube && item.videoId && (
              <a
                href={`https://www.youtube.com/watch?v=${item.videoId}`}
                target="_blank"
                rel="noopener noreferrer"
                title="باز کردن در یوتیوب"
                className="w-8 h-8 rounded-xl bg-app border border-line text-ink-3 hover:text-ink-1 inline-flex items-center justify-center"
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
