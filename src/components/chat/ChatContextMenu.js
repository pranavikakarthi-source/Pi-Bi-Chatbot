"use client";

import { useEffect, useState } from "react";
import { computeMuteUntil, isConversationMuted } from "@/lib/chat/realtime";

const MUTE_OPTIONS = [
  { label: "8 hours", ms: 8 * 60 * 60 * 1000 },
  { label: "1 week", ms: 7 * 24 * 60 * 60 * 1000 },
  { label: "Always", ms: 100 * 365 * 24 * 60 * 60 * 1000 },
];

export default function ChatContextMenu({
  menuState,
  preference,
  onClose,
  onTogglePin,
  onToggleUnread,
  onToggleFavourite,
  onSetMuteUntil,
}) {
  const [showMuteSubmenu, setShowMuteSubmenu] = useState(false);

  useEffect(() => {
    if (!menuState) return;
    const handleKeyDown = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [menuState, onClose]);

  if (!menuState?.conversation) return null;

  const isPinned = Boolean(preference?.isPinned);
  const isFavourite = Boolean(preference?.isFavourite);
  const isUnread = Boolean(preference?.isUnread);
  const isMuted = isConversationMuted(preference);

  // Clamp coordinates so the menu stays inside the viewport cleanly
  const viewportW = typeof window !== "undefined" ? window.innerWidth : 1280;
  const viewportH = typeof window !== "undefined" ? window.innerHeight : 720;
  const menuW = 224;
  const menuH = 196;
  const left = Math.min(Math.max(8, menuState.x), Math.max(8, viewportW - menuW - 12));
  const top = Math.min(Math.max(8, menuState.y), Math.max(8, viewportH - menuH - 12));
  const submenuLeft = left + menuW + 150 <= viewportW;

  const handleMuteSelect = (ms) => {
    const until = computeMuteUntil(ms);
    onSetMuteUntil(menuState.conversation.id, until);
    setShowMuteSubmenu(false);
    onClose();
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50"
        onClick={() => {
          setShowMuteSubmenu(false);
          onClose();
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setShowMuteSubmenu(false);
          onClose();
        }}
      />
      <div
        role="menu"
        aria-label={`Chat options for ${menuState.conversation.title || "conversation"}`}
        style={{ left: `${left}px`, top: `${top}px` }}
        className="fixed z-50 w-56 rounded-xl bg-white dark:bg-[#233138] border border-neutral-200 dark:border-neutral-700/80 shadow-2xl py-1.5 text-sm text-neutral-800 dark:text-neutral-100 select-none"
      >
        {/* Mute notifications / Unmute notifications */}
        <div
          className="relative"
          onMouseEnter={() => {
            if (!isMuted) setShowMuteSubmenu(true);
          }}
          onMouseLeave={() => setShowMuteSubmenu(false)}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              if (isMuted) {
                onSetMuteUntil(menuState.conversation.id, null);
                setShowMuteSubmenu(false);
                onClose();
              } else {
                setShowMuteSubmenu((prev) => !prev);
              }
            }}
            className="w-full px-3.5 py-2 flex items-center justify-between gap-3 hover:bg-neutral-100 dark:hover:bg-[#182229] transition text-left cursor-pointer"
          >
            <span className="flex items-center gap-3">
              <svg
                className="w-4 h-4 text-neutral-500 dark:text-neutral-300 shrink-0"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                viewBox="0 0 24 24"
              >
                {isMuted ? (
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"
                  />
                ) : (
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M9.143 17.082A24.248 24.248 0 003.844 17c1.43-.724 2.405-2.063 2.405-3.6V11a6 6 0 01.737-2.885M15 17v1a3 3 0 11-6 0v-1m6 0H9m8.75-3.6V11a6 6 0 00-8.11-5.61M3 3l18 18"
                  />
                )}
              </svg>
              <span>{isMuted ? "Unmute notifications" : "Mute notifications"}</span>
            </span>
            {!isMuted && (
              <svg className="w-3.5 h-3.5 text-neutral-400" fill="currentColor" viewBox="0 0 20 20">
                <path
                  fillRule="evenodd"
                  d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z"
                  clipRule="evenodd"
                />
              </svg>
            )}
          </button>

          {!isMuted && showMuteSubmenu && (
            <div
              className={`absolute top-0 w-36 rounded-xl bg-white dark:bg-[#233138] border border-neutral-200 dark:border-neutral-700/80 shadow-xl py-1 ${
                submenuLeft ? "left-full ml-1" : "right-full mr-1"
              }`}
            >
              {MUTE_OPTIONS.map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  onClick={() => handleMuteSelect(opt.ms)}
                  className="w-full px-3.5 py-2 text-left text-xs font-medium hover:bg-neutral-100 dark:hover:bg-[#182229] transition cursor-pointer"
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Pin chat / Unpin chat */}
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onTogglePin(menuState.conversation.id);
            onClose();
          }}
          className="w-full px-3.5 py-2 flex items-center gap-3 hover:bg-neutral-100 dark:hover:bg-[#182229] transition text-left cursor-pointer"
        >
          <svg
            className="w-4 h-4 text-neutral-500 dark:text-neutral-300 shrink-0"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13"
            />
          </svg>
          <span>{isPinned ? "Unpin chat" : "Pin chat"}</span>
        </button>

        {/* Mark as unread / Mark as read */}
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onToggleUnread(menuState.conversation.id);
            onClose();
          }}
          className="w-full px-3.5 py-2 flex items-center gap-3 hover:bg-neutral-100 dark:hover:bg-[#182229] transition text-left cursor-pointer"
        >
          <svg
            className="w-4 h-4 text-neutral-500 dark:text-neutral-300 shrink-0"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M7 8h10M7 12h6m5 8l-4-4H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v12a2 2 0 01-2 2z"
            />
            {!isUnread && <circle cx="19" cy="5" r="2.2" fill="currentColor" stroke="none" />}
          </svg>
          <span>{isUnread ? "Mark as read" : "Mark as unread"}</span>
        </button>

        {/* Add to favourites / Remove from favourites */}
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onToggleFavourite(menuState.conversation.id);
            onClose();
          }}
          className="w-full px-3.5 py-2 flex items-center gap-3 hover:bg-neutral-100 dark:hover:bg-[#182229] transition text-left cursor-pointer"
        >
          <svg
            className={`w-4 h-4 shrink-0 ${
              isFavourite ? "text-rose-500 fill-rose-500" : "text-neutral-500 dark:text-neutral-300"
            }`}
            fill={isFavourite ? "currentColor" : "none"}
            stroke="currentColor"
            strokeWidth="1.9"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z"
            />
          </svg>
          <span>{isFavourite ? "Remove from favourites" : "Add to favourites"}</span>
        </button>
      </div>
    </>
  );
}
