import React from "react";
import ReactDOM from "react-dom/client";
import "./index.css";
import { App } from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { initPwaManager } from "./lib/pwa";


// Immediately refresh browser tab favicon to bust Brave/Chrome's persistent SQLite Favicons DB cache
if (typeof document !== "undefined") {
  try {
    const existingIcons = document.querySelectorAll('link[rel="icon"], link[rel="shortcut icon"]');
    existingIcons.forEach((el) => el.parentNode?.removeChild(el));
    const svgLink = document.createElement("link");
    svgLink.rel = "icon";
    svgLink.type = "image/svg+xml";
    svgLink.href = "./homa-tab.svg?v=1436";
    document.head.appendChild(svgLink);
    const pngLink = document.createElement("link");
    pngLink.rel = "icon";
    pngLink.type = "image/png";
    pngLink.sizes = "64x64";
    pngLink.href = "./assets/images/homa-clear-64.png?v=1436";
    document.head.appendChild(pngLink);
  } catch {}
}

// Capture Chrome/Android/Desktop `beforeinstallprompt` immediately before first paint
initPwaManager();

// Auto-recover from Vite dynamic-import preload errors after a fresh deploy (ZERO crash screen!)
if (typeof window !== "undefined") {
  window.addEventListener("vite:preloadError", (evt) => {
    evt.preventDefault();
    try {
      const last = Number(sessionStorage.getItem("homa_chunk_reload_at") || "0");
      if (Date.now() - last > 15000) {
        sessionStorage.setItem("homa_chunk_reload_at", String(Date.now()));
        window.location.reload();
      }
    } catch {
      window.location.reload();
    }
  });
}

// Register PWA Service Worker immediately & reload cleanly once when a new deploy activates!
if (
  typeof window !== "undefined" &&
  "serviceWorker" in navigator &&
  (window.location.protocol === "https:" || window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1")
) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.register("./sw.js", { scope: "./", updateViaCache: "none" }).then((reg) => {
    reg.update().catch(() => {});
  }).catch(() => {});
  if (hadController) {
    let swReloaded = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (swReloaded) return;
      swReloaded = true;
      try {
        const last = Number(sessionStorage.getItem("homa_sw_reload_at") || "0");
        if (Date.now() - last > 20000) {
          sessionStorage.setItem("homa_sw_reload_at", String(Date.now()));
          window.location.reload();
        }
      } catch {}
    });
  }
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
