# Independent Playback Sync Engine

This is a separate Cloudflare Worker for per-account playback progress, device registration, revision-safe writes, watch history, and realtime notifications. It does not proxy or re-host YouTube media. Video playback remains on the user's device.

## Architecture

- Worker: authenticated REST API and short-lived WebSocket tickets.
- D1: authoritative playback progress, device registry, idempotency events, and session records.
- Durable Objects: one realtime room per account for cross-device notifications.
- Existing auth: validates the same HS256 bearer token issued by `cloudflare-worker/yt-proxy.js`.
- Existing KV: bound as `SB_KV` only to read `sys:jwt_secret` when the existing Worker does not use an explicit `AUTH_SECRET`.

## Important compatibility requirement

The new Worker must use the exact same JWT signing secret as the existing YouTube Worker:

1. Preferred: set the same `AUTH_SECRET` secret on both Workers.
2. Otherwise: bind the exact same KV namespace to both Workers as `SB_KV`, and ensure the existing Worker has already created `sys:jwt_secret`.

Do not create a new KV namespace for this binding. A different namespace or secret will make every existing login token fail validation.

## Provisioning

Run these commands from this directory with Wrangler authenticated to the Cloudflare account that owns the current YouTube Worker:

```bash
npm install
npx wrangler login
npx wrangler d1 create second-brain-playback
```

Copy the returned database ID into `wrangler.toml` at `[[d1_databases]].database_id`.

In `wrangler.toml`, replace `REPLACE_WITH_EXISTING_SB_KV_NAMESPACE_ID` with the ID of the existing `SB_KV` namespace. The namespace ID can be read from the current Worker's bindings in the Cloudflare dashboard.

Apply the schema:

```bash
npx wrangler d1 migrations apply second-brain-playback --remote
```

Set the shared JWT secret if the current Worker uses `AUTH_SECRET`:

```bash
npx wrangler secret put AUTH_SECRET
```

Enter exactly the same value configured on the existing Worker. If the existing Worker uses the KV-generated secret instead, leave `AUTH_SECRET` unset and bind the existing KV namespace.

Set exact frontend origins in `ALLOWED_ORIGINS` (comma-separated). For example, use the GitHub Pages origin and any verified custom domain; do not guess the origin.

Deploy:

```bash
npx wrangler deploy
```

The deployment URL is printed by Wrangler. Add it to the frontend build as `VITE_SYNC_ENGINE_URL` only after the health endpoint responds successfully.

## API

All endpoints except `/health` and the short-lived-ticket WebSocket handshake require the existing bearer JWT.

- `POST /api/v1/devices` — register a device: `{ deviceId, deviceName, deviceType }`.
- `GET /api/v1/playback/:videoId` — get the authoritative state and current revision.
- `PUT /api/v1/playback/:videoId` — compare-and-swap progress write. Body: `{ deviceId, eventId, positionSec, durationSec, status, expectedRevision }`.
- `GET /api/v1/history?limit=50&before=<unix-ms>` — list the account's latest progress records.
- `POST /api/v1/sync-ticket` — issue a 45-second ticket for browser WebSocket clients.
- `GET /api/v1/sync?ticket=...` — WebSocket upgrade; use a ticket immediately and never persist it.

## Consistency model

Each video has a monotonically increasing server revision. A client reads the current revision before writing and supplies it as `expectedRevision`. A stale writer receives HTTP 409 with the canonical state and must reconcile rather than blindly overwriting it. Event IDs are idempotent per account. A successful write is committed to D1 before a realtime notification is broadcast. Realtime delivery is advisory; D1 remains authoritative.

The server accepts explicit backward seeks; it does not use `MAX(position)`, because seeking backwards is a legitimate player action. Completion is retained as an explicit terminal state when the client reports `ended` or reaches the configured completion threshold.

## Current rollout boundary

This commit creates the independent backend and database schema. It does not replace the existing whole-planner cloud snapshot API, change YouTube stream resolution, or automatically deploy Cloudflare resources. Frontend integration is included behind the optional `VITE_SYNC_ENGINE_URL` setting. When the variable is empty, the existing app behavior remains unchanged. Once the Worker is provisioned, set the GitHub Actions secret `VITE_SYNC_ENGINE_URL` to its deployed HTTPS URL and rebuild the frontend. The current client migrates up to 500 local watch-progress records per signed-in account, fetches the canonical server history, sends subsequent player progress writes, and listens for realtime updates.
