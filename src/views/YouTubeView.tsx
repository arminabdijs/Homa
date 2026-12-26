import React, { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Bell,
  BellRing,
  BookmarkCheck,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Flame,
  Heart,
  History,
  Home,
  ListMusic,
  ListVideo,
  Loader2,
  MessageSquare,
  Pin,
  Play,
  Plus,
  RefreshCw,
  Search,
  Shield,
  SlidersHorizontal,
  ThumbsUp,
  Tv,
  Users,
  X,
  Youtube,
} from "lucide-react";
import clsx from "clsx";
import type { MediaItem, YouTubeEngineMode } from "../types/planner";
import {
  fetchSearchSuggestions,
  fetchTrendingVideos,
  fetchYouTubeChannel,
  fetchYouTubeComments,
  fetchYouTubePlaylistItems,
  fetchYouTubeVideoMeta,
  formatCompactCount,
  formatDuration,
  getEffectiveProxyUrl,
  getThumbnailUrl,
  parseYouTubeInput,
  searchYouTubeFull,
  videoCardToMediaItem,
  YOUTUBE_CATEGORIES,
  YOUTUBE_REGIONS,
  type ResolvedYouTubeStream,
  type YouTubeChannelCard,
  type YouTubeChannelPage,
  type YouTubeComment,
  type YouTubePlaylistCard,
  type YouTubeSearchFilter,
  type YouTubeVideoCard,
} from "../lib/youtube";
import { toFaDigits } from "../lib/jalali";
import { usePlannerStore } from "../store/usePlannerStore";
import { SmartMediaPlayer } from "../components/media/SmartMediaPlayer";

type YtPage = "home" | "search" | "watch" | "channel" | "subscriptions" | "watchLater" | "history";

