import type { MediaItem } from "../types/planner";
import {
  fetchTrendingVideos,
  fetchYouTubeChannel,
  getEffectiveProxyUrl,
  getThumbnailUrl,
  searchYouTubeFull,
  type YouTubeChannelCard,
  type YouTubePlaylistCard,
  type YouTubeVideoCard,
} from "./youtube";

export type YouTubeAccountErrorCode =
  | "API_DISABLED"
  | "NO_SCOPE"
  | "TOKEN_EXPIRED"
  | "QUOTA_EXCEEDED"
  | "NETWORK_ERROR";

export class YouTubeAccountError extends Error {
  code: YouTubeAccountErrorCode;
  constructor(code: YouTubeAccountErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export interface MyYouTubeChannelInfo {
  channelId: string;
  title: string;
  customUrl?: string;
  avatar?: string;
  subscriberCount?: number;
}

export interface MyYouTubeAccountData {
  channel: MyYouTubeChannelInfo | null;
  subscriptions: YouTubeChannelCard[];
  likedVideos: YouTubeVideoCard[];
  playlists: YouTubePlaylistCard[];
  fetchedAt: number;
}

export interface PersonalizedTopicChip {
  id: string;
  label: string;
  kind: "for-you" | "subs-latest" | "liked" | "trending" | "channel" | "query";
  channelId?: string;
  query?: string;
}

// Parse ISO-8601 duration (e.g. PT1H23M45S) into seconds
export function parseIsoDuration(iso?: string): number {
  const s = String(iso || "").trim();
  const m = s.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!m) return 0;
  return (parseInt(m[1] || "0", 10) * 3600) + (parseInt(m[2] || "0", 10) * 60) + parseInt(m[3] || "0", 10);
}

// Fetch YouTube Data API v3 with automatic direct -> Cloudflare Worker `/api/yt-oauth/` failover!
async function ytApiGet<T>(
  endpoint: string,
  params: Record<string, string>,
  accessToken: string,
  userProxyUrl?: string
): Promise<T> {
  const qs = new URLSearchParams(params).toString();
  const directUrl = `https://www.googleapis.com/youtube/v3/${endpoint}?${qs}`;
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const proxyUrl = proxy ? `${proxy}/api/yt-oauth/${endpoint}?${qs}` : "";

  const tryFetch = async (url: string, timeoutMs: number): Promise<Response> => {
    const ctrl = new AbortController();
    const id = window.setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await fetch(url, {
        headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
        signal: ctrl.signal,
      });
    } finally {
      window.clearTimeout(id);
    }
  };

  let res: Response;
  try {
    res = await tryFetch(directUrl, 5000);
  } catch {
    if (proxyUrl) {
      try {
        res = await tryFetch(proxyUrl, 6500);
      } catch {
        throw new YouTubeAccountError("NETWORK_ERROR", "خطا در برقراری ارتباط با سرویس یوتیوب گوگل.");
      }
    } else {
      throw new YouTubeAccountError("NETWORK_ERROR", "ارتباط با سرویس یوتیوب گوگل برقرار نشد.");
    }
  }

  if (!res.ok) {
    let reason = "";
    let message = "";
    try {
      const body = await res.json();
      reason = body?.error?.errors?.[0]?.reason || body?.error?.status || "";
      message = String(body?.error?.message || "");
    } catch {}

    if (
      reason === "accessNotConfigured" ||
      message.includes("YouTube Data API") ||
      message.includes("has not been used in project") ||
      message.includes("is disabled")
    ) {
      throw new YouTubeAccountError(
        "API_DISABLED",
        "سرویس YouTube Data API v3 در پروژه Google Cloud شما فعال (Enable) نیست. در کنسول گوگل کلود بخش APIs & Services آن را فعال کنید."
      );
    }
    if (res.status === 401) {
      throw new YouTubeAccountError("TOKEN_EXPIRED", "نشست یوتیوب گوگل منقضی شده است؛ دوباره روی «اتصال به یوتیوب من» کلیک کنید.");
    }
    if (res.status === 403 && (reason === "quotaExceeded" || reason === "dailyLimitExceeded")) {
      throw new YouTubeAccountError("QUOTA_EXCEEDED", "سهمیه روزانه YouTube API پر شده است؛ فید عمومی نمایش داده می‌شود.");
    }
    if (res.status === 403 || reason === "insufficientPermissions") {
      throw new YouTubeAccountError("NO_SCOPE", "دسترسی خواندن اطلاعات حساب یوتیوب تایید نشده است.");
    }
    throw new YouTubeAccountError("NETWORK_ERROR", message || `خطای YouTube API (کد ${res.status})`);
  }

