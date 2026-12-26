/**
 * Cloudflare Worker v2.0 — Complete Censorship-Resilient YouTube Relay
 * Powers full YouTube experience (Home/Trending, Search, Autocomplete, Watch,
 * Related Videos, Comments, Channels, Playlists, Thumbnails, Avatars & Media)
 * smoothly WITHOUT VPN!
 */

const PIPED_BACKENDS = [
  "https://pipedapi.kavin.rocks",
  "https://pipedapi.adminforge.de",
  "https://pipedapi.r4fo.com",
  "https://api.piped.private.coffee",
];

const INVIDIOUS_BACKENDS = [
  "https://inv.nadeko.net",
  "https://yewtu.be",
];

const ALLOWED_MEDIA_HOST_SUFFIXES = [
  "googlevideo.com",
  "ytimg.com",
  "ggpht.com",
  "googleusercontent.com",
  "pipedproxy.kavin.rocks",
  "kavin.rocks",
  "adminforge.de",
  "r4fo.com",
  "private.coffee",
  "nadeko.net",
  "yewtu.be",
];

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "*";
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Range, Content-Type",
    "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges, Content-Type",
    "Vary": "Origin",
  };
}

function jsonResponse(data, request, status = 200, cacheSec = 120) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": `public, max-age=${cacheSec}`,
      ...corsHeaders(request),
    },
  });
}

function isAllowedHost(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:") return false;
    return ALLOWED_MEDIA_HOST_SUFFIXES.some(
      (suf) => u.hostname === suf || u.hostname.endsWith("." + suf)
    );
  } catch {
    return false;
  }
}

