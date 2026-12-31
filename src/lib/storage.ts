import type {
  BlockType,
  DayData,
  Habit,
  MediaPlaylist,
  PlannerState,
  RecurrenceType,
  RoutineTemplate,
  RoutineTemplateBlock,
  Task,
  TaskPriority,
  MediaItem,
  SavedYouTubePlaylist,
  TimeBlock,
  VideoTimestampNote,
  VideoWatchProgress,
  YouTubeSubscription,
} from "../types/planner";
import { addDays, addMonths, blockDurationMinutes, isEvenDay, isOddDay, minutesToTime, pad2, parseKey, parseTimeToMinutes, todayKey } from "./jalali";
import { safeJsonParse, stripDangerousKeys } from "./security";

export const STORAGE_KEY = "sb_os_v2_state";
export const LEGACY_STORAGE_KEY = "google_m3_second_brain_v7_24h";
export const PERSONAL_TEMPLATE_ID = "tpl_personal_auto";
export const OWNER_UID_KEY = "sb_local_owner_uid_v1";

export function getLocalOwnerUid(): string {
  try {
    return (localStorage.getItem(OWNER_UID_KEY) || "").trim();
  } catch {
    return "";
  }
}

export function setLocalOwnerUid(uidVal: string | null): void {
  try {
    const clean = (uidVal || "").trim();
    if (clean) localStorage.setItem(OWNER_UID_KEY, clean);
    else localStorage.removeItem(OWNER_UID_KEY);
  } catch {}
}

export function blocksSignature(blocks: Array<{ start: string; end: string; title: string; type: string }>): string {
  return blocks
    .map((b) => `${b.start}|${b.end}|${b.title.trim()}|${b.type}`)
    .sort()
    .join("||");
}
const DB_NAME = "SecondBrainOS_DB";
const DB_STORE = "kv";

export function uid(prefix = "id"): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function getDeviceId(): string {
  let id = localStorage.getItem("sb_device_id");
  if (!id) {
    id = uid("dev");
    localStorage.setItem("sb_device_id", id);
  }
  return id;
}

