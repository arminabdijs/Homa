import React, { useEffect, useRef, useState } from "react";
import { Check, Cloud, Menu, Palette, Plus, Search, Timer } from "lucide-react";
import clsx from "clsx";
import { ROUTE_META, THEME_LIST, THEME_PRESETS } from "../../lib/constants";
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
  const setTheme = usePlannerStore((s) => s.setTheme);
  const theme = usePlannerStore((s) => s.data.settings.theme);
  const syncStatus = usePlannerStore((s) => s.syncStatus);
  const syncMessage = usePlannerStore((s) => s.syncMessage);
  const googleProfile = usePlannerStore((s) => s.googleProfile);
  const timer = usePlannerStore((s) => s.timer);

  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const themeMenuRef = useRef<HTMLDivElement>(null);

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

  useEffect(() => {
    if (!themeMenuOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (themeMenuRef.current && !themeMenuRef.current.contains(e.target as Node)) {
        setThemeMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocDown);
    return () => document.removeEventListener("mousedown", onDocDown);
  }, [themeMenuOpen]);

  const meta = ROUTE_META[route];
  const activeThemeMeta = THEME_PRESETS[theme] || THEME_PRESETS.dark;
  const darkThemes = THEME_LIST.filter((t) => t.group === "dark");
  const lightThemes = THEME_LIST.filter((t) => t.group === "light");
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
      ? "ساعت شبکه همگام"
      : clockInfo.source === "server"
      ? "ساعت دقیق UTC"
      : "ساعت سیستم"
  }`;

  return (
    <header className="h-[52px] px-4 lg:px-6 border-b border-line bg-app flex items-center justify-between gap-3 shrink-0 z-30">
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          aria-label="باز کردن منو"
          className="lg:hidden w-8 h-8 rounded-xl inline-flex items-center justify-center text-ink-2 hover:bg-surface-2 hover:text-ink-1 transition"
        >
          <Menu className="w-5 h-5" />
        </button>
        <h1 className="text-[15px] font-bold text-ink-1 tracking-tight whitespace-nowrap truncate">
          {meta.title}
        </h1>
      </div>

      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {timer.running && (
          <button
            type="button"
            onClick={() => setRoute("focus")}
            title="بازگشت به تایمر فعال"
            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-full bg-accent-soft border border-accent-border text-accent text-xs font-bold"
          >
            <Timer className="w-3.5 h-3.5" />
            <span className="font-clock" dir="ltr">{timerStr}</span>
          </button>
        )}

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
          className="inline-flex items-center gap-1 h-8 px-3 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold transition"
        >
          <Plus className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">جدید</span>
        </button>

        <div className="hidden sm:flex items-center h-8 rounded-xl bg-surface border border-line divide-x divide-x-reverse divide-line overflow-hidden">
          <button
            type="button"
            onClick={() => (googleProfile ? pullAndReconcile(false, true) : setAuthModalOpen(true))}
            title={googleProfile ? `${syncMessage} — همگام‌سازی فوری` : "ورود و همگام‌سازی"}
            className="h-full px-2.5 inline-flex items-center gap-1.5 text-ink-2 hover:text-ink-1 hover:bg-surface-2 transition"
          >
            <span className={clsx("w-1.5 h-1.5 rounded-full", syncDotCls)} />
            <Cloud className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setRoute("settings")}
            title={clockTooltip}
            className="hidden lg:inline-flex h-full px-2.5 items-center text-[11.5px] font-bold text-ink-2 hover:text-ink-1 hover:bg-surface-2 transition"
          >
            <span className="font-clock" dir="ltr">{clock}</span>
          </button>
        </div>

        {/* Hand-Crafted 6-Theme Studio Picker */}
        <div ref={themeMenuRef} className="relative">
          <button
            type="button"
            onClick={() => setThemeMenuOpen((o) => !o)}
            title={`تغییر تم رنگی (فعال: ${activeThemeMeta.label})`}
            aria-label="تغییر تم رنگی"
            className={clsx(
              "h-8 px-2 sm:px-2.5 rounded-xl border inline-flex items-center gap-1.5 text-xs font-bold transition",
              themeMenuOpen
                ? "bg-accent-soft border-accent-border text-accent"
                : "bg-surface hover:bg-surface-2 border-line text-ink-2 hover:text-ink-1"
            )}
          >
            <span
              className="w-3.5 h-3.5 rounded-full border border-line-strong shrink-0 flex items-center justify-center"
              style={{ backgroundColor: activeThemeMeta.previewBg }}
            >
              <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: activeThemeMeta.previewAccent }} />
            </span>
            <Palette className="w-3.5 h-3.5" />
          </button>

          {themeMenuOpen && (
            <div
              dir="rtl"
              className="absolute left-0 top-10 z-50 w-72 rounded-2xl elevated-card p-3 flex flex-col gap-3 animate-pop"
            >
              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-bold text-ink-1">انتخاب تم و حال‌وهوای رنگ</span>
                <span className="text-[10.5px] text-ink-3">{activeThemeMeta.label}</span>
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="text-[10.5px] font-bold text-ink-3 px-1">تم‌های تاریک و آرام</div>
                <div className="flex flex-col gap-1">
                  {darkThemes.map((t) => {
                    const active = theme === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          setTheme(t.id);
                          setThemeMenuOpen(false);
                        }}
                        className={clsx(
                          "w-full px-2.5 py-2 rounded-xl border text-right flex items-center gap-2.5 transition",
                          active
                            ? "bg-accent-soft border-accent-border text-ink-1"
                            : "bg-transparent border-transparent hover:bg-surface-2 text-ink-2 hover:text-ink-1"
                        )}
                      >
                        <span
                          className="w-7 h-7 rounded-lg border border-white/15 shrink-0 flex items-center justify-center gap-0.5"
                          style={{ backgroundColor: t.previewBg }}
                        >
                          <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: t.previewAccent }} />
                          <span className="w-1.5 h-2.5 rounded-sm opacity-75" style={{ backgroundColor: t.previewSurface }} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold text-ink-1 leading-tight">{t.label}</div>
                          <div className="text-[10px] text-ink-3 truncate mt-0.5">{t.vibe}</div>
                        </div>
                        {active && <Check className="w-4 h-4 text-accent shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-col gap-1.5 pt-2 border-t border-line">
                <div className="text-[10.5px] font-bold text-ink-3 px-1">تم‌های روشن و کاغذی</div>
                <div className="flex flex-col gap-1">
                  {lightThemes.map((t) => {
                    const active = theme === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          setTheme(t.id);
                          setThemeMenuOpen(false);
                        }}
                        className={clsx(
                          "w-full px-2.5 py-2 rounded-xl border text-right flex items-center gap-2.5 transition",
                          active
                            ? "bg-accent-soft border-accent-border text-ink-1"
                            : "bg-transparent border-transparent hover:bg-surface-2 text-ink-2 hover:text-ink-1"
                        )}
                      >
                        <span
                          className="w-7 h-7 rounded-lg border border-black/15 shrink-0 flex items-center justify-center gap-0.5"
                          style={{ backgroundColor: t.previewBg }}
                        >
                          <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: t.previewAccent }} />
                          <span className="w-1.5 h-2.5 rounded-sm border border-black/10" style={{ backgroundColor: t.previewSurface }} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold text-ink-1 leading-tight">{t.label}</div>
                          <div className="text-[10px] text-ink-3 truncate mt-0.5">{t.vibe}</div>
                        </div>
                        {active && <Check className="w-4 h-4 text-accent shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
