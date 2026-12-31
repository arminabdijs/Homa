import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Film,
  FolderPlus,
  Link2,
  ListMusic,
  Loader2,
  Music,
  Play,
  Plus,
  Trash2,
  Upload,
  Youtube,
} from "lucide-react";
import clsx from "clsx";
import type { MediaItem } from "../../types/planner";
import { saveLocalMediaFile } from "../../lib/mediaVault";
import {
  fetchYouTubePlaylistItems,
  fetchYouTubeVideoMeta,
  formatDuration,
  getThumbnailUrl,
  parseYouTubeInput,
} from "../../lib/youtube";
import { sanitizeUrl } from "../../lib/security";
import { uid } from "../../lib/storage";
import { toFaDigits } from "../../lib/jalali";
import { usePlannerStore } from "../../store/usePlannerStore";
import { SmartMediaPlayer } from "./SmartMediaPlayer";

export const PlaylistPanel: React.FC = () => {
  const data = usePlannerStore((s) => s.data);
  const mp = usePlannerStore((s) => s.mediaPlayer);
  const createPlaylist = usePlannerStore((s) => s.createPlaylist);
  const addMediaItemsToPlaylist = usePlannerStore((s) => s.addMediaItemsToPlaylist);
  const removeMediaItemFromPlaylist = usePlannerStore((s) => s.removeMediaItemFromPlaylist);
  const moveMediaItem = usePlannerStore((s) => s.moveMediaItem);
  const playMediaItem = usePlannerStore((s) => s.playMediaItem);
  const setRoute = usePlannerStore((s) => s.setRoute);
  const addToast = usePlannerStore((s) => s.addToast);

  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string>(
    () => mp.activePlaylistId || data.playlists[0]?.id || ""
  );
  const [linkInput, setLinkInput] = useState("");
  const [importing, setImporting] = useState(false);
  const [creatingPl, setCreatingPl] = useState(false);
  const [newPlName, setNewPlName] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const activePl =
    data.playlists.find((p) => p.id === selectedPlaylistId) || data.playlists[0] || null;

  const ensureTargetPlaylistId = (): string => {
    if (activePl) return activePl.id;
    const id = createPlaylist({ title: "پلی‌لیست تمرکز", category: "تمرکز", color: "#638cff" });
    setSelectedPlaylistId(id);
    return id;
  };

  const handleAddLink = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = linkInput.trim();
    if (!raw) return;
    const plId = ensureTargetPlaylistId();
    setImporting(true);
    try {
      const yt = parseYouTubeInput(raw);
      const now = Date.now();

      if (yt?.playlistId && !yt.videoId) {
        const expanded = await fetchYouTubePlaylistItems(yt.playlistId, data.settings.ytProxyUrl);
        if (expanded && expanded.items.length > 0) {
          addMediaItemsToPlaylist(plId, expanded.items);
          addToast(`${toFaDigits(expanded.items.length)} ویدیو از پلی‌لیست «${expanded.title}» اضافه شد.`);
        } else {
          // Still add playable playlist item via direct embed fallback
          const fallbackItem: MediaItem = {
            id: uid("mi"),
            kind: "youtube",
            title: `پلی‌لیست یوتیوب (${yt.playlistId.slice(0, 10)})`,
            channel: "YouTube Playlist",
            playlistId: yt.playlistId,
            url: yt.canonicalUrl,
            addedAt: now,
            updatedAt: now,
          };
          addMediaItemsToPlaylist(plId, [fallbackItem]);
          addToast("پلی‌لیست یوتیوب به لیست پخش اضافه شد.");
        }
        setLinkInput("");
        return;
      }

      if (yt?.videoId) {
        const meta = await fetchYouTubeVideoMeta(yt.videoId, data.settings.ytProxyUrl);
        const item: MediaItem = {
          id: uid("mi"),
          kind: "youtube",
          title: meta.title,
          channel: meta.channel,
          durationSec: meta.durationSec,
          videoId: yt.videoId,
          playlistId: yt.playlistId,
          url: yt.canonicalUrl,
          thumbnail: meta.thumbnail || getThumbnailUrl(yt.videoId, data.settings.ytProxyUrl),
          addedAt: now,
          updatedAt: now,
        };
        addMediaItemsToPlaylist(plId, [item]);
        playMediaItem(item, plId);
        addToast(`«${item.title}» اضافه و پخش شد.`);
        setLinkInput("");
        return;
      }

      // Direct Audio / Video URL
      const safe = sanitizeUrl(raw);
      if (!safe) {
        addToast("لینک واردشده معتبر نیست. لینک یوتیوب یا آدرس مستقیم صوت/ویدیو وارد کنید.", { type: "warn" });
        return;
      }
      const isVid = /\.(mp4|webm|m4v|mov)(\?|$)/i.test(safe);
      const urlName = decodeURIComponent(safe.split("/").pop()?.split("?")[0] || (isVid ? "ویدیو آنلاین" : "آهنگ آنلاین"));
      const item: MediaItem = {
        id: uid("mi"),
        kind: isVid ? "video-url" : "audio-url",
        title: urlName.replace(/\.[^/.]+$/, "") || urlName,
        url: safe,
        addedAt: now,
        updatedAt: now,
      };
      addMediaItemsToPlaylist(plId, [item]);
      playMediaItem(item, plId);
      addToast("لینک رسانه به پلی‌لیست اضافه شد.");
      setLinkInput("");
    } finally {
      setImporting(false);
    }
  };

  const handleUploadFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length) return;
    const plId = ensureTargetPlaylistId();
    setImporting(true);
    try {
      const now = Date.now();
      const created: MediaItem[] = [];
      for (const file of files) {
        const saved = await saveLocalMediaFile(file);
        created.push({
          id: uid("mi"),
          kind: saved.kind,
          title: saved.title,
          channel: saved.kind === "local-video" ? "ویدیوی محلی" : "آهنگ محلی",
          localBlobKey: saved.blobKey,
          mimeType: saved.mimeType,
          addedAt: now,
          updatedAt: now,
        });
      }
      addMediaItemsToPlaylist(plId, created);
      if (created[0] && !mp.activeItem) {
        playMediaItem(created[0], plId);
      }
      addToast(`${toFaDigits(created.length)} فایل به پلی‌لیست اضافه شد (ذخیره آفلاین).`);
    } catch {
      addToast("خطا در ذخیره فایل‌های محلی.", { type: "error" });
    } finally {
      setImporting(false);
    }
  };

  const upcomingPlVideoIds = useMemo<string[]>(() => {
    if (!activePl?.items?.length || !mp.activeItem) return [];
    const idx = activePl.items.findIndex((x) => x.id === mp.activeItem?.id);
    if (idx < 0) return [];
    const out: string[] = [];
    for (let k = 1; k <= 3; k++) {
      const it = activePl.items[idx + k];
      if (it?.kind === "youtube" && it.videoId) out.push(it.videoId);
    }
    return out;
  }, [activePl, mp.activeItem]);

  useEffect(() => {
    if (!mp.activeItem?.id) return;
    const rafId = window.requestAnimationFrame(() => {
      const container = listRef.current;
      if (!container) return;
      const activeEl = container.querySelector<HTMLElement>('[data-active-pl-item="true"]');
      if (!activeEl) return;
      const cRect = container.getBoundingClientRect();
      const eRect = activeEl.getBoundingClientRect();
      const targetTop = container.scrollTop + (eRect.top - cRect.top) - (cRect.height - eRect.height) / 2;
      container.scrollTo({ top: Math.max(0, targetTop), behavior: "smooth" });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [mp.activeItem?.id, activePl?.id, activePl?.items.length]);

  return (
    <div className="flex flex-col gap-3">
      {/* Playlist Selector Row */}
      <div className="flex items-center gap-2">
        <select
          aria-label="انتخاب پلی‌لیست"
          value={activePl?.id || ""}
          onChange={(e) => setSelectedPlaylistId(e.target.value)}
          className="sb-field-sm flex-1 min-w-0 w-auto"
        >
          {data.playlists.map((pl) => (
            <option key={pl.id} value={pl.id}>
              {pl.title} ({toFaDigits(pl.items.length)})
            </option>
          ))}
        </select>

        <button
          type="button"
          title="ساخت پلی‌لیست جدید"
          onClick={() => setCreatingPl((v) => !v)}
          className="w-9 h-9 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-ink-1 inline-flex items-center justify-center shrink-0"
        >
          <FolderPlus className="w-4 h-4" />
        </button>

        <button
          type="button"
          title="باز کردن کامل بخش یوتیوب"
          onClick={() => setRoute("youtube")}
          className="h-9 px-2.5 rounded-xl bg-danger-soft text-danger text-[11px] font-bold inline-flex items-center gap-1 shrink-0"
        >
          <Youtube className="w-3.5 h-3.5" />
          <span>یوتیوب</span>
        </button>
      </div>

      {creatingPl && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!newPlName.trim()) return;
            const id = createPlaylist({ title: newPlName.trim(), category: "تمرکز", color: "#638cff" });
            setSelectedPlaylistId(id);
            setNewPlName("");
            setCreatingPl(false);
          }}
          className="flex items-center gap-2"
        >
          <input
            autoFocus
            value={newPlName}
            onChange={(e) => setNewPlName(e.target.value)}
            placeholder="نام پلی‌لیست جدید..."
            className="sb-field-sm flex-1 min-w-0 w-auto"
          />
          <button type="submit" className="h-9 px-3 rounded-xl bg-accent text-accent-fg text-xs font-bold shrink-0">
            ساخت
          </button>
        </form>
      )}

      {/* Smart Add Bar: YouTube Video / YouTube Playlist / Direct URL / Multi-File Local Upload */}
      <form onSubmit={handleAddLink} className="flex items-center gap-1.5">
        <div className="relative flex-1 min-w-0">
          <Link2 className="w-3.5 h-3.5 text-ink-3 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            value={linkInput}
            onChange={(e) => setLinkInput(e.target.value)}
            placeholder="لینک یوتیوب، پلی‌لیست یا استریم..."
            className="sb-field-sm pr-8"
          />
        </div>
        <button
          type="submit"
          disabled={importing}
          title="افزودن لینک"
          className="h-9 px-3 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold inline-flex items-center gap-1 shrink-0 disabled:opacity-60"
        >
          {importing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
          <span>افزودن</span>
        </button>
        <button
          type="button"
          disabled={importing}
          title="آپلود چند آهنگ یا ویدیو از سیستم"
          onClick={() => fileRef.current?.click()}
          className="w-9 h-9 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-ink-1 inline-flex items-center justify-center shrink-0"
        >
          <Upload className="w-4 h-4" />
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="audio/*,video/*"
          multiple
          onChange={handleUploadFiles}
          className="hidden"
        />
      </form>

      {/* Active Compact Player */}
      {mp.activeItem && <SmartMediaPlayer item={mp.activeItem} compact upcomingVideoIds={upcomingPlVideoIds} />}

      {/* Playlist Items */}
      <div ref={listRef} className="flex flex-col gap-1.5 max-h-64 overflow-y-auto scroll-smooth">
        {activePl && activePl.items.length > 0 ? (
          activePl.items.map((it, idx) => {
            const isActive = mp.activeItem?.id === it.id;
            return (
              <div
                key={it.id}
                data-active-pl-item={isActive ? "true" : undefined}
                className={clsx(
                  "group flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border transition",
                  isActive
                    ? "bg-accent-soft border-accent-border"
                    : "bg-app border-line hover:border-line-strong"
                )}
              >
                <button
                  type="button"
                  onClick={() => playMediaItem(it, activePl.id)}
                  className="flex items-center gap-2.5 min-w-0 flex-1 text-right"
                >
                  <span
                    className={clsx(
                      "w-7 h-7 rounded-lg inline-flex items-center justify-center shrink-0",
                      isActive ? "bg-accent text-accent-fg" : "bg-surface border border-line text-ink-2"
                    )}
                  >
                    {it.kind === "youtube" ? (
                      <Youtube className="w-3.5 h-3.5" />
                    ) : it.kind === "local-video" || it.kind === "video-url" ? (
                      <Film className="w-3.5 h-3.5" />
                    ) : isActive ? (
                      <Play className="w-3.5 h-3.5" />
                    ) : (
                      <Music className="w-3.5 h-3.5" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className={clsx("text-xs font-bold truncate", isActive ? "text-accent" : "text-ink-1")}>
                      {it.title}
                    </div>
                    <div className="text-[10.5px] text-ink-3 truncate flex items-center gap-1.5">
                      <span>{it.channel || (it.kind === "youtube" ? "YouTube" : "رسانه")}</span>
                      {it.durationSec ? (
                        <>
                          <span>·</span>
                          <span className="font-tnum">{formatDuration(it.durationSec)}</span>
                        </>
                      ) : null}
                    </div>
                  </div>
                </button>

                <div className="flex items-center gap-0.5 shrink-0 opacity-75 group-hover:opacity-100">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => moveMediaItem(activePl.id, it.id, "up")}
                    className="w-6 h-6 rounded-md text-ink-3 hover:text-ink-1 disabled:opacity-25 inline-flex items-center justify-center"
                  >
                    <ChevronUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === activePl.items.length - 1}
                    onClick={() => moveMediaItem(activePl.id, it.id, "down")}
                    className="w-6 h-6 rounded-md text-ink-3 hover:text-ink-1 disabled:opacity-25 inline-flex items-center justify-center"
                  >
                    <ChevronDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeMediaItemFromPlaylist(activePl.id, it.id)}
                    className="w-6 h-6 rounded-md text-danger hover:bg-danger-soft inline-flex items-center justify-center"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        ) : (
          <div className="py-7 text-center text-ink-3 flex flex-col items-center gap-1.5 rounded-xl bg-app border border-dashed border-line">
            <ListMusic className="w-6 h-6 opacity-50" />
            <div className="text-xs">این پلی‌لیست خالی است</div>
            <div className="text-[11px] text-ink-3 px-4">
              لینک ویدیو/پلی‌لیست یوتیوب بگذارید یا فایل‌های آهنگ/ویدیو آپلود کنید
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
