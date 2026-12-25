import React, { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, Circle } from "lucide-react";
import clsx from "clsx";
import type { TimeBlock } from "../../types/planner";
import { BLOCK_TYPES } from "../../lib/constants";
import { getTehranNowParts, minutesToTime, pad2, parseTimeToMinutes, todayKey, toFaDigits } from "../../lib/jalali";
import { usePlannerStore } from "../../store/usePlannerStore";

interface Props {
  dateKey: string;
  blocks: TimeBlock[];
  heightClass?: string;
}

const HOUR_H = 64;
const SNAP_MIN = 15;

interface LaidOutBlock {
  block: TimeBlock;
  startMin: number;
  endMin: number;
  col: number;
  totalCols: number;
}

function layoutOverlappingBlocks(blocks: TimeBlock[]): LaidOutBlock[] {
  const items = blocks
    .map((block) => {
      const startMin = parseTimeToMinutes(block.start);
      let endMin = parseTimeToMinutes(block.end);
      if (endMin <= startMin) endMin = Math.min(24 * 60, startMin + 30);
      return { block, startMin, endMin };
    })
    .sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);

  const result: LaidOutBlock[] = [];
  let cluster: typeof items = [];
  let clusterMaxEnd = -1;

  const flushCluster = () => {
    if (!cluster.length) return;
    const colEnds: number[] = [];
    const placed: Array<{ item: (typeof items)[number]; col: number }> = [];

    for (const item of cluster) {
      let assigned = -1;
      for (let c = 0; c < colEnds.length; c++) {
        if (colEnds[c] <= item.startMin) {
          assigned = c;
          colEnds[c] = item.endMin;
          break;
        }
      }
      if (assigned === -1) {
        assigned = colEnds.length;
        colEnds.push(item.endMin);
      }
      placed.push({ item, col: assigned });
    }

    const totalCols = Math.max(1, colEnds.length);
    for (const p of placed) {
      result.push({
        block: p.item.block,
        startMin: p.item.startMin,
        endMin: p.item.endMin,
        col: p.col,
        totalCols,
      });
    }
    cluster = [];
    clusterMaxEnd = -1;
  };

  for (const item of items) {
    if (cluster.length > 0 && item.startMin >= clusterMaxEnd) {
      flushCluster();
    }
    cluster.push(item);
    clusterMaxEnd = Math.max(clusterMaxEnd, item.endMin);
  }
  flushCluster();
  return result;
}

function snapMinutes(rawMin: number): number {
  return Math.max(0, Math.min(24 * 60, Math.round(rawMin / SNAP_MIN) * SNAP_MIN));
}

