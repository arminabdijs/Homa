import React, { useMemo, useState } from "react";
import {
  AlertCircle,
  BookmarkPlus,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Clock,
  FastForward,
  Flame,
  ListChecks,
  MoonStar,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Star,
  SlidersHorizontal,
  Target,
  Trophy,
  Wand2,
} from "lucide-react";
import clsx from "clsx";
import { TimelineCanvas } from "../components/ui/TimelineCanvas";
import { ProgressRing } from "../components/ui/Primitives";
import { PRIORITY_META, STUDY_TRACK_LIST, STUDY_TRACKS } from "../lib/constants";
import { computeLocalStudyMetrics, formatStudyHoursFa, loadCachedArenaRank } from "../lib/arena";
import {
  blockDurationMinutes,
  diffDays,
  formatFull,
  formatGregorian,
  formatShort,
  getDayParityLabel,
  getNowParts,
  getWeekDays,
  isEvenDay,
  isOddDay,
  pad2,
  todayKey,
  toFaDigits,
} from "../lib/jalali";
import { computeDayScore, computeHabitStreak, PERSONAL_TEMPLATE_ID } from "../lib/storage";
import { usePlannerStore } from "../store/usePlannerStore";

function getGreeting(): string {
  const h = getNowParts().h;
  if (h < 12) return "صبح بخیر";
  if (h < 17) return "ظهر بخیر";
  if (h < 21) return "عصر بخیر";
  return "شب بخیر";
}

