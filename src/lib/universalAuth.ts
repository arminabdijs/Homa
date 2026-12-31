import type { CloudSnapshot, PlannerState, SyncStatus, UniversalUser } from "../types/planner";
import { todayKey } from "./jalali";
import { getLocalOwnerUid, mergeStates, normalizeState, prepareStateForCloud, setLocalOwnerUid } from "./storage";
import { decryptPayload, encryptPayload, isEncryptedEnvelope, safeJsonParse, sha256Hex } from "./security";
import { getEffectiveProxyUrl } from "./ytConfig";

const SESSION_KEY = "sb_universal_session_v1";
const LOCAL_USERS_KEY = "sb_local_accounts_v1";
const LAST_SYNC_KEY = "sb_universal_last_sync_v1";
const LAST_REMOTE_TS_KEY = "sb_universal_remote_ts_v1";
const LAST_HASH_KEY = "sb_universal_last_hash_v3";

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
  resetLocalForAccountSwitch?: (nextUid: string) => Promise<void>;
  onStatusChange: (status: SyncStatus, message: string, user: UniversalUser | null) => void;
  onToast: (message: string, type?: "default" | "warn" | "error") => void;
}

let cbs: UniversalSyncCallbacks | null = null;
let pushTimer: number | null = null;
let lastUploadedHash = (() => { try { return localStorage.getItem(LAST_HASH_KEY) || ""; } catch { return ""; } })();
let cloudPassphrase = "";
let inFlightPush = false;
let pendingPushAfterCurrent = false;
let inFlightPull: Promise<void> | null = null;
let lastAutoPushAt = 0;
let lastLightPullAt = 0;
let hasPendingLocalChanges = false;
let kvQuotaBlockedUntil = 0;

async function compressGzipIfSupported(text: string): Promise<Uint8Array | null> {
  if (typeof CompressionStream === "undefined" || text.length < 1024) return null;
  try {
    const cs = new CompressionStream("gzip");
    const stream = new Blob([text]).stream().pipeThrough(cs);
    const ab = await new Response(stream).arrayBuffer();
    const bytes = new Uint8Array(ab);
    return bytes.byteLength > 0 && bytes.byteLength < text.length ? bytes : null;
  } catch {
    return null;
  }
}

function getCloudSyncIntervalMin(): number {
  const raw = cbs?.getState()?.settings?.cloudSyncIntervalMin;
  if (raw === 0 || raw === 5 || raw === 15 || raw === 30 || raw === 60 || raw === 120) return raw;
  return 15;
}

function getCloudSyncIntervalMs(): number {
  const min = getCloudSyncIntervalMin();
  return min > 0 ? min * 60 * 1000 : 0;
}

function formatIntervalFa(min: number): string {
  if (min === 0) return "فقط دستی";
  if (min === 60) return "هر ۱ ساعت";
  if (min === 120) return "هر ۲ ساعت";
  return `هر ${min} دقیقه`;
}

