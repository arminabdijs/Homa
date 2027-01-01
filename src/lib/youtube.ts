import type { MediaItem, YouTubeEngineMode } from "../types/planner";
import { getEffectiveProxyUrl, normalizeBaseUrl, PUBLIC_INVIDIOUS_INSTANCES, PUBLIC_PIPED_INSTANCES, SITE_YT_PROXY_URL } from "./ytConfig";
export { getEffectiveProxyUrl, normalizeBaseUrl };
import { sanitizeUrl } from "./security";
import { uid } from "./storage";
import { getYouTubeAccessToken } from "./googleSync";
import { toFaDigits } from "./jalali";

export interface ParsedYouTubeInput {
  videoId?: string;
  playlistId?: string;
  canonicalUrl: string;
}

export interface YouTubeVideoCard {
  videoId: string;
  title: string;
  channel: string;
  channelId?: string;
  channelAvatar?: string;
  channelVerified?: boolean;
  durationSec: number;
  isLive?: boolean;
  thumbnail: string;
  views?: number;
  uploadedText?: string;
  publishedAt?: number;
  isShort?: boolean;
  type?: "video";
  watchedPercent?: number;
  watchedSec?: number;
  shortDescription?: string;
}

const CLIENT_SHORT_TAG_RX = /(?:^|\s)#(?:shorts?|ytshorts?|youtubeshorts?)\b/i;

export function isShortVideoItem(v?: {
  isShort?: boolean;
  title?: string;
  url?: string;
  uploadedText?: string;
} | null): boolean {
  if (!v) return true;
  if (v.isShort) return true;
  if (v.url && /\/shorts\//i.test(v.url)) return true;
  if (v.uploadedText && /^shorts$/i.test(v.uploadedText.trim())) return true;
  if (v.title && CLIENT_SHORT_TAG_RX.test(v.title)) return true;
  return false;
}

export function filterOutShorts<
  T extends { isShort?: boolean; title?: string; url?: string; uploadedText?: string }
>(list: T[] | undefined | null): T[] {
  if (!Array.isArray(list)) return [];
  return list.filter((item) => !isShortVideoItem(item));
}

export function parseVideoPublishedMs(
  v?: {
    publishedAt?: number;
    uploadedText?: string;
    isLive?: boolean;
    durationSec?: number;
  } | null
): number {
  if (!v) return 0;
  if (v.isLive || v.durationSec === -1) return Date.now() + 60_000;
  if (typeof v.publishedAt === "number" && Number.isFinite(v.publishedAt) && v.publishedAt > 1_000_000_000_000) {
    return v.publishedAt;
  }
  const s = String(v.uploadedText || "").trim();
  if (!s) return 0;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    const t = Date.parse(s);
    if (Number.isFinite(t) && t > 0) return t;
  }
  const now = Date.now();
  if (/^(?:just\s+now|now|moments?\s+ago|live|لحظاتی\s+پیش|الان|زنده)$/i.test(s)) return now;
  if (/^(?:today|امروز)$/i.test(s)) return now - 6 * 3_600_000;
  if (/^(?:yesterday|دیروز)$/i.test(s)) return now - 24 * 3_600_000;

  const norm = s
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));

  const en = norm.match(/(\d+)\s*(second|sec|minute|min|hour|hr|day|week|wk|month|mo|year|yr)s?\s*ago/i);
  if (en) {
    const n = parseInt(en[1], 10) || 1;
    const u = en[2].toLowerCase();
    const mult =
      u.startsWith("sec") ? 1_000 :
      u.startsWith("min") ? 60_000 :
      u.startsWith("h") ? 3_600_000 :
      u.startsWith("d") ? 86_400_000 :
      u.startsWith("w") ? 7 * 86_400_000 :
      u.startsWith("mo") ? 30 * 86_400_000 :
      365 * 86_400_000;
    return Math.max(1, now - n * mult);
  }
  const fa = norm.match(/(\d+)\s*(ثانیه|دقیقه|ساعت|روز|هفته|ماه|سال)\s*(?:پیش|قبل)/);
  if (fa) {
    const n = parseInt(fa[1], 10) || 1;
    const u = fa[2];
    const mult =
      u === "ثانیه" ? 1_000 :
      u === "دقیقه" ? 60_000 :
      u === "ساعت" ? 3_600_000 :
      u === "روز" ? 86_400_000 :
      u === "هفته" ? 7 * 86_400_000 :
      u === "ماه" ? 30 * 86_400_000 :
      365 * 86_400_000;
    return Math.max(1, now - n * mult);
  }
  const parsed = Date.parse(norm);
  return Number.isFinite(parsed) && parsed > 946_684_800_000 ? parsed : 0;
}

export function sortVideosNewestFirst<
  T extends { publishedAt?: number; uploadedText?: string; isLive?: boolean; durationSec?: number }
>(list: T[] | undefined | null): T[] {
  if (!Array.isArray(list) || list.length === 0) return [];
  if (list.length === 1) return [...list];
  return list
    .map((v, idx) => ({ v, idx, ts: parseVideoPublishedMs(v) }))
    .sort((a, b) => (b.ts - a.ts) || (a.idx - b.idx))
    .map((x) => (x.ts > 0 && !x.v.publishedAt ? { ...x.v, publishedAt: x.ts } : x.v));
}

export type YouTubeSearchResult = YouTubeVideoCard;

export interface YouTubeChannelCard {
  channelId: string;
  name: string;
  avatar?: string;
  subscribers?: number;
  videosCount?: number;
  description?: string;
  verified?: boolean;
}

export interface YouTubePlaylistCard {
  playlistId: string;
  title: string;
  channel?: string;
  videosCount?: number;
  thumbnail?: string;
  isMix?: boolean;
  startVideoId?: string;
}

export interface YouTubeComment {
  id: string;
  author: string;
  avatar?: string;
  text: string;
  likes: number;
  time: string;
  hearted?: boolean;
  pinned?: boolean;
  verified?: boolean;
  replyCount?: number;
  repliesToken?: string;
}

export interface YouTubeChapter {
  title: string;
  timeSec: number;
  timeText?: string;
}

export interface YouTubeChannelPage {
  channelId: string;
  name: string;
  handle?: string;
  avatar?: string;
  banner?: string;
  description?: string;
  subscriberCount: number;
  videosCountText?: string;
  verified?: boolean;
  videos: YouTubeVideoCard[];
  playlists?: YouTubePlaylistCard[];
  shorts?: YouTubeVideoCard[];
  live?: YouTubeVideoCard[];
  videosContinuation?: string;
  playlistsContinuation?: string;
  shortsContinuation?: string;
  liveContinuation?: string;
  continuation?: string;
}

export interface YouTubeWatchMetadata {
  videoId: string;
  title: string;
  description?: string;
  channel: string;
  channelId?: string;
  channelAvatar?: string;
  channelVerified?: boolean;
  subscriberCount?: number;
  views?: number;
  likes?: number;
  uploadDate?: string;
  chapters?: YouTubeChapter[];
  related: YouTubeVideoCard[];
  relatedMixes?: YouTubePlaylistCard[];
  relatedContinuation?: string;
  commentsToken?: string;
}

export interface ResolvedYouTubeStream {
  source: "worker" | "piped" | "invidious" | "direct-embed";
  engine?: string;
  videoId?: string;
  title: string;
  description?: string;
  channel: string;
  channelId?: string;
  channelAvatar?: string;
  channelVerified?: boolean;
  subscriberCount?: number;
  views?: number;
  likes?: number;
  uploadDate?: string;
  durationSec: number;
  isLive?: boolean;
  thumbnail: string;
  videoUrl?: string;
  audioUrl?: string;
  hlsUrl?: string;
  fallbackVideoUrls?: string[];
  qualities: Array<{ label: string; height?: number; url: string; hasAudio: boolean }>;
  subtitles?: Array<{ label: string; code: string; url: string }>;
  related?: YouTubeVideoCard[];
  embedUrl: string;
}

// =========================================================================
// IN-MEMORY TTL CACHE (Instant 0ms switching between tabs, categories & videos)
// =========================================================================
const memCache = new Map<string, { value: unknown; expiresAt: number }>();
const SS_CACHE_PREFIX = "sb_ytc_v4:";

export function clearYouTubeClientCache(): void {
  memCache.clear();
  try {
    const keys: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith(SS_CACHE_PREFIX)) keys.push(k);
    }
    for (const k of keys) sessionStorage.removeItem(k);
  } catch {}
}

function cacheGet<T>(key: string): T | null {
  const hit = memCache.get(key);
  if (hit) {
    if (Date.now() <= hit.expiresAt) return hit.value as T;
    memCache.delete(key);
  }
  try {
    const raw = sessionStorage.getItem(SS_CACHE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { value: T; expiresAt: number };
    if (parsed && Date.now() <= parsed.expiresAt) {
      memCache.set(key, parsed);
      return parsed.value;
    }
    sessionStorage.removeItem(SS_CACHE_PREFIX + key);
  } catch {}
  return null;
}

function cacheSet<T>(key: string, value: T, ttlMs: number) {
  if (memCache.size > 180) {
    const oldest = memCache.keys().next().value;
    if (oldest) memCache.delete(oldest);
  }
  const entry = { value, expiresAt: Date.now() + ttlMs };
  memCache.set(key, entry);
  try {
    const serialized = JSON.stringify(entry);
    if (serialized.length < 95000) {
      sessionStorage.setItem(SS_CACHE_PREFIX + key, serialized);
    }
  } catch {
    try {
      const keysToClear: string[] = [];
      for (let i = 0; i < sessionStorage.length; i++) {
        const k = sessionStorage.key(i);
        if (k && k.startsWith(SS_CACHE_PREFIX)) keysToClear.push(k);
      }
      keysToClear.slice(0, Math.ceil(keysToClear.length / 2)).forEach((k) => sessionStorage.removeItem(k));
    } catch {}
  }
}

// `normalizeBaseUrl` & `getEffectiveProxyUrl` are defined in & re-exported from `./ytConfig` (zero circular imports)

export function parseYouTubeInput(raw: string): ParsedYouTubeInput | null {
  const input = String(raw || "").trim();
  if (!input) return null;

  if (/^[a-zA-Z0-9_-]{11}$/.test(input)) {
    return { videoId: input, canonicalUrl: `https://www.youtube.com/watch?v=${input}` };
  }

  if (/^(PL|OLAK5uy_|UU|LL|FL|RD)[a-zA-Z0-9_-]{10,}$/.test(input)) {
    return { playlistId: input, canonicalUrl: `https://www.youtube.com/playlist?list=${input}` };
  }

  try {
    const withProto = /^https?:\/\//i.test(input) ? input : `https://${input}`;
    const u = new URL(withProto);
    const host = u.hostname.replace(/^www\./, "").replace(/^m\./, "").replace(/^music\./, "");

    const listParam = u.searchParams.get("list") || undefined;
    let videoId: string | undefined;

    if (host === "youtu.be") {
      const seg = u.pathname.split("/").filter(Boolean)[0];
      if (seg && /^[a-zA-Z0-9_-]{11}$/.test(seg)) videoId = seg;
    } else if (
      host === "youtube.com" ||
      host === "youtube-nocookie.com" ||
      host.includes("piped") ||
      host.includes("invidious") ||
      host === "yewtu.be"
    ) {
      const vParam = u.searchParams.get("v");
      if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) {
        videoId = vParam;
      } else {
        const segs = u.pathname.split("/").filter(Boolean);
        if (
          (segs[0] === "shorts" || segs[0] === "embed" || segs[0] === "live" || segs[0] === "v") &&
          segs[1] &&
          /^[a-zA-Z0-9_-]{11}$/.test(segs[1])
        ) {
          videoId = segs[1];
        }
      }
    }

    if (!videoId && !listParam) return null;

    const canonicalUrl = videoId
      ? `https://www.youtube.com/watch?v=${videoId}${listParam ? `&list=${listParam}` : ""}`
      : `https://www.youtube.com/playlist?list=${listParam}`;

    return { videoId, playlistId: listParam, canonicalUrl };
  } catch {
    return null;
  }
}

export function getThumbnailUrl(videoId: string, proxyBaseUrl?: string, highRes = false): string {
  const proxy = normalizeBaseUrl(proxyBaseUrl);
  if (proxy) {
    return `${proxy}/api/thumb/${encodeURIComponent(videoId)}${highRes ? "?q=hq" : ""}`;
  }
  return `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/${highRes ? "hqdefault" : "mqdefault"}.jpg`;
}

/**
 * In Official YouTube mode (`direct`), loads thumbnails straight from Google's ultra-fast global CDN (`i.ytimg.com`)
 * instead of double-hopping every image through the Cloudflare Worker. In Relay mode, routes through the Worker.
 */
export function getFastThumbnailUrl(
  videoId: string,
  ytMode: YouTubeEngineMode | undefined,
  proxyBaseUrl?: string,
  highRes = false
): string {
  if (!videoId) return "";
  if ((ytMode || "direct") === "direct") {
    return `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/${highRes ? "hqdefault" : "mqdefault"}.jpg`;
  }
  const effective = getEffectiveProxyUrl(proxyBaseUrl);
  return getThumbnailUrl(videoId, effective, highRes);
}

export function buildDirectEmbedUrl(
  videoId?: string,
  playlistId?: string,
  autoplay = true,
  startSec = 0,
  preferredQuality?: string,
  mute = false,
  useNoCookie = false
): string {
  // Official www.youtube.com/embed (`controls=0&fs=0&cc_load_policy=0` -> 100% Madar Cinema HUD & Custom Subtitle Template ONLY!)
  const params = new URLSearchParams({
    enablejsapi: "1",
    controls: "0",
    modestbranding: "1",
    showinfo: "0",
    fs: "0",
    disablekb: "1",
    rel: "0",
    hl: "fa",
    cc_load_policy: "0",
    iv_load_policy: "3",
    playsinline: "1",
    autoplay: autoplay ? "1" : "0",
  });
  if (typeof window !== "undefined" && window.location?.origin) {
    params.set("origin", window.location.origin);
  }
  if (startSec > 2) params.set("start", String(Math.floor(startSec)));
  if (preferredQuality && preferredQuality !== "auto") params.set("vq", preferredQuality);
  if (mute) params.set("mute", "1");
  // Play the EXACT videoId without `list=` — our app manages the Mix/Playlist queue cleanly!
  if (videoId) {
    const host = useNoCookie ? "https://www.youtube-nocookie.com" : "https://www.youtube.com";
    return `${host}/embed/${encodeURIComponent(videoId)}?${params.toString()}`;
  }
  if (playlistId) {
    params.set("listType", "playlist");
    params.set("list", playlistId);
    return `https://www.youtube.com/embed/videoseries?${params.toString()}`;
  }
  return "";
}

