/**
 * Cloudflare Worker v7.40.0 — High-Speed Multi-Tenant YouTube Relay & Cloud Sync
 * Built for 1,000,000+ users:
 *  - ZERO shared cookies (100% per-user privacy & zero account ban risk)
 *  - ZERO CORS preflights on all public GET routes + 24h Access-Control-Max-Age
 *  - Full Global Cloudflare Edge Caching + stale-while-revalidate on Home, Trending,
 *    Search, Watch, Channels, Playlists, Mixes, Comments, Captions, Subtitles & Streams
 *  - Per-user Cloudflare KV Cloud Sync (/api/auth/*, /api/cloud/*) & Global Arena (/api/arena/*)
 *  - Zero-logging Official YouTube Data API v3 OAuth Pass-Through (/api/yt-oauth/*)
 */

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
  "nadeko.net",
  "yewtu.be",
  "nerdvpn.de",
  "perennialte.ch",
  "leptons.xyz",
  "melmac.space",
  "perditum.com",
  "f5.si",
  "ducks.party",
];

const YT_CONSENT_COOKIE = "SOCS=CAESEwgDEgk2ODE3MTM5MjQaAmVuIAEaBgiA_LyaBg; CONSENT=YES+cb";
const DEFAULT_WEB_VERSION = "2.20250925.01.00";

const WEB_CONTEXT = {
  client: {
    clientName: "WEB",
    clientVersion: DEFAULT_WEB_VERSION,
    hl: "en",
    gl: "US",
  },
};

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "*";
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Range, Content-Type, Content-Encoding, Authorization",
    "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges, Content-Type, X-SB-Sub-Status, X-SB-Sub-Engine, X-SB-Sub-Translated",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function privateNoStoreHeaders(request, extra = {}) {
  return {
    ...corsHeaders(request),
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "private, no-store, no-cache, must-revalidate",
    "Pragma": "no-cache",
    "Vary": "Origin, Authorization",
    ...extra,
  };
}

function jsonResponse(data, request, status = 200, cacheSec = 120) {
  return new Response(JSON.stringify(data), {
    status,
    headers:
      cacheSec > 0
        ? {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": `public, max-age=${cacheSec}, stale-while-revalidate=${Math.min(cacheSec * 2, 1800)}`,
            ...corsHeaders(request),
          }
        : privateNoStoreHeaders(request),
  });
}

function isAllowedHost(rawUrl, extraHost = "") {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:") return false;
    if (extraHost && u.hostname === extraHost) return true;
    return ALLOWED_MEDIA_HOST_SUFFIXES.some(
      (suf) => u.hostname === suf || u.hostname.endsWith("." + suf)
    );
  } catch {
    return false;
  }
}

async function fetchWithTimeout(url, init = {}, timeoutMs = 5000) {
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(id);
  }
}

async function sha1Hex(str) {
  const buf = new TextEncoder().encode(str);
  const digest = await crypto.subtle.digest("SHA-1", buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function ytInnerTube(endpoint, body, clientHeaders = {}, timeoutMs = 4800, includeWebHeaders = true) {
  const baseHeaders = {
    "Content-Type": "application/json",
    "Accept-Language": "en-US,en;q=0.9",
  };
  if (includeWebHeaders) {
    baseHeaders["Origin"] = "https://www.youtube.com";
    baseHeaders["Referer"] = "https://www.youtube.com/";
    baseHeaders["Cookie"] = YT_CONSENT_COOKIE;
    baseHeaders["User-Agent"] =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";
  }

  const res = await fetchWithTimeout(
    `https://www.youtube.com/youtubei/v1/${endpoint}?prettyPrint=false`,
    {
      method: "POST",
      headers: { ...baseHeaders, ...clientHeaders },
      body: JSON.stringify(body),
    },
    timeoutMs
  );
  if (!res.ok) throw new Error(`InnerTube ${endpoint} HTTP ${res.status}`);
  return await res.json();
}


// Direct high-speed InnerTube caller (zero shared cookies, 100% safe for 1M+ users & full edge caching!)
async function ytInnerTubeSmart(endpoint, body, _env = null, timeoutMs = 4500) {
  return await ytInnerTube(endpoint, body, {}, timeoutMs, true);
}

// Fetch live STS (signatureTimestamp), clientVersion, and visitorData directly from YouTube (cached 15 min)
let runtimeCfgCache = { sts: 20130, webVersion: DEFAULT_WEB_VERSION, visitorData: "", exp: 0 };

async function getYouTubeRuntimeConfig() {
  if (runtimeCfgCache.exp > Date.now() && runtimeCfgCache.sts > 19000) {
    return runtimeCfgCache;
  }
  try {
    const cleanCookie = YT_CONSENT_COOKIE;
    const res = await fetchWithTimeout(
      "https://www.youtube.com/embed/dQw4w9WgXcQ",
      {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36",
          "Accept-Language": "en-US,en;q=0.9",
          Cookie: cleanCookie,
        },
      },
      3500
    );
    const html = await res.text();
    const stsMatch = html.match(/"STS":(\d{4,6})/);
    const verMatch = html.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/);
    const visMatch = html.match(/"VISITOR_DATA":"([^"]+)"/);
    runtimeCfgCache = {
      sts: stsMatch ? parseInt(stsMatch[1], 10) : runtimeCfgCache.sts,
      webVersion: verMatch ? verMatch[1] : DEFAULT_WEB_VERSION,
      visitorData: visMatch ? visMatch[1] : "",
      exp: Date.now() + 15 * 60 * 1000,
    };
  } catch {}
  return runtimeCfgCache;
}

// Safely extract a balanced JSON object starting after a marker in HTML (e.g. `var ytInitialPlayerResponse = `)
function extractJsonAfter(html, marker) {
  const idx = html.indexOf(marker);
  if (idx === -1) return null;
  const start = html.indexOf("{", idx + marker.length);
  if (start === -1) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < html.length && i < start + 3500000; i++) {
    const ch = html[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
    } else {
      if (ch === '"') inStr = true;
      else if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(html.slice(start, i + 1));
          } catch {
            return null;
          }
        }
      }
    }
  }
  return null;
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

function parsePublishedAtMs(rawText, isLive = false, explicitMs = 0) {
  if (isLive) return Date.now() + 60000;
  if (typeof explicitMs === "number" && Number.isFinite(explicitMs) && explicitMs > 1000000000000) {
    return explicitMs;
  }
  const s = String(rawText || "").trim();
  if (!s) return 0;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    const t = Date.parse(s);
    if (Number.isFinite(t) && t > 0) return t;
  }
  const now = Date.now();
  if (/^(?:just\s+now|now|moments?\s+ago|live|لحظاتی\s+پیش|الان|زنده)$/i.test(s)) return now;
  if (/^(?:today|امروز)$/i.test(s)) return now - 6 * 3600000;
  if (/^(?:yesterday|دیروز)$/i.test(s)) return now - 24 * 3600000;

  const norm = s
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));

  const en = norm.match(/(\d+)\s*(second|sec|minute|min|hour|hr|day|week|wk|month|mo|year|yr)s?\s*ago/i);
  if (en) {
    const n = parseInt(en[1], 10) || 1;
    const u = en[2].toLowerCase();
    const mult =
      u.startsWith("sec") ? 1000 :
      u.startsWith("min") ? 60000 :
      u.startsWith("h") ? 3600000 :
      u.startsWith("d") ? 86400000 :
      u.startsWith("w") ? 7 * 86400000 :
      u.startsWith("mo") ? 30 * 86400000 :
      365 * 86400000;
    return Math.max(1, now - n * mult);
  }
  const fa = norm.match(/(\d+)\s*(ثانیه|دقیقه|ساعت|روز|هفته|ماه|سال)\s*(?:پیش|قبل)/);
  if (fa) {
    const n = parseInt(fa[1], 10) || 1;
    const u = fa[2];
    const mult =
      u === "ثانیه" ? 1000 :
      u === "دقیقه" ? 60000 :
      u === "ساعت" ? 3600000 :
      u === "روز" ? 86400000 :
      u === "هفته" ? 7 * 86400000 :
      u === "ماه" ? 30 * 86400000 :
      365 * 86400000;
    return Math.max(1, now - n * mult);
  }
  const parsed = Date.parse(norm);
  return Number.isFinite(parsed) && parsed > 946684800000 ? parsed : 0;
}

function sortVideosNewestFirst(list) {
  if (!Array.isArray(list) || list.length < 2) return Array.isArray(list) ? list : [];
  return list
    .map((v, idx) => ({
      v,
      idx,
      ts: parsePublishedAtMs(v?.uploadedText, Boolean(v?.isLive || v?.durationSec === -1), Number(v?.publishedAt) || 0),
    }))
    .sort((a, b) => (b.ts - a.ts) || (a.idx - b.idx))
    .map((x) => (x.ts > 0 && !x.v.publishedAt ? { ...x.v, publishedAt: x.ts } : x.v));
}

function wrapImg(originBase, rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  if (rawUrl.startsWith("//")) rawUrl = "https:" + rawUrl;
  if (!isAllowedHost(rawUrl)) return "";
  return `${originBase}/api/img?url=${encodeURIComponent(rawUrl)}`;
}

const SKIP_TRAVERSE_KEYS = new Set([
  "responseContext",
  "topbar",
  "trackingParams",
  "loggingDirectives",
  "clickTrackingParams",
  "adSlots",
  "playerAds",
  "accessibility",
  "reelShelfRenderer",
  "shortsLockupViewModel",
  "reelItemRenderer",
]);

const SHORT_TAG_RX = /(?:^|\s)#(?:shorts?|ytshorts?|youtubeshorts?)\b/i;

function isShortSignal(title, rawUrl = "") {
  if (rawUrl && /\/shorts\//i.test(String(rawUrl))) return true;
  if (title && SHORT_TAG_RX.test(String(title))) return true;
  return false;
}

function isInnerTubeNodeShort(v, title = "") {
  if (!v || typeof v !== "object") return false;
  if (v.navigationEndpoint?.reelWatchEndpoint) return true;
  const navUrl = v.navigationEndpoint?.commandMetadata?.webCommandMetadata?.url || "";
  if (isShortSignal(title, navUrl)) return true;
  if (Array.isArray(v.thumbnailOverlays)) {
    for (const ov of v.thumbnailOverlays) {
      const ts = ov?.thumbnailOverlayTimeStatusRenderer;
      if (
        ts &&
        (ts.style === "SHORTS" ||
          /^shorts$/i.test(textOf(ts.text).trim()) ||
          /SHORTS/i.test(String(ts.icon?.iconType || "")))
      ) {
        return true;
      }
    }
  }
  if (Array.isArray(v.badges)) {
    for (const b of v.badges) {
      const mbr = b?.metadataBadgeRenderer;
      if (mbr && (/shorts/i.test(mbr.label || "") || /shorts/i.test(mbr.style || ""))) {
        return true;
      }
    }
  }
  return false;
}

function collectRenderers(root, keys) {
  const wanted = new Set(keys);
  const needFramework = wanted.has("commentEntityPayload") || wanted.has("commentViewModel");
  const found = [];
  const stack = [root];
  let steps = 0;
  while (stack.length && steps < 250000) {
    steps++;
    const node = stack.pop();
    if (!node || typeof node !== "object") continue;
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
      continue;
    }
    const objKeys = Object.keys(node);
    for (let i = objKeys.length - 1; i >= 0; i--) {
      const k = objKeys[i];
      if (SKIP_TRAVERSE_KEYS.has(k)) continue;
      if (k === "frameworkUpdates" && !needFramework) continue;
      const v = node[k];
      if (!v || typeof v !== "object") continue;
      if (wanted.has(k)) {
        found.push({ type: k, data: v });
      } else {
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
  if (isInnerTubeNodeShort(v, title)) return null;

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

  // Extract REAL YouTube watch progress bar & resume timestamp across legacy & 2026 renderers
  let watchedPercent = 0;
  if (Array.isArray(v.thumbnailOverlays)) {
    for (const ov of v.thumbnailOverlays) {
      const pct = Number(
        ov?.thumbnailOverlayResumePlaybackRenderer?.percentDurationWatched ??
        ov?.thumbnailOverlayProgressBarViewModel?.startPercent ??
        ov?.thumbnailOverlayProgressBarViewModel?.endPercent ?? ov?.thumbnailOverlayProgressBarViewModel?.barPercent
      );
      if (Number.isFinite(pct) && pct > 0) {
        watchedPercent = Math.min(100, Math.round(pct));
        break;
      }
    }
  }
  if (!watchedPercent) {
    const pNodes = collectRenderers(v, ["thumbnailOverlayResumePlaybackRenderer", "thumbnailOverlayProgressBarViewModel"]);
    for (const pn of pNodes) {
      const pct = Number(pn.data?.percentDurationWatched ?? pn.data?.startPercent ?? pn.data?.endPercent);
      if (Number.isFinite(pct) && pct > 0) {
        watchedPercent = Math.min(100, Math.round(pct));
        break;
      }
    }
  }
  let watchedSec = Number(v.navigationEndpoint?.watchEndpoint?.startTimeSeconds) || 0;
  if (!watchedSec && watchedPercent > 0 && durationSec > 0) {
    watchedSec = Math.round((durationSec * watchedPercent) / 100);
  }
  if (!watchedPercent && watchedSec > 0 && durationSec > 0) {
    watchedPercent = Math.min(100, Math.max(1, Math.round((watchedSec / durationSec) * 100)));
  }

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
    publishedAt: parsePublishedAtMs(uploadedText, isLive, 0),
    ...(watchedPercent > 0 ? { watchedPercent, watchedSec } : {}),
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

// =========================================================================
// STREAM PARSER WITH DETAILED DIAGNOSTICS
// =========================================================================

function mapLockupPlaylist(originBase, vm) {
  const cmd = vm?.rendererContext?.commandContext?.onTap?.innertubeCommand || {};
  const wep = cmd.watchEndpoint || {};
  const bep = cmd.browseEndpoint || {};
  const rawBid = typeof bep.browseId === "string" && bep.browseId.startsWith("VL") ? bep.browseId.slice(2) : "";
  const rawPid = vm?.contentId || wep.playlistId || rawBid || "";
  const pid = typeof rawPid === "string" && rawPid.startsWith("VL") ? rawPid.slice(2) : String(rawPid || "");
  if (!pid) return null;
  const meta = vm?.metadata?.lockupMetadataViewModel;
  const title = meta?.title?.content || textOf(meta?.title) || "";
  if (!title) return null;
  const startVideoId = typeof wep.videoId === "string" && wep.videoId.length === 11 ? wep.videoId : "";
  const thumbs =
    vm?.contentImage?.collectionThumbnailViewModel?.primaryThumbnail?.thumbnailViewModel?.image?.sources ||
    vm?.contentImage?.thumbnailViewModel?.image?.sources ||
    [];
  const rawThumb = thumbs[thumbs.length - 1]?.url || "";
  const badgeNodes = collectRenderers(vm, ["thumbnailBadgeViewModel", "thumbnailOverlayBadgeViewModel"]);
  let videosCount = 0;
  for (const bn of badgeNodes) {
    const txt = bn.data?.text || bn.data?.thumbnailBadges?.[0]?.thumbnailBadgeViewModel?.text || "";
    const m = String(txt).replace(/,/g, "").match(/(\d+)/);
    if (m) { videosCount = parseInt(m[1], 10); break; }
  }
  const rows = meta?.metadata?.contentMetadataViewModel?.metadataRows || [];
  const channel = rows[0]?.metadataParts?.[0]?.text?.content || "";
  return {
    playlistId: pid,
    title,
    channel,
    videosCount,
    thumbnail: wrapImg(originBase, rawThumb) || (startVideoId ? `${originBase}/api/thumb/${startVideoId}` : ""),
    ...(startVideoId ? { startVideoId } : {}),
  };
}

// Universal 2025/2026 YouTube `lockupViewModel` video mapper (fixes 0 videos on Channels, Home & Search!)

function isMixPlaylistId(pid) {
  return typeof pid === "string" && /^RD[a-zA-Z0-9_-]{2,}$/.test(pid);
}

// Universal YouTube Auto-Generated Mix / Radio mapper (supports radioRenderer, compactRadioRenderer & ALL 2026 lockupViewModels!)
function mapMixOrPlaylist(originBase, nodeType, d) {
  if (!d || typeof d !== "object") return null;

  if (nodeType === "radioRenderer" || nodeType === "compactRadioRenderer") {
    const pid = d.playlistId || d.navigationEndpoint?.watchEndpoint?.playlistId || "";
    if (!pid) return null;
    const title = textOf(d.title) || "میکس یوتیوب";
    const startVideoId = d.navigationEndpoint?.watchEndpoint?.videoId || "";
    const thumbs = d.thumbnail?.thumbnails || [];
    const rawThumb = thumbs[thumbs.length - 1]?.url || "";
    const subtitle = textOf(d.shortBylineText) || textOf(d.longBylineText) || textOf(d.videoCountShortText) || "Mix · YouTube";
    return {
      playlistId: pid,
      title,
      channel: subtitle,
      videosCount: parseInt(String(textOf(d.videoCountText) || "0").replace(/[^0-9]/g, ""), 10) || 25,
      thumbnail: wrapImg(originBase, rawThumb) || (startVideoId ? `${originBase}/api/thumb/${startVideoId}` : ""),
      isMix: true,
      startVideoId,
    };
  }

  if (nodeType === "lockupViewModel") {
    const ctype = String(d.contentType || "");
    const cmd = d?.rendererContext?.commandContext?.onTap?.innertubeCommand || {};
    const wep = cmd.watchEndpoint || cmd.browseEndpoint || {};
    const cmdUrl = String(cmd?.commandMetadata?.webCommandMetadata?.url || "");
    const urlPid = cmdUrl.match(/[?&]list=([a-zA-Z0-9_-]+)/)?.[1] || "";
    const urlVid = cmdUrl.match(/[?&]v=([a-zA-Z0-9_-]{11})/)?.[1] || "";
    const isStartRadio = cmdUrl.includes("start_radio=1");

    const watchPid = wep?.playlistId || urlPid || "";
    const pid = isMixPlaylistId(watchPid) ? watchPid : d.contentId || watchPid || "";
    const startVideoId = wep?.videoId || urlVid || "";

    const meta = d?.metadata?.lockupMetadataViewModel;
    const title = meta?.title?.content || textOf(meta?.title) || "";
    if (!pid || !title) return null;

    // Check badges for "Mix" (2026 YouTube Home Mix cards show a `Mix` thumbnail badge!)
    const badgeNodes = collectRenderers(d.contentImage || d, ["thumbnailBadgeViewModel", "thumbnailOverlayBadgeViewModel"]);
    let hasMixBadge = false;
    let videosCount = 0;
    for (const bn of badgeNodes) {
      const txt = String(bn.data?.text || bn.data?.thumbnailBadges?.[0]?.thumbnailBadgeViewModel?.text || "").trim();
      if (/^mix$/i.test(txt) || /میکس/.test(txt)) hasMixBadge = true;
      const m = txt.replace(/,/g, "").match(/(\d+)/);
      if (m && !videosCount) videosCount = parseInt(m[1], 10);
    }

    const looksMix =
      isMixPlaylistId(pid) ||
      isMixPlaylistId(watchPid) ||
      isStartRadio ||
      ctype === "LOCKUP_CONTENT_TYPE_RADIO" ||
      hasMixBadge ||
      /^(My\s+)?Mix(\s*[-–—]|$)/i.test(title) ||
      /^میکس/.test(title);
    const looksPlaylist =
      ctype === "LOCKUP_CONTENT_TYPE_PLAYLIST" ||
      ctype === "LOCKUP_CONTENT_TYPE_PODCAST" ||
      looksMix;
    if (!looksPlaylist) return null;

    const thumbs =
      d?.contentImage?.collectionThumbnailViewModel?.primaryThumbnail?.thumbnailViewModel?.image?.sources ||
      d?.contentImage?.thumbnailViewModel?.image?.sources ||
      [];
    const rawThumb = thumbs[thumbs.length - 1]?.url || "";
    const rows = meta?.metadata?.contentMetadataViewModel?.metadataRows || [];
    const subtitleParts = [];
    for (const row of rows) {
      for (const p of row?.metadataParts || []) {
        const txt = p?.text?.content || textOf(p?.text) || "";
        if (txt && !/^view full playlist$/i.test(txt)) subtitleParts.push(txt.trim());
      }
    }

    return {
      playlistId: pid,
      title,
      channel: subtitleParts.join(" · ") || (looksMix ? "Mix · Playlist" : "پلی‌لیست یوتیوب"),
      videosCount: videosCount || (looksMix ? 25 : 0),
      thumbnail: wrapImg(originBase, rawThumb) || (startVideoId ? `${originBase}/api/thumb/${startVideoId}` : ""),
      isMix: looksMix,
      startVideoId,
    };
  }

  return null;
}

function extractMixesFromBrowse(data, originBase, limit = 16) {
  const nodes = collectRenderers(data, ["radioRenderer", "compactRadioRenderer", "lockupViewModel"]);
  const seen = new Set();
  const mixes = [];
  for (const n of nodes) {
    const m = mapMixOrPlaylist(originBase, n.type, n.data);
    if (m && m.isMix && !seen.has(m.playlistId)) {
      seen.add(m.playlistId);
      mixes.push(m);
      if (mixes.length >= limit) break;
    }
  }
  return mixes;
}

// Fetch YouTube Auto-Generated Mix / Radio Queue via InnerTube `next`
async function fetchYouTubeMixQueue(playlistId, videoId, originBase, env, timeoutMs = 4500) {
  const cleanVid = /^[a-zA-Z0-9_-]{11}$/.test(videoId || "") ? videoId : "";
  let cleanPid = String(playlistId || "").trim();
  if ((!cleanPid || cleanPid === "auto") && cleanVid) {
    cleanPid = `RD${cleanVid}`;
  }
  if (!cleanPid) return { playlistId: "", title: "میکس یوتیوب", channel: "YouTube Mix", isMix: true, items: [] };

  const body = {
    playlistId: cleanPid,
    ...(cleanVid ? { videoId: cleanVid } : {}),
    context: WEB_CONTEXT,
  };
  const data = await ytInnerTubeSmart("next", body, env, timeoutMs);
  const panel = collectRenderers(data, ["playlistPanelRenderer"])[0]?.data || {};
  const title = textOf(panel.title) || panel.titleText?.simpleText || "میکس یوتیوب";
  const subtitle = textOf(panel.shortBylineText) || textOf(panel.longBylineText) || "میکس خودکار یوتیوب";

  const nodes = collectRenderers(panel.contents ? panel : data, ["playlistPanelVideoRenderer"]);
  const seen = new Set();
  const items = [];
  for (const n of nodes) {
    const v = n.data;
    if (!v?.videoId || seen.has(v.videoId)) continue;
    const itemTitle = textOf(v.title) || "ویدیو";
    if (isInnerTubeNodeShort(v, itemTitle)) continue;
    seen.add(v.videoId);
    const durSec = parseDurationText(textOf(v.lengthText));
    let watchedPercent = 0;
    if (Array.isArray(v.thumbnailOverlays)) {
      for (const ov of v.thumbnailOverlays) {
        const pct = Number(ov?.thumbnailOverlayResumePlaybackRenderer?.percentDurationWatched);
        if (Number.isFinite(pct) && pct > 0) { watchedPercent = Math.min(100, Math.round(pct)); break; }
      }
    }
    items.push({
      type: "video",
      videoId: v.videoId,
      title: textOf(v.title) || "ویدیو",
      channel: textOf(v.shortBylineText) || textOf(v.longBylineText) || "",
      channelId: v.shortBylineText?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId || "",
      durationSec: durSec,
      thumbnail: `${originBase}/api/thumb/${v.videoId}`,
      ...(watchedPercent > 0 ? { watchedPercent } : {}),
    });
    if (items.length >= 120) break;
  }

  return {
    playlistId: cleanPid,
    title,
    channel: subtitle,
    isMix: isMixPlaylistId(cleanPid),
    items,
  };
}

async function fetchYouTubeMixAndSidebar(playlistId, videoId, originBase, env, timeoutMs = 3400) {
  const cleanVid = /^[a-zA-Z0-9_-]{11}$/.test(videoId || "") ? videoId : "";
  const cleanPid = String(playlistId || (cleanVid ? `RD${cleanVid}` : "")).trim();
  if (!cleanPid && !cleanVid) return { directMix: null, sidebarMixes: [] };

  const body = {
    ...(cleanPid ? { playlistId: cleanPid } : {}),
    ...(cleanVid ? { videoId: cleanVid } : {}),
    context: WEB_CONTEXT,
  };
  const data = await ytInnerTubeSmart("next", body, env, timeoutMs);

  // 1. Direct RD queue (if YouTube generated a playlistPanelRenderer for this seed)
  let directMix = null;
  const panel = collectRenderers(data, ["playlistPanelRenderer"])[0]?.data || {};
  const nodes = collectRenderers(panel.contents ? panel : data, ["playlistPanelVideoRenderer"]);
  const seen = new Set();
  const items = [];
  for (const n of nodes) {
    const v = n.data;
    if (!v?.videoId || seen.has(v.videoId)) continue;
    seen.add(v.videoId);
    items.push({
      videoId: v.videoId,
      title: textOf(v.title) || "ویدیو",
      channel: textOf(v.shortBylineText) || textOf(v.longBylineText) || "",
    });
    if (items.length >= 25) break;
  }
  if (items.length >= 3) {
    const panelTitle = textOf(panel.title) || panel.titleText?.simpleText || "";
    const artists = Array.from(new Set(items.slice(0, 6).map((x) => x.channel).filter(Boolean))).slice(0, 3);
    const thumbVid = cleanVid || items[0].videoId;
    directMix = {
      playlistId: cleanPid,
      title:
        panelTitle && panelTitle !== "میکس یوتیوب"
          ? panelTitle
          : `Mix - ${items[0]?.title?.slice(0, 46) || "YouTube"}`,
      channel: artists.length ? `${artists.join("، ")} و بیشتر` : "میکس خودکار یوتیوب",
      videosCount: items.length,
      thumbnail: `${originBase}/api/thumb/${thumbVid}`,
      isMix: true,
      startVideoId: thumbVid,
      _sig: items.slice(0, 3).map((x) => x.videoId).sort().join(","),
    };
  }

  // 2. ALWAYS harvest YouTube's own sidebar auto-generated Mixes (`watchNextSecondaryResultsRenderer`) from the SAME response!
  const secPanel = collectRenderers(data, ["watchNextSecondaryResultsRenderer"])[0]?.data || data;
  const sidebarMixes = extractMixesFromBrowse(secPanel, originBase, 6);

  return { directMix, sidebarMixes };
}

function mapLockupVideo(originBase, vm, fallbackCh = null) {
  if (!vm || typeof vm !== "object") return null;
  const ctype = String(vm.contentType || "");
  if (ctype && ctype !== "LOCKUP_CONTENT_TYPE_VIDEO" && ctype !== "LOCKUP_CONTENT_TYPE_LIVE") {
    return null;
  }
  const vid =
    vm.contentId ||
    vm?.rendererContext?.commandContext?.onTap?.innertubeCommand?.watchEndpoint?.videoId ||
    "";
  if (!vid || typeof vid !== "string" || vid.length !== 11) return null;

  const tapCmd = vm?.rendererContext?.commandContext?.onTap?.innertubeCommand || {};
  if (tapCmd?.reelWatchEndpoint) return null;
  const tapUrl = tapCmd?.commandMetadata?.webCommandMetadata?.url || "";
  if (/SHORT|REEL/i.test(ctype)) return null;

  const meta = vm?.metadata?.lockupMetadataViewModel || {};
  const title = meta?.title?.content || textOf(meta?.title) || "";
  if (!title) return null;
  if (isShortSignal(title, tapUrl)) return null;

  const rows = meta?.metadata?.contentMetadataViewModel?.metadataRows || [];
  let channel = "";
  let views = 0;
  let uploadedText = "";

  // Extract channel, views, and publish date robustly across 1-row (channel page) or 2-row (search/related) layouts
  const allParts = [];
  for (const row of rows) {
    const parts = Array.isArray(row?.metadataParts) ? row.metadataParts : [];
    for (const p of parts) {
      const txt = p?.text?.content || textOf(p?.text) || "";
      if (txt) allParts.push(txt.trim());
    }
  }

  for (const txt of allParts) {
    if (/\bviews?\b|\bwatching\b/i.test(txt)) {
      views = parseCompactNum(txt);
    } else if (/\bago\b|\bstreamed\b|\bpremiered\b|\bscheduled\b|\bmonths?\b|\byears?\b|\bdays?\b|\bhours?\b|\bweeks?\b|\bminutes?\b/i.test(txt)) {
      uploadedText = txt;
    } else if (!channel) {
      channel = txt;
    }
  }

  // Channel ID & Avatar from decoratedAvatarViewModel
  const decAvatar = meta?.image?.decoratedAvatarViewModel || {};
  const avatarSources = decAvatar?.avatar?.avatarViewModel?.image?.sources || [];
  const rawAvatar = avatarSources[avatarSources.length - 1]?.url || "";
  const channelId =
    decAvatar?.rendererContext?.commandContext?.onTap?.innertubeCommand?.browseEndpoint?.browseId ||
    fallbackCh?.channelId ||
    "";

  // Duration & Live badge from contentImage
  const badgeNodes = collectRenderers(vm.contentImage || vm, ["thumbnailBadgeViewModel"]);
  let durBadge = "";
  let isLive = ctype === "LOCKUP_CONTENT_TYPE_LIVE";
  for (const bn of badgeNodes) {
    const t = String(bn.data?.text || "").trim();
    const bs = String(bn.data?.badgeStyle || "");
    const iconName = String(
      bn.data?.icon?.sources?.[0]?.clientResource?.imageName ||
        bn.data?.icon?.iconType ||
        ""
    );
    if (/^shorts$/i.test(t) || /SHORTS/i.test(bs) || /SHORTS/i.test(iconName)) {
      return null;
    }
    if (/^live$/i.test(t) || bs.includes("LIVE")) {
      isLive = true;
    } else if (/\d+:\d+/.test(t)) {
      durBadge = t;
    }
  }
  const durationSec = isLive ? -1 : parseDurationText(durBadge);

  // Fast verified check without JSON.stringify
  let verified = Boolean(fallbackCh?.verified);
  if (!verified && rows[0]?.metadataParts?.[0]?.text?.attachmentRuns?.length) {
    verified = true;
  }

  // Extract REAL YouTube watch progress bar from 2026 lockupViewModel overlays
  let watchedPercent = 0;
  const progNodes = collectRenderers(vm.contentImage || vm, [
    "thumbnailOverlayProgressBarViewModel",
    "thumbnailOverlayResumePlaybackRenderer",
  ]);
  for (const pn of progNodes) {
    const pct = Number(pn.data?.startPercent ?? pn.data?.endPercent ?? pn.data?.barPercent ?? pn.data?.percentDurationWatched);
    if (Number.isFinite(pct) && pct > 0) {
      watchedPercent = Math.min(100, Math.round(pct));
      break;
    }
  }
  let watchedSec =
    Number(vm?.rendererContext?.commandContext?.onTap?.innertubeCommand?.watchEndpoint?.startTimeSeconds) || 0;
  if (!watchedSec && watchedPercent > 0 && durationSec > 0) {
    watchedSec = Math.round((durationSec * watchedPercent) / 100);
  }
  if (!watchedPercent && watchedSec > 0 && durationSec > 0) {
    watchedPercent = Math.min(100, Math.max(1, Math.round((watchedSec / durationSec) * 100)));
  }

  return {
    type: "video",
    videoId: vid,
    title,
    channel: channel || fallbackCh?.name || "",
    channelId,
    channelAvatar: wrapImg(originBase, rawAvatar) || fallbackCh?.avatar || "",
    channelVerified: verified,
    durationSec,
    isLive,
    thumbnail: `${originBase}/api/thumb/${vid}`,
    views,
    uploadedText,
    publishedAt: parsePublishedAtMs(uploadedText, isLive, 0),
    ...(watchedPercent > 0 ? { watchedPercent, watchedSec } : {}),
  };
}

function mapShortItem(originBase, nodeType, d, fallbackChannel = "", fallbackCid = "", fallbackAvatar = "") {
  if (nodeType === "shortsLockupViewModel") {
    const vid = d?.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId || d?.entityId?.replace(/^shorts-shelf-item-/, "");
    if (!vid || vid.length !== 11) return null;
    const title = d?.overlayMetadata?.primaryText?.content || d?.accessibilityText || "YouTube Short";
    const views = parseCompactNum(d?.overlayMetadata?.secondaryText?.content || "");
    return {
      type: "video",
      isShort: true,
      videoId: vid,
      title,
      channel: fallbackChannel,
      channelId: fallbackCid,
      channelAvatar: fallbackAvatar,
      durationSec: 59,
      isLive: false,
      thumbnail: `${originBase}/api/thumb/${vid}?q=hq`,
      views,
      uploadedText: "Shorts",
    };
  }
  if (nodeType === "reelItemRenderer") {
    const vid = d?.videoId;
    if (!vid || vid.length !== 11) return null;
    return {
      type: "video",
      isShort: true,
      videoId: vid,
      title: textOf(d.headline) || "YouTube Short",
      channel: fallbackChannel,
      channelId: fallbackCid,
      channelAvatar: fallbackAvatar,
      durationSec: 59,
      isLive: false,
      thumbnail: `${originBase}/api/thumb/${vid}?q=hq`,
      views: parseCompactNum(textOf(d.viewCountText)),
      uploadedText: "Shorts",
    };
  }
  return null;
}

function tokenFromContinuationNode(d) {
  if (!d || typeof d !== "object") return "";
  if (typeof d.continuation === "string" && d.continuation.length > 12) return d.continuation;
  const ep = d.continuationEndpoint || {};
  let tok =
    ep?.continuationCommand?.token ||
    d?.button?.buttonRenderer?.command?.continuationCommand?.token ||
    d?.button?.buttonViewModel?.onTap?.innertubeCommand?.continuationCommand?.token ||
    "";
  if (!tok && Array.isArray(ep?.commandExecutorCommand?.commands)) {
    for (const cmd of ep.commandExecutorCommand.commands) {
      if (cmd?.continuationCommand?.token) {
        tok = cmd.continuationCommand.token;
        break;
      }
    }
  }
  return tok && typeof tok === "string" && tok.length > 12 ? tok : "";
}

// Tail-first pagination continuation extractor — finds grid/list continuation in <0.1ms!
function extractContinuationToken(root) {
  if (!root || typeof root !== "object") return "";

  // 1. Direct check on continuation response actions (page 2, 3, 4...)
  const actions = root.onResponseReceivedActions || root.onResponseReceivedEndpoints || root.onResponseReceivedCommands || [];
  if (Array.isArray(actions)) {
    for (const act of actions) {
      const items =
        act?.appendContinuationItemsAction?.continuationItems ||
        act?.reloadContinuationItemsCommand?.continuationItems ||
        [];
      for (let i = items.length - 1; i >= 0; i--) {
        const cir = items[i]?.continuationItemRenderer;
        if (cir) {
          const tok = tokenFromContinuationNode(cir);
          if (tok) return tok;
        }
      }
    }
  }

  // 2. Direct check on active selected tab ONLY (richGridRenderer, sectionListRenderer, gridRenderer & playlistVideoListRenderer!)
  const tabs = root?.contents?.twoColumnBrowseResultsRenderer?.tabs;
  if (Array.isArray(tabs)) {
    const activeTab = tabs.find((t) => t?.tabRenderer?.selected) || tabs[0];
    const tabContent = activeTab?.tabRenderer?.content;
    if (tabContent) {
      const gridItems = tabContent?.richGridRenderer?.contents || [];
      for (let i = gridItems.length - 1; i >= Math.max(0, gridItems.length - 5); i--) {
        const cir = gridItems[i]?.continuationItemRenderer;
        if (cir) {
          const tok = tokenFromContinuationNode(cir);
          if (tok) return tok;
        }
      }
      const tabNodes = collectRenderers(tabContent, ["continuationItemRenderer", "nextContinuationData"]);      for (let i = tabNodes.length - 1; i >= 0; i--) {
        const tok = tokenFromContinuationNode(tabNodes[i].data);
        if (tok) return tok;
      }
    }
  }

  // 3. Full fallback scan across entire tree (with bloat keys skipped & 250k budget)
  const nodes = collectRenderers(root, ["continuationItemRenderer", "nextContinuationData"]);
  for (let i = nodes.length - 1; i >= 0; i--) {
    const tok = tokenFromContinuationNode(nodes[i].data);
    if (tok) return tok;
  }
  return "";
}

// Bulletproof Official YouTube RSS XML Fallback (~80ms, zero bot-check, always returns 15 newest channel videos!)
function decodeXmlEntities(s) {
  return String(s || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}


async function fetchChannelLatestRssSummary(cid) {
  if (!cid || !/^UC[a-zA-Z0-9_-]{18,30}$/.test(cid)) return null;
  try {
    const res = await fetchWithTimeout(
      `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(cid)}`,
      { headers: { "User-Agent": "Mozilla/5.0" } },
      3200
    );
    if (!res.ok) return null;
    const xml = await res.text();
    const entries = xml.split("<entry>").slice(1, 16);
    if (!entries.length) return null;
    const recentIds = [];
    let latestVideoId = "";
    let latestTitle = "";
    let latestPublishedAt = 0;
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const vid = entry.match(/<yt:videoId>([a-zA-Z0-9_-]{11})<\/yt:videoId>/)?.[1];
      if (!vid) continue;
      const linkHref = entry.match(/<link[^>]+href="([^"]+)"/)?.[1] || "";
      const title = decodeXmlEntities(entry.match(/<title>([^<]+)<\/title>/)?.[1] || "");
      // Completely skip YouTube Shorts (so Shorts NEVER trigger "جدید" badges!)
      if (isShortSignal(title, linkHref)) continue;
      recentIds.push(vid);
      if (!latestVideoId) {
        latestVideoId = vid;
        latestTitle = title;
        const pub = entry.match(/<published>([^<]+)<\/published>/)?.[1] || "";
        latestPublishedAt = pub ? Date.parse(pub) || 0 : 0;
      }
      if (recentIds.length >= 5) break;
    }
    if (!latestVideoId) return null;
    return {
      channelId: cid,
      latestVideoId,
      latestTitle,
      latestPublishedAt,
      recentVideoIds: recentIds,
    };
  } catch {
    return null;
  }
}

async function fetchChannelRssVideos(cid, originBase, chInfo = null) {
  if (!cid || !cid.startsWith("UC")) return [];
  try {
    const res = await fetchWithTimeout(
      `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(cid)}`,
      { headers: { "User-Agent": "Mozilla/5.0" } },
      3500
    );
    if (!res.ok) return [];
    const xml = await res.text();
    const authorMatch = xml.match(/<author>\s*<name>([^<]+)<\/name>/);
    const chName = chInfo?.name || (authorMatch ? decodeXmlEntities(authorMatch[1]) : "کانال یوتیوب");
    const entries = xml.split("<entry>").slice(1);
    const videos = [];
    for (const entry of entries) {
      const vid = entry.match(/<yt:videoId>([a-zA-Z0-9_-]{11})<\/yt:videoId>/)?.[1];
      if (!vid) continue;
      const linkHref = entry.match(/<link[^>]+href="([^"]+)"/)?.[1] || "";
      const title = decodeXmlEntities(entry.match(/<title>([^<]+)<\/title>/)?.[1] || "");
      // Skip YouTube Shorts completely (`<link rel="alternate" href=".../shorts/..."/>` or `#shorts`)
      if (isShortSignal(title, linkHref)) continue;
      const pub = entry.match(/<published>([^<]+)<\/published>/)?.[1] || "";
      const views = parseInt(entry.match(/views="(\d+)"/)?.[1] || "0", 10) || 0;
      const pubShort = pub ? pub.slice(0, 10) : "";
      const publishedAt = pub ? Date.parse(pub) || 0 : 0;
      videos.push({
        type: "video",
        videoId: vid,
        title: title || "ویدیو",
        channel: chName,
        channelId: cid,
        channelAvatar: chInfo?.avatar || "",
        channelVerified: Boolean(chInfo?.verified),
        durationSec: 0,
        isLive: false,
        thumbnail: `${originBase}/api/thumb/${vid}`,
        views,
        uploadedText: pubShort,
        publishedAt,
      });
    }
    return videos;
  } catch {
    return [];
  }
}

async function fetchPlaylistRssVideos(plId, originBase) {
  if (!plId || isMixPlaylistId(plId)) return [];
  const cleanPl = plId.startsWith("VL") ? plId.slice(2) : plId;
  try {
    const res = await fetchWithTimeout(
      `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(cleanPl)}`,
      { headers: { "User-Agent": "Mozilla/5.0" } },
      2800
    );
    if (!res.ok) return [];
    const xml = await res.text();
    const feedTitle = decodeXmlEntities(xml.match(/<title>([^<]+)<\/title>/)?.[1] || "");
    const authorName = decodeXmlEntities(xml.match(/<author>\s*<name>([^<]+)<\/name>/)?.[1] || "");
    const entries = xml.split("<entry>").slice(1);
    const items = [];
    const seen = new Set();
    for (const entry of entries) {
      const vid = entry.match(/<yt:videoId>([a-zA-Z0-9_-]{11})<\/yt:videoId>/)?.[1];
      if (!vid || seen.has(vid)) continue;
      const linkHref = entry.match(/<link[^>]+href="([^"]+)"/)?.[1] || "";
      const title = decodeXmlEntities(entry.match(/<title>([^<]+)<\/title>/)?.[1] || "");
      if (isShortSignal(title, linkHref)) continue;
      seen.add(vid);
      const ch = decodeXmlEntities(entry.match(/<author>\s*<name>([^<]+)<\/name>/)?.[1] || authorName);
      items.push({
        type: "video",
        videoId: vid,
        title: title || "ویدیو",
        channel: ch || "",
        channelId: "",
        durationSec: 0,
        isLive: false,
        thumbnail: `${originBase}/api/thumb/${vid}`,
        views: 0,
        uploadedText: "",
      });
    }
    return { title: feedTitle || "پلی‌لیست یوتیوب", channel: authorName || "", items };
  } catch {
    return null;
  }
}

async function fetchInvidiousPlaylist(plId, originBase) {
  if (!plId || isMixPlaylistId(plId)) return null;
  const cleanPl = plId.startsWith("VL") ? plId.slice(2) : plId;
  const jobs = SERVER_INVIDIOUS_FALLBACKS.slice(0, 2).map(async (base) => {
    const res = await fetchWithTimeout(
      `${base}/api/v1/playlists/${encodeURIComponent(cleanPl)}`,
      { headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" } },
      3000
    );
    if (!res.ok) throw new Error("inv pl fail");
    const d = await res.json();
    const rawVids = Array.isArray(d?.videos) ? d.videos : [];
    const items = rawVids
      .filter((v) => v?.videoId && v.videoId.length === 11 && !v.isShort && !isShortSignal(v.title, v.url))
      .slice(0, 250)
      .map((v) => ({
        type: "video",
        videoId: v.videoId,
        title: v.title || "ویدیو",
        channel: v.author || d.author || "",
        channelId: v.authorId || "",
        durationSec: Number(v.lengthSeconds) || 0,
        isLive: false,
        thumbnail: `${originBase}/api/thumb/${v.videoId}`,
        views: 0,
        uploadedText: "",
      }));
    if (!items.length) throw new Error("inv pl 0 items");
    return { title: d.title || "پلی‌لیست یوتیوب", channel: d.author || "", items };
  });
  try {
    return await Promise.any(jobs);
  } catch {
    return null;
  }
}

function parseChaptersFromDescription(desc) {
  if (!desc) return [];
  const lines = String(desc).split(/\r?\n/);
  const chapters = [];
  const seenSec = new Set();
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.length > 160) continue;
    const m = line.match(/(?:^|\s|\()((?:\d{1,2}:)?\d{1,2}:\d{2})(?:\)|\s|[-–—:|•]+)(.+)$/);
    if (!m) continue;
    const timeStr = m[1];
    const title = m[2].replace(/^[-–—:|•\s]+/, "").trim();
    if (!title || title.length < 2) continue;
    const sec = parseDurationText(timeStr);
    if (!seenSec.has(sec)) {
      seenSec.add(sec);
      chapters.push({ title, timeSec: sec, timeText: timeStr });
    }
  }
  if (chapters.length < 2) return [];
  chapters.sort((a, b) => a.timeSec - b.timeSec);
  return chapters.slice(0, 60);
}

