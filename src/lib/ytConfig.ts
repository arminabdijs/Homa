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
  "https://invidious.nerdvpn.de",
  "https://invidious.perennialte.ch",
];

export function normalizeBaseUrl(raw?: string): string {
  const s = String(raw || "").trim().replace(/\/+$/, "");
  if (!s) return "";
  try {
    const parsed = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return "";
  }
}

export function getEffectiveProxyUrl(userSettingUrl?: string): string {
  return normalizeBaseUrl(userSettingUrl) || normalizeBaseUrl(SITE_YT_PROXY_URL);
}