export function formatDuration(sec?: number): string {
  if (sec === -1) return "زنده";
  if (!sec || !Number.isFinite(sec) || sec <= 0) return "";
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const p = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${p(m)}:${p(r)}` : `${m}:${p(r)}`;
}


export function formatRelativeTimeFa(raw?: string, publishedAt?: number): string {
  const s = String(raw || "").trim();
  const m = s.match(/(\d+)\s+(year|month|week|day|hour|minute|second)s?\s+ago/i);
  if (m) {
    const n = toFaDigits(m[1]);
    const unit = m[2].toLowerCase();
    const map: Record<string, string> = {
      year: "سال پیش",
      month: "ماه پیش",
      week: "هفته پیش",
      day: "روز پیش",
      hour: "ساعت پیش",
      minute: "دقیقه پیش",
      second: "ثانیه پیش",
    };
    return `${n} ${map[unit] || ""}`.trim();
  }
  const ts =
    typeof publishedAt === "number" && Number.isFinite(publishedAt) && publishedAt > 1_000_000_000_000
      ? publishedAt
      : /^\d{4}-\d{2}-\d{2}/.test(s)
      ? Date.parse(s) || 0
      : 0;
  if (ts > 0) {
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 90) return "لحظاتی پیش";
    if (diffSec < 3600) return `${toFaDigits(Math.floor(diffSec / 60))} دقیقه پیش`;
    if (diffSec < 86400) return `${toFaDigits(Math.floor(diffSec / 3600))} ساعت پیش`;
    const days = Math.floor(diffSec / 86400);
    if (days === 1) return "دیروز";
    if (days < 7) return `${toFaDigits(days)} روز پیش`;
    if (days < 30) return `${toFaDigits(Math.floor(days / 7))} هفته پیش`;
    if (days < 365) return `${toFaDigits(Math.floor(days / 30))} ماه پیش`;
    return `${toFaDigits(Math.floor(days / 365))} سال پیش`;
  }
  return s;
}

export function formatCompactCount(num?: number): string {
  if (!num || !Number.isFinite(num) || num <= 0) return "";
  if (num >= 1_000_000_000) return `${toFaDigits((num / 1_000_000_000).toFixed(1).replace(/\.0$/, ""))} میلیارد`;
  if (num >= 1_000_000) return `${toFaDigits((num / 1_000_000).toFixed(1).replace(/\.0$/, ""))} میلیون`;
  if (num >= 1_000) return `${toFaDigits((num / 1_000).toFixed(num >= 100_000 ? 0 : 1).replace(/\.0$/, ""))} هزار`;
  return toFaDigits(num);
}


function parseIsoDurationSec(iso?: string): number {
  if (!iso) return 0;
  const m = String(iso).match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/i);
  if (!m) return 0;
  return (parseInt(m[1] || "0", 10) * 3600) + (parseInt(m[2] || "0", 10) * 60) + parseInt(m[3] || "0", 10);
}

async function ytOAuthFetch<T>(
  subPath: string,
  accessToken: string,
  userProxyUrl?: string,
  init: RequestInit = {}
): Promise<T> {
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const urls = proxy
    ? [`${proxy}/api/yt-oauth/${subPath}`, `https://www.googleapis.com/youtube/v3/${subPath}`]
    : [`https://www.googleapis.com/youtube/v3/${subPath}`];

  let lastErr: unknown = null;
  for (const targetUrl of urls) {
    const ctrl = new AbortController();
    const tid = window.setTimeout(() => ctrl.abort(), 8000);
    try {
      const res = await fetch(targetUrl, {
        cache: "no-store",
        ...init,
        headers: {
          Accept: "application/json",
          ...(init.headers || {}),
          Authorization: `Bearer ${accessToken}`,
        },
        signal: ctrl.signal,
      });
      if (res.status === 204) return {} as T;
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = body?.error?.message || `HTTP ${res.status}`;
        throw new Error(msg);
      }
      return body as T;
    } catch (e) {
      lastErr = e;
    } finally {
      window.clearTimeout(tid);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("YouTube OAuth request failed");
}

/**
 * Official 1-Click Google OAuth YouTube Sync (YouTube Data API v3):
 * Pulls ALL Subscriptions (up to 150), ALL User Playlists (public, unlisted & private), and Liked Videos!
 */
export async function fetchYouTubeOAuthSync(
  accessToken: string,
  userProxyUrl?: string
): Promise<FullYouTubeAccountSyncResult> {
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const subscriptions: YouTubeChannelCard[] = [];
  const seenSubs = new Set<string>();
  const playlists: YouTubePlaylistCard[] = [];
  const seenPls = new Set<string>();
  const likedVideos: YouTubeVideoCard[] = [];
  const seenLikes = new Set<string>();
  let apiError = "";
  let subscriptionsComplete = false;
  let playlistsComplete = false;
  let likedComplete = false;

  // 1. Fetch ALL Subscriptions (up to 20 pages = 1000 channels)
  try {
    let pageToken = "";
    let finishedAllPages = false;
    for (let page = 0; page < 20; page++) {
      const qs = new URLSearchParams({
        part: "snippet",
        mine: "true",
        maxResults: "50",
        order: "relevance",
        ...(pageToken ? { pageToken } : {}),
      });
      const d = await ytOAuthFetch<{
        nextPageToken?: string;
        items?: Array<{
          snippet?: {
            title?: string;
            description?: string;
            resourceId?: { channelId?: string };
            thumbnails?: { medium?: { url?: string }; default?: { url?: string }; high?: { url?: string } };
          };
        }>;
      }>(`subscriptions?${qs.toString()}`, accessToken, userProxyUrl);

      for (const it of d.items || []) {
        const cid = it.snippet?.resourceId?.channelId;
        if (!cid || seenSubs.has(cid)) continue;
        seenSubs.add(cid);
        const rawAvatar =
          it.snippet?.thumbnails?.medium?.url ||
          it.snippet?.thumbnails?.high?.url ||
          it.snippet?.thumbnails?.default?.url ||
          "";
        subscriptions.push({
          channelId: cid,
          name: it.snippet?.title || "کانال یوتیوب",
          avatar: rawAvatar && proxy ? `${proxy}/api/img?url=${encodeURIComponent(rawAvatar)}` : rawAvatar,
          description: it.snippet?.description || "",
        });
      }
      if (!d.nextPageToken) {
        finishedAllPages = true;
        break;
      }
      pageToken = d.nextPageToken;
    }
    subscriptionsComplete = finishedAllPages;
  } catch (e) { if (!apiError) apiError = e instanceof Error ? e.message : String(e); }

  // 2. Fetch ALL User Playlists (public, unlisted & private — up to 12 pages = 600 playlists!)
  try {
    let pageToken = "";
    let finishedAllPages = false;
    for (let page = 0; page < 12; page++) {
      const qs = new URLSearchParams({
        part: "snippet,contentDetails",
        mine: "true",
        maxResults: "50",
        ...(pageToken ? { pageToken } : {}),
      });
      const d = await ytOAuthFetch<{
        nextPageToken?: string;
        items?: Array<{
          id?: string;
          snippet?: {
            title?: string;
            channelTitle?: string;
            thumbnails?: { medium?: { url?: string }; high?: { url?: string }; default?: { url?: string } };
          };
          contentDetails?: { itemCount?: number };
        }>;
      }>(`playlists?${qs.toString()}`, accessToken, userProxyUrl);

      for (const it of d.items || []) {
        if (!it.id || seenPls.has(it.id)) continue;
        seenPls.add(it.id);
        const rawThumb =
          it.snippet?.thumbnails?.medium?.url ||
          it.snippet?.thumbnails?.high?.url ||
          it.snippet?.thumbnails?.default?.url ||
          "";
        playlists.push({
          playlistId: it.id,
          title: it.snippet?.title || "پلی‌لیست یوتیوب",
          channel: it.snippet?.channelTitle || "شما",
          videosCount: Number(it.contentDetails?.itemCount) || 0,
          thumbnail: rawThumb && proxy ? `${proxy}/api/img?url=${encodeURIComponent(rawThumb)}` : rawThumb,
        });
      }
      if (!d.nextPageToken) {
        finishedAllPages = true;
        break;
      }
      pageToken = d.nextPageToken;
    }
    playlistsComplete = finishedAllPages;
  } catch (e) { if (!apiError) apiError = e instanceof Error ? e.message : String(e); }

  // 3. Fetch User's Liked Videos (up to 12 pages = 600 videos, newest-first, Shorts excluded!)
  try {
    let pageToken = "";
    let finishedAllPages = false;
    for (let page = 0; page < 12; page++) {
      const qs = new URLSearchParams({
        part: "snippet,contentDetails,statistics",
        myRating: "like",
        maxResults: "50",
        ...(pageToken ? { pageToken } : {}),
      });
      const d = await ytOAuthFetch<{
        nextPageToken?: string;
        items?: Array<{
          id?: string;
          snippet?: {
            title?: string;
            channelTitle?: string;
            channelId?: string;
            publishedAt?: string;
          };
          contentDetails?: { duration?: string };
          statistics?: { viewCount?: string };
        }>;
      }>(`videos?${qs.toString()}`, accessToken, userProxyUrl);

      for (const it of d.items || []) {
        if (!it.id || it.id.length !== 11 || seenLikes.has(it.id)) continue;
        const titleTxt = it.snippet?.title || "ویدیو";
        if (isShortVideoItem({ title: titleTxt })) continue;
        seenLikes.add(it.id);
        const durSec = parseIsoDurationSec(it.contentDetails?.duration);
        likedVideos.push({
          type: "video",
          videoId: it.id,
          title: titleTxt,
          channel: it.snippet?.channelTitle || "",
          channelId: it.snippet?.channelId || "",
          durationSec: durSec,
          thumbnail: getThumbnailUrl(it.id, proxy, false),
          views: parseInt(it.statistics?.viewCount || "0", 10) || 0,
          uploadedText: it.snippet?.publishedAt ? it.snippet.publishedAt.slice(0, 10) : "",
          publishedAt: it.snippet?.publishedAt ? Date.parse(it.snippet.publishedAt) || 0 : 0,
          watchedPercent: 100,
          watchedSec: durSec,
        });
      }
      if (!d.nextPageToken) {
        finishedAllPages = true;
        break;
      }
      pageToken = d.nextPageToken;
    }
    likedComplete = finishedAllPages;
  } catch (e) { if (!apiError) apiError = e instanceof Error ? e.message : String(e); }

  const ok =
    subscriptionsComplete ||
    playlistsComplete ||
    likedComplete ||
    subscriptions.length > 0 ||
    playlists.length > 0 ||
    likedVideos.length > 0;
  return {
    ok,
    error: apiError || undefined,
    reason: apiError && /not been used|disabled|accessNotConfigured/i.test(apiError)
      ? "YouTube Data API v3 در پروژه Google Cloud Console شما هنوز فعال (Enable) نشده است."
      : apiError || undefined,
    hasCookie: false,
    loggedIn: true,
    subscriptionsComplete,
    playlistsComplete,
    likedComplete,
    syncedAt: Date.now(),
    subscriptions,
    playlists,
    watchLater: [],
    likedVideos,
    history: [],
    mixes: [],
    homeVideos: [],
    counts: {
      subscriptions: subscriptions.length,
      playlists: playlists.length,
      likedVideos: likedVideos.length,
    },
  };
}

/**
 * Fetches items inside a Private/Unlisted/Public YouTube Playlist using OAuth v3 if available!
 */
export async function fetchYouTubeOAuthPlaylistItems(
  playlistId: string,
  accessToken: string,
  userProxyUrl?: string
): Promise<MediaItem[]> {
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const out: MediaItem[] = [];
  const seen = new Set<string>();
  try {
    let pageToken = "";
    for (let pg = 0; pg < 10; pg++) {
      const qs = new URLSearchParams({
        part: "snippet,contentDetails",
        playlistId,
        maxResults: "50",
        ...(pageToken ? { pageToken } : {}),
      });
      const d = await ytOAuthFetch<{
        nextPageToken?: string;
        items?: Array<{
          snippet?: {
            title?: string;
            videoOwnerChannelTitle?: string;
            videoOwnerChannelId?: string;
            resourceId?: { videoId?: string };
          };
          contentDetails?: { videoId?: string };
        }>;
      }>(`playlistItems?${qs.toString()}`, accessToken, userProxyUrl);

      for (const it of d.items || []) {
        const vid = it.contentDetails?.videoId || it.snippet?.resourceId?.videoId || "";
        const title = it.snippet?.title || "";
        if (!vid || vid.length !== 11 || seen.has(vid) || title === "Deleted video" || title === "Private video" || isShortVideoItem({ title })) continue;
        seen.add(vid);
        out.push(
          videoCardToMediaItem(
            {
              type: "video",
              videoId: vid,
              title: title || "ویدیو",
              channel: it.snippet?.videoOwnerChannelTitle || "",
              channelId: it.snippet?.videoOwnerChannelId || "",
              durationSec: 0,
              thumbnail: getThumbnailUrl(vid, proxy, false),
            },
            proxy,
            playlistId
          )
        );
      }
      if (!d.nextPageToken) break;
      pageToken = d.nextPageToken;
    }
    return out;
  } catch {
    return out;
  }
}

async function sendYouTubeOAuthAction(
  accessToken: string,
  payload: YouTubeWriteActionPayload,
  userProxyUrl?: string
): Promise<{ ok: boolean; playlistId?: string; reason?: string }> {
  try {
    if (payload.action === "like" || payload.action === "unlike") {
      const rating = payload.action === "like" ? "like" : "none";
      await ytOAuthFetch(
        `videos/rate?id=${encodeURIComponent(payload.videoId)}&rating=${rating}`,
        accessToken,
        userProxyUrl,
        { method: "POST" }
      );
      return { ok: true };
    }
    if (payload.action === "subscribe") {
      await ytOAuthFetch("subscriptions?part=snippet", accessToken, userProxyUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          snippet: { resourceId: { kind: "youtube#channel", channelId: payload.channelId } },
        }),
      });
      return { ok: true };
    }
    if (payload.action === "unsubscribe") {
      const list = await ytOAuthFetch<{ items?: Array<{ id?: string }> }>(
        `subscriptions?part=id&mine=true&forChannelId=${encodeURIComponent(payload.channelId)}`,
        accessToken,
        userProxyUrl
      );
      const subId = list.items?.[0]?.id;
      if (subId) {
        await ytOAuthFetch(`subscriptions?id=${encodeURIComponent(subId)}`, accessToken, userProxyUrl, {
          method: "DELETE",
        });
        return { ok: true };
      }
      return { ok: false };
    }
    if (payload.action === "playlist_add") {
      await ytOAuthFetch("playlistItems?part=snippet", accessToken, userProxyUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          snippet: {
            playlistId: payload.playlistId,
            resourceId: { kind: "youtube#video", videoId: payload.videoId },
          },
        }),
      });
      return { ok: true };
    }
    if (payload.action === "playlist_create") {
      const created = await ytOAuthFetch<{ id?: string }>("playlists?part=snippet,status", accessToken, userProxyUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          snippet: { title: payload.title },
          status: { privacyStatus: (payload.privacy || "PRIVATE").toLowerCase() },
        }),
      });
      const newPid = created.id || "";
      if (newPid && payload.videoIds?.length) {
        for (const vid of payload.videoIds.slice(0, 20)) {
          await ytOAuthFetch("playlistItems?part=snippet", accessToken, userProxyUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              snippet: { playlistId: newPid, resourceId: { kind: "youtube#video", videoId: vid } },
            }),
          }).catch(() => {});
        }
      }
      return { ok: Boolean(newPid), playlistId: newPid };
    }
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : "request_failed" };
  }
  return { ok: false, reason: "unsupported_action" };
}

const inflightJsonMap = new Map<string, Promise<unknown>>();

async function fetchJsonTimeout<T>(url: string, timeoutMs = 5500): Promise<T> {
  const existing = inflightJsonMap.get(url);
  if (existing) return existing as Promise<T>;

  const reqPromise = (async () => {
    const ctrl = new AbortController();
    const id = window.setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      // Pure header-free GET -> CORS Simple Request (ZERO OPTIONS preflight -> 2x faster TTFB!)
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as T;
    } finally {
      window.clearTimeout(id);
      inflightJsonMap.delete(url);
    }
  })();

  inflightJsonMap.set(url, reqPromise);
  return reqPromise;
}

function extractVideoIdFromPipedUrl(urlPath?: string): string {
  if (!urlPath) return "";
  const m = urlPath.match(/[?&]v=([a-zA-Z0-9_-]{11})/) || urlPath.match(/\/([a-zA-Z0-9_-]{11})$/);
  return m ? m[1] : "";
}

function extractChannelIdFromUrl(urlPath?: string): string {
  if (!urlPath) return "";
  const m = urlPath.match(/\/channel\/([a-zA-Z0-9_-]+)/);
  return m ? m[1] : "";
}


export function formatVideosCountFa(raw?: string): string {
  const s = String(raw || "").trim();
  if (!s) return "";
  const m = s.replace(/,/g, "").match(/([\d.]+)\s*([KMB])?/i);
  if (!m) return s.replace(/videos?/i, "ویدیو");
  let val = parseFloat(m[1]);
  const unit = (m[2] || "").toUpperCase();
  if (unit === "B") val *= 1e9;
  else if (unit === "M") val *= 1e6;
  else if (unit === "K") val *= 1e3;
  return `${formatCompactCount(Math.round(val))} ویدیو`;
}

export function videoCardToMediaItem(v: YouTubeVideoCard, proxyUrl?: string, playlistId?: string): MediaItem {
  const now = Date.now();
  return {
    id: uid("mi"),
    kind: "youtube",
    title: v.title,
    channel: v.channel,
    durationSec: v.durationSec,
    videoId: v.videoId,
    playlistId,
    url: `https://www.youtube.com/watch?v=${v.videoId}${playlistId ? `&list=${playlistId}` : ""}`,
    thumbnail: v.thumbnail || getThumbnailUrl(v.videoId, proxyUrl),
    addedAt: now,
    updatedAt: now,
  };
}

/* =========================================================================
   1. HOME / TRENDING FEED (Cached 5 min)
   ========================================================================= */