export function rescheduleUniversalSyncInterval(nextIntervalMin?: number) {
  if (pushTimer) {
    window.clearTimeout(pushTimer);
    pushTimer = null;
  }
  const min = typeof nextIntervalMin === "number" ? nextIntervalMin : getCloudSyncIntervalMin();
  const sess = getUniversalSession();
  if (!sess || sess.user.mode !== "cloud") return;
  if (min === 0) {
    emit("synced", "حالت ذخیره ابری دستی (بدون مصرف سهمیه خودکار)");
    return;
  }
  emit("synced", `همگام‌سازی خودکار (${formatIntervalFa(min)} در صورت تغییر)`);
  scheduleUniversalPush();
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

// Strict Multi-Tenant Guard: if local browser data belonged to a DIFFERENT account (`prevOwner !== nextUid`),
// wipe ALL previous account data before adopting the new session so Account A NEVER leaks into Account B!
async function isolateIfSwitchingAccount(nextUid: string): Promise<boolean> {
  const prevOwner = getLocalOwnerUid();
  if (prevOwner && prevOwner !== nextUid) {
    if (pushTimer) {
      window.clearTimeout(pushTimer);
      pushTimer = null;
    }
    lastUploadedHash = "";
    hasPendingLocalChanges = false;
    setLastRemoteTs(0);
    try {
      localStorage.removeItem(LAST_HASH_KEY);
      localStorage.removeItem(LAST_SYNC_KEY);
      localStorage.removeItem(LAST_REMOTE_TS_KEY);
    } catch {}
    if (cbs?.resetLocalForAccountSwitch) {
      await cbs.resetLocalForAccountSwitch(nextUid);
    }
    setLocalOwnerUid(nextUid);
    return true;
  }
  setLocalOwnerUid(nextUid);
  return false;
}

export async function flushUniversalCloudBeforeLogout(): Promise<void> {
  if (!hasPendingLocalChanges) return;
  const session = getUniversalSession();
  if (!session || session.user.mode !== "cloud" || !session.token || !navigator.onLine) return;
  if (pushTimer) {
    window.clearTimeout(pushTimer);
    pushTimer = null;
  }
  try {
    await Promise.race([
      pushUniversalCloudNow(true),
      new Promise<void>((resolve) => window.setTimeout(resolve, 3500)),
    ]);
  } catch {}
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

function formatCloudError(err: unknown, fallback = "خطا در همگام‌سازی ابری"): string {
  const raw = err instanceof Error ? err.message : String(err || "");
  if (!raw || /abort|timeout|timed out|failed to fetch|networkerror/i.test(raw)) {
    return "زمان اتصال به سرور ابری طولانی شد؛ اتصال اینترنت را بررسی کرده و دوباره تلاش کنید.";
  }
  return raw;
}

function getLastRemoteTs(): number {
  try {
    return Number(localStorage.getItem(LAST_REMOTE_TS_KEY) || "0") || 0;
  } catch {
    return 0;
  }
}

function setLastRemoteTs(ts: number) {
  try {
    if (ts > 0) localStorage.setItem(LAST_REMOTE_TS_KEY, String(ts));
  } catch {}
}

async function fetchJsonWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 18000, retries = 1) {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const id = window.setTimeout(() => ctrl.abort("timeout"), timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: ctrl.signal });
      const data = await res.json().catch(() => ({}));
      // NEVER retry 4xx (including 429 KV quota) or explicit KV errors!
      if (res.status >= 500 && res.status !== 503 && attempt < retries) {
        lastErr = new Error(data?.message || data?.error || `خطای سرور (${res.status})`);
        continue;
      }
      return { res, data };
    } catch (err) {
      lastErr = err;
      if (attempt < retries && navigator.onLine) {
        await new Promise((r) => window.setTimeout(r, 350));
        continue;
      }
      throw new Error(formatCloudError(err));
    } finally {
      window.clearTimeout(id);
    }
  }
  throw new Error(formatCloudError(lastErr));
}

export async function checkUniversalCloudReady(): Promise<boolean> {
  const base = getApiBase();
  if (!base || !navigator.onLine) return false;
  try {
    const { res, data } = await fetchJsonWithTimeout(`${base}/health`, {}, 6000, 0);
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
        await isolateIfSwitchingAccount(user.uid);
        saveSession({ user, token: data.token });
        emit("synced", "همگام‌سازی ابری سراسری فعال");
        await pushUniversalCloudNow(true);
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
  await isolateIfSwitchingAccount(user.uid);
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
        await isolateIfSwitchingAccount(user.uid);
        saveSession({ user, token: data.token });
        await pullUniversalCloud(true, true);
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
  await isolateIfSwitchingAccount(user.uid);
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
        displayName: data.user.displayName || "کاربر هَما",
        mode: "cloud",
      };
      const profile = {
        sub: data.user.uid,
        name: user.displayName,
        email: user.identifier,
        picture: data.user.picture || "",
      };
      await isolateIfSwitchingAccount(user.uid);
      saveSession({ user, token: data.token });
      await pullUniversalCloud(true, false);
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
        displayName: data.user.displayName || profile?.name || "کاربر هَما",
        mode: "cloud",
      };
      await isolateIfSwitchingAccount(user.uid);
      saveSession({ user, token: data.token });
      await pullUniversalCloud(true, false);
      return { ok: true, user };
    }
  } catch {}
  return { ok: false };
}

