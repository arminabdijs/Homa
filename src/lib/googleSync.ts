import type { CloudSnapshot, GoogleProfile, PlannerState, SyncMeta, SyncStatus } from "../types/planner";
import { todayKey } from "./jalali";
import { mergeStates, normalizeState } from "./storage";
import {
  decryptPayload,
  encryptPayload,
  isEncryptedEnvelope,
  safeJsonParse,
  sanitizeImageUrl,
  sha256Hex,
  stripDangerousKeys,
} from "./security";

const PROFILE_KEY = "sb_google_profile_v2";
const SYNC_META_KEY = "sb_google_sync_meta_v2";
const GIS_SCRIPT_URL = "https://accounts.google.com/gsi/client";
const CLOUD_FILE_NAME = "second-brain-cloud-v2.json";
const CLOUD_SNAPSHOT_PREFIX = "sb-snapshot-";
const GOOGLE_SCOPES = "https://www.googleapis.com/auth/drive.appdata openid email profile";

// Configured once at build/deploy time via .env (VITE_GOOGLE_CLIENT_ID) — never asked from end users.
const SITE_GOOGLE_CLIENT_ID = (import.meta.env?.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() || "";

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface TokenClient {
  callback: (resp: TokenResponse) => void;
  error_callback?: (err: { message?: string }) => void;
  requestAccessToken: (opts?: { prompt?: string }) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (cfg: {
            client_id: string;
            scope: string;
            callback: (resp: TokenResponse) => void;
          }) => TokenClient;
          revoke: (token: string) => void;
        };
      };
    };
  }
}

export interface SyncCallbacks {
  getState: () => PlannerState;
  replaceState: (next: PlannerState, syncToCloud?: boolean) => void;
  onStatusChange: (status: SyncStatus, message: string, profile: GoogleProfile | null) => void;
  onConflict: (remote: PlannerState) => void;
  onToast: (message: string, type?: "default" | "warn" | "error") => void;
}

let callbacks: SyncCallbacks | null = null;
let tokenClient: TokenClient | null = null;
let accessToken: string | null = null;
let tokenExpiresAt = 0;
let gisLoaded = false;
let pushTimer: number | null = null;
let lastPullAt = 0;
let lastUploadedHash = "";
let cloudEncryptionPassphrase = "";

export function isGoogleAuthConfigured(): boolean {
  return SITE_GOOGLE_CLIENT_ID.length > 0;
}

export function setCloudPassphrase(pass: string) {
  cloudEncryptionPassphrase = pass.trim();
  lastUploadedHash = "";
}

export function hasCloudPassphrase(): boolean {
  return cloudEncryptionPassphrase.length > 0;
}

export function getStoredProfile(): GoogleProfile | null {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (!raw) return null;
    const p = safeJsonParse<GoogleProfile>(raw);
    return {
      sub: typeof p.sub === "string" ? p.sub : undefined,
      name: String(p.name || p.email || ""),
      email: String(p.email || ""),
      picture: sanitizeImageUrl(p.picture || ""),
    };
  } catch {
    return null;
  }
}

function setStoredProfile(p: GoogleProfile | null) {
  if (p) {
    localStorage.setItem(PROFILE_KEY, JSON.stringify({ ...p, picture: sanitizeImageUrl(p.picture || "") }));
  } else {
    localStorage.removeItem(PROFILE_KEY);
  }
}

export function getSyncMeta(): SyncMeta {
  try {
    const raw = localStorage.getItem(SYNC_META_KEY);
    return raw ? safeJsonParse<SyncMeta>(raw) : {};
  } catch {
    return {};
  }
}

function setSyncMeta(patch: Partial<SyncMeta>): SyncMeta {
  const next = { ...getSyncMeta(), ...patch };
  localStorage.setItem(SYNC_META_KEY, JSON.stringify(next));
  return next;
}

function emitStatus(status: SyncStatus, message: string) {
  callbacks?.onStatusChange(status, message, getStoredProfile());
}

function loadGisScript(): Promise<boolean> {
  if (gisLoaded && window.google?.accounts?.oauth2) return Promise.resolve(true);
  return new Promise((resolve) => {
    if (!navigator.onLine) return resolve(false);
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SCRIPT_URL}"]`);
    if (existing) {
      if (window.google?.accounts?.oauth2) { gisLoaded = true; return resolve(true); }
      existing.addEventListener("load", () => { gisLoaded = true; resolve(true); }, { once: true });
      existing.addEventListener("error", () => resolve(false), { once: true });
      return;
    }
    const s = document.createElement("script");
    s.src = GIS_SCRIPT_URL;
    s.async = true;
    s.defer = true;
    s.onload = () => { gisLoaded = true; resolve(true); };
    s.onerror = () => resolve(false);
    document.head.appendChild(s);
  });
}