export const TodayView: React.FC = () => {
  const data = usePlannerStore((s) => s.data);
  const googleProfile = usePlannerStore((s) => s.googleProfile);
  const setSelectedDate = usePlannerStore((s) => s.setSelectedDate);
  const shiftSelectedDate = usePlannerStore((s) => s.shiftSelectedDate);
  const goToday = usePlannerStore((s) => s.goToday);
  const updateDayFocus = usePlannerStore((s) => s.updateDayFocus);
  const addTaskQuick = usePlannerStore((s) => s.addTaskQuick);
  const toggleTaskDone = usePlannerStore((s) => s.toggleTaskDone);
  const toggleTaskMIT = usePlannerStore((s) => s.toggleTaskMIT);
  const setInspectorTaskId = usePlannerStore((s) => s.setInspectorTaskId);
  const openTaskModal = usePlannerStore((s) => s.openTaskModal);
  const openBlockModal = usePlannerStore((s) => s.openBlockModal);
  const autoScheduleDay = usePlannerStore((s) => s.autoScheduleDay);
  const applyTemplateToDay = usePlannerStore((s) => s.applyTemplateToDay);
  const restorePersonalSchedule = usePlannerStore((s) => s.restorePersonalSchedule);
  const saveAsPersonalTemplate = usePlannerStore((s) => s.saveAsPersonalTemplate);
  const moveOverdueTasksToDate = usePlannerStore((s) => s.moveOverdueTasksToDate);
  const rolloverUnfinishedTasks = usePlannerStore((s) => s.rolloverUnfinishedTasks);
  const setShutdownModalOpen = usePlannerStore((s) => s.setShutdownModalOpen);
  const incrementHabit = usePlannerStore((s) => s.incrementHabit);
  const startFocusWithTask = usePlannerStore((s) => s.startFocusWithTask);
  const setRoute = usePlannerStore((s) => s.setRoute);
  const applyStudyTrackPreset = usePlannerStore((s) => s.applyStudyTrackPreset);
  const updateSettings = usePlannerStore((s) => s.updateSettings);

  const [quickInput, setQuickInput] = useState("");
  const [showTrackQuickPanel, setShowTrackQuickPanel] = useState(false);
  const [examTitleDraft, setExamTitleDraft] = useState(() => data.settings.examTitle || "");
  const [examDateDraft, setExamDateDraft] = useState(() => data.settings.examDate || "");
  const [goalHoursDraft, setGoalHoursDraft] = useState(() => Math.round(((data.settings.dailyStudyGoalMin || 240) / 60) * 2) / 2);

  const dateKey = data.selectedDate || todayKey();
  const currentTodayKey = usePlannerStore((s) => s.currentTodayKey);
  usePlannerStore((s) => s.clockRevision);
  const today = currentTodayKey || todayKey();
  const isToday = dateKey === today;
  const weekDays = useMemo(() => getWeekDays(dateKey), [dateKey]);

  const day = data.days[dateKey] || {
    focus: "",
    blocks: [],
    journal: { morning: "", wins: "", lessons: "", mood: 0, energy: 0 },
    score: 0,
    updatedAt: 0,
  };

  const score = computeDayScore(data, dateKey);
  const userName = googleProfile?.name?.split(" ")[0] || data.settings.displayName || "";

  const overdueTasks = useMemo(
    () => data.tasks.filter((t) => t.status !== "done" && t.dueDate && diffDays(t.dueDate, today) < 0),
    [data.tasks, today]
  );

  const dayTasks = useMemo(() => {
    return data.tasks
      .filter((t) => {
        if (t.dueDate === dateKey) return true;
        if (isToday && t.status !== "done" && t.dueDate && diffDays(t.dueDate, today) < 0) return true;
        return false;
      })
      .sort((a, b) => {
        if ((a.status === "done") !== (b.status === "done")) return a.status === "done" ? 1 : -1;
        if (Boolean(a.isMIT) !== Boolean(b.isMIT)) return a.isMIT ? -1 : 1;
        return a.priority - b.priority;
      });
  }, [data.tasks, dateKey, isToday, today]);

  const openCount = dayTasks.filter((t) => t.status !== "done").length;
  const doneCount = dayTasks.filter((t) => t.status === "done").length;

  const todayFocusMin = data.focusSessions
    .filter((s) => s.date === dateKey)
    .reduce((acc, s) => acc + (Number(s.durationMin) || 0), 0);

  const scheduledMins = day.blocks.reduce((sum, b) => sum + blockDurationMinutes(b.start, b.end), 0);

  const applicableHabits = data.habits.filter((h) => {
    if (h.frequency === "even") return isEvenDay(dateKey);
    if (h.frequency === "odd") return isOddDay(dateKey);
    return true;
  });
  const habitsDone = applicableHabits.filter((h) => (Number(h.logs[dateKey]) || 0) >= (Number(h.targetPerDay) || 1)).length;
  const projectsMap = useMemo(() => new Map(data.projects.map((p) => [p.id, p])), [data.projects]);
  const activeTrackCfg = STUDY_TRACKS[data.settings.studyTrack || "lifestyle"] || STUDY_TRACKS.lifestyle;
  const studyMetrics = useMemo(() => computeLocalStudyMetrics(data, dateKey), [data, dateKey]);
  const dailyGoalMin = data.settings.dailyStudyGoalMin || activeTrackCfg.defaultDailyGoalMin;
  const studyPct = Math.min(100, Math.round((studyMetrics.todayMinutes / Math.max(30, dailyGoalMin)) * 100));
  const cachedRank = useMemo(() => loadCachedArenaRank(), [studyMetrics.todayMinutes]);
  const examDaysLeft = useMemo(() => {
    if (!data.settings.examDate) return null;
    const d = diffDays(today, data.settings.examDate);
    return Number.isFinite(d) ? d : null;
  }, [data.settings.examDate, today]);

  return (
    <div className="max-w-[1380px] mx-auto flex flex-col gap-6">
      {/* Hero Greeting + Interactive 7-Day Jalali Week Strip */}
      <section className="rounded-3xl surface-card p-5 lg:p-6 flex flex-col gap-5">
        <div className="flex items-start lg:items-center justify-between flex-wrap gap-4">
          <div className="flex items-center gap-4">
            <ProgressRing
              value={score}
              size={62}
              stroke={5.5}
              color={score >= 75 ? "var(--ok)" : "var(--accent)"}
              label={
                <span className="text-sm font-bold font-tnum text-ink-1">{toFaDigits(score)}%</span>
              }
            />
            <div>
              <h2 className="text-xl lg:text-2xl font-bold text-ink-1 tracking-tight">
                {getGreeting()}
                {userName ? `، ${userName}` : ""}
              </h2>
              <div className="flex items-center flex-wrap gap-x-3 gap-y-1 text-xs text-ink-2 mt-1">
                <span className="font-bold text-ink-1">{formatFull(dateKey)}</span>
                <span className="px-2 py-0.5 rounded-full bg-surface-2 text-ink-2 text-[10.5px] font-bold">{getDayParityLabel(dateKey)}</span>
                {data.settings.showGregorian && (
                  <span className="text-ink-3 font-tnum">{formatGregorian(dateKey)}</span>
                )}
                <span className="text-ink-3">·</span>
                <span className="font-tnum">
                  {toFaDigits(doneCount)}/{toFaDigits(dayTasks.length)} وظیفه
                </span>
                <span className="text-ink-3">·</span>
                <span className="font-tnum">
                  {toFaDigits(Math.floor(todayFocusMin / 60))}:{toFaDigits(pad2(todayFocusMin % 60))} تمرکز
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => autoScheduleDay(dateKey)}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold shadow-sm shadow-none transition"
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span>چیدمان خودکار روز</span>
            </button>
            {openCount > 0 && isToday && (
              <button
                type="button"
                onClick={rolloverUnfinishedTasks}
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1 transition"
              >
                <FastForward className="w-3.5 h-3.5 text-ink-2" />
                <span>انتقال به فردا</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShutdownModalOpen(true)}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1 transition"
            >
              <MoonStar className="w-3.5 h-3.5 text-purple" />
              <span>جمع‌بندی شبانه</span>
            </button>
          </div>
        </div>

        {/* Mission Command Strip: Active Track · Daily Study Progress · Exam Countdown · Live Arena Rank */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
          <div className="md:col-span-5 rounded-2xl bg-app/80 border border-line px-3.5 py-2.5 flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1 flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-bold text-ink-2 flex items-center gap-1.5">
                  <Target className="w-3.5 h-3.5 text-accent" />
                  <span>مطالعه و کار عمیق امروز</span>
                </span>
                <span className="font-tnum font-bold text-accent">
                  {formatStudyHoursFa(studyMetrics.todayMinutes, toFaDigits)} / {formatStudyHoursFa(dailyGoalMin, toFaDigits)}
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-surface-2 overflow-hidden">
                <div className="h-full rounded-full bg-accent transition-all duration-300" style={{ width: `${studyPct}%` }} />
              </div>
            </div>
            <button type="button" onClick={() => setRoute("focus")} className="h-8 px-3 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-[11px] font-bold inline-flex items-center gap-1 shrink-0 transition">
              <Play className="w-3 h-3 fill-current" />
              <span>شروع</span>
            </button>
          </div>

          <button type="button" onClick={() => setShowTrackQuickPanel((v) => !v)} className="md:col-span-4 rounded-2xl bg-app/80 hover:bg-surface-2/60 border border-line hover:border-line-strong px-3.5 py-2.5 flex items-center justify-between gap-2 text-right transition">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className={clsx("px-2 py-0.5 rounded-full border text-[10px] font-bold", activeTrackCfg.badgeCls)}>
                  {activeTrackCfg.shortLabel}
                </span>
                {examDaysLeft !== null && examDaysLeft >= 0 && (
                  <span className="text-[11px] font-bold text-purple font-tnum truncate">
                    {toFaDigits(examDaysLeft)} روز تا {data.settings.examTitle || "آزمون"}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-ink-3 truncate mt-1">
                {examDaysLeft !== null && examDaysLeft >= 0 ? "تغییر مسیر، هدف مطالعه یا تاریخ آزمون" : "تنظیم مسیر (کنکور، المپیاد، دانشگاه، مدرسه...) و شمارش معکوس"}
              </div>
            </div>
            <SlidersHorizontal className="w-4 h-4 text-ink-3 shrink-0" />
          </button>

          <button type="button" onClick={() => setRoute("arena")} className="md:col-span-3 rounded-2xl bg-app/80 hover:bg-surface-2/70 border border-line hover:border-line-strong px-3.5 py-2.5 flex items-center justify-between gap-2 text-right transition">
            <div className="min-w-0">
              <div className="text-xs font-bold text-ink-1 flex items-center gap-1.5">
                <Trophy className="w-4 h-4 text-warn shrink-0" />
                <span className="truncate">لیگ رقابت امروز</span>
              </div>
              <div className="text-[11px] text-ink-2 font-tnum truncate mt-0.5">
                {cachedRank ? `رتبه ${toFaDigits(cachedRank.myRankToday)} از ${toFaDigits(cachedRank.totalParticipantsToday)} نفر` : "مشاهده ساعت مطالعه بقیه کاربران"}
              </div>
            </div>
            <ChevronLeft className="w-4 h-4 text-warn shrink-0" />
          </button>
        </div>

        {showTrackQuickPanel && (
          <div className="rounded-2xl bg-app border border-line p-4 flex flex-col gap-3.5 animate-fade">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="text-xs font-bold text-ink-1">مسیر خود را انتخاب کنید تا برنامه روزانه، هدف مطالعه و تایمر دقیقاً برایتان چیده شود:</div>
              <button type="button" onClick={() => setShowTrackQuickPanel(false)} className="text-[11px] font-bold text-ink-3 hover:text-ink-1">بستن</button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              {STUDY_TRACK_LIST.map((tr) => {
                const isCur = (data.settings.studyTrack || "lifestyle") === tr.id;
                return (
                  <button
                    key={tr.id}
                    type="button"
                    onClick={() => {
                      applyStudyTrackPreset(tr.id, true);
                      setGoalHoursDraft(Math.round((tr.defaultDailyGoalMin / 60) * 2) / 2);
                      if (tr.defaultExamTitle) setExamTitleDraft(tr.defaultExamTitle);
                    }}
                    className={clsx("p-2.5 rounded-xl border text-right flex flex-col gap-1 transition", isCur ? "bg-accent-soft border-accent text-ink-1" : "bg-surface-1 border-line text-ink-2 hover:border-line-strong hover:text-ink-1")}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-bold">{tr.shortLabel}</span>
                      {isCur && <Check className="w-3.5 h-3.5 text-accent shrink-0" />}
                    </div>
                    <span className="text-[10px] text-ink-3 line-clamp-2 leading-4">{tr.tagline}</span>
                    <span className="text-[10px] font-bold text-accent font-tnum mt-auto pt-1">هدف: {toFaDigits(tr.defaultDailyGoalMin / 60)} ساعت</span>
                  </button>
                );
              })}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 pt-1 border-t border-line/70 items-end">
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-bold text-ink-2">هدف روزانه (ساعت)</label>
                <input type="number" step="0.5" min={0.5} max={16} value={goalHoursDraft} onChange={(e) => setGoalHoursDraft(Number(e.target.value) || 4)} className="sb-field-sm font-tnum" />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-bold text-ink-2">عنوان آزمون / هدف بزرگ</label>
                <input value={examTitleDraft} onChange={(e) => setExamTitleDraft(e.target.value)} placeholder="مثلاً کنکور ریاضی یا المپیاد" className="sb-field-sm" />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-bold text-ink-2">تاریخ شمسی (YYYY-MM-DD)</label>
                <input dir="ltr" value={examDateDraft} onChange={(e) => setExamDateDraft(e.target.value)} placeholder="1406-04-15" className="sb-field-sm font-en text-left" />
              </div>
              <button
                type="button"
                onClick={() => {
                  updateSettings({
                    dailyStudyGoalMin: Math.max(30, Math.min(960, Math.round(goalHoursDraft * 60))),
                    examTitle: examTitleDraft.trim(),
                    examDate: examDateDraft.trim(),
                  });
                  setShowTrackQuickPanel(false);
                }}
                className="h-9 px-4 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold transition"
              >
                ذخیره هدف و شمارش معکوس
              </button>
            </div>
          </div>
        )}

        {/* Interactive 7-Day Jalali Week Strip */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            title="هفته قبل"
            onClick={() => shiftSelectedDate(-7)}
            className="w-8 h-12 rounded-xl bg-app border border-line text-ink-3 hover:text-ink-1 hover:border-line-strong inline-flex items-center justify-center shrink-0 transition"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          <div className="flex-1 grid grid-cols-7 gap-1.5 overflow-x-auto">
            {weekDays.map((d) => {
              const selected = d.key === dateKey;
              const isTod = d.key === today;
              const dayScore = data.history[d.key] || 0;
              return (
                <button
                  key={d.key}
                  type="button"
                  onClick={() => setSelectedDate(d.key)}
                  className={clsx(
                    "relative py-2 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition",
                    selected
                      ? "bg-accent border-accent text-accent-fg shadow-md shadow-none"
                      : isTod
                      ? "bg-accent-soft border-accent-border text-accent"
                      : "bg-app/70 border-line text-ink-2 hover:bg-surface-2 hover:text-ink-1"
                  )}
                >
                  <span className={clsx("text-[10.5px]", selected ? "text-accent-fg/85" : "text-ink-3")}>
                    {d.weekday}
                  </span>
                  <span className="text-sm font-bold font-tnum leading-tight">{toFaDigits(d.day)}</span>
                  <span
                    className={clsx(
                      "w-1.5 h-1.5 rounded-full mt-0.5",
                      dayScore >= 70
                        ? selected ? "bg-white" : "bg-ok"
                        : dayScore > 0
                        ? selected ? "bg-white/60" : "bg-warn"
                        : "bg-transparent"
                    )}
                  />
                </button>
              );
            })}
          </div>

          <button
            type="button"
            title="هفته بعد"
            onClick={() => shiftSelectedDate(7)}
            className="w-8 h-12 rounded-xl bg-app border border-line text-ink-3 hover:text-ink-1 hover:border-line-strong inline-flex items-center justify-center shrink-0 transition"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          {!isToday && (
            <button
              type="button"
              onClick={goToday}
              className="hidden sm:inline-flex items-center h-12 px-3 rounded-xl bg-surface-2 border border-line text-xs font-bold text-ink-1 hover:bg-elevated shrink-0"
            >
              امروز
            </button>
          )}
        </div>
      </section>

      {/* Automatic Overdue Triage Banner (only when needed) */}
      {isToday && overdueTasks.length > 0 && (
        <div className="rounded-2xl bg-warn-soft border border-warn-border px-4 py-3 flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-2.5 text-xs text-warn">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>
              <strong>{toFaDigits(overdueTasks.length)} وظیفه</strong> از روزهای گذشته هنوز تکمیل نشده‌اند.
            </span>
          </div>
          <button
            type="button"
            onClick={() => moveOverdueTasksToDate(today)}
            className="h-8 px-3 rounded-xl bg-surface border border-warn-border text-warn hover:bg-surface-2 text-xs font-bold transition"
          >
            انتقال همه به امروز
          </button>
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Right Column (7 cols): Daily Focus Intention + Tasks + Habits */}
        <div className="xl:col-span-7 flex flex-col gap-5">
          {/* Primary Daily Intention */}
          <div className="rounded-2xl surface-card p-5">
            <label htmlFor="dailyFocusField" className="flex items-center gap-2 text-xs font-bold text-ink-2 mb-2.5">
              <Target className="w-4 h-4 text-warn" />
              <span>هدف محوری امروز</span>
            </label>
            <input
              id="dailyFocusField"
              value={day.focus}
              onChange={(e) => updateDayFocus(dateKey, e.target.value)}
              placeholder="اگر امروز فقط یک دستاورد بزرگ داشته باشید، چیست؟"
              className="sb-field h-11 px-4 text-sm"
            />
          </div>

          {/* Tasks Card */}
          <div className="rounded-2xl surface-card p-5">
            <div className="flex items-center justify-between gap-2 mb-4">
              <div>
                <h3 className="flex items-center gap-2 text-[15px] font-bold text-ink-1">
                  <ListChecks className="w-4 h-4 text-accent" />
                  <span>وظایف روز</span>
                </h3>
                <p className="text-xs text-ink-3 mt-0.5">
                  بکشید روی تقویم یا از «چیدمان خودکار» استفاده کنید
                </p>
              </div>
              <button
                type="button"
                onClick={() => openTaskModal({ dueDate: dateKey })}
                className="inline-flex items-center gap-1 h-8 px-3 rounded-xl bg-surface-2 border border-line text-xs font-bold text-ink-1 hover:bg-elevated transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>با جزئیات</span>
              </button>
            </div>

            {/* Smart Quick Capture */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!quickInput.trim()) return;
                addTaskQuick(quickInput, dateKey);
                setQuickInput("");
              }}
              className="flex items-center gap-2.5 rounded-2xl bg-app border border-line px-3.5 py-2 mb-4 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/15 transition"
            >
              <Sparkles className="w-4 h-4 text-accent shrink-0" />
              <input
                value={quickInput}
                onChange={(e) => setQuickInput(e.target.value)}
                placeholder="افزودن سریع کار... مثلاً: بازبینی کدها !فوری ~45m #توسعه"
                className="flex-1 bg-transparent text-[13.5px] py-1 text-ink-1 placeholder:text-ink-3 focus:outline-none"
              />
              <button
                type="submit"
                className="h-8 px-3.5 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold transition"
              >
                ثبت
              </button>
            </form>

            {dayTasks.length ? (
              <div className="flex flex-col gap-2">
                {dayTasks.map((t) => {
                  const proj = t.projectId ? projectsMap.get(t.projectId) : null;
                  const pMeta = PRIORITY_META[t.priority];
                  const isOverdue = t.status !== "done" && t.dueDate && diffDays(t.dueDate, today) < 0;
                  const subTotal = t.subtasks.length;
                  const subDone = t.subtasks.filter((s) => s.done).length;

                  return (
                    <div
                      key={t.id}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData("text/sb-task-id", t.id);
                        e.dataTransfer.effectAllowed = "copyMove";
                      }}
                      onClick={() => setInspectorTaskId(t.id)}
                      className={clsx(
                        "group flex items-start gap-3 p-3.5 rounded-2xl bg-app/80 border border-line hover:border-line-strong hover:bg-surface-2/60 cursor-pointer transition",
                        t.status === "done" && "opacity-55"
                      )}
                    >
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); toggleTaskDone(t.id); }}
                        className={clsx(
                          "mt-0.5 w-5 h-5 rounded-lg border-2 inline-flex items-center justify-center shrink-0 transition",
                          t.status === "done" ? "bg-ok border-ok text-white" : pMeta.checkBorder
                        )}
                      >
                        {t.status === "done" && <Check className="w-3.5 h-3.5" />}
                      </button>

                      <div className="flex-1 min-w-0">
                        <div className={clsx("text-[14px] text-ink-1 leading-snug", t.status === "done" && "line-through text-ink-3")}>
                          {t.title}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 mt-2 text-[11.5px] text-ink-3">
                          {t.isMIT && (
                            <span className="px-2 py-0.5 rounded-full bg-warn-soft text-warn font-bold">
                              اولویت کلیدی
                            </span>
                          )}
                          <span className={clsx("px-2 py-0.5 rounded-full font-bold", pMeta.chip)}>{pMeta.label}</span>
                          {proj && (
                            <span className="inline-flex items-center gap-1.5 text-ink-2">
                              <span className="w-2 h-2 rounded-full" style={{ backgroundColor: proj.color }} />
                              <span>{proj.title}</span>
                            </span>
                          )}
                          {t.estimateMin > 0 && (
                            <span className="inline-flex items-center gap-1 font-tnum">
                              <Clock className="w-3 h-3" />
                              {toFaDigits(t.estimateMin)} دقیقه
                            </span>
                          )}
                          {subTotal > 0 && (
                            <span className="font-tnum">{toFaDigits(subDone)}/{toFaDigits(subTotal)} زیرکار</span>
                          )}
                          {isOverdue && (
                            <span className="px-2 py-0.5 rounded-full bg-danger-soft text-danger font-bold">
                              عقب‌افتاده ({formatShort(t.dueDate)})
                            </span>
                          )}
                          {t.tags.map((tg) => (
                            <span key={tg} className="px-2 py-0.5 rounded-full bg-surface-2 text-ink-2">
                              #{tg}
                            </span>
                          ))}
                        </div>
                      </div>

                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="flex items-center gap-1 lg:opacity-0 lg:group-hover:opacity-100 transition"
                      >
                        <button
                          type="button"
                          title="اولویت کلیدی روز"
                          onClick={() => toggleTaskMIT(t.id, dateKey)}
                          className="w-8 h-8 rounded-xl inline-flex items-center justify-center text-ink-2 hover:bg-surface-2"
                        >
                          <Star className={clsx("w-4 h-4", t.isMIT && "fill-warn text-warn")} />
                        </button>
                        <button
                          type="button"
                          title="شروع تمرکز"
                          onClick={() => startFocusWithTask(t.id)}
                          className="w-8 h-8 rounded-xl inline-flex items-center justify-center text-ink-2 hover:bg-surface-2 hover:text-accent"
                        >
                          <Play className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          title="زمان‌بندی دستی"
                          onClick={() =>
                            openBlockModal({
                              dateKey,
                              taskId: t.id,
                              title: t.title,
                              estimateMin: t.estimateMin || 45,
                            })
                          }
                          className="w-8 h-8 rounded-xl inline-flex items-center justify-center text-ink-2 hover:bg-surface-2 hover:text-accent"
                        >
                          <Calendar className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="py-12 text-center text-ink-3 flex flex-col items-center gap-2">
                <CheckCircle2 className="w-8 h-8 opacity-40" />
                <div className="text-sm text-ink-2">برای این روز کار ثبت‌شده‌ای ندارید.</div>
                <div className="text-xs text-ink-3">از کادر بالا سریع‌ترین کار بعدی را بنویسید.</div>
              </div>
            )}
          </div>

          {/* Daily Habits Card */}
          <div className="rounded-2xl surface-card p-5">
            <div className="flex items-center justify-between mb-3.5">
              <div className="flex items-center gap-2">
                <Flame className="w-4 h-4 text-ok" />
                <h3 className="text-[15px] font-bold text-ink-1">عادات امروز</h3>
                <span className="text-xs font-tnum text-ink-3">
                  ({toFaDigits(habitsDone)} از {toFaDigits(applicableHabits.length)})
                </span>
              </div>
              <button
                type="button"
                onClick={() => setRoute("habits")}
                className="text-xs font-bold text-accent hover:underline"
              >
                همه عادات
              </button>
            </div>
            {applicableHabits.length ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {applicableHabits.map((h) => {
                  const cur = Number(h.logs[dateKey]) || 0;
                  const target = Number(h.targetPerDay) || 1;
                  const done = cur >= target;
                  const streak = computeHabitStreak(h, dateKey);
                  return (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => incrementHabit(h.id, dateKey)}
                      className={clsx(
                        "flex items-center justify-between gap-2 px-3.5 py-3 rounded-xl bg-app/80 border text-right transition",
                        done ? "border-ok-border bg-ok-soft" : "border-line hover:border-line-strong"
                      )}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {done ? (
                          <CheckCircle2 className="w-4 h-4 text-ok shrink-0" />
                        ) : (
                          <Circle className="w-4 h-4 text-ink-3 shrink-0" />
                        )}
                        <span className={clsx("text-xs font-bold truncate", done ? "line-through text-ink-3" : "text-ink-1")}>
                          {h.title}
                        </span>
                      </div>
                      <span
                        className={clsx(
                          "px-2 py-0.5 rounded-full text-[11px] font-bold font-tnum shrink-0",
                          streak > 0 ? "bg-ok-soft text-ok" : "bg-surface-2 text-ink-3"
                        )}
                      >
                        {toFaDigits(streak)} روز
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="text-xs text-ink-3">عادتی برای امروز تعریف نشده است.</div>
            )}
          </div>
        </div>

        {/* Left Column (5 cols): 24h Interactive Time-Blocking */}
        <div className="xl:col-span-5 rounded-2xl surface-card p-5">
          <div className="flex items-center justify-between flex-wrap gap-2 mb-3.5">
            <div>
              <h3 className="flex items-center gap-2 text-[15px] font-bold text-ink-1">
                <Clock className="w-4 h-4 text-info" />
                <span>تایم‌باکسینگ ۲۴ ساعته</span>
              </h3>
              <p className="text-xs text-ink-3 mt-0.5 font-tnum">
                برنامه‌ریزی شده: {toFaDigits((scheduledMins / 60).toFixed(1))} ساعت · بکشید تا بازه بسازید
              </p>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              {(day.savedPersonalBlocks?.length || data.templates.some((t) => t.id === PERSONAL_TEMPLATE_ID)) &&
                day.activeTemplateId &&
                day.activeTemplateId !== PERSONAL_TEMPLATE_ID && (
                  <button
                    type="button"
                    onClick={() => restorePersonalSchedule(dateKey)}
                    title="بازگشت به برنامه شخصی خودتان"
                    className="inline-flex items-center gap-1 h-8 px-2.5 rounded-xl bg-ok-soft border border-ok-border text-ok text-xs font-bold hover:brightness-110 transition"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>برنامه من</span>
                  </button>
                )}

              <select
                value=""
                onChange={(e) => {
                  if (e.target.value) applyTemplateToDay(dateKey, e.target.value);
                }}
                className="h-8 rounded-xl bg-app border border-line pr-3 pl-8 text-xs text-ink-2 focus:outline-none focus:border-accent"
              >
                <option value="">تغییر قالب...</option>
                {data.templates.some((t) => !t.isSystem) && (
                  <optgroup label="قالب‌های شخصی شما">
                    {data.templates
                      .filter((t) => !t.isSystem)
                      .map((tpl) => (
                        <option key={tpl.id} value={tpl.id}>
                          {tpl.id === PERSONAL_TEMPLATE_ID ? `★ ${tpl.name}` : tpl.name}
                        </option>
                      ))}
                  </optgroup>
                )}
                <optgroup label="قالب‌های آماده سیستم">
                  {data.templates
                    .filter((t) => t.isSystem)
                    .map((tpl) => (
                      <option key={tpl.id} value={tpl.id}>
                        {tpl.name}
                      </option>
                    ))}
                </optgroup>
              </select>

              <button
                type="button"
                title="ذخیره برنامه فعلی به‌عنوان «برنامه شخصی من»"
                onClick={() => saveAsPersonalTemplate(dateKey)}
                className="w-8 h-8 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-ink-2 hover:text-accent inline-flex items-center justify-center transition"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => openBlockModal({ dateKey })}
                className="inline-flex items-center gap-1 h-8 px-3 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-ink-1 text-xs font-bold transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>بازه</span>
              </button>
            </div>
          </div>

          {day.blocks.length === 0 && (
            <div className="mb-3 p-3 rounded-xl bg-accent-soft border border-accent-border flex items-center justify-between gap-2 text-xs">
              <span className="text-ink-1">تقویم امروز خالی است.</span>
              <button
                type="button"
                onClick={() => applyTemplateToDay(dateKey, data.templates[0]?.id || "tpl_standard")}
                className="px-2.5 py-1 rounded-lg bg-accent text-accent-fg font-bold shrink-0"
              >
                اعمال «{data.templates[0]?.name || "روتین پیش‌فرض"}»
              </button>
            </div>
          )}

          <TimelineCanvas dateKey={dateKey} blocks={day.blocks} heightClass="h-[620px]" />
        </div>
      </div>
    </div>
  );
};