export function logoutUniversalAccount(silent = false) {
  if (pushTimer) {
    window.clearTimeout(pushTimer);
    pushTimer = null;
  }
  saveSession(null);
  lastUploadedHash = "";
  hasPendingLocalChanges = false;
  lastAutoPushAt = 0;
  lastLightPullAt = 0;
  setLastRemoteTs(0);
  try {
    localStorage.removeItem(LAST_HASH_KEY);
    localStorage.removeItem(LAST_SYNC_KEY);
    localStorage.removeItem(LAST_REMOTE_TS_KEY);
  } catch {}
  emit("disconnected", "ذخیره روی این دستگاه");
  if (!silent) {
    cbs?.onToast("از حساب کاربری خارج شدید.");
  }
}

export async function pushUniversalCloudNow(force = false, precomputedHash = "", useKeepalive = false) {
  const session = getUniversalSession();
  if (!cbs || !session || session.user.mode !== "cloud" || !session.token) return;
  const base = getApiBase();
  if (!base || !navigator.onLine) {
    emit("offline", "آفلاین — در صف همگام‌سازی");
    return;
  }
  if (!force && Date.now() < kvQuotaBlockedUntil) return;
  if (!force && getCloudSyncIntervalMs() === 0) return;
  if (inFlightPush) {
    pendingPushAfterCurrent = true;
    return;
  }

  inFlightPush = true;
  try {
    const cloudState = prepareStateForCloud(cbs.getState());
    const stateJsonForHash = precomputedHash ? "" : JSON.stringify({ ...cloudState, updatedAt: 0 });
    const contentHash = precomputedHash || (await sha256Hex(stateJsonForHash));
    if (!force && contentHash === lastUploadedHash) {
      hasPendingLocalChanges = false;
      emit("synced", "همگام‌سازی ابری فعال");
      return;
    }

    emit("syncing", "در حال ذخیره فشرده ابری...");
    const statePayload = cloudPassphrase
      ? await encryptPayload(JSON.stringify(cloudState), cloudPassphrase)
      : cloudState;

    const rawBody = JSON.stringify({ state: statePayload, dayTag: todayKey().replaceAll("/", "-") });
    const gzipped = await compressGzipIfSupported(rawBody);
    const bodyToSend: BodyInit = gzipped ? new Blob([gzipped as unknown as BlobPart], { type: "application/octet-stream" }) : rawBody;
    const payloadBytes = gzipped ? gzipped.byteLength : rawBody.length;
    const headers: Record<string, string> = {
      "Content-Type": gzipped ? "application/octet-stream" : "application/json",
      Authorization: `Bearer ${session.token}`,
    };

    const { res, data } = await fetchJsonWithTimeout(
      `${base}/api/cloud/state`,
      {
        method: "PUT",
        headers,
        body: bodyToSend,
        ...(useKeepalive && payloadBytes <= 60000 ? { keepalive: true } : {}),
      },
      20000,
      force && !useKeepalive ? 1 : 0
    );

    if (res.status === 401) {
      emit("disconnected", "نشست منقضی شد؛ مجدداً وارد شوید");
      return;
    }
    if (res.status === 429) {
      kvQuotaBlockedUntil = Date.now() + 10 * 60 * 1000;
      throw new Error(
        data?.message ||
          "سقف نوشتن موقت فضای ابری پر شده است؛ اطلاعات روی دستگاه شما کاملاً محفوظ‌اند و پس از مدتی همگام می‌شوند."
      );
    }
    if (!res.ok) {
      throw new Error(data?.message || data?.error || `خطا در ذخیره ابری (کد ${res.status})`);
    }

    lastUploadedHash = contentHash;
    hasPendingLocalChanges = false;
    try { localStorage.setItem(LAST_HASH_KEY, contentHash); } catch {}
    lastAutoPushAt = Date.now();
    kvQuotaBlockedUntil = 0;
    const srvTs = Number(data?.updatedAt || data?.syncedAt) || Date.now();
    setLastRemoteTs(srvTs);
    localStorage.setItem(LAST_SYNC_KEY, String(Date.now()));
    emit("synced", "همگام‌سازی ابری فعال");
  } catch (err) {
    emit("error", formatCloudError(err));
  } finally {
    inFlightPush = false;
    if (pendingPushAfterCurrent) {
      pendingPushAfterCurrent = false;
      scheduleUniversalPush();
    }
  }
}