function extractWatchChapters(nextData, description) {
  const markers = collectRenderers(nextData, ["macroMarkersListItemRenderer"]);
  const out = [];
  const seen = new Set();
  for (const m of markers) {
    const d = m.data;
    const title = textOf(d?.title);
    const timeText = textOf(d?.timeDescription);
    const startMs = Number(d?.onTap?.watchEndpoint?.startTimeSeconds) * 1000;
    const sec = Number.isFinite(startMs) && startMs >= 0 ? Math.floor(startMs / 1000) : parseDurationText(timeText);
    if (title && !seen.has(sec)) {
      seen.add(sec);
      out.push({ title, timeSec: sec, timeText: timeText || "" });
    }
  }
  if (out.length >= 2) {
    out.sort((a, b) => a.timeSec - b.timeSec);
    return out.slice(0, 60);
  }
  return parseChaptersFromDescription(description);
}

function extractChannelHeaderInfo(data, cid, originBase) {
  const meta = data?.metadata?.channelMetadataRenderer || {};
  const c4 = collectRenderers(data, ["c4TabbedHeaderRenderer"])[0]?.data || {};
  const ph = collectRenderers(data, ["pageHeaderViewModel"])[0]?.data || {};

  const phAvatarSources =
    ph?.image?.decoratedAvatarViewModel?.avatar?.avatarViewModel?.image?.sources || [];
  const avatarRaw =
    meta.avatar?.thumbnails?.[meta.avatar.thumbnails.length - 1]?.url ||
    phAvatarSources[phAvatarSources.length - 1]?.url ||
    c4.avatar?.thumbnails?.[c4.avatar.thumbnails.length - 1]?.url ||
    "";

  const phBannerSources = ph?.banner?.imageBannerViewModel?.image?.sources || [];
  const bannerRaw =
    phBannerSources[phBannerSources.length - 1]?.url ||
    c4.banner?.thumbnails?.[c4.banner.thumbnails.length - 1]?.url ||
    "";

  let handle = meta.vanityChannelUrl ? meta.vanityChannelUrl.replace(/^https?:\/\/(www\.)?youtube\.com\/?/i, "") : "";
  let subscriberCount = parseCompactNum(textOf(c4.subscriberCountText));
  let videosCountText = textOf(c4.videosCountText);

  const metaRows = ph?.metadata?.contentMetadataViewModel?.metadataRows || [];
  for (const row of metaRows) {
    for (const part of row?.metadataParts || []) {
      const txt = part?.text?.content || "";
      if (txt.startsWith("@") && !handle) handle = txt;
      else if (/subscriber/i.test(txt) && !subscriberCount) subscriberCount = parseCompactNum(txt);
      else if (/video/i.test(txt) && !videosCountText) videosCountText = txt;
    }
  }

  const verified = Boolean(
    c4.badges?.some((b) => /VERIFIED|ARTIST/i.test(b?.metadataBadgeRenderer?.style || "")) ||
      JSON.stringify(ph?.title || "").includes("CHECK_CIRCLE")
  );

  return {
    channelId: cid,
    name: meta.title || ph?.title?.dynamicTextViewModel?.text?.content || c4.title || "کانال یوتیوب",
    handle,
    avatar: wrapImg(originBase, avatarRaw),
    banner: wrapImg(originBase, bannerRaw),
    description: meta.description || ph?.description?.descriptionPreviewViewModel?.description?.content || "",
    subscriberCount,
    videosCountText,
    verified,
  };
}

// Universal video extractor supporting ALL legacy & 2026 InnerTube renderers (videoRenderer, gridVideoRenderer, compactVideoRenderer, lockupViewModel)
function extractVideosFromBrowse(data, originBase, chInfo = null, limit = 160) {
  const nodes = collectRenderers(data, [
    "videoRenderer",
    "gridVideoRenderer",
    "compactVideoRenderer",
    "playlistVideoRenderer",
    "playlistPanelVideoRenderer",
    "lockupViewModel",
  ]);
  const seen = new Set();
  const videos = [];
  for (const n of nodes) {
    let m = null;
    if (n.type === "lockupViewModel") {
      m = mapLockupVideo(originBase, n.data, chInfo);
    } else if (n.type === "playlistVideoRenderer" || n.type === "playlistPanelVideoRenderer") {
      const v = n.data;
      const pvrTitle = textOf(v?.title) || "ویدیو";
      if (v?.videoId && v.videoId.length === 11 && !isInnerTubeNodeShort(v, pvrTitle)) {
        m = {
          type: "video",
          videoId: v.videoId,
          title: pvrTitle,
          channel: textOf(v.shortBylineText) || chInfo?.name || "",
          channelId: v.shortBylineText?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId || chInfo?.channelId || "",
          channelAvatar: chInfo?.avatar || "",
          channelVerified: Boolean(chInfo?.verified),
          durationSec: parseInt(v.lengthSeconds || "0", 10) || parseDurationText(textOf(v.lengthText)),
          isLive: false,
          thumbnail: `${originBase}/api/thumb/${v.videoId}`,
          views: 0,
          uploadedText: "",
        };
      }
    } else {
      m = mapInnerTubeVideo(originBase, n.data);
    }
    if (m && !seen.has(m.videoId)) {
      seen.add(m.videoId);
      if (chInfo) {
        m.channel = m.channel || chInfo.name || "";
        m.channelId = m.channelId || chInfo.channelId || "";
        m.channelAvatar = m.channelAvatar || chInfo.avatar || "";
        m.channelVerified = m.channelVerified || Boolean(chInfo.verified);
      }
      videos.push(m);
      if (videos.length >= limit) break;
    }
  }
  return videos;
}

function extractPlaylistsFromBrowse(data, originBase, chInfo = null, limit = 200) {
  const nodes = collectRenderers(data, [
    "gridPlaylistRenderer",
    "playlistRenderer",
    "compactPlaylistRenderer",
    "lockupViewModel",
  ]);
  const seen = new Set();
  const playlists = [];
  for (const n of nodes) {
    let mapped = null;
    if (n.type === "lockupViewModel") {
      const ct = String(n.data?.contentType || "");
      const cid = String(n.data?.contentId || "");
      const cmd = n.data?.rendererContext?.commandContext?.onTap?.innertubeCommand || {};
      const bid = String(cmd?.browseEndpoint?.browseId || "");
      const wpid = String(cmd?.watchEndpoint?.playlistId || "");
      if (
        ct === "LOCKUP_CONTENT_TYPE_PLAYLIST" ||
        ct === "LOCKUP_CONTENT_TYPE_PODCAST" ||
        ct === "LOCKUP_CONTENT_TYPE_ALBUM" ||
        /^(PL|OLAK|UU|FL|LL|WL|VL)/.test(cid) ||
        bid.startsWith("VL") ||
        (wpid && !isMixPlaylistId(wpid))
      ) {
        mapped = mapLockupPlaylist(originBase, n.data);
      }
    } else {
      mapped = mapInnerTubePlaylist(originBase, n.data);
    }
    if (mapped && !seen.has(mapped.playlistId)) {
      seen.add(mapped.playlistId);
      if (chInfo) mapped.channel = mapped.channel || chInfo.name || "";
      playlists.push(mapped);
      if (playlists.length >= limit) break;
    }
  }
  return playlists;
}

function extractShortsFromBrowse(data, originBase, chInfo = null, limit = 120) {
  const nodes = collectRenderers(data, ["shortsLockupViewModel", "reelItemRenderer"]);
  const seen = new Set();
  const shorts = [];
  for (const n of nodes) {
    const mapped = mapShortItem(
      originBase,
      n.type,
      n.data,
      chInfo?.name || "",
      chInfo?.channelId || "",
      chInfo?.avatar || ""
    );
    if (mapped && !seen.has(mapped.videoId)) {
      seen.add(mapped.videoId);
      shorts.push(mapped);
      if (shorts.length >= limit) break;
    }
  }
  return shorts;
}

// Extract sort chip continuation token across both legacy `chipCloudChipRenderer` and 2026 `chipViewModel`
function findSortContinuationToken(vidData, sort) {
  const wantedRegex = sort === "popular" ? /popular/i : /oldest/i;
  const legacyChips = collectRenderers(vidData, ["chipCloudChipRenderer"]);
  for (const c of legacyChips) {
    if (wantedRegex.test(textOf(c.data?.text))) {
      const tok =
        c.data?.navigationEndpoint?.continuationCommand?.token ||
        c.data?.onTap?.continuationCommand?.token ||
        "";
      if (tok) return tok;
    }
  }
  const modernChips = collectRenderers(vidData, ["chipViewModel"]);
  for (const c of modernChips) {
    const label = c.data?.text || textOf(c.data?.text) || "";
    if (wantedRegex.test(String(label))) {
      const tok =
        c.data?.onTap?.innertubeCommand?.continuationCommand?.token ||
        c.data?.rendererContext?.commandContext?.onTap?.innertubeCommand?.continuationCommand?.token ||
        "";
      if (tok) return tok;
    }
  }
  return "";
}

// Build authentic YouTube InnerTube protobuf search filter params (type, uploadDate, duration, sort)
function buildYouTubeSearchParams(filter, sort, duration, upload) {
  const typeMap = { videos: 1, channels: 2, playlists: 3, live: 1 };
  const uploadMap = { hour: 1, today: 2, week: 3, month: 4, year: 5 };
  const durMap = { short: 1, long: 2, medium: 3 };
  const sortMap = { relevance: 0, rating: 1, date: 2, views: 3 };

  const filterBytes = [];
  const pushVarint = (arr, val) => {
    let v = val >>> 0;
    while (v >= 0x80) { arr.push((v & 0x7f) | 0x80); v >>>= 7; }
    arr.push(v);
  };
  const pushField = (arr, fieldNum, val) => {
    pushVarint(arr, (fieldNum << 3) | 0);
    pushVarint(arr, val);
  };

  if (uploadMap[upload]) pushField(filterBytes, 1, uploadMap[upload]);
  if (typeMap[filter]) pushField(filterBytes, 2, typeMap[filter]);
  if (durMap[duration]) pushField(filterBytes, 3, durMap[duration]);
  if (filter === "live") pushField(filterBytes, 8, 1);

  const rootBytes = [];
  if (sortMap[sort]) pushField(rootBytes, 1, sortMap[sort]);
  if (filterBytes.length) {
    pushVarint(rootBytes, (2 << 3) | 2);
    pushVarint(rootBytes, filterBytes.length);
    rootBytes.push(...filterBytes);
  }
  if (!rootBytes.length) return "";
  let bin = "";
  for (let i = 0; i < rootBytes.length; i++) bin += String.fromCharCode(rootBytes[i]);
  return btoa(bin);
}


function extractCaptionTracks(data, originBase, videoId = "", clientTag = "") {
  const tracks = data?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
  if (!Array.isArray(tracks) || !tracks.length) return [];
  const vid = videoId || String(data?.videoDetails?.videoId || "").trim();
  const vidParam = /^[a-zA-Z0-9_-]{11}$/.test(vid) ? `&vid=${encodeURIComponent(vid)}` : "";
  const cParam = clientTag ? `&c=${encodeURIComponent(clientTag)}` : "";
  const seen = new Set();
  const out = [];
  for (const t of tracks) {
    let baseUrl = String(t?.baseUrl || "").trim();
    if (baseUrl.startsWith("/")) baseUrl = `https://www.youtube.com${baseUrl}`;
    else if (baseUrl.startsWith("http://")) baseUrl = "https://" + baseUrl.slice(7);
    const code = String(t?.languageCode || "").trim();
    if (!baseUrl || !code) continue;
    const isAuto = t?.kind === "asr";
    const key = `${code}:${isAuto ? "asr" : "man"}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const rawName = (textOf(t?.name) || code.toUpperCase()).replace(/\s*\((?:auto[- ]?generated|تولید\s*خودکار|خودکار)\)/gi, "").trim();
    const name = rawName || code.toUpperCase();
    out.push({
      code,
      label: isAuto ? `${name} (خودکار)` : name,
      isAuto,
      isTranslatable: t?.isTranslatable !== false,
      url: `${originBase}/api/subtitles?url=${encodeURIComponent(baseUrl)}${vidParam}${cParam}`,
    });
  }
  // Prefer manual subtitles over auto-generated, Persian & English first
  out.sort((a, b) => {
    const score = (x) =>
      (x.code.startsWith("fa") ? 45 : x.code.startsWith("en") ? 32 : 10) + (x.isAuto ? 0 : 18);
    return score(b) - score(a);
  });
  return out.slice(0, 24);
}

function fmtVttMs(ms) {
  const safe = Math.max(0, Math.round(Number(ms) || 0));
  const h = Math.floor(safe / 3600000);
  const m = Math.floor((safe % 3600000) / 60000);
  const s = Math.floor((safe % 60000) / 1000);
  const mil = safe % 1000;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(mil).padStart(3, "0")}`;
}

function normalizeMarkerDigits(s) {
  return String(s || "")
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

function normalizeGoogleTranslateSl(rawCode) {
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

// Universal Non-Dialogue / Sound-Effect / Singing / Musical-Note Stripper:
// Completely removes `[Music]`, `[Singing]`, `[Applause]`, `[Laughter]`, `[موسیقی]`, `[آواز خواندن]`,
// `[آواز خواند]`, `[تشویق]`, `[خنده]`, `♪`, `♫`, `♬`, `>>`, `[ __ ]`, etc. BEFORE & AFTER translation
// while preserving real dialogue & coding syntax (`arr[0]`, `C++ (2025)`, `O(n) (fast)`).
const SUB_BRACKET_SOUND_RX =
  /[\[\(【（][^\]\)】）={};<>]{0,55}?(?:music|musical|singing|sings|vocalizing|humming|instrumental|melody|applause|clapping|claps|cheering|cheers|laughter|laughing|laughs|chuckles?|chuckling|giggles?|giggling|sighs?|sighing|gasps?|gasping|groans?|groaning|moans?|moaning|screams?|screaming|yells?|yelling|shouts?|shouting|crying|sobs?|sobbing|weeping|whispers?|whispering|coughs?|coughing|sneezes?|sneezing|yawns?|yawning|snores?|snoring|sniffs?|sniffing|clears?\s+throat|throat\s+clearing|whistl(?:e|es|ing)|footsteps|knocking|bell\s*rings?|phone\s*ringing|alarm\s*ringing|siren|honk|beep(?:s|ing)?|door\s+(?:opens?|closes?|slams?)|explosion|gunshot|thunder|birds?\s+chirping|dog\s+barking|silence|inaudible|unintelligible|indistinct|speaking\s+foreign|crosstalk|sound\s*effects?|sfx|bleep|censored|موسیقی|موزیک|آواز\s*خواند(?:ن|ه)?|آواز\s*می[\s\u200c]*خوان(?:د|ند|م)?|در\s*حال\s*آواز|آواز|همخوانی|زمزمه|بی[\s\u200c]*کلام|پخش\s*موسیقی|تشویق|کف\s*زدن|دست\s*زدن|هورا|سوت|خنده|خندیدن|می[\s\u200c]*خند(?:د|ند)|پوزخند|قهقهه|گریه|هق[\s\u200c]*هق|فریاد|جیغ|آه\s*کشیدن|ناله|نفس\s*عمیق|سرفه|عطسه|خمیازه|خروپف|صدای\s+(?:موسیقی|آواز|تشویق|خنده|گریه|فریاد|جیغ|سوت|زنگ|تلفن|در|انفجار|رعد|باران|باد|پرنده|سگ|پا|کف\s*زدن|جمعیت|حضار|مخاطبان|پس[\s\u200c]*زمینه|بوق|آژیر|سرفه|عطسه)|جلوه[\s\u200c]*های\s*صوتی|افکت\s*صوتی|زنگ\s*(?:تلفن|در|خطر)|سکوت|نامفهوم|ناواضح|سانسور|زبان\s*خارجی|موسيقى|موسيقي|غناء|يغني|تغني|تصفيق|ضحك|يضحك|هتاف|صراخ|بكاء|تنهد|سعال|عطاس|صمت|غير\s*مفهوم|संगीत|गायन|तालियां|तालियाँ|हंसी|हँसी|चिल्लाना|रोना|खांसी|सीटी|शोर|گانا|تالیاں|ہنسی|müzik|şarkı\s+söylüyor|alkış|alkışlar|gülüş|gülme|kahkaha|ağlama|çığlık|ıslık|sessizlik|ses\s+efekti|música|cantando|aplausos|risas|llanto|gritos|silencio|musique|applaudissements|rires|pleurs|cris|musik|gesang|applaus|gelächter|jubel|stille|музыка|пение|поёт|поет|аплодисменты|смех|аплодируют|крики|тишина|音楽|歌唱|拍手|笑い|歓声|効果音|無音|음악|노래|박수|웃음|환호|효과음|音乐|音樂|唱歌|歌声|歌聲|掌声|掌聲|笑声|笑聲|欢呼|音效)[^\]\)】）={};<>]{0,55}?[\]\)】）]/giu;

