/**
 * شناسه OAuth 2.0 Web Client ID گوگل (تنظیم فقط یک‌بار توسط مدیر سایت)
 *
 * روش اول (پیشنهادی برای GitHub Pages):
 *   در گیت‌هاب مسیر Settings -> Secrets and variables -> Actions یک Secret با نام
 *   VITE_GOOGLE_CLIENT_ID بسازید (فایل ورک‌فلو از قبل به آن متصل شده است).
 *
 * روش دوم (سریع‌ترین راه):
 *   مقدار Client ID را مستقیم داخل رشته زیر قرار دهید و پوش کنید
 *   (Client ID وب گوگل عمومی است و امنیت آن از طریق Authorized JavaScript Origins کنترل می‌شود).
 */
const FALLBACK_CLIENT_ID = "267999996837-osv7fm7dnm4q679qrsnc6603ojm8gfn2.apps.googleusercontent.com";

export const SITE_GOOGLE_CLIENT_ID =
  ((import.meta.env?.VITE_GOOGLE_CLIENT_ID as string | undefined) || "").trim() ||
  FALLBACK_CLIENT_ID.trim();
