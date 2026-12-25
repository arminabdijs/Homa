import React from "react";
import { AlertCircle, CheckCircle2, RotateCcw, X } from "lucide-react";
import clsx from "clsx";
import { usePlannerStore } from "../../store/usePlannerStore";

export const ToastStack: React.FC = () => {
  const toasts = usePlannerStore((s) => s.toasts);
  const dismissToast = usePlannerStore((s) => s.dismissToast);
  const undo = usePlannerStore((s) => s.undo);
  const canUndo = usePlannerStore((s) => s.undoStack.length > 0);

  if (!toasts.length) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-20 lg:bottom-6 left-4 right-4 lg:right-auto lg:w-[400px] z-[200] flex flex-col gap-2.5 pointer-events-none"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className={clsx(
            "pointer-events-auto animate-pop flex items-start justify-between gap-3 px-4 py-3 rounded-2xl elevated-card text-xs leading-5 text-ink-1",
            t.type === "warn"
              ? "border-warn-border"
              : t.type === "error"
              ? "border-danger-border"
              : "border-line-strong"
          )}
        >
          <div className="flex items-start gap-2.5 min-w-0">
            {t.type === "warn" ? (
              <AlertCircle className="w-4 h-4 text-warn shrink-0 mt-0.5" />
            ) : t.type === "error" ? (
              <AlertCircle className="w-4 h-4 text-danger shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-ok shrink-0 mt-0.5" />
            )}
            <span className="break-words">{t.message}</span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {t.canUndo && canUndo && (
              <button
                type="button"
                onClick={undo}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface-2 border border-line text-[11px] font-bold text-accent hover:bg-elevated"
              >
                <RotateCcw className="w-3 h-3" />
                <span>بازگردانی</span>
              </button>
            )}
            <button
              type="button"
              aria-label="بستن"
              onClick={() => dismissToast(t.id)}
              className="w-6 h-6 rounded-lg inline-flex items-center justify-center text-ink-3 hover:text-ink-1 hover:bg-surface-2"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
};