export function scheduleUniversalPush() {
  hasPendingLocalChanges = true;
  const session = getUniversalSession();
  if (!session || session.user.mode !== "cloud") return;
  if (Date.now() < kvQuotaBlockedUntil) return;
  if (!navigator.onLine) {
    emit("offline", "آفلاین — ذخیره محلی شد");
    return;
  }
  const intervalMin = getCloudSyncIntervalMin();
  const intervalMs = intervalMin * 60 * 1000;
  if (intervalMs <= 0) {
    if (pushTimer) {
      window.clearTimeout(pushTimer);
      pushTimer = null;
    }
    emit("synced", "ذخیره محلی شد (همگام‌سازی ابری دستی)");
    return;
  }
  // Keep an existing timer running so 100+ clicks/watched videos coalesce into ONE single compressed KV write!
  if (pushTimer) return;
  const lastWriteAt = Math.max(lastAutoPushAt, getUniversalLastSync() || 0);
  const elapsed = lastWriteAt > 0 ? Date.now() - lastWriteAt : 0;
  const minCoalesceMs = intervalMin <= 5 ? 45000 : 60000;
  const delayMs = lastWriteAt > 0 ? Math.max(minCoalesceMs, intervalMs - elapsed) : Math.min(intervalMs, 90000);
  pushTimer = window.setTimeout(() => {
    pushTimer = null;
    void pushUniversalCloudNow(false);
  }, delayMs);
}

