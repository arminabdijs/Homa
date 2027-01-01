import React from "react";
import { AlertTriangle, Download, RotateCcw } from "lucide-react";
import { STORAGE_KEY } from "../lib/storage";

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || "خطای غیرمنتظره در نمایش رابط کاربری" };
  }

  componentDidCatch(error: Error) {
    const msg = String(error?.message || "");
    if (/dynamically imported module|importing a module script|chunkloaderror|loading chunk/i.test(msg)) {
      try {
        const last = Number(sessionStorage.getItem("homa_chunk_reload_at") || "0");
        if (Date.now() - last > 15000) {
          sessionStorage.setItem("homa_chunk_reload_at", String(Date.now()));
          Promise.all([
            "caches" in window ? caches.keys().then((ks) => Promise.all(ks.map((k) => caches.delete(k)))) : Promise.resolve(),
            "serviceWorker" in navigator
              ? navigator.serviceWorker.getRegistrations().then((rs) => Promise.all(rs.map((r) => r.unregister())))
              : Promise.resolve(),
          ])
            .catch(() => {})
            .finally(() => window.location.reload());
        }
      } catch {}
    }
  }

  handleEmergencyExport = () => {
    const raw = localStorage.getItem(STORAGE_KEY) || "{}";
    const blob = new Blob([raw], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `second-brain-emergency-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="flex min-h-dvh items-center justify-center bg-app p-6 text-ink-1">
        <div className="w-full max-w-md rounded-3xl elevated-card p-6 text-right">
          <div className="flex items-center gap-2.5 text-danger mb-3">
            <AlertTriangle className="w-5 h-5" />
            <h1 className="text-base font-bold text-ink-1">خطا در نمایش برنامه</h1>
          </div>
          <p className="text-sm leading-6 text-ink-2">
            داده‌های شما در حافظه مرورگر کاملاً محفوظ مانده‌اند. می‌توانید صفحه را بازنشانی کنید یا نسخه پشتیبان اضطراری دانلود کنید.
          </p>
          <pre className="mt-3 overflow-x-auto rounded-xl bg-app border border-line p-3 text-xs text-danger" dir="ltr">
            {this.state.message}
          </pre>
          <div className="mt-5 flex gap-2">
            <button
              type="button"
              onClick={async () => {
                try {
                  if ("serviceWorker" in navigator) {
                    const regs = await navigator.serviceWorker.getRegistrations();
                    await Promise.all(regs.map((r) => r.unregister()));
                  }
                  if ("caches" in window) {
                    const keys = await caches.keys();
                    await Promise.all(keys.map((k) => caches.delete(k)));
                  }
                } catch {}
                window.location.reload();
              }}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-accent hover:bg-accent-hover px-4 py-2.5 text-sm font-bold text-accent-fg transition"
            >
              <RotateCcw className="w-4 h-4" />
              <span>بارگذاری مجدد</span>
            </button>
            <button
              type="button"
              onClick={this.handleEmergencyExport}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-line-strong bg-surface-2 px-4 py-2.5 text-sm font-bold text-ink-1 hover:bg-elevated transition"
            >
              <Download className="w-4 h-4" />
              <span>دانلود بکاپ</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