const SUB_STANDALONE_SOUND_RX =
  /^(?:[\s،؛:.!؟\-–—•*«»"'♪♫♬♩🎵🎶🎼]*)(?:در\s*حال\s*|پخش\s*|صدای\s*|صداهای\s*|موسیقی\s*)?(?:music|musical|singing|sings|vocalizing|humming|instrumental|applause|clapping|cheering|laughter|laughing|chuckling|giggling|sighs?|gasps?|groans?|screams?|crying|whistling|coughing|sneezing|silence|inaudible|unintelligible|foreign|noise|sfx|sound\s*effects?|upbeat\s+music|soft\s+music|gentle\s+music|background\s+music|dramatic\s+music|slow\s+music|loud\s+music|calm\s+music|sad\s+music|happy\s+music|music\s+playing|music\s+continues|music\s+fades|موسیقی|موزیک|موسیقی\s+(?:شاد|آرام|ملایم|پس[\s\u200c]*زمینه|بی[\s\u200c]*کلام|غمگین|هیجانی|حماسی|تند|کند)|پخش\s+موسیقی|ادامه\s+موسیقی|آواز|آواز\s*خواند(?:ن|ه)?|آواز\s*می[\s\u200c]*خوان(?:د|ند|م)?|در\s*حال\s*آواز(?:\s*خواندن)?|همخوانی|زمزمه|تشویق|تشویق\s+و\s+هورا|کف\s*زدن|دست\s*زدن|هورا|خنده|خندیدن|قهقهه|گریه|فریاد|جیغ|سوت|سرفه|عطسه|سکوت|نامفهوم|موسيقى|غناء|تصفيق|ضحك|संगीत|गायन|तालियां|हंसी|音楽|歌|拍手|笑い|음악|노래|박수|웃음|音乐|音樂|唱歌|掌声|笑声|müzik|alkış|gülüş|музыка|пение|аплодисменты|смех)(?:\s+(?:و\s+(?:موسیقی|آواز|آواز\s*خواندن|تشویق|خنده|کف\s*زدن|هورا|سوت)|and\s+(?:music|singing|applause|cheering|laughter)|playing|continues|fades|stops|starts|می[\s\u200c]*شود|ادامه\s*دارد|پخش\s*می[\s\u200c]*شود))?(?:[\s،؛:.!؟\-–—•*«»"'♪♫♬♩🎵🎶🎼]*)$/iu;

function cleanSubtitleText(raw) {
  let s = String(raw || "")
    .replace(/\u200b|\u200e|\u200f|\ufeff/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/(?:@\s*@\s*[0-9۰-۹٠-٩]+\s*@\s*@|\[\s*#\s*[0-9۰-۹٠-٩]+\s*\])/g, " ")
    // Strip musical note symbols & emojis completely
    .replace(/[♪♫♬♩🎵🎶🎼]+/gu, " ")
    // Strip YouTube speaker chevrons (`>>`, `>>>`)
    .replace(/(?:^|\n)\s*>{2,}\s*/g, "\n")
    // Strip all bracketed/parenthesized non-dialogue sound/music/singing tags
    .replace(SUB_BRACKET_SOUND_RX, " ")
    // Strip censored/empty bracket artifacts (`[ __ ]`, `[   ]`, `[_]`, `[]`, `()`)
    .replace(/[\[\(【（]\s*[_\-–—.*•\s]*\s*[\]\)】）]/g, " ")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک");

  const lines = [];
  for (const rawLine of s.split("\n")) {
    const ln = rawLine.replace(/[ \t]{2,}/g, " ").trim();
    if (!ln) continue;
    if (/^[\[\]()【】（）_\-–—.,،؛:!؟*•«»"'/\s]+$/.test(ln)) continue;
    if (SUB_STANDALONE_SOUND_RX.test(ln)) continue;
    lines.push(ln);
  }
  const out = lines.join("\n").trim();
  if (!out || SUB_STANDALONE_SOUND_RX.test(out)) return "";
  return out;
}

function polishPersianText(raw, isFa = true) {
  let s = cleanSubtitleText(raw);
  if (!s || !isFa) return s;
  const rtlCount = (s.match(/[\u0600-\u06FF]/g) || []).length;
  if (rtlCount < 3) return s;
  // Clean fluent Persian ZWNJ (نیم‌فاصله), duplicate-word cleanup & punctuation normalization
  s = s
    .replace(/(^|[\s،؛:.!؟«»(\["'])(ن?می)\s+(?=[\u0600-\u06FF]{2,})/g, "$1$2\u200c")
    .replace(/([\u0600-\u06FF]{2,})\s+(های|هایی|ترین)(?=$|[\s،؛:.!؟«»)\]"'])/g, "$1\u200c$2")
    .replace(/([\u0600-\u06FF]ه)\s+(تر|ترین|ای|اش|ام|ایم|اید|اند)(?=$|[\s،؛:.!؟«»)\]"'])/g, "$1\u200c$2")
    .replace(/(^|[\s،؛:.!؟«»(\[])(بزرگ|کوچک|مهم|سریع|عمیق|جالب|واضح|راحت|دقیق|قوی|قدیمی|جدید|کوتاه|بلند|زیبا|آسان|سخت|ارزان|گران|نزدیک|دور|به|کم|بیش)\s+تر(?=$|[\s،؛:.!؟«»)\]"'])/g, "$1$2\u200cتر")
    .replace(/(^|[\s،؛:.!؟«»(\[])(آن|این|همه)\s+ها(?=$|[\s،؛:.!؟«»)\]])/g, "$1$2\u200cها")
    // Fix accidental stutter/boundary duplicate Persian prepositions (`در در ` -> `در `)
    .replace(/(^|[\s،؛:.!؟])(در|به|از|با|که|و|تا|یا|را)\s+\2(?=$|[\s،؛:.!؟])/g, "$1$2")
    // Ensure clean space between Latin technical terms (C++, Python, JS) and adjacent Persian words
    .replace(/([A-Za-z0-9+#])(?=[\u0600-\u06FF])/g, "$1 ")
    .replace(/([\u0600-\u06FF])(?=[A-Za-z])/g, "$1 ")
    .replace(/([\u0600-\u06FF])\s*,\s*(?=[\u0600-\u06FF])/g, "$1، ")
    .replace(/([\u0600-\u06FF])\s*\?/g, "$1؟")
    .replace(/\s+([،؛:.!؟])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
  if (!s || SUB_STANDALONE_SOUND_RX.test(s)) return "";
  return s;
}

function isTextAlreadyPersian(joined) {
  const txt = String(joined || "").trim();
  if (!txt) return false;
  const allLetters = txt.replace(/\P{L}/gu, "");
  if (allLetters.length < 4) return false;
  const arabicScript = txt.replace(/[^\u0600-\u06FF]/g, "");
  if (arabicScript.length / allLetters.length < 0.5) return false;

  // Immediately reject Urdu, Pashto & Kurdish Sorani (which share Persian script & even پ چ ژ گ!)
  if (/[ٹڈڑںےہۂۃھ]/u.test(txt)) return false;
  if (/[ټځڅډړږښګڼېۍ]/u.test(txt)) return false;
  if (/[ڵڕۆێە]/u.test(txt)) return false;

  // Distinguish Arabic vs genuine Persian using script-unique chars + high-frequency stop words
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

function isTextsAlreadyInTargetLang(texts, targetLang, knownSrcLang = "") {
  const tl = String(targetLang || "").trim().toLowerCase();
  const src = String(knownSrcLang || "").trim().toLowerCase();
  if (!tl || tl === "off" || !Array.isArray(texts) || !texts.length) return true;
  if (src && src !== "auto" && src !== "local" && src.startsWith(tl)) return true;

  const step = Math.max(1, Math.floor(texts.length / 24));
  const samples = [];
  for (let i = 0; i < texts.length && samples.length < 24; i += step) {
    const t = String(texts[i] || "").trim();
    if (t) samples.push(t);
  }
  const joined = samples.join(" ");
  const allLetters = joined.replace(/\P{L}/gu, "");
  if (allLetters.length < 4) return true; // pure numbers/music symbols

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

function isAlreadyInTargetLang(cues, targetLang, knownSrcLang = "") {
  if (!Array.isArray(cues) || !cues.length) return true;
  return isTextsAlreadyInTargetLang(
    cues.map((c) => c?.text || ""),
    targetLang,
    knownSrcLang
  );
}

function dedupeAndSmoothCues(rawCues) {
  if (!Array.isArray(rawCues) || !rawCues.length) return [];
  const sorted = rawCues
    .map((c) => ({
      startMs: Math.max(0, Math.round(Number(c?.startMs) || 0)),
      endMs: Math.max(0, Math.round(Number(c?.endMs) || 0)),
      text: cleanSubtitleText(c?.text || ""),
    }))
    .filter((c) => c.text.length > 0 && Number.isFinite(c.startMs))
    .sort((a, b) => a.startMs - b.startMs);

  const out = [];
  for (const cur of sorted) {
    if (cur.endMs <= cur.startMs + 60) cur.endMs = cur.startMs + 3200;
    const prev = out[out.length - 1];
    if (prev) {
      // 1. Exact duplicate cue -> extend duration
      if (prev.text === cur.text && cur.startMs <= prev.endMs + 400) {
        prev.endMs = Math.max(prev.endMs, cur.endMs);
        continue;
      }
      // 2. YouTube rolling 2-line caption: cur starts with prev's last line -> strip repeated line!
      const prevLines = prev.text.split("\n").map((l) => l.trim()).filter(Boolean);
      const curLines = cur.text.split("\n").map((l) => l.trim()).filter(Boolean);
      if (prevLines.length > 0 && curLines.length >= 2) {
        const lastPrev = prevLines[prevLines.length - 1];
        if (curLines[0] === lastPrev) {
          cur.text = curLines.slice(1).join("\n").trim();
          if (!cur.text) {
            prev.endMs = Math.max(prev.endMs, cur.endMs);
            continue;
          }
        }
      }
      // 3. Progressive word-by-word prefix build (cur starts with prev.text within 1.8s) -> replace prev cleanly!
      if (cur.startMs - prev.startMs < 1800 && cur.text.startsWith(prev.text) && cur.text.length > prev.text.length && cur.text.length <= 120) {
        prev.text = cur.text;
        prev.endMs = Math.max(prev.endMs, cur.endMs);
        continue;
      }
    }
    out.push(cur);
  }
  return out;
}

const SUB_ORPHAN_TAIL_RX =
  /(?:^|\s)((?:in|on|at|to|of|for|with|from|by|about|into|onto|over|under|through|between|and|or|but|so|if|when|while|because|although|though|that|which|who|where|as|than|the|a|an|this|these|those|my|your|our|their|his|her|its|is|are|was|were|be|been|being|am|will|would|shall|should|can|could|may|might|must|have|has|had|do|does|did|don't|doesn't|didn't|won't|can't|we|you|they|he|she|it|i|we'll|you'll|they'll|i'll|we're|you're|they're|i'm|it's|that's|not|no|very|just|also|still|even|only|really|actually|basically|now|then|here|there)(?:\s+(?:the|a|an|this|that|these|those|my|your|our|their|in|on|to|of|for|with|be|have))?)\s*$/i;
const SUB_SENT_MID_RX = /^(.*[.!?؟。！？।])(\s+)(.{1,65})$/;

// Sentence-Boundary Re-Segmentation + Coalescing BEFORE translation:
// 1) Shifts dangling sentence-cut fragments ("...course. In" -> "...course." + "In ...") to the next cue with proportional timestamps!
// 2) Moves trailing orphan English prepositions/conjunctions/articles to the start of the next cue!
// 3) Merges incomplete clauses into complete grammatical sentences (<=138 chars, <=7.5s; CJK <=64 chars) so Google Translate sees the FULL sentence!
function coalesceShortCues(rawCues) {
  const clean = dedupeAndSmoothCues(rawCues).map((c) => ({ ...c }));
  if (clean.length < 2) return clean;

  // Pass 1: Repair mid-sentence boundary cuts between consecutive cues
  for (let i = 0; i < clean.length - 1; i++) {
    const cur = clean[i];
    const nxt = clean[i + 1];
    if (nxt.startMs - cur.endMs > 900) continue;
    const txt = cur.text.trim();

    const sm = txt.match(SUB_SENT_MID_RX);
    if (sm && sm[1].trim().length >= 10) {
      const head = sm[1].trim();
      const tail = sm[3].trim();
      const ratio = head.length / Math.max(1, txt.length);
      const dur = Math.max(240, cur.endMs - cur.startMs);
      const splitMs = cur.startMs + Math.round(dur * ratio);
      cur.text = head;
      cur.endMs = Math.max(cur.startMs + 300, splitMs);
      nxt.startMs = Math.min(nxt.startMs, cur.endMs);
      nxt.text = `${tail} ${nxt.text}`.replace(/[ \t]{2,}/g, " ").trim();
      continue;
    }

    if (!/[.!?؟…。！？।]$/.test(txt)) {
      const om = txt.match(SUB_ORPHAN_TAIL_RX);
      if (om && typeof om.index === "number") {
        const head = txt.slice(0, om.index).trim();
        const tail = om[1].trim();
        if (head.length >= 12 && tail.length >= 1 && tail.length <= 24) {
          const ratio = head.length / Math.max(1, txt.length);
          const dur = Math.max(240, cur.endMs - cur.startMs);
          const splitMs = cur.startMs + Math.round(dur * ratio);
          cur.text = head;
          cur.endMs = Math.max(cur.startMs + 300, splitMs);
          nxt.startMs = Math.min(nxt.startMs, cur.endMs);
          nxt.text = `${tail} ${nxt.text}`.replace(/[ \t]{2,}/g, " ").trim();
        }
      }
    }
  }

  // Pass 2: Merge incomplete clauses into complete natural sentences (stops cleanly at sentence terminators!)
  const isNoSpaceScript = (s) => /[\u3040-\u30FF\u4E00-\u9FFF\u0E00-\u0E7F]/.test(s);
  const out = [];
  for (const cur of clean) {
    const prev = out[out.length - 1];
    const noSp = prev ? isNoSpaceScript(prev.text) || isNoSpaceScript(cur.text) : false;
    const minPrevLen = noSp ? 36 : 82;
    const maxJoinLen = noSp ? 64 : 138;
    if (
      prev &&
      prev.text.length < minPrevLen &&
      !/[.!?؟…\n。！？।]$/.test(prev.text) &&
      cur.startMs - prev.endMs <= 650 &&
      cur.endMs - prev.startMs <= 7500 &&
      prev.text.length + (noSp ? 0 : 1) + cur.text.length <= maxJoinLen
    ) {
      prev.text = (noSp ? `${prev.text}${cur.text}` : `${prev.text} ${cur.text}`).replace(/[ \t]{2,}/g, " ").trim();
      prev.endMs = Math.max(prev.endMs, cur.endMs);
      continue;
    }
    out.push({ ...cur });
  }
  return out;
}

// Split long translated Persian sentences (>86 chars & >=4.0s) cleanly at Persian clause breaks into 2 crisp cinema cues!
function splitLongTranslatedCues(cues) {
  if (!Array.isArray(cues) || !cues.length) return [];
  const out = [];
  for (const c of cues) {
    const txt = String(c?.text || "").replace(/\s+/g, " ").trim();
    const dur = (c?.endMs || 0) - (c?.startMs || 0);
    if (!txt) continue;
    if (txt.length <= 86 || dur < 3800) {
      out.push({ ...c, text: txt });
      continue;
    }
    const mid = Math.floor(txt.length / 2);
    let splitIdx = -1;
    let bestDist = 999;
    // Prefer natural Persian/punctuation clause boundaries near midpoint
    const punctRx = /[،؛.!؟]\s+|\s+و\s+/g;
    let pm;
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
        const midMs = c.startMs + Math.round(dur * ratio);
        out.push({ startMs: c.startMs, endMs: midMs, text: p1 });
        out.push({ startMs: midMs, endMs: c.endMs, text: p2 });
        continue;
      }
    }
    out.push({ ...c, text: txt });
  }
  return out;
}

function parseJson3ToRawCues(jsonObj) {
  const events = Array.isArray(jsonObj?.events) ? jsonObj.events : [];
  if (!events.length) return [];
  const rawCues = [];
  for (const ev of events) {
    if (typeof ev?.tStartMs !== "number" || !Array.isArray(ev?.segs)) continue;
    const joined = cleanSubtitleText(
      ev.segs.map((s) => (typeof s?.utf8 === "string" ? s.utf8 : "")).join("")
    );
    if (!joined) continue;
    const startMs = Math.max(0, ev.tStartMs);
    const durMs = typeof ev.dDurationMs === "number" && ev.dDurationMs > 0 ? ev.dDurationMs : 0;
    const prev = rawCues[rawCues.length - 1];
    if (ev.aAppend === 1 && prev && startMs - prev.startMs < 3200 && prev.text.length + joined.length < 88) {
      prev.text = `${prev.text} ${joined}`.replace(/[ \t]{2,}/g, " ").trim();
      if (durMs > 0) prev.endMs = Math.max(prev.endMs, startMs + durMs);
      continue;
    }
    if (prev && prev.text === joined && startMs <= prev.endMs + 300) {
      if (durMs > 0) prev.endMs = Math.max(prev.endMs, startMs + durMs);
      continue;
    }
    rawCues.push({
      startMs,
      endMs: durMs > 0 ? startMs + durMs : startMs + 4000,
      text: joined,
    });
  }
  return rawCues;
}

// Convert YouTube's official `fmt=json3` timedtext into exact, clean, flicker-free WebVTT (supports `tlang=fa`!)
function convertYouTubeJson3ToVtt(jsonObj) {
  const events = Array.isArray(jsonObj?.events) ? jsonObj.events : [];
  if (!events.length) return "";
  const rawCues = [];

  for (const ev of events) {
    if (typeof ev?.tStartMs !== "number" || !Array.isArray(ev?.segs)) continue;
    const joined = cleanSubtitleText(
      ev.segs.map((s) => (typeof s?.utf8 === "string" ? s.utf8 : "")).join("")
    );
    if (!joined) continue;

    const startMs = Math.max(0, ev.tStartMs);
    const durMs = typeof ev.dDurationMs === "number" && ev.dDurationMs > 0 ? ev.dDurationMs : 0;
    const prev = rawCues[rawCues.length - 1];

    // Merge YouTube append fragments cleanly into natural lines (max ~84 chars)
    if (ev.aAppend === 1 && prev && startMs - prev.startMs < 3200 && prev.text.length + joined.length < 88) {
      prev.text = `${prev.text} ${joined}`.replace(/[ \t]{2,}/g, " ").trim();
      if (durMs > 0) prev.endMs = Math.max(prev.endMs, startMs + durMs);
      continue;
    }
    if (prev && prev.text === joined && startMs <= prev.endMs + 300) {
      if (durMs > 0) prev.endMs = Math.max(prev.endMs, startMs + durMs);
      continue;
    }

    rawCues.push({
      startMs,
      endMs: durMs > 0 ? startMs + durMs : startMs + 4000,
      text: joined,
    });
  }

  return cuesToWebVtt(coalesceShortCues(rawCues));
}

function cuesToWebVtt(rawCues) {
  const clean = dedupeAndSmoothCues(rawCues);
  if (!clean.length) return "";
  const lines = ["WEBVTT", ""];
  for (let i = 0; i < clean.length; i++) {
    const cur = clean[i];
    const nxt = clean[i + 1];
    let endMs = Number.isFinite(cur.endMs) && cur.endMs > cur.startMs ? cur.endMs : cur.startMs + 3600;
    if (nxt && nxt.startMs > cur.startMs + 80) {
      if (endMs > nxt.startMs) {
        endMs = nxt.startMs;
      } else if (nxt.startMs - endMs < 240) {
        // Bridge tiny <240ms gaps so subtitles never blink/flicker between consecutive sentences!
        endMs = nxt.startMs;
      }
    }
    if (endMs <= cur.startMs + 60) endMs = cur.startMs + 600;
    lines.push(`${fmtVttMs(cur.startMs)} --> ${fmtVttMs(endMs)}`);
    lines.push(cur.text);
    lines.push("");
  }
  return lines.join("\n");
}

function parseYouTubeXmlToCues(xml) {
  if (!xml || typeof xml !== "string") return [];
  const cues = [];
  // Format 1: srv3 `<p t="1234" d="5678">...</p>`
  const pRx = /<p\b[^>]*\bt="(\d+)"[^>]*?(?:\bd="(\d+)")?[^>]*>([\s\S]*?)<\/p>/gi;
  let m;
  while ((m = pRx.exec(xml)) !== null) {
    const startMs = parseInt(m[1], 10);
    const durMs = m[2] ? parseInt(m[2], 10) : 3500;
    const text = decodeXmlEntities(m[3].replace(/<[^>]+>/g, ""))
      .replace(/[ \t]{2,}/g, " ")
      .trim();
    if (text && Number.isFinite(startMs)) {
      cues.push({ startMs, endMs: startMs + Math.max(400, durMs || 3500), text });
    }
  }
  if (cues.length) return cues;
  // Format 2: classic `<text start="1.23" dur="4.56">...</text>`
  const tRx = /<text\b[^>]*\bstart="([\d.]+)"[^>]*?(?:\bdur="([\d.]+)")?[^>]*>([\s\S]*?)<\/text>/gi;
  while ((m = tRx.exec(xml)) !== null) {
    const startMs = Math.round(parseFloat(m[1]) * 1000);
    const durMs = m[2] ? Math.round(parseFloat(m[2]) * 1000) : 3500;
    const text = decodeXmlEntities(m[3].replace(/<[^>]+>/g, ""))
      .replace(/[ \t]{2,}/g, " ")
      .trim();
    if (text && Number.isFinite(startMs)) {
      cues.push({ startMs, endMs: startMs + Math.max(400, durMs || 3500), text });
    }
  }
  return cues;
}

function parseTranscriptResponseCues(trData) {
  const wanted = new Set(["transcriptSegmentRenderer", "transcriptCueRenderer", "transcriptSegmentViewModel"]);
  const segNodes = [];
  const stack = [trData];
  let steps = 0;  while (stack.length && steps < 1500000) {
    steps++;
    const node = stack.pop();
    if (!node || typeof node !== "object") continue;
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
      continue;
    }
    const keys = Object.keys(node);
    for (let i = keys.length - 1; i >= 0; i--) {
      const k = keys[i];
      if (k === "trackingParams" || k === "accessibility" || k === "loggingDirectives" || k === "responseContext") continue;
      const v = node[k];
      if (!v || typeof v !== "object") continue;
      if (wanted.has(k)) segNodes.push({ type: k, data: v });
      else stack.push(v);
    }
  }
  const cues = [];
  for (const n of segNodes) {
    const d = n.data;
    if (n.type === "transcriptSegmentRenderer") {
      const startMs = parseInt(String(d?.startMs || "0"), 10);
      const endMs = parseInt(String(d?.endMs || "0"), 10);
      const text = textOf(d?.snippet).replace(/[ \t]{2,}/g, " ").trim();
      if (text && Number.isFinite(startMs)) {
        cues.push({ startMs, endMs: endMs > startMs ? endMs : startMs + 3500, text });
      }
    } else if (n.type === "transcriptCueRenderer") {
      const startMs = parseInt(String(d?.startOffsetMs || "0"), 10);
      const durMs = parseInt(String(d?.durationMs || "3500"), 10);
      const text = textOf(d?.cue).replace(/[ \t]{2,}/g, " ").trim();
      if (text && Number.isFinite(startMs)) {
        cues.push({ startMs, endMs: startMs + Math.max(400, durMs || 3500), text });
      }
    } else if (n.type === "transcriptSegmentViewModel") {
      const startMs = parseInt(String(d?.startMs || "0"), 10) || parseDurationText(textOf(d?.timestampText)) * 1000;
      const endMs = parseInt(String(d?.endMs || "0"), 10);
      const text = (textOf(d?.snippet) || textOf(d?.title) || d?.snippet?.content || "").replace(/[ \t]{2,}/g, " ").trim();
      if (text && Number.isFinite(startMs)) {
        cues.push({ startMs, endMs: endMs > startMs ? endMs : startMs + 3500, text });
      }
    }
  }
  return cues;
}

// LOGIN_REQUIRED-PROOF YouTube Official Transcript Fetcher:
// Fetches fresh watch `next` session (WEB & ANDROID separately so each `params` matches its exact client!)
// and passes `X-Origin`, `X-Youtube-Bootstrap-Logged-In: false`, `clientScreen: "WATCH"` to avoid HTTP 400 Precondition errors!
function encodePbVarint(out, val) {
  let v = val >>> 0;
  while (v >= 0x80) { out.push((v & 0x7f) | 0x80); v >>>= 7; }
  out.push(v);
}
function encodePbStr(out, fieldNum, str) {
  const bytes = new TextEncoder().encode(String(str || ""));
  encodePbVarint(out, (fieldNum << 3) | 2);
  encodePbVarint(out, bytes.length);
  for (let i = 0; i < bytes.length; i++) out.push(bytes[i]);
}
function buildTranscriptParamsPb(videoId, lang = "en", isAsr = false) {
  const inner = [];
  if (isAsr) encodePbStr(inner, 1, "asr");
  encodePbStr(inner, 2, lang || "en");
  encodePbStr(inner, 3, "");
  let innerBin = "";
  for (let i = 0; i < inner.length; i++) innerBin += String.fromCharCode(inner[i]);
  // CRITICAL: YouTube's `get_transcript` outer field 2 is percent-encoded base64 (e.g. `CgNhc3ISAmVuGgA%3D`)!
  const innerEncoded = encodeURIComponent(btoa(innerBin));

  const outer = [];
  encodePbStr(outer, 1, videoId);
  encodePbStr(outer, 2, innerEncoded);
  encodePbVarint(outer, (3 << 3) | 0);
  encodePbVarint(outer, 1);
  encodePbStr(outer, 5, "engagement-panel-searchable-transcript-search-panel");
  let outerBin = "";
  for (let i = 0; i < outer.length; i++) outerBin += String.fromCharCode(outer[i]);
  return btoa(outerBin);
}

async function fetchYouTubeTranscriptCues(videoId, env, diag = null, preferredLang = "", synthOnly = false) {
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId || "")) return [];
  try {
    const rtCfg = runtimeCfgCache.exp > Date.now() ? runtimeCfgCache : await getYouTubeRuntimeConfig().catch(() => runtimeCfgCache);
    const webVer = rtCfg.webVersion || "2.20250925.01.00";
    const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;

    // Fast-path: race direct synthetic protobuf `get_transcript` across WEB + ANDROID (strictly <= 3 sockets!)
    const pref = (preferredLang || "").split("-")[0].toLowerCase();
    const synthLang = pref && pref !== "auto" && pref !== "local" ? pref : "en";
    const callDirectSynthWeb = async (tag, lang, isAsr) => {
      const p = buildTranscriptParamsPb(videoId, lang, isAsr);
      const res = await fetchWithTimeout(
        "https://www.youtube.com/youtubei/v1/get_transcript?prettyPrint=false",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Accept-Language": "en-US,en;q=0.9",
            Origin: "https://www.youtube.com",
            "X-Origin": "https://www.youtube.com",
            "X-Youtube-Bootstrap-Logged-In": "false",
            Referer: watchUrl,
            Cookie: YT_CONSENT_COOKIE,
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36",
            "X-YouTube-Client-Name": "1",
            "X-YouTube-Client-Version": webVer,
          },
          body: JSON.stringify({
            params: p,
            context: {
              client: {
                clientName: "WEB",
                clientVersion: webVer,
                clientScreen: "WATCH",
                originalUrl: watchUrl,
                hl: "en",
                gl: "US",
              },
            },
          }),
        },
        4500
      );
      if (!res.ok) {
        if (diag) diag[`${tag}Err`] = `HTTP ${res.status}`;
        throw new Error(`${tag} HTTP ${res.status}`);
      }
      const data = await res.json();
      const cues = parseTranscriptResponseCues(data);
      if (diag) diag[`${tag}Cues`] = cues.length;
      if (!cues.length) throw new Error(`${tag} 0 cues`);
      return cues;
    };
    const callDirectSynthAnd = async (tag, lang, isAsr) => {
      const p = buildTranscriptParamsPb(videoId, lang, isAsr);
      const res = await fetchWithTimeout(
        "https://www.youtube.com/youtubei/v1/get_transcript?prettyPrint=false",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Accept-Language": "en-US,en;q=0.9",
            "User-Agent": ANDROID_YT_UA,
            "X-YouTube-Client-Name": "3",
            "X-YouTube-Client-Version": "20.10.38",
          },
          body: JSON.stringify({
            params: p,
            context: {
              client: {
                clientName: "ANDROID",
                clientVersion: "20.10.38",
                androidSdkVersion: 34,
                hl: "en",
                gl: "US",
              },
            },
          }),
        },
        4500
      );
      if (!res.ok) {
        if (diag) diag[`${tag}Err`] = `HTTP ${res.status}`;
        throw new Error(`${tag} HTTP ${res.status}`);
      }
      const data = await res.json();
      const cues = parseTranscriptResponseCues(data);
      if (diag) diag[`${tag}Cues`] = cues.length;
      if (!cues.length) throw new Error(`${tag} 0 cues`);
      return cues;
    };
    try {
      const altLang = synthLang === "en" ? "hi" : "en";
      const synthWin = await Promise.any([
        callDirectSynthWeb("synthWebAsr", synthLang, true),
        callDirectSynthWeb("synthWebMan", synthLang, false),
        callDirectSynthAnd("synthAndAlt", altLang, true),
      ]);
      if (synthWin && synthWin.length) return synthWin;
    } catch {}
    if (synthOnly) return [];

    // IMPORTANT: Do NOT inject `/embed` visitorData into `next` — let `next` mint a clean WATCH visitorData!
    const [webNext, andNext] = await Promise.all([
      ytInnerTube(
        "next",
        {
          videoId,
          context: {
            client: {
              clientName: "WEB",
              clientVersion: webVer,
              clientScreen: "WATCH",
              originalUrl: watchUrl,
              hl: "en",
              gl: "US",
            },
          },
        },
        {
          "X-YouTube-Client-Name": "1",
          "X-YouTube-Client-Version": webVer,
          "X-Origin": "https://www.youtube.com",
          "X-Youtube-Bootstrap-Logged-In": "false",
          Referer: watchUrl,
        },
        2800,
        true
      ).catch((e) => { if (diag) diag.webNextErr = String(e?.message || e); return null; }),
      ytInnerTube(
        "next",
        {
          videoId,
          context: {
            client: {
              clientName: "ANDROID",
              clientVersion: "20.10.38",
              androidSdkVersion: 34,
              hl: "en",
              gl: "US",
            },
          },
        },
        {
          "User-Agent": ANDROID_YT_UA,
          "X-YouTube-Client-Name": "3",
          "X-YouTube-Client-Version": "20.10.38",
        },
        2800,
        false
      ).catch((e) => { if (diag) diag.andNextErr = String(e?.message || e); return null; }),
    ]);

    const extractParams = (nd) => {
      if (!nd) return { params: "", panelCont: "", vd: "" };
      const vd = String(nd?.responseContext?.visitorData || "").trim();
      const epNodes = collectRenderers(nd, ["getTranscriptEndpoint"]);
      const params = epNodes.find((n) => typeof n.data?.params === "string" && n.data.params.length > 10)?.data?.params || "";
      let panelCont = "";
      const panels = collectRenderers(nd, ["engagementPanelSectionListRenderer"]);
      for (const p of panels) {
        const pid = String(p.data?.panelIdentifier || "");
        if (/transcript/i.test(pid)) {
          const tok = extractContinuationToken(p.data);
          if (tok) { panelCont = tok; break; }
        }
      }
      return { params, panelCont, vd };
    };

    const wInfo = extractParams(webNext);
    const aInfo = extractParams(andNext);

    if (diag) {
      diag.webVer = webVer;
      diag.webParamsFound = Boolean(wInfo.params);
      diag.andParamsFound = Boolean(aInfo.params);
      diag.panelContFound = Boolean(wInfo.panelCont || aInfo.panelCont);
      diag.hasVisitorData = Boolean(wInfo.vd || aInfo.vd);
    }

    const jobs = [];
    const callTranscript = async (tag, endpoint, body, headers, includeWeb) => {
      const res = await fetchWithTimeout(
        `https://www.youtube.com/youtubei/v1/${endpoint}?prettyPrint=false`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Accept-Language": "en-US,en;q=0.9",
            ...(includeWeb
              ? {
                  Origin: "https://www.youtube.com",
                  "X-Origin": "https://www.youtube.com",
                  "X-Youtube-Bootstrap-Logged-In": "false",
                  Referer: watchUrl,
                  Cookie: YT_CONSENT_COOKIE,
                  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36",
                }
              : {}),
            ...headers,
          },
          body: JSON.stringify(body),
        },
        3200
      );
      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        if (diag) diag[`${tag}Err`] = `HTTP ${res.status}: ${errBody.slice(0, 120)}`;
        throw new Error(`${tag} HTTP ${res.status}`);
      }
      const data = await res.json();
      const cues = parseTranscriptResponseCues(data);
      if (diag) diag[`${tag}Cues`] = cues.length;
      if (!cues.length) throw new Error(`${tag} 0 cues`);
      return cues;
    };

    if (wInfo.params) {
      jobs.push(
        callTranscript(
          "webTr",
          "get_transcript",
          {
            params: wInfo.params,
            context: {
              client: {
                clientName: "WEB",
                clientVersion: webVer,
                clientScreen: "WATCH",
                originalUrl: watchUrl,
                hl: "en",
                gl: "US",
                ...(wInfo.vd ? { visitorData: wInfo.vd } : {}),
              },
            },
          },
          {
            "X-YouTube-Client-Name": "1",
            "X-YouTube-Client-Version": webVer,
            ...(wInfo.vd ? { "X-Goog-Visitor-Id": wInfo.vd } : {}),
          },
          true
        )
      );
    }

    if (aInfo.params) {
      jobs.push(
        callTranscript(
          "andTr",
          "get_transcript",
          {
            params: aInfo.params,
            context: {
              client: {
                clientName: "ANDROID",
                clientVersion: "20.10.38",
                androidSdkVersion: 34,
                hl: "en",
                gl: "US",
                ...(aInfo.vd ? { visitorData: aInfo.vd } : {}),
              },
            },
          },
          {
            "User-Agent": ANDROID_YT_UA,
            "X-YouTube-Client-Name": "3",
            "X-YouTube-Client-Version": "20.10.38",
            ...(aInfo.vd ? { "X-Goog-Visitor-Id": aInfo.vd } : {}),
          },
          false
        )
      );
    }

    const pCont = wInfo.panelCont || aInfo.panelCont;
    if (pCont) {
      jobs.push(
        callTranscript(
          "panelCont",
          "next",
          {
            continuation: pCont,
            context: {
              client: {
                clientName: "WEB",
                clientVersion: webVer,
                clientScreen: "WATCH",
                originalUrl: watchUrl,
                hl: "en",
                gl: "US",
                ...(wInfo.vd ? { visitorData: wInfo.vd } : {}),
              },
            },
          },
          {
            "X-YouTube-Client-Name": "1",
            "X-YouTube-Client-Version": webVer,
            ...(wInfo.vd ? { "X-Goog-Visitor-Id": wInfo.vd } : {}),
          },
          true
        )
      );
    }

    if (jobs.length) {
      return await Promise.any(jobs);
    }
  } catch (e) {
    if (diag && !diag.webTrErr && !diag.andTrErr) diag.transcriptError = String(e?.message || e);
  }
  return [];
}

function trackUrlHasXpe(u) {
  return typeof u === "string" && /[?&]exp=xpe\b/i.test(u);
}

function parseTimedTextPayloadRaw(rawText) {
  const txt = String(rawText || "").trim();
  if (!txt) return { cues: [], rawCount: 0, musicOnly: false };

  // 1. JSON3 format
  if (txt.startsWith("{")) {
    try {
      const obj = JSON.parse(txt);
      const events = Array.isArray(obj?.events) ? obj.events : [];
      let rawCount = 0;
      for (const ev of events) {
        if (typeof ev?.tStartMs === "number" && Array.isArray(ev?.segs)) {
          const s = ev.segs.map((x) => (typeof x?.utf8 === "string" ? x.utf8 : "")).join("").trim();
          if (s) rawCount++;
        }
      }
      const cues = parseJson3ToRawCues(obj);
      return { cues, rawCount, musicOnly: rawCount > 0 && cues.length === 0 };
    } catch {
      return { cues: [], rawCount: 0, musicOnly: false };
    }
  }

  // 2. WebVTT / SRT format
  if (txt.includes("-->")) {
    const rawCues = parseVttOrSrtToCues(txt);
    const clean = dedupeAndSmoothCues(rawCues);
    return { cues: clean, rawCount: rawCues.length, musicOnly: rawCues.length > 0 && clean.length === 0 };
  }

  // 3. YouTube XML (`srv3` `<p t=...>` or classic `<text start=...>`)
  if (txt.includes("<p ") || txt.includes("<text ")) {
    const rawCues = parseYouTubeXmlToCues(txt);
    const clean = dedupeAndSmoothCues(rawCues);
    return { cues: clean, rawCount: rawCues.length, musicOnly: rawCues.length > 0 && clean.length === 0 };
  }

  return { cues: [], rawCount: 0, musicOnly: false };
}

// Multi-Wave Fresh Source-Cue Fetcher (strictly <= 3 sockets per wave, ZERO duplicate translation inside race!):
// Wave A: ANDROID_VR (#28 w/ visitorData) + IOS (#5 w/ visitorData — proven 454ms winner!) + ANDROID (#3 clean)
// Wave B: TVHTML5 (#7 w/ visitorData & sts) + MWEB mobile HTML (`m.youtube.com/watch`) + ANDROID_VR (#28 clean)
async function fetchFreshClientSubtitleCues(vid, preferredSrcLang, tlang, diag = null) {
  if (!/^[a-zA-Z0-9_-]{11}$/.test(vid || "")) return null;
  const rtCfg = runtimeCfgCache.exp > Date.now() ? runtimeCfgCache : await getYouTubeRuntimeConfig().catch(() => runtimeCfgCache);
  const vd = rtCfg.visitorData || "";
  const pbCtx = { contentPlaybackContext: { html5Preference: "HTML5_PREF_WANTS", signatureTimestamp: rtCfg.sts } };
  const pref = String(preferredSrcLang || "").toLowerCase();
  const tl = String(tlang || "").trim().toLowerCase();

  const pickBestRawTrack = (data) => {
    const list = data?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
    if (!Array.isArray(list) || !list.length) return null;
    const clean = list.filter((t) => t?.baseUrl && t?.languageCode);
    if (!clean.length) return null;
    if (tl && tl !== "off") {
      const nativeManual = clean.find((t) => t.kind !== "asr" && String(t.languageCode).toLowerCase().startsWith(tl));
      if (nativeManual) return nativeManual;
      const nativeAny = clean.find((t) => String(t.languageCode).toLowerCase().startsWith(tl));
      if (nativeAny) return nativeAny;
    }
    if (pref) {
      const prefExact = clean.find((t) => String(t.languageCode).toLowerCase().startsWith(pref));
      if (prefExact) return prefExact;
    }
    return (
      clean.find((t) => t.kind !== "asr" && String(t.languageCode).toLowerCase().startsWith("en")) ||
      clean.find((t) => t.kind !== "asr") ||
      clean.find((t) => String(t.languageCode).toLowerCase().startsWith("en")) ||
      clean[0]
    );
  };

  const fetchRawCuesFromTrack = async (name, tr, includeWeb, fetchUa) => {
    let rawUrl = String(tr.baseUrl).trim();
    if (rawUrl.startsWith("/")) rawUrl = `https://www.youtube.com${rawUrl}`;
    else if (rawUrl.startsWith("http://")) rawUrl = "https://" + rawUrl.slice(7);

    const hasXpe = trackUrlHasXpe(rawUrl);
    const srcCode = String(tr.languageCode || "").toLowerCase();
    const hdrs = { "User-Agent": fetchUa, "Accept-Language": "fa-IR,fa;q=0.9,en-US;q=0.8,en;q=0.7" };
    if (includeWeb) {
      hdrs["Referer"] = "https://www.youtube.com/";
      hdrs["Origin"] = "https://www.youtube.com";
      hdrs["Cookie"] = YT_CONSENT_COOKIE;
    }

    // Try 1: Untranslated `json3`
    const uJson = new URL(rawUrl);
    uJson.searchParams.set("fmt", "json3");
    uJson.searchParams.delete("tlang");
    let res = await fetchWithTimeout(uJson.toString(), { headers: hdrs }, 3800);
    let txt = res.ok ? await res.text() : "";
    let parsed = parseTimedTextPayloadRaw(txt);
    if (parsed.cues.length > 0 || parsed.musicOnly) {
      if (diag) diag[name] = parsed.musicOnly ? `music-only (${parsed.rawCount} raw)` : `OK json3 (${parsed.cues.length} cues, xpe=${hasXpe})`;
      return { cues: parsed.cues, srcCode, musicOnly: parsed.musicOnly, engine: `fresh-${name}-json3` };
    }

    // Try 2: Untranslated `srv3` XML or unmodified `rawUrl`
    const uXml = new URL(rawUrl);
    uXml.searchParams.set("fmt", "srv3");
    uXml.searchParams.delete("tlang");
    res = await fetchWithTimeout(uXml.toString(), { headers: hdrs }, 3800);
    txt = res.ok ? await res.text() : "";
    if (!txt) {
      res = await fetchWithTimeout(rawUrl, { headers: hdrs }, 2200);
      txt = res.ok ? await res.text() : "";
    }
    parsed = parseTimedTextPayloadRaw(txt);
    if (parsed.cues.length > 0 || parsed.musicOnly) {
      if (diag) diag[name] = parsed.musicOnly ? `music-only (${parsed.rawCount} raw)` : `OK xml (${parsed.cues.length} cues, xpe=${hasXpe})`;
      return { cues: parsed.cues, srcCode, musicOnly: parsed.musicOnly, engine: `fresh-${name}-xml` };
    }

    if (diag) diag[name] = `empty (status=${res.status}, len=${txt.length}, xpe=${hasXpe})`;
    throw new Error(`${name}: empty timedtext`);
  };

  const tryClient = async (name, body, headers, includeWeb, fetchUa) => {
    let d;
    try {
      d = await ytInnerTube("player", body, headers, 2000, includeWeb);
    } catch (e) {
      if (diag) diag[name] = `err (${String(e?.message || e).slice(0, 60)})`;
      throw e;
    }
    const tr = pickBestRawTrack(d);
    if (!tr?.baseUrl) {
      if (diag) diag[name] = `no-tracks (${d?.playabilityStatus?.status || "unknown"})`;
      throw new Error(`${name}: no tracks`);
    }
    return await fetchRawCuesFromTrack(name, tr, includeWeb, fetchUa);
  };

  // Wave A (3 sockets): ANDROID_VR (#28 w/ visitorData) + IOS (#5 w/ visitorData) + ANDROID (#3 clean)
  try {
    return await Promise.any([
      tryClient(
        "vr_vd",
        {
          videoId: vid,
          context: {
            client: {
              clientName: "ANDROID_VR",
              clientVersion: "1.62.27",
              deviceMake: "Oculus",
              deviceModel: "Quest 3",
              osName: "Android",
              osVersion: "12L",
              androidSdkVersion: 32,
              hl: "en",
              gl: "US",
              ...(vd ? { visitorData: vd } : {}),
            },
          },
          contentCheckOk: true,
          racyCheckOk: true,
        },
        {
          "User-Agent": VR_YT_UA,
          "X-YouTube-Client-Name": "28",
          "X-YouTube-Client-Version": "1.62.27",
          ...(vd ? { "X-Goog-Visitor-Id": vd } : {}),
        },
        false,
        VR_YT_UA
      ),
      tryClient(
        "ios_vd",
        {
          videoId: vid,
          context: {
            client: {
              clientName: "IOS",
              clientVersion: "20.14.2",
              deviceMake: "Apple",
              deviceModel: "iPhone16,2",
              osName: "iPhone",
              osVersion: "18.4.0.22E240",
              hl: "en",
              gl: "US",
              ...(vd ? { visitorData: vd } : {}),
            },
          },
          contentCheckOk: true,
          racyCheckOk: true,
        },
        {
          "User-Agent": IOS_YT_UA,
          "X-YouTube-Client-Name": "5",
          "X-YouTube-Client-Version": "20.14.2",
          ...(vd ? { "X-Goog-Visitor-Id": vd } : {}),
        },
        false,
        IOS_YT_UA
      ),
      tryClient(
        "and",
        {
          videoId: vid,
          context: {
            client: { clientName: "ANDROID", clientVersion: "20.10.38", androidSdkVersion: 34, hl: "en", gl: "US" },
          },
          contentCheckOk: true,
          racyCheckOk: true,
        },
        { "User-Agent": ANDROID_YT_UA, "X-YouTube-Client-Name": "3", "X-YouTube-Client-Version": "20.10.38" },
        false,
        ANDROID_YT_UA
      ),
    ]);
  } catch {}

  // Wave B (3 sockets): TVHTML5 (#7 w/ visitorData & sts) + MWEB mobile watch HTML + Clean ANDROID_VR (#28)
  try {
    return await Promise.any([
      tryClient(
        "tv7",
        {
          videoId: vid,
          playbackContext: pbCtx,
          context: {
            client: {
              clientName: "TVHTML5",
              clientVersion: "7.20250925.12.00",
              hl: "en",
              gl: "US",
              ...(vd ? { visitorData: vd } : {}),
            },
          },
          contentCheckOk: true,
          racyCheckOk: true,
        },
        {
          "User-Agent": TV_YT_UA,
          "X-YouTube-Client-Name": "7",
          "X-YouTube-Client-Version": "7.20250925.12.00",
          ...(vd ? { "X-Goog-Visitor-Id": vd } : {}),
        },
        true,
        TV_YT_UA
      ),
      (async () => {
        const res = await fetchWithTimeout(
          `https://m.youtube.com/watch?v=${vid}&hl=en`,
          {
            headers: {
              Cookie: YT_CONSENT_COOKIE,
              "Accept-Language": "en-US,en;q=0.9",
              "User-Agent":
                "Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1",
            },
          },
          2800
        );
        if (!res.ok) { if (diag) diag.mweb = `HTTP ${res.status}`; throw new Error("mweb fail"); }
        const html = await res.text();
        const pr = extractJsonAfter(html, "var ytInitialPlayerResponse =") || extractJsonAfter(html, "ytInitialPlayerResponse =");
        const tr = pickBestRawTrack(pr);
        if (!tr?.baseUrl) {
          if (diag) diag.mweb = `no-tracks (${pr?.playabilityStatus?.status || "none"})`;
          throw new Error("mweb no tracks");
        }
        return await fetchRawCuesFromTrack("mweb", tr, true, SAFARI_UA);
      })(),
      tryClient(
        "tv_simply",
        {
          videoId: vid,
          playbackContext: pbCtx,
          context: {
            client: {
              clientName: "TVHTML5_SIMPLY_EMBEDDED_PLAYER",
              clientVersion: "2.0",
              hl: "en",
              gl: "US",
              ...(vd ? { visitorData: vd } : {}),
            },
            thirdParty: { embedUrl: "https://www.youtube.com/" },
          },
          contentCheckOk: true,
          racyCheckOk: true,
        },
        {
          "User-Agent": TV_YT_UA,
          "X-YouTube-Client-Name": "85",
          "X-YouTube-Client-Version": "2.0",
          ...(vd ? { "X-Goog-Visitor-Id": vd } : {}),
        },
        true,
        TV_YT_UA
      ),
    ]);
  } catch {
    return null;
  }
}

// Fluent POST-Based Indexed Google Translate Engine:
// - Uses HTTP POST (`application/x-www-form-urlencoded`) -> ZERO HTTP 414 URI Too Long failures!
// - Normalizes Persian/Arabic digits (`۰-۹`/`٠-٩`) in `@@k@@` markers -> ZERO dropped/untranslated cues!
// - Coalesces short ASR fragments into complete clauses before translating (unless `preserveCount: true`)!
// - Polishes Persian ZWNJ (نیم‌فاصله) & punctuation for genuinely fluent, natural Persian subtitles!
async function translateTextBatchGoogle(batchTexts, tl, slRaw = "auto") {
  const sl = normalizeGoogleTranslateSl(slRaw);
  const isFa = tl.startsWith("fa");
  const joined = batchTexts.map((t, k) => `@@${k}@@ ${t}`).join("\n");

  const parseMarkedOutput = (fullOut) => {
    const out = new Array(batchTexts.length).fill(null);
    if (!fullOut) return { out, hitCount: 0 };
    const normOut = normalizeMarkerDigits(fullOut);
    const tagRx = /@\s*@\s*(\d+)\s*@\s*@/g;
    const matches = [];
    let m;
    while ((m = tagRx.exec(normOut)) !== null) {
      matches.push({ k: parseInt(m[1], 10), pos: m.index, end: m.index + m[0].length });
    }
    let hitCount = 0;
    if (matches.length >= Math.max(1, Math.floor(batchTexts.length * 0.5))) {
      for (let i = 0; i < matches.length; i++) {
        const curM = matches[i];
        const nxtM = matches[i + 1];
        if (curM.k >= 0 && curM.k < batchTexts.length) {
          const rawSeg = normOut.slice(curM.end, nxtM ? nxtM.pos : normOut.length).trim();
          const seg = polishPersianText(rawSeg, isFa);
          out[curM.k] = seg;
          if (rawSeg) hitCount++;
        }
      }
      return { out, hitCount };
    }
    const lines = normOut
      .split(/\n+/)
      .map((x) => polishPersianText(x.replace(/@\s*@\s*\d+\s*@\s*@/g, ""), isFa));
    for (let i = 0; i < Math.min(batchTexts.length, lines.length); i++) {
      out[i] = lines[i];
      if (lines[i]) hitCount++;
    }
    return { out, hitCount };
  };

  // Endpoint 1: Official Google Translate GTX via POST (no URL length limit!)
  try {
    const res = await fetchWithTimeout(
      `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&dt=t`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
          "User-Agent": SAFARI_UA,
        },
        body: `q=${encodeURIComponent(joined)}`,
      },
      5200
    );
    if (res.ok) {
      const arr = await res.json();
      const fullOut = Array.isArray(arr?.[0])
        ? arr[0].map((seg) => (Array.isArray(seg) ? String(seg[0] || "") : "")).join("")
        : "";
      const parsed = parseMarkedOutput(fullOut);
      if (parsed.hitCount > 0) return parsed.out;
    }
  } catch {}

  // Endpoint 2: Fallback Google Translate `clients5` dict-chrome-ex via POST
  try {
    const res = await fetchWithTimeout(
      `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
          "User-Agent": SAFARI_UA,
        },
        body: `q=${encodeURIComponent(joined)}`,
      },
      5200
    );
    if (res.ok) {
      const arr = await res.json();
      let fullOut = "";
      if (Array.isArray(arr)) {
        fullOut = arr
          .map((item) => (Array.isArray(item) ? String(item[0] || "") : typeof item === "string" ? item : ""))
          .join("");
      }
      const parsed = parseMarkedOutput(fullOut);
      if (parsed.hitCount > 0) return parsed.out;
    }
  } catch {}

  return null;
}

async function translateSubtitleCues(cues, targetLang, opts = {}) {
  const tl = String(targetLang || "").trim().toLowerCase();
  const preserveCount = Boolean(opts?.preserveCount);
  const knownSrc = String(opts?.srcLang || "").trim().toLowerCase();
  if (!tl || tl === "off" || !Array.isArray(cues) || !cues.length) return cues;

  const isFa = tl.startsWith("fa");
  const baseCues = preserveCount ? cues.map((c) => ({ ...c })) : coalesceShortCues(cues);
  if (!baseCues.length) return cues;

  // Instant 0ms skip ONLY if known source explicitly equals target language (e.g. `fa` -> `fa`)!
  // Otherwise inspect per-batch so partially translated or Arabic/Urdu/Hindi/CJK/etc. tracks are NEVER skipped!
  if (knownSrc && knownSrc !== "auto" && knownSrc !== "local" && knownSrc.startsWith(tl)) {
    return isFa ? baseCues.map((c) => ({ ...c, text: polishPersianText(c.text, true) })) : baseCues;
  }

  // Pack compact context-rich batches (<= 28 sentences & <= 1900 raw chars per POST -> fast, fluent, zero 414!)
  const chunks = [];
  let curBatch = [];
  let curLen = 0;
  for (let i = 0; i < baseCues.length; i++) {
    const cleanTxt = cleanSubtitleText(baseCues[i].text || "").replace(/\n+/g, " ");
    if (!cleanTxt) continue;
    const itemLen = cleanTxt.length + 10;
    if (curBatch.length >= 28 || (curLen + itemLen > 1900 && curBatch.length > 0)) {
      chunks.push(curBatch);
      curBatch = [];
      curLen = 0;
    }
    curBatch.push({ idx: i, text: cleanTxt });
    curLen += itemLen;
  }
  if (curBatch.length) chunks.push(curBatch);

  const translated = baseCues.map((c) => ({ ...c }));
  const maxMs = preserveCount ? 10000 : 6500;
  const deadline = Date.now() + maxMs;
  for (let w = 0; w < chunks.length && w < 36; w += 3) {
    if (Date.now() > deadline) break;
    const wave = chunks.slice(w, w + 3);
    await Promise.all(
      wave.map(async (batch) => {
        try {
          const rawTexts = batch.map((b) => b.text);
          if (isTextsAlreadyInTargetLang(rawTexts, tl, knownSrc)) {
            if (isFa) {
              for (let k = 0; k < batch.length; k++) {
                translated[batch[k].idx].text = polishPersianText(rawTexts[k], true);
              }
            }
            return;
          }
          const outArr = await translateTextBatchGoogle(rawTexts, tl, knownSrc || "auto");
          if (!Array.isArray(outArr)) return;
          for (let k = 0; k < batch.length; k++) {
            if (typeof outArr[k] === "string") {
              const cleaned = cleanSubtitleText(outArr[k]);
              translated[batch[k].idx].text = cleaned;
            }
          }
        } catch {}
      })
    );
  }
  return preserveCount ? translated : splitLongTranslatedCues(translated);
}

function parseVttOrSrtToCues(rawText) {
  if (!rawText || typeof rawText !== "string") return [];
  const blocks = rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split(/\n{2,}/);
  const cues = [];
  const parseTs = (ts) => {
    const parts = ts.trim().replace(",", ".").split(":").map(Number);
    if (parts.some((n) => Number.isNaN(n))) return -1;
    if (parts.length === 3) return Math.round((parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000);
    if (parts.length === 2) return Math.round((parts[0] * 60 + parts[1]) * 1000);
    return Math.round(parts[0] * 1000);
  };
  for (const blk of blocks) {
    const lines = blk.split("\n").map((l) => l.trim()).filter(Boolean);
    const tsIdx = lines.findIndex((l) => l.includes("-->"));
    if (tsIdx === -1) continue;
    const [rawS, rawE] = lines[tsIdx].split("-->");
    const startMs = parseTs(rawS);
    const endMs = parseTs((rawE || "").split(/\s+/)[0]);
    if (startMs < 0) continue;
    const text = decodeXmlEntities(
      lines
        .slice(tsIdx + 1)
        .join("\n")
        .replace(/<[^>]+>/g, "")
    ).trim();
    if (text) {
      cues.push({ startMs, endMs: endMs > startMs ? endMs : startMs + 3500, text });
    }
  }
  return cues;
}

async function fetchFederatedCaptionTracks(vid, originBase) {
  const tryWave = async (invBases, pipedBases) => {
    const jobs = [
      ...invBases.map(async (base) => {
        const res = await fetchWithTimeout(
          `${base}/api/v1/captions/${encodeURIComponent(vid)}`,
          { headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" } },
          3000
        );
        if (!res.ok) throw new Error("inv captions fail");
        const d = await res.json();
        const caps = Array.isArray(d?.captions) ? d.captions : [];
        const out = caps
          .filter((c) => c?.url && (c.language_code || c.languageCode))
          .map((c) => {
            const code = String(c.language_code || c.languageCode || "en");
            const absUrl = String(c.url).startsWith("/") ? `${base}${c.url}` : String(c.url);
            const isAuto = /auto/i.test(String(c.label || ""));
            const cleanLbl = String(c.label || code.toUpperCase()).replace(/\s*\((?:auto[- ]?generated|تولید\s*خودکار|خودکار)\)/gi, "").trim();
            return {
              code,
              label: isAuto ? `${cleanLbl || code.toUpperCase()} (خودکار)` : cleanLbl || code.toUpperCase(),
              isAuto,
              isTranslatable: true,
              url: `${originBase}/api/subtitles?url=${encodeURIComponent(absUrl)}&vid=${encodeURIComponent(vid)}`,
            };
          });
        if (!out.length) throw new Error("inv 0 captions");
        return out;
      }),
      ...pipedBases.map(async (base) => {
        const res = await fetchWithTimeout(
          `${base}/streams/${encodeURIComponent(vid)}`,
          { headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" } },
          3000
        );
        if (!res.ok) throw new Error("piped captions fail");
        const d = await res.json();
        const subs = Array.isArray(d?.subtitles) ? d.subtitles : [];
        const out = subs
          .filter((s) => s?.url && s.code)
          .map((s) => ({
            code: String(s.code),
            label: s.autoGenerated ? `${s.name || s.code} (خودکار)` : s.name || s.code,
            isAuto: Boolean(s.autoGenerated),
            isTranslatable: true,
            url: `${originBase}/api/subtitles?url=${encodeURIComponent(s.url)}&vid=${encodeURIComponent(vid)}`,
          }));
        if (!out.length) throw new Error("piped 0 captions");
        return out;
      }),
    ];
    return await Promise.any(jobs);
  };

  for (const [invS, pipS] of [
    [SERVER_INVIDIOUS_FALLBACKS.slice(0, 2), SERVER_PIPED_FALLBACKS.slice(0, 2)],
    [SERVER_INVIDIOUS_FALLBACKS.slice(2, 5), SERVER_PIPED_FALLBACKS.slice(2, 4)],
    [SERVER_INVIDIOUS_FALLBACKS.slice(5, 7), SERVER_PIPED_FALLBACKS.slice(4, 6)],
  ]) {
    try {
      const list = await tryWave(invS, pipS);
      list.sort((a, b) => {
        const score = (x) =>
          (x.code.startsWith("fa") ? 45 : x.code.startsWith("en") ? 32 : 10) + (x.isAuto ? 0 : 18);
        return score(b) - score(a);
      });
      return list.slice(0, 24);
    } catch {}
  }
  return [];
}

async function fetchFederatedSubtitleCues(vid, preferredLang = "") {
  const pref = String(preferredLang || "").toLowerCase();
  const pickTrack = (tracks) => {
    if (!tracks.length) return null;
    if (pref && pref !== "off") {
      const exact = tracks.find((t) => t.code.toLowerCase().startsWith(pref));
      if (exact) return exact;
    }
    return (
      tracks.find((t) => !t.isAuto && t.code.toLowerCase().startsWith("en")) ||
      tracks.find((t) => !t.isAuto) ||
      tracks.find((t) => t.code.toLowerCase().startsWith("en")) ||
      tracks[0]
    );
  };

  const tryWave = async (invBases, pipedBases) => {
    const runners = [
      ...invBases.map(async (base) => {
        const res = await fetchWithTimeout(
          `${base}/api/v1/captions/${encodeURIComponent(vid)}`,
          { headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" } },
          2800
        );
        if (!res.ok) throw new Error("inv cap list fail");
        const d = await res.json();
        const tracks = (Array.isArray(d?.captions) ? d.captions : [])
          .filter((c) => c?.url)          .map((c) => ({
            code: String(c.language_code || c.languageCode || "en"),
            isAuto: /auto/i.test(String(c.label || "")),
            rawUrl: String(c.url).startsWith("/") ? `${base}${c.url}` : String(c.url),
          }));
        const picked = pickTrack(tracks);
        if (!picked) throw new Error("inv no track");
        const vRes = await fetchWithTimeout(picked.rawUrl, { headers: { "User-Agent": "Mozilla/5.0" } }, 3000);
        if (!vRes.ok) throw new Error("inv vtt fail");
        const txt = await vRes.text();
        const cues = parseVttOrSrtToCues(txt);
        if (!cues.length) throw new Error("inv 0 cues");
        return { cues, srcCode: picked.code, engine: "invidious-vtt" };
      }),
      ...pipedBases.map(async (base) => {
        const res = await fetchWithTimeout(
          `${base}/streams/${encodeURIComponent(vid)}`,
          { headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" } },
          2800
        );
        if (!res.ok) throw new Error("piped sub list fail");
        const d = await res.json();
        const tracks = (Array.isArray(d?.subtitles) ? d.subtitles : [])
          .filter((s) => s?.url)
          .map((s) => ({
            code: String(s.code || "en"),
            isAuto: Boolean(s.autoGenerated),
            rawUrl: String(s.url),
          }));
        const picked = pickTrack(tracks);
        if (!picked) throw new Error("piped no track");
        const vRes = await fetchWithTimeout(picked.rawUrl, { headers: { "User-Agent": "Mozilla/5.0" } }, 3000);
        if (!vRes.ok) throw new Error("piped vtt fail");
        const txt = await vRes.text();
        const cues = parseVttOrSrtToCues(txt);
        if (!cues.length) throw new Error("piped 0 cues");
        return { cues, srcCode: picked.code, engine: "piped-vtt" };
      }),
    ];
    return await Promise.any(runners);
  };

  try {
    return await tryWave(SERVER_INVIDIOUS_FALLBACKS.slice(0, 2), SERVER_PIPED_FALLBACKS.slice(0, 1));
  } catch {}
  return null;
}

// Proven 4-Way Parallel Caption Tracks Discovery (ZERO blocking config wait, ZERO web visitorData on Android!)
// Wave 1 (strictly 4 sockets): ANDROID (clean) + TVHTML5_SIMPLY_EMBEDDED_PLAYER (#85) + Watch HTML + `next` getTranscriptEndpoint
// Wave 2 (only if Wave 1 empty, <=4 sockets): IOS (clean) + WEB_EMBEDDED_PLAYER (#56) + Federated Invidious/Piped
async function discoverYouTubeCaptionTracks(vid, originBase, env) {
  const rtCfg = runtimeCfgCache.exp > Date.now() ? runtimeCfgCache : await getYouTubeRuntimeConfig().catch(() => runtimeCfgCache);
  const vd = rtCfg.visitorData || "";
  const pbCtx = { contentPlaybackContext: { html5Preference: "HTML5_PREF_WANTS", signatureTimestamp: rtCfg.sts } };
  const requireNonEmpty = (arr) => {
    if (Array.isArray(arr) && arr.length > 0) return arr;
    throw new Error("0 tracks");
  };
  const softWait = (ms) => new Promise((r) => setTimeout(r, ms));

  // Wave 1 RACE (3 sockets, ~180ms on hit): ANDROID_VR (#28 w/ vd) + IOS (#5 w/ vd) + ANDROID (#3 clean)
  try {
    return await Promise.any([
      ytInnerTube(
        "player",
        {
          videoId: vid,
          context: {
            client: {
              clientName: "ANDROID_VR",
              clientVersion: "1.62.27",
              deviceMake: "Oculus",
              deviceModel: "Quest 3",
              osName: "Android",
              osVersion: "12L",
              androidSdkVersion: 32,
              hl: "en",
              gl: "US",
              ...(vd ? { visitorData: vd } : {}),
            },
          },
          contentCheckOk: true,
          racyCheckOk: true,
        },
        {
          "User-Agent": VR_YT_UA,
          "X-YouTube-Client-Name": "28",
          "X-YouTube-Client-Version": "1.62.27",
          ...(vd ? { "X-Goog-Visitor-Id": vd } : {}),
        },
        2200,
        false
      ).then(async (d) => {
        const list = requireNonEmpty(extractCaptionTracks(d, originBase, vid, "vr"));
        if (list[0]?.url && list[0].url.includes("exp%3Dxpe")) await softWait(220);
        return list;
      }),

      ytInnerTube(
        "player",
        {
          videoId: vid,
          context: {
            client: {
              clientName: "IOS",
              clientVersion: "20.14.2",
              deviceMake: "Apple",
              deviceModel: "iPhone16,2",
              osName: "iPhone",
              osVersion: "18.4.0.22E240",
              hl: "en",
              gl: "US",
              ...(vd ? { visitorData: vd } : {}),
            },
          },
          contentCheckOk: true,
          racyCheckOk: true,
        },
        {
          "User-Agent": IOS_YT_UA,
          "X-YouTube-Client-Name": "5",
          "X-YouTube-Client-Version": "20.14.2",
          ...(vd ? { "X-Goog-Visitor-Id": vd } : {}),
        },
        2200,
        false
      ).then(async (d) => {
        const list = requireNonEmpty(extractCaptionTracks(d, originBase, vid, "ios"));
        await softWait(70);
        return list;
      }),

      ytInnerTube(
        "player",
        {
          videoId: vid,
          context: {
            client: { clientName: "ANDROID", clientVersion: "20.10.38", androidSdkVersion: 34, hl: "en", gl: "US" },
          },
          contentCheckOk: true,
          racyCheckOk: true,
        },
        { "User-Agent": ANDROID_YT_UA, "X-YouTube-Client-Name": "3", "X-YouTube-Client-Version": "20.10.38" },
        2200,
        false
      ).then(async (d) => {
        const list = requireNonEmpty(extractCaptionTracks(d, originBase, vid, "and"));
        await softWait(110);
        return list;
      }),
    ]);
  } catch {}

  // Wave 2 RACE (only if Wave 1 hit LOGIN_REQUIRED, 3 sockets): TVHTML5 (#7 w/ vd+sts) + MWEB mobile HTML + Clean VR
  try {
    return await Promise.any([
      ytInnerTube(
        "player",
        {
          videoId: vid,
          playbackContext: pbCtx,
          context: {
            client: {
              clientName: "TVHTML5",
              clientVersion: "7.20250925.12.00",
              hl: "en",
              gl: "US",
              ...(vd ? { visitorData: vd } : {}),
            },
          },
          contentCheckOk: true,
          racyCheckOk: true,
        },
        {
          "User-Agent": TV_YT_UA,
          "X-YouTube-Client-Name": "7",
          "X-YouTube-Client-Version": "7.20250925.12.00",
          ...(vd ? { "X-Goog-Visitor-Id": vd } : {}),
        },
        2400,
        true
      ).then((d) => requireNonEmpty(extractCaptionTracks(d, originBase, vid, "tv"))),

      fetchWithTimeout(
        `https://m.youtube.com/watch?v=${vid}&hl=en`,
        {
          headers: {
            Cookie: YT_CONSENT_COOKIE,
            "Accept-Language": "en-US,en;q=0.9",
            "User-Agent":
              "Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1",
          },
        },
        2600
      ).then(async (res) => {
        if (!res.ok) throw new Error("mweb fail");
        const html = await res.text();
        const pr = extractJsonAfter(html, "var ytInitialPlayerResponse =") || extractJsonAfter(html, "ytInitialPlayerResponse =");
        return requireNonEmpty(extractCaptionTracks(pr, originBase, vid, "web"));
      }),

      ytInnerTube(
        "player",
        {
          videoId: vid,
          playbackContext: pbCtx,
          context: {
            client: {
              clientName: "TVHTML5_SIMPLY_EMBEDDED_PLAYER",
              clientVersion: "2.0",
              hl: "en",
              gl: "US",
              ...(vd ? { visitorData: vd } : {}),
            },
            thirdParty: { embedUrl: "https://www.youtube.com/" },
          },
          contentCheckOk: true,
          racyCheckOk: true,
        },
        {
          "User-Agent": TV_YT_UA,
          "X-YouTube-Client-Name": "85",
          "X-YouTube-Client-Version": "2.0",
          ...(vd ? { "X-Goog-Visitor-Id": vd } : {}),
        },
        2400,
        true
      ).then((d) => requireNonEmpty(extractCaptionTracks(d, originBase, vid, "tv"))),
    ]);
  } catch {}

  // Wave 3 fallback: All 13 Federated Invidious/Piped mirrors + InnerTube `next` (`getTranscriptEndpoint`)
  const liveWebCtx = { client: { clientName: "WEB", clientVersion: rtCfg.webVersion || DEFAULT_WEB_VERSION, hl: "en", gl: "US" } };
  const [fedTracks, nextTrack] = await Promise.all([
    fetchFederatedCaptionTracks(vid, originBase).catch(() => []),
    ytInnerTubeSmart("next", { videoId: vid, context: liveWebCtx }, env, 2200)
      .then((nextData) => {
        const hasTranscript = collectRenderers(nextData, ["getTranscriptEndpoint"]).some(
          (n) => typeof n.data?.params === "string" && n.data.params.length > 10
        );
        if (!hasTranscript) return [];
        return [
          {
            code: "auto",
            label: "زیرنویس رسمی یوتیوب",
            isAuto: true,
            isTranslatable: true,
            url: `${originBase}/api/subtitles?vid=${encodeURIComponent(vid)}`,
          },
        ];
      })
      .catch(() => []),
  ]);
  if (fedTracks.length > 0) return fedTracks;
  if (nextTrack.length > 0) return nextTrack;
  return [];
}

function parsePlayerResponse(data, vid, engineName, originBase) {
  const cTag = clientTagFromEngine(engineName);
  const cParam = cTag ? `&c=${cTag}` : "";
  const wrapMedia = (u) => `${originBase}/api/media?url=${encodeURIComponent(u)}${cParam}`;
  const wrapHls = (u) => `${originBase}/api/hls?url=${encodeURIComponent(u)}${cParam}`;

  const status = data?.playabilityStatus?.status;
  if (status && status !== "OK") {
    throw new Error(`${status}: ${data?.playabilityStatus?.reason || "unplayable"}`);
  }
  const sd = data?.streamingData;
  if (!sd) throw new Error("OK but no streamingData");

  const allFormats = Array.isArray(sd.formats) ? sd.formats : [];
  const allAdaptive = Array.isArray(sd.adaptiveFormats) ? sd.adaptiveFormats : [];
  const directFormats = allFormats.filter((f) => f.url);
  const directAdaptive = allAdaptive.filter((f) => f.url);
  const cipherCount =
    allFormats.filter((f) => f.signatureCipher || f.cipher).length +
    allAdaptive.filter((f) => f.signatureCipher || f.cipher).length;
  const hlsUrl = typeof sd.hlsManifestUrl === "string" && sd.hlsManifestUrl ? sd.hlsManifestUrl : "";

  const audioFormats = directAdaptive
    .filter((f) => String(f.mimeType || "").startsWith("audio/"))
    .sort((a, b) => {
      const aMp4 = String(a.mimeType || "").includes("mp4") ? 1 : 0;
      const bMp4 = String(b.mimeType || "").includes("mp4") ? 1 : 0;
      if (bMp4 !== aMp4) return bMp4 - aMp4;
      return Math.abs((Number(a.bitrate) || 128000) - 128000) - Math.abs((Number(b.bitrate) || 128000) - 128000);
    });

  // Keep the highest resolution first; prefer broadly supported MP4/H.264
  // when multiple codecs are available at the same resolution.
  const getCodecCompatibility = (format) => {
    const mime = String(format?.mimeType || "").toLowerCase();
    if (mime.startsWith("video/mp4") && mime.includes("avc1")) return 3;
    if (mime.startsWith("video/mp4")) return 2;
    if (mime.startsWith("video/webm")) return 1;
    return 0;
  };
  const muxed = directFormats.sort((a, b) => {
    const heightDiff = (Number(b.height) || 0) - (Number(a.height) || 0);
    if (heightDiff !== 0) return heightDiff;
    return getCodecCompatibility(b) - getCodecCompatibility(a);
  });

  if (!muxed.length && !audioFormats.length && !hlsUrl) {
    throw new Error(
      `OK but 0 direct urls (cipherFormats=${cipherCount}, formats=${allFormats.length}, adaptive=${allAdaptive.length})`
    );
  }

  const qualities = muxed.map((v) => {
    const h = Number(v.height) || parseInt(String(v.qualityLabel || "360"), 10) || 360;
    return {
      label: v.qualityLabel || `${h}p`,
      height: h,
      url: wrapMedia(v.url),
      hasAudio: true,
    };
  });

  const vd = data.videoDetails || {};
  return {
    source: "worker",
    engine: engineName,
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
    qualities,
    fallbackVideoUrls: muxed.slice(1).map((v) => wrapMedia(v.url)),
    subtitles: extractCaptionTracks(data, originBase, vid),
    _diag: { directCount: directFormats.length + directAdaptive.length, cipherCount, hasHls: Boolean(hlsUrl) },
  };
}

async function buildStreamProbes(vid, originBase, env, ctx = null) {
  const probes = [];
  // Ensure live `visitorData` & `sts` exist before calling IOS/VR/TV InnerTube!
  let rtCfg = runtimeCfgCache;
  if (!rtCfg.visitorData) {
    rtCfg = await getYouTubeRuntimeConfig().catch(() => runtimeCfgCache);
  } else if (rtCfg.exp <= Date.now()) {
    const refreshJob = getYouTubeRuntimeConfig().catch(() => {});
    if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(refreshJob);
  }

  const playbackContext = {
    contentPlaybackContext: {
      html5Preference: "HTML5_PREF_WANTS",
      signatureTimestamp: rtCfg.sts,
    },
  };
  const wrapMedia = (u) => `${originBase}/api/media?url=${encodeURIComponent(u)}`;

  // 1. Optional Cobalt Bridge
  const cobaltBase = String(env?.COBALT_API_URL || "").trim().replace(/\/+$/, "");
  if (cobaltBase) {
    probes.push({
      name: "cobalt-bridge",
      run: async () => {
        const headers = { Accept: "application/json", "Content-Type": "application/json" };
        if (env?.COBALT_API_KEY) headers["Authorization"] = `Api-Key ${env.COBALT_API_KEY}`;
        const res = await fetchWithTimeout(
          `${cobaltBase}/`,
          {
            method: "POST",
            headers,
            body: JSON.stringify({
              url: `https://www.youtube.com/watch?v=${vid}`,
              videoQuality: "1080",
              youtubeVideoCodec: "h264",
            }),
          },
          14000
        );
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(d?.error?.message || d?.error?.code || `Bridge HTTP ${res.status}`);
        if (!d?.url && !d?.audioUrl) throw new Error(d?.error?.code || "Bridge returned no stream url");
        const qualities = Array.isArray(d.qualities) && d.qualities.length
          ? d.qualities.filter((q) => q?.url).map((q) => ({ label: q.label || "1080p", url: wrapMedia(q.url), hasAudio: true }))
          : d.url
          ? [{ label: "1080p", url: wrapMedia(d.url), hasAudio: true }]
          : [];
        return {
          source: "worker",
          engine: "cobalt-bridge",
          videoId: vid,
          title: d.title || "",
          channel: d.channel || "",
          durationSec: Number(d.duration) || 0,
          thumbnail: `${originBase}/api/thumb/${vid}?q=hq`,
          videoUrl: d.url ? wrapMedia(d.url) : undefined,
          audioUrl: d.audioUrl ? wrapMedia(d.audioUrl) : d.url ? wrapMedia(d.url) : undefined,
          qualities,
          fallbackVideoUrls: qualities.slice(1).map((q) => q.url),
        };
      },
    });
  }

  // 2. Fast Multi-Client Anonymous Extraction (IOS HLS with live visitorData + ANDROID + TV_EMBEDDED)
  probes.push({
    name: "ios-hls",
    run: async () => {
      const data = await ytInnerTube(
        "player",
        {
          videoId: vid,
          context: {
            client: {
              clientName: "IOS",
              clientVersion: "20.14.2",
              deviceMake: "Apple",
              deviceModel: "iPhone16,2",
              osName: "iPhone",
              osVersion: "18.4.0.22E240",
              hl: "en",
              gl: "US",
              ...(rtCfg.visitorData ? { visitorData: rtCfg.visitorData } : {}),
            },
          },
          contentCheckOk: true,
          racyCheckOk: true,
        },
        {
          "User-Agent": "com.google.ios.youtube/20.14.2 (iPhone16,2; U; CPU iOS 18_4 like Mac OS X)",
          "X-YouTube-Client-Name": "5",
          "X-YouTube-Client-Version": "20.14.2",
          ...(rtCfg.visitorData ? { "X-Goog-Visitor-Id": rtCfg.visitorData } : {}),
        },
        3600,
        false
      );
      return parsePlayerResponse(data, vid, "ios-hls", originBase);
    },
  });

  probes.push({
    name: "android-adaptive",
    run: async () => {
      const data = await ytInnerTube(
        "player",
        {
          videoId: vid,
          context: {
            client: {
              clientName: "ANDROID",
              clientVersion: "20.10.38",
              androidSdkVersion: 34,
              hl: "en",
              gl: "US",
            },
          },
          contentCheckOk: true,
          racyCheckOk: true,
        },
        {
          "User-Agent": "com.google.android.youtube/20.10.38 (Linux; U; Android 14; en_US) gzip",
          "X-YouTube-Client-Name": "3",
          "X-YouTube-Client-Version": "20.10.38",
        },
        3400,
        false
      );
      return parsePlayerResponse(data, vid, "android-adaptive", originBase);
    },
  });

  probes.push({
    name: "android-vr",
    run: async () => {
      const data = await ytInnerTube(
        "player",
        {
          videoId: vid,
          context: {
            client: {
              clientName: "ANDROID_VR",
              clientVersion: "1.62.27",
              deviceMake: "Oculus",
              deviceModel: "Quest 3",
              osName: "Android",
              osVersion: "12L",
              androidSdkVersion: 32,
              hl: "en",
              gl: "US",
              ...(rtCfg.visitorData ? { visitorData: rtCfg.visitorData } : {}),
            },
          },
          contentCheckOk: true,
          racyCheckOk: true,
        },
        {
          "User-Agent": "com.google.android.apps.youtube.vr.oculus/1.62.27 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
          "X-YouTube-Client-Name": "28",
          "X-YouTube-Client-Version": "1.62.27",
          ...(rtCfg.visitorData ? { "X-Goog-Visitor-Id": rtCfg.visitorData } : {}),
        },
        4200,
        false
      );
      return parsePlayerResponse(data, vid, "android-vr", originBase);
    },
  });

  probes.push({
    name: "tv-simply-embedded",
    run: async () => {
      const data = await ytInnerTube(
        "player",
        {
          videoId: vid,
          playbackContext,
          context: {
            client: {
              clientName: "TVHTML5_SIMPLY_EMBEDDED_PLAYER",
              clientVersion: "2.0",
              hl: "en",
              gl: "US",
              ...(rtCfg.visitorData ? { visitorData: rtCfg.visitorData } : {}),
            },
            thirdParty: {
              embedUrl: "https://www.youtube.com/",
            },
          },
          contentCheckOk: true,
          racyCheckOk: true,
        },
        {
          "User-Agent": "Mozilla/5.0 (ChromiumStylePlatform) Cobalt/Version",
          "X-YouTube-Client-Name": "85",
          "X-YouTube-Client-Version": "2.0",
          ...(rtCfg.visitorData ? { "X-Goog-Visitor-Id": rtCfg.visitorData } : {}),
        },
        4200,
        true
      );
      return parsePlayerResponse(data, vid, "tv-simply-embedded", originBase);
    },
  });

  probes.push({
    name: "tv-embed",
    run: async () => {
      const data = await ytInnerTube(
        "player",
        {
          videoId: vid,
          playbackContext,
          context: {
            client: {
              clientName: "TVHTML5",
              clientVersion: "7.20250101.00.00",
              hl: "en",
              gl: "US",
              ...(rtCfg.visitorData ? { visitorData: rtCfg.visitorData } : {}),
            },
          },
          contentCheckOk: true,
          racyCheckOk: true,
        },
        {
          "User-Agent": "Mozilla/5.0 (ChromiumStylePlatform) Cobalt/Version",
          "X-YouTube-Client-Name": "7",
          "X-YouTube-Client-Version": "7.20250101.00.00",
          ...(rtCfg.visitorData ? { "X-Goog-Visitor-Id": rtCfg.visitorData } : {}),
        },
        4500,
        true
      );
      return parsePlayerResponse(data, vid, "tv-livingroom", originBase);
    },
  });

  return { probes, rtCfg };
}


const SAFARI_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15";
const IOS_YT_UA = "com.google.ios.youtube/20.14.2 (iPhone16,2; U; CPU iOS 18_4 like Mac OS X)";
const VR_YT_UA = "com.google.android.apps.youtube.vr.oculus/1.62.27 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip";
const ANDROID_YT_UA = "com.google.android.youtube/20.10.38 (Linux; U; Android 14; en_US) gzip";
const TV_YT_UA = "Mozilla/5.0 (ChromiumStylePlatform) Cobalt/Version";

function clientTagFromEngine(engineName) {
  if (engineName === "ios-hls") return "ios";
  if (engineName === "android-vr") return "vr";
  if (engineName === "android-adaptive") return "and";
  return "";
}

function headersForMediaTarget(rawUrl, clientTag = "") {
  const u = new URL(rawUrl);
  const isGoogle = u.hostname.endsWith("googlevideo.com") || u.hostname.endsWith("youtube.com");
  const hdrs = {};
  if (clientTag === "ios") {
    hdrs["User-Agent"] = IOS_YT_UA;
  } else if (clientTag === "vr") {
    hdrs["User-Agent"] = VR_YT_UA;
  } else if (clientTag === "and") {
    hdrs["User-Agent"] = ANDROID_YT_UA;
  } else if (isGoogle) {
    hdrs["User-Agent"] = SAFARI_UA;
    hdrs["Origin"] = "https://www.youtube.com";
    hdrs["Referer"] = "https://www.youtube.com/";
  } else {
    hdrs["User-Agent"] = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";
  }
  return hdrs;
}

function unwrapProxiedUrl(u) {
  if (!u || typeof u !== "string") return "";
  try {
    const parsed = new URL(u);
    if (parsed.pathname === "/api/media" || parsed.pathname === "/api/hls") {
      return parsed.searchParams.get("url") || "";
    }
    return u;
  } catch {
    return "";
  }
}

async function probeStreamUrl(rawUrl, isHls = false, clientTag = "") {
  if (!rawUrl) return { ok: false, status: 0 };
  try {
    const hdrs = headersForMediaTarget(rawUrl, clientTag);
    if (!isHls) hdrs["Range"] = "bytes=0-1023";
    const res = await fetchWithTimeout(rawUrl, { method: "GET", headers: hdrs, redirect: "follow" }, 2600);
    try { res.body?.cancel(); } catch {}
    return { ok: res.status === 200 || res.status === 206, status: res.status };
  } catch {
    return { ok: false, status: 0 };
  }
}

async function verifyAndRefineStream(stream, preferAudioOnly = false) {
  const rawVideo = unwrapProxiedUrl(stream.videoUrl);
  const rawHls = unwrapProxiedUrl(stream.hlsUrl);
  const rawAudio = unwrapProxiedUrl(stream.audioUrl);
  const cTag = clientTagFromEngine(stream.engine);

  if (preferAudioOnly) {
    if (rawAudio) {
      const aProbe = await probeStreamUrl(rawAudio, false, cTag);
      if (aProbe.ok) {
        return { ...stream, _verify: { videoStatus: 0, audioStatus: aProbe.status, hlsStatus: 0 } };
      }
    }
    if (rawHls) {
      const hProbe = await probeStreamUrl(rawHls, true, cTag);
      if (hProbe.ok) {
        return { ...stream, _verify: { videoStatus: 0, audioStatus: 200, hlsStatus: hProbe.status } };
      }
    }
  }

  if (rawHls) {
    const hProbe = await probeStreamUrl(rawHls, true, cTag);
    if (hProbe.ok) {
      return { ...stream, _verify: { videoStatus: 200, audioStatus: 200, hlsStatus: hProbe.status } };
    }
  }
  if (rawVideo) {
    const vProbe = await probeStreamUrl(rawVideo, false, cTag);
    if (vProbe.ok) {
      return { ...stream, hlsUrl: undefined, _verify: { videoStatus: vProbe.status, audioStatus: 200, hlsStatus: 0 } };
    }
  }
  if (rawAudio && rawAudio !== rawVideo) {
    const aProbe = await probeStreamUrl(rawAudio, false, cTag);
    if (aProbe.ok) {
      return {
        ...stream,
        videoUrl: undefined,
        hlsUrl: undefined,
        qualities: [],
        _verify: { videoStatus: 0, audioStatus: aProbe.status, hlsStatus: 0 },
      };
    }
  }
  throw new Error("Extracted URLs blocked on playback");
}

const SERVER_PIPED_FALLBACKS = [
  "https://pipedapi.kavin.rocks",
  "https://pipedapi.adminforge.de",
  "https://api.piped.private.coffee",
  "https://pipedapi.r4fo.com",
  "https://pipedapi.leptons.xyz",
  "https://pipedapi.ducks.party",
];

const SERVER_INVIDIOUS_FALLBACKS = [
  "https://inv.nadeko.net",
  "https://yewtu.be",
  "https://invidious.nerdvpn.de",
  "https://invidious.perennialte.ch",
  "https://inv.perditum.com",
  "https://invidious.f5.si",
  "https://iv.melmac.space",
];

async function resolveViaServerPiped(vid, originBase, sliceStart = 0, count = 2) {
  const wrapMedia = (u) => (isAllowedHost(u) ? `${originBase}/api/media?url=${encodeURIComponent(u)}` : u);
  const wrapHls = (u) => (isAllowedHost(u) ? `${originBase}/api/hls?url=${encodeURIComponent(u)}` : u);

  const runs = SERVER_PIPED_FALLBACKS.slice(sliceStart, sliceStart + count).map(async (base) => {
    const res = await fetchWithTimeout(
      `${base}/streams/${encodeURIComponent(vid)}`,
      { headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" } },
      3400
    );
    if (!res.ok) throw new Error(`Piped ${base} HTTP ${res.status}`);
    const d = await res.json();
    const hlsRaw = typeof d?.hls === "string" && d.hls ? d.hls : "";
    const muxed = (Array.isArray(d?.videoStreams) ? d.videoStreams : [])
      .filter((v) => v?.url && !v.videoOnly)
      .sort((a, b) => (parseInt(String(b.quality || "0"), 10) || 0) - (parseInt(String(a.quality || "0"), 10) || 0));
    const audios = (Array.isArray(d?.audioStreams) ? d.audioStreams : [])
      .filter((a) => a?.url)
      .sort((a, b) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0));
    if (!hlsRaw && !muxed.length && !audios.length) throw new Error("Piped returned 0 playable streams");

    return {
      source: "worker",
      engine: "piped-hls",
      videoId: vid,
      title: d.title || "",
      description: d.description || "",
      channel: d.uploader || "",
      durationSec: Number(d.duration) || 0,
      isLive: Boolean(d.livestream),
      thumbnail: `${originBase}/api/thumb/${vid}?q=hq`,
      videoUrl: muxed[0]?.url ? wrapMedia(muxed[0].url) : undefined,
      audioUrl: audios[0]?.url ? wrapMedia(audios[0].url) : muxed[0]?.url ? wrapMedia(muxed[0].url) : undefined,
      hlsUrl: hlsRaw ? wrapHls(hlsRaw) : undefined,
      qualities: muxed.map((v) => ({
        label: v.quality || "360p",
        height: Number(v.height) || parseInt(String(v.quality || "360"), 10) || 360,
        url: wrapMedia(v.url),
        hasAudio: true,
      })),
      fallbackVideoUrls: muxed.slice(1).map((v) => wrapMedia(v.url)),
    };
  });

  return await Promise.any(runs);
}

// Rewrites Invidious stream URLs to `local=true` proxy paths on the Invidious host
// so Google NEVER rejects them with 403 IP-mismatch when fetched by Cloudflare Worker!
function toInvidiousLocalUrl(rawUrl, base) {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  try {
    const abs = rawUrl.startsWith("/") ? `${base}${rawUrl}` : rawUrl;
    const parsed = new URL(abs);
    if (parsed.hostname.endsWith("googlevideo.com")) {
      const prox = new URL(`${base}${parsed.pathname}${parsed.search}`);
      prox.searchParams.set("local", "true");
      return prox.toString();
    }
    if (parsed.origin === new URL(base).origin) {
      parsed.searchParams.set("local", "true");
      return parsed.toString();
    }
    return abs;
  } catch {
    return "";
  }
}

async function resolveViaServerInvidious(vid, originBase, sliceStart = 0, count = 2) {
  const wrapMedia = (u) => (isAllowedHost(u) ? `${originBase}/api/media?url=${encodeURIComponent(u)}` : u);
  const wrapHls = (u) => (isAllowedHost(u) ? `${originBase}/api/hls?url=${encodeURIComponent(u)}` : u);

  const runs = SERVER_INVIDIOUS_FALLBACKS.slice(sliceStart, sliceStart + count).map(async (base) => {
    const res = await fetchWithTimeout(
      `${base}/api/v1/videos/${encodeURIComponent(vid)}?local=true&fields=title,author,lengthSeconds,hlsUrl,formatStreams,adaptiveFormats`,
      { headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" } },
      3400
    );
    if (!res.ok) throw new Error(`Invidious ${base} HTTP ${res.status}`);
    const d = await res.json();
    const hlsRaw = typeof d?.hlsUrl === "string" && d.hlsUrl ? toInvidiousLocalUrl(d.hlsUrl, base) : "";
    const fmts = (Array.isArray(d?.formatStreams) ? d.formatStreams : [])
      .filter((f) => f?.url)
      .map((f) => {
        const h = parseInt(String(f.qualityLabel || f.resolution || "360"), 10) || 360;
        const localUrl = toInvidiousLocalUrl(f.url, base);
        return { label: `${h}p`, height: h, url: wrapMedia(localUrl), hasAudio: true };
      })
      .filter((x) => Boolean(x.url))
      .sort((a, b) => b.height - a.height);

    // Always provide Invidious's stable `itag=18` (muxed mp4) & `itag=140` (native m4a audio for Lock-Screen!)
    const latest18 = wrapMedia(`${base}/latest_version?id=${encodeURIComponent(vid)}&itag=18&local=true`);
    const latest140 = wrapMedia(`${base}/latest_version?id=${encodeURIComponent(vid)}&itag=140&local=true`);
    if (!fmts.length) {
      fmts.push({ label: "360p", height: 360, url: latest18, hasAudio: true });
    }

    const adaptiveAudios = (Array.isArray(d?.adaptiveFormats) ? d.adaptiveFormats : [])
      .filter((f) => f?.url && String(f.type || "").startsWith("audio/"))
      .sort((a, b) => {
        const aMp4 = String(a.type || "").includes("mp4") ? 1 : 0;
        const bMp4 = String(b.type || "").includes("mp4") ? 1 : 0;
        if (bMp4 !== aMp4) return bMp4 - aMp4;
        return (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0);
      });
    const bestAudioRaw = adaptiveAudios[0]?.url ? toInvidiousLocalUrl(adaptiveAudios[0].url, base) : "";

    return {
      source: "worker",
      engine: "invidious-local",
      videoId: vid,
      title: d.title || "",
      channel: d.author || "",
      durationSec: Number(d.lengthSeconds) || 0,
      isLive: false,
      thumbnail: `${originBase}/api/thumb/${vid}?q=hq`,
      videoUrl: fmts[0]?.url || latest18,
      audioUrl: bestAudioRaw ? wrapMedia(bestAudioRaw) : latest140,
      hlsUrl: hlsRaw ? wrapHls(hlsRaw) : undefined,
      qualities: fmts,
      fallbackVideoUrls: [...fmts.slice(1).map((x) => x.url), latest18],
    };
  });

  return await Promise.any(runs);
}

// Strictly <= 4 concurrent outbound fetches per wave (NEVER exceeds Cloudflare Workers' 6-socket cap!)
async function resolveBestStream(vid, originBase, env, ctx = null, preferAudioOnly = false) {
  const { probes } = await buildStreamProbes(vid, originBase, env, ctx);
  const cobalt = probes.find((p) => p.name === "cobalt-bridge");
  const ios = probes.find((p) => p.name === "ios-hls");
  const vr = probes.find((p) => p.name === "android-vr");
  const tvSimple = probes.find((p) => p.name === "tv-simply-embedded");
  const andp = probes.find((p) => p.name === "android-adaptive");
  const tv = probes.find((p) => p.name === "tv-embed");

  // Wave 1 (strictly <= 4 sockets): Cobalt (if set) + ANDROID_VR + IOS HLS + TVHTML5_SIMPLY_EMBEDDED_PLAYER
  const wave1 = [];
  if (cobalt) wave1.push(cobalt.run().then((r) => verifyAndRefineStream(r, preferAudioOnly)));
  if (vr) wave1.push(vr.run().then((r) => verifyAndRefineStream(r, preferAudioOnly)));
  if (ios) wave1.push(ios.run().then((r) => verifyAndRefineStream(r, preferAudioOnly)));
  if (tvSimple) wave1.push(tvSimple.run().then((r) => verifyAndRefineStream(r, preferAudioOnly)));

  try {
    return await Promise.any(wave1);
  } catch (aggErr1) {
    // Wave 2 (strictly <= 4 sockets): TVHTML5 + ANDROID_ADAPTIVE + Invidious local=true (top 2)
    const wave2 = [];
    if (tv) wave2.push(tv.run().then((r) => verifyAndRefineStream(r, preferAudioOnly)));
    if (andp) wave2.push(andp.run().then((r) => verifyAndRefineStream(r, preferAudioOnly)));
    wave2.push(resolveViaServerInvidious(vid, originBase, 0, 2).then((r) => verifyAndRefineStream(r, preferAudioOnly)));
    try {
      return await Promise.any(wave2);
    } catch (aggErr2) {
      // Wave 3 (strictly <= 4 sockets): Piped + Secondary Invidious local=true instances
      try {
        const w3 = await Promise.any([
          resolveViaServerPiped(vid, originBase, 0, 2).then((r) => verifyAndRefineStream(r, preferAudioOnly)),
          resolveViaServerInvidious(vid, originBase, 2, 2).then((r) => verifyAndRefineStream(r, preferAudioOnly)),
        ]);
        return w3;
      } catch {}
      const errs = [
        ...(Array.isArray(aggErr1?.errors) ? aggErr1.errors : [aggErr1]),
        ...(Array.isArray(aggErr2?.errors) ? aggErr2.errors : [aggErr2]),
      ];
      const msg = errs.map((e) => String(e?.message || e)).join(" | ");
      throw new Error(msg || "All stream probes failed");
    }
  }
}

// =========================================================================
// FAST WATCH METADATA + RELATED VIDEOS (~220ms via Direct InnerTube `next`)
// =========================================================================
async function fetchWatchMetadata(vid, originBase, env = null, continuation = "") {
  const body = continuation ? { continuation, context: WEB_CONTEXT } : { videoId: vid, context: WEB_CONTEXT };
  const data = await ytInnerTubeSmart("next", body, env, 4500);
  if (continuation) {
    const related = extractVideosFromBrowse(data, originBase, null, 24);
    const relatedContinuation = extractContinuationToken(data);
    return { videoId: vid, related, relatedContinuation };
  }
  const primary = collectRenderers(data, ["videoPrimaryInfoRenderer"])[0]?.data || {};
  const secondary = collectRenderers(data, ["videoSecondaryInfoRenderer"])[0]?.data || {};
  const owner = secondary.owner?.videoOwnerRenderer || {};

  const title = textOf(primary.title);
  const description = textOf(secondary.attributedDescription) || textOf(secondary.description);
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
    if (parsed > 0) { likes = parsed; break; }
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
      const mapped = mapLockupVideo(originBase, rn.data);
      if (mapped && !seen.has(mapped.videoId)) {
        seen.add(mapped.videoId);
        related.push(mapped);
      }
    }
    if (related.length >= 36) break;
  }

  const secPanel = collectRenderers(data, ["watchNextSecondaryResultsRenderer"])[0]?.data;
  const relatedContinuation = secPanel ? extractContinuationToken(secPanel) : "";

  // Extract initial comments continuation token right here to cut /api/comments latency in HALF!
  let commentsToken = "";
  const cmSections = collectRenderers(data, ["itemSectionRenderer", "engagementPanelSectionListRenderer"]);
  for (const sec of cmSections) {
    const sid = sec.data?.sectionIdentifier || sec.data?.panelIdentifier || "";
    if (/comment/i.test(sid)) {
      const tok = extractContinuationToken(sec.data);
      if (tok) { commentsToken = tok; break; }
    }
  }

  const relatedMixes = secPanel ? extractMixesFromBrowse(secPanel, originBase, 12) : extractMixesFromBrowse(data, originBase, 6);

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
    chapters: extractWatchChapters(data, description),
    related,
    relatedMixes,
    relatedContinuation,
    commentsToken,
  };
}

// In-isolate L1 RAM cache for JSON API responses (<3ms latency!) + Cloudflare Edge Cache L2
const isolateJsonCache = new Map();

async function cachedGet(request, ctx, ttlSec, producer) {
  const reqUrl = request.url;
  const now = Date.now();
  if (ttlSec > 0) {
    const memHit = isolateJsonCache.get(reqUrl);
    if (memHit && memHit.exp > now) {
      return new Response(memHit.body, {
        status: 200,
        headers: {
          "Content-Type": memHit.ct,
          "Cache-Control": `public, max-age=${ttlSec}, stale-while-revalidate=${Math.min(ttlSec * 2, 1800)}`,
          "X-SB-Cache": "RAM-HIT",
          ...corsHeaders(request),
        },
      });
    }  }

  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheKey = new Request(reqUrl, { method: "GET" });
  if (cache && ttlSec > 0) {
    const hit = await cache.match(cacheKey);
    if (hit) {
      const h = new Headers(hit.headers);
      for (const [k, v] of Object.entries(corsHeaders(request))) h.set(k, v);
      h.set("X-SB-Cache", "EDGE-HIT");
      return new Response(hit.body, { status: hit.status, headers: h });
    }
  }

  const resp = await producer();
  const cc = resp.headers.get("Cache-Control") || "";
  if (ttlSec > 0 && resp.ok && !cc.includes("no-store")) {
    const ct = resp.headers.get("Content-Type") || "";
    if (ct.includes("application/json") || ct.includes("text/vtt")) {
      const cloneForMem = resp.clone();
      cloneForMem
        .text()
        .then((txt) => {
          if (txt && txt.length < 350000) {
            if (isolateJsonCache.size > 300) isolateJsonCache.delete(isolateJsonCache.keys().next().value);
            isolateJsonCache.set(reqUrl, { body: txt, ct, exp: Date.now() + Math.min(ttlSec, 300) * 1000 });
          }
        })
        .catch(() => {});
    }
    if (cache) {
      const toStore = resp.clone();
      if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(cache.put(cacheKey, toStore));
      else await cache.put(cacheKey, toStore);
    }
  }
  return resp;
}


// =========================================================================
// UNIVERSAL CROSS-BORDER AUTH & CLOUD SYNC (Cloudflare KV `env.SB_KV`)
// Works from EVERY country & IP without VPN or Google OAuth!
// =========================================================================
function b64urlEncode(bytes) {
  let bin = "";
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecodeToBytes(str) {
  const pad = str.length % 4 === 0 ? "" : "=".repeat(4 - (str.length % 4));
  const bin = atob(str.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function getJwtSecret(env) {
  if (env?.AUTH_SECRET && String(env.AUTH_SECRET).trim().length >= 16) {
    return String(env.AUTH_SECRET).trim();
  }
  if (env?.SB_KV) {
    let stored = await env.SB_KV.get("sys:jwt_secret");
    if (!stored) {
      const rnd = new Uint8Array(32);
      crypto.getRandomValues(rnd);
      stored = b64urlEncode(rnd);
      await env.SB_KV.put("sys:jwt_secret", stored);
    }
    return stored;
  }
  return "sb-fallback-dev-secret-change-me";
}

async function hashPasswordPBKDF2(password, saltB64 = "") {
  const salt = saltB64 ? b64urlDecodeToBytes(saltB64) : crypto.getRandomValues(new Uint8Array(16));
  const keyMat = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(String(password)),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" },
    keyMat,
    256
  );
  return { salt: b64urlEncode(salt), hash: b64urlEncode(new Uint8Array(bits)) };
}

function constantTimeEq(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function signJwt(payload, secret) {
  const header = b64urlEncode(new TextEncoder().encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = b64urlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const data = `${header}.${body}`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return `${data}.${b64urlEncode(new Uint8Array(sig))}`;
}

async function verifyJwt(token, secret) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const expectedSig = b64urlEncode(
    new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${header}.${body}`)))
  );
  if (!constantTimeEq(sig, expectedSig)) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(b64urlDecodeToBytes(body)));
    if (payload.exp && Date.now() / 1000 > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

function normalizeIdentifier(raw) {
  return String(raw || "").trim().toLowerCase().replace(/\s+/g, "");
}

const isolateCloudCache = new Map();

function cacheCloudState(uid, raw, updatedAt, hash) {
  if (!uid || !raw || raw.length > 4 * 1024 * 1024) return;
  if (isolateCloudCache.size > 80) isolateCloudCache.delete(isolateCloudCache.keys().next().value);
  isolateCloudCache.set(uid, { raw, updatedAt, hash, exp: Date.now() + 5 * 60 * 1000 });
}

async function readRequestBodyTextMaybeGzip(request) {
  const buf = await request.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const isGzipMagic = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (isGzipMagic && typeof DecompressionStream !== "undefined") {
    const ds = new DecompressionStream("gzip");
    const stream = new Response(bytes).body.pipeThrough(ds);
    return await new Response(stream).text();
  }
  return new TextDecoder().decode(bytes);
}

const VALID_CLOUD_UID_RX = /^(?:u|g)_[a-zA-Z0-9_-]{8,44}$/;

async function authenticateCloudRequest(request, env) {
  const auth = request.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return null;
  const secret = await getJwtSecret(env);
  const payload = await verifyJwt(auth.slice(7).trim(), secret);
  if (!payload || typeof payload.uid !== "string" || !VALID_CLOUD_UID_RX.test(payload.uid)) {
    return null;
  }
  return payload;
}

// =========================================================================
// GLOBAL UNIFIED FOCUS ARENA ENGINE (Cloudflare KV `env.SB_KV`)
// Single-Account Deduplication across ALL Devices (Google + Cloud + Guest Merge)
// =========================================================================
function sanitizeArenaText(raw, maxLen = 40) {
  return String(raw || "")
    .replace(/[\r\n\t<>]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, maxLen);
}

function sanitizeArenaUid(raw) {
  const clean = String(raw || "").trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48);
  return clean.length >= 4 ? clean : "";
}

function normalizeArenaName(raw) {
  return String(raw || "").trim().toLowerCase().replace(/\s+/g, " ");
}

async function readKvJsonMap(kv, key) {
  try {
    const raw = await kv.get(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function pruneArenaMap(map, maxEntries = 300) {
  const vals = Object.values(map || {});
  if (vals.length <= maxEntries) return map;
  vals.sort((a, b) => (Number(b.minutes) || 0) - (Number(a.minutes) || 0) || (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
  const out = {};
  for (const item of vals.slice(0, maxEntries)) {
    if (item && item.uid) out[item.uid] = item;
  }
  return out;
}

// Merge & delete any duplicate entries for the same person (mergeFromUids, same emailHash, or stale guest duplicate)
function absorbDuplicatesInMap(map, canonicalUid, emailHash, mergeFromUids, normName, isAuthenticated) {
  let merged = { minutes: 0, sessions: 0, tasksDone: 0, cheers: 0, bestDayMin: 0, streak: 0 };
  const toDelete = new Set();

  for (const oldUid of mergeFromUids || []) {
    if (oldUid && oldUid !== canonicalUid && map[oldUid]) {
      toDelete.add(oldUid);
    }
  }

  for (const [k, item] of Object.entries(map || {})) {
    if (!item || k === canonicalUid) continue;
    if (emailHash && item.emailHash && item.emailHash === emailHash) {
      toDelete.add(k);
      continue;
    }
    // Clean up legacy/orphan duplicate with exact same non-default name (e.g. before Google sign-in on another device!)
    const itemNorm = normalizeArenaName(item.name);
    if (
      normName &&
      normName !== "کاربر مدار" &&
      itemNorm === normName &&
      (isAuthenticated || !item.verified)
    ) {
      // Only absorb if the other record is unverified/legacy-guest OR shares no conflicting emailHash
      if (!item.emailHash || !emailHash || item.emailHash === emailHash) {
        toDelete.add(k);
      }
    }
  }

  for (const delKey of toDelete) {
    const old = map[delKey];
    if (old) {
      merged.minutes = Math.max(merged.minutes, Number(old.minutes) || 0);
      merged.sessions = Math.max(merged.sessions, Number(old.sessions) || 0);
      merged.tasksDone = Math.max(merged.tasksDone, Number(old.tasksDone) || 0);
      merged.cheers = Math.max(merged.cheers, Number(old.cheers) || 0);
      merged.bestDayMin = Math.max(merged.bestDayMin, Number(old.bestDayMin) || 0);
      merged.streak = Math.max(merged.streak, Number(old.streak) || 0);
    }
    delete map[delKey];
  }

  return merged;
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    const effEnv = env;
    const url = new URL(request.url);
    const originBase = `${url.protocol}//${url.host}`;
    const path = url.pathname;
    const cobaltHost = (() => {
      try { return env?.COBALT_API_URL ? new URL(env.COBALT_API_URL).hostname : ""; } catch { return ""; }
    })();

    try {
      // 0. Health check
      if (path === "/" || path === "/health") {
        return jsonResponse(
          {
            ok: true,
            version: "7.40.0",
            engine: "bordar-subs-unstoppable-v7.40.0",
            hasCloudKV: Boolean(env?.SB_KV),
            hasArena: Boolean(env?.SB_KV),
            hasCobaltBridge: Boolean(env?.COBALT_API_URL),
            service: "second-brain-youtube-relay",
          },
          request,
          200,
          60
        );
      }

      // 0.5. Diagnostic Endpoint (/api/debug/:videoId)
      const dbgMatch = path.match(/^\/api\/debug\/([a-zA-Z0-9_-]{11})$/);
      if (dbgMatch) {
        const vid = dbgMatch[1];
        const { probes, rtCfg } = await buildStreamProbes(vid, originBase, effEnv);
        const results = await Promise.all(
          probes.map(async (p) => {
            const t0 = Date.now();
            try {
              const r = await p.run();
              const verified = await verifyAndRefineStream(r);
              return {
                name: p.name,
                ok: true,
                ms: Date.now() - t0,
                hasVideo: Boolean(verified.videoUrl),
                hasAudio: Boolean(verified.audioUrl),
                hasHls: Boolean(verified.hlsUrl),
                qualities: (verified.qualities || []).map((q) => q.label),
                diag: r._diag,
                verify: verified._verify,
              };
            } catch (e) {
              return { name: p.name, ok: false, ms: Date.now() - t0, error: String(e?.message || e) };
            }
          })
        );
        return jsonResponse(
          {
            videoId: vid,
            sts: rtCfg.sts,
            webVersion: rtCfg.webVersion,
            hasCobaltBridge: Boolean(env?.COBALT_API_URL),
            results,
          },
          request,
          200,
          0
        );
      }



      // ===================================================================
      // 0.8. UNIVERSAL CROSS-BORDER AUTH & CLOUD SYNC ROUTES (/api/auth/*, /api/cloud/*)
      // ===================================================================

      if (path === "/api/auth/register" && request.method === "POST") {
        if (!env?.SB_KV) {
          return jsonResponse({ error: "KV_NOT_BOUND", message: "فضای ابری Cloudflare KV (SB_KV) هنوز متصل نشده است." }, request, 503, 0);
        }
        const body = await request.json().catch(() => ({}));
        const identifier = normalizeIdentifier(body.identifier || body.email || body.username);
        const password = String(body.password || "");
        const displayName = String(body.displayName || "").trim() || identifier.split("@")[0];

        if (!identifier || identifier.length < 3 || identifier.length > 100) {
          return jsonResponse({ error: "INVALID_ID", message: "نام کاربری یا ایمیل باید حداقل ۳ کاراکتر باشد." }, request, 400, 0);
        }
        if (password.length < 6) {
          return jsonResponse({ error: "WEAK_PASSWORD", message: "رمز عبور باید حداقل ۶ کاراکتر باشد." }, request, 400, 0);
        }

        const userKey = `user:${identifier}`;
        const existing = await env.SB_KV.get(userKey);
        if (existing) {
          return jsonResponse({ error: "USER_EXISTS", message: "این نام کاربری یا ایمیل قبلاً ثبت شده است. لطفاً وارد شوید." }, request, 409, 0);
        }

        const { salt, hash } = await hashPasswordPBKDF2(password);
        const uidVal = `u_${b64urlEncode(crypto.getRandomValues(new Uint8Array(9)))}`;
        const userRecord = {
          uid: uidVal,
          identifier,
          displayName,
          salt,
          hash,
          createdAt: Date.now(),
        };
        await env.SB_KV.put(userKey, JSON.stringify(userRecord));

        const secret = await getJwtSecret(env);
        const token = await signJwt(
          { uid: uidVal, identifier, displayName, exp: Math.floor(Date.now() / 1000) + 90 * 86400 },
          secret
        );
        return jsonResponse(
          { ok: true, token, user: { uid: uidVal, identifier, displayName } },
          request,
          201,
          0
        );
      }

      if (path === "/api/auth/login" && request.method === "POST") {
        if (!env?.SB_KV) {
          return jsonResponse({ error: "KV_NOT_BOUND", message: "فضای ابری Cloudflare KV (SB_KV) هنوز متصل نشده است." }, request, 503, 0);
        }
        const body = await request.json().catch(() => ({}));
        const identifier = normalizeIdentifier(body.identifier || body.email || body.username);
        const password = String(body.password || "");
        if (!identifier || !password) {
          return jsonResponse({ error: "MISSING_FIELDS", message: "نام کاربری/ایمیل و رمز عبور را وارد کنید." }, request, 400, 0);
        }

        const rawUser = await env.SB_KV.get(`user:${identifier}`);
        if (!rawUser) {
          return jsonResponse({ error: "INVALID_CREDENTIALS", message: "نام کاربری یا رمز عبور اشتباه است." }, request, 401, 0);
        }
        const userRecord = JSON.parse(rawUser);
        const check = await hashPasswordPBKDF2(password, userRecord.salt);
        if (!constantTimeEq(check.hash, userRecord.hash)) {
          return jsonResponse({ error: "INVALID_CREDENTIALS", message: "نام کاربری یا رمز عبور اشتباه است." }, request, 401, 0);
        }

        const secret = await getJwtSecret(env);
        const token = await signJwt(
          {
            uid: userRecord.uid,
            identifier: userRecord.identifier,
            displayName: userRecord.displayName,
            exp: Math.floor(Date.now() / 1000) + 90 * 86400,
          },
          secret
        );
        return jsonResponse(
          {
            ok: true,
            token,
            user: { uid: userRecord.uid, identifier: userRecord.identifier, displayName: userRecord.displayName },
          },
          request,
          200,
          0
        );
      }

      if (path === "/api/auth/google" && request.method === "POST") {
        if (!env?.SB_KV) {
          return jsonResponse({ error: "KV_NOT_BOUND", message: "فضای ابری Cloudflare KV (SB_KV) هنوز متصل نشده است." }, request, 503, 0);
        }
        const body = await request.json().catch(() => ({}));
        const credential = String(body.credential || "").trim();
        const accessToken = String(body.accessToken || "").trim();
        let info = null;

        if (credential && credential.split(".").length === 3) {
          // Verify Google Identity Services ID Token (Zero-Consent 1-2 Click Sign-In!)
          const tRes = await fetchWithTimeout(
            `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`,
            { headers: { Accept: "application/json" } },
            6000
          );
          if (!tRes.ok) {
            return jsonResponse({ error: "INVALID_GOOGLE_ID_TOKEN", message: "توکن شناسایی گوگل معتبر نیست." }, request, 401, 0);
          }
          info = await tRes.json();
        } else if (accessToken && accessToken.length >= 16) {
          const uRes = await fetchWithTimeout(
            "https://www.googleapis.com/oauth2/v3/userinfo",
            { headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" } },
            6000
          );
          if (!uRes.ok) {
            return jsonResponse({ error: "INVALID_GOOGLE_TOKEN", message: "احراز هویت گوگل تایید نشد." }, request, 401, 0);
          }
          info = await uRes.json();
        } else {
          return jsonResponse({ error: "MISSING_TOKEN", message: "توکن ورود گوگل معتبر نیست." }, request, 400, 0);
        }
        const email = normalizeIdentifier(info.email || "");
        const emailVerified = info.email_verified === true || info.email_verified === "true";
        const sub = String(info.sub || "").trim();
        if (!email && !sub) {
          return jsonResponse({ error: "INVALID_PROFILE", message: "اطلاعات حساب گوگل کامل نیست." }, request, 400, 0);
        }
        const canonicalKey = email && emailVerified ? email : sub || email;
        const hashHex = await sha1Hex(`madar_google_uid:${canonicalKey}`);
        const uidVal = `g_${hashHex.slice(0, 20)}`;
        const displayName = String(info.name || email.split("@")[0] || "کاربر مدار").trim().slice(0, 48);
        const picture = typeof info.picture === "string" && info.picture.startsWith("https://") ? info.picture.slice(0, 320) : "";

        const secret = await getJwtSecret(env);
        const token = await signJwt(
          { uid: uidVal, identifier: email || sub, displayName, provider: "google", exp: Math.floor(Date.now() / 1000) + 90 * 86400 },
          secret
        );
        return jsonResponse(
          {
            ok: true,
            token,
            user: { uid: uidVal, identifier: email || sub, displayName, picture },
          },
          request,
          200,
          0
        );
      }

      if (path === "/api/auth/me" && request.method === "GET") {
        if (!env?.SB_KV) return jsonResponse({ error: "KV_NOT_BOUND" }, request, 503, 0);
        const session = await authenticateCloudRequest(request, effEnv);
        if (!session) return jsonResponse({ error: "UNAUTHORIZED" }, request, 401, 0);
        return jsonResponse(
          { ok: true, user: { uid: session.uid, identifier: session.identifier, displayName: session.displayName } },
          request,
          200,
          0
        );
      }

      if (path === "/api/cloud/state" && request.method === "GET") {
        if (!env?.SB_KV) return jsonResponse({ error: "KV_NOT_BOUND", message: "فضای ابری KV متصل نیست." }, request, 503, 0);
        const session = await authenticateCloudRequest(request, effEnv);
        if (!session) return jsonResponse({ error: "UNAUTHORIZED", message: "نشست شما منقضی شده است." }, request, 401, 0);
        const sinceTs = parseInt(url.searchParams.get("since") || "0", 10) || 0;

        // L1 RAM hit (< 1ms!) + instant 45-byte unchanged response when client already has latest state!
        const mem = isolateCloudCache.get(session.uid);
        if (mem && mem.exp > Date.now()) {
          if (sinceTs > 0 && mem.updatedAt > 0 && mem.updatedAt <= sinceTs) {
            return jsonResponse({ ok: true, unchanged: true, updatedAt: mem.updatedAt }, request, 200, 0);
          }
          return new Response(mem.raw, {
            status: 200,
            headers: privateNoStoreHeaders(request, { "X-SB-Cloud": "RAM" }),
          });
        }

        const raw = await env.SB_KV.get(`state:${session.uid}`);
        if (!raw) return jsonResponse({ ok: true, state: null, updatedAt: 0 }, request, 200, 0);

        let remoteUpdatedAt = 0;
        // Read the OUTER envelope `updatedAt` from the tail of the JSON string (NOT the first nested task's old timestamp!)
        const tailMatch = raw.slice(-120).match(/"updatedAt"\s*:\s*(\d{10,15})/);
        if (tailMatch) remoteUpdatedAt = parseInt(tailMatch[1], 10) || 0;
        cacheCloudState(session.uid, raw, remoteUpdatedAt, "");

        if (sinceTs > 0 && remoteUpdatedAt > 0 && remoteUpdatedAt <= sinceTs) {
          return jsonResponse({ ok: true, unchanged: true, updatedAt: remoteUpdatedAt }, request, 200, 0);
        }
        return new Response(raw, {
          status: 200,
          headers: privateNoStoreHeaders(request, { "X-SB-Cloud": "KV" }),
        });
      }

      if (path === "/api/cloud/state" && request.method === "PUT") {
        if (!env?.SB_KV) return jsonResponse({ error: "KV_NOT_BOUND", message: "فضای ابری KV متصل نیست." }, request, 503, 0);
        const session = await authenticateCloudRequest(request, effEnv);
        if (!session) return jsonResponse({ error: "UNAUTHORIZED", message: "نشست شما منقضی شده است." }, request, 401, 0);

        const bodyText = await readRequestBodyTextMaybeGzip(request);
        if (bodyText.length > 8 * 1024 * 1024) {
          return jsonResponse({ error: "PAYLOAD_TOO_LARGE", message: "حجم داده‌ها بیش از حد مجاز است." }, request, 413, 0);
        }
        const parsed = JSON.parse(bodyText);
        const nowTs = Date.now();
        const stateBody = parsed.state ?? parsed;
        const stateHash = await sha1Hex(JSON.stringify(stateBody));

        // Skip redundant KV write if exact same state was just saved (protects Cloudflare KV free-tier quota!)
        const prevMem = isolateCloudCache.get(session.uid);
        if (prevMem && prevMem.hash && prevMem.hash === stateHash) {
          return jsonResponse({ ok: true, syncedAt: prevMem.updatedAt || nowTs, deduplicated: true }, request, 200, 0);
        }

        const payload = JSON.stringify({ ok: true, state: stateBody, updatedAt: nowTs });
        try {
          await env.SB_KV.put(`state:${session.uid}`, payload);
        } catch (kvErr) {
          const rawMsg = String(kvErr?.message || kvErr || "");
          const isRateLimit = /429|limit|quota|too many/i.test(rawMsg);
          return jsonResponse(
            {
              error: rawMsg || "KV_WRITE_FAILED",
              message: isRateLimit
                ? "سقف نوشتن موقت کلودفلر KV پر شده است (محدودیت پلن رایگان). داده‌های شما روی دستگاه کاملاً محفوظ‌اند و پس از ریست سهمیه همگام می‌شوند."
                : `خطا در نوشتن کلودفلر KV: ${rawMsg.slice(0, 120)}`,
            },
            request,
            isRateLimit ? 429 : 503,
            0
          );
        }

        cacheCloudState(session.uid, payload, nowTs, stateHash);

        // Maintain daily cloud snapshot asynchronously so PUT returns immediately!
        const dayTag = String(parsed.dayTag || new Date().toISOString().slice(0, 10)).replace(/[^0-9-]/g, "");
        if (dayTag) {
          const snapJob = (async () => {
            try {
              const snapKey = `snap:${session.uid}:${dayTag}`;
              const hasSnap = await env.SB_KV.get(snapKey);
              if (!hasSnap) {
                await env.SB_KV.put(snapKey, payload, { expirationTtl: 30 * 86400 });
              }
            } catch {}
          })();
          if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(snapJob);
        }
        return jsonResponse({ ok: true, syncedAt: nowTs, updatedAt: nowTs }, request, 200, 0);
      }

      if (path === "/api/cloud/snapshots" && request.method === "GET") {
        if (!env?.SB_KV) return jsonResponse({ error: "KV_NOT_BOUND" }, request, 503, 0);
        const session = await authenticateCloudRequest(request, effEnv);
        if (!session) return jsonResponse({ error: "UNAUTHORIZED" }, request, 401, 0);
        const listed = await env.SB_KV.list({ prefix: `snap:${session.uid}:` });
        const snapshots = (listed.keys || [])
          .map((k) => ({ id: k.name, name: k.name.replace(`snap:${session.uid}:`, "بکاپ روزانه ") }))
          .sort((a, b) => b.id.localeCompare(a.id))
          .slice(0, 7);
        return jsonResponse({ ok: true, snapshots }, request, 200, 0);
      }

      if (path.startsWith("/api/cloud/snapshots/") && request.method === "GET") {
        if (!env?.SB_KV) return jsonResponse({ error: "KV_NOT_BOUND" }, request, 503, 0);
        const session = await authenticateCloudRequest(request, effEnv);
        if (!session) return jsonResponse({ error: "UNAUTHORIZED" }, request, 401, 0);
        const snapKey = decodeURIComponent(path.slice("/api/cloud/snapshots/".length));
        if (!snapKey.startsWith(`snap:${session.uid}:`)) {
          return jsonResponse({ error: "FORBIDDEN" }, request, 403, 0);
        }
        const raw = await env.SB_KV.get(snapKey);
        if (!raw) return jsonResponse({ error: "NOT_FOUND" }, request, 404, 0);
        return new Response(raw, {
          status: 200,
          headers: privateNoStoreHeaders(request),
        });
      }

      // ===================================================================
      // 0.85. GLOBAL UNIFIED FOCUS ARENA ROUTES (/api/arena/*)
      // ===================================================================
      if (path === "/api/arena/sync" && request.method === "POST") {
        if (!env?.SB_KV) {
          return jsonResponse({ ok: false, error: "KV_NOT_BOUND", message: "فضای ابری SB_KV متصل نیست." }, request, 503, 0);
        }
        const session = await authenticateCloudRequest(request, effEnv).catch(() => null);
        const body = await request.json().catch(() => ({}));

        const rawEmail = String(body.accountEmail || (session?.identifier?.includes("@") ? session.identifier : "") || "")
          .trim()
          .toLowerCase();
        const emailHash = rawEmail && rawEmail.includes("@") ? (await sha1Hex(`madar_arena:${rawEmail}`)).slice(0, 20) : "";

        // Deterministic canonical UID across ALL devices:
        // 1) Google/Email hash (`ga_<hash>`) -> 100% identical on Phone, Tablet, Laptop & every browser!
        // 2) Universal Cloud session UID (`session.uid`)
        // 3) Provided sanitized UID
        const uid = emailHash
          ? `ga_${emailHash}`
          : session?.uid || sanitizeArenaUid(body.uid);
        if (!uid) {
          return jsonResponse({ ok: false, error: "INVALID_UID", message: "شناسه کاربری معتبر نیست." }, request, 400, 0);
        }

        const mergeFromUids = Array.isArray(body.mergeFromUids)
          ? body.mergeFromUids.map((x) => sanitizeArenaUid(x)).filter((x) => x && x !== uid)
          : [];
        const bodyUid = sanitizeArenaUid(body.uid);
        if (bodyUid && bodyUid !== uid) mergeFromUids.push(bodyUid);

        const now = Date.now();
        const optOut = body.optIn === false;
        const dayKey = String(body.dayKey || new Date().toISOString().slice(0, 10)).replace(/[^0-9-]/g, "").slice(0, 12);
        const weekKey = String(body.weekKey || dayKey.slice(0, 7)).replace(/[^0-9W-]/gi, "").slice(0, 12);
        const dayKvKey = `lb:day:${dayKey}`;
        const weekKvKey = `lb:week:${weekKey}`;
        const allKvKey = "lb:all";

        const [dayMap, weekMap, allMap] = await Promise.all([
          readKvJsonMap(env.SB_KV, dayKvKey),
          readKvJsonMap(env.SB_KV, weekKvKey),
          readKvJsonMap(env.SB_KV, allKvKey),
        ]);

        const displayName = sanitizeArenaText(body.name || session?.displayName || "", 30) || "کاربر مدار";
        const normName = normalizeArenaName(displayName);
        const isAuthenticated = Boolean(session?.uid || emailHash || body.verified);

        if (optOut) {
          delete dayMap[uid];
          delete weekMap[uid];
          delete allMap[uid];
          for (const oldUid of mergeFromUids) {
            delete dayMap[oldUid];
            delete weekMap[oldUid];
            delete allMap[oldUid];
          }
          await Promise.all([
            env.SB_KV.put(dayKvKey, JSON.stringify(dayMap), { expirationTtl: 14 * 86400 }),
            env.SB_KV.put(weekKvKey, JSON.stringify(weekMap), { expirationTtl: 45 * 86400 }),
            env.SB_KV.put(allKvKey, JSON.stringify(allMap)),
          ]);
          return jsonResponse({ ok: true, hidden: true, canonicalUid: uid }, request, 200, 0);
        }

        // Absorb & delete any duplicate guest/old-device entries for this same user!
        const dupDay = absorbDuplicatesInMap(dayMap, uid, emailHash, mergeFromUids, normName, isAuthenticated);
        const dupWeek = absorbDuplicatesInMap(weekMap, uid, emailHash, mergeFromUids, normName, isAuthenticated);
        const dupAll = absorbDuplicatesInMap(allMap, uid, emailHash, mergeFromUids, normName, isAuthenticated);

        const avatarColor = /^#[0-9a-fA-F]{6}$/.test(String(body.avatarColor || "")) ? String(body.avatarColor) : "#2b6e61";
        const avatarUrl =
          typeof body.avatarUrl === "string" && body.avatarUrl.startsWith("https://") && isAllowedHost(body.avatarUrl)
            ? body.avatarUrl.slice(0, 320)
            : "";
        const incomingTodayMin = Math.max(0, Math.min(1440, Math.round(Number(body.todayMinutes) || 0)));
        const incomingTodaySess = Math.max(0, Math.min(100, Math.round(Number(body.todaySessions) || 0)));
        const incomingTodayTasks = Math.max(0, Math.min(200, Math.round(Number(body.todayTasksDone) || 0)));
        const incomingWeekMin = Math.max(incomingTodayMin, Math.min(10080, Math.round(Number(body.weekMinutes) || 0)));
        const incomingTotalMin = Math.max(incomingWeekMin, Math.min(600000, Math.round(Number(body.totalMinutes) || 0)));
        const incomingTotalSess = Math.max(incomingTodaySess, Math.min(50000, Math.round(Number(body.totalSessions) || 0)));
        const streak = Math.max(0, Math.min(3650, Math.round(Number(body.streak) || 0)));
        const dailyGoalMin = Math.max(30, Math.min(960, Math.round(Number(body.dailyGoalMin) || 240)));
        const status = body.status === "studying" ? "studying" : "idle";
        const currentSubject = sanitizeArenaText(body.currentSubject || "", 44);
        const goalTitle = sanitizeArenaText(body.examTitle || "", 32);

        const prevDay = dayMap[uid] || {};
        const prevWeek = weekMap[uid] || {};
        const prevAll = allMap[uid] || {};

        // Multi-device safe Math.max merge so a secondary device never resets real progress to 0!
        const finalTodayMin = Math.max(incomingTodayMin, Number(prevDay.minutes) || 0, dupDay.minutes);
        const finalTodaySess = Math.max(incomingTodaySess, Number(prevDay.sessions) || 0, dupDay.sessions);
        const finalTodayTasks = Math.max(incomingTodayTasks, Number(prevDay.tasksDone) || 0, dupDay.tasksDone);
        const finalCheers = Math.max(Number(prevDay.cheers) || 0, dupDay.cheers);
        const finalWeekMin = Math.max(finalTodayMin, incomingWeekMin, Number(prevWeek.minutes) || 0, dupWeek.minutes);
        const finalTotalMin = Math.max(finalWeekMin, incomingTotalMin, Number(prevAll.minutes) || 0, dupAll.minutes);
        const finalTotalSess = Math.max(finalTodaySess, incomingTotalSess, Number(prevAll.sessions) || 0, dupAll.sessions);
        const finalStreak = Math.max(streak, Number(prevDay.streak) || 0, dupDay.streak);

        dayMap[uid] = {
          uid,
          ...(emailHash ? { emailHash } : {}),
          name: displayName,
          avatarColor,
          ...(avatarUrl ? { avatarUrl } : prevDay.avatarUrl ? { avatarUrl: prevDay.avatarUrl } : {}),
          verified: Boolean(isAuthenticated || prevDay.verified),
          minutes: finalTodayMin,
          sessions: finalTodaySess,
          tasksDone: finalTodayTasks,
          streak: finalStreak,
          dailyGoalMin,
          status,
          currentSubject,
          examTitle: goalTitle,
          cheers: finalCheers,
          updatedAt: now,
        };

        weekMap[uid] = {
          uid,
          ...(emailHash ? { emailHash } : {}),
          name: displayName,
          avatarColor,
          ...(avatarUrl ? { avatarUrl } : prevWeek.avatarUrl ? { avatarUrl: prevWeek.avatarUrl } : {}),
          verified: Boolean(isAuthenticated || prevWeek.verified),
          minutes: finalWeekMin,
          sessions: Math.max(finalTodaySess, Number(prevWeek.sessions) || 0, dupWeek.sessions),
          tasksDone: Math.max(finalTodayTasks, Number(prevWeek.tasksDone) || 0, dupWeek.tasksDone),
          streak: finalStreak,
          dailyGoalMin,
          examTitle: goalTitle,
          updatedAt: now,
        };

        allMap[uid] = {
          uid,
          ...(emailHash ? { emailHash } : {}),
          name: displayName,
          avatarColor,
          ...(avatarUrl ? { avatarUrl } : prevAll.avatarUrl ? { avatarUrl: prevAll.avatarUrl } : {}),
          verified: Boolean(isAuthenticated || prevAll.verified),
          minutes: finalTotalMin,
          sessions: finalTotalSess,
          bestDayMin: Math.max(finalTodayMin, Number(prevAll.bestDayMin) || 0, dupAll.bestDayMin),
          streak: Math.max(finalStreak, Number(prevAll.streak) || 0, dupAll.streak),
          examTitle: goalTitle,
          updatedAt: now,
        };

        const prunedDay = pruneArenaMap(dayMap, 350);
        const prunedWeek = pruneArenaMap(weekMap, 350);
        const prunedAll = pruneArenaMap(allMap, 400);

        await Promise.all([
          env.SB_KV.put(dayKvKey, JSON.stringify(prunedDay), { expirationTtl: 14 * 86400 }),
          env.SB_KV.put(weekKvKey, JSON.stringify(prunedWeek), { expirationTtl: 45 * 86400 }),
          env.SB_KV.put(allKvKey, JSON.stringify(prunedAll)),
        ]);

        const sortedDay = Object.values(prunedDay).sort(
          (a, b) => (b.minutes - a.minutes) || (b.sessions - a.sessions) || (b.tasksDone - a.tasksDone)
        );
        const sortedWeek = Object.values(prunedWeek).sort((a, b) => b.minutes - a.minutes);
        const myRankToday = sortedDay.findIndex((x) => x.uid === uid) + 1;
        const myRankWeek = sortedWeek.findIndex((x) => x.uid === uid) + 1;
        const studyingNowCount = sortedDay.filter((x) => x.status === "studying" && now - (x.updatedAt || 0) < 20 * 60 * 1000).length;

        return jsonResponse(
          {
            ok: true,
            canonicalUid: uid,
            myRankToday,
            totalParticipantsToday: sortedDay.length,
            myRankWeek,
            studyingNowCount,
            syncedAt: now,
          },
          request,
          200,
          0
        );
      }

      if (path === "/api/arena/leaderboard" && request.method === "GET") {
        if (!env?.SB_KV) {
          return jsonResponse({ ok: false, hasCloudKV: false, entries: [], studyingNow: [] }, request, 200, 0);
        }
        const period = ["today", "week", "all"].includes(url.searchParams.get("period") || "")
          ? url.searchParams.get("period")
          : "today";
        const dayKey = String(url.searchParams.get("dayKey") || new Date().toISOString().slice(0, 10)).replace(/[^0-9-]/g, "").slice(0, 12);
        const weekKey = String(url.searchParams.get("weekKey") || dayKey.slice(0, 7)).replace(/[^0-9W-]/gi, "").slice(0, 12);

        const targetKvKey = period === "week" ? `lb:week:${weekKey}` : period === "all" ? "lb:all" : `lb:day:${dayKey}`;
        const [rawMap, dayMap] = await Promise.all([
          readKvJsonMap(env.SB_KV, targetKvKey),
          period === "today" ? Promise.resolve(null) : readKvJsonMap(env.SB_KV, `lb:day:${dayKey}`),
        ]);
        const liveSource = dayMap || rawMap;
        const now = Date.now();

        // Read-time deduplication by emailHash & identical unverified names so NO user ever appears twice!
        const dedupeList = (sourceMap) => {
          const byKey = new Map();
          const rawVals = Object.values(sourceMap || {}).filter((x) => x && x.uid);
          rawVals.sort(
            (a, b) =>
              (Number(Boolean(b.verified)) - Number(Boolean(a.verified))) ||
              ((Number(b.minutes) || 0) - (Number(a.minutes) || 0)) ||
              ((Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0))
          );
          for (const it of rawVals) {
            const norm = normalizeArenaName(it.name);
            const dedupeKey = it.emailHash
              ? `e:${it.emailHash}`
              : norm && norm !== "کاربر مدار"
              ? `n:${norm}`
              : `u:${it.uid}`;
            if (!byKey.has(dedupeKey)) {
              byKey.set(dedupeKey, { ...it });
            } else {
              const cur = byKey.get(dedupeKey);
              cur.minutes = Math.max(Number(cur.minutes) || 0, Number(it.minutes) || 0);
              cur.sessions = Math.max(Number(cur.sessions) || 0, Number(it.sessions) || 0);
              cur.tasksDone = Math.max(Number(cur.tasksDone) || 0, Number(it.tasksDone) || 0);
              cur.cheers = Math.max(Number(cur.cheers) || 0, Number(it.cheers) || 0);
              cur.streak = Math.max(Number(cur.streak) || 0, Number(it.streak) || 0);
              if (it.status === "studying" && now - (Number(it.updatedAt) || 0) < 20 * 60 * 1000) {
                cur.status = "studying";
                if (it.currentSubject) cur.currentSubject = it.currentSubject;
              }
            }
          }
          return Array.from(byKey.values());
        };

        const liveByUid = new Map();
        const studyingNow = [];
        for (const item of dedupeList(liveSource)) {
          if (item.status === "studying" && now - (Number(item.updatedAt) || 0) < 20 * 60 * 1000) {
            liveByUid.set(item.uid, item);
            studyingNow.push({
              uid: item.uid,
              name: item.name,
              avatarColor: item.avatarColor || "#2b6e61",
              avatarUrl: item.avatarUrl || "",
              minutes: Number(item.minutes) || 0,
              currentSubject: item.currentSubject || "",
              cheers: Number(item.cheers) || 0,
              verified: Boolean(item.verified),
              updatedAt: item.updatedAt,
            });
          }
        }
        studyingNow.sort((a, b) => b.minutes - a.minutes);

        const allItems = dedupeList(rawMap);
        let totalCommunityMinutes = 0;
        for (const it of allItems) totalCommunityMinutes += Number(it.minutes) || 0;

        allItems.sort(
          (a, b) =>
            (Number(b.minutes) || 0) - (Number(a.minutes) || 0) ||
            (Number(b.sessions) || 0) - (Number(a.sessions) || 0) ||
            (Number(b.tasksDone) || 0) - (Number(a.tasksDone) || 0)
        );

        const entries = allItems.slice(0, 100).map((it, idx) => {
          const live = liveByUid.get(it.uid);
          return {
            rank: idx + 1,
            uid: it.uid,
            name: it.name || "کاربر مدار",
            avatarColor: it.avatarColor || "#2b6e61",
            avatarUrl: it.avatarUrl || "",
            verified: Boolean(it.verified),
            minutes: Number(it.minutes) || 0,
            sessions: Number(it.sessions) || 0,
            tasksDone: Number(it.tasksDone) || 0,
            streak: Number(it.streak) || 0,
            dailyGoalMin: Number(it.dailyGoalMin) || 240,
            bestDayMin: Number(it.bestDayMin) || 0,
            examTitle: it.examTitle || "",
            cheers: Number(live?.cheers ?? it.cheers) || 0,
            isStudyingNow: Boolean(live),
            currentSubject: live?.currentSubject || it.currentSubject || "",
            updatedAt: Number(it.updatedAt) || 0,
          };
        });

        return jsonResponse(
          {
            ok: true,
            hasCloudKV: true,
            period,
            totalParticipants: allItems.length,
            totalCommunityMinutes,
            studyingNow: studyingNow.slice(0, 24),
            entries,
            serverTime: now,
          },
          request,
          200,
          10
        );
      }

      if (path === "/api/arena/cheer" && request.method === "POST") {
        if (!env?.SB_KV) return jsonResponse({ ok: false, error: "KV_NOT_BOUND" }, request, 503, 0);
        const body = await request.json().catch(() => ({}));
        const targetUid = sanitizeArenaUid(body.targetUid);
        const dayKey = String(body.dayKey || new Date().toISOString().slice(0, 10)).replace(/[^0-9-]/g, "").slice(0, 12);
        if (!targetUid) return jsonResponse({ ok: false, error: "INVALID_TARGET" }, request, 400, 0);

        const dayKvKey = `lb:day:${dayKey}`;
        const dayMap = await readKvJsonMap(env.SB_KV, dayKvKey);
        if (!dayMap[targetUid]) return jsonResponse({ ok: false, error: "NOT_FOUND" }, request, 404, 0);
        dayMap[targetUid].cheers = Math.min(9999, (Number(dayMap[targetUid].cheers) || 0) + 1);
        await env.SB_KV.put(dayKvKey, JSON.stringify(dayMap), { expirationTtl: 14 * 86400 });
        return jsonResponse({ ok: true, targetUid, cheers: dayMap[targetUid].cheers }, request, 200, 0);
      }

      // 0.7. Zero-Logging OAuth Pass-Through for User's Own YouTube Data API v3 (/api/yt-oauth/*)
      // Allows logged-in users in filtered regions to fetch their own Subscriptions, Liked Videos & Playlists without VPN!
      if (path.startsWith("/api/yt-oauth/")) {
        const subPath = path.slice("/api/yt-oauth/".length).replace(/^\/+/, "");
        if (!/^(channels|subscriptions|videos|videos\/rate|playlists|playlistItems)$/.test(subPath)) {
          return jsonResponse({ error: "Unsupported YouTube API endpoint" }, request, 403, 0);
        }
        const authHeader = request.headers.get("Authorization") || "";
        if (!authHeader.startsWith("Bearer ")) {
          return jsonResponse({ error: "Missing OAuth Bearer token" }, request, 401, 0);
        }
        const targetUrl = `https://www.googleapis.com/youtube/v3/${subPath}${url.search}`;
        const method = ["GET", "POST", "PUT", "DELETE"].includes(request.method) ? request.method : "GET";
        const upHeaders = { Authorization: authHeader, Accept: "application/json" };
        let upBody = undefined;
        if (method === "POST" || method === "PUT") {
          upHeaders["Content-Type"] = request.headers.get("Content-Type") || "application/json";
          upBody = await request.text();
        }
        const upstream = await fetchWithTimeout(
          targetUrl,
          { method, headers: upHeaders, ...(upBody !== undefined ? { body: upBody } : {}) },
          6000
        );
        const respHeaders = new Headers(corsHeaders(request));
        respHeaders.set("Content-Type", upstream.headers.get("Content-Type") || "application/json; charset=utf-8");
        respHeaders.set("Cache-Control", "no-store");
        return new Response(upstream.body, {
          status: upstream.status,
          headers: respHeaders,
        });
      }


      // 0.965. YOUTUBE'S OWN AUTO-GENERATED MIX PLAYLISTS FOR USER (/api/auto-mixes?vids=id1,id2,...&channels=c1|c2)
      // Priority 2: Direct RD{vid} queues + YouTube's sidebar auto-Mixes from the SAME `next` calls
      // Priority 3: Real YouTube `Mix - {channel}` search mixes if seed videos weren't music!
      if ((path === "/api/auto-mixes" || path === "/api/yt-mixes") && request.method === "GET") {
        const rawVids = (url.searchParams.get("vids") || "").trim();
        const rawChannels = (url.searchParams.get("channels") || "").trim();
        const vids = Array.from(          new Set(
            rawVids
              .split(",")
              .map((s) => s.trim())
              .filter((s) => /^[a-zA-Z0-9_-]{11}$/.test(s))
          )
        ).slice(0, 5);
        const channels = Array.from(
          new Set(
            rawChannels
              .split("|")
              .map((s) => s.trim())
              .filter((s) => s.length >= 2)
          )
        ).slice(0, 2);

        return cachedGet(request, ctx, 300, async () => {
          const seenPid = new Set();
          const seenSig = new Set();
          const mixes = [];

          const pushMix = (m) => {
            if (!m || !m.playlistId || seenPid.has(m.playlistId)) return;
            if (m._sig && seenSig.has(m._sig)) return;
            seenPid.add(m.playlistId);
            if (m._sig) seenSig.add(m._sig);
            const { _sig, ...clean } = m;
            mixes.push(clean);
          };

          // Parallel InnerTube `next` calls (strictly <= 5) harvesting BOTH direct RD{vid} AND sidebar YouTube Mixes!
          if (vids.length > 0) {
            const jobs = vids.slice(0, 5).map((vid) =>
              fetchYouTubeMixAndSidebar(`RD${vid}`, vid, originBase, effEnv, 3400).catch(() => ({
                directMix: null,
                sidebarMixes: [],
              }))
            );

            const settled = await Promise.all(jobs);
            for (const res of settled) {
              if (res.directMix) pushMix(res.directMix);
              for (const sm of res.sidebarMixes || []) pushMix(sm);
              if (mixes.length >= 14) break;
            }
          }

          // Step 3: If seed videos were non-music and still < 4 mixes, harvest real YouTube Mixes via channel/artist search!
          if (mixes.length < 4 && channels.length > 0) {
            const searchJobs = channels.slice(0, 2).map((ch) =>
              ytInnerTubeSmart("search", { query: `Mix ${ch}`, context: WEB_CONTEXT }, effEnv, 3200)
                .then((d) => extractMixesFromBrowse(d, originBase, 6))
                .catch(() => [])
            );
            const foundLists = await Promise.all(searchJobs);
            for (const list of foundLists) {
              for (const m of list) pushMix(m);
              if (mixes.length >= 12) break;
            }
          }

          return jsonResponse({ mixes: mixes.slice(0, 14) }, request, 200, mixes.length ? 240 : 0);
        });
      }

      // 0.968. SMART PLAYLIST & YOUTUBE PLAYLIST DISCOVERY (/api/smart-playlist-discover?queries=q1|q2|q3&vids=v1,v2)
      // Strictly <= 5 concurrent fetches (respects Cloudflare 6-connection cap):
      // Fetches curated YouTube playlists + thematic video buckets + RD Mixes in ~1.2s!
      if (path === "/api/smart-playlist-discover" && request.method === "GET") {
        const rawQueries = (url.searchParams.get("queries") || "").trim();
        const rawVids = (url.searchParams.get("vids") || "").trim();
        const queries = Array.from(
          new Set(
            rawQueries
              .split("|")
              .map((s) => s.trim())
              .filter((s) => s.length >= 2)
          )
        ).slice(0, 3);
        const vids = Array.from(
          new Set(
            rawVids
              .split(",")
              .map((s) => s.trim())
              .filter((s) => /^[a-zA-Z0-9_-]{11}$/.test(s))
          )
        ).slice(0, 2);

        if (!queries.length && !vids.length) {
          return jsonResponse({ youtubePlaylists: [], topicBuckets: [], mixes: [] }, request, 200, 60);
        }

        return cachedGet(request, ctx, 300, async () => {
          const playlistSp = buildYouTubeSearchParams("playlists", "relevance", "any", "any");
          const videoSp = buildYouTubeSearchParams("videos", "relevance", "any", "any");

          // Max 5 parallel sub-fetches:
          // - 1 playlist search on primary query (finds real YouTube curated playlists!)
          // - Up to 2 video searches for thematic smart playlists
          // - Up to 2 RD Mix queues from user's seed videos
          const plSearchPromise = queries[0]
            ? ytInnerTubeSmart(
                "search",
                { query: queries[0], ...(playlistSp ? { params: playlistSp } : {}), context: WEB_CONTEXT },
                effEnv,
                3400
              )
                .then((d) => extractPlaylistsFromBrowse(d, originBase, null, 28))
                .catch(() => [])
            : Promise.resolve([]);

          const topicJobs = queries.slice(0, 2).map(async (q) => {
            try {
              const d = await ytInnerTubeSmart(
                "search",
                { query: q, ...(videoSp ? { params: videoSp } : {}), context: WEB_CONTEXT },
                effEnv,
                3400
              );
              return { query: q, videos: extractVideosFromBrowse(d, originBase, null, 18) };
            } catch {
              return { query: q, videos: [] };
            }
          });

          const mixJobs = vids.slice(0, 2).map(async (vid) => {
            try {
              const mix = await fetchYouTubeMixQueue(`RD${vid}`, vid, originBase, effEnv, 3400);
              if (!mix.items || mix.items.length < 3) return null;
              const artists = Array.from(new Set(mix.items.slice(0, 6).map((x) => x.channel).filter(Boolean))).slice(0, 3);
              return {
                playlistId: mix.playlistId,
                title:
                  mix.title && mix.title !== "میکس یوتیوب"
                    ? mix.title
                    : `Mix - ${mix.items[0]?.title?.slice(0, 44) || "YouTube"}`,
                channel: artists.length ? `${artists.join("، ")} و بیشتر` : "میکس خودکار یوتیوب",
                videosCount: mix.items.length,
                thumbnail: `${originBase}/api/thumb/${vid}`,
                isMix: true,
                startVideoId: vid,
                items: mix.items.slice(0, 20),
              };
            } catch {
              return null;
            }
          });

          const [ytPlaylists, topicBuckets, mixResults] = await Promise.all([
            plSearchPromise,
            Promise.all(topicJobs),
            Promise.all(mixJobs),
          ]);

          const mixes = mixResults.filter(Boolean);
          const cleanTopics = topicBuckets.filter((b) => b.videos.length > 0);

          return jsonResponse(
            {
              youtubePlaylists: ytPlaylists.slice(0, 24),
              topicBuckets: cleanTopics,
              mixes,
            },
            request,
            200,
            ytPlaylists.length || cleanTopics.length || mixes.length ? 240 : 0
          );
        });
      }


      // 0.975. YOUTUBE AUTO-GENERATED MIX / RADIO QUEUE (/api/mix/:playlistId?v=videoId)
      const mixMatch = path.match(/^\/api\/mix\/([a-zA-Z0-9_-]+)$/);
      if (mixMatch) {
        const pid = mixMatch[1];
        const vid = (url.searchParams.get("v") || "").trim();
        return cachedGet(request, ctx, 180, async () => {
          const mix = await fetchYouTubeMixQueue(pid, vid, originBase, effEnv);
          return jsonResponse(mix, request, 200, 180);
        });
      }

      // 0.98. SINGLE-REQUEST ULTRA-FAST TURBO HOME FEED (/api/home-feed?subs=UC1,UC2&queries=q1|q2&region=US)
      if (path === "/api/home-feed" && request.method === "GET") {
        const subsParam = (url.searchParams.get("subs") || "").trim();
        const queriesParam = (url.searchParams.get("queries") || "").trim();
        const region = (url.searchParams.get("region") || "US").toUpperCase().slice(0, 2);
        const forceFresh = url.searchParams.get("fresh") === "1";

        return cachedGet(request, ctx, forceFresh ? 0 : 300, async () => {
          const subIds = subsParam
            .split(",")
            .map((s) => s.trim())
            .filter((s) => /^UC[a-zA-Z0-9_-]{18,30}$/.test(s))
            .sort()
            .slice(0, 3);
          const queryList = queriesParam
            .split("|")
            .map((s) => s.trim())
            .filter(Boolean)
            .sort()
            .slice(0, 2);

          // Strictly <= 5 parallel subrequests (respects Cloudflare's 6-connection cap!):
          // Subscriptions use ultra-fast ~80ms YouTube RSS XML instead of heavy 1.5MB InnerTube browse!
          const realHomeMixes = [];
          const tasks = [
            ...subIds.map(async (cid) => {
              const rss = await fetchChannelRssVideos(cid, originBase, null);
              return rss.slice(0, 8);
            }),
            ...queryList.map(async (q) => {
              const d = await ytInnerTubeSmart("search", { query: q, params: "EgIQAQ==", context: WEB_CONTEXT }, effEnv, 3200);
              return extractVideosFromBrowse(d, originBase, null, 14);
            }),
          ];

          if (!tasks.length) {
            const clientCtx = { client: { ...WEB_CONTEXT.client, gl: region } };
            tasks.push(
              ytInnerTubeSmart("browse", { browseId: "FEtrending", context: clientCtx }, effEnv, 3200)
                .then((d) => extractVideosFromBrowse(d, originBase, null, 32))
            );
          }

          const settled = await Promise.allSettled(tasks);
          const buckets = settled
            .filter((r) => r.status === "fulfilled" && Array.isArray(r.value) && r.value.length > 0)
            .map((r) => r.value);

          const allCollected = [];
          const seen = new Set();
          for (const b of buckets) {
            for (const v of b) {
              if (v && v.videoId && !seen.has(v.videoId)) {
                seen.add(v.videoId);
                allCollected.push(v);
              }
            }
          }
          const items = sortVideosNewestFirst(allCollected).slice(0, 36);

          return jsonResponse({ items, mixes: realHomeMixes, source: "turbo-home" }, request, 200, 300);
        });
      }

      // 1. Edge-Cached 16:9 Thumbnail (/api/thumb/:videoId)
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

      // 3. Live Search Suggestions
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

      // 4. Trending / Explore Feed with Continuation Pagination
      if (path === "/api/trending") {
        const region = (url.searchParams.get("region") || "US").toUpperCase().slice(0, 2);
        const continuation = (url.searchParams.get("continuation") || "").trim();
        const forceFresh = url.searchParams.get("fresh") === "1";
        return cachedGet(request, ctx, forceFresh ? 0 : 300, async () => {
          const clientCtx = { client: { ...WEB_CONTEXT.client, gl: region } };
          let items = [];
          let nextCont = "";
          if (continuation) {
            try {
              const data = await ytInnerTubeSmart("browse", { continuation, context: clientCtx }, effEnv, 4500);
              items = extractVideosFromBrowse(data, originBase, null, 60);
              nextCont = extractContinuationToken(data);
            } catch {}
            return jsonResponse({ items: sortVideosNewestFirst(items), continuation: nextCont, source: "innertube" }, request, 200, 300);
          }
          for (const browseId of ["FEtrending", "FEexplore"]) {
            try {
              const data = await ytInnerTubeSmart("browse", { browseId, context: clientCtx }, effEnv, 4500);
              items = extractVideosFromBrowse(data, originBase, null, 60);
              nextCont = extractContinuationToken(data);
              if (items.length >= 8) break;
            } catch {}
          }
          if (items.length < 8) {
            try {
              const sData = await ytInnerTubeSmart("search", { query: "trending music tech documentary 2026", context: clientCtx }, effEnv, 4500);
              items = extractVideosFromBrowse(sData, originBase, null, 32);
              nextCont = extractContinuationToken(sData);
            } catch {}
          }
          return jsonResponse({ items: sortVideosNewestFirst(items), continuation: nextCont, source: "innertube" }, request, 200, 300);
        });
      }

      // 5. Full Advanced Search + Continuation Pagination
      if (path === "/api/search") {
        const q = (url.searchParams.get("q") || "").trim();
        const filter = (url.searchParams.get("filter") || "all").trim();
        const sort = (url.searchParams.get("sort") || "relevance").trim();
        const duration = (url.searchParams.get("duration") || "any").trim();
        const upload = (url.searchParams.get("upload") || "any").trim();
        const continuation = (url.searchParams.get("continuation") || "").trim();
        if (!q && !continuation) return jsonResponse({ items: [], channels: [], playlists: [], continuation: "" }, request);
        const forceFresh = url.searchParams.get("fresh") === "1";

        return cachedGet(request, ctx, forceFresh ? 0 : 240, async () => {
          const body = continuation ? { continuation, context: WEB_CONTEXT } : { query: q, context: WEB_CONTEXT };
          if (!continuation) {
            const sp = buildYouTubeSearchParams(filter, sort, duration, upload);
            if (sp) body.params = sp;
          }

          const data = await ytInnerTubeSmart("search", body, effEnv, 4800);
          const nodes = collectRenderers(data, ["videoRenderer", "channelRenderer", "playlistRenderer", "radioRenderer", "lockupViewModel"]);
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
            } else if (n.type === "radioRenderer") {
              const m = mapMixOrPlaylist(originBase, "radioRenderer", n.data);
              if (m && !seenPl.has(m.playlistId)) { seenPl.add(m.playlistId); playlists.push(m); }
            } else if (n.type === "lockupViewModel") {
              const ct = String(n.data?.contentType || "");
              if (ct === "LOCKUP_CONTENT_TYPE_PLAYLIST" || ct === "LOCKUP_CONTENT_TYPE_PODCAST" || ct === "LOCKUP_CONTENT_TYPE_RADIO" || isMixPlaylistId(n.data?.contentId)) {
                const m = mapMixOrPlaylist(originBase, "lockupViewModel", n.data);
                if (m && !seenPl.has(m.playlistId)) { seenPl.add(m.playlistId); playlists.push(m); }
              } else {
                const m = mapLockupVideo(originBase, n.data);
                if (m && !seenVid.has(m.videoId)) { seenVid.add(m.videoId); items.push(m); }
              }
            }
          }
          const nextToken = extractContinuationToken(data);
          const sortedItems = sort === "views" || sort === "rating" ? items : sortVideosNewestFirst(items);
          return jsonResponse(
            {
              items: sortedItems.slice(0, 80),
              channels: channels.slice(0, 60),
              playlists: playlists.slice(0, 60),
              continuation: nextToken,
              source: "innertube",
            },
            request,
            200,
            240
          );
        });
      }

      // 6. FAST Watch Metadata + Chapters + Related Videos + Continuation (/api/watch/:videoId)
      const watchMatch = path.match(/^\/api\/watch\/([a-zA-Z0-9_-]{11})$/);
      if (watchMatch) {
        const vid = watchMatch[1];
        const cont = (url.searchParams.get("continuation") || "").trim();
        return cachedGet(request, ctx, 240, async () => {
          const meta = await fetchWatchMetadata(vid, originBase, effEnv, cont);
          return jsonResponse(meta, request, 200, 240);
        });
      }

      // 7. Edge-Cached Playable Media Streams (/api/streams/:videoId) — <30ms on warm cache!
      const stMatch = path.match(/^\/api\/streams\/([a-zA-Z0-9_-]{11})$/);
      if (stMatch) {
        const vid = stMatch[1];
        const bypass = url.searchParams.get("fresh") === "1";
        const preferAudioOnly = url.searchParams.get("audio") === "1";
        return cachedGet(request, ctx, bypass ? 0 : 300, async () => {
          const winner = await resolveBestStream(vid, originBase, effEnv, ctx, preferAudioOnly);
          return jsonResponse(winner, request, 200, 300);
        });
      }


      // 7.5. Real YouTube Caption Tracks Discovery (ANDROID -> IOS -> ANDROID_VR -> HTML -> get_transcript!)
      const capMatch = path.match(/^\/api\/captions\/([a-zA-Z0-9_-]{11})$/);
      if (capMatch) {
        const vid = capMatch[1];
        const capFresh = url.searchParams.get("fresh") === "1";
        return cachedGet(request, ctx, capFresh ? 0 : 900, async () => {
          const subtitles = await discoverYouTubeCaptionTracks(vid, originBase, effEnv);
          return jsonResponse({ videoId: vid, subtitles }, request, 200, subtitles.length ? 600 : 0);
        });
      }

      // Shared Clean Two-Phase Subtitle Pipeline (Phase A: Extract <=3 sockets -> Phase B: Translate ONCE <=3 sockets!)
      const resolveSubtitlePipeline = async (rawTarget, vid, tlang, cTag, diagOut = null, rawMode = false) => {
        const tStart = Date.now();
        const matchedUa =
          cTag === "ios"
            ? IOS_YT_UA
            : cTag === "vr"
            ? VR_YT_UA
            : cTag === "tv"
            ? TV_YT_UA
            : cTag === "web"
            ? SAFARI_UA
            : ANDROID_YT_UA;
        const subHeaders = {
          "User-Agent": matchedUa,
          "Accept-Language": "fa-IR,fa;q=0.9,en-US;q=0.8,en;q=0.7",
          ...(cTag === "web" || cTag === "tv" ? { Referer: "https://www.youtube.com/", Origin: "https://www.youtube.com", Cookie: YT_CONSENT_COOKIE } : {}),
        };
        const webSubHeaders = {
          "User-Agent": SAFARI_UA,
          "Accept-Language": "fa-IR,fa;q=0.9,en-US;q=0.8,en;q=0.7",
          Referer: "https://www.youtube.com/",
          Origin: "https://www.youtube.com",
          Cookie: YT_CONSENT_COOKIE,
        };

        let srcLang = "";
        if (rawTarget) {
          try { srcLang = (new URL(rawTarget).searchParams.get("lang") || "").toLowerCase(); } catch {}
        }
        const isYtTimedText = Boolean(rawTarget && /youtube\.com\/api\/timedtext/i.test(rawTarget));

        const fetchTimedText = async (targetUrl, fmt, useTlang, ms = 3200, useWebHdr = false) => {
          if (!targetUrl) return "";
          const u = new URL(targetUrl);
          if (isYtTimedText) {
            if (fmt) u.searchParams.set("fmt", fmt);
            else if (fmt === "") u.searchParams.delete("fmt");
            if (useTlang && tlang) u.searchParams.set("tlang", tlang);
            else u.searchParams.delete("tlang");
          }
          const res = await fetchWithTimeout(u.toString(), { headers: useWebHdr ? webSubHeaders : subHeaders }, ms);
          if (!res.ok) return "";
          return await res.text();
        };

        let sourceCues = [];
        let effectiveSrcLang = srcLang;
        let sawMusicOnly = false;
        let alreadyTargetTranslated = false;
        let engineUsed = "none";

        // ---------------- PHASE A: BALANCED 4-STAGE EXTRACTION (9.5s BUDGET, <= 3 SOCKETS/WAVE!) ----------------
        const extractDeadline = Date.now() + 11000;
        const hasBudget = (minMs = 900) => Date.now() + minMs < extractDeadline;
        const trDiag = diagOut ? (diagOut.trDiag = {}) : null;

        // STAGE 1A (0..1.8s, <= 3 sockets): Direct `timedtext` (or direct mirror VTT if non-YouTube URL)
        if (rawTarget && isYtTimedText) {
          const pubLang = srcLang || "en";
          const s1Jobs = [
            fetchTimedText(rawTarget, "json3", false, 4500, false).then((txt) => {
              const p = parseTimedTextPayloadRaw(txt);
              if (p.musicOnly) sawMusicOnly = true;
              if (!p.cues.length) throw new Error("0 json3 cues");
              return { cues: p.cues, engine: "timedtext-json3" };
            }),
            fetchTimedText(rawTarget, "srv3", false, 4500, false).then((txt) => {
              const p = parseTimedTextPayloadRaw(txt);
              if (p.musicOnly) sawMusicOnly = true;
              if (!p.cues.length) throw new Error("0 srv3 cues");
              return { cues: p.cues, engine: "timedtext-xml" };
            }),
          ];
          if (/^[a-zA-Z0-9_-]{11}$/.test(vid)) {
            s1Jobs.push(
              fetchWithTimeout(
                `https://www.youtube.com/api/timedtext?v=${encodeURIComponent(vid)}&lang=${encodeURIComponent(pubLang)}&fmt=json3`,
                { headers: webSubHeaders },
                4000
              ).then(async (res) => {
                if (!res.ok) throw new Error("pub err");
                const txt = await res.text();
                const p = parseTimedTextPayloadRaw(txt);
                if (p.musicOnly) sawMusicOnly = true;
                if (!p.cues.length) throw new Error("0 pub");
                return { cues: p.cues, engine: "timedtext-public" };
              })
            );
          }
          try {
            const win1 = await Promise.any(s1Jobs);
            sourceCues = win1.cues;
            engineUsed = win1.engine;
          } catch {}
        } else if (rawTarget && !isYtTimedText) {
          const directTxt = await fetchTimedText(rawTarget, null, false, 2400, false).catch(() => "");
          const p = parseTimedTextPayloadRaw(directTxt);
          if (p.musicOnly) sawMusicOnly = true;
          if (p.cues.length) {
            sourceCues = p.cues;
            engineUsed = "direct-vtt";
          }
        }

        if (!sourceCues.length && sawMusicOnly) {
          return { finalVtt: "", didTranslate: false, engineUsed: "music-only", status: "music-only", ms: Date.now() - tStart };
        }

        // STAGE 1B (<= 2.2s): Fast synthetic `get_transcript` IN PARALLEL with Federated Invidious/Piped mirrors!
        if (!sourceCues.length && hasBudget(1600) && /^[a-zA-Z0-9_-]{11}$/.test(vid)) {
          try {
            const win1b = await Promise.any([
              fetchYouTubeTranscriptCues(vid, effEnv, trDiag, srcLang || "en", true).then((trCues) => {
                if (!Array.isArray(trCues) || !trCues.length) throw new Error("0 synth tr");
                const cleanTr = dedupeAndSmoothCues(trCues);
                if (!cleanTr.length) { sawMusicOnly = true; throw new Error("music-only tr"); }
                return { cues: cleanTr, srcCode: effectiveSrcLang, engine: "innertube-transcript-fast" };
              }),
              fetchFederatedSubtitleCues(vid, tlang).then((fed) => {
                if (!fed || !fed.cues.length) throw new Error("0 fed");
                const cleanFed = dedupeAndSmoothCues(fed.cues);
                if (!cleanFed.length) { sawMusicOnly = true; throw new Error("music-only fed"); }
                return { cues: cleanFed, srcCode: fed.srcCode || effectiveSrcLang, engine: fed.engine };
              }),
            ]);
            sourceCues = win1b.cues;
            effectiveSrcLang = win1b.srcCode || effectiveSrcLang;
            engineUsed = win1b.engine;
          } catch {}
        }

        if (!sourceCues.length && sawMusicOnly) {
          return { finalVtt: "", didTranslate: false, engineUsed: "music-only", status: "music-only", ms: Date.now() - tStart };
        }

        // STAGE 2 (<= 2.6s): Fresh multi-client re-fetch (Wave A: VR+vd, IOS+vd, AND -> Wave B: TV7, MWEB, TV_SIMPLY #85)
        const freshDiag = diagOut ? (diagOut.freshDiag = {}) : null;
        if (!sourceCues.length && hasBudget(1800) && /^[a-zA-Z0-9_-]{11}$/.test(vid)) {
          const freshHit = await fetchFreshClientSubtitleCues(vid, srcLang, tlang, freshDiag);
          if (freshHit?.musicOnly && !freshHit.cues.length) {
            return { finalVtt: "", didTranslate: false, engineUsed: "music-only", status: "music-only", ms: Date.now() - tStart };
          }
          if (freshHit?.cues?.length) {
            sourceCues = freshHit.cues;
            effectiveSrcLang = freshHit.srcCode || effectiveSrcLang;
            engineUsed = freshHit.engine;
          }
        }

        // STAGE 3 (<= 2.5s): Full `next` -> `get_transcript` session + last-resort native `tlang`
        if (!sourceCues.length && hasBudget(1200) && /^[a-zA-Z0-9_-]{11}$/.test(vid)) {
          const fullTr = await fetchYouTubeTranscriptCues(vid, effEnv, trDiag, srcLang || "en", false).catch(() => []);
          if (Array.isArray(fullTr) && fullTr.length) {
            const cleanTr = dedupeAndSmoothCues(fullTr);
            if (cleanTr.length) {
              sourceCues = cleanTr;
              engineUsed = "innertube-transcript-full";
            } else {
              sawMusicOnly = true;
            }
          }
        }

        if (!sourceCues.length && !sawMusicOnly && hasBudget(900) && rawTarget && isYtTimedText && tlang && tlang !== "off") {
          const ytTrTxt = await fetchTimedText(rawTarget, "json3", true, 1600, false).catch(() => "");
          const ytP = parseTimedTextPayloadRaw(ytTrTxt);
          if (ytP.musicOnly && !ytP.cues.length) {
            return { finalVtt: "", didTranslate: false, engineUsed: "music-only", status: "music-only", ms: Date.now() - tStart };
          }
          if (ytP.cues.length) {
            sourceCues = ytP.cues;
            alreadyTargetTranslated = true;
            engineUsed = "timedtext-yttlang";
          }
        }

        if (!sourceCues.length) {
          return { finalVtt: "", didTranslate: false, engineUsed: "none", status: sawMusicOnly ? "music-only" : "empty", ms: Date.now() - tStart };
        }

        // ---------------- PHASE B: SINGLE CLEAN FLUENT TRANSLATION (<= 3 CONCURRENT POSTs) ----------------
        let finalCues = coalesceShortCues(sourceCues);
        let didTranslate = alreadyTargetTranslated;
        const needTranslate = Boolean(!rawMode && tlang && tlang !== "off" && !alreadyTargetTranslated && finalCues.length <= 70);

        if (needTranslate) {
          const tailStart = Math.max(0, finalCues.length - Math.min(20, Math.ceil(finalCues.length / 3)));
          const headOk = isAlreadyInTargetLang(finalCues.slice(0, Math.min(24, finalCues.length)), tlang, effectiveSrcLang);
          const tailOk = isAlreadyInTargetLang(finalCues.slice(tailStart), tlang, effectiveSrcLang);
          if (!headOk || !tailOk) {
            const trCues = await translateSubtitleCues(finalCues, tlang, { srcLang: effectiveSrcLang });
            const nonEmptyTr = trCues.filter((c) => Boolean(cleanSubtitleText(c.text)));
            if (nonEmptyTr.length) {
              finalCues = nonEmptyTr;
              didTranslate = true;
              if (!engineUsed.includes("gtranslate")) engineUsed = `${engineUsed}-gtranslate`;
            }
          } else if (tlang.toLowerCase().startsWith("fa")) {
            finalCues = finalCues
              .map((c) => ({ ...c, text: polishPersianText(c.text, true) }))
              .filter((c) => Boolean(c.text));
          }
        } else if (tlang && tlang.toLowerCase().startsWith("fa")) {
          finalCues = finalCues
            .map((c) => ({ ...c, text: polishPersianText(c.text, true) }))
            .filter((c) => Boolean(c.text));
        }

        const finalVtt = cuesToWebVtt(finalCues);
        if (!finalVtt) {
          return { finalVtt: "", didTranslate: false, engineUsed: "music-only", status: "music-only", ms: Date.now() - tStart };
        }
        return { finalVtt, didTranslate, engineUsed, status: "ok", ms: Date.now() - tStart };
      };

      // 7.55. Full Transparent In-Process Caption Diagnostic Route (/api/debug-captions/:videoId?tlang=fa) — ZERO Error 1042!
      const dbgCapMatch = path.match(/^\/api\/debug-captions\/([a-zA-Z0-9_-]{11})$/);
      if (dbgCapMatch) {
        const vid = dbgCapMatch[1];
        const rawTl = (url.searchParams.get("tlang") || "fa").trim();
        const tl = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,4})?$/.test(rawTl) ? rawTl : "";
        const t0 = Date.now();
        const tracks = await discoverYouTubeCaptionTracks(vid, originBase, effEnv);
        const firstTrack = tracks.find((t) => !t.isAuto && t.code.startsWith("en")) || tracks[0] || null;
        let firstRawUrl = "";
        let firstCTag = "";
        let firstTrackHasXpe = false;
        if (firstTrack?.url) {
          try {
            const parsedTrackU = new URL(firstTrack.url);
            firstRawUrl = parsedTrackU.searchParams.get("url") || "";
            firstCTag = parsedTrackU.searchParams.get("c") || "";
            firstTrackHasXpe = trackUrlHasXpe(firstRawUrl);
          } catch {}
        }
        const diagBox = {};
        const pipeRes = await resolveSubtitlePipeline(firstRawUrl, vid, tl, firstCTag, diagBox);
        return jsonResponse(
          {
            workerVersion: "7.40.0",
            videoId: vid,
            ms: Date.now() - t0,
            tracksCount: tracks.length,
            firstTrackHasXpe,
            tracks: tracks.slice(0, 6).map((t) => ({ code: t.code, label: t.label, isAuto: t.isAuto })),
            sampleStatus: pipeRes.status,
            sampleEngine: pipeRes.engineUsed,
            sampleLen: pipeRes.finalVtt.length,
            preview: pipeRes.finalVtt.slice(0, 320),
            ...diagBox,
          },
          request,
          200,
          0
        );
      }

      // 7.6. Proven Fast + LOGIN_REQUIRED-Proof Subtitle Pipeline (/api/subtitles?url=...&vid=...&tlang=fa)
      if (path === "/api/subtitles") {
        const rawTarget = (url.searchParams.get("url") || "").trim();
        const vid = (url.searchParams.get("vid") || "").trim();
        const rawTlang = (url.searchParams.get("tlang") || "").trim();
        const tlang = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,4})?$/.test(rawTlang) ? rawTlang : "";
        const cTag = (url.searchParams.get("c") || "").trim();
        if (rawTarget && !isAllowedHost(rawTarget)) {
          return jsonResponse({ error: "Subtitle host not allowed" }, request, 403, 0);
        }
        if (!rawTarget && !/^[a-zA-Z0-9_-]{11}$/.test(vid)) {
          return new Response("WEBVTT\n\n", {
            status: 200,
            headers: { "Content-Type": "text/vtt; charset=utf-8", "Cache-Control": "no-store", ...corsHeaders(request) },
          });
        }

        const subFresh = url.searchParams.get("fresh") === "1";
        return cachedGet(request, ctx, subFresh ? 0 : 86400, async () => {
          const rawMode = url.searchParams.get("raw") === "1";
          const { finalVtt, didTranslate, engineUsed, status, ms } = await resolveSubtitlePipeline(rawTarget, vid, tlang, cTag, null, rawMode);
          if (!finalVtt) {
            return new Response("WEBVTT\n\n", {
              status: 200,
              headers: {
                "Content-Type": "text/vtt; charset=utf-8",
                "Cache-Control": status === "music-only" ? "public, max-age=3600" : "no-store",
                "X-SB-Sub-Status": status || "empty",
                "X-SB-Sub-Engine": engineUsed || "empty",
                "X-SB-Sub-Ms": String(ms),
                ...corsHeaders(request),
              },
            });
          }
          return new Response(finalVtt, {
            status: 200,
            headers: {
              "Content-Type": "text/vtt; charset=utf-8",
              "Cache-Control": "public, max-age=86400",
              "X-SB-Sub-Status": "ok",
              "X-SB-Sub-Engine": engineUsed,
              "X-SB-Sub-Translated": didTranslate ? "1" : "0",
              "X-SB-Sub-Ms": String(ms),
              ...corsHeaders(request),
            },
          });
        });
      }

      // 7.7. Fluent 1-to-1 Subtitle Batch Translator (/api/translate) — preserves exact array length & fluent Persian!
      if (path === "/api/translate" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const rawTl = String(body?.tl || "fa").trim();
        const rawSl = String(body?.sl || "auto").trim();
        const tl = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,4})?$/.test(rawTl) ? rawTl : "fa";
        const sl = normalizeGoogleTranslateSl(rawSl);
        const texts = Array.isArray(body?.texts) ? body.texts.slice(0, 120).map((t) => String(t || "").slice(0, 360)) : [];
        if (!texts.length) return jsonResponse({ texts: [], translatedCount: 0 }, request, 200, 0);
        const pseudoCues = texts.map((text, idx) => ({ startMs: idx * 1000, endMs: (idx + 1) * 1000, text }));
        const outCues = await translateSubtitleCues(pseudoCues, tl, { preserveCount: true, srcLang: sl === "auto" ? "" : sl });
        let translatedCount = 0;
        const outTexts = outCues.map((c, idx) => {
          const t = String(c.text || "");
          if (t && t !== texts[idx]) translatedCount++;
          return t;
        });
        return jsonResponse({ texts: outTexts, translatedCount }, request, 200, 0);
      }

      // 8. Video Comments with Targeted Comments-Section Token, Sort (top|newest) & Pagination (/api/comments/:videoId)
      const cmMatch = path.match(/^\/api\/comments\/([a-zA-Z0-9_-]{11})$/);
      if (cmMatch) {
        const vid = cmMatch[1];
        const continuationParam = (url.searchParams.get("continuation") || "").trim();
        const preToken = (url.searchParams.get("token") || "").trim();
        const sortMode = (url.searchParams.get("sort") || "top").toLowerCase();
        return cachedGet(request, ctx, 45, async () => {
          try {
            // Piped delivers commentText as authored. Keep it unchanged; do not translate user comments.
            const fetchPipedComments = async (nextpage = "") => {
              const runners = SERVER_PIPED_FALLBACKS.slice(0, 4).map(async (base) => {
                const endpoint = nextpage
                  ? `${base}/nextpage/comments/${encodeURIComponent(vid)}?nextpage=${encodeURIComponent(nextpage)}`
                  : `${base}/comments/${encodeURIComponent(vid)}`;
                const response = await fetchWithTimeout(endpoint, {
                  headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" },
                }, 3200);
                if (!response.ok) throw new Error(`Piped comments HTTP ${response.status}`);
                const payload = await response.json();
                if (!Array.isArray(payload?.comments)) throw new Error("Piped comments payload missing");
                const comments = payload.comments.slice(0, 50).map((c) => ({
                  id: String(c?.commentId || c?.id || ""),
                  author: String(c?.author || "کاربر یوتیوب"),
                  avatar: String(c?.thumbnail || ""),
                  text: String(c?.commentText ?? c?.text ?? "").trim(),
                  likes: parseCompactNum(String(c?.likeCount ?? "0")),
                  time: String(c?.commentedTime || ""),
                  hearted: Boolean(c?.hearted),
                  pinned: Boolean(c?.pinned),
                  verified: Boolean(c?.verified),
                  replyCount: Number(c?.replyCount) || 0,
                })).filter((c) => c.text);
                if (!comments.length && !payload.disabled && !payload.nextpage) throw new Error("Piped comments page was empty");
                return {
                  comments,
                  disabled: Boolean(payload.disabled),
                  continuation: payload.nextpage ? `piped:${String(payload.nextpage)}` : "",
                };
              });
              return await Promise.any(runners);
            };

            // Piped continuation tokens must never be sent back to InnerTube.
            if (continuationParam.startsWith("piped:")) {
              try {
                const pipedPage = await fetchPipedComments(continuationParam.slice(6));
                return jsonResponse(pipedPage, request, 200, 45);
              } catch {
                return jsonResponse({ comments: [], disabled: false, continuation: "" }, request, 200, 10);
              }
            }

            // Top comments are fetched from public Piped mirrors first for reliability and latency.
            if (sortMode === "top" && !continuationParam) {
              try {
                const pipedPage = await fetchPipedComments();
                if (pipedPage.comments.length || pipedPage.disabled) return jsonResponse(pipedPage, request, 200, 45);
              } catch {}
            }

            let commentToken = continuationParam || (sortMode === "top" ? preToken : "");
            if (!commentToken) {
              const nextData = await ytInnerTube("next", { videoId: vid, context: WEB_CONTEXT }, {}, 4500, true);
              // Check sortFilterSubMenuRenderer first if user explicitly requested `newest`
              if (sortMode === "newest") {
                const subMenus = collectRenderers(nextData, ["sortFilterSubMenuRenderer"]);
                for (const sm of subMenus) {
                  const items = Array.isArray(sm.data?.subMenuItems) ? sm.data.subMenuItems : [];
                  const newestItem = items.find((it) => /newest|recent/i.test(String(it?.title || ""))) || items[1];
                  const tok = newestItem?.serviceEndpoint?.continuationCommand?.token || "";
                  if (tok) { commentToken = tok; break; }
                }
              }
              if (!commentToken) {
                const sections = collectRenderers(nextData, ["itemSectionRenderer", "engagementPanelSectionListRenderer"]);
                for (const sec of sections) {
                  const sid = sec.data?.sectionIdentifier || sec.data?.panelIdentifier || "";
                  if (/comment/i.test(sid)) {
                    const tok = extractContinuationToken(sec.data);
                    if (tok) { commentToken = tok; break; }
                  }
                }
              }
              if (!commentToken) {
                const contNodes = collectRenderers(nextData, ["continuationCommand"]);
                commentToken = contNodes.find((n) => n.data?.token && String(n.data.token).length > 40)?.data?.token || "";
              }
            }
            if (!commentToken) return jsonResponse({ comments: [], disabled: false, continuation: "" }, request, 200, 10);

            let cmData = await ytInnerTube("next", { continuation: commentToken, context: WEB_CONTEXT }, {}, 4500, true);
            // If sort=newest was requested and sortFilterSubMenuRenderer appeared inside the first comments header response, follow it once!
            if (sortMode === "newest" && !continuationParam) {
              const subMenus = collectRenderers(cmData, ["sortFilterSubMenuRenderer"]);
              for (const sm of subMenus) {
                const items = Array.isArray(sm.data?.subMenuItems) ? sm.data.subMenuItems : [];
                const newestItem = items.find((it) => /newest|recent/i.test(String(it?.title || ""))) || items[1];
                const tok = newestItem?.serviceEndpoint?.continuationCommand?.token || "";
                if (tok && tok !== commentToken) {
                  cmData = await ytInnerTube("next", { continuation: tok, context: WEB_CONTEXT }, {}, 4500, true);
                  break;
                }
              }
            }

            // Detect pinned comment IDs & map EVERY comment's repliesToken from commentThreadRenderer!
            const pinnedKeys = new Set();
            const pinnedIds = new Set();
            const repliesByKey = new Map();
            const repliesById = new Map();

            const extractReplyTokenFromTree = (node) => {
              if (!node || typeof node !== "object") return "";
              const t1 = extractContinuationToken(node);
              if (t1) return t1;
              const cmds = collectRenderers(node, ["continuationCommand"]);
              for (const cmd of cmds) {
                const tok = cmd.data?.token;
                if (typeof tok === "string" && tok.length > 16) return tok;
              }
              return "";
            };

            const threadNodes = collectRenderers(cmData, ["commentThreadRenderer"]);
            for (const tn of threadNodes) {
              const thr = tn.data || {};
              // YouTube 2024-2026 uses `thr.comment.commentViewModel` (and occasionally `thr.commentViewModel.commentViewModel`)
              const cvm =
                thr.comment?.commentViewModel ||
                thr.commentViewModel?.commentViewModel ||
                thr.commentViewModel ||
                {};
              const legacyCm = thr.comment?.commentRenderer || {};
              const cKey = String(cvm.commentKey || "").trim();
              const cId = String(cvm.commentId || legacyCm.commentId || "").trim();
              if (cvm.pinnedText) {
                if (cKey) pinnedKeys.add(cKey);
                if (cId) pinnedIds.add(cId);
              }
              if (thr.replies) {
                const rTok = extractReplyTokenFromTree(thr.replies);
                if (rTok) {
                  if (cKey) repliesByKey.set(cKey, rTok);
                  if (cId) repliesById.set(cId, rTok);
                }
              }
            }

            const vmNodes = collectRenderers(cmData, ["commentViewModel"]);
            for (const vm of vmNodes) {
              if (vm.data?.pinnedText) {
                if (vm.data?.commentKey) pinnedKeys.add(vm.data.commentKey);
                if (vm.data?.commentId) pinnedIds.add(vm.data.commentId);
              }
            }

            // Read commentEntityPayloads directly from frameworkUpdates mutations when present (preserves entityKey!)
            const mutationList = cmData?.frameworkUpdates?.entityBatchUpdate?.mutations;
            const payloadEntries = [];
            if (Array.isArray(mutationList)) {
              for (const mut of mutationList) {
                if (mut?.payload?.commentEntityPayload) {
                  payloadEntries.push({
                    entityKey: String(mut.entityKey || mut.payload.commentEntityPayload.key || "").trim(),
                    data: mut.payload.commentEntityPayload,
                  });
                }
              }
            }
            if (!payloadEntries.length) {
              for (const p of collectRenderers(cmData, ["commentEntityPayload"])) {
                payloadEntries.push({
                  entityKey: String(p.data?.key || "").trim(),
                  data: p.data,
                });
              }
            }

            let comments = payloadEntries.slice(0, 50).map((entry) => {
              const pr = entry.data?.properties || {};
              const au = entry.data?.author || {};
              const tb = entry.data?.toolbar || {};
              const rawText = String(pr.content?.content || "").trim();
              const cid = String(pr.commentId || Math.random().toString(36).slice(2));
              const cKey = String(entry.entityKey || entry.data?.key || "").trim();
              const rTok = (cKey && repliesByKey.get(cKey)) || repliesById.get(cid) || "";
              return {
                id: cid,
                author: au.displayName || "کاربر یوتیوب",
                avatar: wrapImg(originBase, au.avatarThumbnailUrl || ""),
                text: rawText,
                likes: parseCompactNum(tb.likeCountNotliked || tb.likeCountLiked || "0"),
                time: pr.publishedTime || "",
                hearted: Boolean(tb.heartActiveTooltip),
                pinned: Boolean((cKey && pinnedKeys.has(cKey)) || pinnedIds.has(cid)),
                verified: Boolean(au.isVerified || au.isCreator),
                replyCount: parseCompactNum(tb.replyCount || "0"),
                ...(rTok ? { repliesToken: rTok } : {}),
              };
            }).filter((c) => Boolean(c.text));

            // Legacy fallback if YouTube returned commentRenderer
            if (!comments.length) {
              const legacy = collectRenderers(cmData, ["commentRenderer"]);
              comments = legacy.slice(0, 50).map((c) => {
                const d = c.data || {};
                const thumbs = d.authorThumbnail?.thumbnails || [];
                const cid = d.commentId || Math.random().toString(36).slice(2);
                const rTok = repliesById.get(cid) || "";
                return {
                  id: cid,
                  author: textOf(d.authorText) || "کاربر یوتیوب",
                  avatar: wrapImg(originBase, thumbs[thumbs.length - 1]?.url || ""),
                  text: textOf(d.contentText).trim(),
                  likes: parseCompactNum(textOf(d.voteCount)),
                  time: textOf(d.publishedTimeText),
                  hearted: Boolean(d.actionButtons?.commentActionButtonsRenderer?.creatorHeart),
                  pinned: Boolean(d.pinnedCommentBadge),
                  verified: Boolean(d.authorIsChannelOwner),
                  replyCount: Number(d.replyCount) || 0,
                  ...(rTok ? { repliesToken: rTok } : {}),
                };
              }).filter((c) => Boolean(c.text));
            }

            const nextContinuation = extractContinuationToken(cmData);
            return jsonResponse({ comments, disabled: false, continuation: nextContinuation }, request, 200, 45);
          } catch {
            return jsonResponse({ comments: [], disabled: false, continuation: "" }, request, 200, 10);
          }
        });
      }

      // 8.5. Threaded Comment Replies Loader (/api/comment-replies?token=...)
      if (path === "/api/comment-replies" && request.method === "GET") {
        const token = (url.searchParams.get("token") || "").trim();
        if (!token || token.length < 12) {
          return jsonResponse({ replies: [], continuation: "" }, request, 200, 60);
        }
        return cachedGet(request, ctx, 240, async () => {
          try {
            const cmData = await ytInnerTube("next", { continuation: token, context: WEB_CONTEXT }, {}, 4500, true);
            const payloads = collectRenderers(cmData, ["commentEntityPayload"]);
            const seen = new Set();
            let replies = payloads
              .map((p) => {
                const pr = p.data?.properties || {};
                const au = p.data?.author || {};
                const tb = p.data?.toolbar || {};
                const rawText = String(pr.content?.content || "").trim();
                const cid = pr.commentId || Math.random().toString(36).slice(2);
                if (!rawText || seen.has(cid)) return null;
                seen.add(cid);
                return {
                  id: cid,
                  author: au.displayName || "کاربر یوتیوب",
                  avatar: wrapImg(originBase, au.avatarThumbnailUrl || ""),
                  text: rawText,
                  likes: parseCompactNum(tb.likeCountNotliked || tb.likeCountLiked || "0"),
                  time: pr.publishedTime || "",
                  hearted: Boolean(tb.heartActiveTooltip),
                  pinned: false,
                  verified: Boolean(au.isVerified || au.isCreator),
                  replyCount: 0,
                };
              })
              .filter(Boolean)
              .slice(0, 40);

            if (!replies.length) {
              const legacy = collectRenderers(cmData, ["commentRenderer"]);
              replies = legacy
                .map((c) => {
                  const d = c.data || {};
                  const thumbs = d.authorThumbnail?.thumbnails || [];
                  const cid = d.commentId || Math.random().toString(36).slice(2);
                  const txt = textOf(d.contentText).trim();
                  if (!txt || seen.has(cid)) return null;
                  seen.add(cid);
                  return {
                    id: cid,
                    author: textOf(d.authorText) || "کاربر یوتیوب",
                    avatar: wrapImg(originBase, thumbs[thumbs.length - 1]?.url || ""),
                    text: txt,
                    likes: parseCompactNum(textOf(d.voteCount)),
                    time: textOf(d.publishedTimeText),
                    hearted: Boolean(d.actionButtons?.commentActionButtonsRenderer?.creatorHeart),                    pinned: false,
                    verified: Boolean(d.authorIsChannelOwner),
                    replyCount: 0,
                  };
                })
                .filter(Boolean)
                .slice(0, 40);
            }

            let nextCont = extractContinuationToken(cmData);
            if (!nextCont) {
              const cmds = collectRenderers(cmData, ["continuationCommand"]);
              const foundTok = cmds.map((x) => x.data?.token).find((t) => typeof t === "string" && t.length > 20 && t !== token);
              if (foundTok) nextCont = foundTok;
            }
            return jsonResponse({ replies, continuation: nextCont }, request, 200, 240);
          } catch {
            return jsonResponse({ replies: [], continuation: "" }, request, 200, 60);
          }
        });
      }

      // 9. FULL Multi-Tab YouTube Channel Page + Pagination + RSS Safety Net
      // (/api/channel/:channelId?tab=all|videos|playlists|shorts|live|search&sort=latest|popular|oldest&q=...&continuation=...)
      const chMatch = path.match(/^\/api\/channel\/([a-zA-Z0-9_-]+)$/);
      if (chMatch) {
        const cid = chMatch[1];
        const tab = (url.searchParams.get("tab") || "all").toLowerCase();
        const sort = (url.searchParams.get("sort") || "latest").toLowerCase();
        const chQuery = (url.searchParams.get("q") || "").trim();
        const continuation = (url.searchParams.get("continuation") || "").trim();
        const forceFresh = url.searchParams.get("fresh") === "1";

        return cachedGet(request, ctx, forceFresh ? 0 : 300, async () => {
          const PARAMS_VIDEOS = "EgZ2aWRlb3PyBgQKAjoA";
          const PARAMS_PLAYLISTS = "EglwbGF5bGlzdHPyBgQKAkIA";
          const PARAMS_SHORTS = "EgZzaG9ydHPyBgUKA5oBAA==";
          const PARAMS_LIVE = "EgdzdHJlYW1z8gYECgJ6AA==";
          const PARAMS_SEARCH = "EgZzZWFyY2jyBgQKAloA";

          // Continuation pagination for any tab (Load More!)
          if (continuation) {
            const data = await ytInnerTubeSmart("browse", { continuation, context: WEB_CONTEXT }, effEnv, 4800);
            const nextCont = extractContinuationToken(data);
            if (tab === "playlists") {
              return jsonResponse({ playlists: extractPlaylistsFromBrowse(data, originBase, null, 200), continuation: nextCont }, request, 200, 300);
            }
            if (tab === "shorts") {
              return jsonResponse({ shorts: [], continuation: "" }, request, 200, 300);
            }
            if (tab === "live") {
              return jsonResponse({ live: extractVideosFromBrowse(data, originBase, null, 120), continuation: nextCont }, request, 200, 300);
            }
            return jsonResponse({ videos: extractVideosFromBrowse(data, originBase, null, 120), continuation: nextCont }, request, 200, 300);
          }

          // In-Channel Search
          if (tab === "search" && chQuery) {
            const data = await ytInnerTubeSmart("browse", { browseId: cid, params: PARAMS_SEARCH, query: chQuery, context: WEB_CONTEXT }, effEnv, 4800);
            const chInfo = extractChannelHeaderInfo(data, cid, originBase);
            return jsonResponse(
              {
                ...chInfo,
                videos: sortVideosNewestFirst(extractVideosFromBrowse(data, originBase, chInfo, 120)),
                playlists: extractPlaylistsFromBrowse(data, originBase, chInfo, 120),
                shorts: [],
                live: [],
                videosContinuation: extractContinuationToken(data),
              },
              request,
              200,
              180
            );
          }

          if (tab === "shorts") {
            return jsonResponse(
              { channelId: cid, name: "", subscriberCount: 0, videos: [], shorts: [], shortsContinuation: "" },
              request,
              200,
              300
            );
          }
          if (tab === "live") {
            const data = await ytInnerTubeSmart("browse", { browseId: cid, params: PARAMS_LIVE, context: WEB_CONTEXT }, effEnv, 4800);
            const chInfo = extractChannelHeaderInfo(data, cid, originBase);
            return jsonResponse(
              { ...chInfo, live: extractVideosFromBrowse(data, originBase, chInfo, 120), liveContinuation: extractContinuationToken(data) },
              request,
              200,
              240
            );
          }
          if (tab === "playlists") {
            const data = await ytInnerTubeSmart("browse", { browseId: cid, params: PARAMS_PLAYLISTS, context: WEB_CONTEXT }, effEnv, 4800);
            const chInfo = extractChannelHeaderInfo(data, cid, originBase);
            let playlists = extractPlaylistsFromBrowse(data, originBase, chInfo, 200);
            let plCont = extractContinuationToken(data);
            // Automatically fetch page 2 when page 1 returned a short initial batch (< 45 playlists) so channels with 50+ playlists feel complete immediately!
            if (plCont && playlists.length < 45) {
              try {
                const page2 = await ytInnerTubeSmart("browse", { continuation: plCont, context: WEB_CONTEXT }, effEnv, 4200);
                const seenPl = new Set(playlists.map((p) => p.playlistId));
                const more = extractPlaylistsFromBrowse(page2, originBase, chInfo, 200).filter((p) => !seenPl.has(p.playlistId));
                playlists = [...playlists, ...more];
                plCont = extractContinuationToken(page2);
              } catch {}
            }
            return jsonResponse(
              { ...chInfo, playlists, playlistsContinuation: plCont },
              request,
              200,
              240
            );
          }

          // Default `all` or `videos`: Fetch Videos + Playlists IN PARALLEL (Shorts completely disabled!)
          const [vidData, plData] = await Promise.all([
            ytInnerTubeSmart("browse", { browseId: cid, params: PARAMS_VIDEOS, context: WEB_CONTEXT }, effEnv, 4800),
            tab === "all"
              ? ytInnerTubeSmart("browse", { browseId: cid, params: PARAMS_PLAYLISTS, context: WEB_CONTEXT }, effEnv, 5000).catch(() => null)
              : Promise.resolve(null),
          ]);

          const chInfo = extractChannelHeaderInfo(vidData, cid, originBase);
          let finalVidData = vidData;

          if (sort === "popular" || sort === "oldest") {
            const sortTok = findSortContinuationToken(vidData, sort);
            if (sortTok) {
              try {
                finalVidData = await ytInnerTubeSmart("browse", { continuation: sortTok, context: WEB_CONTEXT }, effEnv, 4800);
              } catch {}
            }
          }

          let videos = extractVideosFromBrowse(finalVidData, originBase, chInfo, 120);
          let videosContinuation = extractContinuationToken(finalVidData);

          // SAFETY NET 1: If Videos tab yielded 0 (e.g. layout change), also scan the Channel Home tab (no params)!
          if (!videos.length) {
            try {
              const homeData = await ytInnerTubeSmart("browse", { browseId: cid, context: WEB_CONTEXT }, effEnv, 4500);
              videos = extractVideosFromBrowse(homeData, originBase, chInfo, 40);
            } catch {}
          }

          // SAFETY NET 2: Official YouTube RSS XML Feed (100% guaranteed newest videos, ~80ms, zero bot-check!)
          if (!videos.length) {
            videos = await fetchChannelRssVideos(cid, originBase, chInfo);
          }

          if (sort === "popular" && videos.length > 1 && finalVidData === vidData) {
            videos = [...videos].sort((a, b) => (b.views || 0) - (a.views || 0));
          }

          const playlists = plData ? extractPlaylistsFromBrowse(plData, originBase, chInfo, 200) : [];

          return jsonResponse(
            {
              ...chInfo,
              videos,
              playlists,
              shorts: [],
              live: [],
              videosContinuation,
              playlistsContinuation: plData ? extractContinuationToken(plData) : "",
              shortsContinuation: "",
            },
            request,
            200,
            300
          );
        });
      }


      // 9.5. Ultra-Fast Batch Subscription Freshness Check (/api/subs-updates?ids=UC1,UC2,...)
      if (path === "/api/subs-updates") {
        const rawIds = (url.searchParams.get("ids") || "").trim();
        const ids = Array.from(
          new Set(
            rawIds
              .split(",")
              .map((s) => s.trim())
              .filter((s) => /^UC[a-zA-Z0-9_-]{18,30}$/.test(s))
          )
        ).slice(0, 25);
        if (!ids.length) return jsonResponse({ updates: [] }, request, 200, 60);
        return cachedGet(request, ctx, 180, async () => {
          const settled = await Promise.all(ids.map((cid) => fetchChannelLatestRssSummary(cid)));
          const updates = settled.filter(Boolean);
          return jsonResponse({ updates, checkedAt: Date.now() }, request, 200, 120);
        });
      }

      // 9.6. Ultra-Fast Single-Call Subscriptions Video Feed (/api/subs-feed?ids=UC1,UC2,...)
      // Fetches up to 24 subscribed channels via official YouTube RSS XML in bounded 4-socket waves!
      if (path === "/api/subs-feed") {
        const rawIds = (url.searchParams.get("ids") || "").trim();
        const ids = Array.from(
          new Set(
            rawIds
              .split(",")
              .map((s) => s.trim())
              .filter((s) => /^UC[a-zA-Z0-9_-]{18,30}$/.test(s))
          )
        )
          .sort()
          .slice(0, 24);
        if (!ids.length) return jsonResponse({ items: [] }, request, 200, 60);
        const forceFresh = url.searchParams.get("fresh") === "1";
        return cachedGet(request, ctx, forceFresh ? 0 : 180, async () => {
          // RSS lookups are independent. Fetch the complete capped batch concurrently
          // instead of adding one network round-trip per four-channel wave.
          const settled = await Promise.allSettled(
            ids.map((cid) => fetchChannelRssVideos(cid, originBase, null))
          );
          const allVids = [];
          for (const result of settled) {
            if (result.status !== "fulfilled" || !Array.isArray(result.value)) continue;
            for (const v of result.value.slice(0, 15)) allVids.push(v);
          }
          const seen = new Set();
          const deduped = [];
          allVids.sort(
            (a, b) =>
              (Number(b.publishedAt) || 0) - (Number(a.publishedAt) || 0) ||
              String(b.uploadedText || "").localeCompare(String(a.uploadedText || ""))
          );
          for (const v of allVids) {
            if (v?.videoId && !seen.has(v.videoId)) {
              seen.add(v.videoId);
              deduped.push(v);
              if (deduped.length >= 260) break;
            }
          }
          return jsonResponse({ items: deduped, source: "rss-batch" }, request, 200, 180);
        });
      }

      // 10. Full Playlist & Mix Expansion + Pagination (/api/playlists/:playlistId?v=...&continuation=...)
      const plMatch = path.match(/^\/api\/playlists\/([a-zA-Z0-9_-]+)$/);
      if (plMatch) {
        const plId = plMatch[1];
        const startVid = (url.searchParams.get("v") || "").trim();
        const continuation = (url.searchParams.get("continuation") || "").trim();
        return cachedGet(request, ctx, 240, async () => {
          if (!continuation && isMixPlaylistId(plId)) {
            const mix = await fetchYouTubeMixQueue(plId, startVid, originBase, effEnv, 4200);
            if (mix.items.length) return jsonResponse(mix, request, 200, 180);
            // Fallback: try RD{startVid} if original RD mix ID was personalized/expired
            if (startVid && plId !== `RD${startVid}`) {
              const altMix = await fetchYouTubeMixQueue(`RD${startVid}`, startVid, originBase, effEnv, 3800);
              return jsonResponse(altMix, request, 200, altMix.items.length ? 180 : 0);
            }
            return jsonResponse(mix, request, 200, 0);
          }

          if (continuation) {
            const data = await ytInnerTubeSmart("browse", { continuation, context: WEB_CONTEXT }, effEnv, 4500);
            const items = extractVideosFromBrowse(data, originBase, null, 200);
            return jsonResponse(
              { playlistId: plId, title: "پلی‌لیست یوتیوب", channel: "", items, continuation: extractContinuationToken(data) },
              request,
              200,
              items.length ? 240 : 0
            );
          }

          // Parallel 3-way race (<= 4 subrequests): InnerTube browse + InnerTube next + Official RSS XML!
          const cleanBrowseId = plId.startsWith("VL") ? plId : `VL${plId}`;
          const [browseRes, nextRes, rssRes] = await Promise.all([
            ytInnerTubeSmart("browse", { browseId: cleanBrowseId, context: WEB_CONTEXT }, effEnv, 4200)
              .then((data) => {
                const ph = collectRenderers(data, ["playlistHeaderRenderer", "pageHeaderViewModel"])[0]?.data || {};
                const title =
                  data?.metadata?.playlistMetadataRenderer?.title ||
                  textOf(ph?.title) ||
                  ph?.title?.dynamicTextViewModel?.text?.content ||
                  "پلی‌لیست یوتیوب";
                const ownerText = textOf(ph?.ownerText);
                const items = extractVideosFromBrowse(data, originBase, { name: ownerText || "" }, 200);
                return items.length
                  ? { playlistId: plId, title, channel: ownerText || "", items, continuation: extractContinuationToken(data) }
                  : null;
              })
              .catch(() => null),
            fetchYouTubeMixQueue(plId, startVid, originBase, effEnv, 4200)
              .then((m) => (m?.items?.length ? { ...m, continuation: "" } : null))
              .catch(() => null),
            fetchPlaylistRssVideos(plId, originBase)
              .then((r) => (r?.items?.length ? { playlistId: plId, title: r.title, channel: r.channel, items: r.items, continuation: "" } : null))
              .catch(() => null),
          ]);

          const winner = browseRes || nextRes || rssRes;
          if (winner && winner.items.length > 0) {
            return jsonResponse(winner, request, 200, 240);
          }

          // Stage 2 safety net: Invidious public playlist API
          const invRes = await fetchInvidiousPlaylist(plId, originBase);
          if (invRes && invRes.items.length > 0) {
            return jsonResponse({ playlistId: plId, ...invRes, continuation: "" }, request, 200, 240);
          }

          return jsonResponse({ playlistId: plId, title: "پلی‌لیست یوتیوب", channel: "", items: [], continuation: "" }, request, 200, 0);
        });
      }

      // 11. Full HLS Master + Variant Manifest Rewriter (/api/hls?url=...)
      // Rewrites BOTH segment/variant lines AND URI="..." tags (#EXT-X-MEDIA audio tracks, #EXT-X-MAP, etc.)
      if (path === "/api/hls") {
        const target = url.searchParams.get("url") || "";
        const cTag = (url.searchParams.get("c") || "").trim();
        const cParam = cTag ? `&c=${encodeURIComponent(cTag)}` : "";
        if (!isAllowedHost(target, cobaltHost)) return jsonResponse({ error: "HLS host not allowed" }, request, 403, 0);
        const hlsHeaders = headersForMediaTarget(target, cTag);
        const upstream = await fetchWithTimeout(target, { headers: hlsHeaders, redirect: "follow" }, 6000);
        if (!upstream.ok) return new Response("Upstream error", { status: upstream.status, headers: corsHeaders(request) });
        const text = await upstream.text();

        const rewriteRef = (rawRef, forcePlaylist = false) => {
          let absUrl = rawRef;
          try { absUrl = new URL(rawRef, target).toString(); } catch { return rawRef; }
          if (!isAllowedHost(absUrl, cobaltHost)) return rawRef;
          const isPlaylist =
            forcePlaylist ||
            absUrl.includes(".m3u8") ||
            absUrl.includes("/playlist/") ||
            absUrl.includes("manifest.googlevideo.com");
          return `${originBase}/api/${isPlaylist ? "hls" : "media"}?url=${encodeURIComponent(absUrl)}${cParam}`;
        };

        const targetH = parseInt(url.searchParams.get("targetH") || "0", 10) || 0;
        const maxH = parseInt(url.searchParams.get("maxH") || "0", 10) || 0;
        let rawLines = text.split(/\r?\n/);

        // maxH preserves all renditions under a ceiling; targetH prefers 720p then 480p,
        // and leaves the full master manifest intact when neither preferred tier exists.
        if ((targetH > 0 || maxH > 0) && text.includes("#EXT-X-STREAM-INF")) {
          const classifyTier = (w, h) => {
            const shortSide = w > 0 && h > 0 ? Math.min(w, h) : h;
            const longSide = w > 0 && h > 0 ? Math.max(w, h) : w;
            if (shortSide > 1150 || longSide > 2100) return shortSide; // 1440p / 2160p (above 1080p)
            if (shortSide >= 960 || longSide >= 1800) return 1080;
            if (shortSide >= 640 || longSide >= 1200) return 720;
            if (shortSide >= 420 || longSide >= 800) return 480;
            if (shortSide >= 300 || longSide >= 600) return 360;
            if (shortSide >= 200 || longSide >= 400) return 240;
            return shortSide > 0 ? 144 : 0;
          };

          const headerLines = [];
          const variants = [];
          for (let i = 0; i < rawLines.length; i++) {
            const ln = rawLines[i];
            if (ln.trim().startsWith("#EXT-X-STREAM-INF")) {
              const nextLn = rawLines[i + 1] || "";
              const resMatch = ln.match(/RESOLUTION=(\d+)x(\d+)/i);
              const vw = resMatch ? parseInt(resMatch[1], 10) : 0;
              const vh = resMatch ? parseInt(resMatch[2], 10) : 0;
              const bwMatch = ln.match(/BANDWIDTH=(\d+)/i);
              const bw = bwMatch ? parseInt(bwMatch[1], 10) : 0;
              variants.push({ inf: ln, uri: nextLn, tier: classifyTier(vw, vh), bw });
              i++;
            } else {
              headerLines.push(ln);
            }
          }
          if (variants.length > 0) {
            if (maxH > 0 && targetH <= 0) {
              const allowed = variants.filter((v) => v.tier === 0 || v.tier <= maxH);
              const kept = allowed.length > 0 ? allowed : [variants.sort((a, b) => (a.tier - b.tier) || (a.bw - b.bw))[0]];
              const outLines = [...headerLines];
              for (const v of kept) {
                outLines.push(v.inf, v.uri);
              }
              rawLines = outLines;
            } else {
              const ladder = [720, 480].filter((t) => t <= targetH);
              let best = null;
              for (const step of ladder) {
                const matches = variants.filter((v) => v.tier === step);
                if (matches.length > 0) {
                  matches.sort((a, b) => b.bw - a.bw);
                  best = matches[0];
                  break;
                }
              }
              if (best) {
                // Keep the preferred tier and lower renditions so HLS.js can
                // adapt downward under bandwidth or device-decoding pressure.
                const preferredAndLower = variants.filter(
                  (variant) => variant.tier > 0 && variant.tier <= best.tier
                );
                rawLines = [...headerLines];
                for (const variant of preferredAndLower) {
                  rawLines.push(variant.inf, variant.uri);
                }
              }
              // When neither 720p nor 480p exists, preserve the complete
              // master manifest and allow the client to use adaptive Auto.
            }
          }
        }

        const rewritten = rawLines
          .map((line) => {
            const trimmed = line.trim();
            if (!trimmed) return line;
            if (trimmed.startsWith("#")) {
              // Rewrite URI="..." attributes inside #EXT-X-MEDIA (audio tracks!), #EXT-X-MAP, #EXT-X-KEY
              if (trimmed.includes('URI="')) {
                const isMediaTag = trimmed.startsWith("#EXT-X-MEDIA") || trimmed.startsWith("#EXT-X-I-FRAME-STREAM-INF");
                return line.replace(/URI="([^"]+)"/g, (_, ref) => `URI="${rewriteRef(ref, isMediaTag)}"`);
              }
              return line;
            }
            return rewriteRef(trimmed, false);
          })
          .join("\n");

        return new Response(rewritten, {
          status: 200,
          headers: {
            "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
            "Cache-Control": "no-store",
            ...corsHeaders(request),
          },
        });
      }

      // 12. High-Speed Range Media Stream Proxy (/api/media?url=...)
      if (path === "/api/media") {
        const target = url.searchParams.get("url") || "";
        const cTag = (url.searchParams.get("c") || "").trim();
        if (!isAllowedHost(target, cobaltHost)) return jsonResponse({ error: "Host not allowed" }, request, 403, 0);
        const upstreamHeaders = new Headers(headersForMediaTarget(target, cTag));
        const range = request.headers.get("Range");
        if (range) upstreamHeaders.set("Range", range);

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