import React, { useState } from "react";
import { Calendar, Play, Trash2, X } from "lucide-react";
import type { RecurrenceType, TaskPriority, TaskStatus } from "../../types/planner";
import { PRIORITY_META, RECURRENCE_LABELS, STATUS_META } from "../../lib/constants";
import { addDays, normalizeDateKey, todayKey, toFaDigits } from "../../lib/jalali";
import { usePlannerStore } from "../../store/usePlannerStore";

export const TaskInspectorDrawer: React.FC = () => {
  const taskId = usePlannerStore((s) => s.inspectorTaskId);
  const setInspectorTaskId = usePlannerStore((s) => s.setInspectorTaskId);
  const tasks = usePlannerStore((s) => s.data.tasks);
  const projects = usePlannerStore((s) => s.data.projects);
  const updateTask = usePlannerStore((s) => s.updateTask);
  const deleteTask = usePlannerStore((s) => s.deleteTask);
  const addSubtask = usePlannerStore((s) => s.addSubtask);
  const toggleSubtask = usePlannerStore((s) => s.toggleSubtask);
  const deleteSubtask = usePlannerStore((s) => s.deleteSubtask);
  const addTaskTag = usePlannerStore((s) => s.addTaskTag);
  const removeTaskTag = usePlannerStore((s) => s.removeTaskTag);
  const openBlockModal = usePlannerStore((s) => s.openBlockModal);
  const startFocusWithTask = usePlannerStore((s) => s.startFocusWithTask);

  const [subInput, setSubInput] = useState("");
  const [tagInput, setTagInput] = useState("");

  const task = taskId ? tasks.find((t) => t.id === taskId) : null;
  if (!task) return null;

  const subTotal = task.subtasks.length;
  const subDone = task.subtasks.filter((s) => s.done).length;
  const subPct = subTotal ? Math.round((subDone / subTotal) * 100) : 0;

  return (
    <>
      <div
        onClick={() => setInspectorTaskId(null)}
        className="fixed inset-0 z-[60] modal-overlay animate-fade"
      />
      <aside
        aria-label="جزئیات وظیفه"
        className="fixed inset-y-0 left-0 z-[65] w-[440px] max-w-[94vw] elevated-card border-r border-line flex flex-col animate-drawer"
      >
        <div className="px-5 py-4 border-b border-line flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-ink-1">جزئیات وظیفه</h2>
          <button
            type="button"
            onClick={() => setInspectorTaskId(null)}
            className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-ink-2 hover:bg-surface-2 hover:text-ink-1"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 flex flex-col gap-4">
          <div>
            <label className="block text-xs font-bold text-ink-2 mb-1.5">عنوان وظیفه</label>
            <input
              value={task.title}
              onChange={(e) => updateTask(task.id, { title: e.target.value })}
              className="w-full rounded-xl bg-app border border-line px-3 py-2 text-sm text-ink-1 focus:outline-none focus:border-accent"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-ink-2 mb-1.5">وضعیت</label>
              <select
                value={task.status}
                onChange={(e) => updateTask(task.id, { status: e.target.value as TaskStatus })}
                className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs text-ink-1 focus:outline-none focus:border-accent"
              >
                {(Object.keys(STATUS_META) as TaskStatus[]).map((k) => (
                  <option key={k} value={k}>{STATUS_META[k].label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-ink-2 mb-1.5">اولویت</label>
              <select
                value={task.priority}
                onChange={(e) => updateTask(task.id, { priority: Number(e.target.value) as TaskPriority })}
                className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs text-ink-1 focus:outline-none focus:border-accent"
              >
                {([1, 2, 3, 4] as TaskPriority[]).map((p) => (
                  <option key={p} value={p}>{PRIORITY_META[p].label}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-ink-2 mb-1.5">پروژه</label>
              <select
                value={task.projectId || ""}
                onChange={(e) => updateTask(task.id, { projectId: e.target.value || null })}
                className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs text-ink-1 focus:outline-none focus:border-accent"
              >
                <option value="">بدون پروژه</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>{p.title}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-ink-2 mb-1.5">تخمین زمان</label>
              <select
                value={task.estimateMin}
                onChange={(e) => updateTask(task.id, { estimateMin: Number(e.target.value) })}
                className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs text-ink-1 focus:outline-none focus:border-accent"
              >
                {[15, 30, 45, 60, 90, 120, 180].map((m) => (
                  <option key={m} value={m}>{toFaDigits(m)} دقیقه</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-ink-2 mb-1.5">سررسید (شمسی)</label>
              <input
                dir="ltr"
                value={task.dueDate}
                placeholder="1405/10/05"
                onChange={(e) => updateTask(task.id, { dueDate: e.target.value })}
                onBlur={(e) => {
                  const raw = e.target.value.trim();
                  if (!raw) return updateTask(task.id, { dueDate: "" });
                  const norm = normalizeDateKey(raw);
                  if (norm) updateTask(task.id, { dueDate: norm });
                }}
                className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs font-tnum text-ink-1 focus:outline-none focus:border-accent"
              />
              <div className="flex gap-1.5 mt-1.5">
                <button
                  type="button"
                  onClick={() => updateTask(task.id, { dueDate: todayKey() })}
                  className="px-2 py-1 rounded-lg bg-surface-2 border border-line text-[11px] text-ink-2 hover:text-ink-1"
                >
                  امروز
                </button>
                <button
                  type="button"
                  onClick={() => updateTask(task.id, { dueDate: addDays(todayKey(), 1) })}
                  className="px-2 py-1 rounded-lg bg-surface-2 border border-line text-[11px] text-ink-2 hover:text-ink-1"
                >
                  فردا
                </button>
                <button
                  type="button"
                  onClick={() => updateTask(task.id, { dueDate: "" })}
                  className="px-2 py-1 rounded-lg text-[11px] text-ink-3 hover:text-ink-1"
                >
                  حذف
                </button>
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold text-ink-2 mb-1.5">تکرار خودکار</label>
              <select
                value={task.recurrence}
                onChange={(e) => updateTask(task.id, { recurrence: e.target.value as RecurrenceType })}
                className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs text-ink-1 focus:outline-none focus:border-accent"
              >
                {(Object.keys(RECURRENCE_LABELS) as RecurrenceType[]).map((k) => (
                  <option key={k} value={k}>{RECURRENCE_LABELS[k]}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Subtasks */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-bold text-ink-2">زیرکارها (چک‌لیست)</label>
              {subTotal > 0 && <span className="text-xs text-ink-3 font-tnum">{toFaDigits(subPct)}%</span>}
            </div>
            {subTotal > 0 && (
              <div className="h-1.5 rounded-full bg-surface-2 overflow-hidden mb-2">
                <div className="h-full bg-ok transition-all" style={{ width: `${subPct}%` }} />
              </div>
            )}
            <div className="flex flex-col gap-1.5 mb-2">
              {task.subtasks.map((st) => (
                <div
                  key={st.id}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-app border border-line"
                >
                  <label className="flex items-center gap-2 text-xs flex-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={st.done}
                      onChange={() => toggleSubtask(task.id, st.id)}
                      className="accent-emerald-500"
                    />
                    <span className={st.done ? "line-through text-ink-3" : "text-ink-1"}>{st.title}</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => deleteSubtask(task.id, st.id)}
                    className="text-ink-3 hover:text-danger"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!subInput.trim()) return;
                addSubtask(task.id, subInput);
                setSubInput("");
              }}
              className="flex gap-2"
            >
              <input
                value={subInput}
                onChange={(e) => setSubInput(e.target.value)}
                placeholder="افزودن زیرکار جدید..."
                className="flex-1 rounded-xl bg-app border border-line px-3 py-1.5 text-xs text-ink-1 focus:outline-none focus:border-accent"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-xl bg-surface-2 border border-line text-xs font-bold text-ink-1 hover:bg-elevated"
              >
                افزودن
              </button>
            </form>
          </div>

          {/* Tags */}
          <div>
            <label className="block text-xs font-bold text-ink-2 mb-1.5">برچسب‌ها</label>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {task.tags.map((tg) => (
                <span
                  key={tg}
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-accent-soft text-accent text-xs font-bold"
                >
                  #{tg}
                  <button type="button" onClick={() => removeTaskTag(task.id, tg)}>
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!tagInput.trim()) return;
                addTaskTag(task.id, tagInput);
                setTagInput("");
              }}
              className="flex gap-2"
            >
              <input
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                placeholder="نام برچسب (مثلاً: توسعه، فوری)..."
                className="flex-1 rounded-xl bg-app border border-line px-3 py-1.5 text-xs text-ink-1 focus:outline-none focus:border-accent"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-xl bg-surface-2 border border-line text-xs font-bold text-ink-1 hover:bg-elevated"
              >
                افزودن
              </button>
            </form>
          </div>

          {/* Notes */}
          <div>
            <label className="block text-xs font-bold text-ink-2 mb-1.5">توضیحات و یادداشت‌های مرتبط</label>
            <textarea
              rows={4}
              value={task.notes}
              onChange={(e) => updateTask(task.id, { notes: e.target.value })}
              placeholder="جزئیات، لینک‌ها یا نکات کلیدی..."
              className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs leading-relaxed text-ink-1 focus:outline-none focus:border-accent resize-y"
            />
          </div>

          <div className="pt-3 border-t border-line flex items-center justify-between text-xs text-ink-3">
            <span>پومودوروهای ثبت‌شده: <strong className="text-ink-1 font-tnum">{toFaDigits(task.pomodoros)}</strong></span>
            <span>زمان تمرکز: <strong className="text-ink-1 font-tnum">{toFaDigits(task.spentMin)} دقیقه</strong></span>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-line flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => deleteTask(task.id)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-danger-soft text-danger hover:bg-danger hover:text-white text-xs font-bold transition"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>حذف</span>
          </button>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                setInspectorTaskId(null);
                openBlockModal({
                  dateKey: task.dueDate || todayKey(),
                  taskId: task.id,
                  title: task.title,
                  estimateMin: task.estimateMin || 45,
                });
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-surface-2 border border-line text-ink-1 hover:bg-elevated text-xs font-bold"
            >
              <Calendar className="w-3.5 h-3.5" />
              <span>زمان‌بندی</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setInspectorTaskId(null);
                startFocusWithTask(task.id);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-accent text-accent-fg hover:bg-accent-hover text-xs font-bold"
            >
              <Play className="w-3.5 h-3.5" />
              <span>شروع تمرکز</span>
            </button>
          </div>
        </div>
      </aside>
    </>
  );
};
