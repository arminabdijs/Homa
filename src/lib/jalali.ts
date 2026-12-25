import { getActiveTimezone, getSyncedDate, getSyncedNowMs } from "./clock";

export const MONTH_NAMES = [
  "فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور",
  "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند",
] as const;

export const WEEKDAYS_FA = [
  "شنبه", "یکشنبه", "دوشنبه", "سه‌شنبه", "چهارشنبه", "پنجشنبه", "جمعه",
] as const;

export const WEEKDAYS_SHORT = ["ش", "ی", "د", "س", "چ", "پ", "ج"] as const;
const FA_DIGITS = ["۰", "۱", "۲", "۳", "۴", "۵", "۶", "۷", "۸", "۹"] as const;

function div(a: number, b: number): number { return ~~(a / b); }
function mod(a: number, b: number): number { return a - ~~(a / b) * b; }

const BREAKS = [-61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178];

function jalCal(jy: number) {
  const bl = BREAKS.length;
  const gy = jy + 621;
  let leapJ = -14;
  let jp = BREAKS[0];
  let jm = 0;
  let jump = 0;
  for (let i = 1; i < bl; i++) {
    jm = BREAKS[i];
    jump = jm - jp;
    if (jy < jm) break;
    leapJ = leapJ + div(jump, 33) * 8 + div(mod(jump, 33), 4);
    jp = jm;
  }
  let n = jy - jp;
  leapJ = leapJ + div(n, 33) * 8 + div(mod(n, 33) + 3, 4);
  if (mod(jump, 33) === 4 && jump - n === 4) leapJ += 1;
  const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
  const march = 20 + leapJ - leapG;
  if (jump - n < 6) n = n - jump + div(jump + 4, 33) * 33;
  let leap = mod(mod(n + 1, 33) - 1, 4);
  if (leap === -1) leap = 4;
  return { leap, gy, march };
}

function g2d(gy: number, gm: number, gd: number): number {
  let d = div((gy + div(gm - 8, 6) + 100100) * 1461, 4)
    + div(153 * mod(gm + 9, 12) + 2, 5) + gd - 34840408;
  d = d - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752;
  return d;
}

function d2g(jdn: number) {
  let j = 4 * jdn + 139361631;
  j = j + div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
  const i = div(mod(j, 1461), 4) * 5 + 308;
  const gd = div(mod(i, 153), 5) + 1;
  const gm = mod(div(i, 153), 12) + 1;
  const gy = div(j, 1461) - 100100 + div(8 - gm, 6);
  return { gy, gm, gd };
}

