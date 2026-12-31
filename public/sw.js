// Homa Ultra-Fast PWA Service Worker (v14.63.0)
const CACHE_NAME = "homa-shell-v14-63";
const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./homa-tab.svg",
  "./favicon.ico",
  "./assets/images/homa-clear-32.png",
  "./assets/images/homa-clear-64.png",
  "./assets/images/homa-clear-192.png",
  "./assets/images/homa-clear-512.png",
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

  // Always network-first for manifest & icons so updates appear immediately
  if (
    url.pathname.endsWith("/manifest.json") ||
    url.pathname.endsWith("/pip-player.html") ||
    url.pathname.endsWith(".svg") ||
    url.pathname.endsWith(".ico") ||
    url.pathname.includes("/assets/images/")
  ) {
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

  // Navigation requests: 4s network-first with instant cached index.html offline fallback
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
          new Promise((resolve) => setTimeout(() => resolve(cached), 4000)),
        ]);
        return winner || cached;
      })()
    );
    return;
  }

  // Cache-first ONLY for immutable content-hashed Vite JS/CSS/font bundles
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

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok && res.type === "basic") {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});
