import React from "react";
import { CheckCircle2, Flame, Grid, Pencil, Plus, Trash2 } from "lucide-react";
import clsx from "clsx";
import { HABIT_FREQ_LABELS } from "../lib/constants";
import { addDays, formatShort, getWeekdayIndex, todayKey, toFaDigits, WEEKDAYS_SHORT } from "../lib/jalali";
import { computeHabitStreak } from "../lib/storage";
import { usePlannerStore } from "../store/usePlannerStore";

export const HabitsView: React.FC = () => {
  const habits = usePlannerStore((s) => s.data.habits);
  const openHabitModal = usePlannerStore((s) => s.openHabitModal);
  const incrementHabit = usePlannerStore((s) => s.incrementHabit);
  const toggleHabitDay = usePlannerStore((s) => s.toggleHabitDay);
  const deleteHabit = usePlannerStore((s) => s.deleteHabit);

  const today = usePlannerStore((s) => s.currentTodayKey) || todayKey();
  const last7 = Array.from({ length: 7 }, (_, i) => {
    const k = addDays(today, -(6 - i));
    return { key: k, w: WEEKDAYS_SHORT[getWeekdayIndex(k)] };
  });

  const heatmapDays = Array.from({ length: 112 }, (_, i) => {
    const k = addDays(today, -(111 - i));
    let done = 0;
    habits.forEach((h) => {
      if ((Number(h.logs[k]) || 0) >= (Number(h.targetPerDay) || 1)) done++;
    });
    const ratio = habits.length ? done / habits.length : 0;
    const lvl = ratio === 0 ? 0 : ratio <= 0.25 ? 1 : ratio <= 0.55 ? 2 : ratio <= 0.85 ? 3 : 4;
    return { key: k, done, lvl };
  });

  const lvlCls = [
    "bg-surface-2",
    "bg-ok/25",
    "bg-ok/50",
    "bg-ok/75",
    "bg-ok",
  ];

  return (
    <div className="max-w-[1380px] mx-auto flex flex-col gap-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-[15px] font-bold text-ink-1">پایش عادات و ساخت روتین پایدار</h2>
          <p className="text-xs text-ink-3 mt-0.5">با کلیک روی هر روز از ۷ روز اخیر، وضعیت آن روز را به‌روزرسانی کنید</p>
        </div>
        <button
          type="button"
          onClick={() => openHabitModal("new")}
          className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold"
        >
          <Plus className="w-4 h-4" />
          <span>عادت جدید</span>
        </button>
      </div>

      {/* 16-week Heatmap */}
      <div className="rounded-2xl surface-card p-4">
        <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-ink-1">
              <Grid className="w-4 h-4 text-ok" />
              <span>نقشه استمرار ۱۶ هفته اخیر</span>
            </h3>
            <p className="text-[11px] text-ink-3 mt-0.5">هر مربع نشان‌دهنده نسبت عادات تکمیل‌شده در یک روز است</p>
          </div>
          <div className="flex items-center gap-1 text-[11px] text-ink-3">
            <span>کمتر</span>
            {lvlCls.map((c, idx) => (
              <span key={idx} className={clsx("w-3 h-3 rounded-[3px]", c)} />
            ))}
            <span>بیشتر</span>
          </div>
        </div>
        <div className="overflow-x-auto pb-1" dir="ltr">
          <div className="grid grid-flow-col grid-rows-7 gap-1 w-max">
            {heatmapDays.map((cell) => (
              <div
                key={cell.key}
                title={`${formatShort(cell.key)} — ${toFaDigits(cell.done)} از ${toFaDigits(habits.length)} عادت`}
                className={clsx("w-3.5 h-3.5 rounded-[3px] border border-line", lvlCls[cell.lvl])}
              />
            ))}
          </div>
        </div>
      </div>

      {/* Habit Cards */}
      {habits.length ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {habits.map((h) => {
            const streak = computeHabitStreak(h, today);
            const best = Math.max(streak, Number(h.bestStreak) || 0);
            const target = Number(h.targetPerDay) || 1;
            let done30 = 0;
            for (let i = 0; i < 30; i++) {
              const k = addDays(today, -i);
              if ((Number(h.logs[k]) || 0) >= target) done30++;
            }
            const rate30 = Math.round((done30 / 30) * 100);
            const todayCount = Number(h.logs[today]) || 0;
            const doneToday = todayCount >= target;

            return (
              <div key={h.id} className="rounded-2xl surface-card p-4 flex flex-col gap-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: h.color }} />
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-ink-1 truncate">{h.title}</div>
                      <div className="text-[11px] text-ink-3">
                        {h.category} · {HABIT_FREQ_LABELS[h.frequency]}
                        {target > 1 ? ` · هدف روزانه: ${toFaDigits(target)}` : ""}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => incrementHabit(h.id, today)}
                      className={clsx(
                        "inline-flex items-center gap-1 h-8 px-3 rounded-xl border text-xs font-bold transition",
                        doneToday
                          ? "bg-ok-soft border-ok-border text-ok"
                          : "bg-surface-2 border-line text-ink-1 hover:bg-elevated"
                      )}
                    >
                      {doneToday ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                      <span className="font-tnum">
                        {target > 1 ? `${toFaDigits(todayCount)}/${toFaDigits(target)}` : doneToday ? "انجام شد" : "ثبت امروز"}
                      </span>
                    </button>
                    <button
                      type="button"
                      title="ویرایش عادت"
                      onClick={() => openHabitModal(h.id)}
                      className="w-8 h-8 rounded-xl inline-flex items-center justify-center text-ink-2 hover:bg-surface-2 hover:text-ink-1"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      title="حذف عادت"
                      onClick={() => deleteHabit(h.id)}
                      className="w-8 h-8 rounded-xl inline-flex items-center justify-center text-danger hover:bg-danger-soft"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-1.5">
                    {last7.map((d) => {
                      const isDone = (Number(h.logs[d.key]) || 0) >= target;
                      return (
                        <button
                          key={d.key}
                          type="button"
                          title={formatShort(d.key)}
                          onClick={() => toggleHabitDay(h.id, d.key)}
                          className={clsx(
                            "w-7 h-7 rounded-lg border text-[11px] inline-flex items-center justify-center transition",
                            isDone
                              ? "bg-ok border-ok text-white font-bold"
                              : "bg-app border-line text-ink-3 hover:border-line-strong hover:text-ink-1"
                          )}
                        >
                          {d.w}
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px] font-bold font-tnum">
                    <span className="px-2 py-0.5 rounded-full bg-ok-soft text-ok">
                      زنجیره: {toFaDigits(streak)} روز
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-surface-2 text-ink-2">
                      رکورد: {toFaDigits(best)}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-accent-soft text-accent">
                      ۳۰ روزه: {toFaDigits(rate30)}%
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-2xl surface-card py-12 text-center text-ink-3 flex flex-col items-center gap-2">
          <Flame className="w-8 h-8 opacity-45" />
          <div className="text-xs">هنوز عادتی تعریف نشده است.</div>
        </div>
      )}
    </div>
  );
};
