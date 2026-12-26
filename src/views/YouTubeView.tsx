import React, { useMemo, useRef, useState } from "react";
import {
  BookMarked,
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Film,
  FolderPlus,
  History,
  ListMusic,
  Loader2,
  Music,
  NotebookPen,
  Play,
  Plus,
  Search,
  Shield,
  SlidersHorizontal,
  Timer,
  Trash2,
  Upload,
  X,
  Youtube,
} from "lucide-react";
import clsx from "clsx";
import type { MediaItem, YouTubeEngineMode } from "../types/planner";
import { COLOR_SWATCHES } from "../lib/constants";
import { saveLocalMediaFile } from "../lib/mediaVault";
import {
  CURATED_EXPLORE_TOPICS,
  fetchYouTubePlaylistItems,
  fetchYouTubeVideoMeta,
  formatDuration,
  getEffectiveProxyUrl,
  getThumbnailUrl,
  parseYouTubeInput,
  searchYouTube,
  type YouTubeSearchResult,
} from "../lib/youtube";
import { sanitizeUrl } from "../lib/security";
import { uid } from "../lib/storage";
import { toFaDigits } from "../lib/jalali";
import { usePlannerStore } from "../store/usePlannerStore";
import { SmartMediaPlayer } from "../components/media/SmartMediaPlayer";

type YtTab = "explore" | "playlists" | "history";

