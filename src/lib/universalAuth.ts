import type { CloudSnapshot, PlannerState, SyncStatus, UniversalUser } from "../types/planner";
import { todayKey } from "./jalali";
import { mergeStates, normalizeState } from "./storage";
import { decryptPayload, encryptPayload, isEncryptedEnvelope, safeJsonParse, sha256Hex } from "./security";
import { getEffectiveProxyUrl } from "./youtube";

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
  passwordSalt?: string;
  passwordIterations?: number;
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

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodeBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function hashLocalPassword(
  password: string,
  existingSalt?: string,
  iterations = 150_000
): Promise<{ passwordHash: string; passwordSalt: string; passwordIterations: number }> {
  if (!Number.isInteger(iterations) || iterations < 100_000 || iterations > 1_000_000) {
    throw new Error("پارامتر امنیتی حساب محلی معتبر نیست.");
  }
  const salt = existingSalt
    ? decodeBase64Url(existingSalt)
    : crypto.getRandomValues(new Uint8Array(16));
  if (salt.byteLength !== 16) {
    throw new Error("نمک رمزنگاری حساب محلی معتبر نیست.");
  }
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const saltForCrypto = new Uint8Array(salt.byteLength);
  saltForCrypto.set(salt);
  const derived = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: saltForCrypto.buffer, iterations },
    keyMaterial,
    256
  );
  return {
    passwordHash: encodeBase64Url(new Uint8Array(derived)),
    passwordSalt: encodeBase64Url(salt),
    passwordIterations: iterations,
  };
}

