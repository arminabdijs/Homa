import type { BlockType, HabitFrequency, ProjectStatus, RecurrenceType, RouteId, StudyTrack, TaskPriority, TaskStatus, ThemeMode } from "../types/planner";

export const ROUTE_META: Record<RouteId, { title: string; subtitle: string }> = {
  today: { title: "امروز", subtitle: "برنامه‌ریزی روزانه و تایم‌باکسینگ" },
  tasks: { title: "وظایف", subtitle: "لیست، کانبان و ماتریس آیزنهاور" },
  calendar: { title: "تقویم", subtitle: "نمای روزانه، هفتگی و ماهانه شمسی" },
  focus: { title: "اتاق تمرکز و مطالعه", subtitle: "پومودورو، کرنومتر، ثبت ساعت مطالعه و صدای محیطی" },
  arena: { title: "لیگ و رقابت همگانی", subtitle: "رتبه‌بندی زنده ساعت مطالعه کاربران، اتاق مطالعه آنلاین و چالش‌های روزانه" },
  projects: { title: "پروژه‌ها و اهداف", subtitle: "پیشرفت پروژه‌ها و اهداف فصلی" },
  habits: { title: "عادات", subtitle: "روتین پایدار و نقشه استمرار" },
  notes: { title: "یادداشت و ژورنال", subtitle: "پایگاه دانش Markdown و بازتاب روزانه" },
  analytics: { title: "تحلیل عملکرد", subtitle: "گزارش‌ها و نمودارهای بهره‌وری" },
  youtube: { title: "یوتیوب", subtitle: "تجربه کامل یوتیوب — ترندها، کانال‌ها، جستجو، نظرات و پخش بدون محدودیت" },
  settings: { title: "تنظیمات", subtitle: "حساب گوگل، ظاهر و همگام‌سازی" },
};

export const BLOCK_TYPES: Record<BlockType, { label: string; bg: string; border: string; dot: string; badge: string }> = {
  deep: { label: "کار عمیق", bg: "bg-accent-soft", border: "border-r-accent", dot: "bg-accent", badge: "text-accent" },
  meeting: { label: "جلسه و ارتباطات", bg: "bg-purple-soft", border: "border-r-purple", dot: "bg-purple", badge: "text-purple" },
  learning: { label: "یادگیری", bg: "bg-info-soft", border: "border-r-info", dot: "bg-info", badge: "text-info" },
  fitness: { label: "ورزش و سلامت", bg: "bg-ok-soft", border: "border-r-ok", dot: "bg-ok", badge: "text-ok" },
  routine: { label: "روتین و اجرا", bg: "bg-warn-soft", border: "border-r-warn", dot: "bg-warn", badge: "text-warn" },
  rest: { label: "استراحت", bg: "bg-surface-2", border: "border-r-ink-3", dot: "bg-ink-3", badge: "text-ink-2" },
};

export const PRIORITY_META: Record<TaskPriority, { label: string; dot: string; chip: string; checkBorder: string }> = {
  1: { label: "فوری", dot: "bg-danger", chip: "bg-danger-soft text-danger", checkBorder: "border-danger" },
  2: { label: "بالا", dot: "bg-warn", chip: "bg-warn-soft text-warn", checkBorder: "border-warn" },
  3: { label: "متوسط", dot: "bg-accent", chip: "bg-accent-soft text-accent", checkBorder: "border-accent" },
  4: { label: "عادی", dot: "bg-ink-3", chip: "bg-surface-2 text-ink-2 border border-line", checkBorder: "border-line-strong" },
};

export const STATUS_META: Record<TaskStatus, { label: string; dot: string }> = {
  todo: { label: "برای انجام", dot: "bg-ink-3" },
  doing: { label: "در حال انجام", dot: "bg-accent" },
  review: { label: "بازبینی", dot: "bg-purple" },
  done: { label: "انجام‌شده", dot: "bg-ok" },
};

export const RECURRENCE_LABELS: Record<RecurrenceType, string> = {
  none: "بدون تکرار",
  daily: "روزانه",
  even: "روزهای زوج",
  odd: "روزهای فرد",
  weekly: "هفتگی",
  monthly: "ماهانه",
};

export const HABIT_FREQ_LABELS: Record<HabitFrequency, string> = {
  daily: "روزانه",
  even: "روزهای زوج",
  odd: "روزهای فرد",
  weekly: "هفتگی",
};

