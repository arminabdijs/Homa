import type { GoogleProfile, PlannerState, UniversalUser } from "../types/planner";
import { addDays, blockDurationMinutes, todayKey } from "./jalali";
import { getUniversalSession } from "./universalAuth";
import { getEffectiveProxyUrl } from "./youtube";

export type ArenaPeriod = "today" | "week" | "all";

export interface ArenaLeaderboardEntry {
  rank: number;
  uid: string;
  name: string;
  avatarColor: string;
  avatarUrl?: string;
  verified: boolean;
  minutes: number;
  sessions: number;
  tasksDone: number;
  streak: number;
  dailyGoalMin: number;
  bestDayMin: number;
  examTitle?: string;
  cheers: number;
  isStudyingNow: boolean;
  currentSubject?: string;
  updatedAt: number;
}

export interface ArenaLiveUser {
  uid: string;
  name: string;
  avatarColor: string;
  avatarUrl?: string;
  minutes: number;
  currentSubject: string;
  cheers: number;
  verified: boolean;
  updatedAt: number;
}

export interface ArenaLeaderboardResponse {
  ok: boolean;
  hasCloudKV: boolean;
  period: ArenaPeriod;
  totalParticipants: number;
  totalCommunityMinutes: number;
  studyingNow: ArenaLiveUser[];
  entries: ArenaLeaderboardEntry[];
  serverTime?: number;
}

export interface ArenaRankSnapshot {
  canonicalUid?: string;
  myRankToday: number;
  totalParticipantsToday: number;
  myRankWeek: number;
  studyingNowCount: number;
  syncedAt: number;
}

export interface LocalStudyMetrics {
  dayKey: string;
  weekKey: string;
  todayMinutes: number;
  todaySessions: number;
  todayTasksDone: number;
  weekMinutes: number;
  totalMinutes: number;
  totalSessions: number;
  streak: number;
}

const ARENA_RANK_CACHE_KEY = "sb_arena_rank_cache_v1";
const ARENA_LOCAL_UID_KEY = "sb_arena_local_uid_v1";
const ARENA_CANONICAL_UID_KEY = "sb_arena_canonical_uid_v1";

