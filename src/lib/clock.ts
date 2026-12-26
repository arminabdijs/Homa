export type ClockSyncSource = "device" | "server" | "gps";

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

const GPS_TZ_STORAGE_KEY = "sb_gps_tz_v5";
const OFFSET_STORAGE_KEY = "sb_clock_offset_v5";

export const COMMON_TIMEZONES: Array<{ value: string; label: string }> = [
  { value: "auto", label: "خودکار (منطقه سیستم / GPS دقیق — مقاوم در برابر VPN)" },
  { value: "Asia/Tehran", label: "ایران — تهران (UTC+3:30)" },
  { value: "Asia/Baghdad", label: "عراق — بغداد (UTC+3)" },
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

function loadSavedGpsTz(): string {
  try {
    const saved = localStorage.getItem(GPS_TZ_STORAGE_KEY) || "";
    if (saved && isValidTimeZone(saved)) return saved;
  } catch {}
  return "";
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
let watchResolving = false;

const initialGpsTz = loadSavedGpsTz();
const initialDetectedTz = initialGpsTz || lastKnownSystemTz;

let state: ClockState = {
  offsetMs: loadSavedOffset(),
  timezone: initialDetectedTz,
  detectedTimezone: initialDetectedTz,
  locationLabel: initialGpsTz ? "GPS دقیق" : "منطقه سیستم",
  source: initialGpsTz ? "gps" : "device",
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

function saveGpsTz(tz: string) {
  try {
    if (tz) localStorage.setItem(GPS_TZ_STORAGE_KEY, tz);
    else localStorage.removeItem(GPS_TZ_STORAGE_KEY);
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
  if (preferredTimezone === "auto" && !state.watchingLocation && !loadSavedGpsTz()) {
    const sysTz = getSystemTimeZone();
    state = { ...state, detectedTimezone: sysTz, timezone: sysTz, locationLabel: "منطقه سیستم" };
  } else {
    state = { ...state, timezone: getActiveTimezone() };
  }
  notify();
}

export function resetToSystemTimezone() {
  stopLocationWatch();
  saveGpsTz("");
  lastGpsCoords = null;
  const sysTz = getSystemTimeZone();
  lastKnownSystemTz = sysTz;
  preferredTimezone = "auto";
  state = {
    ...state,
    detectedTimezone: sysTz,
    timezone: sysTz,
    locationLabel: "منطقه سیستم",
    source: state.syncedAt ? "server" : "device",
  };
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
 * Offline geographic coordinate -> IANA timezone fallback (100% VPN-independent)
 */
function fallbackTimezoneFromCoords(lat: number, lon: number): string {
  // Iraq (Baghdad, Erbil, Basra, Najaf, Mosul)
  if (lat >= 29.0 && lat <= 37.5 && lon >= 38.8 && lon <= 48.35) {
    const borderLon = 48.35 - Math.max(0, lat - 30.0) * 0.52;
    if (lon < borderLon) return "Asia/Baghdad";
  }
  // Iran (Tehran, Tabriz, Ahvaz, Kermanshah, Mashhad, Shiraz)
  if (lat >= 25.0 && lat <= 39.8 && lon >= 44.0 && lon <= 63.4) return "Asia/Tehran";
  // UAE
  if (lat >= 22.5 && lat <= 26.2 && lon >= 51.5 && lon <= 56.4) return "Asia/Dubai";
  // Turkey
  if (lat >= 35.8 && lat <= 42.2 && lon >= 26.0 && lon <= 44.8) return "Europe/Istanbul";
  // Afghanistan
  if (lat >= 29.3 && lat <= 38.5 && lon >= 60.5 && lon <= 74.9) return "Asia/Kabul";
  // India
  if (lat >= 6.0 && lat <= 36.0 && lon >= 68.0 && lon <= 97.5) return "Asia/Kolkata";
  // United Kingdom
  if (lat >= 49.5 && lat <= 61.0 && lon >= -8.5 && lon <= 2.0) return "Europe/London";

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
        4000
      );
      if (!res.ok) throw new Error("open-meteo");
      const data = (await res.json()) as { timezone?: string };
      if (data?.timezone && isValidTimeZone(data.timezone)) return data.timezone;
      throw new Error("no tz");
    })(),
    (async () => {
      const res = await fetchWithTimeout(
        `https://timeapi.io/api/Time/current/coordinate?latitude=${latStr}&longitude=${lonStr}`,
        {},
        4000
      );
      if (!res.ok) throw new Error("timeapi");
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

/**
 * Fetches ONLY exact universal UTC timestamp from network servers.
 * 100% immune to VPN (UTC is identical regardless of VPN country!) and fixes skewed/behind PC clocks.
 */
async function fetchExactUtcOffset(): Promise<{ offsetMs: number; ok: boolean }> {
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

  const utcProbes: Array<Promise<number>> = [
    (async () => {
      const t0 = Date.now();
      const res = await fetchWithTimeout("https://timeapi.io/api/Time/current/zone?timeZone=UTC", {}, 4000);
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
      const res = await fetchWithTimeout("https://worldtimeapi.org/api/timezone/Etc/UTC", {}, 4000);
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
 * Syncs exact global UTC time (fixing wrong/behind system clocks) WITHOUT ever letting a VPN change the user's region!
 * Also re-reads the OS timezone if not locked by physical GPS.
 */
export async function syncNetworkTime(): Promise<ClockState> {
  if (typeof window === "undefined" || !navigator.onLine) {
    return getClockState();
  }
  state = { ...state, syncing: true };
  notify();

  const utcRes = await fetchExactUtcOffset();
  const sysTz = getSystemTimeZone();
  lastKnownSystemTz = sysTz;

  let nextDetectedTz = state.detectedTimezone;
  let nextLocLabel = state.locationLabel;

  // If no physical GPS lock is active, always stay aligned with the real OS timezone (immune to VPN!)
  if (!state.watchingLocation && !loadSavedGpsTz()) {
    nextDetectedTz = sysTz;
    nextLocLabel = "منطقه سیستم";
  }

  if (utcRes.ok) saveOffset(utcRes.offsetMs);

  state = {
    ...state,
    offsetMs: utcRes.ok ? utcRes.offsetMs : state.offsetMs,
    detectedTimezone: nextDetectedTz,
    timezone: preferredTimezone === "auto" ? nextDetectedTz : preferredTimezone,
    locationLabel: nextLocLabel,
    source: state.source === "gps" ? "gps" : utcRes.ok ? "server" : "device",
    syncedAt: utcRes.ok ? Date.now() : state.syncedAt,
    syncing: false,
  };
  notify();
  return getClockState();
}

function getFreshPosition(timeoutMs = 7000): Promise<GeolocationPosition> {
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

// Reject coarse IP-based approximations from desktop browsers (> 20km radius) so VPN NEVER overrides real location!
const MAX_TRUSTED_GPS_ACCURACY_METERS = 20000;

export function startLocationWatch() {
  if (typeof navigator === "undefined" || !navigator.geolocation || geoWatchId !== null) return;
  try {
    geoWatchId = navigator.geolocation.watchPosition(
      async (pos) => {
        if (!Number.isFinite(pos.coords.accuracy) || pos.coords.accuracy > MAX_TRUSTED_GPS_ACCURACY_METERS) {
          return;
        }
        const cur = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        if (!coordsMovedSignificantly(lastGpsCoords, cur) || watchResolving) return;
        watchResolving = true;
        lastGpsCoords = cur;
        try {
          const timezone = await resolveTimezoneFromCoords(cur.lat, cur.lon);
          saveGpsTz(timezone);
          state = {
            ...state,
            detectedTimezone: timezone,
            timezone: preferredTimezone === "auto" ? timezone : preferredTimezone,
            locationLabel: "GPS دقیق",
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
      { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 }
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
}

/**
 * «تنظیم خودکار با موقعیت مکانی (GPS)» — 100% VPN-Immune:
 * 1. Requests real physical coordinates (GPS / Wi-Fi / Cell / DevTools Sensors) with `maximumAge: 0`.
 * 2. Accepts coordinates ONLY if accuracy <= 20km. If the desktop browser falls back to a coarse VPN/IP guess (> 20km),
 *    it explicitly REJECTS that guess and keeps the user's real OS timezone!
 * 3. NEVER queries any IP/GeoIP API to guess timezone!
 */
export async function detectLocationTimezone(): Promise<{ ok: boolean; timezone: string; message: string }> {
  state = { ...state, syncing: true };
  notify();

  const utcPromise = fetchExactUtcOffset();

  if (typeof navigator === "undefined" || !navigator.geolocation) {
    const utcRes = await utcPromise;
    const sysTz = getSystemTimeZone();
    if (utcRes.ok) saveOffset(utcRes.offsetMs);
    state = {
      ...state,
      offsetMs: utcRes.ok ? utcRes.offsetMs : state.offsetMs,
      detectedTimezone: sysTz,
      timezone: preferredTimezone === "auto" ? sysTz : preferredTimezone,
      locationLabel: "منطقه سیستم",
      source: utcRes.ok ? "server" : "device",
      syncedAt: utcRes.ok ? Date.now() : state.syncedAt,
      syncing: false,
    };
    notify();
    return {
      ok: false,
      timezone: sysTz,
      message: "مرورگر از GPS پشتیبانی نمی‌کند؛ منطقه زمانی سیستم شما بدون تاثیر از VPN فعال ماند.",
    };
  }

  try {
    const [pos, utcRes] = await Promise.all([getFreshPosition(7000), utcPromise]);
    if (utcRes.ok) saveOffset(utcRes.offsetMs);

    const acc = pos.coords.accuracy;
    if (!Number.isFinite(acc) || acc > MAX_TRUSTED_GPS_ACCURACY_METERS) {
      // Desktop browser fell back to coarse IP/VPN geolocation! Reject it to protect user from VPN distortion.
      stopLocationWatch();
      saveGpsTz("");
      const sysTz = getSystemTimeZone();
      state = {
        ...state,
        offsetMs: utcRes.ok ? utcRes.offsetMs : state.offsetMs,
        detectedTimezone: sysTz,
        timezone: preferredTimezone === "auto" ? sysTz : preferredTimezone,
        locationLabel: "منطقه سیستم",
        source: utcRes.ok ? "server" : "device",
        syncedAt: utcRes.ok ? Date.now() : state.syncedAt,
        syncing: false,
      };
      notify();
      return {
        ok: false,
        timezone: sysTz,
        message: `این دستگاه GPS دقیق ندارد (دقت ${Math.round(acc / 1000)} کیلومتر — احتمالاً تخمین VPN). برای جلوگیری از خطا، منطقه سیستم (${sysTz}) حفظ شد.`,
      };
    }

    const lat = pos.coords.latitude;
    const lon = pos.coords.longitude;
    lastGpsCoords = { lat, lon };
    const gpsTz = await resolveTimezoneFromCoords(lat, lon);
    saveGpsTz(gpsTz);
    preferredTimezone = "auto";

    state = {
      ...state,
      offsetMs: utcRes.ok ? utcRes.offsetMs : state.offsetMs,
      detectedTimezone: gpsTz,
      timezone: gpsTz,
      locationLabel: "GPS دقیق",
      source: "gps",
      syncedAt: Date.now(),
      syncing: false,
    };
    startLocationWatch();
    notify();

    return {
      ok: true,
      timezone: gpsTz,
      message: `منطقه واقعی شما با GPS دقیق تشخیص داده شد: ${gpsTz} (بدون تاثیر از VPN)`,
    };
  } catch (err) {
    const utcRes = await utcPromise;
    if (utcRes.ok) saveOffset(utcRes.offsetMs);
    const sysTz = getSystemTimeZone();
    state = {
      ...state,
      offsetMs: utcRes.ok ? utcRes.offsetMs : state.offsetMs,
      detectedTimezone: loadSavedGpsTz() || sysTz,
      timezone: preferredTimezone === "auto" ? (loadSavedGpsTz() || sysTz) : preferredTimezone,
      source: loadSavedGpsTz() ? "gps" : utcRes.ok ? "server" : "device",
      syncedAt: utcRes.ok ? Date.now() : state.syncedAt,
      syncing: false,
    };
    notify();

    const code = (err as GeolocationPositionError)?.code;
    const msg =
      code === 1
        ? "دسترسی به موقعیت مکانی (GPS) رد شد؛ ساعت با UTC همگام شد و منطقه زمانی سیستم (بدون تاثیر از VPN) فعال است."
        : "دریافت GPS دقیق روی این دستگاه ممکن نشد؛ ساعت با UTC همگام شد و منطقه زمانی سیستم فعال است.";
    return { ok: false, timezone: state.timezone, message: msg };
  }
}

let autoWatcherStarted = false;

/**
 * Watches OS timezone changes (e.g. automatic phone/laptop travel timezone) every 3s — zero network, 100% VPN-immune.
 * Also re-syncs exact UTC time if user returns online.
 */
export function startSystemAndNetworkClockWatcher() {
  if (autoWatcherStarted || typeof window === "undefined") return;
  autoWatcherStarted = true;

  // If user previously granted GPS and is in auto mode, silently resume live watchPosition
  if (loadSavedGpsTz() && preferredTimezone === "auto") {
    startLocationWatch();
  }

  window.setInterval(() => {
    const sysTz = getSystemTimeZone();
    if (sysTz !== lastKnownSystemTz) {
      lastKnownSystemTz = sysTz;
      // If OS timezone physically changed (e.g. phone landed in another country), update immediately!
      if (preferredTimezone === "auto" && !state.watchingLocation) {
        saveGpsTz("");
        state = {
          ...state,
          detectedTimezone: sysTz,
          timezone: sysTz,
          locationLabel: "منطقه سیستم",
        };
        notify();
      }
    }
  }, 3000);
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