export const PROJECT_STATUS_META: Record<ProjectStatus, { label: string; chip: string }> = {
  active: { label: "فعال", chip: "bg-accent-soft text-accent" },
  paused: { label: "متوقف", chip: "bg-warn-soft text-warn" },
  completed: { label: "تکمیل‌شده", chip: "bg-ok-soft text-ok" },
  archived: { label: "بایگانی", chip: "bg-surface-2 text-ink-2" },
};

export const COLOR_SWATCHES = [
  { value: "#4285f4", label: "آبی" },
  { value: "#7c3aed", label: "بنفش" },
  { value: "#16a34a", label: "سبز" },
  { value: "#d97706", label: "کهربایی" },
  { value: "#dc2626", label: "قرمز" },
  { value: "#0284c7", label: "فیروزه‌ای" },
];

export interface StudyTrackConfig {
  id: StudyTrack;
  label: string;
  shortLabel: string;
  tagline: string;
  defaultDailyGoalMin: number;
  defaultPomodoroMin: number;
  templateId: string;
  defaultExamTitle: string;
  color: string;
  badgeCls: string;
  starterHabits: Array<{ title: string; category: string }>;
}

export const STUDY_TRACKS: Record<StudyTrack, StudyTrackConfig> = {
  konkoor: {
    id: "konkoor",
    label: "کنکور و آزمون سراسری",
    shortLabel: "کنکور",
    tagline: "تست‌زنی زمان‌دار، مرور شبانه، تحلیل آزمون و ساعت مطالعه سنگین",
    defaultDailyGoalMin: 480,
    defaultPomodoroMin: 50,
    templateId: "tpl_konkoor",
    defaultExamTitle: "کنکور سراسری",
    color: "#dc2626",
    badgeCls: "bg-danger-soft text-danger border-danger/30",
    starterHabits: [
      { title: "تست زمان‌دار روزانه (حداقل ۵۰ تست)", category: "کنکور" },
      { title: "مرور فلش‌کارت و خلاصه‌نویسی شبانه", category: "کنکور" },
    ],
  },
  olympiad: {
    id: "olympiad",
    label: "المپیاد علمی و مسابقات",
    shortLabel: "المپیاد",
    tagline: "حل مسائل عمیق، اثبات، المپیادهای ریاضی/فیزیک/کامپیوتر/زیست",
    defaultDailyGoalMin: 420,
    defaultPomodoroMin: 60,
    templateId: "tpl_olympiad",
    defaultExamTitle: "آزمون مرحله اول المپیاد",
    color: "#7c3aed",
    badgeCls: "bg-purple-soft text-purple border-purple/30",
    starterHabits: [
      { title: "حل ۳ مسئله المپیادی بدون نگاه به پاسخنامه", category: "المپیاد" },
      { title: "تحلیل و بازنویسی راه‌حل‌های جدید", category: "المپیاد" },
    ],
  },
  university: {
    id: "university",
    label: "دانشگاه، ارشد و پژوهش",
    shortLabel: "دانشگاه",
    tagline: "مدیریت واحدهای ترم، جزوه، مقاله، پایان‌نامه و امتحانات دانشگاهی",
    defaultDailyGoalMin: 270,
    defaultPomodoroMin: 45,
    templateId: "tpl_university",
    defaultExamTitle: "امتحانات پایان ترم",
    color: "#0284c7",
    badgeCls: "bg-info-soft text-info border-info/30",
    starterHabits: [
      { title: "مرور جزوه همان روز کلاس‌ها", category: "دانشگاه" },
      { title: "مطالعه مقاله یا پیشبرد پروژه/پایان‌نامه", category: "پژوهش" },
    ],
  },
  school: {
    id: "school",
    label: "مدرسه و امتحانات نهایی",
    shortLabel: "مدرسه",
    tagline: "برنامه منظم پس از مدرسه، تکالیف، پیش‌خوانی و معدل ۲۰ نهایی",
    defaultDailyGoalMin: 240,
    defaultPomodoroMin: 35,
    templateId: "tpl_school",
    defaultExamTitle: "امتحانات نهایی",
    color: "#16a34a",
    badgeCls: "bg-ok-soft text-ok border-ok/30",
    starterHabits: [
      { title: "انجام کامل تکالیف و مرور درس‌های امروز", category: "مدرسه" },
      { title: "پیش‌خوانی ۱۵ دقیقه‌ای درس فردا", category: "مدرسه" },
    ],
  },
  developer: {
    id: "developer",
    label: "برنامه‌نویسی و کار عمیق",
    shortLabel: "برنامه‌نویسی",
    tagline: "اسپرینت‌های کدنویسی عمیق، یادگیری مستمر، پروژه‌ها و زبان",
    defaultDailyGoalMin: 300,
    defaultPomodoroMin: 50,
    templateId: "tpl_deep_focus",
    defaultExamTitle: "تحویل نسخه بعدی پروژه",
    color: "#4285f4",
    badgeCls: "bg-accent-soft text-accent border-accent-border",
    starterHabits: [
      { title: "۲ ساعت کدنویسی عمیق بدون حواس‌پرتی", category: "تخصصی" },
      { title: "۱ ساعت تمرین زبان انگلیسی", category: "رشد فردی" },
    ],
  },
  lifestyle: {
    id: "lifestyle",
    label: "لایف‌استایل و تعادل زندگی",
    shortLabel: "لایف‌استایل",
    tagline: "تعادل کار، مطالعه آزاد، ورزش منظم، عادت‌سازی و آرامش ذهن",
    defaultDailyGoalMin: 180,
    defaultPomodoroMin: 25,
    templateId: "tpl_standard",
    defaultExamTitle: "",
    color: "#d97706",
    badgeCls: "bg-warn-soft text-warn border-warn/30",
    starterHabits: [
      { title: "۳۰ دقیقه ورزش یا پیاده‌روی روزانه", category: "سلامت" },
      { title: "۳۰ دقیقه مطالعه کتاب یا یادگیری آزاد", category: "رشد فردی" },
    ],
  },
};

