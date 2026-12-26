import type { MediaItem, YouTubeEngineMode } from "../types/planner";
import { PUBLIC_INVIDIOUS_INSTANCES, PUBLIC_PIPED_INSTANCES, SITE_YT_PROXY_URL } from "./ytConfig";
import { sanitizeUrl } from "./security";
import { uid } from "./storage";

export interface ParsedYouTubeInput {
  videoId?: string;
  playlistId?: string;
  canonicalUrl: string;
}

export interface YouTubeSearchResult {
  videoId: string;
  title: string;
  channel: string;
  durationSec: number;
  thumbnail: string;
  views?: number;
  uploadedText?: string;
}

export interface ResolvedYouTubeStream {
  source: "worker" | "piped" | "invidious" | "direct-embed";
  title: string;
  channel: string;
  durationSec: number;
  thumbnail: string;
  videoUrl?: string;
  audioUrl?: string;
  qualities: Array<{ label: string; url: string; hasAudio: boolean }>;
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

/**
 * Extracts YouTube videoId & playlistId from any YouTube URL, short link, embed, Shorts, or bare ID
 */
export function parseYouTubeInput(raw: string): ParsedYouTubeInput | null {
  const input = String(raw || "").trim();
  if (!input) return null;

  // Bare 11-char video ID
  if (/^[a-zA-Z0-9_-]{11}$/.test(input)) {
    return { videoId: input, canonicalUrl: `https://www.youtube.com/watch?v=${input}` };
  }

  // Bare playlist ID (PL..., OLAK..., RD..., UU...)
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
    } else if (host === "youtube.com" || host === "youtube-nocookie.com" || host.includes("piped") || host.includes("invidious") || host === "yewtu.be") {
      const vParam = u.searchParams.get("v");
      if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) {
        videoId = vParam;
      } else {
        const segs = u.pathname.split("/").filter(Boolean);
        if ((segs[0] === "shorts" || segs[0] === "embed" || segs[0] === "live" || segs[0] === "v") && segs[1] && /^[a-zA-Z0-9_-]{11}$/.test(segs[1])) {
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
  if (!sec || !Number.isFinite(sec) || sec <= 0) return "";
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const p = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${p(m)}:${p(r)}` : `${m}:${p(r)}`;
}

async function fetchJsonTimeout<T>(url: string, timeoutMs = 5500): Promise<T> {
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

/**
 * Searches YouTube via:
 * 1. User/Site Cloudflare Worker Proxy (fast, zero-VPN, works in filtered regions!)
 * 2. Parallel race across Piped & Invidious public instances
 */
export async function searchYouTube(
  query: string,
  userProxyUrl?: string
): Promise<{ items: YouTubeSearchResult[]; via: "worker" | "public" | "none" }> {
  const q = query.trim();
  if (!q) return { items: [], via: "none" };
  const proxy = getEffectiveProxyUrl(userProxyUrl);

  // 1. Dedicated Worker Proxy first
  if (proxy) {
    try {
      const data = await fetchJsonTimeout<{ items?: YouTubeSearchResult[] }>(
        `${proxy}/api/search?q=${encodeURIComponent(q)}`,
        6500
      );
      if (Array.isArray(data?.items) && data.items.length > 0) {
        return {
          items: data.items.map((it) => ({
            ...it,
            thumbnail: it.thumbnail || getThumbnailUrl(it.videoId, proxy),
          })),
          via: "worker",
        };
      }
    } catch {}
  }

  // 2. Race public Piped & Invidious APIs in parallel
  const probes: Array<Promise<YouTubeSearchResult[]>> = [
    ...PUBLIC_PIPED_INSTANCES.map(async (base) => {
      const data = await fetchJsonTimeout<{
        items?: Array<{
          type?: string;
          url?: string;
          title?: string;
          uploaderName?: string;
          duration?: number;
          thumbnail?: string;
          views?: number;
          uploadedDate?: string;
        }>;
      }>(`${base}/search?q=${encodeURIComponent(q)}&filter=videos`, 5500);
      const list = (data.items || [])
        .filter((x) => !x.type || x.type === "stream")
        .map((x) => {
          const vid = extractVideoIdFromPipedUrl(x.url);
          return {
            videoId: vid,
            title: x.title || "ویدیو بدون عنوان",
            channel: x.uploaderName || "",
            durationSec: Number(x.duration) || 0,
            thumbnail: x.thumbnail || getThumbnailUrl(vid, proxy),
            views: x.views,
            uploadedText: x.uploadedDate,
          };
        })
        .filter((x) => Boolean(x.videoId));
      if (!list.length) throw new Error("empty");
      return list;
    }),
    ...PUBLIC_INVIDIOUS_INSTANCES.map(async (base) => {
      const data = await fetchJsonTimeout<
        Array<{
          type?: string;
          videoId?: string;
          title?: string;
          author?: string;
          lengthSeconds?: number;
          viewCount?: number;
          publishedText?: string;
          videoThumbnails?: Array<{ url?: string; quality?: string }>;
        }>
      >(`${base}/api/v1/search?q=${encodeURIComponent(q)}&type=video`, 5500);
      const list = (Array.isArray(data) ? data : [])
        .filter((x) => x.videoId)
        .map((x) => ({
          videoId: x.videoId!,
          title: x.title || "ویدیو بدون عنوان",
          channel: x.author || "",
          durationSec: Number(x.lengthSeconds) || 0,
          thumbnail: x.videoThumbnails?.[0]?.url || getThumbnailUrl(x.videoId!, proxy),
          views: x.viewCount,
          uploadedText: x.publishedText,
        }));
      if (!list.length) throw new Error("empty");
      return list;
    }),
  ];

  try {
    const items = await Promise.any(probes);
    return { items: items.slice(0, 24), via: "public" };
  } catch {
    return { items: [], via: "none" };
  }
}

/**
 * Fetches metadata (title, channel, thumbnail) for a single YouTube video
 */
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

  // Fast lightweight noembed (works reliably without API key) + Piped race
  const probes: Array<Promise<{ title: string; channel: string; durationSec: number; thumbnail: string }>> = [
    (async () => {
      const d = await fetchJsonTimeout<{ title?: string; author_name?: string; thumbnail_url?: string }>(
        `https://noembed.com/embed?url=https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
        4000
      );
      if (!d?.title) throw new Error("noembed");
      return {
        title: d.title,
        channel: d.author_name || "YouTube",
        durationSec: 0,
        thumbnail: d.thumbnail_url || fallback.thumbnail,
      };
    })(),
    ...PUBLIC_PIPED_INSTANCES.slice(0, 2).map(async (base) => {
      const d = await fetchJsonTimeout<{ title?: string; uploader?: string; duration?: number; thumbnailUrl?: string }>(
        `${base}/streams/${encodeURIComponent(videoId)}`,
        4500
      );
      if (!d?.title) throw new Error("piped");
      return {
        title: d.title,
        channel: d.uploader || "YouTube",
        durationSec: Number(d.duration) || 0,
        thumbnail: d.thumbnailUrl || fallback.thumbnail,
      };
    }),
  ];

  try {
    return await Promise.any(probes);
  } catch {
    return fallback;
  }
}