export function loadCachedArenaRank(): ArenaRankSnapshot | null {
  try {
    const raw = localStorage.getItem(ARENA_RANK_CACHE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as ArenaRankSnapshot;
    if (p && typeof p.myRankToday === "number") return p;
  } catch {}
  return null;
}

function saveCachedArenaRank(snap: ArenaRankSnapshot) {
  try {
    localStorage.setItem(ARENA_RANK_CACHE_KEY, JSON.stringify(snap));
    if (snap.canonicalUid) {
      localStorage.setItem(ARENA_CANONICAL_UID_KEY, snap.canonicalUid);
    }
  } catch {}
}

export function getIsoWeekKey(): string {
  const now = new Date();
  const d = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

export function getCompetitorIdentity(
  state: PlannerState,
  universalUser: UniversalUser | null,
  googleProfile: GoogleProfile | null
): {
  uid: string;
  name: string;
  accountEmail: string;
  avatarUrl: string;
  verified: boolean;
  isSignedIn: boolean;
  avatarColor: string;
  mergeFromUids: string[];
} {
  const mergeSet = new Set<string>();
  let localGuestUid = "";
  let cachedCanonical = "";
  try {
    localGuestUid = localStorage.getItem(ARENA_LOCAL_UID_KEY) || "";
    cachedCanonical = localStorage.getItem(ARENA_CANONICAL_UID_KEY) || "";
  } catch {}

  const accountEmail = (
    googleProfile?.email ||
    (universalUser?.identifier?.includes("@") ? universalUser.identifier : "") ||
    ""
  )
    .trim()
    .toLowerCase();

  const isSignedIn = Boolean(
    googleProfile?.email ||
    googleProfile?.sub ||
    universalUser?.mode === "cloud"
  );

  // Build deterministic single canonical UID across ALL devices (Phone, Tablet, Laptop)
  let uid = "";
  if (cachedCanonical.startsWith("ga_") && accountEmail) {
    uid = cachedCanonical;
  } else if (state.settings.arenaUid && (state.settings.arenaUid.startsWith("ga_") || state.settings.arenaUid.startsWith("u_"))) {
    uid = state.settings.arenaUid;
  } else if (universalUser?.mode === "cloud" && universalUser.uid) {
    uid = universalUser.uid;
  } else if (googleProfile?.sub) {
    uid = `g_${googleProfile.sub.slice(0, 20)}`;
  } else if (googleProfile?.email) {
    uid = `g_${googleProfile.email.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 20)}`;
  } else {
    if (!localGuestUid || localGuestUid.length < 6) {
      localGuestUid = `m_${(state.deviceId || Math.random().toString(36).slice(2)).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 22)}`;
      try { localStorage.setItem(ARENA_LOCAL_UID_KEY, localGuestUid); } catch {}
    }
    uid = localGuestUid;
  }

  // Collect any old/legacy UIDs from this device so the server merges & deletes duplicates!
  if (localGuestUid && localGuestUid !== uid) mergeSet.add(localGuestUid);
  if (googleProfile?.sub) {
    const legacySub = `g_${googleProfile.sub.slice(0, 20)}`;
    if (legacySub !== uid) mergeSet.add(legacySub);
  }
  if (googleProfile?.email) {
    const legacyEm = `g_${googleProfile.email.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 20)}`;
    if (legacyEm !== uid) mergeSet.add(legacyEm);
  }
  if (state.settings.arenaUid && state.settings.arenaUid !== uid) {
    mergeSet.add(state.settings.arenaUid);
  }

  const name =
    state.settings.displayName?.trim() ||
    googleProfile?.name?.trim() ||
    universalUser?.displayName?.trim() ||
    "کاربر بُردار";

  return {
    uid,
    name,
    accountEmail,
    avatarUrl: googleProfile?.picture || "",
    verified: isSignedIn,
    isSignedIn,
    avatarColor: state.settings.arenaAvatarColor || "#2563eb",
    mergeFromUids: Array.from(mergeSet),
  };
}

export function computeLocalStudyMetrics(state: PlannerState, refDayKey = todayKey()): LocalStudyMetrics {
  const focusByDay = new Map<string, { min: number; count: number }>();
  let totalFocusMin = 0;
  let totalSessions = 0;

  for (const s of state.focusSessions || []) {
    const mins = Math.max(0, Number(s.durationMin) || 0);
    if (mins <= 0) continue;
    totalFocusMin += mins;
    totalSessions += 1;
    const prev = focusByDay.get(s.date) || { min: 0, count: 0 };
    prev.min += mins;
    prev.count += 1;
    focusByDay.set(s.date, prev);
  }

  const effectiveDayMinutes = (dk: string): number => {
    const fMin = focusByDay.get(dk)?.min || 0;
    const dayObj = state.days?.[dk];
    let blockStudyMin = 0;
    if (dayObj?.blocks) {
      for (const b of dayObj.blocks) {
        if (b.done && (b.type === "deep" || b.type === "learning")) {
          blockStudyMin += blockDurationMinutes(b.start, b.end);
        }
      }
    }
    return Math.max(fMin, blockStudyMin);
  };

  const todayMinutes = Math.min(1440, effectiveDayMinutes(refDayKey));
  const todaySessions = focusByDay.get(refDayKey)?.count || 0;
  const todayTasksDone = (state.tasks || []).filter(
    (t) => t.status === "done" && (t.dueDate === refDayKey || (t.completedAt && Date.now() - t.completedAt < 24 * 3600 * 1000))
  ).length;

  let weekMinutes = 0;
  for (let i = 0; i < 7; i++) {
    weekMinutes += effectiveDayMinutes(addDays(refDayKey, -i));
  }

  let streak = 0;
  for (let i = 0; i < 365; i++) {
    const dk = addDays(refDayKey, -i);
    if (effectiveDayMinutes(dk) >= 15) streak += 1;
    else if (i === 0) continue;
    else break;
  }

  const allDayKeys = new Set<string>([...Object.keys(state.days || {}), ...focusByDay.keys()]);
  let combinedAllDays = 0;
  for (const dk of allDayKeys) combinedAllDays += effectiveDayMinutes(dk);

  return {
    dayKey: refDayKey,
    weekKey: getIsoWeekKey(),
    todayMinutes,
    todaySessions,
    todayTasksDone,
    weekMinutes,
    totalMinutes: Math.max(totalFocusMin, combinedAllDays),
    totalSessions,
    streak,
  };
}

const ARENA_LAST_SIG_KEY = "sb_arena_last_sig_v1";
const ARENA_LAST_AT_KEY = "sb_arena_last_sync_at_v1";
let lastAutoSyncAt = (() => { try { return Number(localStorage.getItem(ARENA_LAST_AT_KEY)) || 0; } catch { return 0; } })();
let lastArenaPayloadSig = (() => { try { return localStorage.getItem(ARENA_LAST_SIG_KEY) || ""; } catch { return ""; } })();

export async function syncArenaStats(
  state: PlannerState,
  universalUser: UniversalUser | null,
  googleProfile: GoogleProfile | null,
  opts: { status?: "studying" | "idle"; currentSubject?: string; force?: boolean; allowGuestZero?: boolean } = {}
): Promise<ArenaRankSnapshot | null> {
  const base = getEffectiveProxyUrl(state.settings.ytProxyUrl);
  if (!base || !navigator.onLine) return null;

  const identity = getCompetitorIdentity(state, universalUser, googleProfile);
  const metrics = computeLocalStudyMetrics(state);

  // Prevent unauthenticated 0-minute guest tabs from creating duplicate empty entries in the global league!
  if (!identity.isSignedIn && metrics.todayMinutes <= 0 && !opts.allowGuestZero && state.settings.arenaOptIn !== false) {
    return loadCachedArenaRank();
  }

  const now = Date.now();
  const rawMin = state.settings.cloudSyncIntervalMin;
  const intervalMin = rawMin === 0 || rawMin === 30 || rawMin === 60 || rawMin === 120 ? rawMin : 30;
  // Respect manual-only cloud sync mode for background Arena auto-syncs!
  if (!opts.force && intervalMin === 0) return loadCachedArenaRank();

  const payloadSig = JSON.stringify([
    identity.uid,
    identity.name,
    state.settings.arenaOptIn !== false,
    metrics.dayKey,
    metrics.todayMinutes,
    metrics.todaySessions,
    metrics.todayTasksDone,
    metrics.weekMinutes,
    metrics.totalMinutes,
    metrics.streak,
    opts.status || "idle",
    opts.currentSubject || "",
  ]);

  // Skip completely if nothing changed (protects Cloudflare KV's 3-key Arena write!)
  if (payloadSig === lastArenaPayloadSig && (!opts.force || now - lastAutoSyncAt < 10 * 60 * 1000)) {
    return loadCachedArenaRank();
  }
  const minIntervalMs = Math.max(30, intervalMin) * 60 * 1000;
  if (!opts.force && now - lastAutoSyncAt < minIntervalMs) return loadCachedArenaRank();
  lastAutoSyncAt = now;

  const session = getUniversalSession();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (session?.token && session.user.mode === "cloud") {
    headers["Authorization"] = `Bearer ${session.token}`;
  }

  const ctrl = new AbortController();
  const tid = window.setTimeout(() => ctrl.abort(), 6500);
  try {
    const res = await fetch(`${base}/api/arena/sync`, {
      method: "POST",
      headers,
      signal: ctrl.signal,
      body: JSON.stringify({
        uid: identity.uid,
        accountEmail: identity.accountEmail,
        mergeFromUids: identity.mergeFromUids,
        verified: identity.verified,
        name: identity.name,
        avatarColor: identity.avatarColor,
        avatarUrl: identity.avatarUrl,
        optIn: state.settings.arenaOptIn !== false,
        dailyGoalMin: state.settings.dailyStudyGoalMin || 240,
        examTitle: state.settings.examTitle || "",
        dayKey: metrics.dayKey,
        weekKey: metrics.weekKey,
        todayMinutes: metrics.todayMinutes,
        todaySessions: metrics.todaySessions,
        todayTasksDone: metrics.todayTasksDone,
        weekMinutes: metrics.weekMinutes,
        totalMinutes: metrics.totalMinutes,
        totalSessions: metrics.totalSessions,
        streak: metrics.streak,
        status: opts.status || "idle",
        currentSubject: opts.currentSubject || "",
      }),
    });
    if (!res.ok) return null;
    const d = (await res.json()) as Partial<ArenaRankSnapshot> & { ok?: boolean };
    if (d?.ok && typeof d.myRankToday === "number") {
      const snap: ArenaRankSnapshot = {
        canonicalUid: d.canonicalUid || identity.uid,
        myRankToday: d.myRankToday,
        totalParticipantsToday: d.totalParticipantsToday || 1,
        myRankWeek: d.myRankWeek || d.myRankToday,
        studyingNowCount: d.studyingNowCount || 0,
        syncedAt: d.syncedAt || Date.now(),
      };
      lastArenaPayloadSig = payloadSig;
      try {
        localStorage.setItem(ARENA_LAST_SIG_KEY, payloadSig);
        localStorage.setItem(ARENA_LAST_AT_KEY, String(Date.now()));
      } catch {}
      saveCachedArenaRank(snap);
      return snap;
    }
  } catch {
    return null;
  } finally {
    window.clearTimeout(tid);
  }
  return null;
}

export async function fetchArenaLeaderboard(
  period: ArenaPeriod,
  userProxyUrl?: string,
  dayKey = todayKey()
): Promise<ArenaLeaderboardResponse> {
  const base = getEffectiveProxyUrl(userProxyUrl);
  const empty: ArenaLeaderboardResponse = {
    ok: false,
    hasCloudKV: false,
    period,
    totalParticipants: 0,
    totalCommunityMinutes: 0,
    studyingNow: [],
    entries: [],
  };
  if (!base || !navigator.onLine) return empty;

  const qs = new URLSearchParams({ period, dayKey, weekKey: getIsoWeekKey() });
  const ctrl = new AbortController();
  const tid = window.setTimeout(() => ctrl.abort(), 7000);
  try {
    const res = await fetch(`${base}/api/arena/leaderboard?${qs.toString()}`, { signal: ctrl.signal });
    if (!res.ok) return empty;
    const d = (await res.json()) as Partial<ArenaLeaderboardResponse>;
    return {
      ok: Boolean(d.ok),
      hasCloudKV: d.hasCloudKV !== false,
      period,
      totalParticipants: Number(d.totalParticipants) || 0,
      totalCommunityMinutes: Number(d.totalCommunityMinutes) || 0,
      studyingNow: Array.isArray(d.studyingNow) ? d.studyingNow : [],
      entries: Array.isArray(d.entries) ? d.entries : [],
      serverTime: d.serverTime,
    };
  } catch {
    return empty;
  } finally {
    window.clearTimeout(tid);
  }
}

export async function sendArenaCheer(
  targetUid: string,
  userProxyUrl?: string,
  dayKey = todayKey()
): Promise<{ ok: boolean; cheers?: number }> {
  const base = getEffectiveProxyUrl(userProxyUrl);
  if (!base || !targetUid || !navigator.onLine) return { ok: false };
  try {
    const res = await fetch(`${base}/api/arena/cheer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetUid, dayKey }),
    });
    if (!res.ok) return { ok: false };
    const d = (await res.json()) as { ok?: boolean; cheers?: number };
    return { ok: Boolean(d.ok), cheers: d.cheers };
  } catch {
    return { ok: false };
  }
}

export function formatStudyHoursFa(totalMin: number, toFa: (v: string | number) => string): string {
  const safe = Math.max(0, Math.round(totalMin || 0));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h === 0) return `${toFa(m)} دقیقه`;
  if (m === 0) return `${toFa(h)} ساعت`;
  return `${toFa(h)} ساعت و ${toFa(m)} د`;
}
