export interface Env {
  DB: D1Database;
  SB_KV?: KVNamespace;
  AUTH_SECRET?: string;
  ALLOWED_ORIGINS?: string;
  SYNC_ROOMS: DurableObjectNamespace;
}

type Session = { uid: string; identifier?: string; displayName?: string; exp?: number; scope?: string };
type PlaybackStatus = "playing" | "paused" | "buffering" | "ended";

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const DEVICE_ID_RE = /^[a-zA-Z0-9_-]{8,100}$/;
const EVENT_ID_RE = /^[a-zA-Z0-9_-]{12,120}$/;
const STATUSES = new Set<PlaybackStatus>(["playing", "paused", "buffering", "ended"]);

function json(data: unknown, status = 200, headers: HeadersInit = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...headers } });
}

function cors(request: Request, env: Env): Headers {
  const headers = new Headers();
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || "*").split(",").map((x) => x.trim()).filter(Boolean);
  if (allowed.includes("*")) headers.set("Access-Control-Allow-Origin", "*");
  else if (origin && allowed.includes(origin)) headers.set("Access-Control-Allow-Origin", origin);
  headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
  headers.set("Access-Control-Expose-Headers", "ETag");
  headers.set("Access-Control-Max-Age", "86400");
  headers.set("Vary", "Origin");
  return headers;
}

function b64urlDecode(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function b64urlEncode(value: Uint8Array): string {
  let binary = "";
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}

async function jwtSecret(env: Env): Promise<string | null> {
  const configured = env.AUTH_SECRET?.trim();
  if (configured && configured.length >= 16) return configured;
  // Backward-compatible with the existing Worker: it stores its generated JWT key here.
  const shared = await env.SB_KV?.get("sys:jwt_secret");
  return shared && shared.length >= 16 ? shared : null;
}

async function verifyJwt(token: string, secret: string): Promise<Session | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[0]))) as { alg?: string };
    if (header.alg !== "HS256") return null;
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(parts[0] + "." + parts[1])));
    if (!constantTimeEqual(parts[2], b64urlEncode(signature))) return null;
    const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1]))) as Session;
    if (!payload.uid || typeof payload.uid !== "string" || (payload.exp && Date.now() / 1000 > payload.exp)) return null;
    return payload;
  } catch {
    return null;
  }
}

async function authenticate(request: Request, env: Env): Promise<Session | null> {
  const authorization = request.headers.get("Authorization") || "";
  if (!authorization.startsWith("Bearer ")) return null;
  const secret = await jwtSecret(env);
  if (!secret) return null;
  return verifyJwt(authorization.slice(7).trim(), secret);
}

async function signTicket(uid: string, secret: string): Promise<string> {
  const header = b64urlEncode(new TextEncoder().encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const payload = b64urlEncode(new TextEncoder().encode(JSON.stringify({ uid, scope: "playback-sync", exp: Math.floor(Date.now() / 1000) + 45 })));
  const input = header + "." + payload;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(input)));
  return input + "." + b64urlEncode(signature);
}

export function validateProgress(body: Record<string, unknown>) {
  const videoId = String(body.videoId || "");
  const deviceId = String(body.deviceId || "");
  const eventId = String(body.eventId || "");
  const positionSec = Number(body.positionSec);
  const durationSec = Number(body.durationSec);
  const expectedRevision = Number(body.expectedRevision);
  const status = String(body.status || "paused") as PlaybackStatus;
  if (!VIDEO_ID_RE.test(videoId)) return { error: "INVALID_VIDEO_ID" };
  if (!DEVICE_ID_RE.test(deviceId)) return { error: "INVALID_DEVICE_ID" };
  if (!EVENT_ID_RE.test(eventId)) return { error: "INVALID_EVENT_ID" };
  if (!Number.isFinite(positionSec) || positionSec < 0 || positionSec > 86400) return { error: "INVALID_POSITION" };
  if (!Number.isFinite(durationSec) || durationSec < 0 || durationSec > 86400) return { error: "INVALID_DURATION" };
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) return { error: "INVALID_REVISION" };
  if (!STATUSES.has(status)) return { error: "INVALID_STATUS" };
  const safePosition = durationSec > 0 ? Math.min(positionSec, durationSec) : positionSec;
  const percent = durationSec > 0 ? Math.min(100, Math.round((safePosition / durationSec) * 10000) / 100) : 0;
  const completed = status === "ended" || (durationSec > 20 && percent >= 90);
  return { videoId, deviceId, eventId, positionSec: completed && durationSec > 0 ? durationSec : safePosition, durationSec, expectedRevision, status: completed ? "ended" as const : status, percent: completed ? 100 : percent, completed };
}

