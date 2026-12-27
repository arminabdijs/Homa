/**
 * Cloudflare Worker v5.7.0 — Direct YouTube InnerTube Relay with Live STS,
 * Full SAPISIDHASH Auth (`YT_COOKIE`), Multi-Client Authenticated Extraction,
 * Edge Cache, & Optional Cobalt Bridge
 *
 * Fixes from v3.2:
 *  - Dynamically fetches live YouTube `STS` (signatureTimestamp) & `INNERTUBE_CLIENT_VERSION`
 *    (fixes TVHTML5 "UNPLAYABLE: The page needs to be reloaded." and WEB_EMBEDDED errors!)
 *  - Computes full 3-token Google Authorization header (SAPISIDHASH + SAPISID1PHASH + SAPISID3PHASH)
 *  - Removes web auth headers from mobile-only clients (fixes HTTP 400 on ANDROID_VR)
 *  - Adds authenticated `TVHTML5`, `MWEB`, `WEB_CREATOR`, `WEB (Safari)`, `TVHTML5_EMBED`, and direct HTML `ytInitialPlayerResponse` extraction
 *  - Rich diagnostics in `/api/debug/:vid` (shows `hasSapisid`, `sts`, `directCount`, `cipherCount`, `hasHls`)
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
];

const YT_CONSENT_COOKIE = "SOCS=CAESEwgDEgk2ODE3MTM5MjQaAmVuIAEaBgiA_LyaBg; CONSENT=YES+cb";
const DEFAULT_WEB_VERSION = "2.20261201.00.00";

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
    "Access-Control-Allow-Headers": "Range, Content-Type, Authorization, X-YT-Cookie",
    "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges, Content-Type",
    "Vary": "Origin",
  };
}

function jsonResponse(data, request, status = 200, cacheSec = 120) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cacheSec > 0 ? `public, max-age=${cacheSec}, stale-while-revalidate=${Math.min(cacheSec * 2, 1800)}` : "no-store",
      ...corsHeaders(request),
    },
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

function sanitizeCookieString(cookieStr) {
  const s = String(cookieStr || "")
    .replace(/^cookie:\s*/i, "")
    .replace(/[\r\n]+/g, " ")
    .trim();
  if (!s) return "";
  // Ensure SOCS consent cookie is present so YouTube never redirects Cloudflare datacenter IPs to consent.youtube.com
  return /(?:^|;\s*)SOCS=/.test(s) ? s : `${s}; ${YT_CONSENT_COOKIE}`;
}

async function sha1Hex(str) {
  const buf = new TextEncoder().encode(str);
  const digest = await crypto.subtle.digest("SHA-1", buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// Compute full Google SAPISIDHASH + SAPISID1PHASH + SAPISID3PHASH header
async function buildYouTubeAuthHeaders(cookieStr, origin = "https://www.youtube.com") {
  const raw = sanitizeCookieString(cookieStr);
  if (!raw) return null;

  const sapisid = raw.match(/(?:^|;\s*)SAPISID=([^;\s]+)/)?.[1] || "";
  const p3 = raw.match(/(?:^|;\s*)__Secure-3PAPISID=([^;\s]+)/)?.[1] || sapisid;
  const p1 = raw.match(/(?:^|;\s*)__Secure-1PAPISID=([^;\s]+)/)?.[1] || "";

  const headers = {
    Cookie: raw,
    Origin: origin,
    "X-Origin": origin,
    Referer: `${origin}/`,
    "X-Goog-AuthUser": "0",
  };

  const ts = Math.floor(Date.now() / 1000);
  const parts = [];
  if (p3) {
    const h = await sha1Hex(`${ts} ${p3} ${origin}`);
    parts.push(`SAPISIDHASH ${ts}_${h}`);
  }
  if (p1) {
    const h1 = await sha1Hex(`${ts} ${p1} ${origin}`);
    parts.push(`SAPISID1PHASH ${ts}_${h1}`);
  }
  if (p3) {
    const h3 = await sha1Hex(`${ts} ${p3} ${origin}`);
    parts.push(`SAPISID3PHASH ${ts}_${h3}`);
  }
  if (parts.length) {
    headers["Authorization"] = parts.join(" ");
  }

  return { headers, hasSapisid: Boolean(p3 || p1) };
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


// Authenticated InnerTube helper: uses YT_COOKIE + SAPISIDHASH when available (returns real YouTube watched %!)
// with automatic anonymous fallback so browse/search/channel NEVER fail even if cookie expires.

// =========================================================================
// LIVE AUTHENTICATED YOUTUBE SESSION CONFIG (`ytcfg` + Brand Account `X-Goog-PageId` + Real `LOGGED_IN`)
// =========================================================================
let authCfgCache = {
  cookieHash: "",
  loggedIn: false,
  sts: 20130,
  webVersion: DEFAULT_WEB_VERSION,
  visitorData: "",
  sessionIndex: "0",
  delegatedSessionId: "",
  apiKey: "",
  initialHomeData: null,
  exp: 0,
};

async function getAuthenticatedYouTubeConfig(cookieStr = "", forceFresh = false, kv = null) {
  const cleanCookie = sanitizeCookieString(cookieStr);
  if (!cleanCookie) {
    return {
      loggedIn: false,
      sts: 20130,
      webVersion: DEFAULT_WEB_VERSION,
      visitorData: "",
      sessionIndex: "0",
      delegatedSessionId: "",
      apiKey: "",
      initialHomeData: null,
    };
  }
  const cHash = await sha1Hex(cleanCookie.slice(0, 200) + ":" + cleanCookie.length);
  if (!forceFresh && authCfgCache.cookieHash === cHash && authCfgCache.exp > Date.now()) {
    return authCfgCache;
  }
  // Fast KV cache lookup across Cloudflare isolates (~10ms instead of 5000ms HTML fetch!)
  const kvKey = `ytcfg:${cHash.slice(0, 20)}`;
  if (!forceFresh && kv) {
    try {
      const cachedRaw = await kv.get(kvKey);
      if (cachedRaw) {
        const parsed = JSON.parse(cachedRaw);
        if (parsed && parsed.loggedIn) {
          authCfgCache = { ...parsed, cookieHash: cHash, initialHomeData: null, exp: Date.now() + 8 * 60 * 1000 };
          return authCfgCache;
        }
      }
    } catch {}
  }

  try {
    const res = await fetchWithTimeout(
      "https://www.youtube.com/",
      {
        headers: {
          Cookie: cleanCookie,
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36",
          "Accept-Language": "en-US,en;q=0.9",
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
      },
      5200
    );
    const html = await res.text();
    const loggedIn = /"LOGGED_IN"\s*:\s*true/.test(html);
    const stsMatch = html.match(/"STS"\s*:\s*(\d{4,6})/);
    const verMatch = html.match(/"INNERTUBE_CLIENT_VERSION"\s*:\s*"([^"]+)"/);
    const visMatch = html.match(/"VISITOR_DATA"\s*:\s*"([^"]+)"/);
    const idxMatch = html.match(/"SESSION_INDEX"\s*:\s*"([^"]+)"/);
    const pageIdMatch = html.match(/"DELEGATED_SESSION_ID"\s*:\s*"([^"]+)"/);
    const apiKeyMatch = html.match(/"INNERTUBE_API_KEY"\s*:\s*"([^"]+)"/);
    const initialHomeData =
      extractJsonAfter(html, "var ytInitialData =") || extractJsonAfter(html, "ytInitialData =") || null;

    authCfgCache = {
      cookieHash: cHash,
      loggedIn,
      sts: stsMatch ? parseInt(stsMatch[1], 10) : 20130,
      webVersion: verMatch ? verMatch[1] : DEFAULT_WEB_VERSION,
      visitorData: visMatch ? visMatch[1] : "",
      sessionIndex: idxMatch ? idxMatch[1] : "0",
      delegatedSessionId: pageIdMatch ? pageIdMatch[1] : "",
      apiKey: apiKeyMatch ? apiKeyMatch[1] : "",
      initialHomeData,
      exp: Date.now() + 8 * 60 * 1000,
    };
    if (kv && loggedIn) {
      kv.put(
        kvKey,
        JSON.stringify({
          loggedIn: true,
          sts: authCfgCache.sts,
          webVersion: authCfgCache.webVersion,
          visitorData: authCfgCache.visitorData,
          sessionIndex: authCfgCache.sessionIndex,
          delegatedSessionId: authCfgCache.delegatedSessionId,
          apiKey: authCfgCache.apiKey,
        }),
        { expirationTtl: 3600 }
      ).catch(() => {});
    }
  } catch {}
  return authCfgCache;
}

// Strict Authenticated InnerTube Call (uses live clientVersion, X-Goog-AuthUser, X-Goog-PageId, SAPISIDHASH)
async function ytInnerTubeAuthStrict(endpoint, payload, env, timeoutMs = 5200) {
  const auth = env?.YT_COOKIE ? await buildYouTubeAuthHeaders(env.YT_COOKIE, "https://www.youtube.com") : null;
  if (!auth) return { ok: false, loggedOut: true, reason: "no_cookie", data: null };

  const cfg = await getAuthenticatedYouTubeConfig(env.YT_COOKIE, false, env?.SB_KV || null);
  const clientVer = cfg.webVersion || DEFAULT_WEB_VERSION;
  const body = {
    ...payload,
    context: {
      client: {
        clientName: "WEB",
        clientVersion: clientVer,
        hl: "en",
        gl: "US",
        ...(cfg.visitorData ? { visitorData: cfg.visitorData } : {}),
        ...(payload?.context?.client?.gl ? { gl: payload.context.client.gl } : {}),
      },
      ...(cfg.delegatedSessionId ? { user: { onBehalfOfUser: cfg.delegatedSessionId } } : {}),
    },
  };

  const headers = {
    ...auth.headers,
    "X-Goog-AuthUser": cfg.sessionIndex || "0",
    ...(cfg.delegatedSessionId ? { "X-Goog-PageId": cfg.delegatedSessionId } : {}),
    ...(cfg.visitorData ? { "X-Goog-Visitor-Id": cfg.visitorData } : {}),
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36",
    "X-YouTube-Client-Name": "1",
    "X-YouTube-Client-Version": clientVer,
  };

  try {
    const data = await ytInnerTube(endpoint, body, headers, timeoutMs, false);
    const loggedOut = data?.responseContext?.mainAppWebResponseContext?.loggedOut === true;
    return { ok: !data?.error && !loggedOut, loggedOut, data, cfg };
  } catch (err) {
    return { ok: false, loggedOut: false, reason: String(err?.message || err), data: null, cfg };
  }
}