async function ensureTokenClient(): Promise<TokenClient | null> {
  if (!SITE_GOOGLE_CLIENT_ID) return null;
  const ok = await loadGisScript();
  if (!ok || !window.google?.accounts?.oauth2) return null;
  if (!tokenClient) {
    tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: SITE_GOOGLE_CLIENT_ID,
      scope: GOOGLE_SCOPES,
      callback: () => {},
    });
  }
  return tokenClient;
}

function requestToken(promptMode = ""): Promise<string> {
  return new Promise(async (resolve, reject) => {
    const client = await ensureTokenClient();
    if (!client) {
      return reject(new Error("اتصال به سرویس گوگل در حال حاضر در دسترس نیست."));
    }
    client.callback = (resp) => {
      if (resp.error || !resp.access_token) {
        return reject(new Error(resp.error_description || resp.error || "ورود با گوگل تکمیل نشد."));
      }
      accessToken = resp.access_token;
      tokenExpiresAt = Date.now() + (Number(resp.expires_in) || 3500) * 1000 - 60000;
      resolve(accessToken);
    };
    client.error_callback = (err) => reject(new Error(err?.message || "پنجره ورود گوگل بسته شد."));
    client.requestAccessToken({ prompt: promptMode });
  });
}

async function getValidToken(interactive = false): Promise<string | null> {
  if (accessToken && Date.now() < tokenExpiresAt) return accessToken;
  if (!navigator.onLine) {
    emitStatus("offline", "آفلاین — ذخیره خودکار محلی");
    return null;
  }
  try {
    return await requestToken(interactive ? "select_account" : "");
  } catch (e) {
    if (interactive) throw e;
    emitStatus("disconnected", "نیاز به تمدید نشست گوگل");
    return null;
  }
}

async function driveFetch(url: string, options: RequestInit = {}): Promise<Response> {
  const token = await getValidToken(false);
  if (!token) throw new Error("نشست گوگل فعال نیست");
  const res = await fetch(url, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, ...(options.headers || {}) },
  });
  if (res.status === 401) {
    accessToken = null;
    throw new Error("نشست گوگل منقضی شد");
  }
  return res;
}

async function fetchUserProfile(): Promise<GoogleProfile | null> {
  const res = await driveFetch("https://www.googleapis.com/oauth2/v3/userinfo");
  if (!res.ok) return null;
  const data = stripDangerousKeys(await res.json()) as Record<string, string>;
  const profile: GoogleProfile = {
    sub: data.sub,
    name: data.name || data.email || "کاربر گوگل",
    email: data.email || "",
    picture: sanitizeImageUrl(data.picture || ""),
  };
  setStoredProfile(profile);
  return profile;
}

async function findAppDataFile(name: string): Promise<{ id: string } | null> {
  const q = encodeURIComponent(`name='${name}' and 'appDataFolder' in parents and trashed=false`);
  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${q}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc`
  );
  if (!res.ok) throw new Error("خطا در دسترسی به حافظه ابری");
  const data = await res.json();
  return data.files?.[0] || null;
}

async function downloadFileById(fileId: string): Promise<PlannerState> {
  const res = await driveFetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`);
  if (!res.ok) throw new Error("خطا در دریافت اطلاعات ابری");
  const parsed = safeJsonParse<unknown>(await res.text());
  if (isEncryptedEnvelope(parsed)) {
    if (!cloudEncryptionPassphrase) {
      throw new Error("اطلاعات ابری با رمزعبور شخصی قفل شده‌اند. رمز خود را در بخش حریم خصوصی وارد کنید.");
    }
    try {
      const plain = await decryptPayload(parsed, cloudEncryptionPassphrase);
      return normalizeState(safeJsonParse<PlannerState>(plain));
    } catch {
      throw new Error("رمزعبور واردشده برای رمزگشایی اشتباه است.");
    }
  }
  return normalizeState(parsed);
}

async function uploadAppDataJson(name: string, obj: unknown, existingFileId: string | null = null): Promise<{ id: string }> {
  const plainText = JSON.stringify(obj);
  const bodyText = cloudEncryptionPassphrase
    ? JSON.stringify(await encryptPayload(plainText, cloudEncryptionPassphrase))
    : plainText;

  if (existingFileId) {
    const res = await driveFetch(
      `https://www.googleapis.com/upload/drive/v3/files/${existingFileId}?uploadType=media`,
      { method: "PATCH", headers: { "Content-Type": "application/json; charset=UTF-8" }, body: bodyText }
    );
    if (!res.ok) throw new Error("خطا در ذخیره ابری");
    return await res.json();
  }
  const boundary = "sb_b_" + Date.now().toString(36);
  const meta = JSON.stringify({ name, parents: ["appDataFolder"], mimeType: "application/json" });
  const multipart =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n` +
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${bodyText}\r\n` +
    `--${boundary}--`;
  const res = await driveFetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,modifiedTime",
    { method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body: multipart }
  );
  if (!res.ok) throw new Error("خطا در ایجاد فایل ابری");
  return await res.json();
}

