"use client";

import { useMemo, useState } from "react";
import AvatarBadge from "./AvatarBadge";
import {
  buildCalendarMonthGrid,
  getBirthdaysOnDateKey,
  getLocalDateKey,
} from "@/lib/chat/realtime";

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function formatHumanDate(dateKey) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey || ""));
  if (!m) return dateKey || "";
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.toLocaleDateString("en-US", {
    weekday: "short",
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

function formatTime12h(timeValue) {
  const trimmed = String(timeValue || "").trim();
  const match = /^(\d{2}):(\d{2})$/.exec(trimmed);
  if (!match) return trimmed;
  let hh = Number(match[1]);
  const mm = match[2];
  const suffix = hh >= 12 ? "PM" : "AM";
  hh = hh % 12 || 12;
  return `${hh}:${mm} ${suffix}`;
}

function parseYearMonth(dateKey) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey || ""));
  if (m) {
    return { year: Number(m[1]), monthIndex: Number(m[2]) - 1 };
  }
  const now = new Date();
  return { year: now.getFullYear(), monthIndex: now.getMonth() };
}

export default function CalendarNotesModal({
  isOpen,
  todayDateKey,
  notes = [],
  allUsers = [],
  currentUser,
  onClose,
  onAddNote,
  onToggleNoteComplete,
  onToggleNoteImportant,
  onDeleteNote,
  onWishBirthday,
}) {
  const effectiveTodayKey = todayDateKey || getLocalDateKey();
  const initialYm = parseYearMonth(effectiveTodayKey);

  const [selectedDateKey, setSelectedDateKey] = useState(effectiveTodayKey);
  const [viewYear, setViewYear] = useState(initialYm.year);
  const [viewMonth, setViewMonth] = useState(initialYm.monthIndex);
  const [notesScope, setNotesScope] = useState("date"); // "date" | "all"

  const [isComposerOpen, setIsComposerOpen] = useState(false);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteContent, setNoteContent] = useState("");
  const [noteTime, setNoteTime] = useState("");
  const [noteImportant, setNoteImportant] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const combinedUsers = useMemo(() => {
    const map = new Map();
    if (currentUser?.id) map.set(currentUser.id, currentUser);
    (allUsers || []).forEach((u) => {
      if (u?.id) map.set(u.id, u);
    });
    return Array.from(map.values());
  }, [allUsers, currentUser]);

  const monthCells = useMemo(
    () => buildCalendarMonthGrid(viewYear, viewMonth),
    [viewYear, viewMonth]
  );

  const notesByDate = useMemo(() => {
    const map = new Map();
    (notes || []).forEach((n) => {
      if (!n?.noteDate) return;
      const list = map.get(n.noteDate) || [];
      list.push(n);
      map.set(n.noteDate, list);
    });
    return map;
  }, [notes]);

  const selectedNotes = useMemo(
    () => notesByDate.get(selectedDateKey) || [],
    [notesByDate, selectedDateKey]
  );

  const allSortedNotes = useMemo(
    () =>
      [...(notes || [])].sort((a, b) =>
        String(b.noteDate || "").localeCompare(String(a.noteDate || ""))
      ),
    [notes]
  );

  const selectedBirthdays = useMemo(
    () => getBirthdaysOnDateKey(combinedUsers, selectedDateKey),
    [combinedUsers, selectedDateKey]
  );

  const overdueNotes = useMemo(() => {
    if (!effectiveTodayKey) return [];
    return (notes || []).filter(
      (n) => n?.noteDate && n.noteDate < effectiveTodayKey && !n.isCompleted
    );
  }, [notes, effectiveTodayKey]);

  if (!isOpen) return null;

  function goPrevMonth() {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  }

  function goNextMonth() {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  }

  function jumpToToday() {
    const ym = parseYearMonth(effectiveTodayKey);
    setViewYear(ym.year);
    setViewMonth(ym.monthIndex);
    setSelectedDateKey(effectiveTodayKey);
    setNotesScope("date");
  }

  async function handleSubmitNote(e) {
    e.preventDefault();
    const trimmed = noteTitle.trim();
    if (!trimmed) {
      setErrorMsg("Please enter a note title.");
      return;
    }
    setErrorMsg("");
    setIsSaving(true);
    try {
      await onAddNote({
        noteDate: selectedDateKey,
        title: trimmed,
        content: noteContent.trim(),
        timeLabel: noteTime ? formatTime12h(noteTime) : "",
        isImportant: noteImportant,
      });
      setNoteTitle("");
      setNoteContent("");
      setNoteTime("");
      setNoteImportant(false);
      setIsComposerOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not save note.");
    } finally {
      setIsSaving(false);
    }
  }

  const isSelectedToday = selectedDateKey === effectiveTodayKey;
  const visibleNotes = notesScope === "all" ? allSortedNotes : selectedNotes;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-3 sm:p-6">
      <div className="w-full max-w-4xl max-h-[90vh] rounded-[24px] border border-neutral-200 dark:border-neutral-700/80 bg-white dark:bg-[#17181c] text-neutral-900 dark:text-neutral-100 shadow-2xl overflow-hidden flex flex-col md:flex-row">
        {/* Left Pane: Monthly Calendar with Today & Blue Birthdays */}
        <div className="w-full md:w-[360px] shrink-0 border-b md:border-b-0 md:border-r border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#1e1f24] p-5 flex flex-col">
          {/* Today Banner visible to everyone */}
          <div className="mb-3 rounded-xl bg-emerald-500/12 border border-emerald-500/25 px-3 py-2 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                Today&apos;s Date
              </p>
              <p className="text-xs font-bold text-neutral-900 dark:text-neutral-100 truncate">
                {formatHumanDate(effectiveTodayKey)}
              </p>
            </div>
            <button
              type="button"
              onClick={jumpToToday}
              className="shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold bg-[#22c55e] text-white hover:bg-[#16a34a] transition cursor-pointer"
            >
              Today
            </button>
          </div>

          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="text-base font-bold tracking-tight">
              {MONTH_NAMES[viewMonth]} {viewYear}
            </h2>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={goPrevMonth}
                aria-label="Previous month"
                className="h-8 w-8 rounded-full flex items-center justify-center hover:bg-neutral-200 dark:hover:bg-neutral-800 transition cursor-pointer"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
                </svg>
              </button>
              <button
                type="button"
                onClick={goNextMonth}
                aria-label="Next month"
                className="h-8 w-8 rounded-full flex items-center justify-center hover:bg-neutral-200 dark:hover:bg-neutral-800 transition cursor-pointer"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                </svg>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-7 text-center text-[11px] font-medium text-neutral-400 pb-2 border-b border-neutral-200 dark:border-neutral-800 mb-2">
            {WEEKDAYS.map((d) => (
              <span key={d}>{d}</span>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-y-1.5 text-center">
            {monthCells.map((cell) => {
              const isToday = cell.dateKey === effectiveTodayKey;
              const isSelected = cell.dateKey === selectedDateKey;
              const dayNotes = notesByDate.get(cell.dateKey) || [];
              const hasNotes = dayNotes.length > 0;
              const hasBirthdays =
                getBirthdaysOnDateKey(combinedUsers, cell.dateKey).length > 0;

              let circleClass = cell.inCurrentMonth
                ? "text-neutral-800 dark:text-neutral-100 group-hover:bg-neutral-200 dark:group-hover:bg-neutral-800"
                : "text-neutral-400 dark:text-neutral-600";

              if (isToday && hasBirthdays) {
                circleClass =
                  "bg-[#22c55e] text-white font-semibold ring-2 ring-blue-500 shadow-sm";
              } else if (hasBirthdays && isSelected) {
                circleClass =
                  "bg-blue-600 text-white font-semibold ring-2 ring-blue-300 shadow-sm";
              } else if (hasBirthdays) {
                circleClass =
                  "bg-blue-500 text-white font-semibold shadow-sm hover:bg-blue-600";
              } else if (isToday) {
                circleClass =
                  "bg-[#22c55e] text-white font-semibold shadow-sm";
              } else if (isSelected) {
                circleClass =
                  "bg-neutral-800 dark:bg-neutral-200 text-white dark:text-neutral-900 font-semibold";
              }

              return (
                <button
                  key={cell.dateKey}
                  type="button"
                  onClick={() => {
                    setSelectedDateKey(cell.dateKey);
                    setNotesScope("date");
                    if (!cell.inCurrentMonth) {
                      const ym = parseYearMonth(cell.dateKey);
                      setViewYear(ym.year);
                      setViewMonth(ym.monthIndex);
                    }
                  }}
                  className="relative flex flex-col items-center justify-center py-1 cursor-pointer group"
                >
                  <span
                    className={`h-9 w-9 rounded-full flex items-center justify-center text-sm font-medium transition ${circleClass}`}
                  >
                    {cell.day}
                  </span>
                  {(hasNotes || hasBirthdays) && (
                    <span className="mt-0.5 flex items-center gap-0.5 h-1.5">
                      {hasBirthdays && (
                        <span className="h-1.5 w-1.5 rounded-full bg-blue-500" title="Birthday" />
                      )}
                      {hasNotes && (
                        <span className="h-1.5 w-1.5 rounded-full bg-purple-400" title="Private Note" />
                      )}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="mt-auto pt-4 flex items-center justify-between text-[11px] text-neutral-500 dark:text-neutral-400 border-t border-neutral-200 dark:border-neutral-800">
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-blue-500" />
              Birthday
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-purple-400" />
              My Notes
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-[#22c55e]" />
              Today
            </span>
          </div>
        </div>

        {/* Right Pane: Private Day Notes & Synced Blue Birthdays */}
        <div className="flex-1 min-w-0 flex flex-col bg-white dark:bg-[#17181c]">
          <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                  {isSelectedToday ? "My Day" : "Selected Date"}
                </p>
                <span className="rounded-full bg-neutral-100 dark:bg-neutral-800 px-2 py-0.5 text-[10px] font-medium text-neutral-500 dark:text-neutral-300">
                  🔒 Private Notes
                </span>
              </div>
              <h3 className="text-lg font-bold truncate">
                {notesScope === "all"
                  ? `All Saved Notes (${allSortedNotes.length})`
                  : formatHumanDate(selectedDateKey)}
              </h3>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setErrorMsg("");
                  setIsComposerOpen((prev) => !prev);
                }}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] dark:bg-[#22c55e] hover:opacity-90 text-white px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer"
              >
                <span>+ Add Note</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close calendar"
                className="h-8 w-8 rounded-full flex items-center justify-center text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 hover:text-neutral-900 dark:hover:text-white transition cursor-pointer"
              >
                ✕
              </button>
            </div>
          </div>

          <div className="px-5 pt-3 flex items-center gap-2">
            {[
              { id: "date", label: `Selected Date (${selectedNotes.length})` },
              { id: "all", label: `All Saved Notes (${allSortedNotes.length})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setNotesScope(tab.id)}
                className={`rounded-full px-3 py-1 text-xs font-medium transition cursor-pointer ${
                  notesScope === tab.id
                    ? "bg-[#111111] dark:bg-white text-white dark:text-neutral-900"
                    : "bg-neutral-100 dark:bg-[#22242a] text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200 dark:hover:bg-neutral-800"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {/* Quick Add Private Note Form */}
            {isComposerOpen && (
              <form
                onSubmit={handleSubmitNote}
                className="rounded-2xl border border-neutral-200 dark:border-neutral-700/80 bg-neutral-50 dark:bg-[#22242a] p-4 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-neutral-700 dark:text-neutral-200">
                    🔒 Private Note for {formatHumanDate(selectedDateKey)}
                  </p>
                  <button
                    type="button"
                    onClick={() => setNoteImportant((prev) => !prev)}
                    title={noteImportant ? "Remove important star" : "Mark important"}
                    className={`text-sm cursor-pointer transition ${
                      noteImportant ? "text-amber-400" : "text-neutral-400 hover:text-amber-400"
                    }`}
                  >
                    {noteImportant ? "★ Important" : "☆ Mark important"}
                  </button>
                </div>

                {errorMsg && (
                  <p className="text-xs text-red-500">{errorMsg}</p>
                )}

                <input
                  type="text"
                  value={noteTitle}
                  onChange={(e) => setNoteTitle(e.target.value)}
                  placeholder="Title (e.g., Call Nithish, Meeting, Birthday gift...)"
                  className="w-full h-10 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#17181c] px-3 text-sm outline-none focus:border-emerald-500"
                  autoFocus
                />

                <textarea
                  rows={2}
                  value={noteContent}
                  onChange={(e) => setNoteContent(e.target.value)}
                  placeholder="Write your private notes..."
                  className="w-full rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#17181c] p-3 text-xs outline-none focus:border-emerald-500 resize-none"
                />

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-xs text-neutral-500 dark:text-neutral-300">
                    <span>Time:</span>
                    <input
                      type="time"
                      value={noteTime}
                      onChange={(e) => setNoteTime(e.target.value)}
                      className="h-9 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#17181c] px-2.5 text-xs outline-none focus:border-emerald-500"
                    />
                  </label>
                  <div className="flex items-center gap-2 ml-auto">
                    <button
                      type="button"
                      onClick={() => setIsComposerOpen(false)}
                      className="rounded-xl px-3 py-1.5 text-xs text-neutral-500 hover:bg-neutral-200 dark:hover:bg-neutral-800 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={isSaving || !noteTitle.trim()}
                      className="rounded-xl bg-[#22c55e] hover:bg-[#16a34a] text-white px-4 py-1.5 text-xs font-semibold disabled:opacity-45 transition cursor-pointer"
                    >
                      {isSaving ? "Saving..." : "Save Note"}
                    </button>
                  </div>
                </div>
              </form>
            )}

            {/* Birthdays Synced for Selected Date (Blue Highlight) */}
            {notesScope === "date" && selectedBirthdays.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-blue-600 dark:text-blue-400">
                  🎂 Birthdays ({selectedBirthdays.length})
                </p>
                {selectedBirthdays.map((bUser) => {
                  const isSelf = bUser.id === currentUser?.id;
                  return (
                    <div
                      key={bUser.id}
                      className="rounded-2xl border border-blue-200 dark:border-blue-700/60 bg-blue-50/90 dark:bg-blue-950/35 p-3.5 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <AvatarBadge
                          src={bUser.avatarUrl}
                          name={bUser.displayName}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold truncate">
                            {bUser.displayName} {isSelf ? "(You)" : ""}
                          </p>
                          <p className="text-xs text-blue-700 dark:text-blue-300">
                            {isSelf
                              ? "🎉 Happy Birthday to you!"
                              : "Wish them a happy birthday!"}
                          </p>
                        </div>
                      </div>
                      {!isSelf && (
                        <button
                          type="button"
                          onClick={() => {
                            onWishBirthday?.(bUser);
                            onClose();
                          }}
                          className="shrink-0 rounded-full bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 text-xs font-semibold transition cursor-pointer"
                        >
                          Wish 🎂
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Notes / Tasks */}
            <div className="space-y-2">
              <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400">
                My Private Notes ({visibleNotes.length})
              </p>

              {visibleNotes.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-neutral-200 dark:border-neutral-800 p-6 text-center">
                  <p className="text-sm font-medium text-neutral-600 dark:text-neutral-300">
                    No private notes for {notesScope === "all" ? "any date yet" : isSelectedToday ? "today" : "this date"}
                  </p>
                  <p className="mt-1 text-xs text-neutral-400">
                    Click &ldquo;+ Add Note&rdquo; to save reminders with date &amp; time permanently (only visible to you).
                  </p>
                </div>
              ) : (
                visibleNotes.map((note) => (
                  <div
                    key={note.id}
                    className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#22242a] p-3.5 flex items-start gap-3 transition"
                  >
                    <button
                      type="button"
                      onClick={() => onToggleNoteComplete(note)}
                      aria-label={note.isCompleted ? "Mark incomplete" : "Mark completed"}
                      className={`mt-0.5 h-5 w-5 rounded-full border flex items-center justify-center shrink-0 transition cursor-pointer ${
                        note.isCompleted
                          ? "bg-[#22c55e] border-[#22c55e] text-white"
                          : "border-neutral-400 dark:border-neutral-500 hover:border-[#22c55e]"
                      }`}
                    >
                      {note.isCompleted && (
                        <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="3" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                        </svg>
                      )}
                    </button>

                    <div
                      className="min-w-0 flex-1 cursor-pointer"
                      onClick={() => {
                        if (notesScope === "all" && note.noteDate) {
                          setSelectedDateKey(note.noteDate);
                          const ym = parseYearMonth(note.noteDate);
                          setViewYear(ym.year);
                          setViewMonth(ym.monthIndex);
                          setNotesScope("date");
                        }
                      }}
                    >
                      <p
                        className={`text-sm font-semibold ${
                          note.isCompleted
                            ? "line-through text-neutral-400"
                            : "text-neutral-900 dark:text-neutral-100"
                        }`}
                      >
                        {note.title}
                      </p>
                      {note.content && (
                        <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-300 whitespace-pre-wrap">
                          {note.content}
                        </p>
                      )}
                      <div className="mt-1.5 flex items-center gap-2 text-[11px]">
                        <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                          {note.noteDate === effectiveTodayKey
                            ? "Today"
                            : formatHumanDate(note.noteDate)}
                        </span>
                        {note.timeLabel && (
                          <span className="text-neutral-400">· {note.timeLabel}</span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onToggleNoteImportant(note)}
                        aria-label="Toggle important"
                        className={`text-base cursor-pointer px-1 ${
                          note.isImportant ? "text-amber-400" : "text-neutral-400 hover:text-amber-400"
                        }`}
                      >
                        {note.isImportant ? "★" : "☆"}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteNote(note)}
                        aria-label="Delete note"
                        className="text-xs text-neutral-400 hover:text-red-500 cursor-pointer px-1.5 py-1"
                      >
                        🗑
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Overdue Pending Notes Section */}
            {notesScope === "date" && overdueNotes.length > 0 && (
              <div className="pt-2 space-y-2 border-t border-neutral-200 dark:border-neutral-800">
                <p className="text-xs font-semibold text-rose-500">
                  Earlier Saved Pending Notes ({overdueNotes.length})
                </p>
                {overdueNotes.map((note) => (
                  <div
                    key={`overdue-${note.id}`}
                    className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#1e1f24] px-3.5 py-2.5 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <button
                        type="button"
                        onClick={() => onToggleNoteComplete(note)}
                        className="h-4 w-4 rounded-full border border-neutral-400 hover:border-[#22c55e] shrink-0 cursor-pointer"
                        aria-label="Complete note"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold truncate">{note.title}</p>
                        <p className="text-[11px] text-rose-400">
                          {formatHumanDate(note.noteDate)}
                          {note.timeLabel ? ` · ${note.timeLabel}` : ""}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedDateKey(note.noteDate);
                        const ym = parseYearMonth(note.noteDate);
                        setViewYear(ym.year);
                        setViewMonth(ym.monthIndex);
                      }}
                      className="text-[11px] text-emerald-500 hover:underline shrink-0 cursor-pointer"
                    >
                      View
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
