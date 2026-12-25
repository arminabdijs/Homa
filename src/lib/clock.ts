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

const TZ_STORAGE_KEY = "sb_detected_tz_v3";
const LOC_STORAGE_KEY = "sb_detected_loc_v3";
const OFFSET_STORAGE_KEY = "sb_clock_offset_v3";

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
let lastGpsCoords: { lat: number; lon: number } | null = null;
let lastIpSignature = "";
let watchResolving = false;
let lastAutoCheckAt = 0;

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

function fallbackTimezoneFromCoords(lat: number, lon: number): string {
  if (lat >= 25 && lat <= 40 && lon >= 44 && lon <= 63.5) return "Asia/Tehran";
  if (lat >= 6 && lat <= 36 && lon >= 68 && lon <= 97.5) return "Asia/Kolkata";
  if (lat >= 29.5 && lat <= 38.5 && lon >= 60.5 && lon <= 74.9) return "Asia/Kabul";
  const offsetH = Math.max(-12, Math.min(14, Math.round(lon / 15)));
  if (offsetH === 0) return "UTC";
  return offsetH > 0 ? `Etc/GMT-${offsetH}` : `Etc/GMT+${Math.abs(offsetH)}`;
}

async function resolveTimezoneFromCoords(lat: number, lon: number): Promise<string> {
  const latStr = lat.toFixed(4);
  const lonStr = lon.toFixed(4);

  const probes: Array<Promise<string>> = [
    (async () => {
      const res = await fetchWithTimeout(
        `https://api.open-meteo.com/v1/forecast?latitude=${latStr}&longitude=${lonStr}&timezone=auto&forecast_days=1&current=is_day`,
        {},
        4500
      );
      if (!res.ok) throw new Error("open-meteo failed");
      const data = (await res.json()) as { timezone?: string };
      if (data?.timezone && isValidTimeZone(data.timezone)) return data.timezone;
      throw new Error("no tz");
    })(),
    (async () => {
      const res = await fetchWithTimeout(
        `https://timeapi.io/api/Time/current/coordinate?latitude=${latStr}&longitude=${lonStr}`,
        {},
        4500
      );
      if (!res.ok) throw new Error("timeapi failed");
      const data = (await res.json()) as { timeZone?: string };
      if (data?.timeZone && isValidTimeZone(data.timeZone)) return data.timeZone;
      throw new Error("no tz");
    })(),
  ];

  try {
    return await Promise.any(probes);
  } catch {
    return fallbackTimezoneFromCoords(lat, lon);
  }
}

interface IpGeoResult {
  timezone: string;
  locationLabel: string;
  ip: string;
  serverMs?: number;
  t0: number;
  t1: number;
}

/**
 * Races 5 independent global CORS-enabled GeoIP providers IN PARALLEL (Promise.any)
 * using clean standard URLs (no custom query params that trigger 400/blocks) + `cache: "no-store"`.
 * Typically resolves in 200-600ms and immediately catches any VPN or country switch!
 */
