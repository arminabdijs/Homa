import React, { useState } from "react";
import { Flag, FolderOpen, FolderPlus, Pencil, Trash2, X } from "lucide-react";
import clsx from "clsx";
import type { ProjectStatus } from "../types/planner";
import { PROJECT_STATUS_META } from "../lib/constants";
import { formatShort, toFaDigits } from "../lib/jalali";
import { usePlannerStore } from "../store/usePlannerStore";

export const ProjectsView: React.FC = () => {
  const data = usePlannerStore((s) => s.data);
  const openProjectModal = usePlannerStore((s) => s.openProjectModal);
  const deleteProject = usePlannerStore((s) => s.deleteProject);
  const addMilestone = usePlannerStore((s) => s.addMilestone);
  const toggleMilestone = usePlannerStore((s) => s.toggleMilestone);
  const deleteMilestone = usePlannerStore((s) => s.deleteMilestone);
  const openGoalModal = usePlannerStore((s) => s.openGoalModal);
  const stepGoal = usePlannerStore((s) => s.stepGoal);
  const deleteGoal = usePlannerStore((s) => s.deleteGoal);
  const openProjectTasks = usePlannerStore((s) => s.openProjectTasks);

  const [filter, setFilter] = useState<"all" | ProjectStatus>("all");
  const [msInputs, setMsInputs] = useState<Record<string, string>>({});

  const filtered = data.projects.filter((p) => filter === "all" || p.status === filter);

  return (
    <div className="max-w-[1380px] mx-auto flex flex-col gap-5">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="inline-flex items-center bg-surface-2 border border-line rounded-xl p-1 gap-0.5">
          {(
            [
              ["all", "همه"],
              ["active", "فعال"],
              ["paused", "متوقف"],
              ["completed", "تکمیل‌شده"],
            ] as Array<["all" | ProjectStatus, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              className={clsx(
                "px-3 py-1.5 rounded-lg text-xs transition",
                filter === id ? "bg-surface text-ink-1 font-bold shadow-xs" : "text-ink-2 hover:text-ink-1"
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => openGoalModal("new")}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-surface-2 border border-line text-xs font-bold text-ink-1 hover:bg-elevated"
          >
            <Flag className="w-3.5 h-3.5 text-warn" />
            <span>هدف کلیدی جدید (OKR)</span>
          </button>
          <button
            type="button"
            onClick={() => openProjectModal("new")}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>پروژه جدید</span>
          </button>
        </div>
      </div>

      {/* OKR Goals */}
      <div className="rounded-2xl surface-card p-4">
        <div className="mb-3">
          <h2 className="flex items-center gap-2 text-sm font-bold text-ink-1">
            <Flag className="w-4 h-4 text-warn" />
            <span>اهداف کلیدی و قابل اندازه‌گیری (OKR)</span>
          </h2>
          <p className="text-[11.5px] text-ink-3 mt-0.5">پیگیری پیشرفت عددی اهداف فصلی و ماهانه</p>
        </div>
        {data.goals.length ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {data.goals.map((g) => {
              const pct = g.target > 0 ? Math.min(100, Math.round((g.current / g.target) * 100)) : 0;
              return (
                <div key={g.id} className="rounded-xl bg-app border border-line p-3.5 flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-ink-1 truncate">{g.title}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        title="ویرایش هدف"
                        onClick={() => openGoalModal(g.id)}
                        className="text-ink-3 hover:text-ink-1"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        title="حذف هدف"
                        onClick={() => deleteGoal(g.id)}
                        className="text-ink-3 hover:text-danger"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-ink-2">
                    <span>{g.quarter}</span>
                    <span className="font-bold font-tnum text-ink-1">
                      {toFaDigits(g.current)} / {toFaDigits(g.target)} {g.unit} ({toFaDigits(pct)}%)
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-surface-2 overflow-hidden">
                    <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, backgroundColor: g.color }} />
                  </div>
                  <div className="flex items-center justify-between pt-1">
                    <div className="flex gap-1">
                      {[-1, 1, 5].map((delta) => (
                        <button
                          key={delta}
                          type="button"
                          onClick={() => stepGoal(g.id, delta)}
                          className="h-7 px-2.5 rounded-lg bg-surface-2 border border-line text-xs font-bold font-tnum text-ink-1 hover:bg-elevated"
                        >
                          {delta > 0 ? `+${delta}` : delta}
                        </button>
                      ))}
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-surface-2 text-[11px] text-ink-2 font-bold">
                      {pct >= 100 ? "محقق شد" : "در مسیر"}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="text-xs text-ink-3">هنوز هدف عددی ثبت نشده است.</div>
        )}
      </div>

      {/* Projects Grid */}
      {filtered.length ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((p) => {
            const pTasks = data.tasks.filter((t) => t.projectId === p.id);
            const doneTasks = pTasks.filter((t) => t.status === "done").length;
            const pct = pTasks.length ? Math.round((doneTasks / pTasks.length) * 100) : 0;
            const stMeta = PROJECT_STATUS_META[p.status];
            return (
              <div
                key={p.id}
                style={{ borderTopColor: p.color }}
                className="rounded-2xl surface-card border-t-[3px] p-4 flex flex-col gap-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: p.color }} />
                    <h3 className="text-sm font-bold text-ink-1 truncate">{p.title}</h3>
                  </div>
                  <span className={clsx("px-2 py-0.5 rounded-full text-[11px] font-bold shrink-0", stMeta.chip)}>
                    {stMeta.label}
                  </span>
                </div>

                {p.description && <p className="text-xs text-ink-2 leading-relaxed">{p.description}</p>}

                <div className="flex items-center justify-between text-[11px] text-ink-3">
                  <span>حوزه: <strong className="text-ink-2">{p.area}</strong></span>
                  {p.deadline && <span className="font-tnum">موعد: {formatShort(p.deadline)}</span>}
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="text-ink-2">پیشرفت وظایف</span>
                    <span className="font-bold font-tnum text-ink-1">
                      {toFaDigits(doneTasks)} / {toFaDigits(pTasks.length)} ({toFaDigits(pct)}%)
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-surface-2 overflow-hidden">
                    <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, backgroundColor: p.color }} />
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <div className="text-[11px] text-ink-3">نقاط عطف (Milestones)</div>
                  {p.milestones.map((m) => (
                    <div key={m.id} className="group flex items-center justify-between gap-2 py-0.5">
                      <label className="flex items-center gap-2 text-xs cursor-pointer min-w-0 flex-1">
                        <input
                          type="checkbox"
                          checked={m.done}
                          onChange={() => toggleMilestone(p.id, m.id)}
                          className="accent-emerald-500 shrink-0"
                        />
                        <span className={clsx("truncate", m.done ? "line-through text-ink-3" : "text-ink-1")}>{m.title}</span>
                      </label>
                      <button
                        type="button"
                        title="حذف نقطه عطف"
                        onClick={() => deleteMilestone(p.id, m.id)}
                        className="text-ink-3 hover:text-danger lg:opacity-0 lg:group-hover:opacity-100 transition"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const val = msInputs[p.id] || "";
                      if (!val.trim()) return;
                      addMilestone(p.id, val);
                      setMsInputs((prev) => ({ ...prev, [p.id]: "" }));
                    }}
                    className="mt-1"
                  >
                    <input
                      value={msInputs[p.id] || ""}
                      onChange={(e) => setMsInputs((prev) => ({ ...prev, [p.id]: e.target.value }))}
                      placeholder="+ افزودن نقطه عطف و Enter..."
                      className="w-full rounded-lg bg-app border border-line px-2.5 py-1 text-xs text-ink-1 focus:outline-none focus:border-accent"
                    />
                  </form>
                </div>

                <div className="mt-auto pt-3 border-t border-line flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => openProjectTasks(p.id)}
                    className="h-7 px-3 rounded-lg bg-surface-2 border border-line text-xs font-bold text-ink-1 hover:bg-elevated"
                  >
                    مشاهده وظایف
                  </button>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openProjectModal(p.id)}
                      className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-ink-2 hover:bg-surface-2"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteProject(p.id)}
                      className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-danger hover:bg-danger-soft"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-2xl surface-card py-12 text-center text-ink-3 flex flex-col items-center gap-2">
          <FolderOpen className="w-8 h-8 opacity-45" />
          <div className="text-xs">پروژه‌ای در این بخش وجود ندارد.</div>
        </div>
      )}
    </div>
  );
};
