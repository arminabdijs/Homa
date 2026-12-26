import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Bell,
  BellRing,
  BookmarkCheck,
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  EyeOff,
  FileDown,
  Filter,
  Flame,
  Heart,
  History,
  Home,
  Info,
  Link2,
  ListMusic,
  ListPlus,
  ListVideo,
  Loader2,
  MessageSquare,
  Pin,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Search,
  ShieldCheck,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  StickyNote,
  ThumbsUp,
  Trash2,
  Tv,
  Upload,
  Users,
  Video,
  X,
  Youtube,
  Zap,
} from "lucide-react";
import clsx from "clsx";
import type { MediaItem, YouTubeEngineMode } from "../types/planner";
import {
  fetchSearchSuggestions,
  fetchTrendingVideos,
  fetchWatchDetails,
  fetchYouTubeChannel,
  fetchYouTubeComments,
  fetchYouTubePlaylistItems,
  fetchYouTubeVideoMeta,
  formatCompactCount,
  formatDuration,
  formatRelativeTimeFa,
  formatVideosCountFa,
  getEffectiveProxyUrl,
  getThumbnailUrl,
  parseGoogleTakeoutWatchHistory,
  parseYouTubeInput,
  prefetchWatchDetails,
  searchYouTubeFull,
  videoCardToMediaItem,
  YOUTUBE_CATEGORIES,
  YOUTUBE_REGIONS,
  type ResolvedYouTubeStream,
  type YouTubeChannelCard,
  type YouTubeChannelPage,
  type YouTubeChannelSort,
  type YouTubeChapter,
  type YouTubeComment,
  type YouTubePlaylistCard,
  type YouTubeSearchDuration,
  type YouTubeSearchFilter,
  type YouTubeSearchSort,
  type YouTubeSearchUpload,
  type YouTubeVideoCard,
  type YouTubeWatchMetadata,
} from "../lib/youtube";
import {
  buildRandomDiscoveryFeed,
  buildUniversalForYouFeed,
  buildUniversalPersonalizedChips,
  CURATED_INTEREST_TOPICS,
  hasUserPersonalSignals,
  type PersonalizedTopicChip,
} from "../lib/youtubeAccount";
import { toFaDigits } from "../lib/jalali";
import { usePlannerStore } from "../store/usePlannerStore";
import { SmartMediaPlayer } from "../components/media/SmartMediaPlayer";

type YtPage =
  | "home"
  | "search"
  | "watch"
  | "channel"
  | "subscriptions"
  | "liked"
  | "myPlaylists"
  | "watchLater"
  | "history";

type ChannelSubTab = "videos" | "playlists" | "shorts" | "live" | "about";

