import type { CloudSnapshot, PlannerState, SyncStatus, UniversalUser } from "../types/planner";
import { todayKey } from "./jalali";
import { mergeStates, normalizeState } from "./storage";
import { decryptPayload, encryptPayload, isEncryptedEnvelope, safeJsonParse, sha256Hex } from "./security";
import { getEffectiveProxyUrl } from "./youtube";
import { connectPlaybackRealtime, fetchRemotePlaybackHistory, importLegacyPlaybackProgress, type RemotePlaybackState } from "./playbackSync";

const SESSION_KEY = "sb_universal_session_v1";
const LOCAL_USERS_KEY = "sb_local_accounts_v1";
const LAST_SYNC_KEY = "sb_universal_last_sync_v1";

interface StoredSession {
  user: UniversalUser;
  token: string;
}

interface LocalAccountRecord {
  uid: string;
  identifier: string;
  displayName: string;
  passwordHash: string;
  createdAt: number;
}

export interface UniversalSyncCallbacks {
  getState: () => PlannerState;
  replaceState: (next: PlannerState, syncToCloud?: boolean) => void;
  onStatusChange: (status: SyncStatus, message: string, user: UniversalUser | null) => void;
  onToast: (message: string, type?: "default" | "warn" | "error") => void;
}

let cbs: UniversalSyncCallbacks | null = null;
let pushTimer: number | null = null;
let lastUploadedHash = "";
let cloudPassphrase = "";
let stopPlaybackRealtime: (() => void) | null = null;

function mergeRemotePlaybackState(remote: RemotePlaybackState) {
  if (!cbs || !remote.videoId) return;
  const current = cbs.getState();
  const previous = current.youtubeWatchProgress?.[remote.videoId];
  if (previous && Number(previous.watchedAt) >= Number(remote.updatedAt)) return;
  const nextProgress = { ...(current.youtubeWatchProgress || {}) };
  nextProgress[remote.videoId] = {
    videoId: remote.videoId,
    progressSec: Math.max(0, Math.floor(Number(remote.positionSec) || 0)),
    durationSec: Math.max(0, Math.floor(Number(remote.durationSec) || 0)),
    percentWatched: remote.completed ? 100 : Math.max(0, Math.min(100, Number(remote.percentWatched) || 0)),
    watchedAt: Number(remote.updatedAt) || Date.now(),
    completed: Boolean(remote.completed),
  };
  cbs.replaceState({ ...current, youtubeWatchProgress: nextProgress }, false);
}

async function syncDedicatedPlayback() {
  const currentSession = getUniversalSession();
  if (!cbs || !currentSession || currentSession.user.mode !== "cloud" || !currentSession.token || !navigator.onLine) return;
  try {
    const localState = cbs.getState();
    const legacyItems = Object.values(localState.youtubeWatchProgress || {})
      .filter((item) => item && /^[a-zA-Z0-9_-]{11}$/.test(item.videoId))
      .sort((a, b) => (b.watchedAt || 0) - (a.watchedAt || 0))
      .slice(0, 500)
      .map((item) => ({
        videoId: item.videoId,
        progressSec: item.progressSec,
        durationSec: item.durationSec,
        completed: item.completed,
        watchedAt: item.watchedAt,
      }));
    if (legacyItems.length) await importLegacyPlaybackProgress(legacyItems);
    const remoteItems = await fetchRemotePlaybackHistory();
    if (!remoteItems.length) return;
    for (const item of remoteItems) mergeRemotePlaybackState(item);
  } catch {
    // Dedicated sync is additive; existing cloud sync remains available if this service is offline.
  }
}

function startPlaybackRealtime() {
  stopPlaybackRealtime?.();
  stopPlaybackRealtime = null;
  const currentSession = getUniversalSession();
  if (!currentSession || currentSession.user.mode !== "cloud" || !currentSession.token) return;
  stopPlaybackRealtime = connectPlaybackRealtime(mergeRemotePlaybackState);
}


export function setUniversalPassphrase(pass: string) {
  cloudPassphrase = pass.trim();
  lastUploadedHash = "";
}

export function getUniversalSession(): StoredSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = safeJsonParse<StoredSession>(raw);
    if (!parsed?.user?.uid) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function getUniversalUser(): UniversalUser | null {
  return getUniversalSession()?.user || null;
}

