import React, { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, Circle, Clock, List, ZoomIn, ZoomOut } from "lucide-react";
import clsx from "clsx";
import type { TimeBlock } from "../../types/planner";
import { BLOCK_TYPES } from "../../lib/constants";
import { getNowParts, minutesToTime, pad2, parseTimeToMinutes, todayKey, toFaDigits } from "../../lib/jalali";
import { subscribeClock } from "../../lib/clock";
import { usePlannerStore } from "../../store/usePlannerStore";

interface Props {
  dateKey: string;
  blocks: TimeBlock[];
  heightClass?: string;
}

const SNAP_MIN = 15;
const ZOOM_LEVELS = [72, 112, 156] as const;

interface LaidOutBlock {
  block: TimeBlock;
  startMin: number;
  endMin: number;
  col: number;
  totalCols: number;
  maxEndBeforeNext: number;
}

function layoutOverlappingBlocks(blocks: TimeBlock[]): LaidOutBlock[] {
  const items = blocks
    .map((block) => {
      const startMin = parseTimeToMinutes(block.start);
      let endMin = parseTimeToMinutes(block.end);
      // Handle blocks ending at 00:00 (midnight)
      if (block.end === "00:00" && startMin > 0) endMin = 24 * 60;
      if (endMin <= startMin) endMin = Math.min(24 * 60, startMin + 15);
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
        maxEndBeforeNext: 24 * 60,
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

  // Compute exact ceiling to the next block in the SAME column (or overlapping columns) so short blocks NEVER bleed into the next block
  for (let i = 0; i < result.length; i++) {
    const cur = result[i];
    let nextStart = 24 * 60;
    for (let j = i + 1; j < result.length; j++) {
      const other = result[j];
      if (other.startMin >= cur.endMin) {
        // Any block starting at or after cur.endMin in overlapping horizontal band
        const curL = cur.col / cur.totalCols;
        const curR = (cur.col + 1) / cur.totalCols;
        const othL = other.col / other.totalCols;
        const othR = (other.col + 1) / other.totalCols;
        if (curL < othR && othL < curR) {
          nextStart = Math.min(nextStart, other.startMin);
          break;
        }
      }
    }
    cur.maxEndBeforeNext = nextStart;
  }

  return result;
}

function snapMinutes(rawMin: number): number {
  return Math.max(0, Math.min(24 * 60, Math.round(rawMin / SNAP_MIN) * SNAP_MIN));
}

export const TimelineCanvas: React.FC<Props> = ({ dateKey, blocks, heightClass = "h-[600px]" }) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);

  const hasDenseBlocks = useMemo(
    () =>
      blocks.some((b) => {
        const s = parseTimeToMinutes(b.start);
        const e = b.end === "00:00" && s > 0 ? 1440 : parseTimeToMinutes(b.end);
        return e > s && e - s <= 20;
      }),
    [blocks]
  );

  const [viewMode, setViewMode] = useState<"grid" | "list">(() => {
    const saved = localStorage.getItem("sb_timeline_view");
    return saved === "list" || saved === "grid" ? saved : "grid";
  });

  const [zoomIdx, setZoomIdx] = useState<number>(() => {
    const saved = localStorage.getItem("sb_timeline_zoom");
    if (saved === "0" || saved === "1" || saved === "2") return Number(saved);
    return hasDenseBlocks ? 1 : 0;
  });

  // Automatically step up zoom once when loading a dense schedule if user never forced compact
  useEffect(() => {
    if (hasDenseBlocks && !localStorage.getItem("sb_timeline_zoom")) {
      setZoomIdx(1);
    }
  }, [hasDenseBlocks]);

  const hourH = ZOOM_LEVELS[zoomIdx] || 112;

  const [dragHour, setDragHour] = useState<number | null>(null);
  const [nowMin, setNowMin] = useState(() => getNowParts().totalMinutes);
  const [creating, setCreating] = useState<{ anchorMin: number; currentMin: number } | null>(null);
  const [resizing, setResizing] = useState<{ block: TimeBlock; startMin: number; previewEndMin: number } | null>(null);

  const openBlockModal = usePlannerStore((s) => s.openBlockModal);
  const toggleBlockDone = usePlannerStore((s) => s.toggleBlockDone);
  const upsertBlock = usePlannerStore((s) => s.upsertBlock);
  const addToast = usePlannerStore((s) => s.addToast);
  const tasks = usePlannerStore((s) => s.data.tasks);

  const currentTodayKey = usePlannerStore((s) => s.currentTodayKey);
  const isToday = dateKey === (currentTodayKey || todayKey());

  const laidOut = useMemo(() => layoutOverlappingBlocks(blocks), [blocks]);

  useEffect(() => {
    if (viewMode === "grid" && scrollRef.current) {
      const firstBlockH = laidOut.length
        ? Math.floor(laidOut[0].startMin / 60)
        : Math.max(0, getNowParts().h - 1);
      const targetH = isToday ? Math.max(0, Math.min(18, getNowParts().h - 1)) : firstBlockH;
      scrollRef.current.scrollTop = Math.max(0, targetH * hourH - 16);
    }
  }, [dateKey, viewMode, hourH, isToday]);

  useEffect(() => {
    const refresh = () => setNowMin(getNowParts().totalMinutes);
    const id = window.setInterval(refresh, 15000);
    const unsub = subscribeClock(refresh);
    return () => {
      window.clearInterval(id);
      unsub();
    };
  }, []);

  const getMinFromClientY = (clientY: number): number => {
    if (!canvasRef.current) return 0;
    const rect = canvasRef.current.getBoundingClientRect();
    const relY = clientY - rect.top;
    return snapMinutes((relY / hourH) * 60);
  };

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
  }, [creating, resizing, dateKey, hourH, openBlockModal, upsertBlock]);

  const handleDropOnHour = (e: React.DragEvent, hour: number) => {
    e.preventDefault();
    setDragHour(null);

    const movedBlockId = e.dataTransfer.getData("text/sb-block-id");
    if (movedBlockId) {
      const existing = blocks.find((b) => b.id === movedBlockId);
      if (!existing) return;
      const s0 = parseTimeToMinutes(existing.start);
      const e0 = existing.end === "00:00" && s0 > 0 ? 1440 : parseTimeToMinutes(existing.end);
      const dur = Math.max(15, e0 - s0);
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

  const changeView = (m: "grid" | "list") => {
    setViewMode(m);
    localStorage.setItem("sb_timeline_view", m);
  };

  const changeZoom = (next: number) => {
    const clamped = Math.max(0, Math.min(ZOOM_LEVELS.length - 1, next));
    setZoomIdx(clamped);
    localStorage.setItem("sb_timeline_zoom", String(clamped));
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
    <div className="flex flex-col gap-2.5">
      {/* Compact View & Density Toolbar */}
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex items-center bg-app border border-line rounded-xl p-0.5 gap-0.5">
          <button
            type="button"
            onClick={() => changeView("grid")}
            className={clsx(
              "inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] transition",
              viewMode === "grid" ? "bg-surface-2 text-ink-1 font-bold" : "text-ink-3 hover:text-ink-1"
            )}
          >
            <Clock className="w-3 h-3" />
            <span>نمای ساعتی</span>
          </button>
          <button
            type="button"
            onClick={() => changeView("list")}
            className={clsx(
              "inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] transition",
              viewMode === "list" ? "bg-surface-2 text-ink-1 font-bold" : "text-ink-3 hover:text-ink-1"
            )}
          >
            <List className="w-3 h-3" />
            <span>نمای لیستی ({toFaDigits(blocks.length)})</span>
          </button>
        </div>

        {viewMode === "grid" && (
          <div className="inline-flex items-center gap-1 bg-app border border-line rounded-xl px-1.5 py-0.5">
            <button
              type="button"
              disabled={zoomIdx === 0}
              title="فشرده‌تر"
              onClick={() => changeZoom(zoomIdx - 1)}
              className="w-6 h-6 rounded-lg inline-flex items-center justify-center text-ink-2 hover:text-ink-1 disabled:opacity-30"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="text-[10.5px] text-ink-3 font-tnum px-1">
              {zoomIdx === 0 ? "عادی" : zoomIdx === 1 ? "باز" : "بزرگ"}
            </span>
            <button
              type="button"
              disabled={zoomIdx === ZOOM_LEVELS.length - 1}
              title="بزرگ‌نمایی (مناسب برنامه‌های فشرده)"
              onClick={() => changeZoom(zoomIdx + 1)}
              className="w-6 h-6 rounded-lg inline-flex items-center justify-center text-ink-2 hover:text-ink-1 disabled:opacity-30"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Mode 1: Ultra-Clean Sequential List / Agenda View (Zero Overlap for Any Density) */}
      {viewMode === "list" ? (
        <div className={clsx("overflow-y-auto rounded-xl border border-line bg-app p-2.5 flex flex-col gap-1.5", heightClass)}>
          {laidOut.length ? (
            laidOut.map(({ block: b, startMin, endMin, totalCols }) => {
              const meta = BLOCK_TYPES[b.type] || BLOCK_TYPES.deep;
              const dur = endMin - startMin;
              const isNow = isToday && nowMin >= startMin && nowMin < endMin;
              return (
                <div
                  key={b.id}
                  onClick={() => openBlockModal({ dateKey, blockId: b.id })}
                  className={clsx(
                    "flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl border border-r-[3px] cursor-pointer transition hover:brightness-110",
                    meta.bg,
                    meta.border,
                    isNow ? "border-accent-border ring-1 ring-accent/40" : "border-line",
                    b.done && "opacity-55"
                  )}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <button
                      type="button"
                      title="تغییر وضعیت انجام"
                      onClick={(e) => { e.stopPropagation(); toggleBlockDone(dateKey, b.id); }}
                      className="text-ink-2 hover:text-ok shrink-0 transition"
                    >
                      {b.done ? <CheckCircle2 className="w-4 h-4 text-ok" /> : <Circle className="w-4 h-4" />}
                    </button>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className={clsx("text-xs font-bold text-ink-1 truncate", b.done && "line-through")}>
                          {b.title}
                        </span>
                        {isNow && (
                          <span className="px-1.5 py-0.5 rounded-full bg-accent text-accent-fg text-[10px] font-bold shrink-0">
                            اکنون
                          </span>
                        )}
                        {totalCols > 1 && (
                          <span className="px-1.5 py-0.5 rounded-full bg-warn-soft text-warn text-[10px] font-bold shrink-0">
                            تداخل
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-ink-3 mt-0.5">
                        {meta.label} · <span className="font-tnum">{toFaDigits(dur)} دقیقه</span>
                      </div>
                    </div>
                  </div>
                  <div className="text-[11px] font-tnum text-ink-2 shrink-0 bg-surface/60 px-2 py-1 rounded-lg border border-line" dir="ltr">
                    {b.start} – {b.end}
                  </div>
                </div>
              );
            })
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-ink-3 text-xs py-12">
              هیچ بازه زمانی برای این روز ثبت نشده است.
            </div>
          )}
        </div>
      ) : (
        /* Mode 2: Precision 24-Hour Visual Timeline (Mathematically Collision-Free) */
        <div
          ref={scrollRef}
          className={clsx("relative overflow-y-auto rounded-xl border border-line bg-app select-none", heightClass)}
        >
          <div ref={canvasRef} className="relative min-w-full" style={{ height: `${24 * hourH}px` }}>
            {Array.from({ length: 24 }, (_, h) => {
              const label = `${pad2(h)}:00`;
              return (
                <div
                  key={h}
                  style={{ top: `${h * hourH}px`, height: `${hourH}px` }}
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
                    dragHour === h ? "bg-accent-soft border-t-accent" : "hover:bg-surface-2/40"
                  )}
                >
                  <div className="w-13 shrink-0 pt-1 text-center text-[11px] text-ink-3 font-tnum">
                    {label}
                  </div>
                  {/* Subtle half-hour guide when zoomed in */}
                  {hourH >= 100 && (
                    <div
                      style={{ top: `${hourH / 2}px` }}
                      className="pointer-events-none absolute right-13 left-0 border-t border-dashed border-line/60"
                    />
                  )}
                  <div
                    role="button"
                    tabIndex={-1}
                    aria-label={`افزودن بازه در ساعت ${label}`}
                    onMouseDown={(e) => {
                      if (e.button !== 0) return;
                      const m = getMinFromClientY(e.clientY);
                      setCreating({ anchorMin: m, currentMin: m + 30 });
                    }}
                    onTouchEnd={(e) => {
                      if (e.changedTouches.length !== 1) return;
                      const start = `${pad2(h)}:00`;
                      const end = `${pad2(Math.min(23, h + 1))}:${h === 23 ? "55" : "00"}`;
                      openBlockModal({ dateKey, start, end });
                    }}
                    className="flex-1 h-full cursor-crosshair"
                  />
                </div>
              );
            })}

            {/* Drag-to-Create Preview */}
            {previewRange && (
              <div
                style={{
                  top: `${(previewRange.start / 60) * hourH}px`,
                  height: `${Math.max(20, ((previewRange.end - previewRange.start) / 60) * hourH)}px`,
                }}
                className="pointer-events-none absolute right-13 left-2 z-30 rounded-xl border-2 border-dashed border-accent bg-accent-soft px-3 py-1 flex items-center justify-between text-xs font-bold text-accent"
              >
                <span>بازه جدید</span>
                <span className="font-tnum" dir="ltr">
                  {minutesToTime(previewRange.start)}–{minutesToTime(Math.min(23 * 60 + 55, previewRange.end))}
                </span>
              </div>
            )}

            {/* Time Blocks Layer */}
            <div className="pointer-events-none absolute inset-y-0 right-13 left-2">
              {laidOut.map(({ block: b, startMin, endMin, col, totalCols, maxEndBeforeNext }) => {
                const isBeingResized = resizing?.block.id === b.id;
                const effEnd = isBeingResized ? resizing.previewEndMin : endMin;
                const top = (startMin / 60) * hourH + 1;
                const rawH = ((effEnd - startMin) / 60) * hourH - 2;
                const ceilingPx = ((maxEndBeforeNext - startMin) / 60) * hourH - 2;
                // Strictly clamp height so a short block NEVER bleeds over the next consecutive block!
                const height = isBeingResized
                  ? Math.max(18, rawH)
                  : Math.max(14, Math.min(Math.max(18, rawH), Math.max(14, ceilingPx)));

                const isUltraShort = height < 26;
                const isCompact = height < 46;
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
                    title={`${b.title} (${b.start} – ${b.end} · ${toFaDigits(dur)} دقیقه)`}
                    style={{
                      top: `${top}px`,
                      height: `${height}px`,
                      right: `calc(${rightPct}% + 2px)`,
                      width: `calc(${widthPct}% - 4px)`,
                      zIndex: isBeingResized ? 35 : 10 + col,
                    }}
                    onClick={() => openBlockModal({ dateKey, blockId: b.id })}
                    className={clsx(
                      "pointer-events-auto group absolute rounded-lg border border-r-[3px] border-line cursor-pointer overflow-hidden flex flex-col backdrop-blur-xs transition-all hover:z-30 hover:brightness-110",
                      isUltraShort
                        ? "justify-center px-2 py-0 hover:min-h-[32px] hover:shadow-md"
                        : isCompact
                        ? "justify-center px-2.5 py-0.5"
                        : "justify-start px-2.5 py-1.5 gap-0.5",
                      meta.bg,
                      meta.border,
                      b.done && "opacity-55",
                      isBeingResized && "ring-2 ring-accent"
                    )}
                  >
                    <div className="flex items-center justify-between gap-1.5 min-w-0">
                      <span
                        className={clsx(
                          "font-bold text-ink-1 truncate leading-tight",
                          isUltraShort ? "text-[10.5px]" : "text-xs",
                          b.done && "line-through"
                        )}
                      >
                        {b.title}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <span
                          className={clsx(
                            "text-ink-2 font-tnum leading-none",
                            isUltraShort ? "text-[9.5px]" : "text-[10.5px]"
                          )}
                          dir="ltr"
                        >
                          {b.start}–{isBeingResized ? minutesToTime(effEnd) : b.end}
                        </span>
                        <button
                          type="button"
                          title="تغییر وضعیت انجام"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleBlockDone(dateKey, b.id);
                          }}
                          className="text-ink-2 hover:text-ok transition"
                        >
                          {b.done ? (
                            <CheckCircle2 className={isUltraShort ? "w-3 h-3 text-ok" : "w-3.5 h-3.5 text-ok"} />
                          ) : (
                            <Circle className={isUltraShort ? "w-3 h-3" : "w-3.5 h-3.5"} />
                          )}
                        </button>
                      </div>
                    </div>

                    {!isCompact && (
                      <div className="text-[10.5px] text-ink-2 flex items-center gap-1.5 truncate">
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
                      <span className="w-8 h-0.5 rounded-full bg-ink-3/50" />
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Live Tehran Current-Time Line */}
            {isToday && (
              <div
                style={{ top: `${(nowMin / 60) * hourH}px` }}
                className="pointer-events-none absolute right-13 left-0 h-0.5 bg-danger z-20"
              >
                <span className="absolute -right-1.5 -top-1 w-2.5 h-2.5 rounded-full bg-danger" />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
