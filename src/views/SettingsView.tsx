import React, { useEffect, useRef, useState } from "react";
import {
  Cloud,
  Clock,
  Globe,
  LocateFixed,
  Database,
  Download,
  History,
  LayoutTemplate,
  Lock,
  LogOut,
  Moon,
  Palette,
  RefreshCw,
  ShieldCheck,
  Sun,
  Table,
  Timer,
  Trash2,
  Upload,
  User,
  Volume2,
} from "lucide-react";
import clsx from "clsx";
import type { AlarmSoundType, CloudSnapshot } from "../types/planner";
import { GoogleLogo, Switch } from "../components/ui/Primitives";
import { playChimeOnce } from "../lib/audio";
import {
  getSyncMeta,
  hasCloudPassphrase,
  listCloudSnapshots,
  pullAndReconcile,
  pushToGoogleNow,
  restoreCloudSnapshot,
  setCloudPassphrase,
  signOutGoogle,
} from "../lib/googleSync";
import { formatFull, getDayParityLabel, getNowParts, pad2, todayKey, toFaDigits } from "../lib/jalali";
import {
  COMMON_TIMEZONES,
  detectLocationTimezone,
  formatOffsetBadge,
  getActiveTimezone,
  getClockState,
  stopLocationWatch,
  subscribeClock,
  syncNetworkTime,
} from "../lib/clock";
import { encryptPayload, escapeCsvCell } from "../lib/security";
import { usePlannerStore } from "../store/usePlannerStore";

function formatSyncTime(ts?: number | null): string {
  if (!ts) return "هم‌اکنون آماده همگام‌سازی";
  return new Intl.DateTimeFormat("fa-IR", {
    timeZone: getActiveTimezone(),
    hour: "2-digit",
    minute: "2-digit",
    month: "short",
    day: "numeric",
  }).format(new Date(ts));
}

