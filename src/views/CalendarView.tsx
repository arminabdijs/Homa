import React, { useState } from "react";
import { BookmarkPlus, ChevronLeft, ChevronRight, GripVertical, Plus, Wand2 } from "lucide-react";
import clsx from "clsx";
import { TimelineCanvas } from "../components/ui/TimelineCanvas";
import { BLOCK_TYPES, PRIORITY_META } from "../lib/constants";
import {
  addDays,
  addMonths,
  formatFull,
  formatShort,
  getMonthGrid,
  getWeekDays,
  MONTH_NAMES,
  parseKey,
  parseTimeToMinutes,
  todayKey,
  toFaDigits,
  WEEKDAYS_FA,
} from "../lib/jalali";
import { usePlannerStore } from "../store/usePlannerStore";

type CalMode = "day" | "week" | "month";

export const CalendarView: React.FC = () => {
  const data = usePlannerStore((s) => s.data);
  const setSelectedDate = usePlannerStore((s) => s.setSelectedDate);
  const goToday = usePlannerStore((s) => s.goToday);
  const openBlockModal = usePlannerStore((s) => s.openBlockModal);
  const autoScheduleDay = usePlannerStore((s) => s.autoScheduleDay);
  const setInspectorTaskId = usePlannerStore((s) => s.setInspectorTaskId);
  const saveDayAsTemplate = usePlannerStore((s) => s.saveDayAsTemplate);
  const addToast = usePlannerStore((s) => s.addToast);

  const [mode, setMode] = useState<CalMode>("week");
  const [tplName, setTplName] = useState("");
  const [showTplInput, setShowTplInput] = useState(false);

  const dateKey = data.selectedDate || todayKey();
  const today = usePlannerStore((s) => s.currentTodayKey) || todayKey();
  const parsed = parseKey(dateKey) || parseKey(today)!;
  const weekDays = getWeekDays(dateKey);

  const periodTitle =
    mode === "month"
      ? `${MONTH_NAMES[parsed.jm - 1]} ${toFaDigits(parsed.jy)}`
      : mode === "week"
      ? `هفته منتهی به ${formatShort(weekDays[6].key)}`
      : formatFull(dateKey);

  const step = (dir: number) => {
    if (mode === "month") {
      setSelectedDate(addMonths(dateKey, dir));
    } else {
      const delta = mode === "week" ? dir * 7 : dir;
      setSelectedDate(addDays(dateKey, delta));
    }
  };

  const openDay = (k: string) => {
    setSelectedDate(k);
    setMode("day");
  };

  const dayBlocks = data.days[dateKey]?.blocks || [];
  const unscheduled = data.tasks.filter((t) => t.status !== "done").slice(0, 18);

  return (
    <div className="max-w-[1380px] mx-auto flex flex-col gap-4">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => step(-1)}
            className="w-8 h-8 rounded-xl bg-surface border border-line text-ink-2 hover:border-line-strong hover:text-ink-1 inline-flex items-center justify-center"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={goToday}
            className="h-8 px-3 rounded-xl bg-surface-2 border border-line text-xs font-bold text-ink-1 hover:bg-elevated"
          >
            امروز
          </button>
          <button
            type="button"
            onClick={() => step(1)}
            className="w-8 h-8 rounded-xl bg-surface border border-line text-ink-2 hover:border-line-strong hover:text-ink-1 inline-flex items-center justify-center"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="text-[15px] font-bold text-ink-1 mr-1.5">{periodTitle}</span>
        </div>

        <div className="inline-flex items-center bg-surface-2 border border-line rounded-xl p-1 gap-0.5">
          {(
            [
              ["day", "روزانه"],
              ["week", "هفتگی"],
              ["month", "ماهانه"],
            ] as Array<[CalMode, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setMode(id)}
              className={clsx(
                "px-3.5 py-1.5 rounded-lg text-xs transition",
                mode === id ? "bg-surface text-ink-1 font-bold shadow-xs" : "text-ink-2 hover:text-ink-1"
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Day Mode */}
      {mode === "day" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-4 rounded-2xl surface-card p-4 flex flex-col gap-3">
            <div>
              <h3 className="flex items-center gap-1.5 text-sm font-bold text-ink-1">
                <GripVertical className="w-4 h-4 text-accent" />
                <span>وظایف آماده زمان‌بندی</span>
              </h3>
              <p className="text-[11px] text-ink-3 mt-0.5">هر کار را روی ساعت دلخواه در تقویم بکشید</p>
            </div>
            <div className="flex flex-col gap-2 max-h-[500px] overflow-y-auto">
              {unscheduled.length ? (
                unscheduled.map((t) => (
                  <div
                    key={t.id}
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData("text/sb-task-id", t.id)}
                    onClick={() => setInspectorTaskId(t.id)}
                    className="flex items-start gap-2.5 p-2.5 rounded-xl bg-app border border-line hover:border-line-strong cursor-grab active:cursor-grabbing"
                  >
                    <span className={clsx("w-2 h-2 rounded-full mt-1.5 shrink-0", PRIORITY_META[t.priority].dot)} />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs text-ink-1 truncate">{t.title}</div>
                      <div className="text-[11px] text-ink-3 font-tnum mt-0.5">{toFaDigits(t.estimateMin)} دقیقه</div>
                    </div>
                  </div>
                ))
              ) : (
                <div className="text-xs text-ink-3 py-4 text-center">همه کارها انجام شده‌اند.</div>
              )}
            </div>

            <div className="border-t border-line pt-3">
              {showTplInput ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!dayBlocks.length) {
                      addToast("ابتدا حداقل یک بازه زمانی در این روز ثبت کنید.", { type: "warn" });
                      return;
                    }
                    if (!tplName.trim()) return;
                    saveDayAsTemplate(dateKey, tplName);
                    setTplName("");
                    setShowTplInput(false);
                  }}
                  className="flex gap-1.5"
                >
                  <input
                    autoFocus
                    value={tplName}
                    onChange={(e) => setTplName(e.target.value)}
                    placeholder="نام قالب (مثلاً: روز زوج)..."
                    className="flex-1 rounded-xl bg-app border border-line px-2.5 py-1.5 text-xs text-ink-1 focus:outline-none focus:border-accent"
                  />
                  <button type="submit" className="px-3 py-1.5 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg shadow-sm shadow-none text-xs font-bold">
                    ذخیره
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowTplInput(true)}
                  className="w-full h-8 rounded-xl bg-surface-2 border border-line text-xs font-bold text-ink-1 hover:bg-elevated inline-flex items-center justify-center gap-1.5"
                >
                  <BookmarkPlus className="w-3.5 h-3.5" />
                  <span>ذخیره برنامه امروز به عنوان قالب</span>
                </button>
              )}
            </div>
          </div>

          <div className="lg:col-span-8 rounded-2xl surface-card p-4">
            <div className="flex items-center justify-between mb-3">
              <div className="text-sm font-bold text-ink-1">{formatFull(dateKey)}</div>
              <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => autoScheduleDay(dateKey)}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-xl bg-accent-soft border border-accent-border text-accent text-xs font-bold hover:bg-accent hover:text-accent-fg transition"
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>چیدمان خودکار</span>
              </button>
              <button
                type="button"
                onClick={() => openBlockModal({ dateKey })}
                className="inline-flex items-center gap-1 h-8 px-3 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg shadow-sm shadow-none text-xs font-bold"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>بازه جدید</span>
              </button>
              </div>
            </div>
            <TimelineCanvas dateKey={dateKey} blocks={dayBlocks} heightClass="h-[620px]" />
          </div>
        </div>
      )}

      {/* Week Mode */}
      {mode === "week" && (
        <div className="grid grid-cols-1 md:grid-cols-4 xl:grid-cols-7 gap-2.5">
          {weekDays.map((d) => {
            const isToday = d.key === today;
            const blocks = [...(data.days[d.key]?.blocks || [])].sort(
              (a, b) => parseTimeToMinutes(a.start) - parseTimeToMinutes(b.start)
            );
            const tasks = data.tasks.filter((t) => t.dueDate === d.key);

            return (
              <div
                key={d.key}
                className={clsx(
                  "rounded-2xl bg-surface border p-3 min-h-[420px] flex flex-col gap-2",
                  isToday ? "border-accent-border bg-gradient-to-b from-accent-soft to-surface" : "border-line"
                )}
              >
                <div
                  onClick={() => openDay(d.key)}
                  className="flex items-center justify-between pb-2 border-b border-line cursor-pointer"
                >
                  <div>
                    <div className="text-[11px] text-ink-3">{d.weekday}</div>
                    <div className={clsx("text-sm font-bold font-tnum", isToday ? "text-accent" : "text-ink-1")}>
                      {toFaDigits(d.day)} {d.monthName}
                    </div>
                  </div>
                  <button
                    type="button"
                    title="افزودن بازه"
                    onClick={(e) => { e.stopPropagation(); openBlockModal({ dateKey: d.key }); }}
                    className="w-6 h-6 rounded-lg inline-flex items-center justify-center text-ink-2 hover:bg-surface-2 hover:text-ink-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>

                {tasks.length > 0 && (
                  <div className="flex flex-col gap-1">
                    <div className="text-[10.5px] text-ink-3">وظایف ({toFaDigits(tasks.length)})</div>
                    {tasks.slice(0, 4).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setInspectorTaskId(t.id)}
                        className={clsx(
                          "w-full text-right text-[11px] truncate px-2 py-1 rounded-lg bg-app border border-line hover:border-line-strong",
                          t.status === "done" && "line-through opacity-55"
                        )}
                      >
                        <span className={clsx("inline-block w-1.5 h-1.5 rounded-full ml-1.5", PRIORITY_META[t.priority].dot)} />
                        {t.title}
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex-1 flex flex-col gap-1.5 mt-1">
                  {blocks.map((b) => {
                    const meta = BLOCK_TYPES[b.type] || BLOCK_TYPES.deep;
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => openBlockModal({ dateKey: d.key, blockId: b.id })}
                        className={clsx(
                          "w-full text-right rounded-lg border-r-[3px] px-2 py-1.5 transition hover:brightness-110",
                          meta.bg,
                          meta.border,
                          b.done && "opacity-55"
                        )}
                      >
                        <div className={clsx("text-[11.5px] font-bold text-ink-1 truncate", b.done && "line-through")}>
                          {b.title}
                        </div>
                        <div className="text-[10.5px] text-ink-2 font-tnum" dir="ltr" style={{ textAlign: "right" }}>
                          {b.start}–{b.end}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Month Mode */}
      {mode === "month" && (
        <div className="rounded-2xl surface-card p-4">
          <div className="grid grid-cols-7 gap-1.5 mb-2">
            {WEEKDAYS_FA.map((w) => (
              <div key={w} className="text-center text-xs font-bold text-ink-3 py-1.5">
                {w}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1.5">
            {getMonthGrid(parsed.jy, parsed.jm).map((cell, idx) => {
              if (!cell) return <div key={`empty-${idx}`} className="min-h-[86px]" />;
              const isToday = cell.key === today;
              const isSel = cell.key === dateKey;
              const dayTasks = data.tasks.filter((t) => t.dueDate === cell.key);
              const blocksCount = data.days[cell.key]?.blocks.length || 0;
              const sc = data.history[cell.key] || 0;
              return (
                <button
                  key={cell.key}
                  type="button"
                  onClick={() => openDay(cell.key)}
                  className={clsx(
                    "min-h-[88px] rounded-xl border p-2 text-right flex flex-col gap-1 transition hover:bg-surface-2",
                    isToday ? "border-accent bg-accent-soft" : isSel ? "border-accent/60 bg-app" : "border-line bg-app"
                  )}
                >
                  <div className="flex items-center justify-between w-full">
                    <span className={clsx("text-xs font-bold font-tnum", isToday ? "text-accent" : "text-ink-1")}>
                      {toFaDigits(cell.day)}
                    </span>
                    {sc > 0 && <span className="text-[10.5px] font-tnum text-ok">{toFaDigits(sc)}%</span>}
                  </div>
                  <div className="flex flex-col gap-0.5 w-full">
                    {dayTasks.slice(0, 2).map((t) => (
                      <div key={t.id} className="text-[10.5px] truncate px-1.5 py-0.5 rounded bg-accent-soft text-ink-1">
                        {t.title}
                      </div>
                    ))}
                    {dayTasks.length > 2 && (
                      <div className="text-[10px] text-ink-3">+{toFaDigits(dayTasks.length - 2)} مورد</div>
                    )}
                    {blocksCount > 0 && (
                      <div className="text-[10px] text-ink-3 font-tnum">{toFaDigits(blocksCount)} بازه</div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
