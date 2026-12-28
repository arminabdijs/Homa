import { getDeviceId } from "./storage";
import { SITE_SYNC_ENGINE_URL } from "./ytConfig";

type StoredSession = { user?: { uid?: string; mode?: string }; token?: string };
export interface RemotePlaybackState {
  videoId: string;
  positionSec: number;
  durationSec: number;
  percentWatched: number;
  completed: boolean;
  status: "playing" | "paused" | "buffering" | "ended";
  revision: number;
  deviceId: string;
  updatedAt: number;
}
export interface RemotePlaybackHistoryItem extends RemotePlaybackState {}

const REVISION_KEY = "sb_playback_sync_revisions_v1";
const timers = new Map<string, number>();
let deviceRegistration: { key: string; promise: Promise<boolean> } | null = null;
let realtimeSocket: WebSocket | null = null;
let reconnectTimer: number | null = null;

function baseUrl(): string {
  return SITE_SYNC_ENGINE_URL.replace(/\/+$/, "");
}

function session(): StoredSession | null {
  try {
    const raw = localStorage.getItem("sb_universal_session_v1");
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSession;
    return parsed.user?.mode === "cloud" && parsed.token ? parsed : null;
  } catch {
    return null;
  }
}

function revisionStorageKey(): string {
  return `${REVISION_KEY}_${session()?.user?.uid || "anonymous"}`;
}

function readRevisions(): Record<string, number> {
  try { return JSON.parse(localStorage.getItem(revisionStorageKey()) || "{}") as Record<string, number>; }
  catch { return {}; }
}

function writeRevision(videoId: string, revision: number) {
  try {
    const map = readRevisions();
    map[videoId] = revision;
    localStorage.setItem(revisionStorageKey(), JSON.stringify(map));
  } catch {}
}

function makeEventId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID().replace(/-/g, "_");
  return `evt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 14)}`;
}

function deviceType(): string {
  const ua = navigator.userAgent;
  if (/tablet|ipad/i.test(ua)) return "tablet";
  if (/mobile|android|iphone/i.test(ua)) return "mobile";
  return "desktop";
}

async function request<T>(path: string, token: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${baseUrl()}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(init.headers || {}),
    },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(String(data?.error || `HTTP_${response.status}`));
    Object.assign(error, { status: response.status, data });
    throw error;
  }
  return data as T;
}

async function ensureDevice(token: string): Promise<boolean> {
  const uid = session()?.user?.uid || "unknown";
  if (deviceRegistration?.key === uid) return deviceRegistration.promise;
  const deviceId = getDeviceId();
  const promise = request("/api/v1/devices", token, {
    method: "POST",
    body: JSON.stringify({ deviceId, deviceName: navigator.userAgent.slice(0, 72), deviceType: deviceType() }),
  }).then(() => true).catch(() => false).finally(() => {
    if (deviceRegistration?.key === uid) deviceRegistration = null;
  });
  deviceRegistration = { key: uid, promise };
  return promise;
}

