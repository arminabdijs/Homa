import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BellRing,
  CalendarPlus,
  CheckCircle2,
  Cloud,
  Contrast,
  Flag,
  Flame,
  FolderPlus,
  MoonStar,
  Plus,
  Search,
  X,
} from "lucide-react";
import clsx from "clsx";
import type { BlockType, HabitFrequency, ProjectStatus, RecurrenceType, RouteId, TaskPriority } from "../../types/planner";
import { BLOCK_TYPES, COLOR_SWATCHES, PRIORITY_META, RECURRENCE_LABELS, ROUTE_META } from "../../lib/constants";
import { formatFull, getNowParts, minutesToTime, normalizeDateKey, pad2, parseTimeToMinutes, todayKey, toFaDigits } from "../../lib/jalali";
import { pullAndReconcile, resolveSyncConflict, signInGoogle } from "../../lib/googleSync";
import { usePlannerStore } from "../../store/usePlannerStore";

const ModalShell: React.FC<{
  title: string;
  icon: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
}> = ({ title, icon, onClose, children }) => (
  <div
    onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    className="fixed inset-0 z-[80] modal-overlay flex items-center justify-center p-4 animate-fade"
  >
    <div className="w-full max-w-md max-h-[88vh] overflow-y-auto rounded-3xl elevated-card p-6 animate-pop">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2 text-sm font-bold text-ink-1">
          <span className="text-accent">{icon}</span>
          <span>{title}</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-ink-2 hover:bg-surface-2 hover:text-ink-1"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      {children}
    </div>
  </div>
);

