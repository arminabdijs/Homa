import React, { memo, useEffect, useState } from "react";
import { Cloud, Menu, Moon, Plus, Search, Sun, Timer } from "lucide-react";
import clsx from "clsx";
import { ROUTE_META } from "../../lib/constants";
import { BrandLogo } from "../ui/BrandLogo";
import { getClockState, subscribeClock } from "../../lib/clock";
import { getNowParts, pad2 } from "../../lib/jalali";
import { pullAndReconcile } from "../../lib/googleSync";
import { pullUniversalCloud } from "../../lib/universalAuth";
import { usePlannerStore } from "../../store/usePlannerStore";

function formatClockSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return h > 0 ? `${pad2(h)}:${pad2(m)}:${pad2(rem)}` : `${pad2(m)}:${pad2(rem)}`;
}

const TopbarTimerPill = memo(({ onOpenFocus }: { onOpenFocus: () => void }) => {
  const running = usePlannerStore((s) => s.timer.running);
  const mode = usePlannerStore((s) => s.timer.mode);
  const elapsedSec = usePlannerStore((s) => s.timer.elapsedSec);
  const remainingSec = usePlannerStore((s) => s.timer.remainingSec);
  if (!running) return null;
  const timerStr = mode === "stopwatch" ? formatClockSec(elapsedSec) : formatClockSec(remainingSec);
  return (
    <button
      type="button"
      onClick={onOpenFocus}
      title="بازگشت به تایمر فعال"
      className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-full bg-accent-soft border border-accent-border text-accent text-xs font-bold"
    >
      <Timer className="w-3.5 h-3.5" />
      <span className="font-clock" dir="ltr">{timerStr}</span>
    </button>
  );
});

export const Topbar: React.FC = () => {
  const route = usePlannerStore((s) => s.route);
  const setRoute = usePlannerStore((s) => s.setRoute);
  const setMobileMenuOpen = usePlannerStore((s) => s.setMobileMenuOpen);
  const setCmdOpen = usePlannerStore((s) => s.setCmdOpen);
  const openTaskModal = usePlannerStore((s) => s.openTaskModal);
  const toggleTheme = usePlannerStore((s) => s.toggleTheme);
  const theme = usePlannerStore((s) => s.data.settings.theme);
  const syncStatus = usePlannerStore((s) => s.syncStatus);
  const syncMessage = usePlannerStore((s) => s.syncMessage);
  const googleProfile = usePlannerStore((s) => s.googleProfile);
  const universalUser = usePlannerStore((s) => s.universalUser);
  const youtubeConnected = usePlannerStore((s) => s.youtubeConnected);
  const syncYouTubeAccountNow = usePlannerStore((s) => s.syncYouTubeAccountNow);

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
    const id = window.setInterval(refresh, 15000);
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
      ? "ساعت شبکه همگام"
      : clockInfo.source === "server"
      ? "ساعت دقیق UTC"
      : "ساعت سیستم"
  }`;

  return (
    <header className="h-[68px] px-3 sm:px-4 lg:px-6 border-b border-line bg-app flex items-center justify-between gap-2 sm:gap-3 shrink-0 z-30">
      <div className="flex items-center gap-2 min-w-0">
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          aria-label="باز کردن منو"
          className="lg:hidden w-9 h-9 rounded-xl inline-flex items-center justify-center text-ink-2 hover:bg-surface-2 hover:text-ink-1 transition"
        >
          <Menu className="w-5 h-5" />
        </button>
        <BrandLogo className="lg:hidden w-11 h-11 shrink-0" />
        <h1 className="text-[15px] sm:text-[16px] font-bold text-ink-1 tracking-tight whitespace-nowrap truncate">
          {meta.title}
        </h1>
      </div>

      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        <TopbarTimerPill onOpenFocus={() => setRoute("focus")} />

        <button
          type="button"
          onClick={() => setCmdOpen(true)}
          title="جستجو و فرمان سریع (Ctrl+K)"
          className="inline-flex items-center gap-2 h-8 px-2.5 rounded-xl bg-surface hover:bg-surface-2 border border-line text-ink-2 hover:text-ink-1 transition text-xs"
        >
          <Search className="w-3.5 h-3.5" />
          <span className="hidden md:inline text-ink-3">فرمان سریع...</span>
          <kbd className="hidden md:inline font-en text-[10px] px-1.5 py-0.5 rounded bg-surface-2 text-ink-3" dir="ltr">
            ⌘K
          </kbd>
        </button>

        <button
          type="button"
          onClick={() => openTaskModal()}
          title="وظیفه جدید (N)"
          className="inline-flex items-center gap-1 h-8 px-2.5 sm:px-3 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold transition"
        >
          <Plus className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">جدید</span>
        </button>

        <div className="hidden sm:flex items-center h-8 rounded-xl bg-surface border border-line divide-x divide-x-reverse divide-line overflow-hidden">
          {(universalUser || googleProfile) && (
            <button
              type="button"
              onClick={() => {
                if (universalUser?.mode === "cloud") void pullUniversalCloud(false, true);
                else if (googleProfile) void pullAndReconcile(false, true);
                if (googleProfile || youtubeConnected) {
                  void syncYouTubeAccountNow({ interactive: true, showToast: true });
                }
              }}
              title={`${syncMessage} — همگام‌سازی فوری`}
              className="h-full px-2.5 inline-flex items-center gap-1.5 text-ink-2 hover:text-ink-1 hover:bg-surface-2 transition"
            >
              <span className={clsx("w-1.5 h-1.5 rounded-full", syncDotCls)} />
              <Cloud className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setRoute("settings")}
            title={clockTooltip}
            className="hidden lg:inline-flex h-full px-2.5 items-center text-[11.5px] font-bold text-ink-2 hover:text-ink-1 hover:bg-surface-2 transition"
          >
            <span className="font-clock" dir="ltr">{clock}</span>
          </button>
        </div>

        <button
          type="button"
          onClick={toggleTheme}
          title={theme === "dark" ? "تغییر به تم روشن" : "تغییر به تم تاریک"}
          aria-label="تغییر تم روشن و تاریک"
          className="w-8 h-8 rounded-xl bg-surface hover:bg-surface-2 border border-line text-ink-2 hover:text-ink-1 inline-flex items-center justify-center transition"
        >
          {theme === "dark" ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
        </button>
      </div>
    </header>
  );
};
