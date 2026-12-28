# Cloudflare Worker setup

This Worker serves the YouTube relay and the optional cross-device account service.

## Required Cloudflare configuration

1. Create a KV namespace:

   npx wrangler kv namespace create SB_KV

2. Bind that namespace to the Worker using the binding name SB_KV. You can do this in the Cloudflare dashboard (Worker → Settings → Bindings → KV namespace), or add the following to a Wrangler configuration file and replace the namespace ID:

   ```toml
   [[kv_namespaces]]
   binding = "SB_KV"
   id = "YOUR_KV_NAMESPACE_ID"
   ```

3. Configure the Google OAuth client ID used by the web app. The Worker variable GOOGLE_CLIENT_ID must match the browser build variable VITE_GOOGLE_CLIENT_ID exactly. The Worker uses it to validate the Google ID-token audience.

   npx wrangler secret put GOOGLE_CLIENT_ID

4. Optionally configure a persistent JWT signing secret of at least 32 characters:

   npx wrangler secret put AUTH_SECRET

   When omitted, the Worker generates a cryptographically random secret and stores it in KV under sys:jwt_secret. Existing KV value takes precedence so deployed sessions are not invalidated by a later configuration change. Do not delete the KV namespace: it contains accounts, cloud state, snapshots, rate-limit counters, the Google subject mapping, and the JWT signing secret.

5. Enable YouTube Data API v3 in the Google Cloud project. Configure the OAuth consent screen, authorized JavaScript origins, and required scopes. The app requests Google Drive AppData and YouTube access; a user must explicitly grant the relevant permissions.

## Deploy

From the repository root:

```sh
npx wrangler deploy cloudflare-worker/yt-proxy.js --name second-brain-yt
```

Set the resulting Worker URL as the build variable VITE_YT_PROXY_URL (for example, as a GitHub Actions repository secret). Set VITE_GOOGLE_CLIENT_ID as a GitHub Actions secret too. These are build-time variables because Vite embeds VITE_* values in browser assets.

Never put AUTH_SECRET, Cloudflare API tokens, service credentials, or other private keys in a VITE_* variable or commit them to the repository.

## What the account service provides

- Cloud registration/login requires the SB_KV binding. Without it, the API returns KV_NOT_BOUND; the browser can still create an explicitly local-only account, but it does not sync to another device.
- Google Identity sign-in proves identity and can create a cloud session. It does not by itself grant Google Drive or YouTube API scopes. The user must separately grant OAuth permissions for those products.
- The YouTube OAuth access token is a per-browser/session credential and is not copied through cloud sync. Each device that needs direct YouTube API access must complete its own Google/YouTube consent flow.
- The Worker uses KV for cloud state and rate limiting. KV is eventually consistent and does not provide an atomic compare-and-swap transaction. Concurrent writes from multiple devices can still race. For strict conflict-free multi-device writes, move the state endpoint to a Durable Object or a transactional database such as D1 with an appropriate revision/merge design.
- Keep backups of the KV namespace. Losing it also loses the stored accounts, state, snapshots, Google subject mapping, and generated JWT signing secret.

## YouTube API limits

The official YouTube Data API exposes user subscriptions, user-created playlists, liked videos, the authenticated channel's system Uploads playlist, and playlist items when the user grants OAuth access. It does not expose a user's private watch history or the system-managed Watch Later playlist. The app tracks progress in its own state when its player receives playback-time updates. Google Takeout can import historical watch entries, but does not provide a precise watch percentage for each item.

A successful static build or Worker unit/integration test does not replace testing against a real Google account, a deployed Worker/KV namespace, and physical mobile/desktop browsers.