function j2d(jy: number, jm: number, jd: number): number {
  const r = jalCal(jy);
  return g2d(r.gy, 3, r.march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1;
}

function d2j(jdn: number) {
  const gy = d2g(jdn).gy;
  let jy = gy - 621;
  const r = jalCal(jy);
  const jdn1f = g2d(gy, 3, r.march);
  let k = jdn - jdn1f;
  if (k >= 0) {
    if (k <= 185) {
      return { jy, jm: 1 + div(k, 31), jd: mod(k, 31) + 1 };
    }
    k -= 186;
  } else {
    jy -= 1;
    k += 179;
    if (r.leap === 1) k += 1;
  }
  return { jy, jm: 7 + div(k, 30), jd: mod(k, 30) + 1 };
}

export function toJalaali(gy: number, gm: number, gd: number) { return d2j(g2d(gy, gm, gd)); }
export function toGregorian(jy: number, jm: number, jd: number) { return d2g(j2d(jy, jm, jd)); }
export function isLeapJalaaliYear(jy: number): boolean { return jalCal(jy).leap === 0; }
export function monthLength(jy: number, jm: number): number {
  if (jm <= 6) return 31;
  if (jm <= 11) return 30;
  return isLeapJalaaliYear(jy) ? 30 : 29;
}

export function pad2(n: number): string { return String(n).padStart(2, "0"); }

export function toEnDigits(value: string | number | null | undefined): string {
  return String(value ?? "")
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

export function toFaDigits(value: string | number | null | undefined): string {
  return String(value ?? "").replace(/\d/g, (d) => FA_DIGITS[Number(d)]);
}

export function formatKey(jy: number, jm: number, jd: number): string {
  return `${jy}/${pad2(jm)}/${pad2(jd)}`;
}

export function parseKey(key: string): { jy: number; jm: number; jd: number } | null {
  if (!key || typeof key !== "string") return null;
  const ascii = toEnDigits(key).trim();
  const m = ascii.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (!m) return null;
  const jy = parseInt(m[1], 10);
  const jm = parseInt(m[2], 10);
  const jd = parseInt(m[3], 10);
  if (jy < 1200 || jy > 1600 || jm < 1 || jm > 12) return null;
  const maxD = monthLength(jy, jm);
  if (jd < 1 || jd > maxD) return null;
  return { jy, jm, jd };
}

export function normalizeDateKey(raw: string): string {
  const p = parseKey(raw);
  return p ? formatKey(p.jy, p.jm, p.jd) : "";
}

export function keyToDate(key: string): Date {
  const p = parseKey(key);
  if (!p) return getSyncedDate();
  const g = toGregorian(p.jy, p.jm, p.jd);
  return new Date(Date.UTC(g.gy, g.gm - 1, g.gd, 12, 0, 0));
}

export function dateToKey(date: Date, timeZone?: string): string {
  const tz = timeZone || getActiveTimezone();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const gy = parseInt(parts.find((p) => p.type === "year")?.value || "2026", 10);
  const gm = parseInt(parts.find((p) => p.type === "month")?.value || "1", 10);
  const gd = parseInt(parts.find((p) => p.type === "day")?.value || "1", 10);
  const j = toJalaali(gy, gm, gd);
  return formatKey(j.jy, j.jm, j.jd);
}

export function todayKey(offsetDays = 0, timeZone?: string): string {
  const baseKey = dateToKey(new Date(getSyncedNowMs()), timeZone);
  return offsetDays === 0 ? baseKey : addDays(baseKey, offsetDays);
}

export function addDays(key: string, days: number): string {
  const p = parseKey(key);
  if (!p) return todayKey(days);
  const j = d2j(j2d(p.jy, p.jm, p.jd) + days);
  return formatKey(j.jy, j.jm, j.jd);
}

export function addMonths(key: string, deltaMonths: number): string {
  const p = parseKey(key);
  if (!p) return todayKey();
  const total = p.jy * 12 + (p.jm - 1) + deltaMonths;
  const ny = Math.floor(total / 12);
  const nm = (((total % 12) + 12) % 12) + 1;
  const nd = Math.min(p.jd, monthLength(ny, nm));
  return formatKey(ny, nm, nd);
}

export function diffDays(keyA: string, keyB: string): number {
  const a = parseKey(keyA);
  const b = parseKey(keyB);
  if (!a || !b) return 0;
  return j2d(a.jy, a.jm, a.jd) - j2d(b.jy, b.jm, b.jd);
}

/**
 * Exact Persian weekday index computed directly from Julian Day Number:
 * 0 = شنبه, 1 = یکشنبه, 2 = دوشنبه, 3 = سه‌شنبه, 4 = چهارشنبه, 5 = پنجشنبه, 6 = جمعه
 * Completely immune to JS Date timezone/DST shifts.
 */
export function getWeekdayIndex(key: string): number {
  const p = parseKey(key);
  if (!p) {
    const fallback = parseKey(todayKey());
    if (!fallback) return 0;
    return (((j2d(fallback.jy, fallback.jm, fallback.jd) + 2) % 7) + 7) % 7;
  }
  return (((j2d(p.jy, p.jm, p.jd) + 2) % 7) + 7) % 7;
}

export function getDayParityLabel(key: string): string {
  const idx = getWeekdayIndex(key);
  if (idx === 6) return "جمعه";
  return idx === 0 || idx === 2 || idx === 4 ? "روز زوج" : "روز فرد";
}

export function formatFull(key: string): string {
  const p = parseKey(key);
  if (!p) return "";
  return `${WEEKDAYS_FA[getWeekdayIndex(key)]}، ${toFaDigits(p.jd)} ${MONTH_NAMES[p.jm - 1]} ${toFaDigits(p.jy)}`;
}

export function formatShort(key: string): string {
  const p = parseKey(key);
  if (!p) return "";
  return `${toFaDigits(p.jd)} ${MONTH_NAMES[p.jm - 1]}`;
}

export function formatGregorian(key: string): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(keyToDate(key));
}

export function getWeekDays(key: string) {
  const satKey = addDays(key, -getWeekdayIndex(key));
  return Array.from({ length: 7 }, (_, i) => {
    const k = addDays(satKey, i);
    const p = parseKey(k)!;
    return {
      key: k,
      weekday: WEEKDAYS_FA[i],
      shortWeekday: WEEKDAYS_SHORT[i],
      day: p.jd,
      monthName: MONTH_NAMES[p.jm - 1],
    };
  });
}

export function getMonthGrid(jy: number, jm: number) {
  const len = monthLength(jy, jm);
  const startOffset = getWeekdayIndex(formatKey(jy, jm, 1));
  const cells: Array<{ key: string; day: number; weekdayIndex: number } | null> = [];
  for (let i = 0; i < startOffset; i++) cells.push(null);
  for (let d = 1; d <= len; d++) {
    cells.push({ key: formatKey(jy, jm, d), day: d, weekdayIndex: (startOffset + d - 1) % 7 });
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

export function getNowParts(timeZone?: string) {
  const tz = timeZone || getActiveTimezone();
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(getSyncedDate());
  const h = parseInt(parts.find((p) => p.type === "hour")?.value || "0", 10) % 24;
  const m = parseInt(parts.find((p) => p.type === "minute")?.value || "0", 10);
  const s = parseInt(parts.find((p) => p.type === "second")?.value || "0", 10);
  return { h, m, s, totalMinutes: h * 60 + m };
}

/** Backwards-compatible alias that now uses the active location-aware timezone + network-synced time */
export function getTehranNowParts() {
  return getNowParts();
}

export function parseTimeToMinutes(hhmm: string): number {
  if (!hhmm || typeof hhmm !== "string") return 0;
  const [h, m] = toEnDigits(hhmm).split(":").map((x) => parseInt(x, 10) || 0);
  return Math.max(0, Math.min(24 * 60, h * 60 + m));
}

export function blockDurationMinutes(start: string, end: string): number {
  const s = parseTimeToMinutes(start);
  let e = parseTimeToMinutes(end);
  if (end === "00:00" && s > 0) e = 24 * 60;
  return Math.max(0, e - s);
}

export function minutesToTime(mins: number): string {
  const c = Math.max(0, Math.min(23 * 60 + 59, Math.round(mins)));
  return `${pad2(Math.floor(c / 60))}:${pad2(c % 60)}`;
}

export function isEvenDay(key: string): boolean {
  const idx = getWeekdayIndex(key);
  return idx === 0 || idx === 2 || idx === 4;
}

export function isOddDay(key: string): boolean {
  const idx = getWeekdayIndex(key);
  return idx === 1 || idx === 3 || idx === 5;
}
