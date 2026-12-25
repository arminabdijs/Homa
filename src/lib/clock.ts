export type ClockSyncSource = "device" | "server" | "ip" | "gps";

export interface ClockState {
  offsetMs: number;
  timezone: string;
  detectedTimezone: string;
  locationLabel: string;
  source: ClockSyncSource;
  syncedAt: number | null;
  syncing: boolean;
  watchingLocation: boolean;
}

const TZ_STORAGE_KEY = "sb_detected_tz_v2";
const LOC_STORAGE_KEY = "sb_detected_loc_v2";
const OFFSET_STORAGE_KEY = "sb_clock_offset_v2";

export const COMMON_TIMEZONES: Array<{ value: string; label: string }> = [
  { value: "auto", label: "خودکار (بر اساس موقعیت مکانی / شبکه)" },
  { value: "Asia/Tehran", label: "ایران — تهران (UTC+3:30)" },
  { value: "Asia/Dubai", label: "امارات — دبی (UTC+4)" },
  { value: "Europe/Istanbul", label: "ترکیه — استانبول (UTC+3)" },
  { value: "Europe/London", label: "بریتانیا — لندن (GMT/BST)" },
  { value: "Europe/Berlin", label: "آلمان — برلین (CET/CEST)" },
  { value: "Europe/Amsterdam", label: "هلند — آمستردام (CET/CEST)" },
  { value: "Europe/Paris", label: "فرانسه — پاریس (CET/CEST)" },
  { value: "Europe/Stockholm", label: "سوئد — استکهلم (CET/CEST)" },
  { value: "America/Toronto", label: "کانادا — تورنتو (EST/EDT)" },
  { value: "America/Vancouver", label: "کانادا — ونکوور (PST/PDT)" },
  { value: "America/New_York", label: "آمریکا — نیویورک (EST/EDT)" },
  { value: "America/Chicago", label: "آمریکا — شیکاگو (CST/CDT)" },
  { value: "America/Los_Angeles", label: "آمریکا — لس‌آنجلس (PST/PDT)" },
  { value: "Asia/Tokyo", label: "ژاپن — توکیو (JST)" },
  { value: "Asia/Singapore", label: "سنگاپور (SGT)" },
  { value: "Australia/Sydney", label: "استرالیا — سیدنی (AEST/AEDT)" },
];

export function isValidTimeZone(tz: string): boolean {
  if (!tz || tz === "auto") return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function getSystemTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && isValidTimeZone(tz)) return tz;
  } catch {}
  return "Asia/Tehran";
}

function loadSavedDetectedTz(): string {
  try {
    const saved = localStorage.getItem(TZ_STORAGE_KEY) || "";
    if (saved && isValidTimeZone(saved)) return saved;
  } catch {}
  return getSystemTimeZone();
}

