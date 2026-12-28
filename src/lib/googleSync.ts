import { bridgeGoogleIdTokenToCloud, bridgeGoogleToUniversalCloud, logoutUniversalAccount } from "./universalAuth";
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
import { SITE_GOOGLE_CLIENT_ID } from "./googleConfig";

const PROFILE_KEY = "sb_google_profile_v2";
const SYNC_META_KEY = "sb_google_sync_meta_v2";
const GIS_SCRIPT_URL = "https://accounts.google.com/gsi/client";
const CLOUD_FILE_NAME = "second-brain-cloud-v2.json";
const CLOUD_SNAPSHOT_PREFIX = "sb-snapshot-";
const DRIVE_APPDATA_SCOPE = "https://www.googleapis.com/auth/drive.appdata";
const YOUTUBE_FULL_SCOPE = "https://www.googleapis.com/auth/youtube";
const YT_SCOPE_HINT_KEY = "sb_google_yt_scope_v1";
// Unified Google OAuth Scope: requests Google Drive AppData + YouTube access in ONE single sign-in screen!
const GOOGLE_BASIC_SCOPES = "openid email profile";
const GOOGLE_SCOPES = `${DRIVE_APPDATA_SCOPE} ${YOUTUBE_FULL_SCOPE} openid email profile`;

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
}

interface TokenClient {
  callback: (resp: TokenResponse) => void;
  error_callback?: (err: { message?: string }) => void;
  requestAccessToken: (opts?: { prompt?: string; hint?: string }) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (cfg: {
            client_id: string;
            callback: (resp: { credential?: string }) => void;
            auto_select?: boolean;
            cancel_on_tap_outside?: boolean;
            itp_support?: boolean;
            ux_mode?: "popup" | "redirect";
          }) => void;
          renderButton: (
            el: HTMLElement,
            opts: {
              type?: "standard" | "icon";
              theme?: "outline" | "filled_blue" | "filled_black";
              size?: "large" | "medium" | "small";
              text?: "signin_with" | "signup_with" | "continue_with" | "signin";
              shape?: "rectangular" | "pill" | "circle" | "square";
              width?: number;
              locale?: string;
            }
          ) => void;
          prompt: () => void;
          disableAutoSelect?: () => void;
        };
        oauth2?: {
          initTokenClient: (cfg: {
            client_id: string;
            scope: string;
            include_granted_scopes?: boolean;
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
let activeAuthPromise: Promise<string> | null = null;
let activeAuthScope = "";
const SESSION_TOKEN_KEY = "sb_google_access_session_v1";

function loadSessionToken(): { token: string; exp: number; drive: boolean; yt: boolean } | null {
  try {
    const raw = sessionStorage.getItem(SESSION_TOKEN_KEY);
    if (!raw) return null;
    const p = safeJsonParse<{ token?: string; exp?: number; drive?: boolean; yt?: boolean }>(raw);
    if (p?.token && p?.exp && Date.now() < p.exp) {
      return { token: p.token, exp: p.exp, drive: Boolean(p.drive), yt: Boolean(p.yt) };
    }
    sessionStorage.removeItem(SESSION_TOKEN_KEY);
  } catch {}
  return null;
}

function saveSessionToken(token: string | null, exp: number, drive: boolean, yt: boolean) {
  try {
    if (token && exp > Date.now()) {
      sessionStorage.setItem(SESSION_TOKEN_KEY, JSON.stringify({ token, exp, drive, yt }));
    } else {
      sessionStorage.removeItem(SESSION_TOKEN_KEY);
    }
  } catch {}
}

const _restoredTok = loadSessionToken();
let accessToken: string | null = _restoredTok?.token || null;
let tokenExpiresAt = _restoredTok?.exp || 0;
let grantedDriveScope = _restoredTok?.drive || false;
let grantedYouTubeScope = _restoredTok?.yt || false;
const ytScopeListeners = new Set<(connected: boolean) => void>();

function setYouTubeScopeState(granted: boolean) {
  grantedYouTubeScope = granted;
  try {
    if (granted) localStorage.setItem(YT_SCOPE_HINT_KEY, "1");
    else localStorage.removeItem(YT_SCOPE_HINT_KEY);
  } catch {}
  ytScopeListeners.forEach((fn) => { try { fn(granted); } catch {} });
}

export function subscribeYouTubeAuth(fn: (connected: boolean) => void): () => void {
  ytScopeListeners.add(fn);
  return () => ytScopeListeners.delete(fn);
}

export function hasYouTubeAccess(): boolean {
  return Boolean(accessToken && Date.now() < tokenExpiresAt && grantedYouTubeScope);
}

export function wasYouTubeScopeGranted(): boolean {
  try {
    return localStorage.getItem(YT_SCOPE_HINT_KEY) === "1";
  } catch {
    return false;
  }
}
let gisLoaded = false;
let gisLoadPromise: Promise<boolean> | null = null;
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
  if (window.google?.accounts?.oauth2) {
    gisLoaded = true;
    return Promise.resolve(true);
  }
  if (!navigator.onLine) return Promise.resolve(false);
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise<boolean>((resolve) => {
    let settled = false;
    let timeoutId: number | null = null;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      gisLoaded = ok && Boolean(window.google?.accounts?.oauth2);
      resolve(gisLoaded);
    };

    let script = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SCRIPT_URL}"]`);
    const created = !script;
    if (!script) {
      script = document.createElement("script");
      script.src = GIS_SCRIPT_URL;
      script.async = true;
      script.defer = true;
    }

    script.addEventListener("load", () => finish(true), { once: true });
    script.addEventListener("error", () => finish(false), { once: true });
    timeoutId = window.setTimeout(
      () => finish(Boolean(window.google?.accounts?.oauth2)),
      12000
    );

    if (created) document.head.appendChild(script);
    else if (window.google?.accounts?.oauth2) finish(true);
  }).finally(() => {
    gisLoadPromise = null;
  });

  return gisLoadPromise;
}