export async function pullUniversalCloud(isSignIn = false, userInitiated = false) {
  if (inFlightPull && !userInitiated) return inFlightPull;
  const session = getUniversalSession();
  if (!cbs || !session || session.user.mode !== "cloud" || !session.token) return;
  const base = getApiBase();
  if (!base || !navigator.onLine) {
    emit("offline", "آفلاین — ذخیره محلی");
    return;
  }

  const run = (async () => {
    try {
      lastLightPullAt = Date.now();
      emit("syncing", "در حال همگام‌سازی...");
      const sinceTs = !isSignIn ? getLastRemoteTs() : 0;
      const qs = sinceTs > 0 ? `?since=${sinceTs}` : "";
      const { res, data } = await fetchJsonWithTimeout(
        `${base}/api/cloud/state${qs}`,
        { headers: { Authorization: `Bearer ${session.token}` } },
        18000,
        1
      );
      if (res.status === 401) {
        emit("disconnected", "نشست منقضی شد؛ دوباره وارد شوید");
        return;
      }
      if (!res.ok) throw new Error(data?.message || data?.error || "خطا در دریافت اطلاعات ابری");

      // Fast 45-byte unchanged path (~40ms!)
      if (data?.unchanged) {
        const localCloud = prepareStateForCloud(cbs.getState());
        const localHash = await sha256Hex(JSON.stringify({ ...localCloud, updatedAt: 0 }));
        const intervalMs = getCloudSyncIntervalMs();
        const lastSyncAt = Math.max(lastAutoPushAt, getUniversalLastSync() || 0);
        const intervalDue = intervalMs > 0 && (lastSyncAt === 0 || Date.now() - lastSyncAt >= intervalMs);
        if (localHash !== lastUploadedHash && (userInitiated || intervalDue)) {
          await pushUniversalCloudNow(true, localHash);
          if (userInitiated) cbs.onToast("تغییرات جدید با موفقیت در ابر ذخیره شد.");
        } else {
          emit(
            "synced",
            localHash !== lastUploadedHash
              ? `تغییرات روی دستگاه ذخیره شد (${formatIntervalFa(getCloudSyncIntervalMin())})`
              : `همگام‌سازی ابری فعال (${formatIntervalFa(getCloudSyncIntervalMin())})`
          );
          if (userInitiated) cbs.onToast("اطلاعات شما کاملاً به‌روز و همگام است.");
        }
        return;
      }

      if (!data?.state) {
        await pushUniversalCloudNow(true);
        if (userInitiated) cbs.onToast("همگام‌سازی اولیه با ابر انجام شد.");
        return;
      }

      if (typeof data.updatedAt === "number" && data.updatedAt > 0) {
        setLastRemoteTs(data.updatedAt);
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

      const localIsEmptyFresh =
        local.tasks.length === 0 &&
        local.notes.length === 0 &&
        local.youtubeSubscriptions.length === 0 &&
        local.youtubeHistory.length === 0 &&
        Object.keys(local.youtubeWatchProgress || {}).length === 0;
      const merged = localIsEmptyFresh ? remote : mergeStates(local, remote);
      if (isSignIn) {
        merged.settings.onboarded = true;
        cbs.replaceState({ ...merged, selectedDate: todayKey() }, false);
        const mergedCloudStr = JSON.stringify({ ...prepareStateForCloud(merged), updatedAt: 0 });
        const remoteCloudStr = JSON.stringify({ ...prepareStateForCloud(remote), updatedAt: 0 });
        const mergedHash = await sha256Hex(mergedCloudStr);
        if (mergedCloudStr !== remoteCloudStr) {
          await pushUniversalCloudNow(true, mergedHash);
        } else {
          lastUploadedHash = mergedHash;
          hasPendingLocalChanges = false;
          try { localStorage.setItem(LAST_HASH_KEY, mergedHash); } catch {}
          localStorage.setItem(LAST_SYNC_KEY, String(Date.now()));
          emit("synced", "همگام‌سازی ابری فعال");
        }
        return;
      }

      const localTs = Number(local.updatedAt) || 0;
      const remoteTs = Number(remote.updatedAt) || 0;
      const localCloudStr = JSON.stringify({ ...prepareStateForCloud(local), updatedAt: 0 });
      const mergedCloudStr = JSON.stringify({ ...prepareStateForCloud(merged), updatedAt: 0 });
      const remoteCloudStr = JSON.stringify({ ...prepareStateForCloud(remote), updatedAt: 0 });

      if (mergedCloudStr !== localCloudStr && remoteTs > 0) {
        cbs.replaceState({ ...merged, selectedDate: local.selectedDate || todayKey() }, false);
      }
      const mergedHash = await sha256Hex(mergedCloudStr);
      const intervalMs = getCloudSyncIntervalMs();
      const lastSyncAt = Math.max(lastAutoPushAt, getUniversalLastSync() || 0);
      const intervalDue = intervalMs > 0 && (lastSyncAt === 0 || Date.now() - lastSyncAt >= intervalMs);
      // Upload back ONLY when non-YouTube planner data actually differs AND (manual click OR chosen interval elapsed)!
      if (mergedCloudStr !== remoteCloudStr && (userInitiated || (localTs > remoteTs && intervalDue))) {
        await pushUniversalCloudNow(true, mergedHash);
        if (userInitiated) cbs.onToast("اطلاعات برنامه‌ریزی شما با موفقیت در ابر همگام‌سازی شد.");
      } else {
        lastUploadedHash = mergedHash;
        hasPendingLocalChanges = false;
        try { localStorage.setItem(LAST_HASH_KEY, mergedHash); } catch {}
        localStorage.setItem(LAST_SYNC_KEY, String(Date.now()));
        emit("synced", "همگام‌سازی ابری فعال");
        if (userInitiated) cbs.onToast("اطلاعات شما کاملاً همگام است.");
      }
    } catch (err) {
      const msg = formatCloudError(err);
      emit("error", msg);
      if (userInitiated) cbs.onToast(msg, "error");
    } finally {
      inFlightPull = null;
    }
  })();

  inFlightPull = run;
  return run;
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
  const initIntervalMin = getCloudSyncIntervalMin();
  if (user) {
    if (!getLocalOwnerUid()) setLocalOwnerUid(user.uid);
    emit(
      navigator.onLine ? "synced" : "offline",
      user.mode === "cloud"
        ? navigator.onLine
          ? `همگام‌سازی ابری (${formatIntervalFa(initIntervalMin)})`
          : "آفلاین — ذخیره محلی"
        : "حساب فعال (ذخیره روی دستگاه)"
    );
    // Light read-only check on boot (never writes to KV unless interval elapsed & content actually changed!)
    if (user.mode === "cloud" && navigator.onLine && initIntervalMin > 0) {
      pullUniversalCloud(false, false);
    }
  }

  const runIntervalCheckIfDue = () => {
    const sess = getUniversalSession();
    if (!sess || sess.user.mode !== "cloud" || !navigator.onLine) return;
    if (Date.now() < kvQuotaBlockedUntil) return;
    const intervalMs = getCloudSyncIntervalMs();
    if (intervalMs <= 0) return; // Manual-only mode -> ZERO automatic checks/writes!
    const lastSyncAt = Math.max(lastAutoPushAt, getUniversalLastSync() || 0);
    if (Date.now() - lastSyncAt >= intervalMs) {
      void pullUniversalCloud(false, false);
    }
  };

  // Ultra-low-usage Tab-Leave Flush:
  // Coalesces ALL changes from the session into 1 single ~12 KB gzipped KV write the moment user switches away or closes Desktop/Mobile!
  // Zero network requests if nothing changed (`!hasPendingLocalChanges`) or Manual-only mode!
  const flushOnLeaveIfDirty = () => {
    if (!hasPendingLocalChanges) return;
    const sess = getUniversalSession();
    if (!sess || sess.user.mode !== "cloud" || !navigator.onLine) return;
    if (Date.now() < kvQuotaBlockedUntil || getCloudSyncIntervalMs() <= 0) return;
    if (Date.now() - lastAutoPushAt < 18000) return;
    if (pushTimer) {
      window.clearTimeout(pushTimer);
      pushTimer = null;
    }
    void pushUniversalCloudNow(false, "", true);
  };

  // Ultra-lightweight 45-byte `?since` check when opening/returning to Mobile or Desktop (0 KV writes!)
  const checkFreshFromOtherDevice = () => {
    const sess = getUniversalSession();
    if (!sess || sess.user.mode !== "cloud" || !navigator.onLine) return;
    if (getCloudSyncIntervalMs() <= 0) return;
    if (Date.now() - lastLightPullAt < 20000) return;
    void pullUniversalCloud(false, false);
  };

  window.addEventListener("online", () => {
    if (hasPendingLocalChanges) flushOnLeaveIfDirty();
    else checkFreshFromOtherDevice();
  });
  window.addEventListener("pagehide", flushOnLeaveIfDirty);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      flushOnLeaveIfDirty();
    } else if (document.visibilityState === "visible") {
      checkFreshFromOtherDevice();
    }
  });

  // Gentle 5-minute heartbeat (checks only when chosen interval has elapsed; 0 KV writes if SHA-256 unchanged!)
  window.setInterval(() => {
    if (document.visibilityState === "visible") {
      runIntervalCheckIfDue();
    }
  }, 5 * 60 * 1000);
}
