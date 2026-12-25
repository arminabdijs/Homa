import React, { useState } from "react";
import { ArrowLeft, Brain, CalendarClock, Cloud, Moon, ShieldCheck, Sparkles, Sun, X } from "lucide-react";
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
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-4 animate-fade"
    >
      <div className="relative w-full max-w-2xl rounded-3xl elevated-card overflow-hidden animate-pop grid grid-cols-1 md:grid-cols-12">
        {!isFirstVisit && (
          <button
            type="button"
            onClick={() => setAuthModalOpen(false)}
            className="absolute top-4 left-4 z-10 w-8 h-8 rounded-xl bg-surface-2/80 text-ink-2 hover:text-ink-1 inline-flex items-center justify-center transition"
          >
            <X className="w-4 h-4" />
          </button>
        )}

        {/* Right Showcase Column (RTL) */}
        <div className="md:col-span-5 bg-gradient-to-b from-accent/18 via-surface-2/70 to-surface p-6 md:p-7 flex flex-col justify-between border-b md:border-b-0 md:border-l border-line">
          <div>
            <div className="inline-flex items-center gap-2.5 mb-5">
              <div className="w-10 h-10 rounded-2xl bg-accent text-accent-fg flex items-center justify-center shadow-lg shadow-accent/25">
                <Brain className="w-5 h-5" />
              </div>
              <div>
                <div className="text-base font-bold text-ink-1 leading-tight">ذهن دوم</div>
                <div className="text-[11px] text-ink-3">فضای کاری متمرکز</div>
              </div>
            </div>

            <h2 className="text-lg font-bold text-ink-1 leading-snug mb-3">
              برنامه‌ریزی بی‌دردسر، همگام روی همه دستگاه‌ها
            </h2>
            <p className="text-xs text-ink-2 leading-6">
              همه وظایف، تایم‌باکس ۲۴ ساعته، عادات و یادداشت‌هایتان خودکار ذخیره و بین لپ‌تاپ و گوشی همگام می‌شوند.
            </p>
          </div>

          <div className="mt-6 flex flex-col gap-3 text-xs text-ink-2">
            <div className="flex items-center gap-2.5">
              <Cloud className="w-4 h-4 text-accent shrink-0" />
              <span>ذخیره خودکار و خصوصی در حساب گوگل شما</span>
            </div>
            <div className="flex items-center gap-2.5">
              <CalendarClock className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>چیدمان خودکار کارها در زمان‌های خالی روز</span>
            </div>
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="w-4 h-4 text-violet-400 shrink-0" />
              <span>کارکرد کامل حتی در حالت آفلاین</span>
            </div>
          </div>
        </div>

        {/* Left Action Column */}
        <div className="md:col-span-7 p-6 md:p-7 flex flex-col justify-center gap-5">
          <div>
            <h3 className="text-lg font-bold text-ink-1">
              {isFirstVisit ? "خوش آمدید — شروع در چند ثانیه" : "ورود و همگام‌سازی ابری"}
            </h3>
            <p className="text-xs text-ink-3 mt-1">
              با یک کلیک وارد حساب گوگل شوید تا در صورت تعویض سیستم یا ورود با موبایل، همه چیز آماده باشد.
            </p>
          </div>

          {/* Primary One-Click Google Button */}
          <button
            type="button"
            disabled={loadingGoogle}
            onClick={handleGoogle}
            className="w-full h-12 px-4 rounded-2xl bg-ink-1 text-app hover:opacity-92 font-bold text-sm inline-flex items-center justify-center gap-3 shadow-md transition disabled:opacity-60"
          >
            <GoogleLogo className="w-5 h-5" />
            <span>{loadingGoogle ? "در حال اتصال به گوگل..." : "ادامه با حساب گوگل"}</span>
          </button>

          {isFirstVisit && (
            <>
              <div className="flex items-center gap-3 text-[11px] text-ink-3">
                <span className="flex-1 h-px bg-line" />
                <span>یا شروع سریع روی این دستگاه</span>
                <span className="flex-1 h-px bg-line" />
              </div>

              <div className="flex flex-col gap-3.5">
                <div>
                  <label className="block text-xs font-bold text-ink-2 mb-1.5">نام شما (اختیاری)</label>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="مثلاً: آرمین"
                    className="w-full h-10 rounded-xl bg-app border border-line px-3.5 text-sm text-ink-1 placeholder:text-ink-3 focus:outline-none focus:border-accent transition"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-ink-2 mb-1.5">پوسته دلخواه</label>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        ["dark", "تاریک (Obsidian)", Moon],
                        ["light", "روشن (Porcelain)", Sun],
                      ] as Array<[ThemeMode, string, React.FC<{ className?: string }>]>
                    ).map(([m, label, Icon]) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setTheme(m)}
                        className={clsx(
                          "h-10 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-2 transition",
                          currentTheme === m
                            ? "bg-accent-soft border-accent text-accent"
                            : "bg-app border-line text-ink-2 hover:border-line-strong"
                        )}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => completeOnboarding({ displayName: name, theme: currentTheme })}
                  className="w-full h-11 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-ink-1 text-sm font-bold inline-flex items-center justify-center gap-2 transition"
                >
                  <Sparkles className="w-4 h-4 text-accent" />
                  <span>ورود به فضای کاری</span>
                  <ArrowLeft className="w-4 h-4" />
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