async function fetchJsonFirst(urls, timeoutMs = 7000) {
  const probes = urls.map(async (u) => {
    const ctrl = new AbortController();
    const id = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(u, {
        signal: ctrl.signal,
        headers: { "User-Agent": "SecondBrainYouTubeRelay/2.0" },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } finally {
      clearTimeout(id);
    }
  });
  return Promise.any(probes);
}

function extractVid(urlPath = "") {
  const m = String(urlPath).match(/[?&]v=([a-zA-Z0-9_-]{11})/) || String(urlPath).match(/\/([a-zA-Z0-9_-]{11})$/);
  return m ? m[1] : "";
}

function extractChannelId(urlPath = "") {
  const m = String(urlPath).match(/\/channel\/([a-zA-Z0-9_-]+)/);
  return m ? m[1] : "";
}

function extractPlaylistId(urlPath = "") {
  const m = String(urlPath).match(/[?&]list=([a-zA-Z0-9_-]+)/);
  return m ? m[1] : "";
}

function wrapImg(originBase, rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  if (rawUrl.startsWith("//")) rawUrl = "https:" + rawUrl;
  if (!isAllowedHost(rawUrl)) return "";
  return `${originBase}/api/img?url=${encodeURIComponent(rawUrl)}`;
}

function mapPipedVideo(originBase, x) {
  const videoId = extractVid(x.url);
  if (!videoId) return null;
  const dur = Number(x.duration);
  return {
    type: "video",
    videoId,
    title: x.title || "",
    channel: x.uploaderName || "",
    channelId: extractChannelId(x.uploaderUrl),
    channelAvatar: wrapImg(originBase, x.uploaderAvatar),
    channelVerified: Boolean(x.uploaderVerified),
    durationSec: Number.isFinite(dur) ? dur : 0,
    isLive: dur === -1,
    thumbnail: `${originBase}/api/thumb/${videoId}`,
    views: Number(x.views) || 0,
    uploadedText: x.uploadedDate || "",
    shortDescription: x.shortDescription || "",
  };
}

function mapInvidiousVideo(originBase, x) {
  if (!x?.videoId) return null;
  const dur = Number(x.lengthSeconds) || 0;
  return {
    type: "video",
    videoId: x.videoId,
    title: x.title || "",
    channel: x.author || "",
    channelId: x.authorId || "",
    channelAvatar: "",
    channelVerified: Boolean(x.authorVerified),
    durationSec: x.liveNow ? -1 : dur,
    isLive: Boolean(x.liveNow),
    thumbnail: `${originBase}/api/thumb/${x.videoId}`,
    views: Number(x.viewCount) || 0,
    uploadedText: x.publishedText || "",
    shortDescription: x.description || "",
  };
}

export default {
  async fetch(request) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    const url = new URL(request.url);
    const originBase = `${url.protocol}//${url.host}`;
    const path = url.pathname;
    const wrapMedia = (rawUrl) => `${originBase}/api/media?url=${encodeURIComponent(rawUrl)}`;

    try {
      // 0. Health check
      if (path === "/" || path === "/health") {
        return jsonResponse({ ok: true, version: "2.0", service: "second-brain-youtube-relay" }, request, 200, 60);
      }

      // 1. Proxied Video Thumbnail (/api/thumb/:videoId)
      const thumbMatch = path.match(/^\/api\/thumb\/([a-zA-Z0-9_-]{11})$/);
      if (thumbMatch) {
        const vid = thumbMatch[1];
        const imgRes = await fetch(`https://i.ytimg.com/vi/${vid}/hqdefault.jpg`);
        return new Response(imgRes.body, {
          status: imgRes.status,
          headers: {
            "Content-Type": imgRes.headers.get("Content-Type") || "image/jpeg",
            "Cache-Control": "public, max-age=86400",
            ...corsHeaders(request),
          },
        });
      }

      // 2. Proxied Channel Avatar / Banner Image (/api/img?url=...)
      if (path === "/api/img") {
        const target = url.searchParams.get("url") || "";
        if (!isAllowedHost(target)) {
          return jsonResponse({ error: "Image host not allowed" }, request, 403, 0);
        }
        const imgRes = await fetch(target, { headers: { "User-Agent": "Mozilla/5.0" } });
        return new Response(imgRes.body, {
          status: imgRes.status,
          headers: {
            "Content-Type": imgRes.headers.get("Content-Type") || "image/jpeg",
            "Cache-Control": "public, max-age=86400",
            ...corsHeaders(request),
          },
        });
      }

      // 3. Trending / Home Feed (/api/trending?region=US)
      if (path === "/api/trending") {
        const region = (url.searchParams.get("region") || "US").toUpperCase().slice(0, 2);
        const data = await fetchJsonFirst([
          ...PIPED_BACKENDS.map((b) => `${b}/trending?region=${encodeURIComponent(region)}`),
          ...INVIDIOUS_BACKENDS.map((b) => `${b}/api/v1/trending?region=${encodeURIComponent(region)}`),
        ]);
        const list = Array.isArray(data) ? data : [];
        const items = list
          .map((x) => (x.videoId ? mapInvidiousVideo(originBase, x) : mapPipedVideo(originBase, x)))
          .filter(Boolean)
          .slice(0, 32);
        return jsonResponse({ items }, request, 200, 300);
      }

      // 4. Live Search Autocomplete Suggestions (/api/suggestions?q=...)
      if (path === "/api/suggestions") {
        const q = (url.searchParams.get("q") || "").trim();
        if (!q) return jsonResponse({ suggestions: [] }, request, 200, 60);
        try {
          const data = await fetchJsonFirst(
            PIPED_BACKENDS.map((b) => `${b}/suggestions?query=${encodeURIComponent(q)}`),
            3500
          );
          const suggestions = Array.isArray(data) ? data.filter((s) => typeof s === "string").slice(0, 8) : [];
          return jsonResponse({ suggestions }, request, 200, 300);
        } catch {
          return jsonResponse({ suggestions: [] }, request, 200, 60);
        }
      }

      // 5. Full Search (/api/search?q=...&filter=all|videos|channels|playlists)
      if (path === "/api/search") {
        const q = (url.searchParams.get("q") || "").trim();
        const filter = (url.searchParams.get("filter") || "all").trim();
        if (!q) return jsonResponse({ items: [], channels: [], playlists: [] }, request);

        const pipedFilter = ["all", "videos", "channels", "playlists", "music_songs"].includes(filter) ? filter : "all";
        const data = await fetchJsonFirst([
          ...PIPED_BACKENDS.map((b) => `${b}/search?q=${encodeURIComponent(q)}&filter=${pipedFilter}`),
          ...INVIDIOUS_BACKENDS.map((b) => `${b}/api/v1/search?q=${encodeURIComponent(q)}&type=${filter === "channels" ? "channel" : filter === "playlists" ? "playlist" : "all"}`),
        ]);

        const rawItems = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
        const videos = [];
        const channels = [];
        const playlists = [];

        for (const x of rawItems) {
          if (x.type === "channel") {
            const cid = x.authorId || extractChannelId(x.url);
            if (!cid) continue;
            const rawAvatar = x.thumbnail || x.authorThumbnails?.[0]?.url || "";
            channels.push({
              channelId: cid,
              name: x.name || x.author || "",
              avatar: wrapImg(originBase, rawAvatar),
              subscribers: Number(x.subscribers ?? x.subCount) || 0,
              videosCount: Number(x.videos ?? x.videoCount) || 0,
              description: x.description || "",
              verified: Boolean(x.verified ?? x.authorVerified),
            });
          } else if (x.type === "playlist") {
            const pid = x.playlistId || extractPlaylistId(x.url);
            if (!pid) continue;
            playlists.push({
              playlistId: pid,
              title: x.name || x.title || "پلی‌لیست یوتیوب",
              channel: x.uploaderName || x.author || "",
              videosCount: Number(x.videos ?? x.videoCount) || 0,
              thumbnail: wrapImg(originBase, x.thumbnail || x.playlistThumbnail || ""),
            });
          } else {
            const mapped = x.videoId ? mapInvidiousVideo(originBase, x) : mapPipedVideo(originBase, x);
            if (mapped) videos.push(mapped);
          }
        }

        return jsonResponse({ items: videos, channels, playlists }, request, 200, 120);
      }

      // 6. Full Watch / Stream Payload + Related Videos (/api/streams/:videoId)
      const stMatch = path.match(/^\/api\/streams\/([a-zA-Z0-9_-]{11})$/);
      if (stMatch) {
        const vid = stMatch[1];
        const data = await fetchJsonFirst([
          ...PIPED_BACKENDS.map((b) => `${b}/streams/${vid}`),
          ...INVIDIOUS_BACKENDS.map((b) => `${b}/api/v1/videos/${vid}`),
        ]);

        // Piped response shape
        if (Array.isArray(data.audioStreams) || Array.isArray(data.videoStreams)) {
          const audio = (data.audioStreams || [])
            .filter((s) => s.url)
            .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
          const muxed = (data.videoStreams || []).filter((s) => s.url && !s.videoOnly);
          const related = (data.relatedStreams || [])
            .filter((x) => !x.type || x.type === "stream")
            .map((x) => mapPipedVideo(originBase, x))
            .filter(Boolean)
            .slice(0, 20);
          const subtitles = (data.subtitles || [])
            .filter((s) => s.url && !s.autoGenerated)
            .slice(0, 6)
            .map((s) => ({
              label: s.name || s.code || "زیرنویس",
              code: s.code || "en",
              url: wrapMedia(s.url),
            }));

          return jsonResponse(
            {
              videoId: vid,
              title: data.title || "",
              description: data.description || "",
              channel: data.uploader || "",
              channelId: extractChannelId(data.uploaderUrl),
              channelAvatar: wrapImg(originBase, data.uploaderAvatar),
              channelVerified: Boolean(data.uploaderVerified),
              subscriberCount: Number(data.uploaderSubscriberCount) || 0,
              views: Number(data.views) || 0,
              likes: Number(data.likes) || 0,
              uploadDate: data.uploadDate || "",
              durationSec: Number(data.duration) || 0,
              isLive: Boolean(data.livestream),
              thumbnail: `${originBase}/api/thumb/${vid}`,
              audioUrl: audio[0]?.url ? wrapMedia(audio[0].url) : undefined,
              videoUrl: muxed[0]?.url ? wrapMedia(muxed[0].url) : undefined,
              qualities: muxed.map((v) => ({
                label: v.quality || "SD",
                url: wrapMedia(v.url),
                hasAudio: true,
              })),
              subtitles,
              related,
            },
            request,
            200,
            90
          );
        }

        // Invidious response shape
        const muxed = (data.formatStreams || []).filter((f) => f.url);
        const audio = (data.adaptiveFormats || []).filter((f) => f.url && f.type?.startsWith("audio/"));
        const related = (data.recommendedVideos || [])
          .map((x) => mapInvidiousVideo(originBase, x))
          .filter(Boolean)
          .slice(0, 20);

        return jsonResponse(
          {
            videoId: vid,
            title: data.title || "",
            description: data.description || "",
            channel: data.author || "",
            channelId: data.authorId || "",
            channelAvatar: wrapImg(originBase, data.authorThumbnails?.[0]?.url || ""),
            channelVerified: Boolean(data.authorVerified),
            subscriberCount: Number(data.subCountText?.replace(/[^0-9]/g, "")) || 0,
            views: Number(data.viewCount) || 0,
            likes: Number(data.likeCount) || 0,
            uploadDate: data.publishedText || "",
            durationSec: Number(data.lengthSeconds) || 0,
            isLive: Boolean(data.liveNow),
            thumbnail: `${originBase}/api/thumb/${vid}`,
            audioUrl: audio[0]?.url ? wrapMedia(audio[0].url) : muxed[0]?.url ? wrapMedia(muxed[0].url) : undefined,
            videoUrl: muxed.length ? wrapMedia(muxed[muxed.length - 1].url) : undefined,
            qualities: muxed.map((v) => ({
              label: v.qualityLabel || "360p",
              url: wrapMedia(v.url),
              hasAudio: true,
            })),
            subtitles: [],
            related,
          },
          request,
          200,
          90
        );
      }

      // 7. Video Comments (/api/comments/:videoId)
      const cmMatch = path.match(/^\/api\/comments\/([a-zA-Z0-9_-]{11})$/);
      if (cmMatch) {
        const vid = cmMatch[1];
        const data = await fetchJsonFirst([
          ...PIPED_BACKENDS.map((b) => `${b}/comments/${vid}`),
          ...INVIDIOUS_BACKENDS.map((b) => `${b}/api/v1/comments/${vid}`),
        ]);
        const list = Array.isArray(data?.comments) ? data.comments : [];
        const comments = list.slice(0, 30).map((c) => ({
          id: c.commentId || Math.random().toString(36).slice(2),
          author: c.author || "کاربر یوتیوب",
          avatar: wrapImg(originBase, c.thumbnail || c.authorThumbnails?.[0]?.url || ""),
          text: c.commentText || c.content || "",
          likes: Number(c.likeCount) || 0,
          time: c.commentedTime || c.publishedText || "",
          hearted: Boolean(c.hearted || c.creatorHeart),
          pinned: Boolean(c.pinned || c.isPinned),
          verified: Boolean(c.verified || c.authorIsChannelOwner),
          replyCount: Number(c.replyCount ?? c.replies?.replyCount) || 0,
        }));
        return jsonResponse({ comments, disabled: Boolean(data?.disabled) }, request, 200, 180);
      }

      // 8. Channel Page (/api/channel/:channelId)
      const chMatch = path.match(/^\/api\/channel\/([a-zA-Z0-9_-]+)$/);
      if (chMatch) {
        const cid = chMatch[1];
        const data = await fetchJsonFirst([
          ...PIPED_BACKENDS.map((b) => `${b}/channel/${encodeURIComponent(cid)}`),
          ...INVIDIOUS_BACKENDS.map((b) => `${b}/api/v1/channels/${encodeURIComponent(cid)}`),
        ]);
        const videos = (data.relatedStreams || data.latestVideos || [])
          .map((x) => (x.videoId ? mapInvidiousVideo(originBase, x) : mapPipedVideo(originBase, x)))
          .filter(Boolean)
          .slice(0, 30);

        return jsonResponse(
          {
            channelId: data.id || data.authorId || cid,
            name: data.name || data.author || "",
            avatar: wrapImg(originBase, data.avatarUrl || data.authorThumbnails?.[data.authorThumbnails.length - 1]?.url || ""),
            banner: wrapImg(originBase, data.bannerUrl || data.authorBanners?.[0]?.url || ""),
            description: data.description || "",
            subscriberCount: Number(data.subscriberCount ?? data.subCount) || 0,
            verified: Boolean(data.verified ?? data.authorVerified),
            videos,
          },
          request,
          200,
          180
        );
      }

      // 9. Playlist Expansion (/api/playlists/:playlistId)
      const plMatch = path.match(/^\/api\/playlists\/([a-zA-Z0-9_-]+)$/);
      if (plMatch) {
        const plId = plMatch[1];
        const data = await fetchJsonFirst([
          ...PIPED_BACKENDS.map((b) => `${b}/playlists/${encodeURIComponent(plId)}`),
          ...INVIDIOUS_BACKENDS.map((b) => `${b}/api/v1/playlists/${encodeURIComponent(plId)}`),
        ]);
        const rawList = data.relatedStreams || data.videos || [];
        const items = rawList
          .map((x) => (x.videoId ? mapInvidiousVideo(originBase, x) : mapPipedVideo(originBase, x)))
          .filter(Boolean);
        return jsonResponse(
          {
            playlistId: plId,
            title: data.name || data.title || "پلی‌لیست یوتیوب",
            channel: data.uploader || data.author || "",
            items,
          },
          request,
          200,
          180
        );
      }

      // 10. Range-Supporting Media Stream Proxy (/api/media?url=...)
      if (path === "/api/media") {
        const target = url.searchParams.get("url") || "";
        if (!isAllowedHost(target)) {
          return jsonResponse({ error: "Host not allowed" }, request, 403, 0);
        }
        const upstreamHeaders = new Headers();
        const range = request.headers.get("Range");
        if (range) upstreamHeaders.set("Range", range);
        upstreamHeaders.set("User-Agent", "Mozilla/5.0");

        const upstream = await fetch(target, { headers: upstreamHeaders });
        const respHeaders = new Headers(corsHeaders(request));
        ["Content-Type", "Content-Length", "Content-Range", "Accept-Ranges"].forEach((h) => {
          const val = upstream.headers.get(h);
          if (val) respHeaders.set(h, val);
        });
        return new Response(upstream.body, {
          status: upstream.status,
          headers: respHeaders,
        });
      }

      return jsonResponse({ error: "Not found" }, request, 404, 0);
    } catch (err) {
      return jsonResponse({ error: String(err?.message || err) }, request, 502, 0);
    }
  },
};
