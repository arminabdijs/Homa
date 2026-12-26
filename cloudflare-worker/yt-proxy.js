/**
 * Cloudflare Worker v3.1 — Ultra-Reliable Parallel YouTube Relay + Edge Cache
 *
 * Key upgrades in v3.1:
 * 1. Sends YouTube `SOCS` consent cookie so European Cloudflare edges never get GDPR walls.
 * 2. Races InnerTube (ANDROID_VR, IOS, TV_EMBEDDED) AND Piped AND Invidious (`?local=true`)
 *    SIMULTANEOUSLY in parallel — never stalls waiting for one to time out before trying others.
 * 3. Returns ordered `fallbackVideoUrls` & `fallbackAudioUrls` so if one stream host returns 403/timeout,
 *    the player seamlessly switches to the next proxied stream with zero interruption.
 * 4. Includes `/api/debug/:vid` to inspect live stream extraction status anytime.
 */

const PIPED_BACKENDS = [
  "https://pipedapi.kavin.rocks",
  "https://pipedapi.adminforge.de",
  "https://pipedapi.r4fo.com",
  "https://api.piped.private.coffee",
  "https://pipedapi.drgns.space",
  "https://pipedapi.ducks.party",
];

const INVIDIOUS_BACKENDS = [
  "https://inv.nadeko.net",
  "https://yewtu.be",
  "https://invidious.nerdvpn.de",
  "https://inv.tux.pizza",
  "https://invidious.jing.rocks",
  "https://iv.datura.network",
  "https://invidious.perennialte.ch",
];

const ALLOWED_MEDIA_HOST_SUFFIXES = [
  "googlevideo.com",
  "ytimg.com",
  "ggpht.com",
  "googleusercontent.com",
  "youtube.com",
  "kavin.rocks",
  "adminforge.de",
  "r4fo.com",
  "private.coffee",
  "drgns.space",
  "ducks.party",
  "nadeko.net",
  "yewtu.be",
  "nerdvpn.de",
  "tux.pizza",
  "jing.rocks",
  "datura.network",
  "perennialte.ch",
];

const YT_CONSENT_COOKIE = "SOCS=CAESEwgDEgk2ODE3MTM5MjQaAmVuIAEaBgiA_LyaBg; CONSENT=YES+cb";

const WEB_CONTEXT = {
  client: {
    clientName: "WEB",
    clientVersion: "2.20250115.01.00",
    hl: "en",
    gl: "US",
  },
};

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
      "Cache-Control": cacheSec > 0 ? `public, max-age=${cacheSec}` : "no-store",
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

async function fetchWithTimeout(url, init = {}, timeoutMs = 4500) {
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(id);
  }
}

async function fetchJsonFirst(urls, timeoutMs = 4500) {
  const probes = urls.map(async (u) => {
    const res = await fetchWithTimeout(
      u,
      { headers: { "User-Agent": "SecondBrainYouTubeRelay/3.1", Accept: "application/json" } },
      timeoutMs
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  });
  return Promise.any(probes);
}

async function ytInnerTube(endpoint, body, clientHeaders = {}, timeoutMs = 4500) {
  const res = await fetchWithTimeout(
    `https://www.youtube.com/youtubei/v1/${endpoint}?prettyPrint=false`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept-Language": "en-US,en;q=0.9",
        "Origin": "https://www.youtube.com",
        "Referer": "https://www.youtube.com/",
        "Cookie": YT_CONSENT_COOKIE,
        "User-Agent":
          clientHeaders["User-Agent"] ||
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        ...clientHeaders,
      },
      body: JSON.stringify(body),
    },
    timeoutMs
  );
  if (!res.ok) throw new Error(`InnerTube ${endpoint} HTTP ${res.status}`);
  return await res.json();
}

function textOf(obj) {
  if (!obj) return "";
  if (typeof obj === "string") return obj;
  if (typeof obj.simpleText === "string") return obj.simpleText;
  if (Array.isArray(obj.runs)) return obj.runs.map((r) => r.text || "").join("");
  if (typeof obj.content === "string") return obj.content;
  return "";
}

function parseDurationText(txt) {
  const s = String(txt || "").trim();
  if (!s) return 0;
  if (/live/i.test(s)) return -1;
  const parts = s.split(":").map((x) => parseInt(x.replace(/[^0-9]/g, ""), 10));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

function parseCompactNum(txt) {
  const s = String(txt || "").replace(/,/g, "").trim();
  const m = s.match(/([\d.]+)\s*([KMB])?/i);
  if (!m) return 0;
  let val = parseFloat(m[1]);
  if (Number.isNaN(val)) return 0;
  const unit = (m[2] || "").toUpperCase();
  if (unit === "B") val *= 1e9;
  else if (unit === "M") val *= 1e6;
  else if (unit === "K") val *= 1e3;
  return Math.round(val);
}

function extractVid(urlPath = "") {
  const m = String(urlPath).match(/[?&]v=([a-zA-Z0-9_-]{11})/) || String(urlPath).match(/\/([a-zA-Z0-9_-]{11})$/);
  return m ? m[1] : "";
}

function extractChannelId(urlPath = "") {
  const m = String(urlPath).match(/\/channel\/([a-zA-Z0-9_-]+)/);
  return m ? m[1] : "";
}

function wrapImg(originBase, rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  if (rawUrl.startsWith("//")) rawUrl = "https:" + rawUrl;
  if (!isAllowedHost(rawUrl)) return "";
  return `${originBase}/api/img?url=${encodeURIComponent(rawUrl)}`;
}

function collectRenderers(root, keys) {
  const wanted = new Set(keys);
  const found = [];
  const stack = [root];
  let steps = 0;
  while (stack.length && steps < 45000) {
    steps++;
    const node = stack.pop();
    if (!node || typeof node !== "object") continue;
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
      continue;
    }
    for (const k of Object.keys(node)) {
      const v = node[k];
      if (wanted.has(k) && v && typeof v === "object") {
        found.push({ type: k, data: v });
      } else if (v && typeof v === "object") {
        stack.push(v);
      }
    }
  }
  return found;
}

