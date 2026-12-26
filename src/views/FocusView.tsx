import React, { useRef, useState } from "react";
import {
  AudioLines,
  Check,
  CloudRain,
  Flame,
  Headphones,
  History,
  ListMusic,
  Maximize2,
  Minimize2,
  Minus,
  Music,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  Waves,
} from "lucide-react";
import clsx from "clsx";
import type { AmbienceKind, TimerMode } from "../types/planner";
import {
  applyAmbiencePreset,
  getActiveAmbienceCount,
  getAmbienceVolume,
  getCustomAmbientMeta,
  isAmbienceActive,
  playChimeOnce,
  removeCustomAmbientFile,
  saveCustomAmbientFile,
  setAmbienceVolume,
  stopAllAmbience,
  toggleAmbience,
} from "../lib/audio";
import { pad2, todayKey, toFaDigits } from "../lib/jalali";
import { usePlannerStore } from "../store/usePlannerStore";
import { PlaylistPanel } from "../components/media/PlaylistPanel";

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return h > 0 ? `${pad2(h)}:${pad2(m)}:${pad2(rem)}` : `${pad2(m)}:${pad2(rem)}`;
}

const SOUNDS: Array<{ id: Exclude<AmbienceKind, "custom">; name: string; desc: string; icon: React.FC<{ className?: string }> }> = [
  { id: "rain", name: "باران روی پنجره", desc: "بارش طبیعی و قطرات آب", icon: CloudRain },
  { id: "ocean", name: "امواج آرام ساحل", desc: "ریتم ملایم موج و جزر و مد", icon: Waves },
  { id: "fire", name: "شومینه گرم", desc: "شعله آرام و ترق‌تروق چوب", icon: Flame },
  { id: "brown", name: "نویز قهوه‌ای مخملی", desc: "عمق آرام برای حذف شلوغی محیط", icon: AudioLines },
  { id: "drone", name: "کاسه تبتی ذن", desc: "ضربات آرامش‌بخش با طنین فضا", icon: Sparkles },
];

const MIX_PRESETS: Array<{ label: string; mix: Partial<Record<AmbienceKind, number>> }> = [
  { label: "باران و شومینه", mix: { rain: 0.65, fire: 0.52 } },
  { label: "تمرکز عمیق", mix: { rain: 0.5, brown: 0.45 } },
  { label: "ساحل و ذن", mix: { ocean: 0.6, drone: 0.45 } },
];

const CUSTOM_PRESETS = [
  { label: "۵ دقیقه", sec: 5 * 60 },
  { label: "۱۵ دقیقه", sec: 15 * 60 },
  { label: "۲۵ دقیقه", sec: 25 * 60 },
  { label: "۴۵ دقیقه", sec: 45 * 60 },
  { label: "۱ ساعت", sec: 60 * 60 },
  { label: "۹۰ دقیقه", sec: 90 * 60 },
];