/**
 * Expands a YouTube Playlist ID into all its videos (title, channel, duration, thumbnail)
 */
export async function fetchYouTubePlaylistItems(
  playlistId: string,
  userProxyUrl?: string
): Promise<{ title: string; items: MediaItem[] } | null> {
  const proxy = getEffectiveProxyUrl(userProxyUrl);
  const now = Date.now();

  if (proxy) {
    try {
      const d = await fetchJsonTimeout<{ title?: string; items?: YouTubeSearchResult[] }>(
        `${proxy}/api/playlists/${encodeURIComponent(playlistId)}`,
        7000
      );
      if (Array.isArray(d?.items) && d.items.length > 0) {
        return {
          title: d.title || "پلی‌لیست یوتیوب",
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

  const probes: Array<Promise<{ title: string; items: MediaItem[] }>> = [
    ...PUBLIC_PIPED_INSTANCES.map(async (base) => {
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
    }),
    ...PUBLIC_INVIDIOUS_INSTANCES.map(async (base) => {
      const d = await fetchJsonTimeout<{
        title?: string;
        videos?: Array<{ videoId?: string; title?: string; author?: string; lengthSeconds?: number }>;
      }>(`${base}/api/v1/playlists/${encodeURIComponent(playlistId)}`, 6000);
      const list = (d.videos || [])
        .filter((x) => x.videoId)
        .map((x) => ({
          id: uid("mi"),
          kind: "youtube" as const,
          title: x.title || "ویدیو",
          channel: x.author || "",
          durationSec: Number(x.lengthSeconds) || 0,
          videoId: x.videoId!,
          playlistId,
          url: `https://www.youtube.com/watch?v=${x.videoId}&list=${playlistId}`,
          thumbnail: getThumbnailUrl(x.videoId!, proxy),
          addedAt: now,
          updatedAt: now,
        }));
      if (!list.length) throw new Error("empty");
      return { title: d.title || "پلی‌لیست یوتیوب", items: list };
    }),
  ];

  try {
    return await Promise.any(probes);
  } catch {
    return null;
  }
}

/**
 * Resolves the best playable stream for a YouTube video:
 * - In "direct" mode -> returns privacy-enhanced youtube-nocookie embed immediately
 * - In "proxy" or "auto" mode -> resolves native HTML5 audio/video streams via Worker Proxy (0-VPN!) or Piped/Invidious relay,
 *   and gracefully includes direct embedUrl as instant fallback.
 */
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
    title: "",
    channel: "",
    durationSec: 0,
    thumbnail: getThumbnailUrl(videoId, proxy),
    qualities: [],
    embedUrl,
  };

  if (mode === "direct") return baseFallback;

  // 1. Dedicated Cloudflare Worker Proxy (best for filtered regions without VPN!)
  if (proxy) {
    try {
      const d = await fetchJsonTimeout<{
        title?: string;
        channel?: string;
        durationSec?: number;
        thumbnail?: string;
        videoUrl?: string;
        audioUrl?: string;
        qualities?: Array<{ label: string; url: string; hasAudio: boolean }>;
      }>(`${proxy}/api/streams/${encodeURIComponent(videoId)}`, 7000);
      if (d?.videoUrl || d?.audioUrl) {
        return {
          source: "worker",
          title: d.title || "",
          channel: d.channel || "",
          durationSec: Number(d.durationSec) || 0,
          thumbnail: d.thumbnail || baseFallback.thumbnail,
          videoUrl: d.videoUrl,
          audioUrl: d.audioUrl,
          qualities: Array.isArray(d.qualities) ? d.qualities : [],
          embedUrl,
        };
      }
    } catch {}
  }

  // 2. Public Piped / Invidious stream resolution (works without VPN when those relays are reachable)
  const probes: Array<Promise<ResolvedYouTubeStream>> = [
    ...PUBLIC_PIPED_INSTANCES.map(async (base) => {
      const d = await fetchJsonTimeout<{
        title?: string;
        uploader?: string;
        duration?: number;
        thumbnailUrl?: string;
        audioStreams?: Array<{ url?: string; bitrate?: number; mimeType?: string }>;
        videoStreams?: Array<{ url?: string; quality?: string; videoOnly?: boolean; mimeType?: string }>;
      }>(`${base}/streams/${encodeURIComponent(videoId)}`, 5500);

      const audioStreams = (d.audioStreams || [])
        .filter((s) => s.url)
        .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
      const muxedVideos = (d.videoStreams || []).filter((s) => s.url && !s.videoOnly);

      if (!audioStreams.length && !muxedVideos.length) throw new Error("no streams");
      return {
        source: "piped" as const,
        title: d.title || "",
        channel: d.uploader || "",
        durationSec: Number(d.duration) || 0,
        thumbnail: d.thumbnailUrl || baseFallback.thumbnail,
        audioUrl: audioStreams[0]?.url,
        videoUrl: muxedVideos[0]?.url,
        qualities: muxedVideos.map((v) => ({
          label: v.quality || "SD",
          url: v.url!,
          hasAudio: true,
        })),
        embedUrl,
      };
    }),
    ...PUBLIC_INVIDIOUS_INSTANCES.map(async (base) => {
      const d = await fetchJsonTimeout<{
        title?: string;
        author?: string;
        lengthSeconds?: number;
        formatStreams?: Array<{ url?: string; qualityLabel?: string }>;
        adaptiveFormats?: Array<{ url?: string; type?: string; bitrate?: string }>;
      }>(`${base}/api/v1/videos/${encodeURIComponent(videoId)}`, 5500);

      const muxed = (d.formatStreams || []).filter((f) => f.url);
      const audio = (d.adaptiveFormats || []).filter((f) => f.url && f.type?.startsWith("audio/"));
      if (!muxed.length && !audio.length) throw new Error("no streams");

      return {
        source: "invidious" as const,
        title: d.title || "",
        channel: d.author || "",
        durationSec: Number(d.lengthSeconds) || 0,
        thumbnail: baseFallback.thumbnail,
        videoUrl: muxed[muxed.length - 1]?.url,
        audioUrl: audio[0]?.url || muxed[0]?.url,
        qualities: muxed.map((v) => ({
          label: v.qualityLabel || "360p",
          url: v.url!,
          hasAudio: true,
        })),
        embedUrl,
      };
    }),
  ];

  try {
    return await Promise.any(probes);
  } catch {
    return baseFallback;
  }
}

export const CURATED_EXPLORE_TOPICS: Array<{ label: string; query: string }> = [
  { label: "موزیک Lo-Fi تمرکز", query: "lofi hip hop beats to study relax" },
  { label: "موزیک بی‌کلام پیانو", query: "peaceful piano study music instrumental" },
  { label: "یادگیری زبان انگلیسی", query: "english listening practice daily conversation" },
  { label: "جاوااسکریپت و ری‌اکت", query: "javascript react typescript tutorial course" },
  { label: "هوش مصنوعی و پایتون", query: "machine learning python tutorial" },
  { label: "صدای باران و طبیعت", query: "rain sounds for studying focus" },
];