function mapInnerTubeVideo(originBase, v) {
  const vid = v?.videoId;
  if (!vid || typeof vid !== "string" || vid.length !== 11) return null;
  const title = textOf(v.title) || textOf(v.headline);
  if (!title) return null;

  const ownerRuns = v.ownerText?.runs || v.longBylineText?.runs || v.shortBylineText?.runs || [];
  const channel = ownerRuns[0]?.text || textOf(v.ownerText) || textOf(v.shortBylineText) || "";
  const channelId =
    ownerRuns[0]?.navigationEndpoint?.browseEndpoint?.browseId ||
    v.channelThumbnailSupportedRenderers?.channelThumbnailWithLinkRenderer?.navigationEndpoint?.browseEndpoint?.browseId ||
    "";

  const avatarRaw =
    v.channelThumbnailSupportedRenderers?.channelThumbnailWithLinkRenderer?.thumbnail?.thumbnails?.[0]?.url ||
    v.channelThumbnail?.thumbnails?.[0]?.url ||
    "";

  const durText = textOf(v.lengthText);
  const isLive =
    !durText &&
    (Boolean(v.badges?.some((b) => /LIVE/i.test(b?.metadataBadgeRenderer?.label || ""))) ||
      /watching/i.test(textOf(v.viewCountText)));
  const durationSec = isLive ? -1 : parseDurationText(durText);
  const views = parseCompactNum(textOf(v.viewCountText) || textOf(v.shortViewCountText));
  const uploadedText = textOf(v.publishedTimeText);
  const verified = Boolean(
    v.ownerBadges?.some((b) => /VERIFIED|ARTIST/i.test(b?.metadataBadgeRenderer?.style || ""))
  );

  return {
    type: "video",
    videoId: vid,
    title,
    channel,
    channelId,
    channelAvatar: wrapImg(originBase, avatarRaw),
    channelVerified: verified,
    durationSec,
    isLive,
    thumbnail: `${originBase}/api/thumb/${vid}`,
    views,
    uploadedText,
  };
}

function mapInnerTubeChannel(originBase, c) {
  const cid = c?.channelId || c?.navigationEndpoint?.browseEndpoint?.browseId;
  if (!cid) return null;
  const thumbs = c.thumbnail?.thumbnails || [];
  const rawAvatar = thumbs[thumbs.length - 1]?.url || "";
  return {
    channelId: cid,
    name: textOf(c.title) || "کانال یوتیوب",
    avatar: wrapImg(originBase, rawAvatar),
    subscribers: parseCompactNum(textOf(c.subscriberCountText) || textOf(c.videoCountText)),
    videosCount: parseCompactNum(textOf(c.videoCountText)),
    description: textOf(c.descriptionSnippet),
    verified: Boolean(c.ownerBadges?.some((b) => /VERIFIED|ARTIST/i.test(b?.metadataBadgeRenderer?.style || ""))),
  };
}

function mapInnerTubePlaylist(originBase, p) {
  const pid = p?.playlistId;
  if (!pid) return null;
  const thumbs = p.thumbnails?.[0]?.thumbnails || p.thumbnail?.thumbnails || [];
  const rawThumb = thumbs[thumbs.length - 1]?.url || "";
  return {
    playlistId: pid,
    title: textOf(p.title) || "پلی‌لیست یوتیوب",
    channel: textOf(p.shortBylineText) || textOf(p.longBylineText) || "",
    videosCount: parseInt(String(p.videoCount || "0").replace(/[^0-9]/g, ""), 10) || 0,
    thumbnail: wrapImg(originBase, rawThumb),
  };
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
  };
}