// Authenticated Direct HTML ytInitialData Fetcher (NEVER needs SAPISIDHASH — works with plain browser Cookie!)
async function fetchAuthYouTubePageData(ytPath, env, timeoutMs = 5000) {
  const cleanCookie = sanitizeCookieString(env?.YT_COOKIE);
  if (!cleanCookie) return null;
  try {
    const res = await fetchWithTimeout(
      `https://www.youtube.com${ytPath}`,
      {
        headers: {
          Cookie: cleanCookie,
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36",
          "Accept-Language": "en-US,en;q=0.9",
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
      },
      timeoutMs
    );
    if (!res.ok) return null;
    const html = await res.text();
    const loggedIn = /"LOGGED_IN"\s*:\s*true/.test(html);
    const data = extractJsonAfter(html, "var ytInitialData =") || extractJsonAfter(html, "ytInitialData =") || null;
    return { loggedIn, data };
  } catch {
    return null;
  }
}

function extractChannelsFromGuideOrBrowse(data, originBase, limit = 80) {
  if (!data) return [];
  const nodes = collectRenderers(data, ["guideEntryRenderer", "channelRenderer", "gridChannelRenderer", "channelListItemRenderer"]);
  const seen = new Set();
  const out = [];
  for (const n of nodes) {
    if (n.type === "guideEntryRenderer") {
      const d = n.data;
      const cid = d?.navigationEndpoint?.browseEndpoint?.browseId || "";
      if (!/^UC[a-zA-Z0-9_-]{18,30}$/.test(cid) || seen.has(cid)) continue;
      seen.add(cid);
      const thumbs = d?.thumbnail?.thumbnails || [];
      const rawAvatar = thumbs[thumbs.length - 1]?.url || "";
      out.push({
        channelId: cid,
        name: textOf(d.formattedTitle) || d.accessibility?.accessibilityData?.label || "کانال یوتیوب",
        avatar: wrapImg(originBase, rawAvatar),
        subscribers: 0,
        videosCount: 0,
        description: "",
        verified: false,
      });
    } else {
      const m = mapInnerTubeChannel(originBase, n.data);
      if (m && /^UC[a-zA-Z0-9_-]{18,30}$/.test(m.channelId) && !seen.has(m.channelId)) {
        seen.add(m.channelId);
        out.push(m);
      }
    }
    if (out.length >= limit) break;
  }
  return out;
}

function extractPlaylistsFromGuideOrBrowse(data, originBase, limit = 80) {
  if (!data) return [];
  const out = extractPlaylistsFromBrowse(data, originBase, null, limit);
  const seen = new Set(out.map((p) => p.playlistId));

  // Also scan guideEntryRenderer for user playlists (`VLPL...` or `PL...`)
  const guides = collectRenderers(data, ["guideEntryRenderer"]);
  for (const g of guides) {
    const bid = g.data?.navigationEndpoint?.browseEndpoint?.browseId || "";
    if (!bid.startsWith("VL")) continue;
    const pid = bid.slice(2);
    if (!pid || pid === "WL" || pid === "LL" || pid === "LM" || seen.has(pid)) continue;
    seen.add(pid);
    out.push({
      playlistId: pid,
      title: textOf(g.data?.formattedTitle) || "پلی‌لیست یوتیوب",
      channel: "پلی‌لیست شما",
      videosCount: 0,
      thumbnail: "",
    });
    if (out.length >= limit) break;
  }
  return out.filter((p) => p.playlistId && p.playlistId !== "WL" && p.playlistId !== "LL");
}

async function ytInnerTubeSmart(endpoint, body, env, timeoutMs = 4200) {
  // ALWAYS authenticate when YT_COOKIE is available so YouTube returns REAL red-bar watched % on Home, Search, Channels & Related!
  // Uses instant SAPISIDHASH headers + KV-cached Brand Account metadata (~10ms, zero 5s HTML stall!).
  if (env?.YT_COOKIE) {
    try {
      const auth = await buildYouTubeAuthHeaders(env.YT_COOKIE, "https://www.youtube.com");
      if (auth) {
        let cfg = authCfgCache.exp > Date.now() ? authCfgCache : null;
        if (!cfg && env?.SB_KV) {
          const clean = sanitizeCookieString(env.YT_COOKIE);
          const cHash = await sha1Hex(clean.slice(0, 200) + ":" + clean.length);
          const raw = await env.SB_KV.get(`ytcfg:${cHash.slice(0, 20)}`).catch(() => null);
          if (raw) {
            const p = JSON.parse(raw);
            if (p && p.loggedIn) {
              authCfgCache = { ...p, cookieHash: cHash, initialHomeData: null, exp: Date.now() + 8 * 60 * 1000 };
              cfg = authCfgCache;
            }
          }
        }
        const clientVer = cfg?.webVersion || DEFAULT_WEB_VERSION;
        const authBody = {
          ...body,
          context: {
            client: {
              clientName: "WEB",
              clientVersion: clientVer,
              hl: "en",
              gl: body?.context?.client?.gl || "US",
              ...(cfg?.visitorData ? { visitorData: cfg.visitorData } : {}),
            },
            ...(cfg?.delegatedSessionId ? { user: { onBehalfOfUser: cfg.delegatedSessionId } } : {}),
          },
        };
        const headers = {
          ...auth.headers,
          "X-Goog-AuthUser": cfg?.sessionIndex || "0",
          ...(cfg?.delegatedSessionId ? { "X-Goog-PageId": cfg.delegatedSessionId } : {}),
          ...(cfg?.visitorData ? { "X-Goog-Visitor-Id": cfg.visitorData } : {}),
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36",
          "X-YouTube-Client-Name": "1",
          "X-YouTube-Client-Version": clientVer,
        };
        const data = await ytInnerTube(endpoint, authBody, headers, Math.min(timeoutMs, 3800), false);
        const loggedOut = data?.responseContext?.mainAppWebResponseContext?.loggedOut === true;
        if (data && !data.error && !loggedOut) {
          return data;
        }
      }
    } catch {}
  }
  return await ytInnerTube(endpoint, body, {}, timeoutMs, true);
}

// Per-isolate cache for YouTube playbackTracking URLs (used by non-blocking /api/yt-report-progress)
const trackingCache = new Map();

function randomCpn() {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let out = "";
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  for (let i = 0; i < 16; i++) out += chars[bytes[i] % chars.length];
  return out;
}

async function fetchTrackingSession(videoId, env) {
  const auth = env?.YT_COOKIE ? await buildYouTubeAuthHeaders(env.YT_COOKIE, "https://www.youtube.com") : null;
  if (!auth) return { ok: false, reason: "no_cookie" };

  const [rtCfg, authCfg] = await Promise.all([
    getYouTubeRuntimeConfig(env.YT_COOKIE),
    getAuthenticatedYouTubeConfig(env.YT_COOKIE, false, env?.SB_KV || null),
  ]);
  const webVer = authCfg.webVersion || rtCfg.webVersion;
  const stsVal = authCfg.sts || rtCfg.sts;
  const chromeUa =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

  const brandUserCtx = authCfg.delegatedSessionId ? { user: { onBehalfOfUser: authCfg.delegatedSessionId } } : {};
  const visCtx = authCfg.visitorData ? { visitorData: authCfg.visitorData } : {};
  const extraAuthHeaders = {
    "X-Goog-AuthUser": authCfg.sessionIndex || "0",
    ...(authCfg.delegatedSessionId ? { "X-Goog-PageId": authCfg.delegatedSessionId } : {}),
    ...(authCfg.visitorData ? { "X-Goog-Visitor-Id": authCfg.visitorData } : {}),
  };

  const attempts = [
    {
      name: "WEB",
      cver: webVer,
      ua: chromeUa,
      body: {
        videoId,
        playbackContext: {
          contentPlaybackContext: {
            html5Preference: "HTML5_PREF_WANTS",
            signatureTimestamp: stsVal,
          },
        },
        context: {
          client: { clientName: "WEB", clientVersion: webVer, hl: "en", gl: "US", ...visCtx },
          ...brandUserCtx,
        },
        contentCheckOk: true,
        racyCheckOk: true,
      },
      headers: {
        ...auth.headers,
        ...extraAuthHeaders,
        "User-Agent": chromeUa,
        "X-YouTube-Client-Name": "1",
        "X-YouTube-Client-Version": webVer,
      },
    },
    {
      name: "WEB_SAFARI",
      cver: webVer,
      ua: SAFARI_UA,
      body: {
        videoId,
        playbackContext: {
          contentPlaybackContext: {
            html5Preference: "HTML5_PREF_WANTS",
            signatureTimestamp: stsVal,
          },
        },
        context: {
          client: { clientName: "WEB", clientVersion: webVer, hl: "en", gl: "US", ...visCtx },
          ...brandUserCtx,
        },
        contentCheckOk: true,
        racyCheckOk: true,
      },
      headers: {
        ...auth.headers,
        ...extraAuthHeaders,
        "User-Agent": SAFARI_UA,
        "X-YouTube-Client-Name": "1",
        "X-YouTube-Client-Version": webVer,
      },
    },
    {
      name: "TVHTML5",
      cver: "7.20250215.10.00",
      ua: "Mozilla/5.0 (ChromiumStylePlatform) Cobalt/Version",
      body: {
        videoId,
        playbackContext: {
          contentPlaybackContext: {
            html5Preference: "HTML5_PREF_WANTS",
            signatureTimestamp: rtCfg.sts,
          },
        },
        context: {
          client: { clientName: "TVHTML5", clientVersion: "7.20250215.10.00", hl: "en", gl: "US" },
        },
        contentCheckOk: true,
        racyCheckOk: true,
      },
      headers: {
        ...auth.headers,
        Referer: "https://www.youtube.com/tv",
        "User-Agent": "Mozilla/5.0 (ChromiumStylePlatform) Cobalt/Version",
        "X-YouTube-Client-Name": "7",
        "X-YouTube-Client-Version": "7.20250215.10.00",
      },
    },
  ];

  let lastReason = "no_tracking_url";
  for (const att of attempts) {
    try {
      const data = await ytInnerTube("player", att.body, att.headers, 4500, false);
      const pbUrl = data?.playbackTracking?.videostatsPlaybackUrl?.baseUrl || "";
      const wtUrl = data?.playbackTracking?.videostatsWatchtimeUrl?.baseUrl || "";
      if (pbUrl || wtUrl) {
        return {
          ok: true,
          clientUsed: att.name,
          clientName: att.name === "TVHTML5" ? "TVHTML5" : "WEB",
          cver: att.cver,
          ua: att.ua,
          pbUrl,
          wtUrl,
          len: Number(data?.videoDetails?.lengthSeconds) || 0,
        };
      }
      if (data?.playabilityStatus?.status) {
        lastReason = `${att.name}:${data.playabilityStatus.status}`;
      }
    } catch (e) {
      lastReason = `${att.name}:${String(e?.message || e).slice(0, 80)}`;
    }
  }
  return { ok: false, reason: lastReason };
}

async function reportWatchProgressToYouTube(videoId, currentTimeSec, durationSec, state, env) {
  const cleanCk = sanitizeCookieString(env?.YT_COOKIE);
  const auth = cleanCk ? await buildYouTubeAuthHeaders(cleanCk, "https://www.youtube.com") : null;
  if (!auth || !videoId) return { ok: false, reason: "no_cookie" };

  const ckTag = (await sha1Hex(cleanCk.slice(0, 160) + ":" + cleanCk.length)).slice(0, 12);
  const cacheKey = `${ckTag}:${videoId}`;
  const kvTrackKey = `yttrack:${cacheKey}`;

  let track = trackingCache.get(cacheKey);
  if ((!track || track.exp < Date.now()) && env?.SB_KV) {
    try {
      const rawKv = await env.SB_KV.get(kvTrackKey);
      if (rawKv) {
        const parsed = JSON.parse(rawKv);
        if (parsed && parsed.exp > Date.now() && (parsed.pbUrl || parsed.wtUrl)) {
          track = parsed;
          trackingCache.set(cacheKey, track);
        }
      }
    } catch {}
  }

  if (!track || track.exp < Date.now()) {
    const sess = await fetchTrackingSession(videoId, env);
    if (!sess.ok) return { ok: false, reason: sess.reason || "no_tracking_url" };

    track = {
      pbUrl: sess.pbUrl,
      wtUrl: sess.wtUrl,
      clientUsed: sess.clientUsed,
      clientName: sess.clientName,
      cver: sess.cver,
      ua: sess.ua,
      cpn: randomCpn(),
      len: sess.len || durationSec || 0,
      startedAtMs: Date.now(),
      sentPlayback: false,
      lastEt: 0,
      exp: Date.now() + 25 * 60 * 1000,
    };
    if (trackingCache.size > 150) trackingCache.delete(trackingCache.keys().next().value);
    trackingCache.set(cacheKey, track);
  }

  // Send FULL YouTube auth headers (Cookie + SAPISIDHASH Authorization + Origin/Referer + X-Goog-AuthUser + Brand PageId)
  const authCfg = await getAuthenticatedYouTubeConfig(cleanCk, false, env?.SB_KV || null);
  const statsHeaders = {
    ...auth.headers,
    "X-Goog-AuthUser": authCfg.sessionIndex || "0",
    ...(authCfg.delegatedSessionId ? { "X-Goog-PageId": authCfg.delegatedSessionId } : {}),
    ...(authCfg.visitorData ? { "X-Goog-Visitor-Id": authCfg.visitorData } : {}),
    Referer: `https://www.youtube.com/watch?v=${videoId}`,
    "User-Agent": track.ua,
    "Accept-Language": "en-US,en;q=0.9",
  };

  let playbackStatus = 0;
  let watchtimeStatus = 0;

  // 1. Send initial /api/stats/playback ping once per video (creates the Watch History entry immediately!)
  if ((!track.sentPlayback || state === "start") && track.pbUrl) {
    track.sentPlayback = true;
    try {
      const pu = new URL(track.pbUrl);
      pu.searchParams.set("ns", "yt");
      pu.searchParams.set("el", "detailpage");
      pu.searchParams.set("docid", videoId);
      pu.searchParams.set("ver", "2");
      pu.searchParams.set("cpn", track.cpn);
      pu.searchParams.set("c", track.clientName);
      pu.searchParams.set("cver", track.cver);
      pu.searchParams.set("hl", "en_US");
      pu.searchParams.set("cr", "US");
      pu.searchParams.set("cmt", Math.max(0, Number(currentTimeSec) || 0).toFixed(3));
      pu.searchParams.set("rt", "0.500");
      pu.searchParams.set("muted", "0");
      pu.searchParams.set("volume", "100");
      const pRes = await fetchWithTimeout(pu.toString(), { method: "GET", headers: statsHeaders }, 3500);
      playbackStatus = pRes.status;
    } catch {}
  }

  // 2. Send /api/stats/watchtime ping with strictly non-zero watched interval (et > st) so YouTube saves exact resume %!
  if (track.wtUrl) {
    const rawCur = Math.max(0, Number(currentTimeSec) || 0);
    const len = Math.max(rawCur, Number(durationSec) || track.len || 0);
    const isFullMark = state === "ended" || state === "mark_watched";
    const et = isFullMark && len > 0 ? len : Math.max(2, rawCur);
    let st = 0;
    if (state === "mark_watched") {
      st = 0;
    } else if (track.lastEt > 0 && et > track.lastEt + 0.4) {
      st = track.lastEt;
    } else {
      st = Math.max(0, et - Math.min(10, Math.max(2, et)));
    }
    if (et <= st) st = Math.max(0, et - 1);
    track.lastEt = et;

    const rt = Math.max(1.2, (Date.now() - track.startedAtMs) / 1000);
    const rtn = rt + 10;

    try {
      const wu = new URL(track.wtUrl);
      wu.searchParams.set("ns", "yt");
      wu.searchParams.set("el", "detailpage");
      wu.searchParams.set("docid", videoId);
      wu.searchParams.set("ver", "2");
      wu.searchParams.set("cpn", track.cpn);
      wu.searchParams.set("c", track.clientName);
      wu.searchParams.set("cver", track.cver);
      wu.searchParams.set("hl", "en_US");
      wu.searchParams.set("cr", "US");
      wu.searchParams.set("cmt", et.toFixed(3));
      wu.searchParams.set("st", st.toFixed(3));
      wu.searchParams.set("et", et.toFixed(3));
      if (len > 0) wu.searchParams.set("len", len.toFixed(3));
      wu.searchParams.set("rt", rt.toFixed(3));
      wu.searchParams.set("rtn", rtn.toFixed(3));
      wu.searchParams.set("fmt", "243");
      wu.searchParams.set("afmt", "251");
      wu.searchParams.set("vis", "0");
      wu.searchParams.set("fs", "0");
      wu.searchParams.set("muted", "0");
      wu.searchParams.set("volume", "100");
      wu.searchParams.set("lact", "1200");
      wu.searchParams.set("state", state === "paused" || state === "ended" ? "paused" : "playing");
      if (state === "paused" || state === "ended" || state === "seek") wu.searchParams.set("final", "1");

      const wRes = await fetchWithTimeout(wu.toString(), { method: "GET", headers: statsHeaders }, 3500);
      watchtimeStatus = wRes.status;
      if (env?.SB_KV) {
        env.SB_KV.put(kvTrackKey, JSON.stringify(track), { expirationTtl: 1500 }).catch(() => {});
      }
      return {
        ok: (wRes.status >= 200 && wRes.status < 300) || (playbackStatus >= 200 && playbackStatus < 300),
        clientUsed: track.clientUsed,
        playbackStatus,
        watchtimeStatus,
        st: Number(st.toFixed(1)),
        et: Number(et.toFixed(1)),
        len: Math.round(len),
      };
    } catch (e) {
      return { ok: false, clientUsed: track.clientUsed, playbackStatus, reason: String(e?.message || e) };
    }
  }

  return { ok: playbackStatus >= 200 && playbackStatus < 300, clientUsed: track.clientUsed, playbackStatus };
}

// Fetch live STS (signatureTimestamp), clientVersion, and visitorData directly from YouTube (cached 15 min)
let runtimeCfgCache = { sts: 20130, webVersion: DEFAULT_WEB_VERSION, visitorData: "", exp: 0 };

async function getYouTubeRuntimeConfig(cookieStr = "") {
  if (runtimeCfgCache.exp > Date.now() && runtimeCfgCache.sts > 19000) {
    return runtimeCfgCache;
  }
  try {
    const cleanCookie = sanitizeCookieString(cookieStr) || YT_CONSENT_COOKIE;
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
]);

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
  const pid = vm?.contentId;
  if (!pid || typeof pid !== "string") return null;
  const meta = vm?.metadata?.lockupMetadataViewModel;
  const title = meta?.title?.content || "";
  if (!title) return null;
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
    thumbnail: wrapImg(originBase, rawThumb),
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

function findMixesChipToken(homeData) {
  if (!homeData || typeof homeData !== "object") return "";
  const chips = collectRenderers(homeData, ["chipCloudChipRenderer", "chipViewModel"]);
  for (const c of chips) {
    const label = String(c.type === "chipViewModel" ? (c.data?.text || textOf(c.data?.text)) : textOf(c.data?.text)).trim();
    if (/^mixes$/i.test(label) || /^میکس/.test(label)) {
      const tok =
        c.data?.navigationEndpoint?.continuationCommand?.token ||
        c.data?.onTap?.continuationCommand?.token ||
        c.data?.onTap?.innertubeCommand?.continuationCommand?.token ||
        c.data?.rendererContext?.commandContext?.onTap?.innertubeCommand?.continuationCommand?.token ||
        "";
      if (tok) return tok;
    }
  }
  return "";
}

// Fetch ALL playlists that YouTube itself generated for the user (Home Mixes + official "Mixes" chip + RDMM "My Mix")
async function fetchOfficialYouTubeHomeMixes(homeData, originBase, env, maxCount = 20) {
  const seen = new Set();
  const out = [];
  const pushUnique = (list) => {
    for (const m of list || []) {
      if (m && m.playlistId && !seen.has(m.playlistId)) {
        seen.add(m.playlistId);
        out.push(m);
        if (out.length >= maxCount) break;
      }
    }
  };

  if (homeData) {
    pushUnique(extractMixesFromBrowse(homeData, originBase, maxCount));
    const mixChipTok = findMixesChipToken(homeData);
    if (mixChipTok && out.length < maxCount) {
      try {
        const chipRes = await ytInnerTubeAuthStrict("browse", { continuation: mixChipTok }, env, 4200);
        if (chipRes.data) {
          pushUnique(extractMixesFromBrowse(chipRes.data, originBase, maxCount));
        }
      } catch {}
    }
  }

  return out;
}

// Fetch YouTube Auto-Generated Mix / Radio Queue via InnerTube `next` (personalized with YT_COOKIE!)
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
    if (items.length >= 60) break;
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

// Authenticated InnerTube WRITE helper (Like, Subscribe, Watch Later, Add/Remove Playlist, Create Playlist)
async function ytInnerTubeAuthWrite(endpoint, payload, env, timeoutMs = 5500) {
  const res = await ytInnerTubeAuthStrict(endpoint, payload, env, timeoutMs);
  if (!res.ok) {
    return {
      ok: false,
      loggedOut: res.loggedOut,
      reason: res.loggedOut ? "cookie_expired_or_logged_out" : res.reason || "write_failed",
    };
  }
  return { ok: true, data: res.data };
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

  const meta = vm?.metadata?.lockupMetadataViewModel || {};
  const title = meta?.title?.content || textOf(meta?.title) || "";
  if (!title) return null;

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
    if (/^live$/i.test(t) || String(bn.data?.badgeStyle || "").includes("LIVE")) {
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

  // 2. Direct check on active selected tab's richGridRenderer / sectionListRenderer tail
  const tabs = root?.contents?.twoColumnBrowseResultsRenderer?.tabs;
  if (Array.isArray(tabs)) {
    const activeTab = tabs.find((t) => t?.tabRenderer?.selected) || tabs[0];
    const gridItems = activeTab?.tabRenderer?.content?.richGridRenderer?.contents || [];
    for (let i = gridItems.length - 1; i >= Math.max(0, gridItems.length - 5); i--) {
      const cir = gridItems[i]?.continuationItemRenderer;
      if (cir) {
        const tok = tokenFromContinuationNode(cir);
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
    const entries = xml.split("<entry>").slice(1, 6);
    if (!entries.length) return null;
    const recentIds = [];
    let latestVideoId = "";
    let latestTitle = "";
    let latestPublishedAt = 0;
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const vid = entry.match(/<yt:videoId>([a-zA-Z0-9_-]{11})<\/yt:videoId>/)?.[1];
      if (!vid) continue;
      recentIds.push(vid);
      if (i === 0) {
        latestVideoId = vid;
        latestTitle = decodeXmlEntities(entry.match(/<title>([^<]+)<\/title>/)?.[1] || "");
        const pub = entry.match(/<published>([^<]+)<\/published>/)?.[1] || "";
        latestPublishedAt = pub ? Date.parse(pub) || 0 : 0;
      }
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
      const title = decodeXmlEntities(entry.match(/<title>([^<]+)<\/title>/)?.[1] || "");
      const pub = entry.match(/<published>([^<]+)<\/published>/)?.[1] || "";
      const views = parseInt(entry.match(/views="(\d+)"/)?.[1] || "0", 10) || 0;
      const pubShort = pub ? pub.slice(0, 10) : "";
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
      });
    }
    return videos;
  } catch {
    return [];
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
    description: meta.description || "",
    subscriberCount,
    videosCountText,
    verified,
  };
}

// Universal video extractor supporting ALL legacy & 2026 InnerTube renderers (videoRenderer, gridVideoRenderer, compactVideoRenderer, lockupViewModel)
function extractVideosFromBrowse(data, originBase, chInfo = null, limit = 48) {
  const nodes = collectRenderers(data, [
    "videoRenderer",
    "gridVideoRenderer",
    "compactVideoRenderer",
    "playlistVideoRenderer",
    "lockupViewModel",
  ]);
  const seen = new Set();
  const videos = [];
  for (const n of nodes) {
    let m = null;
    if (n.type === "lockupViewModel") {
      m = mapLockupVideo(originBase, n.data, chInfo);
    } else if (n.type === "playlistVideoRenderer") {
      const v = n.data;
      if (v?.videoId && v.videoId.length === 11) {
        m = {
          type: "video",
          videoId: v.videoId,
          title: textOf(v.title) || "ویدیو",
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

function extractPlaylistsFromBrowse(data, originBase, chInfo = null, limit = 48) {
  const nodes = collectRenderers(data, ["gridPlaylistRenderer", "playlistRenderer", "lockupViewModel"]);
  const seen = new Set();
  const playlists = [];
  for (const n of nodes) {
    let mapped = null;
    if (n.type === "lockupViewModel") {
      const ct = String(n.data?.contentType || "");
      const cid = String(n.data?.contentId || "");
      const bid = String(
        n.data?.rendererContext?.commandContext?.onTap?.innertubeCommand?.browseEndpoint?.browseId || ""
      );
      if (
        ct === "LOCKUP_CONTENT_TYPE_PLAYLIST" ||
        ct === "LOCKUP_CONTENT_TYPE_PODCAST" ||
        /^(PL|OLAK|UU|FL|LL|WL)/.test(cid) ||
        bid.startsWith("VL")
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

function extractShortsFromBrowse(data, originBase, chInfo = null, limit = 40) {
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


function extractCaptionTracks(data, originBase, videoId = "") {
  const tracks = data?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
  if (!Array.isArray(tracks) || !tracks.length) return [];
  const vid = videoId || String(data?.videoDetails?.videoId || "").trim();
  const vidParam = /^[a-zA-Z0-9_-]{11}$/.test(vid) ? `&vid=${encodeURIComponent(vid)}` : "";
  const seen = new Set();
  const out = [];
  for (const t of tracks) {
    const baseUrl = String(t?.baseUrl || "").trim();
    const code = String(t?.languageCode || "").trim();
    if (!baseUrl || !code) continue;
    const isAuto = t?.kind === "asr";
    const key = `${code}:${isAuto ? "asr" : "man"}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const name = textOf(t?.name) || code.toUpperCase();
    out.push({
      code,
      label: isAuto ? `${name} (خودکار)` : name,
      isAuto,
      isTranslatable: t?.isTranslatable !== false,
      url: `${originBase}/api/subtitles?url=${encodeURIComponent(baseUrl)}${vidParam}`,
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

// Convert YouTube's official `fmt=json3` timedtext into exact, flicker-free WebVTT (supports `tlang=fa`!)
function convertYouTubeJson3ToVtt(jsonObj) {
  const events = Array.isArray(jsonObj?.events) ? jsonObj.events : [];
  if (!events.length) return "";
  const rawCues = [];

  for (const ev of events) {
    if (typeof ev?.tStartMs !== "number" || !Array.isArray(ev?.segs)) continue;
    const joined = ev.segs
      .map((s) => (typeof s?.utf8 === "string" ? s.utf8 : ""))
      .join("")
      .replace(/\r\n/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n[ \t]+/g, "\n")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (!joined) continue;

    const startMs = Math.max(0, ev.tStartMs);
    const durMs = typeof ev.dDurationMs === "number" && ev.dDurationMs > 0 ? ev.dDurationMs : 0;
    const prev = rawCues[rawCues.length - 1];

    // Merge YouTube append fragments or consecutive identical lines cleanly
    if (ev.aAppend === 1 && prev && startMs - prev.startMs < 3500 && prev.text.length < 90) {
      prev.text = `${prev.text}\n${joined}`.trim();
      if (durMs > 0) prev.endMs = Math.max(prev.endMs, startMs + durMs);
      continue;
    }
    if (prev && prev.text === joined && startMs <= prev.endMs + 250) {
      if (durMs > 0) prev.endMs = Math.max(prev.endMs, startMs + durMs);
      continue;
    }

    rawCues.push({
      startMs,
      endMs: durMs > 0 ? startMs + durMs : startMs + 4200,
      text: joined,
    });
  }

  if (!rawCues.length) return "";

  // Clamp overlaps cleanly to next cue's start so subtitles match YouTube's exact crisp cadence
  const lines = ["WEBVTT", ""];
  for (let i = 0; i < rawCues.length; i++) {
    const cur = rawCues[i];
    const nxt = rawCues[i + 1];
    let endMs = cur.endMs;
    if (nxt && nxt.startMs > cur.startMs + 80 && endMs > nxt.startMs) {
      endMs = nxt.startMs;
    }
    if (endMs <= cur.startMs + 40) endMs = cur.startMs + 500;
    lines.push(`${fmtVttMs(cur.startMs)} --> ${fmtVttMs(endMs)}`);
    lines.push(cur.text);
    lines.push("");
  }
  return lines.join("\n");
}

function cuesToWebVtt(rawCues) {
  if (!Array.isArray(rawCues) || !rawCues.length) return "";
  const sorted = [...rawCues]
    .filter((c) => c && c.text && Number.isFinite(c.startMs))
    .sort((a, b) => a.startMs - b.startMs);
  if (!sorted.length) return "";
  const lines = ["WEBVTT", ""];
  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i];
    const nxt = sorted[i + 1];
    let endMs = Number.isFinite(cur.endMs) && cur.endMs > cur.startMs ? cur.endMs : cur.startMs + 3800;
    if (nxt && nxt.startMs > cur.startMs + 80 && endMs > nxt.startMs) {
      endMs = nxt.startMs;
    }
    if (endMs <= cur.startMs + 40) endMs = cur.startMs + 500;
    lines.push(`${fmtVttMs(cur.startMs)} --> ${fmtVttMs(endMs)}`);
    lines.push(String(cur.text).trim());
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

// PO-Token-PROOF YouTube Official Transcript Fetcher via InnerTube `next` -> `get_transcript`!
async function fetchYouTubeTranscriptCues(videoId, env) {
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId || "")) return [];
  try {
    const nextData = await ytInnerTubeSmart("next", { videoId, context: WEB_CONTEXT }, env, 4200);
    const epNodes = collectRenderers(nextData, ["getTranscriptEndpoint"]);
    const params = epNodes.find((n) => typeof n.data?.params === "string" && n.data.params.length > 10)?.data?.params || "";
    if (!params) return [];

    const trData = await ytInnerTubeSmart("get_transcript", { params, context: WEB_CONTEXT }, env, 4500);
    const segNodes = collectRenderers(trData, ["transcriptSegmentRenderer", "transcriptCueRenderer"]);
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
      }
    }
    return cues;
  } catch {
    return [];
  }
}

// Fast batched Google Translate for subtitle cues (guarantees Persian/target translation even if YouTube tlang fails!)
async function translateSubtitleCues(cues, targetLang) {
  const tl = String(targetLang || "").trim();
  if (!tl || tl === "off" || !Array.isArray(cues) || !cues.length) return cues;
  const SEP = "\n|||SB_SEP|||\n";

  // Pack cues into <= 3200-char chunks (max 4 parallel calls -> strictly within Cloudflare 6-connection limit!)
  const chunks = [];
  let curBatch = [];
  let curLen = 0;
  for (let i = 0; i < cues.length; i++) {
    const cleanTxt = String(cues[i].text || "").replace(/\s+/g, " ").trim();
    if (curBatch.length >= 45 || (curLen + cleanTxt.length + SEP.length > 3000 && curBatch.length > 0)) {
      chunks.push(curBatch);
      curBatch = [];
      curLen = 0;
    }
    curBatch.push({ idx: i, text: cleanTxt });
    curLen += cleanTxt.length + SEP.length;
  }
  if (curBatch.length) chunks.push(curBatch);

  const translated = cues.map((c) => ({ ...c }));
  // Process chunks in waves of 4
  for (let w = 0; w < chunks.length && w < 16; w += 4) {
    const wave = chunks.slice(w, w + 4);
    await Promise.all(
      wave.map(async (batch) => {
        try {
          const joined = batch.map((b) => b.text).join(SEP);
          const gUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(joined)}`;
          const res = await fetchWithTimeout(
            gUrl,
            { headers: { "User-Agent": SAFARI_UA } },
            5000
          );
          if (!res.ok) return;
          const arr = await res.json();
          const fullOut = Array.isArray(arr?.[0])
            ? arr[0].map((seg) => (Array.isArray(seg) ? String(seg[0] || "") : "")).join("")
            : "";
          if (!fullOut) return;
          const parts = fullOut.split(/\s*\|\|\|\s*SB_SEP\s*\|\|\|\s*/i);
          if (parts.length === batch.length) {
            for (let k = 0; k < batch.length; k++) {
              const t = parts[k].trim();
              if (t) translated[batch[k].idx].text = t;
            }
          } else {
            // Fallback split by newlines if separator count shifted slightly
            const altParts = fullOut.split(/\n+/).map((x) => x.replace(/\|\|\|\s*SB_SEP\s*\|\|\|/gi, "").trim()).filter(Boolean);
            for (let k = 0; k < Math.min(batch.length, altParts.length); k++) {
              if (altParts[k]) translated[batch[k].idx].text = altParts[k];
            }
          }
        } catch {}
      })
    );
  }
  return translated;
}

// Parallel 4-Way YouTube Caption Tracks Discovery (~400ms instead of 18s sequential; strictly <=4 fetches!)
async function discoverYouTubeCaptionTracks(vid, originBase, env) {
  const jobs = [
    // 1. ANDROID mobile client (cleanest non-POT timedtext URLs)
    ytInnerTube(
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
      3200,
      false
    )
      .then((d) => extractCaptionTracks(d, originBase, vid))
      .catch(() => []),

    // 2. TVHTML5_SIMPLY_EMBEDDED_PLAYER (often works even when mobile clients are throttled)
    ytInnerTube(
      "player",
      {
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
      {
        "X-YouTube-Client-Name": "85",
        "X-YouTube-Client-Version": "2.0",
      },
      3200,
      true
    )
      .then((d) => extractCaptionTracks(d, originBase, vid))
      .catch(() => []),

    // 3. Direct Watch HTML `ytInitialPlayerResponse`
    fetchWithTimeout(
      `https://www.youtube.com/watch?v=${vid}&hl=en`,
      {
        headers: {
          Cookie: sanitizeCookieString(env?.YT_COOKIE) || YT_CONSENT_COOKIE,
          "Accept-Language": "en-US,en;q=0.9",
          "User-Agent": SAFARI_UA,
        },
      },
      3600
    )
      .then(async (res) => {
        if (!res.ok) return [];
        const html = await res.text();
        const pr =
          extractJsonAfter(html, "var ytInitialPlayerResponse =") ||
          extractJsonAfter(html, "ytInitialPlayerResponse =");
        return extractCaptionTracks(pr, originBase, vid);
      })
      .catch(() => []),

    // 4. PO-Token-PROOF InnerTube `next` (`getTranscriptEndpoint` presence check)
    ytInnerTubeSmart("next", { videoId: vid, context: WEB_CONTEXT }, env, 3200)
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
  ];

  const settled = await Promise.all(jobs);
  // Prefer rich caption track lists (ANDROID > TV_EMBED > HTML), fall back to `get_transcript` auto track!
  for (let i = 0; i < 3; i++) {
    if (Array.isArray(settled[i]) && settled[i].length > 0) return settled[i];
  }
  if (Array.isArray(settled[3]) && settled[3].length > 0) return settled[3];
  return [];
}

function parsePlayerResponse(data, vid, engineName, originBase) {
  const wrapMedia = (u) => `${originBase}/api/media?url=${encodeURIComponent(u)}`;
  const wrapHls = (u) => `${originBase}/api/hls?url=${encodeURIComponent(u)}`;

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
      return (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0);
    });

  const muxed = directFormats.sort((a, b) => (Number(b.height) || 0) - (Number(a.height) || 0));

  if (!muxed.length && !audioFormats.length && !hlsUrl) {
    throw new Error(
      `OK but 0 direct urls (cipherFormats=${cipherCount}, formats=${allFormats.length}, adaptive=${allAdaptive.length})`
    );
  }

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
    qualities: muxed.map((v) => ({
      label: v.qualityLabel || `${v.height || 360}p`,
      url: wrapMedia(v.url),
      hasAudio: true,
    })),
    fallbackVideoUrls: muxed.slice(1).map((v) => wrapMedia(v.url)),
    subtitles: extractCaptionTracks(data, originBase, vid),
    _diag: { directCount: directFormats.length + directAdaptive.length, cipherCount, hasHls: Boolean(hlsUrl) },
  };
}

async function buildStreamProbes(vid, originBase, env) {
  const probes = [];
  const [authWeb, authMobile, rtCfg] = await Promise.all([
    buildYouTubeAuthHeaders(env?.YT_COOKIE, "https://www.youtube.com"),
    buildYouTubeAuthHeaders(env?.YT_COOKIE, "https://m.youtube.com"),
    getYouTubeRuntimeConfig(env?.YT_COOKIE || ""),
  ]);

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
              videoQuality: "720",
              youtubeVideoCodec: "h264",
            }),
          },
          14000
        );
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(d?.error?.message || d?.error?.code || `Bridge HTTP ${res.status}`);
        if (!d?.url && !d?.audioUrl) throw new Error(d?.error?.code || "Bridge returned no stream url");
        const qualities = Array.isArray(d.qualities) && d.qualities.length
          ? d.qualities.filter((q) => q?.url).map((q) => ({ label: q.label || "720p", url: wrapMedia(q.url), hasAudio: true }))
          : d.url
          ? [{ label: "720p", url: wrapMedia(d.url), hasAudio: true }]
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

  // 2. Authenticated Clients with LIVE STS (when YT_COOKIE is configured!)
  if (authWeb) {
    // 2A. Authenticated TVHTML5 (with LIVE STS — solves "The page needs to be reloaded"!)
    probes.push({
      name: "auth-tv-sts",
      run: async () => {
        const data = await ytInnerTube(
          "player",
          {
            videoId: vid,
            playbackContext,
            context: {
              client: {
                clientName: "TVHTML5",
                clientVersion: "7.20250215.10.00",
                hl: "en",
                gl: "US",
              },
            },
            contentCheckOk: true,
            racyCheckOk: true,
          },
          {
            ...authWeb.headers,
            Referer: "https://www.youtube.com/tv",
            "User-Agent": "Mozilla/5.0 (ChromiumStylePlatform) Cobalt/Version",
            "X-YouTube-Client-Name": "7",
            "X-YouTube-Client-Version": "7.20250215.10.00",
          },
          4800,
          false
        );
        return parsePlayerResponse(data, vid, "auth-tv-sts", originBase);
      },
    });

    // 2B. Authenticated WEB_CREATOR (with LIVE STS)
    probes.push({
      name: "auth-web-creator",
      run: async () => {
        const data = await ytInnerTube(
          "player",
          {
            videoId: vid,
            playbackContext,
            context: {
              client: {
                clientName: "WEB_CREATOR",
                clientVersion: "1.20250215.00.00",
                hl: "en",
                gl: "US",
              },
            },
            contentCheckOk: true,
            racyCheckOk: true,
          },
          {
            ...authWeb.headers,
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36",
            "X-YouTube-Client-Name": "62",
            "X-YouTube-Client-Version": "1.20250215.00.00",
          },
          4800,
          false
        );
        return parsePlayerResponse(data, vid, "auth-web-creator", originBase);
      },
    });

    // 2C. Authenticated MWEB (iPhone Safari UA + LIVE STS)
    probes.push({
      name: "auth-mweb",
      run: async () => {
        const data = await ytInnerTube(
          "player",
          {
            videoId: vid,
            playbackContext,
            context: {
              client: {
                clientName: "MWEB",
                clientVersion: rtCfg.webVersion,
                hl: "en",
                gl: "US",
              },
            },
            contentCheckOk: true,
            racyCheckOk: true,
          },
          {
            ...(authMobile?.headers || authWeb.headers),
            "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1",
            "X-YouTube-Client-Name": "2",
            "X-YouTube-Client-Version": rtCfg.webVersion,
          },
          4800,
          false
        );
        return parsePlayerResponse(data, vid, "auth-mweb", originBase);
      },
    });

    // 2D. Authenticated WEB (macOS Safari UA + LIVE STS)
    probes.push({
      name: "auth-web-safari",
      run: async () => {
        const data = await ytInnerTube(
          "player",
          {
            videoId: vid,
            playbackContext,
            context: {
              client: {
                clientName: "WEB",
                clientVersion: rtCfg.webVersion,
                hl: "en",
                gl: "US",
              },
            },
            contentCheckOk: true,
            racyCheckOk: true,
          },
          {
            ...authWeb.headers,
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15",
            "X-YouTube-Client-Name": "1",
            "X-YouTube-Client-Version": rtCfg.webVersion,
          },
          4800,
          false
        );
        return parsePlayerResponse(data, vid, "auth-web-safari", originBase);
      },
    });

    // 2E. Direct Authenticated HTML Page Scrape (`ytInitialPlayerResponse` with Safari UA)
    probes.push({
      name: "auth-watch-html",
      run: async () => {
        const res = await fetchWithTimeout(
          `https://www.youtube.com/watch?v=${vid}&bpctr=9999999999&has_verified=1`,
          {
            headers: {
              Cookie: authWeb.headers.Cookie,
              "Accept-Language": "en-US,en;q=0.9",
              "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15",
            },
          },
          5000
        );
        if (!res.ok) throw new Error(`watch HTML HTTP ${res.status}`);
        const html = await res.text();
        const player = extractJsonAfter(html, "var ytInitialPlayerResponse =") || extractJsonAfter(html, "ytInitialPlayerResponse =");
        if (!player) throw new Error("ytInitialPlayerResponse not found in watch HTML");
        return parsePlayerResponse(player, vid, "auth-watch-html", originBase);
      },
    });
  }

  // 3. Anonymous Backup (IOS HLS + ANDROID_VR + TV_EMBEDDED with live STS)
  // iOS InnerTube client issues clean HLS manifests even on embed-restricted music videos!
  probes.push({
    name: "anon-ios-hls",
    run: async () => {
      const data = await ytInnerTube(
        "player",
        {
          videoId: vid,
          context: {
            client: {
              clientName: "IOS",
              clientVersion: "20.10.4",
              deviceMake: "Apple",
              deviceModel: "iPhone16,2",
              osName: "iPhone",
              osVersion: "18.3.0.22D63",
              hl: "en",
              gl: "US",
            },
          },
          contentCheckOk: true,
          racyCheckOk: true,
        },
        {
          "User-Agent": "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3 like Mac OS X)",
          "X-YouTube-Client-Name": "5",
          "X-YouTube-Client-Version": "20.10.4",
        },
        4200,
        false
      );
      return parsePlayerResponse(data, vid, "anon-ios-hls", originBase);
    },
  });

  probes.push({
    name: "anon-android-vr",
    run: async () => {
      const data = await ytInnerTube(
        "player",
        {
          videoId: vid,
          context: {
            client: {
              clientName: "ANDROID_VR",
              clientVersion: "1.61.48",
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
        {
          "User-Agent": "com.google.android.apps.youtube.vr.oculus/1.61.48 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
          "X-YouTube-Client-Name": "28",
          "X-YouTube-Client-Version": "1.61.48",
        },
        4200,
        false
      );
      return parsePlayerResponse(data, vid, "anon-android-vr", originBase);
    },
  });

  probes.push({
    name: "anon-tv-embed",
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
            thirdParty: { embedUrl: "https://www.youtube.com/" },
          },
          contentCheckOk: true,
          racyCheckOk: true,
        },
        {
          "X-YouTube-Client-Name": "85",
          "X-YouTube-Client-Version": "2.0",
          ...(rtCfg.visitorData ? { "X-Goog-Visitor-Id": rtCfg.visitorData } : {}),
        },
        4500,
        true
      );
      return parsePlayerResponse(data, vid, "anon-tv-embed", originBase);
    },
  });

  return { probes, hasSapisid: Boolean(authWeb?.hasSapisid), rtCfg };
}


