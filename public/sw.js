// Bordar Ultra-Fast PWA Service Worker (v14.30.0)
// - Network-first for manifest.json so Chrome WebAPK installer always sees the live manifest
// - Fast 1.8s network-first with instant cached index.html fallback for navigations
// - Cache-first for immutable Vite content-hashed bundles & fonts (/assets/* excluding /assets/images/*)
// - Strict pass-through for all external APIs, YouTube, Google & Cloudflare Worker
const CACHE_NAME = "bordar-shell-v14-30";
const SHELL_ASSETS = [
  "./",
  "./index.html",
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

  // Always network-first for manifest.json so Chrome WebAPK minting never sees a stale cached manifest!
  if (url.pathname.endsWith("/manifest.json")) {
    event.respondWith(
      fetch(req, { cache: "no-cache" })
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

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
          return (
            fresh ||
            new Response("آفلاین — لطفاً اتصال اینترنت را بررسی کنید.", {
              status: 503,
              headers: { "Content-Type": "text/plain; charset=utf-8" },
            })
          );
        }

        const winner = await Promise.race([
          netFetch.then((r) => r || cached),
          new Promise((resolve) => setTimeout(() => resolve(cached), 1800)),
        ]);
        return winner || cached;
      })()
    );
    return;
  }

  // Cache-first ONLY for immutable content-hashed Vite JS/CSS/font bundles (never static `/assets/images/`)
  if (url.pathname.includes("/assets/") && !url.pathname.includes("/assets/images/")) {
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

  // Stale-while-revalidate for icons & small static files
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