function loadSavedLocLabel(): string {
  try {
    return localStorage.getItem(LOC_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

function loadSavedOffset(): number {
  try {
    const raw = localStorage.getItem(OFFSET_STORAGE_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as { offsetMs?: number; savedAt?: number };
    if (
      typeof parsed.offsetMs === "number" &&
      Number.isFinite(parsed.offsetMs) &&
      typeof parsed.savedAt === "number" &&
      Math.abs(Date.now() - parsed.savedAt) < 12 * 3600 * 1000
    ) {
      return parsed.offsetMs;
    }
  } catch {}
  return 0;
}

let preferredTimezone = "auto";
let lastKnownSystemTz = getSystemTimeZone();
let geoWatchId: number | null = null;
let lastWatchCoords: { lat: number; lon: number } | null = null;
let watchResolving = false;

let state: ClockState = {
  offsetMs: loadSavedOffset(),
  timezone: loadSavedDetectedTz(),
  detectedTimezone: loadSavedDetectedTz(),
  locationLabel: loadSavedLocLabel(),
  source: "device",
  syncedAt: null,
  syncing: false,
  watchingLocation: false,
};

const listeners = new Set<(st: ClockState) => void>();

function notify() {
  const snap = getClockState();
  listeners.forEach((fn) => {
    try { fn(snap); } catch {}
  });
}

function saveOffset(offsetMs: number) {
  try {
    localStorage.setItem(OFFSET_STORAGE_KEY, JSON.stringify({ offsetMs, savedAt: Date.now() }));
  } catch {}
}

function saveDetectedLocation(tz: string, label: string) {
  try {
    localStorage.setItem(TZ_STORAGE_KEY, tz);
    if (label) localStorage.setItem(LOC_STORAGE_KEY, label);
    else localStorage.removeItem(LOC_STORAGE_KEY);
  } catch {}
}

export function subscribeClock(fn: (st: ClockState) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getClockState(): ClockState {
  const activeTz =
    preferredTimezone !== "auto" && isValidTimeZone(preferredTimezone)
      ? preferredTimezone
      : state.detectedTimezone;
  return { ...state, timezone: activeTz };
}

export function getActiveTimezone(): string {
  if (preferredTimezone !== "auto" && isValidTimeZone(preferredTimezone)) {
    return preferredTimezone;
  }
  return state.detectedTimezone;
}

export function setPreferredTimezone(tz: string) {
  preferredTimezone = tz && (tz === "auto" || isValidTimeZone(tz)) ? tz : "auto";
  state = { ...state, timezone: getActiveTimezone() };
  notify();
}

export function getSyncedNowMs(): number {
  return Date.now() + state.offsetMs;
}

export function getSyncedDate(offsetMsExtra = 0): Date {
  return new Date(getSyncedNowMs() + offsetMsExtra);
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 4500): Promise<Response> {
  const controller = new AbortController();
  const id = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, cache: "no-store", signal: controller.signal });
  } finally {
    window.clearTimeout(id);
  }
}

function isLocalhost(): boolean {
  if (typeof window === "undefined") return true;
  const h = window.location.hostname;
  return h === "localhost" || h === "127.0.0.1" || h === "::1" || h.endsWith(".local");
}

function computeOffset(serverMs: number, t0: number, t1: number): number {
  const rtt = Math.max(0, t1 - t0);
  const raw = Math.round(serverMs + rtt / 2 - t1);
  return Math.abs(raw) < 1500 ? 0 : raw;
}

/**
 * Guaranteed offline fallback timezone from raw GPS coordinates (lat, lon)
 */
function fallbackTimezoneFromCoords(lat: number, lon: number): string {
  // High-precision bounding checks for common half-hour offset zones
  if (lat >= 25 && lat <= 40 && lon >= 44 && lon <= 63.5) return "Asia/Tehran";
  if (lat >= 6 && lat <= 36 && lon >= 68 && lon <= 97.5) return "Asia/Kolkata";
  if (lat >= 29.5 && lat <= 38.5 && lon >= 60.5 && lon <= 74.9) return "Asia/Kabul";
  const offsetH = Math.max(-12, Math.min(14, Math.round(lon / 15)));
  if (offsetH === 0) return "UTC";
  // POSIX Etc/GMT uses inverted sign (Etc/GMT-9 === UTC+9)
  return offsetH > 0 ? `Etc/GMT-${offsetH}` : `Etc/GMT+${Math.abs(offsetH)}`;
}

/**
 * Resolves exact IANA timezone from (lat, lon) using Open-Meteo -> TimeAPI -> Offline Coords fallback
 */
async function resolveTimezoneFromCoords(lat: number, lon: number): Promise<{ timezone: string; serverMs?: number }> {
  const latStr = lat.toFixed(4);
  const lonStr = lon.toFixed(4);
  const bust = Date.now();

  // 1. Open-Meteo (ultra-fast global CDN, CORS *, zero key, exact IANA timezone from lat/lon)
  try {
    const res = await fetchWithTimeout(
      `https://api.open-meteo.com/v1/forecast?latitude=${latStr}&longitude=${lonStr}&timezone=auto&forecast_days=1&current=is_day&_t=${bust}`,
      {},
      4500
    );
    if (res.ok) {
      const data = (await res.json()) as { timezone?: string };
      if (data?.timezone && isValidTimeZone(data.timezone)) {
        return { timezone: data.timezone };
      }
    }
  } catch {}

  // 2. TimeAPI coordinate endpoint
  try {
    const res = await fetchWithTimeout(
      `https://timeapi.io/api/Time/current/coordinate?latitude=${latStr}&longitude=${lonStr}&_t=${bust}`,
      {},
      4500
    );
    if (res.ok) {
      const data = (await res.json()) as { timeZone?: string };
      if (data?.timeZone && isValidTimeZone(data.timeZone)) {
        return { timezone: data.timeZone };
      }
    }
  } catch {}

  // 3. Mathematical offline guarantee (never returns wrong stale timezone!)
  return { timezone: fallbackTimezoneFromCoords(lat, lon) };
}

/**
 * Detects real-time IP timezone + city + exact server UTC time across multiple global CORS-enabled providers.
 * Works instantly even when user switches VPN or teleports across countries every second!
 */
async function fetchIpGeoAndTime(): Promise<{
  timezone?: string;
  locationLabel?: string;
  serverMs?: number;
  t0: number;
  t1: number;
} | null> {
  const bust = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  // Provider 1: ipwho.is (returns IANA timezone.id + ISO current_time with offset + city/country!)
  try {
    const t0 = Date.now();
    const res = await fetchWithTimeout(`https://ipwho.is/?_t=${bust}`, {}, 4500);
    const t1 = Date.now();
    if (res.ok) {
      const d = (await res.json()) as {
        success?: boolean;
        city?: string;
        country?: string;
        timezone?: { id?: string; current_time?: string };
      };
      if (d?.success !== false && d?.timezone?.id && isValidTimeZone(d.timezone.id)) {
        const parsedMs = d.timezone.current_time ? Date.parse(d.timezone.current_time) : NaN;
        const label = [d.city, d.country].filter(Boolean).join("، ");
        return {
          timezone: d.timezone.id,
          locationLabel: label,
          serverMs: Number.isFinite(parsedMs) ? parsedMs : undefined,
          t0,
          t1,
        };
      }
    }
  } catch {}

  // Provider 2: GeoJS (Cloudflare-backed, super fast, CORS *)
  try {
    const t0 = Date.now();
    const res = await fetchWithTimeout(`https://get.geojs.io/v1/ip/geo.json?_t=${bust}`, {}, 4500);
    const t1 = Date.now();
    if (res.ok) {
      const d = (await res.json()) as { timezone?: string; city?: string; country?: string };
      if (d?.timezone && isValidTimeZone(d.timezone)) {
        const label = [d.city, d.country].filter(Boolean).join("، ");
        return { timezone: d.timezone, locationLabel: label, t0, t1 };
      }
    }
  } catch {}

  // Provider 3: ipapi.co
  try {
    const t0 = Date.now();
    const res = await fetchWithTimeout(`https://ipapi.co/json/?_t=${bust}`, {}, 4500);
    const t1 = Date.now();
    if (res.ok) {
      const d = (await res.json()) as { timezone?: string; city?: string; country_name?: string };
      if (d?.timezone && isValidTimeZone(d.timezone)) {
        const label = [d.city, d.country_name].filter(Boolean).join("، ");
        return { timezone: d.timezone, locationLabel: label, t0, t1 };
      }
    }
  } catch {}

  // Provider 4: WorldTimeAPI
  try {
    const t0 = Date.now();
    const res = await fetchWithTimeout(`https://worldtimeapi.org/api/ip?_t=${bust}`, {}, 4500);
    const t1 = Date.now();
    if (res.ok) {
      const d = (await res.json()) as { timezone?: string; unixtime?: number };
      const tz = d?.timezone && isValidTimeZone(d.timezone) ? d.timezone : undefined;
      const serverMs = typeof d?.unixtime === "number" ? d.unixtime * 1000 : undefined;
      if (tz || serverMs) return { timezone: tz, serverMs, t0, t1 };
    }
  } catch {}

  return null;
}

/**
 * Fetches exact real-world UTC timestamp (independent of local PC clock).
 * Skips localhost HEAD (because localhost Date header IS the user's own PC clock!).
 */
async function fetchExactUtcOffset(): Promise<{ offsetMs: number; ok: boolean }> {
  const bust = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  // 1. On real deployed HTTPS hosts (GitHub Pages / Fastly / Cloudflare), same-origin HEAD Date header is NTP-synced!
  if (typeof window !== "undefined" && window.location.protocol.startsWith("http") && !isLocalhost()) {
    try {
      const t0 = Date.now();
      const url = `${window.location.origin}${window.location.pathname}?_ts=${bust}`;
      const res = await fetchWithTimeout(url, { method: "HEAD" }, 3500);
      const t1 = Date.now();
      const dateHeader = res.headers.get("date");
      if (dateHeader) {
        const serverMs = Date.parse(dateHeader);
        if (Number.isFinite(serverMs) && serverMs > 1700000000000) {
          return { offsetMs: computeOffset(serverMs, t0, t1), ok: true };
        }
      }
    } catch {}
  }

  // 2. TimeAPI UTC endpoint
  try {
    const t0 = Date.now();
    const res = await fetchWithTimeout(`https://timeapi.io/api/Time/current/zone?timeZone=UTC&_t=${bust}`, {}, 4500);
    const t1 = Date.now();
    if (res.ok) {
      const d = (await res.json()) as { dateTime?: string };
      if (d?.dateTime) {
        const ms = Date.parse(d.dateTime.endsWith("Z") ? d.dateTime : `${d.dateTime}Z`);
        if (Number.isFinite(ms)) return { offsetMs: computeOffset(ms, t0, t1), ok: true };
      }
    }
  } catch {}

  // 3. WorldTimeAPI UTC
  try {
    const t0 = Date.now();
    const res = await fetchWithTimeout(`https://worldtimeapi.org/api/timezone/Etc/UTC?_t=${bust}`, {}, 4500);
    const t1 = Date.now();
    if (res.ok) {
      const d = (await res.json()) as { unixtime?: number };
      if (typeof d?.unixtime === "number") {
        return { offsetMs: computeOffset(d.unixtime * 1000, t0, t1), ok: true };
      }
    }
  } catch {}

  return { offsetMs: state.offsetMs, ok: false };
}

/**
 * Syncs BOTH exact network UTC time AND current timezone (if in auto mode).
 * Called on boot, network reconnect, or when user clicks «همگام‌سازی ساعت».
 */
export async function syncNetworkTime(detectTimezoneToo = false): Promise<ClockState> {
  if (typeof window === "undefined" || !navigator.onLine) {
    return getClockState();
  }
  state = { ...state, syncing: true };
  notify();

  // Check if OS timezone changed right now
  const sysTz = getSystemTimeZone();
  let nextDetectedTz = state.detectedTimezone;
  let nextLocLabel = state.locationLabel;
  let nextOffset = state.offsetMs;
  let nextSource: ClockSyncSource = state.source;
  let gotTime = false;

  if (sysTz !== lastKnownSystemTz) {
    lastKnownSystemTz = sysTz;
    nextDetectedTz = sysTz;
    nextLocLabel = "";
    saveDetectedLocation(nextDetectedTz, "");
  }

  // Run IP geo+time and exact UTC offset in parallel for fast response
  const [ipRes, utcRes] = await Promise.all([
    detectTimezoneToo || preferredTimezone === "auto" ? fetchIpGeoAndTime() : Promise.resolve(null),
    fetchExactUtcOffset(),
  ]);

  if (utcRes.ok) {
    nextOffset = utcRes.offsetMs;
    nextSource = "server";
    gotTime = true;
  }

  if (ipRes) {
    if (ipRes.serverMs && !gotTime) {
      nextOffset = computeOffset(ipRes.serverMs, ipRes.t0, ipRes.t1);
      gotTime = true;
    }
    if (ipRes.timezone && (detectTimezoneToo || (!state.watchingLocation && preferredTimezone === "auto"))) {
      nextDetectedTz = ipRes.timezone;
      nextLocLabel = ipRes.locationLabel || "";
      nextSource = "ip";
      saveDetectedLocation(nextDetectedTz, nextLocLabel);
    }
  }

  if (gotTime) saveOffset(nextOffset);

  state = {
    ...state,
    offsetMs: nextOffset,
    detectedTimezone: nextDetectedTz,
    timezone: preferredTimezone === "auto" ? nextDetectedTz : preferredTimezone,
    locationLabel: nextLocLabel,
    source: nextSource,
    syncedAt: gotTime || Boolean(ipRes?.timezone) ? Date.now() : state.syncedAt,
    syncing: false,
  };
  notify();
  return getClockState();
}

function getFreshPosition(timeoutMs = 6000): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      timeout: timeoutMs,
      maximumAge: 0, // NEVER return cached stale position!
    });
  });
}

