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
  Settings,
  Sun,
  User,
  Timer,
  Trophy,
  Youtube,
} from "lucide-react";
import clsx from "clsx";
import type { RouteId } from "../../types/planner";
import { diffDays, todayKey, toFaDigits } from "../../lib/jalali";
import { BrandLogo } from "../ui/BrandLogo";
import { usePlannerStore } from "../../store/usePlannerStore";

const PRIMARY_NAV: Array<{ id: RouteId; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: "today", label: "امروز", icon: Sun },
  { id: "tasks", label: "وظایف", icon: CheckCircle2 },
  { id: "calendar", label: "تقویم", icon: CalendarDays },
  { id: "focus", label: "اتاق تمرکز", icon: Timer },
];

const EXPLORE_NAV: Array<{ id: RouteId; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: "youtube", label: "یوتیوب", icon: Youtube },
];

const GROWTH_NAV: Array<{ id: RouteId; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: "arena", label: "لیگ و رقابت", icon: Trophy },
  { id: "projects", label: "پروژه‌ها و اهداف", icon: FolderKanban },
  { id: "habits", label: "عادات و روتین", icon: Flame },
  { id: "notes", label: "یادداشت و جزوه", icon: NotebookPen },
  { id: "analytics", label: "تحلیل و کارنامه", icon: BarChart3 },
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
          "relative w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-[13.5px] transition-all text-right",
          collapsed && "lg:justify-center lg:px-0",
          active
            ? "bg-accent-soft text-accent font-bold"
            : "text-ink-2 hover:bg-surface-2/80 hover:text-ink-1"
        )}
      >
        {active && !collapsed && (
          <span className="absolute right-0 top-2 bottom-2 w-[3px] rounded-l-full bg-accent" />
        )}
        <Icon className={clsx("w-[18px] h-[18px] shrink-0", active && "text-accent")} />
        <span className={clsx("flex-1 truncate", collapsed && "lg:hidden")}>{item.label}</span>
        {badge !== undefined && badge > 0 && (
          <span
            className={clsx(
              "min-w-5 h-5 px-1.5 rounded-full text-[11px] font-bold font-tnum inline-flex items-center justify-center",
              collapsed && "lg:hidden",
              active ? "bg-accent text-accent-fg" : "bg-surface-2 text-ink-2"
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
          className="fixed inset-0 z-40 bg-black/65 backdrop-blur-xs lg:hidden animate-fade"
        />
      )}

      <aside
        aria-label="ناوبری اصلی"
        className={clsx(
          "fixed inset-y-0 right-0 z-50 flex flex-col bg-sidebar border-l border-line transition-all duration-200 lg:static lg:translate-x-0 shrink-0",
          collapsed ? "w-64 lg:w-[74px]" : "w-[258px]",
          mobileMenuOpen ? "translate-x-0 shadow-2xl" : "translate-x-full lg:translate-x-0"
        )}
      >
        {/* Brand Header */}
        <div
          className={clsx(
            "h-[62px] px-4 border-b border-line flex items-center shrink-0",
            collapsed ? "justify-between lg:justify-center lg:px-2" : "justify-between gap-2"
          )}
        >
          <div className={clsx("flex items-center gap-2.5 min-w-0", collapsed && "lg:hidden")}>
            <div className="w-9 h-9 rounded-xl bg-accent text-accent-fg flex items-center justify-center shadow-md shadow-none shrink-0">
              <BrandLogo className="w-8 h-8" />
            </div>
            <div className="min-w-0">
              <div className="text-[15px] font-bold text-ink-1 leading-tight truncate">مدار</div>
              <div className="text-[11px] text-ink-3 truncate">زمان، تمرکز و یوتیوب</div>
            </div>
          </div>

          <button
            type="button"
            onClick={toggleSidebar}
            title={collapsed ? "باز کردن منو" : "جمع کردن منو"}
            className="hidden lg:inline-flex w-8 h-8 rounded-xl items-center justify-center text-ink-3 hover:bg-surface-2 hover:text-ink-1 transition"
          >
            {collapsed ? <PanelRightOpen className="w-4 h-4" /> : <PanelRightClose className="w-4 h-4" />}
          </button>
        </div>

        {/* Navigation Links */}
        <div className="flex-1 overflow-y-auto px-3 py-4 flex flex-col gap-6">
          <div>
            <div className={clsx("px-3 pb-2 text-[11px] font-bold text-ink-3", collapsed && "lg:hidden")}>
              برنامه‌ریزی روزانه
            </div>
            <nav className="flex flex-col gap-1">
              {PRIMARY_NAV.map((item) =>
                renderNavItem(item, item.id === "today" ? todayOpen : item.id === "tasks" ? allOpen : undefined)
              )}
            </nav>
          </div>

          <div>
            <div className={clsx("px-3 pb-2 text-[11px] font-bold text-ink-3", collapsed && "lg:hidden")}>
              رقابت و رشد
            </div>
            <nav className="flex flex-col gap-1">
              {GROWTH_NAV.map((item) => renderNavItem(item))}
            </nav>
          </div>

          <div>
            <div className={clsx("px-3 pb-2 text-[11px] font-bold text-ink-3", collapsed && "lg:hidden")}>
              اکسپلور
            </div>
            <nav className="flex flex-col gap-1">
              {EXPLORE_NAV.map((item) => renderNavItem(item))}
            </nav>
          </div>

          <div className="mt-auto">
            {renderNavItem({ id: "settings", label: "تنظیمات", icon: Settings })}
          </div>
        </div>

        {/* Footer: Unified Universal / Google Account Card */}
        <div className="p-3 border-t border-line shrink-0">
          {universalUser || googleProfile ? (
            <button
              type="button"
              onClick={() => setRoute("settings")}
              title={`${universalUser?.displayName || googleProfile?.name} — ${syncMessage}`}
              className={clsx(
                "w-full flex items-center gap-2.5 p-2 rounded-2xl surface-card hover:border-line-strong transition text-right",
                collapsed && "lg:justify-center lg:p-2"
              )}
            >
              <div className="w-9 h-9 rounded-full bg-accent-soft text-accent border border-line flex items-center justify-center font-bold text-xs overflow-hidden shrink-0">
                {googleProfile?.picture ? (
                  <img src={googleProfile.picture} alt="" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                ) : (
                  (universalUser?.displayName || googleProfile?.name || "U").charAt(0).toUpperCase()
                )}
              </div>
              <div className={clsx("flex-1 min-w-0", collapsed && "lg:hidden")}>
                <div className="text-xs font-bold text-ink-1 truncate">
                  {universalUser?.displayName || googleProfile?.name}
                </div>
                <div className="text-[11px] text-ink-3 flex items-center gap-1.5 truncate mt-0.5">
                  <span className={clsx("w-1.5 h-1.5 rounded-full shrink-0", syncDotCls)} />
                  <span className="truncate">{syncMessage}</span>
                </div>
              </div>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              title="ورود یا ساخت حساب کاربری آزاد (بدون نیاز به VPN)"
              className={clsx(
                "w-full flex items-center gap-2.5 p-2.5 rounded-2xl bg-surface-2/90 hover:bg-elevated border border-line hover:border-line-strong transition text-right",
                collapsed && "lg:justify-center lg:p-2"
              )}
            >
              <div className="w-8 h-8 rounded-full bg-accent-soft text-accent border border-accent-border flex items-center justify-center shrink-0">
                <User className="w-4 h-4" />
              </div>
              <div className={clsx("flex-1 min-w-0", collapsed && "lg:hidden")}>
                <div className="text-xs font-bold text-ink-1 truncate">ورود / ساخت حساب</div>
                <div className="text-[11px] text-ink-3 truncate">همگام‌سازی آزاد بدون VPN</div>
              </div>
            </button>
          )}
        </div>
      </aside>
    </>
  );
};