async function broadcast(env: Env, uid: string, event: unknown) {
  try {
    const id = env.SYNC_ROOMS.idFromName(uid);
    const stub = env.SYNC_ROOMS.get(id);
    await stub.fetch("https://sync-room/broadcast", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(event),
    });
  } catch {
    // Persistence is authoritative; a transient realtime fan-out failure must not fail the write.
  }
}

export class SyncRoom {
  constructor(private readonly state: DurableObjectState, private readonly env: Env) {}

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if ((url.pathname === "/connect" || url.pathname === "/api/v1/sync") && request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      this.state.acceptWebSocket(server);
      server.send(JSON.stringify({ type: "SYNC_CONNECTED", at: Date.now() }));
      return new Response(null, { status: 101, webSocket: client });
    }
    if (url.pathname === "/broadcast" && request.method === "POST") {
      const payload = await request.text();
      for (const socket of this.state.getWebSockets()) {
        try { socket.send(payload); } catch { try { socket.close(1011, "send failed"); } catch {} }
      }
      return json({ ok: true });
    }
    return json({ error: "NOT_FOUND" }, 404);
  }

  webSocketMessage(socket: WebSocket, message: string | ArrayBuffer) {
    if (message === "ping") {
      try { socket.send(JSON.stringify({ type: "PONG", at: Date.now() })); } catch {}
    }
  }

  webSocketClose(socket: WebSocket, code: number, reason: string) {
    try { socket.close(code, reason); } catch {}
  }

  webSocketError(socket: WebSocket) {
    try { socket.close(1011, "socket error"); } catch {}
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const headers = cors(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (path === "/" || path === "/health") {
        return json({ ok: true, service: "second-brain-playback-sync", version: "1.0.0", database: Boolean(env.DB), realtime: Boolean(env.SYNC_ROOMS) }, 200, headers);
      }

      if (path === "/api/v1/sync" && request.method === "GET") {
        const ticket = url.searchParams.get("ticket") || "";
        const secret = await jwtSecret(env);
        if (!secret) return json({ error: "AUTH_SECRET_UNAVAILABLE" }, 503, headers);
        const session = await verifyJwt(ticket, secret);
        if (!session || session.scope !== "playback-sync") return json({ error: "INVALID_SYNC_TICKET" }, 401, headers);
        const id = env.SYNC_ROOMS.idFromName(session.uid);
        return env.SYNC_ROOMS.get(id).fetch(request);
      }

      const session = await authenticate(request, env);
      if (!session) return json({ error: "UNAUTHORIZED" }, 401, headers);

      if (path === "/api/v1/sync-ticket" && request.method === "POST") {
        const secret = await jwtSecret(env);
        if (!secret) return json({ error: "AUTH_SECRET_UNAVAILABLE" }, 503, headers);
        return json({ ok: true, ticket: await signTicket(session.uid, secret), expiresIn: 45 }, 200, headers);
      }

      if (path === "/api/v1/devices" && request.method === "POST") {
        const body = await request.json().catch(() => ({})) as Record<string, unknown>;
        const deviceId = String(body.deviceId || "");
        const deviceName = String(body.deviceName || "Unknown device").replace(/[\r\n<>]/g, " ").trim().slice(0, 80) || "Unknown device";
        const deviceType = String(body.deviceType || "unknown").slice(0, 24);
        if (!DEVICE_ID_RE.test(deviceId)) return json({ error: "INVALID_DEVICE_ID" }, 400, headers);
        const now = Date.now();
        await env.DB.prepare(
          `INSERT INTO playback_devices (uid, device_id, device_name, device_type, created_at, last_seen_at, revoked_at)
           VALUES (?, ?, ?, ?, ?, ?, NULL)
           ON CONFLICT(uid, device_id) DO UPDATE SET device_name = excluded.device_name, device_type = excluded.device_type, last_seen_at = excluded.last_seen_at, revoked_at = NULL`
        ).bind(session.uid, deviceId, deviceName, deviceType, now, now).run();
        return json({ ok: true, deviceId, registeredAt: now }, 201, headers);
      }

      const stateMatch = path.match(/^\/api\/v1\/playback\/([a-zA-Z0-9_-]{11})$/);
      if (stateMatch && request.method === "GET") {
        const videoId = stateMatch[1];
        const row = await env.DB.prepare(
          "SELECT video_id, position_sec, duration_sec, percent_watched, completed, status, revision, last_device_id, updated_at FROM playback_progress WHERE uid = ? AND video_id = ?"
        ).bind(session.uid, videoId).first<Record<string, unknown>>();
        return json({ ok: true, state: row ? {
          videoId: row.video_id, positionSec: row.position_sec, durationSec: row.duration_sec,
          percentWatched: row.percent_watched, completed: Boolean(row.completed), status: row.status,
          revision: row.revision, deviceId: row.last_device_id, updatedAt: row.updated_at,
        } : null, revision: Number(row?.revision || 0) }, 200, headers);
      }

      if (stateMatch && request.method === "PUT") {
        const body = await request.json().catch(() => ({})) as Record<string, unknown>;
        const value = validateProgress({ ...body, videoId: stateMatch[1] });
        if ("error" in value) return json({ error: value.error }, 400, headers);

        const device = await env.DB.prepare(
          "SELECT device_id FROM playback_devices WHERE uid = ? AND device_id = ? AND revoked_at IS NULL"
        ).bind(session.uid, value.deviceId).first();
        if (!device) return json({ error: "DEVICE_NOT_REGISTERED" }, 403, headers);

        const duplicate = await env.DB.prepare(
          "SELECT event_id FROM playback_events WHERE uid = ? AND event_id = ?"
        ).bind(session.uid, value.eventId).first();
        if (duplicate) {
          const current = await env.DB.prepare(
            "SELECT video_id, position_sec, duration_sec, percent_watched, completed, status, revision, last_device_id, updated_at FROM playback_progress WHERE uid = ? AND video_id = ?"
          ).bind(session.uid, value.videoId).first<Record<string, unknown>>();
          return json({ ok: true, duplicate: true, state: current, revision: Number(current?.revision || 0) }, 200, headers);
        }

        const now = Date.now();
        const nextRevision = value.expectedRevision + 1;
        const upsert = env.DB.prepare(
          `INSERT INTO playback_progress
             (uid, video_id, position_sec, duration_sec, percent_watched, completed, status, revision, last_event_id, last_device_id, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
           ON CONFLICT(uid, video_id) DO UPDATE SET
             position_sec = excluded.position_sec,
             duration_sec = CASE WHEN excluded.duration_sec > 0 THEN excluded.duration_sec ELSE playback_progress.duration_sec END,
             percent_watched = CASE WHEN excluded.completed = 1 OR playback_progress.completed = 1 THEN 100 ELSE excluded.percent_watched END,
             completed = CASE WHEN excluded.completed = 1 OR playback_progress.completed = 1 THEN 1 ELSE 0 END,
             status = CASE WHEN excluded.completed = 1 OR playback_progress.completed = 1 THEN 'ended' ELSE excluded.status END,
             revision = playback_progress.revision + 1,
             last_event_id = excluded.last_event_id,
             last_device_id = excluded.last_device_id,
             updated_at = excluded.updated_at
           WHERE playback_progress.revision = ?`
        ).bind(
          session.uid, value.videoId, value.positionSec, value.durationSec, value.percent, value.completed ? 1 : 0,
          value.status, value.eventId, value.deviceId, now, value.expectedRevision
        );
        const saveEvent = env.DB.prepare(
          `INSERT OR IGNORE INTO playback_events
             (uid, event_id, device_id, video_id, event_type, position_sec, duration_sec, expected_revision, result_revision, outcome, created_at)
           SELECT ?, ?, ?, ?, 'PROGRESS', ?, ?, ?, ?, 'accepted', ?
           FROM playback_progress WHERE uid = ? AND video_id = ? AND revision = ? AND last_event_id = ?`
        ).bind(
          session.uid, value.eventId, value.deviceId, value.videoId, value.positionSec, value.durationSec,
          value.expectedRevision, nextRevision, now, session.uid, value.videoId, nextRevision, value.eventId
        );
        const touchDevice = env.DB.prepare(
          "UPDATE playback_devices SET last_seen_at = ? WHERE uid = ? AND device_id = ?"
        ).bind(now, session.uid, value.deviceId);
        const touchSession = env.DB.prepare(
          `INSERT INTO playback_sessions (uid, device_id, video_id, status, updated_at)
           SELECT ?, ?, ?, ?, ? FROM playback_progress
           WHERE uid = ? AND video_id = ? AND revision = ? AND last_event_id = ?
           ON CONFLICT(uid, device_id) DO UPDATE SET video_id = excluded.video_id, status = excluded.status, updated_at = excluded.updated_at`
        ).bind(session.uid, value.deviceId, value.videoId, value.status, now, session.uid, value.videoId, nextRevision, value.eventId);
        const results = await env.DB.batch([upsert, saveEvent, touchDevice, touchSession]);
        const changed = Number(results[0]?.meta?.changes || 0);
        if (!changed) {
          const [current, replay] = await Promise.all([
            env.DB.prepare(
              "SELECT video_id, position_sec, duration_sec, percent_watched, completed, status, revision, last_device_id, updated_at FROM playback_progress WHERE uid = ? AND video_id = ?"
            ).bind(session.uid, value.videoId).first<Record<string, unknown>>(),
            env.DB.prepare("SELECT event_id FROM playback_events WHERE uid = ? AND event_id = ?")
              .bind(session.uid, value.eventId).first(),
          ]);
          if (replay) return json({ ok: true, duplicate: true, state: current, revision: Number(current?.revision || 0) }, 200, headers);
          return json({ error: "REVISION_CONFLICT", state: current, revision: Number(current?.revision || 0) }, 409, headers);
        }

        const state = {
          videoId: value.videoId, positionSec: value.positionSec, durationSec: value.durationSec,
          percentWatched: value.percent, completed: value.completed, status: value.status,
          revision: nextRevision, deviceId: value.deviceId, updatedAt: now,
        };
        await broadcast(env, session.uid, { type: "PLAYBACK_UPDATED", state });
        return json({ ok: true, state, revision: nextRevision }, 200, headers);
      }

      if (path === "/api/v1/import" && request.method === "POST") {
        const body = await request.json().catch(() => ({})) as Record<string, unknown>;
        const deviceId = String(body.deviceId || "");
        const items = Array.isArray(body.items) ? body.items.slice(0, 100) as Array<Record<string, unknown>> : [];
        if (!DEVICE_ID_RE.test(deviceId) || !items.length) return json({ error: "INVALID_IMPORT" }, 400, headers);
        const device = await env.DB.prepare(
          "SELECT device_id FROM playback_devices WHERE uid = ? AND device_id = ? AND revoked_at IS NULL"
        ).bind(session.uid, deviceId).first();
        if (!device) return json({ error: "DEVICE_NOT_REGISTERED" }, 403, headers);

        const now = Date.now();
        const statements = items.flatMap((item) => {
          const videoId = String(item.videoId || "");
          const duration = Number(item.durationSec) || 0;
          const position = Number(item.progressSec) || 0;
          if (!VIDEO_ID_RE.test(videoId) || !Number.isFinite(duration) || duration < 0 || duration > 86400 || !Number.isFinite(position) || position < 0) return [];
          const completed = Boolean(item.completed);
          const safeDuration = Math.floor(duration);
          const safePosition = completed && safeDuration > 0 ? safeDuration : Math.min(Math.floor(position), safeDuration || 86400);
          const percent = completed ? 100 : safeDuration > 0 ? Math.min(100, Math.round((safePosition / safeDuration) * 100)) : 0;
          const eventId = `legacy_${deviceId}_${videoId}`.slice(0, 120);
          return [env.DB.prepare(
            `INSERT OR IGNORE INTO playback_progress
              (uid, video_id, position_sec, duration_sec, percent_watched, completed, status, revision, last_event_id, last_device_id, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
          ).bind(session.uid, videoId, safePosition, safeDuration, percent, completed ? 1 : 0, completed ? "ended" : "paused", eventId, deviceId, now)];
        });
        if (statements.length) await env.DB.batch(statements);
        await env.DB.prepare("UPDATE playback_devices SET last_seen_at = ? WHERE uid = ? AND device_id = ?")
          .bind(now, session.uid, deviceId).run();
        return json({ ok: true, received: items.length, importedCandidates: statements.length }, 200, headers);
      }

      if (path === "/api/v1/history" && request.method === "GET") {
        const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 50));
        const before = Math.max(0, Number(url.searchParams.get("before")) || Date.now() + 1);
        const beforeVideoId = url.searchParams.get("beforeVideoId") || "~";
        const result = await env.DB.prepare(
          "SELECT video_id, position_sec, duration_sec, percent_watched, completed, status, revision, last_device_id, updated_at FROM playback_progress WHERE uid = ? AND (updated_at < ? OR (updated_at = ? AND video_id < ?)) ORDER BY updated_at DESC, video_id DESC LIMIT ?"
        ).bind(session.uid, before, before, beforeVideoId, limit).all<Record<string, unknown>>();
        return json({ ok: true, items: (result.results || []).map((row) => ({
          videoId: row.video_id, positionSec: row.position_sec, durationSec: row.duration_sec,
          percentWatched: row.percent_watched, completed: Boolean(row.completed), status: row.status,
          revision: row.revision, deviceId: row.last_device_id, updatedAt: row.updated_at,
        })) }, 200, headers);
      }

      return json({ error: "NOT_FOUND" }, 404, headers);
    } catch (error) {
      return json({ error: "INTERNAL_ERROR", message: error instanceof Error ? error.message.slice(0, 180) : "Unexpected error" }, 500, headers);
    }
  },
};