export const YouTubeView: React.FC = () => {
  const data = usePlannerStore((s) => s.data);
  const mp = usePlannerStore((s) => s.mediaPlayer);
  const universalUser = usePlannerStore((s) => s.universalUser);
  const googleProfile = usePlannerStore((s) => s.googleProfile);
  const setAuthModalOpen = usePlannerStore((s) => s.setAuthModalOpen);
  const updateSettings = usePlannerStore((s) => s.updateSettings);
  const addMediaItemsToPlaylist = usePlannerStore((s) => s.addMediaItemsToPlaylist);
  const toggleYouTubeSubscription = usePlannerStore((s) => s.toggleYouTubeSubscription);
  const toggleWatchLater = usePlannerStore((s) => s.toggleWatchLater);
  const toggleYouTubeLike = usePlannerStore((s) => s.toggleYouTubeLike);
  const toggleYouTubeInterest = usePlannerStore((s) => s.toggleYouTubeInterest);
  const toggleSavedYouTubePlaylist = usePlannerStore((s) => s.toggleSavedYouTubePlaylist);
  const importTakeoutHistory = usePlannerStore((s) => s.importTakeoutHistory);
  const addVideoTimestampNote = usePlannerStore((s) => s.addVideoTimestampNote);
  const deleteVideoTimestampNote = usePlannerStore((s) => s.deleteVideoTimestampNote);
  const exportVideoNotesToVault = usePlannerStore((s) => s.exportVideoNotesToVault);
  const clearYouTubeHistory = usePlannerStore((s) => s.clearYouTubeHistory);
  const playMediaItem = usePlannerStore((s) => s.playMediaItem);
  const addToast = usePlannerStore((s) => s.addToast);

  const [page, setPage] = useState<YtPage>("home");
  const [region, setRegion] = useState<string>(() => localStorage.getItem("sb_yt_region") || "US");
  const [activeChipId, setActiveChipId] = useState<string>("auto");
  const [randomTopics, setRandomTopics] = useState<string[]>([]);
  const [showTastePicker, setShowTastePicker] = useState(false);
  const [customInterestInput, setCustomInterestInput] = useState("");
  const [hideWatched, setHideWatched] = useState(false);
  const [importPlaylistUrl, setImportPlaylistUrl] = useState("");
  const [importingPlaylist, setImportingPlaylist] = useState(false);
  const takeoutInputRef = useRef<HTMLInputElement>(null);

  // Search & Advanced YouTube Filters
  const [query, setQuery] = useState("");
  const [searchFilter, setSearchFilter] = useState<YouTubeSearchFilter>("all");
  const [searchSort, setSearchSort] = useState<YouTubeSearchSort>("relevance");
  const [searchDuration, setSearchDuration] = useState<YouTubeSearchDuration>("any");
  const [searchUpload, setSearchUpload] = useState<YouTubeSearchUpload>("any");
  const [showSearchFilters, setShowSearchFilters] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const searchBoxRef = useRef<HTMLDivElement>(null);

  // Feed / Search Results
  const [loadingFeed, setLoadingFeed] = useState(false);
  const [feedVideos, setFeedVideos] = useState<YouTubeVideoCard[]>([]);
  const [searchChannels, setSearchChannels] = useState<YouTubeChannelCard[]>([]);
  const [searchPlaylists, setSearchPlaylists] = useState<YouTubePlaylistCard[]>([]);
  const [feedError, setFeedError] = useState("");
  const [searchContinuation, setSearchContinuation] = useState("");
  const [loadingMoreSearch, setLoadingMoreSearch] = useState(false);

  // Watch Page State (Cinema, Focus, Chapters, Timestamp Notes, Custom Queue)
  const [watchItem, setWatchItem] = useState<MediaItem | null>(() =>
    mp.activeItem?.kind === "youtube" ? mp.activeItem : null
  );
  const [watchMeta, setWatchMeta] = useState<YouTubeWatchMetadata | null>(null);
  const [watchStreamMeta, setWatchStreamMeta] = useState<ResolvedYouTubeStream | null>(null);
  const [loadingWatchMeta, setLoadingWatchMeta] = useState(false);
  const [comments, setComments] = useState<YouTubeComment[]>([]);
  const [commentsDisabled, setCommentsDisabled] = useState(false);
  const [loadingComments, setLoadingComments] = useState(false);
  const [commentsContinuation, setCommentsContinuation] = useState("");
  const [loadingMoreComments, setLoadingMoreComments] = useState(false);
  const [descExpanded, setDescExpanded] = useState(false);
  const [autoplayNext, setAutoplayNext] = useState(true);
  const [theaterMode, setTheaterMode] = useState(false);
  const [focusCinema, setFocusCinema] = useState(false);
  const [seekRequest, setSeekRequest] = useState<{ sec: number; nonce: number } | null>(null);
  const [noteText, setNoteText] = useState("");
  const [noteCapturedSec, setNoteCapturedSec] = useState<number | null>(null);
  const [ytQueue, setYtQueue] = useState<{ title: string; items: MediaItem[] } | null>(null);
  const [showSendToFocus, setShowSendToFocus] = useState(false);

  // Full Multi-Tab Channel Page State
  const [channelData, setChannelData] = useState<YouTubeChannelPage | null>(null);
  const [channelTab, setChannelTab] = useState<ChannelSubTab>("videos");
  const [channelSort, setChannelSort] = useState<YouTubeChannelSort>("latest");
  const [channelQuery, setChannelQuery] = useState("");
  const [channelSearchResults, setChannelSearchResults] = useState<YouTubeVideoCard[] | null>(null);
  const [loadingChannel, setLoadingChannel] = useState(false);
  const [loadingChannelTab, setLoadingChannelTab] = useState(false);
  const [loadingMoreChannel, setLoadingMoreChannel] = useState(false);

  // Subscriptions Feed
  const [subsFeed, setSubsFeed] = useState<YouTubeVideoCard[]>([]);
  const [loadingSubs, setLoadingSubs] = useState(false);
  const [subsRefreshTick, setSubsRefreshTick] = useState(0);

  // Relay Settings
  const [showEnginePanel, setShowEnginePanel] = useState(false);
  const [proxyDraft, setProxyDraft] = useState(() => data.settings.ytProxyUrl || "");

  const effectiveProxy = getEffectiveProxyUrl(data.settings.ytProxyUrl);
  const ytMode: YouTubeEngineMode = data.settings.ytMode || "direct";
  const activeAccountName = universalUser?.displayName || googleProfile?.name || data.settings.displayName || "";
  const watchProgressMap = data.youtubeWatchProgress || {};

  const tasteInput = useMemo(
    () => ({
      interests: data.youtubeInterests || [],
      subscriptions: data.youtubeSubscriptions || [],
      likedVideos: data.youtubeLikedVideos || [],
      history: data.youtubeHistory || [],
    }),
    [data.youtubeInterests, data.youtubeSubscriptions, data.youtubeLikedVideos, data.youtubeHistory]
  );

  const hasPersonalProfile = hasUserPersonalSignals(tasteInput);

  const personalizedChips = useMemo<PersonalizedTopicChip[]>(
    () => (hasPersonalProfile ? buildUniversalPersonalizedChips(tasteInput) : []),
    [hasPersonalProfile, tasteInput]
  );

  const isVideoWatched = (vid?: string) => {
    if (!vid) return false;
    const prog = watchProgressMap[vid];
    return Boolean(prog && (prog.completed || prog.progressSec > 10 || prog.fromYouTubeImport));
  };

  const getWatchPercent = (vid?: string): number => {
    if (!vid) return 0;
    const prog = watchProgressMap[vid];
    if (!prog) return 0;
    if (prog.completed || prog.fromYouTubeImport) return 100;
    if (prog.durationSec > 0 && prog.progressSec > 0) {
      return Math.min(100, Math.max(4, Math.round((prog.progressSec / prog.durationSec) * 100)));
    }
    return prog.progressSec > 10 ? 25 : 0;
  };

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

  // Debounced live autocomplete
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2 || parseYouTubeInput(trimmed)) {
      setSuggestions([]);
      return;
    }
    const id = window.setTimeout(async () => {
      const list = await fetchSearchSuggestions(trimmed, data.settings.ytProxyUrl);
      setSuggestions(list);
    }, 200);
    return () => window.clearTimeout(id);
  }, [query, data.settings.ytProxyUrl]);

  const loadRandomFeed = async (reg = region) => {
    setActiveChipId("random-discover");
    setFeedError("");
    setLoadingFeed(true);
    setSearchChannels([]);
    setSearchPlaylists([]);
    try {
      const res = await buildRandomDiscoveryFeed(reg, data.settings.ytProxyUrl);
      setRandomTopics(res.pickedTopics);
      setFeedVideos(res.items);
      if (!res.items.length) setFeedError("ارتباط با سرور یوتیوب برقرار نشد.");
    } finally {
      setLoadingFeed(false);
    }
  };

  const loadForYouFeed = async (reg = region) => {
    setActiveChipId("for-you");
    setFeedError("");
    setLoadingFeed(true);
    setSearchChannels([]);
    setSearchPlaylists([]);
    try {
      const items = await buildUniversalForYouFeed(tasteInput, reg, data.settings.ytProxyUrl);
      setFeedVideos(items);
      if (!items.length) setFeedError("ویدیویی برای نمایش دریافت نشد.");
    } finally {
      setLoadingFeed(false);
    }
  };

  const loadStandardCategory = async (catId: string, reg = region) => {
    setActiveChipId(catId);
    setFeedError("");
    setLoadingFeed(true);
    setSearchChannels([]);
    setSearchPlaylists([]);
    try {
      const cat = YOUTUBE_CATEGORIES.find((c) => c.id === catId);
      if (!cat || !cat.query) {
        const res = await fetchTrendingVideos(reg, data.settings.ytProxyUrl);
        setFeedVideos(res.items);
        if (!res.items.length) setFeedError("ارتباط با سرور یوتیوب برقرار نشد.");
      } else {
        const res = await searchYouTubeFull(cat.query, "videos", data.settings.ytProxyUrl);
        setFeedVideos(res.items);
        if (!res.items.length) setFeedError("نتیجه‌ای دریافت نشد.");
      }
    } finally {
      setLoadingFeed(false);
    }
  };

  const handleSelectPersonalizedChip = async (chip: PersonalizedTopicChip) => {
    setActiveChipId(chip.id);
    setFeedError("");
    setSearchChannels([]);
    setSearchPlaylists([]);

    if (chip.kind === "for-you") {
      await loadForYouFeed(region);
      return;
    }
    if (chip.kind === "liked") {
      setFeedVideos(
        data.youtubeLikedVideos.map((it) => ({
          videoId: it.videoId || it.id,
          title: it.title,
          channel: it.channel || "YouTube",
          durationSec: it.durationSec || 0,
          thumbnail: it.thumbnail || getThumbnailUrl(it.videoId || "", data.settings.ytProxyUrl),
        }))
      );
      return;
    }
    if (chip.kind === "trending") {
      await loadStandardCategory("all", region);
      setActiveChipId(chip.id);
      return;
    }

    setLoadingFeed(true);
    try {
      if (chip.kind === "subs-latest") {
        const settled = await Promise.allSettled(
          data.youtubeSubscriptions.slice(0, 8).map((s) =>
            fetchYouTubeChannel(s.channelId, data.settings.ytProxyUrl, { tab: "videos" })
          )
        );
        const vids: YouTubeVideoCard[] = [];
        const seen = new Set<string>();
        for (const r of settled) {
          if (r.status === "fulfilled" && r.value?.videos) {
            for (const v of r.value.videos.slice(0, 4)) {
              if (!seen.has(v.videoId)) { seen.add(v.videoId); vids.push(v); }
            }
          }
        }
        setFeedVideos(vids);
      } else if (chip.kind === "channel" && chip.channelId) {
        const ch = await fetchYouTubeChannel(chip.channelId, data.settings.ytProxyUrl, { tab: "videos" });
        setFeedVideos(ch?.videos || []);
      } else if (chip.kind === "query" && chip.query) {
        const res = await searchYouTubeFull(chip.query, "videos", data.settings.ytProxyUrl);
        setFeedVideos(res.items);
      }
    } finally {
      setLoadingFeed(false);
    }
  };

  // Boot Home
  useEffect(() => {
    if (hasPersonalProfile) loadForYouFeed(region);
    else loadRandomFeed(region);
  }, [region, data.settings.ytProxyUrl, hasPersonalProfile]);

  // Watch Page parallel metadata + comments loader (instant if hovered/prefetched!)
  useEffect(() => {
    const vid = watchItem?.videoId;
    if (page !== "watch" || !vid) return;
    let cancelled = false;

    setLoadingWatchMeta(true);
    setWatchMeta(null);
    setDescExpanded(false);
    setNoteCapturedSec(null);
    fetchWatchDetails(vid, data.settings.ytProxyUrl)
      .then((meta) => {
        if (!cancelled && meta) setWatchMeta(meta);
      })
      .finally(() => {
        if (!cancelled) setLoadingWatchMeta(false);
      });

    setLoadingComments(true);
    setComments([]);
    setCommentsDisabled(false);
    setCommentsContinuation("");
    fetchYouTubeComments(vid, data.settings.ytProxyUrl)
      .then((res) => {
        if (cancelled) return;
        setComments(res.comments);
        setCommentsDisabled(res.disabled);
        setCommentsContinuation(res.continuation || "");
      })
      .finally(() => {
        if (!cancelled) setLoadingComments(false);
      });

    return () => { cancelled = true; };
  }, [page, watchItem?.videoId, data.settings.ytProxyUrl]);

  // Subscriptions Feed (round-robin interleaved across ALL subscribed channels!)
  useEffect(() => {
    if (page !== "subscriptions" || !data.youtubeSubscriptions.length) return;
    let cancelled = false;
    setLoadingSubs(true);
    Promise.allSettled(
      data.youtubeSubscriptions.slice(0, 10).map((sub) =>
        fetchYouTubeChannel(sub.channelId, data.settings.ytProxyUrl, {
          tab: "videos",
          bypassCache: subsRefreshTick > 0,
        })
      )
    )
      .then((settled) => {
        if (cancelled) return;
        const buckets: YouTubeVideoCard[][] = [];
        for (const r of settled) {
          if (r.status === "fulfilled" && r.value?.videos?.length) {
            buckets.push(r.value.videos.slice(0, 8));
          }
        }
        const interleaved: YouTubeVideoCard[] = [];
        const seen = new Set<string>();
        const maxLen = Math.max(0, ...buckets.map((b) => b.length));
        for (let i = 0; i < maxLen; i++) {
          for (const b of buckets) {
            const v = b[i];
            if (v && !seen.has(v.videoId)) {
              seen.add(v.videoId);
              interleaved.push(v);
            }
          }
        }
        setSubsFeed(interleaved);
      })
      .finally(() => {
        if (!cancelled) setLoadingSubs(false);
      });
    return () => { cancelled = true; };
  }, [page, data.youtubeSubscriptions, data.settings.ytProxyUrl, subsRefreshTick]);

  const jumpToSecond = (sec: number) => {
    setSeekRequest({ sec: Math.max(0, Math.floor(sec)), nonce: Date.now() + Math.random() });
  };

  const openWatchVideo = (item: MediaItem, keepQueue = false) => {
    if (!keepQueue) setYtQueue(null);
    setWatchStreamMeta(null);
    setWatchItem(item);
    playMediaItem(item, null, { audioOnly: false });
    setPage("watch");
    setShowSendToFocus(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const openWatchFromCard = (v: YouTubeVideoCard) => {
    openWatchVideo(videoCardToMediaItem(v, data.settings.ytProxyUrl), false);
  };

  const addToUpNextQueue = (v: YouTubeVideoCard) => {
    const item = videoCardToMediaItem(v, data.settings.ytProxyUrl);
    setYtQueue((prev) => {
      const baseItems = prev?.items ? [...prev.items] : watchItem ? [watchItem] : [];
      if (baseItems.some((x) => x.videoId === item.videoId)) return prev;
      return { title: prev?.title || "صف پخش اختصاصی شما", items: [...baseItems, item] };
    });
    addToast(`«${v.title.slice(0, 32)}...» به صف پخش اضافه شد.`);
  };

  // FULL Multi-Tab YouTube Channel Opener (Loads Videos + Playlists + Shorts in parallel!)
  const openChannel = async (channelId?: string) => {
    if (!channelId) return;
    setPage("channel");
    setChannelTab("videos");
    setChannelSort("latest");
    setChannelQuery("");
    setChannelSearchResults(null);
    setLoadingChannel(true);
    setChannelData(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
    try {
      const ch = await fetchYouTubeChannel(channelId, data.settings.ytProxyUrl, { tab: "all", sort: "latest" });
      if (ch) setChannelData(ch);
      else addToast("اطلاعات این کانال دریافت نشد.", { type: "warn" });
    } finally {
      setLoadingChannel(false);
    }
  };

  const switchChannelTab = async (nextTab: ChannelSubTab) => {
    setChannelTab(nextTab);
    setChannelSearchResults(null);
    if (!channelData) return;

    // Fetch Live tab lazily on first click (Videos, Playlists & Shorts were already loaded in parallel!)
    if (nextTab === "live" && (!channelData.live || channelData.live.length === 0)) {
      setLoadingChannelTab(true);
      try {
        const res = await fetchYouTubeChannel(channelData.channelId, data.settings.ytProxyUrl, { tab: "live" });
        if (res?.live) setChannelData((prev) => (prev ? { ...prev, live: res.live, liveContinuation: res.liveContinuation || "" } : prev));
      } finally {
        setLoadingChannelTab(false);
      }
    } else if (nextTab === "playlists" && (!channelData.playlists || channelData.playlists.length === 0)) {
      setLoadingChannelTab(true);
      try {
        const res = await fetchYouTubeChannel(channelData.channelId, data.settings.ytProxyUrl, { tab: "playlists" });
        if (res?.playlists) setChannelData((prev) => (prev ? { ...prev, playlists: res.playlists, playlistsContinuation: res.playlistsContinuation || "" } : prev));
      } finally {
        setLoadingChannelTab(false);
      }
    } else if (nextTab === "shorts" && (!channelData.shorts || channelData.shorts.length === 0)) {
      setLoadingChannelTab(true);
      try {
        const res = await fetchYouTubeChannel(channelData.channelId, data.settings.ytProxyUrl, { tab: "shorts" });
        if (res?.shorts) setChannelData((prev) => (prev ? { ...prev, shorts: res.shorts, shortsContinuation: res.shortsContinuation || "" } : prev));
      } finally {
        setLoadingChannelTab(false);
      }
    }
  };

  const changeChannelSort = async (nextSort: YouTubeChannelSort) => {
    if (!channelData || nextSort === channelSort) return;
    setChannelSort(nextSort);
    setLoadingChannelTab(true);
    try {
      const res = await fetchYouTubeChannel(channelData.channelId, data.settings.ytProxyUrl, {
        tab: "videos",
        sort: nextSort,
      });
      if (res?.videos) setChannelData((prev) => (prev ? { ...prev, videos: res.videos, videosContinuation: res.videosContinuation || "" } : prev));
    } finally {
      setLoadingChannelTab(false);
    }
  };

  const runChannelSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!channelData) return;
    const clean = channelQuery.trim();
    if (!clean) {
      setChannelSearchResults(null);
      return;
    }
    setLoadingChannelTab(true);
    setChannelTab("videos");
    try {
      const res = await fetchYouTubeChannel(channelData.channelId, data.settings.ytProxyUrl, {
        tab: "search",
        q: clean,
      });
      setChannelSearchResults(res?.videos || []);
    } finally {
      setLoadingChannelTab(false);
    }
  };


  const loadMoreChannelItems = async () => {
    if (!channelData || loadingMoreChannel) return;
    const token =
      channelTab === "videos"
        ? channelData.videosContinuation
        : channelTab === "playlists"
        ? channelData.playlistsContinuation
        : channelTab === "shorts"
        ? channelData.shortsContinuation
        : channelTab === "live"
        ? channelData.liveContinuation
        : "";
    if (!token) return;
    setLoadingMoreChannel(true);
    try {
      const res = await fetchYouTubeChannel(channelData.channelId, data.settings.ytProxyUrl, {
        tab: channelTab === "about" ? "videos" : channelTab,
        continuation: token,
      });
      if (!res) return;
      setChannelData((prev) => {
        if (!prev) return prev;
        const nextCont = res.continuation || "";
        if (channelTab === "videos") {
          const seen = new Set(prev.videos.map((x) => x.videoId));
          const extra = (res.videos || []).filter((x) => !seen.has(x.videoId));
          return { ...prev, videos: [...prev.videos, ...extra], videosContinuation: nextCont };
        }
        if (channelTab === "playlists") {
          const seen = new Set((prev.playlists || []).map((x) => x.playlistId));
          const extra = (res.playlists || []).filter((x) => !seen.has(x.playlistId));
          return { ...prev, playlists: [...(prev.playlists || []), ...extra], playlistsContinuation: nextCont };
        }
        if (channelTab === "shorts") {
          const seen = new Set((prev.shorts || []).map((x) => x.videoId));
          const extra = (res.shorts || []).filter((x) => !seen.has(x.videoId));
          return { ...prev, shorts: [...(prev.shorts || []), ...extra], shortsContinuation: nextCont };
        }
        if (channelTab === "live") {
          const seen = new Set((prev.live || []).map((x) => x.videoId));
          const extra = (res.live || []).filter((x) => !seen.has(x.videoId));
          return { ...prev, live: [...(prev.live || []), ...extra], liveContinuation: nextCont };
        }
        return prev;
      });
    } finally {
      setLoadingMoreChannel(false);
    }
  };

  const loadMoreSearchItems = async () => {
    if (!searchContinuation || loadingMoreSearch) return;
    setLoadingMoreSearch(true);
    try {
      const res = await searchYouTubeFull(query, searchFilter, data.settings.ytProxyUrl, {
        sort: searchSort,
        duration: searchDuration,
        upload: searchUpload,
        continuation: searchContinuation,
      });
      setFeedVideos((prev) => {
        const seen = new Set(prev.map((x) => x.videoId));
        return [...prev, ...res.items.filter((x) => !seen.has(x.videoId))];
      });
      setSearchContinuation(res.continuation || "");
    } finally {
      setLoadingMoreSearch(false);
    }
  };

  const loadMoreCommentsList = async () => {
    if (!watchItem?.videoId || !commentsContinuation || loadingMoreComments) return;
    setLoadingMoreComments(true);
    try {
      const res = await fetchYouTubeComments(watchItem.videoId, data.settings.ytProxyUrl, commentsContinuation);
      setComments((prev) => {
        const seen = new Set(prev.map((c) => c.id));
        return [...prev, ...res.comments.filter((c) => !seen.has(c.id))];
      });
      setCommentsContinuation(res.continuation || "");
    } finally {
      setLoadingMoreComments(false);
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

  const handleImportPlaylistUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseYouTubeInput(importPlaylistUrl);
    if (!parsed?.playlistId) {
      addToast("لینک معتبر پلی‌لیست یوتیوب (دارای list=...) وارد کنید.", { type: "warn" });
      return;
    }
    setImportingPlaylist(true);
    try {
      const pl = await fetchYouTubePlaylistItems(parsed.playlistId, data.settings.ytProxyUrl);
      if (pl && pl.items.length > 0) {
        toggleSavedYouTubePlaylist({
          playlistId: parsed.playlistId,
          title: pl.title,
          channel: pl.channel,
          thumbnail: pl.items[0]?.thumbnail,
          videosCount: pl.items.length,
        });
        setImportPlaylistUrl("");
      } else {
        addToast("پلی‌لیست پیدا نشد یا خصوصی است.", { type: "warn" });
      }
    } finally {
      setImportingPlaylist(false);
    }
  };

  const handleTakeoutUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const txt = await file.text();
      const entries = parseGoogleTakeoutWatchHistory(txt);
      if (!entries.length) {
        addToast("ویدیویی در این فایل پیدا نشد. فایل watch-history.json یا watch-history.html گوگل Takeout را انتخاب کنید.", {
          type: "warn",
        });
        return;
      }
      importTakeoutHistory(entries);
    } catch {
      addToast("خواندن فایل تاریخچه با خطا مواجه شد.", { type: "error" });
    }
  };

  const runSearch = async (
    rawQ: string,
    overrides?: {
      filter?: YouTubeSearchFilter;
      sort?: YouTubeSearchSort;
      duration?: YouTubeSearchDuration;
      upload?: YouTubeSearchUpload;
    }
  ) => {
    const clean = rawQ.trim();
    if (!clean) return;
    setShowSuggestions(false);
    const activeFilter = overrides?.filter ?? searchFilter;
    const activeSort = overrides?.sort ?? searchSort;
    const activeDur = overrides?.duration ?? searchDuration;
    const activeUp = overrides?.upload ?? searchUpload;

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
      const res = await searchYouTubeFull(clean, activeFilter, data.settings.ytProxyUrl, {
        sort: activeSort,
        duration: activeDur,
        upload: activeUp,
      });
      setFeedVideos(res.items);
      setSearchChannels(res.channels);
      setSearchPlaylists(res.playlists);
      setSearchContinuation(res.continuation || "");
      if (!res.items.length && !res.channels.length && !res.playlists.length) {
        setFeedError("نتیجه‌ای پیدا نشد. عبارت یا فیلتر دیگری امتحان کنید.");
      }
    } finally {
      setLoadingFeed(false);
    }
  };

  // Merged Watch Metadata & Chapters
  const mergedTitle = watchMeta?.title || watchStreamMeta?.title || watchItem?.title || "";
  const mergedChannel = watchMeta?.channel || watchStreamMeta?.channel || watchItem?.channel || "YouTube";
  const mergedChannelId = watchMeta?.channelId || watchStreamMeta?.channelId || "";
  const mergedChannelAvatar = watchMeta?.channelAvatar || watchStreamMeta?.channelAvatar || "";
  const mergedChannelVerified = Boolean(watchMeta?.channelVerified || watchStreamMeta?.channelVerified);
  const mergedSubs = watchMeta?.subscriberCount || watchStreamMeta?.subscriberCount || 0;
  const mergedViews = watchMeta?.views || watchStreamMeta?.views || 0;
  const mergedLikes = watchMeta?.likes || watchStreamMeta?.likes || 0;
  const mergedDate = watchMeta?.uploadDate || watchStreamMeta?.uploadDate || "";
  const mergedDesc = watchMeta?.description || watchStreamMeta?.description || "";
  const mergedChapters: YouTubeChapter[] = watchMeta?.chapters || [];
  const mergedRelated: YouTubeVideoCard[] =
    watchMeta?.related && watchMeta.related.length > 0
      ? watchMeta.related
      : watchStreamMeta?.related && watchStreamMeta.related.length > 0
      ? watchStreamMeta.related
      : feedVideos.filter((v) => v.videoId !== watchItem?.videoId).slice(0, 12);

  const activeChapterIdx = useMemo(() => {
    if (!mergedChapters.length) return -1;
    let idx = 0;
    for (let i = 0; i < mergedChapters.length; i++) {
      if (mp.currentTime >= mergedChapters[i].timeSec) idx = i;
    }
    return idx;
  }, [mergedChapters, mp.currentTime]);

  const currentVideoNotes = watchItem?.videoId ? data.youtubeVideoNotes?.[watchItem.videoId] || [] : [];

  const handleVideoEnded = () => {
    if (ytQueue && watchItem) {
      const idx = ytQueue.items.findIndex((x) => x.videoId === watchItem.videoId);
      if (idx >= 0 && idx + 1 < ytQueue.items.length) {
        openWatchVideo(ytQueue.items[idx + 1], true);
        return;
      }
    }
    if (autoplayNext && mergedRelated.length > 0) {
      openWatchFromCard(mergedRelated[0]);
    }
  };

  const isWatchLater = (vid?: string) =>
    Boolean(vid && data.youtubeWatchLater.some((x) => x.videoId === vid));

  const isLiked = (vid?: string) =>
    Boolean(vid && data.youtubeLikedVideos.some((x) => x.videoId === vid));

  const isSubscribed = (cid?: string) =>
    Boolean(cid && data.youtubeSubscriptions.some((c) => c.channelId === cid));

  const isPlaylistSaved = (pid: string) =>
    data.youtubeSavedPlaylists.some((p) => p.playlistId === pid);

  const sendToFocusPlaylist = (playlistId: string, item: MediaItem) => {
    addMediaItemsToPlaylist(playlistId, [item]);
    setShowSendToFocus(false);
    addToast("به پلی‌لیست اتاق تمرکز اضافه شد.");
  };

  const visibleFeedVideos = useMemo(
    () => (hideWatched ? feedVideos.filter((v) => !isVideoWatched(v.videoId)) : feedVideos),
    [feedVideos, hideWatched, watchProgressMap]
  );

  const visibleChannelVideos = useMemo(() => {
    const base = channelSearchResults !== null ? channelSearchResults : channelData?.videos || [];
    return hideWatched ? base.filter((v) => !isVideoWatched(v.videoId)) : base;
  }, [channelData?.videos, channelSearchResults, hideWatched, watchProgressMap]);

  const watchedTotalCount = Object.keys(watchProgressMap).length;

  const renderVideoCard = (v: YouTubeVideoCard, compactShort = false) => {
    const savedWL = isWatchLater(v.videoId);
    const liked = isLiked(v.videoId);
    const pct = getWatchPercent(v.videoId);
    const prog = watchProgressMap[v.videoId];

    return (
      <article
        key={v.videoId}
        onMouseEnter={() => prefetchWatchDetails(v.videoId, data.settings.ytProxyUrl)}
        className="group flex flex-col gap-2.5 min-w-0"
      >
        <div
          className={clsx(
            "relative rounded-2xl overflow-hidden bg-surface-2 border border-line/70 shadow-xs",
            compactShort ? "aspect-[9/16]" : "aspect-video"
          )}
        >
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

          {/* Watched Badge (including real imported YouTube Watch History!) */}
          {pct > 0 && (
            <span className="pointer-events-none absolute top-2 right-2 px-2 py-0.5 rounded-md bg-black/80 backdrop-blur-xs text-white text-[10px] font-bold inline-flex items-center gap-1">
              <Eye className="w-3 h-3 text-red-400" />
              <span>{prog?.fromYouTubeImport ? "دیده شده در YT" : pct >= 90 ? "دیده شده" : `${toFaDigits(pct)}٪`}</span>
            </span>
          )}

          {/* Duration / LIVE pill */}
          {v.isLive || v.durationSec === -1 ? (
            <span className="pointer-events-none absolute bottom-2 left-2 px-2 py-0.5 rounded-md bg-red-600 text-white text-[10px] font-bold tracking-wide">
              LIVE
            </span>
          ) : v.durationSec > 0 && !compactShort ? (
            <span
              className="pointer-events-none absolute bottom-2 left-2 px-1.5 py-0.5 rounded-md bg-black/80 backdrop-blur-xs text-white text-[11px] font-tnum font-bold"
              dir="ltr"
            >
              {formatDuration(v.durationSec)}
            </span>
          ) : null}

          {/* Quick Hover / Touch Actions: Like, Watch Later, Add to Queue */}
          <div className="absolute top-2 left-2 flex items-center gap-1">
            <button
              type="button"
              title="افزودن به صف پخش بعدی"
              onClick={(e) => {
                e.stopPropagation();
                addToUpNextQueue(v);
              }}
              className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl backdrop-blur-md bg-black/70 text-white hover:bg-black flex items-center justify-center opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition"
            >
              <ListPlus className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>

            <button
              type="button"
              title={liked ? "حذف لایک" : "پسندیدم"}
              onClick={(e) => {
                e.stopPropagation();
                toggleYouTubeLike(videoCardToMediaItem(v, data.settings.ytProxyUrl));
              }}
              className={clsx(
                "w-7 h-7 sm:w-8 sm:h-8 rounded-xl backdrop-blur-md flex items-center justify-center transition",
                liked
                  ? "bg-danger text-white opacity-100"
                  : "bg-black/70 text-white hover:bg-black opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
              )}
            >
              <Heart className={clsx("w-3.5 h-3.5 sm:w-4 sm:h-4", liked && "fill-current")} />
            </button>

            <button
              type="button"
              title={savedWL ? "حذف از تماشای بعدی" : "تماشای بعدی"}
              onClick={(e) => {
                e.stopPropagation();
                toggleWatchLater(videoCardToMediaItem(v, data.settings.ytProxyUrl));
              }}
              className={clsx(
                "w-7 h-7 sm:w-8 sm:h-8 rounded-xl backdrop-blur-md flex items-center justify-center transition",
                savedWL
                  ? "bg-accent text-accent-fg opacity-100"
                  : "bg-black/70 text-white hover:bg-black opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
              )}
            >
              {savedWL ? <BookmarkCheck className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> : <Clock className="w-3.5 h-3.5 sm:w-4 sm:h-4" />}
            </button>
          </div>

          {/* Official YouTube-Style Red Watch Progress Bar */}
          {pct > 0 && (
            <div className="pointer-events-none absolute bottom-0 inset-x-0 h-1 bg-white/25">
              <div className="h-full bg-red-600 transition-all" style={{ width: `${pct}%` }} />
            </div>
          )}
        </div>

        <div className="flex items-start gap-2.5 px-0.5">
          {!compactShort && (
            <button
              type="button"
              disabled={!v.channelId}
              onClick={() => openChannel(v.channelId)}
              title={v.channel}
              className="w-9 h-9 rounded-full bg-surface-2 border border-line overflow-hidden flex items-center justify-center shrink-0 mt-0.5 text-xs font-bold text-ink-2 hover:ring-2 hover:ring-accent/40 transition"
            >
              {v.channelAvatar ? (
                <img src={v.channelAvatar} alt="" loading="lazy" className="w-full h-full object-cover" />
              ) : (
                (v.channel || "Y").charAt(0).toUpperCase()
              )}
            </button>
          )}

          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={() => openWatchFromCard(v)}
              className="text-right text-[13.5px] font-bold text-ink-1 hover:text-accent line-clamp-2 leading-5 transition"
            >
              {v.title}
            </button>

            {!compactShort && (
              <button
                type="button"
                disabled={!v.channelId}
                onClick={() => openChannel(v.channelId)}
                className="mt-1 flex items-center gap-1 text-xs text-ink-2 hover:text-ink-1 truncate max-w-full"
              >
                <span className="truncate">{v.channel || "YouTube"}</span>
                {v.channelVerified && <CheckCircle2 className="w-3.5 h-3.5 text-ink-3 shrink-0" />}
              </button>
            )}

            <div className="flex items-center gap-1.5 text-[11px] text-ink-3 mt-0.5 font-tnum truncate">
              {v.views ? <span>{formatCompactCount(v.views)} بازدید</span> : null}
              {v.views && v.uploadedText ? <span>·</span> : null}
              {v.uploadedText ? <span className="truncate">{formatRelativeTimeFa(v.uploadedText)}</span> : null}
            </div>
          </div>
        </div>
      </article>
    );
  };

  // Render clickable timestamp links inside video descriptions
  const renderDescriptionWithTimestamps = (rawDesc: string) => {
    const clean = rawDesc.replace(/<[^>]+>/g, " ").trim();
    const parts = clean.split(/(\b(?:\d{1,2}:)?\d{1,2}:\d{2}\b)/g);
    return parts.map((part, i) => {
      if (/^(?:\d{1,2}:)?\d{1,2}:\d{2}$/.test(part)) {
        const segs = part.split(":").map(Number);
        const sec = segs.length === 3 ? segs[0] * 3600 + segs[1] * 60 + segs[2] : segs[0] * 60 + segs[1];
        return (
          <button
            key={i}
            type="button"
            onClick={() => jumpToSecond(sec)}
            className="text-accent font-tnum font-bold hover:underline mx-0.5"
          >
            {part}
          </button>
        );
      }
      return <React.Fragment key={i}>{part}</React.Fragment>;
    });
  };

  return (
    <div className="max-w-[1480px] mx-auto flex flex-col gap-4 sm:gap-5">
      {/* =========================================================
          TOP YOUTUBE STUDIO BAR (100% RESPONSIVE)
         ========================================================= */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Right: Brand + Scrollable Navigation Tabs */}
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => {
                setPage("home");
                if (hasPersonalProfile) loadForYouFeed(region);
                else loadRandomFeed(region);
              }}
              className="flex items-center gap-2 shrink-0 group"
            >
              <span className="w-8 h-8 rounded-xl bg-red-600 text-white flex items-center justify-center shadow-sm group-hover:scale-105 transition">
                <Youtube className="w-4.5 h-4.5" />
              </span>
              <span className="text-[16px] font-bold text-ink-1 tracking-tight hidden sm:inline">YouTube Pro</span>
            </button>

            <nav className="flex items-center gap-1 overflow-x-auto no-scrollbar py-0.5 flex-1 min-w-0">
              {(
                [
                  ["home", hasPersonalProfile ? "برای شما" : "خانه", hasPersonalProfile ? Sparkles : Home],
                  ["subscriptions", `اشتراک‌ها${data.youtubeSubscriptions.length ? ` (${toFaDigits(data.youtubeSubscriptions.length)})` : ""}`, Tv],
                  ["liked", `لایک‌ها${data.youtubeLikedVideos.length ? ` (${toFaDigits(data.youtubeLikedVideos.length)})` : ""}`, Heart],
                  ["myPlaylists", `پلی‌لیست‌ها${data.youtubeSavedPlaylists.length ? ` (${toFaDigits(data.youtubeSavedPlaylists.length)})` : ""}`, ListVideo],
                  ["watchLater", `تماشای بعدی${data.youtubeWatchLater.length ? ` (${toFaDigits(data.youtubeWatchLater.length)})` : ""}`, Clock],
                  ["history", `تاریخچه${watchedTotalCount ? ` (${toFaDigits(watchedTotalCount)})` : ""}`, History],
                ] as Array<[YtPage, string, React.FC<{ className?: string }>]>
              ).map(([id, label, Icon]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setPage(id)}
                  className={clsx(
                    "inline-flex items-center gap-1.5 h-9 px-3 rounded-full text-xs transition font-tnum whitespace-nowrap shrink-0",
                    page === id
                      ? "bg-surface-2 text-ink-1 font-bold border border-line-strong"
                      : "text-ink-2 hover:bg-surface-2/60 hover:text-ink-1"
                  )}
                >
                  <Icon className={clsx("w-3.5 h-3.5", id === "home" && hasPersonalProfile && "text-accent")} />
                  <span>{label}</span>
                </button>
              ))}
            </nav>
          </div>

          {/* Left: Pill Search Bar + Quick Mode + Region + Settings */}
          <div className="flex items-center gap-2 w-full lg:max-w-lg">
            <div ref={searchBoxRef} className="relative flex-1 min-w-0">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  runSearch(query);
                }}
                className="flex items-center h-10 rounded-full bg-surface border border-line focus-within:border-accent focus-within:ring-2 focus-within:ring-accent-soft overflow-hidden transition"
              >
                <input
                  value={query}
                  onFocus={() => suggestions.length > 0 && setShowSuggestions(true)}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setShowSuggestions(true);
                  }}
                  placeholder="جستجوی ویدیو، کانال، پلی‌لیست یا لینک..."
                  className="flex-1 min-w-0 h-full bg-transparent pr-4 pl-2 text-xs text-ink-1 placeholder:text-ink-3 focus:outline-none"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery("");
                      setSuggestions([]);
                    }}
                    className="w-7 h-7 rounded-full text-ink-3 hover:text-ink-1 inline-flex items-center justify-center shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="submit"
                  aria-label="جستجو"
                  className="h-full px-3.5 sm:px-4 bg-surface-2 hover:bg-elevated border-r border-line text-ink-1 inline-flex items-center justify-center shrink-0 transition"
                >
                  <Search className="w-4 h-4" />
                </button>
              </form>

              {showSuggestions && suggestions.length > 0 && (
                <div className="absolute top-12 inset-x-0 z-50 rounded-2xl elevated-card py-1.5 overflow-hidden animate-fade">
                  {suggestions.map((sug) => (
                    <button
                      key={sug}
                      type="button"
                      onClick={() => {
                        setQuery(sug);
                        runSearch(sug);
                      }}
                      className="w-full px-4 py-2 text-right text-xs text-ink-1 hover:bg-surface-2 flex items-center gap-2.5 transition"
                    >
                      <Search className="w-3.5 h-3.5 text-ink-3 shrink-0" />
                      <span className="truncate">{sug}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <select
              aria-label="منطقه ترند"
              value={region}
              onChange={(e) => {
                setRegion(e.target.value);
                localStorage.setItem("sb_yt_region", e.target.value);
              }}
              className="hidden sm:block h-10 rounded-full bg-surface border border-line pr-4 pl-9 text-xs text-ink-2 hover:border-line-strong focus:outline-none focus:border-accent shrink-0"
            >
              {YOUTUBE_REGIONS.map((r) => (
                <option key={r.code} value={r.code}>{r.label}</option>
              ))}
            </select>

            <button
              type="button"
              title="تنظیمات پخش و موتور یوتیوب"
              onClick={() => setShowEnginePanel((v) => !v)}
              className={clsx(
                "relative w-10 h-10 rounded-full border inline-flex items-center justify-center shrink-0 transition",
                showEnginePanel
                  ? "bg-accent-soft border-accent-border text-accent"
                  : "bg-surface border-line text-ink-2 hover:text-ink-1 hover:border-line-strong"
              )}
            >
              <SlidersHorizontal className="w-4 h-4" />
              <span className={clsx("absolute top-1.5 right-1.5 w-2 h-2 rounded-full", ytMode === "direct" ? "bg-red-500" : "bg-ok")} />
            </button>
          </div>
        </div>

        {/* Collapsible Engine & Relay Settings */}
        {showEnginePanel && (
          <div className="p-4 rounded-2xl surface-card flex flex-col gap-3 animate-fade">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-bold text-ink-1 flex items-center gap-1.5">
                <Zap className="w-4 h-4 text-accent" />
                <span>تنظیمات موتور پخش و ریلی (Cloudflare Worker v3.9)</span>
              </span>
              <span className="text-[11px] font-bold text-ink-2">
                {ytMode === "direct"
                  ? "حالت فعال: پلیر رسمی یوتیوب (ثبت خودکار در تاریخچه اکانت یوتیوب + کیفیت 4K)"
                  : "حالت فعال: ریلی بدون فیلتر کلودفلر"}
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-4">
                <label className="sb-label">موتور پخش ویدیو</label>
                <select
                  value={ytMode}
                  onChange={(e) => updateSettings({ ytMode: e.target.value as YouTubeEngineMode })}
                  className="sb-field"
                >
                  <option value="direct">پلیر رسمی یوتیوب (ثبت در تاریخچه + 4K + پرسرعت)</option>
                  <option value="auto">ریلی بدون فیلتر کلودفلر (خودکار)</option>
                  <option value="proxy">فقط پروکسی بدون فیلتر</option>
                </select>
              </div>
              <div className="md:col-span-6">
                <label className="sb-label">آدرس Cloudflare Worker اختصاصی (جستجو، کانال‌ها، فصل‌بندی و ریلی)</label>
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
                    addToast("تنظیمات موتور ذخیره شد.");
                  }}
                  className="w-full h-10 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold"
                >
                  ذخیره
                </button>
              </div>
            </div>
          </div>
        )}

        {/* =========================================================
            HOME PERSONALIZATION & CHIPS BAR
           ========================================================= */}
        {page === "home" && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-2.5 rounded-2xl bg-surface border border-line">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-full bg-accent-soft border border-accent-border text-accent flex items-center justify-center shrink-0">
                  {hasPersonalProfile ? <Sparkles className="w-4 h-4" /> : <Shuffle className="w-4 h-4" />}
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-ink-1 flex items-center gap-1.5 flex-wrap">
                    <span>
                      {hasPersonalProfile
                        ? `فید اختصاصی ${activeAccountName || "شما"}`
                        : `کشف تصادفی${randomTopics.length ? ` · ${randomTopics.join(" · ")}` : ""}`}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-ok-soft text-ok text-[10px] font-bold">
                      {ytMode === "direct" ? "همگام با تاریخچه یوتیوب" : "ریلی بدون فیلتر"}
                    </span>
                  </div>
                  <div className="text-[11px] text-ink-3 truncate mt-0.5 font-tnum">
                    {hasPersonalProfile
                      ? `${toFaDigits(data.youtubeInterests.length)} علاقه · ${toFaDigits(data.youtubeSubscriptions.length)} اشتراک · ${toFaDigits(watchedTotalCount)} ویدیوی دیده‌شده`
                      : "علایق خود را انتخاب کنید یا تاریخچه یوتیوبتان را وارد کنید تا فید دقیقاً مطابق سلیقه شما شود."}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 flex-wrap">
                <button
                  type="button"
                  onClick={() => setHideWatched((v) => !v)}
                  className={clsx(
                    "inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-xs font-bold transition",
                    hideWatched
                      ? "bg-accent text-accent-fg border-accent"
                      : "bg-surface-2 hover:bg-elevated border-line text-ink-2 hover:text-ink-1"
                  )}
                >
                  <EyeOff className="w-3.5 h-3.5" />
                  <span>مخفی‌سازی دیده‌شده‌ها</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowTastePicker((v) => !v)}
                  className={clsx(
                    "inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-xs font-bold transition",
                    showTastePicker
                      ? "bg-accent text-accent-fg border-accent"
                      : "bg-surface-2 hover:bg-elevated border-line text-ink-1"
                  )}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>علایق من</span>
                </button>

                <button
                  type="button"
                  disabled={loadingFeed}
                  onClick={() => (hasPersonalProfile ? loadForYouFeed(region) : loadRandomFeed(region))}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1 transition"
                >
                  {hasPersonalProfile ? (
                    <RefreshCw className={clsx("w-3.5 h-3.5", loadingFeed && "animate-spin")} />
                  ) : (
                    <Shuffle className={clsx("w-3.5 h-3.5 text-accent", loadingFeed && "animate-spin")} />
                  )}
                  <span className="hidden sm:inline">{hasPersonalProfile ? "تازه‌سازی" : "تصادفی جدید"}</span>
                </button>

                {!universalUser && !googleProfile && (
                  <button
                    type="button"
                    onClick={() => setAuthModalOpen(true)}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-ink-1 text-app hover:opacity-90 text-xs font-bold transition"
                  >
                    <span>ورود ابری</span>
                  </button>
                )}
              </div>
            </div>

            {showTastePicker && (
              <div className="p-4 rounded-2xl surface-card flex flex-col gap-3 animate-fade">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <div className="text-xs font-bold text-ink-1">موضوعات مورد علاقه خود را انتخاب کنید</div>
                    <div className="text-[11px] text-ink-3 mt-0.5">
                      صفحه اصلی بر اساس همین علایق، کانال‌های اشتراکی، لایک‌ها و تاریخچه تماشای شما ساخته می‌شود.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowTastePicker(false);
                      if (hasUserPersonalSignals(tasteInput)) loadForYouFeed(region);
                    }}
                    className="h-8 px-4 rounded-full bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold"
                  >
                    اعمال و تازه‌سازی فید
                  </button>
                </div>

                <div className="flex items-center flex-wrap gap-2">
                  {CURATED_INTEREST_TOPICS.map((t) => {
                    const selected = data.youtubeInterests.some((x) => x.toLowerCase() === t.label.toLowerCase());
                    return (
                      <button
                        key={t.label}
                        type="button"
                        onClick={() => toggleYouTubeInterest(t.label)}
                        className={clsx(
                          "inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full border text-xs font-bold transition",
                          selected
                            ? "bg-accent text-accent-fg border-accent"
                            : "bg-app text-ink-2 border-line hover:border-line-strong hover:text-ink-1"
                        )}
                      >
                        {selected && <Check className="w-3.5 h-3.5" />}
                        <span>{t.label}</span>
                      </button>
                    );
                  })}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!customInterestInput.trim()) return;
                    toggleYouTubeInterest(customInterestInput.trim());
                    setCustomInterestInput("");
                  }}
                  className="flex items-center gap-2 pt-1"
                >
                  <input
                    value={customInterestInput}
                    onChange={(e) => setCustomInterestInput(e.target.value)}
                    placeholder="افزودن موضوع یا نام کانال/خواننده دلخواه..."
                    className="sb-field-sm flex-1 min-w-0 w-auto"
                  />
                  <button
                    type="submit"
                    className="h-9 px-4 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1 shrink-0"
                  >
                    + افزودن
                  </button>
                </form>
              </div>
            )}

            {/* Horizontal Scrollable Chips */}
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
              {hasPersonalProfile ? (
                <>
                  {personalizedChips.map((chip) => {
                    const active = activeChipId === chip.id;
                    return (
                      <button
                        key={chip.id}
                        type="button"
                        onClick={() => handleSelectPersonalizedChip(chip)}
                        className={clsx(
                          "h-8 px-3.5 rounded-full text-xs font-bold whitespace-nowrap border transition shrink-0",
                          active
                            ? "bg-ink-1 text-app border-ink-1"
                            : "bg-surface text-ink-2 border-line hover:bg-surface-2 hover:text-ink-1"
                        )}
                      >
                        {chip.label}
                      </button>
                    );
                  })}
                  <span className="h-5 w-px bg-line shrink-0 mx-0.5" />
                  <button
                    type="button"
                    onClick={() => loadRandomFeed(region)}
                    className={clsx(
                      "inline-flex items-center gap-1 h-8 px-3.5 rounded-full text-xs font-bold whitespace-nowrap border transition shrink-0",
                      activeChipId === "random-discover"
                        ? "bg-ink-1 text-app border-ink-1"
                        : "bg-surface text-ink-2 border-line hover:bg-surface-2 hover:text-ink-1"
                    )}
                  >
                    <Shuffle className="w-3 h-3" />
                    <span>تصادفی</span>
                  </button>
                  {YOUTUBE_CATEGORIES.filter((c) => c.id !== "all").map((cat) => {
                    const active = activeChipId === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => loadStandardCategory(cat.id, region)}
                        className={clsx(
                          "h-8 px-3.5 rounded-full text-xs font-bold whitespace-nowrap border transition shrink-0",
                          active
                            ? "bg-ink-1 text-app border-ink-1"
                            : "bg-surface text-ink-2 border-line hover:bg-surface-2 hover:text-ink-1"
                        )}
                      >
                        {cat.label}
                      </button>
                    );
                  })}
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => loadRandomFeed(region)}
                    className={clsx(
                      "inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-xs font-bold whitespace-nowrap border transition shrink-0",
                      activeChipId === "random-discover"
                        ? "bg-ink-1 text-app border-ink-1"
                        : "bg-surface text-ink-2 border-line hover:bg-surface-2 hover:text-ink-1"
                    )}
                  >
                    <Shuffle className="w-3 h-3" />
                    <span>کشف تصادفی</span>
                  </button>
                  {YOUTUBE_CATEGORIES.map((cat) => {
                    const active = activeChipId === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => loadStandardCategory(cat.id, region)}
                        className={clsx(
                          "h-8 px-3.5 rounded-full text-xs font-bold whitespace-nowrap border transition shrink-0",
                          active
                            ? "bg-ink-1 text-app border-ink-1"
                            : "bg-surface text-ink-2 border-line hover:bg-surface-2 hover:text-ink-1"
                        )}
                      >
                        {cat.label}
                      </button>
                    );
                  })}
                </>
              )}
            </div>
          </div>
        )}

        {/* =========================================================
            ADVANCED YOUTUBE SEARCH FILTERS BAR
           ========================================================= */}
        {page === "search" && (
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {(
                  [
                    ["all", "همه"],
                    ["videos", "ویدیوها"],
                    ["channels", "کانال‌ها"],
                    ["playlists", "پلی‌لیست‌ها"],
                    ["live", "پخش زنده"],
                  ] as Array<[YouTubeSearchFilter, string]>
                ).map(([f, label]) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => {
                      setSearchFilter(f);
                      if (query.trim()) runSearch(query, { filter: f });
                    }}
                    className={clsx(
                      "h-8 px-3.5 rounded-full text-xs font-bold border transition whitespace-nowrap shrink-0",
                      searchFilter === f
                        ? "bg-ink-1 text-app border-ink-1"
                        : "bg-surface text-ink-2 border-line hover:text-ink-1"
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => setHideWatched((v) => !v)}
                  className={clsx(
                    "inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-xs font-bold transition",
                    hideWatched ? "bg-accent text-accent-fg border-accent" : "bg-surface border-line text-ink-2 hover:text-ink-1"
                  )}
                >
                  <EyeOff className="w-3.5 h-3.5" />
                  <span>مخفی‌سازی دیده‌شده‌ها</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowSearchFilters((v) => !v)}
                  className={clsx(
                    "inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-xs font-bold transition",
                    showSearchFilters || searchSort !== "relevance" || searchDuration !== "any" || searchUpload !== "any"
                      ? "bg-accent-soft border-accent-border text-accent"
                      : "bg-surface border-line text-ink-2 hover:text-ink-1"
                  )}
                >
                  <Filter className="w-3.5 h-3.5" />
                  <span>فیلترهای پیشرفته</span>
                </button>

                <button
                  type="button"
                  onClick={() => setPage("home")}
                  className="text-xs text-ink-2 hover:text-ink-1 inline-flex items-center gap-1"
                >
                  <ArrowRight className="w-3.5 h-3.5" />
                  <span>خانه</span>
                </button>
              </div>
            </div>

            {showSearchFilters && (
              <div className="p-4 rounded-2xl surface-card grid grid-cols-1 sm:grid-cols-3 gap-3 animate-fade">
                <div>
                  <label className="sb-label">تاریخ آپلود</label>
                  <select
                    value={searchUpload}
                    onChange={(e) => {
                      const val = e.target.value as YouTubeSearchUpload;
                      setSearchUpload(val);
                      if (query.trim()) runSearch(query, { upload: val });
                    }}
                    className="sb-field-sm"
                  >
                    <option value="any">همه زمان‌ها</option>
                    <option value="hour">ساعت اخیر</option>
                    <option value="today">امروز</option>
                    <option value="week">این هفته</option>
                    <option value="month">این ماه</option>
                    <option value="year">امسال</option>
                  </select>
                </div>

                <div>
                  <label className="sb-label">مدت زمان ویدیو</label>
                  <select
                    value={searchDuration}
                    onChange={(e) => {
                      const val = e.target.value as YouTubeSearchDuration;
                      setSearchDuration(val);
                      if (query.trim()) runSearch(query, { duration: val });
                    }}
                    className="sb-field-sm"
                  >
                    <option value="any">همه مدت‌ها</option>
                    <option value="short">کوتاه (کمتر از ۴ دقیقه)</option>
                    <option value="medium">متوسط (۴ تا ۲۰ دقیقه)</option>
                    <option value="long">بلند (بیش از ۲۰ دقیقه)</option>
                  </select>
                </div>

                <div>
                  <label className="sb-label">مرتب‌سازی بر اساس</label>
                  <select
                    value={searchSort}
                    onChange={(e) => {
                      const val = e.target.value as YouTubeSearchSort;
                      setSearchSort(val);
                      if (query.trim()) runSearch(query, { sort: val });
                    }}
                    className="sb-field-sm"
                  >
                    <option value="relevance">مرتبط‌ترین</option>
                    <option value="date">تاریخ آپلود (جدیدترین)</option>
                    <option value="views">تعداد بازدید (پربازدیدترین)</option>
                    <option value="rating">امتیاز و محبوبیت</option>
                  </select>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* =========================================================
          PAGE 1: PRO CINEMA WATCH PAGE (THEATER + FOCUS + CHAPTERS + TIMESTAMP NOTES)
         ========================================================= */}
      {page === "watch" && watchItem && (
        <div className="flex flex-col gap-5">
          {/* Theater Mode Full-Width Stage */}
          {theaterMode && (
            <div className="w-full">
              <SmartMediaPlayer
                item={watchItem}
                seekRequest={seekRequest}
                theaterMode={theaterMode}
                onToggleTheater={() => setTheaterMode((v) => !v)}
                focusCinema={focusCinema}
                onToggleFocusCinema={() => setFocusCinema((v) => !v)}
                onResolvedStream={(st) => setWatchStreamMeta(st)}
                onEndedOverride={handleVideoEnded}
                onCaptureTimestamp={(sec) => {
                  setNoteCapturedSec(Math.floor(sec));
                  addToast(`زمان ${formatDuration(sec) || "0:00"} برای یادداشت ثبت شد.`);
                }}
              />
            </div>
          )}

          <div className={clsx("grid grid-cols-1 gap-5 items-start", !focusCinema && "xl:grid-cols-12")}>
            <div className={clsx("flex flex-col gap-4 min-w-0", focusCinema ? "max-w-5xl mx-auto w-full" : "xl:col-span-8")}>
              {!theaterMode && (
                <SmartMediaPlayer
                  item={watchItem}
                  seekRequest={seekRequest}
                  theaterMode={theaterMode}
                  onToggleTheater={() => setTheaterMode((v) => !v)}
                  focusCinema={focusCinema}
                  onToggleFocusCinema={() => setFocusCinema((v) => !v)}
                  onResolvedStream={(st) => setWatchStreamMeta(st)}
                  onEndedOverride={handleVideoEnded}
                  onCaptureTimestamp={(sec) => {
                    setNoteCapturedSec(Math.floor(sec));
                    addToast(`زمان ${formatDuration(sec) || "0:00"} برای یادداشت ثبت شد.`);
                  }}
                />
              )}

              {/* Title + Channel + Actions */}
              <div className="flex flex-col gap-3.5 px-0.5">
                <h1 className="text-base sm:text-[19px] font-bold text-ink-1 leading-snug">
                  {mergedTitle}
                </h1>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <button
                      type="button"
                      disabled={!mergedChannelId}
                      onClick={() => openChannel(mergedChannelId)}
                      className="w-10 h-10 rounded-full bg-surface-2 border border-line overflow-hidden flex items-center justify-center font-bold text-sm text-ink-2 shrink-0 hover:ring-2 hover:ring-accent/40 transition"
                    >
                      {mergedChannelAvatar ? (
                        <img src={mergedChannelAvatar} alt="" className="w-full h-full object-cover" />
                      ) : (
                        mergedChannel.charAt(0).toUpperCase()
                      )}
                    </button>

                    <div className="min-w-0">
                      <button
                        type="button"
                        disabled={!mergedChannelId}
                        onClick={() => openChannel(mergedChannelId)}
                        className="flex items-center gap-1 text-sm font-bold text-ink-1 hover:text-accent truncate"
                      >
                        <span className="truncate">{mergedChannel}</span>
                        {mergedChannelVerified && <CheckCircle2 className="w-4 h-4 text-accent shrink-0" />}
                      </button>
                      {mergedSubs > 0 && (
                        <div className="text-[11px] text-ink-3 font-tnum">
                          {formatCompactCount(mergedSubs)} مشترک
                        </div>
                      )}
                    </div>

                    {mergedChannelId && (
                      <button
                        type="button"
                        onClick={() =>
                          toggleYouTubeSubscription({
                            channelId: mergedChannelId,
                            name: mergedChannel,
                            avatar: mergedChannelAvatar,
                            verified: mergedChannelVerified,
                          })
                        }
                        className={clsx(
                          "h-9 px-4 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition shrink-0 mr-1",
                          isSubscribed(mergedChannelId)
                            ? "bg-surface-2 border border-line text-ink-1 hover:bg-elevated"
                            : "bg-ink-1 text-app hover:opacity-90"
                        )}
                      >
                        {isSubscribed(mergedChannelId) ? (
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

                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => toggleYouTubeLike({ ...watchItem, title: mergedTitle || watchItem.title, channel: mergedChannel })}
                      className={clsx(
                        "inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full border text-xs font-bold font-tnum transition",
                        isLiked(watchItem.videoId)
                          ? "bg-danger-soft border-danger-border text-danger"
                          : "bg-surface-2 hover:bg-elevated border-line text-ink-1"
                      )}
                    >
                      <ThumbsUp className={clsx("w-3.5 h-3.5", isLiked(watchItem.videoId) && "fill-current")} />
                      <span>{mergedLikes > 0 ? formatCompactCount(mergedLikes) : isLiked(watchItem.videoId) ? "پسندیدید" : "پسندیدن"}</span>
                    </button>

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
                        <span>اتاق تمرکز</span>
                      </button>

                      {showSendToFocus && (
                        <div className="absolute left-0 top-11 z-40 w-56 rounded-2xl elevated-card p-2 flex flex-col gap-1 animate-pop">
                          <div className="px-2.5 py-1 text-[11px] font-bold text-ink-3">ارسال به پلی‌لیست اتاق تمرکز</div>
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
                        <span className="hidden sm:inline">کپی لینک</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Interactive Video Chapters Bar (Auto-extracted from YouTube!) */}
              {mergedChapters.length > 0 && (
                <section className="rounded-2xl surface-card p-4 flex flex-col gap-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold text-ink-1 flex items-center gap-1.5">
                      <BookOpen className="w-4 h-4 text-accent" />
                      <span>فصل‌بندی ویدیو ({toFaDigits(mergedChapters.length)} بخش)</span>
                    </h3>
                    <span className="text-[11px] text-ink-3">برای پرش مستقیم کلیک کنید</span>
                  </div>
                  <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                    {mergedChapters.map((ch, idx) => {
                      const active = idx === activeChapterIdx;
                      return (
                        <button
                          key={`${ch.timeSec}_${idx}`}
                          type="button"
                          onClick={() => jumpToSecond(ch.timeSec)}
                          className={clsx(
                            "flex items-center gap-2 px-3 py-2 rounded-xl border text-right shrink-0 transition max-w-[230px]",
                            active
                              ? "bg-accent-soft border-accent-border text-accent"
                              : "bg-app border-line text-ink-1 hover:border-line-strong"
                          )}
                        >
                          <span className="px-1.5 py-0.5 rounded bg-surface-2 text-[10.5px] font-tnum font-bold shrink-0" dir="ltr">
                            {ch.timeText || formatDuration(ch.timeSec) || "0:00"}
                          </span>
                          <span className="text-xs font-bold truncate">{ch.title}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Timestamped Video Notes Studio (Superpower Beyond Official YouTube!) */}
              {watchItem.videoId && (
                <section className="rounded-2xl surface-card p-4 flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <h3 className="text-xs font-bold text-ink-1 flex items-center gap-1.5">
                      <StickyNote className="w-4 h-4 text-accent" />
                      <span>یادداشت زمانی روی این ویدیو ({toFaDigits(currentVideoNotes.length)})</span>
                    </h3>
                    {currentVideoNotes.length > 0 && (
                      <button
                        type="button"
                        onClick={() => exportVideoNotesToVault(mergedTitle, watchItem.videoId!)}
                        className="inline-flex items-center gap-1.5 h-7 px-3 rounded-full bg-accent-soft border border-accent-border text-accent hover:bg-accent hover:text-accent-fg text-[11px] font-bold transition"
                      >
                        <FileDown className="w-3.5 h-3.5" />
                        <span>ذخیره در یادداشت‌های ذهن دوم</span>
                      </button>
                    )}
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!noteText.trim() || !watchItem.videoId) return;
                      const ts = noteCapturedSec !== null ? noteCapturedSec : Math.floor(mp.currentTime || 0);
                      addVideoTimestampNote(watchItem.videoId, ts, noteText);
                      setNoteText("");
                      setNoteCapturedSec(null);
                    }}
                    className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
                  >
                    <button
                      type="button"
                      onClick={() => setNoteCapturedSec(Math.floor(mp.currentTime || 0))}
                      title="ثبت ثانیه فعلی ویدیو"
                      className="h-9 px-3 rounded-xl bg-surface-2 border border-line text-xs font-tnum font-bold text-accent shrink-0"
                      dir="ltr"
                    >
                      {formatDuration(noteCapturedSec !== null ? noteCapturedSec : mp.currentTime) || "0:00"}
                    </button>
                    <input
                      value={noteText}
                      onChange={(e) => setNoteText(e.target.value)}
                      placeholder="نکته مهم این لحظه از ویدیو را بنویسید (کلیک روی زمان = پرش مستقیم)..."
                      className="sb-field-sm flex-1 min-w-0 w-auto"
                    />
                    <button
                      type="submit"
                      className="h-9 px-4 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold shrink-0"
                    >
                      ثبت نکته
                    </button>
                  </form>

                  {currentVideoNotes.length > 0 && (
                    <div className="flex flex-col gap-1.5 max-h-56 overflow-y-auto">
                      {currentVideoNotes.map((n) => (
                        <div
                          key={n.id}
                          className="flex items-start justify-between gap-2.5 p-2.5 rounded-xl bg-app border border-line text-xs"
                        >
                          <div className="flex items-start gap-2 min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={() => jumpToSecond(n.timeSec)}
                              className="px-2 py-0.5 rounded-lg bg-accent-soft text-accent font-tnum font-bold hover:bg-accent hover:text-accent-fg shrink-0 transition"
                              dir="ltr"
                            >
                              {formatDuration(n.timeSec) || "0:00"}
                            </button>
                            <p className="text-ink-1 leading-5 break-words">{n.text}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => deleteVideoTimestampNote(watchItem.videoId!, n.id)}
                            className="w-6 h-6 rounded-lg text-ink-3 hover:text-danger hover:bg-danger-soft inline-flex items-center justify-center shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* Video Description (with clickable timestamps!) */}
              <div className="rounded-2xl surface-card p-4 text-xs leading-6 text-ink-1">
                {loadingWatchMeta && !mergedDesc ? (
                  <div className="flex flex-col gap-2 animate-pulse">
                    <div className="h-3.5 bg-surface-2 rounded w-44" />
                    <div className="h-3 bg-surface-2 rounded w-full" />
                    <div className="h-3 bg-surface-2 rounded w-4/5" />
                  </div>
                ) : (
                  <>
                    {(mergedViews > 0 || mergedDate) && (
                      <div className="flex items-center flex-wrap gap-2 font-bold text-ink-1 mb-1.5 font-tnum">
                        {mergedViews > 0 && <span>{formatCompactCount(mergedViews)} بازدید</span>}
                        {mergedViews > 0 && mergedDate && <span>·</span>}
                        {mergedDate && <span>{mergedDate}</span>}
                      </div>
                    )}
                    {mergedDesc ? (
                      <>
                        <p className={clsx("text-ink-2 whitespace-pre-wrap break-words", !descExpanded && "line-clamp-3")}>
                          {renderDescriptionWithTimestamps(mergedDesc)}
                        </p>
                        {mergedDesc.length > 180 && (
                          <button
                            type="button"
                            onClick={() => setDescExpanded((v) => !v)}
                            className="mt-2 text-xs font-bold text-accent hover:underline"
                          >
                            {descExpanded ? "نمایش کمتر" : "نمایش بیشتر..."}
                          </button>
                        )}
                      </>
                    ) : (
                      <div className="text-ink-3">توضیحاتی برای این ویدیو ثبت نشده است.</div>
                    )}
                  </>
                )}
              </div>

              {/* Comments (Hidden in Focus Cinema Mode!) */}
              {!focusCinema && (
                <section className="rounded-2xl surface-card p-4 sm:p-5 flex flex-col gap-4">
                  <h3 className="flex items-center gap-2 text-sm font-bold text-ink-1">
                    <MessageSquare className="w-4 h-4 text-ink-2" />
                    <span>نظرات {comments.length > 0 ? `(${toFaDigits(comments.length)})` : ""}</span>
                  </h3>

                  {loadingComments ? (
                    <div className="flex flex-col gap-4 animate-pulse">
                      {[0, 1, 2].map((i) => (
                        <div key={i} className="flex items-start gap-3">
                          <div className="w-9 h-9 rounded-full bg-surface-2 shrink-0" />
                          <div className="flex-1 flex flex-col gap-1.5">
                            <div className="h-3 bg-surface-2 rounded w-32" />
                            <div className="h-3 bg-surface-2 rounded w-full" />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : commentsDisabled ? (
                    <div className="py-4 text-center text-xs text-ink-3">نظرات برای این ویدیو غیرفعال است.</div>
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
                              <span className="text-[11px] text-ink-3">{formatRelativeTimeFa(c.time)}</span>
                            </div>
                            <p className="text-xs text-ink-2 leading-6 mt-1 whitespace-pre-wrap break-words">
                              {renderDescriptionWithTimestamps(c.text.replace(/<br\s*\/?>/gi, "\n"))}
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
                      {commentsContinuation && (
                        <button
                          type="button"
                          disabled={loadingMoreComments}
                          onClick={loadMoreCommentsList}
                          className="self-center mt-2 inline-flex items-center gap-2 h-9 px-5 rounded-full bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1 disabled:opacity-60"
                        >
                          {loadingMoreComments && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          <span>نمایش نظرات بیشتر</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="py-4 text-center text-xs text-ink-3">نظری برای نمایش وجود ندارد.</div>
                  )}
                </section>
              )}
            </div>

            {/* Right Sidebar: Queue + Related Videos (Hidden in Focus Cinema Mode!) */}
            {!focusCinema && (
              <aside className="xl:col-span-4 flex flex-col gap-4">
                {ytQueue && ytQueue.items.length > 0 && (
                  <div className="rounded-2xl surface-card p-3.5 flex flex-col gap-2.5">
                    <div className="flex items-center justify-between gap-2 pb-2 border-b border-line">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-ink-1 truncate">{ytQueue.title}</div>
                        <div className="text-[11px] text-ink-3 font-tnum">{toFaDigits(ytQueue.items.length)} ویدیو در صف</div>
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
                            key={`${it.id}_${idx}`}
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

                <div className="rounded-2xl surface-card p-3.5 flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2 px-1">
                    <h3 className="text-sm font-bold text-ink-1">ویدیوهای پیشنهادی</h3>
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-ink-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={autoplayNext}
                        onChange={(e) => setAutoplayNext(e.target.checked)}
                        className="accent-blue-500"
                      />
                      <span>پخش خودکار</span>
                    </label>
                  </div>

                  {loadingWatchMeta && mergedRelated.length === 0 ? (
                    <div className="flex flex-col gap-3 animate-pulse">
                      {[0, 1, 2, 3, 4, 5].map((i) => (
                        <div key={i} className="flex gap-2.5">
                          <div className="w-36 aspect-video rounded-xl bg-surface-2 shrink-0" />
                          <div className="flex-1 flex flex-col gap-1.5 py-1">
                            <div className="h-3 bg-surface-2 rounded w-full" />
                            <div className="h-3 bg-surface-2 rounded w-4/5" />
                            <div className="h-2.5 bg-surface-2 rounded w-1/2 mt-1" />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : mergedRelated.length > 0 ? (
                    <div className="flex flex-col gap-2">
                      {mergedRelated.map((rv) => {
                        const pct = getWatchPercent(rv.videoId);
                        return (
                          <div
                            key={rv.videoId}
                            onMouseEnter={() => prefetchWatchDetails(rv.videoId, data.settings.ytProxyUrl)}
                            className="group flex items-start gap-2 rounded-xl p-1.5 hover:bg-surface-2 transition"
                          >
                            <button
                              type="button"
                              onClick={() => openWatchFromCard(rv)}
                              className="flex items-start gap-2.5 text-right flex-1 min-w-0"
                            >
                              <div className="relative w-32 sm:w-36 aspect-video rounded-xl overflow-hidden bg-surface-2 border border-line/70 shrink-0">
                                <img
                                  src={rv.thumbnail || getThumbnailUrl(rv.videoId, data.settings.ytProxyUrl)}
                                  alt={rv.title}
                                  loading="lazy"
                                  className="w-full h-full object-cover group-hover:scale-[1.03] transition"
                                />
                                {rv.durationSec > 0 && (
                                  <span className="absolute bottom-1 left-1 px-1 py-0.5 rounded bg-black/80 text-white text-[10px] font-tnum font-bold" dir="ltr">
                                    {formatDuration(rv.durationSec)}
                                  </span>
                                )}
                                {pct > 0 && (
                                  <div className="absolute bottom-0 inset-x-0 h-1 bg-white/25">
                                    <div className="h-full bg-red-600" style={{ width: `${pct}%` }} />
                                  </div>
                                )}
                              </div>
                              <div className="min-w-0 flex-1 py-0.5">
                                <div className="text-xs font-bold text-ink-1 line-clamp-2 leading-4 group-hover:text-accent transition">
                                  {rv.title}
                                </div>
                                <div className="text-[11px] text-ink-2 truncate mt-1">{rv.channel}</div>
                                <div className="text-[10.5px] text-ink-3 font-tnum mt-0.5 truncate">
                                  {rv.views ? `${formatCompactCount(rv.views)} بازدید` : ""}
                                  {rv.views && rv.uploadedText ? " · " : ""}
                                  {formatRelativeTimeFa(rv.uploadedText)}
                                </div>
                              </div>
                            </button>
                            <button
                              type="button"
                              title="افزودن به صف پخش"
                              onClick={() => addToUpNextQueue(rv)}
                              className="w-7 h-7 rounded-lg text-ink-3 hover:text-ink-1 hover:bg-elevated inline-flex items-center justify-center shrink-0 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition"
                            >
                              <ListPlus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="py-6 text-center text-xs text-ink-3">ویدیوی مرتبطی یافت نشد.</div>
                  )}
                </div>
              </aside>
            )}
          </div>
        </div>
      )}

      {/* =========================================================
          PAGE 2: FULL MULTI-TAB YOUTUBE CHANNEL PAGE (VIDEOS, PLAYLISTS, SHORTS, LIVE, ABOUT + SEARCH!)
         ========================================================= */}
      {page === "channel" && (
        <section className="flex flex-col gap-5">
          <button
            type="button"
            onClick={() => setPage("home")}
            className="self-start inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1"
          >
            <ArrowRight className="w-3.5 h-3.5" />
            <span>بازگشت</span>
          </button>

          {loadingChannel ? (
            <div className="py-16 flex items-center justify-center gap-2 text-xs text-ink-3">
              <Loader2 className="w-5 h-5 animate-spin text-accent" />
              <span>در حال بارگذاری کامل کانال، ویدیوها و پلی‌لیست‌ها...</span>
            </div>
          ) : channelData ? (
            <>
              {/* Channel Header Card */}
              <div className="rounded-3xl surface-card overflow-hidden">
                {channelData.banner && (
                  <div className="h-28 sm:h-44 lg:h-52 w-full bg-surface-2 overflow-hidden">
                    <img src={channelData.banner} alt="" className="w-full h-full object-cover" />
                  </div>
                )}

                <div className="p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5 sm:gap-4 min-w-0">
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
                      <div className="text-xs text-ink-3 mt-1 font-tnum flex items-center flex-wrap gap-1.5">
                        {channelData.handle && <span dir="ltr">{channelData.handle}</span>}
                        {channelData.handle && channelData.subscriberCount > 0 && <span>·</span>}
                        {channelData.subscriberCount > 0 && (
                          <span>{formatCompactCount(channelData.subscriberCount)} مشترک</span>
                        )}
                        {channelData.videosCountText && (
                          <>
                            <span>·</span>
                            <span>{formatVideosCountFa(channelData.videosCountText)}</span>
                          </>
                        )}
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

                {/* Channel Tabs + In-Channel Search Bar (Exact YouTube Style!) */}
                <div className="px-4 sm:px-6 border-t border-line flex flex-col md:flex-row md:items-center justify-between gap-2.5 py-2">
                  <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                    {(
                      [
                        ["videos", `ویدیوها (${toFaDigits(channelData.videos.length)})`, Video],
                        ["playlists", `پلی‌لیست‌ها${channelData.playlists?.length ? ` (${toFaDigits(channelData.playlists.length)})` : ""}`, ListVideo],
                        ["shorts", `شورت‌ها${channelData.shorts?.length ? ` (${toFaDigits(channelData.shorts.length)})` : ""}`, Zap],
                        ["live", "پخش زنده", Radio],
                        ["about", "درباره کانال", Info],
                      ] as Array<[ChannelSubTab, string, React.FC<{ className?: string }>]>
                    ).map(([tid, label, Icon]) => (
                      <button
                        key={tid}
                        type="button"
                        onClick={() => switchChannelTab(tid)}
                        className={clsx(
                          "inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full text-xs font-bold whitespace-nowrap transition shrink-0 font-tnum",
                          channelTab === tid
                            ? "bg-ink-1 text-app"
                            : "text-ink-2 hover:bg-surface-2 hover:text-ink-1"
                        )}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>

                  {/* In-Channel Search Input */}
                  <form onSubmit={runChannelSearch} className="flex items-center gap-1.5 w-full md:w-64">
                    <div className="relative flex-1 min-w-0">
                      <Search className="w-3.5 h-3.5 text-ink-3 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        value={channelQuery}
                        onChange={(e) => {
                          setChannelQuery(e.target.value);
                          if (!e.target.value.trim()) setChannelSearchResults(null);
                        }}
                        placeholder="جستجو در همین کانال..."
                        className="w-full h-8 rounded-full bg-app border border-line pr-8 pl-3 text-xs text-ink-1 placeholder:text-ink-3 focus:outline-none focus:border-accent"
                      />
                    </div>
                    {channelSearchResults !== null && (
                      <button
                        type="button"
                        onClick={() => { setChannelQuery(""); setChannelSearchResults(null); }}
                        className="h-8 px-2.5 rounded-full bg-surface-2 text-xs text-ink-2 hover:text-ink-1"
                      >
                        لغو
                      </button>
                    )}
                  </form>
                </div>
              </div>

              {/* Channel Sub-Tab Content */}
              {loadingChannelTab ? (
                <div className="py-12 flex items-center justify-center gap-2 text-xs text-ink-3">
                  <Loader2 className="w-5 h-5 animate-spin text-accent" />
                  <span>در حال بارگذاری...</span>
                </div>
              ) : channelTab === "videos" ? (
                <div className="flex flex-col gap-4">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-1.5">
                      {channelSearchResults === null ? (
                        (
                          [
                            ["latest", "جدیدترین"],
                            ["popular", "محبوب‌ترین"],
                            ["oldest", "قدیمی‌ترین"],
                          ] as Array<[YouTubeChannelSort, string]>
                        ).map(([s, label]) => (
                          <button
                            key={s}
                            type="button"
                            onClick={() => changeChannelSort(s)}
                            className={clsx(
                              "h-8 px-3.5 rounded-full text-xs font-bold border transition",
                              channelSort === s
                                ? "bg-ink-1 text-app border-ink-1"
                                : "bg-surface text-ink-2 border-line hover:text-ink-1"
                            )}
                          >
                            {label}
                          </button>
                        ))
                      ) : (
                        <span className="text-xs font-bold text-ink-1">
                          نتایج جستجوی «{channelQuery}» در این کانال ({toFaDigits(visibleChannelVideos.length)})
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => setHideWatched((v) => !v)}
                      className={clsx(
                        "inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-xs font-bold transition",
                        hideWatched ? "bg-accent text-accent-fg border-accent" : "bg-surface border-line text-ink-2 hover:text-ink-1"
                      )}
                    >
                      <EyeOff className="w-3.5 h-3.5" />
                      <span>مخفی‌سازی دیده‌شده‌ها</span>
                    </button>
                  </div>

                  {visibleChannelVideos.length > 0 ? (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-6">
                        {visibleChannelVideos.map((v) => renderVideoCard(v))}
                      </div>
                      {channelSearchResults === null && channelData.videosContinuation && (
                        <div className="flex justify-center pt-2">
                          <button
                            type="button"
                            disabled={loadingMoreChannel}
                            onClick={loadMoreChannelItems}
                            className="inline-flex items-center gap-2 h-10 px-6 rounded-full bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1 transition disabled:opacity-60"
                          >
                            {loadingMoreChannel && <Loader2 className="w-4 h-4 animate-spin text-accent" />}
                            <span>بارگذاری ویدیوهای بیشتر این کانال</span>
                          </button>
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="rounded-3xl surface-card py-12 text-center text-xs text-ink-3">
                      ویدیویی برای نمایش در این بخش یافت نشد.
                    </div>
                  )}
                </div>
              ) : channelTab === "playlists" ? (
                <div className="flex flex-col gap-4">
                {channelData.playlists && channelData.playlists.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                    {channelData.playlists.map((pl) => {
                      const saved = isPlaylistSaved(pl.playlistId);
                      return (
                        <div
                          key={pl.playlistId}
                          className="group rounded-2xl surface-card overflow-hidden hover:border-line-strong transition flex flex-col"
                        >
                          <button
                            type="button"
                            onClick={() => openYouTubePlaylist(pl.playlistId, pl.title)}
                            className="relative aspect-video bg-surface-2 overflow-hidden text-right"
                          >
                            {pl.thumbnail ? (
                              <img src={pl.thumbnail} alt="" loading="lazy" className="w-full h-full object-cover group-hover:scale-[1.03] transition" />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-ink-3">
                                <ListVideo className="w-8 h-8 opacity-50" />
                              </div>
                            )}
                            <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded-md bg-black/80 text-white text-[10.5px] font-bold font-tnum inline-flex items-center gap-1">
                              <ListVideo className="w-3 h-3" />
                              <span>{pl.videosCount ? `${toFaDigits(pl.videosCount)} ویدیو` : "پلی‌لیست"}</span>
                            </span>
                            <span className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition flex items-center justify-center text-white text-xs font-bold gap-1.5">
                              <Play className="w-4 h-4 fill-current" />
                              <span>پخش کامل پلی‌لیست</span>
                            </span>
                          </button>
                          <div className="p-3.5 flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => openYouTubePlaylist(pl.playlistId, pl.title)}
                              className="min-w-0 flex-1 text-right"
                            >
                              <div className="text-xs font-bold text-ink-1 line-clamp-2">{pl.title}</div>
                              <div className="text-[11px] text-ink-3 truncate mt-1">{pl.channel || channelData.name}</div>
                            </button>
                            <button
                              type="button"
                              title={saved ? "ذخیره شده" : "ذخیره در پلی‌لیست‌های من"}
                              onClick={() => toggleSavedYouTubePlaylist(pl)}
                              className={clsx(
                                "w-8 h-8 rounded-xl border inline-flex items-center justify-center shrink-0 transition",
                                saved ? "bg-accent text-accent-fg border-accent" : "bg-surface-2 border-line text-ink-2 hover:text-ink-1"
                              )}
                            >
                              {saved ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="rounded-3xl surface-card py-12 text-center text-xs text-ink-3">
                    این کانال پلی‌لیست عمومی ثبت‌شده‌ای ندارد.
                  </div>
                )}
                {channelData.playlistsContinuation && (
                  <div className="flex justify-center pt-2">
                    <button
                      type="button"
                      disabled={loadingMoreChannel}
                      onClick={loadMoreChannelItems}
                      className="inline-flex items-center gap-2 h-10 px-6 rounded-full bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1 disabled:opacity-60"
                    >
                      {loadingMoreChannel && <Loader2 className="w-4 h-4 animate-spin text-accent" />}
                      <span>بارگذاری پلی‌لیست‌های بیشتر</span>
                    </button>
                  </div>
                )}
                </div>
              ) : channelTab === "shorts" ? (
                <div className="flex flex-col gap-4">
                {channelData.shorts && channelData.shorts.length > 0 ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5">
                    {channelData.shorts.map((v) => renderVideoCard(v, true))}
                  </div>
                ) : (
                  <div className="rounded-3xl surface-card py-12 text-center text-xs text-ink-3">
                    ویدیوی Short در این کانال یافت نشد.
                  </div>
                )}
                {channelData.shortsContinuation && (
                  <div className="flex justify-center pt-2">
                    <button
                      type="button"
                      disabled={loadingMoreChannel}
                      onClick={loadMoreChannelItems}
                      className="inline-flex items-center gap-2 h-10 px-6 rounded-full bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1 disabled:opacity-60"
                    >
                      {loadingMoreChannel && <Loader2 className="w-4 h-4 animate-spin text-accent" />}
                      <span>بارگذاری شورت‌های بیشتر</span>
                    </button>
                  </div>
                )}
                </div>
              ) : channelTab === "live" ? (
                channelData.live && channelData.live.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-6">
                    {channelData.live.map((v) => renderVideoCard(v))}
                  </div>
                ) : (
                  <div className="rounded-3xl surface-card py-12 text-center text-xs text-ink-3">
                    پخش زنده یا آرشیو استریمی برای این کانال یافت نشد.
                  </div>
                )
              ) : (
                <div className="rounded-3xl surface-card p-6 flex flex-col gap-4 max-w-3xl">
                  <h3 className="text-sm font-bold text-ink-1">درباره {channelData.name}</h3>
                  <p className="text-xs text-ink-2 leading-7 whitespace-pre-wrap">
                    {channelData.description || "توضیحاتی توسط سازنده کانال ثبت نشده است."}
                  </p>
                  <div className="flex items-center flex-wrap gap-2 pt-2 border-t border-line">
                    <a
                      href={`https://www.youtube.com/channel/${channelData.channelId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1"
                    >
                      <Youtube className="w-4 h-4 text-red-500" />
                      <span>باز کردن در یوتیوب</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(`https://www.youtube.com/channel/${channelData.channelId}`);
                        addToast("لینک کانال کپی شد.");
                      }}
                      className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>کپی لینک کانال</span>
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="py-12 text-center text-xs text-ink-3">کانال مورد نظر بارگذاری نشد.</div>
          )}
        </section>
      )}

      {/* =========================================================
          PAGE 3: HOME FEED & SEARCH RESULTS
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
                onClick={() =>
                  page === "search"
                    ? runSearch(query)
                    : hasPersonalProfile
                    ? loadForYouFeed(region)
                    : loadRandomFeed(region)
                }
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-accent text-accent-fg text-xs font-bold"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>تلاش مجدد</span>
              </button>
            </div>
          ) : (
            <>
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
                                {ch.subscribers ? `${formatCompactCount(ch.subscribers)} مشترک` : "مشاهده ویدیوها و پلی‌لیست‌ها"}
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

              {page === "search" && searchPlaylists.length > 0 && (
                <div className="flex flex-col gap-2.5">
                  <h3 className="text-xs font-bold text-ink-3 flex items-center gap-1.5">
                    <ListVideo className="w-3.5 h-3.5" />
                    <span>پلی‌لیست‌های یوتیوب</span>
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                    {searchPlaylists.slice(0, 8).map((pl) => {
                      const saved = isPlaylistSaved(pl.playlistId);
                      return (
                        <div
                          key={pl.playlistId}
                          className="group rounded-2xl surface-card overflow-hidden hover:border-line-strong transition flex flex-col"
                        >
                          <button
                            type="button"
                            onClick={() => openYouTubePlaylist(pl.playlistId, pl.title)}
                            className="relative aspect-video bg-surface-2 overflow-hidden text-right"
                          >
                            {pl.thumbnail && (
                              <img src={pl.thumbnail} alt="" className="w-full h-full object-cover group-hover:scale-[1.03] transition" />
                            )}
                            <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded-md bg-black/80 text-white text-[10.5px] font-bold font-tnum inline-flex items-center gap-1">
                              <ListVideo className="w-3 h-3" />
                              <span>{pl.videosCount ? `${toFaDigits(pl.videosCount)} ویدیو` : "پلی‌لیست"}</span>
                            </span>
                          </button>
                          <div className="p-3 flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => openYouTubePlaylist(pl.playlistId, pl.title)}
                              className="min-w-0 flex-1 text-right"
                            >
                              <div className="text-xs font-bold text-ink-1 line-clamp-2">{pl.title}</div>
                              {pl.channel && <div className="text-[11px] text-ink-3 truncate mt-1">{pl.channel}</div>}
                            </button>
                            <button
                              type="button"
                              title={saved ? "حذف از پلی‌لیست‌های من" : "ذخیره پلی‌لیست"}
                              onClick={() => toggleSavedYouTubePlaylist(pl)}
                              className={clsx(
                                "w-8 h-8 rounded-xl border inline-flex items-center justify-center shrink-0 transition",
                                saved ? "bg-accent text-accent-fg border-accent" : "bg-surface-2 border-line text-ink-2 hover:text-ink-1"
                              )}
                            >
                              {saved ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {visibleFeedVideos.length > 0 ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-6">
                    {visibleFeedVideos.map((v) => renderVideoCard(v))}
                  </div>
                  {page === "search" && searchContinuation && (
                    <div className="flex justify-center pt-2">
                      <button
                        type="button"
                        disabled={loadingMoreSearch}
                        onClick={loadMoreSearchItems}
                        className="inline-flex items-center gap-2 h-10 px-6 rounded-full bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1 transition disabled:opacity-60"
                      >
                        {loadingMoreSearch && <Loader2 className="w-4 h-4 animate-spin text-accent" />}
                        <span>بارگذاری نتایج بیشتر</span>
                      </button>
                    </div>
                  )}
                </>
              ) : (
                (page === "home" || (searchChannels.length === 0 && searchPlaylists.length === 0)) && (
                  <div className="rounded-3xl surface-card py-12 px-6 text-center flex flex-col items-center gap-3">
                    <Video className="w-8 h-8 text-ink-3" />
                    <div className="text-sm font-bold text-ink-1">
                      {hideWatched && feedVideos.length > 0
                        ? "همه ویدیوهای این بخش قبلاً توسط شما دیده شده‌اند"
                        : "ویدیویی برای این بخش دریافت نشد"}
                    </div>
                    <div className="flex items-center gap-2 flex-wrap justify-center">
                      {hideWatched && feedVideos.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setHideWatched(false)}
                          className="h-9 px-4 rounded-full bg-surface-2 border border-line text-xs font-bold text-ink-1"
                        >
                          نمایش ویدیوهای دیده‌شده
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => (hasPersonalProfile ? loadForYouFeed(region) : loadRandomFeed(region))}
                        className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-accent text-accent-fg text-xs font-bold"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>بازگشت به فید اصلی</span>
                      </button>
                    </div>
                  </div>
                )
              )}
            </>
          )}
        </section>
      )}

      {/* =========================================================
          PAGE 4: SUBSCRIPTIONS
         ========================================================= */}
      {page === "subscriptions" && (
        <section className="flex flex-col gap-5">
          {data.youtubeSubscriptions.length > 0 ? (
            <>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 flex-1 min-w-0">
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
                <button
                  type="button"
                  disabled={loadingSubs}
                  onClick={() => setSubsRefreshTick((t) => t + 1)}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1 shrink-0"
                >
                  <RefreshCw className={clsx("w-3.5 h-3.5", loadingSubs && "animate-spin")} />
                  <span>به‌روزرسانی</span>
                </button>
              </div>

              {loadingSubs ? (
                <div className="py-12 flex items-center justify-center gap-2 text-xs text-ink-3">
                  <Loader2 className="w-5 h-5 animate-spin text-accent" />
                  <span>در حال دریافت تازه‌ترین ویدیوهای کانال‌های اشتراکی شما...</span>
                </div>
              ) : subsFeed.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-6">
                  {subsFeed.map((v) => renderVideoCard(v))}
                </div>
              ) : (
                <div className="py-10 text-center text-xs text-ink-3">روی هر کانال بالا کلیک کنید تا ویدیوها و پلی‌لیست‌هایش را ببینید.</div>
              )}
            </>
          ) : (
            <div className="rounded-3xl surface-card py-14 px-6 text-center flex flex-col items-center gap-3">
              <Tv className="w-8 h-8 text-ink-3" />
              <div className="text-sm font-bold text-ink-1">هنوز در هیچ کانالی عضو نشده‌اید</div>
              <p className="text-xs text-ink-3 max-w-md leading-6">
                کانال‌های مورد علاقه‌تان را جستجو کرده و روی «عضویت» بزنید تا تازه‌ترین ویدیوهایشان همیشه اینجا نمایش داده شوند.
              </p>
            </div>
          )}
        </section>
      )}

      {/* =========================================================
          PAGE 5: LIKED VIDEOS
         ========================================================= */}
      {page === "liked" && (
        <section className="flex flex-col gap-4">
          {data.youtubeLikedVideos.length > 0 ? (
            <>
              <h3 className="text-sm font-bold text-ink-1">
                ویدیوهای پسندیده‌شده شما ({toFaDigits(data.youtubeLikedVideos.length)})
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-6">
                {data.youtubeLikedVideos.map((it) =>
                  renderVideoCard({
                    videoId: it.videoId || it.id,
                    title: it.title,
                    channel: it.channel || "YouTube",
                    durationSec: it.durationSec || 0,
                    thumbnail: it.thumbnail || getThumbnailUrl(it.videoId || "", data.settings.ytProxyUrl),
                  })
                )}
              </div>
            </>
          ) : (
            <div className="rounded-3xl surface-card py-14 px-6 text-center flex flex-col items-center gap-2.5">
              <Heart className="w-8 h-8 text-ink-3" />
              <div className="text-sm font-bold text-ink-1">هنوز ویدیویی را لایک نکرده‌اید</div>
              <p className="text-xs text-ink-3 max-w-md leading-6">
                روی آیکون قلب کارت‌ها یا دکمه «پسندیدن» زیر هر ویدیو بزنید تا علاوه بر ذخیره در اینجا، فید «برای شما» دقیق‌تر شود.
              </p>
            </div>
          )}
        </section>
      )}

      {/* =========================================================
          PAGE 6: SAVED YOUTUBE PLAYLISTS
         ========================================================= */}
      {page === "myPlaylists" && (
        <section className="flex flex-col gap-5">
          <form onSubmit={handleImportPlaylistUrl} className="rounded-2xl surface-card p-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <div className="relative flex-1 min-w-0">
              <Link2 className="w-4 h-4 text-ink-3 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={importPlaylistUrl}
                onChange={(e) => setImportPlaylistUrl(e.target.value)}
                placeholder="لینک هر پلی‌لیست یوتیوب (youtube.com/playlist?list=...) را برای افزودن وارد کنید..."
                className="sb-field pr-9"
              />
            </div>
            <button
              type="submit"
              disabled={importingPlaylist}
              className="h-10 px-5 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-60"
            >
              {importingPlaylist ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              <span>ذخیره پلی‌لیست</span>
            </button>
          </form>

          {data.youtubeSavedPlaylists.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {data.youtubeSavedPlaylists.map((pl) => (
                <div
                  key={pl.playlistId}
                  className="group rounded-2xl surface-card overflow-hidden hover:border-line-strong transition flex flex-col"
                >
                  <button
                    type="button"
                    onClick={() => openYouTubePlaylist(pl.playlistId, pl.title)}
                    className="relative aspect-video bg-surface-2 overflow-hidden text-right"
                  >
                    {pl.thumbnail ? (
                      <img src={pl.thumbnail} alt="" loading="lazy" className="w-full h-full object-cover group-hover:scale-[1.03] transition" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-ink-3">
                        <ListVideo className="w-8 h-8 opacity-50" />
                      </div>
                    )}
                    <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded-md bg-black/80 text-white text-[10.5px] font-bold font-tnum inline-flex items-center gap-1">
                      <ListVideo className="w-3 h-3" />
                      <span>{pl.videosCount ? `${toFaDigits(pl.videosCount)} ویدیو` : "پلی‌لیست"}</span>
                    </span>
                  </button>
                  <div className="p-3.5 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => openYouTubePlaylist(pl.playlistId, pl.title)}
                      className="min-w-0 flex-1 text-right"
                    >
                      <div className="text-xs font-bold text-ink-1 line-clamp-2">{pl.title}</div>
                      {pl.channel && <div className="text-[11px] text-ink-3 truncate mt-1">{pl.channel}</div>}
                    </button>
                    <button
                      type="button"
                      title="حذف پلی‌لیست"
                      onClick={() => toggleSavedYouTubePlaylist(pl)}
                      className="w-8 h-8 rounded-xl text-danger hover:bg-danger-soft inline-flex items-center justify-center shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-3xl surface-card py-14 px-6 text-center flex flex-col items-center gap-2.5">
              <ListVideo className="w-8 h-8 text-ink-3" />
              <div className="text-sm font-bold text-ink-1">هنوز پلی‌لیستی ذخیره نکرده‌اید</div>
              <p className="text-xs text-ink-3 max-w-md leading-6">
                روی دکمه «+» پلی‌لیست‌های هر کانال بزنید یا لینک پلی‌لیست یوتیوب را در کادر بالا وارد کنید.
              </p>
            </div>
          )}
        </section>
      )}

      {/* =========================================================
          PAGE 7: WATCH LATER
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
          PAGE 8: WATCH HISTORY + GOOGLE TAKEOUT REAL YOUTUBE HISTORY IMPORTER
         ========================================================= */}
      {page === "history" && (
        <section className="flex flex-col gap-5">
          {/* Real YouTube Past History Import Card */}
          <div className="rounded-2xl surface-card p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-ink-1 flex items-center gap-2">
                <Upload className="w-4 h-4 text-accent shrink-0" />
                <span>وارد کردن تاریخچه واقعی گذشته از اکانت یوتیوب (Google Takeout)</span>
              </h3>
              <p className="text-xs text-ink-2 leading-6 mt-1">
                چون API گوگل اجازه خواندن تاریخچه گذشته را نمی‌دهد، فایل <code className="px-1.5 py-0.5 rounded bg-surface-2 font-tnum" dir="ltr">watch-history.json</code> (از takeout.google.com) را اینجا انتخاب کنید تا تمام ویدیوهایی که قبلاً در یوتیوب دیده‌اید با نشان <strong>«دیده شده در YT»</strong> و نوار قرمز مشخص شوند و فید «برای شما» دقیقاً مثل اکانت یوتیوبتان شود. همچنین هر ویدیویی که با <strong>پلیر رسمی یوتیوب</strong> اینجا ببینید، مستقیم در تاریخچه اکانت یوتیوب شما هم ثبت می‌شود.
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <input
                ref={takeoutInputRef}
                type="file"
                accept=".json,.html,.txt"
                onChange={handleTakeoutUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => takeoutInputRef.current?.click()}
                className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold transition"
              >
                <Upload className="w-4 h-4" />
                <span>انتخاب فایل تاریخچه یوتیوب</span>
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between flex-wrap gap-2">
            <h3 className="text-sm font-bold text-ink-1 font-tnum">
              تاریخچه تماشا ({toFaDigits(data.youtubeHistory.length)} ویدیوی اخیر · {toFaDigits(watchedTotalCount)} کل دیده‌شده‌ها)
            </h3>
            {data.youtubeHistory.length > 0 && (
              <button
                type="button"
                onClick={clearYouTubeHistory}
                className="h-8 px-3 rounded-full bg-danger-soft text-danger text-xs font-bold"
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
              <div className="text-sm font-bold text-ink-1">هنوز ویدیویی در تاریخچه ثبت نشده است</div>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