export const GlobalModals: React.FC = () => {
  const state = usePlannerStore((s) => s.data);
  const taskModalDraft = usePlannerStore((s) => s.taskModalDraft);
  const closeTaskModal = usePlannerStore((s) => s.closeTaskModal);
  const addTask = usePlannerStore((s) => s.addTask);

  const blockModalDraft = usePlannerStore((s) => s.blockModalDraft);
  const closeBlockModal = usePlannerStore((s) => s.closeBlockModal);
  const upsertBlock = usePlannerStore((s) => s.upsertBlock);
  const deleteBlock = usePlannerStore((s) => s.deleteBlock);

  const habitModalOpen = usePlannerStore((s) => s.habitModalOpen);
  const habitModalEditId = usePlannerStore((s) => s.habitModalEditId);
  const closeHabitModal = usePlannerStore((s) => s.closeHabitModal);
  const openHabitModal = usePlannerStore((s) => s.openHabitModal);
  const upsertHabit = usePlannerStore((s) => s.upsertHabit);

  const projectModalEditId = usePlannerStore((s) => s.projectModalEditId);
  const closeProjectModal = usePlannerStore((s) => s.closeProjectModal);
  const upsertProject = usePlannerStore((s) => s.upsertProject);

  const goalModalOpen = usePlannerStore((s) => s.goalModalOpen);
  const goalModalEditId = usePlannerStore((s) => s.goalModalEditId);
  const closeGoalModal = usePlannerStore((s) => s.closeGoalModal);
  const upsertGoal = usePlannerStore((s) => s.upsertGoal);

  const shutdownModalOpen = usePlannerStore((s) => s.shutdownModalOpen);
  const setShutdownModalOpen = usePlannerStore((s) => s.setShutdownModalOpen);
  const saveDayJournal = usePlannerStore((s) => s.saveDayJournal);

  const conflictRemote = usePlannerStore((s) => s.conflictRemote);
  const setConflictRemote = usePlannerStore((s) => s.setConflictRemote);

  const timer = usePlannerStore((s) => s.timer);
  const dismissTimerAlarm = usePlannerStore((s) => s.dismissTimerAlarm);

  const cmdOpen = usePlannerStore((s) => s.cmdOpen);
  const setCmdOpen = usePlannerStore((s) => s.setCmdOpen);
  const setRoute = usePlannerStore((s) => s.setRoute);
  const setInspectorTaskId = usePlannerStore((s) => s.setInspectorTaskId);
  const openTaskModal = usePlannerStore((s) => s.openTaskModal);
  const openBlockModal = usePlannerStore((s) => s.openBlockModal);
  const openProjectModal = usePlannerStore((s) => s.openProjectModal);
  const toggleTheme = usePlannerStore((s) => s.toggleTheme);
  const googleProfile = usePlannerStore((s) => s.googleProfile);
  const connectGoogleAccount = usePlannerStore((s) => s.connectGoogleAccount);
  const autoScheduleDay = usePlannerStore((s) => s.autoScheduleDay);

  const addToast = usePlannerStore((s) => s.addToast);

  // Task Modal Form
  const [tTitle, setTTitle] = useState("");
  const [tPrio, setTPrio] = useState<TaskPriority>(3);
  const [tProj, setTProj] = useState("");
  const [tDue, setTDue] = useState(todayKey());
  const [tEst, setTEst] = useState(30);
  const [tRec, setTRec] = useState<RecurrenceType>("none");
  const [tTags, setTTags] = useState("");
  const [tNotes, setTNotes] = useState("");

  useEffect(() => {
    if (taskModalDraft) {
      setTTitle("");
      setTPrio(3);
      setTProj("");
      setTDue(taskModalDraft.dueDate !== undefined ? taskModalDraft.dueDate : state.selectedDate || todayKey());
      setTEst(30);
      setTRec("none");
      setTTags("");
      setTNotes("");
    }
  }, [taskModalDraft, state.selectedDate]);

  // Block Modal Form
  const [bTitle, setBTitle] = useState("");
  const [bStart, setBStart] = useState("09:00");
  const [bEnd, setBEnd] = useState("10:00");
  const [bType, setBType] = useState<BlockType>("deep");

  useEffect(() => {
    if (blockModalDraft) {
      const day = state.days[blockModalDraft.dateKey];
      const existing = blockModalDraft.blockId ? day?.blocks.find((b) => b.id === blockModalDraft.blockId) : null;
      const nowH = Math.min(22, Math.max(7, getNowParts().h));
      const startVal = existing ? existing.start : blockModalDraft.start || `${pad2(nowH)}:00`;
      const est = blockModalDraft.estimateMin || 60;
      const endVal = existing
        ? existing.end
        : blockModalDraft.end || minutesToTime(Math.min(23 * 60 + 55, parseTimeToMinutes(startVal) + est));
      setBTitle(existing ? existing.title : blockModalDraft.title || "");
      setBStart(startVal);
      setBEnd(endVal);
      setBType(existing ? existing.type : "deep");
    }
  }, [blockModalDraft, state.days]);

  // Habit Modal Form
  const [hTitle, setHTitle] = useState("");
  const [hFreq, setHFreq] = useState<HabitFrequency>("daily");
  const [hTarget, setHTarget] = useState(1);
  const [hCat, setHCat] = useState("رشد فردی");
  const [hColor, setHColor] = useState("#38c980");

  const editingHabit =
    habitModalEditId && habitModalEditId !== "new"
      ? state.habits.find((h) => h.id === habitModalEditId) || null
      : null;

  useEffect(() => {
    if (habitModalOpen) {
      setHTitle(editingHabit?.title || "");
      setHFreq(editingHabit?.frequency || "daily");
      setHTarget(editingHabit?.targetPerDay || 1);
      setHCat(editingHabit?.category || "رشد فردی");
      setHColor(editingHabit?.color || "#16a34a");
    }
  }, [habitModalOpen, editingHabit]);

  // Project Modal Form
  const editingProject =
    projectModalEditId && projectModalEditId !== "new"
      ? state.projects.find((p) => p.id === projectModalEditId) || null
      : null;
  const [pTitle, setPTitle] = useState("");
  const [pArea, setPArea] = useState("کاری");
  const [pStatus, setPStatus] = useState<ProjectStatus>("active");
  const [pDeadline, setPDeadline] = useState("");
  const [pColor, setPColor] = useState("#5b9cf6");
  const [pDesc, setPDesc] = useState("");

  useEffect(() => {
    if (projectModalEditId) {
      setPTitle(editingProject?.title || "");
      setPArea(editingProject?.area || "کاری");
      setPStatus(editingProject?.status || "active");
      setPDeadline(editingProject?.deadline || "");
      setPColor(editingProject?.color || "#5b9cf6");
      setPDesc(editingProject?.description || "");
    }
  }, [projectModalEditId, editingProject]);

  // Goal Modal Form
  const editingGoal =
    goalModalEditId && goalModalEditId !== "new"
      ? state.goals.find((g) => g.id === goalModalEditId) || null
      : null;
  const [gTitle, setGTitle] = useState("");
  const [gTarget, setGTarget] = useState(30);
  const [gCurrent, setGCurrent] = useState(0);
  const [gUnit, setGUnit] = useState("ساعت");
  const [gQuarter, setGQuarter] = useState("فصل جاری");

  useEffect(() => {
    if (goalModalOpen) {
      setGTitle(editingGoal?.title || "");
      setGTarget(editingGoal?.target || 30);
      setGCurrent(editingGoal?.current || 0);
      setGUnit(editingGoal?.unit || "ساعت");
      setGQuarter(editingGoal?.quarter || "فصل جاری");
    }
  }, [goalModalOpen, editingGoal]);

  // Shutdown Modal Form
  const selDate = state.selectedDate || todayKey();
  const [sdWins, setSdWins] = useState("");
  const [sdLessons, setSdLessons] = useState("");
  const [sdMood, setSdMood] = useState(0);
  const [sdEnergy, setSdEnergy] = useState(0);

  useEffect(() => {
    if (shutdownModalOpen) {
      const j = state.days[selDate]?.journal;
      setSdWins(j?.wins || "");
      setSdLessons(j?.lessons || "");
      setSdMood(j?.mood || 0);
      setSdEnergy(j?.energy || 0);
    }
  }, [shutdownModalOpen, selDate, state.days]);

  // Command Palette
  const [cmdQuery, setCmdQuery] = useState("");
  const [cmdIdx, setCmdIdx] = useState(0);

  const cmdItems = useMemo(() => {
    const q = cmdQuery.trim().toLowerCase();
    const list = [
      { label: "چیدمان خودکار کارهای امروز روی تقویم", hint: "A", icon: <CalendarPlus className="w-4 h-4 text-accent" />, run: () => autoScheduleDay(selDate) },
      { label: "افزودن وظیفه جدید", hint: "N", icon: <Plus className="w-4 h-4" />, run: () => openTaskModal() },
      { label: "ثبت بازه زمانی جدید در امروز", hint: "B", icon: <CalendarPlus className="w-4 h-4" />, run: () => openBlockModal({ dateKey: selDate }) },
      { label: "تعریف عادت جدید", hint: "", icon: <Flame className="w-4 h-4" />, run: () => openHabitModal("new") },
      { label: "تعریف پروژه جدید", hint: "", icon: <FolderPlus className="w-4 h-4" />, run: () => openProjectModal("new") },
      { label: "تغییر تم تاریک / روشن", hint: "", icon: <Contrast className="w-4 h-4" />, run: () => toggleTheme() },
      {
        label: "همگام‌سازی فوری با گوگل",
        hint: "",
        icon: <Cloud className="w-4 h-4" />,
        run: () => (googleProfile ? pullAndReconcile(false, true) : connectGoogleAccount()),
      },
      ...(Object.keys(ROUTE_META) as RouteId[]).map((r) => ({
        label: `رفتن به بخش «${ROUTE_META[r].title}»`,
        hint: "",
        icon: <Search className="w-4 h-4" />,
        run: () => setRoute(r),
      })),
      ...state.tasks.slice(0, 20).map((t) => ({
        label: `وظیفه: ${t.title}`,
        hint: "جزئیات",
        icon: <CheckCircle2 className="w-4 h-4" />,
        run: () => setInspectorTaskId(t.id),
      })),
    ];
    return q ? list.filter((i) => i.label.toLowerCase().includes(q)) : list.slice(0, 12);
  }, [cmdQuery, state.tasks, selDate, googleProfile, openTaskModal, openBlockModal, openHabitModal, openProjectModal, toggleTheme, setRoute, setInspectorTaskId]);

  useEffect(() => {
    if (cmdOpen) {
      setCmdQuery("");
      setCmdIdx(0);
    }
  }, [cmdOpen]);

  return (
    <>
      {/* Task Modal */}
      {taskModalDraft && (
        <ModalShell title="تعریف وظیفه جدید" icon={<Plus className="w-4 h-4" />} onClose={closeTaskModal}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!tTitle.trim()) return;
              addTask({
                title: tTitle.trim(),
                priority: tPrio,
                projectId: tProj || null,
                dueDate: tDue.trim() ? (normalizeDateKey(tDue) || tDue.trim()) : "",
                estimateMin: tEst,
                recurrence: tRec,
                tags: tTags.split(/[,،]/).map((x) => x.trim()).filter(Boolean),
                notes: tNotes.trim(),
                status: taskModalDraft.status || "todo",
              });
              addToast("وظیفه جدید ثبت شد.");
              closeTaskModal();
            }}
            className="flex flex-col gap-3"
          >
            <div>
              <label className="block text-xs font-bold text-ink-2 mb-1">عنوان وظیفه</label>
              <input
                autoFocus
                value={tTitle}
                onChange={(e) => setTTitle(e.target.value)}
                placeholder="مثال: طراحی معماری ماژول احراز هویت"
                className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs text-ink-1 focus:outline-none focus:border-accent"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-bold text-ink-2 mb-1">اولویت</label>
                <select
                  value={tPrio}
                  onChange={(e) => setTPrio(Number(e.target.value) as TaskPriority)}
                  className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs text-ink-1"
                >
                  {([1, 2, 3, 4] as TaskPriority[]).map((p) => (
                    <option key={p} value={p}>{PRIORITY_META[p].label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-ink-2 mb-1">پروژه</label>
                <select
                  value={tProj}
                  onChange={(e) => setTProj(e.target.value)}
                  className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs text-ink-1"
                >
                  <option value="">بدون پروژه</option>
                  {state.projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-bold text-ink-2 mb-1">سررسید (شمسی)</label>
                <input
                  dir="ltr"
                  value={tDue}
                  onChange={(e) => setTDue(e.target.value)}
                  className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs font-tnum text-ink-1"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-ink-2 mb-1">تخمین زمان</label>
                <select
                  value={tEst}
                  onChange={(e) => setTEst(Number(e.target.value))}
                  className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs text-ink-1"
                >
                  {[15, 30, 45, 60, 90, 120].map((m) => (
                    <option key={m} value={m}>{toFaDigits(m)} دقیقه</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-bold text-ink-2 mb-1">تکرار خودکار</label>
                <select
                  value={tRec}
                  onChange={(e) => setTRec(e.target.value as RecurrenceType)}
                  className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs text-ink-1"
                >
                  {(Object.keys(RECURRENCE_LABELS) as RecurrenceType[]).map((k) => (
                    <option key={k} value={k}>{RECURRENCE_LABELS[k]}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-ink-2 mb-1">برچسب‌ها (با ویرگول)</label>
                <input
                  value={tTags}
                  onChange={(e) => setTTags(e.target.value)}
                  placeholder="توسعه، فوری"
                  className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs text-ink-1"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold text-ink-2 mb-1">توضیحات</label>
              <textarea
                rows={2}
                value={tNotes}
                onChange={(e) => setTNotes(e.target.value)}
                placeholder="نکات تکمیلی..."
                className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs text-ink-1"
              />
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-line">
              <button type="button" onClick={closeTaskModal} className="px-3.5 py-2 rounded-xl text-xs text-ink-2 hover:text-ink-1">
                انصراف
              </button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold">
                ثبت وظیفه
              </button>
            </div>
          </form>
        </ModalShell>
      )}

      {/* Time Block Modal */}
      {blockModalDraft && (
        <ModalShell
          title={blockModalDraft.blockId ? "ویرایش بازه زمانی" : "ثبت بازه زمانی جدید"}
          icon={<CalendarPlus className="w-4 h-4" />}
          onClose={closeBlockModal}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!bTitle.trim() || !bStart || !bEnd) return;
              upsertBlock(blockModalDraft.dateKey, {
                id: blockModalDraft.blockId,
                title: bTitle.trim(),
                start: bStart,
                end: bEnd,
                type: bType,
                taskId: blockModalDraft.taskId ?? null,
              });
              closeBlockModal();
            }}
            className="flex flex-col gap-3"
          >
            <div>
              <label className="block text-xs font-bold text-ink-2 mb-1">عنوان فعالیت</label>
              <input
                autoFocus
                value={bTitle}
                onChange={(e) => setBTitle(e.target.value)}
                placeholder="مثال: توسعه هسته و بازبینی کدها"
                className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs text-ink-1 focus:outline-none focus:border-accent"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5" dir="ltr">
              <div>
                <label className="block text-xs font-bold text-ink-2 mb-1 text-right">ساعت شروع</label>
                <input
                  type="time"
                  value={bStart}
                  onChange={(e) => setBStart(e.target.value)}
                  className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs font-tnum text-ink-1"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-ink-2 mb-1 text-right">ساعت پایان</label>
                <input
                  type="time"
                  value={bEnd}
                  onChange={(e) => setBEnd(e.target.value)}
                  className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs font-tnum text-ink-1"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold text-ink-2 mb-1">دسته‌بندی</label>
              <select
                value={bType}
                onChange={(e) => setBType(e.target.value as BlockType)}
                className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs text-ink-1"
              >
                {(Object.keys(BLOCK_TYPES) as BlockType[]).map((k) => (
                  <option key={k} value={k}>{BLOCK_TYPES[k].label}</option>
                ))}
              </select>
            </div>
            <div className="flex items-center justify-between pt-3 border-t border-line">
              <div>
                {blockModalDraft.blockId && (
                  <button
                    type="button"
                    onClick={() => {
                      deleteBlock(blockModalDraft.dateKey, blockModalDraft.blockId!);
                      closeBlockModal();
                    }}
                    className="px-3 py-1.5 rounded-xl bg-danger-soft text-danger hover:bg-danger hover:text-white text-xs font-bold transition"
                  >
                    حذف بازه
                  </button>
                )}
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={closeBlockModal} className="px-3.5 py-2 rounded-xl text-xs text-ink-2">
                  انصراف
                </button>
                <button type="submit" className="px-4 py-2 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold">
                  {blockModalDraft.blockId ? "ذخیره تغییرات" : "ثبت بازه"}
                </button>
              </div>
            </div>
          </form>
        </ModalShell>
      )}

      {/* Habit Modal */}
      {habitModalOpen && (
        <ModalShell title={editingHabit ? "ویرایش عادت" : "تعریف عادت جدید"} icon={<Flame className="w-4 h-4" />} onClose={closeHabitModal}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!hTitle.trim()) return;
              upsertHabit({ id: editingHabit?.id, title: hTitle.trim(), frequency: hFreq, targetPerDay: hTarget, category: hCat, color: hColor });
              closeHabitModal();
            }}
            className="flex flex-col gap-3"
          >
            <div>
              <label className="block text-xs font-bold text-ink-2 mb-1">نام عادت</label>
              <input
                autoFocus
                value={hTitle}
                onChange={(e) => setHTitle(e.target.value)}
                placeholder="مثال: ۱ ساعت تمرین زبان انگلیسی"
                className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs text-ink-1 focus:outline-none focus:border-accent"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-bold text-ink-2 mb-1">تکرار</label>
                <select
                  value={hFreq}
                  onChange={(e) => setHFreq(e.target.value as HabitFrequency)}
                  className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs text-ink-1"
                >
                  <option value="daily">روزانه</option>
                  <option value="even">روزهای زوج</option>
                  <option value="odd">روزهای فرد</option>
                  <option value="weekly">هفتگی</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-ink-2 mb-1">هدف عددی روزانه</label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={hTarget}
                  onChange={(e) => setHTarget(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs font-tnum text-ink-1"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-bold text-ink-2 mb-1">دسته‌بندی</label>
                <input
                  value={hCat}
                  onChange={(e) => setHCat(e.target.value)}
                  className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs text-ink-1"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-ink-2 mb-1">رنگ شاخص</label>
                <select
                  value={hColor}
                  onChange={(e) => setHColor(e.target.value)}
                  className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs text-ink-1"
                >
                  {COLOR_SWATCHES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-line">
              <button type="button" onClick={closeHabitModal} className="px-3.5 py-2 text-xs text-ink-2">انصراف</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-accent text-accent-fg text-xs font-bold">{editingHabit ? "ذخیره تغییرات" : "ثبت عادت"}</button>
            </div>
          </form>
        </ModalShell>
      )}

      {/* Project Modal */}
      {projectModalEditId && (
        <ModalShell
          title={editingProject ? "ویرایش پروژه" : "تعریف پروژه جدید"}
          icon={<FolderPlus className="w-4 h-4" />}
          onClose={closeProjectModal}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!pTitle.trim()) return;
              upsertProject({
                id: editingProject?.id,
                title: pTitle.trim(),
                area: pArea.trim() || "عمومی",
                status: pStatus,
                deadline: pDeadline.trim() ? (normalizeDateKey(pDeadline) || pDeadline.trim()) : "",
                color: pColor,
                description: pDesc.trim(),
              });
              closeProjectModal();
            }}
            className="flex flex-col gap-3"
          >
            <div>
              <label className="block text-xs font-bold text-ink-2 mb-1">نام پروژه</label>
              <input
                autoFocus
                value={pTitle}
                onChange={(e) => setPTitle(e.target.value)}
                placeholder="مثال: راه‌اندازی نسخه ۳ وب‌اپ"
                className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs text-ink-1 focus:outline-none focus:border-accent"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-bold text-ink-2 mb-1">حوزه (Area)</label>
                <input
                  value={pArea}
                  onChange={(e) => setPArea(e.target.value)}
                  className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs text-ink-1"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-ink-2 mb-1">وضعیت</label>
                <select
                  value={pStatus}
                  onChange={(e) => setPStatus(e.target.value as ProjectStatus)}
                  className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs text-ink-1"
                >
                  <option value="active">فعال</option>
                  <option value="paused">متوقف</option>
                  <option value="completed">تکمیل‌شده</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-bold text-ink-2 mb-1">موعد تحویل (شمسی)</label>
                <input
                  dir="ltr"
                  value={pDeadline}
                  onChange={(e) => setPDeadline(e.target.value)}
                  placeholder="1405/12/20"
                  className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs font-tnum text-ink-1"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-ink-2 mb-1">رنگ پروژه</label>
                <select
                  value={pColor}
                  onChange={(e) => setPColor(e.target.value)}
                  className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs text-ink-1"
                >
                  {COLOR_SWATCHES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold text-ink-2 mb-1">توضیحات</label>
              <textarea
                rows={3}
                value={pDesc}
                onChange={(e) => setPDesc(e.target.value)}
                className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs text-ink-1"
              />
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-line">
              <button type="button" onClick={closeProjectModal} className="px-3.5 py-2 text-xs text-ink-2">انصراف</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-accent text-accent-fg text-xs font-bold">
                {editingProject ? "ذخیره تغییرات" : "ایجاد پروژه"}
              </button>
            </div>
          </form>
        </ModalShell>
      )}

      {/* Goal (OKR) Modal */}
      {goalModalOpen && (
        <ModalShell title={editingGoal ? "ویرایش هدف کلیدی (OKR)" : "تعریف هدف کلیدی (OKR)"} icon={<Flag className="w-4 h-4" />} onClose={closeGoalModal}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!gTitle.trim()) return;
              upsertGoal({ id: editingGoal?.id, title: gTitle.trim(), target: gTarget, current: gCurrent, unit: gUnit, quarter: gQuarter });
              closeGoalModal();
            }}
            className="flex flex-col gap-3"
          >
            <div>
              <label className="block text-xs font-bold text-ink-2 mb-1">عنوان هدف</label>
              <input
                autoFocus
                value={gTitle}
                onChange={(e) => setGTitle(e.target.value)}
                placeholder="مثال: ۶۰ ساعت مطالعه زبان انگلیسی"
                className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs text-ink-1"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-bold text-ink-2 mb-1">مقدار هدف</label>
                <input
                  type="number"
                  min={1}
                  value={gTarget}
                  onChange={(e) => setGTarget(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs font-tnum text-ink-1"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-ink-2 mb-1">واحد</label>
                <input
                  value={gUnit}
                  onChange={(e) => setGUnit(e.target.value)}
                  className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs text-ink-1"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold text-ink-2 mb-1">بازه زمانی</label>
              <input
                value={gQuarter}
                onChange={(e) => setGQuarter(e.target.value)}
                className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs text-ink-1"
              />
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-line">
              <button type="button" onClick={closeGoalModal} className="px-3.5 py-2 text-xs text-ink-2">انصراف</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-accent text-accent-fg text-xs font-bold">{editingGoal ? "ذخیره تغییرات" : "ثبت هدف"}</button>
            </div>
          </form>
        </ModalShell>
      )}

      {/* Evening Shutdown Modal */}
      {shutdownModalOpen && (
        <ModalShell title="جمع‌بندی پایان روز" icon={<MoonStar className="w-4 h-4" />} onClose={() => setShutdownModalOpen(false)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveDayJournal(selDate, { wins: sdWins.trim(), lessons: sdLessons.trim(), mood: sdMood, energy: sdEnergy });
              setShutdownModalOpen(false);
            }}
            className="flex flex-col gap-3"
          >
            <p className="text-xs text-ink-2">ثبت بازتاب روزانه برای {formatFull(selDate)}</p>
            <div>
              <label className="block text-xs font-bold text-ink-2 mb-1">مهم‌ترین دستاوردهای امروز</label>
              <textarea
                rows={3}
                value={sdWins}
                onChange={(e) => setSdWins(e.target.value)}
                placeholder="چه کارهایی امروز به خوبی پیش رفت؟"
                className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs text-ink-1"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-ink-2 mb-1">درس‌ها و بهبود برای فردا</label>
              <textarea
                rows={3}
                value={sdLessons}
                onChange={(e) => setSdLessons(e.target.value)}
                placeholder="فردا چه چیزی را بهتر انجام می‌دهم؟"
                className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs text-ink-1"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-ink-2 mb-1.5">حال روحی (۱ تا ۵)</label>
                <div className="flex gap-1.5">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setSdMood(n)}
                      className={clsx(
                        "w-8 h-8 rounded-lg border text-xs font-bold font-tnum transition",
                        sdMood === n
                          ? "bg-accent border-accent text-accent-fg"
                          : "bg-app border-line text-ink-2 hover:border-line-strong"
                      )}
                    >
                      {toFaDigits(n)}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-ink-2 mb-1.5">سطح انرژی (۱ تا ۵)</label>
                <div className="flex gap-1.5">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setSdEnergy(n)}
                      className={clsx(
                        "w-8 h-8 rounded-lg border text-xs font-bold font-tnum transition",
                        sdEnergy === n
                          ? "bg-ok border-ok text-white"
                          : "bg-app border-line text-ink-2 hover:border-line-strong"
                      )}
                    >
                      {toFaDigits(n)}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-line">
              <button type="button" onClick={() => setShutdownModalOpen(false)} className="px-3.5 py-2 text-xs text-ink-2">انصراف</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-accent text-accent-fg text-xs font-bold">ذخیره جمع‌بندی</button>
            </div>
          </form>
        </ModalShell>
      )}

      {/* Sync Conflict Modal */}
      {conflictRemote && (
        <ModalShell title="تضاد نسخه در همگام‌سازی ابری" icon={<AlertTriangle className="w-4 h-4 text-warn" />} onClose={() => setConflictRemote(null)}>
          <p className="text-xs text-ink-2 leading-relaxed mb-4">
            تغییرات جدیدی هم‌زمان در این دستگاه و دستگاه دیگر شما ثبت شده است. کدام روش را ترجیح می‌دهید؟
          </p>
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => {
                const rem = conflictRemote;
                setConflictRemote(null);
                resolveSyncConflict("merge", rem);
              }}
              className="w-full py-2.5 rounded-xl bg-accent text-accent-fg text-xs font-bold"
            >
              ادغام هوشمند هر دو دستگاه (پیشنهادی)
            </button>
            <button
              type="button"
              onClick={() => {
                const rem = conflictRemote;
                setConflictRemote(null);
                resolveSyncConflict("remote", rem);
              }}
              className="w-full py-2.5 rounded-xl bg-surface-2 border border-line text-ink-1 text-xs font-bold"
            >
              اعمال نسخه ذخیره شده در گوگل
            </button>
            <button
              type="button"
              onClick={() => {
                const rem = conflictRemote;
                setConflictRemote(null);
                resolveSyncConflict("local", rem);
              }}
              className="w-full py-2.5 rounded-xl bg-surface-2 border border-line text-ink-1 text-xs font-bold"
            >
              حفظ نسخه فعلی این دستگاه و بازنویسی ابر
            </button>
          </div>
        </ModalShell>
      )}

      {/* Timer Alarm Modal */}
      {timer.alarmModalOpen && (
        <ModalShell
          title={
            timer.alarmFinishedMode === "shortBreak" || timer.alarmFinishedMode === "longBreak"
              ? "زمان استراحت تمام شد"
              : "جلسه تمرکز با موفقیت کامل شد"
          }
          icon={<BellRing className="w-4 h-4 text-warn" />}
          onClose={() => dismissTimerAlarm(false)}
        >
          <p className="text-sm text-ink-2 leading-relaxed mb-5">
            {timer.alarmFinishedMode === "shortBreak" || timer.alarmFinishedMode === "longBreak"
              ? "آماده شروع بلوک تمرکز بعدی هستید؟"
              : timer.alarmDurationMin >= 1 ? `${toFaDigits(timer.alarmDurationMin)} دقیقه کار عمیق ثبت شد. چند دقیقه استراحت کنید.` : "زمان تایمر دلخواه شما به پایان رسید."}
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => dismissTimerAlarm(false)}
              className="px-3.5 py-2 rounded-xl bg-surface-2 border border-line text-xs font-bold text-ink-1"
            >
              فقط قطع صدا
            </button>
            <button
              type="button"
              onClick={() => dismissTimerAlarm(true)}
              className="px-4 py-2 rounded-xl bg-accent text-accent-fg text-xs font-bold"
            >
              {timer.alarmFinishedMode === "shortBreak" || timer.alarmFinishedMode === "longBreak"
                ? "قطع صدا و شروع تمرکز"
                : "قطع صدا و رفتن به استراحت"}
            </button>
          </div>
        </ModalShell>
      )}

      {/* Command Palette (Ctrl + K) */}
      {cmdOpen && (
        <div
          onClick={(e) => { if (e.target === e.currentTarget) setCmdOpen(false); }}
          className="fixed inset-0 z-[90] modal-overlay flex items-start justify-center pt-[10vh] p-4 animate-fade"
        >
          <div className="w-full max-w-lg rounded-3xl elevated-card overflow-hidden animate-pop">
            <div className="flex items-center gap-2.5 px-4 py-3 border-b border-line">
              <Search className="w-4 h-4 text-ink-3 shrink-0" />
              <input
                autoFocus
                value={cmdQuery}
                onChange={(e) => { setCmdQuery(e.target.value); setCmdIdx(0); }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") { e.preventDefault(); setCmdIdx((i) => Math.min(cmdItems.length - 1, i + 1)); }
                  else if (e.key === "ArrowUp") { e.preventDefault(); setCmdIdx((i) => Math.max(0, i - 1)); }
                  else if (e.key === "Enter" && cmdItems[cmdIdx]) {
                    e.preventDefault();
                    setCmdOpen(false);
                    cmdItems[cmdIdx].run();
                  }
                }}
                placeholder="جستجو در وظایف، بخش‌ها یا اجرای دستور..."
                className="flex-1 bg-transparent text-sm text-ink-1 placeholder:text-ink-3 focus:outline-none"
              />
              <kbd className="font-tnum text-[10px] px-1.5 py-0.5 rounded bg-surface-2 border border-line text-ink-3">ESC</kbd>
            </div>
            <div className="max-h-80 overflow-y-auto p-2 flex flex-col gap-0.5">
              {cmdItems.length ? (
                cmdItems.map((it, idx) => (
                  <button
                    key={`${it.label}-${idx}`}
                    type="button"
                    onClick={() => { setCmdOpen(false); it.run(); }}
                    className={clsx(
                      "w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs text-right transition",
                      idx === cmdIdx ? "bg-accent-soft text-accent font-bold" : "text-ink-1 hover:bg-surface-2"
                    )}
                  >
                    <span className="flex items-center gap-2 truncate">
                      {it.icon}
                      <span className="truncate">{it.label}</span>
                    </span>
                    {it.hint && (
                      <kbd className="font-tnum text-[10px] px-1.5 py-0.5 rounded bg-surface-2 border border-line text-ink-3">
                        {it.hint}
                      </kbd>
                    )}
                  </button>
                ))
              ) : (
                <div className="py-6 text-center text-xs text-ink-3">نتیجه‌ای یافت نشد.</div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
