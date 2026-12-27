import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Award,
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
  UserCheck,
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
import { COLOR_SWATCHES } from "../lib/constants";
import { diffDays, pad2, todayKey, toFaDigits } from "../lib/jalali";
import { usePlannerStore } from "../store/usePlannerStore";

export const ArenaView: React.FC = () => {
  const data = usePlannerStore((s) => s.data);
  const universalUser = usePlannerStore((s) => s.universalUser);
  const googleProfile = usePlannerStore((s) => s.googleProfile);
  const timer = usePlannerStore((s) => s.timer);
  const updateSettings = usePlannerStore((s) => s.updateSettings);
  const setRoute = usePlannerStore((s) => s.setRoute);
  const addToast = usePlannerStore((s) => s.addToast);

  const [period, setPeriod] = useState<ArenaPeriod>("today");
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [board, setBoard] = useState<ArenaLeaderboardResponse | null>(null);
  const [showProfileEdit, setShowProfileEdit] = useState(false);
  const [cheeredSet, setCheeredSet] = useState<Record<string, boolean>>({});

  const [nameDraft, setNameDraft] = useState(() => data.settings.displayName || googleProfile?.name || universalUser?.displayName || "");
  const [goalHoursDraft, setGoalHoursDraft] = useState(() => Math.round(((data.settings.dailyStudyGoalMin || 240) / 60) * 2) / 2);
  const [examTitleDraft, setExamTitleDraft] = useState(() => data.settings.examTitle || "");
  const [examDateDraft, setExamDateDraft] = useState(() => data.settings.examDate || "");

  const liveRailRef = useRef<HTMLDivElement>(null);

  const today = todayKey();
  const myIdentity = useMemo(
    () => getCompetitorIdentity(data, universalUser, googleProfile),
    [data, universalUser, googleProfile]
  );
  const myMetrics = useMemo(() => computeLocalStudyMetrics(data, today), [data, today]);
  const dailyGoalMin = data.settings.dailyStudyGoalMin || 240;
  const goalPct = Math.min(100, Math.round((myMetrics.todayMinutes / Math.max(30, dailyGoalMin)) * 100));

  const examDaysLeft = useMemo(() => {
    if (!data.settings.examDate) return null;
    const d = diffDays(today, data.settings.examDate);
    return Number.isFinite(d) ? d : null;
  }, [data.settings.examDate, today]);

  const loadBoard = useCallback(
    async (pushMyStatsFirst = false, allowGuestZero = false) => {
      setLoading((prev) => (board ? prev : true));
      if (pushMyStatsFirst) setSyncing(true);
      try {
        if (pushMyStatsFirst && data.settings.arenaOptIn !== false) {
          const activeTaskTitle = timer.linkedTaskId
            ? data.tasks.find((t) => t.id === timer.linkedTaskId)?.title || ""
            : "";
          const snap = await syncArenaStats(data, universalUser, googleProfile, {
            status: timer.running ? "studying" : "idle",
            currentSubject: activeTaskTitle,
            force: true,
            allowGuestZero,
          });
          if (snap?.canonicalUid && snap.canonicalUid !== data.settings.arenaUid) {
            updateSettings({ arenaUid: snap.canonicalUid });
          }
        }
        const res = await fetchArenaLeaderboard(period, data.settings.ytProxyUrl, today);
        setBoard(res);
      } finally {
        setLoading(false);
        setSyncing(false);
      }
    },
    [period, data, universalUser, googleProfile, timer.running, timer.linkedTaskId, today, board, updateSettings]
  );

  const syncedOnMountRef = useRef(false);
  useEffect(() => {
    const shouldPush = !syncedOnMountRef.current;
    syncedOnMountRef.current = true;
    loadBoard(shouldPush, false);
  }, [period]);

  useEffect(() => {
    const tid = window.setInterval(() => {
      fetchArenaLeaderboard(period, data.settings.ytProxyUrl, today).then((res) => {
        if (res.ok) setBoard(res);
      });
    }, 45000);
    return () => window.clearInterval(tid);
  }, [period, data.settings.ytProxyUrl, today]);

  const entries: ArenaLeaderboardEntry[] = board?.entries || [];
  const myEntry = useMemo(
    () =>
      entries.find(
        (e) =>
          e.uid === myIdentity.uid ||
          (data.settings.arenaUid && e.uid === data.settings.arenaUid) ||
          myIdentity.mergeFromUids.includes(e.uid)
      ) || null,
    [entries, myIdentity.uid, myIdentity.mergeFromUids, data.settings.arenaUid]
  );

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
    addToast("پروفایل و هدف روزانه ذخیره شد.");
    window.setTimeout(() => loadBoard(true, true), 200);
  };

  const scrollRail = (ref: React.RefObject<HTMLDivElement | null>, dir: "left" | "right") => {
    const el = ref.current;
    if (!el) return;
    const step = Math.max(220, el.clientWidth * 0.65);
    el.scrollBy({ left: dir === "left" ? -step : step, behavior: "smooth" });
  };

  const renderAvatar = (name: string, color: string, avatarUrl?: string, sizeCls = "w-10 h-10 text-sm", isLive = false) => (
    <div
      className={clsx("relative rounded-full text-white font-bold flex items-center justify-center shrink-0 overflow-hidden", sizeCls)}
      style={{ backgroundColor: color || "#2563eb" }}
    >
      {avatarUrl ? (
        <img src={avatarUrl} alt="" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
      ) : (
        (name || "U").charAt(0).toUpperCase()
      )}
      {isLive && <span title="در حال تمرکز" className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-ok ring-2 ring-app" />}
    </div>
  );

  return (
    <div className="max-w-[1320px] mx-auto flex flex-col gap-5 pb-8">
      <section className="rounded-3xl surface-card p-4 sm:p-5 lg:p-6 flex flex-col gap-4 sm:gap-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-2xl bg-accent-soft border border-accent-border text-accent flex items-center justify-center shrink-0">
              <Trophy className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg sm:text-xl font-bold text-ink-1 tracking-tight">لیگ و رقابت همگانی</h2>
                {board && board.studyingNow.length > 0 && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-ok-soft border border-ok-border text-ok text-[11px] font-bold font-tnum">
                    <span className="w-2 h-2 rounded-full bg-ok animate-pulse" />
                    <span>{toFaDigits(board.studyingNow.length)} نفر الان در حال تمرکز</span>
                  </span>
                )}
              </div>
              <p className="text-xs text-ink-2 mt-1 leading-6">
                جدول زنده ساعت تمرکز و پیشرفت روزانه همه کاربران؛ با یک حساب در موبایل، تبلت و کامپیوتر همگام و بدون تکرار.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => {
                setRoute("focus");
                addToast("با شروع تایمر در اتاق تمرکز، وضعیت زنده شما در لیگ ثبت می‌شود.");
              }}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 sm:px-4 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold transition"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>شروع تمرکز زنده</span>
            </button>
            <button
              type="button"
              disabled={syncing}
              onClick={() => loadBoard(true, true)}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-surface-2 hover:bg-elevated text-xs font-bold text-ink-1 transition disabled:opacity-60"
            >
              <RefreshCw className={clsx("w-3.5 h-3.5", syncing && "animate-spin text-accent")} />
              <span>بروزرسانی</span>
            </button>
            <button
              type="button"
              onClick={() => setShowProfileEdit((v) => !v)}
              className={clsx(
                "inline-flex items-center gap-1.5 h-9 px-3 rounded-xl text-xs font-bold transition",
                showProfileEdit
                  ? "bg-accent-soft text-accent border border-accent-border"
                  : "bg-surface-2 hover:bg-elevated text-ink-1"
              )}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>تنظیمات پروفایل</span>
            </button>
          </div>
        </div>

        {!myIdentity.isSignedIn && (
          <div className="rounded-2xl bg-app/80 border border-line px-3.5 py-2.5 flex items-center gap-2 text-xs text-ink-2">
            <UserCheck className="w-4 h-4 text-accent shrink-0" />
            <span>برای یکپارچگی امتیاز و ویدیوهای دیده‌شده بین همه دستگاه‌ها، از دکمه «ورود به حساب» در پایین منوی کناری وارد شوید.</span>
          </div>
        )}

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
          <div className="rounded-2xl bg-app/75 border border-line p-3.5 flex flex-col gap-2">
            <div className="flex items-center justify-between text-[11px] text-ink-3 font-bold">
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-accent" />
                <span>تمرکز امروز من</span>
              </span>
              <span className="font-tnum text-accent">{toFaDigits(goalPct)}٪</span>
            </div>
            <div className="text-base sm:text-lg font-bold text-ink-1 font-tnum">
              {formatStudyHoursFa(myMetrics.todayMinutes, toFaDigits)}
            </div>
            <div className="w-full h-1.5 rounded-full bg-surface-2 overflow-hidden">
              <div className="h-full rounded-full bg-accent transition-all duration-300" style={{ width: `${goalPct}%` }} />
            </div>
            <div className="text-[10.5px] text-ink-3 font-tnum">
              هدف: {formatStudyHoursFa(dailyGoalMin, toFaDigits)} · {toFaDigits(myMetrics.todaySessions)} جلسه
            </div>
          </div>

          <div className="rounded-2xl bg-app/75 border border-line p-3.5 flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-[11px] text-ink-3 font-bold">
              <span className="inline-flex items-center gap-1">
                <Medal className="w-3.5 h-3.5 text-warn" />
                <span>رتبه فعلی من</span>
              </span>
            </div>
            <div className="text-base sm:text-lg font-bold text-ink-1 font-tnum">
              {myEntry
                ? `رتبه ${toFaDigits(myEntry.rank)} از ${toFaDigits(board?.totalParticipants || entries.length)}`
                : data.settings.arenaOptIn === false
                ? "حالت خصوصی"
                : "آماده شروع"}
            </div>
            <div className="text-[11px] text-ink-2 mt-auto">
              {rivalAbove ? (
                <span>
                  فقط <strong className="text-accent font-tnum">{formatStudyHoursFa(gapToRivalMin, toFaDigits)}</strong> تا رتبه {toFaDigits(rivalAbove.rank)}
                </span>
              ) : myEntry?.rank === 1 ? (
                <span className="text-ok font-bold">صدرنشین فعلی جدول هستید</span>
              ) : (
                <span>با شروع اولین جلسه تمرکز ثبت می‌شوید</span>
              )}
            </div>
          </div>

          <div className="rounded-2xl bg-app/75 border border-line p-3.5 flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-[11px] text-ink-3 font-bold">
              <span className="inline-flex items-center gap-1">
                <Flame className="w-3.5 h-3.5 text-danger" />
                <span>استمرار و هفته</span>
              </span>
            </div>
            <div className="text-base sm:text-lg font-bold text-ink-1 font-tnum">
              {toFaDigits(myMetrics.streak)} روز متوالی
            </div>
            <div className="text-[11px] text-ink-2 mt-auto font-tnum">
              ۷ روز اخیر: <strong>{formatStudyHoursFa(myMetrics.weekMinutes, toFaDigits)}</strong>
            </div>
          </div>

          <div className="rounded-2xl bg-app/75 border border-line p-3.5 flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-[11px] text-ink-3 font-bold">
              <span className="inline-flex items-center gap-1">
                {examDaysLeft !== null && examDaysLeft >= 0 ? (
                  <Target className="w-3.5 h-3.5 text-accent" />
                ) : (
                  <Users className="w-3.5 h-3.5 text-info" />
                )}
                <span className="truncate">
                  {examDaysLeft !== null && examDaysLeft >= 0 ? (data.settings.examTitle || "شمارش معکوس هدف") : "مجموع تمرکز جمع"}
                </span>
              </span>
            </div>
            <div className="text-base sm:text-lg font-bold text-ink-1 font-tnum">
              {examDaysLeft !== null && examDaysLeft >= 0
                ? `${toFaDigits(examDaysLeft)} روز مانده`
                : formatStudyHoursFa(board?.totalCommunityMinutes || myMetrics.todayMinutes, toFaDigits)}
            </div>
            <div className="text-[11px] text-ink-2 mt-auto font-tnum">
              {toFaDigits(board?.totalParticipants || 0)} شرکت‌کننده فعال
            </div>
          </div>
        </div>

        {showProfileEdit && (
          <form onSubmit={handleSaveProfile} className="rounded-2xl bg-app border border-line p-4 flex flex-col gap-4 animate-fade">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="text-xs font-bold text-ink-1">تنظیم پروفایل، هدف روزانه و شمارش معکوس</div>
              <button
                type="button"
                onClick={() => {
                  const next = data.settings.arenaOptIn === false;
                  updateSettings({ arenaOptIn: next });
                  addToast(next ? "حضور شما در جدول لیگ فعال شد." : "پروفایل شما از جدول عمومی مخفی شد.");
                  window.setTimeout(() => loadBoard(true, true), 200);
                }}
                className={clsx(
                  "inline-flex items-center gap-1.5 h-8 px-3 rounded-xl border text-[11px] font-bold transition",
                  data.settings.arenaOptIn !== false
                    ? "bg-ok-soft border-ok-border text-ok"
                    : "bg-surface-2 border-line text-ink-2"
                )}
              >
                {data.settings.arenaOptIn !== false ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                <span>{data.settings.arenaOptIn !== false ? "نمایش در جدول: فعال" : "نمایش در جدول: مخفی"}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-bold text-ink-2">نام نمایشی</label>
                <input value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} placeholder="نام شما" maxLength={30} className="sb-field-sm" />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-bold text-ink-2">هدف تمرکز روزانه (ساعت)</label>
                <input type="number" step="0.5" min={0.5} max={16} value={goalHoursDraft} onChange={(e) => setGoalHoursDraft(Number(e.target.value) || 4)} className="sb-field-sm font-tnum" />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-bold text-ink-2">عنوان هدف یا رویداد مهم (اختیاری)</label>
                <input value={examTitleDraft} onChange={(e) => setExamTitleDraft(e.target.value)} placeholder="مثلاً تحویل پروژه یا آزمون" maxLength={32} className="sb-field-sm" />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-bold text-ink-2">تاریخ شمسی هدف (YYYY-MM-DD)</label>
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
                      (data.settings.arenaAvatarColor || "#2563eb") === sw.value ? "border-ink-1 scale-110" : "border-transparent"
                    )}
                    style={{ backgroundColor: sw.value }}
                  />
                ))}
              </div>
              <button type="submit" className="h-9 px-4 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold transition">
                ذخیره و همگام‌سازی
              </button>
            </div>
          </form>
        )}

        {board && !board.hasCloudKV && (
          <div className="rounded-2xl bg-warn-soft/70 border border-warn-border p-3.5 flex items-start gap-2.5 text-xs text-ink-1">
            <Info className="w-4 h-4 text-warn shrink-0 mt-0.5" />
            <div className="leading-6">
              <strong>اتصال پایگاه داده رقابت:</strong> در Cloudflare Worker یک KV Namespace با نام <code className="px-1.5 py-0.5 rounded bg-app font-en">SB_KV</code> متصل کرده و ورکر <code className="px-1.5 py-0.5 rounded bg-app font-en">v5.3.0</code> را Deploy بزنید.
            </div>
          </div>
        )}
      </section>

      {board && board.studyingNow.length > 0 && (
        <section className="rounded-3xl surface-card p-4 lg:p-5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-ink-1 flex items-center gap-2">
              <Radio className="w-4 h-4 text-ok animate-pulse" />
              <span>در حال تمرکز همین الان ({toFaDigits(board.studyingNow.length)} نفر)</span>
            </h3>
            <div className="flex items-center gap-1">
              <button type="button" aria-label="اسکرول راست" onClick={() => scrollRail(liveRailRef, "right")} className="w-7 h-7 rounded-full bg-surface-2 hover:bg-elevated text-ink-2 inline-flex items-center justify-center">
                <ChevronRight className="w-4 h-4" />
              </button>
              <button type="button" aria-label="اسکرول چپ" onClick={() => scrollRail(liveRailRef, "left")} className="w-7 h-7 rounded-full bg-surface-2 hover:bg-elevated text-ink-2 inline-flex items-center justify-center">
                <ChevronLeft className="w-4 h-4" />
              </button>
            </div>
          </div>
          <div
            ref={liveRailRef}
            onWheel={(e) => {
              if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY;
            }}
            className="flex flex-nowrap gap-3 overflow-x-auto sb-x-scroll pb-2"
          >
            {board.studyingNow.map((u) => (
              <div key={u.uid} className="shrink-0 w-[235px] rounded-2xl bg-app/80 border border-line p-3 flex items-center gap-2.5">
                {renderAvatar(u.name, u.avatarColor, u.avatarUrl, "w-10 h-10 text-sm", true)}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1 text-xs font-bold text-ink-1 truncate">
                    <span className="truncate">{u.name}</span>
                    {u.verified && <CheckCircle2 className="w-3.5 h-3.5 text-accent shrink-0" />}
                  </div>
                  <div className="text-[10.5px] text-ink-2 truncate mt-0.5">{u.currentSubject || "جلسه تمرکز عمیق"}</div>
                  <div className="text-[10px] text-ink-3 font-tnum mt-0.5">امروز: {formatStudyHoursFa(u.minutes, toFaDigits)}</div>
                </div>
                {u.uid !== myEntry?.uid && (
                  <button
                    type="button"
                    disabled={Boolean(cheeredSet[u.uid])}
                    onClick={() => handleCheer(u.uid, u.name)}
                    title="ارسال انرژی و تشویق"
                    className={clsx(
                      "h-8 px-2 rounded-xl text-[11px] font-bold inline-flex items-center gap-1 transition shrink-0",
                      cheeredSet[u.uid] ? "bg-danger-soft text-danger" : "bg-surface-2 hover:bg-danger-soft text-ink-2 hover:text-danger"
                    )}
                  >
                    <Flame className="w-3.5 h-3.5" />
                    {u.cheers > 0 && <span className="font-tnum">{toFaDigits(u.cheers)}</span>}
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="inline-flex items-center gap-1 bg-surface border border-line rounded-2xl p-1">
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
                "h-8 px-3.5 sm:px-4 rounded-xl text-xs font-bold transition whitespace-nowrap",
                period === id ? "bg-accent text-accent-fg" : "text-ink-2 hover:text-ink-1 hover:bg-surface-2"
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <span className="text-xs text-ink-3 font-tnum">
          {toFaDigits(entries.length)} شرکت‌کننده در جدول {period === "today" ? "امروز" : period === "week" ? "هفته" : "کل"}
        </span>
      </div>

      {!loading && topThree.length > 0 && (
        <section
          className={clsx(
            "grid gap-3.5",
            topThree.length === 1
              ? "grid-cols-1 max-w-md"
              : topThree.length === 2
              ? "grid-cols-1 sm:grid-cols-2"
              : "grid-cols-1 md:grid-cols-3"
          )}
        >
          {topThree.map((item) => {
            const isMe = item.uid === myEntry?.uid;
            return (
              <div
                key={item.uid}
                className={clsx(
                  "rounded-3xl surface-card p-4 flex flex-col gap-3 transition",
                  item.rank === 1 && "border-warn/50",
                  isMe && "ring-2 ring-accent/45"
                )}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={clsx(
                      "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold font-tnum",
                      item.rank === 1
                        ? "bg-warn-soft text-warn border border-warn-border"
                        : "bg-surface-2 text-ink-2"
                    )}
                  >
                    {item.rank === 1 ? <Crown className="w-3.5 h-3.5" /> : <Award className="w-3.5 h-3.5" />}
                    <span>رتبه {toFaDigits(item.rank)}</span>
                  </span>
                  {isMe && (
                    <span className="px-2 py-0.5 rounded-full bg-accent-soft text-accent text-[10.5px] font-bold">شما</span>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  {renderAvatar(item.name, item.avatarColor, item.avatarUrl, "w-12 h-12 rounded-2xl text-base", item.isStudyingNow)}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-sm font-bold text-ink-1 truncate">
                      <span className="truncate">{item.name}</span>
                      {item.verified && <CheckCircle2 className="w-3.5 h-3.5 text-accent shrink-0" />}
                    </div>
                    <div className="text-lg font-bold text-accent font-tnum mt-0.5">
                      {formatStudyHoursFa(item.minutes, toFaDigits)}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2.5 border-t border-line text-[11px] text-ink-2 font-tnum">
                  <div className="flex items-center gap-3">
                    <span>{toFaDigits(item.sessions)} جلسه</span>
                    <span>🔥 {toFaDigits(item.streak)} روز استمرار</span>
                  </div>
                  {!isMe && (
                    <button
                      type="button"
                      disabled={Boolean(cheeredSet[item.uid])}
                      onClick={() => handleCheer(item.uid, item.name)}
                      className={clsx(
                        "inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold transition",
                        cheeredSet[item.uid]
                          ? "bg-danger-soft text-danger"
                          : "bg-surface-2 hover:bg-danger-soft text-ink-2 hover:text-danger"
                      )}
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
        <div className="px-4 sm:px-5 py-3.5 border-b border-line flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-ink-1">
            جدول رتبه‌بندی ({period === "today" ? "امروز" : period === "week" ? "۷ روز اخیر" : "کل دوران"})
          </h3>
          <span className="text-[11px] text-ink-3 font-tnum">{toFaDigits(entries.length)} شرکت‌کننده</span>
        </div>

        {loading ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-ink-3">
            <Loader2 className="w-6 h-6 animate-spin text-accent" />
            <span>در حال دریافت جدول زنده...</span>
          </div>
        ) : entries.length === 0 ? (
          <div className="py-14 px-6 text-center flex flex-col items-center gap-3">
            <Trophy className="w-9 h-9 text-ink-3 opacity-60" />
            <div className="text-sm font-bold text-ink-1">هنوز کاربری در این بازه ثبت نشده است</div>
            <p className="text-xs text-ink-3 max-w-md leading-6">
              با شروع اولین جلسه تمرکز یا کلیک روی دکمه زیر، امتیاز امروز خود را در جدول همگانی ثبت کنید.
            </p>
            <button type="button" onClick={() => loadBoard(true, true)} className="h-9 px-4 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg text-xs font-bold transition">
              ثبت آمار من در جدول
            </button>
          </div>
        ) : (
          <div className="divide-y divide-line">
            {entries.map((row) => {
              const isMe = row.uid === myEntry?.uid;
              const rowPct = Math.min(100, Math.round((row.minutes / Math.max(60, period === "today" ? row.dailyGoalMin : row.dailyGoalMin * 7)) * 100));
              const hh = Math.floor(row.minutes / 60);
              const mm = row.minutes % 60;
              return (
                <div
                  key={row.uid}
                  className={clsx(
                    "px-3.5 sm:px-5 py-3 flex items-center gap-2.5 sm:gap-4 transition",
                    isMe ? "bg-accent-soft/50" : "hover:bg-surface-2/40"
                  )}
                >
                  <div
                    className={clsx(
                      "w-7 h-7 sm:w-8 sm:h-8 rounded-xl font-bold text-xs font-tnum flex items-center justify-center shrink-0",
                      row.rank === 1
                        ? "bg-warn-soft text-warn border border-warn-border"
                        : "bg-surface-2 text-ink-2"
                    )}
                  >
                    {toFaDigits(row.rank)}
                  </div>

                  {renderAvatar(row.name, row.avatarColor, row.avatarUrl, "w-8 h-8 sm:w-9 sm:h-9 text-xs", row.isStudyingNow)}

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[13px] font-bold text-ink-1 truncate">{row.name}</span>
                      {row.verified && <CheckCircle2 className="w-3.5 h-3.5 text-accent shrink-0" />}
                      {isMe && (
                        <span className="px-1.5 py-0.5 rounded-md bg-accent text-accent-fg text-[9.5px] font-bold">شما</span>
                      )}
                      {row.isStudyingNow && (
                        <span className="text-[10px] font-bold text-ok inline-flex items-center gap-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-ok animate-pulse" />
                          <span className="truncate max-w-[140px] sm:max-w-[240px]">
                            {row.currentSubject ? `در حال تمرکز: ${row.currentSubject}` : "در حال تمرکز"}
                          </span>
                        </span>
                      )}
                    </div>
                    <div className="mt-1.5 flex items-center gap-2">
                      <div className="flex-1 max-w-[180px] h-1.5 rounded-full bg-surface-2 overflow-hidden">
                        <div className="h-full rounded-full bg-accent" style={{ width: `${rowPct}%` }} />
                      </div>
                      <span className="text-[10.5px] text-ink-3 font-tnum whitespace-nowrap">
                        {toFaDigits(row.sessions)} جلسه · 🔥 {toFaDigits(row.streak)} روز
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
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
                        className={clsx(
                          "h-8 px-2 sm:px-2.5 rounded-xl text-[11px] font-bold inline-flex items-center gap-1 transition",
                          cheeredSet[row.uid]
                            ? "bg-danger-soft text-danger"
                            : "bg-surface-2 hover:bg-danger-soft text-ink-2 hover:text-danger"
                        )}
                      >
                        <Flame className="w-3.5 h-3.5" />
                        {row.cheers > 0 && <span className="font-tnum">{toFaDigits(row.cheers)}</span>}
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