function constantTimeStringEquals(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return difference === 0;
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
 * Registers a cloud account when the Cloudflare Worker and its SB_KV binding are configured.
 * If cloud registration is unavailable, the fallback account is explicitly local-only and does not sync across devices.
 */
export async function registerUniversalAccount(input: {
  identifier: string;
  password: string;
  displayName?: string;
}): Promise<{ ok: boolean; user?: UniversalUser; message: string }> {
  const identifier = input.identifier.trim().toLowerCase().replace(/\s+/g, "");
  const password = input.password;
  const displayName = (input.displayName || "").trim() || identifier.split("@")[0];

  if (identifier.length < 3 || identifier.length > 100) {
    return { ok: false, message: "نام کاربری یا ایمیل باید بین ۳ تا ۱۰۰ کاراکتر باشد." };
  }
  if (password.length < 8 || password.length > 1024) {
    return { ok: false, message: "رمز عبور باید بین ۸ تا ۱۰۲۴ کاراکتر باشد." };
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
  const passwordMaterial = await hashLocalPassword(password);
  const uid = `loc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  accounts[identifier] = {
    uid,
    identifier,
    displayName,
    ...passwordMaterial,
    createdAt: Date.now(),
  };
  saveLocalAccounts(accounts);

  const user: UniversalUser = { uid, identifier, displayName, mode: "local" };
  saveSession({ user, token: "" });
  emit("disconnected", "حساب محلی — فقط روی همین دستگاه؛ همگام‌سازی ابری فعال نیست");
  cbs?.onToast(
    `حساب محلی «${displayName}» روی این دستگاه ساخته شد. این حساب بین دستگاه‌ها همگام نمی‌شود؛ برای همگام‌سازی سراسری باید سرویس ابری فعال باشد.`,
    "warn"
  );
  return {
    ok: true,
    user,
    message: "حساب محلی فقط روی همین دستگاه ساخته شد؛ همگام‌سازی بین دستگاه‌ها فعال نیست.",
  };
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
  if (identifier.length > 100 || password.length > 1024) {
    return { ok: false, message: "طول نام کاربری یا رمز عبور بیش از حد مجاز است." };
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
  if (rec.passwordSalt || rec.passwordIterations) {
    const storedIterations = Number(rec.passwordIterations);
    if (
      !rec.passwordSalt ||
      !Number.isInteger(storedIterations) ||
      storedIterations < 100_000 ||
      storedIterations > 1_000_000 ||
      !/^[A-Za-z0-9_-]{22}$/.test(rec.passwordSalt)
    ) {
      return { ok: false, message: "اطلاعات رمزنگاری این حساب محلی خراب است؛ از نسخهٔ پشتیبان استفاده کنید." };
    }

    let verified: Awaited<ReturnType<typeof hashLocalPassword>>;
    try {
      verified = await hashLocalPassword(password, rec.passwordSalt, storedIterations);
    } catch {
      return { ok: false, message: "اعتبارسنجی رمز عبور این حساب محلی ممکن نشد." };
    }
    if (!constantTimeStringEquals(verified.passwordHash, rec.passwordHash)) {
      return { ok: false, message: "رمز عبور اشتباه است." };
    }

    // Upgrade older valid local hashes to the current work factor after a successful login.
    if (storedIterations < 150_000) {
      accounts[identifier] = { ...rec, ...(await hashLocalPassword(password)) };
      saveLocalAccounts(accounts);
    }
  } else {
    // Migrate legacy unsalted SHA-256 local accounts without forcing users to register again.
    const legacyHash = await sha256Hex(`sb_local_v1:${identifier}:${password}`);
    if (!constantTimeStringEquals(legacyHash, rec.passwordHash)) {
      return { ok: false, message: "رمز عبور اشتباه است." };
    }
    accounts[identifier] = { ...rec, ...(await hashLocalPassword(password)) };
    saveLocalAccounts(accounts);
  }

  const user: UniversalUser = { uid: rec.uid, identifier: rec.identifier, displayName: rec.displayName, mode: "local" };
  saveSession({ user, token: "" });
  emit("disconnected", "حساب محلی — فقط روی همین دستگاه؛ همگام‌سازی ابری فعال نیست");
  cbs?.onToast(
    `وارد حساب محلی «${user.displayName}» شدید. داده‌ها فقط روی همین دستگاه ذخیره می‌شوند.`,
    "warn"
  );
  return {
    ok: true,
    user,
    message: "ورود به حساب محلی انجام شد؛ همگام‌سازی بین دستگاه‌ها فعال نیست.",
  };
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
      return { ok: true, user };
    }
  } catch {}
  return { ok: false };
}

export function logoutUniversalAccount(silent = false) {
  saveSession(null);
  lastUploadedHash = "";
  emit("disconnected", "ذخیره روی این دستگاه");
  if (!silent) {
    cbs?.onToast("از حساب کاربری خارج شدید. اطلاعات محلی همچنان محفوظ هستند.");
  }
}

export async function pushUniversalCloudNow(force = false, keepalive = false) {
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
    const body = JSON.stringify({
      state: statePayload,
      dayTag: todayKey().replaceAll("/", "-"),
    });
    const headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session.token}`,
    };

    let res: Response;
    let data: Record<string, unknown> = {};
    if (keepalive) {
      // On mobile, pagehide/visibilitychange may freeze the page before a debounce fires.
      // Keepalive requests are limited in size by browsers, so use them for compact snapshots.
      const bodyBytes = new TextEncoder().encode(body).byteLength;
      res = await fetch(`${base}/api/cloud/state`, {
        method: "PUT",
        headers,
        body,
        keepalive: bodyBytes <= 60 * 1024,
      });
      data = await res.clone().json().catch(() => ({}));
    } else {
      const response = await fetchJsonWithTimeout(`${base}/api/cloud/state`, {
        method: "PUT",
        headers,
        body,
      });
      res = response.res;
      data = response.data || {};
    }

    if (res.status === 401) {
      emit("disconnected", "نشست منقضی شد؛ مجدداً وارد شوید");
      return;
    }
    if (!res.ok) throw new Error(String(data?.message || "خطا در ذخیره ابری"));

    lastUploadedHash = contentHash;
    localStorage.setItem(LAST_SYNC_KEY, String(Date.now()));
    emit("synced", "همگام‌سازی ابری سراسری فعال");
  } catch (err) {
    emit("error", err instanceof Error ? err.message : "خطا در ذخیره ابری");
  }
}

/** Cancel a queued debounce and start the latest cloud-state write immediately. */
export async function flushUniversalCloudNow(keepalive = false) {
  if (pushTimer !== null) {
    window.clearTimeout(pushTimer);
    pushTimer = null;
  }
  await pushUniversalCloudNow(false, keepalive);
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
      user.mode === "cloud"
        ? navigator.onLine
          ? "synced"
          : "offline"
        : "disconnected",
      user.mode === "cloud"
        ? navigator.onLine
          ? "همگام‌سازی ابری سراسری فعال"
          : "آفلاین — ذخیره محلی"
        : "حساب محلی — فقط روی همین دستگاه؛ همگام‌سازی ابری فعال نیست"
    );
    if (user.mode === "cloud" && navigator.onLine) {
      pullUniversalCloud(false, false);
    }
  }
  let lastVisPullAt = 0;
  window.addEventListener("online", () => {
    if (getUniversalUser()?.mode === "cloud") pullUniversalCloud(false, false);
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
      if (getUniversalUser()?.mode === "cloud" && navigator.onLine && now - lastVisPullAt > 45000) {
        lastVisPullAt = now;
        pullUniversalCloud(false, false);
      }
    }
  });
}