  return (await res.json()) as T;
}

function wrapThumbIfProxy(rawThumb: string, videoId: string, proxyUrl?: string): string {
  const proxy = getEffectiveProxyUrl(proxyUrl);
  if (proxy && videoId) return getThumbnailUrl(videoId, proxy);
  return rawThumb || getThumbnailUrl(videoId, proxy);
}

function wrapAvatarIfProxy(rawAvatar: string, proxyUrl?: string): string {
  const proxy = getEffectiveProxyUrl(proxyUrl);
  if (proxy && rawAvatar && /^https?:\/\//i.test(rawAvatar)) {
    return `${proxy}/api/img?url=${encodeURIComponent(rawAvatar)}`;
  }
  return rawAvatar;
}

// Memory cache for account bundle (5 min TTL)
let cachedAccount: { tokenKey: string; data: MyYouTubeAccountData } | null = null;

export function clearYouTubeAccountCache() {
  cachedAccount = null;
}

/**
 * Loads the logged-in user's REAL YouTube account data using only ~4 API quota units total!
 * - Own Channel info
 * - Subscribed Channels (up to 50)
 * - Liked Videos (up to 24)
 * - Personal YouTube Playlists (up to 25)
 */
export async function fetchMyYouTubeAccountBundle(
  accessToken: string,
  userProxyUrl?: string,
  forceRefresh = false
): Promise<MyYouTubeAccountData> {
  const tokenKey = accessToken.slice(-16);
  if (
    !forceRefresh &&
    cachedAccount &&
    cachedAccount.tokenKey === tokenKey &&
    Date.now() - cachedAccount.data.fetchedAt < 5 * 60 * 1000
  ) {
    return cachedAccount.data;
  }

  // First call verifies API is enabled & token is valid; run all 4 lightweight endpoints in parallel!
  const [chanRes, subsRes, likesRes, plRes] = await Promise.allSettled([
    ytApiGet<{
      items?: Array<{
        id?: string;
        snippet?: { title?: string; customUrl?: string; thumbnails?: { default?: { url?: string }; medium?: { url?: string } } };
        statistics?: { subscriberCount?: string };
      }>;
    }>("channels", { part: "snippet,statistics", mine: "true" }, accessToken, userProxyUrl),

    ytApiGet<{
      items?: Array<{
        snippet?: {
          title?: string;
          description?: string;
          resourceId?: { channelId?: string };
          thumbnails?: { default?: { url?: string }; medium?: { url?: string } };
        };
      }>;
    }>("subscriptions", { part: "snippet", mine: "true", maxResults: "50", order: "relevance" }, accessToken, userProxyUrl),

    ytApiGet<{
      items?: Array<{
        id?: string;
        snippet?: {
          title?: string;
          channelId?: string;
          channelTitle?: string;
          publishedAt?: string;
          thumbnails?: { medium?: { url?: string }; high?: { url?: string } };
        };
        contentDetails?: { duration?: string };
        statistics?: { viewCount?: string };
      }>;
    }>("videos", { part: "snippet,contentDetails,statistics", myRating: "like", maxResults: "24" }, accessToken, userProxyUrl),

    ytApiGet<{
      items?: Array<{
        id?: string;
        snippet?: {
          title?: string;
          channelTitle?: string;
          thumbnails?: { medium?: { url?: string }; high?: { url?: string } };
        };
        contentDetails?: { itemCount?: number };
      }>;
    }>("playlists", { part: "snippet,contentDetails", mine: "true", maxResults: "25" }, accessToken, userProxyUrl),
  ]);

  // Propagate critical API errors (API_DISABLED, NO_SCOPE, TOKEN_EXPIRED, QUOTA_EXCEEDED)
  for (const r of [subsRes, likesRes, chanRes]) {
    if (r.status === "rejected" && r.reason instanceof YouTubeAccountError) {
      if (r.reason.code !== "NETWORK_ERROR") throw r.reason;
    }
  }

  // If ALL failed with network error, throw
  if ([chanRes, subsRes, likesRes, plRes].every((r) => r.status === "rejected")) {
    const firstErr = (subsRes as PromiseRejectedResult).reason;
    throw firstErr instanceof Error ? firstErr : new YouTubeAccountError("NETWORK_ERROR", "خطا در دریافت اطلاعات حساب یوتیوب.");
  }

  let channel: MyYouTubeChannelInfo | null = null;
  if (chanRes.status === "fulfilled" && chanRes.value.items?.[0]) {
    const c = chanRes.value.items[0];
    channel = {
      channelId: c.id || "",
      title: c.snippet?.title || "کانال من",
      customUrl: c.snippet?.customUrl,
      avatar: wrapAvatarIfProxy(c.snippet?.thumbnails?.medium?.url || c.snippet?.thumbnails?.default?.url || "", userProxyUrl),
      subscriberCount: Number(c.statistics?.subscriberCount) || 0,
    };
  }

  const subscriptions: YouTubeChannelCard[] =
    subsRes.status === "fulfilled"
      ? (subsRes.value.items || [])
          .map((it) => {
            const cid = it.snippet?.resourceId?.channelId || "";
            if (!cid) return null;
            return {
              channelId: cid,
              name: it.snippet?.title || "کانال یوتیوب",
              avatar: wrapAvatarIfProxy(it.snippet?.thumbnails?.medium?.url || it.snippet?.thumbnails?.default?.url || "", userProxyUrl),
              description: it.snippet?.description || "",
            };
          })
          .filter((x): x is NonNullable<typeof x> => Boolean(x))
      : [];

  const likedVideos: YouTubeVideoCard[] =
    likesRes.status === "fulfilled"
      ? (likesRes.value.items || [])
          .map((it) => {
            const vid = it.id || "";
            if (!vid) return null;
            const publishedDate = it.snippet?.publishedAt ? it.snippet.publishedAt.slice(0, 10) : "";
            return {
              videoId: vid,
              title: it.snippet?.title || "ویدیو",
              channel: it.snippet?.channelTitle || "YouTube",
              channelId: it.snippet?.channelId || "",
              durationSec: parseIsoDuration(it.contentDetails?.duration),
              thumbnail: wrapThumbIfProxy(it.snippet?.thumbnails?.medium?.url || it.snippet?.thumbnails?.high?.url || "", vid, userProxyUrl),
              views: Number(it.statistics?.viewCount) || 0,
              uploadedText: publishedDate,
            };
          })
          .filter((x): x is NonNullable<typeof x> => Boolean(x))
      : [];

  const playlists: YouTubePlaylistCard[] =
    plRes.status === "fulfilled"
      ? (plRes.value.items || [])
          .map((it) => {
            const pid = it.id || "";
            if (!pid) return null;
            const rawThumb = it.snippet?.thumbnails?.medium?.url || it.snippet?.thumbnails?.high?.url || "";
            return {
              playlistId: pid,
              title: it.snippet?.title || "پلی‌لیست من",
              channel: it.snippet?.channelTitle || channel?.title || "پلی‌لیست من",
              videosCount: Number(it.contentDetails?.itemCount) || 0,
              thumbnail: wrapAvatarIfProxy(rawThumb, userProxyUrl),
            };
          })
          .filter((x): x is NonNullable<typeof x> => Boolean(x))
      : [];

  const data: MyYouTubeAccountData = {
    channel,
    subscriptions,
    likedVideos,
    playlists,
    fetchedAt: Date.now(),
  };

  cachedAccount = { tokenKey, data };
  return data;
}

