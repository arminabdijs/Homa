import React from "react";
import { CalendarDays, CheckCircle2, Flame, Sun, Timer, Youtube } from "lucide-react";
import clsx from "clsx";
import type { RouteId } from "../../types/planner";
import { usePlannerStore } from "../../store/usePlannerStore";

const ITEMS: Array<{ id: RouteId; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: "today", label: "امروز", icon: Sun },
  { id: "tasks", label: "وظایف", icon: CheckCircle2 },
  { id: "calendar", label: "تقویم", icon: CalendarDays },
  { id: "focus", label: "تمرکز", icon: Timer },
  { id: "youtube", label: "یوتیوب", icon: Youtube },
  { id: "habits", label: "عادات", icon: Flame },
];

export const MobileNav: React.FC = () => {
  const route = usePlannerStore((s) => s.route);
  const setRoute = usePlannerStore((s) => s.setRoute);
  const unreadSubs = usePlannerStore((s) =>
    (s.data.youtubeSubscriptions || []).filter((c) => c.hasNewContent).length
  );

  return (
    <nav
      aria-label="منوی پایین موبایل"
      className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-sidebar/95 backdrop-blur-xl border-t border-line grid grid-cols-6 px-1.5 pt-1.5 pb-[max(0.45rem,env(safe-area-inset-bottom))] shadow-[0_-6px_24px_rgba(0,0,0,0.28)]"
    >
      {ITEMS.map((item) => {
        const Icon = item.icon;
        const active = route === item.id;
        const isYt = item.id === "youtube";
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => setRoute(item.id)}
            className={clsx(
              "relative flex flex-col items-center justify-center gap-0.5 rounded-2xl py-1.5 px-1 text-[10.5px] transition",
              active
                ? isYt
                  ? "text-red-500 font-bold"
                  : "text-accent font-bold"
                : "text-ink-3 hover:text-ink-1"
            )}
          >
            <span
              className={clsx(
                "relative flex items-center justify-center w-9 h-7 rounded-full transition",
                active && (isYt ? "bg-red-500/15" : "bg-accent-soft")
              )}
            >
              <Icon className="w-5 h-5" />
              {isYt && unreadSubs > 0 && (
                <span className="absolute top-0.5 right-1 w-2 h-2 rounded-full bg-red-500 ring-2 ring-sidebar" />
              )}
            </span>
            <span className="truncate max-w-full leading-tight">{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
};
