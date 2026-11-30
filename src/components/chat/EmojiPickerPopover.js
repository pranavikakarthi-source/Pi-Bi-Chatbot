"use client";

import { useMemo, useRef, useState } from "react";

const EMOJI_CATEGORIES = [
  {
    id: "recent",
    label: "Recent",
    items: [],
  },
  {
    id: "smileys",
    label: "Smileys & People",
    items: [
      { e: "😀", k: "grin happy smile" },
      { e: "😃", k: "smile happy joy" },
      { e: "😄", k: "happy laugh smile" },
      { e: "😁", k: "grin teeth happy" },
      { e: "😆", k: "laughing haha lol" },
      { e: "🥹", k: "holding back tears proud touched" },
      { e: "😅", k: "sweat smile relief" },
      { e: "😂", k: "joy tears laugh lol" },
      { e: "🤣", k: "rofl laugh floor" },
      { e: "🥲", k: "smiling tear happy sad" },
      { e: "😊", k: "blush warm smile" },
      { e: "😇", k: "angel halo innocent" },
      { e: "🙂", k: "slightly smiling" },
      { e: "🙃", k: "upside down silly" },
      { e: "😉", k: "wink flirt" },
      { e: "😌", k: "relieved calm" },
      { e: "😍", k: "heart eyes love" },
      { e: "🥰", k: "love hearts adore" },
      { e: "😘", k: "kiss heart" },
      { e: "😗", k: "kiss" },
      { e: "😙", k: "kiss smile" },
      { e: "😚", k: "kiss blush" },
      { e: "😋", k: "yum tasty delicious" },
      { e: "😛", k: "tongue playful" },
      { e: "😝", k: "squint tongue playful" },
      { e: "😜", k: "wink tongue crazy" },
      { e: "🤪", k: "zany goofy" },
      { e: "🤨", k: "raised eyebrow doubt" },
      { e: "🧐", k: "monocle inspect" },
      { e: "🤓", k: "nerd glasses smart" },
      { e: "😎", k: "sunglasses cool swag" },
      { e: "🥸", k: "disguise glasses" },
      { e: "🤩", k: "star struck amazed" },
      { e: "🥳", k: "party celebrate birthday" },
      { e: "😏", k: "smirk" },
      { e: "😒", k: "unamused bored" },
      { e: "😞", k: "disappointed sad" },
      { e: "😔", k: "pensive sad" },
      { e: "😟", k: "worried" },
      { e: "😕", k: "confused" },
      { e: "🙁", k: "frown sad" },
      { e: "😣", k: "persevere struggle" },
      { e: "😖", k: "confounded" },
      { e: "😫", k: "tired exhausted" },
      { e: "😩", k: "weary" },
      { e: "🥺", k: "pleading puppy eyes" },
      { e: "😢", k: "cry tear sad" },
      { e: "😭", k: "sob crying loud" },
      { e: "😤", k: "triumph huff" },
      { e: "😠", k: "angry mad" },
      { e: "😡", k: "rage furious" },
      { e: "🤯", k: "mind blown" },
      { e: "😳", k: "flushed shy" },
      { e: "🥵", k: "hot heat" },
      { e: "🥶", k: "cold freeze" },
      { e: "😱", k: "scream shock" },
      { e: "🤗", k: "hug warm" },
      { e: "🤔", k: "thinking hmm" },
      { e: "🤭", k: "giggle oops" },
      { e: "🤫", k: "shush quiet" },
      { e: "😴", k: "sleep zzz tired" },
      { e: "🤒", k: "sick fever" },
      { e: "🙏", k: "please thank you namaste pray" },
      { e: "🤝", k: "handshake deal agree" },
      { e: "👍", k: "thumbs up ok like yes" },
      { e: "👎", k: "thumbs down no dislike" },
      { e: "👏", k: "clap applause congrats" },
      { e: "🙌", k: "hands celebration hooray" },
      { e: "👌", k: "ok perfect nice" },
      { e: "✌️", k: "peace victory" },
      { e: "🤞", k: "fingers crossed luck" },
      { e: "🫶", k: "heart hands love" },
      { e: "👋", k: "wave hi hello bye" },
      { e: "💪", k: "strong muscle gym" },
    ],
  },
  {
    id: "animals",
    label: "Animals & Nature",
    items: [
      { e: "🐶", k: "dog puppy" },
      { e: "🐱", k: "cat kitty" },
      { e: "🦁", k: "lion" },
      { e: "🐯", k: "tiger" },
      { e: "🐼", k: "panda" },
      { e: "🦋", k: "butterfly" },
      { e: "🌸", k: "flower cherry blossom" },
      { e: "🌹", k: "rose flower love" },
      { e: "🌻", k: "sunflower" },
      { e: "🌿", k: "leaf plant" },
      { e: "🌈", k: "rainbow" },
      { e: "☀️", k: "sun sunny" },
      { e: "🌙", k: "moon night" },
      { e: "⭐", k: "star" },
      { e: "💫", k: "dizzy star sparkle" },
      { e: "🔥", k: "fire lit hot" },
      { e: "❄️", k: "snow cold" },
      { e: "🌊", k: "wave ocean water" },
    ],
  },
  {
    id: "food",
    label: "Food & Drink",
    items: [
      { e: "☕", k: "coffee tea chai" },
      { e: "🍵", k: "tea cup" },
      { e: "🍕", k: "pizza food" },
      { e: "🍔", k: "burger" },
      { e: "🍟", k: "fries" },
      { e: "🍗", k: "chicken food" },
      { e: "🍜", k: "noodles" },
      { e: "🍛", k: "curry rice" },
      { e: "🍩", k: "donut sweet" },
      { e: "🍰", k: "cake birthday" },
      { e: "🍫", k: "chocolate" },
      { e: "🍦", k: "ice cream" },
      { e: "🍎", k: "apple fruit" },
      { e: "🥭", k: "mango fruit" },
      { e: "🍉", k: "watermelon" },
      { e: "🥤", k: "juice drink" },
      { e: "🥂", k: "cheers toast" },
    ],
  },
  {
    id: "activity",
    label: "Activity",
    items: [
      { e: "⚽", k: "football soccer" },
      { e: "🏏", k: "cricket" },
      { e: "🏀", k: "basketball" },
      { e: "🎮", k: "game gaming controller" },
      { e: "🎵", k: "music song" },
      { e: "🎧", k: "headphones music" },
      { e: "🎬", k: "movie cinema" },
      { e: "🎨", k: "art paint" },
      { e: "🏆", k: "trophy win winner" },
      { e: "🎯", k: "target goal" },
      { e: "🎉", k: "party popper congrats" },
      { e: "🎁", k: "gift present" },
    ],
  },
  {
    id: "travel",
    label: "Travel & Places",
    items: [
      { e: "🚗", k: "car drive" },
      { e: "🏍️", k: "bike motorcycle" },
      { e: "🚆", k: "train" },
      { e: "✈️", k: "plane flight travel" },
      { e: "🚀", k: "rocket launch" },
      { e: "🏠", k: "home house" },
      { e: "🏢", k: "office work" },
      { e: "🏖️", k: "beach holiday" },
      { e: "⛰️", k: "mountain" },
    ],
  },
  {
    id: "objects",
    label: "Objects",
    items: [
      { e: "💡", k: "idea bulb light" },
      { e: "📱", k: "phone mobile" },
      { e: "💻", k: "laptop computer code" },
      { e: "📷", k: "camera photo" },
      { e: "⏰", k: "alarm clock time" },
      { e: "📅", k: "calendar date" },
      { e: "📌", k: "pin" },
      { e: "📝", k: "note memo" },
      { e: "🔒", k: "lock secure" },
      { e: "🔑", k: "key" },
      { e: "💰", k: "money cash" },
    ],
  },
  {
    id: "symbols",
    label: "Symbols",
    items: [
      { e: "❤️", k: "red heart love" },
      { e: "🧡", k: "orange heart" },
      { e: "💛", k: "yellow heart" },
      { e: "💚", k: "green heart" },
      { e: "💙", k: "blue heart" },
      { e: "💜", k: "purple heart" },
      { e: "🖤", k: "black heart" },
      { e: "🤍", k: "white heart" },
      { e: "💔", k: "broken heart" },
      { e: "💯", k: "100 percent" },
      { e: "✅", k: "check done ok" },
      { e: "❌", k: "cross no wrong" },
      { e: "❗", k: "exclamation important" },
      { e: "❓", k: "question" },
      { e: "✨", k: "sparkles shine" },
      { e: "⚡", k: "lightning fast" },
    ],
  },
  {
    id: "flags",
    label: "Flags",
    items: [
      { e: "🇮🇳", k: "india flag in" },
      { e: "🇺🇸", k: "usa flag us" },
      { e: "🇬🇧", k: "uk flag" },
      { e: "🇨🇦", k: "canada flag" },
      { e: "🇦🇺", k: "australia flag" },
      { e: "🇯🇵", k: "japan flag" },
      { e: "🇩🇪", k: "germany flag" },
      { e: "🇫🇷", k: "france flag" },
      { e: "🇦🇪", k: "uae dubai flag" },
      { e: "🇸🇬", k: "singapore flag" },
    ],
  },
];

