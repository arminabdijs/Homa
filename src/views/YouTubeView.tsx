import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  BellRing,
  BookmarkCheck,
  BookOpen,
  Check,
  CheckCheck,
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
import type { MediaItem, VideoTimestampNote, VideoWatchProgress, YouTubeEngineMode } from "../types/planner";
import {
  fetchFullYouTubeAccountSync,
  fetchRealYouTubeHistory,
  fetchSearchSuggestions,
  fetchSubscriptionUpdates,
  fetchTrendingVideos,
  fetchWatchDetails,
  fetchYouTubeChannel,
  fetchYouTubeComments,
  fetchYouTubeMix,
  fetchYouTubePlaylistItems,
  fetchYouTubeVideoMeta,
  formatCompactCount,
  formatDuration,
  formatRelativeTimeFa,
  formatVideosCountFa,
  getEffectiveProxyUrl,
  getFastThumbnailUrl,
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
  type YouTubeCommentSort,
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
  buildUniversalForYouWithMixes,
  buildUniversalPersonalizedChips,
  CURATED_INTEREST_TOPICS,
  fetchMoreForYouVideos,
  fetchMoreRandomVideos,
  hasUserPersonalSignals,
  type PersonalizedTopicChip,
} from "../lib/youtubeAccount";
import { getBidiTextClasses } from "../lib/textDir";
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

type ActiveFeedMode =
  | { kind: "for-you" }
  | { kind: "random" }
  | { kind: "trending" }
  | { kind: "query"; query: string }
  | { kind: "channel"; channelId: string }
  | { kind: "subs-latest" }
  | { kind: "liked" };

interface NavSnapshot {
  id: number;
  page: YtPage;
  scrollTop: number;
  watchItem?: MediaItem | null;
  ytQueue?: { playlistId?: string; isMix?: boolean; title: string; items: MediaItem[] } | null;
  channelId?: string | null;
  channelData?: YouTubeChannelPage | null;
  channelTab?: ChannelSubTab;
  channelSort?: YouTubeChannelSort;
  channelQuery?: string;
  channelSearchResults?: YouTubeVideoCard[] | null;
  query?: string;
  searchFilter?: YouTubeSearchFilter;
  searchSort?: YouTubeSearchSort;
  searchDuration?: YouTubeSearchDuration;
  searchUpload?: YouTubeSearchUpload;
  searchChannels?: YouTubeChannelCard[];
  searchPlaylists?: YouTubePlaylistCard[];
  searchContinuation?: string;
  activeChipId?: string;
  activeFeedMode?: ActiveFeedMode;
  feedVideos?: YouTubeVideoCard[];
  feedContinuation?: string;
  feedPageIdx?: number;
  feedHasMore?: boolean;
}

function getMainScrollTop(): number {
  const mainEl = document.getElementById("sb-main-scroll");
  return mainEl ? mainEl.scrollTop : window.scrollY || 0;
}

function setMainScrollTop(top: number, smooth = false) {
  const target = Math.max(0, Math.floor(top));
  const mainEl = document.getElementById("sb-main-scroll");
  if (mainEl) {
    mainEl.scrollTo({ top: target, behavior: smooth ? "smooth" : "auto" });
  } else {
    window.scrollTo({ top: target, behavior: smooth ? "smooth" : "auto" });
  }
}

function scrollMainToTop() {
  setMainScrollTop(0, true);
}

const HOME_INSTANT_KEY = "sb_yt_home_instant_v1";

function loadInstantHomeCache(): YouTubeVideoCard[] {
  try {
    const raw = localStorage.getItem(HOME_INSTANT_KEY);
    if (!raw) return [];
    const p = JSON.parse(raw) as { items?: YouTubeVideoCard[]; ts?: number };
    if (Array.isArray(p?.items) && p.items.length > 0 && p.ts && Date.now() - p.ts < 6 * 3600 * 1000) {
      return p.items;
    }
  } catch {}
  return [];
}

const HOME_MIXES_KEY = "sb_yt_home_mixes_v1";

function loadInstantMixesCache(): YouTubePlaylistCard[] {
  try {
    const raw = localStorage.getItem(HOME_MIXES_KEY);
    if (!raw) return [];
    const p = JSON.parse(raw) as { mixes?: YouTubePlaylistCard[]; ts?: number };
    if (Array.isArray(p?.mixes) && p.mixes.length > 0 && p.ts && Date.now() - p.ts < 6 * 3600 * 1000) {
      return p.mixes;
    }
  } catch {}
  return [];
}

function saveInstantMixesCache(mixes: YouTubePlaylistCard[]) {
  if (!mixes.length) return;
  try {
    localStorage.setItem(HOME_MIXES_KEY, JSON.stringify({ mixes: mixes.slice(0, 16), ts: Date.now() }));
  } catch {}
}

function saveInstantHomeCache(items: YouTubeVideoCard[]) {
  if (!items.length) return;
  try {
    localStorage.setItem(HOME_INSTANT_KEY, JSON.stringify({ items: items.slice(0, 36), ts: Date.now() }));
  } catch {}
}


/* =========================================================================
   RICH BILINGUAL TEXT RENDERER (Clickable Timestamps + URLs + Clean BiDi)
   ========================================================================= */
function renderRichText(raw: string, onJump: (sec: number) => void): React.ReactNode {
  const clean = raw.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ").trim();
  const parts = clean.split(/(https?:\/\/[^\s]+|\b(?:\d{1,2}:)?\d{1,2}:\d{2}\b)/g);
  return parts.map((part, i) => {
    if (/^https?:\/\//i.test(part)) {
      return (
        <a
          key={i}
          href={part}
          target="_blank"
          rel="noopener noreferrer"
          dir="ltr"
          className="text-accent hover:underline break-all font-en"
        >
          {part}
        </a>
      );
    }
    if (/^(?:\d{1,2}:)?\d{1,2}:\d{2}$/.test(part)) {
      const segs = part.split(":").map(Number);
      const sec = segs.length === 3 ? segs[0] * 3600 + segs[1] * 60 + segs[2] : segs[0] * 60 + segs[1];
      return (
        <button
          key={i}
          type="button"
          dir="ltr"
          onClick={() => onJump(sec)}
          className="text-accent font-en font-semibold hover:underline mx-0.5 tabular-nums"
        >
          {part}
        </button>
      );
    }
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}

/* =========================================================================
   ISOLATED LEAF COMPONENTS (60fps Scroll & Zero Video-Tick Grid Re-Renders)
   ========================================================================= */

const InfiniteScrollSentinel: React.FC<{
  hasMore: boolean;
  loading: boolean;
  label?: string;
  onLoadMore: () => void;
}> = ({ hasMore, loading, label = "بارگذاری ویدیوهای بیشتر", onLoadMore }) => {
  const ref = useRef<HTMLDivElement>(null);
  const cbRef = useRef(onLoadMore);
  cbRef.current = onLoadMore;
  const loadingRef = useRef(loading);
  loadingRef.current = loading;

  useEffect(() => {
    const el = ref.current;
    if (!el || !hasMore) return;
    const scrollRoot = document.getElementById("sb-main-scroll");

    // 1. Primary: IntersectionObserver scoped directly to #sb-main-scroll (triggers 900px BEFORE reaching bottom!)
    let io: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
      io = new IntersectionObserver(
        (entries) => {
          if (entries[0]?.isIntersecting && !loadingRef.current) {
            cbRef.current();
          }
        },
        { root: scrollRoot || null, rootMargin: "900px 0px" }
      );
      io.observe(el);
    }

    // 2. Safety-net scroll listener on #sb-main-scroll (guarantees load even on rapid scrollbar drags!)
    let throttleId: number | null = null;
    const onScroll = () => {
      if (throttleId !== null || loadingRef.current) return;
      throttleId = window.setTimeout(() => {
        throttleId = null;
        if (!scrollRoot || loadingRef.current) return;
        const distToBottom = scrollRoot.scrollHeight - scrollRoot.scrollTop - scrollRoot.clientHeight;
        if (distToBottom < 950) {
          cbRef.current();
        }
      }, 150);
    };
    scrollRoot?.addEventListener("scroll", onScroll, { passive: true });
    // Immediate check for tall screens / post-filter grids where sentinel is already in view
    const initCheck = window.setTimeout(() => {
      if (!scrollRoot || loadingRef.current) return;
      const dist = scrollRoot.scrollHeight - scrollRoot.scrollTop - scrollRoot.clientHeight;
      if (dist < 650) cbRef.current();
    }, 350);

    return () => {
      window.clearTimeout(initCheck);
      io?.disconnect();
      scrollRoot?.removeEventListener("scroll", onScroll);
      if (throttleId !== null) window.clearTimeout(throttleId);
    };
  }, [hasMore]);

  // Re-check immediately after a batch finishes loading (fixes IntersectionObserver staying idle when still in view!)
  useEffect(() => {
    if (loading || !hasMore) return;
    const tid = window.setTimeout(() => {
      const scrollRoot = document.getElementById("sb-main-scroll");
      if (!scrollRoot || loadingRef.current) return;
      const dist = scrollRoot.scrollHeight - scrollRoot.scrollTop - scrollRoot.clientHeight;
      if (dist < 750) cbRef.current();
    }, 280);
    return () => window.clearTimeout(tid);
  }, [loading, hasMore]);

  if (!hasMore) return null;
  return (
    <div ref={ref} className="flex flex-col items-center justify-center py-6 gap-2">
      {loading ? (
        <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-surface-2 border border-line text-xs text-ink-2 font-bold">
          <Loader2 className="w-4 h-4 animate-spin text-accent" />
          <span>در حال بارگذاری موارد بیشتر...</span>
        </div>
      ) : (
        <button
          type="button"
          onClick={onLoadMore}
          className="inline-flex items-center gap-2 h-9 px-5 rounded-full bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1 transition"
        >
          <span>{label}</span>
        </button>
      )}
    </div>
  );
};

const CommentItemCard = memo<{
  c: YouTubeComment;
  onJump: (sec: number) => void;
}>(({ c, onJump }) => {
  const [expanded, setExpanded] = useState(false);
  const bidi = getBidiTextClasses(c.text);
  const isLong = c.text.length > 320 || c.text.split("\n").length > 5;
  const authorIsLatin = /^[A-Za-z0-9@._\-\s]+$/.test(c.author);

  return (
    <article className="flex items-start gap-3 p-3 rounded-2xl bg-app/60 border border-line/60 hover:border-line transition">
      <div className="w-9 h-9 rounded-full bg-surface-2 border border-line overflow-hidden flex items-center justify-center text-xs font-bold text-ink-2 shrink-0 mt-0.5">
        {c.avatar ? (
          <img src={c.avatar} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover" />
        ) : (
          (c.author.replace(/^@/, "") || "U").charAt(0).toUpperCase()
        )}
      </div>

      <div className="min-w-0 flex-1 flex flex-col gap-1.5">
        {/* Author Header Row */}
        <div className="flex items-center flex-wrap gap-2 text-xs">
          <span
            dir={authorIsLatin ? "ltr" : "auto"}
            className={clsx(
              "font-bold text-ink-1 inline-flex items-center gap-1",
              authorIsLatin ? "font-en text-[12.5px]" : "font-fa",
              c.verified && "px-2 py-0.5 rounded-full bg-surface-2 border border-line"
            )}
          >
            <span>{c.author}</span>
            {c.verified && <CheckCircle2 className="w-3.5 h-3.5 text-accent shrink-0" />}
          </span>

          {c.pinned && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-accent-soft border border-accent-border text-[10.5px] font-bold text-accent">
              <Pin className="w-2.5 h-2.5" />
              <span>سنجاق‌شده</span>
            </span>
          )}

          {c.time && (
            <span className="text-[11px] text-ink-3 font-fa">
              {formatRelativeTimeFa(c.time)}
            </span>
          )}
        </div>

        {/* Crisp Bilingual Comment Body: Vazirmatn (RTL) for Persian, Roboto Flex (LTR) for English! */}
        <p
          dir={bidi.dir}
          className={clsx(
            bidi.className,
            "text-ink-1/90 whitespace-pre-wrap break-words",
            bidi.dir === "ltr" ? "text-[13.5px] leading-[1.65]" : "text-[13.5px] leading-[1.85]",
            !expanded && isLong && "line-clamp-4"
          )}
        >
          {renderRichText(c.text, onJump)}
        </p>

        {isLong && (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className={clsx(
              "text-xs font-bold text-accent hover:underline w-fit",
              bidi.dir === "ltr" ? "self-end font-en" : "self-start font-fa"
            )}
          >
            {expanded
              ? bidi.dir === "ltr" ? "Show less" : "نمایش کمتر"
              : bidi.dir === "ltr" ? "Read more" : "بیشتر بخوانید"}
          </button>
        )}

        {/* Footer Metrics */}
        <div className="flex items-center gap-3.5 mt-0.5 text-[11.5px] text-ink-3 font-tnum">
          <span className="inline-flex items-center gap-1.5 text-ink-2">
            <ThumbsUp className="w-3.5 h-3.5" />
            <span>{c.likes > 0 ? formatCompactCount(c.likes) : "۰"}</span>
          </span>
          {c.hearted && (
            <span className="inline-flex items-center gap-1 text-danger font-bold text-[11px]">
              <Heart className="w-3.5 h-3.5 fill-current" />
              <span>قلب سازنده</span>
            </span>
          )}
          {c.replyCount ? (
            <span className="inline-flex items-center gap-1 text-accent font-bold">
              <MessageSquare className="w-3 h-3" />
              <span>{toFaDigits(c.replyCount)} پاسخ</span>
            </span>
          ) : null}
        </div>
      </div>
    </article>
  );
});

