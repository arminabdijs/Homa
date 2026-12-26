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

  return (
    <nav
      aria-label="منوی موبایل"
      className="lg:hidden fixed bottom-0 inset-x-0 z-30 min-h-16 bg-sidebar/95 backdrop-blur-md border-t border-line grid grid-cols-6 px-1 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))]"
    >
      {ITEMS.map((item) => {
        const Icon = item.icon;
        const active = route === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => setRoute(item.id)}
            className={clsx(
              "flex flex-col items-center justify-center gap-0.5 rounded-xl py-1 text-[10px] transition",
              active ? "text-accent font-bold" : "text-ink-3"
            )}
          >
            <Icon className={clsx("w-4.5 h-4.5", item.id === "youtube" && active && "text-red-500")} />
            <span className="truncate max-w-full">{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
};
