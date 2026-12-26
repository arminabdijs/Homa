import React, { useMemo, useState } from "react";
import { Calendar, Check, Clock, Grid2x2, Inbox, Kanban, List, Play, Plus, Repeat, Search, Trash2 } from "lucide-react";
import clsx from "clsx";
import type { Task, TaskPriority, TaskStatus } from "../types/planner";
import { PRIORITY_META, RECURRENCE_LABELS, STATUS_META } from "../lib/constants";
import { diffDays, formatShort, todayKey, toFaDigits } from "../lib/jalali";
import { usePlannerStore } from "../store/usePlannerStore";

type Scope = "all" | "inbox" | "today" | "upcoming" | "done";
type Layout = "list" | "kanban" | "matrix";

export const TasksView: React.FC = () => {
  const tasks = usePlannerStore((s) => s.data.tasks);
  const projects = usePlannerStore((s) => s.data.projects);
  const toggleTaskDone = usePlannerStore((s) => s.toggleTaskDone);
  const updateTask = usePlannerStore((s) => s.updateTask);
  const deleteTask = usePlannerStore((s) => s.deleteTask);
  const setInspectorTaskId = usePlannerStore((s) => s.setInspectorTaskId);
  const openTaskModal = usePlannerStore((s) => s.openTaskModal);
  const startFocusWithTask = usePlannerStore((s) => s.startFocusWithTask);

  const [scope, setScope] = useState<Scope>("all");
  const [layout, setLayout] = useState<Layout>("list");
  const [search, setSearch] = useState("");
  const projectId = usePlannerStore((s) => s.tasksProjectFilter);
  const setProjectId = usePlannerStore((s) => s.setTasksProjectFilter);
  const [dragTarget, setDragTarget] = useState<string | null>(null);

  const today = usePlannerStore((s) => s.currentTodayKey) || todayKey();
  const projectsMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((t) => {
      if (scope === "inbox" && (t.dueDate || t.status === "done")) return false;
      if (scope === "today" && t.dueDate !== today) return false;
      if (scope === "upcoming") {
        if (t.status === "done" || !t.dueDate) return false;
        const d = diffDays(t.dueDate, today);
        if (d < 0 || d > 7) return false;
      }
      if (scope === "done" && t.status !== "done") return false;
      if (scope === "all" && t.status === "done" && layout === "matrix") return false;
      if (projectId && t.projectId !== projectId) return false;
      if (q && !`${t.title} ${t.notes} ${t.tags.join(" ")}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [tasks, scope, layout, search, projectId, today]);

  const counts = {
    all: tasks.length,
    inbox: tasks.filter((t) => !t.dueDate && t.status !== "done").length,
    today: tasks.filter((t) => t.dueDate === today).length,
    done: tasks.filter((t) => t.status === "done").length,
  };

  const renderCard = (t: Task) => {
    const proj = t.projectId ? projectsMap.get(t.projectId) : null;
    const pMeta = PRIORITY_META[t.priority];
    const subTotal = t.subtasks.length;
    const subDone = t.subtasks.filter((s) => s.done).length;

    return (
      <div
        key={t.id}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData("text/sb-task-id", t.id);
          e.dataTransfer.effectAllowed = "move";
        }}
        onClick={() => setInspectorTaskId(t.id)}
        className={clsx(
          "group flex items-start gap-2.5 p-3 rounded-xl bg-app border border-line hover:border-line-strong hover:bg-surface-2/60 cursor-pointer transition",
          t.status === "done" && "opacity-60"
        )}
      >
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); toggleTaskDone(t.id); }}
          className={clsx(
            "mt-0.5 w-5 h-5 rounded-md border-2 inline-flex items-center justify-center shrink-0 transition",
            t.status === "done" ? "bg-ok border-ok text-white" : pMeta.checkBorder
          )}
        >
          {t.status === "done" && <Check className="w-3.5 h-3.5" />}
        </button>

        <div className="flex-1 min-w-0">
          <div className={clsx("text-[13px] text-ink-1 leading-snug", t.status === "done" && "line-through text-ink-3")}>
            {t.title}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 mt-1.5 text-[11px] text-ink-3">
            <span className={clsx("px-2 py-0.5 rounded-full font-bold", pMeta.chip)}>{pMeta.label}</span>
            {proj && (
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: proj.color }} />
                <span>{proj.title}</span>
              </span>
            )}
            {t.dueDate && (
              <span className="inline-flex items-center gap-1 font-tnum">
                <Calendar className="w-3 h-3" />
                {formatShort(t.dueDate)}
              </span>
            )}
            {t.recurrence !== "none" && (
              <span className="inline-flex items-center gap-1">
                <Repeat className="w-3 h-3" />
                {RECURRENCE_LABELS[t.recurrence]}
              </span>
            )}
            {t.estimateMin > 0 && (
              <span className="inline-flex items-center gap-1 font-tnum">
                <Clock className="w-3 h-3" />
                {toFaDigits(t.estimateMin)}د
              </span>
            )}
            {subTotal > 0 && (
              <span className="font-tnum">{toFaDigits(subDone)}/{toFaDigits(subTotal)}</span>
            )}
          </div>
        </div>

        <div
          onClick={(e) => e.stopPropagation()}
          className="flex items-center gap-0.5 lg:opacity-0 lg:group-hover:opacity-100 transition"
        >
          <button
            type="button"
            title="شروع تمرکز"
            onClick={() => startFocusWithTask(t.id)}
            className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-ink-2 hover:bg-surface-2 hover:text-accent"
          >
            <Play className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="حذف"
            onClick={() => deleteTask(t.id)}
            className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-ink-2 hover:bg-surface-2 hover:text-danger"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="max-w-[1380px] mx-auto flex flex-col gap-4">
      {/* Scope Tabs + Layout Switcher */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="inline-flex items-center bg-surface-2 border border-line rounded-xl p-1 gap-0.5 flex-wrap">
          {(
            [
              ["all", `همه (${toFaDigits(counts.all)})`],
              ["inbox", `صندوق ورودی (${toFaDigits(counts.inbox)})`],
              ["today", `امروز (${toFaDigits(counts.today)})`],
              ["upcoming", "۷ روز آینده"],
              ["done", "تکمیل‌شده"],
            ] as Array<[Scope, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setScope(id)}
              className={clsx(
                "px-3 py-1.5 rounded-lg text-xs transition font-tnum",
                scope === id ? "bg-surface text-ink-1 font-bold shadow-xs" : "text-ink-2 hover:text-ink-1"
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex items-center bg-surface-2 border border-line rounded-xl p-1 gap-0.5">
            {(
              [
                ["list", "لیست", List],
                ["kanban", "کانبان", Kanban],
                ["matrix", "آیزنهاور", Grid2x2],
              ] as Array<[Layout, string, React.FC<{ className?: string }>]>
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setLayout(id)}
                className={clsx(
                  "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs transition",
                  layout === id ? "bg-surface text-ink-1 font-bold shadow-xs" : "text-ink-2 hover:text-ink-1"
                )}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => openTaskModal()}
            className="inline-flex items-center gap-1 h-9 px-3.5 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold transition"
          >
            <Plus className="w-4 h-4" />
            <span>وظیفه جدید</span>
          </button>
        </div>
      </div>

      {/* Search & Project Filter */}
      <div className="flex items-center gap-2.5 flex-wrap">
        <div className="relative flex-1 min-w-[220px] max-w-xs">
          <Search className="w-4 h-4 text-ink-3 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="جستجو در عنوان، توضیحات یا برچسب..."
            className="w-full h-10 rounded-xl bg-surface border border-line pr-9 pl-3 text-xs text-ink-1 placeholder:text-ink-3 focus:outline-none focus:border-accent"
          />
        </div>
        <select
          value={projectId}
          onChange={(e) => setProjectId(e.target.value)}
          className="h-10 min-w-[180px] rounded-xl bg-surface border border-line pr-3.5 pl-9 text-xs text-ink-1 focus:outline-none focus:border-accent"
        >
          <option value="">همه پروژه‌ها</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
        </select>
      </div>

      {/* Content */}
      {layout === "list" && (
        <div className="rounded-2xl surface-card p-4">
          {filtered.length ? (
            <div className="flex flex-col gap-2">
              {[...filtered]
                .sort((a, b) => Number(a.status === "done") - Number(b.status === "done") || a.priority - b.priority)
                .map(renderCard)}
            </div>
          ) : (
            <div className="py-12 text-center text-ink-3 flex flex-col items-center gap-2">
              <Inbox className="w-8 h-8 opacity-45" />
              <div className="text-xs">موردی با این فیلتر یافت نشد.</div>
            </div>
          )}
        </div>
      )}

      {layout === "kanban" && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
          {(["todo", "doing", "review", "done"] as TaskStatus[]).map((st) => {
            const colItems = filtered.filter((t) => t.status === st);
            const meta = STATUS_META[st];
            return (
              <div
                key={st}
                onDragOver={(e) => { e.preventDefault(); setDragTarget(`col-${st}`); }}
                onDragLeave={() => setDragTarget(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragTarget(null);
                  const id = e.dataTransfer.getData("text/sb-task-id");
                  if (id) updateTask(id, { status: st });
                }}
                className={clsx(
                  "rounded-2xl bg-surface border p-3.5 min-h-[460px] flex flex-col gap-2.5 transition",
                  dragTarget === `col-${st}` ? "border-accent bg-accent-soft" : "border-line"
                )}
              >
                <div className="flex items-center justify-between pb-2 border-b border-line">
                  <div className="flex items-center gap-2 text-xs font-bold text-ink-1">
                    <span className={clsx("w-2 h-2 rounded-full", meta.dot)} />
                    <span>{meta.label}</span>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-surface-2 text-[11px] font-bold font-tnum text-ink-2">
                    {toFaDigits(colItems.length)}
                  </span>
                </div>
                <div className="flex-1 flex flex-col gap-2">
                  {colItems.map(renderCard)}
                </div>
                <button
                  type="button"
                  onClick={() => openTaskModal({ status: st })}
                  className="w-full py-1.5 rounded-xl text-xs text-ink-2 hover:bg-surface-2 hover:text-ink-1 inline-flex items-center justify-center gap-1 transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>افزودن کارت</span>
                </button>
              </div>
            );
          })}
        </div>
      )}

      {layout === "matrix" && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {(
            [
              [1, "فوری و مهم — همین الان انجام بده", "bg-danger-soft text-danger"],
              [2, "مهم و غیرفوری — زمان‌بندی کن", "bg-warn-soft text-warn"],
              [3, "فوری و کمتر مهم — ساده یا واگذار کن", "bg-accent-soft text-accent"],
              [4, "جزئی — در وقت آزاد یا حذف", "bg-surface-2 text-ink-2"],
            ] as Array<[TaskPriority, string, string]>
          ).map(([prio, title, badgeCls]) => {
            const items = filtered.filter((t) => t.priority === prio && t.status !== "done");
            return (
              <div
                key={prio}
                onDragOver={(e) => { e.preventDefault(); setDragTarget(`mat-${prio}`); }}
                onDragLeave={() => setDragTarget(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragTarget(null);
                  const id = e.dataTransfer.getData("text/sb-task-id");
                  if (id) updateTask(id, { priority: prio });
                }}
                className={clsx(
                  "rounded-2xl bg-surface border p-4 min-h-[260px] flex flex-col gap-3 transition",
                  dragTarget === `mat-${prio}` ? "border-accent" : "border-line"
                )}
              >
                <div className="flex items-center justify-between pb-2 border-b border-line">
                  <span className={clsx("px-2.5 py-0.5 rounded-full text-xs font-bold", badgeCls)}>{title}</span>
                  <span className="text-xs text-ink-3 font-tnum">{toFaDigits(items.length)}</span>
                </div>
                <div className="flex flex-col gap-2">
                  {items.length ? (
                    items.map(renderCard)
                  ) : (
                    <div className="py-8 text-center text-xs text-ink-3">کارها را برای تغییر اولویت اینجا بکشید</div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
