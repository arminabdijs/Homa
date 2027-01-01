// Homa Ultra-Fast PWA Service Worker (v14.79.0)
const CACHE_NAME = "homa-shell-v14-79";
const SHELL_ASSETS = [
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
      fetch(req, { cache: "no-store" })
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

  // Navigation requests: STRICT network-first (`no-store`) so new deploys NEVER serve stale `index.html` with deleted chunk hashes!
  // Cached `index.html` is ONLY used when genuinely offline (`fetch` rejects).
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req, { cache: "no-store" })
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put("./index.html", copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME);
          const cached =
            (await cache.match("./index.html", { ignoreSearch: true })) ||
            (await cache.match("./", { ignoreSearch: true }));
          return (
            cached ||
            new Response("آفلاین — لطفاً اتصال اینترنت را بررسی کنید.", {
              status: 503,
              headers: { "Content-Type": "text/plain; charset=utf-8" },
            })
          );
        })
    );
    return;
  }

  // Cache-first ONLY for valid immutable Vite JS/CSS/font bundles (NEVER cache 404 HTML responses!)
  if (url.pathname.includes("/assets/")) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          const ct = (res.headers.get("Content-Type") || "").toLowerCase();
          if (res && res.ok && res.type === "basic" && !ct.includes("text/html")) {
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