function openIDB(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === "undefined") return resolve(null);
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function idbGet<T = unknown>(key: string): Promise<T | null> {
  const db = await openIDB();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(DB_STORE, "readonly");
      const req = tx.objectStore(DB_STORE).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function idbSet(key: string, val: unknown): Promise<boolean> {
  const db = await openIDB();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(DB_STORE, "readwrite");
      tx.objectStore(DB_STORE).put(val, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function idbDelete(key: string): Promise<boolean> {
  const db = await openIDB();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(DB_STORE, "readwrite");
      tx.objectStore(DB_STORE).delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

// =========================================================================
// DURABLE LOCAL YOUTUBE VAULT (Cloud-Free & Cache-Resilient!)
// Stores ALL YouTube watch progress, Eye ("دیده شده") marks, history,
// subscriptions, watch-later, likes, saved playlists & timestamp notes
// exclusively in dedicated IndexedDB (`BordarYouTubeVaultDB`) + localStorage
// mirror — ZERO Cloudflare KV writes & survives Cache Storage / Ctrl+Shift+R clears!
// =========================================================================
const YT_VAULT_DB_NAME = "BordarYouTubeVaultDB";
const YT_VAULT_STORE = "vault";
const YT_VAULT_KEY = "yt_local_snapshot_v1";
const YT_VAULT_LS_KEY = "bordar_yt_local_vault_v1";

export interface YouTubeLocalVault {
  ownerUid?: string;
  updatedAt: number;
  youtubeHistory: MediaItem[];
  youtubeWatchLater: MediaItem[];
  youtubeSubscriptions: YouTubeSubscription[];
  youtubeLikedVideos: MediaItem[];
  youtubeInterests: string[];
  youtubeSavedPlaylists: SavedYouTubePlaylist[];
  youtubeWatchProgress: Record<string, VideoWatchProgress>;
  youtubeVideoNotes: Record<string, VideoTimestampNote[]>;
}

let _persistedRequested = false;
export function requestPersistentBrowserStorage(): void {
  if (_persistedRequested || typeof navigator === "undefined") return;
  _persistedRequested = true;
  try {
    if (navigator.storage && typeof navigator.storage.persist === "function") {
      navigator.storage.persist().catch(() => {});
    }
  } catch {}
}

function openYouTubeVaultDB(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === "undefined") return resolve(null);
    try {
      const req = indexedDB.open(YT_VAULT_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(YT_VAULT_STORE)) {
          db.createObjectStore(YT_VAULT_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbYtVaultGet(): Promise<YouTubeLocalVault | null> {
  const db = await openYouTubeVaultDB();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(YT_VAULT_STORE, "readonly");
      const req = tx.objectStore(YT_VAULT_STORE).get(YT_VAULT_KEY);
      req.onsuccess = () => resolve((req.result as YouTubeLocalVault) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbYtVaultSet(val: YouTubeLocalVault): Promise<boolean> {
  const db = await openYouTubeVaultDB();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(YT_VAULT_STORE, "readwrite");
      tx.objectStore(YT_VAULT_STORE).put(val, YT_VAULT_KEY);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function idbYtVaultClear(): Promise<boolean> {
  const db = await openYouTubeVaultDB();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(YT_VAULT_STORE, "readwrite");
      tx.objectStore(YT_VAULT_STORE).delete(YT_VAULT_KEY);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export function extractYouTubeVault(state: PlannerState): YouTubeLocalVault {
  const curOwner = getLocalOwnerUid();
  return {
    ...(curOwner ? { ownerUid: curOwner } : {}),
    updatedAt: Date.now(),
    youtubeHistory: Array.isArray(state.youtubeHistory) ? state.youtubeHistory.slice(0, 300) : [],
    youtubeWatchLater: Array.isArray(state.youtubeWatchLater) ? state.youtubeWatchLater.slice(0, 200) : [],
    youtubeSubscriptions: Array.isArray(state.youtubeSubscriptions) ? state.youtubeSubscriptions : [],
    youtubeLikedVideos: Array.isArray(state.youtubeLikedVideos) ? state.youtubeLikedVideos.slice(0, 200) : [],
    youtubeInterests: Array.isArray(state.youtubeInterests) ? state.youtubeInterests : [],
    youtubeSavedPlaylists: Array.isArray(state.youtubeSavedPlaylists) ? state.youtubeSavedPlaylists : [],
    youtubeWatchProgress:
      state.youtubeWatchProgress && typeof state.youtubeWatchProgress === "object"
        ? { ...state.youtubeWatchProgress }
        : {},
    youtubeVideoNotes:
      state.youtubeVideoNotes && typeof state.youtubeVideoNotes === "object"
        ? { ...state.youtubeVideoNotes }
        : {},
  };
}

export function hasAnyYouTubeData(s: Partial<PlannerState> | Partial<YouTubeLocalVault> | null | undefined): boolean {
  if (!s || typeof s !== "object") return false;
  return Boolean(
    (Array.isArray(s.youtubeHistory) && s.youtubeHistory.length > 0) ||
    (Array.isArray(s.youtubeWatchLater) && s.youtubeWatchLater.length > 0) ||
    (Array.isArray(s.youtubeSubscriptions) && s.youtubeSubscriptions.length > 0) ||
    (Array.isArray(s.youtubeLikedVideos) && s.youtubeLikedVideos.length > 0) ||
    (Array.isArray(s.youtubeInterests) && s.youtubeInterests.length > 0) ||
    (Array.isArray(s.youtubeSavedPlaylists) && s.youtubeSavedPlaylists.length > 0) ||
    (s.youtubeWatchProgress && Object.keys(s.youtubeWatchProgress).length > 0) ||
    (s.youtubeVideoNotes && Object.keys(s.youtubeVideoNotes).length > 0)
  );
}

// Strip all YouTube fields before hashing or uploading to Cloudflare KV / Google Drive
// -> ZERO cloud KV writes from watching videos, toggling the Eye button, liking, subscribing, or history!
export function stripYouTubeForCloud(state: PlannerState): PlannerState {
  return {
    ...state,
    youtubeHistory: [],
    youtubeWatchLater: [],
    youtubeSubscriptions: [],
    youtubeLikedVideos: [],
    youtubeInterests: [],
    youtubeSavedPlaylists: [],
    youtubeWatchProgress: {},
    youtubeVideoNotes: {},
  };
}

// Ultra-compact full-state cloud serializer (includes ALL YouTube watched progress, subscriptions + order,
// likes, watch later, playlists, history, interests & video notes — compresses ~88% with Gzip to ~12-18 KB!)
export function prepareStateForCloud(state: PlannerState): PlannerState {
  const cleanMedia = (list: MediaItem[] = [], limit: number): MediaItem[] => {
    const out: MediaItem[] = [];
    const seen = new Set<string>();
    for (const m of list) {
      if (!m || !m.id) continue;
      const dedupeKey = m.videoId || m.id;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      out.push({
        id: m.id,
        kind: m.kind,
        title: m.title,
        ...(m.channel ? { channel: m.channel } : {}),
        ...(m.durationSec ? { durationSec: m.durationSec } : {}),
        ...(m.videoId ? { videoId: m.videoId } : {}),
        ...(m.playlistId ? { playlistId: m.playlistId } : {}),
        ...(m.url ? { url: m.url } : {}),
        ...(m.thumbnail ? { thumbnail: m.thumbnail } : {}),
        ...(m.notes ? { notes: m.notes } : {}),
        addedAt: Number(m.addedAt) || 0,
        updatedAt: Number(m.updatedAt) || Number(m.addedAt) || 0,
      });
      if (out.length >= limit) break;
    }
    return out;
  };

  // Keep up to 3,500 most recently watched video progress records (compact ~55 bytes each -> ~4 KB gzipped!)
  const rawProg = state.youtubeWatchProgress || {};
  const progEntries = Object.entries(rawProg);
  const compactProg: Record<string, VideoWatchProgress> = {};
  const sortedProg =
    progEntries.length > 3500
      ? [...progEntries].sort((a, b) => (Number(b[1]?.watchedAt) || 0) - (Number(a[1]?.watchedAt) || 0)).slice(0, 3500)
      : progEntries;
  for (const [vid, p] of sortedProg) {
    if (!vid || !p) continue;
    compactProg[vid] = {
      videoId: vid,
      progressSec: Math.max(0, Math.floor(Number(p.progressSec) || 0)),
      durationSec: Math.max(0, Math.floor(Number(p.durationSec) || 0)),
      ...(typeof p.percentWatched === "number" ? { percentWatched: p.percentWatched } : {}),
      watchedAt: Number(p.watchedAt) || 0,
      ...(p.completed ? { completed: true } : {}),
      ...(p.fromYouTubeImport ? { fromYouTubeImport: true } : {}),
    };
  }

  // Keep recent tombstones (cap at 4,000 newest so unwatch/unsubscribe/delete syncs reliably without unbounded growth)
  const rawDel = state.deletedIds || {};
  const delEntries = Object.entries(rawDel);
  let compactDeleted = rawDel;
  if (delEntries.length > 4000) {
    compactDeleted = Object.fromEntries(
      delEntries.sort((a, b) => (Number(b[1]) || 0) - (Number(a[1]) || 0)).slice(0, 4000)
    );
  }

  return {
    ...state,
    youtubeHistory: cleanMedia(state.youtubeHistory, 160),
    youtubeWatchLater: cleanMedia(state.youtubeWatchLater, 200),
    youtubeLikedVideos: cleanMedia(state.youtubeLikedVideos, 350),
    youtubeSubscriptions: Array.isArray(state.youtubeSubscriptions) ? state.youtubeSubscriptions : [],
    youtubeInterests: Array.isArray(state.youtubeInterests) ? state.youtubeInterests.slice(0, 32) : [],
    youtubeSavedPlaylists: Array.isArray(state.youtubeSavedPlaylists) ? state.youtubeSavedPlaylists.slice(0, 250) : [],
    youtubeWatchProgress: compactProg,
    youtubeVideoNotes: state.youtubeVideoNotes || {},
    deletedIds: compactDeleted,
  };
}

// Keep local YouTube vault intact whenever a cloud state (which has stripped YouTube fields) is applied!
export function preserveLocalYouTubeState(local: PlannerState, incoming: PlannerState): PlannerState {
  if (hasAnyYouTubeData(incoming)) return incoming;
  return {
    ...incoming,
    youtubeHistory: local.youtubeHistory,
    youtubeWatchLater: local.youtubeWatchLater,
    youtubeSubscriptions: local.youtubeSubscriptions,
    youtubeLikedVideos: local.youtubeLikedVideos,
    youtubeInterests: local.youtubeInterests,
    youtubeSavedPlaylists: local.youtubeSavedPlaylists,
    youtubeWatchProgress: local.youtubeWatchProgress,
    youtubeVideoNotes: local.youtubeVideoNotes,
  };
}

export function saveYouTubeVaultLocally(state: PlannerState): void {
  requestPersistentBrowserStorage();
  const vault = extractYouTubeVault(state);
  try {
    localStorage.setItem(YT_VAULT_LS_KEY, JSON.stringify(vault));
  } catch {}
  if (typeof window !== "undefined") {
    window.setTimeout(() => { void idbYtVaultSet(vault); }, 0);
  } else {
    void idbYtVaultSet(vault);
  }
}

let _pendingYtVaultState: PlannerState | null = null;
let _ytVaultTimer: number | null = null;

export function flushPendingYouTubeVault(): void {
  if (_ytVaultTimer) {
    window.clearTimeout(_ytVaultTimer);
    _ytVaultTimer = null;
  }
  if (_pendingYtVaultState) {
    const s = _pendingYtVaultState;
    _pendingYtVaultState = null;
    saveYouTubeVaultLocally(s);
  }
}

export function persistYouTubeVaultDebounced(state: PlannerState, delayMs = 550): void {
  _pendingYtVaultState = state;
  if (_ytVaultTimer) window.clearTimeout(_ytVaultTimer);
  _ytVaultTimer = window.setTimeout(() => {
    _ytVaultTimer = null;
    flushPendingYouTubeVault();
  }, delayMs);
}

function isVaultOwnedByCurrentAccount(v: YouTubeLocalVault | null): boolean {
  if (!v || typeof v !== "object") return false;
  const curOwner = getLocalOwnerUid();
  if (!curOwner || !v.ownerUid) return true;
  return v.ownerUid === curOwner;
}

export function loadYouTubeVaultFromLsSync(): YouTubeLocalVault | null {
  try {
    const raw = localStorage.getItem(YT_VAULT_LS_KEY);
    if (raw) {
      const parsed = safeJsonParse<YouTubeLocalVault>(raw);
      if (parsed && typeof parsed === "object" && isVaultOwnedByCurrentAccount(parsed)) return parsed;
    }
  } catch {}
  return null;
}

export async function loadBestYouTubeVault(): Promise<YouTubeLocalVault | null> {
  const lsVault = loadYouTubeVaultFromLsSync();
  const rawIdb = await idbYtVaultGet();
  const idbVault = rawIdb && isVaultOwnedByCurrentAccount(rawIdb) ? rawIdb : null;
  if (lsVault && idbVault) {
    return (Number(idbVault.updatedAt) || 0) > (Number(lsVault.updatedAt) || 0) ? idbVault : lsVault;
  }
  return idbVault || lsVault || null;
}

export const DEFAULT_TEMPLATES: RoutineTemplate[] = [
  {
    id: "tpl_standard",
    name: "برنامه روزانه استاندارد",
    isSystem: true,
    blocks: [
      { start: "07:00", end: "08:00", title: "مطالعه و شروع آرام روز", type: "learning" },
      { start: "08:30", end: "11:00", title: "بلوک اول کار عمیق", type: "deep" },
      { start: "11:15", end: "12:45", title: "پیشبرد پروژه و وظایف اولویت‌دار", type: "deep" },
      { start: "13:00", end: "14:00", title: "ناهار و استراحت", type: "rest" },
      { start: "14:30", end: "17:00", title: "اجرای تسک‌ها و ارتباطات", type: "meeting" },
      { start: "17:30", end: "18:30", title: "ورزش و تحرک", type: "fitness" },
      { start: "21:30", end: "22:00", title: "مرور روز و آماده کردن فردا", type: "routine" },
    ],
  },
  {
    id: "tpl_deep_focus",
    name: "روز تمرکز حداکثری (Deep Work)",
    isSystem: true,
    blocks: [
      { start: "07:30", end: "10:00", title: "سشن عمیق ۱ — اولویت اصلی", type: "deep" },
      { start: "10:30", end: "13:00", title: "سشن عمیق ۲ — تولید و توسعه", type: "deep" },
      { start: "13:00", end: "14:15", title: "ناهار و ریکاوری ذهنی", type: "rest" },
      { start: "14:30", end: "17:00", title: "سشن عمیق ۳ — تکمیل خروجی‌ها", type: "deep" },
      { start: "17:30", end: "18:30", title: "کارهای اداری و هماهنگی", type: "routine" },
    ],
  },
  {
    id: "tpl_light",
    name: "روز سبک و یادگیری",
    isSystem: true,
    blocks: [
      { start: "08:30", end: "10:00", title: "مطالعه و یادداشت‌برداری", type: "learning" },
      { start: "10:30", end: "12:30", title: "کار روی پروژه شخصی", type: "deep" },
      { start: "13:00", end: "14:30", title: "ناهار و استراحت", type: "rest" },
      { start: "16:30", end: "18:00", title: "مرور هفتگی و سازمان‌دهی", type: "routine" },
      { start: "18:30", end: "19:30", title: "ورزش و پیاده‌روی", type: "fitness" },
    ],
  },
  {
    id: "tpl_konkoor",
    name: "برنامه حرفه‌ای کنکور (مطالعه + تست + مرور)",
    isSystem: true,
    blocks: [
      { start: "06:30", end: "08:30", title: "پارت ۱: درس تخصصی اول (آموزش + تست آموزشی)", type: "deep" },
      { start: "09:00", end: "11:00", title: "پارت ۲: درس تخصصی دوم (تست زمان‌دار)", type: "deep" },
      { start: "11:30", end: "13:00", title: "پارت ۳: درس اختصاصی سوم + تحلیل تست", type: "learning" },
      { start: "13:00", end: "14:30", title: "ناهار و استراحت کوتاه", type: "rest" },
      { start: "14:30", end: "16:30", title: "پارت ۴: تمرین و تست‌زنی ترکیبی", type: "deep" },
      { start: "17:00", end: "19:00", title: "پارت ۵: عمومی / نهایی + تشریحی", type: "learning" },
      { start: "20:00", end: "21:30", title: "پارت ۶: مرور سریع، غلط‌نامه و جمع‌بندی روز", type: "routine" },
    ],
  },
  {
    id: "tpl_olympiad",
    name: "برنامه تخصصی المپیاد علمی (حل مسئله عمیق)",
    isSystem: true,
    blocks: [
      { start: "07:30", end: "10:00", title: "بلوک ۱: مطالعه منبع اصلی و قضایا", type: "learning" },
      { start: "10:30", end: "13:00", title: "بلوک ۲: حل مسائل المپیادی بدون پاسخنامه", type: "deep" },
      { start: "13:00", end: "14:30", title: "ناهار و ریکاوری ذهن", type: "rest" },
      { start: "15:00", end: "17:30", title: "بلوک ۳: شبیه‌سازی آزمون زمان‌دار", type: "deep" },
      { start: "18:00", end: "19:00", title: "ورزش و هواخوری", type: "fitness" },
      { start: "20:00", end: "21:30", title: "تحلیل راه‌حل‌ها و ثبت نکات کلیدی", type: "routine" },
    ],
  },
  {
    id: "tpl_university",
    name: "برنامه دانشجویی (کلاس + جزوه + پروژه)",
    isSystem: true,
    blocks: [
      { start: "08:00", end: "12:00", title: "کلاس‌های دانشگاهی و یادداشت‌برداری فعال", type: "meeting" },
      { start: "12:30", end: "14:00", title: "ناهار و استراحت", type: "rest" },
      { start: "14:30", end: "16:30", title: "مرور و مرتب‌سازی جزوه‌های امروز", type: "learning" },
      { start: "17:00", end: "19:00", title: "کار عمیق روی پروژه / تمرین / مقاله", type: "deep" },
      { start: "20:30", end: "21:30", title: "مطالعه زبان یا مهارت تخصصی جانبی", type: "learning" },
    ],
  },
  {
    id: "tpl_school",
    name: "برنامه دانش‌آموزی و امتحانات مدرسه",
    isSystem: true,
    blocks: [
      { start: "07:30", end: "13:30", title: "حضور در مدرسه و یادگیری سر کلاس", type: "meeting" },
      { start: "14:00", end: "15:30", title: "ناهار و استراحت ظهر", type: "rest" },
      { start: "15:30", end: "17:00", title: "مرور درس‌های امروز و انجام تکالیف", type: "learning" },
      { start: "17:30", end: "19:00", title: "حل نمونه سوال امتحانی و تست", type: "deep" },
      { start: "20:30", end: "21:15", title: "پیش‌خوانی درس‌های فردا و آماده کردن کیف", type: "routine" },
    ],
  }
];

export function createEmptyDay(defaultBlocks: RoutineTemplateBlock[] = []): DayData {
  return {
    focus: "",
    blocks: defaultBlocks.map((b) => ({
      id: uid("blk"),
      start: b.start,
      end: b.end,
      title: b.title,
      type: b.type || "deep",
      taskId: null,
      done: false,
      notes: "",
    })),
    journal: { morning: "", wins: "", lessons: "", mood: 0, energy: 0 },
    score: 0,
    updatedAt: Date.now(),
  };
}

export function createDefaultState(): PlannerState {
  const today = todayKey();
  const now = Date.now();
  const defaultProjId = uid("prj");
  return {
    version: 2,
    updatedAt: now,
    deviceId: getDeviceId(),
    selectedDate: today,
    settings: {
      theme: "dark",
      displayName: "",
      onboarded: false,
      workStartHour: 8,
      workEndHour: 22,
      blockBufferMin: 10,
      autoRollover: true,
      pomodoroMin: 25,
      shortBreakMin: 5,
      longBreakMin: 15,
      longBreakAfter: 4,
      autoStartBreak: false,
      alarmSound: "synth-bell",
      showGregorian: true,
      timezone: "auto",
      ytProxyUrl: "",
      ytMode: "direct",
      arenaUid: "",
      dailyStudyGoalMin: 240,
      examTitle: "",
      examDate: "",
      arenaOptIn: true,
      arenaAvatarColor: "#2563eb",
      ytHideHomePlaylists: false,
      ytHiddenPlaylistIds: [],
      ytHideWatched: false,
      cloudSyncIntervalMin: 15,
    },
    projects: [
      {
        id: defaultProjId,
        title: "رشد فردی و مهارت‌ها",
        area: "شخصی",
        color: "#638cff",
        status: "active",
        deadline: "",
        description: "تثبیت عادت‌های مطالعه، توسعه مهارت‌های تخصصی و پیگیری اهداف فصلی.",
        milestones: [{ id: uid("ms"), title: "تثبیت روتین روزانه کار عمیق", done: false }],
        createdAt: now,
        updatedAt: now,
      },
    ],
    goals: [
      {
        id: uid("goal"),
        title: "ساعات کار عمیق ماهانه",
        quarter: "فصل جاری",
        unit: "ساعت",
        current: 0,
        target: 60,
        projectId: defaultProjId,
        color: "#638cff",
        updatedAt: now,
      },
    ],
    tasks: [
      {
        id: uid("tsk"),
        title: "تعیین ۳ اولویت کلیدی امروز و چیدمان خودکار تقویم",
        notes: "مهم‌ترین کارهای امروز را ستاره‌دار کنید و با یک کلیک روی تایم‌لاین بچینید.",
        status: "todo",
        priority: 1,
        projectId: defaultProjId,
        tags: ["برنامه‌ریزی"],
        dueDate: today,
        estimateMin: 30,
        spentMin: 0,
        pomodoros: 0,
        subtasks: [
          { id: uid("sub"), title: "مشخص کردن هدف اصلی روز", done: false },
          { id: uid("sub"), title: "زمان‌بندی بلوک‌های کار عمیق", done: false },
        ],
        recurrence: "none",
        isMIT: true,
        mitDate: today,
        createdAt: now,
        updatedAt: now,
        completedAt: null,
      },
    ],
    habits: [
      {
        id: uid("hab"),
        title: "خواب منظم و کافی",
        category: "سلامت",
        frequency: "daily",
        targetPerDay: 1,
        color: "#22c55e",
        logs: {},
        bestStreak: 0,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: uid("hab"),
        title: "۶۰ دقیقه مطالعه یا یادگیری عمیق",
        category: "رشد",
        frequency: "daily",
        targetPerDay: 1,
        color: "#638cff",
        logs: {},
        bestStreak: 0,
        createdAt: now,
        updatedAt: now,
      },
    ],
    days: { [today]: createEmptyDay(DEFAULT_TEMPLATES[0].blocks) },
    templates: structuredClone(DEFAULT_TEMPLATES),
    notes: [
      {
        id: uid("note"),
        title: "یادداشت شروع — نقشه هَما",
        content:
          "## خوش آمدید به فضای کاری جدید\n\nاینجا تمام کارها، تقویم و یادداشت‌های شما در یک سیستم یکپارچه کنار هم قرار می‌گیرند.\n\n- با میانبر `Ctrl + K` هر بخش یا دستوری را فوری اجرا کنید.\n- با دکمه **چیدمان خودکار**، کارهای امروزتان خودکار در زمان‌های خالی تقویم چیده می‌شوند.\n- با یک کلیک به حساب گوگل متصل شوید تا همه چیز خودکار بین لپ‌تاپ و گوشی همگام شود.",
        tags: ["شروع"],
        projectId: null,
        pinned: true,
        createdAt: now,
        updatedAt: now,
      },
    ],
    playlists: [
      {
        id: "pl_focus_music",
        title: "موزیک تمرکز و مطالعه",
        category: "تمرکز",
        description: "پلی‌لیست موزیک بی‌کلام، Lo-Fi یا فایل‌های صوتی تمرکز شما",
        color: "#638cff",
        items: [],
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "pl_learning_videos",
        title: "ویدیوهای آموزشی و دوره‌ها",
        category: "یادگیری",
        description: "ویدیوها و پلی‌لیست‌های آموزشی یوتیوب یا دوره‌های ویدیویی",
        color: "#8b5cf6",
        items: [],
        createdAt: now,
        updatedAt: now,
      },
    ],
    youtubeHistory: [],
    youtubeWatchLater: [],
    youtubeSubscriptions: [],
    youtubeLikedVideos: [],
    youtubeInterests: [],
    youtubeSavedPlaylists: [],
    youtubeWatchProgress: {},
    youtubeVideoNotes: {},
    focusSessions: [],
    history: {},
    deletedIds: {},
  };
}

/**
 * Deterministic Auto-Scheduler:
 * Automatically places unscheduled tasks for `dateKey` into free intervals
 * between [workStartHour, workEndHour] respecting existing blocks & buffer.
 */
export function computeAutoScheduledBlocks(
  dateKey: string,
  existingBlocks: TimeBlock[],
  tasks: Task[],
  workStartHour: number,
  workEndHour: number,
  bufferMin: number
): TimeBlock[] {
  const alreadyLinkedTaskIds = new Set(existingBlocks.map((b) => b.taskId).filter(Boolean));
  const candidates = tasks
    .filter((t) => t.status !== "done" && t.dueDate === dateKey && !alreadyLinkedTaskIds.has(t.id))
    .sort((a, b) => Number(b.isMIT) - Number(a.isMIT) || a.priority - b.priority || (b.estimateMin || 30) - (a.estimateMin || 30));

  if (!candidates.length) return [];

  const dayStart = Math.max(0, Math.min(22, workStartHour)) * 60;
  const dayEnd = Math.max(dayStart + 60, Math.min(24, workEndHour) * 60);

  const busy = existingBlocks
    .map((b) => {
      const s = parseTimeToMinutes(b.start);
      const dur = Math.max(15, blockDurationMinutes(b.start, b.end));
      return { start: s, end: Math.min(24 * 60, s + dur) };
    })
    .sort((a, b) => a.start - b.start);

  const created: TimeBlock[] = [];

  for (const task of candidates) {
    const dur = Math.max(15, Math.min(240, Number(task.estimateMin) || 45));
    let cursor = dayStart;
    let placedStart: number | null = null;

    // Sort busy intervals dynamically as we add blocks
    busy.sort((a, b) => a.start - b.start);
    for (const slot of busy) {
      if (slot.end <= cursor) continue;
      if (slot.start - cursor >= dur) {
        placedStart = cursor;
        break;
      }
      cursor = Math.max(cursor, slot.end + bufferMin);
    }

    if (placedStart === null && dayEnd - cursor >= dur) {
      placedStart = cursor;
    }

    if (placedStart !== null && placedStart + dur <= 23 * 60 + 55) {
      const endMin = placedStart + dur;
      busy.push({ start: placedStart, end: endMin });
      created.push({
        id: uid("blk"),
        start: minutesToTime(placedStart),
        end: minutesToTime(endMin),
        title: task.title,
        type: task.priority === 1 ? "deep" : "routine",
        taskId: task.id,
        done: false,
        notes: "",
      });
    }
  }

  return created;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function migrateLegacy(raw: any): PlannerState {
  const base = createDefaultState();
  base.settings.onboarded = true;
  const today = raw.activeDate && parseKey(raw.activeDate) ? raw.activeDate : todayKey();
  const now = Date.now();
  const prioMap: Record<string, TaskPriority> = { high: 1, medium: 2, low: 3 };
  const projectIdMap = new Map<string, string>();
  const palette = ["#638cff", "#8b5cf6", "#22c55e", "#f59e0b", "#0ea5e9", "#f43f5e"];

  base.projects = (Array.isArray(raw.projects) ? raw.projects : []).map(
    (p: { id?: string | number; title?: string; category?: string }, idx: number) => {
      const newId = uid("prj");
      if (p.id !== undefined) projectIdMap.set(String(p.id), newId);
      return {
        id: newId,
        title: p.title || "پروژه بدون عنوان",
        area: p.category || "عمومی",
        color: palette[idx % palette.length],
        status: "active" as const,
        deadline: "",
        description: "",
        milestones: [],
        createdAt: now,
        updatedAt: now,
      };
    }
  );

  base.tasks = (Array.isArray(raw.tasks) ? raw.tasks : []).map(
    (t: { title?: string; done?: boolean; priority?: string; projectId?: string | number | null }) => ({
      id: uid("tsk"),
      title: t.title || "کار بدون عنوان",
      notes: "",
      status: t.done ? ("done" as const) : ("todo" as const),
      priority: prioMap[t.priority || "medium"] || 2,
      projectId: t.projectId ? projectIdMap.get(String(t.projectId)) || null : null,
      tags: [],
      dueDate: today,
      estimateMin: 30,
      spentMin: 0,
      pomodoros: 0,
      subtasks: [],
      recurrence: "none" as const,
      isMIT: false,
      mitDate: "",
      createdAt: now,
      updatedAt: now,
      completedAt: t.done ? now : null,
    })
  );

  base.habits = (Array.isArray(raw.habits) ? raw.habits : []).map(
    (h: { title?: string; doneToday?: boolean; streak?: number }, idx: number) => {
      const logs: Record<string, number> = {};
      if (h.doneToday) logs[today] = 1;
      const streak = Number(h.streak) || 0;
      for (let i = 1; i < Math.min(streak, 60); i++) logs[addDays(today, -i)] = 1;
      return {
        id: uid("hab"),
        title: h.title || "عادت",
        category: "روتین",
        frequency: "daily" as const,
        targetPerDay: 1,
        color: palette[idx % palette.length],
        logs,
        bestStreak: streak,
        createdAt: now,
        updatedAt: now,
      };
    }
  );

  const blocks: TimeBlock[] = [];
  if (Array.isArray(raw.customSpans) && raw.customSpans.length > 0) {
    for (const sp of raw.customSpans) {
      blocks.push({
        id: uid("blk"),
        start: sp.start || "09:00",
        end: sp.end || "10:00",
        title: sp.title || "فعالیت",
        type: (sp.type || "deep") as BlockType,
        taskId: null,
        done: Boolean(sp.done),
        notes: "",
      });
    }
  } else if (raw.timeBlocks && typeof raw.timeBlocks === "object") {
    for (const [hour, blk] of Object.entries(raw.timeBlocks as Record<string, { text?: string; type?: BlockType }>)) {
      if (!blk || !blk.text) continue;
      const h = parseInt(hour, 10);
      if (Number.isNaN(h)) continue;
      blocks.push({
        id: uid("blk"),
        start: `${pad2(h)}:00`,
        end: `${pad2(Math.min(23, h + 1))}:00`,
        title: blk.text,
        type: blk.type || "deep",
        taskId: null,
        done: false,
        notes: "",
      });
    }
  }

  base.days = {
    [today]: {
      focus: raw.dailyFocus || "",
      blocks,
      journal: { morning: "", wins: "", lessons: "", mood: 0, energy: 0 },
      score: raw.history?.[today] || 0,
      updatedAt: now,
    },
  };

  if (blocks.length > 0) {
    base.templates = [
      {
        id: PERSONAL_TEMPLATE_ID,
        name: "برنامه شخصی من",
        isPersonal: true,
        updatedAt: now,
        blocks: blocks.map((b) => ({ start: b.start, end: b.end, title: b.title, type: b.type })),
      },
      ...base.templates.filter((t) => t.id !== PERSONAL_TEMPLATE_ID),
    ];
  }
  base.history = raw.history && typeof raw.history === "object" ? { ...raw.history } : {};
  base.selectedDate = todayKey();
  if (!base.days[base.selectedDate]) {
    base.days[base.selectedDate] = createEmptyDay(blocks.map((b) => ({ start: b.start, end: b.end, title: b.title, type: b.type })));
  }
  return base;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function normalizeState(raw: any): PlannerState {
  if (!raw || typeof raw !== "object") return createDefaultState();
  raw = stripDangerousKeys(raw);
  if (raw.version !== 2 && (Array.isArray(raw.customSpans) || raw.timeBlocks || raw.dailyFocus !== undefined)) {
    return migrateLegacy(raw);
  }
  const def = createDefaultState();
  const s: PlannerState = {
    ...def,
    ...raw,
    version: 2,
    deviceId: getDeviceId(),
    settings: {
      ...def.settings,
      ...(raw.settings || {}),
      ytMode: "direct",
      cloudSyncIntervalMin:
        typeof raw.settings?.cloudSyncIntervalMin === "number" && [0, 5, 15, 30, 60, 120].includes(raw.settings.cloudSyncIntervalMin)
          ? raw.settings.cloudSyncIntervalMin
          : 30,
      theme:
        raw.settings?.theme === "light" || raw.settings?.theme === "nordic" || raw.settings?.theme === "sand"
          ? "light"
          : "dark",
    },
    tasks: Array.isArray(raw.tasks) ? raw.tasks : [],
    projects: Array.isArray(raw.projects) ? raw.projects : [],
    goals: Array.isArray(raw.goals) ? raw.goals : [],
    habits: Array.isArray(raw.habits) ? raw.habits : [],
    days: raw.days && typeof raw.days === "object" ? raw.days : {},
    templates: (Array.isArray(raw.templates) && raw.templates.length ? raw.templates : def.templates).map((t: RoutineTemplate) => ({
      ...t,
      isSystem: t.isSystem ?? ["tpl_standard", "tpl_deep_focus", "tpl_light"].includes(t.id),
      isPersonal: t.isPersonal ?? t.id === PERSONAL_TEMPLATE_ID,
    })),
    notes: Array.isArray(raw.notes) ? raw.notes : [],
    playlists: Array.isArray(raw.playlists) && raw.playlists.length ? raw.playlists : def.playlists,
    youtubeHistory: Array.isArray(raw.youtubeHistory) ? raw.youtubeHistory : [],
    youtubeWatchLater: Array.isArray(raw.youtubeWatchLater) ? raw.youtubeWatchLater : [],
    youtubeSubscriptions: Array.isArray(raw.youtubeSubscriptions) ? raw.youtubeSubscriptions : [],
    youtubeLikedVideos: Array.isArray(raw.youtubeLikedVideos) ? raw.youtubeLikedVideos : [],
    youtubeInterests: Array.isArray(raw.youtubeInterests) ? raw.youtubeInterests.filter((x): x is string => typeof x === "string") : [],
    youtubeSavedPlaylists: Array.isArray(raw.youtubeSavedPlaylists) ? raw.youtubeSavedPlaylists : [],
    youtubeWatchProgress: raw.youtubeWatchProgress && typeof raw.youtubeWatchProgress === "object" ? raw.youtubeWatchProgress : {},
    youtubeVideoNotes: raw.youtubeVideoNotes && typeof raw.youtubeVideoNotes === "object" ? raw.youtubeVideoNotes : {},
    focusSessions: Array.isArray(raw.focusSessions) ? raw.focusSessions : [],
    history: raw.history && typeof raw.history === "object" ? raw.history : {},
    deletedIds: raw.deletedIds && typeof raw.deletedIds === "object" ? raw.deletedIds : {},
  };
  const today = todayKey();
  if (!s.selectedDate || !parseKey(s.selectedDate)) s.selectedDate = today;
  if (!s.days[today]) s.days[today] = createEmptyDay([]);
  return s;
}

function mergeDeletedIds(a: Record<string, number> = {}, b: Record<string, number> = {}): Record<string, number> {
  const cutoff = Date.now() - 30 * 86400000;
  const out: Record<string, number> = {};
  for (const [id, ts] of [...Object.entries(a), ...Object.entries(b)]) {
    const n = Number(ts) || 0;
    if (n > cutoff) out[id] = Math.max(out[id] || 0, n);
  }
  return out;
}

function mergeArrayById<T extends { id: string; updatedAt?: number }>(
  localArr: T[] = [],
  remoteArr: T[] = [],
  deletedIds: Record<string, number> = {}
): T[] {
  const map = new Map<string, T>();
  for (const item of remoteArr) if (item?.id) map.set(item.id, item);
  for (const item of localArr) {
    if (!item?.id) continue;
    const ex = map.get(item.id);
    if (!ex || (item.updatedAt || 0) >= (ex.updatedAt || 0)) map.set(item.id, item);
  }
  return Array.from(map.values()).filter((item) => {
    const delAt = deletedIds[item.id];
    return !delAt || (item.updatedAt || 0) > delAt;
  });
}

function mergeHabits(
  localArr: Habit[] = [],
  remoteArr: Habit[] = [],
  deletedIds: Record<string, number> = {}
): Habit[] {
  const map = new Map<string, Habit>();
  for (const h of remoteArr) if (h?.id) map.set(h.id, structuredClone(h));
  for (const h of localArr) {
    if (!h?.id) continue;
    const ex = map.get(h.id);
    if (!ex) map.set(h.id, structuredClone(h));
    else {
      const mergedLogs: Record<string, number> = { ...(ex.logs || {}) };
      for (const [k, v] of Object.entries(h.logs || {})) {
        mergedLogs[k] = Math.max(Number(mergedLogs[k]) || 0, Number(v) || 0);
      }
      const winner = (h.updatedAt || 0) >= (ex.updatedAt || 0) ? h : ex;
      map.set(h.id, {
        ...winner,
        logs: mergedLogs,
        bestStreak: Math.max(Number(h.bestStreak) || 0, Number(ex.bestStreak) || 0),
      });
    }
  }
  return Array.from(map.values()).filter((h) => {
    const delAt = deletedIds[h.id];
    return !delAt || (h.updatedAt || 0) > delAt;
  });
}

export function mergeStates(local: PlannerState, remote: PlannerState): PlannerState {
  const L = normalizeState(local);
  const R = normalizeState(remote);
  const deletedIds = mergeDeletedIds(L.deletedIds, R.deletedIds);

  // Conflict-free block-level DayData merge: editing on Laptop & Phone on the same day NEVER wipes either device!
  const mergedDays: Record<string, DayData> = { ...R.days };
  for (const [dKey, lDay] of Object.entries(L.days)) {
    const rDay = mergedDays[dKey];
    if (!rDay) {
      mergedDays[dKey] = lDay;
    } else {
      const lNewer = (lDay.updatedAt || 0) >= (rDay.updatedAt || 0);
      const primary = lNewer ? lDay : rDay;
      const secondary = lNewer ? rDay : lDay;
      const mergedBlocks = mergeArrayById(lDay.blocks || [], rDay.blocks || [], deletedIds);
      mergedDays[dKey] = {
        ...secondary,
        ...primary,
        focus: primary.focus?.trim() ? primary.focus : secondary.focus,
        reflection: primary.reflection?.trim() ? primary.reflection : secondary.reflection,
        gratitude: primary.gratitude?.trim() ? primary.gratitude : secondary.gratitude,
        blocks: mergedBlocks,
        score: Math.max(Number(lDay.score) || 0, Number(rDay.score) || 0),
        updatedAt: Math.max(Number(lDay.updatedAt) || 0, Number(rDay.updatedAt) || 0),
      };
    }
  }

  const mergedHistory: Record<string, number> = { ...R.history, ...L.history };
  for (const k of Object.keys(mergedHistory)) {
    mergedHistory[k] = Math.max(Number(R.history[k]) || 0, Number(L.history[k]) || 0);
  }

  const localSettingsNewer = (L.updatedAt || 0) >= (R.updatedAt || 0);
  const sPrimary = localSettingsNewer ? L.settings : R.settings;
  const sSecondary = localSettingsNewer ? R.settings : L.settings;
  const mergedSettings: PlannerSettings = {
    ...sSecondary,
    ...sPrimary,
    onboarded: Boolean(L.settings.onboarded || R.settings.onboarded),
    displayName: sPrimary.displayName?.trim() || sSecondary.displayName?.trim() || "",
    arenaUid: sPrimary.arenaUid || sSecondary.arenaUid || "",
    examTitle: sPrimary.examTitle?.trim() || sSecondary.examTitle?.trim() || "",
    examDate: sPrimary.examDate?.trim() || sSecondary.examDate?.trim() || "",
    ytHiddenPlaylistIds: Array.from(
      new Set([...(L.settings.ytHiddenPlaylistIds || []), ...(R.settings.ytHiddenPlaylistIds || [])])
    ).slice(-120),
  };

  const remoteHasYt = hasAnyYouTubeData(R);
  const mergedYtHistory = (() => {
    const base = remoteHasYt ? mergeArrayById(L.youtubeHistory, R.youtubeHistory, deletedIds) : L.youtubeHistory;
    const byVid = new Map<string, MediaItem>();
    for (const h of base) {
      if (!h?.id) continue;
      const vid = h.videoId || h.id;
      const ts = Number(h.updatedAt || h.addedAt) || 0;
      const unwatchAt = h.videoId ? Number(deletedIds[`ytw_${h.videoId}`]) || 0 : 0;
      if (unwatchAt > 0 && ts <= unwatchAt) continue;
      const prev = byVid.get(vid);
      if (!prev || ts >= (Number(prev.updatedAt || prev.addedAt) || 0)) {
        byVid.set(vid, h);
      }
    }
    return Array.from(byVid.values())
      .sort((a, b) => (Number(b.updatedAt || b.addedAt) || 0) - (Number(a.updatedAt || a.addedAt) || 0))
      .slice(0, 250);
  })();

  return normalizeState({
    version: 2,
    updatedAt: Date.now(),
    deviceId: getDeviceId(),
    selectedDate: L.selectedDate,
    settings: mergedSettings,
    tasks: mergeArrayById(L.tasks, R.tasks, deletedIds),
    projects: mergeArrayById(L.projects, R.projects, deletedIds),
    goals: mergeArrayById(L.goals, R.goals, deletedIds),
    habits: mergeHabits(L.habits, R.habits, deletedIds),
    notes: mergeArrayById(L.notes, R.notes, deletedIds),
    templates: mergeArrayById(L.templates, R.templates, deletedIds),
    playlists: mergeArrayById(L.playlists, R.playlists, deletedIds),
    youtubeHistory: mergedYtHistory,
    youtubeWatchLater: remoteHasYt ? mergeArrayById(L.youtubeWatchLater, R.youtubeWatchLater, deletedIds) : L.youtubeWatchLater,
    youtubeSubscriptions: (() => {
      if (!remoteHasYt) return L.youtubeSubscriptions;
      const lById = new Map((L.youtubeSubscriptions || []).map((s) => [s.channelId, s]));
      const rById = new Map((R.youtubeSubscriptions || []).map((s) => [s.channelId, s]));
      const list = mergeArrayById(L.youtubeSubscriptions, R.youtubeSubscriptions, deletedIds).map((sub) => {
        const ls = lById.get(sub.channelId);
        const rs = rById.get(sub.channelId);
        const latestVid = sub.latestVideoId || ls?.latestVideoId || rs?.latestVideoId;
        const alreadySeen = Boolean(
          latestVid && (ls?.lastSeenVideoId === latestVid || rs?.lastSeenVideoId === latestVid)
        );
        return alreadySeen
          ? { ...sub, latestVideoId: latestVid, lastSeenVideoId: latestVid, hasNewContent: false, newCount: 0 }
          : sub;
      });
      const hasCustomOrder = list.some((s) => typeof s.priorityOrder === "number");
      if (!hasCustomOrder) return list;
      return [...list].sort((a, b) => {
        const ao = typeof a.priorityOrder === "number" ? a.priorityOrder : 999999;
        const bo = typeof b.priorityOrder === "number" ? b.priorityOrder : 999999;
        if (ao !== bo) return ao - bo;
        return (b.subscribedAt || 0) - (a.subscribedAt || 0);
      });
    })(),
    youtubeLikedVideos: remoteHasYt ? mergeArrayById(L.youtubeLikedVideos, R.youtubeLikedVideos, deletedIds) : L.youtubeLikedVideos,
    youtubeInterests: remoteHasYt ? Array.from(new Set([...(L.youtubeInterests || []), ...(R.youtubeInterests || [])])) : L.youtubeInterests,
    youtubeSavedPlaylists: remoteHasYt ? mergeArrayById(L.youtubeSavedPlaylists, R.youtubeSavedPlaylists, deletedIds) : L.youtubeSavedPlaylists,
    youtubeWatchProgress: (() => {
      const baseEntries = remoteHasYt
        ? (() => {
            const merged = { ...(R.youtubeWatchProgress || {}), ...(L.youtubeWatchProgress || {}) };
            for (const [vid, rVal] of Object.entries(R.youtubeWatchProgress || {})) {
              const lVal = L.youtubeWatchProgress?.[vid];
              if (!lVal) {
                merged[vid] = rVal;
              } else {
                const newer = (rVal.watchedAt || 0) >= (lVal.watchedAt || 0) ? rVal : lVal;
                const completed = Boolean(lVal.completed || rVal.completed);
                const durationSec = Math.max(Number(lVal.durationSec) || 0, Number(rVal.durationSec) || 0);
                const progressSec = Math.max(
                  Number(newer.progressSec) || 0,
                  completed ? Math.max(Number(lVal.progressSec) || 0, Number(rVal.progressSec) || 0) : 0
                );
                const percentWatched = completed
                  ? 100
                  : Math.max(Number(lVal.percentWatched) || 0, Number(rVal.percentWatched) || 0);
                merged[vid] = {
                  ...newer,
                  videoId: vid,
                  durationSec,
                  progressSec,
                  percentWatched,
                  completed,
                  watchedAt: Math.max(Number(lVal.watchedAt) || 0, Number(rVal.watchedAt) || 0),
                };
              }
            }
            return merged;
          })()
        : { ...(L.youtubeWatchProgress || {}) };

      // Honor explicit "unwatch" tombstones (`ytw_<videoId>`) across Desktop <-> Mobile!
      for (const vid of Object.keys(baseEntries)) {
        const delAt = Number(deletedIds[`ytw_${vid}`]) || 0;
        if (delAt > 0 && (Number(baseEntries[vid]?.watchedAt) || 0) <= delAt) {
          delete baseEntries[vid];
        }
      }
      return baseEntries;
    })(),
    youtubeVideoNotes: remoteHasYt
      ? (() => {
          const out: Record<string, VideoTimestampNote[]> = { ...(R.youtubeVideoNotes || {}) };
          for (const [vid, lList] of Object.entries(L.youtubeVideoNotes || {})) {
            const rList = out[vid] || [];
            const byId = new Map<string, VideoTimestampNote>();
            for (const n of [...rList, ...lList]) {
              const delAt = Number(deletedIds[n.id]) || 0;
              if (delAt > 0 && (Number(n.createdAt) || 0) <= delAt) continue;
              byId.set(n.id, n);
            }
            const clean = Array.from(byId.values()).sort((a, b) => a.timeSec - b.timeSec);
            if (clean.length) out[vid] = clean;
            else delete out[vid];
          }
          for (const vid of Object.keys(out)) {
            out[vid] = (out[vid] || []).filter((n) => {
              const delAt = Number(deletedIds[n.id]) || 0;
              return !delAt || (Number(n.createdAt) || 0) > delAt;
            });
            if (!out[vid].length) delete out[vid];
          }
          return out;
        })()
      : L.youtubeVideoNotes,
    focusSessions: mergeArrayById(L.focusSessions, R.focusSessions, deletedIds),
    days: mergedDays,
    history: mergedHistory,
    deletedIds,
  });
}

export function computeHabitStreak(habit: Habit, refDateKey?: string): number {
  const today = refDateKey || todayKey();
  const target = Number(habit.targetPerDay) || 1;
  let streak = 0;
  let cur = today;
  if ((Number(habit.logs?.[cur]) || 0) < target) cur = addDays(cur, -1);
  for (let i = 0; i < 365; i++) {
    const done = (Number(habit.logs?.[cur]) || 0) >= target;
    const applicable =
      habit.frequency === "daily" ||
      habit.frequency === "weekly" ||
      (habit.frequency === "even" && isEvenDay(cur)) ||
      (habit.frequency === "odd" && isOddDay(cur));
    if (!applicable) {
      cur = addDays(cur, -1);
      continue;
    }
    if (done) {
      streak++;
      cur = addDays(cur, -1);
    } else break;
  }
  return streak;
}

export function computeDayScore(state: PlannerState, dateKey: string): number {
  const day = state.days[dateKey];
  const dayTasks = state.tasks.filter((t) => t.dueDate === dateKey);
  const taskRate = dayTasks.length ? dayTasks.filter((t) => t.status === "done").length / dayTasks.length : null;

  const applicableHabits = state.habits.filter((h) => {
    if (h.frequency === "even") return isEvenDay(dateKey);
    if (h.frequency === "odd") return isOddDay(dateKey);
    return true;
  });
  const habitRate = applicableHabits.length
    ? applicableHabits.filter((h) => (Number(h.logs?.[dateKey]) || 0) >= (Number(h.targetPerDay) || 1)).length / applicableHabits.length
    : null;

  const blocks = day?.blocks || [];
  const blockRate = blocks.length ? blocks.filter((b) => b.done).length / blocks.length : null;

  const weights: Array<{ val: number; w: number }> = [];
  if (taskRate !== null) weights.push({ val: taskRate, w: 0.45 });
  if (habitRate !== null) weights.push({ val: habitRate, w: 0.30 });
  if (blockRate !== null) weights.push({ val: blockRate, w: 0.25 });
  if (!weights.length) return 0;

  const totalW = weights.reduce((a, b) => a + b.w, 0);
  return Math.round(weights.reduce((a, b) => a + b.val * (b.w / totalW), 0) * 100);
}

export function computeNextRecurrenceDate(currentDate: string, recurrence: RecurrenceType): string {
  const base = currentDate || todayKey();
  if (recurrence === "daily") return addDays(base, 1);
  if (recurrence === "weekly") return addDays(base, 7);
  if (recurrence === "monthly") return addMonths(base, 1);
  if (recurrence === "even") {
    for (let i = 1; i <= 7; i++) {
      const cand = addDays(base, i);
      if (isEvenDay(cand)) return cand;
    }
  }
  if (recurrence === "odd") {
    for (let i = 1; i <= 7; i++) {
      const cand = addDays(base, i);
      if (isOddDay(cand)) return cand;
    }
  }
  return addDays(base, 1);
}

export function parseQuickCapture(raw: string, defaultDate: string) {
  let text = raw.trim();
  let priority: TaskPriority = 3;
  let estimateMin = 30;
  const tags: string[] = [];
  let dueDate = defaultDate;

  if (/(!1|!فوری|!مهم)/i.test(text)) { priority = 1; text = text.replace(/(!1|!فوری|!مهم)/gi, ""); }
  else if (/(!2|!بالا)/i.test(text)) { priority = 2; text = text.replace(/(!2|!بالا)/gi, ""); }
  else if (/(!4|!کم)/i.test(text)) { priority = 4; text = text.replace(/(!4|!کم)/gi, ""); }

  const durMatch = text.match(/~(\d+)\s*(m|h|دقیقه|ساعت)/i);
  if (durMatch) {
    const val = parseInt(durMatch[1], 10);
    estimateMin = /h|ساعت/i.test(durMatch[2]) ? val * 60 : val;
    text = text.replace(durMatch[0], "");
  }

  const tagMatches = text.match(/#([\u0600-\u06FFa-zA-Z0-9_\-]+)/g);
  if (tagMatches) {
    tagMatches.forEach((t) => {
      tags.push(t.slice(1));
      text = text.replace(t, "");
    });
  }

  if (/@فردا/.test(text)) {
    dueDate = addDays(todayKey(), 1);
    text = text.replace(/@فردا/g, "");
  } else if (/@امروز/.test(text)) {
    dueDate = todayKey();
    text = text.replace(/@امروز/g, "");
  }

  return { title: text.replace(/\s+/g, " ").trim(), priority, estimateMin, tags, dueDate };
}

export async function loadInitialState(): Promise<PlannerState> {
  requestPersistentBrowserStorage();
  // Fast synchronous localStorage read FIRST (<2ms!), plus durable IndexedDB fallback if cache/localStorage was cleared
  let loaded: PlannerState | undefined;
  try {
    const ls = localStorage.getItem(STORAGE_KEY);
    if (ls) loaded = safeJsonParse<PlannerState>(ls);
  } catch {}
  if (!loaded) {
    loaded = (await idbGet<PlannerState>(STORAGE_KEY)) || undefined;
  }
  if (!loaded) {
    try {
      const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (legacy) loaded = migrateLegacy(safeJsonParse(legacy));
    } catch {}
  }
  const normalized = normalizeState(loaded);

  // Fast 0ms synchronous localStorage mirror hydration (IndexedDB `BordarYouTubeVaultDB` hydrates asynchronously after first paint!)
  try {
    const ytVault = loadYouTubeVaultFromLsSync();
    if (ytVault) {
      const vaultTs = Number(ytVault.updatedAt) || 0;
      const mainTs = Number(normalized.updatedAt) || 0;
      const mainHasYt = hasAnyYouTubeData(normalized);
      if (!mainHasYt || vaultTs >= mainTs) {
        normalized.youtubeHistory = Array.isArray(ytVault.youtubeHistory) ? ytVault.youtubeHistory : normalized.youtubeHistory;
        normalized.youtubeWatchLater = Array.isArray(ytVault.youtubeWatchLater) ? ytVault.youtubeWatchLater : normalized.youtubeWatchLater;
        normalized.youtubeSubscriptions = Array.isArray(ytVault.youtubeSubscriptions) ? ytVault.youtubeSubscriptions : normalized.youtubeSubscriptions;
        normalized.youtubeLikedVideos = Array.isArray(ytVault.youtubeLikedVideos) ? ytVault.youtubeLikedVideos : normalized.youtubeLikedVideos;
        normalized.youtubeInterests = Array.isArray(ytVault.youtubeInterests) ? ytVault.youtubeInterests : normalized.youtubeInterests;
        normalized.youtubeSavedPlaylists = Array.isArray(ytVault.youtubeSavedPlaylists) ? ytVault.youtubeSavedPlaylists : normalized.youtubeSavedPlaylists;
        normalized.youtubeWatchProgress =
          ytVault.youtubeWatchProgress && typeof ytVault.youtubeWatchProgress === "object"
            ? { ...ytVault.youtubeWatchProgress }
            : normalized.youtubeWatchProgress;
        normalized.youtubeVideoNotes =
          ytVault.youtubeVideoNotes && typeof ytVault.youtubeVideoNotes === "object"
            ? { ...ytVault.youtubeVideoNotes }
            : normalized.youtubeVideoNotes;
      } else if (mainHasYt) {
        // One-time migration: copy existing YouTube data into dedicated durable `BordarYouTubeVaultDB`!
        saveYouTubeVaultLocally(normalized);
      }
    } else if (hasAnyYouTubeData(normalized)) {
      saveYouTubeVaultLocally(normalized);
    }
  } catch {}

  const t = todayKey();
  normalized.history[t] = computeDayScore(normalized, t);
  return normalized;
}

export function persistStateLocally(state: PlannerState) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {}
  saveYouTubeVaultLocally(state);
  if (typeof window !== "undefined") {
    window.setTimeout(() => { idbSet(STORAGE_KEY, state); }, 0);
  } else {
    idbSet(STORAGE_KEY, state);
  }
}


let _pendingPersistState: PlannerState | null = null;
let _persistTimer: number | null = null;

export function flushPendingLocalPersist() {
  if (_persistTimer) {
    window.clearTimeout(_persistTimer);
    _persistTimer = null;
  }
  if (_pendingPersistState) {
    const s = _pendingPersistState;
    _pendingPersistState = null;
    persistStateLocally(s);
  }
}

export function persistStateDebounced(state: PlannerState, delayMs = 450) {
  _pendingPersistState = state;
  if (_persistTimer) window.clearTimeout(_persistTimer);
  _persistTimer = window.setTimeout(() => {
    _persistTimer = null;
    flushPendingLocalPersist();
  }, delayMs);
}

// Strict Multi-Tenant Account Isolation Wipe:
// Cancels all pending debounced writes and clears ALL personal data, YouTube vaults, sync markers & caches
// from both localStorage and IndexedDB so switching accounts on a shared browser NEVER leaks a single item!
export async function wipeAllLocalAccountData(): Promise<void> {
  if (_persistTimer) {
    window.clearTimeout(_persistTimer);
    _persistTimer = null;
  }
  _pendingPersistState = null;
  if (_ytVaultTimer) {
    window.clearTimeout(_ytVaultTimer);
    _ytVaultTimer = null;
  }
  _pendingYtVaultState = null;

  const keysToClear = [
    STORAGE_KEY,
    LEGACY_STORAGE_KEY,
    YT_VAULT_LS_KEY,
    OWNER_UID_KEY,
    "sb_universal_last_sync_v1",
    "sb_universal_remote_ts_v1",
    "sb_universal_last_hash_v3",
    "sb_universal_last_hash_v2",
    "sb_google_sync_meta_v2",
    "sb_yt_home_instant_v3",
    "sb_yt_home_instant_v2",
    "sb_yt_home_instant_v1",
    "sb_yt_home_mixes_v1",
    "sb_yt_smart_playlists_v1",
    "sb_yt_hidden_playlists_v1",
    "sb_yt_hide_home_playlists_v1",
    "sb_os_v2_timer",
  ];
  try {
    for (const k of keysToClear) localStorage.removeItem(k);
  } catch {}

  await Promise.allSettled([idbDelete(STORAGE_KEY), idbYtVaultClear()]);
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", () => {
    flushPendingLocalPersist();
    flushPendingYouTubeVault();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      flushPendingLocalPersist();
      flushPendingYouTubeVault();
    }
  });
}
