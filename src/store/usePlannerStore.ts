import { syncArenaStats } from "../lib/arena";
import { create } from "zustand";
import type {
  DayData,
  GoogleProfile,
  HabitFrequency,
  MediaItem,
  MediaPlaylist,
  PlannerSettings,
  RepeatMode,
  SavedYouTubePlaylist,
  UniversalUser,
  VideoTimestampNote,
  VideoWatchProgress,
  YouTubeSubscription,
  PlannerState,
  ProjectStatus,
  RecurrenceType,
  RouteId,
  SyncStatus,
  Task,
  TaskPriority,
  TaskStatus,
  ThemeMode,
  TimeBlock,
  TimerMode,
  ToastItem,
} from "../types/planner";
import { addDays, diffDays, getNowParts, normalizeDateKey, pad2, todayKey, toFaDigits } from "../lib/jalali";
import { getSyncedNowMs, setPreferredTimezone, startSystemAndNetworkClockWatcher, subscribeClock, syncNetworkTime } from "../lib/clock";
import {
  blocksSignature,
  computeAutoScheduledBlocks,
  PERSONAL_TEMPLATE_ID,
  computeDayScore,
  computeHabitStreak,
  computeNextRecurrenceDate,
  createDefaultState,
  createEmptyDay,
  hasAnyYouTubeData,
  loadBestYouTubeVault,
  loadInitialState,
  normalizeState,
  parseQuickCapture,
  persistStateDebounced,
  persistStateLocally,
  persistYouTubeVaultDebounced,
  preserveLocalYouTubeState,
  saveYouTubeVaultLocally,
  uid,
  wipeAllLocalAccountData,
} from "../lib/storage";
import { connectYouTubeAccount, getStoredProfile, getYouTubeAccessToken, hasYouTubeAccess, initGoogleSync, scheduleGooglePush, signInGoogle, signOutGoogle, subscribeYouTubeAuth } from "../lib/googleSync";
import { flushUniversalCloudBeforeLogout, getUniversalUser, initUniversalAuth, loginUniversalAccount, logoutUniversalAccount, registerUniversalAccount, scheduleUniversalPush } from "../lib/universalAuth";
import { playAlarmLoop, stopAlarm } from "../lib/audio";
import { deleteLocalMediaFile } from "../lib/mediaVault";
import { clearYouTubeClientCache, fetchYouTubeOAuthSync, sendYouTubeAccountAction, videoCardToMediaItem, type FullYouTubeAccountSyncResult } from "../lib/youtube";
import { decryptPayload, isEncryptedEnvelope, safeJsonParse } from "../lib/security";

const TIMER_STORAGE_KEY = "sb_os_v2_timer";

function saveTimerSnapshot(t: TimerState) {
  try {
    localStorage.setItem(
      TIMER_STORAGE_KEY,
      JSON.stringify({
        mode: t.mode,
        running: t.running,
        totalSec: t.totalSec,
        remainingSec: t.remainingSec,
        elapsedSec: t.elapsedSec,
        endAt: t.endAt,
        startedAt: t.startedAt,
        linkedTaskId: t.linkedTaskId,
        cycleCount: t.cycleCount,
      })
    );
  } catch {}
}

function loadTimerSnapshot(fallbackPomoSec: number): Partial<TimerState> | null {
  try {
    const raw = localStorage.getItem(TIMER_STORAGE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<TimerState>;
    if (!p || typeof p !== "object") return null;
    return {
      mode: p.mode || "pomodoro",
      running: Boolean(p.running),
      totalSec: typeof p.totalSec === "number" && p.totalSec > 0 ? p.totalSec : fallbackPomoSec,
      remainingSec: typeof p.remainingSec === "number" && p.remainingSec >= 0 ? p.remainingSec : fallbackPomoSec,
      elapsedSec: typeof p.elapsedSec === "number" && p.elapsedSec >= 0 ? p.elapsedSec : 0,
      endAt: typeof p.endAt === "number" ? p.endAt : null,
      startedAt: typeof p.startedAt === "number" ? p.startedAt : null,
      linkedTaskId: typeof p.linkedTaskId === "string" ? p.linkedTaskId : "",
      cycleCount: typeof p.cycleCount === "number" ? p.cycleCount : 0,
    };
  } catch {
    return null;
  }
}


export interface MediaPlayerState {
  activePlaylistId: string | null;
  activeItem: MediaItem | null;
  activeQueue: MediaItem[];
  playing: boolean;
  audioOnly: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  volume: number;
  playbackRate: number;
  currentTime: number;
  duration: number;
}

export interface TimerState {
  mode: TimerMode;
  running: boolean;
  totalSec: number;
  remainingSec: number;
  elapsedSec: number;
  endAt: number | null;
  startedAt: number | null;
  linkedTaskId: string;
  cycleCount: number;
  zenMode: boolean;
  alarmModalOpen: boolean;
  alarmFinishedMode: TimerMode;
  alarmDurationMin: number;
}

interface UndoEntry {
  label: string;
  snapshot: PlannerState;
}

export interface BlockModalDraft {
  dateKey: string;
  blockId?: string;
  start?: string;
  end?: string;
  title?: string;
  taskId?: string | null;
  estimateMin?: number;
}

export interface TaskModalDraft {
  dueDate?: string;
  status?: TaskStatus;
}

interface PlannerStore {
  ready: boolean;
  data: PlannerState;
  undoStack: UndoEntry[];

  route: RouteId;
  sidebarCollapsed: boolean;
  mobileMenuOpen: boolean;
  ytFloatingPip: boolean;
  inspectorTaskId: string | null;
  tasksProjectFilter: string;
  cmdOpen: boolean;
  authModalOpen: boolean;
  taskModalDraft: TaskModalDraft | null;
  blockModalDraft: BlockModalDraft | null;
  habitModalOpen: boolean;
  habitModalEditId: string | "new" | null;
  projectModalEditId: string | "new" | null;
  goalModalOpen: boolean;
  goalModalEditId: string | "new" | null;
  currentTodayKey: string;
  userChangedDate: boolean;
  clockRevision: number;
  shutdownModalOpen: boolean;
  conflictRemote: PlannerState | null;
  toasts: ToastItem[];

  syncStatus: SyncStatus;
  syncMessage: string;
  googleProfile: GoogleProfile | null;
  universalUser: UniversalUser | null;
  youtubeConnected: boolean;

  timer: TimerState;
  mediaPlayer: MediaPlayerState;

  boot: () => Promise<void>;
  setRoute: (r: RouteId) => void;
  toggleSidebar: () => void;
  setMobileMenuOpen: (v: boolean) => void;
  setYtFloatingPip: (v: boolean) => void;
  setInspectorTaskId: (id: string | null) => void;
  setTasksProjectFilter: (projectId: string) => void;
  openProjectTasks: (projectId: string) => void;
  setCmdOpen: (v: boolean) => void;
  setAuthModalOpen: (v: boolean) => void;
  openTaskModal: (draft?: TaskModalDraft) => void;
  closeTaskModal: () => void;
  openBlockModal: (draft: BlockModalDraft) => void;
  closeBlockModal: () => void;
  setHabitModalOpen: (v: boolean) => void;
  openHabitModal: (editId?: string | "new") => void;
  closeHabitModal: () => void;
  openProjectModal: (editId?: string | "new") => void;
  closeProjectModal: () => void;
  setGoalModalOpen: (v: boolean) => void;
  openGoalModal: (editId?: string | "new") => void;
  closeGoalModal: () => void;
  checkDayAndClock: (forceJumpToToday?: boolean) => void;
  setShutdownModalOpen: (v: boolean) => void;
  setConflictRemote: (r: PlannerState | null) => void;
  addToast: (message: string, opts?: { type?: ToastItem["type"]; canUndo?: boolean }) => void;
  dismissToast: (id: string) => void;
  undo: () => void;

  // Onboarding & Auth
  completeOnboarding: (opts: { displayName?: string; theme?: ThemeMode; workStartHour?: number; workEndHour?: number }) => void;
  connectGoogleAccount: () => Promise<boolean>;
  finalizeGoogleLogin: (profile: GoogleProfile) => void;
  connectGoogleYouTube: () => Promise<{ ok: boolean; error?: string }>;
  registerUniversal: (input: { identifier: string; password: string; displayName?: string }) => Promise<{ ok: boolean; message: string }>;
  loginUniversal: (input: { identifier: string; password: string }) => Promise<{ ok: boolean; message: string }>;
  logoutUniversal: () => Promise<void>;

  // Data & Settings
  replaceAllData: (next: PlannerState, syncCloud?: boolean) => void;
  importJsonBackup: (text: string, passphrase?: string) => Promise<void>;
  setSelectedDate: (dateKey: string) => void;
  shiftSelectedDate: (delta: number) => void;
  goToday: () => void;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  updateSettings: (patch: Partial<PlannerSettings>) => void;

  // Day, Auto-Schedule & Time Blocks
  updateDayFocus: (dateKey: string, focus: string) => void;
  saveDayJournal: (dateKey: string, patch: Partial<DayData["journal"]>) => void;
  upsertBlock: (dateKey: string, block: Omit<TimeBlock, "id" | "done" | "notes"> & { id?: string }) => void;
  toggleBlockDone: (dateKey: string, blockId: string) => void;
  deleteBlock: (dateKey: string, blockId: string) => void;
  autoScheduleDay: (dateKey: string) => void;
  applyTemplateToDay: (dateKey: string, templateId: string) => void;
  restorePersonalSchedule: (dateKey: string) => void;
  saveAsPersonalTemplate: (dateKey: string) => void;
  saveDayAsTemplate: (dateKey: string, name: string) => void;
  deleteTemplate: (templateId: string) => void;

  // Tasks
  addTaskQuick: (raw: string, defaultDate: string) => void;
  addTask: (input: {
    title: string;
    priority: TaskPriority;
    projectId: string | null;
    dueDate: string;
    estimateMin: number;
    recurrence: RecurrenceType;
    tags: string[];
    notes: string;
    status?: TaskStatus;
  }) => void;
  updateTask: (taskId: string, patch: Partial<Task>) => void;
  toggleTaskDone: (taskId: string) => void;
  toggleTaskMIT: (taskId: string, dateKey: string) => void;
  deleteTask: (taskId: string) => void;
  addSubtask: (taskId: string, title: string) => void;
  toggleSubtask: (taskId: string, subId: string) => void;
  deleteSubtask: (taskId: string, subId: string) => void;
  addTaskTag: (taskId: string, tag: string) => void;
  removeTaskTag: (taskId: string, tag: string) => void;
  moveOverdueTasksToDate: (targetDate: string) => void;
  rolloverUnfinishedTasks: () => void;

  // Projects & Goals
  upsertProject: (input: {
    id?: string;
    title: string;
    area: string;
    status: ProjectStatus;
    deadline: string;
    color: string;
    description: string;
  }) => void;
  deleteProject: (projectId: string) => void;
  addMilestone: (projectId: string, title: string) => void;
  toggleMilestone: (projectId: string, msId: string) => void;
  deleteMilestone: (projectId: string, msId: string) => void;
  addGoal: (input: { title: string; target: number; unit: string; quarter: string }) => void;
  upsertGoal: (input: { id?: string; title: string; target: number; current?: number; unit: string; quarter: string; color?: string }) => void;
  stepGoal: (goalId: string, delta: number) => void;
  deleteGoal: (goalId: string) => void;

  // Habits
  addHabit: (input: { title: string; category: string; frequency: HabitFrequency; targetPerDay: number; color: string }) => void;
  upsertHabit: (input: { id?: string; title: string; category: string; frequency: HabitFrequency; targetPerDay: number; color: string }) => void;
  incrementHabit: (habitId: string, dateKey: string) => void;
  toggleHabitDay: (habitId: string, dateKey: string) => void;
  deleteHabit: (habitId: string) => void;

  // Notes
  createNote: () => string;
  updateNote: (noteId: string, patch: Partial<{ title: string; content: string; projectId: string | null; pinned: boolean; tags: string[] }>) => void;
  deleteNote: (noteId: string) => void;

  // Focus Timer
  setTimerMode: (mode: TimerMode) => void;
  setTimerCustomMin: (mins: number) => void;
  setTimerCustomSeconds: (totalSec: number) => void;
  setTimerLinkedTask: (taskId: string) => void;
  startFocusWithTask: (taskId: string) => void;
  toggleTimerRun: () => void;
  resetTimer: () => void;
  finishStopwatch: () => void;
  toggleZenMode: () => void;
  tickTimer: () => void;
  dismissTimerAlarm: (switchNext: boolean) => void;

  // Playlists & Media Player
  createPlaylist: (input: { title: string; category: string; description?: string; color: string; youtubePlaylistId?: string; items?: MediaItem[] }) => string;
  updatePlaylist: (playlistId: string, patch: Partial<Pick<MediaPlaylist, "title" | "category" | "description" | "color">>) => void;
  deletePlaylist: (playlistId: string) => void;
  addMediaItemsToPlaylist: (playlistId: string, items: MediaItem[]) => void;
  removeMediaItemFromPlaylist: (playlistId: string, itemId: string) => void;
  moveMediaItem: (playlistId: string, itemId: string, dir: "up" | "down") => void;
  updateMediaItemNotes: (playlistId: string | null, itemId: string, notes: string) => void;
  recordYouTubeHistory: (item: MediaItem) => void;
  clearYouTubeHistory: () => void;
  toggleYouTubeSubscription: (channel: { channelId: string; name: string; avatar?: string; verified?: boolean }) => void;
  reorderYouTubeSubscriptions: (orderedChannelIds: string[]) => void;
  toggleWatchLater: (item: MediaItem) => void;
  toggleYouTubeLike: (item: MediaItem) => void;
  toggleYouTubeInterest: (topic: string) => void;
  toggleSavedYouTubePlaylist: (pl: { playlistId: string; title: string; channel?: string; thumbnail?: string; videosCount?: number }) => void;
  recordVideoWatchProgress: (videoId: string, progressSec: number, durationSec: number) => void;
  importTakeoutHistory: (entries: Array<{ videoId: string; title: string; channel: string; watchedAt: number }>) => number;
  addVideoTimestampNote: (videoId: string, timeSec: number, text: string) => void;
  deleteVideoTimestampNote: (videoId: string, noteId: string) => void;
  exportVideoNotesToVault: (videoTitle: string, videoId: string) => void;
  toggleVideoWatched: (item: MediaItem) => void;
  applySubscriptionUpdates: (
    updates: Array<{
      channelId: string;
      latestVideoId: string;
      latestTitle?: string;
      latestPublishedAt?: number;
      recentVideoIds?: string[];
    }>
  ) => void;
  markSubscriptionSeen: (channelId: string, seenVideoId?: string) => void;
  markAllSubscriptionsSeen: () => void;
  syncYouTubeWatchedCards: (
    cards: Array<{
      videoId: string;
      title?: string;
      channel?: string;
      durationSec?: number;
      watchedPercent?: number;
      watchedSec?: number;
      thumbnail?: string;
    }>,
    appendToHistory?: boolean
  ) => number;
  mergeFullYouTubeAccountSync: (
    res: FullYouTubeAccountSyncResult,
    opts?: { manual?: boolean }
  ) => {
    addedSubs: number;
    removedSubs: number;
    addedPlaylists: number;
    removedPlaylists: number;
    addedLikes: number;
    removedLikes: number;
    addedHistory: number;
  };
  syncYouTubeAccountNow: (opts?: { interactive?: boolean; showToast?: boolean }) => Promise<boolean>;
  addVideoToYouTubePlaylist: (playlistId: string, videoId: string, playlistTitle?: string) => Promise<boolean>;
  removeVideoFromYouTubePlaylist: (playlistId: string, videoId: string, playlistTitle?: string) => Promise<boolean>;
  createYouTubePlaylistOnAccount: (
    title: string,
    privacy?: "PRIVATE" | "UNLISTED" | "PUBLIC",
    initialVideo?: MediaItem | MediaItem[] | null
  ) => Promise<SavedYouTubePlaylist | null>;

  playMediaItem: (item: MediaItem, playlistId?: string | null, opts?: { audioOnly?: boolean }) => void;
  setMediaQueue: (items: MediaItem[]) => void;
  playNextMedia: () => void;
  playPrevMedia: () => void;
  setMediaPlaying: (playing: boolean) => void;
  setMediaAudioOnly: (audioOnly: boolean) => void;
  toggleMediaShuffle: () => void;
  cycleMediaRepeat: () => void;
  setMediaVolume: (volume: number) => void;
  setMediaPlaybackRate: (rate: number) => void;
  setMediaProgress: (currentTime: number, duration?: number) => void;
  stopMediaPlayer: () => void;

}

function applyThemeDom(theme: ThemeMode) {
  document.documentElement.setAttribute("data-theme", theme);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "light" ? "#f3f4f6" : "#101114");
}

