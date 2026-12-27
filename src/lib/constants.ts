import type { BlockType, HabitFrequency, ProjectStatus, RecurrenceType, RouteId, TaskPriority, TaskStatus } from "../types/planner";

export const ROUTE_META: Record<RouteId, { title: string; subtitle: string }> = {
  today: { title: "امروز", subtitle: "برنامه‌ریزی روزانه و تایم‌باکسینگ" },
  tasks: { title: "وظایف", subtitle: "لیست، کانبان و ماتریس آیزنهاور" },
  calendar: { title: "تقویم", subtitle: "نمای روزانه، هفتگی و ماهانه شمسی" },
  focus: { title: "اتاق تمرکز", subtitle: "پومودورو، کرنومتر و صدای محیطی" },
  arena: { title: "لیگ و رقابت", subtitle: "جدول زنده ساعت تمرکز و پیشرفت روزانه تمام کاربران" },
  projects: { title: "پروژه‌ها و اهداف", subtitle: "پیشرفت پروژه‌ها و اهداف فصلی" },
  habits: { title: "عادات", subtitle: "روتین پایدار و نقشه استمرار" },
  notes: { title: "یادداشت و ژورنال", subtitle: "پایگاه دانش Markdown و بازتاب روزانه" },
  analytics: { title: "تحلیل عملکرد", subtitle: "گزارش‌ها و نمودارهای بهره‌وری" },
  youtube: { title: "یوتیوب", subtitle: "تجربه کامل یوتیوب — ترندها، کانال‌ها، جستجو، نظرات و پخش" },
  settings: { title: "تنظیمات", subtitle: "حساب کاربری، ظاهر و همگام‌سازی" },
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
  { value: "#2b6e61", label: "کاجی" },
  { value: "#286a8c", label: "اقیانوسی" },
  { value: "#664f8a", label: "یاسی" },
  { value: "#a86c1c", label: "کهربایی" },
  { value: "#be3e42", label: "مرجانی" },
  { value: "#257a55", label: "زمردی" },
];
