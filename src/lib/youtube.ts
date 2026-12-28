import type { MediaItem, YouTubeEngineMode } from "../types/planner";
import { PUBLIC_INVIDIOUS_INSTANCES, PUBLIC_PIPED_INSTANCES, SITE_YT_PROXY_URL } from "./ytConfig";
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
  type?: "video";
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
  watchedPercent?: number;
  watchedSec?: number;
  shortDescription?: string;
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
  qualities: Array<{ label: string; url: string; hasAudio: boolean }>;
  subtitles?: Array<{ label: string; code: string; url: string }>;
  related?: YouTubeVideoCard[];
  embedUrl: string;
  /** A concise explanation when the relay could not resolve a playable stream. */
  relayError?: string;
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

export function normalizeBaseUrl(raw?: string): string {
  const s = String(raw || "").trim().replace(/\/+$/, "");
  if (!s) return "";
  const safe = sanitizeUrl(s);
  return safe ? safe.replace(/\/+$/, "") : "";
}

export function getEffectiveProxyUrl(userSettingUrl?: string): string {
  return normalizeBaseUrl(userSettingUrl) || normalizeBaseUrl(SITE_YT_PROXY_URL);
}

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
  preferredQuality?: string
): string {
  // Official www.youtube.com/embed (`controls=0` keeps clean Cinema HUD with ZERO `-180px` resize -> ZERO black screen!
  // YouTube still renders Skip Ad natively at 100% height during ads.)
  const params = new URLSearchParams({
    enablejsapi: "1",
    controls: "0",
    fs: "0",
    disablekb: "1",
    rel: "0",
    hl: "fa",
    cc_lang_pref: "fa",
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
  // Play the EXACT videoId without `list=` — our app manages the Mix/Playlist queue cleanly,
  // avoiding YouTube's playlist hijack (wrong track #1 playing + giant center |< ▶ >| buttons)!
  if (videoId) {
    return `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?${params.toString()}`;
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


export function formatRelativeTimeFa(raw?: string): string {
  const s = String(raw || "").trim();
  if (!s) return "";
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

  let lastNetworkError: unknown = null;
  const method = String(init.method || "GET").toUpperCase();
  const canRetryAgainstDirectApi = method === "GET" || method === "HEAD";
  for (const [index, targetUrl] of urls.entries()) {
    const ctrl = new AbortController();
    const tid = window.setTimeout(() => ctrl.abort(), 8000);
    let receivedResponse = false;
    try {
      const res = await fetch(targetUrl, {
        ...init,
        headers: {
          Accept: "application/json",
          ...(init.headers || {}),
          Authorization: `Bearer ${accessToken}`,
        },
        signal: ctrl.signal,
      });
      receivedResponse = true;

      if (res.status === 204) return {} as T;
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const message =
          body?.error?.message ||
          body?.message ||
          (typeof body?.error === "string" ? body.error : "") ||
          `HTTP ${res.status}`;
        // An HTTP response is authoritative. Never replay a POST/DELETE against Google
        // after the proxy has already returned an API error or quota response.
        throw new Error(`YouTube API ${res.status}: ${message}`);
      }
      return body as T;
    } catch (error) {
      if (receivedResponse) throw error;
      lastNetworkError = error;
      // A timed-out POST/DELETE may already have succeeded upstream. Do not replay writes.
      if (index < urls.length - 1 && !canRetryAgainstDirectApi) throw error;
    } finally {
      window.clearTimeout(tid);
    }
  }

  throw lastNetworkError instanceof Error
    ? lastNetworkError
    : new Error("YouTube OAuth request failed");
}

/**
 * Official Google OAuth YouTube sync (YouTube Data API v3).
 * Reads all pages exposed by the API for subscriptions, user-created playlists, liked videos, and channel uploads.
 * The API does not expose a user's private watch history or exact playback progress.
 */
export async function fetchYouTubeOAuthSync(
  accessToken: string,
  userProxyUrl?: string
): Promise<FullYouTubeAccountSyncResult> {
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const subscriptions: YouTubeChannelCard[] = [];
  const playlists: YouTubePlaylistCard[] = [];
  const likedVideos: YouTubeVideoCard[] = [];
  const uploads: YouTubeVideoCard[] = [];
  let apiError = "";

  // 1. Fetch every page of the authenticated user's subscriptions.
  let subscriptionTotal = 0;
  try {
    let pageToken = "";
    const seenPageTokens = new Set<string>();
    for (let page = 0; page < 1000; page++) {
      const qs = new URLSearchParams({
        part: "snippet",
        mine: "true",
        maxResults: "50",
        order: "relevance",
        ...(pageToken ? { pageToken } : {}),
      });
      const d = await ytOAuthFetch<{
        nextPageToken?: string;
        pageInfo?: { totalResults?: number };
        items?: Array<{
          snippet?: {
            title?: string;
            description?: string;
            resourceId?: { channelId?: string };
            thumbnails?: { medium?: { url?: string }; default?: { url?: string }; high?: { url?: string } };
          };
        }>;
      }>(`subscriptions?${qs.toString()}`, accessToken, userProxyUrl);

      subscriptionTotal = Math.max(subscriptionTotal, Number(d.pageInfo?.totalResults) || 0);
      for (const it of d.items || []) {
        const cid = it.snippet?.resourceId?.channelId;
        if (!cid) continue;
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
      if (!d.nextPageToken || seenPageTokens.has(d.nextPageToken)) break;
      seenPageTokens.add(d.nextPageToken);
      pageToken = d.nextPageToken;
      if (page === 999) {
        throw new Error("YouTube pagination safety limit reached; this account snapshot is incomplete.");
      }
    }
    if (subscriptionTotal > subscriptions.length) {
      throw new Error(`YouTube reports ${subscriptionTotal} subscriptions but only ${subscriptions.length} were returned; account snapshot is incomplete.`);
    }
  } catch (e) { if (!apiError) apiError = e instanceof Error ? e.message : String(e); }

  // 2. Fetch every page of user-created playlists (including private and unlisted).
  let playlistTotal = 0;
  try {
    let pageToken = "";
    const seenPageTokens = new Set<string>();
    for (let page = 0; page < 1000; page++) {
      const qs = new URLSearchParams({
        part: "snippet,contentDetails",
        mine: "true",
        maxResults: "50",
        ...(pageToken ? { pageToken } : {}),
      });
      const d = await ytOAuthFetch<{
        nextPageToken?: string;
        pageInfo?: { totalResults?: number };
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

      playlistTotal = Math.max(playlistTotal, Number(d.pageInfo?.totalResults) || 0);
      for (const it of d.items || []) {
        if (!it.id) continue;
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
      if (!d.nextPageToken || seenPageTokens.has(d.nextPageToken)) break;
      seenPageTokens.add(d.nextPageToken);
      pageToken = d.nextPageToken;
      if (page === 999) {
        throw new Error("YouTube pagination safety limit reached; this account snapshot is incomplete.");
      }
    }
    if (playlistTotal > playlists.length) {
      throw new Error(`YouTube reports ${playlistTotal} playlists but only ${playlists.length} were returned; account snapshot is incomplete.`);
    }
  } catch (e) { if (!apiError) apiError = e instanceof Error ? e.message : String(e); }

  // 3. Fetch every page of liked videos. A like is not proof of a complete watch.
  let likedVideoTotal = 0;
  try {
    let pageToken = "";
    const seenPageTokens = new Set<string>();
    for (let page = 0; page < 1000; page++) {
      const qs = new URLSearchParams({
        part: "snippet,contentDetails,statistics",
        myRating: "like",
        maxResults: "50",
        ...(pageToken ? { pageToken } : {}),
      });
      const d = await ytOAuthFetch<{
        nextPageToken?: string;
        pageInfo?: { totalResults?: number };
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

      likedVideoTotal = Math.max(likedVideoTotal, Number(d.pageInfo?.totalResults) || 0);
      for (const it of d.items || []) {
        if (!it.id || it.id.length !== 11) continue;
        const durSec = parseIsoDurationSec(it.contentDetails?.duration);
        likedVideos.push({
          type: "video",
          videoId: it.id,
          title: it.snippet?.title || "ویدیو",
          channel: it.snippet?.channelTitle || "",
          channelId: it.snippet?.channelId || "",
          durationSec: durSec,
          thumbnail: getThumbnailUrl(it.id, proxy, false),
          views: parseInt(it.statistics?.viewCount || "0", 10) || 0,
          uploadedText: it.snippet?.publishedAt ? it.snippet.publishedAt.slice(0, 10) : "",
        });
      }
      if (!d.nextPageToken || seenPageTokens.has(d.nextPageToken)) break;
      seenPageTokens.add(d.nextPageToken);
      pageToken = d.nextPageToken;
      if (page === 999) {
        throw new Error("YouTube pagination safety limit reached; this account snapshot is incomplete.");
      }
    }
    if (likedVideoTotal > likedVideos.length) {
      throw new Error(`YouTube reports ${likedVideoTotal} liked videos (the API may cap this list at 1,000) but only ${likedVideos.length} were returned; account snapshot is incomplete.`);
    }
  } catch (e) { if (!apiError) apiError = e instanceof Error ? e.message : String(e); }

  // 4. Fetch videos from each authenticated channel's system Uploads playlist.
  // This is distinct from private watch history and is supported by the official Data API.
  try {
    const uploadSources: Array<{ playlistId: string; channelId: string; channelName: string }> = [];
    let channelPageToken = "";
    let channelPageCount = 0;
    let channelTotal = 0;
    const seenChannelPageTokens = new Set<string>();

    for (let page = 0; page < 1000; page++) {
      const qs = new URLSearchParams({
        part: "snippet,contentDetails",
        mine: "true",
        maxResults: "50",
        ...(channelPageToken ? { pageToken: channelPageToken } : {}),
      });
      const d = await ytOAuthFetch<{
        nextPageToken?: string;
        pageInfo?: { totalResults?: number };
        items?: Array<{
          id?: string;
          snippet?: {
            title?: string;
          };
          contentDetails?: {
            relatedPlaylists?: {
              uploads?: string;
            };
          };
        }>;
      }>(`channels?${qs.toString()}`, accessToken, userProxyUrl);

      channelTotal = Math.max(channelTotal, Number(d.pageInfo?.totalResults) || 0);
      for (const channel of d.items || []) {
        if (!channel.id) continue;
        channelPageCount++;
        const uploadsPlaylistId = channel.contentDetails?.relatedPlaylists?.uploads;
        if (uploadsPlaylistId) {
          uploadSources.push({
            playlistId: uploadsPlaylistId,
            channelId: channel.id,
            channelName: channel.snippet?.title || "کانال من",
          });
        }
      }

      if (!d.nextPageToken || seenChannelPageTokens.has(d.nextPageToken)) break;
      seenChannelPageTokens.add(d.nextPageToken);
      channelPageToken = d.nextPageToken;
      if (page === 999) {
        throw new Error("YouTube channel pagination safety limit reached; uploads snapshot is incomplete.");
      }
    }

    if (channelTotal > channelPageCount) {
      throw new Error(`YouTube reports ${channelTotal} owned channels but only ${channelPageCount} were returned; uploads snapshot is incomplete.`);
    }

    const uploadMap = new Map<string, YouTubeVideoCard>();
    for (const source of uploadSources) {
      let pageToken = "";
      let playlistEntryCount = 0;
      let playlistReportedTotal = 0;
      const seenPageTokens = new Set<string>();

      for (let page = 0; page < 1000; page++) {
        const qs = new URLSearchParams({
          part: "snippet,contentDetails",
          playlistId: source.playlistId,
          maxResults: "50",
          ...(pageToken ? { pageToken } : {}),
        });
        const d = await ytOAuthFetch<{
          nextPageToken?: string;
          pageInfo?: { totalResults?: number };
          items?: Array<{
            snippet?: {
              title?: string;
              description?: string;
              publishedAt?: string;
              channelTitle?: string;
              videoOwnerChannelTitle?: string;
              videoOwnerChannelId?: string;
              thumbnails?: {
                medium?: { url?: string };
                high?: { url?: string };
                default?: { url?: string };
              };
              resourceId?: { videoId?: string };
            };
            contentDetails?: { videoPublishedAt?: string };
          }>;
        }>(`playlistItems?${qs.toString()}`, accessToken, userProxyUrl);

        playlistReportedTotal = Math.max(playlistReportedTotal, Number(d.pageInfo?.totalResults) || 0);
        const items = d.items || [];
        playlistEntryCount += items.length;
        for (const entry of items) {
          const videoId = entry.snippet?.resourceId?.videoId;
          if (!videoId || videoId.length !== 11 || uploadMap.has(videoId)) continue;
          const rawThumbnail =
            entry.snippet?.thumbnails?.medium?.url ||
            entry.snippet?.thumbnails?.high?.url ||
            entry.snippet?.thumbnails?.default?.url ||
            "";
          uploadMap.set(videoId, {
            type: "video",
            videoId,
            title: entry.snippet?.title || "ویدیوی آپلودشده",
            channel: entry.snippet?.videoOwnerChannelTitle || entry.snippet?.channelTitle || source.channelName,
            channelId: entry.snippet?.videoOwnerChannelId || source.channelId,
            durationSec: 0,
            thumbnail: rawThumbnail && proxy
              ? `${proxy}/api/img?url=${encodeURIComponent(rawThumbnail)}`
              : rawThumbnail || getThumbnailUrl(videoId, proxy, false),
            uploadedText: (
              entry.contentDetails?.videoPublishedAt || entry.snippet?.publishedAt || ""
            ).slice(0, 10),
            shortDescription: entry.snippet?.description || "",
          });
        }

        if (!d.nextPageToken || seenPageTokens.has(d.nextPageToken)) break;
        seenPageTokens.add(d.nextPageToken);
        pageToken = d.nextPageToken;
        if (page === 999) {
          throw new Error("YouTube uploads pagination safety limit reached; uploads snapshot is incomplete.");
        }
      }

      if (playlistReportedTotal > playlistEntryCount) {
        throw new Error(
          `YouTube reports ${playlistReportedTotal} uploaded videos for channel ${source.channelName} but only ${playlistEntryCount} playlist entries were returned.`
        );
      }
    }
    uploads.push(...uploadMap.values());
  } catch (e) {
    if (!apiError) apiError = e instanceof Error ? e.message : String(e);
  }

  const ok = !apiError || subscriptions.length > 0 || playlists.length > 0 || likedVideos.length > 0 || uploads.length > 0;
  return {
    ok,
    error: apiError || undefined,
    reason: apiError && /not been used|disabled|accessNotConfigured/i.test(apiError)
      ? "YouTube Data API v3 در پروژه Google Cloud Console شما هنوز فعال (Enable) نشده است."
      : apiError || undefined,
    hasCookie: false,
    loggedIn: true,
    syncedAt: Date.now(),
    subscriptions,
    playlists,
    uploads,
    watchLater: [],
    likedVideos,
    history: [],
    mixes: [],
    homeVideos: [],
    counts: {
      subscriptions: subscriptions.length,
      playlists: playlists.length,
      likedVideos: likedVideos.length,
      uploads: uploads.length,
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
  let pageToken = "";
  const seenPageTokens = new Set<string>();

  try {
    for (let page = 0; page < 1000; page++) {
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
        }>;
      }>(`playlistItems?${qs.toString()}`, accessToken, userProxyUrl);

      for (const it of d.items || []) {
        const vid = it.snippet?.resourceId?.videoId;
        if (!vid || vid.length !== 11) continue;
        out.push(
          videoCardToMediaItem(
            {
              type: "video",
              videoId: vid,
              title: it.snippet?.title || "ویدیو",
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

      if (!d.nextPageToken || seenPageTokens.has(d.nextPageToken)) break;
      seenPageTokens.add(d.nextPageToken);
      pageToken = d.nextPageToken;
    }
  } catch {
    // Preserve already retrieved pages if a later page fails.
  }
  return out;
}
type YouTubeOAuthActionResult = {
  ok: boolean;
  playlistId?: string;
  reason?: string;
  addedVideoCount?: number;
  failedVideoIds?: string[];
  removedCount?: number;
};

async function sendYouTubeOAuthAction(
  accessToken: string,
  payload: YouTubeWriteActionPayload,
  userProxyUrl?: string
): Promise<YouTubeOAuthActionResult> {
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
      const existing = await ytOAuthFetch<{ items?: Array<{ id?: string }> }>(
        `subscriptions?part=id&mine=true&forChannelId=${encodeURIComponent(payload.channelId)}`,
        accessToken,
        userProxyUrl
      );
      if (existing.items?.length) return { ok: true };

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
      }
      return { ok: true };
    }

    if (payload.action === "playlist_add") {
      let pageToken = "";
      const seenPageTokens = new Set<string>();
      for (let page = 0; page < 100; page++) {
        const qs = new URLSearchParams({
          part: "snippet",
          playlistId: payload.playlistId,
          videoId: payload.videoId,
          maxResults: "50",
          ...(pageToken ? { pageToken } : {}),
        });
        const existing = await ytOAuthFetch<{
          nextPageToken?: string;
          items?: Array<{ snippet?: { resourceId?: { videoId?: string } } }>;
        }>(`playlistItems?${qs.toString()}`, accessToken, userProxyUrl);
        if (existing.items?.some((item) => item.snippet?.resourceId?.videoId === payload.videoId)) {
          return { ok: true };
        }
        if (!existing.nextPageToken || seenPageTokens.has(existing.nextPageToken)) break;
        seenPageTokens.add(existing.nextPageToken);
        pageToken = existing.nextPageToken;
      }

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

    if (payload.action === "playlist_remove") {
      const itemIds: string[] = [];
      let pageToken = "";
      const seenPageTokens = new Set<string>();
      for (let page = 0; page < 100; page++) {
        const qs = new URLSearchParams({
          part: "id,snippet",
          playlistId: payload.playlistId,
          videoId: payload.videoId,
          maxResults: "50",
          ...(pageToken ? { pageToken } : {}),
        });
        const list = await ytOAuthFetch<{
          nextPageToken?: string;
          items?: Array<{ id?: string; snippet?: { resourceId?: { videoId?: string } } }>;
        }>(`playlistItems?${qs.toString()}`, accessToken, userProxyUrl);
        for (const item of list.items || []) {
          if (item.id && item.snippet?.resourceId?.videoId === payload.videoId) {
            itemIds.push(item.id);
          }
        }
        if (!list.nextPageToken || seenPageTokens.has(list.nextPageToken)) break;
        seenPageTokens.add(list.nextPageToken);
        pageToken = list.nextPageToken;
      }

      for (const itemId of itemIds) {
        await ytOAuthFetch(`playlistItems?id=${encodeURIComponent(itemId)}`, accessToken, userProxyUrl, {
          method: "DELETE",
        });
      }
      return { ok: true, removedCount: itemIds.length };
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
      if (!newPid) return { ok: false, reason: "YouTube پلی‌لیست را ساخت، اما شناسه‌ای برنگرداند." };

      const videoIds = Array.from(new Set((payload.videoIds || []).filter((id) => /^[a-zA-Z0-9_-]{11}$/.test(id)))).slice(0, 20);
      let addedVideoCount = 0;
      const failedVideoIds: string[] = [];
      for (const videoId of videoIds) {
        try {
          await ytOAuthFetch("playlistItems?part=snippet", accessToken, userProxyUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              snippet: { playlistId: newPid, resourceId: { kind: "youtube#video", videoId } },
            }),
          });
          addedVideoCount++;
        } catch {
          failedVideoIds.push(videoId);
        }
      }

      return {
        ok: true,
        playlistId: newPid,
        addedVideoCount,
        failedVideoIds,
        reason: failedVideoIds.length
          ? `${failedVideoIds.length} ویدیو از ${videoIds.length} ویدیو به پلی‌لیست اضافه نشد.`
          : undefined,
      };
    }
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : "درخواست به YouTube API ناموفق بود.",
    };
  }
  return { ok: false, reason: "این عملیات در نسخه فعلی پشتیبانی نمی‌شود." };
}

async function fetchJsonTimeout<T>(url: string, timeoutMs = 5500): Promise<T> {
  const ctrl = new AbortController();
  const id = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    // Pure header-free GET -> CORS Simple Request (ZERO OPTIONS preflight -> 2x faster TTFB!)
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) {
      const body = await res.clone().json().catch(() => ({}));
      const detail =
        body?.message ||
        body?.reason ||
        body?.error?.message ||
        (typeof body?.error === "string" ? body.error : "");
      throw new Error(
        detail
          ? `HTTP ${res.status}: ${String(detail).slice(0, 220)}`
          : `HTTP ${res.status}`
      );
    }
    return (await res.json()) as T;
  } finally {
    window.clearTimeout(id);
  }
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
  continuation?: string
): Promise<{ items: YouTubeVideoCard[]; continuation?: string; via: "worker" | "public" | "none" }> {
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const cont = (continuation || "").trim();
  const ck = `trending:${region}:${cont.slice(-16)}:${proxy}`;
  const cached = cacheGet<{ items: YouTubeVideoCard[]; continuation?: string; via: "worker" | "public" | "none" }>(ck);
  if (cached) return cached;

  if (proxy) {
    try {
      const qs = new URLSearchParams({ region, ...(cont ? { continuation: cont } : {}) }).toString();
      const d = await fetchJsonTimeout<{ items?: YouTubeVideoCard[]; continuation?: string }>(
        `${proxy}/api/trending?${qs}`,
        5500
      );
      if (Array.isArray(d?.items) && d.items.length > 0) {
        const out = { items: d.items, continuation: d.continuation || "", via: "worker" as const };
        cacheSet(ck, out, 5 * 60 * 1000);
        return out;
      }
    } catch {}
    return { items: [], continuation: "", via: "none" };
  }

  const probes: Array<Promise<YouTubeVideoCard[]>> = [
    ...PUBLIC_PIPED_INSTANCES.map(async (base) => {
      const list = await fetchJsonTimeout<
        Array<{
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
        }>
      >(`${base}/trending?region=${encodeURIComponent(region)}`, 4500);
      const mapped = (Array.isArray(list) ? list : [])
        .map((x) => {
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
            thumbnail: x.thumbnail || getThumbnailUrl(vid, proxy),
            views: Number(x.views) || 0,
            uploadedText: x.uploadedDate || "",
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));
      if (!mapped.length) throw new Error("empty");
      return mapped;
    }),
    ...PUBLIC_INVIDIOUS_INSTANCES.map(async (base) => {
      const list = await fetchJsonTimeout<
        Array<{
          videoId?: string;
          title?: string;
          author?: string;
          authorId?: string;
          lengthSeconds?: number;
          viewCount?: number;
          publishedText?: string;
          liveNow?: boolean;
        }>
      >(`${base}/api/v1/trending?region=${encodeURIComponent(region)}`, 4500);
      const mapped = (Array.isArray(list) ? list : [])
        .filter((x) => x.videoId)
        .map((x) => ({
          videoId: x.videoId!,
          title: x.title || "",
          channel: x.author || "",
          channelId: x.authorId || "",
          durationSec: x.liveNow ? -1 : Number(x.lengthSeconds) || 0,
          isLive: Boolean(x.liveNow),
          thumbnail: getThumbnailUrl(x.videoId!, proxy),
          views: Number(x.viewCount) || 0,
          uploadedText: x.publishedText || "",
        }));
      if (!mapped.length) throw new Error("empty");
      return mapped;
    }),
  ];

  try {
    const items = await Promise.any(probes);
    const out = { items: items.slice(0, 32), via: "public" as const };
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

  if (proxy) {
    try {
      const d = await fetchJsonTimeout<{ suggestions?: string[] }>(
        `${proxy}/api/suggestions?q=${encodeURIComponent(q)}`,
        2600
      );
      if (Array.isArray(d?.suggestions)) {
        const res = d.suggestions.slice(0, 8);
        cacheSet(ck, res, 10 * 60 * 1000);
        return res;
      }
    } catch {}
  }

  try {
    const probes = PUBLIC_PIPED_INSTANCES.slice(0, 2).map((b) =>
      fetchJsonTimeout<string[]>(`${b}/suggestions?query=${encodeURIComponent(q)}`, 2600)
    );
    const list = await Promise.any(probes);
    const res = Array.isArray(list) ? list.filter((x) => typeof x === "string").slice(0, 8) : [];
    cacheSet(ck, res, 10 * 60 * 1000);
    return res;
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
  const ck = `search:${filter}:${sort}:${duration}:${upload}:${q.toLowerCase()}:${continuation.slice(-16)}:${proxy}`;
  const cached = cacheGet<{
    items: YouTubeVideoCard[];
    channels: YouTubeChannelCard[];
    playlists: YouTubePlaylistCard[];
    via: "worker" | "public" | "none";
  }>(ck);
  if (cached) return cached;

  if (proxy) {
    try {
      const qs = new URLSearchParams({
        q,
        filter,
        sort,
        duration,
        upload,
        ...(continuation ? { continuation } : {}),
      }).toString();
      const d = await fetchJsonTimeout<{
        items?: YouTubeVideoCard[];
        channels?: YouTubeChannelCard[];
        playlists?: YouTubePlaylistCard[];
        continuation?: string;
      }>(`${proxy}/api/search?${qs}`, 6500);
      if (
        (Array.isArray(d?.items) && d.items.length > 0) ||
        (Array.isArray(d?.channels) && d.channels.length > 0) ||
        (Array.isArray(d?.playlists) && d.playlists.length > 0)
      ) {
        const out = {
          items: (d.items || []).map((it) => ({
            ...it,
            thumbnail: it.thumbnail || getThumbnailUrl(it.videoId, proxy),
          })),
          channels: d.channels || [],
          playlists: d.playlists || [],
          continuation: d.continuation || "",
          via: "worker" as const,
        };
        cacheSet(ck, out, 3 * 60 * 1000);
        return out;
      }
    } catch {}
    return { items: [], channels: [], playlists: [], continuation: "", via: "none" };
  }

  const probes = PUBLIC_PIPED_INSTANCES.map(async (base) => {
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
      }>;
    }>(`${base}/search?q=${encodeURIComponent(q)}&filter=${filter}`, 4500);

    const items: YouTubeVideoCard[] = [];
    const channels: YouTubeChannelCard[] = [];
    const playlists: YouTubePlaylistCard[] = [];

    for (const x of d.items || []) {
      if (x.type === "channel") {
        const cid = extractChannelIdFromUrl(x.url);
        if (cid) {
          channels.push({
            channelId: cid,
            name: x.name || "",
            avatar: x.thumbnail || "",
            subscribers: Number(x.subscribers) || 0,
            videosCount: Number(x.videos) || 0,
            description: x.description || "",
            verified: Boolean(x.verified),
          });
        }
      } else if (x.type === "playlist") {
        const pid = (x.url || "").match(/[?&]list=([a-zA-Z0-9_-]+)/)?.[1];
        if (pid) {
          playlists.push({
            playlistId: pid,
            title: x.name || x.title || "پلی‌لیست یوتیوب",
            channel: x.uploaderName || "",
            videosCount: Number(x.videos) || 0,
            thumbnail: x.thumbnail || "",
          });
        }
      } else {
        const vid = extractVideoIdFromPipedUrl(x.url);
        if (vid) {
          items.push({
            videoId: vid,
            title: x.title || "",
            channel: x.uploaderName || "",
            channelId: extractChannelIdFromUrl(x.uploaderUrl),
            channelAvatar: x.uploaderAvatar || "",
            channelVerified: Boolean(x.uploaderVerified),
            durationSec: Number(x.duration) || 0,
            isLive: x.duration === -1,
            thumbnail: x.thumbnail || getThumbnailUrl(vid, proxy),
            views: Number(x.views) || 0,
            uploadedText: x.uploadedDate || "",
          });
        }
      }
    }

    if (!items.length && !channels.length && !playlists.length) throw new Error("empty");
    return { items, channels, playlists };
  });

  try {
    const res = await Promise.any(probes);
    const out = { ...res, via: "public" as const };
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
  const cleanTlang = (translateLang || "").trim();
  const cleanSrc = (sourceCode || "").trim().toLowerCase();
  if (!cleanTlang || cleanTlang === "off" || cleanSrc.startsWith(cleanTlang.toLowerCase())) {
    return baseTrackUrl;
  }
  try {
    const u = new URL(baseTrackUrl);
    u.searchParams.set("tlang", cleanTlang);
    return u.toString();
  } catch {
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
  const ck = `captions2:${videoId}:${proxy}`;
  const cached = cacheGet<YouTubeSubtitleTrack[]>(ck);
  if (cached && cached.length > 0) return cached;
  try {
    const d = await fetchJsonTimeout<{ subtitles?: YouTubeSubtitleTrack[] }>(
      `${proxy}/api/captions/${encodeURIComponent(videoId)}`,
      9500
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
    const body = lines
      .slice(timeIdx + 1)
      .join("\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&nbsp;/g, " ")
      .replace(/&#39;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/[ \t]{2,}/g, " ")
      .trim();
    if (!body) continue;

    // Deduplicate YouTube rolling auto-caption lines & micro-overlaps
    const prev = cues[cues.length - 1];
    if (prev && prev.text === body && start <= prev.end + 0.35) {
      prev.end = Math.max(prev.end, end);
      continue;
    }
    if (prev && prev.end > start && start > prev.start + 0.05) {
      prev.end = start;
    }
    cues.push({ start, end, text: body });
  }
  return cues;
}

export async function fetchSubtitleCues(vttUrl: string): Promise<SubtitleCue[]> {
  if (!vttUrl) return [];
  const ck = `vtt2:${vttUrl}`;
  const cached = cacheGet<SubtitleCue[]>(ck);
  if (cached && cached.length > 0) return cached;
  try {
    const ctrl = new AbortController();
    const tid = window.setTimeout(() => ctrl.abort(), 14500);
    try {
      const res = await fetch(vttUrl, { signal: ctrl.signal });
      if (!res.ok) return [];
      const raw = await res.text();
      const cues = parseWebVttCues(raw);
      if (cues.length) cacheSet(ck, cues, 15 * 60 * 1000);
      return cues;
    } finally {
      window.clearTimeout(tid);
    }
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
  const ck = `watch:${videoId}:${cont.slice(-16)}:${proxy}`;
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
          related: Array.isArray(d.related) ? d.related : [],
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
 * Single-request Turbo Home Feed via Cloudflare Worker (/api/home-feed).
 */
export async function fetchTurboHomeFeed(
  subChannelIds: string[],
  queries: string[],
  region: string,
  userProxyUrl?: string
): Promise<{ items: YouTubeVideoCard[]; mixes: YouTubePlaylistCard[] }> {
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  if (!proxy) return { items: [], mixes: [] };
  const subs = subChannelIds.slice(0, 4).join(",");
  const qsStr = queries.slice(0, 3).join("|");
  const ck = `turbohome2:${region}:${subs}:${qsStr.toLowerCase()}:${proxy}`;
  const cached = cacheGet<{ items: YouTubeVideoCard[]; mixes: YouTubePlaylistCard[] }>(ck);
  if (cached && cached.items.length > 0) return cached;

  try {
    const params = new URLSearchParams({ region });
    if (subs) params.set("subs", subs);
    if (qsStr) params.set("queries", qsStr);
    const d = await fetchJsonTimeout<{ items?: YouTubeVideoCard[]; mixes?: YouTubePlaylistCard[] }>(
      `${proxy}/api/home-feed?${params.toString()}`,
      5500
    );
    if (Array.isArray(d?.items) && d.items.length > 0) {
      const out = { items: d.items, mixes: Array.isArray(d.mixes) ? d.mixes : [] };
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
        items: d.items.map((v) => videoCardToMediaItem(v, proxy, finalPid)),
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
  reason?: string;
  syncedAt?: number;
  subscriptions: YouTubeChannelCard[];
  playlists: YouTubePlaylistCard[];
  /** Videos in the authenticated channel's system Uploads playlist(s). */
  uploads: YouTubeVideoCard[];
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
      topicBuckets: Array.isArray(d?.topicBuckets) ? d.topicBuckets : [],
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
): Promise<YouTubeOAuthActionResult> {
  // The official Data API does not expose the system-managed Watch Later playlist.
  if (payload.action === "watch_later_add" || payload.action === "watch_later_remove") {
    return { ok: false, reason: "watch_later_unsupported" };
  }

  // This method is called from an explicit user action, so it may request OAuth consent.
  let oauthTok: string | null = null;
  try {
    oauthTok = await getYouTubeAccessToken(true);
  } catch (e) {
    return {
      ok: false,
      reason: e instanceof Error ? e.message : "اتصال به حساب یوتیوب انجام نشد.",
    };
  }
  if (!oauthTok) return { ok: false, reason: "oauth_not_connected" };

  const oauthRes = await sendYouTubeOAuthAction(oauthTok, payload, userProxyUrl);
  return { ok: Boolean(oauthRes.ok), playlistId: oauthRes.playlistId, reason: oauthRes.reason };
}


const prefetchedSet = new Set<string>();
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
 * Parses Google Takeout `watch-history.json` (and plain YouTube URL lists) locally.
 * Imports up to 2,500 unique entries per file; Takeout history contains no per-video watch percentage.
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

  const fastWatch = await fetchWatchDetails(videoId, userProxyUrl);
  if (fastWatch?.title) {
    return {
      title: fastWatch.title,
      channel: fastWatch.channel || "YouTube",
      durationSec: 0,
      thumbnail: fallback.thumbnail,
    };
  }

  try {
    const d = await fetchJsonTimeout<{ title?: string; author_name?: string; thumbnail_url?: string }>(
      `https://noembed.com/embed?url=https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
      3500
    );
    if (d?.title) {
      return {
        title: d.title,
        channel: d.author_name || "YouTube",
        durationSec: 0,
        thumbnail: d.thumbnail_url || fallback.thumbnail,
      };
    }
  } catch {}
  return fallback;
}

/* =========================================================================
   5. COMMENTS, CHANNELS & PLAYLISTS (All Cached)
   ========================================================================= */
export type YouTubeCommentSort = "top" | "newest";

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

  if (proxy) {
    try {
      const params = new URLSearchParams({ sort });
      if (cont) params.set("continuation", cont);
      else if (tok && sort === "top") params.set("token", tok);
      const d = await fetchJsonTimeout<{ comments?: YouTubeComment[]; disabled?: boolean; continuation?: string }>(
        `${proxy}/api/comments/${encodeURIComponent(videoId)}?${params.toString()}`,
        6000
      );
      if (Array.isArray(d?.comments)) {
        const out = { comments: d.comments, disabled: Boolean(d.disabled), continuation: d.continuation || "" };
        if (out.comments.length > 0 || out.disabled) cacheSet(ck, out, 5 * 60 * 1000);
        return out;
      }
    } catch {}
  }

  return { comments: [], disabled: false, continuation: "" };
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
  const ck = `channel:${channelId}:${tab}:${sort}:${q.toLowerCase()}:${continuation.slice(-16)}:${proxy}`;
  if (!opts?.bypassCache) {
    const cached = cacheGet<YouTubeChannelPage>(ck);
    if (cached) return cached;
  }

  if (proxy) {
    try {
      const qs = new URLSearchParams({
        tab,
        sort,
        ...(q ? { q } : {}),
        ...(continuation ? { continuation } : {}),
      }).toString();
      const d = await fetchJsonTimeout<YouTubeChannelPage>(
        `${proxy}/api/channel/${encodeURIComponent(channelId)}?${qs}`,
        7500
      );
      if (d && (d.name || Array.isArray(d.videos) || Array.isArray(d.playlists) || Array.isArray(d.shorts) || Array.isArray(d.live))) {
        const hasAnyContent =
          (d.videos?.length || 0) > 0 ||
          (d.playlists?.length || 0) > 0 ||
          (d.shorts?.length || 0) > 0 ||
          (d.live?.length || 0) > 0;
        if (hasAnyContent) cacheSet(ck, d, 5 * 60 * 1000);
        return d;
      }
    } catch {}
    return null;
  }

  try {
    const probes = PUBLIC_PIPED_INSTANCES.slice(0, 2).map(async (base) => {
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
        }>;
      }>(`${base}/channel/${encodeURIComponent(channelId)}`, 5000);
      return {
        channelId: d.id || channelId,
        name: d.name || "کانال یوتیوب",
        avatar: d.avatarUrl || "",
        banner: d.bannerUrl || "",
        description: d.description || "",
        subscriberCount: Number(d.subscriberCount) || 0,
        verified: Boolean(d.verified),
        videos: (d.relatedStreams || [])
          .map((x) => {
            const vid = extractVideoIdFromPipedUrl(x.url);
            if (!vid) return null;
            return {
              videoId: vid,
              title: x.title || "",
              channel: x.uploaderName || d.name || "",
              channelId: d.id || channelId,
              channelAvatar: d.avatarUrl || "",
              durationSec: Number(x.duration) || 0,
              isLive: x.duration === -1,
              thumbnail: x.thumbnail || getThumbnailUrl(vid, proxy),
              views: Number(x.views) || 0,
              uploadedText: x.uploadedDate || "",
            };
          })
          .filter((x): x is NonNullable<typeof x> => Boolean(x)),
      };
    });
    const out = await Promise.any(probes);
    cacheSet(ck, out, 5 * 60 * 1000);
    return out;
  } catch {
    return null;
  }
}

export async function fetchYouTubePlaylistItems(
  playlistId: string,
  userProxyUrl?: string,
  startVideoId?: string
): Promise<{ title: string; channel?: string; isMix?: boolean; items: MediaItem[] } | null> {
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const sv = (startVideoId || "").trim();
  const ck = `playlist:${playlistId}:${sv}:${proxy}`;
  const cached = cacheGet<{ title: string; channel?: string; isMix?: boolean; items: MediaItem[] }>(ck);
  if (cached) return cached;

  const now = Date.now();
  // 1. If user is connected via Google YouTube OAuth and playlist is not an RD Mix, try Official YouTube API v3
  //    so PRIVATE and UNLISTED personal playlists load 100% accurately!
  if (!playlistId.startsWith("RD")) {
    try {
      const oauthTok = await getYouTubeAccessToken(false).catch(() => null);
      if (oauthTok) {
        const oauthItems: MediaItem[] = [];
        let pageToken = "";
        for (let pg = 0; pg < 2; pg++) {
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
            if (!vid || vid.length !== 11 || title === "Deleted video" || title === "Private video") continue;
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
          if (!d.nextPageToken) break;
          pageToken = d.nextPageToken;
        }
        if (oauthItems.length > 0) {
          const res = {
            title: "پلی‌لیست یوتیوب",
            isMix: false,
            items: oauthItems,
          };
          cacheSet(ck, res, 4 * 60 * 1000);
          return res;
        }
      }
    } catch {}
  }

  if (proxy) {
    try {
      const qs = sv ? `?v=${encodeURIComponent(sv)}` : "";
      const d = await fetchJsonTimeout<{ title?: string; channel?: string; isMix?: boolean; items?: YouTubeVideoCard[] }>(
        `${proxy}/api/playlists/${encodeURIComponent(playlistId)}${qs}`,
        9000
      );
      if (Array.isArray(d?.items) && d.items.length > 0) {
        const res = {
          title: d.title || "پلی‌لیست یوتیوب",
          channel: d.channel,
          isMix: Boolean(d.isMix),
          items: d.items.map((x) => ({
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
        cacheSet(ck, res, 5 * 60 * 1000);
        return res;
      }
    } catch {}
  }

  return null;
}

/* =========================================================================
   6. PLAYABLE STREAM RESOLUTION (Cached 4 min, Zero Dead-Wait!)
   ========================================================================= */
export async function resolveYouTubePlayable(
  videoId: string,
  playlistId: string | undefined,
  mode: YouTubeEngineMode,
  userProxyUrl?: string,
  bypassCache = false
): Promise<ResolvedYouTubeStream> {
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const embedUrl = buildDirectEmbedUrl(videoId, playlistId, true);
  const baseFallback: ResolvedYouTubeStream = {
    source: "direct-embed",
    videoId,
    title: "",
    channel: "",
    durationSec: 0,
    thumbnail: getThumbnailUrl(videoId, proxy, true),
    qualities: [],
    related: [],
    embedUrl,
  };

  if (mode === "direct") return baseFallback;

  const ck = `stream:${videoId}:${proxy}`;
  if (!bypassCache) {
    const cached = cacheGet<ResolvedYouTubeStream>(ck);
    if (cached) return cached;
  }

  // Primary: Cloudflare Worker v3.0 (already races 3 InnerTube clients + Piped/Invidious!)
  if (proxy) {
    try {
      const d = await fetchJsonTimeout<Partial<ResolvedYouTubeStream>>(
        `${proxy}/api/streams/${encodeURIComponent(videoId)}${bypassCache ? "?fresh=1" : ""}`,
        10500
      );
      if (d?.videoUrl || d?.audioUrl || d?.hlsUrl) {
        const out: ResolvedYouTubeStream = {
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
          videoUrl: d.videoUrl,
          audioUrl: d.audioUrl,
          hlsUrl: d.hlsUrl,
          fallbackVideoUrls: Array.isArray(d.fallbackVideoUrls) ? d.fallbackVideoUrls : [],
          qualities: Array.isArray(d.qualities) ? d.qualities : [],
          subtitles: Array.isArray(d.subtitles) ? d.subtitles : [],
          related: Array.isArray(d.related) ? d.related : [],
          embedUrl,
        };
        cacheSet(ck, out, 4 * 60 * 1000);
        return out;
      }
    } catch (error) {
      // Preserve a short diagnostic for the player instead of silently hiding why relay failed.
      const relayError = error instanceof Error
        ? error.message.slice(0, 220)
        : "سرور رله پاسخ قابل پخشی برنگرداند.";
      return { ...baseFallback, relayError };
    }
    // The Worker returned JSON but no playable audio/video/HLS stream.
    return {
      ...baseFallback,
      relayError: "سرور رله برای این ویدیو استریم قابل پخشی برنگرداند؛ ممکن است نوع ویدیو، محدودیت مالک یا دسترسی منطقه‌ای مانع باشد.",
    };
  }

  // Only if NO Cloudflare Worker is configured at all: try public Piped instances
  const probes: Array<Promise<ResolvedYouTubeStream>> = PUBLIC_PIPED_INSTANCES.slice(0, 2).map(async (base) => {
    const d = await fetchJsonTimeout<{
      title?: string;
      uploader?: string;
      duration?: number;
      thumbnailUrl?: string;
      audioStreams?: Array<{ url?: string; bitrate?: number }>;
      videoStreams?: Array<{ url?: string; quality?: string; videoOnly?: boolean }>;
    }>(`${base}/streams/${encodeURIComponent(videoId)}`, 4500);

    const audioStreams = (d.audioStreams || []).filter((s) => s.url).sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
    const muxedVideos = (d.videoStreams || []).filter((s) => s.url && !s.videoOnly);
    if (!audioStreams.length && !muxedVideos.length) throw new Error("no streams");

    return {
      source: "piped" as const,
      videoId,
      title: d.title || "",
      channel: d.uploader || "",
      durationSec: Number(d.duration) || 0,
      thumbnail: d.thumbnailUrl || baseFallback.thumbnail,
      audioUrl: audioStreams[0]?.url,
      videoUrl: muxedVideos[0]?.url,
      qualities: muxedVideos.map((v) => ({ label: v.quality || "SD", url: v.url!, hasAudio: true })),
      embedUrl,
    };
  });

  try {
    const out = await Promise.any(probes);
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