async function fetchIpGeoFast(): Promise<IpGeoResult | null> {
  const probes: Array<Promise<IpGeoResult>> = [
    // 1. GeoJS (Cloudflare global CDN, very reliable)
    (async () => {
      const t0 = Date.now();
      const res = await fetchWithTimeout("https://get.geojs.io/v1/ip/geo.json", {}, 4500);
      const t1 = Date.now();
      if (!res.ok) throw new Error("geojs");
      const d = (await res.json()) as { timezone?: string; city?: string; country?: string; ip?: string };
      if (!d?.timezone || !isValidTimeZone(d.timezone)) throw new Error("geojs tz");
      return {
        timezone: d.timezone,
        locationLabel: [d.city, d.country].filter(Boolean).join(", "),
        ip: d.ip || "",
        t0,
        t1,
      };
    })(),

    // 2. ipinfo.io (high-availability global GeoIP)
    (async () => {
      const t0 = Date.now();
      const res = await fetchWithTimeout("https://ipinfo.io/json", {}, 4500);
      const t1 = Date.now();
      if (!res.ok) throw new Error("ipinfo");
      const d = (await res.json()) as { timezone?: string; city?: string; country?: string; ip?: string };
      if (!d?.timezone || !isValidTimeZone(d.timezone)) throw new Error("ipinfo tz");
      return {
        timezone: d.timezone,
        locationLabel: [d.city, d.country].filter(Boolean).join(", "),
        ip: d.ip || "",
        t0,
        t1,
      };
    })(),

    // 3. ipwho.is (returns IANA timezone + exact server time)
    (async () => {
      const t0 = Date.now();
      const res = await fetchWithTimeout("https://ipwho.is/", {}, 4500);
      const t1 = Date.now();
      if (!res.ok) throw new Error("ipwhois");
      const d = (await res.json()) as {
        success?: boolean;
        ip?: string;
        city?: string;
        country?: string;
        timezone?: { id?: string; current_time?: string };
      };
      if (d?.success === false || !d?.timezone?.id || !isValidTimeZone(d.timezone.id)) throw new Error("ipwhois tz");
      const parsedMs = d.timezone.current_time ? Date.parse(d.timezone.current_time) : NaN;
      return {
        timezone: d.timezone.id,
        locationLabel: [d.city, d.country].filter(Boolean).join(", "),
        ip: d.ip || "",
        serverMs: Number.isFinite(parsedMs) ? parsedMs : undefined,
        t0,
        t1,
      };
    })(),

    // 4. freeipapi.com
    (async () => {
      const t0 = Date.now();
      const res = await fetchWithTimeout("https://freeipapi.com/api/json", {}, 4500);
      const t1 = Date.now();
      if (!res.ok) throw new Error("freeipapi");
      const d = (await res.json()) as {
        ipAddress?: string;
        cityName?: string;
        countryName?: string;
        timeZones?: string[];
      };
      const tz = d?.timeZones?.[0] || "";
      if (!tz || !isValidTimeZone(tz)) throw new Error("freeipapi tz");
      return {
        timezone: tz,
        locationLabel: [d.cityName, d.countryName].filter(Boolean).join(", "),
        ip: d.ipAddress || "",
        t0,
        t1,
      };
    })(),

    // 5. ipapi.co
    (async () => {
      const t0 = Date.now();
      const res = await fetchWithTimeout("https://ipapi.co/json/", {}, 4500);
      const t1 = Date.now();
      if (!res.ok) throw new Error("ipapi");
      const d = (await res.json()) as { timezone?: string; city?: string; country_name?: string; ip?: string };
      if (!d?.timezone || !isValidTimeZone(d.timezone)) throw new Error("ipapi tz");
      return {
        timezone: d.timezone,
        locationLabel: [d.city, d.country_name].filter(Boolean).join(", "),
        ip: d.ip || "",
        t0,
        t1,
      };
    })(),
  ];

  try {
    return await Promise.any(probes);
  } catch {
    return null;
  }
}