export function getUniversalLastSync(): number | null {
  try {
    const raw = localStorage.getItem(LAST_SYNC_KEY);
    return raw ? Number(raw) || null : null;
  } catch {
    return null;
  }
}

function saveSession(session: StoredSession | null) {
  if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  else localStorage.removeItem(SESSION_KEY);
}

function getApiBase(): string {
  const userProxy = cbs?.getState()?.settings?.ytProxyUrl;
  return getEffectiveProxyUrl(userProxy);
}

function emit(status: SyncStatus, message: string) {
  cbs?.onStatusChange(status, message, getUniversalUser());
}

function loadLocalAccounts(): Record<string, LocalAccountRecord> {
  try {
    const raw = localStorage.getItem(LOCAL_USERS_KEY);
    return raw ? safeJsonParse<Record<string, LocalAccountRecord>>(raw) : {};
  } catch {
    return {};
  }
}

function saveLocalAccounts(map: Record<string, LocalAccountRecord>) {
  try {
    localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(map));
  } catch {}
}

async function fetchJsonWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 6000) {
  const ctrl = new AbortController();
  const id = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    const data = await res.json().catch(() => ({}));
    return { res, data };
  } finally {
    window.clearTimeout(id);
  }
}

export async function checkUniversalCloudReady(): Promise<boolean> {
  const base = getApiBase();
  if (!base || !navigator.onLine) return false;
  try {
    const { res, data } = await fetchJsonWithTimeout(`${base}/health`, {}, 3500);
    return Boolean(res.ok && data?.hasCloudKV);
  } catch {
    return false;
  }
}

/**
 * Registers a universal account accessible from ANY country & ANY IP without VPN.
 * Uses Cloudflare Worker KV Cloud Sync if `SB_KV` is bound, or seamlessly falls back to instant local account!
 */