const LiveChapterBar: React.FC<{
  chapters: YouTubeChapter[];
  onJump: (sec: number) => void;
}> = ({ chapters, onJump }) => {
  const currentTime = usePlannerStore((s) => s.mediaPlayer.currentTime);
  if (!chapters.length) return null;

  let activeIdx = 0;
  for (let i = 0; i < chapters.length; i++) {
    if (currentTime >= chapters[i].timeSec) activeIdx = i;
  }

  return (
    <section className="rounded-2xl surface-card p-4 flex flex-col gap-2.5">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-bold text-ink-1 flex items-center gap-1.5">
          <BookOpen className="w-4 h-4 text-accent" />
          <span>فصل‌بندی ویدیو ({toFaDigits(chapters.length)} بخش)</span>
        </h3>
        <span className="text-[11px] text-ink-3">برای پرش مستقیم کلیک کنید</span>
      </div>
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        {chapters.map((ch, idx) => {
          const active = idx === activeIdx;
          const chBidi = getBidiTextClasses(ch.title);
          return (
            <button
              key={`${ch.timeSec}_${idx}`}
              type="button"
              onClick={() => onJump(ch.timeSec)}
              className={clsx(
                "flex items-center gap-2 px-3 py-2 rounded-xl border text-right shrink-0 transition max-w-[240px]",
                active
                  ? "bg-accent-soft border-accent-border text-accent"
                  : "bg-app border-line text-ink-1 hover:border-line-strong"
              )}
            >
              <span className="px-1.5 py-0.5 rounded bg-surface-2 text-[10.5px] font-en font-bold shrink-0 tabular-nums" dir="ltr">
                {ch.timeText || formatDuration(ch.timeSec) || "0:00"}
              </span>
              <span dir={chBidi.dir} className={clsx("text-xs font-bold truncate", chBidi.dir === "ltr" ? "font-en" : "font-fa")}>
                {ch.title}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
};

const VideoNotesStudio: React.FC<{
  videoId: string;
  videoTitle: string;
  notes: VideoTimestampNote[];
  capturedSec: number | null;
  onCaptureCurrent: (sec: number | null) => void;
  onAddNote: (videoId: string, timeSec: number, text: string) => void;
  onDeleteNote: (videoId: string, noteId: string) => void;
  onExportVault: (videoTitle: string, videoId: string) => void;
  onJump: (sec: number) => void;
}> = ({
  videoId,
  videoTitle,
  notes,
  capturedSec,
  onCaptureCurrent,
  onAddNote,
  onDeleteNote,
  onExportVault,
  onJump,
}) => {
  const currentTime = usePlannerStore((s) => s.mediaPlayer.currentTime);
  const [noteText, setNoteText] = useState("");
  const effectiveSec = capturedSec !== null ? capturedSec : Math.floor(currentTime || 0);

  return (
    <section className="rounded-2xl surface-card p-4 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h3 className="text-xs font-bold text-ink-1 flex items-center gap-1.5">
          <StickyNote className="w-4 h-4 text-accent" />
          <span>یادداشت زمانی روی این ویدیو ({toFaDigits(notes.length)})</span>
        </h3>
        {notes.length > 0 && (
          <button
            type="button"
            onClick={() => onExportVault(videoTitle, videoId)}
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
          if (!noteText.trim()) return;
          onAddNote(videoId, effectiveSec, noteText);
          setNoteText("");
          onCaptureCurrent(null);
        }}
        className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
      >
        <button
          type="button"
          onClick={() => onCaptureCurrent(Math.floor(currentTime || 0))}
          title="ثبت ثانیه فعلی ویدیو"
          className="h-9 px-3 rounded-xl bg-surface-2 border border-line text-xs font-en font-bold text-accent shrink-0 tabular-nums"
          dir="ltr"
        >
          {formatDuration(effectiveSec) || "0:00"}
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

      {notes.length > 0 && (
        <div className="flex flex-col gap-1.5 max-h-56 overflow-y-auto">
          {notes.map((n) => {
            const nb = getBidiTextClasses(n.text);
            return (
              <div
                key={n.id}
                className="flex items-start justify-between gap-2.5 p-2.5 rounded-xl bg-app border border-line text-xs"
              >
                <div className="flex items-start gap-2 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => onJump(n.timeSec)}
                    className="px-2 py-0.5 rounded-lg bg-accent-soft text-accent font-en font-bold hover:bg-accent hover:text-accent-fg shrink-0 transition tabular-nums"
                    dir="ltr"
                  >
                    {formatDuration(n.timeSec) || "0:00"}
                  </button>
                  <p dir={nb.dir} className={clsx(nb.className, "text-ink-1 leading-5 break-words flex-1")}>
                    {n.text}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onDeleteNote(videoId, n.id)}
                  className="w-6 h-6 rounded-lg text-ink-3 hover:text-danger hover:bg-danger-soft inline-flex items-center justify-center shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};

interface VideoCardProps {
  v: YouTubeVideoCard;
  compactShort?: boolean;
  thumbSrc: string;
  watchPct: number;
  watchedSec: number;
  isWatched: boolean;
  fromYtImport: boolean;
  isNewSubUpload: boolean;
  liked: boolean;
  savedWL: boolean;
  onWatch: (v: YouTubeVideoCard) => void;
  onOpenChannel: (cid?: string) => void;
  onHoverPrefetch: (vid: string) => void;
  onToggleWatched: (v: YouTubeVideoCard) => void;
  onToggleLike: (v: YouTubeVideoCard) => void;
  onToggleWatchLater: (v: YouTubeVideoCard) => void;
  onAddQueue: (v: YouTubeVideoCard) => void;
}

const YouTubeVideoCardItem = memo<VideoCardProps>(
  ({
    v,
    compactShort = false,
    thumbSrc,
    watchPct,
    watchedSec,
    isWatched,
    fromYtImport,
    isNewSubUpload,
    liked,
    savedWL,
    onWatch,
    onOpenChannel,
    onHoverPrefetch,
    onToggleWatched,
    onToggleLike,
    onToggleWatchLater,
    onAddQueue,
  }) => {
    const titleBidi = getBidiTextClasses(v.title);
    return (
      <article
        onMouseEnter={() => onHoverPrefetch(v.videoId)}
        className="group yt-card-opt flex flex-col gap-2.5 min-w-0"
      >
        <div
          className={clsx(
            "relative rounded-2xl overflow-hidden bg-surface-2 border shadow-xs transition",
            isNewSubUpload ? "border-red-500/60 ring-1 ring-red-500/30" : "border-line/70",
            compactShort ? "aspect-[9/16]" : "aspect-video"
          )}
        >
          <button
            type="button"
            onClick={() => onWatch(v)}
            className="w-full h-full block text-right"
          >
            <img
              src={thumbSrc}
              alt={v.title}
              loading="lazy"
              decoding="async"
              className={clsx(
                "w-full h-full object-cover group-hover:scale-[1.03] transition duration-300",
                isWatched && watchPct >= 90 && "opacity-75 group-hover:opacity-100"
              )}
            />
          </button>

          {/* Top-Right Status Badge: NEW Upload OR Watched */}
          {isNewSubUpload && !isWatched ? (
            <span className="pointer-events-none absolute top-2 right-2 px-2 py-0.5 rounded-md bg-red-600 text-white text-[10px] font-bold inline-flex items-center gap-1 shadow-md">
              <Sparkles className="w-3 h-3" />
              <span>جدید</span>
            </span>
          ) : isWatched ? (
            <span className="pointer-events-none absolute top-2 right-2 px-2 py-0.5 rounded-md bg-black/85 backdrop-blur-xs border border-white/15 text-white text-[10px] font-bold inline-flex items-center gap-1 shadow-md">
              <CheckCircle2 className={clsx("w-3 h-3 shrink-0", watchPct >= 90 ? "text-emerald-400" : "text-red-400")} />
              <span className="font-tnum">
                {watchPct >= 90
                  ? fromYtImport
                    ? "۱۰۰٪ دیده شده (YT)"
                    : "۱۰۰٪ دیده شده"
                  : watchedSec > 0 && v.durationSec > 0
                  ? `${formatDuration(watchedSec)} / ${formatDuration(v.durationSec)} (${toFaDigits(watchPct)}٪)`
                  : watchPct > 0
                  ? `${toFaDigits(watchPct)}٪ دیده شده${fromYtImport ? " (YT)" : ""}`
                  : watchedSec > 0
                  ? `${formatDuration(watchedSec)} دیده شده`
                  : "دیده شده"}
              </span>
            </span>
          ) : null}

          {/* Duration / LIVE pill */}
          {v.isLive || v.durationSec === -1 ? (
            <span className="pointer-events-none absolute bottom-2.5 left-2 px-2 py-0.5 rounded-md bg-red-600 text-white text-[10px] font-bold tracking-wide">
              LIVE
            </span>
          ) : v.durationSec > 0 && !compactShort ? (
            <span
              className="pointer-events-none absolute bottom-2.5 left-2 px-1.5 py-0.5 rounded-md bg-black/80 backdrop-blur-xs text-white text-[11px] font-en font-bold tabular-nums"
              dir="ltr"
            >
              {formatDuration(v.durationSec)}
            </span>
          ) : null}

          {/* Quick Hover / Touch Actions: Watched Toggle, Queue, Like, Watch Later */}
          <div className="absolute top-2 left-2 flex items-center gap-1">
            <button
              type="button"
              title={isWatched ? "برداشتن نشان دیده شده" : "علامت‌گذاری به عنوان دیده شده"}
              onClick={(e) => {
                e.stopPropagation();
                onToggleWatched(v);
              }}
              className={clsx(
                "w-7 h-7 sm:w-8 sm:h-8 rounded-xl backdrop-blur-md flex items-center justify-center transition",
                isWatched
                  ? "bg-emerald-600/90 text-white opacity-100"
                  : "bg-black/70 text-white hover:bg-black opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
              )}
            >
              <Eye className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>

            <button
              type="button"
              title="افزودن به صف پخش بعدی"
              onClick={(e) => {
                e.stopPropagation();
                onAddQueue(v);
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
                onToggleLike(v);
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
                onToggleWatchLater(v);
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

          {/* Crisp YouTube-Style Red Watch Progress Bar */}
          {isWatched && (
            <div className="pointer-events-none absolute bottom-0 inset-x-0 h-1.5 bg-black/45">
              <div
                className="h-full bg-red-600 transition-all"
                style={{ width: `${Math.min(100, Math.max(watchPct, 3))}%` }}
              />
            </div>
          )}
        </div>

        <div className="flex items-start gap-2.5 px-0.5">
          {!compactShort && (
            <button
              type="button"
              disabled={!v.channelId}
              onClick={() => onOpenChannel(v.channelId)}
              title={v.channel}
              className="w-9 h-9 rounded-full bg-surface-2 border border-line overflow-hidden flex items-center justify-center shrink-0 mt-0.5 text-xs font-bold text-ink-2 hover:ring-2 hover:ring-accent/40 transition"
            >
              {v.channelAvatar ? (
                <img src={v.channelAvatar} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover" />
              ) : (
                (v.channel || "Y").charAt(0).toUpperCase()
              )}
            </button>
          )}

          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={() => onWatch(v)}
              dir={titleBidi.dir}
              className={clsx(
                "w-full text-[13.5px] font-bold hover:text-accent line-clamp-2 leading-5 transition",
                titleBidi.className,
                isWatched && watchPct >= 90 ? "text-ink-2" : "text-ink-1"
              )}
            >
              {v.title}
            </button>

            {!compactShort && (
              <button
                type="button"
                disabled={!v.channelId}
                onClick={() => onOpenChannel(v.channelId)}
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
  }
);

/* =========================================================================
   MAIN YOUTUBE PRO VIEW (v25)
   ========================================================================= */
export const YouTubeView: React.FC = () => {
  const data = usePlannerStore((s) => s.data);
  const activeMediaItem = usePlannerStore((s) => s.mediaPlayer.activeItem);
  const universalUser = usePlannerStore((s) => s.universalUser);
  const googleProfile = usePlannerStore((s) => s.googleProfile);
  const setAuthModalOpen = usePlannerStore((s) => s.setAuthModalOpen);
  const updateSettings = usePlannerStore((s) => s.updateSettings);
  const addMediaItemsToPlaylist = usePlannerStore((s) => s.addMediaItemsToPlaylist);
  const toggleYouTubeSubscription = usePlannerStore((s) => s.toggleYouTubeSubscription);
  const toggleWatchLater = usePlannerStore((s) => s.toggleWatchLater);
  const toggleYouTubeLike = usePlannerStore((s) => s.toggleYouTubeLike);
  const toggleVideoWatched = usePlannerStore((s) => s.toggleVideoWatched);
  const toggleYouTubeInterest = usePlannerStore((s) => s.toggleYouTubeInterest);
  const toggleSavedYouTubePlaylist = usePlannerStore((s) => s.toggleSavedYouTubePlaylist);
  const applySubscriptionUpdates = usePlannerStore((s) => s.applySubscriptionUpdates);
  const markSubscriptionSeen = usePlannerStore((s) => s.markSubscriptionSeen);
  const markAllSubscriptionsSeen = usePlannerStore((s) => s.markAllSubscriptionsSeen);
  const syncYouTubeWatchedCards = usePlannerStore((s) => s.syncYouTubeWatchedCards);
  const mergeFullYouTubeAccountSync = usePlannerStore((s) => s.mergeFullYouTubeAccountSync);
  const addVideoToYouTubePlaylist = usePlannerStore((s) => s.addVideoToYouTubePlaylist);
  const createYouTubePlaylistOnAccount = usePlannerStore((s) => s.createYouTubePlaylistOnAccount);
  const importTakeoutHistory = usePlannerStore((s) => s.importTakeoutHistory);
  const addVideoTimestampNote = usePlannerStore((s) => s.addVideoTimestampNote);
  const deleteVideoTimestampNote = usePlannerStore((s) => s.deleteVideoTimestampNote);
  const exportVideoNotesToVault = usePlannerStore((s) => s.exportVideoNotesToVault);
  const clearYouTubeHistory = usePlannerStore((s) => s.clearYouTubeHistory);
  const playMediaItem = usePlannerStore((s) => s.playMediaItem);
  const addToast = usePlannerStore((s) => s.addToast);

  // Full Back/Forward Browser-Grade Navigation Stack
  const [navStack, setNavStack] = useState<NavSnapshot[]>(() => [{ id: 1, page: "home", scrollTop: 0 }]);
  const [navIdx, setNavIdx] = useState<number>(0);
  const navStackRef = useRef(navStack);
  navStackRef.current = navStack;
  const navIdxRef = useRef(navIdx);
  navIdxRef.current = navIdx;
  const navIdCounterRef = useRef(2);

  const [page, setPage] = useState<YtPage>("home");
  const [region, setRegion] = useState<string>(() => localStorage.getItem("sb_yt_region") || "US");
  const [activeChipId, setActiveChipId] = useState<string>("auto");
  const [activeFeedMode, setActiveFeedMode] = useState<ActiveFeedMode>({ kind: "for-you" });
  const [feedContinuation, setFeedContinuation] = useState<string>("");
  const [feedPageIdx, setFeedPageIdx] = useState<number>(1);
  const [feedHasMore, setFeedHasMore] = useState<boolean>(true);
  const [loadingMoreFeed, setLoadingMoreFeed] = useState<boolean>(false);
  const [homeSubsConts, setHomeSubsConts] = useState<Array<{ channelId: string; token: string }>>([]);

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
  const [feedVideos, setFeedVideos] = useState<YouTubeVideoCard[]>(() => loadInstantHomeCache());
  const [syncingYtHistory, setSyncingYtHistory] = useState(false);
  const [syncingFullAccount, setSyncingFullAccount] = useState(false);
  const [homeMixes, setHomeMixes] = useState<YouTubePlaylistCard[]>(() => loadInstantMixesCache());
  const [loadingMix, setLoadingMix] = useState(false);
  const [showSaveToYtPl, setShowSaveToYtPl] = useState(false);
  const [newPlTitle, setNewPlTitle] = useState("");
  const [newPlPrivacy, setNewPlPrivacy] = useState<"PRIVATE" | "UNLISTED" | "PUBLIC">("PRIVATE");
  const [creatingPl, setCreatingPl] = useState(false);
  const [searchChannels, setSearchChannels] = useState<YouTubeChannelCard[]>([]);
  const [searchPlaylists, setSearchPlaylists] = useState<YouTubePlaylistCard[]>([]);
  const [feedError, setFeedError] = useState("");
  const [searchContinuation, setSearchContinuation] = useState("");
  const [loadingMoreSearch, setLoadingMoreSearch] = useState(false);

  // Watch Page State
  const [watchItem, setWatchItem] = useState<MediaItem | null>(() =>
    activeMediaItem?.kind === "youtube" ? activeMediaItem : null
  );
  const [watchMeta, setWatchMeta] = useState<YouTubeWatchMetadata | null>(null);
  const [watchStreamMeta, setWatchStreamMeta] = useState<ResolvedYouTubeStream | null>(null);
  const [loadingWatchMeta, setLoadingWatchMeta] = useState(false);
  const [relatedExtra, setRelatedExtra] = useState<YouTubeVideoCard[]>([]);
  const [relatedContinuation, setRelatedContinuation] = useState("");
  const [loadingMoreRelated, setLoadingMoreRelated] = useState(false);
  const [comments, setComments] = useState<YouTubeComment[]>([]);
  const [commentsSort, setCommentsSort] = useState<YouTubeCommentSort>("top");
  const [commentsDisabled, setCommentsDisabled] = useState(false);
  const [loadingComments, setLoadingComments] = useState(false);
  const [commentsContinuation, setCommentsContinuation] = useState("");
  const [loadingMoreComments, setLoadingMoreComments] = useState(false);
  const [descExpanded, setDescExpanded] = useState(false);
  const [autoplayNext, setAutoplayNext] = useState(true);
  const [theaterMode, setTheaterMode] = useState(false);
  const [focusCinema, setFocusCinema] = useState(false);
  const [seekRequest, setSeekRequest] = useState<{ sec: number; nonce: number } | null>(null);
  const [noteCapturedSec, setNoteCapturedSec] = useState<number | null>(null);
  const [ytQueue, setYtQueue] = useState<{ playlistId?: string; isMix?: boolean; title: string; items: MediaItem[] } | null>(null);
  const [showSendToFocus, setShowSendToFocus] = useState(false);

  // Channel Page State
  const [channelData, setChannelData] = useState<YouTubeChannelPage | null>(null);
  const [channelTab, setChannelTab] = useState<ChannelSubTab>("videos");
  const [channelSort, setChannelSort] = useState<YouTubeChannelSort>("latest");
  const [channelQuery, setChannelQuery] = useState("");
  const [channelSearchResults, setChannelSearchResults] = useState<YouTubeVideoCard[] | null>(null);
  const [loadingChannel, setLoadingChannel] = useState(false);
  const [loadingChannelTab, setLoadingChannelTab] = useState(false);
  const [loadingMoreChannel, setLoadingMoreChannel] = useState(false);

  // Subscriptions Feed + Infinite Scroll Continuations
  const [subsFeed, setSubsFeed] = useState<YouTubeVideoCard[]>([]);
  const [subsContMap, setSubsContMap] = useState<Array<{ channelId: string; token: string }>>([]);
  const [loadingSubs, setLoadingSubs] = useState(false);
  const [loadingMoreSubs, setLoadingMoreSubs] = useState(false);
  const [subsRefreshTick, setSubsRefreshTick] = useState(0);

  // Relay Settings
  const [showEnginePanel, setShowEnginePanel] = useState(false);
  const [proxyDraft, setProxyDraft] = useState(() => data.settings.ytProxyUrl || "");

  const effectiveProxy = getEffectiveProxyUrl(data.settings.ytProxyUrl);
  const ytMode: YouTubeEngineMode = data.settings.ytMode || "direct";
  const activeAccountName = universalUser?.displayName || googleProfile?.name || data.settings.displayName || "";
  const watchProgressMap = data.youtubeWatchProgress || {};

  // Fast O(1) Lookup Sets
  const historyIdSet = useMemo(
    () => new Set((data.youtubeHistory || []).map((h) => h.videoId || h.id)),
    [data.youtubeHistory]
  );
  const likedIdSet = useMemo(
    () => new Set((data.youtubeLikedVideos || []).map((x) => x.videoId || x.id)),
    [data.youtubeLikedVideos]
  );
  const watchLaterIdSet = useMemo(
    () => new Set((data.youtubeWatchLater || []).map((x) => x.videoId || x.id)),
    [data.youtubeWatchLater]
  );
  const subById = useMemo(
    () => new Map((data.youtubeSubscriptions || []).map((s) => [s.channelId, s])),
    [data.youtubeSubscriptions]
  );
  const newUploadVideoIdSet = useMemo(() => {
    const s = new Set<string>();
    for (const sub of data.youtubeSubscriptions || []) {
      if (sub.hasNewContent && sub.latestVideoId) s.add(sub.latestVideoId);
    }
    return s;
  }, [data.youtubeSubscriptions]);
  const unreadSubsCount = useMemo(
    () => (data.youtubeSubscriptions || []).filter((s) => s.hasNewContent).length,
    [data.youtubeSubscriptions]
  );
  const watchedTotalCount = useMemo(() => {
    const u = new Set<string>(Object.keys(watchProgressMap));
    historyIdSet.forEach((id) => u.add(id));
    return u.size;
  }, [watchProgressMap, historyIdSet]);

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

  const isVideoWatched = useCallback(
    (vid?: string, cardPct = 0) => {
      if (!vid) return false;
      if (cardPct > 0) return true;
      const prog = watchProgressMap[vid];
      if (prog && (prog.completed || prog.progressSec > 0 || (prog.percentWatched || 0) > 0 || prog.fromYouTubeImport)) {
        return true;
      }
      return historyIdSet.has(vid);
    },
    [watchProgressMap, historyIdSet]
  );

  const getWatchPercent = useCallback(
    (vid?: string, cardDurationSec = 0, cardYtPct = 0): number => {
      if (!vid) return 0;
      const prog: VideoWatchProgress | undefined = watchProgressMap[vid];
      let localPct = 0;
      if (prog) {
        if (prog.completed) localPct = 100;
        else {
          const dur = prog.durationSec || cardDurationSec || 0;
          if (dur > 0 && prog.progressSec > 0) {
            localPct = Math.min(100, Math.max(1, Math.round((prog.progressSec / dur) * 100)));
          } else if (prog.percentWatched && prog.percentWatched > 0) {
            localPct = Math.min(100, Math.round(prog.percentWatched));
          } else if (prog.fromYouTubeImport) {
            localPct = 100;
          } else if (prog.progressSec > 0) {
            localPct = 2;
          }
        }
      }
      const best = Math.max(localPct, Math.min(100, Math.round(cardYtPct || 0)));
      if (best > 0) return best;
      return historyIdSet.has(vid) ? 100 : 0;
    },
    [watchProgressMap, historyIdSet]
  );

  const getWatchedSec = useCallback(
    (vid?: string, cardDurationSec = 0, cardYtSec = 0): number => {
      if (!vid) return 0;
      const prog = watchProgressMap[vid];
      const bestSec = Math.max(prog?.progressSec || 0, cardYtSec || 0);
      if (bestSec > 0) return bestSec;
      const pct = prog?.percentWatched || 0;
      const dur = prog?.durationSec || cardDurationSec || 0;
      return pct > 0 && dur > 0 ? Math.round((dur * pct) / 100) : 0;
    },
    [watchProgressMap]
  );

  // REAL-TIME YOUTUBE ACCOUNT HISTORY SYNC (runs on mount, every 3 min, and on tab return!)
  const runLiveYouTubeHistorySync = useCallback(
    async (showToast = false) => {
      if (syncingYtHistory) return;
      setSyncingYtHistory(true);
      try {
        const res = await fetchRealYouTubeHistory(data.settings.ytProxyUrl);
        if (res.ok && res.items.length > 0) {
          const updated = syncYouTubeWatchedCards(res.items, true);
          if (showToast) {
            addToast(`${toFaDigits(res.items.length)} ویدیو از تاریخچه واقعی یوتیوب شما همگام‌سازی شد${updated ? ` (${toFaDigits(updated)} مورد جدید)` : ""}!`);
          }
        } else if (showToast) {
          addToast(
            res.hasCookie
              ? "تاریخچه جدیدی از یوتیوب دریافت نشد (در صورت نیاز کوکی YT_COOKIE را در ورکر کلودفلر به‌روز کنید)."
              : "برای دریافت خودکار تاریخچه واقعی یوتیوب، متغیر YT_COOKIE را در ورکر کلودفلر ثبت کنید.",
            { type: "warn" }
          );
        }
      } finally {
        setSyncingYtHistory(false);
      }
    },
    [syncingYtHistory, data.settings.ytProxyUrl, syncYouTubeWatchedCards, addToast]
  );

  const runFullYouTubeAccountSync = useCallback(
    async (showToast = false) => {
      if (syncingFullAccount) return;
      setSyncingFullAccount(true);
      try {
        const res = await fetchFullYouTubeAccountSync(data.settings.ytProxyUrl);
        if (res.ok) {
          const stats = mergeFullYouTubeAccountSync(res);
          if (res.mixes.length > 0) {
            setHomeMixes(res.mixes);
            saveInstantMixesCache(res.mixes);
          }
          if (showToast) {
            addToast(
              `اکانت یوتیوب شما کامل همگام شد: ${toFaDigits(res.subscriptions.length)} اشتراک · ${toFaDigits(res.playlists.length)} پلی‌لیست · ${toFaDigits(res.history.length)} تاریخچه · ${toFaDigits(res.mixes.length)} میکس!`
            );
          }
          return stats;
        } else if (showToast) {
          addToast(
            res.hasCookie
              ? "اطلاعات اکانت یوتیوب دریافت نشد — در صورت نیاز YT_COOKIE را روی ورکر کلودفلر تازه کنید."
              : "برای همگام‌سازی کامل اکانت یوتیوب، متغیر YT_COOKIE را روی ورکر کلودفلر ثبت کنید.",
            { type: "warn" }
          );
        }
      } finally {
        setSyncingFullAccount(false);
      }
      return null;
    },
    [syncingFullAccount, data.settings.ytProxyUrl, mergeFullYouTubeAccountSync, addToast]
  );

  useEffect(() => {
    const bootTid = window.setTimeout(() => {
      runFullYouTubeAccountSync(false);
    }, 2200);
    const intervalId = window.setInterval(() => runLiveYouTubeHistorySync(false), 3 * 60 * 1000);
    const onVis = () => {
      if (document.visibilityState === "visible") runLiveYouTubeHistorySync(false);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearTimeout(bootTid);
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [data.settings.ytProxyUrl]);

  // =========================================================================
  // FULL BACK / FORWARD NAVIGATION ENGINE (Topbar Buttons + Browser History + Alt+Arrows)
  // =========================================================================
  const liveStateRef = useRef<Omit<NavSnapshot, "id" | "scrollTop">>({ page: "home" });

  const captureCurrentIntoStack = useCallback(() => {
    const curStack = [...navStackRef.current];
    const idx = navIdxRef.current;
    if (curStack[idx]) {
      curStack[idx] = {
        ...curStack[idx],
        ...liveStateRef.current,
        scrollTop: getMainScrollTop(),
      };
      navStackRef.current = curStack;
      setNavStack(curStack);
    }
    return curStack;
  }, []);

  const pushNavEntry = useCallback((entry: Omit<NavSnapshot, "id" | "scrollTop">) => {
    const curStack = captureCurrentIntoStack();
    const curIdx = navIdxRef.current;
    const cur = curStack[curIdx];
    if (
      cur &&
      cur.page === entry.page &&
      (cur.watchItem?.videoId || "") === (entry.watchItem?.videoId || "") &&
      (cur.channelId || "") === (entry.channelId || "") &&
      (cur.query || "") === (entry.query || "")
    ) {
      return;
    }
    const nextSnap: NavSnapshot = { ...entry, scrollTop: 0, id: navIdCounterRef.current++ };
    const trimmed = [...curStack.slice(0, curIdx + 1), nextSnap].slice(-40);
    const nextIdx = trimmed.length - 1;
    navStackRef.current = trimmed;
    navIdxRef.current = nextIdx;
    setNavStack(trimmed);
    setNavIdx(nextIdx);
    try {
      window.history.pushState({ sbYtNavIdx: nextIdx, sbYtNavId: nextSnap.id }, "", "#youtube");
    } catch {}
  }, [captureCurrentIntoStack]);

  const navigateTab = useCallback(
    (nextPage: YtPage) => {
      setPage(nextPage);
      pushNavEntry({ page: nextPage });
      scrollMainToTop();
    },
    [pushNavEntry]
  );

  // Ref for restoring channel/search cleanly during back/forward
  const restoreNavRef = useRef<(snap: NavSnapshot) => void>(() => {});

  const canGoBack = navIdx > 0;
  const canGoForward = navIdx < navStack.length - 1;

  const goBack = useCallback(() => {
    const idx = navIdxRef.current;
    if (idx <= 0) return;
    captureCurrentIntoStack();
    const targetIdx = idx - 1;
    navIdxRef.current = targetIdx;
    setNavIdx(targetIdx);
    const snap = navStackRef.current[targetIdx];
    if (snap) restoreNavRef.current(snap);
  }, [captureCurrentIntoStack]);

  const goForward = useCallback(() => {
    const idx = navIdxRef.current;
    if (idx >= navStackRef.current.length - 1) return;
    captureCurrentIntoStack();
    const targetIdx = idx + 1;
    navIdxRef.current = targetIdx;
    setNavIdx(targetIdx);
    const snap = navStackRef.current[targetIdx];
    if (snap) restoreNavRef.current(snap);
  }, [captureCurrentIntoStack]);

  // Listen to browser Back/Forward buttons (Mouse side buttons / Alt+Left / Browser Back!)
  useEffect(() => {
    const onPopState = (ev: PopStateEvent) => {
      const st = ev.state as { sbYtNavIdx?: number } | null;
      if (st && typeof st.sbYtNavIdx === "number" && navStackRef.current[st.sbYtNavIdx]) {
        navIdxRef.current = st.sbYtNavIdx;
        setNavIdx(st.sbYtNavIdx);
        restoreNavRef.current(navStackRef.current[st.sbYtNavIdx]);
      }
    };
    const onAltNav = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.code === "ArrowRight") {
        // In RTL, Alt+Right = Back
        if (navIdxRef.current > 0) { e.preventDefault(); goBack(); }
      } else if (e.code === "ArrowLeft") {
        // In RTL, Alt+Left = Forward
        if (navIdxRef.current < navStackRef.current.length - 1) { e.preventDefault(); goForward(); }
      }
    };
    window.addEventListener("popstate", onPopState);
    window.addEventListener("keydown", onAltNav);
    return () => {
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("keydown", onAltNav);
    };
  }, [goBack, goForward]);

  // Background Subscription Freshness Checker
  const subIdsSignature = useMemo(
    () => (data.youtubeSubscriptions || []).map((s) => s.channelId).sort().join(","),
    [data.youtubeSubscriptions]
  );

  useEffect(() => {
    if (!subIdsSignature) return;
    const ids = subIdsSignature.split(",").filter(Boolean);
    const checkNow = () => {
      fetchSubscriptionUpdates(ids, data.settings.ytProxyUrl)
        .then((updates) => {
          if (updates.length) applySubscriptionUpdates(updates);
        })
        .catch(() => {});
    };
    const initTid = window.setTimeout(checkNow, 1500);
    const timer = window.setInterval(checkNow, 10 * 60 * 1000);
    return () => {
      window.clearTimeout(initTid);
      window.clearInterval(timer);
    };
  }, [subIdsSignature, data.settings.ytProxyUrl]);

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
    }, 180);
    return () => window.clearTimeout(id);
  }, [query, data.settings.ytProxyUrl]);

  const loadRandomFeed = async (reg = region) => {
    setActiveChipId("random-discover");
    setActiveFeedMode({ kind: "random" });
    setFeedPageIdx(1);
    setFeedContinuation("");
    setFeedHasMore(true);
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

  const loadForYouFeed = async (reg = region, silentIfHasCache = false) => {
    setActiveChipId("for-you");
    setActiveFeedMode({ kind: "for-you" });
    setFeedPageIdx(1);
    setFeedContinuation("");
    setFeedHasMore(true);
    setFeedError("");
    if (!silentIfHasCache || feedVideos.length === 0) setLoadingFeed(true);
    setSearchChannels([]);
    setSearchPlaylists([]);
    try {
      const res = await buildUniversalForYouWithMixes(tasteInput, reg, data.settings.ytProxyUrl);
      if (res.mixes.length > 0) {
        setHomeMixes(res.mixes);
        saveInstantMixesCache(res.mixes);
      }
      if (res.items.length > 0) {
        setFeedVideos(res.items);
        saveInstantHomeCache(res.items);
        syncYouTubeWatchedCards(res.items, false);
      } else if (feedVideos.length === 0) {
        setFeedError("ویدیویی برای نمایش دریافت نشد.");
      }
    } finally {
      setLoadingFeed(false);
    }
  };

  const loadStandardCategory = async (catId: string, reg = region) => {
    setActiveChipId(catId);
    setFeedPageIdx(1);
    setFeedContinuation("");
    setFeedError("");
    setLoadingFeed(true);
    setSearchChannels([]);
    setSearchPlaylists([]);
    try {
      const cat = YOUTUBE_CATEGORIES.find((c) => c.id === catId);
      if (!cat || !cat.query) {
        setActiveFeedMode({ kind: "trending" });
        const res = await fetchTrendingVideos(reg, data.settings.ytProxyUrl);
        setFeedVideos(res.items);
        setFeedContinuation(res.continuation || "");
        setFeedHasMore(true);
        if (!res.items.length) setFeedError("ارتباط با سرور یوتیوب برقرار نشد.");
      } else {
        setActiveFeedMode({ kind: "query", query: cat.query });
        const res = await searchYouTubeFull(cat.query, "videos", data.settings.ytProxyUrl);
        setFeedVideos(res.items);
        setFeedContinuation(res.continuation || "");
        setFeedHasMore(Boolean(res.continuation) || res.items.length >= 12);
        if (!res.items.length) setFeedError("نتیجه‌ای دریافت نشد.");
      }
    } finally {
      setLoadingFeed(false);
    }
  };

  const handleSelectPersonalizedChip = async (chip: PersonalizedTopicChip) => {
    setActiveChipId(chip.id);
    setFeedPageIdx(1);
    setFeedContinuation("");
    setFeedError("");
    setSearchChannels([]);
    setSearchPlaylists([]);

    if (chip.kind === "for-you") {
      await loadForYouFeed(region);
      return;
    }
    if (chip.kind === "liked") {
      setActiveFeedMode({ kind: "liked" });
      setFeedHasMore(false);
      setFeedVideos(
        data.youtubeLikedVideos.map((it) => ({
          videoId: it.videoId || it.id,
          title: it.title,
          channel: it.channel || "YouTube",
          durationSec: it.durationSec || 0,
          thumbnail: it.thumbnail || getFastThumbnailUrl(it.videoId || "", ytMode, data.settings.ytProxyUrl),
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
        setActiveFeedMode({ kind: "subs-latest" });
        const settled = await Promise.allSettled(
          data.youtubeSubscriptions.slice(0, 10).map((s) =>
            fetchYouTubeChannel(s.channelId, data.settings.ytProxyUrl, { tab: "videos" }).then((ch) => ({ channelId: s.channelId, ch }))
          )
        );
        const buckets: YouTubeVideoCard[][] = [];
        const conts: Array<{ channelId: string; token: string }> = [];
        for (const r of settled) {
          if (r.status === "fulfilled" && r.value.ch?.videos?.length) {
            buckets.push(r.value.ch.videos.slice(0, 8));
            if (r.value.ch.videosContinuation) {
              conts.push({ channelId: r.value.channelId, token: r.value.ch.videosContinuation });
            }
          }
        }
        const vids: YouTubeVideoCard[] = [];
        const seen = new Set<string>();
        const maxLen = Math.max(0, ...buckets.map((b) => b.length));
        for (let i = 0; i < maxLen; i++) {
          for (const b of buckets) {
            const v = b[i];
            if (v && !seen.has(v.videoId)) { seen.add(v.videoId); vids.push(v); }
          }
        }
        setFeedVideos(vids);
        setHomeSubsConts(conts);
        setFeedHasMore(conts.length > 0);
      } else if (chip.kind === "channel" && chip.channelId) {
        setActiveFeedMode({ kind: "channel", channelId: chip.channelId });
        const ch = await fetchYouTubeChannel(chip.channelId, data.settings.ytProxyUrl, { tab: "videos" });
        const vids = ch?.videos || [];
        setFeedVideos(vids);
        setFeedContinuation(ch?.videosContinuation || "");
        setFeedHasMore(Boolean(ch?.videosContinuation));
        markSubscriptionSeen(chip.channelId, vids[0]?.videoId);
      } else if (chip.kind === "query" && chip.query) {
        setActiveFeedMode({ kind: "query", query: chip.query });
        const res = await searchYouTubeFull(chip.query, "videos", data.settings.ytProxyUrl);
        setFeedVideos(res.items);
        setFeedContinuation(res.continuation || "");
        setFeedHasMore(Boolean(res.continuation) || res.items.length >= 12);
      }
    } finally {
      setLoadingFeed(false);
    }
  };

  // TRUE INFINITE SCROLL LOADER FOR HOME
  const loadMoreHomeFeed = useCallback(async () => {
    if (loadingMoreFeed || loadingFeed || !feedHasMore) return;
    setLoadingMoreFeed(true);
    try {
      const existingIds = new Set(feedVideos.map((v) => v.videoId));
      let nextItems: YouTubeVideoCard[] = [];
      let nextCont = "";
      let more = false;

      if (activeFeedMode.kind === "for-you") {
        nextItems = await fetchMoreForYouVideos(tasteInput, feedPageIdx, existingIds, region, data.settings.ytProxyUrl);
        setFeedPageIdx((p) => p + 1);
        more = nextItems.length > 0 && feedPageIdx < 24;
      } else if (activeFeedMode.kind === "random") {
        nextItems = await fetchMoreRandomVideos(feedPageIdx, existingIds, data.settings.ytProxyUrl);
        setFeedPageIdx((p) => p + 1);
        more = nextItems.length > 0 && feedPageIdx < 24;
      } else if (activeFeedMode.kind === "trending") {
        if (feedContinuation) {
          const res = await fetchTrendingVideos(region, data.settings.ytProxyUrl, feedContinuation);
          nextItems = res.items.filter((v) => !existingIds.has(v.videoId));
          nextCont = res.continuation || "";
          more = Boolean(nextCont) || nextItems.length > 0;
        } else {
          nextItems = await fetchMoreRandomVideos(feedPageIdx, existingIds, data.settings.ytProxyUrl);
          setFeedPageIdx((p) => p + 1);
          more = nextItems.length > 0 && feedPageIdx < 16;
        }
      } else if (activeFeedMode.kind === "query") {
        if (feedContinuation) {
          const res = await searchYouTubeFull(activeFeedMode.query, "videos", data.settings.ytProxyUrl, {
            continuation: feedContinuation,
          });
          nextItems = res.items.filter((v) => !existingIds.has(v.videoId));
          nextCont = res.continuation || "";
          more = Boolean(nextCont);
        } else {
          const res = await searchYouTubeFull(`${activeFeedMode.query} ${feedPageIdx + 2024}`, "videos", data.settings.ytProxyUrl);
          nextItems = res.items.filter((v) => !existingIds.has(v.videoId));
          nextCont = res.continuation || "";
          setFeedPageIdx((p) => p + 1);
          more = Boolean(nextCont) || (nextItems.length > 0 && feedPageIdx < 8);
        }
      } else if (activeFeedMode.kind === "subs-latest") {
        if (homeSubsConts.length > 0) {
          const batch = homeSubsConts.slice(0, 4);
          const rest = homeSubsConts.slice(4);
          const settled = await Promise.allSettled(
            batch.map((entry) =>
              fetchYouTubeChannel(entry.channelId, data.settings.ytProxyUrl, {
                tab: "videos",
                continuation: entry.token,
              }).then((res) => ({ channelId: entry.channelId, res }))
            )
          );
          const nextSubsList = [...rest];
          for (const r of settled) {
            if (r.status === "fulfilled" && r.value.res) {
              for (const v of r.value.res.videos || []) {
                if (!existingIds.has(v.videoId)) nextItems.push(v);
              }
              if (r.value.res.continuation) {
                nextSubsList.push({ channelId: r.value.channelId, token: r.value.res.continuation });
              }
            }
          }
          setHomeSubsConts(nextSubsList);
          more = nextSubsList.length > 0;
        }
      } else if (activeFeedMode.kind === "channel") {
        if (feedContinuation) {
          const res = await fetchYouTubeChannel(activeFeedMode.channelId, data.settings.ytProxyUrl, {
            tab: "videos",
            continuation: feedContinuation,
          });
          nextItems = (res?.videos || []).filter((v) => !existingIds.has(v.videoId));
          nextCont = res?.continuation || "";
          more = Boolean(nextCont);
        }
      }

      if (nextItems.length > 0) {
        syncYouTubeWatchedCards(nextItems, false);
        setFeedVideos((prev) => {
          const seen = new Set(prev.map((x) => x.videoId));
          return [...prev, ...nextItems.filter((x) => !seen.has(x.videoId))];
        });
      }
      setFeedContinuation(nextCont);
      setFeedHasMore(more);
    } finally {
      setLoadingMoreFeed(false);
    }
  }, [loadingMoreFeed, loadingFeed, feedHasMore, feedVideos, activeFeedMode, tasteInput, feedPageIdx, region, data.settings.ytProxyUrl, feedContinuation, homeSubsConts]);

  // Boot Home
  useEffect(() => {
    if (hasPersonalProfile) loadForYouFeed(region, true);
    else loadRandomFeed(region);
  }, [region, data.settings.ytProxyUrl, hasPersonalProfile]);

  // Watch Page parallel metadata + comments loader
  useEffect(() => {
    const vid = watchItem?.videoId;
    if (page !== "watch" || !vid) return;
    let cancelled = false;

    setLoadingWatchMeta(true);
    setWatchMeta(null);
    setRelatedExtra([]);
    setRelatedContinuation("");
    setDescExpanded(false);
    setNoteCapturedSec(null);
    setCommentsSort("top");
    fetchWatchDetails(vid, data.settings.ytProxyUrl)
      .then((meta) => {
        if (!cancelled && meta) {
          setWatchMeta(meta);
          setRelatedContinuation(meta.relatedContinuation || "");
          if (meta.related?.length) syncYouTubeWatchedCards(meta.related, false);
          if (meta.channelId && subById.get(meta.channelId)?.hasNewContent) {
            markSubscriptionSeen(meta.channelId, vid);
          }
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingWatchMeta(false);
      });

    return () => { cancelled = true; };
  }, [page, watchItem?.videoId, data.settings.ytProxyUrl]);

  // Fast Comments Effect: waits briefly for watchMeta.commentsToken (saves a full InnerTube round-trip!)
  // and yields initial 180ms bandwidth to the video player so playback starts immediately.
  const preCommentsToken = watchMeta?.videoId === watchItem?.videoId ? watchMeta?.commentsToken || "" : "";

  useEffect(() => {
    const vid = watchItem?.videoId;
    if (page !== "watch" || !vid) return;
    // Wait up to 220ms if watchMeta is still loading so we can reuse its commentsToken
    if (commentsSort === "top" && loadingWatchMeta && !preCommentsToken) return;

    let cancelled = false;
    setLoadingComments(true);
    setComments([]);
    setCommentsDisabled(false);
    setCommentsContinuation("");

    const tid = window.setTimeout(() => {
      fetchYouTubeComments(vid, data.settings.ytProxyUrl, "", commentsSort, preCommentsToken)
        .then((res) => {
          if (cancelled) return;
          setComments(res.comments);
          setCommentsDisabled(res.disabled);
          setCommentsContinuation(res.continuation || "");
        })
        .finally(() => {
          if (!cancelled) setLoadingComments(false);
        });
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(tid);
    };
  }, [page, watchItem?.videoId, commentsSort, preCommentsToken, loadingWatchMeta, data.settings.ytProxyUrl]);

  // Subscriptions Feed
  useEffect(() => {
    if (page !== "subscriptions" || !data.youtubeSubscriptions.length) return;
    let cancelled = false;
    setLoadingSubs(true);
    Promise.allSettled(
      data.youtubeSubscriptions.slice(0, 12).map((sub) =>
        fetchYouTubeChannel(sub.channelId, data.settings.ytProxyUrl, {
          tab: "videos",
          bypassCache: subsRefreshTick > 0,
        }).then((ch) => ({ channelId: sub.channelId, ch }))
      )
    )
      .then((settled) => {
        if (cancelled) return;
        const buckets: YouTubeVideoCard[][] = [];
        const nextConts: Array<{ channelId: string; token: string }> = [];
        for (const r of settled) {
          if (r.status === "fulfilled" && r.value.ch?.videos?.length) {
            buckets.push(r.value.ch.videos.slice(0, 10));
            if (r.value.ch.videosContinuation) {
              nextConts.push({ channelId: r.value.channelId, token: r.value.ch.videosContinuation });
            }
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
        setSubsContMap(nextConts);
      })
      .finally(() => {
        if (!cancelled) setLoadingSubs(false);
      });
    return () => { cancelled = true; };
  }, [page, subIdsSignature, data.settings.ytProxyUrl, subsRefreshTick]);

  const loadMoreSubscriptionsFeed = useCallback(async () => {
    if (loadingMoreSubs || !subsContMap.length) return;
    setLoadingMoreSubs(true);
    try {
      const batch = subsContMap.slice(0, 5);
      const rest = subsContMap.slice(5);
      const settled = await Promise.allSettled(
        batch.map((entry) =>
          fetchYouTubeChannel(entry.channelId, data.settings.ytProxyUrl, {
            tab: "videos",
            continuation: entry.token,
          }).then((res) => ({ channelId: entry.channelId, res }))
        )
      );
      const newVideos: YouTubeVideoCard[] = [];
      const updatedConts = [...rest];
      for (const r of settled) {
        if (r.status === "fulfilled" && r.value.res) {
          if (r.value.res.videos?.length) newVideos.push(...r.value.res.videos);
          if (r.value.res.continuation) {
            updatedConts.push({ channelId: r.value.channelId, token: r.value.res.continuation });
          }
        }
      }
      if (newVideos.length) {
        setSubsFeed((prev) => {
          const seen = new Set(prev.map((x) => x.videoId));
          return [...prev, ...newVideos.filter((x) => !seen.has(x.videoId))];
        });
      }
      setSubsContMap(updatedConts);
    } finally {
      setLoadingMoreSubs(false);
    }
  }, [loadingMoreSubs, subsContMap, data.settings.ytProxyUrl]);

  const jumpToSecond = useCallback((sec: number) => {
    setSeekRequest({ sec: Math.max(0, Math.floor(sec)), nonce: Date.now() + Math.random() });
  }, []);

  const openWatchVideo = useCallback(
    (item: MediaItem, keepQueue = false, pushHistory = true) => {
      if (!keepQueue) setYtQueue(null);
      setWatchStreamMeta(null);
      setWatchItem(item);
      playMediaItem(item, null, { audioOnly: false });
      setPage("watch");
      setShowSendToFocus(false);
      if (pushHistory) pushNavEntry({ page: "watch", watchItem: item });
      scrollMainToTop();
    },
    [playMediaItem, pushNavEntry]
  );

  const openWatchFromCard = useCallback(
    (v: YouTubeVideoCard) => {
      if (v.channelId && subById.get(v.channelId)?.hasNewContent) {
        markSubscriptionSeen(v.channelId, v.videoId);
      }
      openWatchVideo(videoCardToMediaItem(v, data.settings.ytProxyUrl), false, true);
    },
    [openWatchVideo, data.settings.ytProxyUrl, subById, markSubscriptionSeen]
  );

  const addToUpNextQueue = useCallback(
    (v: YouTubeVideoCard) => {
      const item = videoCardToMediaItem(v, data.settings.ytProxyUrl);
      setYtQueue((prev) => {
        const baseItems = prev?.items ? [...prev.items] : watchItem ? [watchItem] : [];
        if (baseItems.some((x) => x.videoId === item.videoId)) return prev;
        return { title: prev?.title || "صف پخش اختصاصی شما", items: [...baseItems, item] };
      });
      addToast(`«${v.title.slice(0, 32)}...» به صف پخش اضافه شد.`);
    },
    [data.settings.ytProxyUrl, watchItem, addToast]
  );

  const handleCardToggleWatched = useCallback(
    (v: YouTubeVideoCard) => {
      toggleVideoWatched(videoCardToMediaItem(v, data.settings.ytProxyUrl));
    },
    [toggleVideoWatched, data.settings.ytProxyUrl]
  );

  const handleCardToggleLike = useCallback(
    (v: YouTubeVideoCard) => {
      toggleYouTubeLike(videoCardToMediaItem(v, data.settings.ytProxyUrl));
    },
    [toggleYouTubeLike, data.settings.ytProxyUrl]
  );

  const handleCardToggleWatchLater = useCallback(
    (v: YouTubeVideoCard) => {
      toggleWatchLater(videoCardToMediaItem(v, data.settings.ytProxyUrl));
    },
    [toggleWatchLater, data.settings.ytProxyUrl]
  );

  const handleHoverPrefetch = useCallback(
    (vid: string) => {
      prefetchWatchDetails(vid, data.settings.ytProxyUrl);
    },
    [data.settings.ytProxyUrl]
  );

  const openChannel = useCallback(
    async (channelId?: string, pushHistory = true) => {
      if (!channelId) return;
      setPage("channel");
      if (pushHistory) pushNavEntry({ page: "channel", channelId });
      setChannelTab("videos");
      setChannelSort("latest");
      setChannelQuery("");
      setChannelSearchResults(null);
      setLoadingChannel(true);
      setChannelData(null);
      scrollMainToTop();
      try {
        const ch = await fetchYouTubeChannel(channelId, data.settings.ytProxyUrl, { tab: "all", sort: "latest" });
        if (ch) {
          setChannelData(ch);
          syncYouTubeWatchedCards(ch.videos || [], false);
          markSubscriptionSeen(channelId, ch.videos?.[0]?.videoId);
        } else {
          markSubscriptionSeen(channelId);
          addToast("اطلاعات این کانال دریافت نشد.", { type: "warn" });
        }
      } finally {
        setLoadingChannel(false);
      }
    },
    [data.settings.ytProxyUrl, markSubscriptionSeen, addToast, pushNavEntry]
  );

  const switchChannelTab = async (nextTab: ChannelSubTab) => {
    setChannelTab(nextTab);
    setChannelSearchResults(null);
    if (!channelData) return;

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

  const loadMoreChannelItems = useCallback(async () => {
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
  }, [channelData, loadingMoreChannel, channelTab, data.settings.ytProxyUrl]);

  const loadMoreSearchItems = useCallback(async () => {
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
  }, [searchContinuation, loadingMoreSearch, query, searchFilter, data.settings.ytProxyUrl, searchSort, searchDuration, searchUpload]);

  const loadMoreRelatedVideos = useCallback(async () => {
    if (!watchItem?.videoId || !relatedContinuation || loadingMoreRelated) return;
    setLoadingMoreRelated(true);
    try {
      const res = await fetchWatchDetails(watchItem.videoId, data.settings.ytProxyUrl, relatedContinuation);
      if (res?.related?.length) {
        syncYouTubeWatchedCards(res.related, false);
        setRelatedExtra((prev) => {
          const seen = new Set([
            ...(watchMeta?.related || []).map((x) => x.videoId),
            ...prev.map((x) => x.videoId),
          ]);
          return [...prev, ...res.related.filter((x) => !seen.has(x.videoId))];
        });
      }
      setRelatedContinuation(res?.relatedContinuation || "");
    } finally {
      setLoadingMoreRelated(false);
    }
  }, [watchItem?.videoId, relatedContinuation, loadingMoreRelated, data.settings.ytProxyUrl, watchMeta?.related, syncYouTubeWatchedCards]);

  const loadMoreCommentsList = async () => {
    if (!watchItem?.videoId || !commentsContinuation || loadingMoreComments) return;
    setLoadingMoreComments(true);
    try {
      const res = await fetchYouTubeComments(watchItem.videoId, data.settings.ytProxyUrl, commentsContinuation, commentsSort);
      setComments((prev) => {
        const seen = new Set(prev.map((c) => c.id));
        return [...prev, ...res.comments.filter((c) => !seen.has(c.id))];
      });
      setCommentsContinuation(res.continuation || "");
    } finally {
      setLoadingMoreComments(false);
    }
  };

  const openYouTubePlaylist = async (playlistId: string, fallbackTitle?: string, startVideoId?: string) => {
    setLoadingMix(true);
    try {
      const isMixId = /^(RD|RDMM|RDAMVM|RDTMAK|RDCLAK|RDEM)/.test(playlistId);
      const pl = isMixId
        ? await fetchYouTubeMix(playlistId, startVideoId, data.settings.ytProxyUrl)
        : await fetchYouTubePlaylistItems(playlistId, data.settings.ytProxyUrl, startVideoId);
      if (pl && pl.items.length > 0) {
        setYtQueue({
          playlistId,
          isMix: Boolean(isMixId || pl.isMix),
          title: pl.title || fallbackTitle || (isMixId ? "میکس یوتیوب" : "پلی‌لیست یوتیوب"),
          items: pl.items,
        });
        openWatchVideo(pl.items[0], true, true);
      } else {
        addToast("امکان باز کردن این پلی‌لیست وجود نداشت.", { type: "warn" });
      }
    } finally {
      setLoadingMix(false);
    }
  };

  const openAutoMixForVideo = async (videoId?: string, videoTitle?: string) => {
    if (!videoId || loadingMix) return;
    setLoadingMix(true);
    try {
      const mix = await fetchYouTubeMix(`RD${videoId}`, videoId, data.settings.ytProxyUrl);
      if (mix && mix.items.length > 0) {
        setYtQueue({
          playlistId: mix.playlistId,
          isMix: true,
          title: mix.title || `میکس: ${videoTitle || "یوتیوب"}`,
          items: mix.items,
        });
        addToast(`میکس خودکار یوتیوب با ${toFaDigits(mix.items.length)} ویدیو ساخته شد!`);
      } else {
        addToast("میکس خودکاری برای این ویدیو از یوتیوب دریافت نشد.", { type: "warn" });
      }
    } finally {
      setLoadingMix(false);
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
      pushHistory?: boolean;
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
            thumbnail: meta.thumbnail || getFastThumbnailUrl(parsed.videoId, ytMode, data.settings.ytProxyUrl),
            addedAt: Date.now(),
            updatedAt: Date.now(),
          },
          false,
          true
        );
      } finally {
        setLoadingFeed(false);
      }
      return;
    }

    setPage("search");
    if (overrides?.pushHistory !== false) pushNavEntry({ page: "search", query: clean });
    scrollMainToTop();
    setLoadingFeed(true);
    setFeedError("");
    try {
      const res = await searchYouTubeFull(clean, activeFilter, data.settings.ytProxyUrl, {
        sort: activeSort,
        duration: activeDur,
        upload: activeUp,
      });
      setFeedVideos(res.items);
      syncYouTubeWatchedCards(res.items, false);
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

  // Keep liveStateRef continuously up-to-date so Back/Forward snapshots capture exact state & scroll!
  liveStateRef.current = {
    page,
    watchItem,
    ytQueue,
    channelId: channelData?.channelId || null,
    channelData,
    channelTab,
    channelSort,
    channelQuery,
    channelSearchResults,
    query,
    searchFilter,
    searchSort,
    searchDuration,
    searchUpload,
    searchChannels,
    searchPlaylists,
    searchContinuation,
    activeChipId,
    activeFeedMode,
    feedVideos,
    feedContinuation,
    feedPageIdx,
    feedHasMore,
  };

  // Wire up FULL State-Preserving Back/Forward snapshot restoration (0ms instant restore + exact scrollTop!)
  restoreNavRef.current = (snap: NavSnapshot) => {
    const restoreScroll = () => {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => setMainScrollTop(snap.scrollTop || 0, false));
      });
    };

    if (snap.page === "watch" && snap.watchItem) {
      if (snap.ytQueue !== undefined) setYtQueue(snap.ytQueue);
      openWatchVideo(snap.watchItem, Boolean(snap.ytQueue), false);
      restoreScroll();
      return;
    }

    if (snap.page === "channel") {
      if (snap.channelData) {
        setPage("channel");
        setChannelData(snap.channelData);
        setChannelTab(snap.channelTab || "videos");
        setChannelSort(snap.channelSort || "latest");
        setChannelQuery(snap.channelQuery || "");
        setChannelSearchResults(snap.channelSearchResults ?? null);
        setLoadingChannel(false);
        restoreScroll();
        return;
      }
      if (snap.channelId) {
        openChannel(snap.channelId, false);
        return;
      }
    }

    if (snap.page === "search") {
      setQuery(snap.query || "");
      if (snap.searchFilter) setSearchFilter(snap.searchFilter);
      if (snap.searchSort) setSearchSort(snap.searchSort);
      if (snap.searchDuration) setSearchDuration(snap.searchDuration);
      if (snap.searchUpload) setSearchUpload(snap.searchUpload);
      if (snap.feedVideos && snap.feedVideos.length > 0) {
        setPage("search");
        setFeedVideos(snap.feedVideos);
        setSearchChannels(snap.searchChannels || []);
        setSearchPlaylists(snap.searchPlaylists || []);
        setSearchContinuation(snap.searchContinuation || "");
        restoreScroll();
        return;
      }
      if (snap.query) {
        runSearch(snap.query, { pushHistory: false });
        return;
      }
    }

    if (snap.page === "home" && snap.feedVideos && snap.feedVideos.length > 0) {
      setPage("home");
      if (snap.activeChipId) setActiveChipId(snap.activeChipId);
      if (snap.activeFeedMode) setActiveFeedMode(snap.activeFeedMode);
      setFeedVideos(snap.feedVideos);
      setFeedContinuation(snap.feedContinuation || "");
      if (snap.feedPageIdx) setFeedPageIdx(snap.feedPageIdx);
      if (snap.feedHasMore !== undefined) setFeedHasMore(snap.feedHasMore);
      restoreScroll();
      return;
    }

    setPage(snap.page);
    restoreScroll();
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
  const mergedRelated: YouTubeVideoCard[] = useMemo(() => {
    const base =
      watchMeta?.related && watchMeta.related.length > 0
        ? watchMeta.related
        : watchStreamMeta?.related && watchStreamMeta.related.length > 0
        ? watchStreamMeta.related
        : feedVideos.filter((v) => v.videoId !== watchItem?.videoId).slice(0, 12);
    if (!relatedExtra.length) return base;
    const seen = new Set(base.map((x) => x.videoId));
    return [...base, ...relatedExtra.filter((x) => !seen.has(x.videoId))];
  }, [watchMeta?.related, watchStreamMeta?.related, feedVideos, watchItem?.videoId, relatedExtra]);

  const titleBidi = getBidiTextClasses(mergedTitle);
  const descBidi = getBidiTextClasses(mergedDesc);
  const currentVideoNotes = watchItem?.videoId ? data.youtubeVideoNotes?.[watchItem.videoId] || [] : [];

  // Compute Next & Previous Video for Auto-Next, Player Buttons & Always-On-Top PiP!
  const nextCandidate = useMemo<{ type: "queue"; item: MediaItem } | { type: "card"; card: YouTubeVideoCard } | null>(() => {
    if (ytQueue && watchItem) {
      const idx = ytQueue.items.findIndex((x) => x.videoId === watchItem.videoId);
      if (idx >= 0 && idx + 1 < ytQueue.items.length) {
        return { type: "queue", item: ytQueue.items[idx + 1] };
      }
    }
    if (mergedRelated.length > 0) {
      return { type: "card", card: mergedRelated[0] };
    }
    return null;
  }, [ytQueue, watchItem, mergedRelated]);

  const nextCandidateTitle = nextCandidate
    ? nextCandidate.type === "queue"
      ? nextCandidate.item.title
      : nextCandidate.card.title
    : "";

  const prevCandidateTitle = useMemo(() => {
    if (ytQueue && watchItem) {
      const idx = ytQueue.items.findIndex((x) => x.videoId === watchItem.videoId);
      if (idx > 0) return ytQueue.items[idx - 1].title;
    }
    for (let i = navIdx - 1; i >= 0; i--) {
      const s = navStack[i];
      if (s?.page === "watch" && s.watchItem) return s.watchItem.title;
    }
    return "";
  }, [ytQueue, watchItem, navIdx, navStack]);

  const handlePlayNextVideo = useCallback(() => {
    if (!nextCandidate) return;
    if (nextCandidate.type === "queue") {
      openWatchVideo(nextCandidate.item, true, true);
    } else {
      openWatchFromCard(nextCandidate.card);
    }
  }, [nextCandidate, openWatchVideo, openWatchFromCard]);

  const handlePlayPrevVideo = useCallback(() => {
    if (ytQueue && watchItem) {
      const idx = ytQueue.items.findIndex((x) => x.videoId === watchItem.videoId);
      if (idx > 0) {
        openWatchVideo(ytQueue.items[idx - 1], true, true);
        return;
      }
    }
    // Otherwise jump back to previous watched video in nav stack
    for (let i = navIdxRef.current - 1; i >= 0; i--) {
      const s = navStackRef.current[i];
      if (s?.page === "watch" && s.watchItem) {
        goBack();
        return;
      }
    }
  }, [ytQueue, watchItem, openWatchVideo, goBack]);

  const isSubscribed = (cid?: string) => Boolean(cid && subById.has(cid));
  const isPlaylistSaved = (pid: string) => data.youtubeSavedPlaylists.some((p) => p.playlistId === pid);

  const sendToFocusPlaylist = (playlistId: string, item: MediaItem) => {
    addMediaItemsToPlaylist(playlistId, [item]);
    setShowSendToFocus(false);
    addToast("به پلی‌لیست اتاق تمرکز اضافه شد.");
  };

  const visibleFeedVideos = useMemo(
    () => (hideWatched ? feedVideos.filter((v) => !isVideoWatched(v.videoId)) : feedVideos),
    [feedVideos, hideWatched, isVideoWatched]
  );

  const visibleChannelVideos = useMemo(() => {
    const base = channelSearchResults !== null ? channelSearchResults : channelData?.videos || [];
    return hideWatched ? base.filter((v) => !isVideoWatched(v.videoId)) : base;
  }, [channelData?.videos, channelSearchResults, hideWatched, isVideoWatched]);

  const visibleSubsFeed = useMemo(
    () => (hideWatched ? subsFeed.filter((v) => !isVideoWatched(v.videoId)) : subsFeed),
    [subsFeed, hideWatched, isVideoWatched]
  );

  const renderCard = (v: YouTubeVideoCard, compactShort = false) => {
    const watched = isVideoWatched(v.videoId, v.watchedPercent || 0);
    const pct = getWatchPercent(v.videoId, v.durationSec || 0, v.watchedPercent || 0);
    const wSec = getWatchedSec(v.videoId, v.durationSec || 0, v.watchedSec || 0);
    const prog = watchProgressMap[v.videoId];
    const thumb = getFastThumbnailUrl(v.videoId, ytMode, data.settings.ytProxyUrl, compactShort) || v.thumbnail;
    return (
      <YouTubeVideoCardItem
        key={v.videoId}
        v={v}
        compactShort={compactShort}
        thumbSrc={thumb}
        watchPct={pct}
        watchedSec={wSec}
        isWatched={watched}
        fromYtImport={Boolean(prog?.fromYouTubeImport)}
        isNewSubUpload={newUploadVideoIdSet.has(v.videoId)}
        liked={likedIdSet.has(v.videoId)}
        savedWL={watchLaterIdSet.has(v.videoId)}
        onWatch={openWatchFromCard}
        onOpenChannel={(cid) => openChannel(cid, true)}
        onHoverPrefetch={handleHoverPrefetch}
        onToggleWatched={handleCardToggleWatched}
        onToggleLike={handleCardToggleLike}
        onToggleWatchLater={handleCardToggleWatchLater}
        onAddQueue={addToUpNextQueue}
      />
    );
  };

  return (
    <div className="max-w-[1480px] mx-auto flex flex-col gap-4 sm:gap-5">
      {/* =========================================================
          TOP YOUTUBE PRO STUDIO BAR (WITH BACK / FORWARD NAVIGATION!)
         ========================================================= */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Right: Back/Forward + Brand + Scrollable Tabs */}
          <div className="flex items-center gap-2 min-w-0">
            {/* Full Browser-Grade Back & Forward Controls */}
            <div className="flex items-center gap-1 bg-surface border border-line rounded-full p-0.5 shrink-0">
              <button
                type="button"
                disabled={!canGoBack}
                onClick={goBack}
                title="بازگشت به صفحه/تب قبلی (Alt + →)"
                className="w-8 h-8 rounded-full inline-flex items-center justify-center text-ink-1 hover:bg-surface-2 disabled:opacity-30 disabled:pointer-events-none transition"
              >
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={!canGoForward}
                onClick={goForward}
                title="رفتن به صفحه/تب بعدی (Alt + ←)"
                className="w-8 h-8 rounded-full inline-flex items-center justify-center text-ink-1 hover:bg-surface-2 disabled:opacity-30 disabled:pointer-events-none transition"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                navigateTab("home");
                if (hasPersonalProfile) loadForYouFeed(region);
                else loadRandomFeed(region);
              }}
              className="flex items-center gap-2 shrink-0 group"
            >
              <span className="w-8 h-8 rounded-xl bg-red-600 text-white flex items-center justify-center shadow-sm group-hover:scale-105 transition">
                <Youtube className="w-5 h-5" />
              </span>
              <span className="text-[15.5px] font-bold text-ink-1 tracking-tight hidden sm:inline">YouTube Pro</span>
            </button>

            <nav className="flex items-center gap-1 overflow-x-auto no-scrollbar py-0.5 flex-1 min-w-0">
              {(
                [
                  ["home", hasPersonalProfile ? "برای شما" : "خانه", hasPersonalProfile ? Sparkles : Home, 0],
                  ["subscriptions", `اشتراک‌ها${data.youtubeSubscriptions.length ? ` (${toFaDigits(data.youtubeSubscriptions.length)})` : ""}`, Tv, unreadSubsCount],
                  ["liked", `لایک‌ها${data.youtubeLikedVideos.length ? ` (${toFaDigits(data.youtubeLikedVideos.length)})` : ""}`, Heart, 0],
                  ["myPlaylists", `پلی‌لیست‌ها${data.youtubeSavedPlaylists.length ? ` (${toFaDigits(data.youtubeSavedPlaylists.length)})` : ""}`, ListVideo, 0],
                  ["watchLater", `تماشای بعدی${data.youtubeWatchLater.length ? ` (${toFaDigits(data.youtubeWatchLater.length)})` : ""}`, Clock, 0],
                  ["history", `تاریخچه${watchedTotalCount ? ` (${toFaDigits(watchedTotalCount)})` : ""}`, History, 0],
                ] as Array<[YtPage, string, React.FC<{ className?: string }>, number]>
              ).map(([id, label, Icon, badgeCount]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => navigateTab(id)}
                  className={clsx(
                    "relative inline-flex items-center gap-1.5 h-9 px-3 rounded-full text-xs transition font-tnum whitespace-nowrap shrink-0",
                    page === id
                      ? "bg-surface-2 text-ink-1 font-bold border border-line-strong"
                      : "text-ink-2 hover:bg-surface-2/60 hover:text-ink-1"
                  )}
                >
                  <Icon className={clsx("w-3.5 h-3.5", id === "home" && hasPersonalProfile && "text-accent")} />
                  <span>{label}</span>
                  {badgeCount > 0 && (
                    <span
                      title={`${toFaDigits(badgeCount)} کانال ویدیوی جدید منتشر کرده`}
                      className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold animate-pulse"
                    >
                      {toFaDigits(badgeCount)}
                    </span>
                  )}
                </button>
              ))}
            </nav>
          </div>

          {/* Left: Pill Search Bar + Region + Settings */}
          <div className="flex items-center gap-2 w-full lg:max-w-md xl:max-w-lg">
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
                  {suggestions.map((sug) => {
                    const sb = getBidiTextClasses(sug);
                    return (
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
                        <span dir={sb.dir} className={clsx("truncate flex-1", sb.className)}>{sug}</span>
                      </button>
                    );
                  })}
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
                <span>تنظیمات موتور پخش و ریلی (Cloudflare Worker v4.7)</span>
              </span>
              <span className="text-[11px] font-bold text-ink-2">
                {ytMode === "direct"
                  ? "حالت فعال: پلیر رسمی یوتیوب (ثبت آنی در تاریخچه + CDN مستقیم + 4K)"
                  : "حالت فعال: ریلی بدون تبلیغ و بدون فیلتر کلودفلر"}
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
                  <option value="direct">پلیر رسمی یوتیوب (ثبت آنی در تاریخچه + 4K + فوق‌سریع)</option>
                  <option value="auto">ریلی بدون تبلیغ کلودفلر (خودکار)</option>
                  <option value="proxy">فقط پروکسی بدون فیلتر</option>
                </select>
              </div>
              <div className="md:col-span-6">
                <label className="sb-label">آدرس Cloudflare Worker اختصاصی</label>
                <input
                  dir="ltr"
                  value={proxyDraft}
                  onChange={(e) => setProxyDraft(e.target.value)}
                  placeholder={effectiveProxy || "https://second-brain-yt.arminabdijs.workers.dev"}
                  className="sb-field font-en"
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
                      {ytMode === "direct" ? "همگام آنی با تاریخچه یوتیوب" : "ریلی بدون تبلیغ"}
                    </span>
                    {unreadSubsCount > 0 && (
                      <button
                        type="button"
                        onClick={() => navigateTab("subscriptions")}
                        className="px-2 py-0.5 rounded-full bg-red-600/20 text-red-400 border border-red-500/30 text-[10px] font-bold hover:bg-red-600 hover:text-white transition"
                      >
                        {toFaDigits(unreadSubsCount)} کانال ویدیوی جدید دارد!
                      </button>
                    )}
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
                  disabled={syncingFullAccount}
                  onClick={() => runFullYouTubeAccountSync(true)}
                  title="همگام‌سازی کامل اشتراک‌ها، پلی‌لیست‌ها، لایک‌ها، تماشای بعدی، تاریخچه و میکس‌ها با اکانت یوتیوب"
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-red-600/15 hover:bg-red-600 border border-red-500/35 text-red-400 hover:text-white text-xs font-bold transition disabled:opacity-60"
                >
                  <RefreshCw className={clsx("w-3.5 h-3.5", syncingFullAccount && "animate-spin")} />
                  <span>همگام‌سازی یوتیوب</span>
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
                    const chSub = chip.channelId ? subById.get(chip.channelId) : undefined;
                    const hasNew = Boolean(chSub?.hasNewContent);
                    return (
                      <button
                        key={chip.id}
                        type="button"
                        onClick={() => handleSelectPersonalizedChip(chip)}
                        className={clsx(
                          "relative inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-xs font-bold whitespace-nowrap border transition shrink-0",
                          active
                            ? "bg-ink-1 text-app border-ink-1"
                            : hasNew
                            ? "bg-surface text-ink-1 border-red-500/50 hover:bg-surface-2"
                            : "bg-surface text-ink-2 border-line hover:bg-surface-2 hover:text-ink-1"
                        )}
                      >
                        {hasNew && (
                          <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse shrink-0" />
                        )}
                        <span>{chip.label}</span>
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
          PAGE 1: PRO CINEMA WATCH PAGE
         ========================================================= */}
      {page === "watch" && watchItem && (
        <div className={clsx("grid grid-cols-1 gap-5 items-start", !focusCinema && "xl:grid-cols-12")}>
          {/* PERSISTENT SINGLE-MOUNT PLAYER: Toggling Theater or Focus NEVER unmounts or reloads the video! */}
          <div
            className={clsx(
              "min-w-0",
              focusCinema
                ? "max-w-5xl mx-auto w-full"
                : theaterMode
                ? "xl:col-span-12"
                : "xl:col-span-8 xl:col-start-1"
            )}
          >
            <SmartMediaPlayer
              item={watchItem}
              chapters={mergedChapters}
              seekRequest={seekRequest}
              theaterMode={theaterMode}
              onToggleTheater={() => setTheaterMode((v) => !v)}
              focusCinema={focusCinema}
              onToggleFocusCinema={() => setFocusCinema((v) => !v)}
              autoplayNext={autoplayNext}
              prevItemTitle={prevCandidateTitle}
              nextItemTitle={nextCandidateTitle}
              onPrevOverride={handlePlayPrevVideo}
              onNextOverride={handlePlayNextVideo}
              onResolvedStream={(st) => setWatchStreamMeta(st)}
              onEndedOverride={handlePlayNextVideo}
              onCaptureTimestamp={(sec) => {
                setNoteCapturedSec(Math.floor(sec));
                addToast(`زمان ${formatDuration(sec) || "0:00"} برای یادداشت ثبت شد.`);
              }}
              onQuickSaveNote={(sec, txt) => {
                if (watchItem.videoId) addVideoTimestampNote(watchItem.videoId, sec, txt);
              }}
            />
          </div>

          {/* Video Details, Chapters, Notes & Comments Column */}
          <div
            className={clsx(
              "flex flex-col gap-4 min-w-0",
              focusCinema ? "max-w-5xl mx-auto w-full" : "xl:col-span-8 xl:col-start-1"
            )}
          >
              {/* Refined Title + Channel + Actions Surface Card */}
              <div className="rounded-2xl surface-card p-4 flex flex-col gap-3.5">
                <h1
                  dir={titleBidi.dir}
                  className={clsx(titleBidi.className, "text-[16px] sm:text-[19px] font-bold text-ink-1 leading-snug")}
                >
                  {mergedTitle}
                </h1>

                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-2 border-t border-line/70">
                  <div className="flex items-center gap-3 min-w-0">
                    <button
                      type="button"
                      disabled={!mergedChannelId}
                      onClick={() => openChannel(mergedChannelId, true)}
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
                        onClick={() => openChannel(mergedChannelId, true)}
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
                        likedIdSet.has(watchItem.videoId || watchItem.id)
                          ? "bg-danger-soft border-danger-border text-danger"
                          : "bg-surface-2 hover:bg-elevated border-line text-ink-1"
                      )}
                    >
                      <ThumbsUp className={clsx("w-3.5 h-3.5", likedIdSet.has(watchItem.videoId || watchItem.id) && "fill-current")} />
                      <span>{mergedLikes > 0 ? formatCompactCount(mergedLikes) : likedIdSet.has(watchItem.videoId || watchItem.id) ? "پسندیدید" : "پسندیدن"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => toggleWatchLater(watchItem)}
                      className={clsx(
                        "inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full border text-xs font-bold transition",
                        watchLaterIdSet.has(watchItem.videoId || watchItem.id)
                          ? "bg-accent-soft border-accent-border text-accent"
                          : "bg-surface-2 hover:bg-elevated border-line text-ink-1"
                      )}
                    >
                      {watchLaterIdSet.has(watchItem.videoId || watchItem.id) ? (
                        <BookmarkCheck className="w-3.5 h-3.5" />
                      ) : (
                        <Clock className="w-3.5 h-3.5" />
                      )}
                      <span>تماشای بعدی</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => toggleVideoWatched(watchItem)}
                      className={clsx(
                        "inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full border text-xs font-bold transition",
                        isVideoWatched(watchItem.videoId)
                          ? "bg-ok-soft border-ok-border text-ok"
                          : "bg-surface-2 hover:bg-elevated border-line text-ink-1"
                      )}
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>{isVideoWatched(watchItem.videoId) ? "دیده شده" : "علامت دیده شده"}</span>
                    </button>

                    {/* 1-Click Auto-Generated YouTube Mix for Current Video */}
                    {watchItem.videoId && (
                      <button
                        type="button"
                        disabled={loadingMix}
                        onClick={() => openAutoMixForVideo(watchItem.videoId, mergedTitle)}
                        title="ساخت میکس خودکار یوتیوب (Mix / Radio) مشابه این ویدیو"
                        className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full bg-purple-soft hover:bg-purple border border-purple-border text-purple hover:text-app text-xs font-bold transition disabled:opacity-60"
                      >
                        {loadingMix ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Radio className="w-3.5 h-3.5" />}
                        <span>میکس (Mix)</span>
                      </button>
                    )}

                    {/* Save to User's Real YouTube Playlists + Create New Playlist directly on YouTube! */}
                    {watchItem.videoId && (
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => {
                            setShowSaveToYtPl((v) => !v);
                            setShowSendToFocus(false);
                          }}
                          className={clsx(
                            "inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full border text-xs font-bold transition",
                            showSaveToYtPl
                              ? "bg-accent text-accent-fg border-accent"
                              : "bg-surface-2 hover:bg-elevated border-line text-ink-1"
                          )}
                        >
                          <ListPlus className="w-3.5 h-3.5 text-accent" />
                          <span>ذخیره در پلی‌لیست</span>
                        </button>

                        {showSaveToYtPl && (
                          <div className="absolute left-0 top-11 z-40 w-72 rounded-2xl elevated-card p-3 flex flex-col gap-2 animate-pop">
                            <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-line">
                              <span className="text-[11.5px] font-bold text-ink-1">پلی‌لیست‌های یوتیوب شما</span>
                              <button
                                type="button"
                                onClick={() => setShowSaveToYtPl(false)}
                                className="w-6 h-6 rounded-lg text-ink-3 hover:text-ink-1 inline-flex items-center justify-center"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            {data.youtubeSavedPlaylists.length > 0 ? (
                              <div className="flex flex-col gap-1 max-h-48 overflow-y-auto">
                                {data.youtubeSavedPlaylists.map((pl) => (
                                  <button
                                    key={pl.playlistId}
                                    type="button"
                                    onClick={async () => {
                                      await addVideoToYouTubePlaylist(pl.playlistId, watchItem.videoId!, pl.title);
                                      setShowSaveToYtPl(false);
                                    }}
                                    className="w-full px-2.5 py-2 rounded-xl text-right text-xs text-ink-1 hover:bg-surface-2 flex items-center justify-between gap-2 transition"
                                  >
                                    <span className="truncate font-bold">{pl.title}</span>
                                    <Plus className="w-3.5 h-3.5 text-accent shrink-0" />
                                  </button>
                                ))}
                              </div>
                            ) : (
                              <div className="text-[11px] text-ink-3 py-1.5">
                                پلی‌لیستی همگام نشده است؛ دکمه «همگام‌سازی یوتیوب» را بزنید یا پایین یکی بسازید.
                              </div>
                            )}

                            <form
                              onSubmit={async (e) => {
                                e.preventDefault();
                                if (!newPlTitle.trim() || creatingPl) return;
                                setCreatingPl(true);
                                try {
                                  const created = await createYouTubePlaylistOnAccount(newPlTitle, newPlPrivacy, watchItem);
                                  if (created) {
                                    setNewPlTitle("");
                                    setShowSaveToYtPl(false);
                                  }
                                } finally {
                                  setCreatingPl(false);
                                }
                              }}
                              className="pt-2 border-t border-line flex flex-col gap-1.5"
                            >
                              <input
                                value={newPlTitle}
                                onChange={(e) => setNewPlTitle(e.target.value)}
                                placeholder="نام پلی‌لیست جدید در یوتیوب..."
                                className="sb-field-sm"
                              />
                              <div className="flex items-center gap-1.5">
                                <select
                                  aria-label="حریم خصوصی پلی‌لیست"
                                  value={newPlPrivacy}
                                  onChange={(e) => setNewPlPrivacy(e.target.value as "PRIVATE" | "UNLISTED" | "PUBLIC")}
                                  className="h-8 rounded-xl bg-app border border-line pr-2.5 pl-7 text-[11px] text-ink-1 flex-1"
                                >
                                  <option value="PRIVATE">خصوصی</option>
                                  <option value="UNLISTED">لیست‌نشده</option>
                                  <option value="PUBLIC">عمومی</option>
                                </select>
                                <button
                                  type="submit"
                                  disabled={creatingPl || !newPlTitle.trim()}
                                  className="h-8 px-3 rounded-xl bg-accent text-accent-fg text-[11px] font-bold disabled:opacity-50"
                                >
                                  {creatingPl ? "..." : "+ ساخت و افزودن"}
                                </button>
                              </div>
                            </form>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => {
                          setShowSendToFocus((v) => !v);
                          setShowSaveToYtPl(false);
                        }}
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

              <LiveChapterBar chapters={mergedChapters} onJump={jumpToSecond} />

              {watchItem.videoId && (
                <VideoNotesStudio
                  videoId={watchItem.videoId}
                  videoTitle={mergedTitle}
                  notes={currentVideoNotes}
                  capturedSec={noteCapturedSec}
                  onCaptureCurrent={setNoteCapturedSec}
                  onAddNote={addVideoTimestampNote}
                  onDeleteNote={deleteVideoTimestampNote}
                  onExportVault={exportVideoNotesToVault}
                  onJump={jumpToSecond}
                />
              )}

              {/* Bilingual Video Description */}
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
                      <div className="flex items-center flex-wrap gap-2 font-bold text-ink-1 mb-2 font-tnum">
                        {mergedViews > 0 && <span>{formatCompactCount(mergedViews)} بازدید</span>}
                        {mergedViews > 0 && mergedDate && <span>·</span>}
                        {mergedDate && <span dir="ltr" className="font-en">{mergedDate}</span>}
                      </div>
                    )}
                    {mergedDesc ? (
                      <>
                        <p
                          dir={descBidi.dir}
                          className={clsx(
                            descBidi.className,
                            "text-ink-2 whitespace-pre-wrap break-words",
                            descBidi.dir === "ltr" ? "text-[13px] leading-[1.65]" : "text-[13px] leading-[1.8]",
                            !descExpanded && "line-clamp-3"
                          )}
                        >
                          {renderRichText(mergedDesc, jumpToSecond)}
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

              {/* Premium Bilingual Comments Section */}
              {!focusCinema && (
                <section className="rounded-2xl surface-card p-4 sm:p-5 flex flex-col gap-4">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <h3 className="flex items-center gap-2 text-sm font-bold text-ink-1">
                      <MessageSquare className="w-4 h-4 text-accent" />
                      <span>نظرات {comments.length > 0 ? `(${toFaDigits(comments.length)})` : ""}</span>
                    </h3>

                    <div className="flex items-center gap-1 bg-app border border-line rounded-full p-0.5">
                      {(
                        [
                          ["top", "برترین‌ها"],
                          ["newest", "جدیدترین‌ها"],
                        ] as Array<[YouTubeCommentSort, string]>
                      ).map(([s, lbl]) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setCommentsSort(s)}
                          className={clsx(
                            "h-7 px-3 rounded-full text-[11px] font-bold transition",
                            commentsSort === s ? "bg-ink-1 text-app" : "text-ink-2 hover:text-ink-1"
                          )}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>

                  {loadingComments ? (
                    <div className="flex flex-col gap-3 animate-pulse">
                      {[0, 1, 2, 3].map((i) => (
                        <div key={i} className="flex items-start gap-3 p-3 rounded-2xl bg-app/50 border border-line/50">
                          <div className="w-9 h-9 rounded-full bg-surface-2 shrink-0" />
                          <div className="flex-1 flex flex-col gap-2">
                            <div className="h-3 bg-surface-2 rounded w-36" />
                            <div className="h-3 bg-surface-2 rounded w-full" />
                            <div className="h-3 bg-surface-2 rounded w-4/5" />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : commentsDisabled ? (
                    <div className="py-6 text-center text-xs text-ink-3">نظرات برای این ویدیو غیرفعال است.</div>
                  ) : comments.length > 0 ? (
                    <div className="flex flex-col gap-2.5">
                      {comments.map((c) => (
                        <CommentItemCard key={c.id} c={c} onJump={jumpToSecond} />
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
                    <div className="py-6 text-center text-xs text-ink-3">نظری برای نمایش وجود ندارد.</div>
                  )}
                </section>
              )}
            </div>

            {/* Related Videos & Queue Sidebar (CSS Grid stays side-by-side in normal mode & drops below in Theater!) */}
            {!focusCinema && (
              <aside
                className={clsx(
                  "xl:col-span-4 xl:col-start-9 flex flex-col gap-4",
                  theaterMode ? "xl:row-start-2" : "xl:row-start-1 xl:row-span-2"
                )}
              >
                {ytQueue && ytQueue.items.length > 0 && (
                  <div className="rounded-2xl surface-card p-3.5 flex flex-col gap-2.5">
                    <div className="flex items-center justify-between gap-2 pb-2 border-b border-line">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          {ytQueue.isMix && (
                            <span className="px-1.5 py-0.5 rounded-md bg-purple-soft text-purple text-[9.5px] font-bold shrink-0">
                              Mix
                            </span>
                          )}
                          <div className="text-xs font-bold text-ink-1 truncate">{ytQueue.title}</div>
                        </div>
                        <div className="text-[11px] text-ink-3 font-tnum mt-0.5">
                          {toFaDigits(ytQueue.items.length)} ویدیو در {ytQueue.isMix ? "میکس خودکار یوتیوب" : "صف پخش"}
                        </div>
                      </div>
                      <button
                        type="button"
                        title="بر زدن ترتیب صف"
                        onClick={() =>
                          setYtQueue((prev) => {
                            if (!prev) return prev;
                            const rest = prev.items.filter((x) => x.videoId !== watchItem.videoId);
                            for (let i = rest.length - 1; i > 0; i--) {
                              const j = Math.floor(Math.random() * (i + 1));
                              [rest[i], rest[j]] = [rest[j], rest[i]];
                            }
                            const current = prev.items.find((x) => x.videoId === watchItem.videoId);
                            return { ...prev, items: current ? [current, ...rest] : rest };
                          })
                        }
                        className="w-7 h-7 rounded-lg text-ink-3 hover:text-ink-1 hover:bg-surface-2 inline-flex items-center justify-center shrink-0"
                      >
                        <Shuffle className="w-3.5 h-3.5" />
                      </button>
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
                        const qBidi = getBidiTextClasses(it.title);
                        return (
                          <button
                            key={`${it.id}_${idx}`}
                            type="button"
                            onClick={() => openWatchVideo(it, true, true)}
                            className={clsx(
                              "w-full flex items-center gap-2.5 p-2 rounded-xl border text-right transition",
                              isNow ? "bg-accent-soft border-accent-border" : "bg-app border-line hover:border-line-strong"
                            )}
                          >
                            <span className="text-[11px] font-tnum text-ink-3 w-5 text-center shrink-0">
                              {isNow ? <Play className="w-3.5 h-3.5 text-accent mx-auto" /> : toFaDigits(idx + 1)}
                            </span>
                            <img
                              src={getFastThumbnailUrl(it.videoId || "", ytMode, data.settings.ytProxyUrl) || it.thumbnail}
                              alt=""
                              loading="lazy"
                              className="w-16 h-10 rounded-lg object-cover border border-line shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <div dir={qBidi.dir} className={clsx("text-xs font-bold line-clamp-2 leading-4", qBidi.className, isNow ? "text-accent" : "text-ink-1")}>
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
                  ) : mergedRelated.length > 0 || (watchMeta?.relatedMixes && watchMeta.relatedMixes.length > 0) ? (
                    <div className="flex flex-col gap-2">
                      {/* YouTube Auto-Generated Mixes in Watch Sidebar */}
                      {watchMeta?.relatedMixes && watchMeta.relatedMixes.length > 0 && (
                        <div className="flex flex-col gap-1.5 pb-2 mb-1 border-b border-line/70">
                          {watchMeta.relatedMixes.slice(0, 4).map((mx) => (
                            <button
                              key={mx.playlistId}
                              type="button"
                              onClick={() => openYouTubePlaylist(mx.playlistId, mx.title, mx.startVideoId)}
                              className="group flex items-start gap-2.5 rounded-xl p-1.5 hover:bg-surface-2 text-right transition"
                            >
                              <div className="relative w-32 sm:w-36 aspect-video rounded-xl overflow-hidden bg-surface-2 border border-purple-border/60 shrink-0">
                                {mx.thumbnail && (
                                  <img src={mx.thumbnail} alt={mx.title} loading="lazy" className="w-full h-full object-cover group-hover:scale-[1.03] transition" />
                                )}
                                <span className="absolute inset-x-0 bottom-0 py-1 px-2 bg-black/82 backdrop-blur-xs text-white text-[10px] font-bold flex items-center justify-between">
                                  <span className="inline-flex items-center gap-1">
                                    <Radio className="w-3 h-3 text-purple" />
                                    <span>میکس یوتیوب</span>
                                  </span>
                                  <span className="font-en">Mix</span>
                                </span>
                              </div>
                              <div className="min-w-0 flex-1 py-0.5">
                                <div className="text-xs font-bold text-ink-1 line-clamp-2 leading-4 group-hover:text-accent transition">
                                  {mx.title}
                                </div>
                                <div className="text-[11px] text-ink-3 truncate mt-1">{mx.channel || "میکس خودکار یوتیوب"}</div>
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                      {mergedRelated.map((rv) => {
                        const watched = isVideoWatched(rv.videoId, rv.watchedPercent || 0);
                        const pct = getWatchPercent(rv.videoId, rv.durationSec || 0, rv.watchedPercent || 0);
                        const wSec = getWatchedSec(rv.videoId, rv.durationSec || 0, rv.watchedSec || 0);
                        const rb = getBidiTextClasses(rv.title);
                        return (
                          <div
                            key={rv.videoId}
                            onMouseEnter={() => handleHoverPrefetch(rv.videoId)}
                            className="group flex items-start gap-2 rounded-xl p-1.5 hover:bg-surface-2 transition"
                          >
                            <button
                              type="button"
                              onClick={() => openWatchFromCard(rv)}
                              className="flex items-start gap-2.5 text-right flex-1 min-w-0"
                            >
                              <div className="relative w-32 sm:w-36 aspect-video rounded-xl overflow-hidden bg-surface-2 border border-line/70 shrink-0">
                                <img
                                  src={getFastThumbnailUrl(rv.videoId, ytMode, data.settings.ytProxyUrl) || rv.thumbnail}
                                  alt={rv.title}
                                  loading="lazy"
                                  decoding="async"
                                  className={clsx("w-full h-full object-cover group-hover:scale-[1.03] transition", watched && "opacity-80")}
                                />
                                {watched && (
                                  <span className="absolute top-1 right-1 px-1.5 py-0.5 rounded bg-black/85 text-white text-[9px] font-bold font-tnum">
                                    {pct >= 90
                                      ? "۱۰۰٪ ✓"
                                      : wSec > 0 && rv.durationSec > 0
                                      ? `${formatDuration(wSec)} (${toFaDigits(pct)}٪)`
                                      : `${toFaDigits(pct)}٪`}
                                  </span>
                                )}
                                {rv.durationSec > 0 && (
                                  <span className="absolute bottom-1.5 left-1 px-1 py-0.5 rounded bg-black/80 text-white text-[10px] font-en font-bold tabular-nums" dir="ltr">
                                    {formatDuration(rv.durationSec)}
                                  </span>
                                )}
                                {watched && (
                                  <div className="absolute bottom-0 inset-x-0 h-1 bg-black/45">
                                    <div className="h-full bg-red-600" style={{ width: `${Math.min(100, Math.max(pct, 4))}%` }} />
                                  </div>
                                )}
                              </div>
                              <div className="min-w-0 flex-1 py-0.5">
                                <div dir={rb.dir} className={clsx("text-xs font-bold text-ink-1 line-clamp-2 leading-4 group-hover:text-accent transition", rb.className)}>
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
                      <InfiniteScrollSentinel
                        hasMore={Boolean(relatedContinuation)}
                        loading={loadingMoreRelated}
                        label="ویدیوهای پیشنهادی بیشتر"
                        onLoadMore={loadMoreRelatedVideos}
                      />
                    </div>
                  ) : (
                    <div className="py-6 text-center text-xs text-ink-3">ویدیوی مرتبطی یافت نشد.</div>
                  )}
                </div>
              </aside>
            )}
        </div>
      )}

      {/* =========================================================
          PAGE 2: FULL MULTI-TAB CHANNEL PAGE WITH INFINITE SCROLL
         ========================================================= */}
      {page === "channel" && (
        <section className="flex flex-col gap-5">
          {loadingChannel ? (
            <div className="py-16 flex items-center justify-center gap-2 text-xs text-ink-3">
              <Loader2 className="w-5 h-5 animate-spin text-accent" />
              <span>در حال بارگذاری کامل کانال، ویدیوها و پلی‌لیست‌ها...</span>
            </div>
          ) : channelData ? (
            <>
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
                        {channelData.handle && <span dir="ltr" className="font-en">{channelData.handle}</span>}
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
                        <p
                          dir={getBidiTextClasses(channelData.description).dir}
                          className={clsx(
                            getBidiTextClasses(channelData.description).className,
                            "text-xs text-ink-2 line-clamp-2 mt-1.5 max-w-2xl"
                          )}
                        >
                          {channelData.description}
                        </p>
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

                {/* Channel Tabs + In-Channel Search */}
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
                          نتایج جستجوی «{channelQuery}» ({toFaDigits(visibleChannelVideos.length)})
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
                        {visibleChannelVideos.map((v) => renderCard(v))}
                      </div>
                      <InfiniteScrollSentinel
                        hasMore={channelSearchResults === null && Boolean(channelData.videosContinuation)}
                        loading={loadingMoreChannel}
                        label="بارگذاری ویدیوهای بیشتر این کانال"
                        onLoadMore={loadMoreChannelItems}
                      />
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
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                        {channelData.playlists.map((pl) => {
                          const saved = isPlaylistSaved(pl.playlistId);
                          const plBidi = getBidiTextClasses(pl.title);
                          return (
                            <div
                              key={pl.playlistId}
                              className="group yt-card-opt rounded-2xl surface-card overflow-hidden hover:border-line-strong transition flex flex-col"
                            >
                              <button
                                type="button"
                                onClick={() => openYouTubePlaylist(pl.playlistId, pl.title, (pl as YouTubePlaylistCard).startVideoId)}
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
                                  onClick={() => openYouTubePlaylist(pl.playlistId, pl.title, (pl as YouTubePlaylistCard).startVideoId)}
                                  className="min-w-0 flex-1 text-right"
                                >
                                  <div dir={plBidi.dir} className={clsx("text-xs font-bold text-ink-1 line-clamp-2", plBidi.className)}>{pl.title}</div>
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
                      <InfiniteScrollSentinel
                        hasMore={Boolean(channelData.playlistsContinuation)}
                        loading={loadingMoreChannel}
                        label="بارگذاری پلی‌لیست‌های بیشتر"
                        onLoadMore={loadMoreChannelItems}
                      />
                    </>
                  ) : (
                    <div className="rounded-3xl surface-card py-12 text-center text-xs text-ink-3">
                      این کانال پلی‌لیست عمومی ثبت‌شده‌ای ندارد.
                    </div>
                  )}
                </div>
              ) : channelTab === "shorts" ? (
                <div className="flex flex-col gap-4">
                  {channelData.shorts && channelData.shorts.length > 0 ? (
                    <>
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5">
                        {channelData.shorts.map((v) => renderCard(v, true))}
                      </div>
                      <InfiniteScrollSentinel
                        hasMore={Boolean(channelData.shortsContinuation)}
                        loading={loadingMoreChannel}
                        label="بارگذاری شورت‌های بیشتر"
                        onLoadMore={loadMoreChannelItems}
                      />
                    </>
                  ) : (
                    <div className="rounded-3xl surface-card py-12 text-center text-xs text-ink-3">
                      ویدیوی Short در این کانال یافت نشد.
                    </div>
                  )}
                </div>
              ) : channelTab === "live" ? (
                <div className="flex flex-col gap-4">
                  {channelData.live && channelData.live.length > 0 ? (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-6">
                        {channelData.live.map((v) => renderCard(v))}
                      </div>
                      <InfiniteScrollSentinel
                        hasMore={Boolean(channelData.liveContinuation)}
                        loading={loadingMoreChannel}
                        label="بارگذاری استریم‌های بیشتر"
                        onLoadMore={loadMoreChannelItems}
                      />
                    </>
                  ) : (
                    <div className="rounded-3xl surface-card py-12 text-center text-xs text-ink-3">
                      پخش زنده یا آرشیو استریمی برای این کانال یافت نشد.
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-3xl surface-card p-6 flex flex-col gap-4 max-w-3xl">
                  <h3 className="text-sm font-bold text-ink-1">درباره {channelData.name}</h3>
                  <p
                    dir={getBidiTextClasses(channelData.description).dir}
                    className={clsx(
                      getBidiTextClasses(channelData.description).className,
                      "text-xs text-ink-2 leading-7 whitespace-pre-wrap"
                    )}
                  >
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
          PAGE 3: HOME FEED & SEARCH RESULTS (WITH TRUE INFINITE SCROLL!)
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
                            onClick={() => openChannel(ch.channelId, true)}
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
                      const plBidi = getBidiTextClasses(pl.title);
                      return (
                        <div
                          key={pl.playlistId}
                          className="group rounded-2xl surface-card overflow-hidden hover:border-line-strong transition flex flex-col"
                        >
                          <button
                            type="button"
                            onClick={() => openYouTubePlaylist(pl.playlistId, pl.title, (pl as YouTubePlaylistCard).startVideoId)}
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
                              onClick={() => openYouTubePlaylist(pl.playlistId, pl.title, (pl as YouTubePlaylistCard).startVideoId)}
                              className="min-w-0 flex-1 text-right"
                            >
                              <div dir={plBidi.dir} className={clsx("text-xs font-bold text-ink-1 line-clamp-2", plBidi.className)}>{pl.title}</div>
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

              {/* YouTube Auto-Generated Mixes & Radio Shelf on Home Page */}
              {page === "home" && homeMixes.length > 0 && (
                <div className="flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold text-ink-2 flex items-center gap-1.5">
                      <Radio className="w-4 h-4 text-purple" />
                      <span>میکس‌ها و پلی‌لیست‌های خودکار یوتیوب برای شما ({toFaDigits(homeMixes.length)})</span>
                    </h3>
                  </div>
                  <div className="flex items-stretch gap-3 overflow-x-auto no-scrollbar pb-1">
                    {homeMixes.map((mx) => (
                      <button
                        key={mx.playlistId}
                        type="button"
                        onClick={() => openYouTubePlaylist(mx.playlistId, mx.title, mx.startVideoId)}
                        className="group w-56 sm:w-64 shrink-0 rounded-2xl surface-card overflow-hidden hover:border-purple-border transition text-right flex flex-col"
                      >
                        <div className="relative aspect-video bg-surface-2 overflow-hidden">
                          {mx.thumbnail ? (
                            <img src={mx.thumbnail} alt={mx.title} loading="lazy" className="w-full h-full object-cover group-hover:scale-[1.03] transition" />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-ink-3">
                              <Radio className="w-8 h-8 opacity-50" />
                            </div>
                          )}
                          <span className="absolute inset-x-0 bottom-0 px-2.5 py-1 bg-black/82 backdrop-blur-xs text-white text-[10.5px] font-bold flex items-center justify-between">
                            <span className="inline-flex items-center gap-1">
                              <Radio className="w-3 h-3 text-purple" />
                              <span>میکس یوتیوب</span>
                            </span>
                            <span className="inline-flex items-center gap-1 text-white/80">
                              <Play className="w-3 h-3 fill-current" />
                              <span>پخش کامل</span>
                            </span>
                          </span>
                        </div>
                        <div className="p-3 flex flex-col gap-1">
                          <div className="text-xs font-bold text-ink-1 line-clamp-2 leading-4 group-hover:text-accent transition">
                            {mx.title}
                          </div>
                          <div className="text-[11px] text-ink-3 truncate">{mx.channel || "YouTube Mix"}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {visibleFeedVideos.length > 0 ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-6">
                    {visibleFeedVideos.map((v) => renderCard(v))}
                  </div>
                  {page === "home" && (
                    <InfiniteScrollSentinel
                      hasMore={feedHasMore}
                      loading={loadingMoreFeed}
                      label="بارگذاری ویدیوهای بیشتر"
                      onLoadMore={loadMoreHomeFeed}
                    />
                  )}
                  {page === "search" && (
                    <InfiniteScrollSentinel
                      hasMore={Boolean(searchContinuation)}
                      loading={loadingMoreSearch}
                      label="بارگذاری نتایج بیشتر"
                      onLoadMore={loadMoreSearchItems}
                    />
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
          PAGE 4: SUBSCRIPTIONS (NEW UPLOAD BADGES + INFINITE SCROLL!)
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
                      onClick={() => openChannel(sub.channelId, true)}
                      className={clsx(
                        "relative flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface border shrink-0 transition",
                        sub.hasNewContent
                          ? "border-red-500/60 ring-1 ring-red-500/25 hover:border-red-500"
                          : "border-line hover:border-line-strong"
                      )}
                    >
                      <span className="relative w-6 h-6 rounded-full bg-surface-2 overflow-hidden flex items-center justify-center text-[11px] font-bold">
                        {sub.avatar ? (
                          <img src={sub.avatar} alt="" className="w-full h-full object-cover" />
                        ) : (
                          sub.name.charAt(0).toUpperCase()
                        )}
                      </span>
                      <span className="text-xs font-bold text-ink-1">{sub.name}</span>
                      {sub.hasNewContent && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-red-600 text-white text-[9.5px] font-bold">
                          <span>جدید</span>
                          {sub.newCount && sub.newCount > 1 ? <span>{toFaDigits(sub.newCount)}</span> : null}
                        </span>
                      )}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                  {unreadSubsCount > 0 && (
                    <button
                      type="button"
                      onClick={markAllSubscriptionsSeen}
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-accent-soft border border-accent-border text-accent hover:bg-accent hover:text-accent-fg text-xs font-bold transition"
                    >
                      <CheckCheck className="w-3.5 h-3.5" />
                      <span>همه دیده شد</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setHideWatched((v) => !v)}
                    className={clsx(
                      "inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-xs font-bold transition",
                      hideWatched ? "bg-accent text-accent-fg border-accent" : "bg-surface-2 border-line text-ink-2 hover:text-ink-1"
                    )}
                  >
                    <EyeOff className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">مخفی‌سازی دیده‌شده‌ها</span>
                  </button>
                  <button
                    type="button"
                    disabled={loadingSubs}
                    onClick={() => setSubsRefreshTick((t) => t + 1)}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1"
                  >
                    <RefreshCw className={clsx("w-3.5 h-3.5", loadingSubs && "animate-spin")} />
                    <span>به‌روزرسانی</span>
                  </button>
                </div>
              </div>

              {loadingSubs ? (
                <div className="py-12 flex items-center justify-center gap-2 text-xs text-ink-3">
                  <Loader2 className="w-5 h-5 animate-spin text-accent" />
                  <span>در حال دریافت تازه‌ترین ویدیوهای کانال‌های اشتراکی شما...</span>
                </div>
              ) : visibleSubsFeed.length > 0 ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-6">
                    {visibleSubsFeed.map((v) => renderCard(v))}
                  </div>
                  <InfiniteScrollSentinel
                    hasMore={subsContMap.length > 0}
                    loading={loadingMoreSubs}
                    label="بارگذاری ویدیوهای بیشتر اشتراک‌ها"
                    onLoadMore={loadMoreSubscriptionsFeed}
                  />
                </>
              ) : (
                <div className="py-10 text-center text-xs text-ink-3">روی هر کانال بالا کلیک کنید تا ویدیوها و پلی‌لیست‌هایش را ببینید.</div>
              )}
            </>
          ) : (
            <div className="rounded-3xl surface-card py-14 px-6 text-center flex flex-col items-center gap-3">
              <Tv className="w-8 h-8 text-ink-3" />
              <div className="text-sm font-bold text-ink-1">هنوز در هیچ کانالی عضو نشده‌اید</div>
              <p className="text-xs text-ink-3 max-w-md leading-6">
                کانال‌های مورد علاقه‌تان را جستجو کرده و روی «عضویت» بزنید تا به محض انتشار ویدیوی جدید روی آن‌ها نشان «جدید» نمایش داده شود.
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
                  renderCard({
                    videoId: it.videoId || it.id,
                    title: it.title,
                    channel: it.channel || "YouTube",
                    durationSec: it.durationSec || 0,
                    thumbnail: it.thumbnail || getFastThumbnailUrl(it.videoId || "", ytMode, data.settings.ytProxyUrl),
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
          {/* Sync All Real YouTube Playlists + Create New Playlist directly on YouTube */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!newPlTitle.trim() || creatingPl) return;
                setCreatingPl(true);
                try {
                  const created = await createYouTubePlaylistOnAccount(newPlTitle, newPlPrivacy, null);
                  if (created) setNewPlTitle("");
                } finally {
                  setCreatingPl(false);
                }
              }}
              className="rounded-2xl surface-card p-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
            >
              <input
                value={newPlTitle}
                onChange={(e) => setNewPlTitle(e.target.value)}
                placeholder="ساخت پلی‌لیست جدید مستقیم در اکانت یوتیوب شما..."
                className="sb-field flex-1 min-w-0"
              />
              <select
                aria-label="حریم خصوصی پلی‌لیست جدید"
                value={newPlPrivacy}
                onChange={(e) => setNewPlPrivacy(e.target.value as "PRIVATE" | "UNLISTED" | "PUBLIC")}
                className="h-10 rounded-xl bg-app border border-line pr-3 pl-8 text-xs text-ink-1 shrink-0"
              >
                <option value="PRIVATE">خصوصی</option>
                <option value="UNLISTED">لیست‌نشده</option>
                <option value="PUBLIC">عمومی</option>
              </select>
              <button
                type="submit"
                disabled={creatingPl || !newPlTitle.trim()}
                className="h-10 px-4 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-50"
              >
                {creatingPl ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                <span>ساخت در یوتیوب</span>
              </button>
            </form>

            <div className="rounded-2xl surface-card p-4 flex items-center justify-between gap-3 flex-wrap">
              <div className="min-w-0">
                <div className="text-xs font-bold text-ink-1">همگام‌سازی کامل با کتابخانه یوتیوب</div>
                <div className="text-[11px] text-ink-3 mt-0.5">
                  دریافت همه پلی‌لیست‌ها، اشتراک‌ها، لایک‌ها، تماشای بعدی و میکس‌های اکانت یوتیوب شما
                </div>
              </div>
              <button
                type="button"
                disabled={syncingFullAccount}
                onClick={() => runFullYouTubeAccountSync(true)}
                className="h-10 px-4 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 disabled:opacity-60"
              >
                <RefreshCw className={clsx("w-4 h-4", syncingFullAccount && "animate-spin")} />
                <span>همگام‌سازی کامل</span>
              </button>
            </div>
          </div>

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
              {data.youtubeSavedPlaylists.map((pl) => {
                const plBidi = getBidiTextClasses(pl.title);
                return (
                  <div
                    key={pl.playlistId}
                    className="group yt-card-opt rounded-2xl surface-card overflow-hidden hover:border-line-strong transition flex flex-col"
                  >
                    <button
                      type="button"
                      onClick={() => openYouTubePlaylist(pl.playlistId, pl.title, (pl as YouTubePlaylistCard).startVideoId)}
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
                        onClick={() => openYouTubePlaylist(pl.playlistId, pl.title, (pl as YouTubePlaylistCard).startVideoId)}
                        className="min-w-0 flex-1 text-right"
                      >
                        <div dir={plBidi.dir} className={clsx("text-xs font-bold text-ink-1 line-clamp-2", plBidi.className)}>{pl.title}</div>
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
                );
              })}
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
                renderCard({
                  videoId: it.videoId || it.id,
                  title: it.title,
                  channel: it.channel || "YouTube",
                  durationSec: it.durationSec || 0,
                  thumbnail: it.thumbnail || getFastThumbnailUrl(it.videoId || "", ytMode, data.settings.ytProxyUrl),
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
          PAGE 8: WATCH HISTORY + GOOGLE TAKEOUT IMPORTER
         ========================================================= */}
      {page === "history" && (
        <section className="flex flex-col gap-5">
          <div className="rounded-2xl surface-card p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-ink-1 flex items-center gap-2">
                <Upload className="w-4 h-4 text-accent shrink-0" />
                <span>وارد کردن تاریخچه واقعی گذشته از اکانت یوتیوب (Google Takeout)</span>
              </h3>
              <p className="text-xs text-ink-2 leading-6 mt-1">
                فایل <code className="px-1.5 py-0.5 rounded bg-surface-2 font-en" dir="ltr">watch-history.json</code> (از takeout.google.com) را اینجا انتخاب کنید تا تمام ویدیوهایی که قبلاً در یوتیوب دیده‌اید با نشان <strong>«دیده شده در YT»</strong> و نوار قرمز مشخص شوند. هر ویدیویی که از الان اینجا ببینید هم در لحظه در تاریخچه اکانت یوتیوبتان ثبت می‌شود.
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
                disabled={syncingYtHistory}
                onClick={() => runLiveYouTubeHistorySync(true)}
                className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold transition disabled:opacity-60"
              >
                <RefreshCw className={clsx("w-4 h-4", syncingYtHistory && "animate-spin")} />
                <span>همگام‌سازی زنده از اکانت یوتیوب</span>
              </button>
              <button
                type="button"
                onClick={() => takeoutInputRef.current?.click()}
                className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-ink-1 text-xs font-bold transition"
              >
                <Upload className="w-4 h-4" />
                <span>آپلود فایل Takeout</span>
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
                renderCard({
                  videoId: it.videoId || it.id,
                  title: it.title,
                  channel: it.channel || "YouTube",
                  durationSec: it.durationSec || 0,
                  thumbnail: it.thumbnail || getFastThumbnailUrl(it.videoId || "", ytMode, data.settings.ytProxyUrl),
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
