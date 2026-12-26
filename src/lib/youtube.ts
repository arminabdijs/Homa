import type { MediaItem, YouTubeEngineMode } from "../types/planner";
import { PUBLIC_INVIDIOUS_INSTANCES, PUBLIC_PIPED_INSTANCES, SITE_YT_PROXY_URL } from "./ytConfig";
import { sanitizeUrl } from "./security";
import { uid } from "./storage";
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
}

export interface YouTubeChannelPage {
  channelId: string;
  name: string;
  avatar?: string;
  banner?: string;
  description?: string;
  subscriberCount: number;
  verified?: boolean;
  videos: YouTubeVideoCard[];
}

export interface ResolvedYouTubeStream {
  source: "worker" | "piped" | "invidious" | "direct-embed";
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
  qualities: Array<{ label: string; url: string; hasAudio: boolean }>;
  subtitles?: Array<{ label: string; code: string; url: string }>;
  related?: YouTubeVideoCard[];
  embedUrl: string;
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

export function getThumbnailUrl(videoId: string, proxyBaseUrl?: string): string {
  const proxy = normalizeBaseUrl(proxyBaseUrl);
  if (proxy) return `${proxy}/api/thumb/${encodeURIComponent(videoId)}`;
  return `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`;
}

export function buildDirectEmbedUrl(videoId?: string, playlistId?: string, autoplay = true): string {
  const params = new URLSearchParams({
    rel: "0",
    modestbranding: "1",
    playsinline: "1",
    autoplay: autoplay ? "1" : "0",
  });
  if (videoId) {
    if (playlistId) params.set("list", playlistId);
    return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?${params.toString()}`;
  }
  if (playlistId) {
    params.set("listType", "playlist");
    params.set("list", playlistId);
    return `https://www.youtube-nocookie.com/embed/videoseries?${params.toString()}`;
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

export function formatCompactCount(num?: number): string {
  if (!num || !Number.isFinite(num) || num <= 0) return "";
  if (num >= 1_000_000_000) return `${toFaDigits((num / 1_000_000_000).toFixed(1).replace(/\.0$/, ""))} میلیارد`;
  if (num >= 1_000_000) return `${toFaDigits((num / 1_000_000).toFixed(1).replace(/\.0$/, ""))} میلیون`;
  if (num >= 1_000) return `${toFaDigits((num / 1_000).toFixed(num >= 100_000 ? 0 : 1).replace(/\.0$/, ""))} هزار`;
  return toFaDigits(num);
}

async function fetchJsonTimeout<T>(url: string, timeoutMs = 6000): Promise<T> {
  const ctrl = new AbortController();
  const id = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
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
   1. HOME / TRENDING FEED
   ========================================================================= */
export async function fetchTrendingVideos(
  region = "US",
  userProxyUrl?: string
): Promise<{ items: YouTubeVideoCard[]; via: "worker" | "public" | "none" }> {
  const proxy = getEffectiveProxyUrl(userProxyUrl);

  if (proxy) {
    try {
      const d = await fetchJsonTimeout<{ items?: YouTubeVideoCard[] }>(
        `${proxy}/api/trending?region=${encodeURIComponent(region)}`,
        7000
      );
      if (Array.isArray(d?.items) && d.items.length > 0) {
        return { items: d.items, via: "worker" };
      }
    } catch {}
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
      >(`${base}/trending?region=${encodeURIComponent(region)}`, 5500);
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
      >(`${base}/api/v1/trending?region=${encodeURIComponent(region)}`, 5500);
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
    return { items: items.slice(0, 32), via: "public" };
  } catch {
    return { items: [], via: "none" };
  }
}

/* =========================================================================
   2. LIVE AUTOCOMPLETE SUGGESTIONS
   ========================================================================= */
export async function fetchSearchSuggestions(query: string, userProxyUrl?: string): Promise<string[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const proxy = getEffectiveProxyUrl(userProxyUrl);

  if (proxy) {
    try {
      const d = await fetchJsonTimeout<{ suggestions?: string[] }>(
        `${proxy}/api/suggestions?q=${encodeURIComponent(q)}`,
        3000
      );
      if (Array.isArray(d?.suggestions)) return d.suggestions.slice(0, 8);
    } catch {}
  }

  try {
    const probes = PUBLIC_PIPED_INSTANCES.slice(0, 2).map((b) =>
      fetchJsonTimeout<string[]>(`${b}/suggestions?query=${encodeURIComponent(q)}`, 3000)
    );
    const list = await Promise.any(probes);
    return Array.isArray(list) ? list.filter((x) => typeof x === "string").slice(0, 8) : [];
  } catch {
    return [];
  }
}

/* =========================================================================
   3. FULL YOUTUBE SEARCH (VIDEOS + CHANNELS + PLAYLISTS)
   ========================================================================= */
export type YouTubeSearchFilter = "all" | "videos" | "channels" | "playlists";

export async function searchYouTubeFull(
  query: string,
  filter: YouTubeSearchFilter = "all",
  userProxyUrl?: string
): Promise<{
  items: YouTubeVideoCard[];
  channels: YouTubeChannelCard[];
  playlists: YouTubePlaylistCard[];
  via: "worker" | "public" | "none";
}> {
  const q = query.trim();
  if (!q) return { items: [], channels: [], playlists: [], via: "none" };
  const proxy = getEffectiveProxyUrl(userProxyUrl);

  if (proxy) {
    try {
      const d = await fetchJsonTimeout<{
        items?: YouTubeVideoCard[];
        channels?: YouTubeChannelCard[];
        playlists?: YouTubePlaylistCard[];
      }>(`${proxy}/api/search?q=${encodeURIComponent(q)}&filter=${encodeURIComponent(filter)}`, 7000);
      if (
        (Array.isArray(d?.items) && d.items.length > 0) ||
        (Array.isArray(d?.channels) && d.channels.length > 0) ||
        (Array.isArray(d?.playlists) && d.playlists.length > 0)
      ) {
        return {
          items: (d.items || []).map((it) => ({
            ...it,
            thumbnail: it.thumbnail || getThumbnailUrl(it.videoId, proxy),
          })),
          channels: d.channels || [],
          playlists: d.playlists || [],
          via: "worker",
        };
      }
    } catch {}
  }

  // Fallback to public Piped / Invidious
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
    }>(`${base}/search?q=${encodeURIComponent(q)}&filter=${filter}`, 5500);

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
    return { ...res, via: "public" };
  } catch {
    return { items: [], channels: [], playlists: [], via: "none" };
  }
}

export async function searchYouTube(query: string, userProxyUrl?: string) {
  const r = await searchYouTubeFull(query, "videos", userProxyUrl);
  return { items: r.items, via: r.via };
}

/* =========================================================================
   4. METADATA, COMMENTS, CHANNELS & PLAYLISTS
   ========================================================================= */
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

  if (proxy) {
    try {
      const d = await fetchJsonTimeout<{ title?: string; channel?: string; durationSec?: number; thumbnail?: string }>(
        `${proxy}/api/streams/${encodeURIComponent(videoId)}`,
        5500
      );
      if (d?.title) {
        return {
          title: d.title,
          channel: d.channel || "YouTube",
          durationSec: Number(d.durationSec) || 0,
          thumbnail: d.thumbnail || fallback.thumbnail,
        };
      }
    } catch {}
  }

  try {
    const d = await fetchJsonTimeout<{ title?: string; author_name?: string; thumbnail_url?: string }>(
      `https://noembed.com/embed?url=https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
      4000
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

export async function fetchYouTubeComments(
  videoId: string,
  userProxyUrl?: string
): Promise<{ comments: YouTubeComment[]; disabled: boolean }> {
  const proxy = getEffectiveProxyUrl(userProxyUrl);

  if (proxy) {
    try {
      const d = await fetchJsonTimeout<{ comments?: YouTubeComment[]; disabled?: boolean }>(
        `${proxy}/api/comments/${encodeURIComponent(videoId)}`,
        6500
      );
      if (Array.isArray(d?.comments)) {
        return { comments: d.comments, disabled: Boolean(d.disabled) };
      }
    } catch {}
  }

  try {
    const probes = PUBLIC_PIPED_INSTANCES.slice(0, 2).map(async (base) => {
      const d = await fetchJsonTimeout<{
        disabled?: boolean;
        comments?: Array<{
          commentId?: string;
          author?: string;
          thumbnail?: string;
          commentText?: string;
          likeCount?: number;
          commentedTime?: string;
          hearted?: boolean;
          pinned?: boolean;
          verified?: boolean;
          replyCount?: number;
        }>;
      }>(`${base}/comments/${encodeURIComponent(videoId)}`, 5500);
      return {
        disabled: Boolean(d.disabled),
        comments: (d.comments || []).slice(0, 30).map((c) => ({
          id: c.commentId || uid("cm"),
          author: c.author || "کاربر یوتیوب",
          avatar: c.thumbnail || "",
          text: c.commentText || "",
          likes: Number(c.likeCount) || 0,
          time: c.commentedTime || "",
          hearted: Boolean(c.hearted),
          pinned: Boolean(c.pinned),
          verified: Boolean(c.verified),
          replyCount: Number(c.replyCount) || 0,
        })),
      };
    });
    return await Promise.any(probes);
  } catch {
    return { comments: [], disabled: false };
  }
}

export async function fetchYouTubeChannel(
  channelId: string,
  userProxyUrl?: string
): Promise<YouTubeChannelPage | null> {
  const proxy = getEffectiveProxyUrl(userProxyUrl);

  if (proxy) {
    try {
      const d = await fetchJsonTimeout<YouTubeChannelPage>(
        `${proxy}/api/channel/${encodeURIComponent(channelId)}`,
        7000
      );
      if (d?.name || Array.isArray(d?.videos)) return d;
    } catch {}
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
      }>(`${base}/channel/${encodeURIComponent(channelId)}`, 6000);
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
    return await Promise.any(probes);
  } catch {
    return null;
  }
}

export async function fetchYouTubePlaylistItems(
  playlistId: string,
  userProxyUrl?: string
): Promise<{ title: string; channel?: string; items: MediaItem[] } | null> {
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const now = Date.now();

  if (proxy) {
    try {
      const d = await fetchJsonTimeout<{ title?: string; channel?: string; items?: YouTubeVideoCard[] }>(
        `${proxy}/api/playlists/${encodeURIComponent(playlistId)}`,
        7500
      );
      if (Array.isArray(d?.items) && d.items.length > 0) {
        return {
          title: d.title || "پلی‌لیست یوتیوب",
          channel: d.channel,
          items: d.items.map((x) => ({
            id: uid("mi"),
            kind: "youtube",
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
      }
    } catch {}
  }

  const probes: Array<Promise<{ title: string; items: MediaItem[] }>> = PUBLIC_PIPED_INSTANCES.map(async (base) => {
    const d = await fetchJsonTimeout<{
      name?: string;
      relatedStreams?: Array<{ url?: string; title?: string; uploaderName?: string; duration?: number; thumbnail?: string }>;
    }>(`${base}/playlists/${encodeURIComponent(playlistId)}`, 6000);
    const list = (d.relatedStreams || [])
      .map((x) => {
        const vid = extractVideoIdFromPipedUrl(x.url);
        if (!vid) return null;
        return {
          id: uid("mi"),
          kind: "youtube" as const,
          title: x.title || "ویدیو",
          channel: x.uploaderName || "",
          durationSec: Number(x.duration) || 0,
          videoId: vid,
          playlistId,
          url: `https://www.youtube.com/watch?v=${vid}&list=${playlistId}`,
          thumbnail: x.thumbnail || getThumbnailUrl(vid, proxy),
          addedAt: now,
          updatedAt: now,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
    if (!list.length) throw new Error("empty");
    return { title: d.name || "پلی‌لیست یوتیوب", items: list };
  });

  try {
    return await Promise.any(probes);
  } catch {
    return null;
  }
}

/* =========================================================================
   5. WATCH STREAM + FULL DETAILS + RELATED VIDEOS
   ========================================================================= */
export async function resolveYouTubePlayable(
  videoId: string,
  playlistId: string | undefined,
  mode: YouTubeEngineMode,
  userProxyUrl?: string
): Promise<ResolvedYouTubeStream> {
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const embedUrl = buildDirectEmbedUrl(videoId, playlistId, true);
  const baseFallback: ResolvedYouTubeStream = {
    source: "direct-embed",
    videoId,
    title: "",
    channel: "",
    durationSec: 0,
    thumbnail: getThumbnailUrl(videoId, proxy),
    qualities: [],
    related: [],
    embedUrl,
  };

  if (mode === "direct") return baseFallback;

  if (proxy) {
    try {
      const d = await fetchJsonTimeout<Partial<ResolvedYouTubeStream>>(
        `${proxy}/api/streams/${encodeURIComponent(videoId)}`,
        7500
      );
      if (d?.videoUrl || d?.audioUrl || d?.title) {
        return {
          source: "worker",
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
          qualities: Array.isArray(d.qualities) ? d.qualities : [],
          subtitles: Array.isArray(d.subtitles) ? d.subtitles : [],
          related: Array.isArray(d.related) ? d.related : [],
          embedUrl,
        };
      }
    } catch {}
  }

  const probes: Array<Promise<ResolvedYouTubeStream>> = PUBLIC_PIPED_INSTANCES.map(async (base) => {
    const d = await fetchJsonTimeout<{
      title?: string;
      description?: string;
      uploader?: string;
      uploaderUrl?: string;
      uploaderAvatar?: string;
      uploaderVerified?: boolean;
      uploaderSubscriberCount?: number;
      views?: number;
      likes?: number;
      uploadDate?: string;
      duration?: number;
      livestream?: boolean;
      thumbnailUrl?: string;
      audioStreams?: Array<{ url?: string; bitrate?: number }>;
      videoStreams?: Array<{ url?: string; quality?: string; videoOnly?: boolean }>;
      relatedStreams?: Array<{
        type?: string;
        url?: string;
        title?: string;
        uploaderName?: string;
        uploaderUrl?: string;
        uploaderAvatar?: string;
        duration?: number;
        thumbnail?: string;
        views?: number;
        uploadedDate?: string;
      }>;
    }>(`${base}/streams/${encodeURIComponent(videoId)}`, 5500);

    const audioStreams = (d.audioStreams || [])
      .filter((s) => s.url)
      .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
    const muxedVideos = (d.videoStreams || []).filter((s) => s.url && !s.videoOnly);

    if (!audioStreams.length && !muxedVideos.length) throw new Error("no streams");

    const related: YouTubeVideoCard[] = (d.relatedStreams || [])
      .filter((x) => !x.type || x.type === "stream")
      .map((x) => {
        const rid = extractVideoIdFromPipedUrl(x.url);
        if (!rid) return null;
        return {
          videoId: rid,
          title: x.title || "",
          channel: x.uploaderName || "",
          channelId: extractChannelIdFromUrl(x.uploaderUrl),
          channelAvatar: x.uploaderAvatar || "",
          durationSec: Number(x.duration) || 0,
          isLive: x.duration === -1,
          thumbnail: x.thumbnail || getThumbnailUrl(rid, proxy),
          views: Number(x.views) || 0,
          uploadedText: x.uploadedDate || "",
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
      .slice(0, 18);

    return {
      source: "piped" as const,
      videoId,
      title: d.title || "",
      description: d.description || "",
      channel: d.uploader || "",
      channelId: extractChannelIdFromUrl(d.uploaderUrl),
      channelAvatar: d.uploaderAvatar || "",
      channelVerified: Boolean(d.uploaderVerified),
      subscriberCount: Number(d.uploaderSubscriberCount) || 0,
      views: Number(d.views) || 0,
      likes: Number(d.likes) || 0,
      uploadDate: d.uploadDate || "",
      durationSec: Number(d.duration) || 0,
      isLive: Boolean(d.livestream),
      thumbnail: d.thumbnailUrl || baseFallback.thumbnail,
      audioUrl: audioStreams[0]?.url,
      videoUrl: muxedVideos[0]?.url,
      qualities: muxedVideos.map((v) => ({
        label: v.quality || "SD",
        url: v.url!,
        hasAudio: true,
      })),
      related,
      embedUrl,
    };
  });

  try {
    return await Promise.any(probes);
  } catch {
    return baseFallback;
  }
}

export const YOUTUBE_CATEGORIES: Array<{ id: string; label: string; query: string | null }> = [
  { id: "all", label: "همه (داغ‌ترین‌ها)", query: null },
  { id: "music", label: "موزیک", query: "top music hits official video 2026" },
  { id: "lofi", label: "موزیک Lo-Fi تمرکز", query: "lofi hip hop beats to study relax" },
  { id: "piano", label: "موزیک بی‌کلام پیانو", query: "peaceful piano study music instrumental" },
  { id: "code", label: "جاوااسکریپت و برنامه‌نویسی", query: "javascript react typescript full course tutorial" },
  { id: "ai", label: "هوش مصنوعی و فناوری", query: "artificial intelligence tech news machine learning" },
  { id: "english", label: "یادگیری زبان انگلیسی", query: "english listening practice daily conversation" },
  { id: "gaming", label: "گیمینگ", query: "gaming gameplay walkthrough highlights" },
  { id: "podcast", label: "پادکست و گفتگو", query: "podcast interview technology science" },
  { id: "science", label: "علم و مستند", query: "science documentary space physics explained" },
  { id: "sports", label: "ورزش", query: "football highlights sports moments" },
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
