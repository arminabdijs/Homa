import React, { useMemo, useRef, useState } from "react";
import {
  Bold,
  BookOpen,
  Code,
  Eye,
  FileText,
  Heading2,
  Italic,
  ListChecks,
  Pencil,
  Pin,
  Plus,
  Quote,
  Search,
  Trash2,
  X,
} from "lucide-react";
import clsx from "clsx";
import { formatFull, toFaDigits } from "../lib/jalali";
import { renderSafeMarkdown } from "../lib/security";
import { usePlannerStore } from "../store/usePlannerStore";

export const NotesView: React.FC = () => {
  const data = usePlannerStore((s) => s.data);
  const createNote = usePlannerStore((s) => s.createNote);
  const updateNote = usePlannerStore((s) => s.updateNote);
  const deleteNote = usePlannerStore((s) => s.deleteNote);
  const setShutdownModalOpen = usePlannerStore((s) => s.setShutdownModalOpen);

  const [tab, setTab] = useState<"notes" | "journal">("notes");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const [tagDraft, setTagDraft] = useState("");
  const editorRef = useRef<HTMLTextAreaElement>(null);

  const filteredNotes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...data.notes]
      .filter((n) => !q || `${n.title} ${n.content} ${n.tags.join(" ")}`.toLowerCase().includes(q))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || (b.updatedAt || 0) - (a.updatedAt || 0));
  }, [data.notes, search]);

  const activeNote =
    (selectedId && data.notes.find((n) => n.id === selectedId)) || filteredNotes[0] || null;
  const wordCount = activeNote ? activeNote.content.trim().split(/\s+/).filter(Boolean).length : 0;

  const safeHtml = useMemo(
    () => (activeNote && preview ? renderSafeMarkdown(activeNote.content) : ""),
    [activeNote, preview]
  );

  const journalEntries = useMemo(() => {
    return Object.entries(data.days)
      .filter(([, d]) => d.journal && (d.journal.wins || d.journal.lessons || d.journal.mood || d.journal.energy))
      .sort(([a], [b]) => b.localeCompare(a));
  }, [data.days]);

  const insertSyntax = (prefix: string, suffix = "") => {
    if (!activeNote || !editorRef.current) return;
    const el = editorRef.current;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = activeNote.content.slice(start, end) || "متن";
    const next = activeNote.content.slice(0, start) + prefix + selected + suffix + activeNote.content.slice(end);
    updateNote(activeNote.id, { content: next });
    window.requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + prefix.length, start + prefix.length + selected.length);
    });
  };

  return (
    <div className="max-w-[1380px] mx-auto flex flex-col gap-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="inline-flex items-center bg-surface-2 border border-line rounded-xl p-1 gap-0.5">
          <button
            type="button"
            onClick={() => setTab("notes")}
            className={clsx(
              "px-3.5 py-1.5 rounded-lg text-xs transition",
              tab === "notes" ? "bg-surface text-ink-1 font-bold shadow-xs" : "text-ink-2 hover:text-ink-1"
            )}
          >
            پایگاه دانش و یادداشت‌ها
          </button>
          <button
            type="button"
            onClick={() => setTab("journal")}
            className={clsx(
              "px-3.5 py-1.5 rounded-lg text-xs transition",
              tab === "journal" ? "bg-surface text-ink-1 font-bold shadow-xs" : "text-ink-2 hover:text-ink-1"
            )}
          >
            ژورنال روزانه
          </button>
        </div>

        {tab === "journal" && (
          <button
            type="button"
            onClick={() => setShutdownModalOpen(true)}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg shadow-sm shadow-accent/20 text-xs font-bold"
          >
            <Pencil className="w-3.5 h-3.5" />
            <span>ثبت یا ویرایش ژورنال امروز</span>
          </button>
        )}
      </div>

      {tab === "notes" ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-[600px]">
          {/* Notes List */}
          <div className="lg:col-span-4 rounded-2xl surface-card p-3.5 flex flex-col gap-3">
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-ink-3 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="جستجوی یادداشت..."
                  className="w-full rounded-xl bg-app border border-line pr-9 pl-3 py-2 text-xs text-ink-1 focus:outline-none focus:border-accent"
                />
              </div>
              <button
                type="button"
                title="یادداشت جدید"
                onClick={() => {
                  const id = createNote();
                  setSelectedId(id);
                  setPreview(false);
                }}
                className="w-9 h-9 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg inline-flex items-center justify-center shrink-0"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto flex flex-col gap-1 max-h-[520px]">
              {filteredNotes.length ? (
                filteredNotes.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => { setSelectedId(n.id); setPreview(false); }}
                    className={clsx(
                      "w-full text-right p-2.5 rounded-xl border transition flex flex-col gap-1",
                      activeNote?.id === n.id
                        ? "bg-accent-soft border-accent/35"
                        : "border-transparent hover:bg-surface-2"
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-ink-1 truncate">{n.title || "یادداشت بدون عنوان"}</span>
                      {n.pinned && <Pin className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                    </div>
                    <div className="text-[11px] text-ink-3 truncate">
                      {n.content.replace(/[#*`>-]/g, "").slice(0, 65) || "خالی"}
                    </div>
                  </button>
                ))
              ) : (
                <div className="py-8 text-center text-xs text-ink-3">یادداشتی یافت نشد.</div>
              )}
            </div>
          </div>

          {/* Editor / Safe Preview */}
          <div className="lg:col-span-8 rounded-2xl surface-card p-4 flex flex-col gap-3">
            {activeNote ? (
              <>
                <div className="flex items-center justify-between gap-2 flex-wrap pb-2.5 border-b border-line">
                  <input
                    value={activeNote.title}
                    onChange={(e) => updateNote(activeNote.id, { title: e.target.value })}
                    placeholder="عنوان یادداشت..."
                    className="flex-1 bg-transparent text-base font-bold text-ink-1 focus:outline-none min-w-[180px]"
                  />
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPreview((p) => !p)}
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-xl bg-surface-2 border border-line text-xs font-bold text-ink-1 hover:bg-elevated"
                    >
                      {preview ? <Pencil className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      <span>{preview ? "ویرایش" : "پیش‌نمایش"}</span>
                    </button>
                    <button
                      type="button"
                      title="سنجاق"
                      onClick={() => updateNote(activeNote.id, { pinned: !activeNote.pinned })}
                      className={clsx(
                        "w-8 h-8 rounded-xl border inline-flex items-center justify-center",
                        activeNote.pinned
                          ? "bg-amber-500/15 border-amber-500/35 text-amber-400"
                          : "bg-surface-2 border-line text-ink-2 hover:text-ink-1"
                      )}
                    >
                      <Pin className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      title="حذف"
                      onClick={() => {
                        const id = activeNote.id;
                        setSelectedId(null);
                        deleteNote(id);
                      }}
                      className="w-8 h-8 rounded-xl bg-surface-2 border border-line text-rose-400 hover:bg-rose-500/15 inline-flex items-center justify-center"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Metadata + Formatting Toolbar */}
                <div className="flex items-center justify-between flex-wrap gap-2 text-xs">
                  <div className="flex items-center gap-2 flex-wrap">
                    <select
                      value={activeNote.projectId || ""}
                      onChange={(e) => updateNote(activeNote.id, { projectId: e.target.value || null })}
                      className="rounded-lg bg-app border border-line px-2.5 py-1 text-xs text-ink-2 focus:outline-none"
                    >
                      <option value="">پروژه مرتبط: هیچ‌کدام</option>
                      {data.projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
                    </select>
                    <span className="text-ink-3 font-tnum">{toFaDigits(wordCount)} کلمه</span>
                  </div>

                  {!preview && (
                    <div className="flex items-center gap-1">
                      <button type="button" title="تیتر" onClick={() => insertSyntax("## ")} className="w-7 h-7 rounded-lg bg-surface-2 text-ink-2 hover:text-ink-1 inline-flex items-center justify-center"><Heading2 className="w-3.5 h-3.5" /></button>
                      <button type="button" title="بولد" onClick={() => insertSyntax("**", "**")} className="w-7 h-7 rounded-lg bg-surface-2 text-ink-2 hover:text-ink-1 inline-flex items-center justify-center"><Bold className="w-3.5 h-3.5" /></button>
                      <button type="button" title="ایتالیک" onClick={() => insertSyntax("*", "*")} className="w-7 h-7 rounded-lg bg-surface-2 text-ink-2 hover:text-ink-1 inline-flex items-center justify-center"><Italic className="w-3.5 h-3.5" /></button>
                      <button type="button" title="کد" onClick={() => insertSyntax("`", "`")} className="w-7 h-7 rounded-lg bg-surface-2 text-ink-2 hover:text-ink-1 inline-flex items-center justify-center"><Code className="w-3.5 h-3.5" /></button>
                      <button type="button" title="نقل‌قول" onClick={() => insertSyntax("> ")} className="w-7 h-7 rounded-lg bg-surface-2 text-ink-2 hover:text-ink-1 inline-flex items-center justify-center"><Quote className="w-3.5 h-3.5" /></button>
                      <button type="button" title="چک‌لیست" onClick={() => insertSyntax("- [ ] ")} className="w-7 h-7 rounded-lg bg-surface-2 text-ink-2 hover:text-ink-1 inline-flex items-center justify-center"><ListChecks className="w-3.5 h-3.5" /></button>
                    </div>
                  )}
                </div>

                {/* Note Tags */}
                <div className="flex items-center flex-wrap gap-1.5">
                  {activeNote.tags.map((tg) => (
                    <span key={tg} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-surface-2 border border-line text-[11px] text-ink-2">
                      #{tg}
                      <button
                        type="button"
                        onClick={() => updateNote(activeNote.id, { tags: activeNote.tags.filter((x) => x !== tg) })}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const clean = tagDraft.trim().replace(/^#/, "");
                      if (!clean) return;
                      updateNote(activeNote.id, { tags: Array.from(new Set([...activeNote.tags, clean])) });
                      setTagDraft("");
                    }}
                  >
                    <input
                      value={tagDraft}
                      onChange={(e) => setTagDraft(e.target.value)}
                      placeholder="+ برچسب..."
                      className="w-24 rounded-full bg-app border border-line px-2.5 py-0.5 text-[11px] text-ink-1 focus:outline-none focus:border-accent"
                    />
                  </form>
                </div>

                {preview ? (
                  <div
                    className="md-prose flex-1 overflow-y-auto text-sm text-ink-1 p-2"
                    dangerouslySetInnerHTML={{ __html: safeHtml }}
                  />
                ) : (
                  <textarea
                    ref={editorRef}
                    value={activeNote.content}
                    onChange={(e) => updateNote(activeNote.id, { content: e.target.value })}
                    placeholder="ایده‌ها، خلاصه کتاب، نکات فنی یا تصمیمات خود را اینجا بنویسید..."
                    className="flex-1 min-h-[410px] rounded-xl bg-app border border-line p-3.5 text-sm leading-7 text-ink-1 focus:outline-none focus:border-accent resize-y"
                  />
                )}
              </>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center text-ink-3 gap-2 py-16">
                <FileText className="w-9 h-9 opacity-45" />
                <div className="text-xs">یک یادداشت انتخاب کنید یا یادداشت جدید بسازید.</div>
                <button
                  type="button"
                  onClick={() => setSelectedId(createNote())}
                  className="mt-1 h-8 px-3.5 rounded-xl bg-accent hover:bg-accent-hover text-accent-fg shadow-sm shadow-accent/20 text-xs font-bold"
                >
                  ایجاد یادداشت
                </button>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {journalEntries.length ? (
            journalEntries.map(([dKey, d]) => (
              <div key={dKey} className="rounded-2xl surface-card p-4 flex flex-col gap-2">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="text-sm font-bold text-ink-1">{formatFull(dKey)}</div>
                  <div className="flex items-center gap-1.5 text-[11px] font-bold font-tnum">
                    {d.journal.mood > 0 && (
                      <span className="px-2.5 py-0.5 rounded-full bg-accent-soft text-accent">
                        حال روحی: {toFaDigits(d.journal.mood)}/۵
                      </span>
                    )}
                    {d.journal.energy > 0 && (
                      <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400">
                        انرژی: {toFaDigits(d.journal.energy)}/۵
                      </span>
                    )}
                    {d.score > 0 && (
                      <span className="px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-400">
                        عملکرد: {toFaDigits(d.score)}%
                      </span>
                    )}
                  </div>
                </div>
                {d.focus && <div className="text-xs text-ink-2"><strong>تمرکز روز:</strong> {d.focus}</div>}
                {d.journal.wins && <div className="text-sm text-ink-1"><strong>دستاوردها:</strong> {d.journal.wins}</div>}
                {d.journal.lessons && <div className="text-xs text-ink-2"><strong>درس‌ها و بهبود:</strong> {d.journal.lessons}</div>}
              </div>
            ))
          ) : (
            <div className="rounded-2xl surface-card py-12 text-center text-ink-3 flex flex-col items-center gap-2">
              <BookOpen className="w-8 h-8 opacity-45" />
              <div className="text-xs">هنوز ژورنال روزانه‌ای ثبت نشده است.</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
