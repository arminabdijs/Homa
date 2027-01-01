import type { MediaItem, SavedYouTubePlaylist, VideoWatchProgress, YouTubeSubscription } from "../types/planner";
import {
  fetchSmartPlaylistDiscovery,
  fetchTrendingVideos,
  fetchTurboHomeFeed,
  getEffectiveProxyUrl,
  videoCardToMediaItem,
  fetchYouTubeChannel,
  searchYouTubeFull,
  sortVideosNewestFirst,
  type YouTubePlaylistCard,
  type YouTubeVideoCard,
} from "./youtube";

export interface UniversalTasteInput {
  interests: string[];
  subscriptions: YouTubeSubscription[];
  likedVideos: MediaItem[];
  history: MediaItem[];
}

export interface PersonalizedTopicChip {
  id: string;
  label: string;
  kind: "for-you" | "subs-latest" | "liked" | "trending" | "channel" | "query";
  channelId?: string;
  query?: string;
}

export const CURATED_INTEREST_TOPICS: Array<{ label: string; query: string }> = [
  { label: "موزیک فارسی", query: "persian music official video new" },
  { label: "موزیک خارجی", query: "top pop music official video hits" },
  { label: "Lo-Fi و تمرکز", query: "lofi hip hop study beats relax" },
  { label: "پیانو و بی‌کلام", query: "peaceful piano instrumental music" },
  { label: "برنامه‌نویسی و وب", query: "javascript react typescript web development tutorial" },
  { label: "هوش مصنوعی", query: "artificial intelligence machine learning news tutorial" },
  { label: "زبان انگلیسی", query: "english listening speaking practice daily" },
  { label: "تکنولوژی و گجت", query: "tech review smartphones laptops gadgets" },
  { label: "گیمینگ", query: "gaming gameplay highlights review" },
  { label: "فیلم و سینما", query: "movie breakdown cinema trailer review" },
  { label: "پادکست و گفتگو", query: "podcast interview technology science persian" },
  { label: "علم و فضا", query: "space astronomy physics documentary 4k" },
  { label: "فوتبال و ورزش", query: "football highlights goals sports" },
  { label: "مستند و تاریخ", query: "history documentary mystery explained" },
  { label: "طبیعت و سفر 4K", query: "4k travel nature cinematic drone" },
  { label: "خودرو و مکانیک", query: "car review supercar automotive" },
];

const TOPIC_QUERY_MAP = new Map(CURATED_INTEREST_TOPICS.map((t) => [t.label.toLowerCase(), t.query]));

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "from", "this", "that", "your", "you", "official", "video", "music",
  "audio", "full", "live", "new", "best", "top", "2024", "2025", "2026", "hd", "4k", "ft", "feat",
  "how", "why", "what", "when", "part", "episode", "shorts", "remix", "lyrics", "cover", "mix",
  "با", "در", "از", "به", "برای", "این", "که", "را", "یک", "های", "شده", "جدید", "کامل", "ویدیو", "آهنگ",
]);

