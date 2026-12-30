// Bordar Ultra-Fast PWA Service Worker (v14.26.0)
// - Fast 1.8s network-first with instant cached index.html fallback (0ms offline & fast mobile startup!)
// - Cache-first for Vite content-hashed /assets/* (0ms instant load, zero wasted bandwidth)
// - Pre-caches manifest, icons & shell so BOTH "Install" (WebAPK) and "Create shortcut" work reliably
// - Strict pass-through for all external APIs, YouTube, Google & Cloudflare Worker
const CACHE_NAME = "bordar-shell-v14-26";
const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./manifest.json",
  "./favicon.svg",
  "./assets/images/bordar-icon-192.png",
  "./assets/images/bordar-icon-512.png",
  "./assets/images/bordar-icon-maskable-192.png",
  "./assets/images/bordar-icon-maskable-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes("/api/")) return;

  // Navigation requests (installed PWA launch & Chrome shortcut launch):
  // Race fast network (1.8s cap) against cached index.html so app NEVER hangs on slow mobile/filtered networks!
  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached =
          (await cache.match("./index.html", { ignoreSearch: true })) ||
          (await cache.match("./", { ignoreSearch: true }));

        const netFetch = fetch(req, { cache: "no-cache" })
          .then((res) => {
            if (res && res.ok) {
              cache.put("./index.html", res.clone()).catch(() => {});
            }
            return res;
          })
          .catch(() => null);

        if (!cached) {
          const fresh = await netFetch;
          return fresh || new Response("آفلاین — لطفاً اتصال اینترنت را بررسی کنید.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
        }

        // Wait up to 1800ms for fresh HTML; if slow/offline, serve cached shell immediately while network updates cache in background!
        const winner = await Promise.race([
          netFetch.then((r) => r || cached),
          new Promise((resolve) => setTimeout(() => resolve(cached), 1800)),
        ]);
        return winner || cached;
      })()
    );
    return;
  }

  // Cache-first for immutable content-hashed Vite bundles, CSS & fonts (/assets/*)
  if (url.pathname.includes("/assets/")) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && res.ok && res.type === "basic") {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        });
      })
    );
    return;
  }

  // Stale-while-revalidate for manifest, favicon & small static files
  event.respondWith(
    caches.match(req).then((cached) => {
      const net = fetch(req)
        .then((res) => {
          if (res && res.ok && res.type === "basic") {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || net;
    })
  );
});