let tokenClientScope = "";

async function ensureTokenClient(scopeStr = GOOGLE_BASIC_SCOPES): Promise<TokenClient | null> {
  if (!SITE_GOOGLE_CLIENT_ID) return null;
  const ok = await loadGisScript();
  if (!ok || !window.google?.accounts?.oauth2) return null;
  if (!tokenClient || tokenClientScope !== scopeStr) {
    tokenClientScope = scopeStr;
    tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: SITE_GOOGLE_CLIENT_ID,
      scope: scopeStr,
      include_granted_scopes: true,
      callback: () => {},
    });
  }
  return tokenClient;
}

function requestToken(promptMode = "", scopeStr = GOOGLE_BASIC_SCOPES): Promise<string> {
  const requestKey = `${scopeStr}\u0000${promptMode}`;
  if (activeAuthPromise) {
    if (activeAuthScope === requestKey) return activeAuthPromise;
    // Serialize GIS popup requests: a weaker scope or non-consent request must not satisfy a stronger one.
    return activeAuthPromise.catch(() => "").then(() => requestToken(promptMode, scopeStr));
  }

  let requestPromise: Promise<string> | null = null;
  const pendingRequest = (async () => {
    try {
      const client = await ensureTokenClient(scopeStr);
      if (!client) {
        throw new Error(
          "دسترسی به accounts.google.com از این شبکه ممکن نیست. اتصال گوگل را دوباره بررسی کنید یا از حساب ابری مدار استفاده کنید."
        );
      }

      return await new Promise<string>((resolve, reject) => {
        let settled = false;
        let authTimeoutId: number | null = null;
        const finish = (error?: Error, token?: string) => {
          if (settled) return;
          settled = true;
          if (authTimeoutId !== null) window.clearTimeout(authTimeoutId);
          if (error) reject(error);
          else resolve(token || "");
        };

        authTimeoutId = window.setTimeout(
          () => finish(new Error("درخواست مجوز گوگل بیش از حد طول کشید. پنجره ورود را ببندید و دوباره تلاش کنید.")),
          120_000
        );

        client.callback = (resp) => {
          if (settled) return;
          if (resp.error || !resp.access_token) {
            finish(new Error(resp.error_description || resp.error || "ورود با گوگل تکمیل نشد."));
            return;
          }

          accessToken = resp.access_token;
          tokenExpiresAt = Date.now() + (Number(resp.expires_in) || 3500) * 1000 - 60000;

          const returnedScopes = typeof resp.scope === "string"
            ? resp.scope.split(/\s+/).filter(Boolean)
            : [];
          // Treat an omitted scope list conservatively; never claim an unverified permission.
          grantedDriveScope = returnedScopes.includes(DRIVE_APPDATA_SCOPE);
          const ytScopes = [
            YOUTUBE_FULL_SCOPE,
            "https://www.googleapis.com/auth/youtube.readonly",
            "https://www.googleapis.com/auth/youtube.force-ssl",
          ];
          grantedYouTubeScope = returnedScopes.some((scope) => ytScopes.includes(scope));
          setYouTubeScopeState(grantedYouTubeScope);
          saveSessionToken(accessToken, tokenExpiresAt, grantedDriveScope, grantedYouTubeScope);
          finish(undefined, accessToken);
        };

        client.error_callback = (err) => {
          if (settled) return;
          finish(new Error(err?.message || "پنجره ورود گوگل بسته شد."));
        };

        const storedEmail = getStoredProfile()?.email;
        const opts: { prompt?: string; hint?: string } = {};
        if (promptMode) opts.prompt = promptMode;
        if (storedEmail && !promptMode.includes("select_account")) {
          opts.hint = storedEmail;
        }

        try {
          client.requestAccessToken(opts);
        } catch (error) {
          finish(error instanceof Error ? error : new Error("درخواست مجوز گوگل ناموفق بود."));
        }
      });
    } finally {
      if (requestPromise && activeAuthPromise === requestPromise) {
        activeAuthPromise = null;
        activeAuthScope = "";
      }
    }
  })();

  requestPromise = pendingRequest;
  activeAuthScope = requestKey;
  activeAuthPromise = pendingRequest;
  return pendingRequest;
}

