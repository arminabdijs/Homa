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