export async function getRemotePlaybackState(videoId: string): Promise<RemotePlaybackState | null> {
  if (!baseUrl() || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return null;
  const current = session();
  if (!current?.token) return null;
  try {
    const data = await request<{ state: RemotePlaybackState | null; revision: number }>(
      `/api/v1/playback/${encodeURIComponent(videoId)}`, current.token
    );
    if (data.state) writeRevision(videoId, data.revision);
    return data.state;
  } catch {
    return null;
  }
}

async function pushProgress(videoId: string, positionSec: number, durationSec: number) {
  const current = session();
  if (!current?.token || !baseUrl()) return;
  if (!(await ensureDevice(current.token))) return;
  const deviceId = getDeviceId();
  const revisions = readRevisions();
  let revision = revisions[videoId];
  if (!Number.isSafeInteger(revision)) {
    const remote = await getRemotePlaybackState(videoId);
    revision = remote?.revision || 0;
  }

  const body = {
    deviceId,
    eventId: makeEventId(),
    positionSec,
    durationSec,
    status: "playing",
    expectedRevision: revision,
  };
  try {
    const result = await request<{ revision: number }>(
      `/api/v1/playback/${encodeURIComponent(videoId)}`, current.token,
      { method: "PUT", body: JSON.stringify(body) }
    );
    writeRevision(videoId, result.revision);
  } catch (error) {
    const detail = error as Error & { status?: number; data?: { revision?: number } };
    if (detail.status === 409 && Number.isSafeInteger(detail.data?.revision)) {
      writeRevision(videoId, Number(detail.data?.revision));
    }
  }
}

export function schedulePlaybackProgressSync(videoId: string, positionSec: number, durationSec: number) {
  if (!baseUrl() || !session()?.token || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return;
  const old = timers.get(videoId);
  if (old) window.clearTimeout(old);
  const timer = window.setTimeout(() => {
    timers.delete(videoId);
    void pushProgress(videoId, positionSec, durationSec);
  }, 900);
  timers.set(videoId, timer);
}

export async function fetchRemotePlaybackHistory(): Promise<RemotePlaybackHistoryItem[]> {
  const current = session();
  if (!current?.token || !baseUrl()) return [];
  const out: RemotePlaybackHistoryItem[] = [];
  let before = Date.now() + 1;
  let beforeVideoId = "~";
  for (let page = 0; page < 5; page++) {
    try {
      const data = await request<{ items: RemotePlaybackHistoryItem[] }>(
        `/api/v1/history?limit=100&before=${before}&beforeVideoId=${encodeURIComponent(beforeVideoId)}`, current.token
      );
      const items = Array.isArray(data.items) ? data.items : [];
      out.push(...items);
      if (items.length < 100) break;
      const last = items[items.length - 1];
      before = last.updatedAt;
      beforeVideoId = last.videoId;
      if (!Number.isFinite(before) || before <= 0 || !beforeVideoId) break;
    } catch {
      break;
    }
  }
  for (const item of out) writeRevision(item.videoId, item.revision);
  return out;
}

export async function importLegacyPlaybackProgress(
  items: Array<{ videoId: string; progressSec: number; durationSec: number; completed?: boolean; watchedAt?: number }>
): Promise<void> {
  const current = session();
  if (!current?.token || !baseUrl() || !items.length) return;
  if (!(await ensureDevice(current.token))) return;
  const deviceId = getDeviceId();
  for (let offset = 0; offset < items.length; offset += 100) {
    const chunk = items.slice(offset, offset + 100);
    try {
      await request("/api/v1/import", current.token, {
        method: "POST",
        body: JSON.stringify({ deviceId, items: chunk }),
      });
    } catch {
      return;
    }
  }
}

export function connectPlaybackRealtime(onState: (state: RemotePlaybackState) => void) {
  const current = session();
  if (!current?.token || !baseUrl() || typeof WebSocket === "undefined") return () => {};
  let disposed = false;

  const connect = async () => {
    if (disposed || document.visibilityState === "hidden") return;
    try {
      const ticketData = await request<{ ticket: string }>("/api/v1/sync-ticket", current.token!, { method: "POST", body: "{}" });
      if (disposed) return;
      const wsUrl = new URL(`${baseUrl()}/api/v1/sync`);
      wsUrl.protocol = wsUrl.protocol === "https:" ? "wss:" : "ws:";
      wsUrl.searchParams.set("ticket", ticketData.ticket);
      const socket = new WebSocket(wsUrl.toString());
      realtimeSocket = socket;
      socket.onmessage = (event) => {
        try {
          const payload = JSON.parse(String(event.data)) as { type?: string; state?: RemotePlaybackState };
          if (payload.type === "PLAYBACK_UPDATED" && payload.state) {
            writeRevision(payload.state.videoId, payload.state.revision);
            onState(payload.state);
          }
        } catch {}
      };
      socket.onclose = () => {
        if (!disposed) reconnectTimer = window.setTimeout(() => { void connect(); }, 3500);
      };
      socket.onerror = () => socket.close();
    } catch {
      if (!disposed) reconnectTimer = window.setTimeout(() => { void connect(); }, 5000);
    }
  };

  void connect();
  return () => {
    disposed = true;
    if (reconnectTimer) window.clearTimeout(reconnectTimer);
    realtimeSocket?.close();
    realtimeSocket = null;
  };
}
