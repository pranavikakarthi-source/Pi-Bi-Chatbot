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

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

function formatHumanDate(dateKey, { shortWeekday = false } = {}) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey || ""));
  if (!m) return dateKey || "";
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.toLocaleDateString("en-US", {
    weekday: shortWeekday ? "short" : "long",
    day: "numeric",
    month: shortWeekday ? "short" : "long",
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
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-3 sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="w-full max-w-[860px] max-h-[88vh] rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111317] text-zinc-900 dark:text-zinc-100 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.45)] overflow-hidden flex flex-col md:flex-row">
        {/* Left Sidebar: Minimal Monthly Calendar */}
        <div className="w-full md:w-[320px] shrink-0 border-b md:border-b-0 md:border-r border-zinc-200/80 dark:border-zinc-800/90 bg-zinc-50/75 dark:bg-[#16181d] p-5 flex flex-col">
          {/* Month Header & Today Action */}
          <div className="flex items-start justify-between gap-2 mb-4">
            <div>
              <h2 className="text-[15px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                {MONTH_NAMES[viewMonth]} {viewYear}
              </h2>
              <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                Today · {formatHumanDate(effectiveTodayKey, { shortWeekday: true })}
              </p>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={jumpToToday}
                className="h-7 rounded-md border border-zinc-200 dark:border-zinc-700/80 bg-white dark:bg-zinc-900 px-2.5 text-[11px] font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer"
              >
                Today
              </button>
              <button
                type="button"
                onClick={goPrevMonth}
                aria-label="Previous month"
                className="h-7 w-7 rounded-md flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-100 transition cursor-pointer"
              >
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
                </svg>
              </button>
              <button
                type="button"
                onClick={goNextMonth}
                aria-label="Next month"
                className="h-7 w-7 rounded-md flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-100 transition cursor-pointer"
              >
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                </svg>
              </button>
            </div>
          </div>

          {/* Weekday Labels */}
          <div className="grid grid-cols-7 text-center text-[11px] font-medium text-zinc-400 dark:text-zinc-500 pb-2 mb-1 border-b border-zinc-200/70 dark:border-zinc-800/80">
            {WEEKDAYS.map((d) => (
              <span key={d}>{d}</span>
            ))}
          </div>

          {/* Calendar Grid */}
          <div className="grid grid-cols-7 gap-y-1 text-center">
            {monthCells.map((cell) => {
              const isToday = cell.dateKey === effectiveTodayKey;
              const isSelected = cell.dateKey === selectedDateKey;
              const dayNotes = notesByDate.get(cell.dateKey) || [];
              const hasNotes = dayNotes.length > 0;
              const hasBirthdays =
                getBirthdaysOnDateKey(combinedUsers, cell.dateKey).length > 0;

              let cellStyle = cell.inCurrentMonth
                ? "text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-800/80"
                : "text-zinc-400/70 dark:text-zinc-600 hover:bg-zinc-200/40 dark:hover:bg-zinc-800/40";

              if (hasBirthdays && isSelected) {
                cellStyle =
                  "bg-sky-600 text-white font-semibold shadow-xs";
              } else if (hasBirthdays) {
                cellStyle =
                  "bg-sky-500/15 dark:bg-sky-500/20 text-sky-700 dark:text-sky-300 font-semibold ring-1 ring-inset ring-sky-500/40 hover:bg-sky-500/25";
              } else if (isToday && isSelected) {
                cellStyle =
                  "bg-[#008069] text-white font-semibold shadow-xs";
              } else if (isSelected) {
                cellStyle =
                  "bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 font-semibold";
              } else if (isToday) {
                cellStyle =
                  "bg-[#008069]/10 dark:bg-teal-500/15 text-[#008069] dark:text-teal-300 font-semibold ring-1 ring-inset ring-[#008069]/40 dark:ring-teal-500/40";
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
                  className="relative flex flex-col items-center justify-center py-0.5 cursor-pointer"
                >
                  <span
                    className={`h-9 w-9 rounded-lg flex items-center justify-center text-[13px] tabular-nums transition-colors ${cellStyle}`}
                  >
                    {cell.day}
                  </span>
                  <span className="mt-0.5 flex items-center gap-1 h-1">
                    {hasBirthdays && (
                      <span className="h-1 w-1 rounded-full bg-sky-500" title="Birthday" />
                    )}
                    {hasNotes && (
                      <span className="h-1 w-1 rounded-full bg-zinc-400 dark:bg-zinc-400" title="Note" />
                    )}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Quiet Legend */}
          <div className="mt-auto pt-4 flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400 border-t border-zinc-200/70 dark:border-zinc-800/80">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-sky-500" />
              Birthday
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-zinc-400" />
              Notes
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#008069] dark:bg-teal-400" />
              Today
            </span>
          </div>
        </div>

        {/* Right Workspace: Selected Date Details & Private Notes */}
        <div className="flex-1 min-w-0 flex flex-col bg-white dark:bg-[#111317]">
          {/* Header */}
          <div className="px-6 pt-5 pb-4 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                <span>{isSelectedToday ? "My Day" : "Selected Date"}</span>
                <span className="text-zinc-300 dark:text-zinc-700">·</span>
                <span className="inline-flex items-center gap-1">
                  <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M16 11V7a4 4 0 00-8 0v4M5 11h14v9H5v-9z" />
                  </svg>
                  Private to you
                </span>
              </div>
              <h3 className="mt-0.5 text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 truncate">
                {notesScope === "all"
                  ? "All Saved Notes"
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
                className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 dark:bg-zinc-100 hover:opacity-90 text-white dark:text-zinc-950 px-3 py-1.5 text-xs font-medium transition cursor-pointer"
              >
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 5v14M5 12h14" />
                </svg>
                <span>New note</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close calendar"
                className="h-8 w-8 rounded-lg flex items-center justify-center text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 hover:text-zinc-800 dark:hover:text-zinc-100 transition cursor-pointer"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          </div>

          {/* Clean Underline Tabs */}
          <div className="px-6 border-b border-zinc-200/80 dark:border-zinc-800/90 flex items-center gap-6">
            {[
              { id: "date", label: "Selected Date", count: selectedNotes.length },
              { id: "all", label: "All Notes", count: allSortedNotes.length },
            ].map((tab) => {
              const active = notesScope === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setNotesScope(tab.id)}
                  className={`relative pb-2.5 text-xs font-medium inline-flex items-center gap-1.5 transition cursor-pointer ${
                    active
                      ? "text-zinc-900 dark:text-zinc-100 border-b-2 border-zinc-900 dark:border-zinc-100 -mb-px"
                      : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200"
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] tabular-nums ${
                      active
                        ? "bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200"
                        : "text-zinc-400 dark:text-zinc-500"
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto p-6 space-y-5">
            {/* Inline Note Composer */}
            {isComposerOpen && (
              <form
                onSubmit={handleSubmitNote}
                className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#16181d] p-4 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    New note · {formatHumanDate(selectedDateKey, { shortWeekday: true })}
                  </span>
                  <button
                    type="button"
                    onClick={() => setNoteImportant((prev) => !prev)}
                    className={`inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer transition ${
                      noteImportant
                        ? "text-amber-500"
                        : "text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                    }`}
                  >
                    <svg
                      className="w-3.5 h-3.5"
                      fill={noteImportant ? "currentColor" : "none"}
                      stroke="currentColor"
                      strokeWidth="1.8"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M11.48 3.5a.56.56 0 011.04 0l2.125 5.111a.56.56 0 00.475.345l5.518.442c.499.04.701.663.321.988l-4.204 3.602a.56.56 0 00-.182.557l1.285 5.385a.56.56 0 01-.84.61l-4.725-2.885a.56.56 0 00-.586 0L6.982 20.54a.56.56 0 01-.84-.61l1.285-5.386a.56.56 0 00-.182-.557l-4.204-3.602a.56.56 0 01.321-.988l5.518-.442a.56.56 0 00.475-.345L11.48 3.5z"
                      />
                    </svg>
                    <span>{noteImportant ? "Priority" : "Mark priority"}</span>
                  </button>
                </div>

                {errorMsg && (
                  <p className="text-xs text-rose-500">{errorMsg}</p>
                )}

                <input
                  type="text"
                  value={noteTitle}
                  onChange={(e) => setNoteTitle(e.target.value)}
                  placeholder="Title"
                  className="w-full h-9 rounded-lg border border-zinc-200 dark:border-zinc-700/80 bg-white dark:bg-[#111317] px-3 text-sm outline-none focus:border-zinc-400 dark:focus:border-zinc-500 placeholder:text-zinc-400"
                  autoFocus
                />

                <textarea
                  rows={2}
                  value={noteContent}
                  onChange={(e) => setNoteContent(e.target.value)}
                  placeholder="Details or reminder note (optional)..."
                  className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700/80 bg-white dark:bg-[#111317] p-3 text-xs outline-none focus:border-zinc-400 dark:focus:border-zinc-500 resize-none placeholder:text-zinc-400"
                />

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <label className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6l4 2m6-2a10 10 0 11-20 0 10 10 0 0120 0z" />
                    </svg>
                    <span>Reminder</span>
                    <input
                      type="time"
                      value={noteTime}
                      onChange={(e) => setNoteTime(e.target.value)}
                      className="h-8 rounded-lg border border-zinc-200 dark:border-zinc-700/80 bg-white dark:bg-[#111317] px-2 text-xs outline-none focus:border-zinc-400 dark:focus:border-zinc-500"
                    />
                  </label>
                  <div className="flex items-center gap-2 ml-auto">
                    <button
                      type="button"
                      onClick={() => setIsComposerOpen(false)}
                      className="rounded-lg px-3 py-1.5 text-xs font-medium text-zinc-500 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 transition cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={isSaving || !noteTitle.trim()}
                      className="rounded-lg bg-[#008069] hover:bg-[#006d59] text-white px-3.5 py-1.5 text-xs font-medium disabled:opacity-45 transition cursor-pointer"
                    >
                      {isSaving ? "Saving..." : "Save note"}
                    </button>
                  </div>
                </div>
              </form>
            )}

            {/* Birthdays Section (Clean Blue Accent) */}
            {notesScope === "date" && selectedBirthdays.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-sky-600 dark:text-sky-400">
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4m0-8a2 2 0 012 2c0 1.1-.9 2-2 2s-2-.9-2-2a2 2 0 012-2zM5 14h14a2 2 0 012 2v4H3v-4a2 2 0 012-2zm1-4h12v4H6v-4z" />
                  </svg>
                  <span>Birthdays ({selectedBirthdays.length})</span>
                </div>

                {selectedBirthdays.map((bUser) => {
                  const isSelf = bUser.id === currentUser?.id;
                  return (
                    <div
                      key={bUser.id}
                      className="rounded-xl border border-sky-500/20 bg-sky-500/[0.06] dark:bg-sky-500/[0.08] px-3.5 py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <AvatarBadge
                          src={bUser.avatarUrl}
                          name={bUser.displayName}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100 truncate">
                            {bUser.displayName} {isSelf ? "(You)" : ""}
                          </p>
                          <p className="text-xs text-sky-600 dark:text-sky-300/90">
                            {isSelf
                              ? "Birthday today"
                              : "Celebrating their birthday today"}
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
                          className="shrink-0 rounded-lg border border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/20 text-sky-700 dark:text-sky-300 px-3 py-1.5 text-xs font-medium transition cursor-pointer"
                        >
                          Send wish
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Notes List */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                  Private Notes ({visibleNotes.length})
                </p>
              </div>

              {visibleNotes.length === 0 ? (
                <div className="rounded-xl border border-dashed border-zinc-200 dark:border-zinc-800 px-6 py-8 text-center">
                  <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                    No notes {notesScope === "all" ? "saved yet" : isSelectedToday ? "for today" : "for this date"}
                  </p>
                  <p className="mt-1 text-xs text-zinc-400 dark:text-zinc-500">
                    Add a personal reminder with a date and time. Only you can see your notes.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {visibleNotes.map((note) => (
                    <div
                      key={note.id}
                      className="group rounded-xl border border-zinc-200/80 dark:border-zinc-800/90 bg-white dark:bg-[#16181d] hover:border-zinc-300 dark:hover:border-zinc-700 px-3.5 py-3 flex items-start gap-3 transition"
                    >
                      <button
                        type="button"
                        onClick={() => onToggleNoteComplete(note)}
                        aria-label={note.isCompleted ? "Mark incomplete" : "Mark completed"}
                        className={`mt-0.5 h-[18px] w-[18px] rounded-full border flex items-center justify-center shrink-0 transition cursor-pointer ${
                          note.isCompleted
                            ? "bg-[#008069] border-[#008069] text-white"
                            : "border-zinc-300 dark:border-zinc-600 hover:border-[#008069] dark:hover:border-teal-400"
                        }`}
                      >
                        {note.isCompleted && (
                          <svg className="w-2.5 h-2.5" fill="none" stroke="currentColor" strokeWidth="3" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                          </svg>
                        )}
                      </button>

                      <div
                        className={`min-w-0 flex-1 ${notesScope === "all" ? "cursor-pointer" : ""}`}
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
                          className={`text-[13.5px] font-medium leading-snug ${
                            note.isCompleted
                              ? "line-through text-zinc-400 dark:text-zinc-500"
                              : "text-zinc-900 dark:text-zinc-100"
                          }`}
                        >
                          {note.title}
                        </p>
                        {note.content && (
                          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400 whitespace-pre-wrap leading-relaxed">
                            {note.content}
                          </p>
                        )}
                        <div className="mt-1.5 flex items-center gap-2 text-[11px] text-zinc-400 dark:text-zinc-500 tabular-nums">
                          <span
                            className={
                              note.noteDate === effectiveTodayKey
                                ? "text-[#008069] dark:text-teal-400 font-medium"
                                : ""
                            }
                          >
                            {note.noteDate === effectiveTodayKey
                              ? "Today"
                              : formatHumanDate(note.noteDate, { shortWeekday: true })}
                          </span>
                          {note.timeLabel && (
                            <>
                              <span>·</span>
                              <span className="inline-flex items-center gap-1">
                                <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6l4 2m6-2a10 10 0 11-20 0 10 10 0 0120 0z" />
                                </svg>
                                {note.timeLabel}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => onToggleNoteImportant(note)}
                          aria-label="Toggle priority"
                          className={`h-7 w-7 rounded-md flex items-center justify-center transition cursor-pointer ${
                            note.isImportant
                              ? "text-amber-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                              : "text-zinc-400 opacity-70 hover:opacity-100 hover:text-amber-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                          }`}
                        >
                          <svg
                            className="w-3.5 h-3.5"
                            fill={note.isImportant ? "currentColor" : "none"}
                            stroke="currentColor"
                            strokeWidth="1.8"
                            viewBox="0 0 24 24"
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              d="M11.48 3.5a.56.56 0 011.04 0l2.125 5.111a.56.56 0 00.475.345l5.518.442c.499.04.701.663.321.988l-4.204 3.602a.56.56 0 00-.182.557l1.285 5.385a.56.56 0 01-.84.61l-4.725-2.885a.56.56 0 00-.586 0L6.982 20.54a.56.56 0 01-.84-.61l1.285-5.386a.56.56 0 00-.182-.557l-4.204-3.602a.56.56 0 01.321-.988l5.518-.442a.56.56 0 00.475-.345L11.48 3.5z"
                            />
                          </svg>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteNote(note)}
                          aria-label="Delete note"
                          className="h-7 w-7 rounded-md flex items-center justify-center text-zinc-400 opacity-70 hover:opacity-100 hover:text-rose-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer"
                        >
                          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6M9 7V4a1 1 0 011-1h4a1 1 0 011 1v3m-9 0h10" />
                          </svg>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Overdue Pending Notes */}
            {notesScope === "date" && overdueNotes.length > 0 && (
              <div className="pt-3 space-y-2 border-t border-zinc-200/80 dark:border-zinc-800/80">
                <p className="text-[11px] font-medium uppercase tracking-wider text-rose-500">
                  Overdue ({overdueNotes.length})
                </p>
                {overdueNotes.map((note) => (
                  <div
                    key={`overdue-${note.id}`}
                    className="rounded-xl border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#16181d] px-3.5 py-2.5 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <button
                        type="button"
                        onClick={() => onToggleNoteComplete(note)}
                        className="h-4 w-4 rounded-full border border-zinc-300 dark:border-zinc-600 hover:border-[#008069] shrink-0 cursor-pointer transition"
                        aria-label="Complete note"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-zinc-800 dark:text-zinc-200 truncate">
                          {note.title}
                        </p>
                        <p className="text-[11px] text-rose-500/90 tabular-nums">
                          {formatHumanDate(note.noteDate, { shortWeekday: true })}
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
                      className="text-[11px] font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 shrink-0 cursor-pointer"
                    >
                      Open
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