function coordsMovedSignificantly(a: { lat: number; lon: number } | null, b: { lat: number; lon: number }): boolean {
  if (!a) return true;
  // ~0.05 degrees is roughly ~5km — guarantees instant teleport detection without spamming APIs on 1m GPS jitter
  return Math.abs(a.lat - b.lat) > 0.05 || Math.abs(a.lon - b.lon) > 0.05;
}

/**
 * Starts continuous GPS watchPosition so if the user teleports / travels / changes DevTools Sensors location,
 * the timezone & clock update automatically within ~1 second!
 */
export function startLocationWatch() {
  if (typeof navigator === "undefined" || !navigator.geolocation || geoWatchId !== null) return;
  try {
    geoWatchId = navigator.geolocation.watchPosition(
      async (pos) => {
        const cur = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        if (!coordsMovedSignificantly(lastWatchCoords, cur) || watchResolving) return;
        watchResolving = true;
        lastWatchCoords = cur;
        try {
          const { timezone } = await resolveTimezoneFromCoords(cur.lat, cur.lon);
          const coordLabel = `${cur.lat.toFixed(2)}°, ${cur.lon.toFixed(2)}°`;
          saveDetectedLocation(timezone, coordLabel);
          state = {
            ...state,
            detectedTimezone: timezone,
            timezone: preferredTimezone === "auto" ? timezone : preferredTimezone,
            locationLabel: coordLabel,
            source: "gps",
            syncedAt: Date.now(),
            watchingLocation: true,
          };
          notify();
        } finally {
          watchResolving = false;
        }
      },
      () => {
        // Silently ignore transient watch errors
      },
      { enableHighAccuracy: false, maximumAge: 0, timeout: 10000 }
    );
    state = { ...state, watchingLocation: true };
    notify();
  } catch {}
}