/**
 * Fetches videos inside one of the user's own YouTube playlists (supports Private & Unlisted playlists!)
 */
export async function fetchMyYouTubePlaylistItems(
  accessToken: string,
  playlistId: string,
  userProxyUrl?: string
): Promise<MediaItem[]> {
  const data = await ytApiGet<{
    items?: Array<{
      snippet?: {
        title?: string;
        videoOwnerChannelTitle?: string;
        channelTitle?: string;
        resourceId?: { videoId?: string };
        thumbnails?: { medium?: { url?: string }; high?: { url?: string } };
      };
    }>;
  }>("playlistItems", { part: "snippet", playlistId, maxResults: "50" }, accessToken, userProxyUrl);

  const now = Date.now();
  return (data.items || [])
    .map((it) => {
      const vid = it.snippet?.resourceId?.videoId || "";
      if (!vid || it.snippet?.title === "Private video" || it.snippet?.title === "Deleted video") return null;
      return {
        id: `ytpl_${vid}`,
        kind: "youtube" as const,
        title: it.snippet?.title || "ویدیو",
        channel: it.snippet?.videoOwnerChannelTitle || it.snippet?.channelTitle || "YouTube",
        videoId: vid,
        playlistId,
        url: `https://www.youtube.com/watch?v=${vid}&list=${playlistId}`,
        thumbnail: wrapThumbIfProxy(it.snippet?.thumbnails?.medium?.url || "", vid, userProxyUrl),
        addedAt: now,
        updatedAt: now,
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));
}

// =========================================================================
// PERSONALIZED TASTE EXTRACTION & "FOR YOU" HOME FEED ENGINE (ZERO EXTRA QUOTA!)
// =========================================================================
const STOP_WORDS = new Set([
  "the", "and", "for", "with", "from", "this", "that", "your", "you", "official", "video", "music",
  "audio", "full", "live", "new", "best", "top", "2024", "2025", "2026", "hd", "4k", "ft", "feat",
  "how", "why", "what", "when", "part", "episode", "shorts", "remix", "lyrics", "cover", "mix",
  "با", "در", "از", "به", "برای", "این", "که", "را", "یک", "های", "شده", "جدید", "کامل", "ویدیو", "آهنگ",
]);

function extractTasteQueries(account: MyYouTubeAccountData, history: MediaItem[]): Array<{ label: string; query: string }> {
  const results: Array<{ label: string; query: string }> = [];
  const seen = new Set<string>();

  // 1. Top creators from liked videos (channels user actually liked repeatedly)
  const creatorCounts = new Map<string, number>();
  for (const v of account.likedVideos) {
    const ch = (v.channel || "").trim();
    if (ch && ch !== "YouTube") creatorCounts.set(ch, (creatorCounts.get(ch) || 0) + 2);
  }
  for (const h of history.slice(0, 15)) {
    const ch = (h.channel || "").trim();
    if (ch && ch !== "YouTube") creatorCounts.set(ch, (creatorCounts.get(ch) || 0) + 1);
  }
  const topCreators = Array.from(creatorCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);

  for (const [ch] of topCreators) {
    const key = ch.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      results.push({ label: ch, query: ch });
    }
  }

  // 2. Meaningful keywords from liked video titles & watch history
  const wordFreq = new Map<string, number>();
  const titles = [
    ...account.likedVideos.slice(0, 20).map((v) => v.title),
    ...history.slice(0, 10).map((h) => h.title),
  ];
  for (const title of titles) {
    const tokens = title
      .replace(/[^\u0600-\u06FFa-zA-Z0-9\s]/g, " ")
      .split(/\s+/)
      .map((w) => w.trim())
      .filter((w) => w.length >= 3 && !STOP_WORDS.has(w.toLowerCase()) && !/^\d+$/.test(w));
    const uniqueInTitle = new Set(tokens);
    uniqueInTitle.forEach((tok) => {
      const k = tok.toLowerCase();
      wordFreq.set(k, (wordFreq.get(k) || 0) + 1);
    });
  }

  const topWords = Array.from(wordFreq.entries())
    .filter(([, cnt]) => cnt >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);

  for (const [word] of topWords) {
    if (!seen.has(word)) {
      seen.add(word);
      results.push({ label: word, query: word });
    }
  }

  return results.slice(0, 5);
}