async function getValidToken(interactive = false, forceConsent = false): Promise<string | null> {
  if (!forceConsent && accessToken && Date.now() < tokenExpiresAt) return accessToken;
  // NEVER open Google's OAuth popup in background! Only explicit user clicks (interactive/forceConsent) may open GIS popup.
  if (!interactive && !forceConsent) {
    if (getStoredProfile()) {
      emitStatus("disconnected", "حساب گوگل ذخیره شده؛ همگام‌سازی ابری تا دریافت مجوز معتبر فعال نیست.");
    }
    return null;
  }
  if (!navigator.onLine) {
    emitStatus("offline", "آفلاین — ذخیره خودکار محلی");
    return null;
  }
  const promptMode = forceConsent ? "consent" : "";
  return await requestToken(promptMode, GOOGLE_SCOPES);
}

async function parseGoogleApiError(res: Response, fallback: string): Promise<Error> {
  try {
    const body = await res.json();
    const errObj = body?.error;
    const reason: string = errObj?.errors?.[0]?.reason || errObj?.status || "";
    const msg: string = String(errObj?.message || "");

    if (
      reason === "accessNotConfigured" ||
      msg.includes("has not been used in project") ||
      msg.includes("is disabled")
    ) {
      return new Error(
        "سرویس Google Drive API در پروژه Google Cloud شما فعال (Enable) نیست. در پنل گوگل کلود بخش Library آن را فعال کنید."
      );
    }

    if (
      reason === "insufficientPermissions" ||
      reason === "PERMISSION_DENIED" ||
      msg.toLowerCase().includes("insufficient")
    ) {
      accessToken = null;
      grantedDriveScope = false;
      return new Error(
        "مجوز دسترسی به فضای ابری گوگل درایو تایید نشده است. روی «همگام‌سازی فوری» کلیک کرده و تیک دسترسی گوگل درایو را بزنید."
      );
    }

    if (res.status === 401) {
      accessToken = null;
      return new Error("نشست گوگل منقضی شده است؛ لطفاً دوباره روی «همگام‌سازی فوری» کلیک کنید.");
    }

    if (msg) return new Error(`${fallback}: ${msg}`);
  } catch {}
  return new Error(`${fallback} (کد ${res.status})`);
}

async function driveFetch(url: string, options: RequestInit = {}, interactive = false): Promise<Response> {
  const token = await getValidToken(interactive, false);
  if (!token) throw new Error("نشست گوگل فعال نیست");
  const res = await fetch(url, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, ...(options.headers || {}) },
  });
  if (res.status === 401) {
    accessToken = null;
    saveSessionToken(null, 0, false, false);
    throw new Error("نشست گوگل منقضی شد؛ در تنظیمات مجدداً همگام‌سازی کنید.");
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
  const q = encodeURIComponent(`name='${name}' and trashed=false`);
  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${q}&fields=files(id,name,modifiedTime)&pageSize=5`
  );
  if (!res.ok) throw await parseGoogleApiError(res, "خطا در دسترسی به حافظه ابری");
  const data = await res.json();
  const files = Array.isArray(data.files) ? data.files : [];
  files.sort((a: { modifiedTime?: string }, b: { modifiedTime?: string }) =>
    String(b.modifiedTime || "").localeCompare(String(a.modifiedTime || ""))
  );
  return files[0] || null;
}

async function downloadFileById(fileId: string): Promise<PlannerState> {
  const res = await driveFetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`);
  if (!res.ok) throw await parseGoogleApiError(res, "خطا در دریافت اطلاعات ابری");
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
    if (!res.ok) throw await parseGoogleApiError(res, "خطا در ذخیره ابری");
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
  if (!res.ok) throw await parseGoogleApiError(res, "خطا در ایجاد فایل ابری");
  return await res.json();
}