function getDurationForMode(settings: PlannerSettings, mode: TimerMode, currentTotal: number): number {
  if (mode === "shortBreak") return (Number(settings.shortBreakMin) || 5) * 60;
  if (mode === "longBreak") return (Number(settings.longBreakMin) || 15) * 60;
  if (mode === "custom") return currentTotal || 45 * 60;
  return (Number(settings.pomodoroMin) || 25) * 60;
}

let timerInterval: number | null = null;

// Fast 0.3ms clone for `commit()` — deep-clones compact planner slices while shallow-copying
// large YouTube arrays/maps (all YouTube mutators replace items/entries immutably!)
function fastClonePlannerState(prev: PlannerState): PlannerState {
  return {
    ...prev,
    settings: { ...prev.settings },
    days: structuredClone(prev.days),
    tasks: structuredClone(prev.tasks),
    habits: structuredClone(prev.habits),
    projects: structuredClone(prev.projects),
    goals: structuredClone(prev.goals),
    notes: structuredClone(prev.notes),
    templates: structuredClone(prev.templates),
    focusSessions: [...prev.focusSessions],
    history: { ...prev.history },
    playlists: structuredClone(prev.playlists),
    youtubeHistory: [...(prev.youtubeHistory || [])],
    youtubeSubscriptions: [...(prev.youtubeSubscriptions || [])],
    youtubeWatchLater: [...(prev.youtubeWatchLater || [])],
    youtubeLikedVideos: [...(prev.youtubeLikedVideos || [])],
    youtubeWatchProgress: { ...(prev.youtubeWatchProgress || {}) },
    youtubeSavedPlaylists: [...(prev.youtubeSavedPlaylists || [])],
    youtubeInterests: [...(prev.youtubeInterests || [])],
    youtubeVideoNotes: { ...(prev.youtubeVideoNotes || {}) },
  };
}

// Instant 0.1ms clone for YouTube-only commits (skips all 8 `structuredClone` calls on Planner data!)
function fastCloneYouTubeOnly(prev: PlannerState): PlannerState {
  return {
    ...prev,
    deletedIds: prev.deletedIds ? { ...prev.deletedIds } : {},
    youtubeHistory: [...(prev.youtubeHistory || [])],
    youtubeSubscriptions: [...(prev.youtubeSubscriptions || [])],
    youtubeWatchLater: [...(prev.youtubeWatchLater || [])],
    youtubeLikedVideos: [...(prev.youtubeLikedVideos || [])],
    youtubeWatchProgress: { ...(prev.youtubeWatchProgress || {}) },
    youtubeSavedPlaylists: [...(prev.youtubeSavedPlaylists || [])],
    youtubeInterests: [...(prev.youtubeInterests || [])],
    youtubeVideoNotes: { ...(prev.youtubeVideoNotes || {}) },
  };
}

let _lastArenaBootSyncKey = "";