export const YouTubeView: React.FC = () => {
  const data = usePlannerStore((s) => s.data);
  const mp = usePlannerStore((s) => s.mediaPlayer);
  const updateSettings = usePlannerStore((s) => s.updateSettings);
  const addMediaItemsToPlaylist = usePlannerStore((s) => s.addMediaItemsToPlaylist);
  const toggleYouTubeSubscription = usePlannerStore((s) => s.toggleYouTubeSubscription);
  const toggleWatchLater = usePlannerStore((s) => s.toggleWatchLater);
  const clearYouTubeHistory = usePlannerStore((s) => s.clearYouTubeHistory);
  const playMediaItem = usePlannerStore((s) => s.playMediaItem);
  const addToast = usePlannerStore((s) => s.addToast);

  // Navigation & View Mode
  const [page, setPage] = useState<YtPage>("home");
  const [region, setRegion] = useState<string>(() => localStorage.getItem("sb_yt_region") || "US");
  const [activeCategory, setActiveCategory] = useState<string>("all");

  // Search & Autocomplete
  const [query, setQuery] = useState("");
  const [searchFilter, setSearchFilter] = useState<YouTubeSearchFilter>("all");
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const searchBoxRef = useRef<HTMLDivElement>(null);

  // Feed / Search Results
  const [loadingFeed, setLoadingFeed] = useState(false);
  const [feedVideos, setFeedVideos] = useState<YouTubeVideoCard[]>([]);
  const [searchChannels, setSearchChannels] = useState<YouTubeChannelCard[]>([]);
  const [searchPlaylists, setSearchPlaylists] = useState<YouTubePlaylistCard[]>([]);
  const [feedError, setFeedError] = useState("");

  // Watch Page State (real YouTube metadata, description, comments, related, YouTube playlist queue)
  const [watchItem, setWatchItem] = useState<MediaItem | null>(() =>
    mp.activeItem?.kind === "youtube" ? mp.activeItem : null
  );
  const [watchDetails, setWatchDetails] = useState<ResolvedYouTubeStream | null>(null);
  const [comments, setComments] = useState<YouTubeComment[]>([]);
  const [commentsDisabled, setCommentsDisabled] = useState(false);
  const [loadingComments, setLoadingComments] = useState(false);
  const [descExpanded, setDescExpanded] = useState(false);
  const [autoplayNext, setAutoplayNext] = useState(true);
  const [ytQueue, setYtQueue] = useState<{ title: string; items: MediaItem[] } | null>(null);
  const [showSendToFocus, setShowSendToFocus] = useState(false);

  // Channel Page State
  const [channelData, setChannelData] = useState<YouTubeChannelPage | null>(null);
  const [loadingChannel, setLoadingChannel] = useState(false);

  // Subscriptions Feed
  const [subsFeed, setSubsFeed] = useState<YouTubeVideoCard[]>([]);
  const [loadingSubs, setLoadingSubs] = useState(false);

  // Relay Engine Settings Drawer
  const [showEnginePanel, setShowEnginePanel] = useState(false);
  const [proxyDraft, setProxyDraft] = useState(() => data.settings.ytProxyUrl || "");

  const effectiveProxy = getEffectiveProxyUrl(data.settings.ytProxyUrl);

  // Close autocomplete dropdown on outside click
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  // Debounced live autocomplete suggestions
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2 || parseYouTubeInput(trimmed)) {
      setSuggestions([]);
      return;
    }
    const id = window.setTimeout(async () => {
      const list = await fetchSearchSuggestions(trimmed, data.settings.ytProxyUrl);
      setSuggestions(list);
    }, 260);
    return () => window.clearTimeout(id);
  }, [query, data.settings.ytProxyUrl]);

  // Load real YouTube Home / Category Feed automatically on mount & category/region change!
  const loadHomeCategory = async (catId: string, reg: string) => {
    setActiveCategory(catId);
    setFeedError("");
    setLoadingFeed(true);
    setSearchChannels([]);
    setSearchPlaylists([]);
    try {
      const cat = YOUTUBE_CATEGORIES.find((c) => c.id === catId);
      if (!cat || !cat.query) {
        const res = await fetchTrendingVideos(reg, data.settings.ytProxyUrl);
        if (res.items.length > 0) {
          setFeedVideos(res.items);
        } else {
          // Graceful fallback to global popular search if trending endpoint returned empty
          const fb = await searchYouTubeFull("trending music tech 2026", "videos", data.settings.ytProxyUrl);
          setFeedVideos(fb.items);
          if (!fb.items.length) setFeedError("ارتباط با ریلی یوتیوب برقرار نشد. از «تنظیمات پخش» وضعیت ریلی را بررسی کنید.");
        }
      } else {
        const res = await searchYouTubeFull(cat.query, "videos", data.settings.ytProxyUrl);
        setFeedVideos(res.items);
        if (!res.items.length) setFeedError("نتیجه‌ای از سرور یوتیوب دریافت نشد.");
      }
    } finally {
      setLoadingFeed(false);
    }
  };

  useEffect(() => {
    loadHomeCategory("all", region);
  }, [region, data.settings.ytProxyUrl]);

  // Load real comments whenever active watched videoId changes
  useEffect(() => {
    const vid = watchItem?.videoId;
    if (page !== "watch" || !vid) return;
    let cancelled = false;
    setLoadingComments(true);
    setComments([]);
    setCommentsDisabled(false);
    setDescExpanded(false);
    fetchYouTubeComments(vid, data.settings.ytProxyUrl)
      .then((res) => {
        if (cancelled) return;
        setComments(res.comments);
        setCommentsDisabled(res.disabled);
      })
      .finally(() => {
        if (!cancelled) setLoadingComments(false);
      });
    return () => { cancelled = true; };
  }, [page, watchItem?.videoId, data.settings.ytProxyUrl]);

  // Load Subscriptions videos when opening Subscriptions tab
  useEffect(() => {
    if (page !== "subscriptions" || !data.youtubeSubscriptions.length) return;
    let cancelled = false;
    setLoadingSubs(true);
    Promise.allSettled(
      data.youtubeSubscriptions.slice(0, 6).map((sub) => fetchYouTubeChannel(sub.channelId, data.settings.ytProxyUrl))
    )
      .then((settled) => {
        if (cancelled) return;
        const allVids: YouTubeVideoCard[] = [];
        for (const r of settled) {
          if (r.status === "fulfilled" && r.value?.videos) {
            allVids.push(...r.value.videos.slice(0, 6));
          }
        }
        setSubsFeed(allVids);
      })
      .finally(() => {
        if (!cancelled) setLoadingSubs(false);
      });
    return () => { cancelled = true; };
  }, [page, data.youtubeSubscriptions, data.settings.ytProxyUrl]);

  const openWatchVideo = (item: MediaItem, keepQueue = false) => {
    if (!keepQueue) setYtQueue(null);
    setWatchDetails(null);
    setWatchItem(item);
    playMediaItem(item, null, { audioOnly: false });
    setPage("watch");
    setShowSendToFocus(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const openWatchFromCard = (v: YouTubeVideoCard) => {
    openWatchVideo(videoCardToMediaItem(v, data.settings.ytProxyUrl), false);
  };

  const openChannel = async (channelId?: string) => {
    if (!channelId) return;
    setPage("channel");
    setLoadingChannel(true);
    setChannelData(null);
    try {
      const ch = await fetchYouTubeChannel(channelId, data.settings.ytProxyUrl);
      if (ch) setChannelData(ch);
      else addToast("اطلاعات این کانال دریافت نشد.", { type: "warn" });
    } finally {
      setLoadingChannel(false);
    }
  };

  const openYouTubePlaylist = async (playlistId: string, fallbackTitle?: string) => {
    setLoadingFeed(true);
    try {
      const pl = await fetchYouTubePlaylistItems(playlistId, data.settings.ytProxyUrl);
      if (pl && pl.items.length > 0) {
        setYtQueue({ title: pl.title || fallbackTitle || "پلی‌لیست یوتیوب", items: pl.items });
        openWatchVideo(pl.items[0], true);
      } else {
        addToast("امکان باز کردن این پلی‌لیست وجود نداشت.", { type: "warn" });
      }
    } finally {
      setLoadingFeed(false);
    }
  };

  const runSearch = async (rawQ: string, filterOverride?: YouTubeSearchFilter) => {
    const clean = rawQ.trim();
    if (!clean) return;
    setShowSuggestions(false);
    const activeFilter = filterOverride || searchFilter;

    // Direct YouTube video / playlist link pasted in YouTube search bar
    const parsed = parseYouTubeInput(clean);
    if (parsed?.playlistId && !parsed.videoId) {
      await openYouTubePlaylist(parsed.playlistId);
      return;
    }
    if (parsed?.videoId) {
      setLoadingFeed(true);
      try {
        const meta = await fetchYouTubeVideoMeta(parsed.videoId, data.settings.ytProxyUrl);
        openWatchVideo(
          {
            id: `yt_${parsed.videoId}`,
            kind: "youtube",
            title: meta.title,
            channel: meta.channel,
            durationSec: meta.durationSec,
            videoId: parsed.videoId,
            playlistId: parsed.playlistId,
            url: parsed.canonicalUrl,
            thumbnail: meta.thumbnail || getThumbnailUrl(parsed.videoId, data.settings.ytProxyUrl),
            addedAt: Date.now(),
            updatedAt: Date.now(),
          },
          false
        );
      } finally {
        setLoadingFeed(false);
      }
      return;
    }

    setPage("search");
    setLoadingFeed(true);
    setFeedError("");
    try {
      const res = await searchYouTubeFull(clean, activeFilter, data.settings.ytProxyUrl);
      setFeedVideos(res.items);
      setSearchChannels(res.channels);
      setSearchPlaylists(res.playlists);
      if (!res.items.length && !res.channels.length && !res.playlists.length) {
        setFeedError("نتیجه‌ای پیدا نشد. عبارت دیگری امتحان کنید.");
      }
    } finally {
      setLoadingFeed(false);
    }
  };

  const handleVideoEnded = () => {
    // 1. If watching a YouTube playlist queue, advance inside queue
    if (ytQueue && watchItem) {
      const idx = ytQueue.items.findIndex((x) => x.videoId === watchItem.videoId);
      if (idx >= 0 && idx + 1 < ytQueue.items.length) {
        openWatchVideo(ytQueue.items[idx + 1], true);
        return;
      }
    }
    // 2. Otherwise autoplay first related video if Autoplay is enabled
    if (autoplayNext && watchDetails?.related && watchDetails.related.length > 0) {
      openWatchFromCard(watchDetails.related[0]);
    }
  };

  const isWatchLater = (vid?: string) =>
    Boolean(vid && data.youtubeWatchLater.some((x) => x.videoId === vid));

  const isSubscribed = (cid?: string) =>
    Boolean(cid && data.youtubeSubscriptions.some((c) => c.channelId === cid));

  const sendToFocusPlaylist = (playlistId: string, item: MediaItem) => {
    addMediaItemsToPlaylist(playlistId, [item]);
    setShowSendToFocus(false);
    addToast("به پلی‌لیست اتاق تمرکز اضافه شد.");
  };

  const renderVideoCard = (v: YouTubeVideoCard) => {
    const savedWL = isWatchLater(v.videoId);
    return (
      <div key={v.videoId} className="group flex flex-col gap-2.5">
        {/* 16:9 YouTube Thumbnail */}
        <div className="relative aspect-video rounded-2xl overflow-hidden bg-surface-2 border border-line">
          <button
            type="button"
            onClick={() => openWatchFromCard(v)}
            className="w-full h-full block text-right"
          >
            <img
              src={v.thumbnail || getThumbnailUrl(v.videoId, data.settings.ytProxyUrl)}
              alt={v.title}
              loading="lazy"
              className="w-full h-full object-cover group-hover:scale-[1.03] transition duration-300"
            />
          </button>

          {/* Duration or LIVE badge */}
          {v.isLive || v.durationSec === -1 ? (
            <span className="pointer-events-none absolute bottom-2 left-2 px-1.5 py-0.5 rounded-md bg-red-600 text-white text-[10px] font-bold">
              زنده LIVE
            </span>
          ) : v.durationSec > 0 ? (
            <span
              className="pointer-events-none absolute bottom-2 left-2 px-1.5 py-0.5 rounded-md bg-black/85 text-white text-[11px] font-tnum font-bold"
              dir="ltr"
            >
              {formatDuration(v.durationSec)}
            </span>
          ) : null}

          {/* Quick Hover Actions (Watch Later + Send to Focus Room) */}
          <div className="absolute top-2 left-2 flex flex-col gap-1.5 opacity-0 group-hover:opacity-100 transition">
            <button
              type="button"
              title={savedWL ? "حذف از تماشای بعدی" : "تماشای بعدی"}
              onClick={(e) => {
                e.stopPropagation();
                toggleWatchLater(videoCardToMediaItem(v, data.settings.ytProxyUrl));
              }}
              className={clsx(
                "w-8 h-8 rounded-lg backdrop-blur-md flex items-center justify-center transition",
                savedWL ? "bg-accent text-accent-fg" : "bg-black/75 text-white hover:bg-black"
              )}
            >
              {savedWL ? <BookmarkCheck className="w-4 h-4" /> : <Clock className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Video Info Row (Avatar + Title + Channel + Views/Time) */}
        <div className="flex items-start gap-2.5 px-0.5">
          <button
            type="button"
            disabled={!v.channelId}
            onClick={() => openChannel(v.channelId)}
            title={v.channel}
            className="w-9 h-9 rounded-full bg-surface-2 border border-line overflow-hidden flex items-center justify-center shrink-0 mt-0.5 text-xs font-bold text-ink-2 hover:opacity-90"
          >
            {v.channelAvatar ? (
              <img src={v.channelAvatar} alt="" loading="lazy" className="w-full h-full object-cover" />
            ) : (
              (v.channel || "Y").charAt(0).toUpperCase()
            )}
          </button>

          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={() => openWatchFromCard(v)}
              className="text-right text-[13px] font-bold text-ink-1 hover:text-accent line-clamp-2 leading-5 transition"
            >
              {v.title}
            </button>

            <button
              type="button"
              disabled={!v.channelId}
              onClick={() => openChannel(v.channelId)}
              className="mt-1 flex items-center gap-1 text-xs text-ink-2 hover:text-ink-1 truncate max-w-full"
            >
              <span className="truncate">{v.channel || "YouTube"}</span>
              {v.channelVerified && <CheckCircle2 className="w-3.5 h-3.5 text-ink-3 shrink-0" />}
            </button>

            <div className="flex items-center gap-1.5 text-[11px] text-ink-3 mt-0.5 font-tnum truncate">
              {v.views ? <span>{formatCompactCount(v.views)} بازدید</span> : null}
              {v.views && v.uploadedText ? <span>·</span> : null}
              {v.uploadedText ? <span className="truncate">{v.uploadedText}</span> : null}
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="max-w-[1440px] mx-auto flex flex-col gap-4">
      {/* =========================================================
          YOUTUBE TOP BAR (Search + Autocomplete + Navigation)
         ========================================================= */}
      <header className="rounded-2xl surface-card p-3.5 sm:p-4 flex flex-col gap-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Brand + Main YouTube Tabs */}
          <div className="flex items-center justify-between lg:justify-start gap-3 flex-wrap">
            <button
              type="button"
              onClick={() => {
                setPage("home");
                if (activeCategory !== "all") loadHomeCategory("all", region);
              }}
              className="flex items-center gap-2 shrink-0"
            >
              <span className="w-9 h-9 rounded-xl bg-red-600 text-white flex items-center justify-center shadow-sm">
                <Youtube className="w-5 h-5" />
              </span>
              <span className="text-base font-bold text-ink-1 tracking-tight">YouTube</span>
            </button>

            <nav className="inline-flex items-center bg-surface-2 border border-line rounded-xl p-1 gap-0.5 flex-wrap">
              {(
                [
                  ["home", "صفحه اصلی", Home],
                  ["subscriptions", `اشتراک‌ها (${toFaDigits(data.youtubeSubscriptions.length)})`, Tv],
                  ["watchLater", `تماشای بعدی (${toFaDigits(data.youtubeWatchLater.length)})`, Clock],
                  ["history", "تاریخچه", History],
                ] as Array<[YtPage, string, React.FC<{ className?: string }>]>
              ).map(([id, label, Icon]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setPage(id)}
                  className={clsx(
                    "inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs transition font-tnum",
                    page === id
                      ? "bg-surface text-ink-1 font-bold shadow-xs"
                      : "text-ink-2 hover:text-ink-1"
                  )}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{label}</span>
                </button>
              ))}
            </nav>
          </div>

          {/* Search Box with Live Autocomplete + Region + Engine Settings */}
          <div className="flex items-center gap-2 flex-1 lg:max-w-xl">
            <div ref={searchBoxRef} className="relative flex-1 min-w-0">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  runSearch(query);
                }}
                className="flex items-center"
              >
                <div className="relative flex-1 min-w-0">
                  <input
                    value={query}
                    onFocus={() => suggestions.length > 0 && setShowSuggestions(true)}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setShowSuggestions(true);
                    }}
                    placeholder="جستجو در کل یوتیوب یا چسباندن لینک..."
                    className="sb-field rounded-l-none pl-8 pr-3.5"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => {
                        setQuery("");
                        setSuggestions([]);
                      }}
                      className="absolute left-2 top-1/2 -translate-y-1/2 text-ink-3 hover:text-ink-1"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <button
                  type="submit"
                  aria-label="جستجو"
                  className="h-10 px-4 rounded-l-xl bg-surface-2 hover:bg-elevated border border-r-0 border-line text-ink-1 inline-flex items-center justify-center shrink-0 transition"
                >
                  <Search className="w-4 h-4" />
                </button>
              </form>

              {/* Live Autocomplete Dropdown */}
              {showSuggestions && suggestions.length > 0 && (
                <div className="absolute top-11 inset-x-0 z-50 rounded-2xl elevated-card py-1.5 overflow-hidden animate-fade">
                  {suggestions.map((sug) => (
                    <button
                      key={sug}
                      type="button"
                      onClick={() => {
                        setQuery(sug);
                        runSearch(sug);
                      }}
                      className="w-full px-3.5 py-2 text-right text-xs text-ink-1 hover:bg-surface-2 flex items-center gap-2.5 transition"
                    >
                      <Search className="w-3.5 h-3.5 text-ink-3 shrink-0" />
                      <span className="truncate">{sug}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <select
              aria-label="منطقه ترند یوتیوب"
              value={region}
              onChange={(e) => {
                setRegion(e.target.value);
                localStorage.setItem("sb_yt_region", e.target.value);
              }}
              className="sb-field w-auto min-w-[105px] shrink-0 text-xs"
            >
              {YOUTUBE_REGIONS.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              title="تنظیمات ریلی بدون فیلتر"
              onClick={() => setShowEnginePanel((v) => !v)}
              className={clsx(
                "w-10 h-10 rounded-xl border inline-flex items-center justify-center shrink-0 transition",
                showEnginePanel
                  ? "bg-accent-soft border-accent-border text-accent"
                  : effectiveProxy
                  ? "bg-ok-soft border-ok-border text-ok"
                  : "bg-surface-2 border-line text-ink-2 hover:text-ink-1"
              )}
            >
              <SlidersHorizontal className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Collapsible Relay / Proxy Settings */}
        {showEnginePanel && (
          <div className="p-4 rounded-2xl bg-app border border-line flex flex-col gap-3 animate-fade">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-ink-1 flex items-center gap-1.5">
                <Shield className="w-4 h-4 text-ok" />
                <span>تنظیمات اتصال و ریلی بدون فیلتر یوتیوب</span>
              </span>
              <span className="text-[11px] text-ok font-bold">
                {effectiveProxy ? "متصل به ریلی کلودفلر" : "ریلی عمومی آزاد"}
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-4">
                <label className="sb-label">حالت موتور پخش</label>
                <select
                  value={data.settings.ytMode || "auto"}
                  onChange={(e) => updateSettings({ ytMode: e.target.value as YouTubeEngineMode })}
                  className="sb-field"
                >
                  <option value="auto">خودکار (ریلی کلودفلر ← ریلی آزاد ← مستقیم)</option>
                  <option value="proxy">فقط پروکسی بدون فیلتر</option>
                  <option value="direct">فقط Embed مستقیم یوتیوب</option>
                </select>
              </div>
              <div className="md:col-span-6">
                <label className="sb-label">آدرس Cloudflare Worker اختصاصی</label>
                <input
                  dir="ltr"
                  value={proxyDraft}
                  onChange={(e) => setProxyDraft(e.target.value)}
                  placeholder={effectiveProxy || "https://second-brain-yt.arminabdijs.workers.dev"}
                  className="sb-field font-tnum"
                />
              </div>
              <div className="md:col-span-2">
                <button
                  type="button"
                  onClick={() => {
                    updateSettings({ ytProxyUrl: proxyDraft.trim() });
                    addToast("تنظیمات ریلی یوتیوب ذخیره شد.");
                  }}
                  className="w-full h-10 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold"
                >
                  ذخیره
                </button>
              </div>
            </div>
          </div>
        )}

        {/* YouTube Category Chips Bar (Home Page) */}
        {page === "home" && (
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {YOUTUBE_CATEGORIES.map((cat) => {
              const active = activeCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => loadHomeCategory(cat.id, region)}
                  className={clsx(
                    "h-8 px-3.5 rounded-full text-xs font-bold whitespace-nowrap border transition shrink-0",
                    active
                      ? "bg-ink-1 text-app border-ink-1"
                      : "bg-surface-2 text-ink-2 border-line hover:bg-elevated hover:text-ink-1"
                  )}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>
        )}

        {/* Search Filter Pills (Search Page) */}
        {page === "search" && (
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-1.5 flex-wrap">
              {(
                [
                  ["all", "همه"],
                  ["videos", "ویدیوها"],
                  ["channels", "کانال‌ها"],
                  ["playlists", "پلی‌لیست‌ها"],
                ] as Array<[YouTubeSearchFilter, string]>
              ).map(([f, label]) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => {
                    setSearchFilter(f);
                    if (query.trim()) runSearch(query, f);
                  }}
                  className={clsx(
                    "h-8 px-3.5 rounded-full text-xs font-bold border transition",
                    searchFilter === f
                      ? "bg-ink-1 text-app border-ink-1"
                      : "bg-surface-2 text-ink-2 border-line hover:text-ink-1"
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setPage("home")}
              className="text-xs text-ink-3 hover:text-ink-1 inline-flex items-center gap-1"
            >
              <ArrowRight className="w-3.5 h-3.5" />
              <span>بازگشت به صفحه اصلی</span>
            </button>
          </div>
        )}
      </header>

      {/* =========================================================
          PAGE 1: AUTHENTIC YOUTUBE WATCH PAGE (2-Column YouTube Layout)
         ========================================================= */}
      {page === "watch" && watchItem && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Primary Column (Player + Title + Channel/Subscribe + Actions + Description + Comments) */}
          <div className="xl:col-span-8 flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setPage(query.trim() ? "search" : "home")}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1"
              >
                <ArrowRight className="w-3.5 h-3.5" />
                <span>بازگشت به ویدیوها</span>
              </button>
            </div>

            <SmartMediaPlayer
              item={watchItem}
              onResolvedStream={(st) => setWatchDetails(st)}
              onEndedOverride={handleVideoEnded}
            />

            {/* Video Title */}
            <h1 className="text-lg sm:text-xl font-bold text-ink-1 leading-snug px-1">
              {watchDetails?.title || watchItem.title}
            </h1>

            {/* Channel Info + Subscribe + Action Pills */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-1">
              {/* Channel + Subscribe */}
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  disabled={!watchDetails?.channelId}
                  onClick={() => openChannel(watchDetails?.channelId)}
                  className="w-10 h-10 rounded-full bg-surface-2 border border-line overflow-hidden flex items-center justify-center font-bold text-sm text-ink-2 shrink-0"
                >
                  {watchDetails?.channelAvatar ? (
                    <img src={watchDetails.channelAvatar} alt="" className="w-full h-full object-cover" />
                  ) : (
                    (watchDetails?.channel || watchItem.channel || "Y").charAt(0).toUpperCase()
                  )}
                </button>
                <div className="min-w-0">
                  <button
                    type="button"
                    disabled={!watchDetails?.channelId}
                    onClick={() => openChannel(watchDetails?.channelId)}
                    className="flex items-center gap-1 text-sm font-bold text-ink-1 hover:text-accent truncate"
                  >
                    <span className="truncate">{watchDetails?.channel || watchItem.channel || "YouTube"}</span>
                    {watchDetails?.channelVerified && <CheckCircle2 className="w-4 h-4 text-ink-3 shrink-0" />}
                  </button>
                  {watchDetails?.subscriberCount ? (
                    <div className="text-[11px] text-ink-3 font-tnum">
                      {formatCompactCount(watchDetails.subscriberCount)} مشترک
                    </div>
                  ) : null}
                </div>

                {watchDetails?.channelId && (
                  <button
                    type="button"
                    onClick={() =>
                      toggleYouTubeSubscription({
                        channelId: watchDetails.channelId!,
                        name: watchDetails.channel || watchItem.channel || "کانال یوتیوب",
                        avatar: watchDetails.channelAvatar,
                        verified: watchDetails.channelVerified,
                      })
                    }
                    className={clsx(
                      "h-9 px-4 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition shrink-0 mr-1",
                      isSubscribed(watchDetails.channelId)
                        ? "bg-surface-2 border border-line text-ink-1 hover:bg-elevated"
                        : "bg-ink-1 text-app hover:opacity-90"
                    )}
                  >
                    {isSubscribed(watchDetails.channelId) ? (
                      <>
                        <BellRing className="w-3.5 h-3.5 text-accent" />
                        <span>عضو هستید</span>
                      </>
                    ) : (
                      <>
                        <Bell className="w-3.5 h-3.5" />
                        <span>عضویت</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              {/* Action Buttons (Likes, Watch Later, Send to Focus Room Playlist, Copy Link) */}
              <div className="flex items-center gap-2 flex-wrap relative">
                {watchDetails?.likes ? (
                  <span className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full bg-surface-2 border border-line text-xs font-bold font-tnum text-ink-1">
                    <ThumbsUp className="w-3.5 h-3.5 text-ink-2" />
                    <span>{formatCompactCount(watchDetails.likes)}</span>
                  </span>
                ) : null}

                <button
                  type="button"
                  onClick={() => toggleWatchLater(watchItem)}
                  className={clsx(
                    "inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full border text-xs font-bold transition",
                    isWatchLater(watchItem.videoId)
                      ? "bg-accent-soft border-accent-border text-accent"
                      : "bg-surface-2 hover:bg-elevated border-line text-ink-1"
                  )}
                >
                  {isWatchLater(watchItem.videoId) ? (
                    <BookmarkCheck className="w-3.5 h-3.5" />
                  ) : (
                    <Clock className="w-3.5 h-3.5" />
                  )}
                  <span>تماشای بعدی</span>
                </button>

                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowSendToFocus((v) => !v)}
                    className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1 transition"
                  >
                    <ListMusic className="w-3.5 h-3.5 text-accent" />
                    <span>افزودن به تمرکز</span>
                  </button>

                  {showSendToFocus && (
                    <div className="absolute left-0 top-11 z-40 w-56 rounded-2xl elevated-card p-2 flex flex-col gap-1 animate-pop">
                      <div className="px-2.5 py-1 text-[11px] font-bold text-ink-3">انتخاب پلی‌لیست اتاق تمرکز</div>
                      {data.playlists.map((pl) => (
                        <button
                          key={pl.id}
                          type="button"
                          onClick={() => sendToFocusPlaylist(pl.id, watchItem)}
                          className="w-full px-2.5 py-2 rounded-xl text-right text-xs text-ink-1 hover:bg-surface-2 flex items-center justify-between gap-2"
                        >
                          <span className="truncate">{pl.title}</span>
                          <Plus className="w-3.5 h-3.5 text-accent shrink-0" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {watchItem.url && (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(watchItem.url || "");
                      addToast("لینک ویدیو کپی شد.");
                    }}
                    className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>کپی لینک</span>
                  </button>
                )}
              </div>
            </div>

            {/* Expandable YouTube Description Box */}
            <div className="rounded-2xl bg-surface-2/80 border border-line p-4 text-xs leading-6 text-ink-1">
              <div className="flex items-center flex-wrap gap-2 font-bold text-ink-1 mb-1.5 font-tnum">
                {watchDetails?.views ? <span>{formatCompactCount(watchDetails.views)} بازدید</span> : null}
                {watchDetails?.uploadDate ? <span>· {watchDetails.uploadDate}</span> : null}
              </div>
              {watchDetails?.description ? (
                <>
                  <div
                    className={clsx(
                      "text-ink-2 whitespace-pre-wrap break-words",
                      !descExpanded && "line-clamp-3"
                    )}
                    dangerouslySetInnerHTML={{
                      __html: watchDetails.description
                        .replace(/<script[\s\S]*?<\/script>/gi, "")
                        .replace(/<[^>]+>/g, " ")
                        .trim(),
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setDescExpanded((v) => !v)}
                    className="mt-2 text-xs font-bold text-ink-1 hover:text-accent"
                  >
                    {descExpanded ? "نمایش کمتر" : "نمایش بیشتر..."}
                  </button>
                </>
              ) : (
                <div className="text-ink-3">توضیحات این ویدیو در حال بارگذاری یا بدون متن است.</div>
              )}
            </div>

            {/* Real YouTube Comments Section */}
            <section className="rounded-2xl surface-card p-5 flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-2 text-sm font-bold text-ink-1">
                  <MessageSquare className="w-4 h-4 text-ink-2" />
                  <span>نظرات ({toFaDigits(comments.length)})</span>
                </h3>
              </div>

              {loadingComments ? (
                <div className="py-6 flex items-center justify-center gap-2 text-xs text-ink-3">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>در حال بارگذاری نظرات...</span>
                </div>
              ) : commentsDisabled ? (
                <div className="py-6 text-center text-xs text-ink-3">نظرات برای این ویدیو غیرفعال شده است.</div>
              ) : comments.length > 0 ? (
                <div className="flex flex-col gap-4">
                  {comments.map((c) => (
                    <div key={c.id} className="flex items-start gap-3">
                      <div className="w-9 h-9 rounded-full bg-surface-2 border border-line overflow-hidden flex items-center justify-center text-xs font-bold text-ink-2 shrink-0">
                        {c.avatar ? (
                          <img src={c.avatar} alt="" loading="lazy" className="w-full h-full object-cover" />
                        ) : (
                          c.author.charAt(0).toUpperCase()
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center flex-wrap gap-1.5 text-xs">
                          <span className="font-bold text-ink-1">{c.author}</span>
                          {c.verified && <CheckCircle2 className="w-3.5 h-3.5 text-accent" />}
                          {c.pinned && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-surface-2 text-[10px] text-ink-3">
                              <Pin className="w-2.5 h-2.5" />
                              سنجاق‌شده
                            </span>
                          )}
                          <span className="text-[11px] text-ink-3">{c.time}</span>
                        </div>
                        <p className="text-xs text-ink-2 leading-6 mt-1 whitespace-pre-wrap break-words">
                          {c.text.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")}
                        </p>
                        <div className="flex items-center gap-3 mt-1.5 text-[11px] text-ink-3 font-tnum">
                          <span className="inline-flex items-center gap-1">
                            <ThumbsUp className="w-3 h-3" />
                            {c.likes > 0 ? formatCompactCount(c.likes) : "۰"}
                          </span>
                          {c.hearted && <Heart className="w-3.5 h-3.5 text-danger fill-danger" />}
                          {c.replyCount ? <span>{toFaDigits(c.replyCount)} پاسخ</span> : null}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="py-6 text-center text-xs text-ink-3">نظری برای نمایش دریافت نشد.</div>
              )}
            </section>
          </div>

          {/* Right Sidebar Column: YouTube Playlist Queue (if active) + Related Up-Next Videos */}
          <aside className="xl:col-span-4 flex flex-col gap-4">
            {ytQueue && ytQueue.items.length > 0 && (
              <div className="rounded-2xl surface-card p-3.5 flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-line">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-ink-1 truncate">{ytQueue.title}</div>
                    <div className="text-[11px] text-ink-3 font-tnum">{toFaDigits(ytQueue.items.length)} ویدیو</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setYtQueue(null)}
                    className="w-7 h-7 rounded-lg text-ink-3 hover:text-ink-1 hover:bg-surface-2 inline-flex items-center justify-center"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="flex flex-col gap-1.5 max-h-72 overflow-y-auto">
                  {ytQueue.items.map((it, idx) => {
                    const isNow = watchItem.videoId === it.videoId;
                    return (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => openWatchVideo(it, true)}
                        className={clsx(
                          "w-full flex items-center gap-2.5 p-2 rounded-xl border text-right transition",
                          isNow ? "bg-accent-soft border-accent-border" : "bg-app border-line hover:border-line-strong"
                        )}
                      >
                        <span className="text-[11px] font-tnum text-ink-3 w-5 text-center shrink-0">
                          {isNow ? <Play className="w-3.5 h-3.5 text-accent mx-auto" /> : toFaDigits(idx + 1)}
                        </span>
                        <img
                          src={it.thumbnail || getThumbnailUrl(it.videoId || "", data.settings.ytProxyUrl)}
                          alt=""
                          className="w-16 h-10 rounded-lg object-cover border border-line shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className={clsx("text-xs font-bold line-clamp-2 leading-4", isNow ? "text-accent" : "text-ink-1")}>
                            {it.title}
                          </div>
                          <div className="text-[10.5px] text-ink-3 truncate mt-0.5">{it.channel}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Up Next / Related Videos */}
            <div className="rounded-2xl surface-card p-3.5 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-ink-1">ویدیوهای پیشنهادی</h3>
                <label className="inline-flex items-center gap-1.5 text-[11px] text-ink-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoplayNext}
                    onChange={(e) => setAutoplayNext(e.target.checked)}
                    className="accent-blue-500"
                  />
                  <span>پخش خودکار بعدی</span>
                </label>
              </div>

              {watchDetails?.related && watchDetails.related.length > 0 ? (
                <div className="flex flex-col gap-2.5">
                  {watchDetails.related.map((rv) => (
                    <button
                      key={rv.videoId}
                      type="button"
                      onClick={() => openWatchFromCard(rv)}
                      className="group w-full flex items-start gap-2.5 text-right rounded-xl p-1.5 hover:bg-surface-2 transition"
                    >
                      <div className="relative w-36 aspect-video rounded-xl overflow-hidden bg-surface-2 border border-line shrink-0">
                        <img
                          src={rv.thumbnail || getThumbnailUrl(rv.videoId, data.settings.ytProxyUrl)}
                          alt={rv.title}
                          loading="lazy"
                          className="w-full h-full object-cover group-hover:scale-[1.03] transition"
                        />
                        {rv.durationSec > 0 && (
                          <span className="absolute bottom-1 left-1 px-1 py-0.5 rounded bg-black/85 text-white text-[10px] font-tnum font-bold" dir="ltr">
                            {formatDuration(rv.durationSec)}
                          </span>
                        )}
                      </div>
                      <div className="min-w-0 flex-1 py-0.5">
                        <div className="text-xs font-bold text-ink-1 line-clamp-2 leading-4 group-hover:text-accent">
                          {rv.title}
                        </div>
                        <div className="text-[11px] text-ink-2 truncate mt-1">{rv.channel}</div>
                        <div className="text-[10.5px] text-ink-3 font-tnum mt-0.5 truncate">
                          {rv.views ? `${formatCompactCount(rv.views)} بازدید` : ""}
                          {rv.views && rv.uploadedText ? " · " : ""}
                          {rv.uploadedText || ""}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="py-8 text-center text-xs text-ink-3">
                  در حال دریافت ویدیوهای مرتبط...
                </div>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* =========================================================
          PAGE 2: YOUTUBE CHANNEL PAGE
         ========================================================= */}
      {page === "channel" && (
        <section className="flex flex-col gap-5">
          <button
            type="button"
            onClick={() => setPage("home")}
            className="self-start inline-flex items-center gap-1.5 h-8 px-3 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1"
          >
            <ArrowRight className="w-3.5 h-3.5" />
            <span>بازگشت</span>
          </button>

          {loadingChannel ? (
            <div className="py-16 flex items-center justify-center gap-2 text-xs text-ink-3">
              <Loader2 className="w-5 h-5 animate-spin text-accent" />
              <span>در حال بارگذاری کانال...</span>
            </div>
          ) : channelData ? (
            <>
              <div className="rounded-3xl surface-card overflow-hidden">
                {channelData.banner && (
                  <div className="h-32 sm:h-48 w-full bg-surface-2 overflow-hidden">
                    <img src={channelData.banner} alt="" className="w-full h-full object-cover" />
                  </div>
                )}
                <div className="p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-4 min-w-0">
                    <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-surface-2 border-2 border-line overflow-hidden flex items-center justify-center text-xl font-bold text-ink-2 shrink-0">
                      {channelData.avatar ? (
                        <img src={channelData.avatar} alt="" className="w-full h-full object-cover" />
                      ) : (
                        channelData.name.charAt(0).toUpperCase()
                      )}
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-lg sm:text-xl font-bold text-ink-1 flex items-center gap-1.5">
                        <span className="truncate">{channelData.name}</span>
                        {channelData.verified && <CheckCircle2 className="w-4 h-4 text-accent shrink-0" />}
                      </h2>
                      <div className="text-xs text-ink-3 mt-1 font-tnum">
                        {channelData.subscriberCount ? `${formatCompactCount(channelData.subscriberCount)} مشترک` : ""}
                        {channelData.videos.length ? ` · ${toFaDigits(channelData.videos.length)} ویدیوی اخیر` : ""}
                      </div>
                      {channelData.description && (
                        <p className="text-xs text-ink-2 line-clamp-2 mt-1.5 max-w-2xl">{channelData.description}</p>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      toggleYouTubeSubscription({
                        channelId: channelData.channelId,
                        name: channelData.name,
                        avatar: channelData.avatar,
                        verified: channelData.verified,
                      })
                    }
                    className={clsx(
                      "h-10 px-5 rounded-full text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 transition",
                      isSubscribed(channelData.channelId)
                        ? "bg-surface-2 border border-line text-ink-1 hover:bg-elevated"
                        : "bg-ink-1 text-app hover:opacity-90"
                    )}
                  >
                    {isSubscribed(channelData.channelId) ? (
                      <>
                        <Check className="w-4 h-4 text-ok" />
                        <span>عضو هستید</span>
                      </>
                    ) : (
                      <>
                        <Bell className="w-4 h-4" />
                        <span>عضویت در کانال</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-6">
                {channelData.videos.map((v) => renderVideoCard(v))}
              </div>
            </>
          ) : (
            <div className="py-12 text-center text-xs text-ink-3">کانال مورد نظر بارگذاری نشد.</div>
          )}
        </section>
      )}

      {/* =========================================================
          PAGE 3: HOME FEED & FULL SEARCH RESULTS
         ========================================================= */}
      {(page === "home" || page === "search") && (
        <section className="flex flex-col gap-5">
          {loadingFeed ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {Array.from({ length: 12 }).map((_, i) => (
                <div key={i} className="flex flex-col gap-2.5 animate-pulse">
                  <div className="aspect-video rounded-2xl bg-surface-2" />
                  <div className="flex gap-2.5">
                    <div className="w-9 h-9 rounded-full bg-surface-2 shrink-0" />
                    <div className="flex-1 flex flex-col gap-1.5">
                      <div className="h-3.5 rounded bg-surface-2 w-11/12" />
                      <div className="h-3 rounded bg-surface-2 w-7/12" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : feedError ? (
            <div className="rounded-3xl surface-card py-12 px-6 text-center flex flex-col items-center gap-3">
              <Flame className="w-8 h-8 text-warn" />
              <div className="text-sm font-bold text-ink-1">{feedError}</div>
              <button
                type="button"
                onClick={() => (page === "search" ? runSearch(query) : loadHomeCategory(activeCategory, region))}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-accent text-accent-fg text-xs font-bold"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>تلاش مجدد</span>
              </button>
            </div>
          ) : (
            <>
              {/* Matching Channels (when searching) */}
              {page === "search" && searchChannels.length > 0 && (
                <div className="flex flex-col gap-2.5">
                  <h3 className="text-xs font-bold text-ink-3 flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5" />
                    <span>کانال‌ها</span>
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {searchChannels.slice(0, 6).map((ch) => {
                      const subbed = isSubscribed(ch.channelId);
                      return (
                        <div
                          key={ch.channelId}
                          className="rounded-2xl surface-card p-3.5 flex items-center justify-between gap-3 hover:border-line-strong transition"
                        >
                          <button
                            type="button"
                            onClick={() => openChannel(ch.channelId)}
                            className="flex items-center gap-3 min-w-0 flex-1 text-right"
                          >
                            <div className="w-12 h-12 rounded-full bg-surface-2 border border-line overflow-hidden flex items-center justify-center font-bold text-ink-2 shrink-0">
                              {ch.avatar ? (
                                <img src={ch.avatar} alt="" className="w-full h-full object-cover" />
                              ) : (
                                ch.name.charAt(0).toUpperCase()
                              )}
                            </div>
                            <div className="min-w-0">
                              <div className="text-sm font-bold text-ink-1 flex items-center gap-1 truncate">
                                <span className="truncate">{ch.name}</span>
                                {ch.verified && <CheckCircle2 className="w-3.5 h-3.5 text-accent shrink-0" />}
                              </div>
                              <div className="text-[11px] text-ink-3 font-tnum mt-0.5">
                                {ch.subscribers ? `${formatCompactCount(ch.subscribers)} مشترک` : ""}
                                {ch.videosCount ? ` · ${toFaDigits(ch.videosCount)} ویدیو` : ""}
                              </div>
                            </div>
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              toggleYouTubeSubscription({
                                channelId: ch.channelId,
                                name: ch.name,
                                avatar: ch.avatar,
                                verified: ch.verified,
                              })
                            }
                            className={clsx(
                              "h-8 px-3.5 rounded-full text-xs font-bold shrink-0 transition",
                              subbed ? "bg-surface-2 border border-line text-ink-1" : "bg-ink-1 text-app"
                            )}
                          >
                            {subbed ? "عضو هستید" : "عضویت"}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Matching YouTube Playlists (when searching) */}
              {page === "search" && searchPlaylists.length > 0 && (
                <div className="flex flex-col gap-2.5">
                  <h3 className="text-xs font-bold text-ink-3 flex items-center gap-1.5">
                    <ListVideo className="w-3.5 h-3.5" />
                    <span>پلی‌لیست‌های یوتیوب</span>
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                    {searchPlaylists.slice(0, 8).map((pl) => (
                      <button
                        key={pl.playlistId}
                        type="button"
                        onClick={() => openYouTubePlaylist(pl.playlistId, pl.title)}
                        className="group rounded-2xl surface-card overflow-hidden text-right hover:border-line-strong transition flex flex-col"
                      >
                        <div className="relative aspect-video bg-surface-2 overflow-hidden">
                          {pl.thumbnail && (
                            <img src={pl.thumbnail} alt="" className="w-full h-full object-cover group-hover:scale-[1.03] transition" />
                          )}
                          <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded-md bg-black/85 text-white text-[10.5px] font-bold font-tnum inline-flex items-center gap-1">
                            <ListVideo className="w-3 h-3" />
                            <span>{pl.videosCount ? `${toFaDigits(pl.videosCount)} ویدیو` : "پلی‌لیست"}</span>
                          </span>
                        </div>
                        <div className="p-3">
                          <div className="text-xs font-bold text-ink-1 line-clamp-2">{pl.title}</div>
                          {pl.channel && <div className="text-[11px] text-ink-3 truncate mt-1">{pl.channel}</div>}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Main 4-Column YouTube Video Grid */}
              {feedVideos.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-6">
                  {feedVideos.map((v) => renderVideoCard(v))}
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* =========================================================
          PAGE 4: SUBSCRIPTIONS FEED
         ========================================================= */}
      {page === "subscriptions" && (
        <section className="flex flex-col gap-5">
          {data.youtubeSubscriptions.length > 0 ? (
            <>
              <div className="flex items-center gap-2.5 overflow-x-auto pb-1">
                {data.youtubeSubscriptions.map((sub) => (
                  <button
                    key={sub.channelId}
                    type="button"
                    onClick={() => openChannel(sub.channelId)}
                    className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface border border-line hover:border-line-strong shrink-0 transition"
                  >
                    <span className="w-6 h-6 rounded-full bg-surface-2 overflow-hidden flex items-center justify-center text-[11px] font-bold">
                      {sub.avatar ? (
                        <img src={sub.avatar} alt="" className="w-full h-full object-cover" />
                      ) : (
                        sub.name.charAt(0).toUpperCase()
                      )}
                    </span>
                    <span className="text-xs font-bold text-ink-1">{sub.name}</span>
                  </button>
                ))}
              </div>

              {loadingSubs ? (
                <div className="py-12 flex items-center justify-center gap-2 text-xs text-ink-3">
                  <Loader2 className="w-5 h-5 animate-spin text-accent" />
                  <span>در حال دریافت تازه‌ترین ویدیوهای کانال‌های شما...</span>
                </div>
              ) : subsFeed.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-6">
                  {subsFeed.map((v) => renderVideoCard(v))}
                </div>
              ) : (
                <div className="py-10 text-center text-xs text-ink-3">روی هر کانال کلیک کنید تا ویدیوهایش را ببینید.</div>
              )}
            </>
          ) : (
            <div className="rounded-3xl surface-card py-14 px-6 text-center flex flex-col items-center gap-2.5">
              <Tv className="w-8 h-8 text-ink-3" />
              <div className="text-sm font-bold text-ink-1">هنوز در هیچ کانالی عضو نشده‌اید</div>
              <p className="text-xs text-ink-3 max-w-sm">
                هنگام تماشای هر ویدیو یا جستجوی کانال، روی دکمه «عضویت» بزنید تا تازه‌ترین ویدیوهای آن کانال همیشه اینجا نمایش داده شوند.
              </p>
            </div>
          )}
        </section>
      )}

      {/* =========================================================
          PAGE 5: WATCH LATER
         ========================================================= */}
      {page === "watchLater" && (
        <section className="flex flex-col gap-4">
          {data.youtubeWatchLater.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-6">
              {data.youtubeWatchLater.map((it) =>
                renderVideoCard({
                  videoId: it.videoId || it.id,
                  title: it.title,
                  channel: it.channel || "YouTube",
                  durationSec: it.durationSec || 0,
                  thumbnail: it.thumbnail || getThumbnailUrl(it.videoId || "", data.settings.ytProxyUrl),
                })
              )}
            </div>
          ) : (
            <div className="rounded-3xl surface-card py-14 px-6 text-center flex flex-col items-center gap-2">
              <Clock className="w-8 h-8 text-ink-3" />
              <div className="text-sm font-bold text-ink-1">فهرست تماشای بعدی خالی است</div>
              <p className="text-xs text-ink-3">روی آیکون ساعت هر ویدیو بزنید تا برای تماشای بعدی ذخیره شود.</p>
            </div>
          )}
        </section>
      )}

      {/* =========================================================
          PAGE 6: WATCH HISTORY
         ========================================================= */}
      {page === "history" && (
        <section className="flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-ink-1">تاریخچه تماشا ({toFaDigits(data.youtubeHistory.length)})</h3>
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
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-6">
              {data.youtubeHistory.map((it) =>
                renderVideoCard({
                  videoId: it.videoId || it.id,
                  title: it.title,
                  channel: it.channel || "YouTube",
                  durationSec: it.durationSec || 0,
                  thumbnail: it.thumbnail || getThumbnailUrl(it.videoId || "", data.settings.ytProxyUrl),
                })
              )}
            </div>
          ) : (
            <div className="rounded-3xl surface-card py-14 px-6 text-center flex flex-col items-center gap-2">
              <History className="w-8 h-8 text-ink-3" />
              <div className="text-sm font-bold text-ink-1">هنوز ویدیویی تماشا نکرده‌اید</div>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
