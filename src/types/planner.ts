export type RouteId =
  | "today"
  | "tasks"
  | "calendar"
  | "focus"
  | "arena"
  | "projects"
  | "habits"
  | "notes"
  | "analytics"
  | "youtube"
  | "settings";

export type TaskStatus = "todo" | "doing" | "review" | "done";
export type TaskPriority = 1 | 2 | 3 | 4;
export type RecurrenceType = "none" | "daily" | "even" | "odd" | "weekly" | "monthly";
export type BlockType = "deep" | "meeting" | "learning" | "fitness" | "routine" | "rest";
export type ProjectStatus = "active" | "paused" | "completed" | "archived";
export type HabitFrequency = "daily" | "even" | "odd" | "weekly";
export type ThemeMode = "dark" | "light";
export type AlarmSoundType = "synth-bell" | "synth-digital" | "synth-zen" | "custom-file";
export type TimerMode = "pomodoro" | "shortBreak" | "longBreak" | "custom" | "stopwatch";
export type SyncStatus = "disconnected" | "synced" | "syncing" | "offline" | "error" | "conflict";
export type AmbienceKind = "rain" | "ocean" | "fire" | "brown" | "drone" | "custom";


export type MediaItemKind = "youtube" | "audio-url" | "video-url" | "local-audio" | "local-video";
export type YouTubeEngineMode = "auto" | "proxy" | "direct";
export type RepeatMode = "off" | "all" | "one";

export interface MediaItem {
  id: string;
  kind: MediaItemKind;
  title: string;
  channel?: string;
  durationSec?: number;
  videoId?: string;
  playlistId?: string;
  url?: string;
  localBlobKey?: string;
  mimeType?: string;
  thumbnail?: string;
  notes?: string;
  /** YouTube publication date, when the item comes from an API video/playlist resource. */
  publishedAt?: string;
  addedAt: number;
  updatedAt: number;
}



export interface UniversalUser {
  uid: string;
  identifier: string;
  displayName: string;
  mode: "cloud" | "local";
}


export interface VideoWatchProgress {
  videoId: string;
  progressSec: number;
  durationSec: number;
  percentWatched?: number;
  watchedAt: number;
  completed?: boolean;
  fromYouTubeImport?: boolean;
}

export interface VideoTimestampNote {
  id: string;
  videoId: string;
  timeSec: number;
  text: string;
  createdAt: number;
}

export interface SavedYouTubePlaylist {
  id: string;
  playlistId: string;
  title: string;
  channel?: string;
  thumbnail?: string;
  videosCount?: number;
  isMix?: boolean;
  startVideoId?: string;
  /** True when this playlist came from the authenticated user's YouTube account. */
  syncedFromAccount?: boolean;
  addedAt: number;
  updatedAt: number;
}

export interface YouTubeSubscription {
  id: string;
  channelId: string;
  name: string;
  avatar?: string;
  verified?: boolean;
  subscribedAt: number;
  updatedAt: number;
  latestVideoId?: string;
  latestVideoTitle?: string;
  latestPublishedAt?: number;
  lastSeenVideoId?: string;
  hasNewContent?: boolean;
  newCount?: number;
  lastCheckedAt?: number;
}

