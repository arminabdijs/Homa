/**
 * آدرس Cloudflare Worker اختصاصی برای دسترسی کامل و بدون فیلتر به یوتیوب
 */
const FALLBACK_YT_PROXY_URL = "https://second-brain-yt.arminabdijs.workers.dev";

const envProxy = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_YT_PROXY_URL;

export const SITE_YT_PROXY_URL = (envProxy || "").trim() || FALLBACK_YT_PROXY_URL;

export const PUBLIC_PIPED_INSTANCES = [
  "https://pipedapi.kavin.rocks",
  "https://pipedapi.adminforge.de",
  "https://pipedapi.r4fo.com",
  "https://api.piped.private.coffee",
];

export const PUBLIC_INVIDIOUS_INSTANCES = [
  "https://inv.nadeko.net",
  "https://yewtu.be",
];


/** Optional independent playback sync API. Empty means the current app remains unchanged until deployment. */
const envSync = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_SYNC_ENGINE_URL;
export const SITE_SYNC_ENGINE_URL = (envSync || "").trim().replace(/\\\/+$/, "");