function CategoryIcon({ id }) {
  switch (id) {
    case "recent":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" className="h-4 w-4">
          <circle cx="12" cy="12" r="9" />
          <polyline points="12 7 12 12 15 14" />
        </svg>
      );
    case "smileys":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" className="h-4 w-4">
          <circle cx="12" cy="12" r="9" />
          <path d="M8 14s1.5 2 4 2 4-2 4-2" />
          <line x1="9" y1="9" x2="9.01" y2="9" />
          <line x1="15" y1="9" x2="15.01" y2="9" />
        </svg>
      );
    case "animals":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" className="h-4 w-4">
          <path d="M12 20c4.5 0 7-3 7-7 0-5-7-9-7-9s-7 4-7 9c0 4 2.5 7 7 7Z" />
        </svg>
      );
    case "food":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" className="h-4 w-4">
          <path d="M17 8h1a4 4 0 1 1 0 8h-1" />
          <path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z" />
        </svg>
      );
    case "activity":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" className="h-4 w-4">
          <circle cx="12" cy="12" r="9" />
          <path d="M3.6 9h16.8" />
          <path d="M3.6 15h16.8" />
        </svg>
      );
    case "travel":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" className="h-4 w-4">
          <path d="M5 17h14v-5l-2-5H7l-2 5Z" />
          <circle cx="7.5" cy="17" r="1.5" />
          <circle cx="16.5" cy="17" r="1.5" />
        </svg>
      );
    case "objects":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" className="h-4 w-4">
          <path d="M9 18h6" />
          <path d="M10 22h4" />
          <path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.3h6c0-1 .4-1.8 1-2.3A7 7 0 0 0 12 2Z" />
        </svg>
      );
    case "symbols":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" className="h-4 w-4">
          <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.6l-1-1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8Z" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" className="h-4 w-4">
          <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
          <line x1="4" y1="22" x2="4" y2="15" />
        </svg>
      );
  }
}

