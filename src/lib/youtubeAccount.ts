import type { MediaItem, YouTubeSubscription } from "../types/planner";
import {
  fetchTrendingVideos,
  fetchTurboHomeFeed,
  fetchYouTubeChannel,
  searchYouTubeFull,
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
  const subSample = shuffleArray(input.subscriptions).slice(0, 4);
  const queries = shuffleArray(extractLearnedQueries(input)).slice(0, 3);

  // TURBO FAST-PATH: 1 single edge-cached Cloudflare Worker call instead of 15+ browser calls!
  const turboRes = await fetchTurboHomeFeed(
    subSample.map((s) => s.channelId),
    queries.map((q) => q.query),
    region,
    userProxyUrl
  );
  if (turboRes.items.length >= 12) return turboRes.items;

  const buckets: YouTubeVideoCard[][] = turboRes.items.length ? [turboRes.items] : [];

  // Fallback: videos-only tab (1 call per channel, NOT 3!)
  const subProbes = subSample.map((sub) =>
    fetchYouTubeChannel(sub.channelId, userProxyUrl, { tab: "videos" })
      .then((ch) => (ch?.videos || []).slice(0, 6))
      .catch(() => [] as YouTubeVideoCard[])
  );

  const queryProbes = queries.map((q) =>
    searchYouTubeFull(q.query, "videos", userProxyUrl)
      .then((r) => shuffleArray(r.items.slice(0, 12)).slice(0, 8))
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

  return combined.slice(0, 36);
}

/**
 * Random Discovery Feed for guests / brand-new users with zero signals yet!
 */
export async function buildRandomDiscoveryFeed(
  region: string,
  userProxyUrl?: string
): Promise<{ items: YouTubeVideoCard[]; pickedTopics: string[] }> {
  const chosen = shuffleArray(CURATED_INTEREST_TOPICS).slice(0, 3);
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
      fetchYouTubeChannel(sub.channelId, userProxyUrl, { tab: "videos", sort: pageIndex % 2 === 0 ? "popular" : "latest" })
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
        if (out.length >= 24) return out;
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
  return out;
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
        if (out.length >= 24) return shuffleArray(out);
      }
    }
  }
  return shuffleArray(out);
}


export async function buildUniversalForYouWithMixes(
  input: UniversalTasteInput,
  region: string,
  userProxyUrl?: string
): Promise<{ items: YouTubeVideoCard[]; mixes: YouTubePlaylistCard[] }> {
  const subSample = shuffleArray(input.subscriptions).slice(0, 4);
  const queries = shuffleArray(extractLearnedQueries(input)).slice(0, 3);
  const turboRes = await fetchTurboHomeFeed(
    subSample.map((s) => s.channelId),
    queries.map((q) => q.query),
    region,
    userProxyUrl
  );
  if (turboRes.items.length >= 12) return turboRes;
  const fallbackItems = await buildUniversalForYouFeed(input, region, userProxyUrl);
  return { items: fallbackItems, mixes: turboRes.mixes };
}
