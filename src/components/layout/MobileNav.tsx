import React from "react";
import { CalendarDays, CheckCircle2, Flame, Sun, Timer } from "lucide-react";
import clsx from "clsx";
import type { RouteId } from "../../types/planner";
import { usePlannerStore } from "../../store/usePlannerStore";

const ITEMS: Array<{ id: RouteId; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: "today", label: "امروز", icon: Sun },
  { id: "tasks", label: "وظایف", icon: CheckCircle2 },
  { id: "calendar", label: "تقویم", icon: CalendarDays },
  { id: "focus", label: "تمرکز", icon: Timer },
  { id: "habits", label: "عادات", icon: Flame },
];

export const MobileNav: React.FC = () => {
  const route = usePlannerStore((s) => s.route);
  const setRoute = usePlannerStore((s) => s.setRoute);

  return (
    <nav
      aria-label="منوی موبایل"
      className="lg:hidden fixed bottom-0 inset-x-0 z-30 h-16 bg-sidebar/95 backdrop-blur-md border-t border-line grid grid-cols-5 px-1.5 py-1"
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
              "flex flex-col items-center justify-center gap-0.5 rounded-xl text-[10.5px] transition",
              active ? "text-accent font-bold" : "text-ink-3"
            )}
          >
            <Icon className="w-5 h-5" />
            <span>{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
};