export async function listCloudSnapshots(): Promise<CloudSnapshot[]> {
  try {
    if (!accessToken) await getValidToken(true);
    const q = encodeURIComponent(`name contains '${CLOUD_SNAPSHOT_PREFIX}' and 'appDataFolder' in parents and trashed=false`);
    const res = await driveFetch(
      `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${q}&fields=files(id,name,modifiedTime,size)&orderBy=modifiedTime desc&pageSize=10`
    );
    if (!res.ok) return [];
    const data = await res.json();
    return (data.files || []) as CloudSnapshot[];
  } catch {
    return [];
  }
}

async function createDailySnapshotIfNeeded(state: PlannerState) {
  const today = todayKey().replaceAll("/", "-");
  if (getSyncMeta().lastSnapshotDay === today) return;
  try {
    const snapName = `${CLOUD_SNAPSHOT_PREFIX}${today}.json`;
    const existing = await findAppDataFile(snapName);
    await uploadAppDataJson(snapName, state, existing?.id || null);
    setSyncMeta({ lastSnapshotDay: today });
    const snaps = await listCloudSnapshots();
    for (const old of snaps.slice(5)) {
      await driveFetch(`https://www.googleapis.com/drive/v3/files/${old.id}`, { method: "DELETE" });
    }
  } catch {}
}

export async function pushToGoogleNow(force = false) {
  if (!callbacks || !getStoredProfile()) return;
  if (!navigator.onLine) {
    emitStatus("offline", "آفلاین — در صف همگام‌سازی");
    return;
  }
  const token = await getValidToken(false);
  if (!token) return;
  try {
    const state = callbacks.getState();
    const contentHash = await sha256Hex(JSON.stringify({ ...state, updatedAt: 0 }));
    if (!force && contentHash === lastUploadedHash) {
      emitStatus("synced", "همگام‌سازی خودکار فعال");
      return;
    }
    emitStatus("syncing", "در حال ذخیره خودکار...");
    const meta = getSyncMeta();
    let fileId = meta.fileId || null;
    if (!fileId) {
      const existing = await findAppDataFile(CLOUD_FILE_NAME);
      fileId = existing?.id || null;
    }
    const uploaded = await uploadAppDataJson(CLOUD_FILE_NAME, state, fileId);
    lastUploadedHash = contentHash;
    setSyncMeta({ fileId: uploaded.id || fileId, lastSyncedAt: Date.now() });
    emitStatus("synced", "همگام‌سازی خودکار فعال");
    createDailySnapshotIfNeeded(state);
  } catch {
    emitStatus("error", "خطا در همگام‌سازی ابری");
  }
}

export function scheduleGooglePush() {
  if (!getStoredProfile()) return;
  if (pushTimer) window.clearTimeout(pushTimer);
  if (!navigator.onLine) {
    emitStatus("offline", "آفلاین — ذخیره محلی شد");
    return;
  }
  emitStatus("syncing", "در حال ذخیره...");
  pushTimer = window.setTimeout(() => { pushToGoogleNow(false); }, 1800);
}