export interface MediaPlaylist {
  id: string;
  title: string;
  category: string;
  description?: string;
  color: string;
  items: MediaItem[];
  youtubePlaylistId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface Subtask {
  id: string;
  title: string;
  done: boolean;
}

export interface Task {
  id: string;
  title: string;
  notes: string;
  status: TaskStatus;
  priority: TaskPriority;
  projectId: string | null;
  tags: string[];
  dueDate: string;
  estimateMin: number;
  spentMin: number;
  pomodoros: number;
  subtasks: Subtask[];
  recurrence: RecurrenceType;
  isMIT: boolean;
  mitDate: string;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
}

export interface Milestone {
  id: string;
  title: string;
  done: boolean;
}

export interface Project {
  id: string;
  title: string;
  area: string;
  color: string;
  status: ProjectStatus;
  deadline: string;
  description: string;
  milestones: Milestone[];
  createdAt: number;
  updatedAt: number;
}

export interface Goal {
  id: string;
  title: string;
  quarter: string;
  unit: string;
  current: number;
  target: number;
  projectId: string | null;
  color: string;
  updatedAt: number;
}

export interface Habit {
  id: string;
  title: string;
  category: string;
  frequency: HabitFrequency;
  targetPerDay: number;
  color: string;
  logs: Record<string, number>;
  bestStreak: number;
  createdAt: number;
  updatedAt: number;
}

export interface TimeBlock {
  id: string;
  start: string;
  end: string;
  title: string;
  type: BlockType;
  taskId: string | null;
  done: boolean;
  notes: string;
}

export interface DayJournal {
  morning: string;
  wins: string;
  lessons: string;
  mood: number;
  energy: number;
}

export interface DayData {
  focus: string;
  blocks: TimeBlock[];
  journal: DayJournal;
  score: number;
  updatedAt: number;
  activeTemplateId?: string | null;
  savedPersonalBlocks?: TimeBlock[];
}

export interface RoutineTemplateBlock {
  start: string;
  end: string;
  title: string;
  type: BlockType;
}

export interface RoutineTemplate {
  id: string;
  name: string;
  blocks: RoutineTemplateBlock[];
  isPersonal?: boolean;
  isSystem?: boolean;
  updatedAt?: number;
}

export interface Note {
  id: string;
  title: string;
  content: string;
  tags: string[];
  projectId: string | null;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface FocusSession {
  id: string;
  date: string;
  startTime: string;
  durationMin: number;
  taskId: string | null;
  taskTitle: string;
  mode: TimerMode;
  updatedAt: number;
}

export interface PlannerSettings {
  theme: ThemeMode;
  displayName: string;
  onboarded: boolean;
  workStartHour: number;
  workEndHour: number;
  blockBufferMin: number;
  autoRollover: boolean;
  pomodoroMin: number;
  shortBreakMin: number;
  longBreakMin: number;
  longBreakAfter: number;
  autoStartBreak: boolean;
  alarmSound: AlarmSoundType;
  showGregorian: boolean;
  timezone: string;
  ytProxyUrl: string;
  ytMode: YouTubeEngineMode;
  arenaUid?: string;
  dailyStudyGoalMin?: number;
  examTitle?: string;
  examDate?: string;
  arenaOptIn?: boolean;
  arenaAvatarColor?: string;
}

export interface PlannerState {
  version: 2;
  updatedAt: number;
  deviceId: string;
  selectedDate: string;
  settings: PlannerSettings;
  projects: Project[];
  goals: Goal[];
  tasks: Task[];
  habits: Habit[];
  days: Record<string, DayData>;
  templates: RoutineTemplate[];
  notes: Note[];
  focusSessions: FocusSession[];
  playlists: MediaPlaylist[];
  youtubeHistory: MediaItem[];
  youtubeWatchLater: MediaItem[];
  youtubeSubscriptions: YouTubeSubscription[];
  youtubeLikedVideos: MediaItem[];
  /** Videos from the authenticated channel's system Uploads playlist(s). */
  youtubeUploads: MediaItem[];
  youtubeInterests: string[];
  youtubeSavedPlaylists: SavedYouTubePlaylist[];
  youtubeWatchProgress: Record<string, VideoWatchProgress>;
  youtubeVideoNotes: Record<string, VideoTimestampNote[]>;
  history: Record<string, number>;
  deletedIds?: Record<string, number>;
}

export interface GoogleProfile {
  sub?: string;
  name: string;
  email: string;
  picture: string;
}

export interface SyncMeta {
  fileId?: string | null;
  lastSyncedAt?: number | null;
  lastSnapshotDay?: string | null;
}

export interface CloudSnapshot {
  id: string;
  name: string;
  modifiedTime?: string;
  size?: string;
}

export interface ToastItem {
  id: string;
  message: string;
  type?: "default" | "warn" | "error";
  canUndo?: boolean;
}