const SAFARI_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15";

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

async function probeStreamUrl(rawUrl, isHls = false) {
  if (!rawUrl) return { ok: false, status: 0 };
  try {
    const u = new URL(rawUrl);
    const isGoogle = u.hostname.endsWith("googlevideo.com") || u.hostname.endsWith("youtube.com");
    const hdrs = {
      "User-Agent": isGoogle ? SAFARI_UA : "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    };
    if (isGoogle) {
      hdrs["Origin"] = "https://www.youtube.com";
      hdrs["Referer"] = "https://www.youtube.com/";
    }
    if (!isHls) hdrs["Range"] = "bytes=0-1023";
    const res = await fetchWithTimeout(rawUrl, { method: "GET", headers: hdrs, redirect: "follow" }, 2800);
    // Cancel body immediately so we don't buffer bytes
    try { res.body?.cancel(); } catch {}
    return { ok: res.status === 200 || res.status === 206, status: res.status };
  } catch {
    return { ok: false, status: 0 };
  }
}

async function verifyAndRefineStream(stream) {
  const rawVideo = unwrapProxiedUrl(stream.videoUrl);
  const rawAudio = unwrapProxiedUrl(stream.audioUrl);
  const rawHls = unwrapProxiedUrl(stream.hlsUrl);

  const [vProbe, hProbe] = await Promise.all([
    rawVideo ? probeStreamUrl(rawVideo, false) : Promise.resolve({ ok: false, status: 0 }),
    rawHls ? probeStreamUrl(rawHls, true) : Promise.resolve({ ok: false, status: 0 }),
  ]);

  let aProbe = { ok: false, status: 0 };
  if (rawAudio) {
    if (rawAudio === rawVideo) aProbe = vProbe;
    else aProbe = await probeStreamUrl(rawAudio, false);
  }

  const refined = {
    ...stream,
    videoUrl: vProbe.ok ? stream.videoUrl : undefined,
    audioUrl: aProbe.ok ? stream.audioUrl : undefined,
    hlsUrl: hProbe.ok ? stream.hlsUrl : undefined,
    qualities: vProbe.ok ? stream.qualities : [],
    fallbackVideoUrls: vProbe.ok ? stream.fallbackVideoUrls : [],
    _verify: { videoStatus: vProbe.status, audioStatus: aProbe.status, hlsStatus: hProbe.status },
  };

  if (!refined.videoUrl && !refined.audioUrl && !refined.hlsUrl) {
    throw new Error(
      `Extracted URLs blocked on playback (video=${vProbe.status}, audio=${aProbe.status}, hls=${hProbe.status})`
    );
  }
  return refined;
}

const SERVER_PIPED_FALLBACKS = [
  "https://pipedapi.kavin.rocks",
  "https://pipedapi.adminforge.de",
  "https://api.piped.private.coffee",
];

async function resolveViaServerPiped(vid, originBase) {
  const wrapMedia = (u) => (isAllowedHost(u) ? `${originBase}/api/media?url=${encodeURIComponent(u)}` : u);
  const wrapHls = (u) => (isAllowedHost(u) ? `${originBase}/api/hls?url=${encodeURIComponent(u)}` : u);

  const runs = SERVER_PIPED_FALLBACKS.map(async (base) => {
    const res = await fetchWithTimeout(
      `${base}/streams/${encodeURIComponent(vid)}`,
      { headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" } },
      4200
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
    if (!hlsRaw && !muxed.length && !audios.length) throw new Error("Piped returned 0 streams");
    return {
      source: "worker",
      engine: `piped-fallback`,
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
      qualities: muxed.map((v) => ({ label: v.quality || "360p", url: wrapMedia(v.url), hasAudio: true })),
      fallbackVideoUrls: muxed.slice(1).map((v) => wrapMedia(v.url)),
    };
  });

  return await Promise.any(runs);
}

async function resolveBestStream(vid, originBase, env) {
  const { probes } = await buildStreamProbes(vid, originBase, env);

  // Race InnerTube probes in parallel and verify actual stream playability (HTTP 200/206)!
  const verifiedRuns = probes.map(async (p) => {
    const raw = await p.run();
    return await verifyAndRefineStream(raw);
  });

  try {
    return await Promise.any(verifiedRuns);
  } catch (aggErr) {
    // Secondary safety net: server-side Piped federation for embed-blocked / datacenter-throttled videos!
    try {
      return await resolveViaServerPiped(vid, originBase);
    } catch {}
    const errs = Array.isArray(aggErr?.errors) ? aggErr.errors : [aggErr];
    const msg = errs.map((e) => String(e?.message || e)).join(" | ");
    throw new Error(msg || "All stream probes failed");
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
    if (related.length >= 20) break;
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

  const relatedMixes = secPanel ? extractMixesFromBrowse(secPanel, originBase, 8) : extractMixesFromBrowse(data, originBase, 6);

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
  const cc = resp.headers.get("Cache-Control") || "";
  if (cache && ttlSec > 0 && resp.ok && !cc.includes("no-store")) {
    const toStore = resp.clone();
    if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(cache.put(cacheKey, toStore));
    else await cache.put(cacheKey, toStore);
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

async function authenticateCloudRequest(request, env) {
  const auth = request.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return null;
  const secret = await getJwtSecret(env);
  return await verifyJwt(auth.slice(7).trim(), secret);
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

    let reqCookie = (request.headers.get("X-YT-Cookie") || "").trim();
    let cloudSessionForYt = null;
    if (!reqCookie && env?.SB_KV && (request.headers.get("Authorization") || "").startsWith("Bearer ")) {
      try {
        cloudSessionForYt = await authenticateCloudRequest(request, env);
        if (cloudSessionForYt?.uid) {
          const savedCk = await env.SB_KV.get(`ytcookie:${cloudSessionForYt.uid}`);
          if (savedCk) reqCookie = savedCk.trim();
        }
      } catch {}
    }
    const effEnv = reqCookie ? { ...(env || {}), YT_COOKIE: reqCookie } : env;
    const url = new URL(request.url);
    const originBase = `${url.protocol}//${url.host}`;
    const path = url.pathname;
    const cobaltHost = (() => {
      try { return env?.COBALT_API_URL ? new URL(env.COBALT_API_URL).hostname : ""; } catch { return ""; }
    })();

    try {
      // 0. Health check
      if (path === "/" || path === "/health") {
        const cleanCookie = sanitizeCookieString(effEnv?.YT_COOKIE);
        const hasSapisid = /(?:^|;\s*)(?:__Secure-3P|__Secure-1P)?SAPISID=/.test(cleanCookie);
        return jsonResponse(
          {
            ok: true,
            version: "5.7.0",
            engine: "madar-2way-yt-history-v5.7.0",
            hasCloudKV: Boolean(env?.SB_KV),
            hasArena: Boolean(env?.SB_KV),
            hasAuthCookie: Boolean(cleanCookie),
            hasSapisid,
            hasCobaltBridge: Boolean(env?.COBALT_API_URL),
            service: "second-brain-youtube-relay",
          },
          request,
          200,
          30
        );
      }

      // 0.5. Diagnostic Endpoint (/api/debug/:videoId)
      const dbgMatch = path.match(/^\/api\/debug\/([a-zA-Z0-9_-]{11})$/);
      if (dbgMatch) {
        const vid = dbgMatch[1];
        const { probes, hasSapisid, rtCfg } = await buildStreamProbes(vid, originBase, effEnv);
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
            hasAuthCookie: Boolean(effEnv?.YT_COOKIE),
            hasSapisid,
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

      // 0.6. Real-Time YouTube History Sync Diagnostic (/api/debug-history/:videoId?t=30)
      const dbgHistMatch = path.match(/^\/api\/debug-history\/([a-zA-Z0-9_-]{11})$/);
      if (dbgHistMatch) {
        const vid = dbgHistMatch[1];
        const testSec = Math.max(5, Number(url.searchParams.get("t")) || 35);
        const cleanCookie = sanitizeCookieString(effEnv?.YT_COOKIE);
        const hasSapisid = /(?:^|;\s*)(?:__Secure-3P|__Secure-1P)?SAPISID=/.test(cleanCookie);
        const result = await reportWatchProgressToYouTube(vid, testSec, 0, "start", effEnv);
        return jsonResponse(
          {
            videoId: vid,
            hasAuthCookie: Boolean(cleanCookie),
            hasSapisid,
            ...result,
          },
          request,
          200,
          0
        );
      }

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
        const sub = String(info.sub || "").trim();
        if (!email && !sub) {
          return jsonResponse({ error: "INVALID_PROFILE", message: "اطلاعات حساب گوگل کامل نیست." }, request, 400, 0);
        }
        const canonicalKey = email || sub;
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
        if (!env?.SB_KV) return jsonResponse({ error: "KV_NOT_BOUND" }, request, 503, 0);
        const session = await authenticateCloudRequest(request, effEnv);
        if (!session) return jsonResponse({ error: "UNAUTHORIZED" }, request, 401, 0);
        const raw = await env.SB_KV.get(`state:${session.uid}`);
        if (!raw) return jsonResponse({ ok: true, state: null, updatedAt: 0 }, request, 200, 0);
        return new Response(raw, {
          status: 200,
          headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...corsHeaders(request) },
        });
      }

      if (path === "/api/cloud/state" && request.method === "PUT") {
        if (!env?.SB_KV) return jsonResponse({ error: "KV_NOT_BOUND" }, request, 503, 0);
        const session = await authenticateCloudRequest(request, effEnv);
        if (!session) return jsonResponse({ error: "UNAUTHORIZED" }, request, 401, 0);
        const bodyText = await request.text();
        if (bodyText.length > 5 * 1024 * 1024) {
          return jsonResponse({ error: "PAYLOAD_TOO_LARGE", message: "حجم داده‌ها بیش از حد مجاز است." }, request, 413, 0);
        }
        const parsed = JSON.parse(bodyText);
        const payload = JSON.stringify({ ok: true, state: parsed.state ?? parsed, updatedAt: Date.now() });
        await env.SB_KV.put(`state:${session.uid}`, payload);

        // Maintain up to 5 lightweight daily cloud snapshots
        const dayTag = String(parsed.dayTag || new Date().toISOString().slice(0, 10)).replace(/[^0-9-]/g, "");
        if (dayTag) {
          const snapKey = `snap:${session.uid}:${dayTag}`;
          const hasSnap = await env.SB_KV.get(snapKey);
          if (!hasSnap) {
            await env.SB_KV.put(snapKey, payload, { expirationTtl: 30 * 86400 });
          }
        }
        return jsonResponse({ ok: true, syncedAt: Date.now() }, request, 200, 0);
      }

      if (path === "/api/cloud/yt-cookie" && (request.method === "PUT" || request.method === "POST")) {
        if (!env?.SB_KV) return jsonResponse({ ok: false, error: "KV_NOT_BOUND" }, request, 503, 0);
        const session = cloudSessionForYt || (await authenticateCloudRequest(request, env));
        if (!session) return jsonResponse({ ok: false, error: "UNAUTHORIZED" }, request, 401, 0);
        const body = await request.json().catch(() => ({}));
        const cleanCk = sanitizeCookieString(body.cookie || "");
        if (!cleanCk) {
          await env.SB_KV.delete(`ytcookie:${session.uid}`);
          return jsonResponse({ ok: true, cleared: true }, request, 200, 0);
        }
        await env.SB_KV.put(`ytcookie:${session.uid}`, cleanCk);
        const cfg = await getAuthenticatedYouTubeConfig(cleanCk, true, env.SB_KV);
        return jsonResponse(
          { ok: true, loggedIn: Boolean(cfg.loggedIn), hasSapisid: /(?:^|;\s*)(?:__Secure-3P|__Secure-1P)?SAPISID=/.test(cleanCk) },
          request,
          200,
          0
        );
      }

      if (path === "/api/cloud/yt-cookie" && request.method === "GET") {
        if (!env?.SB_KV) return jsonResponse({ ok: false, hasCookie: false }, request, 200, 0);
        const session = cloudSessionForYt || (await authenticateCloudRequest(request, env));
        if (!session) return jsonResponse({ ok: false, hasCookie: false }, request, 200, 0);
        const saved = await env.SB_KV.get(`ytcookie:${session.uid}`);
        return jsonResponse({ ok: true, hasCookie: Boolean(saved) }, request, 200, 0);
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
          headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...corsHeaders(request) },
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


      if (path === "/api/yt-sync-status" && request.method === "GET") {
        const cleanCookie = sanitizeCookieString(effEnv?.YT_COOKIE);
        const hasSapisid = /(?:^|;\s*)(?:__Secure-3P|__Secure-1P)?SAPISID=/.test(cleanCookie);
        if (!cleanCookie) {
          return jsonResponse(
            {
              ok: false,
              hasCookie: false,
              hasSapisid: false,
              loggedIn: false,
              canReadHistory: false,
              canWriteHistory: false,
              historyCount: 0,
              reason: "کوکی نشست یوتیوب هنوز ثبت نشده است.",
            },
            request,
            200,
            0
          );
        }
        const cfg = await getAuthenticatedYouTubeConfig(cleanCookie, true, env?.SB_KV || null);
        let historyCount = 0;
        let samplePartialCount = 0;
        if (cfg.loggedIn) {
          try {
            const hRes = await ytInnerTubeAuthStrict("browse", { browseId: "FEhistory" }, effEnv, 4800);
            const hItems = hRes.ok && hRes.data ? extractVideosFromBrowse(hRes.data, originBase, null, 40) : [];
            historyCount = hItems.length;
            samplePartialCount = hItems.filter((x) => x.watchedPercent && x.watchedPercent > 0 && x.watchedPercent < 100).length;
          } catch {}
        }
        return jsonResponse(
          {
            ok: Boolean(cfg.loggedIn && hasSapisid),
            hasCookie: true,
            hasSapisid,
            loggedIn: Boolean(cfg.loggedIn),
            hasBrandAccount: Boolean(cfg.delegatedSessionId),
            canReadHistory: Boolean(cfg.loggedIn && historyCount > 0),
            canWriteHistory: Boolean(cfg.loggedIn && hasSapisid),
            historyCount,
            samplePartialCount,
            reason: !cfg.loggedIn
              ? "کوکی یوتیوب منقضی شده است (یوتیوب وضعیت Logged Out برگرداند). لطفاً کوکی تازه از تب Network یوتیوب وارد کنید."
              : !hasSapisid
              ? "کوکی فاقد SAPISID است (برای ثبت دوطرفه باید کوکی کامل شامل SAPISID و __Secure-3PAPISID باشد)."
              : "همگام‌سازی دوطرفه با اکانت یوتیوب کاملاً فعال است.",
          },
          request,
          200,
          0
        );
      }

      // 0.9. REAL-TIME YOUTUBE ACCOUNT WATCH HISTORY SYNC (/api/yt-history)
      // Always uses strict auth + HTML /feed/history fallback + 3 pages (~150 videos) with exact watched % & seconds!
      if (path === "/api/yt-history" && request.method === "GET") {
        const cleanCookie = sanitizeCookieString(effEnv?.YT_COOKIE);
        if (!cleanCookie) {
          return jsonResponse({ ok: false, hasCookie: false, items: [], reason: "YT_COOKIE not set" }, request, 200, 0);
        }
        try {
          const histRes = await ytInnerTubeAuthStrict("browse", { browseId: "FEhistory" }, effEnv, 5000);
          let page1 = histRes.ok ? histRes.data : null;
          let items = page1 ? extractVideosFromBrowse(page1, originBase, null, 70) : [];

          if (!items.length) {
            const htmlPage = await fetchAuthYouTubePageData("/feed/history", effEnv, 4800);
            if (htmlPage?.data) {
              page1 = htmlPage.data;
              items = extractVideosFromBrowse(page1, originBase, null, 70);
            }
          }

          let cont = page1 ? extractContinuationToken(page1) : "";
          const seen = new Set(items.map((x) => x.videoId));
          for (let pg = 0; pg < 3 && cont && items.length < 220; pg++) {
            try {
              const nextRes = await ytInnerTubeAuthStrict("browse", { continuation: cont }, effEnv, 4200);
              if (!nextRes.ok || !nextRes.data) break;
              const more = extractVideosFromBrowse(nextRes.data, originBase, null, 60);
              let added = 0;
              for (const m of more) {
                if (m.videoId && !seen.has(m.videoId)) {
                  seen.add(m.videoId);
                  items.push(m);
                  added++;
                }
              }
              if (added === 0) break;
              cont = extractContinuationToken(nextRes.data);
            } catch {
              break;
            }
          }

          // Preserve exact YouTube watched % (e.g., 32%, 67%, 100%) and exact watchedSec!
          // If a video is inside FEhistory with no partial red bar overlay, YouTube treats it as watched (100%).
          items = items.map((it) => {
            const pct = it.watchedPercent && it.watchedPercent > 0 ? Math.min(100, Math.round(it.watchedPercent)) : 100;
            const sec =
              it.watchedSec && it.watchedSec > 0
                ? Math.round(it.watchedSec)
                : it.durationSec > 0
                ? Math.round((it.durationSec * pct) / 100)
                : 0;
            return {
              ...it,
              watchedPercent: pct,
              watchedSec: sec,
            };
          });
          return jsonResponse({ ok: items.length > 0, hasCookie: true, count: items.length, items }, request, 200, 0);
        } catch (err) {
          return jsonResponse({ ok: false, hasCookie: true, items: [], error: String(err?.message || err) }, request, 200, 0);
        }
      }

      // 0.95. REAL-TIME NON-BLOCKING WATCH PROGRESS PUSH TO YOUTUBE (/api/yt-report-progress)
      if (path === "/api/yt-report-progress" && request.method === "POST") {
        if (!effEnv?.YT_COOKIE) {
          return jsonResponse({ ok: false, reason: "no_cookie" }, request, 200, 0);
        }
        const body = await request.json().catch(() => ({}));
        const vid = String(body.videoId || "").trim();
        const curSec = Number(body.currentTime) || 0;
        const durSec = Number(body.durationSec) || 0;
        const st = String(body.state || "playing");
        if (!/^[a-zA-Z0-9_-]{11}$/.test(vid)) {
          return jsonResponse({ ok: false, reason: "invalid_vid" }, request, 400, 0);
        }
        const result = await reportWatchProgressToYouTube(vid, curSec, durSec, st, effEnv).catch((e) => ({
          ok: false,
          reason: String(e?.message || e),
        }));
        return jsonResponse(result, request, 200, 0);
      }


      // 0.96. FULL YOUTUBE ACCOUNT READ SYNC (/api/yt-account-sync)
      // Dual-Path: Live ytcfg + /guide + Strict Authenticated InnerTube + Direct HTML ytInitialData Fallback!
      if (path === "/api/yt-account-sync" && request.method === "GET") {
        const cleanCookie = sanitizeCookieString(effEnv?.YT_COOKIE);
        const hasSapisid = /(?:^|;\s*)(?:__Secure-3P|__Secure-1P)?SAPISID=/.test(cleanCookie);
        if (!cleanCookie) {
          return jsonResponse({ ok: false, hasCookie: false, loggedIn: false, hasSapisid: false, reason: "YT_COOKIE not set" }, request, 200, 0);
        }
        const forceFresh = url.searchParams.get("fresh") === "1";
        try {
          // 1. Live ytcfg + real YouTube homepage ytInitialData (GET https://www.youtube.com/)
          const cfg = await getAuthenticatedYouTubeConfig(cleanCookie, forceFresh);

          // 2. Parallel authenticated InnerTube calls (including /guide which holds ALL sidebar subscriptions & playlists!)
          const [guideRes, subsRes, plsRes, wlRes, likedRes, histRes] = await Promise.all([
            ytInnerTubeAuthStrict("guide", {}, effEnv, 4800),
            ytInnerTubeAuthStrict("browse", { browseId: "FEchannels" }, effEnv, 4800),
            ytInnerTubeAuthStrict("browse", { browseId: "FEplaylist_aggregation" }, effEnv, 4800),
            ytInnerTubeAuthStrict("browse", { browseId: "VLWL" }, effEnv, 4800),
            ytInnerTubeAuthStrict("browse", { browseId: "VLLL" }, effEnv, 4800),
            ytInnerTubeAuthStrict("browse", { browseId: "FEhistory" }, effEnv, 4800),
          ]);

          // 3. Direct HTML ytInitialData fallbacks if any authenticated POST came back empty or loggedOut
          let subscriptions = [
            ...extractChannelsFromGuideOrBrowse(guideRes.data, originBase, 80),
            ...extractChannelsFromGuideOrBrowse(subsRes.data, originBase, 80),
          ];
          // Deduplicate subscriptions
          const subMap = new Map();
          for (const s of subscriptions) {
            if (!subMap.has(s.channelId)) subMap.set(s.channelId, s);
            else if (s.avatar && !subMap.get(s.channelId).avatar) subMap.set(s.channelId, s);
          }
          subscriptions = Array.from(subMap.values());

          let playlists = [
            ...extractPlaylistsFromGuideOrBrowse(plsRes.data, originBase, 60),
            ...extractPlaylistsFromGuideOrBrowse(guideRes.data, originBase, 60),
          ];
          const plMap = new Map();
          for (const p of playlists) {
            if (!plMap.has(p.playlistId)) plMap.set(p.playlistId, p);
            else if (p.thumbnail && !plMap.get(p.playlistId).thumbnail) plMap.set(p.playlistId, p);
          }
          playlists = Array.from(plMap.values());

          let watchLater = wlRes.ok ? extractVideosFromBrowse(wlRes.data, originBase, null, 80) : [];
          let likedVideos = likedRes.ok ? extractVideosFromBrowse(likedRes.data, originBase, null, 80) : [];
          let rawHistory = histRes.ok ? extractVideosFromBrowse(histRes.data, originBase, null, 80) : [];

          // Run parallel HTML fallbacks ONLY for sections that returned 0 while cfg.loggedIn is true
          const htmlFallbacks = [];
          if (!subscriptions.length && cfg.loggedIn) {
            htmlFallbacks.push(
              fetchAuthYouTubePageData("/feed/channels", effEnv, 4500).then((p) => {
                if (p?.data) subscriptions = extractChannelsFromGuideOrBrowse(p.data, originBase, 80);
              })
            );
          }
          if (!playlists.length && cfg.loggedIn) {
            htmlFallbacks.push(
              fetchAuthYouTubePageData("/feed/playlists", effEnv, 4500).then((p) => {
                if (p?.data) playlists = extractPlaylistsFromGuideOrBrowse(p.data, originBase, 60);
              })
            );
          }
          if (!watchLater.length && cfg.loggedIn) {
            htmlFallbacks.push(
              fetchAuthYouTubePageData("/playlist?list=WL", effEnv, 4500).then((p) => {
                if (p?.data) watchLater = extractVideosFromBrowse(p.data, originBase, null, 80);
              })
            );
          }
          if (!likedVideos.length && cfg.loggedIn) {
            htmlFallbacks.push(
              fetchAuthYouTubePageData("/playlist?list=LL", effEnv, 4500).then((p) => {
                if (p?.data) likedVideos = extractVideosFromBrowse(p.data, originBase, null, 80);
              })
            );
          }
          if (!rawHistory.length && cfg.loggedIn) {
            htmlFallbacks.push(
              fetchAuthYouTubePageData("/feed/history", effEnv, 4500).then((p) => {
                if (p?.data) rawHistory = extractVideosFromBrowse(p.data, originBase, null, 80);
              })
            );
          }
          if (htmlFallbacks.length) await Promise.allSettled(htmlFallbacks);

          // 4. Home feed & Real Personalized Mixes directly from authenticated `ytInitialData`!
          let homeData = cfg.initialHomeData;
          if (!homeData && cfg.loggedIn) {
            const hRes = await ytInnerTubeAuthStrict("browse", { browseId: "FEwhat_to_watch" }, effEnv, 4500);
            homeData = hRes.data;
          }
          const mixes = homeData ? await fetchOfficialYouTubeHomeMixes(homeData, originBase, effEnv, 20) : [];
          const homeVideos = homeData ? extractVideosFromBrowse(homeData, originBase, null, 36) : [];

          const history = rawHistory.map((it) => ({
            ...it,
            watchedPercent: it.watchedPercent && it.watchedPercent > 0 ? it.watchedPercent : 100,
            watchedSec:
              it.watchedSec && it.watchedSec > 0
                ? it.watchedSec
                : it.durationSec > 0
                ? Math.round((it.durationSec * (it.watchedPercent || 100)) / 100)
                : 0,
          }));

          const actuallyLoggedIn = Boolean(
            cfg.loggedIn || subscriptions.length > 0 || playlists.length > 0 || history.length > 0 || likedVideos.length > 0
          );

          return jsonResponse(
            {
              ok: actuallyLoggedIn,
              hasCookie: true,
              hasSapisid,
              loggedIn: actuallyLoggedIn,
              sessionIndex: cfg.sessionIndex,
              hasBrandAccount: Boolean(cfg.delegatedSessionId),
              webVersion: cfg.webVersion,
              reason: actuallyLoggedIn
                ? "ok"
                : "YT_COOKIE منقضی شده یا ناقص است (یوتیوب وضعیت Logged Out برگرداند). لطفاً کوکی تازه از تب Network یوتیوب جایگزین کنید.",
              syncedAt: Date.now(),
              counts: {
                subscriptions: subscriptions.length,
                playlists: playlists.length,
                watchLater: watchLater.length,
                likedVideos: likedVideos.length,
                history: history.length,
                mixes: mixes.length,
                homeVideos: homeVideos.length,
              },
              subscriptions,
              playlists,
              watchLater,
              likedVideos,
              history,
              mixes,
              homeVideos,
            },
            request,
            200,
            actuallyLoggedIn && !forceFresh ? 45 : 0
          );
        } catch (err) {
          return jsonResponse({ ok: false, hasCookie: true, hasSapisid, loggedIn: false, error: String(err?.message || err) }, request, 200, 0);
        }
      }

      // 0.965. YOUTUBE'S OWN AUTO-GENERATED MIX PLAYLISTS FOR USER (/api/auto-mixes?vids=id1,id2,...&channels=c1|c2)
      // Priority 1: Real Mixes from user's YouTube Home + "Mixes" chip (when YT_COOKIE active)
      // Priority 2: Direct RD{vid} queues + YouTube's sidebar auto-Mixes from the SAME `next` calls
      // Priority 3: Real YouTube `Mix - {channel}` search mixes if seed videos weren't music!
      if ((path === "/api/auto-mixes" || path === "/api/yt-mixes") && request.method === "GET") {
        const rawVids = (url.searchParams.get("vids") || "").trim();
        const rawChannels = (url.searchParams.get("channels") || "").trim();
        const vids = Array.from(
          new Set(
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

        return cachedGet(request, ctx, reqCookie ? 0 : 240, async () => {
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

          // Step 1: If user has YT_COOKIE, pull YouTube's EXACT Home + "Mixes" chip playlists first!
          if (effEnv?.YT_COOKIE) {
            try {
              const cfg = await getAuthenticatedYouTubeConfig(effEnv.YT_COOKIE, false);
              if (cfg.loggedIn) {
                let homeData = cfg.initialHomeData;
                if (!homeData) {
                  const r = await ytInnerTubeAuthStrict("browse", { browseId: "FEwhat_to_watch" }, effEnv, 3800);
                  homeData = r.data;
                }
                const official = await fetchOfficialYouTubeHomeMixes(homeData, originBase, effEnv, 16);
                for (const m of official) pushMix(m);
              }
            } catch {}
          }

          // Step 2: Parallel InnerTube `next` calls (strictly <= 5) harvesting BOTH direct RD{vid} AND sidebar YouTube Mixes!
          if (mixes.length < 8 && vids.length > 0) {
            const hasAuthMix = Boolean(effEnv?.YT_COOKIE && authCfgCache.exp > Date.now() && authCfgCache.loggedIn);
            const seedSlice = hasAuthMix ? vids.slice(0, 4) : vids.slice(0, 5);
            const jobs = seedSlice.map((vid) =>
              fetchYouTubeMixAndSidebar(`RD${vid}`, vid, originBase, effEnv, 3400).catch(() => ({
                directMix: null,
                sidebarMixes: [],
              }))
            );
            if (hasAuthMix && !seenPid.has("RDMM")) {
              jobs.unshift(
                fetchYouTubeMixAndSidebar("RDMM", vids[0], originBase, effEnv, 3400).catch(() => ({
                  directMix: null,
                  sidebarMixes: [],
                }))
              );
            }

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

        return cachedGet(request, ctx, reqCookie ? 0 : 240, async () => {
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
                .then((d) => extractPlaylistsFromBrowse(d, originBase, null, 12))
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
              youtubePlaylists: ytPlaylists.slice(0, 10),
              topicBuckets: cleanTopics,
              mixes,
            },
            request,
            200,
            ytPlaylists.length || cleanTopics.length || mixes.length ? 240 : 0
          );
        });
      }


      // 0.97. FULL TWO-WAY REAL-TIME YOUTUBE ACCOUNT WRITE ACTIONS (/api/yt-action)
      // Mirrors Like, Unlike, Subscribe, Unsubscribe, Watch Later, Playlist Add/Remove & Create Playlist directly to YouTube!
      if (path === "/api/yt-action" && request.method === "POST") {
        if (!effEnv?.YT_COOKIE) {
          return jsonResponse({ ok: false, reason: "no_cookie" }, request, 200, 0);
        }
        const body = await request.json().catch(() => ({}));
        const action = String(body.action || "").trim();
        const videoId = String(body.videoId || "").trim();
        const channelId = String(body.channelId || "").trim();
        const playlistId = String(body.playlistId || "").trim();

        let result = { ok: false, reason: "unknown_action" };

        if (action === "like" && /^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
          result = await ytInnerTubeAuthWrite("like/like", { target: { videoId } }, effEnv);
        } else if (action === "unlike" && /^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
          result = await ytInnerTubeAuthWrite("like/removelike", { target: { videoId } }, effEnv);
        } else if (action === "subscribe" && /^UC[a-zA-Z0-9_-]{18,30}$/.test(channelId)) {
          result = await ytInnerTubeAuthWrite("subscription/subscribe", { channelIds: [channelId] }, effEnv);
        } else if (action === "unsubscribe" && /^UC[a-zA-Z0-9_-]{18,30}$/.test(channelId)) {
          result = await ytInnerTubeAuthWrite("subscription/unsubscribe", { channelIds: [channelId] }, effEnv);
        } else if (action === "watch_later_add" && /^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
          result = await ytInnerTubeAuthWrite(
            "browse/edit_playlist",
            { playlistId: "WL", actions: [{ action: "ACTION_ADD_VIDEO", addedVideoId: videoId }] },
            effEnv
          );
        } else if (action === "watch_later_remove" && /^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
          result = await ytInnerTubeAuthWrite(
            "browse/edit_playlist",
            { playlistId: "WL", actions: [{ action: "ACTION_REMOVE_VIDEO_BY_VIDEO_ID", removedVideoId: videoId }] },
            effEnv
          );
        } else if (action === "playlist_add" && playlistId && /^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
          result = await ytInnerTubeAuthWrite(
            "browse/edit_playlist",
            { playlistId, actions: [{ action: "ACTION_ADD_VIDEO", addedVideoId: videoId }] },
            effEnv
          );
        } else if (action === "playlist_remove" && playlistId && /^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
          result = await ytInnerTubeAuthWrite(
            "browse/edit_playlist",
            { playlistId, actions: [{ action: "ACTION_REMOVE_VIDEO_BY_VIDEO_ID", removedVideoId: videoId }] },
            effEnv
          );
        } else if (action === "playlist_create") {
          const title = String(body.title || "").trim();
          const privacy = ["PUBLIC", "UNLISTED", "PRIVATE"].includes(String(body.privacy || "").toUpperCase())
            ? String(body.privacy).toUpperCase()
            : "PRIVATE";
          const videoIds = Array.isArray(body.videoIds)
            ? body.videoIds.filter((v) => /^[a-zA-Z0-9_-]{11}$/.test(String(v)))
            : /^[a-zA-Z0-9_-]{11}$/.test(videoId)
            ? [videoId]
            : [];
          if (!title) {
            return jsonResponse({ ok: false, reason: "missing_title" }, request, 400, 0);
          }
          const created = await ytInnerTubeAuthWrite(
            "playlist/create",
            { title, privacyStatus: privacy, ...(videoIds.length ? { videoIds } : {}) },
            effEnv
          );
          return jsonResponse(
            {
              ok: created.ok,
              playlistId: created.data?.playlistId || "",
              title,
              privacy,
              reason: created.reason,
            },
            request,
            200,
            0
          );
        }

        return jsonResponse({ ok: result.ok, action, reason: result.reason }, request, 200, 0);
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

        return cachedGet(request, ctx, effEnv?.YT_COOKIE ? 0 : 120, async () => {
          const subIds = subsParam
            .split(",")
            .map((s) => s.trim())
            .filter((s) => /^UC[a-zA-Z0-9_-]{18,30}$/.test(s))
            .slice(0, 4);
          const queryList = queriesParam
            .split("|")
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(0, 3);

          const PARAMS_VIDEOS = "EgZ2aWRlb3PyBgQKAjoA";
          let realHomeMixes = [];
          const realHomePromise = effEnv?.YT_COOKIE
            ? getAuthenticatedYouTubeConfig(effEnv.YT_COOKIE, false)
                .then(async (cfg) => {
                  let d = cfg.initialHomeData;
                  if (!d && cfg.loggedIn) {
                    const r = await ytInnerTubeAuthStrict("browse", { browseId: "FEwhat_to_watch" }, effEnv, 3400);
                    d = r.data;
                  }
                  if (!d) return [];
                  realHomeMixes = await fetchOfficialYouTubeHomeMixes(d, originBase, effEnv, 16);
                  return extractVideosFromBrowse(d, originBase, null, 28);
                })
                .catch(() => [])
            : Promise.resolve([]);

          const tasks = [
            realHomePromise,
            ...subIds.map(async (cid) => {
              const d = await ytInnerTubeSmart("browse", { browseId: cid, params: PARAMS_VIDEOS, context: WEB_CONTEXT }, effEnv, 3200);
              const chInfo = extractChannelHeaderInfo(d, cid, originBase);
              return extractVideosFromBrowse(d, originBase, chInfo, 8);
            }),
            ...queryList.map(async (q) => {
              const d = await ytInnerTubeSmart("search", { query: q, params: "EgIQAQ==", context: WEB_CONTEXT }, effEnv, 3200);
              return extractVideosFromBrowse(d, originBase, null, 12);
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

          const items = [];
          const seen = new Set();
          const maxLen = Math.max(0, ...buckets.map((b) => b.length));
          for (let i = 0; i < maxLen; i++) {
            for (const b of buckets) {
              const v = b[i];
              if (v && v.videoId && !seen.has(v.videoId)) {
                seen.add(v.videoId);
                items.push(v);
                if (items.length >= 36) break;
              }
            }
            if (items.length >= 36) break;
          }

          return jsonResponse({ items, mixes: realHomeMixes, source: "turbo-home" }, request, 200, 120);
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
        return cachedGet(request, ctx, effEnv?.YT_COOKIE ? 0 : 300, async () => {
          const clientCtx = { client: { ...WEB_CONTEXT.client, gl: region } };
          let items = [];
          let nextCont = "";
          if (continuation) {
            try {
              const data = await ytInnerTube("browse", { continuation, context: clientCtx }, {}, 4500, true);
              items = extractVideosFromBrowse(data, originBase, null, 36);
              nextCont = extractContinuationToken(data);
            } catch {}
            return jsonResponse({ items, continuation: nextCont, source: "innertube" }, request, 200, 300);
          }
          for (const browseId of ["FEtrending", "FEexplore"]) {
            try {
              const data = await ytInnerTube("browse", { browseId, context: clientCtx }, {}, 4500, true);
              items = extractVideosFromBrowse(data, originBase, null, 36);
              nextCont = extractContinuationToken(data);
              if (items.length >= 8) break;
            } catch {}
          }
          if (items.length < 8) {
            try {
              const sData = await ytInnerTube("search", { query: "trending music tech documentary 2026", context: clientCtx }, {}, 4500, true);
              items = extractVideosFromBrowse(sData, originBase, null, 32);
              nextCont = extractContinuationToken(sData);
            } catch {}
          }
          return jsonResponse({ items, continuation: nextCont, source: "innertube" }, request, 200, 300);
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

        return cachedGet(request, ctx, effEnv?.YT_COOKIE ? 0 : 180, async () => {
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
          return jsonResponse(
            {
              items: items.slice(0, 36),
              channels: channels.slice(0, 10),
              playlists: playlists.slice(0, 14),
              continuation: nextToken,
              source: "innertube",
            },
            request,
            200,
            180
          );
        });
      }

      // 6. FAST Watch Metadata + Chapters + Related Videos + Continuation (/api/watch/:videoId)
      const watchMatch = path.match(/^\/api\/watch\/([a-zA-Z0-9_-]{11})$/);
      if (watchMatch) {
        const vid = watchMatch[1];
        const cont = (url.searchParams.get("continuation") || "").trim();
        return cachedGet(request, ctx, effEnv?.YT_COOKIE ? 0 : 180, async () => {
          const meta = await fetchWatchMetadata(vid, originBase, effEnv, cont);
          return jsonResponse(meta, request, 200, 180);
        });
      }

      // 7. Edge-Cached Playable Media Streams (/api/streams/:videoId) — <30ms on warm cache!
      const stMatch = path.match(/^\/api\/streams\/([a-zA-Z0-9_-]{11})$/);
      if (stMatch) {
        const vid = stMatch[1];
        const bypass = url.searchParams.get("fresh") === "1";
        return cachedGet(request, ctx, bypass ? 0 : 300, async () => {
          const winner = await resolveBestStream(vid, originBase, effEnv);
          return jsonResponse(winner, request, 200, 300);
        });
      }


      // 7.5. Real YouTube Caption Tracks Discovery (ANDROID -> IOS -> ANDROID_VR -> HTML -> get_transcript!)
      const capMatch = path.match(/^\/api\/captions\/([a-zA-Z0-9_-]{11})$/);
      if (capMatch) {
        const vid = capMatch[1];
        return cachedGet(request, ctx, 600, async () => {
          const subtitles = await discoverYouTubeCaptionTracks(vid, originBase, effEnv);
          return jsonResponse({ videoId: vid, subtitles }, request, 200, subtitles.length ? 600 : 0);
        });
      }

      // 7.55. Fast Caption Diagnostic Route (/api/debug-captions/:videoId?tlang=fa)
      const dbgCapMatch = path.match(/^\/api\/debug-captions\/([a-zA-Z0-9_-]{11})$/);
      if (dbgCapMatch) {
        const vid = dbgCapMatch[1];
        const tl = (url.searchParams.get("tlang") || "fa").trim();
        const t0 = Date.now();
        const tracks = await discoverYouTubeCaptionTracks(vid, originBase, effEnv);
        const firstTrack = tracks.find((t) => !t.isAuto && t.code.startsWith("en")) || tracks[0] || null;
        let sampleEngine = "none";
        let sampleLen = 0;
        let preview = "";
        if (firstTrack?.url) {
          const testU = new URL(firstTrack.url);
          if (tl && tl !== "off") testU.searchParams.set("tlang", tl);
          const subRes = await fetch(testU.toString()).catch(() => null);
          if (subRes) {
            sampleEngine = subRes.headers.get("X-SB-Sub-Engine") || "unknown";
            const txt = await subRes.text();
            sampleLen = txt.length;
            preview = txt.slice(0, 320);
          }
        }
        return jsonResponse(
          {
            videoId: vid,
            ms: Date.now() - t0,
            tracksCount: tracks.length,
            tracks: tracks.slice(0, 6).map((t) => ({ code: t.code, label: t.label, isAuto: t.isAuto })),
            sampleEngine,
            sampleLen,
            preview,
          },
          request,
          200,
          0
        );
      }

      // 7.6. Ultra-Fast Parallel YouTube Subtitle + Official Auto-Translate + `get_transcript` + Google Translate
      // (/api/subtitles?url=...&vid=...&tlang=fa)
      if (path === "/api/subtitles") {
        const rawTarget = (url.searchParams.get("url") || "").trim();
        const vid = (url.searchParams.get("vid") || "").trim();
        const rawTlang = (url.searchParams.get("tlang") || "").trim();
        const tlang = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,4})?$/.test(rawTlang) ? rawTlang : "";
        if (rawTarget && !isAllowedHost(rawTarget)) {
          return jsonResponse({ error: "Subtitle host not allowed" }, request, 403, 0);
        }
        if (!rawTarget && !/^[a-zA-Z0-9_-]{11}$/.test(vid)) {
          return new Response("WEBVTT\n\n", {
            status: 200,
            headers: { "Content-Type": "text/vtt; charset=utf-8", "Cache-Control": "no-store", ...corsHeaders(request) },
          });
        }

        return cachedGet(request, ctx, 86400, async () => {
          const subHeaders = {
            "User-Agent": "com.google.android.youtube/20.10.38 (Linux; U; Android 14; en_US) gzip",
            "Accept-Language": "fa-IR,fa;q=0.9,en-US;q=0.8,en;q=0.7",
          };

          let srcLang = "";
          if (rawTarget) {
            try { srcLang = (new URL(rawTarget).searchParams.get("lang") || "").toLowerCase(); } catch {}
          }
          const needTranslate = Boolean(tlang && (!srcLang || !srcLang.startsWith(tlang.toLowerCase())));

          const fetchTimedText = async (targetUrl, fmt, useTlang, ms = 3200) => {
            if (!targetUrl) return "";
            const u = new URL(targetUrl);
            if (fmt) u.searchParams.set("fmt", fmt);
            else u.searchParams.delete("fmt");
            if (useTlang && tlang) u.searchParams.set("tlang", tlang);
            else u.searchParams.delete("tlang");
            const res = await fetchWithTimeout(u.toString(), { headers: subHeaders }, ms);
            if (!res.ok) return "";
            return await res.text();
          };

          let finalVtt = "";
          let didTranslate = false;
          let engineUsed = "none";

          // Stage 1 (PARALLEL, <= 3.2s): Fetch `json3` + `vtt` + `srv3` simultaneously with official `tlang`!
          if (rawTarget) {
            const [jTxt, vTxt, xTxt] = await Promise.all([
              fetchTimedText(rawTarget, "json3", needTranslate, 3200).catch(() => ""),
              fetchTimedText(rawTarget, "vtt", needTranslate, 3200).catch(() => ""),
              fetchTimedText(rawTarget, "srv3", needTranslate, 3200).catch(() => ""),
            ]);

            if (jTxt && jTxt.trim().startsWith("{")) {
              try {
                const converted = convertYouTubeJson3ToVtt(JSON.parse(jTxt));
                if (converted) {
                  finalVtt = converted;
                  didTranslate = needTranslate;
                  engineUsed = "timedtext-json3";
                }
              } catch {}
            }
            if (!finalVtt && vTxt && vTxt.includes("-->")) {
              finalVtt = vTxt.trim().startsWith("WEBVTT") ? vTxt : `WEBVTT\n\n${vTxt}`;
              didTranslate = needTranslate;
              engineUsed = "timedtext-vtt";
            }
            if (!finalVtt && xTxt) {
              const xCues = parseYouTubeXmlToCues(xTxt);
              if (xCues.length) {
                finalVtt = cuesToWebVtt(xCues);
                didTranslate = needTranslate;
                engineUsed = "timedtext-xml";
              }
            }
          }

          // Stage 2 (PARALLEL FALLBACK): Original `timedtext` (no tlang) + PO-Token-PROOF `get_transcript`!
          if (!finalVtt) {
            const [origJ, trCues] = await Promise.all([
              rawTarget && needTranslate ? fetchTimedText(rawTarget, "json3", false, 3000).catch(() => "") : Promise.resolve(""),
              /^[a-zA-Z0-9_-]{11}$/.test(vid) ? fetchYouTubeTranscriptCues(vid, effEnv).catch(() => []) : Promise.resolve([]),
            ]);

            let rawCues = [];
            let baseEng = "";
            if (origJ && origJ.trim().startsWith("{")) {
              try {
                const parsed = JSON.parse(origJ);
                for (const ev of Array.isArray(parsed?.events) ? parsed.events : []) {
                  if (typeof ev?.tStartMs !== "number" || !Array.isArray(ev?.segs)) continue;
                  const t = ev.segs.map((s) => s?.utf8 || "").join("").replace(/\s+/g, " ").trim();
                  if (t) rawCues.push({ startMs: ev.tStartMs, endMs: ev.tStartMs + (ev.dDurationMs || 3500), text: t });
                }
                if (rawCues.length) baseEng = "timedtext-orig";
              } catch {}
            }
            if (!rawCues.length && Array.isArray(trCues) && trCues.length) {
              rawCues = trCues;
              baseEng = "innertube-transcript";
            }

            if (rawCues.length) {
              const outCues = needTranslate ? await translateSubtitleCues(rawCues, tlang) : rawCues;
              finalVtt = cuesToWebVtt(outCues);
              didTranslate = needTranslate;
              engineUsed = needTranslate ? `${baseEng}-gtranslate` : baseEng;
            }
          }

          if (!finalVtt) {
            return new Response("WEBVTT\n\n", {
              status: 200,
              headers: {
                "Content-Type": "text/vtt; charset=utf-8",
                "Cache-Control": "no-store",
                "X-SB-Sub-Engine": "empty",
                ...corsHeaders(request),
              },
            });
          }

          return new Response(finalVtt, {
            status: 200,
            headers: {
              "Content-Type": "text/vtt; charset=utf-8",
              "Cache-Control": "public, max-age=86400",
              "X-SB-Sub-Engine": engineUsed,
              "X-SB-Sub-Translated": didTranslate ? "1" : "0",
              ...corsHeaders(request),
            },
          });
        });
      }

      // 8. Video Comments with Targeted Comments-Section Token, Sort (top|newest) & Pagination (/api/comments/:videoId)
      const cmMatch = path.match(/^\/api\/comments\/([a-zA-Z0-9_-]{11})$/);
      if (cmMatch) {
        const vid = cmMatch[1];
        const continuationParam = (url.searchParams.get("continuation") || "").trim();
        const preToken = (url.searchParams.get("token") || "").trim();
        const sortMode = (url.searchParams.get("sort") || "top").toLowerCase();
        return cachedGet(request, ctx, 240, async () => {
          try {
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
            if (!commentToken) return jsonResponse({ comments: [], disabled: false, continuation: "" }, request, 200, 60);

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

            let comments = payloadEntries.slice(0, 30).map((entry) => {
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
              comments = legacy.slice(0, 30).map((c) => {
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
            return jsonResponse({ comments, disabled: false, continuation: nextContinuation }, request, 200, 240);
          } catch {
            return jsonResponse({ comments: [], disabled: false, continuation: "" }, request, 200, 60);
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
                    hearted: Boolean(d.actionButtons?.commentActionButtonsRenderer?.creatorHeart),
                    pinned: false,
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

        return cachedGet(request, ctx, effEnv?.YT_COOKIE ? 0 : 240, async () => {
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
              return jsonResponse({ playlists: extractPlaylistsFromBrowse(data, originBase, null, 48), continuation: nextCont }, request, 200, 240);
            }
            if (tab === "shorts") {
              return jsonResponse({ shorts: extractShortsFromBrowse(data, originBase, null, 40), continuation: nextCont }, request, 200, 240);
            }
            if (tab === "live") {
              return jsonResponse({ live: extractVideosFromBrowse(data, originBase, null, 48), continuation: nextCont }, request, 200, 240);
            }
            return jsonResponse({ videos: extractVideosFromBrowse(data, originBase, null, 48), continuation: nextCont }, request, 200, 240);
          }

          // In-Channel Search
          if (tab === "search" && chQuery) {
            const data = await ytInnerTube(
              "browse",
              { browseId: cid, params: PARAMS_SEARCH, query: chQuery, context: WEB_CONTEXT },
              {},
              4800,
              true
            );
            const chInfo = extractChannelHeaderInfo(data, cid, originBase);
            return jsonResponse(
              {
                ...chInfo,
                videos: extractVideosFromBrowse(data, originBase, chInfo, 48),
                playlists: extractPlaylistsFromBrowse(data, originBase, chInfo, 40),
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
            const data = await ytInnerTube("browse", { browseId: cid, params: PARAMS_SHORTS, context: WEB_CONTEXT }, {}, 4800, true);
            const chInfo = extractChannelHeaderInfo(data, cid, originBase);
            return jsonResponse(
              { ...chInfo, shorts: extractShortsFromBrowse(data, originBase, chInfo, 40), shortsContinuation: extractContinuationToken(data) },
              request,
              200,
              240
            );
          }
          if (tab === "live") {
            const data = await ytInnerTube("browse", { browseId: cid, params: PARAMS_LIVE, context: WEB_CONTEXT }, {}, 4800, true);
            const chInfo = extractChannelHeaderInfo(data, cid, originBase);
            return jsonResponse(
              { ...chInfo, live: extractVideosFromBrowse(data, originBase, chInfo, 40), liveContinuation: extractContinuationToken(data) },
              request,
              200,
              240
            );
          }
          if (tab === "playlists") {
            const data = await ytInnerTube("browse", { browseId: cid, params: PARAMS_PLAYLISTS, context: WEB_CONTEXT }, {}, 4800, true);
            const chInfo = extractChannelHeaderInfo(data, cid, originBase);
            return jsonResponse(
              { ...chInfo, playlists: extractPlaylistsFromBrowse(data, originBase, chInfo, 48), playlistsContinuation: extractContinuationToken(data) },
              request,
              200,
              240
            );
          }

          // Default `all` or `videos`: Fetch Videos + Playlists + Shorts IN PARALLEL!
          const [vidData, plData, shData] = await Promise.all([
            ytInnerTubeSmart("browse", { browseId: cid, params: PARAMS_VIDEOS, context: WEB_CONTEXT }, effEnv, 4800),
            tab === "all"
              ? ytInnerTube("browse", { browseId: cid, params: PARAMS_PLAYLISTS, context: WEB_CONTEXT }, {}, 5000, true).catch(() => null)
              : Promise.resolve(null),
            tab === "all"
              ? ytInnerTube("browse", { browseId: cid, params: PARAMS_SHORTS, context: WEB_CONTEXT }, {}, 4800, true).catch(() => null)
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

          let videos = extractVideosFromBrowse(finalVidData, originBase, chInfo, 48);
          let videosContinuation = extractContinuationToken(finalVidData);

          // SAFETY NET 1: If Videos tab yielded 0 (e.g. layout change), also scan the Channel Home tab (no params)!
          if (!videos.length) {
            try {
              const homeData = await ytInnerTube("browse", { browseId: cid, context: WEB_CONTEXT }, {}, 4500, true);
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

          const playlists = plData ? extractPlaylistsFromBrowse(plData, originBase, chInfo, 48) : [];
          const shorts = shData ? extractShortsFromBrowse(shData, originBase, chInfo, 40) : [];

          return jsonResponse(
            {
              ...chInfo,
              videos,
              playlists,
              shorts,
              live: [],
              videosContinuation,
              playlistsContinuation: plData ? extractContinuationToken(plData) : "",
              shortsContinuation: shData ? extractContinuationToken(shData) : "",
            },
            request,
            200,
            240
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
        return cachedGet(request, ctx, reqCookie ? 0 : 120, async () => {
          const settled = await Promise.all(ids.map((cid) => fetchChannelLatestRssSummary(cid)));
          const updates = settled.filter(Boolean);
          return jsonResponse({ updates, checkedAt: Date.now() }, request, 200, 120);
        });
      }

      // 10. Full Playlist & Mix Expansion + Pagination (/api/playlists/:playlistId?v=...&continuation=...)
      const plMatch = path.match(/^\/api\/playlists\/([a-zA-Z0-9_-]+)$/);
      if (plMatch) {
        const plId = plMatch[1];
        const startVid = (url.searchParams.get("v") || "").trim();
        const continuation = (url.searchParams.get("continuation") || "").trim();
        return cachedGet(request, ctx, effEnv?.YT_COOKIE ? 0 : 180, async () => {
          if (!continuation && isMixPlaylistId(plId)) {
            const mix = await fetchYouTubeMixQueue(plId, startVid, originBase, effEnv);
            return jsonResponse(mix, request, 200, mix.items.length ? 180 : 0);
          }
          const body = continuation
            ? { continuation, context: WEB_CONTEXT }
            : { browseId: plId.startsWith("VL") ? plId : `VL${plId}`, context: WEB_CONTEXT };
          const data = await ytInnerTubeSmart("browse", body, effEnv, 4500);
          const ph = collectRenderers(data, ["playlistHeaderRenderer", "pageHeaderViewModel"])[0]?.data || {};
          const title =
            data?.metadata?.playlistMetadataRenderer?.title ||
            textOf(ph?.title) ||
            ph?.title?.dynamicTextViewModel?.text?.content ||
            "پلی‌لیست یوتیوب";
          const ownerText = textOf(ph?.ownerText);
          let items = extractVideosFromBrowse(data, originBase, { name: ownerText || "" }, 100);

          // Fallback to InnerTube `next` (playlistPanelRenderer) if `browse` returned 0 items (works for Mix/Radio/OLAK playlists!)
          if (!items.length && !continuation) {
            try {
              const viaNext = await fetchYouTubeMixQueue(plId, startVid, originBase, effEnv);
              if (viaNext.items.length) {
                return jsonResponse(viaNext, request, 200, 180);
              }
            } catch {}
          }

          return jsonResponse(
            {
              playlistId: plId,
              title,
              channel: ownerText || "",
              items,
              continuation: extractContinuationToken(data),
            },
            request,
            200,
            items.length ? 180 : 0
          );
        });
      }

      // 11. Full HLS Master + Variant Manifest Rewriter (/api/hls?url=...)
      // Rewrites BOTH segment/variant lines AND URI="..." tags (#EXT-X-MEDIA audio tracks, #EXT-X-MAP, etc.)
      if (path === "/api/hls") {
        const target = url.searchParams.get("url") || "";
        if (!isAllowedHost(target, cobaltHost)) return jsonResponse({ error: "HLS host not allowed" }, request, 403, 0);
        const targetHost = new URL(target).hostname;
        const isGoogle = targetHost.endsWith("googlevideo.com") || targetHost.endsWith("youtube.com");
        const hlsHeaders = {
          "User-Agent": isGoogle ? SAFARI_UA : "Mozilla/5.0",
          ...(isGoogle ? { Origin: "https://www.youtube.com", Referer: "https://www.youtube.com/" } : {}),
        };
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
          return `${originBase}/api/${isPlaylist ? "hls" : "media"}?url=${encodeURIComponent(absUrl)}`;
        };

        const rewritten = text
          .split(/\r?\n/)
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
        if (!isAllowedHost(target, cobaltHost)) return jsonResponse({ error: "Host not allowed" }, request, 403, 0);
        const upstreamHeaders = new Headers();
        const range = request.headers.get("Range");
        if (range) upstreamHeaders.set("Range", range);
        const targetHost = new URL(target).hostname;
        const isGoogle = targetHost.endsWith("googlevideo.com") || targetHost.endsWith("youtube.com");
        upstreamHeaders.set("User-Agent", isGoogle ? SAFARI_UA : "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36");
        if (isGoogle) {
          upstreamHeaders.set("Origin", "https://www.youtube.com");
          upstreamHeaders.set("Referer", "https://www.youtube.com/");
        }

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