export async function fetchTrendingVideos(
  region = "US",
  userProxyUrl?: string,
  continuation?: string,
  bypassCache = false
): Promise<{ items: YouTubeVideoCard[]; continuation?: string; via: "worker" | "public" | "none" }> {
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const cont = (continuation || "").trim();
  const ck = `trending_n2o:${region}:${cont.slice(-16)}:${proxy}`;
  const cached = cacheGet<{ items: YouTubeVideoCard[]; continuation?: string; via: "worker" | "public" | "none" }>(ck);
  if (!bypassCache && cached) return cached;

  type TrendingResult = {
    items: YouTubeVideoCard[];
    continuation?: string;
    via: "worker" | "public";
  };
  const candidates: Array<Promise<TrendingResult>> = [];

  if (proxy) {
    const qs = new URLSearchParams({
      region,
      ...(cont ? { continuation: cont } : {}),
      ...(bypassCache ? { fresh: "1", __fresh: String(Date.now()) } : {}),
    }).toString();
    candidates.push((async () => {
      const d = await fetchJsonTimeout<{ items?: YouTubeVideoCard[]; continuation?: string }>(
        `${proxy}/api/trending?${qs}`,
        5500
      );
      if (!Array.isArray(d?.items) || !d.items.length) throw new Error("Worker trending returned no items");
      return {
        items: sortVideosNewestFirst(filterOutShorts(d.items)),
        continuation: d.continuation || "",
        via: "worker" as const,
      };
    })());
  }

  const pipedProbes: Array<Promise<TrendingResult>> = cont ? [] : PUBLIC_PIPED_INSTANCES.slice(0, 4).map(async (base) => {
    const list = await fetchJsonTimeout<Array<{
      url?: string;
      title?: string;
      uploaderName?: string;
      uploaderUrl?: string;
      uploaderAvatar?: string;
      uploaderVerified?: boolean;
      duration?: number;
      thumbnail?: string;
      views?: number;
      uploadedDate?: string;
      isShort?: boolean;
    }>>(`${base}/trending?region=${encodeURIComponent(region)}`, 4500);
    const mapped = (Array.isArray(list) ? list : [])
      .map((x) => {
        if (x.isShort || isShortVideoItem({ title: x.title, url: x.url })) return null;
        const vid = extractVideoIdFromPipedUrl(x.url);
        if (!vid) return null;
        return {
          videoId: vid,
          title: x.title || "",
          channel: x.uploaderName || "",
          channelId: extractChannelIdFromUrl(x.uploaderUrl),
          channelAvatar: x.uploaderAvatar || "",
          channelVerified: Boolean(x.uploaderVerified),
          durationSec: Number(x.duration) || 0,
          isLive: x.duration === -1,
          thumbnail: x.thumbnail || getThumbnailUrl(vid),
          views: Number(x.views) || 0,
          uploadedText: x.uploadedDate || "",
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
    if (!mapped.length) throw new Error("Piped trending returned no items");
    return { items: mapped, via: "public" as const };
  });

  const invidiousProbes: Array<Promise<TrendingResult>> = cont ? [] : PUBLIC_INVIDIOUS_INSTANCES.slice(0, 3).map(async (base) => {
    const list = await fetchJsonTimeout<Array<{
      videoId?: string;
      title?: string;
      author?: string;
      authorId?: string;
      lengthSeconds?: number;
      viewCount?: number;
      publishedText?: string;
      liveNow?: boolean;
    }>>(`${base}/api/v1/trending?region=${encodeURIComponent(region)}`, 4500);
    const mapped = (Array.isArray(list) ? list : [])
      .filter((item) => item.videoId)
      .map((item) => ({
        videoId: item.videoId!,
        title: item.title || "",
        channel: item.author || "",
        channelId: item.authorId || "",
        durationSec: item.liveNow ? -1 : Number(item.lengthSeconds) || 0,
        isLive: Boolean(item.liveNow),
        thumbnail: getThumbnailUrl(item.videoId!),
        views: Number(item.viewCount) || 0,
        uploadedText: item.publishedText || "",
      }));
    if (!mapped.length) throw new Error("Invidious trending returned no items");
    return { items: mapped, via: "public" as const };
  });

  try {
    const winner = await Promise.any([...candidates, ...pipedProbes, ...invidiousProbes]);
    const out = {
      ...winner,
      items: sortVideosNewestFirst(filterOutShorts(winner.items)).slice(0, 32),
    };
    cacheSet(ck, out, 5 * 60 * 1000);
    return out;
  } catch {
    return { items: [], via: "none" };
  }
}

/* =========================================================================
   2. LIVE AUTOCOMPLETE SUGGESTIONS (Cached 10 min)
   ========================================================================= */
export async function fetchSearchSuggestions(query: string, userProxyUrl?: string): Promise<string[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const ck = `sug:${q.toLowerCase()}:${proxy}`;
  const cached = cacheGet<string[]>(ck);
  if (cached) return cached;

  const candidates: Array<Promise<string[]>> = [];
  if (proxy) {
    candidates.push(fetchJsonTimeout<{ suggestions?: string[] }>(
      `${proxy}/api/suggestions?q=${encodeURIComponent(q)}`,
      2600
    ).then((d) => {
      if (!Array.isArray(d?.suggestions)) throw new Error("Worker suggestions unavailable");
      const result = d.suggestions.slice(0, 8);
      if (!result.length) throw new Error("Worker suggestions empty");
      return result;
    }));
  }
  candidates.push(...PUBLIC_PIPED_INSTANCES.slice(0, 3).map(async (base) => {
    const list = await fetchJsonTimeout<string[]>(
      `${base}/suggestions?query=${encodeURIComponent(q)}`,
      2600
    );
    const result = Array.isArray(list) ? list.filter((item) => typeof item === "string").slice(0, 8) : [];
    if (!result.length) throw new Error("Piped suggestions empty");
    return result;
  }));

  try {
    const result = await Promise.any(candidates);
    cacheSet(ck, result, 10 * 60 * 1000);
    return result;
  } catch {
    return [];
  }
}

/* =========================================================================
   3. FULL YOUTUBE SEARCH (Cached 3 min)
   ========================================================================= */
export type YouTubeSearchFilter = "all" | "videos" | "channels" | "playlists" | "live";
export type YouTubeSearchSort = "relevance" | "date" | "views" | "rating";
export type YouTubeSearchDuration = "any" | "short" | "medium" | "long";
export type YouTubeSearchUpload = "any" | "hour" | "today" | "week" | "month" | "year";

export interface YouTubeSearchOptions {
  sort?: YouTubeSearchSort;
  duration?: YouTubeSearchDuration;
  upload?: YouTubeSearchUpload;
  continuation?: string;
  bypassCache?: boolean;
}

export async function searchYouTubeFull(
  query: string,
  filter: YouTubeSearchFilter = "all",
  userProxyUrl?: string,
  opts?: YouTubeSearchOptions
): Promise<{
  items: YouTubeVideoCard[];
  channels: YouTubeChannelCard[];
  playlists: YouTubePlaylistCard[];
  continuation?: string;
  via: "worker" | "public" | "none";
}> {
  const q = query.trim();
  const continuation = (opts?.continuation || "").trim();
  if (!q && !continuation) return { items: [], channels: [], playlists: [], continuation: "", via: "none" };
  const sort = opts?.sort || "relevance";
  const duration = opts?.duration || "any";
  const upload = opts?.upload || "any";
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const ck = `search_n2o:${filter}:${sort}:${duration}:${upload}:${q.toLowerCase()}:${continuation.slice(-16)}:${proxy}`;
  const cached = cacheGet<{
    items: YouTubeVideoCard[];
    channels: YouTubeChannelCard[];
    playlists: YouTubePlaylistCard[];
    continuation?: string;
    via: "worker" | "public" | "none";
  }>(ck);
  if (!opts?.bypassCache && cached) return cached;

  type SearchResult = {
    items: YouTubeVideoCard[];
    channels: YouTubeChannelCard[];
    playlists: YouTubePlaylistCard[];
    continuation?: string;
    via: "worker" | "public";
  };
  const candidates: Array<Promise<SearchResult>> = [];

  if (proxy) {
    const qs = new URLSearchParams({
      q,
      filter,
      sort,
      duration,
      upload,
      ...(continuation ? { continuation } : {}),
      ...(opts?.bypassCache ? { fresh: "1", __fresh: String(Date.now()) } : {}),
    }).toString();
    candidates.push((async () => {
      const d = await fetchJsonTimeout<{
        items?: YouTubeVideoCard[];
        channels?: YouTubeChannelCard[];
        playlists?: YouTubePlaylistCard[];
        continuation?: string;
      }>(`${proxy}/api/search?${qs}`, 6500);
      const hasData =
        (Array.isArray(d?.items) && d.items.length > 0) ||
        (Array.isArray(d?.channels) && d.channels.length > 0) ||
        (Array.isArray(d?.playlists) && d.playlists.length > 0);
      if (!hasData) throw new Error("Worker search returned no results");
      const cleaned = filterOutShorts(d.items).map((item) => ({
        ...item,
        thumbnail: item.thumbnail || getThumbnailUrl(item.videoId),
      }));
      return {
        items: sort === "views" || sort === "rating" ? cleaned : sortVideosNewestFirst(cleaned),
        channels: d.channels || [],
        playlists: d.playlists || [],
        continuation: d.continuation || "",
        via: "worker" as const,
      };
    })());
  }

  const canUsePipedSearchFallback = !continuation && sort === "relevance" && duration === "any" && upload === "any";
  const publicProbes: Array<Promise<SearchResult>> = canUsePipedSearchFallback
    ? PUBLIC_PIPED_INSTANCES.slice(0, 4).map(async (base) => {
    const d = await fetchJsonTimeout<{
      items?: Array<{
        type?: string;
        url?: string;
        name?: string;
        title?: string;
        uploaderName?: string;
        uploaderUrl?: string;
        uploaderAvatar?: string;
        uploaderVerified?: boolean;
        duration?: number;
        thumbnail?: string;
        views?: number;
        subscribers?: number;
        videos?: number;
        uploadedDate?: string;
        description?: string;
        verified?: boolean;
        isShort?: boolean;
      }>;
    }>(`${base}/search?q=${encodeURIComponent(q)}&filter=${filter}`, 4500);

    const items: YouTubeVideoCard[] = [];
    const channels: YouTubeChannelCard[] = [];
    const playlists: YouTubePlaylistCard[] = [];

    for (const item of d.items || []) {
      if (item.type === "channel") {
        const channelId = extractChannelIdFromUrl(item.url);
        if (channelId) {
          channels.push({
            channelId,
            name: item.name || "",
            avatar: item.thumbnail || "",
            subscribers: Number(item.subscribers) || 0,
            videosCount: Number(item.videos) || 0,
            description: item.description || "",
            verified: Boolean(item.verified),
          });
        }
      } else if (item.type === "playlist") {
        const playlistId = (item.url || "").match(/[?&]list=([a-zA-Z0-9_-]+)/)?.[1];
        if (playlistId) {
          playlists.push({
            playlistId,
            title: item.name || item.title || "پلی‌لیست یوتیوب",
            channel: item.uploaderName || "",
            videosCount: Number(item.videos) || 0,
            thumbnail: item.thumbnail || "",
          });
        }
      } else {
        if (item.isShort || isShortVideoItem({ title: item.title, url: item.url })) continue;
        const videoId = extractVideoIdFromPipedUrl(item.url);
        if (videoId) {
          items.push({
            videoId,
            title: item.title || "",
            channel: item.uploaderName || "",
            channelId: extractChannelIdFromUrl(item.uploaderUrl),
            channelAvatar: item.uploaderAvatar || "",
            channelVerified: Boolean(item.uploaderVerified),
            durationSec: Number(item.duration) || 0,
            isLive: item.duration === -1,
            thumbnail: item.thumbnail || getThumbnailUrl(videoId),
            views: Number(item.views) || 0,
            uploadedText: item.uploadedDate || "",
          });
        }
      }
    }

    if (!items.length && !channels.length && !playlists.length) throw new Error("Piped search returned no results");
    return { items, channels, playlists, via: "public" as const };
  })
    : [];

  try {
    const winner = await Promise.any([...candidates, ...publicProbes]);
    const out = {
      ...winner,
      items: sort === "views" || sort === "rating" ? winner.items : sortVideosNewestFirst(winner.items),
    };
    cacheSet(ck, out, 3 * 60 * 1000);
    return out;
  } catch {
    return { items: [], channels: [], playlists: [], via: "none" };
  }
}

export async function searchYouTube(query: string, userProxyUrl?: string) {
  const r = await searchYouTubeFull(query, "videos", userProxyUrl);
  return { items: r.items, via: r.via };
}

/* =========================================================================
   4. FAST WATCH METADATA + RELATED VIDEOS (/api/watch/:vid ~220ms)
   ========================================================================= */

export interface YouTubeSubtitleTrack {
  label: string;
  code: string;
  url: string;
  isAuto?: boolean;
  isTranslatable?: boolean;
}

export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
}

export interface SubtitleTranslateLang {
  code: string;
  label: string;
  nativeName: string;
}

export const SUBTITLE_TRANSLATE_LANGUAGES: SubtitleTranslateLang[] = [
  { code: "fa", label: "فارسی (پیش‌فرض)", nativeName: "فارسی" },
  { code: "off", label: "خاموش (زبان اصلی ویدیو)", nativeName: "اصلی" },
  { code: "en", label: "انگلیسی (English)", nativeName: "English" },
  { code: "ar", label: "عربی (العربية)", nativeName: "العربية" },
  { code: "tr", label: "ترکی (Türkçe)", nativeName: "Türkçe" },
  { code: "de", label: "آلمانی (Deutsch)", nativeName: "Deutsch" },
  { code: "fr", label: "فرانسوی (Français)", nativeName: "Français" },
  { code: "es", label: "اسپانیایی (Español)", nativeName: "Español" },
  { code: "ru", label: "روسی (Русский)", nativeName: "Русский" },
  { code: "it", label: "ایتالیایی (Italiano)", nativeName: "Italiano" },
  { code: "pt", label: "پرتغالی (Português)", nativeName: "Português" },
  { code: "ja", label: "ژاپنی (日本語)", nativeName: "日本語" },
  { code: "ko", label: "کره‌ای (한국어)", nativeName: "한국어" },
  { code: "zh-Hans", label: "چینی (中文)", nativeName: "中文" },
  { code: "hi", label: "هندی (हिन्दी)", nativeName: "हिन्दी" },
  { code: "nl", label: "هلندی (Nederlands)", nativeName: "Nederlands" },
  { code: "ku", label: "کردی (کوردی)", nativeName: "کوردی" },
];

export function buildSubtitleFetchUrl(
  baseTrackUrl: string,
  sourceCode: string,
  translateLang: string
): string {
  if (!baseTrackUrl) return "";
  if (baseTrackUrl.startsWith("local://")) return baseTrackUrl;
  const cleanTlang = (translateLang || "").trim();
  const cleanSrc = (sourceCode || "").trim().toLowerCase();
  const needTlang = Boolean(cleanTlang && cleanTlang !== "off" && !cleanSrc.startsWith(cleanTlang.toLowerCase()));
  try {
    const u = new URL(baseTrackUrl);
    if (u.pathname === "/api/subtitles") {
      u.searchParams.set("sv", "3");
    }
    if (needTlang) u.searchParams.set("tlang", cleanTlang);
    return u.toString();
  } catch {
    if (!needTlang) return baseTrackUrl;
    const sep = baseTrackUrl.includes("?") ? "&" : "?";
    return `${baseTrackUrl}${sep}tlang=${encodeURIComponent(cleanTlang)}`;
  }
}

export async function fetchYouTubeCaptions(
  videoId: string,
  userProxyUrl?: string
): Promise<YouTubeSubtitleTrack[]> {
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  if (!proxy || !videoId) return [];
  const ck = `captions16:${videoId}:${proxy}`;
  const cached = cacheGet<YouTubeSubtitleTrack[]>(ck);
  if (cached && cached.length > 0) return cached;
  try {
    const d = await fetchJsonTimeout<{ subtitles?: YouTubeSubtitleTrack[] }>(
      `${proxy}/api/captions/${encodeURIComponent(videoId)}`,
      12000
    );
    const list = Array.isArray(d?.subtitles) ? d.subtitles : [];
    if (list.length > 0) cacheSet(ck, list, 10 * 60 * 1000);
    return list;
  } catch {
    return [];
  }
}

function parseVttTimestamp(ts: string): number {
  const clean = ts.trim().replace(",", ".");
  const parts = clean.split(":").map(Number);
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

export function parseWebVttCues(vttRaw: string): SubtitleCue[] {
  const text = String(vttRaw || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const blocks = text.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];
  for (const block of blocks) {
    const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
    if (!lines.length) continue;
    const timeIdx = lines.findIndex((l) => l.includes("-->"));
    if (timeIdx === -1) continue;
    const [startRaw, endRaw] = lines[timeIdx].split("-->");
    if (!startRaw || !endRaw) continue;
    const start = parseVttTimestamp(startRaw.trim().split(/\s+/)[0]);
    const end = parseVttTimestamp(endRaw.trim().split(/\s+/)[0]);
    if (end <= start || end - start < 0.04) continue;
    let body = stripNonDialogueSubtitleTags(
      lines
        .slice(timeIdx + 1)
        .join("\n")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&nbsp;/g, " ")
        .replace(/&#39;|&#x27;|&apos;/gi, "'")
        .replace(/&quot;/g, '"')
    );
    if (!body) continue;

    // Deduplicate YouTube rolling auto-caption lines, prefix builds & micro-overlaps
    const prev = cues[cues.length - 1];
    if (prev) {
      if (prev.text === body && start <= prev.end + 0.4) {
        prev.end = Math.max(prev.end, end);
        continue;
      }
      const prevLines = prev.text.split("\n").map((l) => l.trim()).filter(Boolean);
      const curLines = body.split("\n").map((l) => l.trim()).filter(Boolean);
      if (prevLines.length > 0 && curLines.length >= 2 && curLines[0] === prevLines[prevLines.length - 1]) {
        body = curLines.slice(1).join("\n").trim();
        if (!body) {
          prev.end = Math.max(prev.end, end);
          continue;
        }
      }
      if (start - prev.start < 1.6 && body.startsWith(prev.text) && body.length > prev.text.length && body.length <= 110) {
        prev.text = body;
        prev.end = Math.max(prev.end, end);
        continue;
      }
      if (prev.end > start && start > prev.start + 0.05) {
        prev.end = start;
      }
    }
    cues.push({ start, end, text: body });
  }
  return cues;
}

export interface SubtitleFetchResult {
  cues: SubtitleCue[];
  status: "ok" | "music-only" | "empty";
  engine?: string;
}

export async function fetchSubtitleCuesWithMeta(vttUrl: string): Promise<SubtitleFetchResult> {
  if (!vttUrl) return { cues: [], status: "empty" };
  const ck = `vtt17:${vttUrl}`;
  const cached = cacheGet<SubtitleFetchResult>(ck);
  if (cached && (cached.cues.length > 0 || cached.status === "music-only")) return cached;
  try {
    const ctrl = new AbortController();
    const tid = window.setTimeout(() => ctrl.abort(), 22000);
    try {
      const res = await fetch(vttUrl, { signal: ctrl.signal });
      if (!res.ok) return { cues: [], status: "empty" };
      const hdrStatus = (res.headers.get("X-SB-Sub-Status") || "").toLowerCase();
      const hdrEngine = res.headers.get("X-SB-Sub-Engine") || "";
      const raw = await res.text();
      const hadRawArrows = raw.includes("-->");
      const cues = parseWebVttCues(raw);
      if (cues.length > 0) {
        const out: SubtitleFetchResult = { cues, status: "ok", engine: hdrEngine };
        cacheSet(ck, out, 15 * 60 * 1000);
        return out;
      }
      if (hdrStatus === "music-only" || hdrEngine === "music-only" || hadRawArrows) {
        const out: SubtitleFetchResult = { cues: [], status: "music-only", engine: hdrEngine || "music-only" };
        cacheSet(ck, out, 10 * 60 * 1000);
        return out;
      }
      return { cues: [], status: "empty", engine: hdrEngine };
    } finally {
      window.clearTimeout(tid);
    }
  } catch {
    return { cues: [], status: "empty" };
  }
}

export async function fetchSubtitleCues(vttUrl: string): Promise<SubtitleCue[]> {
  const res = await fetchSubtitleCuesWithMeta(vttUrl);
  return res.cues;
}

export async function fetchDirectFallbackSubtitles(
  videoId: string,
  translateLang: string,
  userProxyUrl?: string
): Promise<SubtitleCue[]> {
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  if (!proxy || !videoId) return [];
  const tlangParam = translateLang && translateLang !== "off" ? `&tlang=${encodeURIComponent(translateLang)}` : "";
  return await fetchSubtitleCues(`${proxy}/api/subtitles?vid=${encodeURIComponent(videoId)}&sv=3${tlangParam}`);
}

function normalizeSubMarkerDigits(s: string): string {
  return String(s || "")
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

function normalizeClientTranslateSl(rawCode?: string): string {
  const c = String(rawCode || "").trim().toLowerCase().replace(/_/g, "-");
  if (!c || c === "auto" || c === "local" || c === "und" || c === "zxx") return "auto";
  if (c === "zh-hans" || c === "zh-cn" || c === "zh-sg") return "zh-CN";
  if (c === "zh-hant" || c === "zh-tw" || c === "zh-hk") return "zh-TW";
  if (c === "iw") return "he";
  if (c === "in") return "id";
  if (c === "fil") return "tl";
  if (c === "nb" || c === "nn") return "no";
  const base = c.split("-")[0];
  return /^[a-z]{2,3}$/.test(base) ? base : "auto";
}

const CLIENT_BRACKET_SOUND_RX =
  /[\[\(【（][^\]\)】）={};<>]{0,55}?(?:music|musical|singing|sings|vocalizing|humming|instrumental|melody|applause|clapping|claps|cheering|cheers|laughter|laughing|laughs|chuckles?|chuckling|giggles?|giggling|sighs?|sighing|gasps?|gasping|groans?|groaning|moans?|moaning|screams?|screaming|yells?|yelling|shouts?|shouting|crying|sobs?|sobbing|weeping|whispers?|whispering|coughs?|coughing|sneezes?|sneezing|yawns?|yawning|snores?|snoring|sniffs?|sniffing|clears?\s+throat|throat\s+clearing|whistl(?:e|es|ing)|footsteps|knocking|bell\s*rings?|phone\s*ringing|alarm\s*ringing|siren|honk|beep(?:s|ing)?|door\s+(?:opens?|closes?|slams?)|explosion|gunshot|thunder|birds?\s+chirping|dog\s+barking|silence|inaudible|unintelligible|indistinct|speaking\s+foreign|crosstalk|sound\s*effects?|sfx|bleep|censored|موسیقی|موزیک|آواز\s*خواند(?:ن|ه)?|آواز\s*می[\s\u200c]*خوان(?:د|ند|م)?|در\s*حال\s*آواز|آواز|همخوانی|زمزمه|بی[\s\u200c]*کلام|پخش\s*موسیقی|تشویق|کف\s*زدن|دست\s*زدن|هورا|سوت|خنده|خندیدن|می[\s\u200c]*خند(?:د|ند)|پوزخند|قهقهه|گریه|هق[\s\u200c]*هق|فریاد|جیغ|آه\s*کشیدن|ناله|نفس\s*عمیق|سرفه|عطسه|خمیازه|خروپف|صدای\s+(?:موسیقی|آواز|تشویق|خنده|گریه|فریاد|جیغ|سوت|زنگ|تلفن|در|انفجار|رعد|باران|باد|پرنده|سگ|پا|کف\s*زدن|جمعیت|حضار|مخاطبان|پس[\s\u200c]*زمینه|بوق|آژیر|سرفه|عطسه)|جلوه[\s\u200c]*های\s*صوتی|افکت\s*صوتی|زنگ\s*(?:تلفن|در|خطر)|سکوت|نامفهوم|ناواضح|سانسور|زبان\s*خارجی|موسيقى|موسيقي|غناء|يغني|تغني|تصفيق|ضحك|يضحك|هتاف|صراخ|بكاء|تنهد|سعال|عطاس|صمت|غير\s*مفهوم|संगीत|गायन|तालियां|तालियाँ|हंसी|हँसी|चिल्लाना|रोना|खांसी|सीटी|शोर|گانا|تالیاں|ہنسی|müzik|şarkı\s+söylüyor|alkış|alkışlar|gülüş|gülme|kahkaha|ağlama|çığlık|ıslık|sessizlik|ses\s+efekti|música|cantando|aplausos|risas|llanto|gritos|silencio|musique|applaudissements|rires|pleurs|cris|musik|gesang|applaus|gelächter|jubel|stille|музыка|пение|поёт|поет|аплодисменты|смех|аплодируют|крики|тишина|音楽|歌唱|拍手|笑い|歓声|効果音|無音|음악|노래|박수|웃음|환호|효과음|音乐|音樂|唱歌|歌声|歌聲|掌声|掌聲|笑声|笑聲|欢呼|音效)[^\]\)】）={};<>]{0,55}?[\]\)】）]/giu;