export function stopLocationWatch() {
  if (geoWatchId !== null && typeof navigator !== "undefined" && navigator.geolocation) {
    navigator.geolocation.clearWatch(geoWatchId);
    geoWatchId = null;
  }
  state = { ...state, watchingLocation: false };
  notify();
}

/**
 * Primary handler for «تنظیم خودکار با موقعیت مکانی»:
 * 1. Requests fresh GPS/browser coordinates (maximumAge: 0 -> instant teleport support!).
 * 2. Resolves exact IANA timezone via Open-Meteo -> TimeAPI -> Offline mathematical fallback + syncs exact UTC time.
 * 3. Starts live watchPosition so future teleports update automatically!
 * 4. If GPS is denied/unavailable on desktop, seamlessly falls back to fresh IP geolocation (VPN-teleport ready!).
 */
export async function detectLocationTimezone(): Promise<{ ok: boolean; timezone: string; message: string }> {
  state = { ...state, syncing: true };
  notify();

  // Always fetch exact UTC offset in parallel
  const utcPromise = fetchExactUtcOffset();

  // Step 1: Try fresh GPS / Browser Geolocation (handles phone GPS + DevTools Sensor teleport!)
  if (typeof navigator !== "undefined" && navigator.geolocation) {
    try {
      const pos = await getFreshPosition(6000);
      const lat = pos.coords.latitude;
      const lon = pos.coords.longitude;
      lastWatchCoords = { lat, lon };

      const [{ timezone }, utcRes] = await Promise.all([
        resolveTimezoneFromCoords(lat, lon),
        utcPromise,
      ]);

      const coordLabel = `${lat.toFixed(2)}°, ${lon.toFixed(2)}°`;
      saveDetectedLocation(timezone, coordLabel);
      if (utcRes.ok) saveOffset(utcRes.offsetMs);

      preferredTimezone = "auto";
      state = {
        ...state,
        offsetMs: utcRes.ok ? utcRes.offsetMs : state.offsetMs,
        detectedTimezone: timezone,
        timezone,
        locationLabel: coordLabel,
        source: "gps",
        syncedAt: Date.now(),
        syncing: false,
      };
      startLocationWatch();
      notify();

      return {
        ok: true,
        timezone,
        message: `موقعیت مکانی دقیق شناسایی شد: ${timezone} (پایش خودکار جابه‌جایی فعال شد)`,
      };
    } catch {
      // GPS denied or unavailable on desktop -> fall through smoothly to fresh IP geolocation!
    }
  }

  // Step 2: Fresh IP Geolocation fallback (works on Desktop Linux & VPN teleport!)
  const [ipRes, utcRes] = await Promise.all([fetchIpGeoAndTime(), utcPromise]);
  if (ipRes?.timezone) {
    const nextOffset = utcRes.ok
      ? utcRes.offsetMs
      : ipRes.serverMs
      ? computeOffset(ipRes.serverMs, ipRes.t0, ipRes.t1)
      : state.offsetMs;
    if (utcRes.ok || ipRes.serverMs) saveOffset(nextOffset);
    saveDetectedLocation(ipRes.timezone, ipRes.locationLabel || "");

    preferredTimezone = "auto";
    state = {
      ...state,
      offsetMs: nextOffset,
      detectedTimezone: ipRes.timezone,
      timezone: ipRes.timezone,
      locationLabel: ipRes.locationLabel || "",
      source: "ip",
      syncedAt: Date.now(),
      syncing: false,
    };
    notify();

    const place = ipRes.locationLabel ? ` (${ipRes.locationLabel})` : "";
    return {
      ok: true,
      timezone: ipRes.timezone,
      message: `منطقه زمانی از روی موقعیت شبکه تنظیم شد: ${ipRes.timezone}${place}`,
    };
  }

  // Step 3: System fallback
  const sysTz = getSystemTimeZone();
  if (utcRes.ok) saveOffset(utcRes.offsetMs);
  saveDetectedLocation(sysTz, "");
  state = {
    ...state,
    offsetMs: utcRes.ok ? utcRes.offsetMs : state.offsetMs,
    detectedTimezone: sysTz,
    timezone: preferredTimezone === "auto" ? sysTz : preferredTimezone,
    source: utcRes.ok ? "server" : "device",
    syncedAt: utcRes.ok ? Date.now() : state.syncedAt,
    syncing: false,
  };
  notify();
  return {
    ok: false,
    timezone: sysTz,
    message: "دسترسی به GPS یا سرویس موقعیت شبکه ممکن نشد؛ منطقه زمانی سیستم فعال است.",
  };
}

