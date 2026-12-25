import React, { useState } from "react";
import { ArrowLeft, Brain, CalendarClock, Cloud, Moon, ShieldCheck, Sun, X } from "lucide-react";
import clsx from "clsx";
import type { ThemeMode } from "../../types/planner";
import { GoogleLogo } from "../ui/Primitives";
import { usePlannerStore } from "../../store/usePlannerStore";

export const WelcomeOnboarding: React.FC = () => {
  const onboarded = usePlannerStore((s) => s.data.settings.onboarded);
  const currentTheme = usePlannerStore((s) => s.data.settings.theme);
  const authModalOpen = usePlannerStore((s) => s.authModalOpen);
  const setAuthModalOpen = usePlannerStore((s) => s.setAuthModalOpen);
  const setTheme = usePlannerStore((s) => s.setTheme);
  const completeOnboarding = usePlannerStore((s) => s.completeOnboarding);
  const connectGoogleAccount = usePlannerStore((s) => s.connectGoogleAccount);
  const googleProfile = usePlannerStore((s) => s.googleProfile);

  const [name, setName] = useState("");
  const [loadingGoogle, setLoadingGoogle] = useState(false);

  const isFirstVisit = !onboarded && !googleProfile;
  const visible = isFirstVisit || authModalOpen;
  if (!visible) return null;

  const handleGoogle = async () => {
    setLoadingGoogle(true);
    await connectGoogleAccount();
    setLoadingGoogle(false);
  };

  return (
    <div
      onClick={(e) => {
        if (!isFirstVisit && e.target === e.currentTarget) setAuthModalOpen(false);
      }}
      className="fixed inset-0 z-[70] modal-overlay flex items-center justify-center p-4 animate-fade"
    >
      <div className="relative w-full max-w-[440px] rounded-3xl elevated-card p-6 sm:p-7 animate-pop flex flex-col gap-5">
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
        <div className="flex flex-col items-center text-center gap-2 pt-1">
          <div className="w-12 h-12 rounded-2xl bg-accent-soft border border-accent-border text-accent flex items-center justify-center">
            <Brain className="w-6 h-6" />
          </div>
          <h2 className="text-xl font-bold text-ink-1 tracking-tight">
            {isFirstVisit ? "به ذهن دوم خوش آمدید" : "ورود و همگام‌سازی ابری"}
          </h2>
          <p className="text-xs text-ink-2 leading-6 max-w-xs">
            برنامه‌ریزی روزانه، تایم‌باکسینگ ۲۴ ساعته و همگام‌سازی خودکار بین لپ‌تاپ و گوشی.
          </p>
        </div>

        {/* One-Click Google Sign-In */}
        <button
          type="button"
          disabled={loadingGoogle}
          onClick={handleGoogle}
          className="w-full h-11 px-4 rounded-xl bg-surface-2 hover:bg-elevated border border-line-strong text-ink-1 font-bold text-sm inline-flex items-center justify-center gap-3 transition disabled:opacity-60"
        >
          <GoogleLogo className="w-5 h-5" />
          <span>{loadingGoogle ? "در حال اتصال به گوگل..." : "ادامه با حساب گوگل"}</span>
        </button>

        {/* Compact Feature Trust Row */}
        <div className="grid grid-cols-3 gap-2 text-center text-[11px] text-ink-3">
          <div className="rounded-xl bg-app border border-line py-2 px-1.5 flex flex-col items-center gap-1">
            <Cloud className="w-3.5 h-3.5 text-accent" />
            <span>همگام‌سازی ابری</span>
          </div>
          <div className="rounded-xl bg-app border border-line py-2 px-1.5 flex flex-col items-center gap-1">
            <CalendarClock className="w-3.5 h-3.5 text-ok" />
            <span>چیدمان خودکار</span>
          </div>
          <div className="rounded-xl bg-app border border-line py-2 px-1.5 flex flex-col items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5 text-ink-2" />
            <span>ذخیره آفلاین</span>
          </div>
        </div>

        {isFirstVisit && (
          <>
            <div className="flex items-center gap-3 text-[11px] text-ink-3">
              <span className="flex-1 h-px bg-line" />
              <span>یا شروع سریع روی این دستگاه</span>
              <span className="flex-1 h-px bg-line" />
            </div>

            <div className="flex flex-col gap-3">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="نام شما (اختیاری)"
                className="w-full h-10 rounded-xl bg-app border border-line px-3.5 text-sm text-ink-1 placeholder:text-ink-3 focus:outline-none focus:border-accent transition"
              />

              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ["dark", "تم تاریک", Moon],
                    ["light", "تم روشن", Sun],
                  ] as Array<[ThemeMode, string, React.FC<{ className?: string }>]>
                ).map(([m, label, Icon]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setTheme(m)}
                    className={clsx(
                      "h-10 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-2 transition",
                      currentTheme === m
                        ? "bg-accent-soft border-accent-border text-accent"
                        : "bg-app border-line text-ink-2 hover:border-line-strong"
                    )}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => completeOnboarding({ displayName: name, theme: currentTheme })}
                className="w-full h-11 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-sm font-bold inline-flex items-center justify-center gap-2 transition"
              >
                <span>ورود به فضای کاری</span>
                <ArrowLeft className="w-4 h-4" />
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