async function fetchExactUtcOffset(): Promise<{ offsetMs: number; ok: boolean }> {
  // 1. Deployed HTTPS host HEAD Date header (GitHub Pages / Fastly NTP — fast & reliable)
  if (typeof window !== "undefined" && window.location.protocol.startsWith("http") && !isLocalhost()) {
    try {
      const t0 = Date.now();
      const url = `${window.location.origin}${window.location.pathname}?_ts=${t0}`;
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

  // 2. Parallel race TimeAPI & WorldTimeAPI UTC
  const utcProbes: Array<Promise<number>> = [
    (async () => {
      const t0 = Date.now();
      const res = await fetchWithTimeout("https://timeapi.io/api/Time/current/zone?timeZone=UTC", {}, 4500);
      const t1 = Date.now();
      if (!res.ok) throw new Error("timeapi");
      const d = (await res.json()) as { dateTime?: string };
      if (!d?.dateTime) throw new Error("timeapi data");
      const ms = Date.parse(d.dateTime.endsWith("Z") ? d.dateTime : `${d.dateTime}Z`);
      if (!Number.isFinite(ms)) throw new Error("timeapi parse");
      return computeOffset(ms, t0, t1);
    })(),
    (async () => {
      const t0 = Date.now();
      const res = await fetchWithTimeout("https://worldtimeapi.org/api/timezone/Etc/UTC", {}, 4500);
      const t1 = Date.now();
      if (!res.ok) throw new Error("worldtimeapi");
      const d = (await res.json()) as { unixtime?: number };
      if (typeof d?.unixtime !== "number") throw new Error("worldtimeapi data");
      return computeOffset(d.unixtime * 1000, t0, t1);
    })(),
  ];

  try {
    const offsetMs = await Promise.any(utcProbes);
    return { offsetMs, ok: true };
  } catch {
    return { offsetMs: state.offsetMs, ok: false };
  }
}

/**
 * Syncs exact UTC clock AND fresh network/IP country timezone.
 * When `forceIpLocation = true` (user clicked Sync or auto-poll detected country change),
 * it ALWAYS updates timezone from the live network location even if GPS was previously cached!
 */
export async function syncNetworkTime(forceIpLocation = false): Promise<ClockState> {
  if (typeof window === "undefined" || !navigator.onLine) {
    return getClockState();
  }
  state = { ...state, syncing: true };
  notify();

  const shouldCheckIp = forceIpLocation || preferredTimezone === "auto";
  const [ipRes, utcRes] = await Promise.all([
    shouldCheckIp ? fetchIpGeoFast() : Promise.resolve(null),
    fetchExactUtcOffset(),
  ]);

  let nextOffset = state.offsetMs;
  let nextDetectedTz = state.detectedTimezone;
  let nextLocLabel = state.locationLabel;
  let nextSource: ClockSyncSource = state.source;
  let gotTime = false;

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
    const sig = `${ipRes.ip}|${ipRes.timezone}`;
    const ipChanged = Boolean(lastIpSignature && sig !== lastIpSignature);
    lastIpSignature = sig;

    // Update timezone if:
    // 1. User explicitly clicked sync in auto mode (forceIpLocation), OR
    // 2. User's IP/country literally just changed (teleport / VPN switch!), OR
    // 3. We are in auto mode and not actively overridden by a fresh GPS fix
    if (forceIpLocation || ipChanged || (preferredTimezone === "auto" && !state.watchingLocation)) {
      if (ipChanged && state.watchingLocation) {
        // User switched VPN/country — release stale desktop GPS lock
        stopLocationWatch();
      }
      nextDetectedTz = ipRes.timezone;
      nextLocLabel = ipRes.locationLabel;
      nextSource = "ip";
      saveDetectedLocation(nextDetectedTz, nextLocLabel);
    }
  } else {
    // Check if OS timezone changed while offline/blocked
    const sysTz = getSystemTimeZone();
    if (sysTz !== lastKnownSystemTz) {
      lastKnownSystemTz = sysTz;
      nextDetectedTz = sysTz;
      nextLocLabel = "";
      saveDetectedLocation(nextDetectedTz, "");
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
    syncedAt: gotTime || Boolean(ipRes) ? Date.now() : state.syncedAt,
    syncing: false,
  };
  notify();
  return getClockState();
}

function getFreshPosition(timeoutMs = 4500): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      timeout: timeoutMs,
      maximumAge: 0,
    });
  });
}

function coordsMovedSignificantly(a: { lat: number; lon: number } | null, b: { lat: number; lon: number }): boolean {
  if (!a) return true;
  return Math.abs(a.lat - b.lat) > 0.05 || Math.abs(a.lon - b.lon) > 0.05;
}