/**
 * Lightweight watcher for OS timezone changes & network switches (zero overhead)
 */
let autoWatcherStarted = false;
export function startSystemAndNetworkClockWatcher() {
  if (autoWatcherStarted || typeof window === "undefined") return;
  autoWatcherStarted = true;

  // Poll OS timezone every 3 seconds (zero network cost)
  window.setInterval(() => {
    const sysTz = getSystemTimeZone();
    if (sysTz !== lastKnownSystemTz) {
      lastKnownSystemTz = sysTz;
      if (preferredTimezone === "auto" && !state.watchingLocation) {
        saveDetectedLocation(sysTz, "");
        state = { ...state, detectedTimezone: sysTz, timezone: sysTz };
        notify();
      }
    }
  }, 3000);

  // Detect network/VPN switch via Network Information API if supported
  const conn = (navigator as unknown as { connection?: EventTarget }).connection;
  if (conn && typeof conn.addEventListener === "function") {
    conn.addEventListener("change", () => {
      if (navigator.onLine) {
        syncNetworkTime(preferredTimezone === "auto" && !state.watchingLocation);
      }
    });
  }
}

export function formatOffsetBadge(offsetMs: number): string {
  const absSec = Math.round(Math.abs(offsetMs) / 1000);
  if (absSec < 2) return "ساعت دستگاه دقیق است";
  const mins = Math.floor(absSec / 60);
  const hours = Math.floor(mins / 60);
  const dir = offsetMs > 0 ? "عقب" : "جلو";
  if (hours >= 24) {
    const days = Math.round(hours / 24);
    return `ساعت دستگاه ${days} روز ${dir} بود (اصلاح خودکار شد)`;
  }
  if (hours >= 1) {
    return `ساعت دستگاه ${hours} ساعت و ${mins % 60} دقیقه ${dir} بود (اصلاح خودکار شد)`;
  }
  if (mins >= 1) {
    return `ساعت دستگاه ${mins} دقیقه ${dir} بود (اصلاح خودکار شد)`;
  }
  return `ساعت دستگاه ${absSec} ثانیه ${dir} بود (اصلاح خودکار شد)`;
}