export function buildPersonalizedChips(account: MyYouTubeAccountData, history: MediaItem[]): PersonalizedTopicChip[] {
  const chips: PersonalizedTopicChip[] = [
    { id: "for-you", label: "برای شما ✨", kind: "for-you" },
  ];

  if (account.subscriptions.length > 0) {
    chips.push({ id: "subs-latest", label: "تازه‌های اشتراک‌ها", kind: "subs-latest" });
  }
  if (account.likedVideos.length > 0) {
    chips.push({ id: "liked", label: "لایک‌شده‌های من", kind: "liked" });
  }

  // Add top 3 subscribed channels as instant 1-tap filter chips
  for (const sub of account.subscriptions.slice(0, 3)) {
    chips.push({
      id: `ch_${sub.channelId}`,
      label: sub.name,
      kind: "channel",
      channelId: sub.channelId,
    });
  }

  // Add extracted taste topic chips from liked videos
  const tastes = extractTasteQueries(account, history);
  for (const t of tastes.slice(0, 3)) {
    if (!chips.some((c) => c.label.toLowerCase() === t.label.toLowerCase())) {
      chips.push({
        id: `taste_${t.label}`,
        label: t.label,
        kind: "query",
        query: t.query,
      });
    }
  }

  chips.push({ id: "trending", label: "داغ‌ترین‌های جهان", kind: "trending" });
  return chips;
}

