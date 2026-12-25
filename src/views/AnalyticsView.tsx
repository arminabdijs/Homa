import React, { useEffect, useRef } from "react";
import { BarChart3, CheckCircle2, Flame, PieChart, Timer, TrendingUp } from "lucide-react";
import Chart from "chart.js/auto";
import { addDays, getWeekdayIndex, parseKey, parseTimeToMinutes, todayKey, toFaDigits, WEEKDAYS_FA } from "../lib/jalali";
import { computeHabitStreak } from "../lib/storage";
import { usePlannerStore } from "../store/usePlannerStore";

export const AnalyticsView: React.FC = () => {
  const data = usePlannerStore((s) => s.data);
  const theme = data.settings.theme;

  const perfRef = useRef<HTMLCanvasElement>(null);
  const focusRef = useRef<HTMLCanvasElement>(null);
  const allocRef = useRef<HTMLCanvasElement>(null);

  const today = todayKey();

  let sum30 = 0;
  let count30 = 0;
  for (let i = 0; i < 30; i++) {
    const k = addDays(today, -i);
    if (data.history[k] !== undefined) {
      sum30 += Number(data.history[k]) || 0;
      count30++;
    }
  }
  const avg30 = count30 ? Math.round(sum30 / count30) : 0;

  let focus7 = 0;
  for (let i = 0; i < 7; i++) {
    const k = addDays(today, -i);
    data.focusSessions.filter((s) => s.date === k).forEach((s) => { focus7 += Number(s.durationMin) || 0; });
  }

  const totalTasks = data.tasks.length;
  const doneTasks = data.tasks.filter((t) => t.status === "done").length;
  const taskRate = totalTasks ? Math.round((doneTasks / totalTasks) * 100) : 0;
  const maxStreak = data.habits.reduce((m, h) => Math.max(m, computeHabitStreak(h, today)), 0);

  useEffect(() => {
    const cs = getComputedStyle(document.documentElement);
    const textColor = cs.getPropertyValue("--text-2").trim() || "#9ba3b4";
    const gridColor = cs.getPropertyValue("--border").trim() || "rgba(255,255,255,0.08)";
    const accent = cs.getPropertyValue("--accent").trim() || "#5b9cf6";

    const instances: Chart[] = [];

    // 1. 30-day Performance Line Chart
    if (perfRef.current) {
      const labels: string[] = [];
      const vals: number[] = [];
      for (let i = 29; i >= 0; i--) {
        const k = addDays(today, -i);
        const p = parseKey(k)!;
        labels.push(`${p.jd}/${p.jm}`);
        vals.push(Number(data.history[k]) || 0);
      }
      instances.push(
        new Chart(perfRef.current, {
          type: "line",
          data: {
            labels,
            datasets: [
              {
                label: "شاخص عملکرد (%)",
                data: vals,
                borderColor: accent,
                backgroundColor: "rgba(91, 156, 246, 0.14)",
                fill: true,
                tension: 0.35,
                pointRadius: 2.5,
                borderWidth: 2,
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
              y: { min: 0, max: 100, grid: { color: gridColor }, ticks: { color: textColor } },
              x: { grid: { display: false }, ticks: { color: textColor, maxTicksLimit: 10 } },
            },
          },
        })
      );
    }

    // 2. 7-day Focus Bar Chart
    if (focusRef.current) {
      const labels: string[] = [];
      const vals: number[] = [];
      for (let i = 6; i >= 0; i--) {
        const k = addDays(today, -i);
        labels.push(WEEKDAYS_FA[getWeekdayIndex(k)]);
        const mins = data.focusSessions.filter((s) => s.date === k).reduce((a, b) => a + (Number(b.durationMin) || 0), 0);
        vals.push(Number((mins / 60).toFixed(2)));
      }
      instances.push(
        new Chart(focusRef.current, {
          type: "bar",
          data: {
            labels,
            datasets: [{ label: "ساعت تمرکز", data: vals, backgroundColor: "#a78bfa", borderRadius: 6 }],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
              y: { beginAtZero: true, grid: { color: gridColor }, ticks: { color: textColor } },
              x: { grid: { display: false }, ticks: { color: textColor } },
            },
          },
        })
      );
    }

    // 3. Time Allocation Doughnut
    if (allocRef.current) {
      const alloc: Record<string, number> = { deep: 0, learning: 0, meeting: 0, fitness: 0, routine: 0, rest: 0 };
      for (let i = 0; i < 7; i++) {
        const k = addDays(today, -i);
        (data.days[k]?.blocks || []).forEach((b) => {
          const dur = Math.max(0, parseTimeToMinutes(b.end) - parseTimeToMinutes(b.start));
          alloc[b.type in alloc ? b.type : "deep"] += dur;
        });
      }
      const vals = Object.values(alloc).map((m) => Number((m / 60).toFixed(1)));
      const hasAny = vals.some((v) => v > 0);
      instances.push(
        new Chart(allocRef.current, {
          type: "doughnut",
          data: {
            labels: ["کار عمیق", "یادگیری", "جلسات", "ورزش", "روتین", "استراحت"],
            datasets: [
              {
                data: hasAny ? vals : [1],
                backgroundColor: hasAny ? ["#5b9cf6", "#38bdf8", "#a78bfa", "#38c980", "#f2b749", "#64748b"] : [gridColor],
                borderWidth: 0,
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: "66%",
            plugins: {
              legend: { position: "right", labels: { color: textColor, font: { family: "Vazirmatn", size: 11 } } },
            },
          },
        })
      );
    }

    return () => {
      instances.forEach((c) => { try { c.destroy(); } catch {} });
    };
  }, [data.history, data.focusSessions, data.days, theme, today]);

  return (
    <div className="max-w-[1380px] mx-auto flex flex-col gap-5">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div className="rounded-2xl surface-card p-4 flex flex-col gap-1">
          <div className="flex items-center justify-between text-xs text-ink-3">
            <span>میانگین عملکرد ۳۰ روزه</span>
            <TrendingUp className="w-4 h-4 text-accent" />
          </div>
          <div className="text-2xl font-bold font-tnum text-ink-1">{toFaDigits(avg30)}%</div>
          <div className="text-[11px] text-ink-3">بر اساس وظایف، عادات و تایم‌باکس</div>
        </div>

        <div className="rounded-2xl surface-card p-4 flex flex-col gap-1">
          <div className="flex items-center justify-between text-xs text-ink-3">
            <span>کار عمیق ۷ روز اخیر</span>
            <Timer className="w-4 h-4 text-violet-400" />
          </div>
          <div className="text-2xl font-bold font-tnum text-ink-1">
            {toFaDigits((focus7 / 60).toFixed(1))} <span className="text-xs font-normal text-ink-3">ساعت</span>
          </div>
          <div className="text-[11px] text-ink-3">{toFaDigits(focus7)} دقیقه ثبت‌شده</div>
        </div>

        <div className="rounded-2xl surface-card p-4 flex flex-col gap-1">
          <div className="flex items-center justify-between text-xs text-ink-3">
            <span>نرخ تکمیل کل وظایف</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-bold font-tnum text-ink-1">{toFaDigits(taskRate)}%</div>
          <div className="text-[11px] text-ink-3">{toFaDigits(doneTasks)} از {toFaDigits(totalTasks)} وظیفه</div>
        </div>

        <div className="rounded-2xl surface-card p-4 flex flex-col gap-1">
          <div className="flex items-center justify-between text-xs text-ink-3">
            <span>طولانی‌ترین زنجیره فعال</span>
            <Flame className="w-4 h-4 text-amber-400" />
          </div>
          <div className="text-2xl font-bold font-tnum text-ink-1">
            {toFaDigits(maxStreak)} <span className="text-xs font-normal text-ink-3">روز</span>
          </div>
          <div className="text-[11px] text-ink-3">از بین {toFaDigits(data.habits.length)} عادت</div>
        </div>
      </div>

      <div className="rounded-2xl surface-card p-4">
        <div className="mb-3">
          <h2 className="flex items-center gap-2 text-sm font-bold text-ink-1">
            <TrendingUp className="w-4 h-4 text-accent" />
            <span>روند شاخص پیوستگی و عملکرد (۳۰ روز اخیر)</span>
          </h2>
          <p className="text-[11.5px] text-ink-3 mt-0.5">محاسبه خودکار از میزان تحقق برنامه روزانه</p>
        </div>
        <div className="h-60 w-full" dir="ltr">
          <canvas ref={perfRef} />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-2xl surface-card p-4">
          <h3 className="flex items-center gap-2 text-sm font-bold text-ink-1 mb-3">
            <BarChart3 className="w-4 h-4 text-violet-400" />
            <span>ساعات تمرکز عمیق (۷ روز اخیر)</span>
          </h3>
          <div className="h-56 w-full" dir="ltr">
            <canvas ref={focusRef} />
          </div>
        </div>

        <div className="rounded-2xl surface-card p-4">
          <h3 className="flex items-center gap-2 text-sm font-bold text-ink-1 mb-3">
            <PieChart className="w-4 h-4 text-sky-400" />
            <span>توزیع زمان‌بندی بلوک‌ها (۷ روز اخیر)</span>
          </h3>
          <div className="h-56 w-full" dir="ltr">
            <canvas ref={allocRef} />
          </div>
        </div>
      </div>
    </div>
  );
};
