import React, { useEffect, useRef, useState } from "react";
import { Headphones, Maximize2, Pause, Play, SkipBack, SkipForward, X, Youtube } from "lucide-react";
import { getLocalMediaUrl } from "../../lib/mediaVault";
import { formatDuration, resolveYouTubePlayable } from "../../lib/youtube";
import { usePlannerStore } from "../../store/usePlannerStore";

/**
 * Renders a compact floating mini-player when the user leaves YouTube / Focus Room
 * so audio playlists (local MP3, direct audio, or proxied YouTube audio) keep playing cleanly!
 */
export const GlobalMediaBar: React.FC = () => {
  const route = usePlannerStore((s) => s.route);
  const settings = usePlannerStore((s) => s.data.settings);
  const mp = usePlannerStore((s) => s.mediaPlayer);
  const setRoute = usePlannerStore((s) => s.setRoute);
  const playNextMedia = usePlannerStore((s) => s.playNextMedia);
  const playPrevMedia = usePlannerStore((s) => s.playPrevMedia);
  const setMediaPlaying = usePlannerStore((s) => s.setMediaPlaying);
  const setMediaProgress = usePlannerStore((s) => s.setMediaProgress);
  const stopMediaPlayer = usePlannerStore((s) => s.stopMediaPlayer);

  const audioRef = useRef<HTMLAudioElement>(null);
  const [bgSrc, setBgSrc] = useState<string>("");

  const item = mp.activeItem;
  // Visible on pages where inline SmartMediaPlayer is NOT mounted
  const visible = Boolean(item && route !== "youtube" && route !== "focus");

  useEffect(() => {
    if (!visible || !item) {
      setBgSrc("");
      return;
    }
    let cancelled = false;
    if (item.kind === "local-audio" || item.kind === "local-video") {
      getLocalMediaUrl(item.localBlobKey || "").then((u) => {
        if (!cancelled && u) setBgSrc(u);
      });
    } else if (item.kind === "audio-url" || item.kind === "video-url") {
      setBgSrc(item.url || "");
    } else if (item.kind === "youtube" && item.videoId) {
      resolveYouTubePlayable(item.videoId, item.playlistId, settings.ytMode || "direct", settings.ytProxyUrl).then(
        (res) => {
          if (!cancelled && (res.audioUrl || res.videoUrl)) {
            setBgSrc(res.audioUrl || res.videoUrl || "");
          }
        }
      );
    }
    return () => { cancelled = true; };
  }, [visible, item?.id, settings.ytMode, settings.ytProxyUrl]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !bgSrc) return;
    el.volume = mp.volume;
    el.playbackRate = mp.playbackRate;
    if (mp.currentTime > 1 && Math.abs(el.currentTime - mp.currentTime) > 2) {
      try { el.currentTime = mp.currentTime; } catch {}
    }
    if (mp.playing) el.play().catch(() => {});
    else el.pause();
  }, [bgSrc, mp.playing, mp.volume, mp.playbackRate]);

  if (!visible || !item) return null;

  return (
    <div className="fixed bottom-20 lg:bottom-4 right-4 left-4 lg:left-auto lg:right-[276px] lg:w-[420px] z-40 rounded-2xl elevated-card px-3.5 py-2.5 flex items-center justify-between gap-3 animate-pop">
      {bgSrc && (
        <audio
          ref={audioRef}
          src={bgSrc}
          onTimeUpdate={(e) => setMediaProgress(e.currentTarget.currentTime, e.currentTarget.duration || item.durationSec)}
          onEnded={playNextMedia}
        />
      )}

      <button
        type="button"
        onClick={() => setRoute(item.kind === "youtube" ? "youtube" : "focus")}
        className="flex items-center gap-2.5 min-w-0 flex-1 text-right"
      >
        {item.thumbnail ? (
          <img src={item.thumbnail} alt="" className="w-10 h-10 rounded-xl object-cover border border-line shrink-0" />
        ) : (
          <div className="w-10 h-10 rounded-xl bg-accent-soft text-accent flex items-center justify-center shrink-0">
            {item.kind === "youtube" ? <Youtube className="w-5 h-5" /> : <Headphones className="w-5 h-5" />}
          </div>
        )}
        <div className="min-w-0">
          <div className="text-xs font-bold text-ink-1 truncate">{item.title}</div>
          <div className="text-[11px] text-ink-3 truncate font-tnum">
            {item.channel || "در حال پخش"} {mp.currentTime > 0 ? `· ${formatDuration(mp.currentTime)}` : ""}
          </div>
        </div>
      </button>

      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          title="قبلی"
          onClick={playPrevMedia}
          className="w-8 h-8 rounded-lg hover:bg-surface-2 text-ink-2 hover:text-ink-1 inline-flex items-center justify-center"
        >
          <SkipForward className="w-4 h-4" />
        </button>

        {bgSrc && (
          <button
            type="button"
            title={mp.playing ? "توقف" : "پخش"}
            onClick={() => setMediaPlaying(!mp.playing)}
            className="w-8 h-8 rounded-lg bg-accent text-accent-fg inline-flex items-center justify-center"
          >
            {mp.playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
          </button>
        )}

        <button
          type="button"
          title="بعدی"
          onClick={playNextMedia}
          className="w-8 h-8 rounded-lg hover:bg-surface-2 text-ink-2 hover:text-ink-1 inline-flex items-center justify-center"
        >
          <SkipBack className="w-4 h-4" />
        </button>

        <button
          type="button"
          title="باز کردن پلیر کامل"
          onClick={() => setRoute(item.kind === "youtube" ? "youtube" : "focus")}
          className="w-8 h-8 rounded-lg hover:bg-surface-2 text-ink-2 hover:text-ink-1 inline-flex items-center justify-center"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          title="بستن پلیر"
          onClick={stopMediaPlayer}
          className="w-8 h-8 rounded-lg hover:bg-danger-soft text-ink-3 hover:text-danger inline-flex items-center justify-center"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