export async function pullAndReconcile(isSignIn = false) {
  if (!callbacks) return;
  if (!navigator.onLine) {
    emitStatus("offline", "آفلاین — ذخیره خودکار محلی");
    return;
  }
  const token = await getValidToken(isSignIn);
  if (!token) return;
  lastPullAt = Date.now();
  try {
    emitStatus("syncing", "همگام‌سازی با حساب گوگل...");
    const meta = getSyncMeta();
    const file = await findAppDataFile(CLOUD_FILE_NAME);
    if (!file) {
      await pushToGoogleNow(true);
      return;
    }
    setSyncMeta({ fileId: file.id });
    const remote = await downloadFileById(file.id);
    const local = callbacks.getState();
    const remoteTs = Number(remote?.updatedAt) || 0;
    const localTs = Number(local?.updatedAt) || 0;
    const lastSyncedTs = Number(meta.lastSyncedAt) || 0;

    if (isSignIn) {
      const localLooksEmpty = local.tasks.length <= 1 && local.notes.length <= 1 && !meta.lastSyncedAt;
      if (localLooksEmpty && remoteTs > 0) {
        callbacks.replaceState({ ...remote, settings: { ...remote.settings, onboarded: true } }, false);
        setSyncMeta({ lastSyncedAt: Date.now() });
        emitStatus("synced", "همگام‌سازی خودکار فعال");
        return;
      }
      if (remoteTs > 0 && Math.abs(remoteTs - localTs) > 2000) {
        const merged = mergeStates(local, remote);
        merged.settings.onboarded = true;
        callbacks.replaceState(merged, false);
        await pushToGoogleNow(true);
        return;
      }
    }

    if (remoteTs > lastSyncedTs && localTs > lastSyncedTs && remote.deviceId !== local.deviceId) {
      emitStatus("conflict", "تغییر هم‌زمان در دستگاه دیگر");
      callbacks.onConflict(remote);
      return;
    }

    if (remoteTs > localTs) {
      callbacks.replaceState(remote, false);
      setSyncMeta({ lastSyncedAt: Date.now() });
      emitStatus("synced", "به‌روزرسانی خودکار انجام شد");
    } else if (localTs > remoteTs) {
      await pushToGoogleNow(true);
    } else {
      setSyncMeta({ lastSyncedAt: Date.now() });
      emitStatus("synced", "همگام‌سازی خودکار فعال");
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "خطا در همگام‌سازی ابری";
    emitStatus("error", msg);
    callbacks.onToast(msg, "error");
  }
}

export async function signInGoogle(): Promise<GoogleProfile | null> {
  if (!isGoogleAuthConfigured()) {
    console.info("[SecondBrain] Set VITE_GOOGLE_CLIENT_ID in .env to enable 1-click Google OAuth sync.");
    callbacks?.onToast("ورود گوگل روی این نسخه پیش‌نمایش فعال نشده است؛ می‌توانید با حالت مهمان ادامه دهید.", "warn");
    return null;
  }
  try {
    emitStatus("syncing", "در حال ورود با حساب گوگل...");
    await requestToken("select_account");
    const profile = await fetchUserProfile();
    await pullAndReconcile(true);
    if (profile) {
      callbacks?.onToast(`خوش آمدید ${profile.name}! اطلاعات شما خودکار همگام‌سازی شد.`);
    }
    return profile;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "خطا در ورود با گوگل";
    emitStatus("error", msg);
    callbacks?.onToast(msg, "error");
    return null;
  }
}

export function signOutGoogle() {
  if (accessToken && window.google?.accounts?.oauth2) {
    try { window.google.accounts.oauth2.revoke(accessToken); } catch {}
  }
  accessToken = null;
  tokenExpiresAt = 0;
  lastUploadedHash = "";
  setStoredProfile(null);
  setSyncMeta({ fileId: null, lastSyncedAt: null });
  emitStatus("disconnected", "ذخیره روی این دستگاه");
  callbacks?.onToast("از حساب گوگل خارج شدید. اطلاعات محلی همچنان محفوظ هستند.");
}

export async function restoreCloudSnapshot(fileId: string) {
  if (!callbacks) return;
  try {
    emitStatus("syncing", "در حال بازیابی نسخه قبلی...");
    const data = await downloadFileById(fileId);
    callbacks.replaceState(data, true);
    callbacks.onToast("نسخه ابری انتخاب‌شده با موفقیت بازیابی شد.");
  } catch (err) {
    callbacks.onToast(err instanceof Error ? err.message : "خطا در بازیابی نسخه ابری", "error");
  }
}

export async function resolveSyncConflict(strategy: "merge" | "remote" | "local", remote: PlannerState) {
  if (!callbacks) return;
  if (strategy === "merge") {
    const merged = mergeStates(callbacks.getState(), remote);
    callbacks.replaceState(merged, false);
    await pushToGoogleNow(true);
  } else if (strategy === "remote") {
    callbacks.replaceState(remote, false);
    setSyncMeta({ lastSyncedAt: Date.now() });
    emitStatus("synced", "نسخه ابری اعمال شد");
  } else {
    await pushToGoogleNow(true);
  }
}

export function initGoogleSync(cbs: SyncCallbacks) {
  callbacks = cbs;
  const profile = getStoredProfile();
  if (profile) {
    emitStatus(navigator.onLine ? "synced" : "offline", navigator.onLine ? "همگام‌سازی خودکار فعال" : "آفلاین — ذخیره محلی");
    loadGisScript().then((ok) => {
      // Silently attempt background sync if returning user has an active Google session
      if (ok && navigator.onLine) {
        pullAndReconcile(false).catch(() => {});
      }
    });
  } else {
    emitStatus("disconnected", "ذخیره روی این دستگاه");
    if (isGoogleAuthConfigured()) loadGisScript();
  }

  window.addEventListener("online", () => { if (getStoredProfile()) pullAndReconcile(false); });
  window.addEventListener("offline", () => { if (getStoredProfile()) emitStatus("offline", "آفلاین — ذخیره محلی"); });
  window.addEventListener("focus", () => {
    if (getStoredProfile() && accessToken && Date.now() - lastPullAt > 60000) pullAndReconcile(false);
  });
}
