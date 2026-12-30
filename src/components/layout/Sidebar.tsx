import React from "react";
import {
  BarChart3,
  CalendarDays,
  CheckCircle2,
  Flame,
  FolderKanban,
  NotebookPen,
  PanelRightClose,
  PanelRightOpen,
  Download,
  Settings,
  Sun,
  Timer,
  Trophy,
  User,
  Youtube,
} from "lucide-react";
import clsx from "clsx";
import type { RouteId } from "../../types/planner";
import { diffDays, todayKey, toFaDigits } from "../../lib/jalali";
import { BrandLogo } from "../ui/BrandLogo";
import { getPwaStatus, subscribePwaStatus, triggerPwaInstall, type PwaStatus } from "../../lib/pwa";
import { usePlannerStore } from "../../store/usePlannerStore";

const PRIMARY_NAV: Array<{ id: RouteId; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: "today", label: "امروز", icon: Sun },
  { id: "tasks", label: "وظایف", icon: CheckCircle2 },
  { id: "calendar", label: "تقویم", icon: CalendarDays },
  { id: "focus", label: "اتاق تمرکز", icon: Timer },
];

const GROWTH_NAV: Array<{ id: RouteId; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: "arena", label: "لیگ رقابت", icon: Trophy },
  { id: "projects", label: "اهداف و پروژه‌ها", icon: FolderKanban },
  { id: "habits", label: "عادات", icon: Flame },
  { id: "notes", label: "یادداشت و جزوه", icon: NotebookPen },
  { id: "analytics", label: "تحلیل عملکرد", icon: BarChart3 },
  { id: "youtube", label: "یوتیوب", icon: Youtube },
];