export const FocusView: React.FC = () => {
  const data = usePlannerStore((s) => s.data);
  const timer = usePlannerStore((s) => s.timer);
  const setTimerMode = usePlannerStore((s) => s.setTimerMode);
  const setTimerCustomSeconds = usePlannerStore((s) => s.setTimerCustomSeconds);
  const setTimerLinkedTask = usePlannerStore((s) => s.setTimerLinkedTask);
  const toggleTimerRun = usePlannerStore((s) => s.toggleTimerRun);
  const resetTimer = usePlannerStore((s) => s.resetTimer);
  const finishStopwatch = usePlannerStore((s) => s.finishStopwatch);
  const toggleZenMode = usePlannerStore((s) => s.toggleZenMode);
  const addToast = usePlannerStore((s) => s.addToast);

  const [, forceSoundTick] = useState(0);
  const bumpSound = () => forceSoundTick((x) => x + 1);
  const [customMeta, setCustomMeta] = useState(() => getCustomAmbientMeta());
  const [audioPanelTab, setAudioPanelTab] = useState<"ambient" | "playlist">("playlist");
  const customFileRef = useRef<HTMLInputElement>(null);

  const today = usePlannerStore((s) => s.currentTodayKey) || todayKey();
  const todaySessions = data.focusSessions.filter((s) => s.date === today);
  const totalMinToday = todaySessions.reduce((a, b) => a + (Number(b.durationMin) || 0), 0);
  const openTasks = data.tasks.filter((t) => t.status !== "done");

  const activeSoundsCount = getActiveAmbienceCount();

  const curH = Math.floor(timer.totalSec / 3600);
  const curM = Math.floor((timer.totalSec % 3600) / 60);
  const curS = timer.totalSec % 60;

  const updateHMS = (nextH: number, nextM: number, nextS: number) => {
    const h = Math.max(0, Math.min(23, Number.isFinite(nextH) ? nextH : 0));
    const m = Math.max(0, Math.min(59, Number.isFinite(nextM) ? nextM : 0));
    const s = Math.max(0, Math.min(59, Number.isFinite(nextS) ? nextS : 0));
    setTimerCustomSeconds(Math.max(1, h * 3600 + m * 60 + s));
  };

  const displayStr = timer.mode === "stopwatch" ? formatClock(timer.elapsedSec) : formatClock(timer.remainingSec);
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

  const handleUploadCustomAmbient = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) {
      addToast("حجم فایل صوتی باید کمتر از ۲۵ مگابایت باشد.", { type: "warn" });
      return;
    }
    try {
      const meta = await saveCustomAmbientFile(file);
      setCustomMeta(meta);
      await toggleAmbience("custom");
      bumpSound();
      addToast(`فایل صوتی «${meta.name}» ذخیره و پخش شد.`);
    } catch {
      addToast("خطا در ذخیره فایل صوتی.", { type: "error" });
    }
  };

  const customActive = isAmbienceActive("custom");
  const customVolPct = Math.round(getAmbienceVolume("custom") * 100);

  return (
    <div className="max-w-[1380px] mx-auto grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
      {/* Main Focus Stage */}
      <div
        className={clsx(
          "rounded-2xl surface-card p-6 flex flex-col items-center text-center",
          timer.zenMode ? "xl:col-span-12 min-h-[82vh] justify-center" : "xl:col-span-8"
        )}
      >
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

        {/* Custom Hours : Minutes : Seconds Picker */}
        {timer.mode === "custom" && !timer.running && (
          <div className="w-full max-w-md rounded-2xl bg-app border border-line p-4 mb-3 flex flex-col items-center gap-3">
            <div className="flex items-center justify-center gap-2 sm:gap-3" dir="ltr">
              {(
                [
                  { label: "ساعت", val: curH, max: 23, onChange: (v: number) => updateHMS(v, curM, curS) },
                  { label: "دقیقه", val: curM, max: 59, onChange: (v: number) => updateHMS(curH, v, curS) },
                  { label: "ثانیه", val: curS, max: 59, onChange: (v: number) => updateHMS(curH, curM, v) },
                ] as const
              ).map((unit, idx) => (
                <React.Fragment key={unit.label}>
                  {idx > 0 && <span className="text-xl font-bold text-ink-3 -mt-5">:</span>}
                  <div className="flex flex-col items-center gap-1">
                    <div className="flex items-center gap-1 rounded-xl bg-surface border border-line px-1.5 py-1">
                      <button
                        type="button"
                        aria-label={`کاهش ${unit.label}`}
                        onClick={() => unit.onChange(unit.val > 0 ? unit.val - 1 : unit.max)}
                        className="w-6 h-7 rounded-lg text-ink-3 hover:text-ink-1 hover:bg-surface-2 inline-flex items-center justify-center"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <input
                        type="number"
                        min={0}
                        max={unit.max}
                        value={pad2(unit.val)}
                        onFocus={(e) => e.target.select()}
                        onChange={(e) => {
                          const parsed = parseInt(e.target.value, 10);
                          unit.onChange(Number.isNaN(parsed) ? 0 : parsed);
                        }}
                        className="w-11 bg-transparent text-center font-clock text-xl font-bold text-ink-1 focus:outline-none"
                      />
                      <button
                        type="button"
                        aria-label={`افزایش ${unit.label}`}
                        onClick={() => unit.onChange(unit.val < unit.max ? unit.val + 1 : 0)}
                        className="w-6 h-7 rounded-lg text-ink-3 hover:text-ink-1 hover:bg-surface-2 inline-flex items-center justify-center"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                    <span className="text-[11px] text-ink-3">{unit.label}</span>
                  </div>
                </React.Fragment>
              ))}
            </div>

            <div className="flex items-center justify-center flex-wrap gap-1.5">
              {CUSTOM_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => setTimerCustomSeconds(p.sec)}
                  className={clsx(
                    "h-7 px-2.5 rounded-lg border text-[11px] font-bold transition",
                    timer.totalSec === p.sec
                      ? "bg-accent-soft border-accent-border text-accent"
                      : "bg-surface border-line text-ink-2 hover:text-ink-1 hover:border-line-strong"
                  )}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Progress Ring */}
        <div className="relative w-[264px] h-[264px] flex items-center justify-center my-3">
          <svg className="absolute inset-0 -rotate-90" viewBox="0 0 264 264">
            <circle cx="132" cy="132" r={r} fill="none" stroke="var(--bg-surface-2)" strokeWidth="7" />
            <circle
              cx="132"
              cy="132"
              r={r}
              fill="none"
              stroke={isBreak ? "var(--ok)" : "var(--accent)"}
              strokeWidth="7"
              strokeLinecap="round"
              strokeDasharray={circ}
              strokeDashoffset={dashOffset}
              className="transition-all duration-500"
            />
          </svg>
          <div className="flex flex-col items-center">
            <div
              className={clsx(
                "font-bold font-clock leading-none text-ink-1",
                displayStr.length > 5 ? "text-[42px]" : "text-[54px]"
              )}
              dir="ltr"
            >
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
            className="sb-field"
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
              <Check className="w-4 h-4 text-ok" />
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

      {/* Soundscape Mixer, Playlists & Sessions */}
      {!timer.zenMode && (
        <div className="xl:col-span-4 flex flex-col gap-4">
          <div className="rounded-2xl surface-card p-4">
            {/* Switch between Playlists (YouTube / Local Audio & Video) and Ambient Soundscapes */}
            <div className="grid grid-cols-2 bg-surface-2 border border-line rounded-xl p-1 gap-1 mb-3.5">
              <button
                type="button"
                onClick={() => setAudioPanelTab("playlist")}
                className={clsx(
                  "flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs transition",
                  audioPanelTab === "playlist" ? "bg-surface text-ink-1 font-bold shadow-xs" : "text-ink-2 hover:text-ink-1"
                )}
              >
                <ListMusic className="w-3.5 h-3.5 text-accent" />
                <span>پلی‌لیست پخش</span>
              </button>
              <button
                type="button"
                onClick={() => setAudioPanelTab("ambient")}
                className={clsx(
                  "flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs transition",
                  audioPanelTab === "ambient" ? "bg-surface text-ink-1 font-bold shadow-xs" : "text-ink-2 hover:text-ink-1"
                )}
              >
                <Headphones className="w-3.5 h-3.5 text-info" />
                <span>فضای صوتی {activeSoundsCount > 0 ? `(${toFaDigits(activeSoundsCount)})` : ""}</span>
              </button>
            </div>

            {audioPanelTab === "playlist" ? (
              <PlaylistPanel />
            ) : (
            <>
            <div className="flex items-start justify-between gap-2 mb-3">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-bold text-ink-1">
                  <Headphones className="w-4 h-4 text-info" />
                  <span>میکسر فضای صوتی</span>
                </h3>
                <p className="text-[11px] text-ink-3 mt-0.5">
                  ترکیب چندلایه طبیعت و تمرکز (هم‌زمان با پلی‌لیست قابل پخش است)
                </p>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  title="تست زنگ پایان تایمر"
                  onClick={() => playChimeOnce(data.settings.alarmSound)}
                  className="h-7 px-2 rounded-lg bg-surface-2 hover:bg-elevated border border-line text-[11px] text-ink-2 hover:text-ink-1 inline-flex items-center gap-1"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  <span>تست</span>
                </button>
                {activeSoundsCount > 0 && (
                  <button
                    type="button"
                    onClick={() => { stopAllAmbience(); bumpSound(); }}
                    className="h-7 px-2 rounded-lg bg-danger-soft text-danger text-[11px] font-bold inline-flex items-center gap-1"
                  >
                    <VolumeX className="w-3.5 h-3.5" />
                    <span>قطع همه</span>
                  </button>
                )}
              </div>
            </div>

            {/* Quick Atmospheric Mix Presets */}
            <div className="flex items-center flex-wrap gap-1.5 mb-3">
              {MIX_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={async () => {
                    await applyAmbiencePreset(p.mix);
                    bumpSound();
                  }}
                  className="h-7 px-2.5 rounded-lg bg-surface-2 hover:bg-elevated border border-line text-[11px] font-bold text-ink-2 hover:text-ink-1 transition"
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="flex flex-col gap-2">
              {SOUNDS.map((s) => {
                const Icon = s.icon;
                const active = isAmbienceActive(s.id);
                const volPct = Math.round(getAmbienceVolume(s.id) * 100);
                return (
                  <div
                    key={s.id}
                    className={clsx(
                      "flex flex-col gap-2 p-3 rounded-xl border transition",
                      active ? "bg-accent-soft border-accent-border" : "bg-app border-line hover:border-line-strong"
                    )}
                  >
                    <button
                      type="button"
                      onClick={async () => {
                        await toggleAmbience(s.id);
                        bumpSound();
                      }}
                      className="w-full flex items-center justify-between gap-2.5 text-right"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={clsx(
                            "w-9 h-9 rounded-xl border inline-flex items-center justify-center shrink-0 transition",
                            active
                              ? "bg-accent text-accent-fg border-accent"
                              : "bg-surface border-line text-ink-2"
                          )}
                        >
                          <Icon className="w-4 h-4" />
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-ink-1 truncate">{s.name}</div>
                          <div className="text-[11px] text-ink-3 truncate">{s.desc}</div>
                        </div>
                      </div>

                      <span
                        className={clsx(
                          "px-2 py-0.5 rounded-full text-[10.5px] font-bold font-tnum shrink-0",
                          active ? "bg-accent text-accent-fg" : "bg-surface-2 text-ink-3"
                        )}
                      >
                        {active ? `پخش · ${toFaDigits(volPct)}%` : "خاموش"}
                      </span>
                    </button>

                    <input
                      type="range"
                      min={5}
                      max={100}
                      value={volPct}
                      onChange={(e) => {
                        const v = Number(e.target.value) / 100;
                        setAmbienceVolume(s.id, v, true);
                        bumpSound();
                      }}
                      className="sb-range w-full"
                    />
                  </div>
                );
              })}

              {/* Custom Real Audio Track Slot (MP3 / WAV / OGG stored offline in IndexedDB) */}
              <div
                className={clsx(
                  "flex flex-col gap-2 p-3 rounded-xl border transition",
                  customActive ? "bg-accent-soft border-accent-border" : "bg-app border-line hover:border-line-strong"
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      if (!customMeta) {
                        customFileRef.current?.click();
                        return;
                      }
                      await toggleAmbience("custom");
                      bumpSound();
                    }}
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-right"
                  >
                    <span
                      className={clsx(
                        "w-9 h-9 rounded-xl border inline-flex items-center justify-center shrink-0 transition",
                        customActive
                          ? "bg-accent text-accent-fg border-accent"
                          : "bg-surface border-line text-ink-2"
                      )}
                    >
                      <Music className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-ink-1 truncate">
                        {customMeta ? customMeta.name : "فایل صوتی دلخواه شما"}
                      </div>
                      <div className="text-[11px] text-ink-3 truncate">
                        {customMeta ? "پخش حلقه‌ای آفلاین (ذخیره دائم)" : "آپلود صدای باران واقعی یا موزیک Lo-Fi"}
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      title="انتخاب فایل صوتی"
                      onClick={() => customFileRef.current?.click()}
                      className="h-7 px-2 rounded-lg bg-surface-2 hover:bg-elevated border border-line text-[11px] font-bold text-ink-1 inline-flex items-center gap-1"
                    >
                      <Upload className="w-3 h-3" />
                      <span>{customMeta ? "تغییر" : "آپلود"}</span>
                    </button>
                    {customMeta && (
                      <button
                        type="button"
                        title="حذف فایل"
                        onClick={async () => {
                          await removeCustomAmbientFile();
                          setCustomMeta(null);
                          bumpSound();
                          addToast("فایل صوتی دلخواه حذف شد.");
                        }}
                        className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-danger hover:bg-danger-soft"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {customMeta && (
                  <input
                    type="range"
                    min={5}
                    max={100}
                    value={customVolPct}
                    onChange={(e) => {
                      setAmbienceVolume("custom", Number(e.target.value) / 100, true);
                      bumpSound();
                    }}
                    className="sb-range w-full"
                  />
                )}

                <input
                  ref={customFileRef}
                  type="file"
                  accept="audio/*"
                  onChange={handleUploadCustomAmbient}
                  className="hidden"
                />
              </div>
            </div>
            </>
            )}
          </div>

          <div className="rounded-2xl surface-card p-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="flex items-center gap-2 text-sm font-bold text-ink-1">
                <History className="w-4 h-4 text-purple" />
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
                    <span className="px-2 py-0.5 rounded-full bg-ok-soft text-ok text-[11px] font-bold font-tnum shrink-0">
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
