import React, { useEffect, useRef, useState } from "react";
import {
  Cloud,
  Clock,
  Database,
  Download,
  Globe,
  History,
  LayoutTemplate,
  LocateFixed,
  Lock,
  LogOut,
  Moon,
  Palette,
  Sun,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Table,
  Timer,
  Trash2,
  Upload,
  User,
  Volume2,
} from "lucide-react";
import clsx from "clsx";
import type { AlarmSoundType, CloudSnapshot } from "../types/planner";
import { Switch } from "../components/ui/Primitives";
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
  resetToSystemTimezone,
  stopLocationWatch,
  subscribeClock,
  syncNetworkTime,
} from "../lib/clock";
import { encryptPayload, escapeCsvCell } from "../lib/security";
import {
  getUniversalLastSync,
  listUniversalSnapshots,
  pullUniversalCloud,
  rescheduleUniversalSyncInterval,
  pushUniversalCloudNow,
  restoreUniversalSnapshot,
  setUniversalPassphrase,
} from "../lib/universalAuth";
import { getPwaStatus, runPwaDiagnostics, subscribePwaStatus, triggerPwaInstall, type PwaDiagnosticReport, type PwaStatus } from "../lib/pwa";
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
  const cfg = usePlannerStore((s) => s.data.settings);
  const templates = usePlannerStore((s) => s.data.templates);
  const setTheme = usePlannerStore((s) => s.setTheme);
  const updateSettings = usePlannerStore((s) => s.updateSettings);
  const deleteTemplate = usePlannerStore((s) => s.deleteTemplate);
  const applyTemplateToDay = usePlannerStore((s) => s.applyTemplateToDay);
  const importJsonBackup = usePlannerStore((s) => s.importJsonBackup);
  const setRoute = usePlannerStore((s) => s.setRoute);
  const addToast = usePlannerStore((s) => s.addToast);
  const syncStatus = usePlannerStore((s) => s.syncStatus);
  const syncMessage = usePlannerStore((s) => s.syncMessage);
  const googleProfile = usePlannerStore((s) => s.googleProfile);
  const universalUser = usePlannerStore((s) => s.universalUser);
  const youtubeConnected = usePlannerStore((s) => s.youtubeConnected);
  const syncYouTubeAccountNow = usePlannerStore((s) => s.syncYouTubeAccountNow);
  const logoutUniversal = usePlannerStore((s) => s.logoutUniversal);
  const checkDayAndClock = usePlannerStore((s) => s.checkDayAndClock);

  const [passphraseInput, setPassphraseInput] = useState("");
  const [encryptionActive, setEncryptionActive] = useState(() => hasCloudPassphrase());
  const [snapshots, setSnapshots] = useState<CloudSnapshot[]>([]);
  const [uSnapshots, setUSnapshots] = useState<CloudSnapshot[]>([]);
  const [loadingUSnaps, setLoadingUSnaps] = useState(false);
  const [loadingSnaps, setLoadingSnaps] = useState(false);
  const [clockSt, setClockSt] = useState(() => getClockState());
  const [pwaSt, setPwaSt] = useState<PwaStatus>(() => getPwaStatus());
  const [pwaDiag, setPwaDiag] = useState<PwaDiagnosticReport | null>(null);
  const [pwaDiagBusy, setPwaDiagBusy] = useState(false);
  useEffect(() => subscribePwaStatus(setPwaSt), []);
  const [liveTimeStr, setLiveTimeStr] = useState(() => {
    const p = getNowParts();
    return `${pad2(p.h)}:${pad2(p.m)}:${pad2(p.s)}`;
  });
  const [locating, setLocating] = useState(false);
  const [customAlarmName, setCustomAlarmName] = useState(() =>
    localStorage.getItem("custom_alarm_data_url") ? "فایل صوتی ذخیره شده" : ""
  );

  const importRef = useRef<HTMLInputElement>(null);
  const alarmFileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const unsub = subscribeClock((st) => setClockSt(st));
    return () => unsub();
  }, []);

  const meta = getSyncMeta();

  const handleLoadSnapshots = async () => {
    setLoadingSnaps(true);
    const list = await listCloudSnapshots();
    setSnapshots(list);
    setLoadingSnaps(false);
    if (!list.length) addToast("هنوز نسخه پشتیبان روزانه‌ای ثبت نشده است.");
  };

  const handleExportJson = async (encrypted = false) => {
    const plain = JSON.stringify(usePlannerStore.getState().data, null, 2);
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
      ...usePlannerStore.getState().data.tasks.map((t) =>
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
        setCustomAlarmName(file.name);
        updateSettings({ alarmSound: "custom-file" });
        addToast("زنگ هشدار اختصاصی ذخیره شد.");
      } catch {
        addToast("فضای مرورگر برای ذخیره این فایل کافی نیست.", { type: "error" });
      }
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  return (
    <div className="max-w-4xl mx-auto flex flex-col gap-6">
      {/* 0. Unified Account & Cross-Device Cloud Sync (Single Entry Point via Sidebar «ورود به حساب») */}
      <section className="rounded-3xl surface-card p-6">
        <div className="flex flex-col gap-1.5 mb-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <h2 className="flex items-center gap-2 text-base font-bold text-ink-1">
              <ShieldCheck className="w-5 h-5 text-ok shrink-0" />
              <span>حساب کاربری و همگام‌سازی ابری</span>
              <span dir="ltr" className="text-[10px] font-en px-1.5 py-0.5 rounded-md bg-surface-2 text-ink-3 font-semibold">v14.58</span>
            </h2>
            <span
              className={clsx(
                "px-3 py-1 rounded-full text-xs font-bold shrink-0",
                universalUser || googleProfile
                  ? syncStatus === "error"
                    ? "bg-danger-soft text-danger"
                    : "bg-ok-soft text-ok"
                  : "bg-surface-2 text-ink-2"
              )}
            >
              {universalUser || googleProfile
                ? syncStatus === "error"
                  ? "خطا در همگام‌سازی"
                  : syncMessage || "همگام‌سازی ابری فعال"
                : "وارد نشده"}
            </span>
          </div>
          <p className="text-xs text-ink-2 leading-6">
            وظایف، تقویم، پروژه‌ها، عادت‌ها و یادداشت‌های شما به‌صورت ابری بین دستگاه‌ها همگام می‌شوند؛ تاریخچه، نشان «دیده شده» و درصد تماشای یوتیوب برای حفظ سهمیه ابر در حافظه پایدار دستگاه (IndexedDB) نگهداری می‌شوند.
          </p>
        </div>

        {syncStatus === "error" && syncMessage && (
          <div className="mb-4 px-4 py-3 rounded-2xl bg-danger-soft border border-danger-border text-xs text-danger leading-6">
            {syncMessage}
          </div>
        )}

        {universalUser || googleProfile ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-2xl bg-app border border-line">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-12 h-12 rounded-full bg-accent-soft text-accent border border-accent-border flex items-center justify-center font-bold text-base overflow-hidden shrink-0">
                  {googleProfile?.picture ? (
                    <img src={googleProfile.picture} alt="" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                  ) : (
                    (googleProfile?.name || universalUser?.displayName || "U").charAt(0).toUpperCase()
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-ink-1 truncate">
                    {googleProfile?.name || universalUser?.displayName}
                  </div>
                  <div className="text-xs text-ink-2 font-tnum truncate" dir="ltr">
                    {googleProfile?.email || universalUser?.identifier}
                  </div>
                  <div className="text-[11px] text-ink-3 mt-0.5">
                    آخرین همگام‌سازی ابری:{" "}
                    {formatSyncTime(
                      universalUser?.mode === "cloud" ? getUniversalLastSync() : meta.lastSyncedAt
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap shrink-0">
                <button
                  type="button"
                  disabled={syncStatus === "syncing"}
                  onClick={() => {
                    if (universalUser?.mode === "cloud") void pullUniversalCloud(false, true);
                    else if (googleProfile) void pullAndReconcile(false, true);
                    if (googleProfile || youtubeConnected) {
                      void syncYouTubeAccountNow({ interactive: true, showToast: true });
                    }
                  }}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold transition disabled:opacity-65"
                >
                  <RefreshCw className={clsx("w-3.5 h-3.5", syncStatus === "syncing" && "animate-spin")} />
                  <span>{syncStatus === "syncing" ? "در حال همگام‌سازی..." : "همگام‌سازی فوری"}</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (universalUser?.mode === "cloud") {
                      setLoadingUSnaps(true);
                      const list = await listUniversalSnapshots();
                      setUSnapshots(list);
                      setLoadingUSnaps(false);
                      if (!list.length) addToast("هنوز بکاپ روزانه‌ای ثبت نشده است.");
                    } else {
                      await handleLoadSnapshots();
                    }
                  }}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1 transition"
                >
                  <History className="w-3.5 h-3.5" />
                  <span>بکاپ‌های ابری</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (googleProfile) signOutGoogle();
                    logoutUniversal();
                  }}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-danger-soft text-danger hover:bg-danger hover:text-white text-xs font-bold transition"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>خروج</span>
                </button>
              </div>
            </div>

            {/* Cloud Sync Interval Selector (Preserves Cloudflare KV Daily Write Quota!) */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-app border border-line">
              <div className="min-w-0">
                <div className="text-xs font-bold text-ink-1">فاصله بررسی و ذخیره ابری</div>
                <p className="text-[11px] text-ink-3 leading-5 mt-0.5">
                  تمام تغییرات (کارها، ویدیوهای دیده‌شده، اشتراک‌ها، لایک‌ها و یادداشت‌ها) با فشرده‌سازی Gzip و کمترین مصرف سهمیه بین دسکتاپ و موبایل همگام می‌شوند (هنگام بستن تب ذخیره و هنگام باز کردن دستگاه دیگر دریافت می‌شود).
                </p>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                {[
                  { min: 5, label: "هوشمند (۵ دقیقه)" },
                  { min: 15, label: "هر ۱۵ دقیقه" },
                  { min: 30, label: "هر ۳۰ دقیقه" },
                  { min: 60, label: "هر ۱ ساعت" },
                  { min: 0, label: "فقط دستی" },
                ].map((opt) => {
                  const curMin =
                    typeof cfg.cloudSyncIntervalMin === "number"
                      ? cfg.cloudSyncIntervalMin
                      : 15;
                  const active = curMin === opt.min;
                  return (
                    <button
                      key={opt.min}
                      type="button"
                      onClick={() => {
                        updateSettings({ cloudSyncIntervalMin: opt.min });
                        rescheduleUniversalSyncInterval(opt.min);
                        addToast(
                          opt.min === 0
                            ? "همگام‌سازی ابری روی حالت دستی قرار گرفت (صفر مصرف خودکار سهمیه)."
                            : `بررسی و ذخیره ابری روی «${opt.label} در صورت تغییر» تنظیم شد.`
                        );
                      }}
                      className={clsx(
                        "h-8 px-3 rounded-xl text-[11px] font-bold border transition",
                        active
                          ? "bg-accent text-accent-fg border-accent"
                          : "bg-surface-2 hover:bg-elevated text-ink-2 border-line"
                      )}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {(loadingUSnaps || uSnapshots.length > 0) && (
              <div className="p-4 rounded-2xl bg-app border border-line">
                <div className="text-xs font-bold text-ink-1 mb-2.5">بکاپ‌های روزانه ابری</div>
                {loadingUSnaps ? (
                  <div className="text-xs text-ink-3">در حال بارگذاری...</div>
                ) : (
                  <div className="flex flex-col gap-2">
                    {uSnapshots.map((sn) => (
                      <div key={sn.id} className="flex items-center justify-between px-3.5 py-2 rounded-xl bg-surface border border-line text-xs">
                        <span className="font-tnum text-ink-2">{sn.name}</span>
                        <button
                          type="button"
                          onClick={() => restoreUniversalSnapshot(sn.id)}
                          className="h-7 px-3 rounded-lg bg-surface-2 hover:bg-elevated border border-line text-ink-1 font-bold"
                        >
                          بازیابی
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {(loadingSnaps || snapshots.length > 0) && (
              <div className="p-4 rounded-2xl bg-app border border-line">
                <div className="text-xs font-bold text-ink-1 mb-2.5">بکاپ‌های گوگل درایو</div>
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
                          className="h-7 px-3 rounded-lg bg-surface-2 hover:bg-elevated border border-line text-ink-1 font-bold"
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
          <div className="flex items-center gap-3 p-4 rounded-2xl bg-app border border-line text-xs text-ink-2 leading-6">
            <User className="w-5 h-5 text-accent shrink-0" />
            <span>
              هنوز وارد حساب کاربری نشده‌اید. برای ورود یکپارچه (گوگل یا ایمیل) و همگام‌سازی ویدیوهای دیده‌شده بین تمام دستگاه‌ها، از دکمه <strong className="text-ink-1">«ورود به حساب»</strong> در پایین منوی کناری استفاده کنید.
            </span>
          </div>
        )}
      </section>

      {/* 1.2. PWA App Installation & Chrome Shortcut Card */}
      <section className="rounded-3xl surface-card p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-base font-bold text-ink-1">
              <Smartphone className="w-5 h-5 text-accent shrink-0" />
              <span>نصب روی گوشی و دسکتاپ (اپلیکیشن مستقل و میانبر)</span>
            </h2>
            <p className="text-xs text-ink-2 leading-6 mt-1">
              هَما به‌طور کامل با استاندارد PWA پیکربندی شده است تا هم به‌صورت <strong>اپلیکیشن مستقل (Install)</strong> و هم به‌صورت <strong>میانبر کروم (Create shortcut)</strong> با آیکون استاندارد و اجرای سریع آفلاین نصب شود.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {pwaSt.isStandalone ? (
              <span className="px-3 py-1.5 rounded-full bg-ok-soft text-ok text-xs font-bold">
                نصب‌شده (حالت اپلیکیشن مستقل)
              </span>
            ) : pwaSt.canInstall ? (
              <button
                type="button"
                disabled={pwaSt.installing}
                onClick={async () => {
                  const res = await triggerPwaInstall();
                  if (res === "accepted") addToast("در حال نصب اپلیکیشن هَما روی دستگاه شما...");
                }}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold transition disabled:opacity-60"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{pwaSt.installing ? "در حال نصب..." : "نصب مستقیم اپلیکیشن"}</span>
              </button>
            ) : (
              <span className="px-3 py-1.5 rounded-full bg-surface-2 text-ink-2 text-xs font-bold">
                قابل نصب از منوی مرورگر
              </span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-4 text-xs">
          <div className="p-3.5 rounded-2xl bg-app border border-line">
            <div className="font-bold text-ink-1 mb-1">۱. نصب روی کامپیوتر (Chrome / Brave / Edge)</div>
            <p className="text-ink-2 leading-6">
              روی آیکون نصب سمت چپ/راست نوار آدرس بزنید یا از منوی مرورگر مسیر <strong>Save and share ← Install page as app</strong> را انتخاب کنید. اگر در نوار آدرس <strong>Open in app</strong> می‌بینید، نسخه قبلی هنوز نصب است؛ در <code className="px-1 rounded bg-surface-2 font-en" dir="ltr">brave://apps</code> یا <code className="px-1 rounded bg-surface-2 font-en" dir="ltr">chrome://apps</code> نسخه قبلی را حذف و دوباره نصب کنید.
            </p>
          </div>
          <div className="p-3.5 rounded-2xl bg-app border border-line">
            <div className="font-bold text-ink-1 mb-1">۲. نصب روی گوشی (اپلیکیشن مستقل یا میانبر)</div>
            <p className="text-ink-2 leading-6">
              در Chrome اندروید پس از خاموش کردن قفل چیدمان صفحه اصلی، از منوی <strong>⋮</strong> ← <strong>Add to Home screen</strong> گزینه <strong>Install</strong> را بزنید. اگر به‌جای نصب اپلیکیشن مستقل، میانبر ساخته شد، یعنی سرویس <strong>Google Play</strong> روی VPN شما به سرور WebAPK وصل نشده است (در تنظیمات VPN، اپلیکیشن‌های Chrome و Google Play Store و Google Play Services را در تونل قرار دهید).
            </p>
          </div>
        </div>

        <div className="mt-3 pt-3 border-t border-line flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[11px] text-ink-3">تست فنی فایل‌های PWA روی همین دستگاه:</span>
            <button
              type="button"
              disabled={pwaDiagBusy}
              onClick={async () => {
                setPwaDiagBusy(true);
                try {
                  const rep = await runPwaDiagnostics();
                  setPwaDiag(rep);
                } finally {
                  setPwaDiagBusy(false);
                }
              }}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-[11px] font-bold text-ink-1 transition disabled:opacity-60"
            >
              <RefreshCw className={clsx("w-3 h-3", pwaDiagBusy && "animate-spin")} />
              <span>{pwaDiagBusy ? "در حال بررسی..." : "بررسی سلامت نصب PWA"}</span>
            </button>
          </div>
          {pwaDiag && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
              <div className={clsx("px-2.5 py-2 rounded-xl border", pwaDiag.swRegistered ? "bg-ok-soft/60 border-ok/30 text-ok" : "bg-danger-soft border-danger-border text-danger")}>
                سرویس‌ورکر: {pwaDiag.swControlling ? "فعال" : pwaDiag.swRegistered ? "ثبت‌شده" : "غیرفعال"}
              </div>
              <div className={clsx("px-2.5 py-2 rounded-xl border", pwaDiag.manifestOk ? "bg-ok-soft/60 border-ok/30 text-ok" : "bg-danger-soft border-danger-border text-danger")}>
                مانیفست: {pwaDiag.manifestOk ? pwaDiag.manifestDisplay : "خطا"}
              </div>
              <div className={clsx("px-2.5 py-2 rounded-xl border", pwaDiag.iconsOk ? "bg-ok-soft/60 border-ok/30 text-ok" : "bg-danger-soft border-danger-border text-danger")}>
                آیکون‌ها: {pwaDiag.iconsDetail}
              </div>
              <div className={clsx("px-2.5 py-2 rounded-xl border", pwaDiag.httpsOk ? "bg-ok-soft/60 border-ok/30 text-ok" : "bg-danger-soft border-danger-border text-danger")}>
                بستر HTTPS: {pwaDiag.httpsOk ? "تایید" : "خطا"}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* 1.5. Automatic Time, Weekday & Location Timezone */}
      <section className="rounded-3xl surface-card p-6">
        <div className="flex flex-col gap-1.5 mb-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-base font-bold text-ink-1">
              <Globe className="w-5 h-5 text-info shrink-0" />
              <span>ساعت دقیق، تاریخ و موقعیت مکانی</span>
            </h2>
            <span
              className={clsx(
                "px-3 py-1 rounded-full text-xs font-bold shrink-0",
                clockSt.source !== "device" ? "bg-ok-soft text-ok" : "bg-surface-2 text-ink-2"
              )}
            >
              {clockSt.source === "gps"
                ? "GPS دقیق (مقاوم در برابر VPN)"
                : clockSt.source === "server"
                ? "ساعت UTC شبکه (مقاوم در برابر VPN)"
                : "ساعت سیستم"}
            </span>
          </div>
          <p className="text-xs text-ink-2 leading-6">
            زمان دقیق از سرور جهانی UTC دریافت می‌شود (برای اصلاح عقب یا جلو بودن ساعت سیستم) و منطقه زمانی فقط از GPS دقیق یا سیستم‌عامل خوانده می‌شود؛ بنابراین روشن بودن VPN هیچ تغییری در ساعت و تاریخ شما ایجاد نمی‌کند.
          </p>
        </div>

        {/* Live Clock + Action Buttons Row */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-4 rounded-2xl bg-app border border-line mb-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className="h-12 px-4 rounded-xl bg-surface border border-line font-clock text-2xl font-bold text-accent inline-flex items-center justify-center shrink-0"
              dir="ltr"
            >
              {liveTimeStr}
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold text-ink-1 leading-snug">{formatFull(todayKey())}</div>
              <div className="flex items-center flex-wrap gap-x-1.5 gap-y-0.5 text-xs text-ink-3 mt-0.5">
                <span>{getDayParityLabel(todayKey())}</span>
                <span>·</span>
                <span className="font-tnum text-ink-2" dir="ltr">{clockSt.timezone}</span>
                {clockSt.locationLabel && (
                  <>
                    <span>·</span>
                    <span className="text-ink-3">{clockSt.locationLabel}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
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
              className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold transition disabled:opacity-60"
            >
              <LocateFixed className="w-4 h-4 shrink-0" />
              <span>{locating ? "در حال تشخیص..." : "تنظیم خودکار با موقعیت مکانی"}</span>
            </button>

            <button
              type="button"
              disabled={clockSt.syncing}
              onClick={async () => {
                const st = await syncNetworkTime();
                checkDayAndClock(true);
                addToast(`${formatOffsetBadge(st.offsetMs)} · ${st.timezone}`);
              }}
              className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1 transition disabled:opacity-60"
            >
              <RefreshCw className={clsx("w-4 h-4 shrink-0", clockSt.syncing && "animate-spin")} />
              <span>همگام‌سازی ساعت</span>
            </button>
          </div>
        </div>

        {/* Pixel-Aligned 2-Column Row: Both columns have identical .sb-label + h-10 control */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
          <div>
            <label htmlFor="tzSelectField" className="sb-label">منطقه زمانی فعال</label>
            <select
              id="tzSelectField"
              value={cfg.timezone || "auto"}
              onChange={(e) => {
                if (e.target.value === "auto") {
                  resetToSystemTimezone();
                } else {
                  stopLocationWatch();
                }
                updateSettings({ timezone: e.target.value });
                checkDayAndClock(true);
                addToast("منطقه زمانی و تاریخ به‌روزرسانی شد.");
              }}
              className="sb-field"
            >
              {COMMON_TIMEZONES.map((tz) => (
                <option key={tz.value} value={tz.value}>
                  {tz.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <span className="sb-label">وضعیت دقت ساعت</span>
            <div className="h-10 w-full rounded-xl bg-app border border-line px-3.5 flex items-center justify-between gap-2 text-xs text-ink-2">
              <span className="truncate">{formatOffsetBadge(clockSt.offsetMs)}</span>
              <span className="font-tnum text-[11px] text-ink-3 shrink-0" dir="ltr">
                {clockSt.timezone}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* 2. Profile & Automatic Planning Preferences */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-stretch">
        <section className="rounded-3xl surface-card p-5 flex flex-col gap-4">
          <h3 className="flex items-center gap-2 text-sm font-bold text-ink-1">
            <User className="w-4 h-4 text-accent" />
            <span>پروفایل و رفتار خودکار</span>
          </h3>

          <div>
            <label htmlFor="displayNameField" className="sb-label">نام نمایشی</label>
            <input
              id="displayNameField"
              value={cfg.displayName}
              onChange={(e) => updateSettings({ displayName: e.target.value })}
              placeholder="نام شما برای خوش‌آمدگویی روزانه"
              className="sb-field"
            />
          </div>

          <div className="flex items-center justify-between gap-3 py-1">
            <div className="min-w-0">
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
            <div className="min-w-0">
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
            <span>ساعات کاری و ظاهر</span>
          </h3>

          <div className="grid grid-cols-3 gap-2.5 items-end">
            <div>
              <label htmlFor="workStartField" className="sb-label truncate">شروع روز</label>
              <input
                id="workStartField"
                type="number"
                dir="ltr"
                min={4}
                max={14}
                value={cfg.workStartHour}
                onChange={(e) => updateSettings({ workStartHour: Math.max(4, Math.min(14, Number(e.target.value) || 8)) })}
                className="sb-field font-tnum text-center"
              />
            </div>
            <div>
              <label htmlFor="workEndField" className="sb-label truncate">پایان روز</label>
              <input
                id="workEndField"
                type="number"
                dir="ltr"
                min={14}
                max={24}
                value={cfg.workEndHour}
                onChange={(e) => updateSettings({ workEndHour: Math.max(14, Math.min(24, Number(e.target.value) || 22)) })}
                className="sb-field font-tnum text-center"
              />
            </div>
            <div>
              <label htmlFor="workBufField" className="sb-label truncate">فاصله (دقیقه)</label>
              <input
                id="workBufField"
                type="number"
                dir="ltr"
                min={0}
                max={45}
                value={cfg.blockBufferMin}
                onChange={(e) => updateSettings({ blockBufferMin: Math.max(0, Math.min(45, Number(e.target.value) || 10)) })}
                className="sb-field font-tnum text-center"
              />
            </div>
          </div>

          <div className="mt-auto pt-2">
            <span className="sb-label flex items-center gap-1.5">
              <Palette className="w-3.5 h-3.5 text-accent" />
              <span>پوسته رابط کاربری</span>
            </span>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setTheme("dark")}
                className={clsx(
                  "flex items-center justify-center gap-2 h-10 rounded-xl border text-xs font-bold transition",
                  cfg.theme === "dark"
                    ? "bg-accent-soft border-accent text-accent"
                    : "bg-app border-line text-ink-2 hover:border-line-strong hover:text-ink-1"
                )}
              >
                <Moon className="w-4 h-4" />
                <span>تاریک</span>
              </button>
              <button
                type="button"
                onClick={() => setTheme("light")}
                className={clsx(
                  "flex items-center justify-center gap-2 h-10 rounded-xl border text-xs font-bold transition",
                  cfg.theme === "light"
                    ? "bg-accent-soft border-accent text-accent"
                    : "bg-app border-line text-ink-2 hover:border-line-strong hover:text-ink-1"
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
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-stretch">
        <section className="rounded-3xl surface-card p-5 flex flex-col gap-4">
          <h3 className="flex items-center gap-2 text-sm font-bold text-ink-1">
            <Timer className="w-4 h-4 text-warn" />
            <span>تایمر تمرکز و هشدار صوتی</span>
          </h3>

          <div className="grid grid-cols-3 gap-2.5 items-end">
            <div>
              <label htmlFor="pomoMinField" className="sb-label truncate">تمرکز (دقیقه)</label>
              <input
                id="pomoMinField"
                type="number"
                dir="ltr"
                min={5}
                max={120}
                value={cfg.pomodoroMin}
                onChange={(e) => updateSettings({ pomodoroMin: Math.max(5, Number(e.target.value) || 25) })}
                className="sb-field font-tnum text-center"
              />
            </div>
            <div>
              <label htmlFor="shortBreakField" className="sb-label truncate">استراحت کوتاه</label>
              <input
                id="shortBreakField"
                type="number"
                dir="ltr"
                min={1}
                max={30}
                value={cfg.shortBreakMin}
                onChange={(e) => updateSettings({ shortBreakMin: Math.max(1, Number(e.target.value) || 5) })}
                className="sb-field font-tnum text-center"
              />
            </div>
            <div>
              <label htmlFor="longBreakField" className="sb-label truncate">استراحت بلند</label>
              <input
                id="longBreakField"
                type="number"
                dir="ltr"
                min={5}
                max={60}
                value={cfg.longBreakMin}
                onChange={(e) => updateSettings({ longBreakMin: Math.max(5, Number(e.target.value) || 15) })}
                className="sb-field font-tnum text-center"
              />
            </div>
          </div>

          <div>
            <label htmlFor="alarmSoundField" className="sb-label">صدای هشدار پایان تایمر</label>
            <div className="flex items-center gap-2">
              <select
                id="alarmSoundField"
                value={cfg.alarmSound}
                onChange={(e) => updateSettings({ alarmSound: e.target.value as AlarmSoundType })}
                className="sb-field flex-1 min-w-0 w-auto"
              >
                <option value="synth-bell">زنگ کلاسیک ملایم</option>
                <option value="synth-digital">هشدار دیجیتال شفاف</option>
                <option value="synth-zen">نوای ذن آرام</option>
                <option value="custom-file">فایل صوتی انتخابی</option>
              </select>
              <button
                type="button"
                onClick={() => playChimeOnce(cfg.alarmSound)}
                className="inline-flex items-center justify-center gap-1.5 h-10 px-3.5 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1 shrink-0"
              >
                <Volume2 className="w-3.5 h-3.5" />
                <span>تست</span>
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 pt-1">
            <div className="min-w-0">
              <div className="text-xs text-ink-2">فایل صوتی دلخواه (MP3/WAV)</div>
              {customAlarmName && <div className="text-[11px] text-ok truncate mt-0.5">{customAlarmName}</div>}
            </div>
            <button
              type="button"
              onClick={() => alarmFileRef.current?.click()}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1 shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>انتخاب فایل</span>
            </button>
            <input ref={alarmFileRef} type="file" accept="audio/*" onChange={handleUploadAlarm} className="hidden" />
          </div>
        </section>

        <section className="rounded-3xl surface-card p-5 flex flex-col gap-3.5">
          <h3 className="flex items-center gap-2 text-sm font-bold text-ink-1">
            <LayoutTemplate className="w-4 h-4 text-info" />
            <span>قالب‌های برنامه روزانه</span>
          </h3>
          <div className="flex flex-col gap-2 max-h-60 overflow-y-auto">
            {templates.map((tpl) => (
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
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      applyTemplateToDay(usePlannerStore.getState().data.selectedDate || todayKey(), tpl.id);
                      setRoute("today");
                    }}
                    className="h-8 px-3 rounded-lg bg-surface-2 hover:bg-elevated border border-line text-[11px] font-bold text-ink-1"
                  >
                    اعمال
                  </button>
                  <button
                    type="button"
                    aria-label="حذف قالب"
                    onClick={() => deleteTemplate(tpl.id)}
                    className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-danger hover:bg-danger-soft"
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

        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          <input
            type="password"
            value={passphraseInput}
            onChange={(e) => setPassphraseInput(e.target.value)}
            placeholder="رمزعبور رمزنگاری شخصی (اختیاری برای قفل داده‌های ابری و بکاپ)..."
            className="sb-field flex-1 min-w-0 w-auto"
          />
          <button
            type="button"
            onClick={() => {
              setCloudPassphrase(passphraseInput);
              setUniversalPassphrase(passphraseInput);
              const active = hasCloudPassphrase();
              setEncryptionActive(active);
              addToast(active ? "رمزنگاری شخصی فعال شد." : "رمزنگاری شخصی غیرفعال شد.");
              if (googleProfile && active) pushToGoogleNow(true);
              if (universalUser?.mode === "cloud" && active) pushUniversalCloudNow(true);
            }}
            className="h-10 px-5 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1 shrink-0"
          >
            اعمال رمز
          </button>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-line">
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
