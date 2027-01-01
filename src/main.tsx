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

// Register PWA Service Worker immediately so Chrome enables "Install" + "Create shortcut" on first visit!
if (
  typeof window !== "undefined" &&
  "serviceWorker" in navigator &&
  (window.location.protocol === "https:" || window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1")
) {
  navigator.serviceWorker.register("./sw.js", { scope: "./", updateViaCache: "none" }).catch(() => {});
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