function shuffleArray<T>(arr: T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function hasUserPersonalSignals(input: UniversalTasteInput): boolean {
  return (
    input.interests.length > 0 ||
    input.subscriptions.length > 0 ||
    input.likedVideos.length > 0 ||
    input.history.length >= 2
  );
}

function resolveInterestQuery(label: string): string {
  return TOPIC_QUERY_MAP.get(label.toLowerCase()) || label;
}

function extractLearnedQueries(input: UniversalTasteInput): Array<{ label: string; query: string }> {
  const out: Array<{ label: string; query: string }> = [];
  const seen = new Set<string>();

  // 1. Explicit chosen interests come first!
  for (const topic of input.interests) {
    const key = topic.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ label: topic, query: resolveInterestQuery(topic) });
    }
  }

  // 2. Favorite creators from liked videos + watch history
  const creatorScore = new Map<string, number>();
  for (const v of input.likedVideos.slice(0, 20)) {
    const ch = (v.channel || "").trim();
    if (ch && ch !== "YouTube") creatorScore.set(ch, (creatorScore.get(ch) || 0) + 3);
  }
  for (const h of input.history.slice(0, 15)) {
    const ch = (h.channel || "").trim();
    if (ch && ch !== "YouTube") creatorScore.set(ch, (creatorScore.get(ch) || 0) + 1);
  }
  const topCreators = Array.from(creatorScore.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);
  for (const [ch] of topCreators) {
    const key = ch.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ label: ch, query: ch });
    }
  }

  // 3. Repeated meaningful keywords from liked + watched titles
  const wordFreq = new Map<string, number>();
  const titles = [
    ...input.likedVideos.slice(0, 16).map((v) => v.title),
    ...input.history.slice(0, 10).map((h) => h.title),
  ];
  for (const title of titles) {
    const toks = title
      .replace(/[^\u0600-\u06FFa-zA-Z0-9\s]/g, " ")
      .split(/\s+/)
      .map((w) => w.trim())
      .filter((w) => w.length >= 3 && !STOP_WORDS.has(w.toLowerCase()) && !/^\d+$/.test(w));
    new Set(toks).forEach((t) => {
      const k = t.toLowerCase();
      wordFreq.set(k, (wordFreq.get(k) || 0) + 1);
    });
  }
  const topWords = Array.from(wordFreq.entries())
    .filter(([, c]) => c >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);
  for (const [w] of topWords) {
    if (!seen.has(w)) {
      seen.add(w);
      out.push({ label: w, query: w });
    }
  }

  return out;
}

export function buildUniversalPersonalizedChips(input: UniversalTasteInput): PersonalizedTopicChip[] {
  const chips: PersonalizedTopicChip[] = [
    { id: "for-you", label: "برای شما ✨", kind: "for-you" },
  ];

  if (input.subscriptions.length > 0) {
    chips.push({ id: "subs-latest", label: "تازه‌های اشتراک‌ها", kind: "subs-latest" });
  }
  if (input.likedVideos.length > 0) {
    chips.push({ id: "liked", label: "لایک‌شده‌های من", kind: "liked" });
  }

  for (const topic of input.interests.slice(0, 5)) {
    chips.push({
      id: `int_${topic}`,
      label: topic,
      kind: "query",
      query: resolveInterestQuery(topic),
    });
  }

  for (const sub of input.subscriptions.slice(0, 3)) {
    if (!chips.some((c) => c.label.toLowerCase() === sub.name.toLowerCase())) {
      chips.push({
        id: `ch_${sub.channelId}`,
        label: sub.name,
        kind: "channel",
        channelId: sub.channelId,
      });
    }
  }

  chips.push({ id: "trending", label: "داغ‌ترین‌های جهان", kind: "trending" });
  return chips;
}

/**
 * Builds a rich, universal personalized "For You" Home Feed for ANY user from ANY country
 * based on their chosen interests, subscriptions, liked videos, and watch history!
 */