export const TimelineCanvas: React.FC<Props> = ({ dateKey, blocks, heightClass = "h-[580px]" }) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [dragHour, setDragHour] = useState<number | null>(null);
  const [nowMin, setNowMin] = useState(() => getTehranNowParts().totalMinutes);

  // Interactive drag-to-create selection state
  const [creating, setCreating] = useState<{ anchorMin: number; currentMin: number } | null>(null);
  // Interactive bottom-edge resize state
  const [resizing, setResizing] = useState<{ block: TimeBlock; startMin: number; previewEndMin: number } | null>(null);

  const openBlockModal = usePlannerStore((s) => s.openBlockModal);
  const toggleBlockDone = usePlannerStore((s) => s.toggleBlockDone);
  const upsertBlock = usePlannerStore((s) => s.upsertBlock);
  const addToast = usePlannerStore((s) => s.addToast);
  const tasks = usePlannerStore((s) => s.data.tasks);

  const isToday = dateKey === todayKey();

  useEffect(() => {
    if (scrollRef.current) {
      const nowH = getTehranNowParts().h;
      const targetH = Math.max(0, Math.min(16, nowH - 2));
      scrollRef.current.scrollTop = targetH * HOUR_H;
    }
  }, [dateKey]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMin(getTehranNowParts().totalMinutes), 30000);
    return () => window.clearInterval(id);
  }, []);

  const getMinFromClientY = (clientY: number): number => {
    if (!canvasRef.current) return 0;
    const rect = canvasRef.current.getBoundingClientRect();
    const relY = clientY - rect.top;
    return snapMinutes((relY / HOUR_H) * 60);
  };

  // Global mousemove/mouseup for drag-to-create & resize
  useEffect(() => {
    if (!creating && !resizing) return;

    const onMove = (e: MouseEvent) => {
      const m = getMinFromClientY(e.clientY);
      if (creating) {
        setCreating((prev) => (prev ? { ...prev, currentMin: m } : null));
      } else if (resizing) {
        const nextEnd = Math.max(resizing.startMin + 15, Math.min(23 * 60 + 55, m));
        setResizing((prev) => (prev ? { ...prev, previewEndMin: nextEnd } : null));
      }
    };

    const onUp = () => {
      if (creating) {
        const s = Math.min(creating.anchorMin, creating.currentMin);
        let e = Math.max(creating.anchorMin, creating.currentMin);
        if (e - s < 15) e = Math.min(23 * 60 + 55, s + 60);
        setCreating(null);
        openBlockModal({
          dateKey,
          start: minutesToTime(s),
          end: minutesToTime(Math.min(23 * 60 + 55, e)),
        });
      } else if (resizing) {
        const b = resizing.block;
        const newEnd = minutesToTime(resizing.previewEndMin);
        setResizing(null);
        if (newEnd !== b.end) {
          upsertBlock(dateKey, {
            id: b.id,
            title: b.title,
            start: b.start,
            end: newEnd,
            type: b.type,
            taskId: b.taskId,
          });
        }
      }
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [creating, resizing, dateKey, openBlockModal, upsertBlock]);

  const laidOut = useMemo(() => layoutOverlappingBlocks(blocks), [blocks]);

  const handleDropOnHour = (e: React.DragEvent, hour: number) => {
    e.preventDefault();
    setDragHour(null);

    const movedBlockId = e.dataTransfer.getData("text/sb-block-id");
    if (movedBlockId) {
      const existing = blocks.find((b) => b.id === movedBlockId);
      if (!existing) return;
      const dur = Math.max(15, parseTimeToMinutes(existing.end) - parseTimeToMinutes(existing.start));
      const newStart = hour * 60;
      const newEnd = Math.min(23 * 60 + 55, newStart + dur);
      upsertBlock(dateKey, {
        id: existing.id,
        title: existing.title,
        start: minutesToTime(newStart),
        end: minutesToTime(newEnd),
        type: existing.type,
        taskId: existing.taskId,
      });
      addToast(`بازه «${existing.title}» به ساعت ${pad2(hour)}:00 منتقل شد.`, { canUndo: true });
      return;
    }

    const taskId = e.dataTransfer.getData("text/sb-task-id");
    if (!taskId) return;
    const task = tasks.find((t) => t.id === taskId);
    if (!task) return;
    const startMin = hour * 60;
    const endMin = Math.min(23 * 60 + 55, startMin + (Number(task.estimateMin) || 60));
    upsertBlock(dateKey, {
      start: minutesToTime(startMin),
      end: minutesToTime(endMin),
      title: task.title,
      type: "deep",
      taskId: task.id,
    });
    addToast(`«${task.title}» در ساعت ${pad2(hour)}:00 زمان‌بندی شد.`, { canUndo: true });
  };

  const previewRange = creating
    ? {
        start: Math.min(creating.anchorMin, creating.currentMin),
        end: Math.max(
          Math.min(creating.anchorMin, creating.currentMin) + 15,
          Math.max(creating.anchorMin, creating.currentMin)
        ),
      }
    : null;

  return (
    <div
      ref={scrollRef}
      className={clsx("relative overflow-y-auto rounded-xl border border-line bg-app select-none", heightClass)}
    >
      <div ref={canvasRef} className="relative min-w-full" style={{ height: `${24 * HOUR_H}px` }}>
        {Array.from({ length: 24 }, (_, h) => {
          const label = `${pad2(h)}:00`;
          return (
            <div
              key={h}
              style={{ top: `${h * HOUR_H}px`, height: `${HOUR_H}px` }}
              onDragOver={(e) => {
                if (
                  e.dataTransfer.types.includes("text/sb-task-id") ||
                  e.dataTransfer.types.includes("text/sb-block-id")
                ) {
                  e.preventDefault();
                  setDragHour(h);
                }
              }}
              onDragLeave={() => setDragHour((cur) => (cur === h ? null : cur))}
              onDrop={(e) => handleDropOnHour(e, h)}
              className={clsx(
                "absolute inset-x-0 flex items-start border-t border-line first:border-t-0 transition-colors",
                dragHour === h ? "bg-accent-soft border-t-accent" : "hover:bg-white/[0.02]"
              )}
            >
              <div className="w-14 shrink-0 pt-1.5 text-center text-[11px] text-ink-3 font-tnum">
                {label}
              </div>
              <div
                role="button"
                tabIndex={-1}
                aria-label={`افزودن بازه در ساعت ${label}`}
                onMouseDown={(e) => {
                  if (e.button !== 0) return;
                  const m = getMinFromClientY(e.clientY);
                  setCreating({ anchorMin: m, currentMin: m + 30 });
                }}
                className="flex-1 h-full cursor-crosshair"
              />
            </div>
          );
        })}

        {/* Interactive drag-to-create ghost block */}
        {previewRange && (
          <div
            style={{
              top: `${(previewRange.start / 60) * HOUR_H}px`,
              height: `${Math.max(20, ((previewRange.end - previewRange.start) / 60) * HOUR_H)}px`,
            }}
            className="pointer-events-none absolute right-14 left-2.5 z-30 rounded-xl border-2 border-dashed border-accent bg-accent-soft/70 px-3 py-1 flex items-center justify-between text-xs font-bold text-accent"
          >
            <span>بازه جدید</span>
            <span className="font-tnum" dir="ltr">
              {minutesToTime(previewRange.start)}–{minutesToTime(Math.min(23 * 60 + 55, previewRange.end))}
            </span>
          </div>
        )}

        {/* Rendered Time Blocks (overlap-aware columns + drag-to-move + bottom resize handle) */}
        <div className="pointer-events-none absolute inset-y-0 right-14 left-2.5">
          {laidOut.map(({ block: b, startMin, endMin, col, totalCols }) => {
            const isBeingResized = resizing?.block.id === b.id;
            const effEnd = isBeingResized ? resizing.previewEndMin : endMin;
            const top = (startMin / 60) * HOUR_H + 2;
            const height = Math.max(28, ((effEnd - startMin) / 60) * HOUR_H - 4);
            const meta = BLOCK_TYPES[b.type] || BLOCK_TYPES.deep;
            const dur = effEnd - startMin;

            const widthPct = 100 / totalCols;
            const rightPct = col * widthPct;

            return (
              <div
                key={b.id}
                draggable={!isBeingResized}
                onDragStart={(e) => {
                  e.dataTransfer.setData("text/sb-block-id", b.id);
                  e.dataTransfer.effectAllowed = "move";
                }}
                style={{
                  top: `${top}px`,
                  height: `${height}px`,
                  right: `calc(${rightPct}% + 2px)`,
                  width: `calc(${widthPct}% - 4px)`,
                  zIndex: isBeingResized ? 35 : 10 + col,
                }}
                onClick={() => openBlockModal({ dateKey, blockId: b.id })}
                className={clsx(
                  "pointer-events-auto group absolute rounded-xl border-r-[3px] px-2.5 py-1.5 cursor-pointer overflow-hidden flex flex-col justify-start gap-0.5 backdrop-blur-xs transition hover:brightness-110 hover:z-25",
                  meta.bg,
                  meta.border,
                  b.done && "opacity-55",
                  isBeingResized && "ring-2 ring-accent"
                )}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className={clsx("text-xs font-bold text-ink-1 truncate", b.done && "line-through")}>
                    {b.title}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    <span className="text-[10.5px] text-ink-2 font-tnum" dir="ltr">
                      {b.start}–{isBeingResized ? minutesToTime(effEnd) : b.end}
                    </span>
                    <button
                      type="button"
                      title="تغییر وضعیت انجام"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleBlockDone(dateKey, b.id);
                      }}
                      className="text-ink-2 hover:text-emerald-400 transition"
                    >
                      {b.done ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Circle className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
                {height >= 46 && (
                  <div className="text-[10.5px] text-ink-2 flex items-center gap-1.5">
                    <span>{meta.label}</span>
                    <span>·</span>
                    <span className="font-tnum">{toFaDigits(dur)} دقیقه</span>
                  </div>
                )}

                {/* Bottom Resize Handle */}
                <div
                  title="کشیدن برای تغییر مدت زمان"
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    e.preventDefault();
                    setResizing({ block: b, startMin, previewEndMin: endMin });
                  }}
                  onClick={(e) => e.stopPropagation()}
                  className="absolute inset-x-0 bottom-0 h-2 cursor-ns-resize opacity-0 group-hover:opacity-100 flex items-center justify-center"
                >
                  <span className="w-8 h-1 rounded-full bg-white/35" />
                </div>
              </div>
            );
          })}
        </div>

        {/* Live Tehran Current-Time Line */}
        {isToday && (
          <div
            style={{ top: `${(nowMin / 60) * HOUR_H}px` }}
            className="pointer-events-none absolute right-14 left-0 h-0.5 bg-rose-500 z-20"
          >
            <span className="absolute -right-1.5 -top-1 w-2.5 h-2.5 rounded-full bg-rose-500" />
          </div>
        )}
      </div>
    </div>
  );
};