export const usePlannerStore = create<PlannerStore>((set, get) => {
  function commit(
    updater: (draft: PlannerState) => void,
    opts: { undoLabel?: string; sync?: boolean; ytVault?: boolean } = {}
  ) {
    const prev = get().data;
    const next = opts.ytVault ? fastCloneYouTubeOnly(prev) : fastClonePlannerState(prev);
    updater(next);
    if (!opts.ytVault || opts.sync !== false) {
      next.updatedAt = Date.now();
    }
    if (!opts.ytVault) {
      const sel = next.selectedDate || todayKey();
      if (next.days[sel]) next.days[sel].score = computeDayScore(next, sel);
      next.history[sel] = computeDayScore(next, sel);
    }

    const undoStack = opts.undoLabel
      ? [...get().undoStack.slice(-19), { label: opts.undoLabel, snapshot: prev }]
      : get().undoStack;

    set({ data: next, undoStack });
    if (opts.ytVault) {
      persistYouTubeVaultDebounced(next, 250);
      persistStateDebounced(next, 1200);
    } else {
      persistStateDebounced(next, 600);
    }
    if (opts.sync !== false) {
      scheduleUniversalPush();
      scheduleGooglePush();
    }
  }

  function ensureDay(draft: PlannerState, dateKey: string): DayData {
    if (!draft.days[dateKey]) draft.days[dateKey] = createEmptyDay([]);
    return draft.days[dateKey];
  }

  function logFocusSession(durationMin: number, mode: TimerMode, linkedTaskId: string) {
    if (durationMin < 1) return;
    const nowParts = getNowParts();
    const today = todayKey();
    commit((d) => {
      const task = d.tasks.find((t) => t.id === linkedTaskId);
      d.focusSessions.unshift({
        id: uid("fs"),
        date: today,
        startTime: `${pad2(nowParts.h)}:${pad2(nowParts.m)}`,
        durationMin: Math.round(durationMin),
        taskId: task ? task.id : null,
        taskTitle: task ? task.title : "تمرکز آزاد",
        mode,
        updatedAt: Date.now(),
      });
      if (task) {
        task.spentMin = (Number(task.spentMin) || 0) + Math.round(durationMin);
        if (mode === "pomodoro" || mode === "custom") task.pomodoros = (Number(task.pomodoros) || 0) + 1;
        task.updatedAt = Date.now();
      }
    });
    const stNow = get();
    if (stNow.data.settings.arenaOptIn !== false) {
      syncArenaStats(stNow.data, stNow.universalUser, stNow.googleProfile, { status: "idle", force: true }).catch(() => {});
    }
  }

  function stopTimerLoop() {
    if (timerInterval !== null) {
      window.clearInterval(timerInterval);
      timerInterval = null;
    }
  }

  return {
    ready: false,
    data: createDefaultState(),
    undoStack: [],

    route: "today",
    sidebarCollapsed: localStorage.getItem("sb_sidebar_collapsed") === "1",
    mobileMenuOpen: false,
    ytFloatingPip: false,
    inspectorTaskId: null,
    tasksProjectFilter: "",
    cmdOpen: false,
    authModalOpen: false,
    taskModalDraft: null,
    blockModalDraft: null,
    habitModalOpen: false,
    habitModalEditId: null,
    projectModalEditId: null,
    goalModalOpen: false,
    goalModalEditId: null,
    currentTodayKey: todayKey(),
    userChangedDate: false,
    clockRevision: 0,
    shutdownModalOpen: false,
    conflictRemote: null,
    toasts: [],

    syncStatus: "disconnected",
    syncMessage: "ذخیره روی این دستگاه",
    googleProfile: getStoredProfile(),
    universalUser: getUniversalUser(),
    youtubeConnected: hasYouTubeAccess(),

    timer: {
      mode: "pomodoro",
      running: false,
      totalSec: 25 * 60,
      remainingSec: 25 * 60,
      elapsedSec: 0,
      endAt: null,
      startedAt: null,
      linkedTaskId: "",
      cycleCount: 0,
      zenMode: false,
      alarmModalOpen: false,
      alarmFinishedMode: "pomodoro",
      alarmDurationMin: 25,
    },

    mediaPlayer: {
      activePlaylistId: null,
      activeItem: null,
      activeQueue: [],
      playing: false,
      audioOnly: false,
      shuffle: false,
      repeat: "all",
      volume: 0.85,
      playbackRate: 1,
      currentTime: 0,
      duration: 0,
    },

    async boot() {
      const loaded = await loadInitialState();
      setPreferredTimezone(loaded.settings.timezone || "auto");

      // Always open on real today's date (never stay stuck on a stale/future selectedDate from a prior session)
      const today = todayKey();
      loaded.selectedDate = today;
      if (!loaded.days[today]) loaded.days[today] = createEmptyDay([]);

      if (loaded.settings.autoRollover) {
        let rolled = false;
        loaded.tasks.forEach((t) => {
          if (t.status !== "done" && t.dueDate && diffDays(t.dueDate, today) < 0) {
            t.dueDate = today;
            t.updatedAt = Date.now();
            rolled = true;
          }
        });
        if (rolled) persistStateLocally(loaded);
      }

      applyThemeDom(loaded.settings.theme || "dark");
      const rawHash = window.location.hash.replace(/^#/, "");
      const hashRoute = rawHash.split("/")[0].split("?")[0] as RouteId;
      const validRoutes: RouteId[] = ["today", "tasks", "calendar", "focus", "arena", "projects", "habits", "notes", "analytics", "youtube", "settings"];
      const initialRoute = validRoutes.includes(hashRoute) ? hashRoute : "today";
      const pomoSec = (Number(loaded.settings.pomodoroMin) || 25) * 60;

      // Restore persisted focus timer across page refreshes
      const savedTimer = loadTimerSnapshot(pomoSec);
      let restoredTimer: TimerState = { ...get().timer, totalSec: pomoSec, remainingSec: pomoSec };
      let shouldResumeLoop = false;
      if (savedTimer) {
        restoredTimer = { ...restoredTimer, ...savedTimer };
        if (restoredTimer.running) {
          const nowMs = getSyncedNowMs();
          if (restoredTimer.mode === "stopwatch" && restoredTimer.startedAt) {
            restoredTimer.elapsedSec = Math.max(0, Math.floor((nowMs - restoredTimer.startedAt) / 1000));
            shouldResumeLoop = true;
          } else if (restoredTimer.endAt) {
            const rem = Math.ceil((restoredTimer.endAt - nowMs) / 1000);
            if (rem > 0) {
              restoredTimer.remainingSec = rem;
              shouldResumeLoop = true;
            } else {
              // Timer finished while page was closed
              restoredTimer.running = false;
              restoredTimer.remainingSec = 0;
              restoredTimer.endAt = null;
              saveTimerSnapshot(restoredTimer);
            }
          }
        }
      }

      set({
        ready: true,
        data: loaded,
        route: initialRoute,
        currentTodayKey: today,
        userChangedDate: false,
        timer: restoredTimer,
      });

      if (shouldResumeLoop) {
        stopTimerLoop();
        timerInterval = window.setInterval(() => get().tickTimer(), 500);
      }

      // Non-blocking background hydration from durable `BordarYouTubeVaultDB` IndexedDB (restores eye/progress after cache clear without delaying boot!)
      void loadBestYouTubeVault()
        .then((idbVault) => {
          if (!idbVault || !hasAnyYouTubeData(idbVault)) return;
          const cur = get().data;
          const curProgCount = Object.keys(cur.youtubeWatchProgress || {}).length;
          const idbProgCount = Object.keys(idbVault.youtubeWatchProgress || {}).length;
          const vaultStrictlyNewer = (Number(idbVault.updatedAt) || 0) > (Number(cur.updatedAt) || 0) + 1500;
          if (!hasAnyYouTubeData(cur) || idbProgCount > curProgCount || vaultStrictlyNewer) {
            const mergedProg = { ...(idbVault.youtubeWatchProgress || {}), ...(cur.youtubeWatchProgress || {}) };
            const delMap = cur.deletedIds || {};
            for (const vid of Object.keys(mergedProg)) {
              const delAt = Number(delMap[`ytw_${vid}`]) || 0;
              if (delAt > 0 && (Number(mergedProg[vid]?.watchedAt) || 0) <= delAt) {
                delete mergedProg[vid];
              }
            }
            const adoptLists = !hasAnyYouTubeData(cur) || vaultStrictlyNewer;
            const nextState: PlannerState = {
              ...cur,
              youtubeHistory: adoptLists && (idbVault.youtubeHistory?.length || 0) > 0 ? idbVault.youtubeHistory! : cur.youtubeHistory,
              youtubeWatchLater: adoptLists && (idbVault.youtubeWatchLater?.length || 0) > 0 ? idbVault.youtubeWatchLater! : cur.youtubeWatchLater,
              youtubeSubscriptions: adoptLists ? (idbVault.youtubeSubscriptions || cur.youtubeSubscriptions) : cur.youtubeSubscriptions,
              youtubeLikedVideos: adoptLists ? (idbVault.youtubeLikedVideos || cur.youtubeLikedVideos) : cur.youtubeLikedVideos,
              youtubeInterests: adoptLists && (idbVault.youtubeInterests?.length || 0) > 0 ? idbVault.youtubeInterests! : cur.youtubeInterests,
              youtubeSavedPlaylists: adoptLists ? (idbVault.youtubeSavedPlaylists || cur.youtubeSavedPlaylists) : cur.youtubeSavedPlaylists,
              youtubeWatchProgress: mergedProg,
              youtubeVideoNotes: Object.keys(cur.youtubeVideoNotes || {}).length >= Object.keys(idbVault.youtubeVideoNotes || {}).length ? cur.youtubeVideoNotes : idbVault.youtubeVideoNotes || cur.youtubeVideoNotes,
            };
            set({ data: nextState });
          }
        })
        .catch(() => {});

      const resetLocalForAccountSwitch = async () => {
        const keepTheme = get().data.settings.theme || "dark";
        clearYouTubeClientCache();
        await wipeAllLocalAccountData();
        const fresh = createDefaultState();
        fresh.settings.theme = keepTheme;
        fresh.settings.onboarded = true;
        applyThemeDom(keepTheme);
        set((s) => ({
          data: fresh,
          undoStack: [],
          conflictRemote: null,
          mediaPlayer: {
            ...s.mediaPlayer,
            activeItem: null,
            activePlaylistId: null,
            activeQueue: [],
            playing: false,
            currentTime: 0,
            duration: 0,
          },
        }));
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("homa:account-reset"));
        }
      };

      subscribeYouTubeAuth((connected) => set({ youtubeConnected: connected }));
      initUniversalAuth({
        getState: () => get().data,
        resetLocalForAccountSwitch,
        isMediaPlaying: () => Boolean(get().mediaPlayer.playing),
        replaceState: (next, syncToCloud = false) => {
          const rawNorm = normalizeState(next);
          const normalized = syncToCloud ? rawNorm : preserveLocalYouTubeState(get().data, rawNorm);
          persistStateLocally(normalized);
          if (hasAnyYouTubeData(normalized)) saveYouTubeVaultLocally(normalized);
          applyThemeDom(normalized.settings.theme);
          setPreferredTimezone(normalized.settings.timezone || "auto");
          set({ data: normalized });
          if (syncToCloud) scheduleUniversalPush();
        },
        onStatusChange: (status, message, user) => {
          set({ universalUser: user, syncStatus: status, syncMessage: message });
          if (user && user.mode === "cloud") {
            const syncKey = `u:${user.uid}`;
            if (_lastArenaBootSyncKey !== syncKey) {
              _lastArenaBootSyncKey = syncKey;
              const stCur = get();
              if (stCur.data.settings.arenaOptIn !== false) {
                syncArenaStats(stCur.data, user, stCur.googleProfile, { force: false }).then((snap) => {
                  if (snap?.canonicalUid && snap.canonicalUid !== get().data.settings.arenaUid) {
                    commit((d) => { d.settings.arenaUid = snap.canonicalUid; });
                  }
                }).catch(() => {});
              }
            }
          }
        },
        onToast: (message, type) => get().addToast(message, { type }),
      });
      initGoogleSync({
        getState: () => get().data,
        resetLocalForAccountSwitch,
        replaceState: (next, syncCloud = false) => get().replaceAllData(next, syncCloud),
        onStatusChange: (status, message, profile) => {
          set((s) => {
            // If Universal Cloud session is active, never let idle Google Drive status clobber Universal sync status!
            const preferUniversal = s.universalUser?.mode === "cloud";
            return {
              googleProfile: profile,
              youtubeConnected: hasYouTubeAccess(),
              syncStatus: preferUniversal ? s.syncStatus : (!profile && s.universalUser ? s.syncStatus : status),
              syncMessage: preferUniversal ? s.syncMessage : (!profile && s.universalUser ? s.syncMessage : message),
            };
          });
          if (profile && (profile.email || profile.sub)) {
            const syncKey = `g:${profile.email || profile.sub}`;
            if (_lastArenaBootSyncKey !== syncKey) {
              _lastArenaBootSyncKey = syncKey;
              const stCur = get();
              if (stCur.data.settings.arenaOptIn !== false) {
                syncArenaStats(stCur.data, stCur.universalUser, profile, { force: false }).then((snap) => {
                  if (snap?.canonicalUid && snap.canonicalUid !== get().data.settings.arenaUid) {
                    commit((d) => { d.settings.arenaUid = snap.canonicalUid; });
                  }
                }).catch(() => {});
              }
            }
          }
        },
        onConflict: (remote) => set({ conflictRemote: remote }),
        onToast: (message, type) => get().addToast(message, { type }),
      });

      // React instantly to ANY live clock/timezone/teleport change across all views
      startSystemAndNetworkClockWatcher();
      subscribeClock(() => {
        set((s) => ({ clockRevision: s.clockRevision + 1 }));
        get().checkDayAndClock(false);
      });

      // Automatically sync real network UTC time & timezone on launch
      syncNetworkTime().then(() => {
        get().checkDayAndClock(!get().userChangedDate);
      });
    },

    setRoute(r) {
      const curHash = window.location.hash || "";
      const keepSubPath = r === "youtube" && curHash.startsWith("#youtube/");
      if (!keepSubPath && curHash !== `#${r}`) {
        window.history.replaceState(null, "", `#${r}`);
      }
      set({ route: r, mobileMenuOpen: false });
    },

    toggleSidebar() {
      const next = !get().sidebarCollapsed;
      localStorage.setItem("sb_sidebar_collapsed", next ? "1" : "0");
      set({ sidebarCollapsed: next });
    },

    setMobileMenuOpen: (v) => set({ mobileMenuOpen: v }),
    setYtFloatingPip: (v) => set({ ytFloatingPip: v }),
    setInspectorTaskId: (id) => set({ inspectorTaskId: id }),
    setTasksProjectFilter: (projectId) => set({ tasksProjectFilter: projectId }),
    openProjectTasks: (projectId) => set({ tasksProjectFilter: projectId, route: "tasks", mobileMenuOpen: false }),
    setCmdOpen: (v) => set({ cmdOpen: v }),
    setAuthModalOpen: (v) => set({ authModalOpen: v }),
    openTaskModal: (draft = {}) => set({ taskModalDraft: draft }),
    closeTaskModal: () => set({ taskModalDraft: null }),
    openBlockModal: (draft) => set({ blockModalDraft: draft }),
    closeBlockModal: () => set({ blockModalDraft: null }),
    setHabitModalOpen: (v) => set({ habitModalOpen: v, habitModalEditId: v ? "new" : null }),
    openHabitModal: (editId = "new") => set({ habitModalOpen: true, habitModalEditId: editId }),
    closeHabitModal: () => set({ habitModalOpen: false, habitModalEditId: null }),
    openProjectModal: (editId = "new") => set({ projectModalEditId: editId }),
    closeProjectModal: () => set({ projectModalEditId: null }),
    setGoalModalOpen: (v) => set({ goalModalOpen: v, goalModalEditId: v ? "new" : null }),
    openGoalModal: (editId = "new") => set({ goalModalOpen: true, goalModalEditId: editId }),
    closeGoalModal: () => set({ goalModalOpen: false, goalModalEditId: null }),
    checkDayAndClock(forceJumpToToday = false) {
      const realToday = todayKey();
      const { currentTodayKey, userChangedDate, data } = get();
      const dayChanged = realToday !== currentTodayKey;
      const shouldMoveSelected =
        forceJumpToToday ||
        (dayChanged && (data.selectedDate === currentTodayKey || !userChangedDate));

      if (dayChanged) {
        set({ currentTodayKey: realToday });
      }
      if (shouldMoveSelected && data.selectedDate !== realToday) {
        set({ userChangedDate: false });
        commit((d) => {
          d.selectedDate = realToday;
          ensureDay(d, realToday);
          if (d.settings.autoRollover) {
            d.tasks.forEach((t) => {
              if (t.status !== "done" && t.dueDate && diffDays(t.dueDate, realToday) < 0) {
                t.dueDate = realToday;
                t.updatedAt = Date.now();
              }
            });
          }
        }, { sync: false });
      }
    },
    setShutdownModalOpen: (v) => set({ shutdownModalOpen: v }),
    setConflictRemote: (r) => set({ conflictRemote: r }),

    addToast(message, opts = {}) {
      const id = uid("toast");
      set((s) => ({ toasts: [...s.toasts.slice(-3), { id, message, type: opts.type, canUndo: opts.canUndo }] }));
      window.setTimeout(() => get().dismissToast(id), 4500);
    },

    dismissToast(id) {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    },

    undo() {
      const stack = get().undoStack;
      if (!stack.length) return;
      const last = stack[stack.length - 1];
      const restored = normalizeState(last.snapshot);
      restored.updatedAt = Date.now();
      set({ data: restored, undoStack: stack.slice(0, -1) });
      persistStateLocally(restored);
      scheduleUniversalPush();
      scheduleGooglePush();
      applyThemeDom(restored.settings.theme);
      get().addToast(`عملیات «${last.label}» بازگردانی شد.`);
    },

    completeOnboarding(opts) {
      if (opts.theme) applyThemeDom(opts.theme);
      commit((d) => {
        d.settings.onboarded = true;
        if (opts.displayName !== undefined) d.settings.displayName = opts.displayName.trim();
        if (opts.theme) d.settings.theme = opts.theme;
        if (opts.workStartHour !== undefined) d.settings.workStartHour = opts.workStartHour;
        if (opts.workEndHour !== undefined) d.settings.workEndHour = opts.workEndHour;
      });
      set({ authModalOpen: false });
    },

    finalizeGoogleLogin(profile) {
      if (!profile) return;
      commit((d) => {
        d.settings.onboarded = true;
        if (!d.settings.displayName) d.settings.displayName = profile.name;
      });
      set({ googleProfile: profile, authModalOpen: false });
    },

    async connectGoogleAccount() {
      const profile = await signInGoogle();
      if (profile) {
        commit((d) => {
          d.settings.onboarded = true;
          if (!d.settings.displayName) d.settings.displayName = profile.name;
        });
        set({ authModalOpen: false });
        // Immediately sync user's YouTube Subscriptions, Playlists & Liked Videos right after Google Sign-In!
        if (hasYouTubeAccess()) {
          getYouTubeAccessToken(false)
            .then(async (tok) => {
              if (!tok) return;
              const synced = await fetchYouTubeOAuthSync(tok, get().data.settings.ytProxyUrl);
              if (synced.ok) {
                get().mergeFullYouTubeAccountSync(synced);
                get().addToast(
                  `یوتیوب شما هم همگام شد: ${synced.subscriptions.length} اشتراک · ${synced.playlists.length} پلی‌لیست · ${synced.likedVideos.length} لایک`
                );
              }
            })
            .catch(() => {});
        }
        return true;
      }
      return false;
    },

    async connectGoogleYouTube() {
      const res = await connectYouTubeAccount();
      if (res.ok) {
        set({ youtubeConnected: true });
        void get().syncYouTubeAccountNow({ interactive: false, showToast: true });
      }
      return res;
    },

    async registerUniversal(input) {
      const res = await registerUniversalAccount(input);
      if (res.ok && res.user) {
        commit((d) => {
          d.settings.onboarded = true;
          if (!d.settings.displayName && res.user?.displayName) {
            d.settings.displayName = res.user.displayName;
          }
        });
        set({ universalUser: res.user, authModalOpen: false });
      }
      return { ok: res.ok, message: res.message };
    },

    async loginUniversal(input) {
      const res = await loginUniversalAccount(input);
      if (res.ok && res.user) {
        commit((d) => {
          d.settings.onboarded = true;
          if (!d.settings.displayName && res.user?.displayName) {
            d.settings.displayName = res.user.displayName;
          }
        }, { sync: false });
        set({ universalUser: res.user, authModalOpen: false });
      }
      return { ok: res.ok, message: res.message };
    },

    async logoutUniversal() {
      await flushUniversalCloudBeforeLogout();
      if (get().googleProfile) {
        signOutGoogle(true);
      }
      logoutUniversalAccount(true);
      const keepTheme = get().data.settings.theme || "dark";
      clearYouTubeClientCache();
      await wipeAllLocalAccountData();
      const fresh = createDefaultState();
      fresh.settings.theme = keepTheme;
      fresh.settings.onboarded = true;
      applyThemeDom(keepTheme);
      _lastArenaBootSyncKey = "";
      set((s) => ({
        data: fresh,
        undoStack: [],
        conflictRemote: null,
        googleProfile: null,
        universalUser: null,
        youtubeConnected: false,
        syncStatus: "disconnected",
        syncMessage: "ذخیره روی این دستگاه",
        mediaPlayer: {
          ...s.mediaPlayer,
          activeItem: null,
          activePlaylistId: null,
          activeQueue: [],
          playing: false,
          currentTime: 0,
          duration: 0,
        },
      }));
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("homa:account-reset"));
      }
      get().addToast("از حساب کاربری خارج شدید و اطلاعات این دستگاه برای حفظ حریم خصوصی پاکسازی شد.");
    },

    replaceAllData(next, syncCloud = true) {
      const rawNorm = normalizeState(next);
      const normalized = syncCloud ? rawNorm : preserveLocalYouTubeState(get().data, rawNorm);
      applyThemeDom(normalized.settings.theme);
      set({ data: normalized });
      persistStateLocally(normalized);
      if (hasAnyYouTubeData(normalized)) saveYouTubeVaultLocally(normalized);
      if (syncCloud) {
        scheduleUniversalPush();
        scheduleGooglePush();
      }
    },

    async importJsonBackup(text, passphrase = "") {
      let parsed: unknown = safeJsonParse(text);
      if (isEncryptedEnvelope(parsed)) {
        if (!passphrase.trim()) {
          throw new Error("این فایل پشتیبان رمزنگاری شده است. لطفاً رمزعبور آن را وارد کنید.");
        }
        const plain = await decryptPayload(parsed, passphrase.trim());
        parsed = safeJsonParse(plain);
      }
      const normalized = normalizeState(parsed);
      normalized.settings.onboarded = true;
      const prev = get().data;
      set((s) => ({
        data: normalized,
        undoStack: [...s.undoStack.slice(-19), { label: "بازیابی فایل پشتیبان", snapshot: prev }],
      }));
      applyThemeDom(normalized.settings.theme);
      persistStateLocally(normalized);
      scheduleGooglePush();
      get().addToast("پشتیبان با موفقیت بازیابی و همگام‌سازی شد.", { canUndo: true });
    },

    setSelectedDate(dateKey) {
      const norm = normalizeDateKey(dateKey) || todayKey();
      set({ userChangedDate: norm !== todayKey() });
      commit((d) => {
        d.selectedDate = norm;
        ensureDay(d, norm);
      }, { sync: false });
    },

    shiftSelectedDate(delta) {
      const nextDate = addDays(get().data.selectedDate || todayKey(), delta);
      get().setSelectedDate(nextDate);
    },

    goToday() {
      get().setSelectedDate(todayKey());
    },

    setTheme(theme) {
      applyThemeDom(theme);
      commit((d) => { d.settings.theme = theme; });
    },

    toggleTheme() {
      const cur = get().data.settings.theme;
      get().setTheme(cur === "dark" ? "light" : "dark");
    },

    updateSettings(patch) {
      if (patch.timezone !== undefined) {
        setPreferredTimezone(patch.timezone);
      }
      commit((d) => { d.settings = { ...d.settings, ...patch }; });
      if (patch.theme) applyThemeDom(patch.theme);
      if (patch.timezone !== undefined) {
        get().checkDayAndClock(true);
      }
    },

    updateDayFocus(dateKey, focus) {
      commit((d) => {
        const day = ensureDay(d, dateKey);
        day.focus = focus;
        day.updatedAt = Date.now();
      });
    },

    saveDayJournal(dateKey, patch) {
      commit((d) => {
        const day = ensureDay(d, dateKey);
        day.journal = { ...day.journal, ...patch };
        day.updatedAt = Date.now();
      });
      get().addToast("جمع‌بندی روزانه ذخیره شد.");
    },

    upsertBlock(dateKey, block) {
      commit((d) => {
        const day = ensureDay(d, dateKey);
        if (block.id) {
          const target = day.blocks.find((x) => x.id === block.id);
          if (target) {
            target.title = block.title;
            target.start = block.start;
            target.end = block.end;
            target.type = block.type;
          }
        } else {
          day.blocks.push({
            id: uid("blk"),
            start: block.start,
            end: block.end,
            title: block.title,
            type: block.type,
            taskId: block.taskId ?? null,
            done: false,
            notes: "",
          });
        }
        day.activeTemplateId = null;
        day.updatedAt = Date.now();
      }, { undoLabel: block.id ? "ویرایش بازه زمانی" : "ثبت بازه زمانی" });
    },

    toggleBlockDone(dateKey, blockId) {
      commit((d) => {
        const day = ensureDay(d, dateKey);
        const blk = day.blocks.find((b) => b.id === blockId);
        if (!blk) return;
        blk.done = !blk.done;
        day.updatedAt = Date.now();
        if (blk.taskId) {
          const linked = d.tasks.find((t) => t.id === blk.taskId);
          if (linked) {
            linked.status = blk.done ? "done" : "todo";
            linked.completedAt = blk.done ? Date.now() : null;
            linked.updatedAt = Date.now();
          }
        }
      });
    },

    deleteBlock(dateKey, blockId) {
      commit((d) => {
        const day = ensureDay(d, dateKey);
        day.blocks = day.blocks.filter((b) => b.id !== blockId);
        day.activeTemplateId = null;
        day.updatedAt = Date.now();
      }, { undoLabel: "حذف بازه زمانی" });
      get().addToast("بازه زمانی حذف شد.", { canUndo: true });
    },

    autoScheduleDay(dateKey) {
      const state = get().data;
      const existing = state.days[dateKey]?.blocks || [];
      const created = computeAutoScheduledBlocks(
        dateKey,
        existing,
        state.tasks,
        state.settings.workStartHour,
        state.settings.workEndHour,
        state.settings.blockBufferMin
      );
      if (!created.length) {
        get().addToast("همه کارهای امروز از قبل زمان‌بندی شده‌اند یا زمان خالی کافی در بازه کاری وجود ندارد.");
        return;
      }
      commit((d) => {
        const day = ensureDay(d, dateKey);
        day.blocks.push(...created);
        day.updatedAt = Date.now();
      }, { undoLabel: "چیدمان خودکار روز" });
      get().addToast(`${toFaDigits(created.length)} وظیفه به‌صورت خودکار در زمان‌های خالی تقویم چیده شد.`, { canUndo: true });
    },

    applyTemplateToDay(dateKey, templateId) {
      const tpl = get().data.templates.find((t) => t.id === templateId);
      if (!tpl) return;
      let autoSavedPersonal = false;

      commit((d) => {
        const day = ensureDay(d, dateKey);
        const curBlocks = day.blocks || [];

        // If user is switching away from their own custom schedule to another template,
        // automatically preserve their schedule in BOTH `day.savedPersonalBlocks` and `tpl_personal_auto`!
        if (curBlocks.length > 0 && templateId !== PERSONAL_TEMPLATE_ID) {
          const curSig = blocksSignature(curBlocks);
          const matchesSystemTpl = d.templates.some(
            (t) => t.isSystem && blocksSignature(t.blocks) === curSig
          );
          if (!matchesSystemTpl) {
            day.savedPersonalBlocks = structuredClone(curBlocks);
            const personalTpl = {
              id: PERSONAL_TEMPLATE_ID,
              name: "برنامه شخصی من",
              isPersonal: true,
              isSystem: false,
              updatedAt: Date.now(),
              blocks: curBlocks.map((b) => ({
                start: b.start,
                end: b.end,
                title: b.title,
                type: b.type,
              })),
            };
            d.templates = [personalTpl, ...d.templates.filter((t) => t.id !== PERSONAL_TEMPLATE_ID)];
            autoSavedPersonal = true;
          }
        }

        // If user explicitly chose their personal template and this day has exact savedPersonalBlocks, restore with done/taskId intact!
        if (templateId === PERSONAL_TEMPLATE_ID && day.savedPersonalBlocks && day.savedPersonalBlocks.length > 0) {
          day.blocks = structuredClone(day.savedPersonalBlocks);
          day.activeTemplateId = PERSONAL_TEMPLATE_ID;
        } else {
          day.blocks = tpl.blocks.map((b) => ({
            id: uid("blk"),
            start: b.start,
            end: b.end,
            title: b.title,
            type: b.type,
            taskId: null,
            done: false,
            notes: "",
          }));
          day.activeTemplateId = templateId;
        }
        day.updatedAt = Date.now();
      }, { undoLabel: `اعمال قالب «${tpl.name}»` });

      get().addToast(
        autoSavedPersonal
          ? `قالب «${tpl.name}» اعمال شد. برنامه قبلی شما خودکار در «برنامه شخصی من» ذخیره شد.`
          : `قالب «${tpl.name}» اعمال شد.`,
        { canUndo: true }
      );
    },

    restorePersonalSchedule(dateKey) {
      const state = get().data;
      const day = state.days[dateKey];
      const personalTpl = state.templates.find((t) => t.id === PERSONAL_TEMPLATE_ID);
      const hasDaySnapshot = Boolean(day?.savedPersonalBlocks && day.savedPersonalBlocks.length > 0);
      if (!hasDaySnapshot && !personalTpl) {
        get().addToast("هنوز برنامه شخصی ذخیره‌شده‌ای وجود ندارد.", { type: "warn" });
        return;
      }
      commit((d) => {
        const target = ensureDay(d, dateKey);
        if (target.savedPersonalBlocks && target.savedPersonalBlocks.length > 0) {
          target.blocks = structuredClone(target.savedPersonalBlocks);
        } else if (personalTpl) {
          target.blocks = personalTpl.blocks.map((b) => ({
            id: uid("blk"),
            start: b.start,
            end: b.end,
            title: b.title,
            type: b.type,
            taskId: null,
            done: false,
            notes: "",
          }));
        }
        target.activeTemplateId = PERSONAL_TEMPLATE_ID;
        target.updatedAt = Date.now();
      }, { undoLabel: "بازگشت به برنامه شخصی" });
      get().addToast("برنامه شخصی شما بازیابی شد.", { canUndo: true });
    },

    saveAsPersonalTemplate(dateKey) {
      const blocks = get().data.days[dateKey]?.blocks || [];
      if (!blocks.length) {
        get().addToast("ابتدا حداقل یک بازه زمانی در این روز ثبت کنید.", { type: "warn" });
        return;
      }
      commit((d) => {
        const day = ensureDay(d, dateKey);
        day.savedPersonalBlocks = structuredClone(blocks);
        day.activeTemplateId = PERSONAL_TEMPLATE_ID;
        const personalTpl = {
          id: PERSONAL_TEMPLATE_ID,
          name: "برنامه شخصی من",
          isPersonal: true,
          isSystem: false,
          updatedAt: Date.now(),
          blocks: blocks.map((b) => ({ start: b.start, end: b.end, title: b.title, type: b.type })),
        };
        d.templates = [personalTpl, ...d.templates.filter((t) => t.id !== PERSONAL_TEMPLATE_ID)];
      });
      get().addToast("برنامه فعلی به عنوان «برنامه شخصی من» ذخیره شد.");
    },

    saveDayAsTemplate(dateKey, name) {
      const blocks = get().data.days[dateKey]?.blocks || [];
      if (!blocks.length || !name.trim()) return;
      commit((d) => {
        d.templates.unshift({
          id: uid("tpl"),
          name: name.trim(),
          isPersonal: false,
          isSystem: false,
          updatedAt: Date.now(),
          blocks: blocks.map((b) => ({ start: b.start, end: b.end, title: b.title, type: b.type })),
        });
      });
      get().addToast(`قالب «${name.trim()}» در لیست قالب‌های شما ذخیره شد.`);
    },

    deleteTemplate(templateId) {
      commit((d) => {
        d.templates = d.templates.filter((t) => t.id !== templateId);
      }, { undoLabel: "حذف قالب روتین" });
      get().addToast("قالب حذف شد.", { canUndo: true });
    },

    addTaskQuick(raw, defaultDate) {
      const parsed = parseQuickCapture(raw, defaultDate);
      if (!parsed.title) return;
      get().addTask({
        title: parsed.title,
        priority: parsed.priority,
        projectId: null,
        dueDate: parsed.dueDate,
        estimateMin: parsed.estimateMin,
        recurrence: "none",
        tags: parsed.tags,
        notes: "",
      });
    },

    addTask(input) {
      const now = Date.now();
      commit((d) => {
        d.tasks.unshift({
          id: uid("tsk"),
          title: input.title,
          notes: input.notes,
          status: input.status || "todo",
          priority: input.priority,
          projectId: input.projectId,
          tags: input.tags,
          dueDate: input.dueDate,
          estimateMin: input.estimateMin,
          spentMin: 0,
          pomodoros: 0,
          subtasks: [],
          recurrence: input.recurrence,
          isMIT: false,
          mitDate: "",
          createdAt: now,
          updatedAt: now,
          completedAt: input.status === "done" ? now : null,
        });
      });
    },

    updateTask(taskId, patch) {
      commit((d) => {
        const t = d.tasks.find((x) => x.id === taskId);
        if (!t) return;
        Object.assign(t, patch);
        if (patch.status !== undefined) t.completedAt = patch.status === "done" ? Date.now() : null;
        t.updatedAt = Date.now();
      });
    },

    toggleTaskDone(taskId) {
      let nextRecDate = "";
      commit((d) => {
        const t = d.tasks.find((x) => x.id === taskId);
        if (!t) return;
        const becomingDone = t.status !== "done";
        t.status = becomingDone ? "done" : "todo";
        t.completedAt = becomingDone ? Date.now() : null;
        t.updatedAt = Date.now();
        if (becomingDone && t.recurrence !== "none") {
          nextRecDate = computeNextRecurrenceDate(t.dueDate, t.recurrence);
          d.tasks.unshift({
            ...structuredClone(t),
            id: uid("tsk"),
            status: "todo",
            dueDate: nextRecDate,
            completedAt: null,
            subtasks: t.subtasks.map((st) => ({ ...st, id: uid("sub"), done: false })),
            createdAt: Date.now(),
            updatedAt: Date.now(),
          });
        }
      });
      if (nextRecDate) get().addToast(`نسخه تکراری بعدی برای ${nextRecDate} ایجاد شد.`);
    },

    toggleTaskMIT(taskId, dateKey) {
      commit((d) => {
        const t = d.tasks.find((x) => x.id === taskId);
        if (!t) return;
        t.isMIT = !t.isMIT;
        t.mitDate = t.isMIT ? dateKey : "";
        t.updatedAt = Date.now();
      });
    },

    deleteTask(taskId) {
      const t = get().data.tasks.find((x) => x.id === taskId);
      commit((d) => { d.tasks = d.tasks.filter((x) => x.id !== taskId); d.deletedIds = { ...(d.deletedIds || {}), [taskId]: Date.now() }; }, { undoLabel: `حذف «${t?.title || "وظیفه"}»` });
      if (get().inspectorTaskId === taskId) set({ inspectorTaskId: null });
      get().addToast("وظیفه حذف شد.", { canUndo: true });
    },

    addSubtask(taskId, title) {
      const clean = title.trim();
      if (!clean) return;
      commit((d) => {
        const t = d.tasks.find((x) => x.id === taskId);
        if (!t) return;
        t.subtasks.push({ id: uid("sub"), title: clean, done: false });
        t.updatedAt = Date.now();
      });
    },

    toggleSubtask(taskId, subId) {
      commit((d) => {
        const t = d.tasks.find((x) => x.id === taskId);
        const st = t?.subtasks.find((x) => x.id === subId);
        if (!st || !t) return;
        st.done = !st.done;
        t.updatedAt = Date.now();
      });
    },

    deleteSubtask(taskId, subId) {
      commit((d) => {
        const t = d.tasks.find((x) => x.id === taskId);
        if (!t) return;
        t.subtasks = t.subtasks.filter((x) => x.id !== subId);
        t.updatedAt = Date.now();
      });
    },

    addTaskTag(taskId, tag) {
      const clean = tag.trim().replace(/^#/, "");
      if (!clean) return;
      commit((d) => {
        const t = d.tasks.find((x) => x.id === taskId);
        if (!t) return;
        t.tags = Array.from(new Set([...t.tags, clean]));
        t.updatedAt = Date.now();
      });
    },

    removeTaskTag(taskId, tag) {
      commit((d) => {
        const t = d.tasks.find((x) => x.id === taskId);
        if (!t) return;
        t.tags = t.tags.filter((x) => x !== tag);
        t.updatedAt = Date.now();
      });
    },

    moveOverdueTasksToDate(targetDate) {
      const today = todayKey();
      let moved = 0;
      commit((d) => {
        d.tasks.forEach((t) => {
          if (t.status !== "done" && t.dueDate && diffDays(t.dueDate, today) < 0) {
            t.dueDate = targetDate;
            t.updatedAt = Date.now();
            moved++;
          }
        });
      }, { undoLabel: "به‌روزرسانی کارهای عقب‌افتاده" });
      if (moved > 0) get().addToast(`${toFaDigits(moved)} وظیفه عقب‌افتاده منتقل شد.`, { canUndo: true });
    },

    rolloverUnfinishedTasks() {
      const today = todayKey();
      const tomorrow = addDays(today, 1);
      let moved = 0;
      commit((d) => {
        d.tasks.forEach((t) => {
          if (t.status !== "done" && t.dueDate && diffDays(t.dueDate, today) <= 0) {
            t.dueDate = tomorrow;
            t.updatedAt = Date.now();
            moved++;
          }
        });
      }, { undoLabel: "انتقال کارهای ناتمام به فردا" });
      if (moved > 0) get().addToast(`${toFaDigits(moved)} وظیفه ناتمام به فردا منتقل شد.`, { canUndo: true });
    },

    upsertProject(input) {
      const now = Date.now();
      commit((d) => {
        if (input.id) {
          const target = d.projects.find((p) => p.id === input.id);
          if (target) Object.assign(target, { ...input, updatedAt: now });
        } else {
          d.projects.push({
            id: uid("prj"),
            title: input.title,
            area: input.area,
            color: input.color,
            status: input.status,
            deadline: input.deadline,
            description: input.description,
            milestones: [],
            createdAt: now,
            updatedAt: now,
          });
        }
      });
      get().addToast(input.id ? "پروژه به‌روزرسانی شد." : "پروژه جدید ایجاد شد.");
    },

    deleteProject(projectId) {
      commit((d) => {
        d.projects = d.projects.filter((p) => p.id !== projectId);
        d.deletedIds = { ...(d.deletedIds || {}), [projectId]: Date.now() };
        d.tasks.forEach((t) => { if (t.projectId === projectId) t.projectId = null; });
      }, { undoLabel: "حذف پروژه" });
      get().addToast("پروژه حذف شد.", { canUndo: true });
    },

    addMilestone(projectId, title) {
      const clean = title.trim();
      if (!clean) return;
      commit((d) => {
        const p = d.projects.find((x) => x.id === projectId);
        if (!p) return;
        p.milestones.push({ id: uid("ms"), title: clean, done: false });
        p.updatedAt = Date.now();
      });
    },

    toggleMilestone(projectId, msId) {
      commit((d) => {
        const p = d.projects.find((x) => x.id === projectId);
        const m = p?.milestones.find((x) => x.id === msId);
        if (!m || !p) return;
        m.done = !m.done;
        p.updatedAt = Date.now();
      });
    },

    deleteMilestone(projectId, msId) {
      commit((d) => {
        const p = d.projects.find((x) => x.id === projectId);
        if (!p) return;
        p.milestones = p.milestones.filter((m) => m.id !== msId);
        p.updatedAt = Date.now();
      });
    },

    addGoal(input) {
      get().upsertGoal(input);
    },

    upsertGoal(input) {
      commit((d) => {
        if (input.id) {
          const g = d.goals.find((x) => x.id === input.id);
          if (g) {
            g.title = input.title;
            g.target = Math.max(1, input.target);
            if (input.current !== undefined) g.current = Math.max(0, input.current);
            g.unit = input.unit || "واحد";
            g.quarter = input.quarter || "فصل جاری";
            if (input.color) g.color = input.color;
            g.updatedAt = Date.now();
          }
        } else {
          d.goals.push({
            id: uid("goal"),
            title: input.title,
            target: Math.max(1, input.target),
            current: Math.max(0, input.current || 0),
            unit: input.unit || "واحد",
            quarter: input.quarter || "فصل جاری",
            projectId: null,
            color: input.color || "#4285f4",
            updatedAt: Date.now(),
          });
        }
      });
      get().addToast(input.id ? "هدف کلیدی به‌روزرسانی شد." : "هدف کلیدی ثبت شد.");
    },

    stepGoal(goalId, delta) {
      commit((d) => {
        const g = d.goals.find((x) => x.id === goalId);
        if (!g) return;
        g.current = Math.max(0, (Number(g.current) || 0) + delta);
        g.updatedAt = Date.now();
      });
    },

    deleteGoal(goalId) {
      commit((d) => { d.goals = d.goals.filter((g) => g.id !== goalId); d.deletedIds = { ...(d.deletedIds || {}), [goalId]: Date.now() }; }, { undoLabel: "حذف هدف" });
      get().addToast("هدف حذف شد.", { canUndo: true });
    },

    addHabit(input) {
      get().upsertHabit(input);
    },

    upsertHabit(input) {
      const now = Date.now();
      commit((d) => {
        if (input.id) {
          const h = d.habits.find((x) => x.id === input.id);
          if (h) {
            h.title = input.title;
            h.category = input.category || "عمومی";
            h.frequency = input.frequency;
            h.targetPerDay = Math.max(1, input.targetPerDay);
            h.color = input.color;
            h.updatedAt = now;
          }
        } else {
          d.habits.push({
            id: uid("hab"),
            title: input.title,
            category: input.category || "عمومی",
            frequency: input.frequency,
            targetPerDay: Math.max(1, input.targetPerDay),
            color: input.color,
            logs: {},
            bestStreak: 0,
            createdAt: now,
            updatedAt: now,
          });
        }
      });
      get().addToast(input.id ? "عادت به‌روزرسانی شد." : "عادت جدید اضافه شد.");
    },

    incrementHabit(habitId, dateKey) {
      commit((d) => {
        const h = d.habits.find((x) => x.id === habitId);
        if (!h) return;
        const target = Number(h.targetPerDay) || 1;
        const cur = Number(h.logs[dateKey]) || 0;
        h.logs[dateKey] = target === 1 ? (cur >= 1 ? 0 : 1) : (cur >= target ? 0 : cur + 1);
        const st = computeHabitStreak(h, todayKey());
        if (st > h.bestStreak) h.bestStreak = st;
        h.updatedAt = Date.now();
      });
    },

    toggleHabitDay(habitId, dateKey) {
      commit((d) => {
        const h = d.habits.find((x) => x.id === habitId);
        if (!h) return;
        const target = Number(h.targetPerDay) || 1;
        h.logs[dateKey] = (Number(h.logs[dateKey]) || 0) >= target ? 0 : target;
        const st = computeHabitStreak(h, todayKey());
        if (st > h.bestStreak) h.bestStreak = st;
        h.updatedAt = Date.now();
      });
    },

    deleteHabit(habitId) {
      commit((d) => { d.habits = d.habits.filter((h) => h.id !== habitId); d.deletedIds = { ...(d.deletedIds || {}), [habitId]: Date.now() }; }, { undoLabel: "حذف عادت" });
      get().addToast("عادت حذف شد.", { canUndo: true });
    },

    createNote() {
      const id = uid("note");
      const now = Date.now();
      commit((d) => {
        d.notes.unshift({
          id,
          title: "یادداشت جدید",
          content: "",
          tags: [],
          projectId: null,
          pinned: false,
          createdAt: now,
          updatedAt: now,
        });
      });
      return id;
    },

    updateNote(noteId, patch) {
      commit((d) => {
        const n = d.notes.find((x) => x.id === noteId);
        if (!n) return;
        Object.assign(n, patch);
        n.updatedAt = Date.now();
      });
    },

    deleteNote(noteId) {
      commit((d) => { d.notes = d.notes.filter((n) => n.id !== noteId); d.deletedIds = { ...(d.deletedIds || {}), [noteId]: Date.now() }; }, { undoLabel: "حذف یادداشت" });
      get().addToast("یادداشت حذف شد.", { canUndo: true });
    },

    setTimerMode(mode) {
      stopTimerLoop();
      const { data, timer } = get();
      const nextTimer: TimerState =
        mode === "stopwatch"
          ? { ...timer, mode, running: false, elapsedSec: 0, endAt: null, startedAt: null }
          : (() => {
              const sec = getDurationForMode(data.settings, mode, timer.totalSec);
              return { ...timer, mode, running: false, totalSec: sec, remainingSec: sec, endAt: null };
            })();
      set({ timer: nextTimer });
      saveTimerSnapshot(nextTimer);
      document.title = "هَما — فضای شخصی زمان، تمرکز و یادگیری";
    },

    setTimerCustomMin(mins) {
      stopTimerLoop();
      const sec = Math.max(1, Math.round(mins)) * 60;
      const nextTimer: TimerState = { ...get().timer, mode: "custom", running: false, totalSec: sec, remainingSec: sec, endAt: null };
      set({ timer: nextTimer });
      saveTimerSnapshot(nextTimer);
    },

    setTimerCustomSeconds(totalSec) {
      stopTimerLoop();
      const sec = Math.max(1, Math.min(23 * 3600 + 59 * 60 + 59, Math.round(totalSec)));
      const nextTimer: TimerState = { ...get().timer, mode: "custom", running: false, totalSec: sec, remainingSec: sec, endAt: null };
      set({ timer: nextTimer });
      saveTimerSnapshot(nextTimer);
    },

    setTimerLinkedTask(taskId) {
      const nextTimer = { ...get().timer, linkedTaskId: taskId };
      set({ timer: nextTimer });
      saveTimerSnapshot(nextTimer);
    },

    startFocusWithTask(taskId) {
      const { data, timer } = get();
      if (!timer.running) {
        const sec = getDurationForMode(data.settings, "pomodoro", timer.totalSec);
        const nextTimer: TimerState = { ...timer, mode: "pomodoro", linkedTaskId: taskId, totalSec: sec, remainingSec: sec };
        set({ route: "focus", timer: nextTimer });
        const stAfter = get();
        if (stAfter.data.settings.arenaOptIn !== false) {
          const linked = stAfter.data.tasks.find((t) => t.id === taskId);
          syncArenaStats(stAfter.data, stAfter.universalUser, stAfter.googleProfile, {
            status: "studying",
            currentSubject: linked?.title || "",
            force: true,
          }).catch(() => {});
        }
        saveTimerSnapshot(nextTimer);
        get().toggleTimerRun();
      } else {
        const nextTimer = { ...timer, linkedTaskId: taskId };
        set({ route: "focus", timer: nextTimer });
        saveTimerSnapshot(nextTimer);
      }
    },

    toggleTimerRun() {
      const { timer } = get();
      if (timer.running) {
        stopTimerLoop();
        const nextTimer: TimerState = { ...timer, running: false, endAt: null, startedAt: null };
        set({ timer: nextTimer });
        saveTimerSnapshot(nextTimer);
        const stRun = get();
        if (stRun.data.settings.arenaOptIn !== false) {
          const linked = stRun.data.tasks.find((t) => t.id === nextTimer.linkedTaskId);
          syncArenaStats(stRun.data, stRun.universalUser, stRun.googleProfile, {
            status: "studying",
            currentSubject: linked?.title || "",
            force: true,
          }).catch(() => {});
        }
        document.title = "هَما — فضای شخصی زمان، تمرکز و یادگیری";
        const stPause = get();
        if (stPause.data.settings.arenaOptIn !== false) {
          syncArenaStats(stPause.data, stPause.universalUser, stPause.googleProfile, { status: "idle", force: true }).catch(() => {});
        }
      } else {
        const now = getSyncedNowMs();
        const rem = timer.remainingSec > 0 ? timer.remainingSec : timer.totalSec;
        const nextTimer: TimerState =
          timer.mode === "stopwatch"
            ? { ...timer, running: true, startedAt: now - timer.elapsedSec * 1000 }
            : { ...timer, running: true, remainingSec: rem, endAt: now + rem * 1000 };
        set({ timer: nextTimer });
        saveTimerSnapshot(nextTimer);
        stopTimerLoop();
        timerInterval = window.setInterval(() => get().tickTimer(), 500);
      }
    },

    resetTimer() {
      stopTimerLoop();
      const s = get().timer;
      const nextTimer: TimerState = {
        ...s,
        running: false,
        endAt: null,
        startedAt: null,
        elapsedSec: 0,
        remainingSec: s.totalSec,
      };
      set({ timer: nextTimer });
      saveTimerSnapshot(nextTimer);
      document.title = "هَما — فضای شخصی زمان، تمرکز و یادگیری";
    },

    finishStopwatch() {
      const { timer } = get();
      const mins = Math.max(1, Math.round(timer.elapsedSec / 60));
      stopTimerLoop();
      logFocusSession(mins, "stopwatch", timer.linkedTaskId);
      const nextTimer: TimerState = { ...timer, running: false, elapsedSec: 0, startedAt: null };
      set({ timer: nextTimer });
      saveTimerSnapshot(nextTimer);
      get().addToast(`${toFaDigits(mins)} دقیقه کار عمیق ثبت شد.`);
    },

    toggleZenMode() {
      set((s) => ({ timer: { ...s.timer, zenMode: !s.timer.zenMode } }));
    },

    tickTimer() {
      const { timer, data } = get();
      if (!timer.running) return;
      const now = getSyncedNowMs();
      if (timer.mode === "stopwatch") {
        const elapsed = Math.max(0, Math.floor((now - (timer.startedAt || now)) / 1000));
        set({ timer: { ...timer, elapsedSec: elapsed } });
      } else {
        const rem = Math.max(0, Math.ceil(((timer.endAt || now) - now) / 1000));
        if (rem <= 0) {
          stopTimerLoop();
          const finishedMode = timer.mode;
          const durMin = Math.round(timer.totalSec / 60);
          let nextCycle = timer.cycleCount;
          if (finishedMode === "pomodoro" || finishedMode === "custom") {
            nextCycle++;
            if (timer.totalSec >= 60) {
              logFocusSession(Math.max(1, durMin), finishedMode, timer.linkedTaskId);
            }
          }
          playAlarmLoop(data.settings.alarmSound || "synth-bell");
          const nextTimer: TimerState = {
            ...timer,
            running: false,
            remainingSec: 0,
            endAt: null,
            cycleCount: nextCycle,
            alarmModalOpen: true,
            alarmFinishedMode: finishedMode,
            alarmDurationMin: durMin,
          };
          set({ timer: nextTimer });
          saveTimerSnapshot(nextTimer);
          document.title = "پایان زمان تمرکز · هَما";
          return;
        }
        set({ timer: { ...timer, remainingSec: rem } });
      }
    },

    dismissTimerAlarm(switchNext) {
      stopAlarm();
      const { timer, data } = get();
      set({ timer: { ...timer, alarmModalOpen: false } });
      if (switchNext) {
        if (timer.alarmFinishedMode === "shortBreak" || timer.alarmFinishedMode === "longBreak") {
          get().setTimerMode("pomodoro");
        } else {
          const nextBreak: TimerMode =
            timer.cycleCount % (Number(data.settings.longBreakAfter) || 4) === 0 ? "longBreak" : "shortBreak";
          get().setTimerMode(nextBreak);
        }
      }
    },

    // --- Playlists & Media Player ---
    createPlaylist(input) {
      const id = uid("pl");
      const now = Date.now();
      commit((d) => {
        d.playlists.unshift({
          id,
          title: input.title.trim() || "پلی‌لیست جدید",
          category: input.category.trim() || "عمومی",
          description: input.description?.trim() || "",
          color: input.color || "#638cff",
          items: input.items || [],
          youtubePlaylistId: input.youtubePlaylistId,
          createdAt: now,
          updatedAt: now,
        });
      });
      get().addToast(`پلی‌لیست «${input.title.trim()}» ساخته شد.`);
      return id;
    },

    updatePlaylist(playlistId, patch) {
      commit((d) => {
        const pl = d.playlists.find((p) => p.id === playlistId);
        if (!pl) return;
        Object.assign(pl, patch);
        pl.updatedAt = Date.now();
      });
    },

    deletePlaylist(playlistId) {
      const pl = get().data.playlists.find((p) => p.id === playlistId);
      if (pl) {
        pl.items.forEach((it) => {
          if (it.localBlobKey) deleteLocalMediaFile(it.localBlobKey);
        });
      }
      if (get().mediaPlayer.activePlaylistId === playlistId) {
        get().stopMediaPlayer();
      }
      commit(
        (d) => {
          d.playlists = d.playlists.filter((p) => p.id !== playlistId);
          d.deletedIds = { ...(d.deletedIds || {}), [playlistId]: Date.now() };
        },
        { undoLabel: `حذف پلی‌لیست «${pl?.title || ""}»` }
      );
      get().addToast("پلی‌لیست حذف شد.", { canUndo: true });
    },

    addMediaItemsToPlaylist(playlistId, items) {
      if (!items.length) return;
      commit((d) => {
        let pl = d.playlists.find((p) => p.id === playlistId);
        if (!pl) {
          pl = d.playlists[0];
        }
        if (!pl) return;
        const existingVidIds = new Set(pl.items.map((x) => x.videoId).filter(Boolean));
        const filtered = items.filter((it) => !it.videoId || !existingVidIds.has(it.videoId));
        if (!filtered.length) return;
        pl.items.push(...filtered);
        pl.updatedAt = Date.now();
      });
    },

    removeMediaItemFromPlaylist(playlistId, itemId) {
      const pl = get().data.playlists.find((p) => p.id === playlistId);
      const target = pl?.items.find((x) => x.id === itemId);
      if (target?.localBlobKey) {
        deleteLocalMediaFile(target.localBlobKey);
      }
      if (get().mediaPlayer.activeItem?.id === itemId) {
        get().stopMediaPlayer();
      }
      commit(
        (d) => {
          const p = d.playlists.find((x) => x.id === playlistId);
          if (!p) return;
          p.items = p.items.filter((x) => x.id !== itemId);
          p.updatedAt = Date.now();
        },
        { undoLabel: "حذف مورد از پلی‌لیست" }
      );
    },

    moveMediaItem(playlistId, itemId, dir) {
      commit((d) => {
        const pl = d.playlists.find((p) => p.id === playlistId);
        if (!pl) return;
        const idx = pl.items.findIndex((x) => x.id === itemId);
        if (idx === -1) return;
        const targetIdx = dir === "up" ? idx - 1 : idx + 1;
        if (targetIdx < 0 || targetIdx >= pl.items.length) return;
        const [item] = pl.items.splice(idx, 1);
        pl.items.splice(targetIdx, 0, item);
        pl.updatedAt = Date.now();
      });
    },

    updateMediaItemNotes(playlistId, itemId, notes) {
      commit((d) => {
        if (playlistId) {
          const pl = d.playlists.find((p) => p.id === playlistId);
          const it = pl?.items.find((x) => x.id === itemId);
          if (it) {
            it.notes = notes;
            it.updatedAt = Date.now();
            pl!.updatedAt = Date.now();
          }
        }
        const hist = d.youtubeHistory.find((x) => x.id === itemId || (x.videoId && x.videoId === get().mediaPlayer.activeItem?.videoId));
        if (hist) {
          hist.notes = notes;
          hist.updatedAt = Date.now();
        }
      });
      const cur = get().mediaPlayer.activeItem;
      if (cur && cur.id === itemId) {
        set((s) => ({
          mediaPlayer: { ...s.mediaPlayer, activeItem: { ...cur, notes } },
        }));
      }
    },

    recordYouTubeHistory(item) {
      commit((d) => {
        const now = Date.now();
        const keyMatch = (x: MediaItem) =>
          item.videoId ? x.videoId === item.videoId : x.id === item.id;
        const existing = d.youtubeHistory.find(keyMatch);
        const merged: MediaItem = {
          ...item,
          notes: item.notes ?? existing?.notes ?? "",
          updatedAt: now,
        };
        if (d.deletedIds) {
          if (merged.id) delete d.deletedIds[merged.id];
          if (item.videoId) delete d.deletedIds[`ytw_${item.videoId}`];
        }
        d.youtubeHistory = [merged, ...d.youtubeHistory.filter((x) => !keyMatch(x))].slice(0, 300);
      }, { sync: true, ytVault: true });
    },

    clearYouTubeHistory() {
      commit((d) => {
        const now = Date.now();
        if (!d.deletedIds) d.deletedIds = {};
        for (const h of d.youtubeHistory || []) {
          if (h?.id) d.deletedIds[h.id] = now;
        }
        d.youtubeHistory = [];
      }, { undoLabel: "پاکسازی تاریخچه پخش", sync: true, ytVault: true });
      get().addToast("تاریخچه پخش پاک شد.", { canUndo: true });
    },
    toggleYouTubeSubscription(channel) {
      if (!channel.channelId) return;
      const exists = get().data.youtubeSubscriptions.some((c) => c.channelId === channel.channelId);
      const now = Date.now();
      commit((d) => {
        if (exists) {
          d.youtubeSubscriptions = d.youtubeSubscriptions.filter((c) => c.channelId !== channel.channelId);
          d.deletedIds = { ...(d.deletedIds || {}), [channel.channelId]: now };
        } else {
          const entry: YouTubeSubscription = {
            id: channel.channelId,
            channelId: channel.channelId,
            name: channel.name || "کانال یوتیوب",
            avatar: channel.avatar,
            verified: channel.verified,
            subscribedAt: now,
            updatedAt: now,
          };
          if (d.deletedIds?.[channel.channelId]) delete d.deletedIds[channel.channelId];
          d.youtubeSubscriptions = [entry, ...d.youtubeSubscriptions].map((s, idx) => ({ ...s, priorityOrder: idx }));
        }
      }, { sync: true, ytVault: true });
      get().addToast(exists ? `عضویت در «${channel.name}» لغو شد و در یوتیوب ثبت گردید.` : `در کانال «${channel.name}» عضو شدید و در یوتیوب ثبت گردید.`);
      sendYouTubeAccountAction(
        { action: exists ? "unsubscribe" : "subscribe", channelId: channel.channelId },
        get().data.settings.ytProxyUrl
      ).catch(() => {});
    },

    reorderYouTubeSubscriptions(orderedChannelIds) {
      if (!Array.isArray(orderedChannelIds) || !orderedChannelIds.length) return;
      const now = Date.now();
      commit((d) => {
        const byId = new Map(d.youtubeSubscriptions.map((s) => [s.channelId, s]));
        const next: YouTubeSubscription[] = [];
        const seen = new Set<string>();
        for (const cid of orderedChannelIds) {
          const item = byId.get(cid);
          if (item && !seen.has(cid)) {
            seen.add(cid);
            next.push(item);
          }
        }
        for (const item of d.youtubeSubscriptions) {
          if (!seen.has(item.channelId)) {
            seen.add(item.channelId);
            next.push(item);
          }
        }
        d.youtubeSubscriptions = next.map((s, idx) => ({
          ...s,
          priorityOrder: idx,
          updatedAt: now,
        }));
      }, { sync: true, ytVault: true });
    },

    toggleWatchLater(item) {
      const key = item.videoId || item.id;
      const exists = get().data.youtubeWatchLater.some((x) => (x.videoId || x.id) === key);
      const now = Date.now();
      commit((d) => {
        if (exists) {
          const removed = d.youtubeWatchLater.find((x) => (x.videoId || x.id) === key);
          d.youtubeWatchLater = d.youtubeWatchLater.filter((x) => (x.videoId || x.id) !== key);
          if (removed) d.deletedIds = { ...(d.deletedIds || {}), [removed.id]: now };
        } else {
          if (d.deletedIds?.[item.id]) delete d.deletedIds[item.id];
          d.youtubeWatchLater = [{ ...item, updatedAt: now }, ...d.youtubeWatchLater];
        }
      }, { sync: true, ytVault: true });
      get().addToast(exists ? "از «تماشای بعدی» حذف شد و در یوتیوب ثبت گردید." : "به «تماشای بعدی» اضافه شد و در یوتیوب ثبت گردید.");
      if (item.videoId) {
        sendYouTubeAccountAction(
          { action: exists ? "watch_later_remove" : "watch_later_add", videoId: item.videoId },
          get().data.settings.ytProxyUrl
        ).catch(() => {});
      }
    },

    toggleYouTubeLike(item) {
      const key = item.videoId || item.id;
      const exists = get().data.youtubeLikedVideos.some((x) => (x.videoId || x.id) === key);
      const now = Date.now();
      commit((d) => {
        if (exists) {
          const removed = d.youtubeLikedVideos.find((x) => (x.videoId || x.id) === key);
          d.youtubeLikedVideos = d.youtubeLikedVideos.filter((x) => (x.videoId || x.id) !== key);
          if (removed) d.deletedIds = { ...(d.deletedIds || {}), [removed.id]: now };
        } else {
          if (d.deletedIds?.[item.id]) delete d.deletedIds[item.id];
          d.youtubeLikedVideos = [{ ...item, updatedAt: now }, ...d.youtubeLikedVideos];
        }
      }, { sync: true, ytVault: true });
      get().addToast(exists ? "لایک ویدیو برداشته شد و در یوتیوب ثبت گردید." : "ویدیو پسندیده شد و در یوتیوب ثبت گردید.");
      if (item.videoId) {
        sendYouTubeAccountAction(
          { action: exists ? "unlike" : "like", videoId: item.videoId },
          get().data.settings.ytProxyUrl
        ).catch(() => {});
      }
    },

    toggleYouTubeInterest(topic) {
      const clean = topic.trim();
      if (!clean) return;
      commit((d) => {
        const cur = Array.isArray(d.youtubeInterests) ? d.youtubeInterests : [];
        const exists = cur.some((x) => x.toLowerCase() === clean.toLowerCase());
        d.youtubeInterests = exists
          ? cur.filter((x) => x.toLowerCase() !== clean.toLowerCase())
          : [clean, ...cur].slice(0, 16);
      }, { sync: true, ytVault: true });
    },

    toggleSavedYouTubePlaylist(pl) {
      if (!pl.playlistId) return;
      const exists = get().data.youtubeSavedPlaylists.some((x) => x.playlistId === pl.playlistId);
      const now = Date.now();
      commit((d) => {
        if (exists) {
          const removed = d.youtubeSavedPlaylists.find((x) => x.playlistId === pl.playlistId);
          d.youtubeSavedPlaylists = d.youtubeSavedPlaylists.filter((x) => x.playlistId !== pl.playlistId);
          if (removed) d.deletedIds = { ...(d.deletedIds || {}), [removed.id]: now };
        } else {
          const entry: SavedYouTubePlaylist = {
            id: `ytpl_${pl.playlistId}`,
            playlistId: pl.playlistId,
            title: pl.title || "پلی‌لیست یوتیوب",
            channel: pl.channel,
            thumbnail: pl.thumbnail,
            videosCount: pl.videosCount,
            manualBookmark: true,
            addedAt: now,
            updatedAt: now,
          };
          if (d.deletedIds?.[entry.id]) delete d.deletedIds[entry.id];
          d.youtubeSavedPlaylists = [entry, ...d.youtubeSavedPlaylists];
        }
      }, { sync: true, ytVault: true });
      get().addToast(exists ? "پلی‌لیست از کتابخانه شما حذف شد." : "پلی‌لیست در بخش پلی‌لیست‌های شما ذخیره شد.");
    },

    recordVideoWatchProgress(videoId, progressSec, durationSec) {
      if (!videoId || !Number.isFinite(progressSec)) return;
      const prevData = get().data;
      const cur = prevData.youtubeWatchProgress?.[videoId];
      const cleanProg = Math.max(0, Math.floor(progressSec));
      const cleanDur = Math.max(0, Math.floor(durationSec || cur?.durationSec || 0));
      const pct = cleanDur > 0 ? Math.min(100, Math.max(cleanProg > 0 ? 1 : 0, Math.round((cleanProg / cleanDur) * 100))) : cur?.percentWatched || 0;
      const completed = cleanDur > 20 && pct >= 90;
      const completionChanged = Boolean(cur?.completed) !== completed;
      // Skip redundant writes (< 10s delta unless completion flipped) to keep 60fps playback silky smooth!
      if (cur && Math.abs(cur.progressSec - cleanProg) < 10 && (cur.durationSec || 0) === cleanDur && !completionChanged) return;

      const now = Date.now();
      const crossedWatchMark = cleanProg >= 5 && (cur?.progressSec || 0) < 5;
      const progressedChunk = Boolean(cur && Math.abs(cleanProg - (cur.progressSec || 0)) >= 30);
      const shouldScheduleCloud = Boolean(!cur || completionChanged || crossedWatchMark || progressedChunk);
      const nextDeleted =
        prevData.deletedIds?.[`ytw_${videoId}`]
          ? (() => {
              const copy = { ...(prevData.deletedIds || {}) };
              delete copy[`ytw_${videoId}`];
              return copy;
            })()
          : prevData.deletedIds;
      const next: PlannerState = {
        ...prevData,
        ...(shouldScheduleCloud ? { updatedAt: now } : {}),
        ...(nextDeleted !== prevData.deletedIds ? { deletedIds: nextDeleted } : {}),
        youtubeWatchProgress: {
          ...(prevData.youtubeWatchProgress || {}),
          [videoId]: {
            videoId,
            progressSec: cleanProg,
            durationSec: cleanDur,
            percentWatched: pct,
            watchedAt: now,
            completed: completed || Boolean(cur?.completed),
            fromYouTubeImport: cur?.fromYouTubeImport,
          },
        },
      };
      set({ data: next });
      persistYouTubeVaultDebounced(next, completionChanged ? 180 : 800);
      persistStateDebounced(next, 1500);
      if (shouldScheduleCloud) {
        scheduleUniversalPush();
        scheduleGooglePush();
      }
    },

    importTakeoutHistory(entries) {
      if (!entries.length) return 0;
      let addedCount = 0;
      commit((d) => {
        if (!d.youtubeWatchProgress) d.youtubeWatchProgress = {};
        const existingHistIds = new Set(d.youtubeHistory.map((h) => h.videoId));
        const newHistItems: MediaItem[] = [];
        for (const e of entries) {
          if (!d.youtubeWatchProgress[e.videoId]) {
            d.youtubeWatchProgress[e.videoId] = {
              videoId: e.videoId,
              progressSec: 0,
              durationSec: 0,
              watchedAt: e.watchedAt,
              completed: true,
              fromYouTubeImport: true,
            };
            addedCount++;
          } else {
            d.youtubeWatchProgress[e.videoId].fromYouTubeImport = true;
            d.youtubeWatchProgress[e.videoId].completed = true;
          }
          if (!existingHistIds.has(e.videoId) && newHistItems.length < 120) {
            existingHistIds.add(e.videoId);
            newHistItems.push({
              id: `yt_${e.videoId}`,
              kind: "youtube",
              title: e.title,
              channel: e.channel,
              videoId: e.videoId,
              url: `https://www.youtube.com/watch?v=${e.videoId}`,
              addedAt: e.watchedAt,
              updatedAt: e.watchedAt,
            });
          }
        }
        d.youtubeHistory = [...d.youtubeHistory, ...newHistItems]
          .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
          .slice(0, 150);
      }, { sync: true, ytVault: true });
      get().addToast(`${addedCount || entries.length} ویدیوی دیده‌شده از تاریخچه یوتیوب شما در حافظه پایدار ذخیره شد!`);
      return addedCount || entries.length;
    },

    addVideoTimestampNote(videoId, timeSec, text) {
      const clean = text.trim();
      if (!videoId || !clean) return;
      const now = Date.now();
      const note: VideoTimestampNote = {
        id: `vn_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        videoId,
        timeSec: Math.max(0, Math.floor(timeSec)),
        text: clean,
        createdAt: now,
      };
      commit((d) => {
        if (!d.youtubeVideoNotes) d.youtubeVideoNotes = {};
        const list = d.youtubeVideoNotes[videoId] || [];
        d.youtubeVideoNotes[videoId] = [...list, note].sort((a, b) => a.timeSec - b.timeSec);
      }, { sync: true, ytVault: true });
      get().addToast("یادداشت زمانی روی ویدیو ثبت شد.");
    },

    deleteVideoTimestampNote(videoId, noteId) {
      commit((d) => {
        if (!d.youtubeVideoNotes?.[videoId]) return;
        d.youtubeVideoNotes[videoId] = d.youtubeVideoNotes[videoId].filter((n) => n.id !== noteId);
        if (!d.deletedIds) d.deletedIds = {};
        d.deletedIds[noteId] = Date.now();
      }, { sync: true, ytVault: true });
    },

    exportVideoNotesToVault(videoTitle, videoId) {
      const notes = get().data.youtubeVideoNotes?.[videoId] || [];
      if (!notes.length) {
        get().addToast("هنوز یادداشتی برای این ویدیو ثبت نشده است.", { type: "warn" });
        return;
      }
      const fmt = (sec: number) => {
        const h = Math.floor(sec / 3600);
        const m = Math.floor((sec % 3600) / 60);
        const s = sec % 60;
        const p = (n: number) => String(n).padStart(2, "0");
        return h > 0 ? `${h}:${p(m)}:${p(s)}` : `${m}:${p(s)}`;
      };
      const lines = [
        `لینک ویدیو: https://www.youtube.com/watch?v=${videoId}`,
        "",
        ...notes.map((n) => `- [${fmt(n.timeSec)}] ${n.text}`),
      ];
      const now = Date.now();
      commit((d) => {
        d.notes.unshift({
          id: `note_yt_${now.toString(36)}`,
          title: `یادداشت ویدیو: ${videoTitle || videoId}`,
          content: lines.join("\n"),
          tags: ["یوتیوب", "یادگیری"],
          projectId: null,
          pinned: false,
          createdAt: now,
          updatedAt: now,
        });
      });
      get().addToast("کل یادداشت‌های این ویدیو در بخش «یادداشت‌ها» ذخیره شد!");
    },

    toggleVideoWatched(item) {
      const vid = item.videoId || item.id;
      if (!vid) return;
      const d0 = get().data;
      const inProg = d0.youtubeWatchProgress?.[vid];
      const inHist = d0.youtubeHistory.some((h) => h.videoId === vid);
      const currentlyWatched = Boolean(
        inHist || (inProg && (inProg.completed || inProg.progressSec > 0 || inProg.fromYouTubeImport))
      );
      const now = Date.now();
      commit((d) => {
        if (!d.youtubeWatchProgress) d.youtubeWatchProgress = {};
        if (!d.deletedIds) d.deletedIds = {};
        if (currentlyWatched) {
          delete d.youtubeWatchProgress[vid];
          d.deletedIds[`ytw_${vid}`] = now;
          for (const h of d.youtubeHistory || []) {
            if (h.videoId === vid && h.id) d.deletedIds[h.id] = now;
          }
          d.youtubeHistory = d.youtubeHistory.filter((h) => h.videoId !== vid);
        } else {
          delete d.deletedIds[`ytw_${vid}`];
          const dur = item.durationSec || 0;
          d.youtubeWatchProgress[vid] = {
            videoId: vid,
            progressSec: dur > 0 ? dur : 60,
            durationSec: dur > 0 ? dur : 60,
            percentWatched: 100,
            watchedAt: now,
            completed: true,
          };
          d.youtubeSubscriptions = (d.youtubeSubscriptions || []).map((sub) =>
            sub.latestVideoId === vid
              ? { ...sub, lastSeenVideoId: vid, hasNewContent: false, newCount: 0, updatedAt: now }
              : sub
          );
        }
      }, { sync: true, ytVault: true });
      get().addToast(currentlyWatched ? "نشان «دیده شده» برداشته شد." : "به عنوان «دیده شده» علامت‌گذاری شد.");

    },

    applySubscriptionUpdates(updates) {
      if (!updates.length) return;
      const map = new Map(updates.map((u) => [u.channelId, u]));
      const curData = get().data;
      const watchedIds = new Set<string>([
        ...Object.keys(curData.youtubeWatchProgress || {}),
        ...(curData.youtubeHistory || []).map((h) => h.videoId || "").filter(Boolean),
      ]);

      let changed = false;
      const now = Date.now();
      const nextSubs = (curData.youtubeSubscriptions || []).map((sub) => {
        const u = map.get(sub.channelId);
        if (!u || !u.latestVideoId) return sub;

        const recent = u.recentVideoIds?.length ? u.recentVideoIds : [u.latestVideoId];
        const latestWatched = watchedIds.has(u.latestVideoId);

        let hasNew = false;
        let newCount = 0;
        let nextLastSeen = sub.lastSeenVideoId;

        if (latestWatched) {
          // User already watched the newest video -> mark seen automatically!
          nextLastSeen = u.latestVideoId;
          hasNew = false;
          newCount = 0;
        } else if (sub.lastSeenVideoId) {
          if (u.latestVideoId !== sub.lastSeenVideoId) {
            const seenIdx = recent.indexOf(sub.lastSeenVideoId);
            const unseenList = seenIdx === -1 ? recent : recent.slice(0, seenIdx);
            const genuinelyUnwatched = unseenList.filter((id) => !watchedIds.has(id));
            newCount = genuinelyUnwatched.length;
            hasNew = newCount > 0;
            if (!hasNew) nextLastSeen = u.latestVideoId;
          }
        } else {
          // First check for this subscription: flag if newest video was uploaded within last 7 days & unwatched!
          const ageMs = u.latestPublishedAt ? now - u.latestPublishedAt : Infinity;
          if (ageMs < 7 * 86400 * 1000 && !latestWatched) {
            hasNew = true;
            newCount = 1;
          } else {
            nextLastSeen = u.latestVideoId;
          }
        }

        if (
          sub.latestVideoId !== u.latestVideoId ||
          Boolean(sub.hasNewContent) !== hasNew ||
          (sub.newCount || 0) !== newCount ||
          sub.lastSeenVideoId !== nextLastSeen
        ) {
          changed = true;
          return {
            ...sub,
            latestVideoId: u.latestVideoId,
            latestVideoTitle: u.latestTitle || sub.latestVideoTitle,
            latestPublishedAt: u.latestPublishedAt || sub.latestPublishedAt,
            lastSeenVideoId: nextLastSeen,
            hasNewContent: hasNew,
            newCount,
            lastCheckedAt: now,
          };
        }
        return sub;
      });

      if (!changed) return;
      commit((d) => {
        d.youtubeSubscriptions = nextSubs;
      }, { sync: false, ytVault: true });
    },

    markSubscriptionSeen(channelId, seenVideoId) {
      if (!channelId) return;
      const target = get().data.youtubeSubscriptions.find((s) => s.channelId === channelId);
      if (!target) return;
      const finalVid = seenVideoId || target.latestVideoId || target.lastSeenVideoId;
      if (!target.hasNewContent && target.lastSeenVideoId === finalVid) return;
      commit((d) => {
        d.youtubeSubscriptions = d.youtubeSubscriptions.map((s) =>
          s.channelId === channelId
            ? {
                ...s,
                latestVideoId: s.latestVideoId || finalVid,
                lastSeenVideoId: finalVid || s.latestVideoId,
                hasNewContent: false,
                newCount: 0,
                updatedAt: Date.now(),
              }
            : s
        );
      }, { sync: true, ytVault: true });
    },

    markAllSubscriptionsSeen() {
      const hasAny = get().data.youtubeSubscriptions.some((s) => s.hasNewContent);
      if (!hasAny) return;
      commit((d) => {
        d.youtubeSubscriptions = d.youtubeSubscriptions.map((s) => ({
          ...s,
          lastSeenVideoId: s.latestVideoId || s.lastSeenVideoId,
          hasNewContent: false,
          newCount: 0,
          updatedAt: Date.now(),
        }));
      }, { sync: true, ytVault: true });
      get().addToast("نشان «جدید» تمام کانال‌های اشتراکی پاک شد.");
    },

    syncYouTubeWatchedCards(cards, appendToHistory = false) {
      if (!Array.isArray(cards) || !cards.length) return 0;
      const curMap = get().data.youtubeWatchProgress || {};
      const relevant = cards.filter((c) => c.videoId && ((c.watchedPercent || 0) > 0 || (c.watchedSec || 0) > 0));
      if (!relevant.length) return 0;

      let updatedCount = 0;
      const now = Date.now();
      commit((d) => {
        if (!d.youtubeWatchProgress) d.youtubeWatchProgress = {};
        const histIds = new Set((d.youtubeHistory || []).map((h) => h.videoId || h.id));
        const toPrepend: MediaItem[] = [];

        for (const c of relevant) {
          const vid = c.videoId;
          const prev = curMap[vid] || d.youtubeWatchProgress[vid];
          const dur = Math.max(0, Math.floor(c.durationSec || prev?.durationSec || 0));
          const ytPct = Math.min(100, Math.max(0, Math.round(c.watchedPercent || 0)));
          const ytSec = Math.max(
            0,
            Math.floor(c.watchedSec || (dur > 0 && ytPct > 0 ? Math.round((dur * ytPct) / 100) : 0))
          );
          const prevPct =
            prev?.percentWatched ||
            (prev?.durationSec && prev.progressSec ? Math.round((prev.progressSec / prev.durationSec) * 100) : 0);

          const bestPct = Math.max(prevPct, ytPct);
          const bestSec = Math.max(prev?.progressSec || 0, ytSec);
          const bestDone = Boolean(prev?.completed) || bestPct >= 90;

          if (
            !prev ||
            bestPct > prevPct ||
            bestSec > (prev.progressSec || 0) ||
            (dur > 0 && dur !== prev.durationSec) ||
            !prev.fromYouTubeImport
          ) {
            d.youtubeWatchProgress[vid] = {
              videoId: vid,
              progressSec: bestSec,
              durationSec: dur,
              percentWatched: bestDone ? 100 : bestPct,
              watchedAt: prev?.watchedAt || now,
              completed: bestDone,
              fromYouTubeImport: true,
            };
            updatedCount++;
          }

          if (appendToHistory && c.title && !histIds.has(vid)) {
            histIds.add(vid);
            toPrepend.push({
              id: `yt_${vid}`,
              kind: "youtube",
              title: c.title,
              channel: c.channel || "YouTube",
              durationSec: dur,
              videoId: vid,
              url: `https://www.youtube.com/watch?v=${vid}`,
              thumbnail: c.thumbnail,
              addedAt: now,
              updatedAt: now,
            });
          }
        }

        if (appendToHistory && toPrepend.length) {
          d.youtubeHistory = [...toPrepend, ...d.youtubeHistory].slice(0, 300);
        }
      }, { sync: false, ytVault: true });
      return updatedCount;
    },

    mergeFullYouTubeAccountSync(res, opts = {}) {
      if (!res?.ok) {
        return { addedSubs: 0, removedSubs: 0, addedPlaylists: 0, removedPlaylists: 0, addedLikes: 0, removedLikes: 0, addedHistory: 0 };
      }
      const proxy = get().data.settings.ytProxyUrl;
      const now = Date.now();
      let addedSubs = 0;
      let removedSubs = 0;
      let addedPlaylists = 0;
      let removedPlaylists = 0;
      let addedLikes = 0;
      let removedLikes = 0;

      commit((d) => {
        const nextDeleted: Record<string, number> = { ...(d.deletedIds || {}) };

        // 1. SUBSCRIPTIONS — Full authoritative reconcile when YouTube returned all pages (removes unsubscribed channels!)
        const prevSubs = d.youtubeSubscriptions || [];
        const prevSubMap = new Map(prevSubs.map((s) => [s.channelId, s]));
        if (res.subscriptionsComplete) {
          const remoteSubs = res.subscriptions || [];
          const remoteIdSet = new Set<string>();
          const kept: YouTubeSubscription[] = [];
          const newlyAdded: YouTubeSubscription[] = [];

          for (const ch of remoteSubs) {
            if (!ch.channelId || remoteIdSet.has(ch.channelId)) continue;
            remoteIdSet.add(ch.channelId);
            delete nextDeleted[ch.channelId];
            const prev = prevSubMap.get(ch.channelId);
            if (prev) {
              kept.push({
                ...prev,
                name: ch.name || prev.name,
                avatar: ch.avatar || prev.avatar,
                verified: ch.verified ?? prev.verified,
                updatedAt: now,
              });
            } else {
              newlyAdded.push({
                id: ch.channelId,
                channelId: ch.channelId,
                name: ch.name || "کانال یوتیوب",
                avatar: ch.avatar,
                verified: ch.verified,
                subscribedAt: now,
                updatedAt: now,
              });
              addedSubs++;
            }
          }

          // Preserve user's custom drag-and-drop order among existing subscriptions
          kept.sort((a, b) => {
            const ao = typeof a.priorityOrder === "number" ? a.priorityOrder : 999999;
            const bo = typeof b.priorityOrder === "number" ? b.priorityOrder : 999999;
            if (ao !== bo) return ao - bo;
            return (b.subscribedAt || 0) - (a.subscribedAt || 0);
          });

          for (const oldSub of prevSubs) {
            if (!remoteIdSet.has(oldSub.channelId)) {
              removedSubs++;
              nextDeleted[oldSub.channelId] = now;
            }
          }

          d.youtubeSubscriptions = [...kept, ...newlyAdded].map((s, idx) => ({
            ...s,
            priorityOrder: idx,
          }));
        } else {
          // Partial/fallback additive merge (safe against network hiccups)
          const subMap = new Map(prevSubMap);
          for (const ch of res.subscriptions || []) {
            if (!ch.channelId) continue;
            delete nextDeleted[ch.channelId];
            const prev = subMap.get(ch.channelId);
            if (!prev) {
              subMap.set(ch.channelId, {
                id: ch.channelId,
                channelId: ch.channelId,
                name: ch.name || "کانال یوتیوب",
                avatar: ch.avatar,
                verified: ch.verified,
                subscribedAt: now,
                updatedAt: now,
              });
              addedSubs++;
            } else {
              subMap.set(ch.channelId, {
                ...prev,
                avatar: ch.avatar || prev.avatar,
                name: ch.name || prev.name,
                verified: ch.verified ?? prev.verified,
              });
            }
          }
          d.youtubeSubscriptions = Array.from(subMap.values()).map((s, idx) => ({
            ...s,
            priorityOrder: typeof s.priorityOrder === "number" ? s.priorityOrder : idx,
          }));
        }

        // 2. PLAYLISTS — Full authoritative reconcile for account playlists (preserves manual third-party bookmarks!)
        const prevPls = d.youtubeSavedPlaylists || [];
        const prevPlMap = new Map(prevPls.map((p) => [p.playlistId, p]));
        if (res.playlistsComplete) {
          const remotePlIds = new Set<string>();
          const nextPls: SavedYouTubePlaylist[] = [];
          for (const pl of res.playlists || []) {
            if (!pl.playlistId || remotePlIds.has(pl.playlistId)) continue;
            remotePlIds.add(pl.playlistId);
            const entryId = `ytpl_${pl.playlistId}`;
            delete nextDeleted[entryId];
            const prev = prevPlMap.get(pl.playlistId);
            if (prev) {
              nextPls.push({
                ...prev,
                title: pl.title || prev.title,
                channel: pl.channel || prev.channel,
                thumbnail: pl.thumbnail || prev.thumbnail,
                videosCount: typeof pl.videosCount === "number" ? pl.videosCount : prev.videosCount,
                manualBookmark: false,
                updatedAt: now,
              });
            } else {
              nextPls.push({
                id: entryId,
                playlistId: pl.playlistId,
                title: pl.title || "پلی‌لیست یوتیوب",
                channel: pl.channel,
                thumbnail: pl.thumbnail,
                videosCount: pl.videosCount,
                manualBookmark: false,
                addedAt: now,
                updatedAt: now,
              });
              addedPlaylists++;
            }
          }
          for (const oldPl of prevPls) {
            if (remotePlIds.has(oldPl.playlistId)) continue;
            if (oldPl.manualBookmark) {
              nextPls.push(oldPl);
            } else {
              removedPlaylists++;
              nextDeleted[oldPl.id] = now;
            }
          }
          d.youtubeSavedPlaylists = nextPls;
        } else {
          const plMap = new Map(prevPlMap);
          for (const pl of res.playlists || []) {
            if (!pl.playlistId) continue;
            const prev = plMap.get(pl.playlistId);
            if (!prev) {
              plMap.set(pl.playlistId, {
                id: `ytpl_${pl.playlistId}`,
                playlistId: pl.playlistId,
                title: pl.title || "پلی‌لیست یوتیوب",
                channel: pl.channel,
                thumbnail: pl.thumbnail,
                videosCount: pl.videosCount,
                manualBookmark: false,
                addedAt: now,
                updatedAt: now,
              });
              addedPlaylists++;
            } else {
              plMap.set(pl.playlistId, {
                ...prev,
                title: pl.title || prev.title,
                thumbnail: pl.thumbnail || prev.thumbnail,
                videosCount: typeof pl.videosCount === "number" ? pl.videosCount : prev.videosCount,
              });
            }
          }
          d.youtubeSavedPlaylists = Array.from(plMap.values());
        }

        // 3. WATCH LATER (if provided)
        const wlIds = new Set(d.youtubeWatchLater.map((x) => x.videoId || x.id));
        const newWl: MediaItem[] = [];
        for (const v of res.watchLater || []) {
          if (v.videoId && !wlIds.has(v.videoId)) {
            wlIds.add(v.videoId);
            newWl.push(videoCardToMediaItem(v, proxy));
          }
        }
        if (newWl.length) d.youtubeWatchLater = [...newWl, ...d.youtubeWatchLater].slice(0, 250);

        // 4. LIKED VIDEOS — Full authoritative reconcile in YouTube's newest-first order (up to 500!)
        const prevLikes = d.youtubeLikedVideos || [];
        const prevLikeMap = new Map(prevLikes.map((x) => [x.videoId || x.id, x]));
        if (res.likedComplete) {
          const remoteLikeIds = new Set<string>();
          const nextLikes: MediaItem[] = [];
          for (const v of res.likedVideos || []) {
            if (!v.videoId || remoteLikeIds.has(v.videoId)) continue;
            remoteLikeIds.add(v.videoId);
            const prev = prevLikeMap.get(v.videoId);
            const item = videoCardToMediaItem(v, proxy);
            if (prev) {
              delete nextDeleted[prev.id];
              nextLikes.push({ ...item, id: prev.id, addedAt: prev.addedAt, updatedAt: now });
            } else {
              nextLikes.push(item);
              addedLikes++;
            }
          }
          for (const oldLike of prevLikes) {
            const key = oldLike.videoId || oldLike.id;
            if (!remoteLikeIds.has(key)) {
              removedLikes++;
              nextDeleted[oldLike.id] = now;
            }
          }
          d.youtubeLikedVideos = nextLikes.slice(0, 500);
        } else {
          const newLk: MediaItem[] = [];
          for (const v of res.likedVideos || []) {
            if (v.videoId && !prevLikeMap.has(v.videoId)) {
              prevLikeMap.set(v.videoId, videoCardToMediaItem(v, proxy));
              newLk.push(videoCardToMediaItem(v, proxy));
              addedLikes++;
            }
          }
          if (newLk.length) d.youtubeLikedVideos = [...newLk, ...prevLikes].slice(0, 500);
        }

        d.deletedIds = nextDeleted;
      }, { sync: false, ytVault: true });

      const changed =
        addedSubs > 0 ||
        removedSubs > 0 ||
        addedPlaylists > 0 ||
        removedPlaylists > 0 ||
        addedLikes > 0 ||
        removedLikes > 0;

      if (changed) {
        scheduleUniversalPush();
        scheduleGooglePush();
      }

      saveYouTubeVaultLocally(get().data);

      const addedHistory = get().syncYouTubeWatchedCards(
        [...(res.history || []), ...(res.homeVideos || []), ...(res.watchLater || []), ...(res.likedVideos || [])],
        true
      );

      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("homa:yt-account-synced", {
            detail: {
              manual: Boolean(opts?.manual),
              changed,
              addedSubs,
              removedSubs,
              addedPlaylists,
              removedPlaylists,
              addedLikes,
              removedLikes,
              freshSeeds: (res.likedVideos || []).slice(0, 6).map((v) => v.videoId).filter(Boolean),
            },
          })
        );
      }

      return { addedSubs, removedSubs, addedPlaylists, removedPlaylists, addedLikes, removedLikes, addedHistory };
    },

    async syncYouTubeAccountNow(opts = {}) {
      const interactive = Boolean(opts.interactive);
      const showToast = Boolean(opts.showToast);
      try {
        let tok = await getYouTubeAccessToken(false).catch(() => null);
        if (!tok && interactive) {
          tok = await getYouTubeAccessToken(true).catch(() => null);
        }
        if (!tok) {
          if (showToast) {
            get().addToast("برای تازه‌سازی مستقیم از یوتیوب، ابتدا با حساب گوگل وارد شوید.", { type: "warn" });
          }
          return false;
        }
        set({ youtubeConnected: true });
        if (showToast) clearYouTubeClientCache();
        const synced = await fetchYouTubeOAuthSync(tok, get().data.settings.ytProxyUrl);
        if (synced?.ok) {
          const stRes = get().mergeFullYouTubeAccountSync(synced, { manual: showToast });
          if (showToast) {
            const diffNotes: string[] = [];
            if (stRes.removedSubs > 0) diffNotes.push(`${toFaDigits(stRes.removedSubs)} اشتراک حذف‌شده پاک شد`);
            if (stRes.addedSubs > 0) diffNotes.push(`${toFaDigits(stRes.addedSubs)} اشتراک جدید`);
            if (stRes.removedPlaylists > 0) diffNotes.push(`${toFaDigits(stRes.removedPlaylists)} پلی‌لیست حذف شد`);
            const suffix = diffNotes.length ? ` (${diffNotes.join(" · ")})` : "";
            get().addToast(
              `همگام‌سازی کامل یوتیوب انجام شد: ${toFaDigits(synced.subscriptions.length)} اشتراک · ${toFaDigits(synced.playlists.length)} پلی‌لیست · ${toFaDigits(synced.likedVideos.length)} لایک${suffix}`
            );
          }
          return true;
        }
        if (showToast) {
          get().addToast(synced?.reason || "همگام‌سازی یوتیوب انجام نشد.", { type: "warn" });
        }
      } catch (err) {
        if (showToast) {
          const msg = err instanceof Error ? err.message : "خطا در همگام‌سازی یوتیوب";
          get().addToast(msg, { type: "warn" });
        }
      }
      return false;
    },

    async addVideoToYouTubePlaylist(playlistId, videoId, playlistTitle) {
      if (!playlistId || !videoId) return false;
      const res = await sendYouTubeAccountAction(
        { action: "playlist_add", playlistId, videoId },
        get().data.settings.ytProxyUrl
      );
      if (res.ok) {
        get().addToast(`به پلی‌لیست «${playlistTitle || "یوتیوب"}» در اکانت یوتیوب شما اضافه شد!`);
        return true;
      }
      get().addToast("برای ثبت مستقیم در پلی‌لیست یوتیوب، ابتدا از بخش «اتصال اکانت یوتیوب» به YouTube API متصل شوید.", { type: "warn" });
      return false;
    },

    async removeVideoFromYouTubePlaylist(playlistId, videoId, playlistTitle) {
      if (!playlistId || !videoId) return false;
      const res = await sendYouTubeAccountAction(
        { action: "playlist_remove", playlistId, videoId },
        get().data.settings.ytProxyUrl
      );
      if (res.ok) {
        get().addToast(`از پلی‌لیست «${playlistTitle || "یوتیوب"}» در یوتیوب حذف شد.`);
        return true;
      }
      return false;
    },

    async createYouTubePlaylistOnAccount(title, privacy = "PRIVATE", initialVideo = null) {
      const clean = title.trim();
      if (!clean) return null;
      const initialList: MediaItem[] = Array.isArray(initialVideo)
        ? initialVideo.filter((v) => Boolean(v?.videoId))
        : initialVideo?.videoId
        ? [initialVideo]
        : [];
      const videoIds = Array.from(new Set(initialList.map((v) => v.videoId!).filter(Boolean))).slice(0, 20);

      const res = await sendYouTubeAccountAction(
        {
          action: "playlist_create",
          title: clean,
          privacy,
          ...(videoIds.length ? { videoIds } : {}),
        },
        get().data.settings.ytProxyUrl
      );
      if (!res.ok || !res.playlistId) {
        get().addToast("ساخت پلی‌لیست در یوتیوب انجام نشد — مطمئن شوید به اکانت گوگل/یوتیوب متصل هستید.", { type: "warn" });
        return null;
      }
      const now = Date.now();
      const entry: SavedYouTubePlaylist = {
        id: `ytpl_${res.playlistId}`,
        playlistId: res.playlistId,
        title: clean,
        channel: get().data.settings.displayName || "شما",
        thumbnail: initialList[0]?.thumbnail,
        videosCount: videoIds.length,
        addedAt: now,
        updatedAt: now,
      };
      commit((d) => {
        d.youtubeSavedPlaylists = [entry, ...d.youtubeSavedPlaylists.filter((p) => p.playlistId !== res.playlistId)];
      });
      get().addToast(
        videoIds.length > 1
          ? `پلی‌لیست «${clean}» با ${videoIds.length} ویدیو مستقیم در اکانت یوتیوب شما ساخته شد!`
          : `پلی‌لیست «${clean}» مستقیم در اکانت یوتیوب شما ساخته شد!`
      );
      return entry;
    },







    setMediaQueue(items) {
      const clean = Array.isArray(items) ? items.filter((x) => Boolean(x?.id)) : [];
      set((s) => ({ mediaPlayer: { ...s.mediaPlayer, activeQueue: clean } }));
    },

    playMediaItem(item, playlistId = null, opts = {}) {
      const isAudioOnly =
        opts.audioOnly !== undefined
          ? opts.audioOnly
          : item.kind === "local-audio" || item.kind === "audio-url"
          ? true
          : get().mediaPlayer.audioOnly;

      set((s) => ({
        mediaPlayer: {
          ...s.mediaPlayer,
          activePlaylistId: playlistId,
          activeItem: item,
          playing: true,
          audioOnly: isAudioOnly,
          currentTime: 0,
          duration: item.durationSec || 0,
        },
      }));

      // Single fast shallow update (replaces TWO full `structuredClone` + synchronous localStorage writes!)
      if (item.kind === "youtube") {
        const prevData = get().data;
        const now = Date.now();
        const keyMatch = (x: MediaItem) => (item.videoId ? x.videoId === item.videoId : x.id === item.id);
        const existingHist = prevData.youtubeHistory.find(keyMatch);
        const mergedHistItem: MediaItem = {
          ...item,
          notes: item.notes ?? existingHist?.notes ?? "",
          updatedAt: now,
        };
        const nextHistory = [mergedHistItem, ...prevData.youtubeHistory.filter((x) => !keyMatch(x))].slice(0, 300);

        let nextProgress = prevData.youtubeWatchProgress || {};
        let nextSubs = prevData.youtubeSubscriptions || [];
        if (item.videoId) {
          const vid = item.videoId;
          const prevProg = nextProgress[vid];
          const durVal = item.durationSec || prevProg?.durationSec || 0;
          const progVal = prevProg?.progressSec || 1;
          const pctVal = prevProg?.completed
            ? 100
            : prevProg?.percentWatched || (durVal > 0 ? Math.min(100, Math.max(1, Math.round((progVal / durVal) * 100))) : 1);
          nextProgress = {
            ...nextProgress,
            [vid]: {
              videoId: vid,
              progressSec: progVal,
              durationSec: durVal,
              percentWatched: pctVal,
              watchedAt: now,
              completed: Boolean(prevProg?.completed),
              fromYouTubeImport: prevProg?.fromYouTubeImport,
            },
          };
          const chLower = (item.channel || "").trim().toLowerCase();
          if (nextSubs.some((sub) => sub.latestVideoId === vid || (chLower && sub.hasNewContent && sub.name.trim().toLowerCase() === chLower))) {
            nextSubs = nextSubs.map((sub) => {
              const matchesVid = sub.latestVideoId === vid;
              const matchesCh = chLower && sub.name.trim().toLowerCase() === chLower && sub.hasNewContent;
              if (matchesVid || matchesCh) {
                return { ...sub, lastSeenVideoId: sub.latestVideoId || vid, hasNewContent: false, newCount: 0 };
              }
              return sub;
            });
          }
        }

        const nextDeleted =
          item.videoId && prevData.deletedIds?.[`ytw_${item.videoId}`]
            ? (() => {
                const copy = { ...(prevData.deletedIds || {}) };
                delete copy[`ytw_${item.videoId}`];
                return copy;
              })()
            : prevData.deletedIds;
        const nextData: PlannerState = {
          ...prevData,
          updatedAt: now,
          ...(nextDeleted !== prevData.deletedIds ? { deletedIds: nextDeleted } : {}),
          youtubeHistory: nextHistory,
          youtubeWatchProgress: nextProgress,
          youtubeSubscriptions: nextSubs,
        };
        set({ data: nextData });
        persistYouTubeVaultDebounced(nextData, 450);
        persistStateDebounced(nextData, 1000);
        scheduleUniversalPush();
        scheduleGooglePush();
      }
    },

    playNextMedia() {
      const { mediaPlayer, data } = get();
      if (!mediaPlayer.activeItem) return;
      const pl = mediaPlayer.activePlaylistId
        ? data.playlists.find((p) => p.id === mediaPlayer.activePlaylistId)
        : null;
      const list: MediaItem[] = pl?.items?.length
        ? pl.items
        : mediaPlayer.activeQueue?.length
        ? mediaPlayer.activeQueue
        : data.youtubeHistory?.length
        ? data.youtubeHistory
        : [];
      if (!list.length) return;
      if (mediaPlayer.repeat === "one") {
        set((s) => ({ mediaPlayer: { ...s.mediaPlayer, currentTime: 0, playing: true } }));
        return;
      }
      const curItem = mediaPlayer.activeItem;
      const curIdx = list.findIndex((x) => (curItem.videoId ? x.videoId === curItem.videoId : x.id === curItem.id));
      let nextIdx = curIdx >= 0 ? curIdx + 1 : 0;
      if (mediaPlayer.shuffle && list.length > 1) {
        do {
          nextIdx = Math.floor(Math.random() * list.length);
        } while (nextIdx === curIdx);
      } else if (nextIdx >= list.length) {
        if (mediaPlayer.repeat === "all") nextIdx = 0;
        else {
          set((s) => ({ mediaPlayer: { ...s.mediaPlayer, playing: false } }));
          return;
        }
      }
      get().playMediaItem(list[nextIdx], pl ? pl.id : null);
    },

    playPrevMedia() {
      const { mediaPlayer, data } = get();
      if (!mediaPlayer.activeItem) return;
      const pl = mediaPlayer.activePlaylistId
        ? data.playlists.find((p) => p.id === mediaPlayer.activePlaylistId)
        : null;
      const list: MediaItem[] = pl?.items?.length
        ? pl.items
        : mediaPlayer.activeQueue?.length
        ? mediaPlayer.activeQueue
        : data.youtubeHistory?.length
        ? data.youtubeHistory
        : [];
      if (!list.length) return;
      const curItem = mediaPlayer.activeItem;
      const curIdx = list.findIndex((x) => (curItem.videoId ? x.videoId === curItem.videoId : x.id === curItem.id));
      const prevIdx = curIdx > 0 ? curIdx - 1 : list.length - 1;
      get().playMediaItem(list[prevIdx], pl ? pl.id : null);
    },

    setMediaPlaying: (playing) => set((s) => ({ mediaPlayer: { ...s.mediaPlayer, playing } })),
    setMediaAudioOnly: (audioOnly) => set((s) => ({ mediaPlayer: { ...s.mediaPlayer, audioOnly } })),
    toggleMediaShuffle: () => set((s) => ({ mediaPlayer: { ...s.mediaPlayer, shuffle: !s.mediaPlayer.shuffle } })),
    cycleMediaRepeat: () =>
      set((s) => ({
        mediaPlayer: {
          ...s.mediaPlayer,
          repeat: s.mediaPlayer.repeat === "off" ? "all" : s.mediaPlayer.repeat === "all" ? "one" : "off",
        },
      })),
    setMediaVolume: (volume) =>
      set((s) => ({ mediaPlayer: { ...s.mediaPlayer, volume: Math.max(0, Math.min(1, volume)) } })),
    setMediaPlaybackRate: (playbackRate) =>
      set((s) => ({ mediaPlayer: { ...s.mediaPlayer, playbackRate } })),
    setMediaProgress: (currentTime, duration) =>
      set((s) => ({
        mediaPlayer: {
          ...s.mediaPlayer,
          currentTime,
          duration: duration !== undefined && Number.isFinite(duration) ? duration : s.mediaPlayer.duration,
        },
      })),
    stopMediaPlayer: () =>
      set((s) => ({
        mediaPlayer: {
          ...s.mediaPlayer,
          activeItem: null,
          activePlaylistId: null,
          playing: false,
          currentTime: 0,
          duration: 0,
        },
      })),

  };
});