function shuffleArray<T>(arr: T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Builds a rich, genuinely personalized Home Feed for the logged-in user:
 *  - Fresh uploads from their subscribed channels (zero YouTube API quota via Worker!)
 *  - Taste-matched discovery videos derived from their Liked Videos & watch history
 *  - Clean round-robin interleaving so the feed feels just like YouTube's real Home page!
 */
export async function buildPersonalizedHomeFeed(
  account: MyYouTubeAccountData,
  history: MediaItem[],
  region: string,
  userProxyUrl?: string
): Promise<YouTubeVideoCard[]> {
  const buckets: YouTubeVideoCard[][] = [];

  // 1. Latest uploads from up to 6 subscribed channels (via fast edge-cached Worker)
  const subSample = shuffleArray(account.subscriptions).slice(0, 6);
  const subProbes = subSample.map((sub) =>
    fetchYouTubeChannel(sub.channelId, userProxyUrl)
      .then((ch) => (ch?.videos || []).slice(0, 5))
      .catch(() => [] as YouTubeVideoCard[])
  );

  // 2. Taste-matched searches based on liked videos & watch history
  const tasteQueries = extractTasteQueries(account, history).slice(0, 3);
  const tasteProbes = tasteQueries.map((tq) =>
    searchYouTubeFull(tq.query, "videos", userProxyUrl)
      .then((res) => res.items.slice(0, 8))
      .catch(() => [] as YouTubeVideoCard[])
  );

  const [subResults, tasteResults] = await Promise.all([
    Promise.all(subProbes),
    Promise.all(tasteProbes),
  ]);

  for (const list of subResults) {
    if (list.length) buckets.push(list);
  }
  for (const list of tasteResults) {
    if (list.length) buckets.push(list);
  }

  // Round-robin interleave across buckets so no single channel dominates the top row
  const seen = new Set<string>();
  const combined: YouTubeVideoCard[] = [];
  const maxLen = Math.max(0, ...buckets.map((b) => b.length));
  for (let i = 0; i < maxLen; i++) {
    for (const bucket of buckets) {
      const v = bucket[i];
      if (v && v.videoId && !seen.has(v.videoId)) {
        seen.add(v.videoId);
        combined.push(v);
      }
    }
  }

  // Sprinkle a few liked videos if user's account is brand new with few subscriptions
  if (combined.length < 16 && account.likedVideos.length > 0) {
    for (const lv of account.likedVideos) {
      if (!seen.has(lv.videoId)) {
        seen.add(lv.videoId);
        combined.push(lv);
      }
    }
  }

  // If account is completely empty (0 subs, 0 likes), gracefully pad with Trending
  if (combined.length < 12) {
    const tr = await fetchTrendingVideos(region, userProxyUrl);
    for (const tv of tr.items) {
      if (!seen.has(tv.videoId)) {
        seen.add(tv.videoId);
        combined.push(tv);
      }
    }
  }

  return combined.slice(0, 36);
}

// =========================================================================
// GUEST MODE: RANDOMIZED VARIED DISCOVERY FEED (When NOT logged into Google!)
// =========================================================================
const RANDOM_DISCOVERY_POOL: Array<{ label: string; query: string }> = [
  { label: "موزیک جدید", query: "new music official video hits" },
  { label: "علم و فضا", query: "space science documentary explained 4k" },
  { label: "تکنولوژی و گجت", query: "tech review gadgets innovation" },
  { label: "برنامه‌نویسی و وب", query: "programming web development javascript python" },
  { label: "هوش مصنوعی", query: "artificial intelligence future technology" },
  { label: "طبیعت و سفر 4K", query: "4k travel nature cinematic documentary" },
  { label: "موزیک Lo-Fi و آرامش", query: "lofi chill beats piano relaxing music" },
  { label: "سینما و فیلم", query: "movie trailer cinema breakdown analysis" },
  { label: "مستند تاریخی", query: "history documentary fascinating stories" },
  { label: "گیمینگ", query: "gaming highlights gameplay new release" },
  { label: "پادکست و گفتگو", query: "best podcast interview insights" },
  { label: "ورزش و فوتبال", query: "football highlights sports best moments" },
  { label: "معماری و طراحی", query: "modern architecture interior design tour" },
  { label: "آشپزی و غذا", query: "street food chef cooking recipe" },
  { label: "خودرو و سرعت", query: "supercar review automotive engineering" },
  { label: "انیمیشن و هنر", query: "short film animation 3d art" },
];

export async function buildRandomDiscoveryFeed(
  region: string,
  userProxyUrl?: string
): Promise<{ items: YouTubeVideoCard[]; pickedTopics: string[] }> {
  const chosen = shuffleArray(RANDOM_DISCOVERY_POOL).slice(0, 3);
  const [trendRes, ...topicRes] = await Promise.all([
    fetchTrendingVideos(region, userProxyUrl).catch(() => ({ items: [] as YouTubeVideoCard[] })),
    ...chosen.map((t) =>
      searchYouTubeFull(t.query, "videos", userProxyUrl)
        .then((r) => r.items.slice(0, 10))
        .catch(() => [] as YouTubeVideoCard[])
    ),
  ]);

  const buckets: YouTubeVideoCard[][] = [
    shuffleArray(trendRes.items).slice(0, 10),
    ...topicRes.map((list) => shuffleArray(list)),
  ].filter((b) => b.length > 0);

  const seen = new Set<string>();
  const mixed: YouTubeVideoCard[] = [];
  const maxLen = Math.max(0, ...buckets.map((b) => b.length));
  for (let i = 0; i < maxLen; i++) {
    for (const b of buckets) {
      const v = b[i];
      if (v && v.videoId && !seen.has(v.videoId)) {
        seen.add(v.videoId);
        mixed.push(v);
      }
    }
  }

  return {
    items: shuffleArray(mixed.slice(0, 32)),
    pickedTopics: chosen.map((c) => c.label),
  };
}