const DEFAULT_RECENT = ["😂", "💫", "❤️", "🤝", "🥲", "😜"];

export default function EmojiPickerPopover({
  isOpen,
  recentEmojis = [],
  onSelectEmoji,
}) {
  const [activeCategory, setActiveCategory] = useState("smileys");
  const [query, setQuery] = useState("");
  const scrollRef = useRef(null);
  const sectionRefs = useRef({});

  const recentList = recentEmojis.length > 0 ? recentEmojis : DEFAULT_RECENT;

  const filteredSections = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return [
        {
          id: "recent",
          label: "Recent",
          items: recentList.map((e) => ({ e, k: "" })),
        },
        ...EMOJI_CATEGORIES.filter((c) => c.id !== "recent"),
      ];
    }

    const matches = EMOJI_CATEGORIES.filter((c) => c.id !== "recent")
      .map((cat) => ({
        ...cat,
        items: cat.items.filter(
          (item) => item.k.includes(q) || item.e.includes(q)
        ),
      }))
      .filter((cat) => cat.items.length > 0);

    return matches;
  }, [query, recentList]);

  if (!isOpen) return null;

  function jumpToCategory(categoryId) {
    setActiveCategory(categoryId);
    setQuery("");
    const targetEl = sectionRefs.current[categoryId];
    if (targetEl && scrollRef.current) {
      scrollRef.current.scrollTo({
        top: targetEl.offsetTop - 4,
        behavior: "smooth",
      });
    }
  }

  return (
    <div
      data-emoji-picker
      className="mb-2.5 w-full max-w-[380px] rounded-2xl border border-neutral-200 dark:border-neutral-700/80 bg-white dark:bg-[#1f272b] shadow-2xl overflow-hidden"
    >
      {/* Top Category Strip matching WhatsApp */}
      <div className="flex items-center justify-between border-b border-neutral-200 dark:border-neutral-700/70 px-2 pt-1.5">
        {EMOJI_CATEGORIES.map((cat) => {
          const active = activeCategory === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => jumpToCategory(cat.id)}
              title={cat.label}
              aria-label={cat.label}
              className={`relative flex-1 flex items-center justify-center py-2 transition cursor-pointer ${
                active
                  ? "text-emerald-600 dark:text-[#25d366]"
                  : "text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
              }`}
            >
              <CategoryIcon id={cat.id} />
              {active && (
                <span className="absolute inset-x-1 bottom-0 h-[2.5px] rounded-full bg-emerald-600 dark:bg-[#25d366]" />
              )}
            </button>
          );
        })}
      </div>

      {/* Search Emoji Bar */}
      <div className="p-2.5 pb-2">
        <div className="flex items-center gap-2 h-9 rounded-full border-2 border-emerald-600 dark:border-[#25d366] bg-neutral-50 dark:bg-[#111b21] px-3">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            className="h-3.5 w-3.5 text-neutral-400 shrink-0"
          >
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.3-4.3" />
          </svg>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search emoji"
            className="w-full bg-transparent text-xs text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="text-[11px] text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200 cursor-pointer"
              aria-label="Clear emoji search"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Emoji Grid */}
      <div
        ref={scrollRef}
        className="max-h-[245px] overflow-y-auto px-3 pb-3 space-y-3"
      >
        {filteredSections.length === 0 ? (
          <p className="py-8 text-center text-xs text-neutral-400">
            No emoji found
          </p>
        ) : (
          filteredSections.map((section) => (
            <div
              key={section.id}
              ref={(el) => {
                if (el) sectionRefs.current[section.id] = el;
              }}
            >
              <p className="mb-1.5 text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                {section.label}
              </p>
              <div className="grid grid-cols-9 gap-1">
                {section.items.map((item, idx) => (
                  <button
                    key={`${section.id}-${item.e}-${idx}`}
                    type="button"
                    onClick={() => onSelectEmoji(item.e)}
                    className="h-8 w-8 rounded-lg flex items-center justify-center text-[20px] hover:bg-neutral-100 dark:hover:bg-white/10 transition cursor-pointer select-none"
                  >
                    {item.e}
                  </button>
                ))}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
