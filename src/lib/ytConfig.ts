
const FALLBACK_YT_PROXY_URL = "https://second-brain-yt.arminabdijs.workers.dev/";

export const SITE_YT_PROXY_URL =
  ((import.meta.env?.VITE_YT_PROXY_URL as string | undefined) || "").trim() ||
  FALLBACK_YT_PROXY_URL.trim();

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
