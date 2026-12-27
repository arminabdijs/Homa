import React, { useState } from "react";
import { ArrowLeft, Globe, KeyRound, Loader2, ShieldCheck, UserPlus, X } from "lucide-react";
import clsx from "clsx";
import type { StudyTrack } from "../../types/planner";
import { STUDY_TRACK_LIST, THEME_LIST } from "../../lib/constants";
import { GoogleLogo } from "../ui/Primitives";
import { BrandLogo } from "../ui/BrandLogo";
import { usePlannerStore } from "../../store/usePlannerStore";

export const WelcomeOnboarding: React.FC = () => {
  const onboarded = usePlannerStore((s) => s.data.settings.onboarded);
  const currentTheme = usePlannerStore((s) => s.data.settings.theme);
  const authModalOpen = usePlannerStore((s) => s.authModalOpen);
  const setAuthModalOpen = usePlannerStore((s) => s.setAuthModalOpen);
  const setTheme = usePlannerStore((s) => s.setTheme);
  const completeOnboarding = usePlannerStore((s) => s.completeOnboarding);
  const applyStudyTrackPreset = usePlannerStore((s) => s.applyStudyTrackPreset);
  const connectGoogleAccount = usePlannerStore((s) => s.connectGoogleAccount);
  const registerUniversal = usePlannerStore((s) => s.registerUniversal);
  const loginUniversal = usePlannerStore((s) => s.loginUniversal);
  const googleProfile = usePlannerStore((s) => s.googleProfile);
  const universalUser = usePlannerStore((s) => s.universalUser);

  const [tab, setTab] = useState<"register" | "login">("register");
  const [displayName, setDisplayName] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [loadingGoogle, setLoadingGoogle] = useState(false);
  const [selectedTrack, setSelectedTrack] = useState<StudyTrack>("konkoor");

  const isFirstVisit = !onboarded && !googleProfile && !universalUser;
  const visible = isFirstVisit || authModalOpen;
  if (!visible) return null;

  const handleUniversalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    setSubmitting(true);
    try {
      const res =
        tab === "register"
          ? await registerUniversal({ identifier, password, displayName })
          : await loginUniversal({ identifier, password });
      if (!res.ok) {
        setErrorMsg(res.message);
      } else {
        setIdentifier("");
        setPassword("");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogle = async () => {
    setErrorMsg("");
    setLoadingGoogle(true);
    try {
      await connectGoogleAccount();
    } finally {
      setLoadingGoogle(false);
    }
  };

  return (
    <div
      onClick={(e) => {
        if (!isFirstVisit && e.target === e.currentTarget) setAuthModalOpen(false);
      }}
      className="fixed inset-0 z-[70] modal-overlay flex items-center justify-center p-4 animate-fade"
    >
      <div className="relative w-full max-w-[450px] max-h-[92vh] overflow-y-auto rounded-3xl elevated-card p-6 sm:p-7 animate-pop flex flex-col gap-4">
        {!isFirstVisit && (
          <button
            type="button"
            aria-label="بستن"
            onClick={() => setAuthModalOpen(false)}
            className="absolute top-4 left-4 w-8 h-8 rounded-xl text-ink-3 hover:text-ink-1 hover:bg-surface-2 inline-flex items-center justify-center transition"
          >
            <X className="w-4 h-4" />
          </button>
        )}

        {/* Brand Header */}
        <div className="flex flex-col items-center text-center gap-1.5 pt-1">
          <BrandLogo className="w-14 h-14 shadow-lg" />
          <h2 className="text-xl font-bold text-ink-1 tracking-tight">
            {isFirstVisit ? "به مدار خوش آمدید" : "ورود و همگام‌سازی سراسری"}
          </h2>
          <p className="text-xs text-ink-2 leading-6 max-w-xs">
            حساب کاربری مستقل و آزاد — قابل دسترس از هر کشور و هر آی‌پی بدون نیاز به VPN و بدون محدودیت.
          </p>
        </div>

        {isFirstVisit && (
          <div className="flex flex-col gap-1.5">
            <div className="text-[11px] font-bold text-ink-2 text-right">مسیر اصلی خود را انتخاب کنید:</div>
            <div className="grid grid-cols-3 gap-1.5">
              {STUDY_TRACK_LIST.map((tr) => (
                <button key={tr.id} type="button" onClick={() => setSelectedTrack(tr.id)} className={clsx("py-2 px-2 rounded-xl border text-[11px] font-bold transition text-center", selectedTrack === tr.id ? "bg-accent-soft border-accent text-accent" : "bg-surface-2 border-line text-ink-2 hover:text-ink-1")}>
                  {tr.shortLabel}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Auth Mode Switcher: Register vs Login */}
        <div className="grid grid-cols-2 bg-surface-2 border border-line rounded-xl p-1 gap-1">
          <button
            type="button"
            onClick={() => { setTab("register"); setErrorMsg(""); }}
            className={clsx(
              "h-9 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition",
              tab === "register" ? "bg-surface text-ink-1 shadow-xs" : "text-ink-2 hover:text-ink-1"
            )}
          >
            <UserPlus className="w-3.5 h-3.5 text-accent" />
            <span>ساخت حساب جدید</span>
          </button>
          <button
            type="button"
            onClick={() => { setTab("login"); setErrorMsg(""); }}
            className={clsx(
              "h-9 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition",
              tab === "login" ? "bg-surface text-ink-1 shadow-xs" : "text-ink-2 hover:text-ink-1"
            )}
          >
            <KeyRound className="w-3.5 h-3.5 text-ok" />
            <span>ورود به حساب</span>
          </button>
        </div>

        {/* Universal Account Form (Works everywhere without VPN or Google!) */}
        <form onSubmit={handleUniversalSubmit} className="flex flex-col gap-3">
          {tab === "register" && (
            <div>
              <label className="sb-label">نام نمایشی</label>
              <input
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="مثلاً آرمین"
                className="sb-field"
              />
            </div>
          )}

          <div>
            <label className="sb-label">ایمیل یا نام کاربری</label>
            <input
              required
              dir="ltr"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="name@example.com یا username"
              className="sb-field font-tnum text-left"
            />
          </div>

          <div>
            <label className="sb-label">رمز عبور (حداقل ۶ کاراکتر)</label>
            <input
              required
              type="password"
              dir="ltr"
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="sb-field text-left"
            />
          </div>

          {errorMsg && (
            <div className="px-3.5 py-2.5 rounded-xl bg-danger-soft border border-danger-border text-xs text-danger leading-5">
              {errorMsg}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full h-11 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-sm font-bold inline-flex items-center justify-center gap-2 transition disabled:opacity-60"
          >
            {submitting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Globe className="w-4 h-4" />
            )}
            <span>
              {submitting
                ? "در حال پردازش..."
                : tab === "register"
                ? "ساخت حساب رایگان و ورود"
                : "ورود به حساب کاربری"}
            </span>
          </button>
        </form>

        {/* Secondary Options: Quick Guest Mode + Optional Google Drive */}
        <div className="flex items-center gap-3 text-[11px] text-ink-3">
          <span className="flex-1 h-px bg-line" />
          <span>یا روش‌های دیگر</span>
          <span className="flex-1 h-px bg-line" />
        </div>

        <div className="flex flex-col gap-2.5">
          {isFirstVisit && (
            <>
              <div className="grid grid-cols-3 gap-1.5">
                {THEME_LIST.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTheme(t.id)}
                    className={clsx(
                      "h-9 px-2 rounded-xl border text-[11px] font-bold inline-flex items-center justify-center gap-1.5 transition",
                      currentTheme === t.id
                        ? "bg-accent-soft border-accent-border text-ink-1"
                        : "bg-app border-line text-ink-2 hover:border-line-strong"
                    )}
                  >
                    <span
                      className="w-4 h-4 rounded-full border border-black/15 shrink-0 flex items-center justify-center"
                      style={{ backgroundColor: t.previewBg }}
                    >
                      <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: t.previewAccent }} />
                    </span>
                    <span className="truncate">{t.label}</span>
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => { completeOnboarding({ displayName, theme: currentTheme }); applyStudyTrackPreset(selectedTrack, true); }}
                className="w-full h-10 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-ink-1 text-xs font-bold inline-flex items-center justify-center gap-2 transition"
              >
                <span>ادامه سریع بدون حساب (دسترسی به همه امکانات)</span>
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          <button
            type="button"
            disabled={loadingGoogle}
            onClick={handleGoogle}
            className="w-full h-10 px-4 rounded-xl bg-app hover:bg-surface-2 border border-line text-ink-2 hover:text-ink-1 font-bold text-xs inline-flex items-center justify-center gap-2.5 transition disabled:opacity-60"
          >
            <GoogleLogo className="w-4 h-4" />
            <span>{loadingGoogle ? "در حال اتصال به گوگل و یوتیوب..." : "ورود / ثبت‌نام با گوگل (همگام‌سازی ابری + اتصال یوتیوب)"}</span>
          </button>
        </div>

        <div className="flex items-center justify-center gap-1.5 text-[11px] text-ink-3 pt-1">
          <ShieldCheck className="w-3.5 h-3.5 text-ok shrink-0" />
          <span>تمام امکانات سایت برای همه کاربران و در تمام کشورها آزاد است.</span>
        </div>
      </div>
    </div>
  );
};
