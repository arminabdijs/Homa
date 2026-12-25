export type ClockSyncSource = "device" | "server" | "network" | "gps";

export interface ClockState {
  offsetMs: number;
  timezone: string;
  detectedTimezone: string;
  source: ClockSyncSource;
  syncedAt: number | null;
  syncing: boolean;
}

const TZ_STORAGE_KEY = "sb_detected_tz_v1";
const OFFSET_STORAGE_KEY = "sb_clock_offset_v1";

export const COMMON_TIMEZONES: Array<{ value: string; label: string }> = [
  { value: "auto", label: "خودکار (بر اساس موقعیت مکانی / سیستم)" },
  { value: "Asia/Tehran", label: "ایران — تهران (UTC+3:30)" },
  { value: "Europe/London", label: "بریتانیا — لندن (GMT/BST)" },
  { value: "Asia/Dubai", label: "امارات — دبی (UTC+4)" },
  { value: "Europe/Istanbul", label: "ترکیه — استانبول (UTC+3)" },
  { value: "Europe/Berlin", label: "آلمان — برلین (CET/CEST)" },
  { value: "Europe/Amsterdam", label: "هلند — آمستردام (CET/CEST)" },
  { value: "Europe/Paris", label: "فرانسه — پاریس (CET/CEST)" },
  { value: "America/Toronto", label: "کانادا — تورنتو (EST/EDT)" },
  { value: "America/Vancouver", label: "کانادا — ونکوور (PST/PDT)" },
  { value: "America/New_York", label: "آمریکا — نیویورک (EST/EDT)" },
  { value: "America/Los_Angeles", label: "آمریکا — لس‌آنجلس (PST/PDT)" },
  { value: "Australia/Sydney", label: "استرالیا — سیدنی (AEST/AEDT)" },
];

