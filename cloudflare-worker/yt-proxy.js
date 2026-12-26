/**
 * Cloudflare Worker — Free Censorship-Resilient YouTube Relay for Second Brain Planner
 * Deploy once on Cloudflare Workers (Free tier: 100,000 requests/day) so users in
 * filtered regions can search and stream YouTube smoothly WITHOUT a VPN!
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
  "pipedproxy.kavin.rocks",
  "kavin.rocks",
  "adminforge.de",
  "r4fo.com",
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

function jsonResponse(data, request, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=120",
      ...corsHeaders(request),
    },
  });
}

function isAllowedMediaUrl(rawUrl) {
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

async function fetchJsonFirst(urls) {
  const probes = urls.map(async (u) => {
    const res = await fetch(u, { headers: { "User-Agent": "SecondBrainRelay/1.0" } });
    if (!res.ok) throw new Error("bad status");
    return await res.json();
  });
  return Promise.any(probes);
}

function extractVid(urlPath = "") {
  const m = urlPath.match(/[?&]v=([a-zA-Z0-9_-]{11})/) || urlPath.match(/\/([a-zA-Z0-9_-]{11})$/);
  return m ? m[1] : "";
}

export default {
  async fetch(request) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    const url = new URL(request.url);
    const originBase = `${url.protocol}//${url.host}`;
    const path = url.pathname;

    try {
      // Health check
      if (path === "/" || path === "/health") {
        return jsonResponse({ ok: true, service: "second-brain-youtube-relay" }, request);
      }

      // 1. Proxied Thumbnail (/api/thumb/:videoId)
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

      // 2. Search (/api/search?q=...)
      if (path === "/api/search") {
        const q = (url.searchParams.get("q") || "").trim();
        if (!q) return jsonResponse({ items: [] }, request);
        const data = await fetchJsonFirst(
          PIPED_BACKENDS.map((b) => `${b}/search?q=${encodeURIComponent(q)}&filter=videos`)
        );
        const items = (data.items || [])
          .filter((x) => !x.type || x.type === "stream")
          .map((x) => {
            const videoId = extractVid(x.url);
            if (!videoId) return null;
            return {
              videoId,
              title: x.title || "",
              channel: x.uploaderName || "",
              durationSec: Number(x.duration) || 0,
              thumbnail: `${originBase}/api/thumb/${videoId}`,
              views: x.views || 0,
              uploadedText: x.uploadedDate || "",
            };
          })
          .filter(Boolean);
        return jsonResponse({ items }, request);
      }

      // 3. Playlist Expansion (/api/playlists/:playlistId)
      const plMatch = path.match(/^\/api\/playlists\/([a-zA-Z0-9_-]+)$/);
      if (plMatch) {
        const plId = plMatch[1];
        const data = await fetchJsonFirst(
          PIPED_BACKENDS.map((b) => `${b}/playlists/${encodeURIComponent(plId)}`)
        );
        const items = (data.relatedStreams || [])
          .map((x) => {
            const videoId = extractVid(x.url);
            if (!videoId) return null;
            return {
              videoId,
              title: x.title || "",
              channel: x.uploaderName || "",
              durationSec: Number(x.duration) || 0,
              thumbnail: `${originBase}/api/thumb/${videoId}`,
            };
          })
          .filter(Boolean);
        return jsonResponse({ title: data.name || "پلی‌لیست یوتیوب", items }, request);
      }

      // 4. Video & Audio Stream Resolution (/api/streams/:videoId)
      const stMatch = path.match(/^\/api\/streams\/([a-zA-Z0-9_-]{11})$/);
      if (stMatch) {
        const vid = stMatch[1];
        const data = await fetchJsonFirst([
          ...PIPED_BACKENDS.map((b) => `${b}/streams/${vid}`),
          ...INVIDIOUS_BACKENDS.map((b) => `${b}/api/v1/videos/${vid}`),
        ]);

        const wrapMedia = (rawUrl) => `${originBase}/api/media?url=${encodeURIComponent(rawUrl)}`;

        // Piped shape
        if (Array.isArray(data.audioStreams) || Array.isArray(data.videoStreams)) {
          const audio = (data.audioStreams || [])
            .filter((s) => s.url)
            .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
          const muxed = (data.videoStreams || []).filter((s) => s.url && !s.videoOnly);
          return jsonResponse(
            {
              title: data.title || "",
              channel: data.uploader || "",
              durationSec: Number(data.duration) || 0,
              thumbnail: `${originBase}/api/thumb/${vid}`,
              audioUrl: audio[0]?.url ? wrapMedia(audio[0].url) : undefined,
              videoUrl: muxed[0]?.url ? wrapMedia(muxed[0].url) : undefined,
              qualities: muxed.map((v) => ({
                label: v.quality || "SD",
                url: wrapMedia(v.url),
                hasAudio: true,
              })),
            },
            request
          );
        }

        // Invidious shape
        const muxed = (data.formatStreams || []).filter((f) => f.url);
        const audio = (data.adaptiveFormats || []).filter((f) => f.url && f.type?.startsWith("audio/"));
        return jsonResponse(
          {
            title: data.title || "",
            channel: data.author || "",
            durationSec: Number(data.lengthSeconds) || 0,
            thumbnail: `${originBase}/api/thumb/${vid}`,
            audioUrl: audio[0]?.url ? wrapMedia(audio[0].url) : muxed[0]?.url ? wrapMedia(muxed[0].url) : undefined,
            videoUrl: muxed.length ? wrapMedia(muxed[muxed.length - 1].url) : undefined,
            qualities: muxed.map((v) => ({
              label: v.qualityLabel || "360p",
              url: wrapMedia(v.url),
              hasAudio: true,
            })),
          },
          request
        );
      }

      // 5. Range-Supporting Media Stream Proxy (/api/media?url=...)
      if (path === "/api/media") {
        const target = url.searchParams.get("url") || "";
        if (!isAllowedMediaUrl(target)) {
          return jsonResponse({ error: "Host not allowed" }, request, 403);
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

      return jsonResponse({ error: "Not found" }, request, 404);
    } catch (err) {
      return jsonResponse({ error: String(err?.message || err) }, request, 502);
    }
  },
};
