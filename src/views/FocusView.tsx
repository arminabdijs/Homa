import React, { useState } from "react";
import {
  AudioLines,
  Check,
  CloudRain,
  Headphones,
  History,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Waves,
} from "lucide-react";
import clsx from "clsx";
import type { AmbienceKind, TimerMode } from "../types/planner";
import { getAmbienceVolume, isAmbienceActive, setAmbienceVolume, toggleAmbience } from "../lib/audio";
import { pad2, todayKey, toFaDigits } from "../lib/jalali";
import { usePlannerStore } from "../store/usePlannerStore";

function formatMMSS(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return h > 0 ? `${pad2(h)}:${pad2(m)}:${pad2(rem)}` : `${pad2(m)}:${pad2(rem)}`;
}

const SOUNDS: Array<{ id: AmbienceKind; name: string; icon: React.FC<{ className?: string }> }> = [
  { id: "rain", name: "باران ملایم", icon: CloudRain },
  { id: "brown", name: "نویز قهوه‌ای عمیق", icon: AudioLines },
  { id: "pink", name: "نویز صورتی متعادل", icon: Waves },
  { id: "drone", name: "فضای آرام ذن", icon: Sparkles },
];

export const FocusView: React.FC = () => {
  const data = usePlannerStore((s) => s.data);
  const timer = usePlannerStore((s) => s.timer);
  const setTimerMode = usePlannerStore((s) => s.setTimerMode);
  const setTimerCustomMin = usePlannerStore((s) => s.setTimerCustomMin);
  const setTimerLinkedTask = usePlannerStore((s) => s.setTimerLinkedTask);
  const toggleTimerRun = usePlannerStore((s) => s.toggleTimerRun);
  const resetTimer = usePlannerStore((s) => s.resetTimer);
  const finishStopwatch = usePlannerStore((s) => s.finishStopwatch);
  const toggleZenMode = usePlannerStore((s) => s.toggleZenMode);

  const [, forceSoundTick] = useState(0);

  const today = todayKey();
  const todaySessions = data.focusSessions.filter((s) => s.date === today);
  const totalMinToday = todaySessions.reduce((a, b) => a + (Number(b.durationMin) || 0), 0);
  const openTasks = data.tasks.filter((t) => t.status !== "done");

  const displayStr = timer.mode === "stopwatch" ? formatMMSS(timer.elapsedSec) : formatMMSS(timer.remainingSec);
  const r = 122;
  const circ = 2 * Math.PI * r;
  const pct =
    timer.mode === "stopwatch"
      ? (timer.elapsedSec % 3600) / 3600
      : timer.totalSec > 0
      ? (timer.totalSec - timer.remainingSec) / timer.totalSec
      : 0;
  const dashOffset = circ * (1 - Math.max(0, Math.min(1, pct)));
  const isBreak = timer.mode === "shortBreak" || timer.mode === "longBreak";

  return (
    <div className="max-w-[1380px] mx-auto grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
      {/* Main Focus Stage */}
      <div className={clsx("rounded-2xl surface-card p-6 flex flex-col items-center text-center", timer.zenMode ? "xl:col-span-12 min-h-[82vh] justify-center" : "xl:col-span-8")}>
        <div className="w-full flex items-center justify-between flex-wrap gap-2 mb-4">
          <div className="inline-flex items-center bg-surface-2 border border-line rounded-xl p-1 gap-0.5 flex-wrap">
            {(
              [
                ["pomodoro", "پومودورو"],
                ["shortBreak", "استراحت کوتاه"],
                ["longBreak", "استراحت بلند"],
                ["custom", "دلخواه"],
                ["stopwatch", "کرنومتر"],
              ] as Array<[TimerMode, string]>
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => setTimerMode(m)}
                className={clsx(
                  "px-3 py-1.5 rounded-lg text-xs transition",
                  timer.mode === m ? "bg-surface text-ink-1 font-bold shadow-xs" : "text-ink-2 hover:text-ink-1"
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={toggleZenMode}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-xl bg-surface-2 border border-line text-xs font-bold text-ink-1 hover:bg-elevated"
          >
            {timer.zenMode ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            <span>{timer.zenMode ? "خروج از حالت ذن" : "حالت ذن تمام‌صفحه"}</span>
          </button>
        </div>

        {timer.mode === "custom" && !timer.running && (
          <div className="flex items-center gap-2 mb-2 flex-wrap justify-center">
            <span className="text-xs text-ink-2">مدت زمان (دقیقه):</span>
            {[15, 30, 45, 60, 90].map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setTimerCustomMin(m)}
                className="h-7 px-2.5 rounded-lg bg-surface-2 border border-line text-xs font-bold font-tnum text-ink-1 hover:border-accent"
              >
                {toFaDigits(m)}
              </button>
            ))}
          </div>
        )}

        {/* Progress Ring */}
        <div className="relative w-[264px] h-[264px] flex items-center justify-center my-4">
          <svg className="absolute inset-0 -rotate-90" viewBox="0 0 264 264">
            <circle cx="132" cy="132" r={r} fill="none" stroke="var(--bg-surface-2)" strokeWidth="7" />
            <circle
              cx="132"
              cy="132"
              r={r}
              fill="none"
              stroke={isBreak ? "#38c980" : "var(--accent)"}
              strokeWidth="7"
              strokeLinecap="round"
              strokeDasharray={circ}
              strokeDashoffset={dashOffset}
              className="transition-all duration-500"
            />
          </svg>
          <div className="flex flex-col items-center">
            <div className="text-[54px] font-bold font-clock leading-none text-ink-1" dir="ltr">
              {displayStr}
            </div>
            <div className="text-xs text-ink-3 mt-2">
              {timer.mode === "stopwatch" ? "حالت جریان آزاد (Flowtime)" : `چرخه ${toFaDigits(timer.cycleCount + 1)}`}
            </div>
          </div>
        </div>

        <div className="w-full max-w-sm mb-4">
          <select
            value={timer.linkedTaskId}
            onChange={(e) => setTimerLinkedTask(e.target.value)}
            className="w-full rounded-xl bg-app border border-line px-3 py-2 text-xs text-ink-1 focus:outline-none focus:border-accent"
          >
            <option value="">تمرکز آزاد (بدون اتصال به وظیفه)</option>
            {openTasks.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
          </select>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={toggleTimerRun}
            className="inline-flex items-center justify-center gap-2 h-11 min-w-[148px] px-5 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-sm font-bold transition"
          >
            {timer.running ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            <span>{timer.running ? "توقف موقت" : "شروع تمرکز"}</span>
          </button>

          {timer.mode === "stopwatch" && timer.elapsedSec >= 60 ? (
            <button
              type="button"
              onClick={finishStopwatch}
              className="inline-flex items-center gap-1.5 h-11 px-4 rounded-xl bg-surface-2 border border-line text-sm font-bold text-ink-1 hover:bg-elevated"
            >
              <Check className="w-4 h-4 text-emerald-400" />
              <span>ثبت زمان</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={resetTimer}
              className="inline-flex items-center gap-1.5 h-11 px-4 rounded-xl bg-surface-2 border border-line text-sm font-bold text-ink-1 hover:bg-elevated"
            >
              <RotateCcw className="w-4 h-4" />
              <span>بازنشانی</span>
            </button>
          )}
        </div>
      </div>

      {/* Soundscape Mixer & Sessions */}
      {!timer.zenMode && (
        <div className="xl:col-span-4 flex flex-col gap-4">
          <div className="rounded-2xl surface-card p-4">
            <div className="mb-3">
              <h3 className="flex items-center gap-2 text-sm font-bold text-ink-1">
                <Headphones className="w-4 h-4 text-sky-400" />
                <span>میکسر صدای محیطی (آفلاین)</span>
              </h3>
              <p className="text-[11px] text-ink-3 mt-0.5">تولید زنده با Web Audio API بدون نیاز به اینترنت</p>
            </div>
            <div className="flex flex-col gap-2">
              {SOUNDS.map((s) => {
                const Icon = s.icon;
                const active = isAmbienceActive(s.id);
                const vol = Math.round(getAmbienceVolume(s.id) * 100);
                return (
                  <div
                    key={s.id}
                    className={clsx(
                      "flex items-center gap-3 p-2.5 rounded-xl border transition",
                      active ? "bg-accent-soft border-accent/35" : "bg-app border-line"
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => { toggleAmbience(s.id, 0.4); forceSoundTick((x) => x + 1); }}
                      className={clsx(
                        "w-9 h-9 rounded-xl border inline-flex items-center justify-center shrink-0 transition",
                        active ? "bg-accent hover:bg-accent-hover text-accent-fg shadow-sm shadow-accent/20 border-accent" : "bg-surface border-line text-ink-2 hover:text-ink-1"
                      )}
                    >
                      <Icon className="w-4 h-4" />
                    </button>
                    <div className="flex-1 min-w-0">
                      <div className="text-xs font-bold text-ink-1">{s.name}</div>
                      <input
                        type="range"
                        min={5}
                        max={100}
                        defaultValue={vol}
                        onChange={(e) => setAmbienceVolume(s.id, Number(e.target.value) / 100)}
                        className="sb-range w-full mt-1.5"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-2xl surface-card p-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="flex items-center gap-2 text-sm font-bold text-ink-1">
                <History className="w-4 h-4 text-violet-400" />
                <span>جلسات تمرکز امروز</span>
              </h3>
              <span className="px-2.5 py-0.5 rounded-full bg-accent-soft text-accent text-xs font-bold font-tnum">
                {toFaDigits(totalMinToday)} دقیقه
              </span>
            </div>
            <div className="flex flex-col gap-2 max-h-60 overflow-y-auto">
              {todaySessions.length ? (
                todaySessions.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-app border border-line"
                  >
                    <div className="min-w-0">
                      <div className="text-xs text-ink-1 truncate">{s.taskTitle}</div>
                      <div className="text-[11px] text-ink-3 font-tnum">ساعت {s.startTime}</div>
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 text-[11px] font-bold font-tnum shrink-0">
                      {toFaDigits(s.durationMin)} دقیقه
                    </span>
                  </div>
                ))
              ) : (
                <div className="py-6 text-center text-xs text-ink-3">هنوز جلسه تمرکزی امروز ثبت نشده است.</div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