export const STUDY_TRACK_LIST: StudyTrackConfig[] = [
  STUDY_TRACKS.konkoor,
  STUDY_TRACKS.olympiad,
  STUDY_TRACKS.university,
  STUDY_TRACKS.school,
  STUDY_TRACKS.developer,
  STUDY_TRACKS.lifestyle,
];

export interface ThemePresetMeta {
  id: ThemeMode;
  label: string;
  vibe: string;
  group: "dark" | "light";
  previewBg: string;
  previewSurface: string;
  previewAccent: string;
  previewInk: string;
}

export const THEME_PRESETS: Record<ThemeMode, ThemePresetMeta> = {
  dark: {
    id: "dark",
    label: "شب گرم (اسپرسو)",
    vibe: "تیره گرم و مخملی با رنگ سفالی؛ بدون خستگی چشم",
    group: "dark",
    previewBg: "#151311",
    previewSurface: "#1f1b18",
    previewAccent: "#d97757",
    previewInk: "#efeae2",
  },
  forest: {
    id: "forest",
    label: "جنگل آرام",
    vibe: "سبز یشمی تیره؛ آرامش مطلق برای مطالعه طولانی",
    group: "dark",
    previewBg: "#111614",
    previewSurface: "#1a211d",
    previewAccent: "#79b48f",
    previewInk: "#e8eee9",
  },
  midnight: {
    id: "midnight",
    label: "گرافیت طلایی",
    vibe: "خاکستری زغالی خنثی با لهجه شنی گرم و مینیمال",
    group: "dark",
    previewBg: "#121315",
    previewSurface: "#1b1d21",
    previewAccent: "#cfa76e",
    previewInk: "#eceef0",
  },
  light: {
    id: "light",
    label: "کاغذ گرم (لینن)",
    vibe: "حس دفترچه یادداشت واقعی؛ گرم، لطیف و بدون زنندگی",
    group: "light",
    previewBg: "#f5f1e9",
    previewSurface: "#fffdf9",
    previewAccent: "#b85437",
    previewInk: "#24201c",
  },
  sand: {
    id: "sand",
    label: "سپیا مطالعه",
    vibe: "الهام‌گرفته از کاغذ کتاب و کیندل؛ صفر نور آبی",
    group: "light",
    previewBg: "#ede5d4",
    previewSurface: "#faf5ea",
    previewAccent: "#9c4a2d",
    previewInk: "#2b2319",
  },
  nordic: {
    id: "nordic",
    label: "مه صبحگاهی",
    vibe: "روشن خنک و هواخور با رنگ سبز کاج ملایم",
    group: "light",
    previewBg: "#f2f4f2",
    previewSurface: "#ffffff",
    previewAccent: "#2b6e61",
    previewInk: "#1c2220",
  },
};

export const THEME_LIST: ThemePresetMeta[] = [
  THEME_PRESETS.dark,
  THEME_PRESETS.forest,
  THEME_PRESETS.midnight,
  THEME_PRESETS.light,
  THEME_PRESETS.sand,
  THEME_PRESETS.nordic,
];

export function isDarkTheme(theme?: string): boolean {
  return theme === "dark" || theme === "forest" || theme === "midnight" || !theme;
}