export async function listCloudSnapshots(): Promise<CloudSnapshot[]> {
  try {
    if (!accessToken || !grantedDriveScope) await getValidToken(true, !grantedDriveScope);
    const q = encodeURIComponent(`name contains '${CLOUD_SNAPSHOT_PREFIX}' and trashed=false`);
    const res = await driveFetch(
      `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${q}&fields=files(id,name,modifiedTime,size)&pageSize=10`
    );
    if (!res.ok) {
      const err = await parseGoogleApiError(res, "خطا در دریافت فهرست پشتیبان‌ها");
      callbacks?.onToast(err.message, "error");
      return [];
    }
    const data = await res.json();
    const list = (Array.isArray(data.files) ? data.files : []) as CloudSnapshot[];
    return list.sort((a, b) => String(b.modifiedTime || "").localeCompare(String(a.modifiedTime || "")));
  } catch (err) {
    callbacks?.onToast(err instanceof Error ? err.message : "خطا در دسترسی به نسخه‌های ابری", "error");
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
  if (!callbacks || !getStoredProfile() || !grantedDriveScope) return;
  if (!navigator.onLine) {
    emitStatus("offline", "آفلاین — در صف همگام‌سازی");
    return;
  }
  const token = await getValidToken(false, false);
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
  } catch (err) {
    const msg = err instanceof Error ? err.message : "خطا در همگام‌سازی ابری";
    emitStatus("error", msg);
  }
}

export function scheduleGooglePush() {
  if (!getStoredProfile() || !grantedDriveScope) return;
  // Only push to Google Drive when an active Drive-scoped session token exists!
  if (!accessToken || Date.now() >= tokenExpiresAt) return;
  if (pushTimer) window.clearTimeout(pushTimer);
  if (!navigator.onLine) {
    emitStatus("offline", "آفلاین — ذخیره محلی شد");
    return;
  }
  emitStatus("syncing", "در حال ذخیره...");
  pushTimer = window.setTimeout(() => { pushToGoogleNow(false); }, 2500);
}

