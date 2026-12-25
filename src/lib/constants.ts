import type { BlockType, HabitFrequency, ProjectStatus, RecurrenceType, RouteId, TaskPriority, TaskStatus } from "../types/planner";

export const ROUTE_META: Record<RouteId, { title: string; subtitle: string }> = {
  today: { title: "امروز", subtitle: "برنامه‌ریزی روزانه و تایم‌باکسینگ هوشمند" },
  tasks: { title: "وظایف", subtitle: "صندوق ورودی، لیست، کانبان و ماتریس آیزنهاور" },
  calendar: { title: "تقویم", subtitle: "برنامه‌ریزی روزانه، هفتگی و ماهانه شمسی" },
  focus: { title: "اتاق تمرکز", subtitle: "پومودورو، کرنومتر و صدای محیطی آرامش‌بخش" },
  projects: { title: "پروژه‌ها و اهداف", subtitle: "پیشرفت پروژه‌ها و اهداف کلیدی فصلی" },
  habits: { title: "عادات", subtitle: "ساخت روتین پایدار و نقشه استمرار ۱۶ هفته" },
  notes: { title: "یادداشت و ژورنال", subtitle: "پایگاه دانش Markdown و مرور روزانه" },
  analytics: { title: "تحلیل عملکرد", subtitle: "بینش‌ها و نمودارهای بهره‌وری فردی" },
  settings: { title: "تنظیمات", subtitle: "حساب گوگل، همگام‌سازی خودکار و شخصی‌سازی" },
};

export const BLOCK_TYPES: Record<BlockType, { label: string; bg: string; border: string; dot: string; badge: string }> = {
  deep: { label: "کار عمیق", bg: "bg-blue-500/14", border: "border-r-blue-400", dot: "bg-blue-400", badge: "text-blue-400" },
  meeting: { label: "جلسه و ارتباطات", bg: "bg-violet-500/14", border: "border-r-violet-400", dot: "bg-violet-400", badge: "text-violet-400" },
  learning: { label: "یادگیری", bg: "bg-sky-500/14", border: "border-r-sky-400", dot: "bg-sky-400", badge: "text-sky-400" },
  fitness: { label: "ورزش و سلامت", bg: "bg-emerald-500/14", border: "border-r-emerald-400", dot: "bg-emerald-400", badge: "text-emerald-400" },
  routine: { label: "روتین و اجرا", bg: "bg-amber-500/14", border: "border-r-amber-400", dot: "bg-amber-400", badge: "text-amber-400" },
  rest: { label: "استراحت", bg: "bg-slate-500/14", border: "border-r-slate-400", dot: "bg-slate-400", badge: "text-slate-400" },
};

export const PRIORITY_META: Record<TaskPriority, { label: string; dot: string; chip: string; checkBorder: string }> = {
  1: { label: "فوری", dot: "bg-rose-500", chip: "bg-rose-500/14 text-rose-400", checkBorder: "border-rose-500" },
  2: { label: "بالا", dot: "bg-amber-500", chip: "bg-amber-500/14 text-amber-400", checkBorder: "border-amber-500" },
  3: { label: "متوسط", dot: "bg-blue-500", chip: "bg-blue-500/14 text-blue-400", checkBorder: "border-blue-500" },
  4: { label: "عادی", dot: "bg-slate-400", chip: "bg-surface-2 text-ink-2 border border-line", checkBorder: "border-line-strong" },
};

export const STATUS_META: Record<TaskStatus, { label: string; dot: string }> = {
  todo: { label: "برای انجام", dot: "bg-slate-400" },
  doing: { label: "در حال انجام", dot: "bg-blue-500" },
  review: { label: "بازبینی", dot: "bg-violet-500" },
  done: { label: "انجام‌شده", dot: "bg-emerald-500" },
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
  active: { label: "فعال", chip: "bg-blue-500/15 text-blue-400" },
  paused: { label: "متوقف", chip: "bg-amber-500/15 text-amber-400" },
  completed: { label: "تکمیل‌شده", chip: "bg-emerald-500/15 text-emerald-400" },
  archived: { label: "بایگانی", chip: "bg-surface-2 text-ink-2" },
};

export const COLOR_SWATCHES = [
  { value: "#638cff", label: "آبی" },
  { value: "#8b5cf6", label: "بنفش" },
  { value: "#22c55e", label: "سبز" },
  { value: "#f59e0b", label: "کهربایی" },
  { value: "#f43f5e", label: "قرمز" },
  { value: "#0ea5e9", label: "فیروزه‌ای" },
];