export const YouTubeView: React.FC = () => {
  const data = usePlannerStore((s) => s.data);
  const mp = usePlannerStore((s) => s.mediaPlayer);
  const updateSettings = usePlannerStore((s) => s.updateSettings);
  const createPlaylist = usePlannerStore((s) => s.createPlaylist);
  const deletePlaylist = usePlannerStore((s) => s.deletePlaylist);
  const addMediaItemsToPlaylist = usePlannerStore((s) => s.addMediaItemsToPlaylist);
  const removeMediaItemFromPlaylist = usePlannerStore((s) => s.removeMediaItemFromPlaylist);
  const moveMediaItem = usePlannerStore((s) => s.moveMediaItem);
  const updateMediaItemNotes = usePlannerStore((s) => s.updateMediaItemNotes);
  const clearYouTubeHistory = usePlannerStore((s) => s.clearYouTubeHistory);
  const playMediaItem = usePlannerStore((s) => s.playMediaItem);
  const stopMediaPlayer = usePlannerStore((s) => s.stopMediaPlayer);
  const createNote = usePlannerStore((s) => s.createNote);
  const updateNote = usePlannerStore((s) => s.updateNote);
  const setRoute = usePlannerStore((s) => s.setRoute);
  const addToast = usePlannerStore((s) => s.addToast);

  const [tab, setTab] = useState<YtTab>("explore");
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<YouTubeSearchResult[]>([]);
  const [searchVia, setSearchVia] = useState<"worker" | "public" | "none" | null>(null);

  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string>(
    () => mp.activePlaylistId || data.playlists[0]?.id || ""
  );
  const [targetAddPlId, setTargetAddPlId] = useState<string>(() => data.playlists[0]?.id || "");

  const [showNewPlForm, setShowNewPlForm] = useState(false);
  const [newPlTitle, setNewPlTitle] = useState("");
  const [newPlCat, setNewPlCat] = useState("یادگیری");
  const [newPlColor, setNewPlColor] = useState("#638cff");

  const [showEnginePanel, setShowEnginePanel] = useState(false);
  const [proxyDraft, setProxyDraft] = useState(() => data.settings.ytProxyUrl || "");
  const [addedFeedbackId, setAddedFeedbackId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const effectiveProxy = getEffectiveProxyUrl(data.settings.ytProxyUrl);

  const selectedPlaylist = useMemo(
    () => data.playlists.find((p) => p.id === selectedPlaylistId) || data.playlists[0] || null,
    [data.playlists, selectedPlaylistId]
  );

  const activeQueuePlaylist = useMemo(
    () => (mp.activePlaylistId ? data.playlists.find((p) => p.id === mp.activePlaylistId) || null : null),
    [data.playlists, mp.activePlaylistId]
  );

  const runSearchOrImport = async (rawInput: string) => {
    const clean = rawInput.trim();
    if (!clean) return;
    setSearching(true);
    try {
      // Check if user pasted a direct YouTube link or playlist URL
      const parsedYt = parseYouTubeInput(clean);
      const now = Date.now();

      if (parsedYt?.playlistId && !parsedYt.videoId) {
        const expanded = await fetchYouTubePlaylistItems(parsedYt.playlistId, data.settings.ytProxyUrl);
        if (expanded && expanded.items.length > 0) {
          const plId = createPlaylist({
            title: expanded.title,
            category: "یوتیوب",
            color: "#dc2626",
            youtubePlaylistId: parsedYt.playlistId,
            items: expanded.items,
          });
          setSelectedPlaylistId(plId);
          setTab("playlists");
          playMediaItem(expanded.items[0], plId);
          addToast(`${toFaDigits(expanded.items.length)} ویدیو از پلی‌لیست «${expanded.title}» وارد شد.`);
        } else {
          const fallbackItem: MediaItem = {
            id: uid("mi"),
            kind: "youtube",
            title: `پلی‌لیست یوتیوب (${parsedYt.playlistId.slice(0, 10)})`,
            channel: "YouTube Playlist",
            playlistId: parsedYt.playlistId,
            url: parsedYt.canonicalUrl,
            addedAt: now,
            updatedAt: now,
          };
          const plId = createPlaylist({
            title: "پلی‌لیست یوتیوب",
            category: "یوتیوب",
            color: "#dc2626",
            youtubePlaylistId: parsedYt.playlistId,
            items: [fallbackItem],
          });
          setSelectedPlaylistId(plId);
          setTab("playlists");
          playMediaItem(fallbackItem, plId);
          addToast("پلی‌لیست یوتیوب برای پخش آماده شد.");
        }
        return;
      }

      if (parsedYt?.videoId) {
        const meta = await fetchYouTubeVideoMeta(parsedYt.videoId, data.settings.ytProxyUrl);
        const item: MediaItem = {
          id: uid("mi"),
          kind: "youtube",
          title: meta.title,
          channel: meta.channel,
          durationSec: meta.durationSec,
          videoId: parsedYt.videoId,
          playlistId: parsedYt.playlistId,
          url: parsedYt.canonicalUrl,
          thumbnail: meta.thumbnail || getThumbnailUrl(parsedYt.videoId, data.settings.ytProxyUrl),
          addedAt: now,
          updatedAt: now,
        };
        playMediaItem(item, null);
        addToast(`پخش «${item.title}» شروع شد.`);
        return;
      }

      // Direct media URL?
      if (/^https?:\/\//i.test(clean)) {
        const safe = sanitizeUrl(clean);
        if (safe) {
          const isVid = /\.(mp4|webm|m4v|mov)(\?|$)/i.test(safe);
          const item: MediaItem = {
            id: uid("mi"),
            kind: isVid ? "video-url" : "audio-url",
            title: decodeURIComponent(safe.split("/").pop()?.split("?")[0] || "رسانه آنلاین"),
            url: safe,
            addedAt: now,
            updatedAt: now,
          };
          playMediaItem(item, null);
          return;
        }
      }

      // Otherwise run YouTube Search across Proxy / Piped / Invidious relays!
      setTab("explore");
      const res = await searchYouTube(clean, data.settings.ytProxyUrl);
      setResults(res.items);
      setSearchVia(res.via);
      if (!res.items.length) {
        addToast("جستجو به سرور ریلی وصل نشد. لینک مستقیم ویدیو/پلی‌لیست را وارد کنید یا آدرس Cloudflare Worker را تنظیم نمایید.", { type: "warn" });
      }
    } finally {
      setSearching(false);
    }
  };

  const handleAddSearchResultToPlaylist = (r: YouTubeSearchResult) => {
    const plId = targetAddPlId || data.playlists[0]?.id;
    const finalPlId = plId || createPlaylist({ title: "پلی‌لیست من", category: "یوتیوب", color: "#638cff" });
    const now = Date.now();
    const item: MediaItem = {
      id: uid("mi"),
      kind: "youtube",
      title: r.title,
      channel: r.channel,
      durationSec: r.durationSec,
      videoId: r.videoId,
      url: `https://www.youtube.com/watch?v=${r.videoId}`,
      thumbnail: r.thumbnail || getThumbnailUrl(r.videoId, data.settings.ytProxyUrl),
      addedAt: now,
      updatedAt: now,
    };
    addMediaItemsToPlaylist(finalPlId, [item]);
    setAddedFeedbackId(r.videoId);
    window.setTimeout(() => setAddedFeedbackId((cur) => (cur === r.videoId ? null : cur)), 1500);
    addToast(`«${r.title}» به پلی‌لیست اضافه شد.`);
  };

  const handleUploadLocalToSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length) return;
    const plId =
      selectedPlaylist?.id ||
      createPlaylist({ title: "رسانه‌های من", category: "محلی", color: "#638cff" });
    setSelectedPlaylistId(plId);
    const now = Date.now();
    const items: MediaItem[] = [];
    for (const f of files) {
      const saved = await saveLocalMediaFile(f);
      items.push({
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
    addMediaItemsToPlaylist(plId, items);
    if (items[0]) playMediaItem(items[0], plId);
    addToast(`${toFaDigits(items.length)} فایل صوتی/ویدیویی اضافه شد.`);
  };

  const handleTimestampNote = (sec: number) => {
    if (!mp.activeItem) return;
    const stamp = `[${formatDuration(sec) || "0:00"}] `;
    const cur = mp.activeItem.notes || "";
    const next = cur ? `${cur}\n${stamp}` : stamp;
    updateMediaItemNotes(mp.activePlaylistId, mp.activeItem.id, next);
  };

  const handleSendNotesToSecondBrain = () => {
    if (!mp.activeItem) return;
    const noteId = createNote();
    const header = mp.activeItem.url
      ? `## ${mp.activeItem.title}\n\nلینک منبع: ${mp.activeItem.url}\n\n`
      : `## ${mp.activeItem.title}\n\n`;
    updateNote(noteId, {
      title: `خلاصه: ${mp.activeItem.title}`,
      content: header + (mp.activeItem.notes || ""),
      tags: ["یوتیوب", "یادگیری"],
    });
    addToast("یادداشت‌های ویدیو در بخش «یادداشت و ژورنال» ذخیره شد.");
  };

  return (
    <div className="max-w-[1380px] mx-auto flex flex-col gap-5">
      {/* Top Search / Smart Import Bar */}
      <section className="rounded-3xl surface-card p-5 flex flex-col gap-4">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-danger-soft text-danger flex items-center justify-center shrink-0">
              <Youtube className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-ink-1">اکسپلور یوتیوب و مرکز پلی‌لیست</h2>
              <p className="text-xs text-ink-3">
                جستجوی بدون حواس‌پرتی، ایمپورت پلی‌لیست‌های یوتیوب، فایل‌های صوتی/ویدیویی و یادداشت‌برداری هم‌زمان
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <span
              className={clsx(
                "px-3 py-1 rounded-full text-xs font-bold inline-flex items-center gap-1.5",
                effectiveProxy ? "bg-ok-soft text-ok" : "bg-surface-2 text-ink-2"
              )}
            >
              <Shield className="w-3.5 h-3.5" />
              <span>{effectiveProxy ? "ریلی بدون فیلتر فعال" : "حالت خودکار (ریلی آزاد + مستقیم)"}</span>
            </span>

            <button
              type="button"
              onClick={() => setShowEnginePanel((v) => !v)}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1 transition"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>تنظیمات پخش</span>
            </button>
          </div>
        </div>

        {/* Collapsible Anti-Filter / Relay Engine Panel */}
        {showEnginePanel && (
          <div className="p-4 rounded-2xl bg-app border border-line flex flex-col gap-3 animate-fade">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-4">
                <label htmlFor="ytEngineModeSel" className="sb-label">حالت موتور پخش</label>
                <select
                  id="ytEngineModeSel"
                  value={data.settings.ytMode || "auto"}
                  onChange={(e) => updateSettings({ ytMode: e.target.value as YouTubeEngineMode })}
                  className="sb-field"
                >
                  <option value="auto">خودکار (اول پروکسی/ریلی، بعد مستقیم)</option>
                  <option value="proxy">فقط پروکسی بدون فیلتر (مناسب بدون VPN)</option>
                  <option value="direct">فقط پخش مستقیم یوتیوب</option>
                </select>
              </div>
              <div className="md:col-span-6">
                <label htmlFor="ytProxyUrlInp" className="sb-label">
                  آدرس ریلی اختصاصی Cloudflare Worker (اختیاری — برای پخش بدون VPN)
                </label>
                <input
                  id="ytProxyUrlInp"
                  dir="ltr"
                  value={proxyDraft}
                  onChange={(e) => setProxyDraft(e.target.value)}
                  placeholder="https://your-yt-relay.workers.dev"
                  className="sb-field font-tnum"
                />
              </div>
              <div className="md:col-span-2">
                <button
                  type="button"
                  onClick={() => {
                    updateSettings({ ytProxyUrl: proxyDraft.trim() });
                    addToast(proxyDraft.trim() ? "آدرس ریلی بدون فیلتر ذخیره شد." : "ریلی اختصاصی پاک شد.");
                  }}
                  className="w-full h-10 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold transition"
                >
                  ذخیره
                </button>
              </div>
            </div>
            <p className="text-[11px] text-ink-3 leading-6">
              با دیپلوی اسکریپت رایگان <code className="px-1.5 py-0.5 rounded bg-surface-2" dir="ltr">cloudflare-worker/yt-proxy.js</code> روی کلودفلر (راهنما در <code className="px-1.5 py-0.5 rounded bg-surface-2" dir="ltr">YOUTUBE_PROXY_SETUP.md</code>)، حتی کاربران بدون VPN هم می‌توانند ویدیو، صدا و پلی‌لیست‌های یوتیوب را روان پخش کنند.
            </p>
          </div>
        )}

        {/* Search / Smart Link Paste Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            runSearchOrImport(query);
          }}
          className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
        >
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-ink-3 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="جستجو در یوتیوب یا چسباندن لینک ویدیو / پلی‌لیست یوتیوب (watch?v=... یا playlist?list=...)..."
              className="sb-field h-11 pr-10 text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={searching}
            className="h-11 px-5 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-sm font-bold inline-flex items-center justify-center gap-2 shrink-0 transition disabled:opacity-60"
          >
            {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            <span>{searching ? "در حال بررسی..." : "جستجو / پخش"}</span>
          </button>
        </form>

        {/* Tabs & Curated Chips */}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="inline-flex items-center bg-surface-2 border border-line rounded-xl p-1 gap-0.5">
            {(
              [
                ["explore", "اکسپلور و جستجو", Compass],
                ["playlists", `پلی‌لیست‌های من (${toFaDigits(data.playlists.length)})`, ListMusic],
                ["history", `تاریخچه (${toFaDigits(data.youtubeHistory.length)})`, History],
              ] as Array<[YtTab, string, React.FC<{ className?: string }>]>
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={clsx(
                  "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs transition font-tnum",
                  tab === id ? "bg-surface text-ink-1 font-bold shadow-xs" : "text-ink-2 hover:text-ink-1"
                )}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          {tab === "explore" && (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-ink-3">افزودن سریع به:</span>
              <select
                value={targetAddPlId}
                onChange={(e) => setTargetAddPlId(e.target.value)}
                className="sb-field-sm w-auto min-w-[160px]"
              >
                {data.playlists.map((pl) => (
                  <option key={pl.id} value={pl.id}>{pl.title}</option>
                ))}
              </select>
            </div>
          )}
        </div>
      </section>

      {/* Active Cinema Stage + Study Notes + Queue */}
      {mp.activeItem && (
        <section className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          <div className="xl:col-span-8 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-ink-1 truncate">{mp.activeItem.title}</h3>
                {mp.activeItem.channel && (
                  <div className="text-xs text-ink-3 truncate">{mp.activeItem.channel}</div>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setRoute("focus")}
                  className="h-8 px-3 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1 inline-flex items-center gap-1.5"
                >
                  <Timer className="w-3.5 h-3.5 text-accent" />
                  <span>ادامه در اتاق تمرکز</span>
                </button>
                <button
                  type="button"
                  title="بستن پخش‌کننده"
                  onClick={stopMediaPlayer}
                  className="w-8 h-8 rounded-xl bg-surface-2 hover:bg-danger-soft text-ink-2 hover:text-danger inline-flex items-center justify-center"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <SmartMediaPlayer item={mp.activeItem} onCaptureTimestamp={handleTimestampNote} />
          </div>

          {/* Right Panel: Study Notes + Active Playlist Queue */}
          <div className="xl:col-span-4 flex flex-col gap-4">
            {/* Timestamped Study Notes */}
            <div className="rounded-2xl surface-card p-4 flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <h4 className="flex items-center gap-1.5 text-xs font-bold text-ink-1">
                  <NotebookPen className="w-4 h-4 text-accent" />
                  <span>یادداشت هم‌زمان روی این ویدیو</span>
                </h4>
                <button
                  type="button"
                  onClick={handleSendNotesToSecondBrain}
                  className="h-7 px-2.5 rounded-lg bg-accent-soft text-accent text-[11px] font-bold hover:brightness-110 inline-flex items-center gap-1"
                >
                  <BookMarked className="w-3 h-3" />
                  <span>ارسال به یادداشت‌ها</span>
                </button>
              </div>
              <textarea
                rows={5}
                value={mp.activeItem.notes || ""}
                onChange={(e) => updateMediaItemNotes(mp.activePlaylistId, mp.activeItem!.id, e.target.value)}
                placeholder="نکات کلیدی این ویدیو را اینجا بنویسید..."
                className="sb-textarea text-xs resize-y"
              />
            </div>

            {/* Active Queue */}
            {activeQueuePlaylist && activeQueuePlaylist.items.length > 0 && (
              <div className="rounded-2xl surface-card p-4 flex flex-col gap-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-ink-1 truncate">
                    صف پخش: {activeQueuePlaylist.title}
                  </h4>
                  <span className="text-[11px] text-ink-3 font-tnum">
                    {toFaDigits(activeQueuePlaylist.items.length)} مورد
                  </span>
                </div>
                <div className="flex flex-col gap-1.5 max-h-60 overflow-y-auto">
                  {activeQueuePlaylist.items.map((it) => {
                    const isNow = mp.activeItem?.id === it.id;
                    return (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => playMediaItem(it, activeQueuePlaylist.id)}
                        className={clsx(
                          "w-full flex items-center gap-2.5 p-2 rounded-xl border text-right transition",
                          isNow ? "bg-accent-soft border-accent-border" : "bg-app border-line hover:border-line-strong"
                        )}
                      >
                        <Play className={clsx("w-3.5 h-3.5 shrink-0", isNow ? "text-accent" : "text-ink-3")} />
                        <div className="min-w-0 flex-1">
                          <div className={clsx("text-xs font-bold truncate", isNow ? "text-accent" : "text-ink-1")}>
                            {it.title}
                          </div>
                          {it.durationSec ? (
                            <div className="text-[10.5px] text-ink-3 font-tnum">{formatDuration(it.durationSec)}</div>
                          ) : null}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* TAB 1: EXPLORE & SEARCH */}
      {tab === "explore" && (
        <section className="flex flex-col gap-4">
          {/* Curated Distraction-Free Discovery Topics */}
          <div className="flex items-center flex-wrap gap-2">
            {CURATED_EXPLORE_TOPICS.map((topic) => (
              <button
                key={topic.label}
                type="button"
                onClick={() => {
                  setQuery(topic.query);
                  runSearchOrImport(topic.query);
                }}
                className="h-8 px-3.5 rounded-full bg-surface border border-line hover:border-accent-border hover:text-accent text-xs font-bold text-ink-2 transition"
              >
                {topic.label}
              </button>
            ))}
          </div>

          {results.length > 0 ? (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between text-xs text-ink-3">
                <span>نتایج جستجو ({toFaDigits(results.length)} ویدیو)</span>
                {searchVia && (
                  <span>
                    منبع: {searchVia === "worker" ? "ریلی اختصاصی بدون فیلتر" : "ریلی آزاد یوتیوب"}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {results.map((r) => {
                  const justAdded = addedFeedbackId === r.videoId;
                  return (
                    <div
                      key={r.videoId}
                      className="rounded-2xl surface-card overflow-hidden flex flex-col hover:border-line-strong transition group"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          playMediaItem(
                            {
                              id: uid("mi"),
                              kind: "youtube",
                              title: r.title,
                              channel: r.channel,
                              durationSec: r.durationSec,
                              videoId: r.videoId,
                              url: `https://www.youtube.com/watch?v=${r.videoId}`,
                              thumbnail: r.thumbnail,
                              addedAt: Date.now(),
                              updatedAt: Date.now(),
                            },
                            null
                          )
                        }
                        className="relative aspect-video bg-black/80 overflow-hidden text-right"
                      >
                        <img
                          src={r.thumbnail}
                          alt={r.title}
                          loading="lazy"
                          className="w-full h-full object-cover group-hover:scale-[1.03] transition duration-300"
                        />
                        <span className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition flex items-center justify-center">
                          <span className="w-11 h-11 rounded-full bg-accent text-accent-fg opacity-0 group-hover:opacity-100 scale-90 group-hover:scale-100 transition flex items-center justify-center shadow-lg">
                            <Play className="w-5 h-5" />
                          </span>
                        </span>
                        {r.durationSec > 0 && (
                          <span className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded-md bg-black/80 text-white text-[10.5px] font-tnum font-bold" dir="ltr">
                            {formatDuration(r.durationSec)}
                          </span>
                        )}
                      </button>

                      <div className="p-3.5 flex-1 flex flex-col gap-2">
                        <h4 className="text-xs font-bold text-ink-1 line-clamp-2 leading-5">{r.title}</h4>
                        <div className="text-[11px] text-ink-3 truncate mt-auto">{r.channel || "YouTube"}</div>
                        <div className="flex items-center gap-1.5 pt-2 border-t border-line">
                          <button
                            type="button"
                            onClick={() =>
                              playMediaItem(
                                {
                                  id: uid("mi"),
                                  kind: "youtube",
                                  title: r.title,
                                  channel: r.channel,
                                  durationSec: r.durationSec,
                                  videoId: r.videoId,
                                  url: `https://www.youtube.com/watch?v=${r.videoId}`,
                                  thumbnail: r.thumbnail,
                                  addedAt: Date.now(),
                                  updatedAt: Date.now(),
                                },
                                null
                              )
                            }
                            className="flex-1 h-8 rounded-lg bg-accent hover:bg-accent-hover text-accent-fg text-[11px] font-bold inline-flex items-center justify-center gap-1"
                          >
                            <Play className="w-3 h-3" />
                            <span>پخش</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleAddSearchResultToPlaylist(r)}
                            className={clsx(
                              "h-8 px-2.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 transition",
                              justAdded
                                ? "bg-ok-soft border-ok-border text-ok"
                                : "bg-surface-2 hover:bg-elevated border-line text-ink-1"
                            )}
                          >
                            {justAdded ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                            <span>{justAdded ? "اضافه شد" : "پلی‌لیست"}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="rounded-3xl surface-card py-14 px-6 text-center flex flex-col items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-accent-soft text-accent flex items-center justify-center">
                <Compass className="w-6 h-6" />
              </div>
              <div className="text-sm font-bold text-ink-1">اکسپلور بدون الگوریتم حواس‌پرت‌کن</div>
              <p className="text-xs text-ink-2 max-w-md leading-6">
                یک موضوع را در کادر بالا جستجو کنید، روی یکی از برچسب‌های پیشنهادی کلیک کنید، یا لینک هر ویدیو و پلی‌لیست یوتیوب را مستقیماً بچسبانید.
              </p>
            </div>
          )}
        </section>
      )}

      {/* TAB 2: MY PLAYLISTS (YouTube + Local Audio/Video + Direct URLs) */}
      {tab === "playlists" && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Playlists Sidebar List */}
          <div className="lg:col-span-4 rounded-2xl surface-card p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-ink-1">پلی‌لیست‌های شما</h3>
              <button
                type="button"
                onClick={() => setShowNewPlForm((v) => !v)}
                className="inline-flex items-center gap-1 h-8 px-3 rounded-xl bg-accent text-accent-fg text-xs font-bold"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>جدید</span>
              </button>
            </div>

            {showNewPlForm && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newPlTitle.trim()) return;
                  const id = createPlaylist({
                    title: newPlTitle.trim(),
                    category: newPlCat.trim() || "عمومی",
                    color: newPlColor,
                  });
                  setSelectedPlaylistId(id);
                  setNewPlTitle("");
                  setShowNewPlForm(false);
                }}
                className="p-3 rounded-xl bg-app border border-line flex flex-col gap-2.5"
              >
                <input
                  autoFocus
                  value={newPlTitle}
                  onChange={(e) => setNewPlTitle(e.target.value)}
                  placeholder="نام پلی‌لیست..."
                  className="sb-field-sm"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={newPlCat}
                    onChange={(e) => setNewPlCat(e.target.value)}
                    placeholder="دسته‌بندی..."
                    className="sb-field-sm"
                  />
                  <select
                    value={newPlColor}
                    onChange={(e) => setNewPlColor(e.target.value)}
                    className="sb-field-sm"
                  >
                    {COLOR_SWATCHES.map((c) => (
                      <option key={c.value} value={c.value}>{c.label}</option>
                    ))}
                  </select>
                </div>
                <div className="flex justify-end gap-1.5">
                  <button type="button" onClick={() => setShowNewPlForm(false)} className="h-8 px-3 text-xs text-ink-2">
                    انصراف
                  </button>
                  <button type="submit" className="h-8 px-3.5 rounded-lg bg-accent text-accent-fg text-xs font-bold">
                    ایجاد
                  </button>
                </div>
              </form>
            )}

            <div className="flex flex-col gap-1.5">
              {data.playlists.map((pl) => {
                const active = selectedPlaylist?.id === pl.id;
                return (
                  <div
                    key={pl.id}
                    className={clsx(
                      "flex items-center justify-between gap-2 p-3 rounded-xl border transition cursor-pointer",
                      active ? "bg-accent-soft border-accent-border" : "bg-app border-line hover:border-line-strong"
                    )}
                    onClick={() => setSelectedPlaylistId(pl.id)}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: pl.color }} />
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-ink-1 truncate">{pl.title}</div>
                        <div className="text-[11px] text-ink-3 font-tnum">
                          {pl.category} · {toFaDigits(pl.items.length)} مورد
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      title="حذف پلی‌لیست"
                      onClick={(e) => {
                        e.stopPropagation();
                        deletePlaylist(pl.id);
                      }}
                      className="w-7 h-7 rounded-lg text-danger hover:bg-danger-soft inline-flex items-center justify-center shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Selected Playlist Content */}
          <div className="lg:col-span-8 rounded-2xl surface-card p-5 flex flex-col gap-4">
            {selectedPlaylist ? (
              <>
                <div className="flex items-center justify-between flex-wrap gap-3 pb-3 border-b border-line">
                  <div>
                    <h3 className="text-base font-bold text-ink-1">{selectedPlaylist.title}</h3>
                    <p className="text-xs text-ink-3 mt-0.5 font-tnum">
                      {selectedPlaylist.category} · {toFaDigits(selectedPlaylist.items.length)} آهنگ و ویدیو
                    </p>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    {selectedPlaylist.items.length > 0 && (
                      <button
                        type="button"
                        onClick={() => playMediaItem(selectedPlaylist.items[0], selectedPlaylist.id)}
                        className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>پخش همه</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => fileRef.current?.click()}
                      className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>آپلود آهنگ / ویدیو محلی</span>
                    </button>
                    <input
                      ref={fileRef}
                      type="file"
                      accept="audio/*,video/*"
                      multiple
                      onChange={handleUploadLocalToSelected}
                      className="hidden"
                    />
                  </div>
                </div>

                {selectedPlaylist.items.length > 0 ? (
                  <div className="flex flex-col gap-2">
                    {selectedPlaylist.items.map((it, idx) => {
                      const isNow = mp.activeItem?.id === it.id;
                      return (
                        <div
                          key={it.id}
                          className={clsx(
                            "flex items-center justify-between gap-3 p-3 rounded-xl border transition",
                            isNow ? "bg-accent-soft border-accent-border" : "bg-app border-line hover:border-line-strong"
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => playMediaItem(it, selectedPlaylist.id)}
                            className="flex items-center gap-3 min-w-0 flex-1 text-right"
                          >
                            {it.thumbnail ? (
                              <img src={it.thumbnail} alt="" className="w-16 h-10 rounded-lg object-cover border border-line shrink-0" />
                            ) : (
                              <div className="w-12 h-10 rounded-lg bg-surface border border-line text-ink-2 flex items-center justify-center shrink-0">
                                {it.kind === "youtube" ? (
                                  <Youtube className="w-4 h-4 text-danger" />
                                ) : it.kind === "local-video" || it.kind === "video-url" ? (
                                  <Film className="w-4 h-4 text-info" />
                                ) : (
                                  <Music className="w-4 h-4 text-accent" />
                                )}
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <div className={clsx("text-xs font-bold truncate", isNow ? "text-accent" : "text-ink-1")}>
                                {it.title}
                              </div>
                              <div className="text-[11px] text-ink-3 flex items-center gap-1.5 mt-0.5">
                                <span className="truncate">{it.channel || "رسانه"}</span>
                                {it.durationSec ? (
                                  <>
                                    <span>·</span>
                                    <span className="font-tnum">{formatDuration(it.durationSec)}</span>
                                  </>
                                ) : null}
                              </div>
                            </div>
                          </button>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => moveMediaItem(selectedPlaylist.id, it.id, "up")}
                              className="w-7 h-7 rounded-lg text-ink-3 hover:text-ink-1 hover:bg-surface-2 disabled:opacity-25 inline-flex items-center justify-center"
                            >
                              <ChevronUp className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === selectedPlaylist.items.length - 1}
                              onClick={() => moveMediaItem(selectedPlaylist.id, it.id, "down")}
                              className="w-7 h-7 rounded-lg text-ink-3 hover:text-ink-1 hover:bg-surface-2 disabled:opacity-25 inline-flex items-center justify-center"
                            >
                              <ChevronDown className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => removeMediaItemFromPlaylist(selectedPlaylist.id, it.id)}
                              className="w-7 h-7 rounded-lg text-danger hover:bg-danger-soft inline-flex items-center justify-center"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="py-12 text-center text-ink-3 flex flex-col items-center gap-2">
                    <ListMusic className="w-8 h-8 opacity-40" />
                    <div className="text-xs">هنوز موردی در این پلی‌لیست اضافه نشده است.</div>
                    <div className="text-[11px]">از کادر بالای صفحه لینک یوتیوب بگذارید یا فایل‌های آهنگ/ویدیو آپلود کنید.</div>
                  </div>
                )}
              </>
            ) : (
              <div className="py-12 text-center text-xs text-ink-3">یک پلی‌لیست انتخاب کنید یا بسازید.</div>
            )}
          </div>
        </section>
      )}

      {/* TAB 3: WATCH HISTORY */}
      {tab === "history" && (
        <section className="rounded-2xl surface-card p-5 flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-ink-1">ویدیوها و رسانه‌های اخیر</h3>
            {data.youtubeHistory.length > 0 && (
              <button
                type="button"
                onClick={clearYouTubeHistory}
                className="h-8 px-3 rounded-xl bg-danger-soft text-danger text-xs font-bold"
              >
                پاکسازی تاریخچه
              </button>
            )}
          </div>

          {data.youtubeHistory.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {data.youtubeHistory.map((it) => (
                <button
                  key={`${it.id}-${it.updatedAt}`}
                  type="button"
                  onClick={() => playMediaItem(it, null)}
                  className="flex items-center gap-3 p-3 rounded-xl bg-app border border-line hover:border-line-strong text-right transition"
                >
                  {it.thumbnail ? (
                    <img src={it.thumbnail} alt="" className="w-16 h-10 rounded-lg object-cover border border-line shrink-0" />
                  ) : (
                    <div className="w-14 h-10 rounded-lg bg-surface border border-line flex items-center justify-center shrink-0">
                      <Youtube className="w-4 h-4 text-danger" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-ink-1 truncate">{it.title}</div>
                    <div className="text-[11px] text-ink-3 truncate mt-0.5">{it.channel || "YouTube"}</div>
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <div className="py-10 text-center text-xs text-ink-3">هنوز ویدیویی پخش نکرده‌اید.</div>
          )}
        </section>
      )}
    </div>
  );
};