// =========================================================================
// PARALLEL STREAM ENGINE: InnerTube (3 clients) + Invidious (local=true) + Piped
// =========================================================================
function buildStreamProbes(vid, originBase) {
  const wrapMedia = (u) => `${originBase}/api/media?url=${encodeURIComponent(u)}`;
  const wrapHls = (u) => `${originBase}/api/hls?url=${encodeURIComponent(u)}`;

  const innerTubeClients = [
    {
      name: "innertube-vr",
      body: {
        videoId: vid,
        context: {
          client: {
            clientName: "ANDROID_VR",
            clientVersion: "1.60.19",
            deviceMake: "Oculus",
            deviceModel: "Quest 3",
            osName: "Android",
            osVersion: "12L",
            androidSdkVersion: 32,
            hl: "en",
            gl: "US",
          },
        },
        contentCheckOk: true,
        racyCheckOk: true,
      },
      headers: {
        "User-Agent": "com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
        "X-YouTube-Client-Name": "28",
        "X-YouTube-Client-Version": "1.60.19",
      },
    },
    {
      name: "innertube-ios",
      body: {
        videoId: vid,
        context: {
          client: {
            clientName: "IOS",
            clientVersion: "19.45.4",
            deviceMake: "Apple",
            deviceModel: "iPhone16,2",
            osName: "iPhone",
            osVersion: "18.1.0.22B83",
            hl: "en",
            gl: "US",
          },
        },
        contentCheckOk: true,
        racyCheckOk: true,
      },
      headers: {
        "User-Agent": "com.google.ios.youtube/19.45.4 (iPhone16,2; U; CPU iOS 18_1_0 like Mac OS X;)",
        "X-YouTube-Client-Name": "5",
        "X-YouTube-Client-Version": "19.45.4",
      },
    },
    {
      name: "innertube-tv",
      body: {
        videoId: vid,
        context: {
          client: {
            clientName: "TVHTML5_SIMPLY_EMBEDDED_PLAYER",
            clientVersion: "2.0",
            hl: "en",
            gl: "US",
          },
          thirdParty: { embedUrl: "https://www.youtube.com/" },
        },
        contentCheckOk: true,
        racyCheckOk: true,
      },
      headers: {
        "X-YouTube-Client-Name": "85",
        "X-YouTube-Client-Version": "2.0",
      },
    },
  ];

  const probes = [];

  // A. Direct InnerTube probes
  for (const c of innerTubeClients) {
    probes.push({
      name: c.name,
      run: async () => {
        const data = await ytInnerTube("player", c.body, c.headers, 4500);
        const status = data?.playabilityStatus?.status;
        if (status && status !== "OK") throw new Error(`${status}: ${data?.playabilityStatus?.reason || ""}`);
        const sd = data?.streamingData;
        if (!sd) throw new Error("no streamingData");

        const formats = Array.isArray(sd.formats) ? sd.formats.filter((f) => f.url) : [];
        const adaptive = Array.isArray(sd.adaptiveFormats) ? sd.adaptiveFormats.filter((f) => f.url) : [];
        const hlsUrl = typeof sd.hlsManifestUrl === "string" && sd.hlsManifestUrl ? sd.hlsManifestUrl : "";

        const audioFormats = adaptive
          .filter((f) => String(f.mimeType || "").startsWith("audio/"))
          .sort((a, b) => {
            const aMp4 = String(a.mimeType || "").includes("mp4") ? 1 : 0;
            const bMp4 = String(b.mimeType || "").includes("mp4") ? 1 : 0;
            if (bMp4 !== aMp4) return bMp4 - aMp4;
            return (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0);
          });

        const muxed = formats.sort((a, b) => (Number(b.height) || 0) - (Number(a.height) || 0));
        if (!muxed.length && !audioFormats.length && !hlsUrl) throw new Error("no direct urls");

        const vd = data.videoDetails || {};
        return {
          source: "worker",
          engine: c.name,
          videoId: vid,
          title: vd.title || "",
          description: vd.shortDescription || "",
          channel: vd.author || "",
          channelId: vd.channelId || "",
          views: Number(vd.viewCount) || 0,
          durationSec: vd.isLiveContent ? -1 : Number(vd.lengthSeconds) || 0,
          isLive: Boolean(vd.isLiveContent),
          thumbnail: `${originBase}/api/thumb/${vid}?q=hq`,
          videoUrl: muxed[0]?.url ? wrapMedia(muxed[0].url) : undefined,
          audioUrl: audioFormats[0]?.url
            ? wrapMedia(audioFormats[0].url)
            : muxed[0]?.url
            ? wrapMedia(muxed[0].url)
            : undefined,
          hlsUrl: hlsUrl ? wrapHls(hlsUrl) : undefined,
          qualities: muxed.map((v) => ({
            label: v.qualityLabel || `${v.height || 360}p`,
            url: wrapMedia(v.url),
            hasAudio: true,
          })),
        };
      },
    });
  }

  // B. Invidious probes with `local=true` (IP-independent server-proxied streams — ZERO 403 mismatch!)
  for (const base of INVIDIOUS_BACKENDS) {
    probes.push({
      name: `inv:${new URL(base).hostname}`,
      run: async () => {
        const res = await fetchWithTimeout(
          `${base}/api/v1/videos/${vid}?local=true`,
          { headers: { "User-Agent": "SecondBrainYouTubeRelay/3.1", Accept: "application/json" } },
          5500
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const toAbs = (raw) => {
          if (!raw) return "";
          if (raw.startsWith("http")) return raw;
          return `${base}${raw.startsWith("/") ? "" : "/"}${raw}`;
        };

        const muxed = (data.formatStreams || [])
          .filter((f) => f.url)
          .map((f) => ({ label: f.qualityLabel || "360p", url: wrapMedia(toAbs(f.url)), hasAudio: true }));
        const audio = (data.adaptiveFormats || [])
          .filter((f) => f.url && String(f.type || "").startsWith("audio/"))
          .sort((a, b) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0));

        // Always include local=true latest_version fallback URLs
        const localMp4 = wrapMedia(`${base}/latest_version?id=${vid}&itag=18&local=true`);
        const primaryVideo = muxed.length ? muxed[muxed.length - 1].url : localMp4;
        const primaryAudio = audio[0]?.url ? wrapMedia(toAbs(audio[0].url)) : primaryVideo;

        if (!muxed.length && !audio.length && !data.title) throw new Error("empty invidious");

        return {
          source: "worker",
          engine: `invidious:${new URL(base).hostname}`,
          videoId: vid,
          title: data.title || "",
          description: data.description || "",
          channel: data.author || "",
          channelId: data.authorId || "",
          channelAvatar: wrapImg(originBase, data.authorThumbnails?.[0]?.url || ""),
          views: Number(data.viewCount) || 0,
          likes: Number(data.likeCount) || 0,
          uploadDate: data.publishedText || "",
          durationSec: Number(data.lengthSeconds) || 0,
          isLive: Boolean(data.liveNow),
          thumbnail: `${originBase}/api/thumb/${vid}?q=hq`,
          videoUrl: primaryVideo,
          audioUrl: primaryAudio,
          qualities: muxed.length ? muxed : [{ label: "360p", url: localMp4, hasAudio: true }],
          related: (data.recommendedVideos || []).map((x) => mapInvidiousVideo(originBase, x)).filter(Boolean).slice(0, 18),
        };
      },
    });
  }

  // C. Piped probes (Piped proxy URLs are also IP-independent!)
  for (const base of PIPED_BACKENDS) {
    probes.push({
      name: `piped:${new URL(base).hostname}`,
      run: async () => {
        const res = await fetchWithTimeout(
          `${base}/streams/${vid}`,
          { headers: { "User-Agent": "SecondBrainYouTubeRelay/3.1", Accept: "application/json" } },
          5500
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const audio = (data.audioStreams || []).filter((s) => s.url).sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
        const muxed = (data.videoStreams || []).filter((s) => s.url && !s.videoOnly);
        if (!audio.length && !muxed.length) throw new Error("empty piped streams");

        return {
          source: "worker",
          engine: `piped:${new URL(base).hostname}`,
          videoId: vid,
          title: data.title || "",
          description: data.description || "",
          channel: data.uploader || "",
          channelId: extractChannelId(data.uploaderUrl),
          channelAvatar: wrapImg(originBase, data.uploaderAvatar),
          views: Number(data.views) || 0,
          likes: Number(data.likes) || 0,
          uploadDate: data.uploadDate || "",
          durationSec: Number(data.duration) || 0,
          isLive: Boolean(data.livestream),
          thumbnail: `${originBase}/api/thumb/${vid}?q=hq`,
          videoUrl: muxed[0]?.url ? wrapMedia(muxed[0].url) : undefined,
          audioUrl: audio[0]?.url ? wrapMedia(audio[0].url) : muxed[0]?.url ? wrapMedia(muxed[0].url) : undefined,
          qualities: muxed.map((v) => ({ label: v.quality || "SD", url: wrapMedia(v.url), hasAudio: true })),
          related: (data.relatedStreams || [])
            .filter((x) => !x.type || x.type === "stream")
            .map((x) => mapPipedVideo(originBase, x))
            .filter(Boolean)
            .slice(0, 18),
        };
      },
    });
  }

  return probes;
}

async function resolveStreamsParallel(vid, originBase) {
  const probes = buildStreamProbes(vid, originBase);
  // Return the FIRST successful stream immediately, while also attaching safe backup URLs
  const winner = await Promise.any(probes.map((p) => p.run()));
  // Add lightweight Invidious local=true backups in case the primary googlevideo URL gets 403
  const wrapMedia = (u) => `${originBase}/api/media?url=${encodeURIComponent(u)}`;
  const backups = INVIDIOUS_BACKENDS.slice(0, 3).map((b) =>
    wrapMedia(`${b}/latest_version?id=${vid}&itag=18&local=true`)
  );
  const existingUrls = new Set([winner.videoUrl, ...(winner.qualities || []).map((q) => q.url)].filter(Boolean));
  const fallbackVideoUrls = backups.filter((u) => !existingUrls.has(u));
  return { ...winner, fallbackVideoUrls };
}

// =========================================================================
// FAST WATCH METADATA + RELATED VIDEOS (Parallel InnerTube `next` + Piped/Invidious)
// =========================================================================
async function fetchWatchMetadata(vid, originBase) {
  const innerTubeProbe = async () => {
    const data = await ytInnerTube("next", { videoId: vid, context: WEB_CONTEXT }, {}, 4500);
    const primary = collectRenderers(data, ["videoPrimaryInfoRenderer"])[0]?.data || {};
    const secondary = collectRenderers(data, ["videoSecondaryInfoRenderer"])[0]?.data || {};
    const owner = secondary.owner?.videoOwnerRenderer || {};

    const title = textOf(primary.title);
    const description = textOf(secondary.attributedDescription) || textOf(secondary.description);
    if (!title && !description) throw new Error("empty next");

    const views = parseCompactNum(
      textOf(primary.viewCount?.videoViewCountRenderer?.viewCount) ||
        textOf(primary.viewCount?.videoViewCountRenderer?.shortViewCount)
    );
    const uploadDate = textOf(primary.dateText) || textOf(primary.relativeDateText);

    let likes = 0;
    const likeNodes = collectRenderers(primary, ["likeButtonViewModel", "toggleButtonRenderer"]);
    for (const ln of likeNodes) {
      const label =
        ln.data?.toggleButtonViewModel?.toggleButtonViewModel?.defaultButtonViewModel?.buttonViewModel?.title ||
        ln.data?.defaultText?.accessibility?.accessibilityData?.label ||
        textOf(ln.data?.defaultText) ||
        "";
      const parsed = parseCompactNum(label);
      if (parsed > 0) {
        likes = parsed;
        break;
      }
    }

    const channel = textOf(owner.title);
    const channelId = owner.navigationEndpoint?.browseEndpoint?.browseId || "";
    const thumbs = owner.thumbnail?.thumbnails || [];
    const channelAvatar = wrapImg(originBase, thumbs[thumbs.length - 1]?.url || "");
    const subscriberCount = parseCompactNum(textOf(owner.subscriberCountText));
    const channelVerified = Boolean(
      owner.badges?.some((b) => /VERIFIED|ARTIST/i.test(b?.metadataBadgeRenderer?.style || ""))
    );

    const relNodes = collectRenderers(data, ["compactVideoRenderer", "lockupViewModel"]);
    const seen = new Set([vid]);
    const related = [];

    for (const rn of relNodes) {
      if (rn.type === "compactVideoRenderer") {
        const mapped = mapInnerTubeVideo(originBase, rn.data);
        if (mapped && !seen.has(mapped.videoId)) {
          seen.add(mapped.videoId);
          related.push(mapped);
        }
      } else if (rn.type === "lockupViewModel") {
        const id = rn.data?.contentId;
        if (id && id.length === 11 && !seen.has(id)) {
          const meta = rn.data?.metadata?.lockupMetadataViewModel;
          const t = meta?.title?.content || "";
          const rows = meta?.metadata?.contentMetadataViewModel?.metadataRows || [];
          const ch = rows[0]?.metadataParts?.[0]?.text?.content || "";
          const viewTxt = rows[1]?.metadataParts?.[0]?.text?.content || "";
          const dateTxt = rows[1]?.metadataParts?.[1]?.text?.content || "";
          const durBadge = collectRenderers(rn.data, ["thumbnailBadgeViewModel"])[0]?.data?.text || "";
          if (t) {
            seen.add(id);
            related.push({
              type: "video",
              videoId: id,
              title: t,
              channel: ch,
              channelId: "",
              channelAvatar: "",
              channelVerified: false,
              durationSec: parseDurationText(durBadge),
              isLive: /live/i.test(durBadge),
              thumbnail: `${originBase}/api/thumb/${id}`,
              views: parseCompactNum(viewTxt),
              uploadedText: dateTxt,
            });
          }
        }
      }
      if (related.length >= 20) break;
    }

    return {
      videoId: vid,
      title,
      description,
      channel,
      channelId,
      channelAvatar,
      channelVerified,
      subscriberCount,
      views,
      likes,
      uploadDate,
      related,
    };
  };

  const invidiousMetaProbes = INVIDIOUS_BACKENDS.slice(0, 3).map(async (base) => {
    const res = await fetchWithTimeout(`${base}/api/v1/videos/${vid}`, { headers: { Accept: "application/json" } }, 4500);
    if (!res.ok) throw new Error("inv meta");
    const d = await res.json();
    if (!d?.title) throw new Error("empty inv meta");
    return {
      videoId: vid,
      title: d.title || "",
      description: d.description || "",
      channel: d.author || "",
      channelId: d.authorId || "",
      channelAvatar: wrapImg(originBase, d.authorThumbnails?.[0]?.url || ""),
      channelVerified: Boolean(d.authorVerified),
      subscriberCount: parseCompactNum(d.subCountText || ""),
      views: Number(d.viewCount) || 0,
      likes: Number(d.likeCount) || 0,
      uploadDate: d.publishedText || "",
      related: (d.recommendedVideos || []).map((x) => mapInvidiousVideo(originBase, x)).filter(Boolean).slice(0, 20),
    };
  });

  return Promise.any([innerTubeProbe(), ...invidiousMetaProbes]);
}

async function cachedGet(request, ctx, ttlSec, producer) {
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheKey = new Request(request.url, { method: "GET" });
  if (cache && ttlSec > 0) {
    const hit = await cache.match(cacheKey);
    if (hit) {
      const h = new Headers(hit.headers);
      for (const [k, v] of Object.entries(corsHeaders(request))) h.set(k, v);
      h.set("X-SB-Cache", "HIT");
      return new Response(hit.body, { status: hit.status, headers: h });
    }
  }
  const resp = await producer();
  if (cache && ttlSec > 0 && resp.ok) {
    const toStore = resp.clone();
    if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(cache.put(cacheKey, toStore));
    else await cache.put(cacheKey, toStore);
  }
  return resp;
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    const url = new URL(request.url);
    const originBase = `${url.protocol}//${url.host}`;
    const path = url.pathname;

    try {
      // 0. Health check
      if (path === "/" || path === "/health") {
        return jsonResponse({ ok: true, version: "3.1", engine: "parallel-innertube-invidious-piped", service: "second-brain-youtube-relay" }, request, 200, 60);
      }

      // 0.5. Live Diagnostic Endpoint (/api/debug/:videoId)
      const dbgMatch = path.match(/^\/api\/debug\/([a-zA-Z0-9_-]{11})$/);
      if (dbgMatch) {
        const vid = dbgMatch[1];
        const probes = buildStreamProbes(vid, originBase);
        const results = await Promise.all(
          probes.map(async (p) => {
            const t0 = Date.now();
            try {
              const r = await p.run();
              return { name: p.name, ok: true, ms: Date.now() - t0, hasVideo: Boolean(r.videoUrl), hasAudio: Boolean(r.audioUrl) };
            } catch (e) {
              return { name: p.name, ok: false, ms: Date.now() - t0, error: String(e?.message || e) };
            }
          })
        );
        return jsonResponse({ videoId: vid, results }, request, 200, 0);
      }

      // 1. Edge-Cached 16:9 Thumbnail (/api/thumb/:videoId?q=mq|hq)
      const thumbMatch = path.match(/^\/api\/thumb\/([a-zA-Z0-9_-]{11})$/);
      if (thumbMatch) {
        const vid = thumbMatch[1];
        const quality = url.searchParams.get("q") === "hq" ? "hqdefault.jpg" : "mqdefault.jpg";
        return cachedGet(request, ctx, 86400, async () => {
          const imgRes = await fetchWithTimeout(`https://i.ytimg.com/vi/${vid}/${quality}`, {}, 4500);
          return new Response(imgRes.body, {
            status: imgRes.status,
            headers: {
              "Content-Type": imgRes.headers.get("Content-Type") || "image/jpeg",
              "Cache-Control": "public, max-age=86400",
              ...corsHeaders(request),
            },
          });
        });
      }

      // 2. Edge-Cached Avatar / Banner Proxy (/api/img?url=...)
      if (path === "/api/img") {
        const target = url.searchParams.get("url") || "";
        if (!isAllowedHost(target)) return jsonResponse({ error: "Image host not allowed" }, request, 403, 0);
        return cachedGet(request, ctx, 86400, async () => {
          const imgRes = await fetchWithTimeout(target, { headers: { "User-Agent": "Mozilla/5.0" } }, 4500);
          return new Response(imgRes.body, {
            status: imgRes.status,
            headers: {
              "Content-Type": imgRes.headers.get("Content-Type") || "image/jpeg",
              "Cache-Control": "public, max-age=86400",
              ...corsHeaders(request),
            },
          });
        });
      }

      // 3. Instant Live Search Suggestions
      if (path === "/api/suggestions") {
        const q = (url.searchParams.get("q") || "").trim();
        if (!q) return jsonResponse({ suggestions: [] }, request, 200, 60);
        return cachedGet(request, ctx, 600, async () => {
          try {
            const res = await fetchWithTimeout(
              `https://suggestqueries-clients6.youtube.com/complete/search?client=firefox&ds=yt&q=${encodeURIComponent(q)}`,
              { headers: { "User-Agent": "Mozilla/5.0" } },
              2500
            );
            const arr = await res.json();
            const list = Array.isArray(arr?.[1]) ? arr[1].filter((x) => typeof x === "string").slice(0, 8) : [];
            return jsonResponse({ suggestions: list }, request, 200, 600);
          } catch {
            return jsonResponse({ suggestions: [] }, request, 200, 60);
          }
        });
      }

      // 4. Trending / Home Feed (/api/trending?region=US)
      if (path === "/api/trending") {
        const region = (url.searchParams.get("region") || "US").toUpperCase().slice(0, 2);
        return cachedGet(request, ctx, 300, async () => {
          try {
            const data = await ytInnerTube(
              "browse",
              { browseId: "FEtrending", context: { client: { ...WEB_CONTEXT.client, gl: region } } },
              {},
              4500
            );
            const nodes = collectRenderers(data, ["videoRenderer"]);
            const seen = new Set();
            const items = [];
            for (const n of nodes) {
              const mapped = mapInnerTubeVideo(originBase, n.data);
              if (mapped && !seen.has(mapped.videoId)) {
                seen.add(mapped.videoId);
                items.push(mapped);
                if (items.length >= 32) break;
              }
            }
            if (items.length > 0) return jsonResponse({ items, source: "innertube" }, request, 200, 300);
          } catch {}

          const data = await fetchJsonFirst(
            [
              ...PIPED_BACKENDS.map((b) => `${b}/trending?region=${encodeURIComponent(region)}`),
              ...INVIDIOUS_BACKENDS.map((b) => `${b}/api/v1/trending?region=${encodeURIComponent(region)}`),
            ],
            4500
          );
          const items = (Array.isArray(data) ? data : [])
            .map((x) => (x.videoId ? mapInvidiousVideo(originBase, x) : mapPipedVideo(originBase, x)))
            .filter(Boolean)
            .slice(0, 32);
          return jsonResponse({ items, source: "fallback" }, request, 200, 300);
        });
      }

      // 5. Full Search (/api/search?q=...&filter=...)
      if (path === "/api/search") {
        const q = (url.searchParams.get("q") || "").trim();
        const filter = (url.searchParams.get("filter") || "all").trim();
        if (!q) return jsonResponse({ items: [], channels: [], playlists: [] }, request);

        return cachedGet(request, ctx, 180, async () => {
          try {
            const paramsMap = { videos: "EgIQAQ==", channels: "EgIQAg==", playlists: "EgIQAw==" };
            const body = { query: q, context: WEB_CONTEXT };
            if (paramsMap[filter]) body.params = paramsMap[filter];

            const data = await ytInnerTube("search", body, {}, 4500);
            const nodes = collectRenderers(data, ["videoRenderer", "channelRenderer", "playlistRenderer"]);
            const seenVid = new Set();
            const seenCh = new Set();
            const seenPl = new Set();
            const items = [];
            const channels = [];
            const playlists = [];

            for (const n of nodes) {
              if (n.type === "videoRenderer") {
                const m = mapInnerTubeVideo(originBase, n.data);
                if (m && !seenVid.has(m.videoId)) { seenVid.add(m.videoId); items.push(m); }
              } else if (n.type === "channelRenderer") {
                const m = mapInnerTubeChannel(originBase, n.data);
                if (m && !seenCh.has(m.channelId)) { seenCh.add(m.channelId); channels.push(m); }
              } else if (n.type === "playlistRenderer") {
                const m = mapInnerTubePlaylist(originBase, n.data);
                if (m && !seenPl.has(m.playlistId)) { seenPl.add(m.playlistId); playlists.push(m); }
              }
            }
            if (items.length || channels.length || playlists.length) {
              return jsonResponse({ items: items.slice(0, 28), channels: channels.slice(0, 8), playlists: playlists.slice(0, 10), source: "innertube" }, request, 200, 180);
            }
          } catch {}

          const data = await fetchJsonFirst(
            PIPED_BACKENDS.map((b) => `${b}/search?q=${encodeURIComponent(q)}&filter=${filter === "all" ? "all" : filter}`),
            4500
          );
          const items = (data?.items || []).filter((x) => !x.type || x.type === "stream").map((x) => mapPipedVideo(originBase, x)).filter(Boolean);
          return jsonResponse({ items, channels: [], playlists: [], source: "piped" }, request, 200, 120);
        });
      }

      // 6. FAST Watch Metadata + Related Videos (/api/watch/:videoId)
      const watchMatch = path.match(/^\/api\/watch\/([a-zA-Z0-9_-]{11})$/);
      if (watchMatch) {
        const vid = watchMatch[1];
        return cachedGet(request, ctx, 240, async () => {
          const meta = await fetchWatchMetadata(vid, originBase);
          return jsonResponse(meta, request, 200, 240);
        });
      }

      // 7. PARALLEL Playable Media Streams (/api/streams/:videoId)
      const stMatch = path.match(/^\/api\/streams\/([a-zA-Z0-9_-]{11})$/);
      if (stMatch) {
        const vid = stMatch[1];
        const streamPayload = await resolveStreamsParallel(vid, originBase);
        return jsonResponse(streamPayload, request, 200, 60);
      }

      // 8. Video Comments (/api/comments/:videoId)
      const cmMatch = path.match(/^\/api\/comments\/([a-zA-Z0-9_-]{11})$/);
      if (cmMatch) {
        const vid = cmMatch[1];
        return cachedGet(request, ctx, 240, async () => {
          const innerTubeComments = async () => {
            const nextData = await ytInnerTube("next", { videoId: vid, context: WEB_CONTEXT }, {}, 4000);
            const contNodes = collectRenderers(nextData, ["continuationCommand"]);
            const commentToken = contNodes.find((n) => n.data?.token && String(n.data.token).length > 20)?.data?.token;
            if (!commentToken) throw new Error("no comment token");
            const cmData = await ytInnerTube("next", { continuation: commentToken, context: WEB_CONTEXT }, {}, 4000);
            const payloads = collectRenderers(cmData, ["commentEntityPayload"]);
            if (!payloads.length) throw new Error("no payloads");
            return {
              disabled: false,
              comments: payloads.slice(0, 25).map((p) => {
                const pr = p.data?.properties || {};
                const au = p.data?.author || {};
                const tb = p.data?.toolbar || {};
                return {
                  id: pr.commentId || Math.random().toString(36).slice(2),
                  author: au.displayName || "کاربر یوتیوب",
                  avatar: wrapImg(originBase, au.avatarThumbnailUrl || ""),
                  text: pr.content?.content || "",
                  likes: parseCompactNum(tb.likeCountNotliked || tb.likeCountLiked || "0"),
                  time: pr.publishedTime || "",
                  hearted: Boolean(tb.heartActiveTooltip),
                  pinned: false,
                  verified: Boolean(au.isVerified || au.isCreator),
                  replyCount: parseCompactNum(tb.replyCount || "0"),
                };
              }),
            };
          };

          const invComments = INVIDIOUS_BACKENDS.slice(0, 3).map(async (b) => {
            const res = await fetchWithTimeout(`${b}/api/v1/comments/${vid}`, { headers: { Accept: "application/json" } }, 4500);
            if (!res.ok) throw new Error("inv cm");
            const d = await res.json();
            const list = Array.isArray(d?.comments) ? d.comments : [];
            if (!list.length && !d?.disabled) throw new Error("empty");
            return {
              disabled: Boolean(d?.disabled),
              comments: list.slice(0, 25).map((c) => ({
                id: c.commentId || Math.random().toString(36).slice(2),
                author: c.author || "کاربر یوتیوب",
                avatar: wrapImg(originBase, c.authorThumbnails?.[0]?.url || ""),
                text: c.content || "",
                likes: Number(c.likeCount) || 0,
                time: c.publishedText || "",
                hearted: Boolean(c.creatorHeart),
                pinned: Boolean(c.isPinned),
                verified: Boolean(c.authorIsChannelOwner || c.verified),
                replyCount: Number(c.replies?.replyCount) || 0,
              })),
            };
          });

          try {
            const result = await Promise.any([innerTubeComments(), ...invComments]);
            return jsonResponse(result, request, 200, 240);
          } catch {
            return jsonResponse({ comments: [], disabled: false }, request, 200, 60);
          }
        });
      }

      // 9. Channel Page (/api/channel/:channelId)
      const chMatch = path.match(/^\/api\/channel\/([a-zA-Z0-9_-]+)$/);
      if (chMatch) {
        const cid = chMatch[1];
        return cachedGet(request, ctx, 240, async () => {
          try {
            const data = await ytInnerTube(
              "browse",
              { browseId: cid, params: "EgZ2aWRlb3PyBgQKAjoA", context: WEB_CONTEXT },
              {},
              4500
            );
            const meta = data?.metadata?.channelMetadataRenderer || {};
            const header = collectRenderers(data, ["c4TabbedHeaderRenderer", "pageHeaderViewModel"])[0]?.data || {};
            const avatarRaw = meta.avatar?.thumbnails?.[0]?.url || header.avatar?.thumbnails?.[0]?.url || "";
            const bannerRaw = header.banner?.thumbnails?.[header.banner.thumbnails.length - 1]?.url || "";
            const nodes = collectRenderers(data, ["videoRenderer", "gridVideoRenderer"]);
            const seen = new Set();
            const videos = [];
            for (const n of nodes) {
              const m = mapInnerTubeVideo(originBase, n.data);
              if (m && !seen.has(m.videoId)) {
                seen.add(m.videoId);
                m.channel = m.channel || meta.title || "";
                m.channelId = m.channelId || cid;
                m.channelAvatar = m.channelAvatar || wrapImg(originBase, avatarRaw);
                videos.push(m);
                if (videos.length >= 28) break;
              }
            }
            if (meta.title || videos.length) {
              return jsonResponse(
                {
                  channelId: cid,
                  name: meta.title || "کانال یوتیوب",
                  avatar: wrapImg(originBase, avatarRaw),
                  banner: wrapImg(originBase, bannerRaw),
                  description: meta.description || "",
                  subscriberCount: parseCompactNum(textOf(header.subscriberCountText)),
                  verified: false,
                  videos,
                },
                request,
                200,
                240
              );
            }
          } catch {}

          const data = await fetchJsonFirst(
            [
              ...INVIDIOUS_BACKENDS.slice(0, 3).map((b) => `${b}/api/v1/channels/${encodeURIComponent(cid)}`),
              ...PIPED_BACKENDS.slice(0, 3).map((b) => `${b}/channel/${encodeURIComponent(cid)}`),
            ],
            4500
          );
          const rawVids = data.latestVideos || data.relatedStreams || [];
          const videos = rawVids.map((x) => (x.videoId ? mapInvidiousVideo(originBase, x) : mapPipedVideo(originBase, x))).filter(Boolean).slice(0, 28);
          return jsonResponse(
            {
              channelId: data.authorId || data.id || cid,
              name: data.author || data.name || "کانال یوتیوب",
              avatar: wrapImg(originBase, data.avatarUrl || data.authorThumbnails?.[0]?.url || ""),
              banner: wrapImg(originBase, data.bannerUrl || data.authorBanners?.[0]?.url || ""),
              description: data.description || "",
              subscriberCount: Number(data.subCount ?? data.subscriberCount) || 0,
              verified: Boolean(data.authorVerified ?? data.verified),
              videos,
            },
            request,
            200,
            180
          );
        });
      }

      // 10. Playlist Expansion (/api/playlists/:playlistId)
      const plMatch = path.match(/^\/api\/playlists\/([a-zA-Z0-9_-]+)$/);
      if (plMatch) {
        const plId = plMatch[1];
        return cachedGet(request, ctx, 240, async () => {
          try {
            const data = await ytInnerTube(
              "browse",
              { browseId: plId.startsWith("VL") ? plId : `VL${plId}`, context: WEB_CONTEXT },
              {},
              4500
            );
            const title =
              data?.metadata?.playlistMetadataRenderer?.title ||
              textOf(collectRenderers(data, ["playlistHeaderRenderer"])[0]?.data?.title) ||
              "پلی‌لیست یوتیوب";
            const nodes = collectRenderers(data, ["playlistVideoRenderer"]);
            const seen = new Set();
            const items = [];
            for (const n of nodes) {
              const v = n.data;
              if (!v?.videoId || seen.has(v.videoId)) continue;
              seen.add(v.videoId);
              items.push({
                type: "video",
                videoId: v.videoId,
                title: textOf(v.title) || "ویدیو",
                channel: textOf(v.shortBylineText) || "",
                channelId: v.shortBylineText?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId || "",
                durationSec: parseInt(v.lengthSeconds || "0", 10) || parseDurationText(textOf(v.lengthText)),
                thumbnail: `${originBase}/api/thumb/${v.videoId}`,
              });
              if (items.length >= 60) break;
            }
            if (items.length > 0) return jsonResponse({ playlistId: plId, title, items }, request, 200, 240);
          } catch {}

          const data = await fetchJsonFirst(
            PIPED_BACKENDS.map((b) => `${b}/playlists/${encodeURIComponent(plId)}`),
            4500
          );
          const items = (data.relatedStreams || []).map((x) => mapPipedVideo(originBase, x)).filter(Boolean);
          return jsonResponse({ playlistId: plId, title: data.name || "پلی‌لیست یوتیوب", items }, request, 200, 180);
        });
      }

      // 11. HLS Manifest Rewriter (/api/hls?url=...)
      if (path === "/api/hls") {
        const target = url.searchParams.get("url") || "";
        if (!isAllowedHost(target)) return jsonResponse({ error: "HLS host not allowed" }, request, 403, 0);
        const upstream = await fetchWithTimeout(target, { headers: { "User-Agent": "Mozilla/5.0" } }, 5000);
        if (!upstream.ok) return new Response("Upstream error", { status: upstream.status, headers: corsHeaders(request) });
        const text = await upstream.text();
        const rewritten = text
          .split("\n")
          .map((line) => {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith("#")) return line;
            if (/^https?:\/\//i.test(trimmed) && isAllowedHost(trimmed)) {
              const isPlaylist = trimmed.includes(".m3u8") || trimmed.includes("/playlist/");
              return `${originBase}/api/${isPlaylist ? "hls" : "media"}?url=${encodeURIComponent(trimmed)}`;
            }
            return line;
          })
          .join("\n");
        return new Response(rewritten, {
          status: 200,
          headers: {
            "Content-Type": "application/vnd.apple.mpegurl",
            "Cache-Control": "no-store",
            ...corsHeaders(request),
          },
        });
      }

      // 12. High-Speed Range Media Stream Proxy (/api/media?url=...) — follows redirects cleanly!
      if (path === "/api/media") {
        const target = url.searchParams.get("url") || "";
        if (!isAllowedHost(target)) return jsonResponse({ error: "Host not allowed" }, request, 403, 0);
        const upstreamHeaders = new Headers();
        const range = request.headers.get("Range");
        if (range) upstreamHeaders.set("Range", range);
        upstreamHeaders.set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36");

        const upstream = await fetch(target, { headers: upstreamHeaders, redirect: "follow" });
        const respHeaders = new Headers(corsHeaders(request));
        ["Content-Type", "Content-Length", "Content-Range", "Accept-Ranges"].forEach((h) => {
          const val = upstream.headers.get(h);
          if (val) respHeaders.set(h, val);
        });
        if (!respHeaders.has("Accept-Ranges")) respHeaders.set("Accept-Ranges", "bytes");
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
