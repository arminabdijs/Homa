/**
 * آدرس Cloudflare Worker اختصاصی برای پخش سریع و بدون فیلتر یوتیوب (اختیاری)
 *
 * اگر فایل cloudflare-worker/yt-proxy.js را روی کلودفلر دیپلوی کنید (رایگان، روزانه ۱۰۰ هزار درخواست)
 * و آدرس آن را در GitHub Secret با نام VITE_YT_PROXY_URL یا مستقیماً اینجا قرار دهید،
 * تمام کاربران سایت حتی بدون VPN می‌توانند یوتیوب را با سرعت بالا جستجو و پخش کنند.
 */
const FALLBACK_YT_PROXY_URL = "";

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