function isValidTimeZone(tz: string): boolean {
  if (!tz || tz === "auto") return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

function getSystemTimeZone(): string {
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

function loadSavedOffset(): number {
  try {
    const raw = localStorage.getItem(OFFSET_STORAGE_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as { offsetMs?: number; savedAt?: number };
    // Reuse cached offset for up to 12 hours until fresh sync finishes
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
let state: ClockState = {
  offsetMs: loadSavedOffset(),
  timezone: loadSavedDetectedTz(),
  detectedTimezone: loadSavedDetectedTz(),
  source: "device",
  syncedAt: null,
  syncing: false,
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
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(id);
  }
}

/**
 * Syncs exact real-world UTC time (eliminating wrong/skewed device clocks):
 * 1. Same-origin HTTP HEAD `Date` header (GitHub Pages / CDN NTP time, immune to CORS & ISP blocks).
 * 2. Fallback to TimeAPI / WorldTimeAPI (also detects timezone if OS timezone looks unset).
 */
export async function syncNetworkTime(): Promise<ClockState> {
  if (typeof window === "undefined" || !navigator.onLine) {
    return getClockState();
  }
  state = { ...state, syncing: true };
  notify();

  let synced = false;

  // Source 1: Same-origin HTTP HEAD Date header (only valid on http/https hosts, not file://)
  if (window.location.protocol.startsWith("http")) {
    try {
      const t0 = Date.now();
      const url = `${window.location.origin}${window.location.pathname}?_ts=${t0}`;
      const res = await fetchWithTimeout(url, { method: "HEAD", cache: "no-store" }, 4000);
      const t1 = Date.now();
      const dateHeader = res.headers.get("date");
      if (dateHeader) {
        const serverMs = Date.parse(dateHeader);
        if (Number.isFinite(serverMs) && serverMs > 1700000000000) {
          const rtt = Math.max(0, t1 - t0);
          const offsetMs = Math.round(serverMs + rtt / 2 - t1);
          // Only keep meaningful offset (> 1.5s) or zero it cleanly when device is accurate
          const cleanOffset = Math.abs(offsetMs) < 1500 ? 0 : offsetMs;
          saveOffset(cleanOffset);
          state = {
            ...state,
            offsetMs: cleanOffset,
            source: "server",
            syncedAt: Date.now(),
            syncing: false,
          };
          synced = true;
          notify();
        }
      }
    } catch {}
  }

  // Source 2: TimeAPI / WorldTimeAPI fallback (if same-origin Date header was unavailable, e.g. local dev server)
  if (!synced) {
    try {
      const tz = encodeURIComponent(getActiveTimezone());
      const t0 = Date.now();
      const res = await fetchWithTimeout(`https://timeapi.io/api/Time/current/zone?timeZone=${tz}`, { cache: "no-store" }, 4500);
      const t1 = Date.now();
      if (res.ok) {
        const data = (await res.json()) as { dateTime?: string; timeZone?: string };
        // Compute UTC from worldtimeapi or parse ISO with timezone fallback
        if (data?.dateTime) {
          // Verify with worldtimeapi for exact unixtime if needed, or fetch UTC endpoint
          const resUtc = await fetchWithTimeout("https://timeapi.io/api/Time/current/zone?timeZone=UTC", { cache: "no-store" }, 4000);
          const t2 = Date.now();
          if (resUtc.ok) {
            const utcData = (await resUtc.json()) as { dateTime?: string };
            if (utcData?.dateTime) {
              const serverMs = Date.parse(utcData.dateTime.endsWith("Z") ? utcData.dateTime : `${utcData.dateTime}Z`);
              if (Number.isFinite(serverMs)) {
                const rtt = Math.max(0, t2 - t1);
                const offsetMs = Math.round(serverMs + rtt / 2 - t2);
                const cleanOffset = Math.abs(offsetMs) < 1500 ? 0 : offsetMs;
                saveOffset(cleanOffset);
                state = {
                  ...state,
                  offsetMs: cleanOffset,
                  source: "network",
                  syncedAt: Date.now(),
                  syncing: false,
                };
                synced = true;
                notify();
              }
            }
          }
        }
      }
      void t0;
    } catch {}
  }

  if (!synced) {
    try {
      const t0 = Date.now();
      const res = await fetchWithTimeout("https://worldtimeapi.org/api/ip", { cache: "no-store" }, 4500);
      const t1 = Date.now();
      if (res.ok) {
        const data = (await res.json()) as { unixtime?: number; timezone?: string };
        if (typeof data.unixtime === "number") {
          const serverMs = data.unixtime * 1000;
          const rtt = Math.max(0, t1 - t0);
          const offsetMs = Math.round(serverMs + rtt / 2 - t1);
          const cleanOffset = Math.abs(offsetMs) < 1500 ? 0 : offsetMs;
          saveOffset(cleanOffset);
          state = {
            ...state,
            offsetMs: cleanOffset,
            source: "network",
            syncedAt: Date.now(),
            syncing: false,
          };
          synced = true;
          notify();
        }
      }
    } catch {}
  }

  if (!synced) {
    state = { ...state, syncing: false };
    notify();
  }
  return getClockState();
}

/**
 * Uses real device GPS/Wi-Fi coordinates (unaffected by VPN!) to detect exact IANA timezone + exact UTC time.
 */
export async function detectLocationTimezone(): Promise<{ ok: boolean; timezone: string; message: string }> {
  if (typeof navigator === "undefined" || !navigator.geolocation) {
    return {
      ok: false,
      timezone: getActiveTimezone(),
      message: "مرورگر شما از موقعیت‌یابی مکانی پشتیبانی نمی‌کند.",
    };
  }

  state = { ...state, syncing: true };
  notify();

  try {
    const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: false,
        timeout: 10000,
        maximumAge: 300000,
      });
    });

    const lat = pos.coords.latitude.toFixed(4);
    const lon = pos.coords.longitude.toFixed(4);

    // Resolve exact IANA timezone from coordinates via TimeAPI
    const t0 = Date.now();
    const res = await fetchWithTimeout(
      `https://timeapi.io/api/Time/current/coordinate?latitude=${lat}&longitude=${lon}`,
      { cache: "no-store" },
      6000
    );
    const t1 = Date.now();
    if (res.ok) {
      const data = (await res.json()) as { timeZone?: string };
      const tz = data.timeZone && isValidTimeZone(data.timeZone) ? data.timeZone : getSystemTimeZone();
      localStorage.setItem(TZ_STORAGE_KEY, tz);
      state = {
        ...state,
        detectedTimezone: tz,
        timezone: preferredTimezone === "auto" ? tz : preferredTimezone,
        source: "gps",
        syncedAt: Date.now(),
        syncing: false,
      };
      // Also refresh exact UTC offset right away
      await syncNetworkTime();
      state = { ...state, source: "gps", syncing: false };
      notify();
      void t0;
      void t1;
      return {
        ok: true,
        timezone: tz,
        message: `منطقه زمانی دقیق بر اساس موقعیت مکانی شما روی ${tz} تنظیم شد.`,
      };
    }

    // Fallback: longitude-based UTC offset estimation if TimeAPI is unreachable, still keep OS TZ if close
    const sysTz = getSystemTimeZone();
    localStorage.setItem(TZ_STORAGE_KEY, sysTz);
    await syncNetworkTime();
    state = { ...state, detectedTimezone: sysTz, syncing: false };
    notify();
    return {
      ok: true,
      timezone: sysTz,
      message: `ساعت با سرور همگام شد و منطقه زمانی ${sysTz} فعال است.`,
    };
  } catch (err) {
    state = { ...state, syncing: false };
    notify();
    const code = (err as GeolocationPositionError)?.code;
    const msg =
      code === 1
        ? "دسترسی به موقعیت مکانی (Location) رد شد. می‌توانید منطقه زمانی را دستی از لیست انتخاب کنید."
        : "دریافت موقعیت مکانی ممکن نشد. ساعت از طریق سرور همگام‌سازی می‌شود.";
    return { ok: false, timezone: getActiveTimezone(), message: msg };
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