export async function pullAndReconcile(isSignIn = false, userInitiated = false) {
  if (!callbacks) return;
  if (!navigator.onLine) {
    emitStatus("offline", "آفلاین — ذخیره خودکار محلی");
    return;
  }
  let token: string | null = null;
  try {
    token = await getValidToken(isSignIn || userInitiated, userInitiated && !grantedDriveScope);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "خطا در تایید مجوز گوگل";
    emitStatus("error", msg);
    if (userInitiated || isSignIn) callbacks.onToast(msg, "error");
    return;
  }
  if (!token) return;

  if (!grantedDriveScope) {
    const msg = "مجوز دسترسی به گوگل درایو انتخاب نشده است. لطفاً هنگام ورود تیک دسترسی گوگل درایو را بزنید.";
    emitStatus("error", msg);
    callbacks.onToast(msg, "warn");
    return;
  }

  lastPullAt = Date.now();
  try {
    emitStatus("syncing", "همگام‌سازی با حساب گوگل...");
    const meta = getSyncMeta();
    const file = await findAppDataFile(CLOUD_FILE_NAME);
    if (!file) {
      await pushToGoogleNow(true);
      if (userInitiated) callbacks.onToast("همگام‌سازی اولیه با گوگل درایو انجام شد.");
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
        callbacks.replaceState({ ...remote, selectedDate: todayKey(), settings: { ...remote.settings, onboarded: true } }, false);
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
      callbacks.replaceState({ ...remote, selectedDate: callbacks.getState().selectedDate || todayKey() }, false);
      setSyncMeta({ lastSyncedAt: Date.now() });
      emitStatus("synced", "به‌روزرسانی خودکار انجام شد");
      if (userInitiated) callbacks.onToast("اطلاعات از گوگل درایو به‌روزرسانی شد.");
    } else if (localTs > remoteTs) {
      await pushToGoogleNow(true);
      if (userInitiated) callbacks.onToast("تغییرات شما در گوگل درایو ذخیره شد.");
    } else {
      setSyncMeta({ lastSyncedAt: Date.now() });
      emitStatus("synced", "همگام‌سازی خودکار فعال");
      if (userInitiated) callbacks.onToast("اطلاعات شما کاملاً به‌روز و همگام است.");
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "خطا در همگام‌سازی ابری";
    emitStatus("error", msg);
    callbacks.onToast(msg, "error");
  }
}

function decodeJwtPayload(jwt: string): Record<string, unknown> | null {
  try {
    const part = jwt.split(".")[1];
    if (!part) return null;
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
    const bin = atob(b64 + pad);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function completeGoogleIdTokenSignIn(credential: string): Promise<GoogleProfile | null> {
  if (!credential) return null;
  try {
    emitStatus("syncing", "در حال ورود فوری با گوگل...");
    const claims = decodeJwtPayload(credential) || {};
    const bridged = await bridgeGoogleIdTokenToCloud(credential);

    const profile: GoogleProfile = {
      sub: bridged.profile?.sub || String(claims.sub || ""),
      name: bridged.profile?.name || String(claims.name || claims.email || "کاربر گوگل"),
      email: bridged.profile?.email || String(claims.email || ""),
      picture: sanitizeImageUrl(bridged.profile?.picture || String(claims.picture || "")),
    };
    setStoredProfile(profile);
    grantedDriveScope = false;

    if (bridged.ok) {
      emitStatus("synced", "همگام‌سازی ابری فعال");
      callbacks?.onToast(`خوش آمدید ${profile.name}! حساب ابری مدار فعال شد. برای دریافت اطلاعات کانال‌ها و پلی‌لیست‌های یوتیوب، مجوز YouTube را هم جداگانه تأیید کنید.`);
    } else {
      emitStatus("disconnected", "ورود گوگل انجام شد؛ اتصال حساب ابری مدار برقرار نشد.");
      callbacks?.onToast(`خوش آمدید ${profile.name}! برای همگام‌سازی بین دستگاه‌ها باید حساب ابری مدار را متصل کنید.`, "warn");
    }
    return profile;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "خطا در ورود با گوگل";
    emitStatus("error", msg);
    callbacks?.onToast(msg, "error");
    return null;
  }
}

export async function mountGoogleIdButton(
  container: HTMLElement,
  opts: {
    theme?: "dark" | "light";
    onSuccess: (profile: GoogleProfile) => void;
    onBusyChange?: (busy: boolean) => void;
  }
): Promise<boolean> {
  if (!isGoogleAuthConfigured()) return false;
  const ok = await loadGisScript();
  if (!ok || !window.google?.accounts?.id) return false;
  try {
    window.google.accounts.id.initialize({
      client_id: SITE_GOOGLE_CLIENT_ID,
      auto_select: false,
      cancel_on_tap_outside: true,
      itp_support: true,
      ux_mode: "popup",
      callback: async (resp) => {
        if (!resp?.credential) return;
        opts.onBusyChange?.(true);
        try {
          const prof = await completeGoogleIdTokenSignIn(resp.credential);
          if (prof) opts.onSuccess(prof);
        } finally {
          opts.onBusyChange?.(false);
        }
      },
    });
    container.innerHTML = "";
    const width = Math.min(390, Math.max(240, Math.floor(container.clientWidth || 360)));
    window.google.accounts.id.renderButton(container, {
      type: "standard",
      theme: opts.theme === "dark" ? "filled_black" : "outline",
      size: "large",
      text: "continue_with",
      shape: "rectangular",
      width,
      locale: "fa",
    });
    return true;
  } catch {
    return false;
  }
}

export async function signInGoogle(): Promise<GoogleProfile | null> {
  if (!isGoogleAuthConfigured()) {
    callbacks?.onToast("ورود با گوگل هنوز روی این دامنه پیکربندی نشده است.", "warn");
    return null;
  }
  try {
    emitStatus("syncing", "در حال ورود یکپارچه با گوگل (درایو + یوتیوب)...");
    // Unified Single-Flow Sign-In: requests Profile + Google Drive AppData + Official YouTube API ALL AT ONCE!
    // Uses `prompt: ""` + `include_granted_scopes: true` so returning users skip consent automatically.
    const tok = await requestToken("", GOOGLE_SCOPES);
    const profile = await fetchUserProfile();
    if (profile && tok) {
      const bridged = await bridgeGoogleToUniversalCloud(tok, profile);
      if (grantedDriveScope) {
        await pullAndReconcile(false, false);
      }
      if (bridged.ok || grantedDriveScope || grantedYouTubeScope) {
        const connectedCapabilities = [
          bridged.ok ? "حساب ابری مدار" : "",
          grantedDriveScope ? "Google Drive" : "",
          grantedYouTubeScope ? "مجوز YouTube Data API" : "",
        ].filter(Boolean);
        emitStatus("synced", connectedCapabilities.join(" · "));
        const statusText = [
          bridged.ok ? "حساب ابری مدار" : "",
          grantedDriveScope ? "همگام‌سازی Google Drive" : "",
          grantedYouTubeScope ? "دسترسی YouTube API" : "",
        ].filter(Boolean);
        callbacks?.onToast(
          `خوش آمدید ${profile.name}! ${statusText.join(" و ")} فعال شد.`
        );
      } else {
        emitStatus("synced", "ورود گوگل انجام شد؛ مجوز Drive و YouTube یا سرویس ابری فعال نیست");
        callbacks?.onToast(
          `خوش آمدید ${profile.name}! ورود انجام شد، اما هنوز مجوز Drive/YouTube یا حساب ابری فعال نشده است.`,
          "warn"
        );
      }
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
  saveSessionToken(null, 0, false, false);
  grantedDriveScope = false;
  setYouTubeScopeState(false);
  lastUploadedHash = "";
  setStoredProfile(null);
  setSyncMeta({ fileId: null, lastSyncedAt: null });
  emitStatus("disconnected", "ذخیره روی این دستگاه");
  logoutUniversalAccount(true);
  callbacks?.onToast("از حساب کاربری خارج شدید. اطلاعات محلی همچنان محفوظ هستند.");
}

export async function getYouTubeAccessToken(interactive = false): Promise<string | null> {
  if (accessToken && Date.now() < tokenExpiresAt && grantedYouTubeScope) {
    return accessToken;
  }
  if (!navigator.onLine || !isGoogleAuthConfigured()) return null;

  // NEVER trigger Google popup on silent calls
  if (!interactive) return null;

  // Interactive consent request (links Google + Drive + YouTube Readonly in one clean popup)
  const promptMode = "";
  const tok = await requestToken(promptMode, GOOGLE_SCOPES);
  if (!getStoredProfile()) {
    try {
      await fetchUserProfile();
      await pullAndReconcile(true, false);
    } catch {}
  }
  if (!grantedYouTubeScope) {
    throw new Error("مجوز خواندن اطلاعات یوتیوب تایید نشد. لطفاً هنگام ورود تیک دسترسی YouTube را فعال کنید.");
  }
  return tok;
}

export async function connectYouTubeAccount(): Promise<{ ok: boolean; error?: string }> {
  try {
    const tok = await getYouTubeAccessToken(true);
    if (!tok) return { ok: false, error: "اتصال به حساب یوتیوب انجام نشد." };
    callbacks?.onToast("حساب یوتیوب شخصی شما با موفقیت متصل شد!");
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "خطا در اتصال به حساب یوتیوب";
    callbacks?.onToast(msg, "warn");
    return { ok: false, error: msg };
  }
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
    callbacks.replaceState({ ...remote, selectedDate: callbacks.getState().selectedDate || todayKey() }, false);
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
    emitStatus(navigator.onLine ? "synced" : "offline", navigator.onLine ? "متصل به گوگل" : "آفلاین — ذخیره محلی");
    loadGisScript();
  } else {
    emitStatus("disconnected", "ذخیره روی این دستگاه");
    if (isGoogleAuthConfigured()) loadGisScript();
  }

  window.addEventListener("online", () => { if (getStoredProfile() && accessToken && grantedDriveScope) pullAndReconcile(false, false); });
  window.addEventListener("offline", () => { if (getStoredProfile()) emitStatus("offline", "آفلاین — ذخیره محلی"); });
  window.addEventListener("focus", () => {
    if (getStoredProfile() && accessToken && grantedDriveScope && Date.now() - lastPullAt > 60000) pullAndReconcile(false, false);
  });
}