export async function buildUniversalForYouFeed(
  input: UniversalTasteInput,
  region: string,
  userProxyUrl?: string
): Promise<YouTubeVideoCard[]> {
  const subSample = [...input.subscriptions].slice(0, 3).sort((a, b) => a.channelId.localeCompare(b.channelId));
  const queries = extractLearnedQueries(input).slice(0, 2).sort((a, b) => a.query.localeCompare(b.query));

  // TURBO FAST-PATH: 1 single edge-cached Cloudflare Worker call instead of 15+ browser calls!
  const turboRes = await fetchTurboHomeFeed(
    subSample.map((s) => s.channelId),
    queries.map((q) => q.query),
    region,
    userProxyUrl
  );
  if (turboRes.items.length >= 12) return sortVideosNewestFirst(turboRes.items);

  const buckets: YouTubeVideoCard[][] = turboRes.items.length ? [turboRes.items] : [];

  // Fallback: videos-only tab (1 call per channel, NOT 3!)
  const subProbes = subSample.map((sub) =>
    fetchYouTubeChannel(sub.channelId, userProxyUrl, { tab: "videos" })
      .then((ch) => (ch?.videos || []).slice(0, 6))
      .catch(() => [] as YouTubeVideoCard[])
  );

  const queryProbes = queries.map((q) =>
    searchYouTubeFull(q.query, "videos", userProxyUrl)
      .then((r) => sortVideosNewestFirst(r.items).slice(0, 10))
      .catch(() => [] as YouTubeVideoCard[])
  );

  const [subResults, queryResults] = await Promise.all([
    Promise.all(subProbes),
    Promise.all(queryProbes),
  ]);

  for (const list of subResults) if (list.length) buckets.push(list);
  for (const list of queryResults) if (list.length) buckets.push(list);

  // Round-robin interleave so Home feels diverse & vibrant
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

  // Pad with Trending if total is small
  if (combined.length < 16) {
    const tr = await fetchTrendingVideos(region, userProxyUrl).catch(() => ({ items: [] as YouTubeVideoCard[] }));
    for (const tv of tr.items) {
      if (!seen.has(tv.videoId)) {
        seen.add(tv.videoId);
        combined.push(tv);
      }
    }
  }

  return sortVideosNewestFirst(combined).slice(0, 36);
}

/**
 * Random Discovery Feed for guests / brand-new users with zero signals yet!
 */
let _lastRandomLabels: string[] = [];

