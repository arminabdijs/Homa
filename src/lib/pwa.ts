// Complete PWA Install & Display-Mode Manager (Android WebAPK, Desktop Chrome/Brave/Edge & iOS)

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
  prompt(): Promise<void>;
}

export interface PwaStatus {
  canInstall: boolean;
  isStandalone: boolean;
  isIOS: boolean;
  isAndroid: boolean;
  installing: boolean;
  swReady: boolean;
}

type Listener = (status: PwaStatus) => void;

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let installing = false;
let swReady = false;
let initialized = false;
const listeners = new Set<Listener>();

function detectStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return Boolean(
    window.matchMedia?.("(display-mode: standalone)").matches ||
      window.matchMedia?.("(display-mode: window-controls-overlay)").matches ||
      nav.standalone === true ||
      document.referrer.startsWith("android-app://")
  );
}

function detectPlatform(): { isIOS: boolean; isAndroid: boolean } {
  if (typeof navigator === "undefined") return { isIOS: false, isAndroid: false };
  const ua = navigator.userAgent || "";
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  return { isIOS, isAndroid };
}

export function getPwaStatus(): PwaStatus {
  const { isIOS, isAndroid } = detectPlatform();
  const isStandalone = detectStandalone();
  return {
    canInstall: Boolean(deferredPrompt) && !isStandalone,
    isStandalone,
    isIOS,
    isAndroid,
    installing,
    swReady,
  };
}

function emit() {
  const st = getPwaStatus();
  listeners.forEach((fn) => {
    try { fn(st); } catch {}
  });
}

export function initPwaManager(): void {
  if (initialized || typeof window === "undefined") return;
  initialized = true;

  window.addEventListener("beforeinstallprompt", (e: Event) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    emit();
  });

  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    installing = false;
    emit();
  });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.ready
      .then(() => {
        swReady = true;
        emit();
      })
      .catch(() => {});
  }

  try {
    const mq = window.matchMedia("(display-mode: standalone)");
    mq.addEventListener?.("change", () => emit());
  } catch {}
}

export function subscribePwaStatus(fn: Listener): () => void {
  listeners.add(fn);
  fn(getPwaStatus());
  return () => {
    listeners.delete(fn);
  };
}

export async function triggerPwaInstall(): Promise<"accepted" | "dismissed" | "unavailable"> {
  if (!deferredPrompt) return "unavailable";
  installing = true;
  emit();
  try {
    await deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    if (choice.outcome === "accepted") {
      deferredPrompt = null;
    }
    return choice.outcome;
  } catch {
    return "unavailable";
  } finally {
    installing = false;
    emit();
  }
}

export interface PwaDiagnosticReport {
  httpsOk: boolean;
  swRegistered: boolean;
  swControlling: boolean;
  manifestOk: boolean;
  manifestDisplay: string;
  iconsOk: boolean;
  iconsDetail: string;
  canInstallEvent: boolean;
  isStandalone: boolean;
}

export async function runPwaDiagnostics(): Promise<PwaDiagnosticReport> {
  const httpsOk =
    typeof window !== "undefined" &&
    (window.location.protocol === "https:" ||
      window.location.hostname === "localhost" ||
      window.location.hostname === "127.0.0.1");

  let swRegistered = false;
  let swControlling = false;
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration("./");
      swRegistered = Boolean(reg?.active || reg?.waiting || reg?.installing);
      swControlling = Boolean(navigator.serviceWorker.controller);
    } catch {}
  }

  let manifestOk = false;
  let manifestDisplay = "";
  let iconsOk = false;
  let iconsDetail = "۰ آیکون";

  try {
    const res = await fetch("./manifest.json", { cache: "no-store" });
    if (res.ok) {
      const man = (await res.json()) as {
        display?: string;
        icons?: Array<{ src?: string; sizes?: string; type?: string }>;
      };
      manifestDisplay = String(man?.display || "");
      manifestOk = manifestDisplay === "standalone" || manifestDisplay === "fullscreen" || manifestDisplay === "minimal-ui";
      const list = Array.isArray(man?.icons) ? man.icons : [];
      if (list.length > 0) {
        const checks = await Promise.all(
          list.map(async (ic) => {
            if (!ic.src) return false;
            try {
              const ir = await fetch(ic.src, { cache: "no-store" });
              return ir.ok;
            } catch {
              return false;
            }
          })
        );
        const okCount = checks.filter(Boolean).length;
        iconsOk = okCount === list.length && okCount >= 2;
        iconsDetail = `${okCount} از ${list.length} آیکون PNG سالم`;
      }
    }
  } catch {}

  const st = getPwaStatus();
  return {
    httpsOk,
    swRegistered,
    swControlling,
    manifestOk,
    manifestDisplay,
    iconsOk,
    iconsDetail,
    canInstallEvent: st.canInstall,
    isStandalone: st.isStandalone,
  };
}
