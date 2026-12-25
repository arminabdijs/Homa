import React, { useEffect, useState } from "react";
import { Cloud, Globe, Menu, Moon, Plus, Search, Sun, Timer } from "lucide-react";
import clsx from "clsx";
import { ROUTE_META } from "../../lib/constants";
import { getClockState, subscribeClock } from "../../lib/clock";
import { getNowParts, pad2 } from "../../lib/jalali";
import { pullAndReconcile } from "../../lib/googleSync";
import { usePlannerStore } from "../../store/usePlannerStore";

function formatClockSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return h > 0 ? `${pad2(h)}:${pad2(m)}:${pad2(rem)}` : `${pad2(m)}:${pad2(rem)}`;
}

export const Topbar: React.FC = () => {
  const route = usePlannerStore((s) => s.route);
  const setRoute = usePlannerStore((s) => s.setRoute);
  const setMobileMenuOpen = usePlannerStore((s) => s.setMobileMenuOpen);
  const setCmdOpen = usePlannerStore((s) => s.setCmdOpen);
  const setAuthModalOpen = usePlannerStore((s) => s.setAuthModalOpen);
  const openTaskModal = usePlannerStore((s) => s.openTaskModal);
  const toggleTheme = usePlannerStore((s) => s.toggleTheme);
  const theme = usePlannerStore((s) => s.data.settings.theme);
  const syncStatus = usePlannerStore((s) => s.syncStatus);
  const syncMessage = usePlannerStore((s) => s.syncMessage);
  const googleProfile = usePlannerStore((s) => s.googleProfile);
  const timer = usePlannerStore((s) => s.timer);

  const [clockInfo, setClockInfo] = useState(() => getClockState());
  const [clock, setClock] = useState(() => {
    const p = getNowParts();
    return `${pad2(p.h)}:${pad2(p.m)}`;
  });

  useEffect(() => {
    const refresh = () => {
      const p = getNowParts();
      setClock(`${pad2(p.h)}:${pad2(p.m)}`);
    };
    refresh();
    const id = window.setInterval(refresh, 5000);
    const unsub = subscribeClock((st) => {
      setClockInfo(st);
      refresh();
    });
    return () => {
      window.clearInterval(id);
      unsub();
    };
  }, []);

  const meta = ROUTE_META[route];
  const timerStr = timer.mode === "stopwatch" ? formatClockSec(timer.elapsedSec) : formatClockSec(timer.remainingSec);

  const syncDotCls =
    syncStatus === "synced"
      ? "bg-ok"
      : syncStatus === "syncing"
      ? "bg-accent animate-pulse"
      : syncStatus === "offline" || syncStatus === "conflict"
      ? "bg-warn"
      : syncStatus === "error"
      ? "bg-danger"
      : "bg-ink-3";

  const clockTooltip = `${clockInfo.timezone} · ${
    clockInfo.source === "gps"
      ? "همگام با موقعیت مکانی و ساعت شبکه"
      : clockInfo.source === "server" || clockInfo.source === "network"
      ? "همگام با ساعت دقیق شبکه"
      : "ساعت سیستم"
  }`;

  return (
    <header className="h-[62px] px-4 lg:px-7 border-b border-line bg-app/85 backdrop-blur-md flex items-center justify-between gap-3 shrink-0 z-20">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          aria-label="باز کردن منو"
          className="lg:hidden w-9 h-9 rounded-xl inline-flex items-center justify-center text-ink-2 hover:bg-surface-2 hover:text-ink-1"
        >
          <Menu className="w-5 h-5" />
        </button>
        <div className="flex items-baseline gap-2.5 min-w-0">
          <h1 className="text-[16px] font-bold text-ink-1 whitespace-nowrap">{meta.title}</h1>
          <span className="hidden xl:inline text-xs text-ink-3 truncate">{meta.subtitle}</span>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {timer.running && (
          <button
            type="button"
            onClick={() => setRoute("focus")}
            title="بازگشت به تایمر فعال"
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-full bg-accent-soft border border-accent-border text-accent text-xs font-bold"
          >
            <Timer className="w-3.5 h-3.5" />
            <span className="font-clock" dir="ltr">{timerStr}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setCmdOpen(true)}
          title="جستجو و فرمان سریع (Ctrl+K)"
          className="inline-flex items-center gap-2.5 h-9 px-3 rounded-xl surface-card text-ink-2 hover:border-line-strong hover:text-ink-1 transition text-xs"
        >
          <Search className="w-3.5 h-3.5" />
          <span className="hidden md:inline">جستجو یا فرمان سریع...</span>
          <kbd className="hidden md:inline font-tnum text-[10px] px-1.5 py-0.5 rounded-md bg-surface-2 border border-line text-ink-3" dir="ltr">
            Ctrl K
          </kbd>
        </button>

        <button
          type="button"
          onClick={() => openTaskModal()}
          title="وظیفه جدید (N)"
          className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold shadow-sm shadow-none transition"
        >
          <Plus className="w-4 h-4" />
          <span>وظیفه جدید</span>
        </button>

        <button
          type="button"
          onClick={() => (googleProfile ? pullAndReconcile(false, true) : setAuthModalOpen(true))}
          title={googleProfile ? `${syncMessage} — کلیک برای همگام‌سازی فوری` : "ورود با حساب گوگل"}
          className="hidden sm:inline-flex items-center gap-1.5 h-9 px-2.5 rounded-xl surface-card text-xs text-ink-2 hover:border-line-strong hover:text-ink-1 transition"
        >
          <span className={clsx("w-2 h-2 rounded-full", syncDotCls)} />
          <Cloud className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => setRoute("settings")}
          title={clockTooltip}
          className="hidden lg:inline-flex items-center gap-1.5 h-9 px-3 rounded-xl surface-card text-xs font-bold text-ink-2 hover:border-line-strong hover:text-ink-1 transition"
        >
          <Globe className={clsx("w-3.5 h-3.5", clockInfo.source !== "device" ? "text-ok" : "text-ink-3")} />
          <span className="font-clock" dir="ltr">{clock}</span>
        </button>

        <button
          type="button"
          onClick={toggleTheme}
          title="تغییر تم روشن / تاریک"
          className="w-9 h-9 rounded-xl surface-card text-ink-2 hover:border-line-strong hover:text-ink-1 inline-flex items-center justify-center transition"
        >
          {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
      </div>
    </header>
  );
};
