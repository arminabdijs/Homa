import React, { useEffect, useRef, useState } from "react";
import { ArrowLeft, Globe, KeyRound, Loader2, Moon, ShieldCheck, Sun, UserPlus, X } from "lucide-react";
import clsx from "clsx";
import { mountGoogleIdButton } from "../../lib/googleSync";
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
  const connectGoogleAccount = usePlannerStore((s) => s.connectGoogleAccount);
  const finalizeGoogleLogin = usePlannerStore((s) => s.finalizeGoogleLogin);
  const registerUniversal = usePlannerStore((s) => s.registerUniversal);
  const loginUniversal = usePlannerStore((s) => s.loginUniversal);
  const googleProfile = usePlannerStore((s) => s.googleProfile);
  const universalUser = usePlannerStore((s) => s.universalUser);

  const [tab, setTab] = useState<"login" | "register">("login");
  const [displayName, setDisplayName] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [loadingGoogle, setLoadingGoogle] = useState(false);
  const [gisMounted, setGisMounted] = useState(false);
  const gisBtnRef = useRef<HTMLDivElement>(null);

  const isFirstVisit = !onboarded && !googleProfile && !universalUser;
  const visible = isFirstVisit || authModalOpen;

  useEffect(() => {
    if (!visible || !gisBtnRef.current) return;
    let cancelled = false;
    setGisMounted(false);
    mountGoogleIdButton(gisBtnRef.current, {
      theme: currentTheme === "light" ? "light" : "dark",
      onBusyChange: (b) => { if (!cancelled) setLoadingGoogle(b); },
      onSuccess: (prof) => {
        if (!cancelled) finalizeGoogleLogin(prof);
      },
    }).then((ok) => {
      if (!cancelled) setGisMounted(ok);
    });
    return () => { cancelled = true; };
  }, [visible, currentTheme, finalizeGoogleLogin]);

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

  const handleGoogleFallback = async () => {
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
      <div className="relative w-full max-w-[430px] max-h-[92vh] overflow-y-auto rounded-3xl elevated-card p-6 sm:p-7 animate-pop flex flex-col gap-4">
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
          <BrandLogo className="w-12 h-12 shadow-md" />
          <h2 className="text-lg sm:text-xl font-bold text-ink-1 tracking-tight">
            {isFirstVisit ? "به مدار خوش آمدید" : "ورود به حساب"}
          </h2>
          <p className="text-xs text-ink-2 leading-6 max-w-xs">
            با یک حساب در موبایل، تبلت و کامپیوتر همگام بمانید.
          </p>
        </div>

        {/* 1-2 CLICK OFFICIAL GOOGLE SIGN-IN AT THE VERY TOP (ZERO Consent Checkboxes!) */}
        <div className="flex flex-col items-center gap-2">
          <div
            ref={gisBtnRef}
            className={clsx(
              "w-full flex justify-center min-h-[42px]",
              loadingGoogle && "opacity-60 pointer-events-none"
            )}
          />
          {!gisMounted && (
            <button
              type="button"
              disabled={loadingGoogle}
              onClick={handleGoogleFallback}
              className="w-full h-11 px-4 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-ink-1 font-bold text-xs inline-flex items-center justify-center gap-2.5 transition disabled:opacity-60"
            >
              {loadingGoogle ? <Loader2 className="w-4 h-4 animate-spin text-accent" /> : <GoogleLogo className="w-4 h-4" />}
              <span>{loadingGoogle ? "در حال ورود با گوگل..." : "ادامه فوری با گوگل"}</span>
            </button>
          )}
          {loadingGoogle && gisMounted && (
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-accent">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>در حال ورود و همگام‌سازی حساب شما...</span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-3 text-[11px] text-ink-3">
          <span className="flex-1 h-px bg-line" />
          <span>یا با ایمیل و رمز عبور (بدون نیاز به VPN)</span>
          <span className="flex-1 h-px bg-line" />
        </div>

        {/* Auth Mode Switcher: Login vs Register */}
        <div className="grid grid-cols-2 bg-surface-2 border border-line rounded-xl p-1 gap-1">
          <button
            type="button"
            onClick={() => { setTab("login"); setErrorMsg(""); }}
            className={clsx(
              "h-8 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition",
              tab === "login" ? "bg-surface text-ink-1 shadow-xs" : "text-ink-2 hover:text-ink-1"
            )}
          >
            <KeyRound className="w-3.5 h-3.5 text-accent" />
            <span>ورود</span>
          </button>
          <button
            type="button"
            onClick={() => { setTab("register"); setErrorMsg(""); }}
            className={clsx(
              "h-8 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition",
              tab === "register" ? "bg-surface text-ink-1 shadow-xs" : "text-ink-2 hover:text-ink-1"
            )}
          >
            <UserPlus className="w-3.5 h-3.5 text-accent" />
            <span>ساخت حساب</span>
          </button>
        </div>

        <form onSubmit={handleUniversalSubmit} className="flex flex-col gap-2.5">
          {tab === "register" && (
            <div>
              <label className="sb-label">نام نمایشی</label>
              <input
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="نام شما"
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
              placeholder="name@example.com"
              className="sb-field font-tnum text-left"
            />
          </div>

          <div>
            <label className="sb-label">رمز عبور</label>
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
            className="w-full h-10 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold inline-flex items-center justify-center gap-2 transition disabled:opacity-60 mt-0.5"
          >
            {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Globe className="w-4 h-4" />}
            <span>
              {submitting ? "در حال پردازش..." : tab === "register" ? "ساخت حساب و ورود" : "ورود به حساب"}
            </span>
          </button>
        </form>

        {isFirstVisit && (
          <div className="flex flex-col gap-2 pt-1 border-t border-line">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setTheme("dark")}
                className={clsx(
                  "h-9 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-2 transition",
                  currentTheme === "dark"
                    ? "bg-accent-soft border-accent-border text-accent"
                    : "bg-app border-line text-ink-2 hover:border-line-strong"
                )}
              >
                <Moon className="w-3.5 h-3.5" />
                <span>تم تاریک</span>
              </button>
              <button
                type="button"
                onClick={() => setTheme("light")}
                className={clsx(
                  "h-9 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-2 transition",
                  currentTheme === "light"
                    ? "bg-accent-soft border-accent-border text-accent"
                    : "bg-app border-line text-ink-2 hover:border-line-strong"
                )}
              >
                <Sun className="w-3.5 h-3.5" />
                <span>تم روشن</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => completeOnboarding({ displayName, theme: currentTheme })}
              className="w-full h-9 rounded-xl bg-surface-2 hover:bg-elevated text-ink-2 hover:text-ink-1 text-xs font-bold inline-flex items-center justify-center gap-2 transition"
            >
              <span>ادامه بدون حساب</span>
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="flex items-center justify-center gap-1.5 text-[11px] text-ink-3">
          <ShieldCheck className="w-3.5 h-3.5 text-ok shrink-0" />
          <span>ورود سریع و همگام‌سازی خودکار روی همه دستگاه‌ها</span>
        </div>
      </div>
    </div>
  );
};
