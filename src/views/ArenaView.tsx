import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Award,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Crown,
  Eye,
  EyeOff,
  Flame,
  Info,
  Loader2,
  Medal,
  Play,
  Radio,
  RefreshCw,
  SlidersHorizontal,
  Target,
  Trophy,
  Users,
} from "lucide-react";
import clsx from "clsx";
import {
  computeLocalStudyMetrics,
  fetchArenaLeaderboard,
  formatStudyHoursFa,
  getCompetitorIdentity,
  sendArenaCheer,
  syncArenaStats,
  type ArenaLeaderboardEntry,
  type ArenaLeaderboardResponse,
  type ArenaPeriod,
} from "../lib/arena";
import { COLOR_SWATCHES, STUDY_TRACK_LIST, STUDY_TRACKS } from "../lib/constants";
import { diffDays, pad2, todayKey, toFaDigits } from "../lib/jalali";
import { usePlannerStore } from "../store/usePlannerStore";

export const ArenaView: React.FC = () => {
  const data = usePlannerStore((s) => s.data);
  const universalUser = usePlannerStore((s) => s.universalUser);
  const googleProfile = usePlannerStore((s) => s.googleProfile);
  const timer = usePlannerStore((s) => s.timer);
  const updateSettings = usePlannerStore((s) => s.updateSettings);
  const applyStudyTrackPreset = usePlannerStore((s) => s.applyStudyTrackPreset);
  const setRoute = usePlannerStore((s) => s.setRoute);
  const setAuthModalOpen = usePlannerStore((s) => s.setAuthModalOpen);
  const addToast = usePlannerStore((s) => s.addToast);

  const [period, setPeriod] = useState<ArenaPeriod>("today");
  const [trackFilter, setTrackFilter] = useState<string>("all");
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [board, setBoard] = useState<ArenaLeaderboardResponse | null>(null);
  const [showProfileEdit, setShowProfileEdit] = useState(false);
  const [cheeredSet, setCheeredSet] = useState<Record<string, boolean>>({});

  const [nameDraft, setNameDraft] = useState(() => data.settings.displayName || universalUser?.displayName || googleProfile?.name || "");
  const [goalHoursDraft, setGoalHoursDraft] = useState(() => Math.round(((data.settings.dailyStudyGoalMin || 240) / 60) * 2) / 2);
  const [examTitleDraft, setExamTitleDraft] = useState(() => data.settings.examTitle || "");
  const [examDateDraft, setExamDateDraft] = useState(() => data.settings.examDate || "");

  const trackRailRef = useRef<HTMLDivElement>(null);
  const liveRailRef = useRef<HTMLDivElement>(null);

  const today = todayKey();
  const myIdentity = useMemo(
    () => getCompetitorIdentity(data, universalUser, googleProfile),
    [data, universalUser, googleProfile]
  );
  const myMetrics = useMemo(() => computeLocalStudyMetrics(data, today), [data, today]);
  const myTrackCfg = STUDY_TRACKS[myIdentity.track] || STUDY_TRACKS.lifestyle;
  const dailyGoalMin = data.settings.dailyStudyGoalMin || myTrackCfg.defaultDailyGoalMin;
  const goalPct = Math.min(100, Math.round((myMetrics.todayMinutes / Math.max(30, dailyGoalMin)) * 100));

  const examDaysLeft = useMemo(() => {
    if (!data.settings.examDate) return null;
    const d = diffDays(today, data.settings.examDate);
    return Number.isFinite(d) ? d : null;
  }, [data.settings.examDate, today]);

  const loadBoard = useCallback(
    async (pushMyStatsFirst = false) => {
      setLoading((prev) => (board ? prev : true));
      if (pushMyStatsFirst) setSyncing(true);
      try {
        if (pushMyStatsFirst && data.settings.arenaOptIn !== false) {
          const activeTaskTitle = timer.linkedTaskId
            ? data.tasks.find((t) => t.id === timer.linkedTaskId)?.title || ""
            : "";
          await syncArenaStats(data, universalUser, googleProfile, {
            status: timer.running ? "studying" : "idle",
            currentSubject: activeTaskTitle || myTrackCfg.shortLabel,
            force: true,
          });
        }
        const res = await fetchArenaLeaderboard(period, trackFilter, data.settings.ytProxyUrl, today);
        setBoard(res);
      } finally {
        setLoading(false);
        setSyncing(false);
      }
    },
    [period, trackFilter, data, universalUser, googleProfile, timer.running, timer.linkedTaskId, myTrackCfg.shortLabel, today, board]
  );

  const syncedOnMountRef = useRef(false);
  useEffect(() => {
    const shouldPush = !syncedOnMountRef.current;
    syncedOnMountRef.current = true;
    loadBoard(shouldPush);
  }, [period, trackFilter]);

  useEffect(() => {
    const tid = window.setInterval(() => {
      fetchArenaLeaderboard(period, trackFilter, data.settings.ytProxyUrl, today).then((res) => {
        if (res.ok) setBoard(res);
      });
    }, 45000);
    return () => window.clearInterval(tid);
  }, [period, trackFilter, data.settings.ytProxyUrl, today]);

  const entries: ArenaLeaderboardEntry[] = board?.entries || [];
  const myEntry = useMemo(() => entries.find((e) => e.uid === myIdentity.uid) || null, [entries, myIdentity.uid]);
  const rivalAbove = useMemo(() => {
    if (!myEntry || myEntry.rank <= 1) return null;
    return entries.find((e) => e.rank === myEntry.rank - 1) || null;
  }, [entries, myEntry]);

  const gapToRivalMin = rivalAbove && myEntry ? Math.max(1, rivalAbove.minutes - myEntry.minutes + 1) : 0;
  const topThree = entries.slice(0, 3);

  const handleCheer = async (targetUid: string, targetName: string) => {
    if (cheeredSet[targetUid]) return;
    setCheeredSet((prev) => ({ ...prev, [targetUid]: true }));
    setBoard((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        entries: prev.entries.map((e) => (e.uid === targetUid ? { ...e, cheers: e.cheers + 1 } : e)),
        studyingNow: prev.studyingNow.map((u) => (u.uid === targetUid ? { ...u, cheers: u.cheers + 1 } : u)),
      };
    });
    const res = await sendArenaCheer(targetUid, data.settings.ytProxyUrl, today);
    if (res.ok) addToast(`انرژی و تشویق برای «${targetName}» ارسال شد!`);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanMin = Math.max(30, Math.min(960, Math.round(goalHoursDraft * 60)));
    updateSettings({
      displayName: nameDraft.trim() || myIdentity.name,
      dailyStudyGoalMin: cleanMin,
      examTitle: examTitleDraft.trim(),
      examDate: examDateDraft.trim(),
    });
    setShowProfileEdit(false);
    addToast("پروفایل رقابتی و هدف روزانه ذخیره شد.");
    window.setTimeout(() => loadBoard(true), 200);
  };

  const scrollRail = (ref: React.RefObject<HTMLDivElement | null>, dir: "left" | "right") => {
    const el = ref.current;
    if (!el) return;
    const step = Math.max(220, el.clientWidth * 0.65);
    el.scrollBy({ left: dir === "left" ? -step : step, behavior: "smooth" });
  };

  const handleWheelX = (e: React.WheelEvent<HTMLDivElement>) => {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.currentTarget.scrollLeft += e.deltaY;
    }
  };

  return (
    <div className="max-w-[1380px] mx-auto flex flex-col gap-5 pb-8">
      <section className="rounded-3xl surface-card p-5 lg:p-6 flex flex-col gap-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-warn-soft border border-warn/30 text-warn flex items-center justify-center shrink-0">
              <Trophy className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-xl lg:text-2xl font-bold text-ink-1 tracking-tight">لیگ و رقابت همگانی مطالعه</h2>
                {board && board.studyingNow.length > 0 && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-ok-soft border border-ok/30 text-ok text-[11px] font-bold font-tnum">
                    <span className="w-2 h-2 rounded-full bg-ok animate-pulse" />
                    <span>{toFaDigits(board.studyingNow.length)} نفر الان در حال مطالعه</span>
                  </span>
                )}
              </div>
              <p className="text-xs text-ink-2 mt-1 leading-6">
                ببینید بقیه کاربران کنکور، المپیاد، دانشگاه، مدرسه و برنامه‌نویسی امروز چقدر مطالعه کرده‌اند و با ثبت تایمر خودتان در رتبه زنده رقابت کنید.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => {
                setRoute("focus");
                addToast("به محض شروع تایمر در اتاق تمرکز، وضعیت «در حال مطالعه» شما در لیگ زنده ثبت می‌شود.");
              }}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold transition"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>شروع مطالعه زنده</span>
            </button>
            <button
              type="button"
              disabled={syncing}
              onClick={() => loadBoard(true)}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1 transition disabled:opacity-60"
            >
              <RefreshCw className={clsx("w-3.5 h-3.5", syncing && "animate-spin text-accent")} />
              <span>بروزرسانی و ثبت آمار</span>
            </button>
            <button
              type="button"
              onClick={() => setShowProfileEdit((v) => !v)}
              className={clsx(
                "inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border text-xs font-bold transition",
                showProfileEdit
                  ? "bg-accent-soft border-accent-border text-accent"
                  : "bg-surface-2 hover:bg-elevated border-line text-ink-1"
              )}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>پروفایل و مسیر من</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-2xl bg-app/75 border border-line p-3.5 flex flex-col gap-2">
            <div className="flex items-center justify-between text-[11px] text-ink-3 font-bold">
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-accent" />
                <span>مطالعه امروز من</span>
              </span>
              <span className="font-tnum text-accent">{toFaDigits(goalPct)}٪ هدف</span>
            </div>
            <div className="text-lg font-bold text-ink-1 font-tnum">
              {formatStudyHoursFa(myMetrics.todayMinutes, toFaDigits)}
            </div>
            <div className="w-full h-1.5 rounded-full bg-surface-2 overflow-hidden">
              <div className="h-full rounded-full bg-accent transition-all duration-300" style={{ width: `${goalPct}%` }} />
            </div>
            <div className="text-[10.5px] text-ink-3 font-tnum">
              هدف روزانه: {formatStudyHoursFa(dailyGoalMin, toFaDigits)} · {toFaDigits(myMetrics.todaySessions)} جلسه
            </div>
          </div>

          <div className="rounded-2xl bg-app/75 border border-line p-3.5 flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-[11px] text-ink-3 font-bold">
              <span className="inline-flex items-center gap-1">
                <Medal className="w-3.5 h-3.5 text-warn" />
                <span>رتبه فعلی من</span>
              </span>
              <span className={clsx("px-2 py-0.5 rounded-full border text-[10px]", myTrackCfg.badgeCls)}>
                {myTrackCfg.shortLabel}
              </span>
            </div>
            <div className="text-lg font-bold text-ink-1 font-tnum">
              {myEntry
                ? `رتبه ${toFaDigits(myEntry.rank)} از ${toFaDigits(board?.totalParticipants || entries.length)}`
                : data.settings.arenaOptIn === false
                ? "حالت خصوصی"
                : "ثبت نشده"}
            </div>
            <div className="text-[11px] text-ink-2 mt-auto">
              {rivalAbove ? (
                <span>
                  فقط <strong className="text-accent font-tnum">{formatStudyHoursFa(gapToRivalMin, toFaDigits)}</strong> تا رتبه {toFaDigits(rivalAbove.rank)} ({rivalAbove.name})
                </span>
              ) : myEntry?.rank === 1 ? (
                <span className="text-ok font-bold">صدرنشین فعلی لیگ هستید!</span>
              ) : (
                <span>با شروع تایمر تمرکز، رتبه زنده شما ثبت می‌شود</span>
              )}
            </div>
          </div>

          <div className="rounded-2xl bg-app/75 border border-line p-3.5 flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-[11px] text-ink-3 font-bold">
              <span className="inline-flex items-center gap-1">
                <Flame className="w-3.5 h-3.5 text-danger" />
                <span>استمرار و ۷ روز اخیر</span>
              </span>
            </div>
            <div className="text-lg font-bold text-ink-1 font-tnum">
              {toFaDigits(myMetrics.streak)} روز متوالی
            </div>
            <div className="text-[11px] text-ink-2 mt-auto font-tnum">
              مجموع هفته: <strong>{formatStudyHoursFa(myMetrics.weekMinutes, toFaDigits)}</strong>
            </div>
          </div>

          <div className="rounded-2xl bg-app/75 border border-line p-3.5 flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-[11px] text-ink-3 font-bold">
              <span className="inline-flex items-center gap-1">
                {examDaysLeft !== null && examDaysLeft >= 0 ? (
                  <Target className="w-3.5 h-3.5 text-purple" />
                ) : (
                  <Users className="w-3.5 h-3.5 text-info" />
                )}
                <span>{examDaysLeft !== null && examDaysLeft >= 0 ? (data.settings.examTitle || "شمارش معکوس هدف") : "مجموع مطالعه جمع"}</span>
              </span>
            </div>
            <div className="text-lg font-bold text-ink-1 font-tnum">
              {examDaysLeft !== null && examDaysLeft >= 0
                ? `${toFaDigits(examDaysLeft)} روز مانده`
                : formatStudyHoursFa(board?.totalCommunityMinutes || myMetrics.todayMinutes, toFaDigits)}
            </div>
            <div className="text-[11px] text-ink-2 mt-auto font-tnum">
              {toFaDigits(board?.totalParticipants || 0)} شرکت‌کننده در این جدول
            </div>
          </div>
        </div>

        {showProfileEdit && (
          <form onSubmit={handleSaveProfile} className="rounded-2xl bg-app border border-line p-4 flex flex-col gap-4 animate-fade">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="text-xs font-bold text-ink-1">تنظیم پروفایل رقابتی، مسیر مطالعه و شمارش معکوس آزمون</div>
              <button
                type="button"
                onClick={() => {
                  const next = data.settings.arenaOptIn === false;
                  updateSettings({ arenaOptIn: next });
                  addToast(next ? "حضور شما در جدول لیگ فعال شد." : "پروفایل شما از جدول عمومی مخفی شد.");
                  window.setTimeout(() => loadBoard(true), 200);
                }}
                className={clsx(
                  "inline-flex items-center gap-1.5 h-8 px-3 rounded-xl border text-[11px] font-bold transition",
                  data.settings.arenaOptIn !== false
                    ? "bg-ok-soft border-ok/30 text-ok"
                    : "bg-surface-2 border-line text-ink-2"
                )}
              >
                {data.settings.arenaOptIn !== false ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                <span>{data.settings.arenaOptIn !== false ? "نمایش در لیگ: فعال" : "نمایش در لیگ: مخفی"}</span>
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              {STUDY_TRACK_LIST.map((tr) => {
                const active = (data.settings.studyTrack || "lifestyle") === tr.id;
                return (
                  <button
                    key={tr.id}
                    type="button"
                    onClick={() => {
                      applyStudyTrackPreset(tr.id, false);
                      setGoalHoursDraft(Math.round((tr.defaultDailyGoalMin / 60) * 2) / 2);
                      if (!examTitleDraft && tr.defaultExamTitle) setExamTitleDraft(tr.defaultExamTitle);
                    }}
                    className={clsx(
                      "p-2.5 rounded-xl border text-right flex flex-col gap-1 transition",
                      active
                        ? "bg-accent-soft border-accent text-ink-1"
                        : "bg-surface-1 border-line text-ink-2 hover:border-line-strong hover:text-ink-1"
                    )}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-bold">{tr.shortLabel}</span>
                      {active && <Check className="w-3.5 h-3.5 text-accent shrink-0" />}
                    </div>
                    <span className="text-[10px] text-ink-3 line-clamp-2 leading-4">{tr.tagline}</span>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-bold text-ink-2">نام نمایشی در لیگ</label>
                <input value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} placeholder="مثلاً آرمین" maxLength={30} className="sb-field-sm" />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-bold text-ink-2">هدف مطالعه روزانه (ساعت)</label>
                <input type="number" step="0.5" min={0.5} max={16} value={goalHoursDraft} onChange={(e) => setGoalHoursDraft(Number(e.target.value) || 4)} className="sb-field-sm font-tnum" />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-bold text-ink-2">عنوان آزمون یا هدف بزرگ</label>
                <input value={examTitleDraft} onChange={(e) => setExamTitleDraft(e.target.value)} placeholder="مثلاً کنکور تیر ۱۴۰۶" maxLength={32} className="sb-field-sm" />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-bold text-ink-2">تاریخ شمسی آزمون (YYYY-MM-DD)</label>
                <input dir="ltr" value={examDateDraft} onChange={(e) => setExamDateDraft(e.target.value)} placeholder="1406-04-15" className="sb-field-sm font-en text-left" />
              </div>
            </div>

            <div className="flex items-center justify-between flex-wrap gap-3 pt-1">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold text-ink-2">رنگ آواتار:</span>
                {COLOR_SWATCHES.map((sw) => (
                  <button
                    key={sw.value}
                    type="button"
                    title={sw.label}
                    onClick={() => updateSettings({ arenaAvatarColor: sw.value })}
                    className={clsx(
                      "w-6 h-6 rounded-full border-2 transition",
                      (data.settings.arenaAvatarColor || "#4285f4") === sw.value ? "border-ink-1 scale-110" : "border-transparent"
                    )}
                    style={{ backgroundColor: sw.value }}
                  />
                ))}
              </div>
              <div className="flex items-center gap-2">
                {!universalUser && (
                  <button
                    type="button"
                    onClick={() => setAuthModalOpen(true)}
                    className="h-9 px-3 rounded-xl bg-surface-2 hover:bg-elevated border border-line text-xs font-bold text-ink-1 transition"
                  >
                    ساخت حساب تاییدشده
                  </button>
                )}
                <button type="submit" className="h-9 px-4 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold transition">
                  ذخیره و همگام‌سازی
                </button>
              </div>
            </div>
          </form>
        )}

        {board && !board.hasCloudKV && (
          <div className="rounded-2xl bg-warn-soft/70 border border-warn/30 p-3.5 flex items-start gap-2.5 text-xs text-ink-1">
            <Info className="w-4 h-4 text-warn shrink-0 mt-0.5" />
            <div className="leading-6">
              <strong>برای فعال شدن جدول رقابت بین تمام کاربران:</strong> در پنل Cloudflare Worker یک KV Namespace با نام Binding دقیقاً <code className="px-1.5 py-0.5 rounded bg-app font-en">SB_KV</code> متصل کنید و ورکر نسخه <code className="px-1.5 py-0.5 rounded bg-app font-en">5.1.0</code> را Deploy بزنید.
            </div>
          </div>
        )}
      </section>

      {board && board.studyingNow.length > 0 && (
        <section className="rounded-3xl surface-card p-4 lg:p-5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-ink-1 flex items-center gap-2">
              <Radio className="w-4 h-4 text-ok animate-pulse" />
              <span>در حال مطالعه همین الان ({toFaDigits(board.studyingNow.length)} نفر)</span>
            </h3>
            <div className="flex items-center gap-1">
              <button type="button" aria-label="اسکرول راست" onClick={() => scrollRail(liveRailRef, "right")} className="w-7 h-7 rounded-full bg-surface-2 hover:bg-elevated border border-line text-ink-2 inline-flex items-center justify-center">
                <ChevronRight className="w-4 h-4" />
              </button>
              <button type="button" aria-label="اسکرول چپ" onClick={() => scrollRail(liveRailRef, "left")} className="w-7 h-7 rounded-full bg-surface-2 hover:bg-elevated border border-line text-ink-2 inline-flex items-center justify-center">
                <ChevronLeft className="w-4 h-4" />
              </button>
            </div>
          </div>
          <div ref={liveRailRef} onWheel={handleWheelX} className="flex flex-nowrap gap-3 overflow-x-auto sb-x-scroll pb-2">
            {board.studyingNow.map((u) => {
              const tCfg = STUDY_TRACKS[u.track] || STUDY_TRACKS.lifestyle;
              return (
                <div key={u.uid} className="shrink-0 w-[235px] rounded-2xl bg-app/80 border border-line p-3 flex items-center gap-2.5">
                  <div className="relative w-10 h-10 rounded-full text-white font-bold text-sm flex items-center justify-center shrink-0" style={{ backgroundColor: u.avatarColor || "#4285f4" }}>
                    {u.name.charAt(0).toUpperCase()}
                    <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-ok ring-2 ring-app" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1 text-xs font-bold text-ink-1 truncate">
                      <span className="truncate">{u.name}</span>
                      {u.verified && <CheckCircle2 className="w-3.5 h-3.5 text-accent shrink-0" />}
                    </div>
                    <div className="text-[10.5px] text-ink-2 truncate mt-0.5">{u.currentSubject || tCfg.shortLabel}</div>
                    <div className="text-[10px] text-ink-3 font-tnum mt-0.5">امروز: {formatStudyHoursFa(u.minutes, toFaDigits)}</div>
                  </div>
                  {u.uid !== myIdentity.uid && (
                    <button
                      type="button"
                      disabled={Boolean(cheeredSet[u.uid])}
                      onClick={() => handleCheer(u.uid, u.name)}
                      title="ارسال انرژی و تشویق"
                      className={clsx(
                        "h-8 px-2 rounded-xl border text-[11px] font-bold inline-flex items-center gap-1 transition shrink-0",
                        cheeredSet[u.uid] ? "bg-danger-soft border-danger/30 text-danger" : "bg-surface-2 hover:bg-danger-soft border-line text-ink-2 hover:text-danger"
                      )}
                    >
                      <Flame className="w-3.5 h-3.5" />
                      {u.cheers > 0 && <span className="font-tnum">{toFaDigits(u.cheers)}</span>}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 bg-surface border border-line rounded-2xl p-1 shrink-0 w-fit">
          {(
            [
              ["today", "امروز (زنده)"],
              ["week", "۷ روز اخیر"],
              ["all", "کل دوران"],
            ] as Array<[ArenaPeriod, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setPeriod(id)}
              className={clsx(
                "h-8 px-3.5 rounded-xl text-xs font-bold transition whitespace-nowrap",
                period === id ? "bg-accent text-accent-fg" : "text-ink-2 hover:text-ink-1 hover:bg-surface-2"
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5 min-w-0 flex-1 md:justify-end">
          <button type="button" aria-label="اسکرول راست" onClick={() => scrollRail(trackRailRef, "right")} className="w-7 h-7 rounded-full bg-surface border border-line text-ink-2 hover:text-ink-1 inline-flex items-center justify-center shrink-0">
            <ChevronRight className="w-4 h-4" />
          </button>
          <div ref={trackRailRef} onWheel={handleWheelX} className="flex items-center gap-1.5 overflow-x-auto sb-x-scroll pb-1 min-w-0">
            <button
              type="button"
              onClick={() => setTrackFilter("all")}
              className={clsx(
                "h-8 px-3 rounded-full border text-xs font-bold whitespace-nowrap shrink-0 transition",
                trackFilter === "all" ? "bg-ink-1 text-app border-ink-1" : "bg-surface text-ink-2 border-line hover:bg-surface-2 hover:text-ink-1"
              )}
            >
              همه مسیرها {board?.trackCounts?.all ? `(${toFaDigits(board.trackCounts.all)})` : ""}
            </button>
            {STUDY_TRACK_LIST.map((tr) => {
              const cnt = board?.trackCounts?.[tr.id] || 0;
              const active = trackFilter === tr.id;
              return (
                <button
                  key={tr.id}
                  type="button"
                  onClick={() => setTrackFilter(tr.id)}
                  className={clsx(
                    "h-8 px-3 rounded-full border text-xs font-bold whitespace-nowrap shrink-0 transition",
                    active ? "bg-ink-1 text-app border-ink-1" : "bg-surface text-ink-2 border-line hover:bg-surface-2 hover:text-ink-1"
                  )}
                >
                  {tr.shortLabel} {cnt > 0 ? `(${toFaDigits(cnt)})` : ""}
                </button>
              );
            })}
          </div>
          <button type="button" aria-label="اسکرول چپ" onClick={() => scrollRail(trackRailRef, "left")} className="w-7 h-7 rounded-full bg-surface border border-line text-ink-2 hover:text-ink-1 inline-flex items-center justify-center shrink-0">
            <ChevronLeft className="w-4 h-4" />
          </button>
        </div>
      </div>

      {!loading && topThree.length > 0 && (
        <section className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          {topThree.map((item) => {
            const trCfg = STUDY_TRACKS[item.track] || STUDY_TRACKS.lifestyle;
            const isMe = item.uid === myIdentity.uid;
            const rankStyles = item.rank === 1 ? "border-warn/60 bg-warn-soft/20" : item.rank === 2 ? "border-line-strong bg-surface-1" : "border-line bg-surface-1";
            return (
              <div key={item.uid} className={clsx("rounded-3xl border p-4 flex flex-col gap-3 transition", rankStyles, isMe && "ring-2 ring-accent/50")}>
                <div className="flex items-center justify-between">
                  <span className={clsx("inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold font-tnum", item.rank === 1 ? "bg-warn text-black" : item.rank === 2 ? "bg-surface-2 text-ink-1 border border-line-strong" : "bg-surface-2 text-ink-2 border border-line")}>
                    {item.rank === 1 ? <Crown className="w-3.5 h-3.5" /> : <Award className="w-3.5 h-3.5" />}
                    <span>رتبه {toFaDigits(item.rank)}</span>
                  </span>
                  <span className={clsx("px-2 py-0.5 rounded-full border text-[10.5px] font-bold", trCfg.badgeCls)}>{trCfg.shortLabel}</span>
                </div>
                <div className="flex items-center gap-3">
                  <div className="relative w-12 h-12 rounded-2xl text-white font-bold text-base flex items-center justify-center shrink-0" style={{ backgroundColor: item.avatarColor || "#4285f4" }}>
                    {item.name.charAt(0).toUpperCase()}
                    {item.isStudyingNow && <span title="در حال مطالعه" className="absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full bg-ok ring-2 ring-app" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-sm font-bold text-ink-1 truncate">
                      <span className="truncate">{item.name}</span>
                      {item.verified && <CheckCircle2 className="w-3.5 h-3.5 text-accent shrink-0" />}
                      {isMe && <span className="text-[10px] px-1.5 py-0.5 rounded bg-accent-soft text-accent">شما</span>}
                    </div>
                    <div className="text-lg font-bold text-accent font-tnum mt-0.5">{formatStudyHoursFa(item.minutes, toFaDigits)}</div>
                  </div>
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-line/70 text-[11px] text-ink-2 font-tnum">
                  <div className="flex items-center gap-3">
                    <span>{toFaDigits(item.sessions)} جلسه</span>
                    <span>🔥 {toFaDigits(item.streak)} روز استمرار</span>
                  </div>
                  {!isMe && (
                    <button
                      type="button"
                      disabled={Boolean(cheeredSet[item.uid])}
                      onClick={() => handleCheer(item.uid, item.name)}
                      className={clsx("inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[11px] font-bold transition", cheeredSet[item.uid] ? "bg-danger-soft border-danger/30 text-danger" : "bg-surface-2 hover:bg-danger-soft border-line text-ink-2 hover:text-danger")}
                    >
                      <Flame className="w-3 h-3" />
                      <span>{item.cheers > 0 ? toFaDigits(item.cheers) : "تشویق"}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </section>
      )}

      <section className="rounded-3xl surface-card overflow-hidden">
        <div className="px-5 py-3.5 border-b border-line flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-ink-1">
            جدول رتبه‌بندی ({period === "today" ? "امروز" : period === "week" ? "۷ روز اخیر" : "کل دوران"})
          </h3>
          <span className="text-[11px] text-ink-3 font-tnum">{toFaDigits(entries.length)} شرکت‌کننده فعال</span>
        </div>

        {loading ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-ink-3">
            <Loader2 className="w-6 h-6 animate-spin text-accent" />
            <span>در حال دریافت جدول زنده رقابت...</span>
          </div>
        ) : entries.length === 0 ? (
          <div className="py-14 px-6 text-center flex flex-col items-center gap-3">
            <Trophy className="w-9 h-9 text-ink-3 opacity-60" />
            <div className="text-sm font-bold text-ink-1">هنوز کاربری در این بازه ثبت نشده است</div>
            <p className="text-xs text-ink-3 max-w-md leading-6">
              اولین نفر باشید! روی دکمه زیر کلیک کنید تا ساعت مطالعه امروز شما در جدول زنده ثبت شود و رقابت شروع شود.
            </p>
            <button type="button" onClick={() => loadBoard(true)} className="h-9 px-4 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold transition">
              ثبت آمار من در جدول
            </button>
          </div>
        ) : (
          <div className="divide-y divide-line/70">
            {entries.map((row) => {
              const trCfg = STUDY_TRACKS[row.track] || STUDY_TRACKS.lifestyle;
              const isMe = row.uid === myIdentity.uid;
              const rowPct = Math.min(100, Math.round((row.minutes / Math.max(60, period === "today" ? row.dailyGoalMin : row.dailyGoalMin * 7)) * 100));
              const hh = Math.floor(row.minutes / 60);
              const mm = row.minutes % 60;
              return (
                <div key={row.uid} className={clsx("px-4 sm:px-5 py-3 flex items-center gap-3 sm:gap-4 transition", isMe ? "bg-accent-soft/50" : "hover:bg-surface-2/40")}>
                  <div className={clsx("w-8 h-8 rounded-xl font-bold text-xs font-tnum flex items-center justify-center shrink-0", row.rank === 1 ? "bg-warn text-black" : row.rank === 2 ? "bg-surface-2 text-ink-1 border border-line-strong" : row.rank === 3 ? "bg-warn-soft text-warn border border-warn/30" : "bg-app border border-line text-ink-2")}>
                    {toFaDigits(row.rank)}
                  </div>
                  <div className="relative w-9 h-9 rounded-full text-white font-bold text-xs flex items-center justify-center shrink-0" style={{ backgroundColor: row.avatarColor || "#4285f4" }}>
                    {row.name.charAt(0).toUpperCase()}
                    {row.isStudyingNow && <span title="الان در حال مطالعه" className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-ok ring-2 ring-app" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[13px] font-bold text-ink-1 truncate">{row.name}</span>
                      {row.verified && <CheckCircle2 className="w-3.5 h-3.5 text-accent shrink-0" />}
                      {isMe && <span className="px-1.5 py-0.5 rounded bg-accent text-accent-fg text-[9.5px] font-bold">شما</span>}
                      <span className={clsx("px-2 py-0.5 rounded-full border text-[10px] font-bold", trCfg.badgeCls)}>{trCfg.shortLabel}</span>
                      {row.isStudyingNow && (
                        <span className="text-[10px] font-bold text-ok inline-flex items-center gap-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-ok animate-pulse" />
                          <span>{row.currentSubject ? `در حال مطالعه: ${row.currentSubject}` : "در حال مطالعه"}</span>
                        </span>
                      )}
                    </div>
                    <div className="mt-1.5 flex items-center gap-2">
                      <div className="flex-1 max-w-[200px] h-1.5 rounded-full bg-surface-2 overflow-hidden">
                        <div className="h-full rounded-full bg-accent" style={{ width: `${rowPct}%` }} />
                      </div>
                      <span className="text-[10.5px] text-ink-3 font-tnum">{toFaDigits(row.sessions)} جلسه · 🔥 {toFaDigits(row.streak)} روز</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0">
                    <div className="text-left" dir="ltr">
                      <div className="text-sm font-bold text-ink-1 font-tnum">{toFaDigits(hh)}:{toFaDigits(pad2(mm))}</div>
                      <div className="text-[10px] text-ink-3 text-right font-fa">ساعت</div>
                    </div>
                    {!isMe && (
                      <button
                        type="button"
                        disabled={Boolean(cheeredSet[row.uid])}
                        onClick={() => handleCheer(row.uid, row.name)}
                        title="تشویق"
                        className={clsx("h-8 px-2.5 rounded-xl border text-[11px] font-bold inline-flex items-center gap-1 transition", cheeredSet[row.uid] ? "bg-danger-soft border-danger/30 text-danger" : "bg-surface-2 hover:bg-danger-soft border-line text-ink-2 hover:text-danger")}
                      >
                        <Flame className="w-3.5 h-3.5" />
                        <span className="font-tnum">{row.cheers > 0 ? toFaDigits(row.cheers) : ""}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};

export default ArenaView;