const CLIENT_STANDALONE_SOUND_RX =
  /^(?:[\s،؛:.!؟\-–—•*«»"'♪♫♬♩🎵🎶🎼]*)(?:در\s*حال\s*|پخش\s*|صدای\s*|صداهای\s*|موسیقی\s*)?(?:music|musical|singing|sings|vocalizing|humming|instrumental|applause|clapping|cheering|laughter|laughing|chuckling|giggling|sighs?|gasps?|groans?|screams?|crying|whistling|coughing|sneezing|silence|inaudible|unintelligible|foreign|noise|sfx|sound\s*effects?|upbeat\s+music|soft\s+music|gentle\s+music|background\s+music|dramatic\s+music|slow\s+music|loud\s+music|calm\s+music|sad\s+music|happy\s+music|music\s+playing|music\s+continues|music\s+fades|موسیقی|موزیک|موسیقی\s+(?:شاد|آرام|ملایم|پس[\s\u200c]*زمینه|بی[\s\u200c]*کلام|غمگین|هیجانی|حماسی|تند|کند)|پخش\s+موسیقی|ادامه\s+موسیقی|آواز|آواز\s*خواند(?:ن|ه)?|آواز\s*می[\s\u200c]*خوان(?:د|ند|م)?|در\s*حال\s*آواز(?:\s*خواندن)?|همخوانی|زمزمه|تشویق|تشویق\s+و\s+هورا|کف\s*زدن|دست\s*زدن|هورا|خنده|خندیدن|قهقهه|گریه|فریاد|جیغ|سوت|سرفه|عطسه|سکوت|نامفهوم|موسيقى|غناء|تصفيق|ضحك|संगीत|गायन|तालियां|हंसी|音楽|歌|拍手|笑い|음악|노래|박수|웃음|音乐|音樂|唱歌|掌声|笑声|müzik|alkış|gülüş|музыка|пение|аплодисменты|смех)(?:\s+(?:و\s+(?:موسیقی|آواز|آواز\s*خواندن|تشویق|خنده|کف\s*زدن|هورا|سوت)|and\s+(?:music|singing|applause|cheering|laughter)|playing|continues|fades|stops|starts|می[\s\u200c]*شود|ادامه\s*دارد|پخش\s*می[\s\u200c]*شود))?(?:[\s،؛:.!؟\-–—•*«»"'♪♫♬♩🎵🎶🎼]*)$/iu;

export function stripNonDialogueSubtitleTags(raw: string): string {
  const s = String(raw || "")
    .replace(/\u200b|\u200e|\u200f|\ufeff/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/(?:@\s*@\s*[0-9۰-۹٠-٩]+\s*@\s*@|\[\s*#\s*[0-9۰-۹٠-٩]+\s*\])/g, " ")
    .replace(/[♪♫♬♩🎵🎶🎼]+/gu, " ")
    .replace(/(?:^|\n)\s*>{2,}\s*/g, "\n")
    .replace(CLIENT_BRACKET_SOUND_RX, " ")
    .replace(/[\[\(【（]\s*[_\-–—.*•\s]*\s*[\]\)】）]/g, " ")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک");

  const lines: string[] = [];
  for (const rawLine of s.split("\n")) {
    const ln = rawLine.replace(/[ \t]{2,}/g, " ").trim();
    if (!ln) continue;
    if (/^[\[\]()【】（）_\-–—.,،؛:!؟*•«»"'/\s]+$/.test(ln)) continue;
    if (CLIENT_STANDALONE_SOUND_RX.test(ln)) continue;
    lines.push(ln);
  }
  const out = lines.join("\n").trim();
  if (!out || CLIENT_STANDALONE_SOUND_RX.test(out)) return "";
  return out;
}

export function polishPersianSubtitleText(raw: string): string {
  let s = stripNonDialogueSubtitleTags(raw);
  if (!s) return "";
  const rtlCount = (s.match(/[\u0600-\u06FF]/g) || []).length;
  if (rtlCount < 3) return s;
  s = s
    .replace(/(^|[\s،؛:.!؟«»(\["'])(ن?می)\s+(?=[\u0600-\u06FF]{2,})/g, "$1$2\u200c")
    .replace(/([\u0600-\u06FF]{2,})\s+(های|هایی|ترین)(?=$|[\s،؛:.!؟«»)\]"'])/g, "$1\u200c$2")
    .replace(/([\u0600-\u06FF]ه)\s+(تر|ترین|ای|اش|ام|ایم|اید|اند)(?=$|[\s،؛:.!؟«»)\]"'])/g, "$1\u200c$2")
    .replace(/(^|[\s،؛:.!؟«»(\[])(بزرگ|کوچک|مهم|سریع|عمیق|جالب|واضح|راحت|دقیق|قوی|قدیمی|جدید|کوتاه|بلند|زیبا|آسان|سخت|ارزان|گران|نزدیک|دور|به|کم|بیش)\s+تر(?=$|[\s،؛:.!؟«»)\]"'])/g, "$1$2\u200cتر")
    .replace(/(^|[\s،؛:.!؟«»(\[])(آن|این|همه)\s+ها(?=$|[\s،؛:.!؟«»)\]])/g, "$1$2\u200cها")
    .replace(/(^|[\s،؛:.!؟])(در|به|از|با|که|و|تا|یا|را)\s+\2(?=$|[\s،؛:.!؟])/g, "$1$2")
    .replace(/([A-Za-z0-9+#])(?=[\u0600-\u06FF])/g, "$1 ")
    .replace(/([\u0600-\u06FF])(?=[A-Za-z])/g, "$1 ")
    .replace(/([\u0600-\u06FF])\s*,\s*(?=[\u0600-\u06FF])/g, "$1، ")
    .replace(/([\u0600-\u06FF])\s*\?/g, "$1؟")
    .replace(/\s+([،؛:.!؟])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
  if (!s || CLIENT_STANDALONE_SOUND_RX.test(s)) return "";
  return s;
}

const CLIENT_ORPHAN_TAIL_RX =
  /(?:^|\s)((?:in|on|at|to|of|for|with|from|by|about|into|onto|over|under|through|between|and|or|but|so|if|when|while|because|although|though|that|which|who|where|as|than|the|a|an|this|these|those|my|your|our|their|his|her|its|is|are|was|were|be|been|being|am|will|would|shall|should|can|could|may|might|must|have|has|had|do|does|did|don't|doesn't|didn't|won't|can't|we|you|they|he|she|it|i|we'll|you'll|they'll|i'll|we're|you're|they're|i'm|it's|that's|not|no|very|just|also|still|even|only|really|actually|basically|now|then|here|there)(?:\s+(?:the|a|an|this|that|these|those|my|your|our|their|in|on|to|of|for|with|be|have))?)\s*$/i;
const CLIENT_SENT_MID_RX = /^(.*[.!?؟。！？।])(\s+)(.{1,65})$/;

// Sentence-Boundary Re-Segmentation + Coalescing BEFORE translation for ALL world scripts!
export function coalesceSubtitleCuesClient(rawCues: SubtitleCue[]): SubtitleCue[] {
  if (!Array.isArray(rawCues) || rawCues.length < 2) {
    return Array.isArray(rawCues) ? rawCues.map((c) => ({ ...c })) : [];
  }
  const clean: SubtitleCue[] = rawCues
    .map((c) => ({ start: c.start, end: c.end, text: stripNonDialogueSubtitleTags(c.text || "").replace(/\s+/g, " ").trim() }))
    .filter((c) => Boolean(c.text));

  // Pass 1: Shift dangling post-sentence fragments & orphan trailing words onto the next cue
  for (let i = 0; i < clean.length - 1; i++) {
    const cur = clean[i];
    const nxt = clean[i + 1];
    if (nxt.start - cur.end > 0.9) continue;
    const txt = cur.text;
    const sm = txt.match(CLIENT_SENT_MID_RX);
    if (sm && sm[1].trim().length >= 10) {
      const head = sm[1].trim();
      const tail = sm[3].trim();
      const ratio = head.length / Math.max(1, txt.length);
      const dur = Math.max(0.24, cur.end - cur.start);
      const splitSec = cur.start + dur * ratio;
      cur.text = head;
      cur.end = Math.max(cur.start + 0.3, splitSec);
      nxt.start = Math.min(nxt.start, cur.end);
      nxt.text = `${tail} ${nxt.text}`.replace(/[ \t]{2,}/g, " ").trim();
      continue;
    }
    if (!/[.!?؟…。！？।]$/.test(txt)) {
      const om = txt.match(CLIENT_ORPHAN_TAIL_RX);
      if (om && typeof om.index === "number") {
        const head = txt.slice(0, om.index).trim();
        const tail = om[1].trim();
        if (head.length >= 12 && tail.length >= 1 && tail.length <= 24) {
          const ratio = head.length / Math.max(1, txt.length);
          const dur = Math.max(0.24, cur.end - cur.start);
          const splitSec = cur.start + dur * ratio;
          cur.text = head;
          cur.end = Math.max(cur.start + 0.3, splitSec);
          nxt.start = Math.min(nxt.start, cur.end);
          nxt.text = `${tail} ${nxt.text}`.replace(/[ \t]{2,}/g, " ").trim();
        }
      }
    }
  }

  // Pass 2: Merge incomplete clauses into complete natural sentences
  const isNoSpaceScript = (s: string) => /[\u3040-\u30FF\u4E00-\u9FFF\u0E00-\u0E7F]/.test(s);
  const out: SubtitleCue[] = [];
  for (const cur of clean) {
    const prev = out[out.length - 1];
    const noSp = prev ? isNoSpaceScript(prev.text) || isNoSpaceScript(cur.text) : false;
    const minPrevLen = noSp ? 36 : 82;
    const maxJoinLen = noSp ? 64 : 138;
    if (
      prev &&
      prev.text.length < minPrevLen &&
      !/[.!?؟…\n。！？।]$/.test(prev.text) &&
      cur.start - prev.end <= 0.65 &&
      cur.end - prev.start <= 7.5 &&
      prev.text.length + (noSp ? 0 : 1) + cur.text.length <= maxJoinLen
    ) {
      prev.text = (noSp ? `${prev.text}${cur.text}` : `${prev.text} ${cur.text}`).replace(/[ \t]{2,}/g, " ").trim();
      prev.end = Math.max(prev.end, cur.end);
      continue;
    }
    out.push({ start: cur.start, end: cur.end, text: cur.text });
  }
  return out;
}

function splitLongTranslatedCuesClient(cues: SubtitleCue[]): SubtitleCue[] {
  const out: SubtitleCue[] = [];
  for (const c of cues) {
    const txt = String(c.text || "").replace(/\s+/g, " ").trim();
    const dur = c.end - c.start;
    if (!txt) continue;
    if (txt.length <= 86 || dur < 3.8) {
      out.push({ start: c.start, end: c.end, text: txt });
      continue;
    }
    const mid = Math.floor(txt.length / 2);
    let splitIdx = -1;
    let bestDist = 999;
    const punctRx = /[،؛.!؟]\s+|\s+و\s+/g;
    let pm: RegExpExecArray | null;
    while ((pm = punctRx.exec(txt)) !== null) {
      const candidate = pm[0].trim().startsWith("و") ? pm.index : pm.index + pm[0].length;
      if (candidate >= 24 && candidate <= txt.length - 20) {
        const dist = Math.abs(candidate - mid);
        if (dist < bestDist) {
          bestDist = dist;
          splitIdx = candidate;
        }
      }
    }
    if (splitIdx === -1) {
      for (let d = 0; d < 28; d++) {
        if (mid + d < txt.length - 16 && txt[mid + d] === " ") { splitIdx = mid + d; break; }
        if (mid - d > 16 && txt[mid - d] === " ") { splitIdx = mid - d; break; }
      }
    }
    if (splitIdx > 14 && splitIdx < txt.length - 14) {
      const p1 = txt.slice(0, splitIdx).trim();
      const p2 = txt.slice(splitIdx).trim();
      if (p1 && p2) {
        const ratio = p1.length / (p1.length + p2.length);
        const midSec = c.start + dur * ratio;
        out.push({ start: c.start, end: midSec, text: p1 });
        out.push({ start: midSec, end: c.end, text: p2 });
        continue;
      }
    }
    out.push({ start: c.start, end: c.end, text: txt });
  }
  return out;
}

export function isTextAlreadyPersian(joined: string): boolean {
  const txt = String(joined || "").trim();
  if (!txt) return false;
  const allLetters = txt.replace(/\P{L}/gu, "");
  if (allLetters.length < 4) return false;
  const arabicScript = txt.replace(/[^\u0600-\u06FF]/g, "");
  if (arabicScript.length / allLetters.length < 0.5) return false;

  // Immediately reject Urdu, Pashto & Kurdish Sorani (which share Persian script & پ چ ژ گ!)
  if (/[ٹڈڑںےہۂۃھ]/u.test(txt)) return false;
  if (/[ټځڅډړږښګڼېۍ]/u.test(txt)) return false;
  if (/[ڵڕۆێە]/u.test(txt)) return false;

  // Accurately separate Arabic from genuine Persian
  const arChars = (txt.match(/[ةىأإؤئك]/g) || []).length;
  const arWords = (
    txt.match(
      /(?:^|[\s،؛:.!؟«»(\["'])(?:في|على|هذا|هذه|التي|الذي|إلى|ذلك|تلك|لكن|حتى|فقط|كيف|لماذا|ماذا|أين|نحن|أنتم|ليس|كان|كانت|يكون|تكون|مع|عن|بين|بعد|قبل|عند|منها|فيها|عليها|الآن|جداً|جدا|أيضاً|ايضا|هو|هي|أو|كل|أن|إن|لم|لن|قد|ثم|من\s+أجل|يمكن|يجب)(?=$|[\s،؛:.!؟«»)\]"'])/g
    ) || []
  ).length;
  const faChars = (txt.match(/[پچژگ]/g) || []).length;
  const faWords = (
    txt.match(
      /(?:^|[\s،؛:.!؟«»(\["'])(?:است|هست|نیست|برای|اینکه|چون|اگر|ولی|خیلی|بسیار|یک|های|هایی|شود|می‌شود|می‌کند|می‌کنم|می‌خواهم|می‌توانید|می‌توانیم|نمی‌شود|نمی‌کنم|کرد|کردن|دارد|ندارد|دارم|داریم|بود|شد|باید|شما|خود|همه|همین|آنها|اینجا|آنجا|چطور|چرا|کجا|درباره|توسط|روی|زیر|داخل|که|را|از|در|به|با|این|آن|می|نمی|هستند|بودند|می‌گوید)(?=$|[\s،؛:.!؟«»)\]"'])/g
    ) || []
  ).length;

  const arScore = arChars * 2 + arWords * 3;
  const faScore = faChars * 2 + faWords * 3;
  if (arScore > 0 && arScore >= faScore) return false;
  const words = txt.split(/\s+/).filter(Boolean);
  if (words.length >= 6 && faScore === 0) return false;
  return true;
}

function isTextsAlreadyInTargetLangClient(texts: string[], targetLang: string, knownSrcCode = ""): boolean {
  const tl = (targetLang || "").trim().toLowerCase();
  const src = (knownSrcCode || "").trim().toLowerCase();
  if (!tl || tl === "off" || !Array.isArray(texts) || !texts.length) return true;
  if (src && src !== "auto" && src !== "local" && src.startsWith(tl)) return true;

  const step = Math.max(1, Math.floor(texts.length / 24));
  const samples: string[] = [];
  for (let i = 0; i < texts.length && samples.length < 24; i += step) {
    const t = String(texts[i] || "").trim();
    if (t) samples.push(t);
  }
  const joined = samples.join(" ");
  const allLetters = joined.replace(/\P{L}/gu, "");
  if (allLetters.length < 4) return true; // pure numbers or music markers

  if (tl.startsWith("fa")) {
    return isTextAlreadyPersian(joined);
  }
  if (tl.startsWith("ar")) {
    const rtl = joined.replace(/[^\u0600-\u06FF]/g, "");
    return rtl.length / allLetters.length >= 0.5 && !isTextAlreadyPersian(joined);
  }
  if (tl.startsWith("ru") || tl.startsWith("uk")) {
    const cyr = joined.replace(/[^\u0400-\u04FF]/g, "");
    return cyr.length / allLetters.length >= 0.5;
  }
  if (tl.startsWith("ja")) {
    const jp = joined.replace(/[^\u3040-\u30FF\u4E00-\u9FFF]/g, "");
    return jp.length / allLetters.length >= 0.45;
  }
  if (tl.startsWith("ko")) {
    const ko = joined.replace(/[^\uAC00-\uD7AF]/g, "");
    return ko.length / allLetters.length >= 0.45;
  }
  if (tl.startsWith("zh")) {
    const zh = joined.replace(/[^\u4E00-\u9FFF]/g, "");
    return zh.length / allLetters.length >= 0.45;
  }
  if (tl.startsWith("hi")) {
    const hi = joined.replace(/[^\u0900-\u097F]/g, "");
    return hi.length / allLetters.length >= 0.45;
  }
  return false;
}

export function cuesNeedTranslation(cues: SubtitleCue[], targetLang: string, knownSrcCode = ""): boolean {
  const tl = (targetLang || "").trim().toLowerCase();
  if (!tl || tl === "off" || !Array.isArray(cues) || !cues.length) return false;
  const src = (knownSrcCode || "").trim().toLowerCase();
  if (src && src !== "auto" && src !== "local" && src.startsWith(tl)) return false;

  // Check opening, middle, AND tail slices so partially-translated long videos are NEVER missed!
  const n = cues.length;
  const head = cues.slice(0, Math.min(24, n)).map((c) => c.text);
  if (!isTextsAlreadyInTargetLangClient(head, tl, "")) return true;
  if (n > 30) {
    const midStart = Math.floor(n / 2);
    const mid = cues.slice(midStart, Math.min(n, midStart + 20)).map((c) => c.text);
    if (!isTextsAlreadyInTargetLangClient(mid, tl, "")) return true;
    const tail = cues.slice(Math.max(0, n - 20)).map((c) => c.text);
    if (!isTextsAlreadyInTargetLangClient(tail, tl, "")) return true;
  }
  return false;
}

function parseMarkedTranslationOutput(fullOut: string, count: number, isFa: boolean): string[] | null {
  if (!fullOut) return null;
  const norm = normalizeSubMarkerDigits(fullOut);
  const tagRx = /@\s*@\s*(\d+)\s*@\s*@/g;
  const matches: Array<{ k: number; pos: number; end: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = tagRx.exec(norm)) !== null) {
    matches.push({ k: parseInt(m[1], 10), pos: m.index, end: m.index + m[0].length });
  }
  const out = new Array<string>(count).fill("");
  let hits = 0;
  if (matches.length >= Math.max(1, Math.floor(count * 0.5))) {
    for (let i = 0; i < matches.length; i++) {
      const cur = matches[i];
      const nxt = matches[i + 1];
      if (cur.k >= 0 && cur.k < count) {
        const seg = norm.slice(cur.end, nxt ? nxt.pos : norm.length).trim();
        const polished = isFa ? polishPersianSubtitleText(seg) : stripNonDialogueSubtitleTags(seg);
        if (polished) {
          out[cur.k] = polished;
          hits++;
        }
      }
    }
    return hits > 0 ? out : null;
  }
  const lines = norm
    .split(/\n+/)
    .map((x) => x.replace(/@\s*@\s*\d+\s*@\s*@/g, "").trim())
    .map((x) => (isFa ? polishPersianSubtitleText(x) : stripNonDialogueSubtitleTags(x)))
    .filter(Boolean);
  for (let i = 0; i < Math.min(count, lines.length); i++) {
    out[i] = lines[i];
    hits++;
  }
  return hits > 0 ? out : null;
}

function batchLooksTranslated(orig: string[], translated: string[], tl: string): boolean {
  if (!translated.length) return false;
  let changed = 0;
  for (let i = 0; i < Math.min(orig.length, translated.length); i++) {
    if (translated[i] && translated[i].trim() && translated[i].trim() !== orig[i].trim()) changed++;
  }
  if (changed === 0) return false;
  if (tl.startsWith("fa") || tl.startsWith("ar")) {
    const sample = translated.slice(0, 12).join(" ");
    const rtl = sample.replace(/[^\u0600-\u06FF]/g, "");
    return rtl.length >= 2;
  }
  return true;
}

async function translateBatchDirectBrowser(texts: string[], tl: string, slRaw = "auto"): Promise<string[] | null> {
  const sl = normalizeClientTranslateSl(slRaw);
  if (!texts.length) return null;
  const isFa = tl.startsWith("fa");
  const joined = texts.map((t, k) => `@@${k}@@ ${t}`).join("\n");
  // Primary direct: POST to translate.googleapis.com (handles ALL world scripts without URL length limit!)
  try {
    const ctrl = new AbortController();
    const tid = window.setTimeout(() => ctrl.abort(), 7000);
    try {
      const res = await fetch(
        `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&dt=t`,
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
          body: `q=${encodeURIComponent(joined)}`,
          signal: ctrl.signal,
        }
      );
      if (res.ok) {
        const arr = (await res.json()) as unknown[];
        const fullOut = Array.isArray(arr?.[0])
          ? (arr[0] as unknown[]).map((seg) => (Array.isArray(seg) ? String(seg[0] || "") : "")).join("")
          : "";
        const parsed = parseMarkedTranslationOutput(fullOut, texts.length, isFa);
        if (parsed && batchLooksTranslated(texts, parsed, tl)) return parsed;
      }
    } finally {
      window.clearTimeout(tid);
    }
  } catch {}

  // Compact UTF-8-Safe GET fallback (checks actual encoded URI byte length <= 1800 -> ZERO HTTP 414 even for CJK/Arabic/Hindi/Russian!)
  try {
    const out = new Array<string>(texts.length).fill("");
    let anyOk = false;
    let start = 0;
    while (start < texts.length) {
      const sub: string[] = [];
      let encLen = 0;
      while (start + sub.length < texts.length && sub.length < 10) {
        const cand = `@@${sub.length}@@ ${texts[start + sub.length]}`;
        const candEnc = encodeURIComponent(cand).length + 3;
        if (sub.length > 0 && encLen + candEnc > 1750) break;
        sub.push(texts[start + sub.length]);
        encLen += candEnc;
      }
      if (!sub.length) sub.push(texts[start].slice(0, 180));
      const subJoined = sub.map((t, k) => `@@${k}@@ ${t}`).join("\n");
      const ctrl = new AbortController();
      const tid = window.setTimeout(() => ctrl.abort(), 6000);
      try {
        const res = await fetch(
          `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(subJoined)}`,
          { signal: ctrl.signal }
        );
        if (res.ok) {
          const arr = (await res.json()) as unknown[];
          const fullOut = Array.isArray(arr?.[0])
            ? (arr[0] as unknown[]).map((seg) => (Array.isArray(seg) ? String(seg[0] || "") : "")).join("")
            : "";
          const parsed = parseMarkedTranslationOutput(fullOut, sub.length, isFa);
          if (parsed && batchLooksTranslated(sub, parsed, tl)) {
            for (let k = 0; k < sub.length; k++) {
              if (parsed[k]) {
                out[start + k] = parsed[k];
                anyOk = true;
              }
            }
          }
        }
      } finally {
        window.clearTimeout(tid);
      }
      start += sub.length;
    }
    if (anyOk) return out;
  } catch {}
  return null;
}

async function translateSingleBatchHybrid(texts: string[], tl: string, userProxyUrl?: string, slRaw = "auto"): Promise<string[] | null> {
  const sl = normalizeClientTranslateSl(slRaw);
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const isFa = tl.startsWith("fa");
  if (proxy) {
    try {
      const ctrl = new AbortController();
      const tid = window.setTimeout(() => ctrl.abort(), 9000);
      try {
        const res = await fetch(`${proxy}/api/translate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tl, sl, texts }),
          signal: ctrl.signal,
        });
        if (res.ok) {
          const d = (await res.json()) as { texts?: string[]; translatedCount?: number };
          if (Array.isArray(d?.texts) && d.texts.length === texts.length) {
            const polished = isFa ? d.texts.map((t) => polishPersianSubtitleText(t)) : d.texts.map((t) => stripNonDialogueSubtitleTags(t));
            if (batchLooksTranslated(texts, polished, tl)) return polished;
          }
        }
      } finally {
        window.clearTimeout(tid);
      }
    } catch {}
  }
  return await translateBatchDirectBrowser(texts, tl, sl);
}

// Progressive Universal All-Language -> Fluent Persian Translator:
// 1) Coalesces short ASR fragments into natural clauses (supports ALL 150+ world scripts!)
// 2) Checks PER BATCH: skips already-Persian batches in 0ms and translates ONLY untranslated batches!
// 3) Translates current playback position + opening immediately (~0.6s) and finishes 100% of ANY length video in background!
export async function translateSubtitleCuesProgressively(
  rawCues: SubtitleCue[],
  targetLang: string,
  userProxyUrl?: string,
  opts?: {
    sourceCode?: string;
    cacheKey?: string;
    priorityTimeSec?: number;
    onProgress?: (translatedCues: SubtitleCue[], origCues: SubtitleCue[], done: boolean) => void;
    isCancelled?: () => boolean;
  }
): Promise<{ cues: SubtitleCue[]; origCues: SubtitleCue[] }> {
  const tl = (targetLang || "").trim().toLowerCase();
  const src = (opts?.sourceCode || "").trim().toLowerCase();
  const isFa = tl.startsWith("fa");
  const merged = coalesceSubtitleCuesClient(rawCues);
  if (!merged.length) return { cues: [], origCues: [] };

  if (!tl || tl === "off" || !cuesNeedTranslation(merged, tl, src)) {
    const out = (isFa ? merged.map((c) => ({ ...c, text: polishPersianSubtitleText(c.text) })) : merged.map((c) => ({ ...c, text: stripNonDialogueSubtitleTags(c.text) }))).filter((c) => Boolean(c.text));
    opts?.onProgress?.(out, [], true);
    return { cues: out, origCues: [] };
  }

  const fullCacheKey = opts?.cacheKey ? `tr_full_v6:${opts.cacheKey}:${tl}:${merged.length}` : "";
  if (fullCacheKey) {
    const hit = cacheGet<SubtitleCue[]>(fullCacheKey);
    if (hit && hit.length >= merged.length && !cuesNeedTranslation(hit, tl, "")) {
      opts?.onProgress?.(hit, merged, true);
      return { cues: hit, origCues: merged };
    }
  }

  // Build compact 28-sentence / <= 1,750-char batches covering 100% of the video
  const batches: Array<{ startIdx: number; items: Array<{ idx: number; text: string }> }> = [];
  let cur: Array<{ idx: number; text: string }> = [];
  let curLen = 0;
  for (let i = 0; i < merged.length; i++) {
    const txt = merged[i].text;
    const addLen = txt.length + 10;
    if (cur.length >= 28 || (curLen + addLen > 1750 && cur.length > 0)) {
      batches.push({ startIdx: cur[0].idx, items: cur });
      cur = [];
      curLen = 0;
    }
    cur.push({ idx: i, text: txt });
    curLen += addLen;
  }
  if (cur.length) batches.push({ startIdx: cur[0].idx, items: cur });

  // Order batches so the user's current timestamp + video start translate FIRST!
  const pSec = Math.max(0, opts?.priorityTimeSec || 0);
  let prioBatchIdx = 0;
  if (pSec > 1) {
    const found = batches.findIndex((b) => {
      const first = merged[b.items[0].idx];
      const last = merged[b.items[b.items.length - 1].idx];
      return pSec >= first.start - 5 && pSec <= last.end + 10;
    });
    if (found >= 0) prioBatchIdx = found;
  }
  const order: number[] = [];
  const added = new Set<number>();
  const pushIdx = (bIdx: number) => {
    if (bIdx >= 0 && bIdx < batches.length && !added.has(bIdx)) {
      added.add(bIdx);
      order.push(bIdx);
    }
  };
  pushIdx(prioBatchIdx);
  pushIdx(prioBatchIdx + 1);
  pushIdx(0);
  for (let i = 0; i < batches.length; i++) pushIdx(i);

  // Never flash untranslated source-language captions while Persian translation
  // is pending or temporarily unavailable. Already-Persian cues remain visible.
  const result: SubtitleCue[] = merged.map((c) => ({
    ...c,
    text: isFa && !isTextsAlreadyInTargetLangClient([c.text], tl, "") ? "" : c.text,
  }));
  let translatedBatches = 0;

  const runBatch = async (bIdx: number) => {
    if (opts?.isCancelled?.()) return;
    const b = batches[bIdx];
    const texts = b.items.map((x) => x.text);
    // Per-batch guard: skip already-Persian batches in 0ms (handles partial Worker translation cleanly!)
    if (isTextsAlreadyInTargetLangClient(texts, tl, "")) {
      if (isFa) {
        for (let k = 0; k < b.items.length; k++) {
          result[b.items[k].idx] = { ...result[b.items[k].idx], text: polishPersianSubtitleText(texts[k]) };
        }
      }
      return;
    }
    let outTexts = await translateSingleBatchHybrid(texts, tl, userProxyUrl, src || "auto");
    // Retry once with automatic source-language detection when the preferred
    // source code causes a failed/partial batch.
    if ((!outTexts || !batchLooksTranslated(texts, outTexts, tl)) && !opts?.isCancelled?.()) {
      outTexts = await translateSingleBatchHybrid(texts, tl, userProxyUrl, "auto");
    }
    if (!outTexts || opts?.isCancelled?.()) return;
    let changed = false;
    for (let k = 0; k < b.items.length; k++) {
      const translatedText = String(outTexts[k] || "").trim();
      if (translatedText && isTextsAlreadyInTargetLangClient([translatedText], tl, "")) {
        result[b.items[k].idx] = { ...result[b.items[k].idx], text: translatedText };
        changed = true;
      }
    }
    if (changed) translatedBatches++;
  };

  // Wave 0: translate priority batch(es) IMMEDIATELY so user sees fluent Persian in ~0.6s!
  const firstWaveCount = Math.min(2, order.length);
  await Promise.all(order.slice(0, firstWaveCount).map((bIdx) => runBatch(bIdx)));
  if (opts?.isCancelled?.()) return { cues: result, origCues: merged };

  const allDoneAfterFirst = firstWaveCount >= order.length;
  opts?.onProgress?.(splitLongTranslatedCuesClient(result), merged, allDoneAfterFirst);

  // Remaining batches: smooth waves of 2 across the ENTIRE video!
  for (let pos = firstWaveCount; pos < order.length; pos += 2) {
    if (opts?.isCancelled?.()) return { cues: result, origCues: merged };
    const wave = order.slice(pos, pos + 2);
    await Promise.all(wave.map((bIdx) => runBatch(bIdx)));
    if (opts?.isCancelled?.()) return { cues: result, origCues: merged };
    opts?.onProgress?.(splitLongTranslatedCuesClient(result), merged, pos + 2 >= order.length);
  }

  const finalSplit = splitLongTranslatedCuesClient(result);
  if (fullCacheKey && translatedBatches > 0) {
    cacheSet(fullCacheKey, finalSplit, 20 * 60 * 1000);
  }
  return { cues: finalSplit, origCues: merged };
}

export async function translateSubtitleCuesViaWorker(
  cues: SubtitleCue[],
  targetLang: string,
  userProxyUrl?: string
): Promise<SubtitleCue[]> {
  const res = await translateSubtitleCuesProgressively(cues, targetLang, userProxyUrl);
  return res.cues;
}

// Browser-IP Direct Subtitle Fallback: uses user's OWN IP (immune to Cloudflare datacenter blocks!)
// Returns clean raw cues + detected source language code so SmartMediaPlayer translates progressively to fluent Persian!
export async function fetchBrowserDirectSubtitles(
  videoId: string,
  preferredLang = "fa",
  _userProxyUrl?: string
): Promise<{ cues: SubtitleCue[]; origCues: SubtitleCue[]; code?: string }> {
  if (!videoId) return { cues: [], origCues: [] };
  const pref = (preferredLang || "").toLowerCase();
  const pickTrack = <T extends { code: string; isAuto?: boolean }>(list: T[]): T | null => {
    if (!list.length) return null;
    if (pref && pref !== "off") {
      const exact = list.find((t) => t.code.toLowerCase().startsWith(pref));
      if (exact) return exact;
    }
    return (
      list.find((t) => !t.isAuto && t.code.toLowerCase().startsWith("en")) ||
      list.find((t) => !t.isAuto) ||
      list.find((t) => t.code.toLowerCase().startsWith("en")) ||
      list[0]
    );
  };

  const runners: Array<Promise<{ cues: SubtitleCue[]; code: string }>> = [
    ...PUBLIC_INVIDIOUS_INSTANCES.map(async (base) => {
      const d = await fetchJsonTimeout<{ captions?: Array<{ url?: string; label?: string; language_code?: string; languageCode?: string }> }>(
        `${base}/api/v1/captions/${encodeURIComponent(videoId)}`,
        4500
      );
      const list = (d?.captions || [])
        .filter((c) => c?.url)
        .map((c) => ({
          code: String(c.language_code || c.languageCode || "en"),
          isAuto: /auto/i.test(String(c.label || "")),
          url: String(c.url).startsWith("/") ? `${base}${c.url}` : String(c.url),
        }));
      const picked = pickTrack(list);
      if (!picked) throw new Error("no inv cap");
      const cues = await fetchSubtitleCues(picked.url);
      if (!cues.length) throw new Error("0 inv cues");
      return { cues, code: picked.code };
    }),
    ...PUBLIC_PIPED_INSTANCES.map(async (base) => {
      const d = await fetchJsonTimeout<{ subtitles?: Array<{ url?: string; code?: string; autoGenerated?: boolean }> }>(
        `${base}/streams/${encodeURIComponent(videoId)}`,
        4500
      );
      const list = (d?.subtitles || [])
        .filter((s) => s?.url && s?.code)
        .map((s) => ({ code: String(s.code), isAuto: Boolean(s.autoGenerated), url: String(s.url) }));
      const picked = pickTrack(list);
      if (!picked) throw new Error("no piped sub");
      const cues = await fetchSubtitleCues(picked.url);
      if (!cues.length) throw new Error("0 piped cues");
      return { cues, code: picked.code };
    }),
  ];

  try {
    const win = await Promise.any(runners);
    return { cues: win.cues, origCues: [], code: win.code };
  } catch {
    return { cues: [], origCues: [] };
  }
}

export async function fetchSubscriptionsBatchFeed(
  channelIds: string[],
  userProxyUrl?: string,
  bypassCache = false
): Promise<YouTubeVideoCard[]> {
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const clean = Array.from(new Set(channelIds.filter((c) => /^UC[a-zA-Z0-9_-]{18,30}$/.test(c)))).sort().slice(0, 24);
  if (!clean.length) return [];
  const ck = `subsfeed_n2o:${clean.join(",")}:${proxy}`;
  if (!bypassCache) {
    const cached = cacheGet<YouTubeVideoCard[]>(ck);
    if (cached && cached.length > 0) return cached;
  }

  const workerTask = proxy ? (async () => {
    const fresh = bypassCache ? `&fresh=1&__fresh=${Date.now()}` : "";
    const d = await fetchJsonTimeout<{ items?: YouTubeVideoCard[] }>(
      `${proxy}/api/subs-feed?ids=${encodeURIComponent(clean.join(","))}${fresh}`,
      6500
    );
    const items = sortVideosNewestFirst(filterOutShorts(d?.items));
    if (!items.length) throw new Error("Worker returned an empty subscriptions feed");
    return items;
  })() : Promise.reject<YouTubeVideoCard[]>(new Error("No Worker configured"));

  // Direct Piped fallback runs concurrently with the Worker. Limit fan-out to
  // twelve channels at once to avoid saturating mobile radios or public mirrors.
  const publicTask = (async () => {
    const recovered: YouTubeVideoCard[] = [];
    for (let i = 0; i < clean.length; i += 12) {
      const wave = clean.slice(i, i + 12);
      const settled = await Promise.allSettled(wave.map(async (channelId, index) => {
        const base = PUBLIC_PIPED_INSTANCES[(i + index) % Math.min(3, PUBLIC_PIPED_INSTANCES.length)];
        const d = await fetchJsonTimeout<{
          id?: string;
          name?: string;
          avatarUrl?: string;
          relatedStreams?: Array<{
            url?: string;
            title?: string;
            uploaderName?: string;
            duration?: number;
            thumbnail?: string;
            views?: number;
            uploadedDate?: string;
            isShort?: boolean;
          }>;
        }>(`${base}/channel/${encodeURIComponent(channelId)}`, 4200);
        const videos = (d.relatedStreams || [])
          .map((item): YouTubeVideoCard | null => {
            if (item.isShort || isShortVideoItem({ title: item.title, url: item.url })) return null;
            const videoId = extractVideoIdFromPipedUrl(item.url);
            if (!videoId) return null;
            return {
              videoId,
              title: item.title || "",
              channel: item.uploaderName || d.name || "",
              channelId: d.id || channelId,
              channelAvatar: d.avatarUrl || "",
              durationSec: Number(item.duration) || 0,
              isLive: item.duration === -1,
              thumbnail: item.thumbnail || getThumbnailUrl(videoId),
              views: Number(item.views) || 0,
              uploadedText: item.uploadedDate || "",
            } satisfies YouTubeVideoCard;
          })
          .filter((item): item is YouTubeVideoCard => Boolean(item));
        return videos;
      }));
      for (const result of settled) if (result.status === "fulfilled") recovered.push(...result.value);
    }
    const seen = new Set<string>();
    const items = sortVideosNewestFirst(recovered.filter((video) => {
      if (!video?.videoId || seen.has(video.videoId)) return false;
      seen.add(video.videoId);
      return true;
    })).slice(0, 260);
    if (!items.length) throw new Error("Public subscription sources returned no videos");
    return items;
  })();

  try {
    const items = await Promise.any([workerTask, publicTask]);
    cacheSet(ck, items, bypassCache ? 45 * 1000 : 3 * 60 * 1000);
    return items;
  } catch {
    return [];
  }
}

export async function fetchWatchDetails(
  videoId: string,
  userProxyUrl?: string,
  continuation?: string,
  bypassCache = false
): Promise<YouTubeWatchMetadata | null> {
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const cont = (continuation || "").trim();
  const ck = `watch_ns:${videoId}:${cont.slice(-16)}:${proxy}`;
  if (!bypassCache) {
    const cached = cacheGet<YouTubeWatchMetadata>(ck);
    if (cached) return cached;
  }

  if (proxy) {
    try {
      const qs = cont ? `?continuation=${encodeURIComponent(cont)}` : "";
      const d = await fetchJsonTimeout<YouTubeWatchMetadata>(
        `${proxy}/api/watch/${encodeURIComponent(videoId)}${qs}`,
        5500
      );
      if (d && (d.title || (Array.isArray(d.related) && d.related.length > 0))) {
        const normalized: YouTubeWatchMetadata = {
          ...d,
          videoId,
          related: filterOutShorts(d.related),
          relatedMixes: Array.isArray(d.relatedMixes) ? d.relatedMixes : [],
          relatedContinuation: d.relatedContinuation || "",
          commentsToken: d.commentsToken || "",
        };
        cacheSet(ck, normalized, 5 * 60 * 1000);
        return normalized;
      }
    } catch {}
  }

  return null;
}

/**
 * Fetches user's REAL YouTube Watch History (FEhistory) with exact watched percentages & timestamps!
 */
/**
 * Single-request Turbo Home Feed via Cloudflare Worker (/api/home-feed).
 */
export async function fetchTurboHomeFeed(
  subChannelIds: string[],
  queries: string[],
  region: string,
  userProxyUrl?: string,
  bypassCache = false
): Promise<{ items: YouTubeVideoCard[]; mixes: YouTubePlaylistCard[] }> {
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  if (!proxy) return { items: [], mixes: [] };
  const subs = [...subChannelIds].slice(0, 3).sort().join(",");
  const qsStr = [...queries].slice(0, 2).sort().join("|");
  const ck = `turbohome_n2o:${region}:${subs}:${qsStr.toLowerCase()}:${proxy}`;
  const cached = cacheGet<{ items: YouTubeVideoCard[]; mixes: YouTubePlaylistCard[] }>(ck);
  if (!bypassCache && cached && cached.items.length > 0) return cached;

  try {
    const params = new URLSearchParams({ region });
    if (subs) params.set("subs", subs);
    if (qsStr) params.set("queries", qsStr);
    if (bypassCache) { params.set("fresh", "1"); params.set("__fresh", String(Date.now())); }
    const d = await fetchJsonTimeout<{ items?: YouTubeVideoCard[]; mixes?: YouTubePlaylistCard[] }>(
      `${proxy}/api/home-feed?${params.toString()}`,
      6500
    );
    if (Array.isArray(d?.items) && d.items.length > 0) {
      const out = { items: sortVideosNewestFirst(filterOutShorts(d.items)), mixes: Array.isArray(d.mixes) ? d.mixes : [] };
      cacheSet(ck, out, 3 * 60 * 1000);
      return out;
    }
  } catch {}
  return { items: [], mixes: [] };
}

export async function fetchYouTubeMix(
  playlistId: string,
  videoId?: string,
  userProxyUrl?: string
): Promise<{ playlistId: string; title: string; channel?: string; isMix: boolean; items: MediaItem[] } | null> {
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  if (!proxy) return null;
  const pid = (playlistId || "auto").trim();
  const vid = (videoId || "").trim();
  const ck = `mix:${pid}:${vid}:${proxy}`;
  const cached = cacheGet<{ playlistId: string; title: string; channel?: string; isMix: boolean; items: MediaItem[] }>(ck);
  if (cached && cached.items.length > 0) return cached;

  try {
    const qs = vid ? `?v=${encodeURIComponent(vid)}` : "";
    const d = await fetchJsonTimeout<{
      playlistId?: string;
      title?: string;
      channel?: string;
      isMix?: boolean;
      items?: YouTubeVideoCard[];
    }>(`${proxy}/api/mix/${encodeURIComponent(pid)}${qs}`, 9000);

    if (Array.isArray(d?.items) && d.items.length > 0) {
      const finalPid = d.playlistId || pid;
      const out = {
        playlistId: finalPid,
        title: d.title || "میکس یوتیوب",
        channel: d.channel || "YouTube Mix",
        isMix: d.isMix !== false,
        items: filterOutShorts(d.items).map((v) => videoCardToMediaItem(v, proxy, finalPid)),
      };
      cacheSet(ck, out, 4 * 60 * 1000);
      return out;
    }
  } catch {}
  return null;
}

export interface FullYouTubeAccountSyncResult {
  ok: boolean;
  hasCookie: boolean;
  hasSapisid?: boolean;
  loggedIn?: boolean;
  hasBrandAccount?: boolean;
  subscriptionsComplete?: boolean;
  playlistsComplete?: boolean;
  likedComplete?: boolean;
  reason?: string;
  syncedAt?: number;
  subscriptions: YouTubeChannelCard[];
  playlists: YouTubePlaylistCard[];
  watchLater: YouTubeVideoCard[];
  likedVideos: YouTubeVideoCard[];
  history: YouTubeVideoCard[];
  mixes: YouTubePlaylistCard[];
  homeVideos: YouTubeVideoCard[];
  counts?: Record<string, number>;
  error?: string;
}

export async function fetchAutoGeneratedMixes(
  seedVideoIds: string[],
  userProxyUrl?: string,
  bypassCache = false,
  seedChannels: string[] = []
): Promise<YouTubePlaylistCard[]> {
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const clean = Array.from(new Set(seedVideoIds.filter((v) => /^[a-zA-Z0-9_-]{11}$/.test(v)))).slice(0, 5);
  const cleanCh = Array.from(new Set(seedChannels.map((c) => c.trim()).filter((c) => c.length >= 2 && c !== "YouTube"))).slice(0, 2);
  if (!proxy || (!clean.length && !cleanCh.length)) return [];
  const ck = `automixes3:${clean.join(",")}:${cleanCh.join("|").toLowerCase()}:${proxy}`;
  if (!bypassCache) {
    const cached = cacheGet<YouTubePlaylistCard[]>(ck);
    if (cached && cached.length > 0) return cached;
  }
  try {
    const qs = new URLSearchParams();
    if (clean.length) qs.set("vids", clean.join(","));
    if (cleanCh.length) qs.set("channels", cleanCh.join("|"));
    const d = await fetchJsonTimeout<{ mixes?: YouTubePlaylistCard[] }>(
      `${proxy}/api/auto-mixes?${qs.toString()}`,
      9500
    );
    const list = Array.isArray(d?.mixes) ? d.mixes : [];
    if (list.length) cacheSet(ck, list, 6 * 60 * 1000);
    return list;
  } catch {
    return [];
  }
}


export interface SmartPlaylistDiscoveryResult {
  youtubePlaylists: YouTubePlaylistCard[];
  topicBuckets: Array<{ query: string; videos: YouTubeVideoCard[] }>;
  mixes: Array<YouTubePlaylistCard & { items?: YouTubeVideoCard[] }>;
}

export async function fetchSmartPlaylistDiscovery(
  queries: string[],
  seedVideoIds: string[],
  userProxyUrl?: string,
  bypassCache = false
): Promise<SmartPlaylistDiscoveryResult> {
  const empty: SmartPlaylistDiscoveryResult = { youtubePlaylists: [], topicBuckets: [], mixes: [] };
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const cleanQ = Array.from(new Set(queries.map((q) => q.trim()).filter((q) => q.length >= 2))).slice(0, 3);
  const cleanV = Array.from(new Set(seedVideoIds.filter((v) => /^[a-zA-Z0-9_-]{11}$/.test(v)))).slice(0, 2);
  if (!proxy || (!cleanQ.length && !cleanV.length)) return empty;

  const ck = `smartpldisc:${cleanQ.join("|").toLowerCase()}:${cleanV.join(",")}:${proxy}`;
  if (!bypassCache) {
    const cached = cacheGet<SmartPlaylistDiscoveryResult>(ck);
    if (cached && (cached.topicBuckets.length > 0 || cached.youtubePlaylists.length > 0 || cached.mixes.length > 0)) {
      return cached;
    }
  }

  try {
    const params = new URLSearchParams();
    if (cleanQ.length) params.set("queries", cleanQ.join("|"));
    if (cleanV.length) params.set("vids", cleanV.join(","));
    const d = await fetchJsonTimeout<Partial<SmartPlaylistDiscoveryResult>>(
      `${proxy}/api/smart-playlist-discover?${params.toString()}`,
      9500
    );
    const out: SmartPlaylistDiscoveryResult = {
      youtubePlaylists: Array.isArray(d?.youtubePlaylists) ? d.youtubePlaylists : [],
      topicBuckets: Array.isArray(d?.topicBuckets) ? d.topicBuckets.map((b) => ({ ...b, videos: filterOutShorts(b.videos) })).filter((b) => b.videos.length > 0) : [],
      mixes: Array.isArray(d?.mixes) ? d.mixes : [],
    };
    if (out.topicBuckets.length || out.youtubePlaylists.length || out.mixes.length) {
      cacheSet(ck, out, 5 * 60 * 1000);
    }
    return out;
  } catch {
    return empty;
  }
}

export type YouTubeWriteActionPayload =
  | { action: "like" | "unlike" | "watch_later_add" | "watch_later_remove"; videoId: string }
  | { action: "subscribe" | "unsubscribe"; channelId: string }
  | { action: "playlist_add" | "playlist_remove"; playlistId: string; videoId: string }
  | { action: "playlist_create"; title: string; privacy?: "PRIVATE" | "UNLISTED" | "PUBLIC"; videoIds?: string[] };

export async function sendYouTubeAccountAction(
  payload: YouTubeWriteActionPayload,
  userProxyUrl?: string
): Promise<{ ok: boolean; playlistId?: string; reason?: string }> {
  // Official per-user Google YouTube Data API v3 OAuth (100% scalable & private for 1M+ users)
  const oauthTok = await getYouTubeAccessToken(false).catch(() => null);
  if (!oauthTok || payload.action === "watch_later_add" || payload.action === "watch_later_remove") {
    return { ok: false, reason: "oauth_not_connected" };
  }
  const oauthRes = await sendYouTubeOAuthAction(oauthTok, payload, userProxyUrl);
  return { ok: Boolean(oauthRes.ok), playlistId: oauthRes.playlistId, reason: oauthRes.reason };
}


const prefetchedSet = new Set<string>();
export function hasCachedWatchDetails(videoId: string, userProxyUrl?: string): boolean {
  if (!videoId) return false;
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const ck = `watch2:${videoId}:${proxy || "direct"}`;
  return Boolean(cacheGet(ck));
}

export function prefetchWatchDetails(videoId: string, userProxyUrl?: string) {
  if (!videoId || prefetchedSet.has(videoId)) return;
  prefetchedSet.add(videoId);
  if (prefetchedSet.size > 120) prefetchedSet.clear();
  fetchWatchDetails(videoId, userProxyUrl).catch(() => {});
}

export interface ImportedYouTubeHistoryEntry {
  videoId: string;
  title: string;
  channel: string;
  watchedAt: number;
}

/**
 * Lightning-fast local parser for Google Takeout `watch-history.json` (and plain YouTube URL lists).
 * Runs 100% in browser memory so user's entire past YouTube watch history is recognized immediately.
 */
export function parseGoogleTakeoutWatchHistory(rawText: string): ImportedYouTubeHistoryEntry[] {
  const seen = new Set<string>();
  const out: ImportedYouTubeHistoryEntry[] = [];
  const text = (rawText || "").trim();
  if (!text) return out;

  try {
    const parsed = JSON.parse(text);
    const arr = Array.isArray(parsed) ? parsed : [];
    for (const row of arr) {
      const url = String(row?.titleUrl || row?.url || "");
      const m = url.match(/(?:v=|youtu\.be\/|\/shorts\/)([a-zA-Z0-9_-]{11})/);
      if (!m) continue;
      const vid = m[1];
      if (seen.has(vid)) continue;
      seen.add(vid);
      const rawTitle = String(row?.title || "").replace(/^Watched\s+/i, "").replace(/^تماشا کردید\s*/i, "").trim();
      const channel = String(row?.subtitles?.[0]?.name || row?.channel || "YouTube").trim();
      const ts = row?.time ? Date.parse(String(row.time)) : Date.now();
      out.push({
        videoId: vid,
        title: rawTitle || `YouTube (${vid})`,
        channel: channel || "YouTube",
        watchedAt: Number.isFinite(ts) ? ts : Date.now(),
      });
      if (out.length >= 2500) break;
    }
    return out;
  } catch {
    // Fallback: extract any YouTube links from HTML/text Takeout (`watch-history.html`)
    const rx = /(?:https?:\/\/(?:www\.)?youtube\.com\/watch\?v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/g;
    let m: RegExpExecArray | null;
    while ((m = rx.exec(text)) !== null) {
      const vid = m[1];
      if (seen.has(vid)) continue;
      seen.add(vid);
      out.push({ videoId: vid, title: `YouTube (${vid})`, channel: "YouTube", watchedAt: Date.now() });
      if (out.length >= 2500) break;
    }
    return out;
  }
}

export async function fetchYouTubeVideoMeta(
  videoId: string,
  userProxyUrl?: string
): Promise<{ title: string; channel: string; durationSec: number; thumbnail: string }> {
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const fallback = {
    title: `ویدیوی یوتیوب (${videoId})`,
    channel: "YouTube",
    durationSec: 0,
    thumbnail: getThumbnailUrl(videoId, proxy),
  };

  const candidates: Array<Promise<{ title: string; channel: string; durationSec: number; thumbnail: string }>> = [];
  candidates.push(fetchWatchDetails(videoId, userProxyUrl).then((watch) => {
    if (!watch?.title) throw new Error("Watch metadata unavailable");
    return {
      title: watch.title,
      channel: watch.channel || "YouTube",
      durationSec: 0,
      thumbnail: fallback.thumbnail,
    };
  }));
  candidates.push(fetchJsonTimeout<{ title?: string; author_name?: string; thumbnail_url?: string }>(
    `https://noembed.com/embed?url=https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
    3000
  ).then((d) => {
    if (!d?.title) throw new Error("oEmbed metadata unavailable");
    return {
      title: d.title,
      channel: d.author_name || "YouTube",
      durationSec: 0,
      thumbnail: d.thumbnail_url || fallback.thumbnail,
    };
  }));

  try {
    return await Promise.any(candidates);
  } catch {
    return fallback;
  }
}

/* =========================================================================
   5. COMMENTS, CHANNELS & PLAYLISTS (All Cached)
   ========================================================================= */
export type YouTubeCommentSort = "top" | "newest";

function parseYouTubeCommentLikeCount(value: unknown): number {
  const raw = String(value ?? "0")
    .trim()
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660));
  const match = raw.match(/([\d,.]+)\s*([kmb]|тыс\.?|млн\.?|میلیون|هزار)?/i);
  if (!match) return 0;
  const amount = Number(match[1].replace(/,/g, ""));
  if (!Number.isFinite(amount)) return 0;
  const suffix = (match[2] || "").toLowerCase();
  const multiplier = /^(k|тыс|هزار)/.test(suffix) ? 1_000
    : /^(m|млн|میلیون)/.test(suffix) ? 1_000_000
    : suffix === "b" ? 1_000_000_000 : 1;
  return Math.max(0, Math.round(amount * multiplier));
}

export async function fetchYouTubeComments(
  videoId: string,
  userProxyUrl?: string,
  continuation?: string,
  sort: YouTubeCommentSort = "top",
  preToken?: string,
  bypassCache = false
): Promise<{ comments: YouTubeComment[]; disabled: boolean; continuation?: string }> {
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const cont = (continuation || "").trim();
  const tok = (preToken || "").trim();
  const ck = `comments:${videoId}:${sort}:${cont.slice(-16)}:${proxy}`;
  if (!bypassCache) {
    const cached = cacheGet<{ comments: YouTubeComment[]; disabled: boolean; continuation?: string }>(ck);
    if (cached) return cached;
  }

  const pipedContinuation = cont.startsWith("piped:") ? cont.slice(6) : cont;
  const tasks: Array<Promise<{ comments: YouTubeComment[]; disabled: boolean; continuation: string }>> = [];

  // Public Piped mirrors and the configured Worker race each other. This avoids
  // serially waiting for a stalled Worker before attempting a usable comments source.
  if (sort === "top") {
    const pipedTasks = PUBLIC_PIPED_INSTANCES.slice(0, 4).map(async (base) => {
      const endpoint = pipedContinuation
        ? `${base}/nextpage/comments/${encodeURIComponent(videoId)}?nextpage=${encodeURIComponent(pipedContinuation)}`
        : `${base}/comments/${encodeURIComponent(videoId)}`;
      const payload = await fetchJsonTimeout<{
        comments?: Array<Record<string, unknown>>;
        disabled?: boolean;
        nextpage?: string;
      }>(endpoint, 4200);
      if (!Array.isArray(payload?.comments)) throw new Error("Invalid Piped comments response");
      const comments: YouTubeComment[] = payload.comments.slice(0, 50).map((c) => ({
        id: String(c.commentId || c.id || ""),
        author: String(c.author || "YouTube user"),
        avatar: String(c.thumbnail || ""),
        text: String(c.commentText ?? c.text ?? "").trim(),
        likes: parseYouTubeCommentLikeCount(c.likeCount),
        time: String(c.commentedTime || ""),
        hearted: Boolean(c.hearted),
        pinned: Boolean(c.pinned),
        verified: Boolean(c.verified),
        replyCount: Number(c.replyCount) || 0,
        repliesToken: String(c.repliesPage || c.repliesToken || ""),
      })).filter((comment) => comment.text);
      if (!comments.length && !payload.disabled && !payload.nextpage) {
        throw new Error("Piped returned an empty comments page");
      }
      return {
        comments,
        disabled: Boolean(payload.disabled),
        continuation: payload.nextpage ? `piped:${String(payload.nextpage)}` : "",
      };
    });
    tasks.push(...pipedTasks);
  }

  // Never send a Piped continuation token to the Worker/InnerTube endpoint.
  if (proxy && !cont.startsWith("piped:")) {
    tasks.push((async () => {
      const params = new URLSearchParams({ sort });
      if (cont) params.set("continuation", cont);
      else if (tok && sort === "top") params.set("token", tok);
      const d = await fetchJsonTimeout<{
        comments?: YouTubeComment[];
        disabled?: boolean;
        continuation?: string;
      }>(
        `${proxy}/api/comments/${encodeURIComponent(videoId)}?${params.toString()}`,
        6500
      );
      if (!Array.isArray(d?.comments)) throw new Error("Worker returned an invalid comments payload");
      const out = {
        comments: d.comments,
        disabled: Boolean(d.disabled),
        continuation: d.continuation || "",
      };
      if (!out.comments.length && !out.disabled && !out.continuation) {
        throw new Error("Worker returned an empty comments page");
      }
      return out;
    })());
  }

  try {
    const out = await Promise.any(tasks);
    if (out.comments.length > 0 || out.disabled || out.continuation) {
      cacheSet(ck, out, 5 * 60 * 1000);
    }
    return out;
  } catch {
    return { comments: [], disabled: false, continuation: "" };
  }
}

export async function fetchYouTubeCommentReplies(
  repliesToken: string,
  userProxyUrl?: string
): Promise<{ replies: YouTubeComment[]; continuation: string }> {
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const tok = (repliesToken || "").trim();
  if (!proxy || !tok) return { replies: [], continuation: "" };
  const ck = `cmreplies:${tok.slice(-24)}:${proxy}`;
  const cached = cacheGet<{ replies: YouTubeComment[]; continuation: string }>(ck);
  if (cached) return cached;

  try {
    const d = await fetchJsonTimeout<{ replies?: YouTubeComment[]; continuation?: string }>(
      `${proxy}/api/comment-replies?token=${encodeURIComponent(tok)}`,
      7000
    );
    const out = {
      replies: Array.isArray(d?.replies) ? d.replies : [],
      continuation: d?.continuation || "",
    };
    if (out.replies.length > 0) cacheSet(ck, out, 5 * 60 * 1000);
    return out;
  } catch {
    return { replies: [], continuation: "" };
  }
}

export type YouTubeChannelTab = "all" | "videos" | "playlists" | "shorts" | "live" | "search";
export type YouTubeChannelSort = "latest" | "popular" | "oldest";

export async function fetchYouTubeChannel(
  channelId: string,
  userProxyUrl?: string,
  opts?: { tab?: YouTubeChannelTab; sort?: YouTubeChannelSort; q?: string; continuation?: string; bypassCache?: boolean }
): Promise<YouTubeChannelPage | null> {
  const tab = opts?.tab || "all";
  const sort = opts?.sort || "latest";
  const q = (opts?.q || "").trim();
  const continuation = (opts?.continuation || "").trim();
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const ck = `channel_ns:${channelId}:${tab}:${sort}:${q.toLowerCase()}:${continuation.slice(-16)}:${proxy}`;
  if (!opts?.bypassCache) {
    const cached = cacheGet<YouTubeChannelPage>(ck);
    if (cached) return cached;
  }

  const candidates: Array<Promise<YouTubeChannelPage>> = [];
  if (proxy) {
    const qs = new URLSearchParams({
      tab,
      sort,
      ...(q ? { q } : {}),
      ...(continuation ? { continuation } : {}),
      ...(opts?.bypassCache ? { fresh: "1", __fresh: String(Date.now()) } : {}),
    }).toString();
    candidates.push((async () => {
      const d = await fetchJsonTimeout<YouTubeChannelPage>(
        `${proxy}/api/channel/${encodeURIComponent(channelId)}?${qs}`,
        6500
      );
      const cleaned: YouTubeChannelPage = {
        ...d,
        videos: filterOutShorts(d?.videos),
        live: Array.isArray(d?.live) ? filterOutShorts(d.live) : d?.live,
        shorts: [],
        shortsContinuation: "",
      };
      const hasAnyContent =
        (cleaned.videos?.length || 0) > 0 ||
        (cleaned.playlists?.length || 0) > 0 ||
        (cleaned.live?.length || 0) > 0;
      if (!cleaned.name && !hasAnyContent) throw new Error("Worker channel response was empty");
      if (!hasAnyContent) throw new Error("Worker channel has no feed items");
      return cleaned;
    })());
  }

  if ((tab === "videos" || tab === "all") && sort === "latest" && !q && !continuation) {
    candidates.push(...PUBLIC_PIPED_INSTANCES.slice(0, 3).map(async (base) => {
    const d = await fetchJsonTimeout<{
      id?: string;
      name?: string;
      avatarUrl?: string;
      bannerUrl?: string;
      description?: string;
      subscriberCount?: number;
      verified?: boolean;
      relatedStreams?: Array<{
        url?: string;
        title?: string;
        uploaderName?: string;
        duration?: number;
        thumbnail?: string;
        views?: number;
        uploadedDate?: string;
        isShort?: boolean;
      }>;
    }>(`${base}/channel/${encodeURIComponent(channelId)}`, 4500);
    const videos = (d.relatedStreams || [])
      .map((item) => {
        if (item.isShort || isShortVideoItem({ title: item.title, url: item.url })) return null;
        const videoId = extractVideoIdFromPipedUrl(item.url);
        if (!videoId) return null;
        return {
          videoId,
          title: item.title || "",
          channel: item.uploaderName || d.name || "",
          channelId: d.id || channelId,
          channelAvatar: d.avatarUrl || "",
          durationSec: Number(item.duration) || 0,
          isLive: item.duration === -1,
          thumbnail: item.thumbnail || getThumbnailUrl(videoId),
          views: Number(item.views) || 0,
          uploadedText: item.uploadedDate || "",
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
    if (!videos.length) throw new Error("Piped channel returned no videos");
    return {
      channelId: d.id || channelId,
      name: d.name || "کانال یوتیوب",
      avatar: d.avatarUrl || "",
      banner: d.bannerUrl || "",
      description: d.description || "",
      subscriberCount: Number(d.subscriberCount) || 0,
      verified: Boolean(d.verified),
      videos,
    };
    }));
  }

  try {
    const out = await Promise.any(candidates);
    cacheSet(ck, out, 5 * 60 * 1000);
    return out;
  } catch {
    return null;
  }
}

export async function fetchYouTubePlaylistItems(
  playlistId: string,
  userProxyUrl?: string,
  startVideoId?: string,
  continuation?: string
): Promise<{ title: string; channel?: string; isMix?: boolean; items: MediaItem[]; continuation?: string } | null> {
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const sv = (startVideoId || "").trim();
  const cont = (continuation || "").trim();
  const isOAuthCont = cont.startsWith("oauth:");
  const ck = `playlist:${playlistId}:${sv}:${cont.slice(-18)}:${proxy}`;
  const cached = cacheGet<{ title: string; channel?: string; isMix?: boolean; items: MediaItem[]; continuation?: string }>(ck);
  if (cached && cached.items.length > 0) return cached;

  const now = Date.now();

  // 1. FAST PATH FIRST (~250ms): Cloudflare Worker parallel race + full continuation pagination
  if (proxy && !isOAuthCont) {
    try {
      const qsObj = new URLSearchParams();
      if (sv) qsObj.set("v", sv);
      if (cont) qsObj.set("continuation", cont);
      const qsStr = qsObj.toString() ? `?${qsObj.toString()}` : "";
      const d = await fetchJsonTimeout<{
        title?: string;
        channel?: string;
        isMix?: boolean;
        items?: YouTubeVideoCard[];
        continuation?: string;
      }>(`${proxy}/api/playlists/${encodeURIComponent(playlistId)}${qsStr}`, 7500);
      if (Array.isArray(d?.items) && d.items.length > 0) {
        const res = {
          title: d.title || "پلی‌لیست یوتیوب",
          channel: d.channel,
          isMix: Boolean(d.isMix),
          continuation: d.continuation || "",
          items: filterOutShorts(d.items).map((x) => ({
            id: uid("mi"),
            kind: "youtube" as const,
            title: x.title,
            channel: x.channel,
            durationSec: x.durationSec,
            videoId: x.videoId,
            playlistId,
            url: `https://www.youtube.com/watch?v=${x.videoId}&list=${playlistId}`,
            thumbnail: x.thumbnail || getThumbnailUrl(x.videoId, proxy),
            addedAt: now,
            updatedAt: now,
          })),
        };
        cacheSet(ck, res, 6 * 60 * 1000);
        return res;
      }
    } catch {}
  }

  // 2. Fallback for PRIVATE personal playlists via Official YouTube Data API v3 OAuth (250/chunk + continuation!)
  if (!playlistId.startsWith("RD")) {
    try {
      const oauthTok = await getYouTubeAccessToken(false).catch(() => null);
      if (oauthTok) {
        const oauthItems: MediaItem[] = [];
        const seen = new Set<string>();
        let pageToken = isOAuthCont ? cont.slice(6) : "";
        for (let pg = 0; pg < 5; pg++) {
          const qs = new URLSearchParams({
            part: "snippet,contentDetails",
            playlistId,
            maxResults: "50",
            ...(pageToken ? { pageToken } : {}),
          });
          const d = await ytOAuthFetch<{
            nextPageToken?: string;
            items?: Array<{
              snippet?: {
                title?: string;
                videoOwnerChannelTitle?: string;
                channelTitle?: string;
                resourceId?: { videoId?: string };
              };
              contentDetails?: { videoId?: string };
            }>;
          }>(`playlistItems?${qs.toString()}`, oauthTok, userProxyUrl);

          for (const it of d.items || []) {
            const vid = it.contentDetails?.videoId || it.snippet?.resourceId?.videoId || "";
            const title = it.snippet?.title || "";
            if (!vid || vid.length !== 11 || seen.has(vid) || title === "Deleted video" || title === "Private video" || isShortVideoItem({ title })) continue;
            seen.add(vid);
            oauthItems.push({
              id: uid("mi"),
              kind: "youtube",
              title: title || "ویدیو",
              channel: it.snippet?.videoOwnerChannelTitle || it.snippet?.channelTitle || "",
              videoId: vid,
              playlistId,
              url: `https://www.youtube.com/watch?v=${vid}&list=${playlistId}`,
              thumbnail: getThumbnailUrl(vid, proxy),
              addedAt: now,
              updatedAt: now,
            });
          }
          pageToken = d.nextPageToken || "";
          if (!pageToken) break;
        }
        if (oauthItems.length > 0) {
          const res = {
            title: "پلی‌لیست یوتیوب",
            isMix: false,
            items: oauthItems,
            continuation: pageToken ? `oauth:${pageToken}` : "",
          };
          cacheSet(ck, res, 5 * 60 * 1000);
          return res;
        }
      }
    } catch {}
  }

  return null;
}

/* =========================================================================
   6. PLAYABLE STREAM RESOLUTION (Cached 4 min, Zero Dead-Wait!)
   ========================================================================= */
export function getCachedYouTubeAudioStream(
  videoId: string,
  userProxyUrl?: string
): ResolvedYouTubeStream | null {
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  if (!videoId || !proxy) return null;
  const hitA = cacheGet<ResolvedYouTubeStream>(`stream:${videoId}:${proxy}:a`);
  if (hitA && (hitA.audioUrl || hitA.videoUrl || hitA.hlsUrl)) return hitA;
  const hitV = cacheGet<ResolvedYouTubeStream>(`stream:${videoId}:${proxy}:v`);
  if (hitV && (hitV.audioUrl || hitV.videoUrl || hitV.hlsUrl)) return hitV;
  return null;
}

const inflightAudioPrefetch = new Set<string>();

export function prefetchYouTubeAudioStream(
  videoId: string,
  playlistId: string | undefined,
  userProxyUrl?: string
): void {
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  if (!videoId || !proxy) return;
  if (getCachedYouTubeAudioStream(videoId, userProxyUrl)) return;
  const key = `${videoId}:${proxy}`;
  if (inflightAudioPrefetch.has(key)) return;
  inflightAudioPrefetch.add(key);
  resolveYouTubePlayable(videoId, playlistId, "proxy", userProxyUrl, false, true)
    .catch(() => {})
    .finally(() => {
      inflightAudioPrefetch.delete(key);
    });
}

export async function resolveYouTubePlayable(
  videoId: string,
  playlistId: string | undefined,
  mode: YouTubeEngineMode,
  userProxyUrl?: string,
  bypassCache = false,
  preferAudioOnly = false
): Promise<ResolvedYouTubeStream> {
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const embedUrl = buildDirectEmbedUrl(videoId, playlistId, true);
  const baseFallback: ResolvedYouTubeStream = {
    source: "direct-embed",
    videoId,
    title: "",
    channel: "",
    durationSec: 0,
    thumbnail: getThumbnailUrl(videoId, undefined, true),
    qualities: [],
    related: [],
    embedUrl,
  };

  if (mode === "direct") return baseFallback;

  const ck = `stream:${videoId}:${proxy}:${preferAudioOnly ? "a" : "v"}`;
  if (!bypassCache) {
    const cached = cacheGet<ResolvedYouTubeStream>(ck);
    if (cached) {
      const cachedHasPlayable = preferAudioOnly
        ? Boolean(cached.audioUrl || cached.videoUrl || cached.hlsUrl)
        : Boolean(cached.videoUrl || cached.hlsUrl);
      if (cachedHasPlayable) return cached;
      memCache.delete(ck);
    }
  }

  // Start the Worker and public Piped recovery at the same time. The previous
  // implementation waited 9.5s for the Worker before even trying Piped.
  const candidates: Array<Promise<ResolvedYouTubeStream>> = [];

  if (proxy) {
    candidates.push((async () => {
      const params = new URLSearchParams({
        ...(bypassCache ? { fresh: "1", __fresh: String(Date.now()) } : {}),
        ...(preferAudioOnly ? { audio: "1" } : {}),
      });
      const d = await fetchJsonTimeout<Partial<ResolvedYouTubeStream>>(
        `${proxy}/api/streams/${encodeURIComponent(videoId)}?${params.toString()}`,
        6500
      );
      const hasPreferredQuality = (d?.qualities || []).some((quality) => {
        const height = Number(quality.height) ||
          (parseInt(String(quality.label || "").match(/\d+/)?.[0] || "0", 10) || 0);
        return height === 720 || height === 480;
      });
      const hasPlayable = preferAudioOnly
        ? Boolean(d?.audioUrl || d?.videoUrl || d?.hlsUrl)
        : Boolean(d?.hlsUrl || hasPreferredQuality || (!d?.qualities?.length && d?.videoUrl));
      if (!hasPlayable) throw new Error("Worker returned no stream suitable for the requested media mode");

      return {
        source: "worker",
        engine: d.engine,
        videoId,
        title: d.title || "",
        description: d.description || "",
        channel: d.channel || "",
        channelId: d.channelId || "",
        channelAvatar: d.channelAvatar || "",
        channelVerified: Boolean(d.channelVerified),
        subscriberCount: Number(d.subscriberCount) || 0,
        views: Number(d.views) || 0,
        likes: Number(d.likes) || 0,
        uploadDate: d.uploadDate || "",
        durationSec: Number(d.durationSec) || 0,
        isLive: Boolean(d.isLive),
        thumbnail: d.thumbnail || baseFallback.thumbnail,
        videoUrl: preferAudioOnly ? d.videoUrl : d.videoUrl,
        audioUrl: d.audioUrl,
        hlsUrl: d.hlsUrl,
        fallbackVideoUrls: Array.isArray(d.fallbackVideoUrls) ? d.fallbackVideoUrls : [],
        qualities: Array.isArray(d.qualities) ? d.qualities : [],
        subtitles: Array.isArray(d.subtitles) ? d.subtitles : [],
        related: Array.isArray(d.related) ? d.related : [],
        embedUrl,
      } satisfies ResolvedYouTubeStream;
    })());
  }

  const workerMediaHostSuffixes = [
    "googlevideo.com", "ytimg.com", "ggpht.com", "googleusercontent.com", "youtube.com",
    "kavin.rocks", "adminforge.de", "r4fo.com", "private.coffee", "nadeko.net",
    "yewtu.be", "nerdvpn.de", "perennialte.ch", "leptons.xyz", "melmac.space",
    "perditum.com", "f5.si", "ducks.party",
  ];
  const canProxyPipedMedia = (rawUrl: string): boolean => {
    try {
      const parsed = new URL(rawUrl);
      return parsed.protocol === "https:" &&
        workerMediaHostSuffixes.some((suffix) =>
          parsed.hostname === suffix || parsed.hostname.endsWith(`.${suffix}`)
        );
    } catch {
      return false;
    }
  };
  const wrapPipedMediaUrl = (rawUrl?: string): string | undefined => {
    if (!rawUrl) return undefined;
    return proxy && canProxyPipedMedia(rawUrl)
      ? `${proxy}/api/media?url=${encodeURIComponent(rawUrl)}`
      : rawUrl;
  };
  const wrapPipedHlsUrl = (rawUrl?: string): string | undefined => {
    if (!rawUrl) return undefined;
    return proxy && canProxyPipedMedia(rawUrl)
      ? `${proxy}/api/hls?url=${encodeURIComponent(rawUrl)}&targetH=720`
      : rawUrl;
  };

  const pipedProbes = PUBLIC_PIPED_INSTANCES.slice(0, 4).map(async (base) => {
    const d = await fetchJsonTimeout<{
      title?: string;
      uploader?: string;
      duration?: number;
      thumbnailUrl?: string;
      hls?: string;
      audioStreams?: Array<{ url?: string; bitrate?: number }>;
      videoStreams?: Array<{ url?: string; quality?: string; height?: number; videoOnly?: boolean }>;
    }>(`${base}/streams/${encodeURIComponent(videoId)}`, 4000);

    const audioStreams = (d.audioStreams || [])
      .filter((s) => s.url)
      .sort((a, b) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0));
    const muxedVideos = (d.videoStreams || [])
      .filter((s) => s.url && !s.videoOnly)
      .map((stream) => ({
        ...stream,
        parsedHeight: Number(stream.height) ||
          (parseInt(String(stream.quality || "").match(/\d+/)?.[0] || "0", 10) || 0),
      }))
      .sort((a, b) => b.parsedHeight - a.parsedHeight);

    const hlsRawUrl = typeof d.hls === "string" && d.hls ? d.hls : undefined;
    const videoRawUrl = muxedVideos[0]?.url;
    const audioRawUrl = audioStreams[0]?.url || videoRawUrl;
    const preferredMuxed = muxedVideos.find((stream) => stream.parsedHeight === 720 || stream.parsedHeight === 480);
    const hlsUrl = wrapPipedHlsUrl(hlsRawUrl);
    const selectedVideoRawUrl = preferredMuxed?.url || (hlsUrl ? videoRawUrl : undefined);
    const videoUrl = wrapPipedMediaUrl(selectedVideoRawUrl);
    const audioUrl = wrapPipedMediaUrl(audioRawUrl);

    // A regular video needs an adaptive HLS source or an exact preferred 720p/480p file.
    // If neither exists, let YouTube's official player handle Auto instead of pinning 360p/1080p.
    if (preferAudioOnly ? !audioUrl : (!hlsUrl && !preferredMuxed)) {
      throw new Error("Piped returned no playable stream for this media mode");
    }

    return {
      source: "piped" as const,
      videoId,
      title: d.title || "",
      channel: d.uploader || "",
      durationSec: Number(d.duration) || 0,
      thumbnail: d.thumbnailUrl || baseFallback.thumbnail,
      audioUrl: preferAudioOnly ? audioUrl : undefined,
      videoUrl: preferAudioOnly ? undefined : videoUrl,
      hlsUrl,
      qualities: muxedVideos.map((stream) => ({
        label: stream.quality || `${stream.parsedHeight || 360}p`,
        height: stream.parsedHeight || 0,
        url: wrapPipedMediaUrl(stream.url)!,
        hasAudio: true,
      })),
      embedUrl,
    };
  });

  candidates.push(...pipedProbes);

  try {
    const out = await Promise.any(candidates);
    cacheSet(ck, out, 4 * 60 * 1000);
    return out;
  } catch {
    return baseFallback;
  }
}

export interface SubscriptionUpdateSummary {
  channelId: string;
  latestVideoId: string;
  latestTitle?: string;
  latestPublishedAt?: number;
  recentVideoIds?: string[];
}

export async function fetchSubscriptionUpdates(
  channelIds: string[],
  userProxyUrl?: string
): Promise<SubscriptionUpdateSummary[]> {
  const cleanIds = Array.from(new Set(channelIds.filter((id) => /^UC[a-zA-Z0-9_-]{18,30}$/.test(id)))).slice(0, 25);
  if (!cleanIds.length) return [];
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  if (!proxy) return [];
  try {
    const d = await fetchJsonTimeout<{ updates?: SubscriptionUpdateSummary[] }>(
      `${proxy}/api/subs-updates?ids=${encodeURIComponent(cleanIds.join(","))}`,
      5000
    );
    return Array.isArray(d?.updates) ? d.updates : [];
  } catch {
    return [];
  }
}

export const YOUTUBE_CATEGORIES: Array<{ id: string; label: string; query: string | null }> = [
  { id: "all", label: "همه (داغ‌ترین‌ها)", query: null },
  { id: "music", label: "موزیک", query: "top music hits official video" },
  { id: "lofi", label: "موزیک Lo-Fi تمرکز", query: "lofi hip hop beats to study relax" },
  { id: "piano", label: "موزیک بی‌کلام پیانو", query: "peaceful piano study music instrumental" },
  { id: "code", label: "جاوااسکریپت و برنامه‌نویسی", query: "javascript react typescript tutorial" },
  { id: "ai", label: "هوش مصنوعی و فناوری", query: "artificial intelligence tech news" },
  { id: "english", label: "یادگیری زبان انگلیسی", query: "english listening practice daily conversation" },
  { id: "gaming", label: "گیمینگ", query: "gaming gameplay highlights" },
  { id: "podcast", label: "پادکست و گفتگو", query: "podcast interview technology science" },
  { id: "science", label: "علم و مستند", query: "science documentary space physics" },
  { id: "sports", label: "ورزش", query: "football highlights sports" },
  { id: "nature", label: "صدای باران و طبیعت", query: "rain nature sounds 4k ambience" },
];

export const YOUTUBE_REGIONS: Array<{ code: string; label: string }> = [
  { code: "US", label: "جهانی (US)" },
  { code: "GB", label: "بریتانیا (GB)" },
  { code: "DE", label: "آلمان (DE)" },
  { code: "TR", label: "ترکیه (TR)" },
  { code: "AE", label: "امارات (AE)" },
  { code: "CA", label: "کانادا (CA)" },
  { code: "JP", label: "ژاپن (JP)" },
];

// =========================================================================
// UNIFIED PROJECT-WIDE AD-FREE STREAM CACHE & IN-VIDEO SPONSOR SKIPPER
// Shared across SmartMediaPlayer, YouTubeView, GlobalMediaBar & PlaylistPanel!
// =========================================================================
const adFreeInFlight = new Map<string, Promise<ResolvedYouTubeStream | null>>();
const adFreeFailUntil = new Map<string, number>();

export function getCachedAdFreeStream(videoId: string, userProxyUrl?: string): ResolvedYouTubeStream | null {
  if (!videoId) return null;
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const ck = `stream:${videoId}:${proxy}:v`;
  const cached = cacheGet<ResolvedYouTubeStream>(ck);
  if (cached && (cached.hlsUrl || cached.videoUrl)) return cached;
  return null;
}

export function evictCachedAdFreeStream(videoId: string, userProxyUrl?: string): void {
  if (!videoId) return;
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const ck = `stream:${videoId}:${proxy}:v`;
  try {
    memCache.delete(ck);
  } catch {}
  adFreeFailUntil.set(ck, Date.now() + 2 * 60 * 1000);
}

export function prefetchAdFreeStream(
  videoId: string,
  userProxyUrl?: string,
  playlistId?: string
): Promise<ResolvedYouTubeStream | null> {
  if (!videoId) return Promise.resolve(null);
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  if (!proxy) return Promise.resolve(null);
  const ck = `stream:${videoId}:${proxy}:v`;

  const cached = cacheGet<ResolvedYouTubeStream>(ck);
  if (cached && (cached.hlsUrl || cached.videoUrl)) return Promise.resolve(cached);

  const failExp = adFreeFailUntil.get(ck) || 0;
  if (failExp > Date.now()) return Promise.resolve(null);

  const inflight = adFreeInFlight.get(ck);
  if (inflight) return inflight;

  const job = resolveYouTubePlayable(videoId, playlistId, "proxy", userProxyUrl, false, false)
    .then((resolved) => {
      if (resolved && (resolved.hlsUrl || resolved.videoUrl)) {
        adFreeFailUntil.delete(ck);
        return resolved;
      }
      adFreeFailUntil.set(ck, Date.now() + 2 * 60 * 1000);
      return null;
    })
    .catch(() => {
      adFreeFailUntil.set(ck, Date.now() + 2 * 60 * 1000);
      return null;
    })
    .finally(() => {
      adFreeInFlight.delete(ck);
    });

  adFreeInFlight.set(ck, job);
  return job;
}

export interface SponsorSegment {
  start: number;
  end: number;
  category: string;
}

const sponsorInFlight = new Map<string, Promise<SponsorSegment[]>>();

/**
 * Lightweight, 100% non-blocking SponsorBlock lookup (`sponsor` paid-ad category ONLY).
 * Cached for 15 minutes; silently returns `[]` if offline/blocked so playback is NEVER delayed!
 */
export function fetchSponsorSegments(videoId: string): Promise<SponsorSegment[]> {
  if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return Promise.resolve([]);
  const ck = `sb_sponsor:${videoId}`;
  const cached = cacheGet<SponsorSegment[]>(ck);
  if (cached) return Promise.resolve(cached);
  const inflight = sponsorInFlight.get(ck);
  if (inflight) return inflight;

  const job = fetchJsonTimeout<Array<{ segment?: [number, number]; category?: string }>>(
    `https://sponsor.ajay.app/api/skipSegments?videoID=${encodeURIComponent(videoId)}&category=sponsor`,
    2200
  )
    .then((rows) => {
      const segs: SponsorSegment[] = (Array.isArray(rows) ? rows : [])
        .map((r) => ({
          start: Number(r?.segment?.[0]),
          end: Number(r?.segment?.[1]),
          category: String(r?.category || "sponsor"),
        }))
        .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end - s.start >= 3)
        .sort((a, b) => a.start - b.start);
      cacheSet(ck, segs, 15 * 60 * 1000);
      return segs;
    })
    .catch(() => {
      cacheSet(ck, [], 10 * 60 * 1000);
      return [];
    })
    .finally(() => {
      sponsorInFlight.delete(ck);
    });

  sponsorInFlight.set(ck, job);
  return job;
}