export async function buildRandomDiscoveryFeed(
  region: string,
  userProxyUrl?: string,
  bypassCache = false
): Promise<{ items: YouTubeVideoCard[]; pickedTopics: string[] }> {
  const prevSet = new Set(_lastRandomLabels);
  const freshPool = CURATED_INTEREST_TOPICS.filter((t) => !prevSet.has(t.label));
  const poolToPick = freshPool.length >= 2 ? freshPool : CURATED_INTEREST_TOPICS;
  const chosen = shuffleArray(poolToPick).slice(0, 2);
  _lastRandomLabels = chosen.map((c) => c.label);

  // Strictly 3 parallel calls (2 random topics + Trending) so browser/worker connections never saturate!
  const [trendRes, ...topicRes] = await Promise.all([
    fetchTrendingVideos(region, userProxyUrl, undefined, bypassCache).catch(() => ({ items: [] as YouTubeVideoCard[] })),
    ...chosen.map((t) =>
      searchYouTubeFull(t.query, "videos", userProxyUrl, { bypassCache })
        .then((r) => r.items.slice(0, 14))
        .catch(() => [] as YouTubeVideoCard[])
    ),
  ]);

  const buckets: YouTubeVideoCard[][] = [
    ...topicRes.map((list) => list.slice(0, 14)),
    trendRes.items.slice(0, 12),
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

  // Safety fallback if first wave returned empty (transient network blip)
  if (mixed.length === 0) {
    const fallbackTopic = shuffleArray(CURATED_INTEREST_TOPICS)[0];
    const fb = await searchYouTubeFull(fallbackTopic?.query || "popular tech music documentary 2026", "videos", userProxyUrl, { bypassCache })
      .then((r) => r.items)
      .catch(() => [] as YouTubeVideoCard[]);
    for (const v of fb) {
      if (v && v.videoId && !seen.has(v.videoId)) {
        seen.add(v.videoId);
        mixed.push(v);
      }
    }
  }

  return {
    items: sortVideosNewestFirst(mixed).slice(0, 32),
    pickedTopics: chosen.map((c) => c.label),
  };
}

export async function fetchMoreForYouVideos(
  input: UniversalTasteInput,
  pageIndex: number,
  excludeIds: Set<string>,
  region: string,
  userProxyUrl?: string
): Promise<YouTubeVideoCard[]> {
  const queries = extractLearnedQueries(input);
  const subs = input.subscriptions || [];
  const buckets: YouTubeVideoCard[][] = [];

  const pool = [...queries, ...CURATED_INTEREST_TOPICS];
  const q1 = pool[(pageIndex * 2) % pool.length];
  const q2 = pool[(pageIndex * 2 + 1) % pool.length];

  const suffixVariants = ["", " new", " 2026", " best", " full", " official"];
  const sfx = suffixVariants[pageIndex % suffixVariants.length];

  const tasks: Array<Promise<YouTubeVideoCard[]>> = [
    searchYouTubeFull(`${q1.query}${sfx}`, "videos", userProxyUrl)
      .then((r) => r.items)
      .catch(() => [] as YouTubeVideoCard[]),
    searchYouTubeFull(`${q2.query}${sfx}`, "videos", userProxyUrl)
      .then((r) => r.items)
      .catch(() => [] as YouTubeVideoCard[]),
  ];

  if (subs.length > 0) {
    const sub = subs[pageIndex % subs.length];
    tasks.push(
      fetchYouTubeChannel(sub.channelId, userProxyUrl, { tab: "videos", sort: "latest" })
        .then((ch) => ch?.videos || [])
        .catch(() => [] as YouTubeVideoCard[])
    );
  }

  const results = await Promise.all(tasks);
  for (const r of results) if (r.length) buckets.push(r);

  const out: YouTubeVideoCard[] = [];
  const localSeen = new Set<string>(excludeIds);
  const maxLen = Math.max(0, ...buckets.map((b) => b.length));
  for (let i = 0; i < maxLen; i++) {
    for (const b of buckets) {
      const v = b[i];
      if (v && v.videoId && !localSeen.has(v.videoId)) {
        localSeen.add(v.videoId);
        out.push(v);
        if (out.length >= 24) return sortVideosNewestFirst(out);
      }
    }
  }

  if (out.length < 8) {
    const tr = await fetchTrendingVideos(region, userProxyUrl).catch(() => ({ items: [] as YouTubeVideoCard[] }));
    for (const v of tr.items) {
      if (!localSeen.has(v.videoId)) {
        localSeen.add(v.videoId);
        out.push(v);
      }
    }
  }
  return sortVideosNewestFirst(out);
}

export async function fetchMoreRandomVideos(
  pageIndex: number,
  excludeIds: Set<string>,
  userProxyUrl?: string
): Promise<YouTubeVideoCard[]> {
  const t1 = CURATED_INTEREST_TOPICS[(pageIndex * 2 + 3) % CURATED_INTEREST_TOPICS.length];
  const t2 = CURATED_INTEREST_TOPICS[(pageIndex * 2 + 7) % CURATED_INTEREST_TOPICS.length];
  const [r1, r2] = await Promise.all([
    searchYouTubeFull(t1.query, "videos", userProxyUrl).then((r) => r.items).catch(() => [] as YouTubeVideoCard[]),
    searchYouTubeFull(t2.query, "videos", userProxyUrl).then((r) => r.items).catch(() => [] as YouTubeVideoCard[]),
  ]);
  const out: YouTubeVideoCard[] = [];
  const seen = new Set<string>(excludeIds);
  const maxLen = Math.max(r1.length, r2.length);
  for (let i = 0; i < maxLen; i++) {
    for (const arr of [r1, r2]) {
      const v = arr[i];
      if (v && v.videoId && !seen.has(v.videoId)) {
        seen.add(v.videoId);
        out.push(v);
        if (out.length >= 24) return sortVideosNewestFirst(out);
      }
    }
  }
  return sortVideosNewestFirst(out);
}


export async function buildUniversalForYouWithMixes(
  input: UniversalTasteInput,
  region: string,
  userProxyUrl?: string,
  bypassCache = false
): Promise<{ items: YouTubeVideoCard[]; mixes: YouTubePlaylistCard[] }> {
  // Deterministic sorted top-3 subs & top-2 queries -> 100% Cloudflare RAM/Edge Cache HIT (~30ms)!
  const subIds = input.subscriptions
    .slice(0, 3)
    .map((s) => s.channelId)
    .sort();
  const queryStrings = extractLearnedQueries(input)
    .slice(0, 2)
    .map((q) => q.query)
    .sort();

  const turboRes = await fetchTurboHomeFeed(subIds, queryStrings, region, userProxyUrl, bypassCache);
  if (turboRes.items.length >= 8) return { ...turboRes, items: sortVideosNewestFirst(turboRes.items) };

  const tr = await fetchTrendingVideos(region, userProxyUrl, undefined, bypassCache).catch(() => ({ items: [] as YouTubeVideoCard[] }));
  const seen = new Set(turboRes.items.map((x) => x.videoId));
  const merged = [...turboRes.items];
  for (const v of tr.items) {
    if (v.videoId && !seen.has(v.videoId)) {
      seen.add(v.videoId);
      merged.push(v);
    }
  }
  return { items: sortVideosNewestFirst(merged).slice(0, 36), mixes: turboRes.mixes };
}


export interface SmartGeneratedPlaylist {
  id: string;
  title: string;
  subtitle: string;
  reason: string;
  badge: string;
  accent: "accent" | "purple" | "ok" | "warn";
  thumbnail: string;
  items: MediaItem[];
  sourceQuery?: string;
  createdAt: number;
}

export interface SmartPlaylistInput extends UniversalTasteInput {
  savedPlaylists: SavedYouTubePlaylist[];
  watchLater: MediaItem[];
  watchProgress: Record<string, VideoWatchProgress>;
  feedVideos: YouTubeVideoCard[];
}

const GENERIC_PLAYLIST_WORDS = new Set([
  "playlist", "my playlist", "favorites", "favourites", "watch later", "liked videos", "untitled",
  "پلی‌لیست", "پلی لیست", "پلی‌لیست من", "پلی لیست من", "مورد علاقه", "علاقه‌مندی‌ها", "ذخیره شده", "جدید",
]);

function extractPlaylistThemes(savedPlaylists: SavedYouTubePlaylist[]): Array<{ title: string; query: string }> {
  const out: Array<{ title: string; query: string }> = [];
  const seen = new Set<string>();
  for (const pl of savedPlaylists) {
    const clean = (pl.title || "").replace(/[^\u0600-\u06FFa-zA-Z0-9\s\-+]/g, " ").replace(/\s+/g, " ").trim();
    const low = clean.toLowerCase();
    if (clean.length < 3 || GENERIC_PLAYLIST_WORDS.has(low) || seen.has(low)) continue;
    seen.add(low);
    out.push({ title: pl.title.trim(), query: clean });
    if (out.length >= 4) break;
  }
  return out;
}

function dedupeMediaItems(list: MediaItem[], limit = 24): MediaItem[] {
  const seen = new Set<string>();
  const out: MediaItem[] = [];
  for (const it of list) {
    const key = it.videoId || it.id;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(it);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Automatically builds smart, ready-to-play playlists tailored to the user's
 * synced YouTube playlists, watch history, liked videos, watch later, subscriptions, and interests!
 */
export async function buildSmartActivityPlaylists(
  input: SmartPlaylistInput,
  userProxyUrl?: string,
  bypassCache = false
): Promise<{
  smartPlaylists: SmartGeneratedPlaylist[];
  discoveredYtPlaylists: YouTubePlaylistCard[];
  mixes: YouTubePlaylistCard[];
}> {
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const now = Date.now();
  const smartPlaylists: SmartGeneratedPlaylist[] = [];

  // 1. Instant Local Smart Playlist: Continue Watching & Unfinished (5%..89% + Watch Later)
  const unfinishedItems: MediaItem[] = [];
  const unfinishedIds = new Set<string>();
  for (const h of input.history) {
    const vid = h.videoId || "";
    if (!vid) continue;
    const p = input.watchProgress[vid];
    const pct = p
      ? p.completed
        ? 100
        : p.percentWatched || (p.durationSec && p.durationSec > 0 ? Math.round((p.progressSec / p.durationSec) * 100) : 0)
      : 0;
    if (pct >= 3 && pct < 88 && !unfinishedIds.has(vid)) {
      unfinishedIds.add(vid);
      unfinishedItems.push(h);
    }
  }
  for (const wl of input.watchLater) {
    const vid = wl.videoId || wl.id;
    const p = vid ? input.watchProgress[vid] : undefined;
    if (vid && !p?.completed && !unfinishedIds.has(vid)) {
      unfinishedIds.add(vid);
      unfinishedItems.push(wl);
    }
  }
  if (unfinishedItems.length >= 2) {
    const items = dedupeMediaItems(unfinishedItems, 20);
    smartPlaylists.push({
      id: "smart_continue_watching",
      title: "ادامه تماشا و ناتمام‌ها",
      subtitle: `${items.length} ویدیو آماده ادامه از آخرین ثانیه`,
      reason: "ساخته‌شده خودکار از ویدیوهای نیمه‌تمام و لیست تماشای بعدی شما",
      badge: "ادامه تماشا",
      accent: "warn",
      thumbnail: items[0]?.thumbnail || "",
      items,
      createdAt: now,
    });
  }

  // 2. Instant Local Smart Playlist: Fresh Unwatched from Subscribed Channels
  if (input.subscriptions.length > 0 && input.feedVideos.length > 0) {
    const subIdSet = new Set(input.subscriptions.map((s) => s.channelId));
    const subNameSet = new Set(input.subscriptions.map((s) => s.name.toLowerCase()));
    const freshSubCards = input.feedVideos.filter((v) => {
      if (!v.videoId) return false;
      const p = input.watchProgress[v.videoId];
      if (p?.completed) return false;
      return (v.channelId && subIdSet.has(v.channelId)) || (v.channel && subNameSet.has(v.channel.toLowerCase()));
    });
    if (freshSubCards.length >= 3) {
      const items = dedupeMediaItems(
        freshSubCards.map((v) => videoCardToMediaItem(v, proxy)),
        18
      );
      smartPlaylists.push({
        id: "smart_subs_fresh",
        title: "تازه‌های کانال‌های محبوب شما",
        subtitle: `جدیدترین‌های ${input.subscriptions.slice(0, 3).map((s) => s.name).join("، ")}`,
        reason: "ساخته‌شده خودکار از تازه‌ترین ویدیوهای دیده‌نشده اشتراک‌های شما",
        badge: "کانال‌های محبوب",
        accent: "ok",
        thumbnail: items[0]?.thumbnail || "",
        items,
        createdAt: now,
      });
    }
  }

  // 3. Collect smart discovery queries from: (a) User's synced YouTube Playlists, (b) Liked/History learned topics, (c) Interests
  const playlistThemes = extractPlaylistThemes(input.savedPlaylists);
  const learnedQueries = extractLearnedQueries(input);
  const queryCandidates: Array<{ label: string; query: string; fromPlaylist: boolean }> = [];
  const seenQ = new Set<string>();

  for (const pt of playlistThemes) {
    const k = pt.query.toLowerCase();
    if (!seenQ.has(k)) {
      seenQ.add(k);
      queryCandidates.push({ label: pt.title, query: pt.query, fromPlaylist: true });
    }
  }
  for (const lq of learnedQueries) {
    const k = lq.query.toLowerCase();
    if (!seenQ.has(k)) {
      seenQ.add(k);
      queryCandidates.push({ label: lq.label, query: lq.query, fromPlaylist: false });
    }
  }
  if (!queryCandidates.length && input.feedVideos.length > 0) {
    const firstCh = input.feedVideos[0]?.channel || input.feedVideos[0]?.title.slice(0, 32) || "music focus";
    queryCandidates.push({ label: firstCh, query: firstCh, fromPlaylist: false });
  }

  const seedVids = Array.from(
    new Set(
      [
        ...input.likedVideos.slice(0, 2).map((x) => x.videoId || ""),
        ...input.history.slice(0, 2).map((x) => x.videoId || ""),
        ...input.feedVideos.slice(0, 2).map((x) => x.videoId || ""),
      ].filter((v) => /^[a-zA-Z0-9_-]{11}$/.test(v))
    )
  ).slice(0, 2);

  const selectedQueries = queryCandidates.slice(0, 3);
  const disc = await fetchSmartPlaylistDiscovery(
    selectedQueries.map((x) => x.query),
    seedVids,
    userProxyUrl,
    bypassCache
  );

  // Build Thematic Smart Playlists from Worker topic buckets (Playlist-Inspired + Activity-Inspired!)
  const completedIds = new Set(
    Object.values(input.watchProgress)
      .filter((p) => p.completed || (p.percentWatched || 0) >= 90)
      .map((p) => p.videoId)
  );

  for (let i = 0; i < disc.topicBuckets.length; i++) {
    const bucket = disc.topicBuckets[i];
    const meta = selectedQueries.find((q) => q.query.toLowerCase() === bucket.query.toLowerCase()) || selectedQueries[i];
    if (!bucket.videos.length) continue;

    // Prioritize unwatched videos first, then blend in matching liked videos for familiarity
    const unwatched = bucket.videos.filter((v) => !completedIds.has(v.videoId));
    const watched = bucket.videos.filter((v) => completedIds.has(v.videoId));
    const orderedCards = [...unwatched, ...watched].slice(0, 18);
    const items = dedupeMediaItems(
      orderedCards.map((v) => videoCardToMediaItem(v, proxy)),
      18
    );
    if (items.length < 3) continue;

    const isFromPl = Boolean(meta?.fromPlaylist);
    const label = meta?.label || bucket.query;
    smartPlaylists.push({
      id: `smart_topic_${i}_${bucket.query.toLowerCase().replace(/[^a-z0-9\u0600-\u06FF]+/g, "_").slice(0, 24)}`,
      title: isFromPl ? `الهام‌گرفته از «${label}»` : `پلی‌لیست هوشمند: ${label}`,
      subtitle: `${items.length} ویدیوی منتخب و تازه`,
      reason: isFromPl
        ? `ساخته‌شده بر اساس پلی‌لیست «${label}» در اکانت یوتیوب شما`
        : `ساخته‌شده بر اساس علایق، لایک‌ها و فعالیت اخیر شما در موضوع «${label}»`,
      badge: isFromPl ? "بر اساس پلی‌لیست‌ها" : "هوشمند · فعالیت شما",
      accent: isFromPl ? "purple" : "accent",
      thumbnail: items[0]?.thumbnail || "",
      items,
      sourceQuery: bucket.query,
      createdAt: now,
    });
  }

  // Also synthesize a "میکس اختصاصی لایک‌ها و تاریخچه" if RD Mixes returned items and we have < 4 smart playlists
  if (disc.mixes.length > 0 && smartPlaylists.length < 4) {
    const firstMix = disc.mixes[0];
    if (Array.isArray(firstMix.items) && firstMix.items.length >= 4) {
      const items = dedupeMediaItems(
        firstMix.items.map((v) => videoCardToMediaItem(v, proxy)),
        20
      );
      smartPlaylists.push({
        id: `smart_mix_${firstMix.playlistId}`,
        title: `میکس هوشمند فعالیت شما`,
        subtitle: firstMix.channel || `${items.length} ویدیوی هماهنگ با سلیقه شما`,
        reason: "ترکیب هوشمند از ویدیوهای پسندیده‌شده و پیشنهادهای الگوریتم یوتیوب",
        badge: "میکس فعالیت",
        accent: "purple",
        thumbnail: firstMix.thumbnail || items[0]?.thumbnail || "",
        items,
        createdAt: now,
      });
    }
  }

  // Clean mixes list (strip inline `items` so it matches YouTubePlaylistCard cleanly)
  const cleanMixes: YouTubePlaylistCard[] = disc.mixes.map(({ items: _omit, ...rest }) => rest);

  return {
    smartPlaylists: smartPlaylists.slice(0, 6),
    discoveredYtPlaylists: disc.youtubePlaylists,
    mixes: cleanMixes,
  };
}

/**
 * On-demand Smart Playlist Builder:
 * Generates a fresh 16-22 video playlist from either a user-entered mood/topic
 * OR automatically from their playlists + activity!
 */
export async function generateCustomSmartPlaylist(
  customTopic: string,
  input: SmartPlaylistInput,
  userProxyUrl?: string
): Promise<SmartGeneratedPlaylist | null> {
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const cleanTopic = customTopic.trim();
  const now = Date.now();

  let targetQuery = cleanTopic;
  let title = cleanTopic ? `پلی‌لیست هوشمند: ${cleanTopic}` : "";
  let reason = cleanTopic
    ? `ساخته‌شده اختصاصی برای موضوع «${cleanTopic}» با ترکیب ویدیوهای مرتبط`
    : "ساخته‌شده خودکار از ترکیب پلی‌لیست‌های یوتیوب، لایک‌ها و تاریخچه تماشای شما";

  if (!targetQuery) {
    const themes = extractPlaylistThemes(input.savedPlaylists);
    const learned = extractLearnedQueries(input);
    const pool = [...themes.map((t) => ({ label: t.title, query: t.query })), ...learned];
    const picked = pool.length ? pool[Math.floor(Math.random() * Math.min(pool.length, 5))] : null;
    targetQuery = picked?.query || input.feedVideos[0]?.channel || "focus music coding playlist";
    title = picked ? `پلی‌لیست پیشنهادی: ${picked.label}` : "پلی‌لیست هوشمند روزانه شما";
  }

  const seedVid =
    input.likedVideos[Math.floor(Math.random() * Math.min(4, Math.max(1, input.likedVideos.length)))]?.videoId ||
    input.history[0]?.videoId ||
    input.feedVideos[0]?.videoId ||
    "";

  const [searchRes, disc] = await Promise.all([
    searchYouTubeFull(targetQuery, "videos", userProxyUrl).catch(() => ({ items: [] as YouTubeVideoCard[], channels: [], playlists: [], continuation: "" })),
    !cleanTopic && seedVid
      ? fetchSmartPlaylistDiscovery([targetQuery], [seedVid], userProxyUrl, true)
      : Promise.resolve({ youtubePlaylists: [], topicBuckets: [], mixes: [] }),
  ]);

  const rawCards: YouTubeVideoCard[] = [
    ...searchRes.items,
    ...disc.topicBuckets.flatMap((b) => b.videos),
    ...disc.mixes.flatMap((m) => m.items || []),
  ];

  // Prioritize unwatched videos so the new playlist feels genuinely fresh
  const completedIds = new Set(
    Object.values(input.watchProgress)
      .filter((p) => p.completed || (p.percentWatched || 0) >= 90)
      .map((p) => p.videoId)
  );
  const ordered = [
    ...rawCards.filter((v) => v.videoId && !completedIds.has(v.videoId)),
    ...rawCards.filter((v) => v.videoId && completedIds.has(v.videoId)),
  ];

  const items = dedupeMediaItems(
    ordered.map((v) => videoCardToMediaItem(v, proxy)),
    20
  );
  if (items.length < 2) return null;

  return {
    id: `smart_custom_${now}`,
    title,
    subtitle: `${items.length} ویدیوی منتخب`,
    reason,
    badge: cleanTopic ? "ساخته‌شده توسط شما" : "پیشنهاد هوشمند هَما",
    accent: cleanTopic ? "accent" : "purple",
    thumbnail: items[0]?.thumbnail || "",
    items,
    sourceQuery: targetQuery,
    createdAt: now,
  };
}