export const SettingsView: React.FC = () => {
  const data = usePlannerStore((s) => s.data);
  const setTheme = usePlannerStore((s) => s.setTheme);
  const updateSettings = usePlannerStore((s) => s.updateSettings);
  const deleteTemplate = usePlannerStore((s) => s.deleteTemplate);
  const applyTemplateToDay = usePlannerStore((s) => s.applyTemplateToDay);
  const importJsonBackup = usePlannerStore((s) => s.importJsonBackup);
  const connectGoogleAccount = usePlannerStore((s) => s.connectGoogleAccount);
  const setRoute = usePlannerStore((s) => s.setRoute);
  const addToast = usePlannerStore((s) => s.addToast);
  const syncStatus = usePlannerStore((s) => s.syncStatus);
  const syncMessage = usePlannerStore((s) => s.syncMessage);
  const googleProfile = usePlannerStore((s) => s.googleProfile);

  const [passphraseInput, setPassphraseInput] = useState("");
  const [encryptionActive, setEncryptionActive] = useState(() => hasCloudPassphrase());
  const [snapshots, setSnapshots] = useState<CloudSnapshot[]>([]);
  const [loadingSnaps, setLoadingSnaps] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [clockSt, setClockSt] = useState(() => getClockState());
  const [liveTimeStr, setLiveTimeStr] = useState(() => {
    const p = getNowParts();
    return `${pad2(p.h)}:${pad2(p.m)}:${pad2(p.s)}`;
  });
  const [locating, setLocating] = useState(false);
  const checkDayAndClock = usePlannerStore((s) => s.checkDayAndClock);

  useEffect(() => {
    const update = () => {
      const p = getNowParts();
      setLiveTimeStr(`${pad2(p.h)}:${pad2(p.m)}:${pad2(p.s)}`);
    };
    update();
    const id = window.setInterval(update, 1000);
    const unsub = subscribeClock((st) => {
      setClockSt(st);
      update();
    });
    return () => {
      window.clearInterval(id);
      unsub();
    };
  }, []);
  const importRef = useRef<HTMLInputElement>(null);

  const cfg = data.settings;
  const meta = getSyncMeta();

  const handleConnectGoogle = async () => {
    setSigningIn(true);
    await connectGoogleAccount();
    setSigningIn(false);
  };

  const handleLoadSnapshots = async () => {
    setLoadingSnaps(true);
    const list = await listCloudSnapshots();
    setSnapshots(list);
    setLoadingSnaps(false);
    if (!list.length) addToast("هنوز نسخه پشتیبان روزانه‌ای ثبت نشده است.");
  };

  const handleExportJson = async (encrypted = false) => {
    const plain = JSON.stringify(data, null, 2);
    let out = plain;
    let suffix = "";
    if (encrypted) {
      if (!passphraseInput.trim()) {
        addToast("برای دانلود بکاپ رمزنگاری‌شده، ابتدا یک رمزعبور در بخش حریم خصوصی وارد کنید.", { type: "warn" });
        return;
      }
      const env = await encryptPayload(plain, passphraseInput.trim());
      out = JSON.stringify(env, null, 2);
      suffix = "-encrypted";
    }
    const blob = new Blob([out], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `second-brain-backup-${todayKey().replaceAll("/", "-")}${suffix}.json`;
    a.click();
    URL.revokeObjectURL(url);
    addToast(encrypted ? "نسخه پشتیبان رمزنگاری‌شده دانلود شد." : "فایل پشتیبان JSON دانلود شد.");
  };

  const handleExportCsv = () => {
    const headers = ["Title", "Status", "Priority", "DueDate", "EstimateMin", "SpentMin", "Tags"];
    const rows = [
      headers.map(escapeCsvCell).join(","),
      ...data.tasks.map((t) =>
        [t.title, t.status, t.priority, t.dueDate, t.estimateMin, t.spentMin, t.tags.join(";")]
          .map(escapeCsvCell)
          .join(",")
      ),
    ];
    const csv = "\uFEFF" + rows.join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `second-brain-tasks-${todayKey().replaceAll("/", "-")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    addToast("فایل CSV وظایف دانلود شد.");
  };

  const handleUploadAlarm = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2.5 * 1024 * 1024) {
      addToast("حجم فایل صوتی باید کمتر از ۲.۵ مگابایت باشد.", { type: "warn" });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        localStorage.setItem("custom_alarm_data_url", String(reader.result || ""));
        updateSettings({ alarmSound: "custom-file" });
        addToast("زنگ هشدار اختصاصی ذخیره شد.");
      } catch {
        addToast("فضای مرورگر برای ذخیره این فایل کافی نیست.", { type: "error" });
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="max-w-4xl mx-auto flex flex-col gap-6">
      {/* 1. Google Account & Automatic Cloud Sync */}
      <section className="rounded-3xl surface-card p-6">
        <div className="flex items-start justify-between flex-wrap gap-3 mb-5">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-ink-1">
              <Cloud className="w-5 h-5 text-accent" />
              <span>حساب کاربری و همگام‌سازی خودکار</span>
            </h2>
            <p className="text-xs text-ink-2 mt-1 leading-6">
              با اتصال به حساب گوگل، تمام برنامه‌ها، وظایف و عادات شما به‌صورت خودکار و خصوصی همگام می‌شوند تا روی گوشی و سیستم‌های دیگر همیشه در دسترس باشند.
            </p>
          </div>
          <span
            className={clsx(
              "px-3 py-1 rounded-full text-xs font-bold shrink-0",
              syncStatus === "synced"
                ? "bg-ok-soft text-ok"
                : syncStatus === "error"
                ? "bg-danger-soft text-danger"
                : "bg-surface-2 text-ink-2"
            )}
          >
            {syncStatus === "error" ? "خطا در همگام‌سازی" : syncMessage}
          </span>
        </div>

        {syncStatus === "error" && syncMessage && (
          <div className="mb-4 px-4 py-3 rounded-2xl bg-danger-soft border border-danger-border text-xs text-danger leading-6">
            {syncMessage}
          </div>
        )}

        {googleProfile ? (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between flex-wrap gap-4 p-4 rounded-2xl bg-app border border-line">
              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-full bg-accent-soft text-accent border border-line flex items-center justify-center font-bold overflow-hidden">
                  {googleProfile.picture ? (
                    <img src={googleProfile.picture} alt="" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                  ) : (
                    googleProfile.name.charAt(0).toUpperCase()
                  )}
                </div>
                <div>
                  <div className="text-sm font-bold text-ink-1">{googleProfile.name}</div>
                  <div className="text-xs text-ink-2 font-tnum">{googleProfile.email}</div>
                  <div className="text-[11px] text-ink-3 mt-0.5">آخرین همگام‌سازی: {formatSyncTime(meta.lastSyncedAt)}</div>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => pullAndReconcile(false, true)}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold transition"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>همگام‌سازی فوری</span>
                </button>
                <button
                  type="button"
                  onClick={handleLoadSnapshots}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1 transition"
                >
                  <History className="w-3.5 h-3.5" />
                  <span>نسخه‌های پشتیبان</span>
                </button>
                <button
                  type="button"
                  onClick={signOutGoogle}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-danger-soft text-danger hover:bg-danger hover:text-white text-xs font-bold transition"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>خروج</span>
                </button>
              </div>
            </div>

            {(loadingSnaps || snapshots.length > 0) && (
              <div className="p-4 rounded-2xl bg-app border border-line">
                <div className="text-xs font-bold text-ink-1 mb-2.5">نسخه‌های پشتیبان خودکار ابری (۵ روز اخیر)</div>
                {loadingSnaps ? (
                  <div className="text-xs text-ink-3">در حال بارگذاری...</div>
                ) : (
                  <div className="flex flex-col gap-2">
                    {snapshots.map((sn) => (
                      <div key={sn.id} className="flex items-center justify-between px-3.5 py-2 rounded-xl bg-surface border border-line text-xs">
                        <span className="font-tnum text-ink-2">{sn.name}</span>
                        <button
                          type="button"
                          onClick={() => restoreCloudSnapshot(sn.id)}
                          className="px-3 py-1 rounded-lg bg-surface-2 hover:bg-elevated border border-line text-ink-1 font-bold"
                        >
                          بازیابی
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="flex items-center justify-between flex-wrap gap-4 p-5 rounded-2xl bg-app border border-line">
            <div>
              <div className="text-sm font-bold text-ink-1">حساب گوگل خود را متصل کنید</div>
              <div className="text-xs text-ink-2 mt-1">
                تنها با یک کلیک، اطلاعات فعلی شما به‌صورت خودکار در فضای خصوصی گوگل شما ذخیره و همگام می‌شود.
              </div>
            </div>
            <button
              type="button"
              disabled={signingIn}
              onClick={handleConnectGoogle}
              className="inline-flex items-center gap-2.5 h-11 px-5 rounded-2xl bg-ink-1 text-app hover:opacity-90 text-xs font-bold shadow-md transition disabled:opacity-60"
            >
              <GoogleLogo className="w-4 h-4" />
              <span>{signingIn ? "در حال اتصال..." : "ورود با حساب گوگل"}</span>
            </button>
          </div>
        )}
      </section>

      {/* 1.5. Automatic Time, Weekday & Location Timezone */}
      <section className="rounded-3xl surface-card p-6">
        <div className="flex items-start justify-between flex-wrap gap-3 mb-4">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-ink-1">
              <Globe className="w-5 h-5 text-info" />
              <span>ساعت دقیق، تاریخ و موقعیت مکانی</span>
            </h2>
            <p className="text-xs text-ink-2 mt-1 leading-6">
              ساعت و روز هفته به‌طور خودکار با سرور شبکه همگام می‌شوند تا حتی در صورت عقب یا جلو بودن ساعت سیستم شما، زمان و تاریخ کاملاً دقیق باشند.
            </p>
          </div>
          <span
            className={clsx(
              "px-3 py-1 rounded-full text-xs font-bold shrink-0",
              clockSt.source !== "device" ? "bg-ok-soft text-ok" : "bg-surface-2 text-ink-2"
            )}
          >
            {clockSt.source === "gps"
              ? "پایش زنده موقعیت مکانی (GPS)"
              : clockSt.source === "ip"
              ? "همگام با موقعیت شبکه و ساعت دقیق"
              : clockSt.source === "server"
              ? "همگام با ساعت دقیق شبکه"
              : "ساعت سیستم"}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center p-4 rounded-2xl bg-app border border-line mb-4">
          <div className="md:col-span-5 flex items-center gap-3.5">
            <div className="px-3.5 py-2 rounded-xl bg-surface border border-line font-clock text-2xl font-bold text-accent" dir="ltr">
              {liveTimeStr}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-ink-1 truncate">{formatFull(todayKey())}</div>
              <div className="text-[11px] text-ink-3 mt-0.5 truncate">
                {getDayParityLabel(todayKey())} · <span className="font-tnum" dir="ltr">{clockSt.timezone}</span>
                {clockSt.locationLabel ? ` (${clockSt.locationLabel})` : ""}
              </div>
            </div>
          </div>

          <div className="md:col-span-7 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={locating}
              onClick={async () => {
                setLocating(true);
                const res = await detectLocationTimezone();
                setLocating(false);
                if (res.ok) {
                  updateSettings({ timezone: "auto" });
                  checkDayAndClock(true);
                }
                addToast(res.message, { type: res.ok ? "default" : "warn" });
              }}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold transition disabled:opacity-60"
            >
              <LocateFixed className="w-3.5 h-3.5" />
              <span>{locating ? "در حال تشخیص مکان..." : "تنظیم خودکار با موقعیت مکانی"}</span>
            </button>

            <button
              type="button"
              disabled={clockSt.syncing}
              onClick={async () => {
                const isAuto = (cfg.timezone || "auto") === "auto";
                const st = await syncNetworkTime(isAuto);
                checkDayAndClock(true);
                const tzNote = isAuto ? ` · منطقه زمانی: ${st.timezone}` : "";
                addToast(`${formatOffsetBadge(st.offsetMs)}${tzNote}`);
              }}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1 transition disabled:opacity-60"
            >
              <RefreshCw className={clsx("w-3.5 h-3.5", clockSt.syncing && "animate-spin")} />
              <span>همگام‌سازی ساعت</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-center">
          <div>
            <label className="block text-xs font-bold text-ink-2 mb-1.5">منطقه زمانی فعال</label>
            <select
              value={cfg.timezone || "auto"}
              onChange={(e) => {
                if (e.target.value !== "auto") stopLocationWatch();
                updateSettings({ timezone: e.target.value });
                checkDayAndClock(true);
                addToast("منطقه زمانی و تاریخ به‌روزرسانی شد.");
              }}
              className="w-full h-10 rounded-xl bg-app border border-line px-3 text-xs text-ink-1 focus:outline-none focus:border-accent"
            >
              {COMMON_TIMEZONES.map((tz) => (
                <option key={tz.value} value={tz.value}>
                  {tz.label}
                </option>
              ))}
            </select>
          </div>
          <div className="text-xs text-ink-2 bg-app border border-line rounded-xl px-3.5 py-2.5 leading-5">
            <span className="font-bold text-ink-1">وضعیت دقت ساعت: </span>
            <span>{formatOffsetBadge(clockSt.offsetMs)}</span>
          </div>
        </div>
      </section>

      {/* 2. Profile & Automatic Planning Preferences */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <section className="rounded-3xl surface-card p-5 flex flex-col gap-4">
          <h3 className="flex items-center gap-2 text-sm font-bold text-ink-1">
            <User className="w-4 h-4 text-accent" />
            <span>پروفایل و رفتار خودکار</span>
          </h3>

          <div>
            <label className="block text-xs font-bold text-ink-2 mb-1.5">نام نمایشی</label>
            <input
              value={cfg.displayName}
              onChange={(e) => updateSettings({ displayName: e.target.value })}
              placeholder="نام شما برای خوش‌آمدگویی روزانه"
              className="w-full h-10 rounded-xl bg-app border border-line px-3.5 text-sm text-ink-1 focus:outline-none focus:border-accent"
            />
          </div>

          <div className="flex items-center justify-between gap-3 py-1">
            <div>
              <div className="text-xs font-bold text-ink-1">انتقال خودکار کارهای ناتمام</div>
              <div className="text-[11px] text-ink-3 mt-0.5">کارهای انجام‌نشده دیروز صبح خودکار به امروز منتقل شوند</div>
            </div>
            <Switch
              checked={cfg.autoRollover}
              onChange={(v) => updateSettings({ autoRollover: v })}
              label="انتقال خودکار کارهای ناتمام"
            />
          </div>

          <div className="flex items-center justify-between gap-3 py-1">
            <div>
              <div className="text-xs font-bold text-ink-1">نمایش تاریخ میلادی کنار شمسی</div>
              <div className="text-[11px] text-ink-3 mt-0.5">مناسب برای هماهنگی با جلسات و پروژه‌های بین‌المللی</div>
            </div>
            <Switch
              checked={cfg.showGregorian}
              onChange={(v) => updateSettings({ showGregorian: v })}
              label="نمایش تاریخ میلادی"
            />
          </div>
        </section>

        <section className="rounded-3xl surface-card p-5 flex flex-col gap-4">
          <h3 className="flex items-center gap-2 text-sm font-bold text-ink-1">
            <Clock className="w-4 h-4 text-info" />
            <span>ساعات کاری برای چیدمان خودکار</span>
          </h3>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block text-[11px] font-bold text-ink-2 mb-1.5">شروع روز (ساعت)</label>
              <input
                type="number"
                min={4}
                max={14}
                value={cfg.workStartHour}
                onChange={(e) => updateSettings({ workStartHour: Math.max(4, Math.min(14, Number(e.target.value) || 8)) })}
                className="w-full h-10 rounded-xl bg-app border border-line px-3 text-sm font-tnum text-ink-1"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-ink-2 mb-1.5">پایان روز (ساعت)</label>
              <input
                type="number"
                min={14}
                max={24}
                value={cfg.workEndHour}
                onChange={(e) => updateSettings({ workEndHour: Math.max(14, Math.min(24, Number(e.target.value) || 22)) })}
                className="w-full h-10 rounded-xl bg-app border border-line px-3 text-sm font-tnum text-ink-1"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-ink-2 mb-1.5">فاصله بین بازه‌ها</label>
              <input
                type="number"
                min={0}
                max={45}
                value={cfg.blockBufferMin}
                onChange={(e) => updateSettings({ blockBufferMin: Math.max(0, Math.min(45, Number(e.target.value) || 10)) })}
                className="w-full h-10 rounded-xl bg-app border border-line px-3 text-sm font-tnum text-ink-1"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-ink-2 mb-2 flex items-center gap-1.5">
              <Palette className="w-3.5 h-3.5 text-purple" />
              <span>پوسته رنگی رابط کاربری</span>
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setTheme("dark")}
                className={clsx(
                  "flex items-center justify-center gap-2 h-11 rounded-xl border text-xs font-bold transition",
                  cfg.theme === "dark"
                    ? "bg-accent-soft border-accent text-accent"
                    : "bg-app border-line text-ink-2 hover:border-line-strong"
                )}
              >
                <Moon className="w-4 h-4" />
                <span>تاریک</span>
              </button>
              <button
                type="button"
                onClick={() => setTheme("light")}
                className={clsx(
                  "flex items-center justify-center gap-2 h-11 rounded-xl border text-xs font-bold transition",
                  cfg.theme === "light"
                    ? "bg-accent-soft border-accent text-accent"
                    : "bg-app border-line text-ink-2 hover:border-line-strong"
                )}
              >
                <Sun className="w-4 h-4" />
                <span>روشن</span>
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* 3. Pomodoro & Templates */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <section className="rounded-3xl surface-card p-5 flex flex-col gap-3.5">
          <h3 className="flex items-center gap-2 text-sm font-bold text-ink-1">
            <Timer className="w-4 h-4 text-warn" />
            <span>تایمر تمرکز و هشدار صوتی</span>
          </h3>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block text-[11px] font-bold text-ink-2 mb-1">تمرکز (دقیقه)</label>
              <input
                type="number"
                min={5}
                max={120}
                value={cfg.pomodoroMin}
                onChange={(e) => updateSettings({ pomodoroMin: Math.max(5, Number(e.target.value) || 25) })}
                className="w-full h-9 rounded-xl bg-app border border-line px-2.5 text-xs font-tnum text-ink-1"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-ink-2 mb-1">استراحت کوتاه</label>
              <input
                type="number"
                min={1}
                max={30}
                value={cfg.shortBreakMin}
                onChange={(e) => updateSettings({ shortBreakMin: Math.max(1, Number(e.target.value) || 5) })}
                className="w-full h-9 rounded-xl bg-app border border-line px-2.5 text-xs font-tnum text-ink-1"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-ink-2 mb-1">استراحت بلند</label>
              <input
                type="number"
                min={5}
                max={60}
                value={cfg.longBreakMin}
                onChange={(e) => updateSettings({ longBreakMin: Math.max(5, Number(e.target.value) || 15) })}
                className="w-full h-9 rounded-xl bg-app border border-line px-2.5 text-xs font-tnum text-ink-1"
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={cfg.alarmSound}
              onChange={(e) => updateSettings({ alarmSound: e.target.value as AlarmSoundType })}
              className="flex-1 h-9 rounded-xl bg-app border border-line px-3 text-xs text-ink-1"
            >
              <option value="synth-bell">زنگ کلاسیک ملایم</option>
              <option value="synth-digital">هشدار دیجیتال شفاف</option>
              <option value="synth-zen">نوای ذن آرام</option>
              <option value="custom-file">فایل صوتی انتخابی</option>
            </select>
            <button
              type="button"
              onClick={() => playChimeOnce(cfg.alarmSound)}
              className="inline-flex items-center gap-1 h-9 px-3 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1"
            >
              <Volume2 className="w-3.5 h-3.5" />
              <span>تست</span>
            </button>
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px] text-ink-3 pt-1">
            <span>فایل صوتی دلخواه (MP3/WAV)</span>
            <input type="file" accept="audio/*" onChange={handleUploadAlarm} className="max-w-[175px] text-[11px]" />
          </div>
        </section>

        <section className="rounded-3xl surface-card p-5 flex flex-col gap-3">
          <h3 className="flex items-center gap-2 text-sm font-bold text-ink-1">
            <LayoutTemplate className="w-4 h-4 text-info" />
            <span>قالب‌های برنامه روزانه</span>
          </h3>
          <div className="flex flex-col gap-2 max-h-56 overflow-y-auto">
            {data.templates.map((tpl) => (
              <div
                key={tpl.id}
                className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-app border border-line"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-bold text-ink-1 truncate">{tpl.name}</span>
                    <span
                      className={clsx(
                        "px-1.5 py-0.5 rounded-full text-[10px] font-bold shrink-0",
                        tpl.isPersonal
                          ? "bg-ok-soft text-ok"
                          : tpl.isSystem
                          ? "bg-surface-2 text-ink-3"
                          : "bg-accent-soft text-accent"
                      )}
                    >
                      {tpl.isPersonal ? "شخصی" : tpl.isSystem ? "آماده" : "سفارشی"}
                    </span>
                  </div>
                  <div className="text-[11px] text-ink-3 font-tnum mt-0.5">{toFaDigits(tpl.blocks.length)} بازه زمانی</div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      applyTemplateToDay(data.selectedDate || todayKey(), tpl.id);
                      setRoute("today");
                    }}
                    className="h-7 px-2.5 rounded-lg bg-surface-2 hover:bg-elevated border border-line text-[11px] font-bold text-ink-1"
                  >
                    اعمال
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteTemplate(tpl.id)}
                    className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-danger hover:bg-danger-soft"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* 4. Privacy Encryption & Data Export */}
      <section className="rounded-3xl surface-card p-5 flex flex-col gap-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h3 className="flex items-center gap-2 text-sm font-bold text-ink-1">
            <ShieldCheck className="w-4 h-4 text-ok" />
            <span>حریم خصوصی و مدیریت داده‌ها</span>
          </h3>
          {encryptionActive && (
            <span className="px-2.5 py-0.5 rounded-full bg-ok-soft text-ok text-[11px] font-bold">
              رمزنگاری شخصی فعال است
            </span>
          )}
        </div>

        <div className="p-3.5 rounded-2xl bg-app border border-line flex flex-col sm:flex-row sm:items-center gap-2.5">
          <input
            type="password"
            value={passphraseInput}
            onChange={(e) => setPassphraseInput(e.target.value)}
            placeholder="رمزعبور رمزنگاری شخصی (اختیاری برای قفل داده‌های ابری و بکاپ)..."
            className="flex-1 h-9 rounded-xl bg-surface border border-line px-3 text-xs text-ink-1 focus:outline-none focus:border-accent"
          />
          <button
            type="button"
            onClick={() => {
              setCloudPassphrase(passphraseInput);
              const active = hasCloudPassphrase();
              setEncryptionActive(active);
              addToast(active ? "رمزنگاری شخصی فعال شد." : "رمزنگاری شخصی غیرفعال شد.");
              if (googleProfile && active) pushToGoogleNow(true);
            }}
            className="h-9 px-4 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1 shrink-0"
          >
            اعمال رمز
          </button>
        </div>

        <div className="flex items-center justify-between flex-wrap gap-3 pt-1">
          <div className="flex items-center gap-2 text-xs text-ink-2">
            <Database className="w-4 h-4 text-ink-3" />
            <span>خروجی و بازیابی کامل اطلاعات</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => handleExportJson(false)}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1"
            >
              <Download className="w-3.5 h-3.5" />
              <span>دانلود JSON</span>
            </button>
            <button
              type="button"
              onClick={() => handleExportJson(true)}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ok"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>بکاپ رمزنگاری‌شده</span>
            </button>
            <button
              type="button"
              onClick={() => importRef.current?.click()}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>بازیابی JSON</span>
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1"
            >
              <Table className="w-3.5 h-3.5" />
              <span>خروجی CSV</span>
            </button>
            <input
              ref={importRef}
              type="file"
              accept=".json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const reader = new FileReader();
                reader.onload = async () => {
                  try {
                    await importJsonBackup(String(reader.result || ""), passphraseInput);
                    setRoute("today");
                  } catch (err) {
                    addToast(err instanceof Error ? err.message : "فایل انتخاب‌شده معتبر نیست.", { type: "error" });
                  }
                };
                reader.readAsText(file);
                e.target.value = "";
              }}
            />
          </div>
        </div>
      </section>
    </div>
  );
};