export function startLocationWatch() {
  if (typeof navigator === "undefined" || !navigator.geolocation || geoWatchId !== null) return;
  try {
    geoWatchId = navigator.geolocation.watchPosition(
      async (pos) => {
        const cur = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        if (!coordsMovedSignificantly(lastGpsCoords, cur) || watchResolving) return;
        watchResolving = true;
        lastGpsCoords = cur;
        try {
          const timezone = await resolveTimezoneFromCoords(cur.lat, cur.lon);
          saveDetectedLocation(timezone, "GPS");
          state = {
            ...state,
            detectedTimezone: timezone,
            timezone: preferredTimezone === "auto" ? timezone : preferredTimezone,
            locationLabel: "GPS",
            source: "gps",
            syncedAt: Date.now(),
            watchingLocation: true,
          };
          notify();
        } finally {
          watchResolving = false;
        }
      },
      () => {},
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
 * Smart teleport-proof «تنظیم خودکار با موقعیت مکانی»:
 * Runs fresh IP Geo, fresh GPS (maximumAge: 0), and exact UTC time IN PARALLEL!
 * - If GPS moved to a new place (real travel or DevTools Sensors teleport) -> uses GPS!
 * - If IP/VPN changed to a new country while desktop GPS stayed stale/unavailable -> uses fresh IP country!
 * - Always updates immediately and shows clean city/country name (never ugly truncated coordinates).
 */
export async function detectLocationTimezone(): Promise<{ ok: boolean; timezone: string; message: string }> {
  state = { ...state, syncing: true };
  notify();

  const utcPromise = fetchExactUtcOffset();
  const ipPromise = fetchIpGeoFast();
  const gpsPromise: Promise<{ lat: number; lon: number } | null> =
    typeof navigator !== "undefined" && navigator.geolocation
      ? getFreshPosition(4500)
          .then((p) => ({ lat: p.coords.latitude, lon: p.coords.longitude }))
          .catch(() => null)
      : Promise.resolve(null);

  const [ipRes, gpsCoords, utcRes] = await Promise.all([ipPromise, gpsPromise, utcPromise]);

  let nextOffset = state.offsetMs;
  if (utcRes.ok) {
    nextOffset = utcRes.offsetMs;
    saveOffset(nextOffset);
  } else if (ipRes?.serverMs) {
    nextOffset = computeOffset(ipRes.serverMs, ipRes.t0, ipRes.t1);
    saveOffset(nextOffset);
  }

  const gpsMoved = Boolean(gpsCoords && coordsMovedSignificantly(lastGpsCoords, gpsCoords));
  const ipChanged = Boolean(ipRes && (!lastIpSignature || `${ipRes.ip}|${ipRes.timezone}` !== lastIpSignature));

  // Case A: GPS succeeded AND (IP didn't change OR GPS itself actively moved e.g. phone/Sensors teleport)
  if (gpsCoords && (gpsMoved || !ipRes || !ipChanged)) {
    const gpsTz = await resolveTimezoneFromCoords(gpsCoords.lat, gpsCoords.lon);
    // If IP changed to a DIFFERENT country while GPS stayed frozen at old desktop Wi-Fi coords, prefer the fresh IP country!
    if (ipRes && ipRes.timezone !== gpsTz && ipChanged && !gpsMoved) {
      lastIpSignature = `${ipRes.ip}|${ipRes.timezone}`;
      saveDetectedLocation(ipRes.timezone, ipRes.locationLabel);
      preferredTimezone = "auto";
      state = {
        ...state,
        offsetMs: nextOffset,
        detectedTimezone: ipRes.timezone,
        timezone: ipRes.timezone,
        locationLabel: ipRes.locationLabel,
        source: "ip",
        syncedAt: Date.now(),
        syncing: false,
      };
      notify();
      const place = ipRes.locationLabel ? ` (${ipRes.locationLabel})` : "";
      return { ok: true, timezone: ipRes.timezone, message: `موقعیت جدید شناسایی شد: ${ipRes.timezone}${place}` };
    }

    lastGpsCoords = gpsCoords;
    if (ipRes) lastIpSignature = `${ipRes.ip}|${ipRes.timezone}`;
    const label = ipRes && ipRes.timezone === gpsTz && ipRes.locationLabel ? ipRes.locationLabel : "GPS";
    saveDetectedLocation(gpsTz, label);
    preferredTimezone = "auto";
    state = {
      ...state,
      offsetMs: nextOffset,
      detectedTimezone: gpsTz,
      timezone: gpsTz,
      locationLabel: label,
      source: "gps",
      syncedAt: Date.now(),
      syncing: false,
    };
    startLocationWatch();
    notify();
    return {
      ok: true,
      timezone: gpsTz,
      message: `منطقه زمانی بر اساس موقعیت مکانی تنظیم شد: ${gpsTz}${label !== "GPS" ? ` (${label})` : ""}`,
    };
  }

  // Case B: Fresh IP Geo (Desktop without GPS, GPS denied, or VPN country switch!)
  if (ipRes) {
    lastIpSignature = `${ipRes.ip}|${ipRes.timezone}`;
    saveDetectedLocation(ipRes.timezone, ipRes.locationLabel);
    preferredTimezone = "auto";
    state = {
      ...state,
      offsetMs: nextOffset,
      detectedTimezone: ipRes.timezone,
      timezone: ipRes.timezone,
      locationLabel: ipRes.locationLabel,
      source: "ip",
      syncedAt: Date.now(),
      syncing: false,
    };
    notify();
    const place = ipRes.locationLabel ? ` (${ipRes.locationLabel})` : "";
    return {
      ok: true,
      timezone: ipRes.timezone,
      message: `منطقه زمانی جدید شناسایی شد: ${ipRes.timezone}${place}`,
    };
  }

  // Case C: Offline / all network providers blocked -> System timezone
  const sysTz = getSystemTimeZone();
  saveDetectedLocation(sysTz, "");
  state = {
    ...state,
    offsetMs: nextOffset,
    detectedTimezone: sysTz,
    timezone: preferredTimezone === "auto" ? sysTz : preferredTimezone,
    locationLabel: "",
    source: utcRes.ok ? "server" : "device",
    syncedAt: utcRes.ok ? Date.now() : state.syncedAt,
    syncing: false,
  };
  notify();
  return {
    ok: false,
    timezone: sysTz,
    message: "ارتباط با سرویس موقعیت‌یابی برقرار نشد؛ منطقه زمانی سیستم فعال است.",
  };
}

let autoWatcherStarted = false;

/**
 * Continuously detects country / VPN / OS timezone changes automatically:
 * - On OS timezone change (every 3s, zero network)
 * - On tab focus / visibility return (throttled 5s) -> instant reaction when switching VPN and returning to browser!
 * - Periodic lightweight GeoIP check every 20s while tab is visible and timezone is "auto"
 */
export function startSystemAndNetworkClockWatcher() {
  if (autoWatcherStarted || typeof window === "undefined") return;
  autoWatcherStarted = true;

  const triggerAutoGeoCheck = () => {
    if (!navigator.onLine || preferredTimezone !== "auto" || document.visibilityState !== "visible") return;
    const now = Date.now();
    if (now - lastAutoCheckAt < 5000) return;
    lastAutoCheckAt = now;
    syncNetworkTime(false);
  };

  window.setInterval(() => {
    const sysTz = getSystemTimeZone();
    if (sysTz !== lastKnownSystemTz) {
      lastKnownSystemTz = sysTz;
      if (preferredTimezone === "auto" && !state.watchingLocation) {
        saveDetectedLocation(sysTz, "");
        state = { ...state, detectedTimezone: sysTz, timezone: sysTz, locationLabel: "" };
        notify();
      }
    }
  }, 3000);

  // Automatic background country-change detection every 20s while visible
  window.setInterval(() => {
    if (navigator.onLine && preferredTimezone === "auto" && document.visibilityState === "visible") {
      lastAutoCheckAt = Date.now();
      syncNetworkTime(false);
    }
  }, 20000);

  window.addEventListener("focus", triggerAutoGeoCheck);
  document.addEventListener("visibilitychange", triggerAutoGeoCheck);

  const conn = (navigator as unknown as { connection?: EventTarget }).connection;
  if (conn && typeof conn.addEventListener === "function") {
    conn.addEventListener("change", () => {
      if (navigator.onLine) {
        lastAutoCheckAt = Date.now();
        syncNetworkTime(preferredTimezone === "auto");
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
    return `ساعت دستگاه ${days} روز ${dir} بود (اصلاح شد)`;
  }
  if (hours >= 1) {
    return `ساعت دستگاه ${hours} ساعت و ${mins % 60} دقیقه ${dir} بود (اصلاح شد)`;
  }
  if (mins >= 1) {
    return `ساعت دستگاه ${mins} دقیقه ${dir} بود (اصلاح شد)`;
  }
  return `ساعت دستگاه ${absSec} ثانیه ${dir} بود (اصلاح شد)`;
}