export async function registerUniversalAccount(input: {
  identifier: string;
  password: string;
  displayName?: string;
}): Promise<{ ok: boolean; user?: UniversalUser; message: string }> {
  const identifier = input.identifier.trim().toLowerCase().replace(/\s+/g, "");
  const password = input.password;
  const displayName = (input.displayName || "").trim() || identifier.split("@")[0];

  if (identifier.length < 3) {
    return { ok: false, message: "نام کاربری یا ایمیل باید حداقل ۳ کاراکتر باشد." };
  }
  if (password.length < 6) {
    return { ok: false, message: "رمز عبور باید حداقل ۶ کاراکتر باشد." };
  }

  const base = getApiBase();
  if (base && navigator.onLine) {
    try {
      const { res, data } = await fetchJsonWithTimeout(`${base}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier, password, displayName }),
      });

      if (res.ok && data?.token && data?.user) {
        const user: UniversalUser = { ...data.user, mode: "cloud" };
        saveSession({ user, token: data.token });
        emit("synced", "همگام‌سازی ابری سراسری فعال");
        await pushUniversalCloudNow(true);
        await syncDedicatedPlayback();
        startPlaybackRealtime();
        cbs?.onToast(`خوش آمدید ${user.displayName}! حساب ابری شما ساخته شد.`);
        return { ok: true, user, message: "حساب ابری شما با موفقیت ساخته شد." };
      }

      // Real validation/conflict errors from server (e.g. USER_EXISTS)
      if (res.status === 400 || res.status === 409) {
        return { ok: false, message: data?.message || "خطا در ثبت‌نام." };
      }
      // If 503 KV_NOT_BOUND or network issue -> fall through seamlessly to instant local account!
    } catch {}
  }

  // Seamless Local Account Fallback (zero blockers even offline or before KV binding!)
  const accounts = loadLocalAccounts();
  if (accounts[identifier]) {
    return { ok: false, message: "این نام کاربری روی این دستگاه قبلاً ثبت شده است؛ از تب «ورود» وارد شوید." };
  }
  const passwordHash = await sha256Hex(`sb_local_v1:${identifier}:${password}`);
  const uid = `loc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  accounts[identifier] = { uid, identifier, displayName, passwordHash, createdAt: Date.now() };
  saveLocalAccounts(accounts);

  const user: UniversalUser = { uid, identifier, displayName, mode: "local" };
  saveSession({ user, token: "" });
  emit("synced", "حساب فعال (ذخیره روی دستگاه)");
  cbs?.onToast(`خوش آمدید ${displayName}! تمام امکانات برای شما فعال شد.`);
  return { ok: true, user, message: "حساب شما ساخته شد." };
}

export async function loginUniversalAccount(input: {
  identifier: string;
  password: string;
}): Promise<{ ok: boolean; user?: UniversalUser; message: string }> {
  const identifier = input.identifier.trim().toLowerCase().replace(/\s+/g, "");
  const password = input.password;
  if (!identifier || !password) {
    return { ok: false, message: "نام کاربری/ایمیل و رمز عبور را وارد کنید." };
  }

  const base = getApiBase();
  if (base && navigator.onLine) {
    try {
      const { res, data } = await fetchJsonWithTimeout(`${base}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier, password }),
      });

      if (res.ok && data?.token && data?.user) {
        const user: UniversalUser = { ...data.user, mode: "cloud" };
        saveSession({ user, token: data.token });
        await pullUniversalCloud(true, true);
        await syncDedicatedPlayback();
        startPlaybackRealtime();
        cbs?.onToast(`خوش آمدید ${user.displayName}! اطلاعات شما همگام‌سازی شد.`);
        return { ok: true, user, message: "ورود با موفقیت انجام شد." };
      }

      if (res.status === 401 || res.status === 400) {
        return { ok: false, message: data?.message || "نام کاربری یا رمز عبور اشتباه است." };
      }
    } catch {}
  }

  // Local account verification fallback
  const accounts = loadLocalAccounts();
  const rec = accounts[identifier];
  if (!rec) {
    return { ok: false, message: "حسابی با این مشخصات پیدا نشد. لطفاً ابتدا ثبت‌نام کنید." };
  }
  const passwordHash = await sha256Hex(`sb_local_v1:${identifier}:${password}`);
  if (passwordHash !== rec.passwordHash) {
    return { ok: false, message: "رمز عبور اشتباه است." };
  }

  const user: UniversalUser = { uid: rec.uid, identifier: rec.identifier, displayName: rec.displayName, mode: "local" };
  saveSession({ user, token: "" });
  emit("synced", "حساب فعال (ذخیره روی دستگاه)");
  cbs?.onToast(`خوش آمدید ${user.displayName}!`);
  return { ok: true, user, message: "ورود انجام شد." };
}

export async function bridgeGoogleIdTokenToCloud(
  credential: string
): Promise<{ ok: boolean; user?: UniversalUser; profile?: { sub?: string; name: string; email: string; picture?: string } }> {
  const base = getApiBase();
  if (!base || !credential || !navigator.onLine) return { ok: false };
  try {
    const { res, data } = await fetchJsonWithTimeout(`${base}/api/auth/google`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ credential }),
    });
    if (res.ok && data?.token && data?.user) {
      const user: UniversalUser = {
        uid: data.user.uid,
        identifier: data.user.identifier || "",
        displayName: data.user.displayName || "کاربر مدار",
        mode: "cloud",
      };
      const profile = {
        sub: data.user.uid,
        name: user.displayName,
        email: user.identifier,
        picture: data.user.picture || "",
      };
      saveSession({ user, token: data.token });
      await pullUniversalCloud(true, false);
      await syncDedicatedPlayback();
      startPlaybackRealtime();
      return { ok: true, user, profile };
    }
  } catch {}
  return { ok: false };
}

export async function bridgeGoogleToUniversalCloud(
  accessToken: string,
  profile: { sub?: string; name: string; email: string; picture?: string } | null
): Promise<{ ok: boolean; user?: UniversalUser }> {
  const base = getApiBase();
  if (!base || !accessToken || !navigator.onLine) return { ok: false };
  try {
    const { res, data } = await fetchJsonWithTimeout(`${base}/api/auth/google`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accessToken }),
    });
    if (res.ok && data?.token && data?.user) {
      const user: UniversalUser = {
        uid: data.user.uid,
        identifier: data.user.identifier || profile?.email || "",
        displayName: data.user.displayName || profile?.name || "کاربر مدار",
        mode: "cloud",
      };
      saveSession({ user, token: data.token });
      await pullUniversalCloud(true, false);
      await syncDedicatedPlayback();
      startPlaybackRealtime();
      return { ok: true, user };
    }
  } catch {}
  return { ok: false };
}

export function logoutUniversalAccount(silent = false) {
  stopPlaybackRealtime?.();
  stopPlaybackRealtime = null;
  saveSession(null);
  lastUploadedHash = "";
  emit("disconnected", "ذخیره روی این دستگاه");
  if (!silent) {
    cbs?.onToast("از حساب کاربری خارج شدید. اطلاعات محلی همچنان محفوظ هستند.");
  }
}

export async function pushUniversalCloudNow(force = false) {
  const session = getUniversalSession();
  if (!cbs || !session || session.user.mode !== "cloud" || !session.token) return;
  const base = getApiBase();
  if (!base || !navigator.onLine) {
    emit("offline", "آفلاین — در صف همگام‌سازی");
    return;
  }

  try {
    const state = cbs.getState();
    const contentHash = await sha256Hex(JSON.stringify({ ...state, updatedAt: 0 }));
    if (!force && contentHash === lastUploadedHash) {
      emit("synced", "همگام‌سازی ابری سراسری فعال");
      return;
    }

    emit("syncing", "در حال ذخیره ابری...");
    const statePayload = cloudPassphrase
      ? await encryptPayload(JSON.stringify(state), cloudPassphrase)
      : state;

    const { res, data } = await fetchJsonWithTimeout(`${base}/api/cloud/state`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.token}`,
      },
      body: JSON.stringify({ state: statePayload, dayTag: todayKey().replaceAll("/", "-") }),
    });

    if (res.status === 401) {
      emit("disconnected", "نشست منقضی شد؛ مجدداً وارد شوید");
      return;
    }
    if (!res.ok) throw new Error(data?.message || "خطا در ذخیره ابری");

    lastUploadedHash = contentHash;
    localStorage.setItem(LAST_SYNC_KEY, String(Date.now()));
    emit("synced", "همگام‌سازی ابری سراسری فعال");
  } catch (err) {
    emit("error", err instanceof Error ? err.message : "خطا در همگام‌سازی ابری");
  }
}

export function scheduleUniversalPush() {
  const session = getUniversalSession();
  if (!session || session.user.mode !== "cloud") return;
  if (pushTimer) window.clearTimeout(pushTimer);
  if (!navigator.onLine) {
    emit("offline", "آفلاین — ذخیره محلی شد");
    return;
  }
  emit("syncing", "در حال ذخیره...");
  pushTimer = window.setTimeout(() => { pushUniversalCloudNow(false); }, 1600);
}

export async function pullUniversalCloud(isSignIn = false, userInitiated = false) {
  const session = getUniversalSession();
  if (!cbs || !session || session.user.mode !== "cloud" || !session.token) return;
  const base = getApiBase();
  if (!base || !navigator.onLine) {
    emit("offline", "آفلاین — ذخیره محلی");
    return;
  }

  try {
    emit("syncing", "همگام‌سازی با ابر...");
    const { res, data } = await fetchJsonWithTimeout(`${base}/api/cloud/state`, {
      headers: { Authorization: `Bearer ${session.token}` },
    });
    if (res.status === 401) {
      emit("disconnected", "نشست منقضی شد؛ دوباره وارد شوید");
      return;
    }
    if (!res.ok) throw new Error(data?.message || "خطا در دریافت اطلاعات ابری");

    if (!data?.state) {
      await pushUniversalCloudNow(true);
      if (userInitiated) cbs.onToast("همگام‌سازی اولیه با ابر انجام شد.");
      return;
    }

    let remoteRaw = data.state;
    if (isEncryptedEnvelope(remoteRaw)) {
      if (!cloudPassphrase) {
        throw new Error("اطلاعات ابری با رمزعبور شخصی قفل شده‌اند. رمز خود را در بخش حریم خصوصی وارد کنید.");
      }
      const plain = await decryptPayload(remoteRaw, cloudPassphrase);
      remoteRaw = safeJsonParse<PlannerState>(plain);
    }

    const remote = normalizeState(remoteRaw);
    const local = cbs.getState();
    const remoteTs = Number(remote.updatedAt) || 0;
    const localTs = Number(local.updatedAt) || 0;

    const merged = mergeStates(local, remote);
    if (isSignIn) {
      merged.settings.onboarded = true;
      cbs.replaceState(merged, false);
      await pushUniversalCloudNow(true);
      return;
    }

    const localHash = await sha256Hex(JSON.stringify({ ...local, updatedAt: 0 }));
    const mergedHash = await sha256Hex(JSON.stringify({ ...merged, updatedAt: 0 }));
    const remoteHash = await sha256Hex(JSON.stringify({ ...remote, updatedAt: 0 }));

    if (mergedHash !== localHash) {
      cbs.replaceState({ ...merged, selectedDate: local.selectedDate || todayKey() }, false);
    }
    if (mergedHash !== remoteHash || localTs > remoteTs) {
      await pushUniversalCloudNow(true);
      if (userInitiated) cbs.onToast("همه ویدیوها و اطلاعات بین دستگاه‌ها همگام‌سازی شدند.");
    } else {
      lastUploadedHash = mergedHash;
      localStorage.setItem(LAST_SYNC_KEY, String(Date.now()));
      emit("synced", "همگام‌سازی ابری فعال");
      if (userInitiated) cbs.onToast("اطلاعات شما کاملاً همگام است.");
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "خطا در همگام‌سازی ابری";
    emit("error", msg);
    if (userInitiated) cbs.onToast(msg, "error");
  }
}

export async function listUniversalSnapshots(): Promise<CloudSnapshot[]> {
  const session = getUniversalSession();
  const base = getApiBase();
  if (!session || session.user.mode !== "cloud" || !session.token || !base) return [];
  try {
    const { res, data } = await fetchJsonWithTimeout(`${base}/api/cloud/snapshots`, {
      headers: { Authorization: `Bearer ${session.token}` },
    });
    if (!res.ok) return [];
    return Array.isArray(data?.snapshots) ? data.snapshots : [];
  } catch {
    return [];
  }
}

export async function restoreUniversalSnapshot(snapId: string) {
  const session = getUniversalSession();
  const base = getApiBase();
  if (!cbs || !session || session.user.mode !== "cloud" || !session.token || !base) return;
  try {
    const { res, data } = await fetchJsonWithTimeout(
      `${base}/api/cloud/snapshots/${encodeURIComponent(snapId)}`,
      { headers: { Authorization: `Bearer ${session.token}` } }
    );
    if (!res.ok || !data?.state) throw new Error("بازیابی این نسخه ممکن نشد.");
    let raw = data.state;
    if (isEncryptedEnvelope(raw)) {
      if (!cloudPassphrase) throw new Error("ابتدا رمزعبور رمزنگاری شخصی را وارد کنید.");
      raw = safeJsonParse<PlannerState>(await decryptPayload(raw, cloudPassphrase));
    }
    cbs.replaceState(normalizeState(raw), true);
    cbs.onToast("نسخه پشتیبان انتخاب‌شده بازیابی شد.");
  } catch (err) {
    cbs.onToast(err instanceof Error ? err.message : "خطا در بازیابی بکاپ", "error");
  }
}

export function initUniversalAuth(callbacks: UniversalSyncCallbacks) {
  cbs = callbacks;
  const user = getUniversalUser();
  if (user) {
    emit(
      navigator.onLine ? "synced" : "offline",
      user.mode === "cloud"
        ? navigator.onLine
          ? "همگام‌سازی ابری سراسری فعال"
          : "آفلاین — ذخیره محلی"
        : "حساب فعال (ذخیره روی دستگاه)"
    );
    if (user.mode === "cloud" && navigator.onLine) {
      startPlaybackRealtime();
      pullUniversalCloud(false, false).then(() => syncDedicatedPlayback());
    }
  }
  let lastVisPullAt = 0;
  window.addEventListener("online", () => {
    if (getUniversalUser()?.mode === "cloud") {
      startPlaybackRealtime();
      pullUniversalCloud(false, false).then(() => syncDedicatedPlayback());
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      const sess = getUniversalSession();
      const base = getApiBase();
      if (pushTimer && sess && sess.user.mode === "cloud" && sess.token && base && cbs && navigator.onLine && !cloudPassphrase) {
        window.clearTimeout(pushTimer);
        pushTimer = null;
        try {
          const st = cbs.getState();
          fetch(`${base}/api/cloud/state`, {
            method: "PUT",
            keepalive: true,
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${sess.token}` },
            body: JSON.stringify({ state: st, dayTag: todayKey().replaceAll("/", "-") }),
          }).catch(() => {});
        } catch {}
      }
    } else if (document.visibilityState === "visible") {
      const now = Date.now();
      if (getUniversalUser()?.mode === "cloud" && navigator.onLine) {
        startPlaybackRealtime();
        if (now - lastVisPullAt > 45000) {
          lastVisPullAt = now;
          pullUniversalCloud(false, false).then(() => syncDedicatedPlayback());
        }
      }
    }
  });
}