export const Sidebar: React.FC = () => {
  const route = usePlannerStore((s) => s.route);
  const setRoute = usePlannerStore((s) => s.setRoute);
  const collapsed = usePlannerStore((s) => s.sidebarCollapsed);
  const toggleSidebar = usePlannerStore((s) => s.toggleSidebar);
  const mobileMenuOpen = usePlannerStore((s) => s.mobileMenuOpen);
  const setMobileMenuOpen = usePlannerStore((s) => s.setMobileMenuOpen);
  const setAuthModalOpen = usePlannerStore((s) => s.setAuthModalOpen);
  const tasks = usePlannerStore((s) => s.data.tasks);
  const syncStatus = usePlannerStore((s) => s.syncStatus);
  const syncMessage = usePlannerStore((s) => s.syncMessage);
  const googleProfile = usePlannerStore((s) => s.googleProfile);
  const universalUser = usePlannerStore((s) => s.universalUser);

  const today = usePlannerStore((s) => s.currentTodayKey) || todayKey();
  const [pwaSt, setPwaSt] = React.useState<PwaStatus>(() => getPwaStatus());
  React.useEffect(() => subscribePwaStatus(setPwaSt), []);
  const todayOpen = tasks.filter(
    (t) => t.status !== "done" && (t.dueDate === today || (t.dueDate && diffDays(t.dueDate, today) < 0))
  ).length;
  const allOpen = tasks.filter((t) => t.status !== "done").length;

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

  const renderNavItem = (item: { id: RouteId; label: string; icon: React.FC<{ className?: string }> }, badge?: number) => {
    const Icon = item.icon;
    const active = route === item.id;
    return (
      <button
        key={item.id}
        type="button"
        title={collapsed ? item.label : undefined}
        onClick={() => setRoute(item.id)}
        className={clsx(
          "relative w-full flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13px] transition text-right",
          collapsed && "lg:justify-center lg:px-0",
          active
            ? "bg-accent-soft text-accent font-bold"
            : "text-ink-2 hover:bg-surface-2/70 hover:text-ink-1"
        )}
      >
        {active && !collapsed && (
          <span className="absolute right-0 top-2 bottom-2 w-[2.5px] rounded-l-full bg-accent" />
        )}
        <Icon className={clsx("w-[17px] h-[17px] shrink-0", active && "text-accent")} />
        <span className={clsx("flex-1 truncate", collapsed && "lg:hidden")}>{item.label}</span>
        {badge !== undefined && badge > 0 && (
          <span
            className={clsx(
              "min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold font-tnum inline-flex items-center justify-center",
              collapsed && "lg:hidden",
              active ? "bg-accent text-accent-fg" : "bg-surface-2 text-ink-3"
            )}
          >
            {toFaDigits(badge)}
          </span>
        )}
      </button>
    );
  };

  return (
    <>
      {mobileMenuOpen && (
        <div
          onClick={() => setMobileMenuOpen(false)}
          className="fixed inset-0 z-40 bg-black/65 lg:hidden animate-fade"
        />
      )}

      <aside
        aria-label="ناوبری اصلی"
        className={clsx(
          "fixed inset-y-0 right-0 z-50 flex flex-col bg-sidebar border-l border-line transition-all duration-200 lg:static lg:translate-x-0 shrink-0",
          collapsed ? "w-60 lg:w-[64px]" : "w-[224px]",
          mobileMenuOpen ? "translate-x-0 shadow-2xl" : "translate-x-full lg:translate-x-0"
        )}
      >
        {/* Brand Header (52px aligned with Topbar) */}
        <div
          className={clsx(
            "h-[52px] px-3.5 border-b border-line flex items-center shrink-0",
            collapsed ? "justify-between lg:justify-center lg:px-2" : "justify-between gap-2"
          )}
        >
          <div className={clsx("flex items-center gap-2 min-w-0", collapsed && "lg:hidden")}>
            <div className="w-7 h-7 rounded-lg bg-accent text-accent-fg flex items-center justify-center shrink-0">
              <BrandLogo className="w-6 h-6" />
            </div>
            <span className="text-[14.5px] font-bold text-ink-1 tracking-tight truncate">بُردار</span>
          </div>

          <button
            type="button"
            onClick={toggleSidebar}
            title={collapsed ? "باز کردن منو" : "جمع کردن منو"}
            className="hidden lg:inline-flex w-7 h-7 rounded-lg items-center justify-center text-ink-3 hover:bg-surface-2 hover:text-ink-1 transition"
          >
            {collapsed ? <PanelRightOpen className="w-4 h-4" /> : <PanelRightClose className="w-4 h-4" />}
          </button>
        </div>

        {/* Navigation Links */}
        <div className="flex-1 overflow-y-auto px-2.5 py-3 flex flex-col gap-5">
          <div>
            <div className={clsx("px-2.5 pb-1.5 text-[10.5px] font-bold text-ink-3", collapsed && "lg:hidden")}>
              برنامه‌ریزی
            </div>
            <nav className="flex flex-col gap-0.5">
              {PRIMARY_NAV.map((item) =>
                renderNavItem(item, item.id === "today" ? todayOpen : item.id === "tasks" ? allOpen : undefined)
              )}
            </nav>
          </div>

          <div>
            <div className={clsx("px-2.5 pb-1.5 text-[10.5px] font-bold text-ink-3", collapsed && "lg:hidden")}>
              رقابت، رشد و رسانه
            </div>
            <nav className="flex flex-col gap-0.5">
              {GROWTH_NAV.map((item) => renderNavItem(item))}
            </nav>
          </div>
        </div>

        {/* Compact Footer: Account + Settings Icon */}
        <div className="p-2.5 border-t border-line shrink-0 flex items-center gap-1.5">
          {universalUser || googleProfile ? (
            <button
              type="button"
              onClick={() => setRoute("settings")}
              title={`${universalUser?.displayName || googleProfile?.name} — ${syncMessage}`}
              className={clsx(
                "flex-1 min-w-0 flex items-center gap-2 p-1.5 rounded-xl hover:bg-surface-2 transition text-right",
                collapsed && "lg:justify-center lg:p-1.5"
              )}
            >
              <div className="relative w-7 h-7 rounded-full bg-accent-soft text-accent border border-line flex items-center justify-center font-bold text-[11px] overflow-hidden shrink-0">
                {googleProfile?.picture ? (
                  <img src={googleProfile.picture} alt="" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                ) : (
                  (universalUser?.displayName || googleProfile?.name || "U").charAt(0).toUpperCase()
                )}
                <span className={clsx("absolute bottom-0 right-0 w-2 h-2 rounded-full ring-2 ring-sidebar", syncDotCls)} />
              </div>
              <div className={clsx("flex-1 min-w-0", collapsed && "lg:hidden")}>
                <div className="text-xs font-bold text-ink-1 truncate">
                  {universalUser?.displayName || googleProfile?.name}
                </div>
                <div className="text-[10px] text-ink-3 truncate">{syncMessage}</div>
              </div>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              title="ورود به حساب"
              className={clsx(
                "flex-1 min-w-0 flex items-center gap-2 p-1.5 rounded-xl bg-surface-2/80 hover:bg-elevated text-ink-1 transition text-right",
                collapsed && "lg:justify-center"
              )}
            >
              <div className="w-7 h-7 rounded-full bg-accent-soft text-accent flex items-center justify-center shrink-0">
                <User className="w-3.5 h-3.5" />
              </div>
              <span className={clsx("text-xs font-bold truncate", collapsed && "lg:hidden")}>ورود به حساب</span>
            </button>
          )}

          {pwaSt.canInstall && !pwaSt.isStandalone && (
            <button
              type="button"
              onClick={() => void triggerPwaInstall()}
              title="نصب اپلیکیشن بُردار"
              aria-label="نصب اپلیکیشن بُردار"
              className={clsx(
                "w-8 h-8 rounded-xl inline-flex items-center justify-center shrink-0 transition bg-accent-soft text-accent hover:bg-accent hover:text-accent-fg",
                collapsed && "lg:hidden"
              )}
            >
              <Download className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setRoute("settings")}
            title="تنظیمات"
            aria-label="تنظیمات"
            className={clsx(
              "w-8 h-8 rounded-xl inline-flex items-center justify-center shrink-0 transition",
              collapsed && "lg:hidden",
              route === "settings"
                ? "bg-accent-soft text-accent"
                : "text-ink-3 hover:bg-surface-2 hover:text-ink-1"
            )}
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </aside>
    </>
  );
};
