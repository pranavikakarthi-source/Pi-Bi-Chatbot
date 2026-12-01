"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import {
  broadcastToRecipients,
  countUnreadConversations,
  dedupeDirectConversations,
  dedupeUsersByIdentity,
  extractRecipientIds,
  filterConversationsWithPreferences,
  filterUserCallLogs,
  formatBirthdayWishMessage,
  getBirthdayUsersToday,
  getDueCalendarNotes,
  getLocalDateKey,
  getUserEventsChannelName,
  isBirthdayToday,
  isCallParticipant,
  isConversationMember,
  isConversationMuted,
  isMessageDeletedForUser,
} from "@/lib/chat/realtime";
import CalendarNotesModal from "./CalendarNotesModal";
import ChatContextMenu from "./ChatContextMenu";
import DeleteMessageModal from "./DeleteMessageModal";
import EmojiPickerPopover from "./EmojiPickerPopover";
import {
  isElectronRuntime,
  playNotificationChime,
  registerServiceWorkerAndSubscribe,
  showBrowserDesktopNotification,
} from "@/lib/notifications/browser";
import { useTheme } from "@/components/theme/ThemeProvider";
import SignOutButton from "@/components/auth/SignOutButton";
import {
  resolveWallpaperConfig,
  WALLPAPER_STORAGE_KEY,
} from "@/lib/chat/wallpapers";
import {
  acquireCallMedia,
  acquireScreenShareStream,
  formatCallDuration,
  getRtcConfiguration,
  startRingtone,
  stopMediaStream,
} from "@/lib/calling/webrtc";
import AvatarBadge from "./AvatarBadge";
import CallOverlay from "./CallOverlay";
import ChatAttachmentMenu from "./ChatAttachmentMenu";
import ChatInfoDrawer from "./ChatInfoDrawer";
import {
  ConversationListSkeleton,
  MessagesTimelineSkeleton,
} from "./ChatSkeletons";
import MessageBubble from "./MessageBubble";
import NewGroupModal from "./NewGroupModal";
import NotificationToast from "./NotificationToast";
import { ThemeModal, WallpaperModal } from "./ThemeWallpaperModals";

const NOTIF_PERMISSION_EVENT = "chatbot-notif-perm-change";
const WALLPAPER_CHANGE_EVENT = "chatbot-wallpaper-change";

function subscribeWallpaper(callback) {
  window.addEventListener("storage", callback);
  window.addEventListener(WALLPAPER_CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(WALLPAPER_CHANGE_EVENT, callback);
  };
}

function getWallpaperSnapshot() {
  try {
    return (
      window.localStorage.getItem(WALLPAPER_STORAGE_KEY) || "default-doodle"
    );
  } catch {
    return "default-doodle";
  }
}

function getServerWallpaperSnapshot() {
  return "default-doodle";
}

function subscribeNotifPermission(callback) {
  window.addEventListener(NOTIF_PERMISSION_EVENT, callback);
  return () => window.removeEventListener(NOTIF_PERMISSION_EVENT, callback);
}

function getNotifPermissionSnapshot() {
  if (typeof window === "undefined") return "default";
  if (isElectronRuntime()) return "granted";
  if (!("Notification" in window)) {
    return "unsupported";
  }
  return Notification.permission;
}

function getServerNotifPermission() {
  return "default";
}

function formatRelativeTime(isoString) {
  if (!isoString) return "";
  const date = new Date(isoString);
  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins < 1) return "Now";
  if (diffMins < 60) return `${diffMins}m`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h`;
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}

function formatMessagePreview(message, currentUserId = null) {
  if (!message) return "Tap to start chatting";
  if (message.deleted_for_everyone_at) {
    return message.sender_id === currentUserId
      ? "🚫 You deleted this message"
      : "🚫 This message was deleted";
  }
  if (message.message_type === "image") {
    return message.content ? `📷 ${message.content}` : "📷 Photo";
  }
  if (message.message_type === "video") {
    return message.content ? `🎥 ${message.content}` : "🎥 Video";
  }
  if (message.message_type === "document") {
    return message.media_name
      ? `📄 ${message.media_name}`
      : "📄 Document";
  }
  return message.content || "Message";
}

function getConversationDisplay(conversation, currentUserId) {
  if (!conversation) {
    return { title: "", peer: null, isGroup: false };
  }

  if (conversation.type === "group") {
    return {
      title: conversation.name || "Group Chat",
      peer: null,
      isGroup: true,
    };
  }

  const peer =
    conversation.participants?.find((p) => p.id !== currentUserId) ||
    conversation.participants?.[0] ||
    null;

  return {
    title: peer?.displayName || peer?.email || "Direct Chat",
    peer,
    isGroup: false,
  };
}

export default function ChatWorkspace({
  initialCurrentUser,
  initialUsers,
  initialConversations,
  initialMessages = [],
  initialHasMoreMessages = false,
  initialChatTablesReady,
  initialMigrationSql = "",
  initialCallLogs = [],
  initialHasMoreConversations = false,
  initialNextConversationsOffset = 10,
}) {
  const [currentUser, setCurrentUser] = useState(initialCurrentUser);
  const [users, setUsers] = useState(() => dedupeUsersByIdentity(initialUsers));
  const [conversations, setConversations] = useState(() =>
    dedupeDirectConversations(initialConversations, initialCurrentUser?.id)
  );
  const [hasMoreConversations, setHasMoreConversations] = useState(
    initialHasMoreConversations
  );
  const [nextConversationsOffset, setNextConversationsOffset] = useState(
    initialNextConversationsOffset
  );
  const [isLoadingMoreConvs, setIsLoadingMoreConvs] = useState(false);
  const [chatTablesReady, setChatTablesReady] = useState(
    initialChatTablesReady
  );
  const [sqlCopied, setSqlCopied] = useState(false);

  const [activeConversationId, setActiveConversationId] = useState(
    initialConversations[0]?.id || null
  );
  const [messagesByConv, setMessagesByConv] = useState(() =>
    initialConversations[0]?.id
      ? { [initialConversations[0].id]: initialMessages }
      : {}
  );
  const [hasMoreMsgsByConv, setHasMoreMsgsByConv] = useState(() =>
    initialConversations[0]?.id
      ? { [initialConversations[0].id]: initialHasMoreMessages }
      : {}
  );
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [isLoadingOlderMessages, setIsLoadingOlderMessages] = useState(false);
  const messagesScrollRef = useRef(null);

  const [filterTab, setFilterTab] = useState("all"); // "all" | "unread" | "favourites" | "direct" | "group" | "calls"
  const [searchQuery, setSearchQuery] = useState("");
  const [chatPrefs, setChatPrefs] = useState({});
  const [unreadCountByConv, setUnreadCountByConv] = useState(() => {
    const initialMap = {};
    const firstId = initialConversations?.[0]?.id || null;
    (initialConversations || []).forEach((c) => {
      if (c?.id && c.id !== firstId && Number(c.unreadCount) > 0) {
        initialMap[c.id] = Number(c.unreadCount);
      }
    });
    return initialMap;
  });
  const [chatContextMenu, setChatContextMenu] = useState(null);
  const [todayDateKey, setTodayDateKey] = useState("");
  const [nowClockTs, setNowClockTs] = useState(0);
  const [isCalendarOpen, setIsCalendarOpen] = useState(false);
  const [calendarNotes, setCalendarNotes] = useState([]);
  const [isGroupModalOpen, setIsGroupModalOpen] = useState(false);
  const [isInfoDrawerOpen, setIsInfoDrawerOpen] = useState(false);
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
  const [isThemeModalOpen, setIsThemeModalOpen] = useState(false);
  const [isWallpaperModalOpen, setIsWallpaperModalOpen] = useState(false);
  const moreMenuRef = useRef(null);

  const { resolvedTheme } = useTheme();
  const wallpaperId = useSyncExternalStore(
    subscribeWallpaper,
    getWallpaperSnapshot,
    getServerWallpaperSnapshot
  );
  const activeWallpaper = useMemo(
    () => resolveWallpaperConfig(wallpaperId, resolvedTheme === "dark"),
    [wallpaperId, resolvedTheme]
  );

  function handleSelectWallpaper(nextId) {
    try {
      window.localStorage.setItem(WALLPAPER_STORAGE_KEY, nextId);
    } catch {
      // Ignore storage quota errors.
    }
    window.dispatchEvent(new Event(WALLPAPER_CHANGE_EVENT));
  }

  useEffect(() => {
    if (!isMoreMenuOpen) return undefined;
    function handleOutsideClick(event) {
      if (moreMenuRef.current && !moreMenuRef.current.contains(event.target)) {
        setIsMoreMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [isMoreMenuOpen]);

  const [onlineUserIds, setOnlineUserIds] = useState(() => new Set());
  const [typingByConv, setTypingByConv] = useState({}); // { [convId]: { [userId]: name } }
  const [deliveredConvAt, setDeliveredConvAt] = useState({}); // { [convId]: iso }
  const [readConvAt, setReadConvAt] = useState({}); // { [convId]: iso }
  const [toastNotification, setToastNotification] = useState(null);

  // Calling state & WebRTC refs
  const [callLogs, setCallLogs] = useState(() =>
    filterUserCallLogs(initialCallLogs, initialCurrentUser?.id)
  );
  const [incomingCall, setIncomingCall] = useState(null);
  const [activeCall, setActiveCall] = useState(null);
  const [localCallStream, setLocalCallStream] = useState(null);
  const [remoteCallStreams, setRemoteCallStreams] = useState({});
  const [peerCallStates, setPeerCallStates] = useState({});
  const [callElapsedSeconds, setCallElapsedSeconds] = useState(0);
  const [isCallMuted, setIsCallMuted] = useState(false);
  const [isCallVideoOn, setIsCallVideoOn] = useState(false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [isSpeakerOn, setIsSpeakerOn] = useState(true);
  const [callError, setCallError] = useState("");

  const activeCallRef = useRef(null);
  const incomingCallRef = useRef(null);
  const localCallStreamRef = useRef(null);
  const cameraTrackRef = useRef(null);
  const screenTrackRef = useRef(null);
  const peerConnectionsRef = useRef(new Map());
  const pendingIceCandidatesRef = useRef(new Map());
  const ringtoneStopRef = useRef(null);
  const callRingTimeoutRef = useRef(null);
  const callDurationTimerRef = useRef(null);
  const callDurationRef = useRef(0);
  const callSignalHandlersRef = useRef({});
  const isCallMutedRef = useRef(isCallMuted);
  const isCallVideoOnRef = useRef(isCallVideoOn);
  const isScreenSharingRef = useRef(isScreenSharing);

  useEffect(() => {
    isCallMutedRef.current = isCallMuted;
  }, [isCallMuted]);

  useEffect(() => {
    isCallVideoOnRef.current = isCallVideoOn;
  }, [isCallVideoOn]);

  useEffect(() => {
    isScreenSharingRef.current = isScreenSharing;
  }, [isScreenSharing]);

  const notifPermission = useSyncExternalStore(
    subscribeNotifPermission,
    getNotifPermissionSnapshot,
    getServerNotifPermission
  );

  const [draftText, setDraftText] = useState("");
  const [isAttachmentOpen, setIsAttachmentOpen] = useState(false);
  const [isEmojiOpen, setIsEmojiOpen] = useState(false);
  const [recentEmojis, setRecentEmojis] = useState([
    "😂",
    "💫",
    "❤️",
    "🤝",
    "🥲",
    "😜",
  ]);
  const [pendingAttachment, setPendingAttachment] = useState(null); // { file, type, previewUrl }
  const [isSending, setIsSending] = useState(false);
  const [chatError, setChatError] = useState("");
  const [deleteTargetMessage, setDeleteTargetMessage] = useState(null);
  const [isDeletingMessage, setIsDeletingMessage] = useState(false);
  const [deleteMessageError, setDeleteMessageError] = useState("");

  const photoInputRef = useRef(null);
  const videoInputRef = useRef(null);
  const docInputRef = useRef(null);
  const draftInputRef = useRef(null);
  const emojiAreaRef = useRef(null);
  const messagesEndRef = useRef(null);

  const supabaseClientRef = useRef(null);
  const activeConversationIdRef = useRef(activeConversationId);
  const conversationsRef = useRef(conversations);
  const chatPrefsRef = useRef(chatPrefs);
  const notifiedMsgIdsRef = useRef(new Set());
  const handledCallInvitesRef = useRef(new Set());
  const toastTimerRef = useRef(null);
  const lastTypingSentAtRef = useRef(0);
  const typingStopTimerRef = useRef(null);
  const typingExpireTimersRef = useRef(new Map());
  const pendingDirectChatPeersRef = useRef(new Set());

  useEffect(() => {
    activeConversationIdRef.current = activeConversationId;
  }, [activeConversationId]);

  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  useEffect(() => {
    chatPrefsRef.current = chatPrefs;
  }, [chatPrefs]);

  useEffect(() => {
    let cancelled = false;
    const syncDateKey = () => {
      if (cancelled) return;
      const now = new Date();
      const nextKey = getLocalDateKey(now);
      setTodayDateKey((prev) => (prev === nextKey ? prev : nextKey));
      setNowClockTs(now.getTime());
    };

    Promise.resolve().then(syncDateKey);
    const intervalId = window.setInterval(syncDateKey, 10_000);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, []);

  const birthdayUsersToday = useMemo(() => {
    const peerPool = [
      ...users,
      ...conversations.flatMap((c) => c.participants || []),
    ];
    return getBirthdayUsersToday(peerPool, currentUser.id, todayDateKey);
  }, [conversations, users, currentUser.id, todayDateKey]);

  const isSelfBirthdayToday = useMemo(
    () => Boolean(todayDateKey && isBirthdayToday(currentUser.dateOfBirth, todayDateKey)),
    [currentUser.dateOfBirth, todayDateKey]
  );

  const todayPendingNotes = useMemo(
    () =>
      todayDateKey
        ? calendarNotes.filter(
            (n) => n?.noteDate === todayDateKey && !n.isCompleted
          )
        : [],
    [calendarNotes, todayDateKey]
  );

  const dueTimedNotes = useMemo(
    () =>
      nowClockTs
        ? getDueCalendarNotes(calendarNotes, new Date(nowClockTs))
        : [],
    [calendarNotes, nowClockTs]
  );

  const todayEventCount =
    birthdayUsersToday.length +
    (isSelfBirthdayToday ? 1 : 0) +
    todayPendingNotes.length;

  const birthdayUserIdsToday = useMemo(
    () => new Set(birthdayUsersToday.map((u) => u.id)),
    [birthdayUsersToday]
  );

  useEffect(() => {
    let cancelled = false;
    const prefStorageKey = `pingme_chat_prefs_${currentUser.id}`;
    const emojiStorageKey = `pingme_recent_emojis_${currentUser.id}`;
    const notesStorageKey = `pingme_calendar_notes_${currentUser.id}`;

    Promise.resolve().then(() => {
      if (cancelled) return;
      try {
        const storedPrefs = window.localStorage.getItem(prefStorageKey);
        if (storedPrefs) {
          const parsed = JSON.parse(storedPrefs);
          if (parsed && typeof parsed === "object") {
            setChatPrefs(parsed);
          }
        }
      } catch {
        // Ignore storage read errors.
      }
      try {
        const storedEmojis = window.localStorage.getItem(emojiStorageKey);
        if (storedEmojis) {
          const parsed = JSON.parse(storedEmojis);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setRecentEmojis(parsed);
          }
        }
      } catch {
        // Ignore storage read errors.
      }
      try {
        const storedNotes = window.localStorage.getItem(notesStorageKey);
        if (storedNotes) {
          const parsed = JSON.parse(storedNotes);
          if (Array.isArray(parsed)) {
            setCalendarNotes(parsed);
          }
        }
      } catch {
        // Ignore storage read errors.
      }
    });

    fetch("/api/chat/preferences", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !Array.isArray(data?.preferences)) return;
        setChatPrefs((prev) => {
          const merged = { ...prev };
          for (const pref of data.preferences) {
            if (pref?.conversationId) {
              merged[pref.conversationId] = {
                ...merged[pref.conversationId],
                ...pref,
              };
            }
          }
          try {
            window.localStorage.setItem(prefStorageKey, JSON.stringify(merged));
          } catch {
            // Ignore storage quota errors.
          }
          return merged;
        });
      })
      .catch(() => { });

    fetch("/api/calendar/notes", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then(async (data) => {
        if (cancelled || !Array.isArray(data?.notes) || data?.schemaPending) {
          return;
        }
        let localOnly = [];
        try {
          const cached = JSON.parse(window.localStorage.getItem(notesStorageKey) || "[]");
          if (Array.isArray(cached)) {
            localOnly = cached.filter((n) => String(n?.id || "").startsWith("local-"));
          }
        } catch {
          // Ignore malformed storage.
        }

        const syncedExtras = [];
        for (const unsynced of localOnly) {
          try {
            const postRes = await fetch("/api/calendar/notes", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                noteDate: unsynced.noteDate,
                title: unsynced.title,
                content: unsynced.content || "",
                timeLabel: unsynced.timeLabel || "",
                isImportant: Boolean(unsynced.isImportant),
              }),
            });
            const postData = await postRes.json().catch(() => ({}));
            if (postRes.ok && postData?.note && !postData?.schemaPending) {
              syncedExtras.push(postData.note);
            }
          } catch {
            // Keep locally if network fails.
          }
        }

        if (cancelled) return;
        const mergedNotes = [...data.notes, ...syncedExtras];
        setCalendarNotes(mergedNotes);
        try {
          window.localStorage.setItem(notesStorageKey, JSON.stringify(mergedNotes));
        } catch {
          // Ignore storage quota errors.
        }
      })
      .catch(() => { });

    return () => {
      cancelled = true;
    };
  }, [currentUser.id]);

  useEffect(() => {
    if (!isEmojiOpen) return undefined;
    function handleOutsideEmojiClick(event) {
      if (emojiAreaRef.current && !emojiAreaRef.current.contains(event.target)) {
        setIsEmojiOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideEmojiClick);
    return () => document.removeEventListener("mousedown", handleOutsideEmojiClick);
  }, [isEmojiOpen]);

  const usersById = useMemo(() => {
    const map = new Map();
    map.set(currentUser.id, currentUser);
    users.forEach((u) => map.set(u.id, u));
    return map;
  }, [currentUser, users]);

  const usersByIdRef = useRef(usersById);
  const currentUserDisplayNameRef = useRef(currentUser.displayName);
  const refreshBootstrapRef = useRef(null);
  const acknowledgeReceiptRef = useRef(null);
  const notifyIncomingMessageRef = useRef(null);

  useEffect(() => {
    usersByIdRef.current = usersById;
  }, [usersById]);

  useEffect(() => {
    currentUserDisplayNameRef.current = currentUser.displayName;
  }, [currentUser.displayName]);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConversationId) || null,
    [conversations, activeConversationId]
  );

  const activeMessages = useMemo(
    () => (activeConversationId ? messagesByConv[activeConversationId] || [] : []),
    [messagesByConv, activeConversationId]
  );

  const persistCachedNewChat = useCallback(
    (conv) => {
      if (!conv?.id) return;
      try {
        const key = `pingme_new_chats_${currentUser.id}`;
        const raw = window.localStorage.getItem(key);
        const existing = raw ? JSON.parse(raw) : [];
        const updated = dedupeDirectConversations(
          [
            conv,
            ...(Array.isArray(existing) ? existing : []).filter(
              (c) => c?.id !== conv.id
            ),
          ],
          currentUser.id
        ).slice(0, 20);
        window.localStorage.setItem(key, JSON.stringify(updated));
      } catch {
        // Ignore storage errors.
      }
    },
    [currentUser.id]
  );

  // Merge any cached new chats from localStorage on mount so brand-new chats appear immediately.
  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (cancelled) return;
      try {
        const key = `pingme_new_chats_${currentUser.id}`;
        const raw = window.localStorage.getItem(key);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        const cached = dedupeDirectConversations(
          Array.isArray(parsed) ? parsed : [],
          currentUser.id
        );
        window.localStorage.setItem(key, JSON.stringify(cached));
        if (cached.length === 0) return;
        setConversations((prev) => {
          const seen = new Set(prev.map((c) => c.id));
          const additions = cached.filter((c) => c?.id && !seen.has(c.id));
          return additions.length > 0
            ? dedupeDirectConversations([...additions, ...prev], currentUser.id)
            : prev;
        });
      } catch {
        // Ignore malformed cache.
      }
    });
    return () => {
      cancelled = true;
    };
  }, [currentUser.id]);

  const loadMoreConversations = useCallback(async () => {
    if (isLoadingMoreConvs || !hasMoreConversations) return;
    setIsLoadingMoreConvs(true);
    try {
      const res = await fetch(
        `/api/chat/conversations?offset=${nextConversationsOffset}&limit=10`,
        { cache: "no-store" }
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.conversations)) {
        setConversations((prev) => {
          const seen = new Set(prev.map((c) => c.id));
          const additions = data.conversations.filter(
            (c) => c?.id && !seen.has(c.id)
          );
          return dedupeDirectConversations(
            [...prev, ...additions],
            currentUser.id
          );
        });
        setUnreadCountByConv((prev) => {
          const next = { ...prev };
          data.conversations.forEach((c) => {
            if (
              c?.id &&
              c.id !== activeConversationIdRef.current &&
              Number(c.unreadCount) > 0 &&
              next[c.id] === undefined
            ) {
              next[c.id] = Number(c.unreadCount);
            }
          });
          return next;
        });
        setHasMoreConversations(Boolean(data.hasMore));
        setNextConversationsOffset(
          Number(
            data.nextOffset ??
            nextConversationsOffset + data.conversations.length
          )
        );
      }
    } finally {
      setIsLoadingMoreConvs(false);
    }
  }, [currentUser.id, hasMoreConversations, isLoadingMoreConvs, nextConversationsOffset]);

  const refreshBootstrap = useCallback(async () => {
    try {
      const res = await fetch("/api/chat/bootstrap", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (data.currentUser) setCurrentUser(data.currentUser);
      if (Array.isArray(data.users)) setUsers(dedupeUsersByIdentity(data.users));
      if (Array.isArray(data.conversations)) {
        const uid = data.currentUser?.id || currentUser.id;
        setConversations((prev) => {
          const incomingIds = new Set(data.conversations.map((c) => c.id));
          const extraLoaded = prev.filter((c) => !incomingIds.has(c.id));
          return dedupeDirectConversations(
            [...data.conversations, ...extraLoaded],
            uid
          );
        });
        setUnreadCountByConv((prev) => {
          const next = { ...prev };
          data.conversations.forEach((c) => {
            if (!c?.id || c.id === activeConversationIdRef.current) return;
            if (typeof c.unreadCount === "number") {
              next[c.id] = c.unreadCount;
            }
          });
          return next;
        });
      }
      if (typeof data.hasMoreConversations === "boolean") {
        setHasMoreConversations(data.hasMoreConversations);
      }
      if (typeof data.nextConversationsOffset === "number") {
        setNextConversationsOffset(data.nextConversationsOffset);
      }
      if (Array.isArray(data.callLogs)) {
        setCallLogs(
          filterUserCallLogs(
            data.callLogs,
            data.currentUser?.id || currentUser.id
          )
        );
      }
      if (typeof data.chatTablesReady === "boolean") {
        setChatTablesReady(data.chatTablesReady);
      }
    } catch {
      // Ignore transient refresh failures.
    }
  }, [currentUser.id]);

  const broadcastToConversation = useCallback(
    (conversationId, event, payload, explicitRecipientIds = null) => {
      const client = supabaseClientRef.current;
      if (!client || !conversationId) return;
      const conv = conversationsRef.current.find((c) => c.id === conversationId);
      const targets = Array.isArray(explicitRecipientIds)
        ? explicitRecipientIds
        : extractRecipientIds(conv, currentUser.id);
      if (targets.length === 0) return;
      broadcastToRecipients(client, targets, event, payload, currentUser.id).catch(
        () => { }
      );
    },
    [currentUser.id]
  );

  const broadcastCallRecipients = useCallback(
    (targetUserIds, event, payload) => {
      const client = supabaseClientRef.current;
      if (!client) return;
      broadcastToRecipients(
        client,
        targetUserIds,
        event,
        payload,
        currentUser.id
      ).catch(() => { });
    },
    [currentUser.id]
  );

  const updateConversationPreference = useCallback(
    async (conversationId, patch) => {
      if (!conversationId) return;
      const nowIso = new Date().toISOString();
      const storageKey = `pingme_chat_prefs_${currentUser.id}`;

      setChatPrefs((prev) => {
        const current = prev[conversationId] || {};
        const nextEntry = {
          conversationId,
          isPinned:
            patch.isPinned !== undefined
              ? Boolean(patch.isPinned)
              : Boolean(current.isPinned),
          pinnedAt:
            patch.isPinned !== undefined
              ? patch.isPinned
                ? nowIso
                : null
              : current.pinnedAt || null,
          isFavourite:
            patch.isFavourite !== undefined
              ? Boolean(patch.isFavourite)
              : Boolean(current.isFavourite),
          isUnread:
            patch.isUnread !== undefined
              ? Boolean(patch.isUnread)
              : Boolean(current.isUnread),
          mutedUntil:
            patch.mutedUntil !== undefined
              ? patch.mutedUntil
              : current.mutedUntil ?? null,
          updatedAt: nowIso,
        };
        const nextMap = { ...prev, [conversationId]: nextEntry };
        try {
          window.localStorage.setItem(storageKey, JSON.stringify(nextMap));
        } catch {
          // Ignore storage quota errors.
        }
        return nextMap;
      });

      if (
        String(conversationId).startsWith("direct:") ||
        String(conversationId).startsWith("group:")
      ) {
        return;
      }

      try {
        await fetch("/api/chat/preferences", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ conversationId, ...patch }),
        });
      } catch {
        // Optimistic localStorage state already saved.
      }
    },
    [currentUser.id]
  );

  const acknowledgeReceipt = useCallback(
    async (conversationId, status) => {
      if (!conversationId) return;
      const timestamp = new Date().toISOString();

      if (status === "read") {
        setUnreadCountByConv((prev) => {
          if (!prev[conversationId]) return prev;
          const next = { ...prev };
          delete next[conversationId];
          return next;
        });
        if (chatPrefsRef.current[conversationId]?.isUnread) {
          updateConversationPreference(conversationId, { isUnread: false });
        }
      }

      broadcastToConversation(conversationId, "message_receipt", {
        conversationId,
        userId: currentUser.id,
        status,
        timestamp,
      });

      if (
        String(conversationId).startsWith("direct:") ||
        String(conversationId).startsWith("group:")
      ) {
        return;
      }

      try {
        await fetch("/api/chat/receipts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ conversationId, status }),
        });
      } catch {
        // Ignore transient receipt failures.
      }
    },
    [broadcastToConversation, currentUser.id, updateConversationPreference]
  );

  const loadMessages = useCallback(
    async (conversationId) => {
      if (!conversationId) return;
      setIsLoadingMessages(true);
      try {
        const res = await fetch(
          `/api/chat/messages?conversationId=${encodeURIComponent(conversationId)}&limit=10`,
          { cache: "no-store" }
        );
        const data = await res.json().catch(() => ({}));
        if (res.ok && Array.isArray(data.messages)) {
          setMessagesByConv((prev) => ({
            ...prev,
            [conversationId]: data.messages,
          }));
          setHasMoreMsgsByConv((prev) => ({
            ...prev,
            [conversationId]: Boolean(data.hasMore),
          }));
          if (data.messages.some((m) => m.sender_id !== currentUser.id)) {
            acknowledgeReceipt(conversationId, "read");
          }
        }
      } finally {
        setIsLoadingMessages(false);
      }
    },
    [acknowledgeReceipt, currentUser.id]
  );

  const loadOlderMessages = useCallback(
    async (conversationId) => {
      if (!conversationId || isLoadingOlderMessages) return;
      const existing = messagesByConv[conversationId] || [];
      const oldestCreatedAt = existing[0]?.created_at;
      if (!oldestCreatedAt || !hasMoreMsgsByConv[conversationId]) return;

      const container = messagesScrollRef.current;
      const prevScrollHeight = container?.scrollHeight || 0;
      const prevScrollTop = container?.scrollTop || 0;

      setIsLoadingOlderMessages(true);
      try {
        const res = await fetch(
          `/api/chat/messages?conversationId=${encodeURIComponent(conversationId)}&limit=10&before=${encodeURIComponent(oldestCreatedAt)}`,
          { cache: "no-store" }
        );
        const data = await res.json().catch(() => ({}));
        if (res.ok && Array.isArray(data.messages)) {
          setMessagesByConv((prev) => {
            const currentList = prev[conversationId] || [];
            const seen = new Set(currentList.map((m) => m.id));
            const olderUnique = data.messages.filter((m) => m?.id && !seen.has(m.id));
            return {
              ...prev,
              [conversationId]: [...olderUnique, ...currentList],
            };
          });
          setHasMoreMsgsByConv((prev) => ({
            ...prev,
            [conversationId]: Boolean(data.hasMore),
          }));

          if (container) {
            window.requestAnimationFrame(() => {
              const newScrollHeight = container.scrollHeight;
              container.scrollTop =
                prevScrollTop + (newScrollHeight - prevScrollHeight);
            });
          }
        }
      } finally {
        setIsLoadingOlderMessages(false);
      }
    },
    [hasMoreMsgsByConv, isLoadingOlderMessages, messagesByConv]
  );

  const lastMessageId =
    activeMessages[activeMessages.length - 1]?.id || null;

  // Auto-scroll to latest message only when switching chats or receiving/sending a new message at bottom.
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [lastMessageId, activeConversationId]);

  // Cleanup staged attachment preview URL on unmount/change.
  useEffect(() => {
    return () => {
      if (pendingAttachment?.previewUrl) {
        URL.revokeObjectURL(pendingAttachment.previewUrl);
      }
    };
  }, [pendingAttachment]);

  // Register Service Worker / Electron IPC listener for clicking notifications.
  useEffect(() => {
    registerServiceWorkerAndSubscribe();

    let unsubscribeElectron = () => { };
    if (isElectronRuntime() && window.electronAPI?.onOpenConversation) {
      unsubscribeElectron = window.electronAPI.onOpenConversation(
        (conversationId) => {
          if (conversationId) {
            setActiveConversationId(conversationId);
            loadMessages(conversationId);
          }
        }
      );
    }

    if (!("serviceWorker" in navigator)) {
      return () => {
        unsubscribeElectron();
      };
    }

    function handleSwMessage(event) {
      if (event.data?.type === "OPEN_CONVERSATION" && event.data?.conversationId) {
        const targetId = event.data.conversationId;
        setActiveConversationId(targetId);
        loadMessages(targetId);
      }
    }
    navigator.serviceWorker.addEventListener("message", handleSwMessage);
    return () => {
      unsubscribeElectron();
      navigator.serviceWorker.removeEventListener("message", handleSwMessage);
    };
  }, [loadMessages]);

  useEffect(() => {
    if (!todayDateKey) return;
    if (
      birthdayUsersToday.length === 0 &&
      !isSelfBirthdayToday &&
      todayPendingNotes.length === 0
    ) {
      return;
    }

    const storageKey = `pingme_bday_notified_${currentUser.id}`;
    let notifiedBdayIds = new Set();
    let notifiedNoteIds = new Set();
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.dateKey === todayDateKey) {
          if (Array.isArray(parsed.userIds)) {
            notifiedBdayIds = new Set(parsed.userIds);
          }
          if (Array.isArray(parsed.noteIds)) {
            notifiedNoteIds = new Set(parsed.noteIds);
          }
        }
      }
    } catch {
      // Ignore storage errors.
    }

    const pendingBirthdays = birthdayUsersToday.filter(
      (u) => !notifiedBdayIds.has(u.id)
    );
    const shouldNotifySelf =
      isSelfBirthdayToday && !notifiedBdayIds.has(currentUser.id);
    const pendingNotes = todayPendingNotes.filter(
      (n) => !notifiedNoteIds.has(n.id)
    );

    if (
      pendingBirthdays.length === 0 &&
      !shouldNotifySelf &&
      pendingNotes.length === 0
    ) {
      return;
    }

    pendingBirthdays.forEach((u) => notifiedBdayIds.add(u.id));
    if (shouldNotifySelf) notifiedBdayIds.add(currentUser.id);
    pendingNotes.forEach((n) => notifiedNoteIds.add(n.id));

    try {
      window.localStorage.setItem(
        storageKey,
        JSON.stringify({
          dateKey: todayDateKey,
          userIds: Array.from(notifiedBdayIds),
          noteIds: Array.from(notifiedNoteIds),
        })
      );
    } catch {
      // Ignore storage quota errors.
    }

    const timer = window.setTimeout(() => {
      playNotificationChime();
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }

      if (pendingBirthdays.length > 0) {
        const primary = pendingBirthdays[0];
        const namesSummary =
          pendingBirthdays.length === 1
            ? primary.displayName
            : `${primary.displayName} +${pendingBirthdays.length - 1} more`;
        const directConv = conversationsRef.current.find(
          (conv) =>
            conv.type === "direct" &&
            conv.participants?.some((p) => p.id === primary.id)
        );
        setToastNotification({
          id: `bday-${todayDateKey}-${primary.id}`,
          conversationId: directConv?.id || "",
          userId: primary.id,
          isBirthday: true,
          title: `🎂 ${namesSummary} — Birthday Today!`,
          body: "Wish them a happy birthday!",
          avatarUrl: primary.avatarUrl || "",
        });
      } else if (shouldNotifySelf) {
        setToastNotification({
          id: `bday-self-${todayDateKey}`,
          openCalendar: true,
          title: `🎂 Happy Birthday, ${currentUser.displayName}!`,
          body: "Check your calendar & messages today!",
          avatarUrl: currentUser.avatarUrl || "",
        });
      } else if (pendingNotes.length > 0) {
        const primaryNote = pendingNotes[0];
        setToastNotification({
          id: `note-${todayDateKey}-${primaryNote.id}`,
          openCalendar: true,
          title: `📅 Calendar Reminder: ${primaryNote.title}`,
          body:
            pendingNotes.length > 1
              ? `You have ${pendingNotes.length} notes scheduled for today.`
              : primaryNote.content || primaryNote.timeLabel || "Scheduled for today",
          avatarUrl: currentUser.avatarUrl || "",
        });
      }

      toastTimerRef.current = window.setTimeout(() => {
        setToastNotification(null);
      }, 7000);

      pendingBirthdays.forEach((bdayUser) => {
        const convForUser = conversationsRef.current.find(
          (conv) =>
            conv.type === "direct" &&
            conv.participants?.some((p) => p.id === bdayUser.id)
        );
        showBrowserDesktopNotification({
          title: `🎂 ${bdayUser.displayName}'s Birthday`,
          body: "Wish them a happy birthday!",
          icon: bdayUser.avatarUrl || "",
          conversationId: convForUser?.id || "",
          onSelectConversation: (convId) => {
            if (convId) {
              setActiveConversationId(convId);
              loadMessages(convId);
            }
          },
        });
      });

      if (shouldNotifySelf) {
        showBrowserDesktopNotification({
          title: `🎂 Happy Birthday, ${currentUser.displayName}!`,
          body: "Have a wonderful day ahead!",
          icon: currentUser.avatarUrl || "",
        });
      }

      pendingNotes.forEach((note) => {
        showBrowserDesktopNotification({
          title: `📅 Reminder: ${note.title}`,
          body: note.content || note.timeLabel || "Scheduled for today in PingMe Calendar",
          icon: currentUser.avatarUrl || "",
        });
      });
    }, 350);

    return () => window.clearTimeout(timer);
  }, [
    birthdayUsersToday,
    currentUser.avatarUrl,
    currentUser.displayName,
    currentUser.id,
    isSelfBirthdayToday,
    loadMessages,
    todayDateKey,
    todayPendingNotes,
  ]);

  const notifyIncomingMessage = useCallback(
    (msg, { allowMembershipIds = null } = {}) => {
      if (!msg?.id || !msg?.conversation_id || msg.sender_id === currentUser.id) {
        return;
      }

      const memberOfConv =
        isConversationMember(
          conversationsRef.current,
          msg.conversation_id,
          currentUser.id
        ) ||
        (Array.isArray(allowMembershipIds) &&
          allowMembershipIds.includes(currentUser.id));
      if (!memberOfConv) return;

      if (notifiedMsgIdsRef.current.has(msg.id)) return;
      notifiedMsgIdsRef.current.add(msg.id);

      const isCurrentlyViewing =
        activeConversationIdRef.current === msg.conversation_id &&
        document.visibilityState === "visible" &&
        document.hasFocus();

      const muted = isConversationMuted(
        chatPrefsRef.current[msg.conversation_id]
      );

      if (isCurrentlyViewing) {
        if (!muted) {
          playNotificationChime();
        }
        return;
      }

      setUnreadCountByConv((prev) => ({
        ...prev,
        [msg.conversation_id]: (prev[msg.conversation_id] || 0) + 1,
      }));

      if (!chatPrefsRef.current[msg.conversation_id]?.isUnread) {
        updateConversationPreference(msg.conversation_id, { isUnread: true });
      }

      if (muted) {
        return;
      }

      const sender = usersById.get(msg.sender_id);
      const conv = conversationsRef.current.find(
        (c) => c.id === msg.conversation_id
      );
      const senderName = sender?.displayName || sender?.email || "New message";
      const title =
        conv?.type === "group" && conv?.name
          ? `${conv.name} · ${senderName}`
          : senderName;
      const body = formatMessagePreview(msg);

      playNotificationChime();

      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
      setToastNotification({
        id: msg.id,
        conversationId: msg.conversation_id,
        title,
        body,
        avatarUrl: sender?.avatarUrl || "",
      });
      toastTimerRef.current = window.setTimeout(() => {
        setToastNotification(null);
      }, 5000);

      showBrowserDesktopNotification({
        title,
        body,
        icon: sender?.avatarUrl || "",
        conversationId: msg.conversation_id,
        onSelectConversation: (convId) => {
          setActiveConversationId(convId);
          updateConversationPreference(convId, { isUnread: false });
          loadMessages(convId);
        },
      });
    },
    [currentUser.id, loadMessages, updateConversationPreference, usersById]
  );

  async function handleEnableNotifications() {
    if (isElectronRuntime()) {
      window.electronAPI.sendNotification({
        title: "Desktop Notifications Active",
        body: "Electron desktop popup notifications are ready for incoming messages.",
        conversationId: activeConversationIdRef.current,
      });
      return;
    }

    if (typeof window === "undefined" || !("Notification" in window)) {
      setChatError("Desktop notifications are not supported in this browser.");
      return;
    }

    try {
      const result = await Notification.requestPermission();
      window.dispatchEvent(new Event(NOTIF_PERMISSION_EVENT));

      if (result === "granted") {
        await registerServiceWorkerAndSubscribe();
        setToastNotification({
          id: "notif-enabled",
          conversationId: activeConversationIdRef.current,
          title: "Desktop Notifications Enabled",
          body: "You will now receive popup alerts on this laptop when new messages arrive.",
          avatarUrl: currentUser.avatarUrl,
        });
        if (toastTimerRef.current) {
          window.clearTimeout(toastTimerRef.current);
        }
        toastTimerRef.current = window.setTimeout(() => {
          setToastNotification(null);
        }, 4000);
      } else if (result === "denied") {
        setChatError(
          "Notifications are blocked by your browser. Click the lock/tune icon near the address bar to allow Notifications."
        );
      }
    } catch {
      setChatError("Unable to enable notifications right now.");
    }
  }

  // Keep latest callbacks in refs so the Realtime subscription stays connected continuously.
  useEffect(() => {
    refreshBootstrapRef.current = refreshBootstrap;
  }, [refreshBootstrap]);

  useEffect(() => {
    acknowledgeReceiptRef.current = acknowledgeReceipt;
  }, [acknowledgeReceipt]);

  useEffect(() => {
    notifyIncomingMessageRef.current = notifyIncomingMessage;
  }, [notifyIncomingMessage]);

  // Supabase Realtime: presence, call broadcasts, per-user chat broadcasts, and RLS postgres changes.
  useEffect(() => {
    const supabase = createClient();
    supabaseClientRef.current = supabase;

    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (data?.session?.access_token) {
          supabase.realtime.setAuth(data.session.access_token);
        }
      })
      .catch(() => { });

    const {
      data: { subscription: authSub },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.access_token) {
        supabase.realtime.setAuth(session.access_token);
      }
    });

    const presenceChannel = supabase.channel("global-presence", {
      config: {
        presence: {
          key: currentUser.id,
        },
      },
    });

    presenceChannel
      .on("presence", { event: "sync" }, () => {
        const state = presenceChannel.presenceState();
        const nextOnline = new Set(Object.keys(state));
        setOnlineUserIds(nextOnline);

        const nowIso = new Date().toISOString();
        setConversations((currentConvs) => {
          const updates = {};
          currentConvs.forEach((c) => {
            const hasOnlinePeer = c.participants?.some(
              (p) => p.id !== currentUser.id && nextOnline.has(p.id)
            );
            if (hasOnlinePeer) {
              updates[c.id] = nowIso;
            }
          });
          if (Object.keys(updates).length > 0) {
            setDeliveredConvAt((prev) => ({ ...prev, ...updates }));
          }
          return currentConvs;
        });
      })
      .on("presence", { event: "join" }, ({ key }) => {
        if (key && !usersByIdRef.current.has(key)) {
          refreshBootstrapRef.current?.();
        }
      })
      .subscribe(async (status) => {
        if (status === "SUBSCRIBED") {
          await presenceChannel.track({
            user_id: currentUser.id,
            display_name: currentUserDisplayNameRef.current,
            online_at: new Date().toISOString(),
          });
          if (activeConversationIdRef.current) {
            acknowledgeReceiptRef.current?.(activeConversationIdRef.current, "read");
          }
        }
      });

    // Private per-user channel so 1-on-1 / group chat messages, calls & notifications only reach intended participants.
    const userEventsChannel = supabase
      .channel(getUserEventsChannelName(currentUser.id))
      .on("broadcast", { event: "call_invite" }, ({ payload }) => {
        callSignalHandlersRef.current.onInvite?.(payload);
      })
      .on("broadcast", { event: "call_join" }, ({ payload }) => {
        callSignalHandlersRef.current.onJoin?.(payload);
      })
      .on("broadcast", { event: "call_signal" }, ({ payload }) => {
        callSignalHandlersRef.current.onSignal?.(payload);
      })
      .on("broadcast", { event: "call_media_state" }, ({ payload }) => {
        callSignalHandlersRef.current.onMediaState?.(payload);
      })
      .on("broadcast", { event: "call_decline" }, ({ payload }) => {
        callSignalHandlersRef.current.onDecline?.(payload);
      })
      .on("broadcast", { event: "call_end" }, ({ payload }) => {
        callSignalHandlersRef.current.onEnd?.(payload);
      })
      .on("broadcast", { event: "call_busy" }, ({ payload }) => {
        callSignalHandlersRef.current.onBusy?.(payload);
      })
      .on("broadcast", { event: "typing" }, ({ payload }) => {
        if (
          !payload?.conversationId ||
          payload.userId === currentUser.id ||
          !isConversationMember(
            conversationsRef.current,
            payload.conversationId,
            currentUser.id
          )
        ) {
          return;
        }

        const key = `${payload.conversationId}:${payload.userId}`;
        const existingTimer = typingExpireTimersRef.current.get(key);
        if (existingTimer) {
          window.clearTimeout(existingTimer);
        }

        setTypingByConv((prev) => {
          const convMap = { ...(prev[payload.conversationId] || {}) };
          if (payload.isTyping) {
            convMap[payload.userId] = payload.name || "Someone";
          } else {
            delete convMap[payload.userId];
          }
          return { ...prev, [payload.conversationId]: convMap };
        });

        if (payload.isTyping) {
          const expireId = window.setTimeout(() => {
            setTypingByConv((prev) => {
              const convMap = { ...(prev[payload.conversationId] || {}) };
              delete convMap[payload.userId];
              return { ...prev, [payload.conversationId]: convMap };
            });
          }, 3000);
          typingExpireTimersRef.current.set(key, expireId);
        }
      })
      .on("broadcast", { event: "new_message" }, ({ payload }) => {
        const msg = payload?.message;
        if (!msg?.id || !msg?.conversation_id || msg.sender_id === currentUser.id) {
          return;
        }

        if (
          Array.isArray(payload?.recipientIds) &&
          !payload.recipientIds.includes(currentUser.id)
        ) {
          return;
        }

        const hasExistingMembership = isConversationMember(
          conversationsRef.current,
          msg.conversation_id,
          currentUser.id
        );
        const hasPayloadConversationAccess = Boolean(
          payload?.conversation?.id === msg.conversation_id &&
          Array.isArray(payload?.conversation?.participants) &&
          payload.conversation.participants.some((p) => p?.id === currentUser.id)
        );
        const hasRecipientGrant = Boolean(
          Array.isArray(payload?.recipientIds) &&
          payload.recipientIds.includes(currentUser.id)
        );

        if (
          !hasExistingMembership &&
          !hasPayloadConversationAccess &&
          !hasRecipientGrant
        ) {
          return;
        }

        setMessagesByConv((prev) => {
          const existing = prev[msg.conversation_id] || [];
          if (existing.some((item) => item.id === msg.id)) return prev;
          return { ...prev, [msg.conversation_id]: [...existing, msg] };
        });

        setConversations((prev) => {
          const exists = prev.some((c) => c.id === msg.conversation_id);
          if (!exists) {
            if (hasPayloadConversationAccess) {
              return [
                {
                  ...payload.conversation,
                  lastMessage: msg,
                  lastMessageAt: msg.created_at,
                },
                ...prev,
              ];
            }
            if (
              String(msg.conversation_id).startsWith("direct:") &&
              String(msg.conversation_id).includes(currentUser.id)
            ) {
              const sender = usersByIdRef.current.get(msg.sender_id);
              const selfUser = usersByIdRef.current.get(currentUser.id);
              if (sender && selfUser) {
                return [
                  {
                    id: msg.conversation_id,
                    type: "direct",
                    name: null,
                    avatarUrl: null,
                    createdBy: msg.sender_id,
                    lastMessageAt: msg.created_at,
                    participants: [selfUser, sender],
                    lastMessage: msg,
                  },
                  ...prev,
                ];
              }
            }
            refreshBootstrapRef.current?.();
            return prev;
          }
          const updated = prev.map((c) =>
            c.id === msg.conversation_id
              ? { ...c, lastMessage: msg, lastMessageAt: msg.created_at }
              : c
          );
          return updated.sort(
            (a, b) =>
              new Date(b.lastMessageAt).getTime() -
              new Date(a.lastMessageAt).getTime()
          );
        });

        const allowIds =
          hasPayloadConversationAccess || hasRecipientGrant
            ? [currentUser.id]
            : null;
        notifyIncomingMessageRef.current?.(msg, { allowMembershipIds: allowIds });
        const isViewing =
          activeConversationIdRef.current === msg.conversation_id &&
          document.visibilityState === "visible";
        acknowledgeReceiptRef.current?.(
          msg.conversation_id,
          isViewing ? "read" : "delivered"
        );
      })
      .on("broadcast", { event: "message_receipt" }, ({ payload }) => {
        if (
          !payload?.conversationId ||
          payload.userId === currentUser.id ||
          !isConversationMember(
            conversationsRef.current,
            payload.conversationId,
            currentUser.id
          )
        ) {
          return;
        }
        const ts = payload.timestamp || new Date().toISOString();
        if (payload.status === "read") {
          setReadConvAt((prev) => ({ ...prev, [payload.conversationId]: ts }));
          setDeliveredConvAt((prev) => ({
            ...prev,
            [payload.conversationId]: ts,
          }));
        } else {
          setDeliveredConvAt((prev) => ({
            ...prev,
            [payload.conversationId]: ts,
          }));
        }
      })
      .on("broadcast", { event: "conversation_created" }, ({ payload }) => {
        if (
          Array.isArray(payload?.recipientIds) &&
          !payload.recipientIds.includes(currentUser.id)
        ) {
          return;
        }
        const conv = payload?.conversation;
        if (
          conv?.id &&
          Array.isArray(conv.participants) &&
          conv.participants.some((p) => p?.id === currentUser.id)
        ) {
          setConversations((prev) => {
            if (prev.some((c) => c.id === conv.id)) return prev;
            return [conv, ...prev];
          });
          setMessagesByConv((prev) => ({
            ...prev,
            [conv.id]: prev[conv.id] || [],
          }));
          return;
        }
        refreshBootstrapRef.current?.();
      })
      .on("broadcast", { event: "conversation_updated" }, ({ payload }) => {
        if (
          !payload?.conversationId ||
          !isConversationMember(
            conversationsRef.current,
            payload.conversationId,
            currentUser.id
          )
        ) {
          return;
        }
        if (payload?.avatarUrl !== undefined) {
          setConversations((prev) =>
            prev.map((c) =>
              c.id === payload.conversationId
                ? {
                  ...c,
                  avatarUrl: payload.avatarUrl,
                  name: payload.name || c.name,
                }
                : c
            )
          );
        } else {
          refreshBootstrapRef.current?.();
        }
      })
      .on("broadcast", { event: "message_deleted" }, ({ payload }) => {
        const updatedMsg = payload?.message;
        if (
          payload?.mode !== "everyone" ||
          !updatedMsg?.id ||
          !updatedMsg?.conversation_id ||
          !isConversationMember(
            conversationsRef.current,
            updatedMsg.conversation_id,
            currentUser.id
          )
        ) {
          return;
        }

        setMessagesByConv((prev) => {
          const existing = prev[updatedMsg.conversation_id];
          if (!existing) return prev;
          return {
            ...prev,
            [updatedMsg.conversation_id]: existing.map((item) =>
              item.id === updatedMsg.id ? { ...item, ...updatedMsg } : item
            ),
          };
        });

        setConversations((prev) =>
          prev.map((c) =>
            c.id === updatedMsg.conversation_id &&
              c.lastMessage?.id === updatedMsg.id
              ? { ...c, lastMessage: { ...c.lastMessage, ...updatedMsg } }
              : c
          )
        );
      })
      .subscribe();

    const dbChannel = supabase
      .channel("chat-db-changes")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages" },
        (payload) => {
          const msg = payload.new;
          if (!msg?.id || !msg?.conversation_id) return;

          setMessagesByConv((prev) => {
            const existing = prev[msg.conversation_id] || [];
            if (existing.some((item) => item.id === msg.id)) return prev;
            return { ...prev, [msg.conversation_id]: [...existing, msg] };
          });

          setConversations((prev) => {
            const exists = prev.some((c) => c.id === msg.conversation_id);
            if (!exists) {
              refreshBootstrapRef.current?.();
              return prev;
            }
            return prev
              .map((c) =>
                c.id === msg.conversation_id
                  ? { ...c, lastMessage: msg, lastMessageAt: msg.created_at }
                  : c
              )
              .sort(
                (a, b) =>
                  new Date(b.lastMessageAt).getTime() -
                  new Date(a.lastMessageAt).getTime()
              );
          });

          if (msg.sender_id !== currentUser.id) {
            // Postgres RLS guarantees `msg.conversation_id` belongs to `currentUser.id`.
            notifyIncomingMessageRef.current?.(msg, {
              allowMembershipIds: [currentUser.id],
            });
            const isViewing =
              activeConversationIdRef.current === msg.conversation_id &&
              document.visibilityState === "visible";
            acknowledgeReceiptRef.current?.(
              msg.conversation_id,
              isViewing ? "read" : "delivered"
            );
          }
        }
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "messages" },
        (payload) => {
          const updatedMsg = payload.new;
          if (!updatedMsg?.id || !updatedMsg?.conversation_id) return;

          if (isMessageDeletedForUser(updatedMsg, currentUser.id)) {
            setMessagesByConv((prev) => {
              const existing = prev[updatedMsg.conversation_id];
              if (!existing) return prev;
              return {
                ...prev,
                [updatedMsg.conversation_id]: existing.filter(
                  (item) => item.id !== updatedMsg.id
                ),
              };
            });
            return;
          }

          setMessagesByConv((prev) => {
            const existing = prev[updatedMsg.conversation_id];
            if (!existing) return prev;
            return {
              ...prev,
              [updatedMsg.conversation_id]: existing.map((item) =>
                item.id === updatedMsg.id ? { ...item, ...updatedMsg } : item
              ),
            };
          });

          setConversations((prev) =>
            prev.map((c) =>
              c.id === updatedMsg.conversation_id &&
                c.lastMessage?.id === updatedMsg.id
                ? { ...c, lastMessage: { ...c.lastMessage, ...updatedMsg } }
                : c
            )
          );
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "users" },
        () => {
          refreshBootstrapRef.current?.();
        }
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "conversation_participants" },
        () => {
          refreshBootstrapRef.current?.();
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "call_logs" },
        (payload) => {
          const logRow = payload.new;
          if (!logRow?.call_id || !isCallParticipant(logRow, currentUser.id)) {
            return;
          }
          setCallLogs((prev) => {
            const exists = prev.some((l) => l.call_id === logRow.call_id);
            const next = exists
              ? prev.map((l) =>
                l.call_id === logRow.call_id ? { ...l, ...logRow } : l
              )
              : [logRow, ...prev];
            return next.sort(
              (a, b) =>
                new Date(b.started_at).getTime() -
                new Date(a.started_at).getTime()
            );
          });
        }
      )
      .subscribe();

    const expireTimers = typingExpireTimersRef.current;

    return () => {
      if (typingStopTimerRef.current) {
        window.clearTimeout(typingStopTimerRef.current);
      }
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
      expireTimers.forEach((timerId) => window.clearTimeout(timerId));
      expireTimers.clear();
      authSub?.unsubscribe();
      supabase.removeChannel(presenceChannel);
      supabase.removeChannel(userEventsChannel);
      supabase.removeChannel(dbChannel);
      supabaseClientRef.current = null;
    };
  }, [currentUser.id]);

  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);

  useEffect(() => {
    incomingCallRef.current = incomingCall;
  }, [incomingCall]);

  const persistLocalCallLogs = useCallback(
    (logs) => {
      try {
        const scoped = filterUserCallLogs(logs, currentUser.id);
        window.localStorage.setItem(
          `chatbot_call_logs_${currentUser.id}`,
          JSON.stringify(scoped.slice(0, 60))
        );
      } catch {
        // Ignore storage quota errors.
      }
    },
    [currentUser.id]
  );

  // Merge any cached local call logs on mount if DB call_logs table is not yet created.
  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (cancelled) return;
      try {
        const raw = window.localStorage.getItem(
          `chatbot_call_logs_${currentUser.id}`
        );
        if (!raw) return;
        const parsed = JSON.parse(raw);
        const cached = filterUserCallLogs(parsed, currentUser.id);
        if (cached.length === 0) return;
        setCallLogs((prev) => {
          const seen = new Set(prev.map((l) => l.call_id));
          const merged = [...prev];
          cached.forEach((item) => {
            if (item?.call_id && !seen.has(item.call_id)) {
              seen.add(item.call_id);
              merged.push(item);
            }
          });
          return merged.sort(
            (a, b) =>
              new Date(b.started_at).getTime() - new Date(a.started_at).getTime()
          );
        });
      } catch {
        // Ignore malformed cache.
      }
    });
    return () => {
      cancelled = true;
    };
  }, [currentUser.id]);

  const stopRingtonePlayback = useCallback(() => {
    if (ringtoneStopRef.current) {
      ringtoneStopRef.current();
      ringtoneStopRef.current = null;
    }
    if (callRingTimeoutRef.current) {
      window.clearTimeout(callRingTimeoutRef.current);
      callRingTimeoutRef.current = null;
    }
  }, []);

  const updateCallLogEntry = useCallback(
    async (callId, status, durationSeconds = 0) => {
      if (!callId) return;
      const now = new Date().toISOString();
      setCallLogs((prev) => {
        const next = prev.map((entry) =>
          entry.call_id === callId
            ? {
              ...entry,
              status,
              answered_at:
                status === "answered" ? entry.answered_at || now : entry.answered_at,
              ended_at: ["ended", "missed", "rejected"].includes(status)
                ? now
                : entry.ended_at,
              duration_seconds: ["ended", "missed", "rejected"].includes(status)
                ? Math.max(0, Math.round(durationSeconds))
                : entry.duration_seconds,
            }
            : entry
        );
        persistLocalCallLogs(next);
        return next;
      });

      try {
        await fetch("/api/chat/calls", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ callId, status, durationSeconds }),
        });
      } catch {
        // Ignore transient network failures.
      }
    },
    [persistLocalCallLogs]
  );

  const cleanupCallResources = useCallback(() => {
    stopRingtonePlayback();

    if (callDurationTimerRef.current) {
      window.clearInterval(callDurationTimerRef.current);
      callDurationTimerRef.current = null;
    }
    callDurationRef.current = 0;

    peerConnectionsRef.current.forEach((pc) => {
      try {
        pc.onicecandidate = null;
        pc.ontrack = null;
        pc.onconnectionstatechange = null;
        pc.close();
      } catch {
        // Ignore close errors.
      }
    });
    peerConnectionsRef.current.clear();
    pendingIceCandidatesRef.current.clear();

    stopMediaStream(localCallStreamRef.current);
    localCallStreamRef.current = null;
    cameraTrackRef.current = null;
    if (screenTrackRef.current) {
      try {
        screenTrackRef.current.stop();
      } catch {
        // Ignore stop errors.
      }
      screenTrackRef.current = null;
    }

    setLocalCallStream(null);
    setRemoteCallStreams({});
    setPeerCallStates({});
    setCallElapsedSeconds(0);
    setIsCallMuted(false);
    setIsCallVideoOn(false);
    setIsScreenSharing(false);
    setCallError("");
    setActiveCall(null);
  }, [stopRingtonePlayback]);

  // Cleanup active call streams/peers on unmount.
  useEffect(() => {
    return () => {
      cleanupCallResources();
    };
  }, [cleanupCallResources]);

  const startCallDurationClock = useCallback(() => {
    if (callDurationTimerRef.current) return;
    callDurationRef.current = 0;
    setCallElapsedSeconds(0);
    callDurationTimerRef.current = window.setInterval(() => {
      callDurationRef.current += 1;
      setCallElapsedSeconds(callDurationRef.current);
    }, 1000);
  }, []);

  const broadcastMediaState = useCallback(
    (callId, { muted, videoOn, screenSharing }) => {
      if (!callId) return;
      const targetIds = (activeCallRef.current?.participants || [])
        .map((p) => p?.id)
        .filter((id) => id && id !== currentUser.id);
      broadcastCallRecipients(targetIds, "call_media_state", {
        callId,
        userId: currentUser.id,
        isMuted: muted,
        isVideoOn: videoOn,
        isScreenSharing: screenSharing,
      });
    },
    [broadcastCallRecipients, currentUser.id]
  );

  const createOrGetPeerConnection = useCallback(
    (callId, peerUserId) => {
      const existing = peerConnectionsRef.current.get(peerUserId);
      if (existing) return existing;

      const pc = new RTCPeerConnection(getRtcConfiguration());

      if (localCallStreamRef.current) {
        localCallStreamRef.current.getTracks().forEach((track) => {
          pc.addTrack(track, localCallStreamRef.current);
        });
      }

      pc.onicecandidate = (event) => {
        if (!event.candidate || !peerUserId) return;
        broadcastCallRecipients([peerUserId], "call_signal", {
          callId,
          fromUserId: currentUser.id,
          targetUserId: peerUserId,
          candidate: event.candidate.toJSON(),
        });
      };

      pc.ontrack = (event) => {
        const incomingStream =
          event.streams?.[0] || new MediaStream([event.track]);

        const syncRemoteStream = () => {
          setRemoteCallStreams((prev) => ({
            ...prev,
            [peerUserId]: new MediaStream(incomingStream.getTracks()),
          }));
        };

        if (event.track) {
          event.track.onended = () => syncRemoteStream();
          event.track.onmute = () => syncRemoteStream();
          event.track.onunmute = () => syncRemoteStream();
        }

        setRemoteCallStreams((prev) => ({
          ...prev,
          [peerUserId]: incomingStream,
        }));
        setPeerCallStates((prev) => ({
          ...prev,
          [peerUserId]: {
            ...(prev[peerUserId] || {}),
            connected: true,
          },
        }));
      };

      pc.onconnectionstatechange = () => {
        const state = pc.connectionState;
        if (state === "connected") {
          setPeerCallStates((prev) => ({
            ...prev,
            [peerUserId]: {
              ...(prev[peerUserId] || {}),
              connected: true,
            },
          }));
        } else if (state === "failed" || state === "closed") {
          setRemoteCallStreams((prev) => {
            if (!prev[peerUserId]) return prev;
            const next = { ...prev };
            delete next[peerUserId];
            return next;
          });
        }
      };

      peerConnectionsRef.current.set(peerUserId, pc);
      return pc;
    },
    [broadcastCallRecipients, currentUser.id]
  );

  const sendOfferToPeer = useCallback(
    async (callId, peerUserId) => {
      try {
        const pc = createOrGetPeerConnection(callId, peerUserId);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        broadcastCallRecipients([peerUserId], "call_signal", {
          callId,
          fromUserId: currentUser.id,
          targetUserId: peerUserId,
          description: pc.localDescription?.toJSON?.() || offer,
        });
      } catch {
        setCallError("Connection negotiation failed with participant.");
      }
    },
    [broadcastCallRecipients, createOrGetPeerConnection, currentUser.id]
  );

  const renegotiateAllPeers = useCallback(async () => {
    const call = activeCallRef.current;
    if (!call?.callId) return;
    const entries = Array.from(peerConnectionsRef.current.entries());
    for (const [peerId, pc] of entries) {
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        broadcastCallRecipients([peerId], "call_signal", {
          callId: call.callId,
          fromUserId: currentUser.id,
          targetUserId: peerId,
          description: pc.localDescription?.toJSON?.() || offer,
        });
      } catch {
        // Ignore single-peer renegotiation errors.
      }
    }
  }, [broadcastCallRecipients, currentUser.id]);

  async function handleStartCall({
    conversationId = null,
    targetParticipants = [],
    callType = "audio",
    isGroup = false,
    title = "Call",
    avatarUrl = "",
  }) {
    if (activeCallRef.current) {
      setCallError("You are already in an active call.");
      return;
    }

    const validCallees = targetParticipants.filter(
      (p) => p?.id && p.id !== currentUser.id
    );
    if (validCallees.length === 0) {
      setChatError("No recipient available to call.");
      return;
    }

    const callId = `call-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const mediaRes = await acquireCallMedia({ video: callType === "video" });
    if (!mediaRes.stream) {
      setChatError(mediaRes.errorMessage || "Unable to access microphone.");
      return;
    }

    localCallStreamRef.current = mediaRes.stream;
    cameraTrackRef.current = mediaRes.stream.getVideoTracks()[0] || null;
    setLocalCallStream(mediaRes.stream);
    setIsCallMuted(false);
    setIsCallVideoOn(mediaRes.hasVideo);
    setIsScreenSharing(false);
    setCallError(mediaRes.errorMessage || "");

    const participantList = [
      currentUser,
      ...validCallees.filter(
        (p, idx, arr) => arr.findIndex((x) => x.id === p.id) === idx
      ),
    ];

    const callSession = {
      callId,
      conversationId,
      callType,
      isGroup,
      title,
      avatarUrl,
      direction: "outgoing",
      status: "ringing",
      participants: participantList,
    };

    activeCallRef.current = callSession;
    setActiveCall(callSession);
    setIncomingCall(null);

    stopRingtonePlayback();
    ringtoneStopRef.current = startRingtone("outgoing");

    const calleeIds = validCallees.map((p) => p.id);
    const localLog = {
      id: callId,
      call_id: callId,
      conversation_id: conversationId,
      caller_id: currentUser.id,
      callee_ids: calleeIds,
      call_type: callType,
      is_group: isGroup,
      title,
      status: "ringing",
      started_at: new Date().toISOString(),
      duration_seconds: 0,
    };
    setCallLogs((prev) => {
      const next = [localLog, ...prev];
      persistLocalCallLogs(next);
      return next;
    });

    fetch("/api/chat/calls", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        callId,
        conversationId,
        calleeIds,
        participants: participantList,
        callType,
        isGroup,
        title,
        avatarUrl,
      }),
    }).catch(() => { });

    broadcastCallRecipients(calleeIds, "call_invite", {
      callId,
      conversationId,
      caller: currentUser,
      calleeIds,
      participants: participantList,
      callType,
      isGroup,
      title: isGroup ? title : currentUser.displayName,
      avatarUrl: isGroup ? avatarUrl : currentUser.avatarUrl || "",
    });

    // Mark as missed if nobody answers within 35 seconds.
    callRingTimeoutRef.current = window.setTimeout(() => {
      const current = activeCallRef.current;
      if (current?.callId === callId && current.status === "ringing") {
        broadcastCallRecipients(calleeIds, "call_end", {
          callId,
          fromUserId: currentUser.id,
          isGroup,
        });
        updateCallLogEntry(callId, "missed", 0);
        cleanupCallResources();
        setToastNotification({
          id: `missed-${callId}`,
          conversationId,
          title,
          body: "No answer",
          avatarUrl,
        });
      }
    }, 35000);
  }

  function handleStartConversationCall(callType) {
    if (!activeConversation) return;
    const info = getConversationDisplay(activeConversation, currentUser.id);
    const targetParticipants = (activeConversation.participants || []).filter(
      (p) => p.id !== currentUser.id
    );
    handleStartCall({
      conversationId: activeConversation.id,
      targetParticipants,
      callType,
      isGroup: info.isGroup,
      title: info.title,
      avatarUrl: info.isGroup
        ? activeConversation.avatarUrl || ""
        : info.peer?.avatarUrl || "",
    });
  }

  async function handleAcceptIncomingCall() {
    const invite = incomingCallRef.current;
    if (!invite) return;

    stopRingtonePlayback();

    const mediaRes = await acquireCallMedia({
      video: invite.callType === "video",
    });
    if (!mediaRes.stream) {
      setChatError(mediaRes.errorMessage || "Unable to access microphone.");
      return;
    }

    localCallStreamRef.current = mediaRes.stream;
    cameraTrackRef.current = mediaRes.stream.getVideoTracks()[0] || null;
    setLocalCallStream(mediaRes.stream);
    setIsCallMuted(false);
    setIsCallVideoOn(mediaRes.hasVideo);
    setIsScreenSharing(false);
    setCallError(mediaRes.errorMessage || "");

    const participantList = [
      ...(invite.participants || []),
      ...(invite.participants?.some((p) => p.id === currentUser.id)
        ? []
        : [currentUser]),
    ];

    const isIncomingGroup = Boolean(invite.isGroup);
    const callerInfo = invite.caller?.id
      ? usersById.get(invite.caller.id) || invite.caller
      : invite.caller;

    const callSession = {
      callId: invite.callId,
      conversationId: invite.conversationId || null,
      callType: invite.callType,
      isGroup: isIncomingGroup,
      title: isIncomingGroup
        ? invite.title || callerInfo?.displayName || "Group Call"
        : callerInfo?.displayName || invite.title || "Call",
      avatarUrl: isIncomingGroup
        ? invite.avatarUrl || callerInfo?.avatarUrl || ""
        : callerInfo?.avatarUrl || invite.avatarUrl || "",
      direction: "incoming",
      status: "connected",
      participants: participantList,
    };

    activeCallRef.current = callSession;
    setActiveCall(callSession);
    setIncomingCall(null);
    startCallDurationClock();
    updateCallLogEntry(invite.callId, "answered", 0);

    // Notify only participants in this call that we joined and announce our media state.
    const joinTargets = [
      invite.caller?.id,
      ...(Array.isArray(invite.calleeIds) ? invite.calleeIds : []),
    ];
    broadcastCallRecipients(joinTargets, "call_join", {
      callId: invite.callId,
      user: currentUser,
      isVideoOn: mediaRes.hasVideo,
      isMuted: false,
    });

    if (invite.caller?.id) {
      setPeerCallStates((prev) => ({
        ...prev,
        [invite.caller.id]: {
          ...(prev[invite.caller.id] || {}),
          connected: true,
        },
      }));
      createOrGetPeerConnection(invite.callId, invite.caller.id);
      if (currentUser.id < invite.caller.id) {
        await sendOfferToPeer(invite.callId, invite.caller.id);
      }
    }
  }

  function handleDeclineIncomingCall() {
    const invite = incomingCallRef.current;
    if (!invite) return;
    stopRingtonePlayback();
    setIncomingCall(null);

    const declineTargets = [
      invite.caller?.id,
      ...(Array.isArray(invite.calleeIds) ? invite.calleeIds : []),
    ];
    broadcastCallRecipients(declineTargets, "call_decline", {
      callId: invite.callId,
      fromUserId: currentUser.id,
      isGroup: Boolean(invite.isGroup),
    });
    updateCallLogEntry(invite.callId, "rejected", 0);
  }

  function handleEndActiveCall() {
    const call = activeCallRef.current;
    if (!call) return;

    const duration = callDurationRef.current;
    const finalStatus = call.status === "connected" ? "ended" : "missed";
    const endTargets = [
      ...(call.participants || []).map((p) => p?.id),
      ...(Array.isArray(call.calleeIds) ? call.calleeIds : []),
    ];

    broadcastCallRecipients(endTargets, "call_end", {
      callId: call.callId,
      fromUserId: currentUser.id,
      isGroup: Boolean(call.isGroup),
    });

    updateCallLogEntry(call.callId, finalStatus, duration);
    cleanupCallResources();
  }

  function handleToggleCallMute() {
    const nextMuted = !isCallMuted;
    localCallStreamRef.current?.getAudioTracks().forEach((track) => {
      track.enabled = !nextMuted;
    });
    setIsCallMuted(nextMuted);
    if (activeCallRef.current?.callId) {
      broadcastMediaState(activeCallRef.current.callId, {
        muted: nextMuted,
        videoOn: isCallVideoOn,
        screenSharing: isScreenSharing,
      });
    }
  }

  async function replaceVideoTrackAcrossPeers(newTrack) {
    const entries = Array.from(peerConnectionsRef.current.entries());
    let needsRenegotiation = false;

    for (const [, pc] of entries) {
      const videoTransceiver = pc.getTransceivers
        ? pc.getTransceivers().find(
            (t) =>
              t.sender?.track?.kind === "video" ||
              t.receiver?.track?.kind === "video"
          )
        : null;
      const videoSender =
        videoTransceiver?.sender ||
        pc.getSenders().find((sender) => sender.track?.kind === "video");

      if (videoSender) {
        await videoSender.replaceTrack(newTrack || null);
      } else if (newTrack && localCallStreamRef.current) {
        pc.addTrack(newTrack, localCallStreamRef.current);
        needsRenegotiation = true;
      }
    }

    if (needsRenegotiation) {
      await renegotiateAllPeers();
    }
  }

  async function stopScreenShare({ broadcast = true } = {}) {
    if (screenTrackRef.current) {
      const trackToStop = screenTrackRef.current;
      screenTrackRef.current = null;
      trackToStop.onended = null;
      try {
        trackToStop.stop();
      } catch {
        // Ignore stop errors.
      }
    }

    if (localCallStreamRef.current) {
      localCallStreamRef.current.getVideoTracks().forEach((t) => {
        if (t !== cameraTrackRef.current) {
          localCallStreamRef.current.removeTrack(t);
        }
      });

      const cameraIsLiveAndOn =
        Boolean(isCallVideoOnRef.current) &&
        Boolean(cameraTrackRef.current) &&
        cameraTrackRef.current.readyState === "live";

      if (cameraTrackRef.current && cameraTrackRef.current.readyState === "live") {
        if (
          !localCallStreamRef.current
            .getVideoTracks()
            .includes(cameraTrackRef.current)
        ) {
          localCallStreamRef.current.addTrack(cameraTrackRef.current);
        }
        cameraTrackRef.current.enabled = Boolean(isCallVideoOnRef.current);
      }

      await replaceVideoTrackAcrossPeers(
        cameraIsLiveAndOn ? cameraTrackRef.current : null
      );

      setLocalCallStream(
        new MediaStream(localCallStreamRef.current.getTracks())
      );
    } else {
      await replaceVideoTrackAcrossPeers(null);
    }

    isScreenSharingRef.current = false;
    setIsScreenSharing(false);

    const call = activeCallRef.current;
    if (broadcast && call?.callId) {
      broadcastMediaState(call.callId, {
        muted: Boolean(isCallMutedRef.current),
        videoOn: Boolean(isCallVideoOnRef.current),
        screenSharing: false,
      });
    }
  }

  async function handleToggleCallVideo() {
    const call = activeCallRef.current;
    if (!call) return;

    if (isScreenSharingRef.current || screenTrackRef.current) {
      await stopScreenShare({ broadcast: false });
    }

    const nextVideoOn = !isCallVideoOn;
    if (nextVideoOn) {
      let camTrack = cameraTrackRef.current;
      if (!camTrack || camTrack.readyState !== "live") {
        try {
          const camStream = await navigator.mediaDevices.getUserMedia({
            video: {
              width: { ideal: 1280 },
              height: { ideal: 720 },
              facingMode: "user",
            },
          });
          camTrack = camStream.getVideoTracks()[0];
          if (camTrack && localCallStreamRef.current) {
            localCallStreamRef.current.getVideoTracks().forEach((t) => {
              localCallStreamRef.current.removeTrack(t);
            });
            localCallStreamRef.current.addTrack(camTrack);
            cameraTrackRef.current = camTrack;
          }
        } catch {
          setCallError("Unable to turn on camera.");
          return;
        }
      }

      if (camTrack) {
        camTrack.enabled = true;
        await replaceVideoTrackAcrossPeers(camTrack);
      }
      setLocalCallStream(
        localCallStreamRef.current
          ? new MediaStream(localCallStreamRef.current.getTracks())
          : null
      );
      setIsCallVideoOn(true);
      broadcastMediaState(call.callId, {
        muted: isCallMuted,
        videoOn: true,
        screenSharing: false,
      });
    } else {
      if (cameraTrackRef.current) {
        cameraTrackRef.current.enabled = false;
      }
      setIsCallVideoOn(false);
      broadcastMediaState(call.callId, {
        muted: isCallMuted,
        videoOn: false,
        screenSharing: false,
      });
    }
  }

  async function handleToggleScreenShare(
    displaySurface = "monitor",
    sourceId = null
  ) {
    const call = activeCallRef.current;
    if (!call) return;

    if (isScreenSharingRef.current || screenTrackRef.current) {
      await stopScreenShare({ broadcast: true });
      return;
    }

    try {
      setCallError("");
      const displayStream = await acquireScreenShareStream({
        displaySurface,
        sourceId,
      });
      const screenTrack = displayStream.getVideoTracks()[0];
      if (!screenTrack) return;

      screenTrackRef.current = screenTrack;
      if (localCallStreamRef.current) {
        localCallStreamRef.current.getVideoTracks().forEach((t) => {
          if (t !== cameraTrackRef.current) {
            localCallStreamRef.current.removeTrack(t);
          }
        });
        localCallStreamRef.current.addTrack(screenTrack);
        setLocalCallStream(
          new MediaStream(localCallStreamRef.current.getTracks())
        );
      }
      await replaceVideoTrackAcrossPeers(screenTrack);
      isScreenSharingRef.current = true;
      setIsScreenSharing(true);

      screenTrack.onended = () => {
        if (screenTrackRef.current === screenTrack) {
          stopScreenShare({ broadcast: true });
        }
      };

      broadcastMediaState(call.callId, {
        muted: Boolean(isCallMutedRef.current),
        videoOn: Boolean(isCallVideoOnRef.current),
        screenSharing: true,
      });
    } catch (err) {
      if (
        err instanceof Error &&
        (err.name === "NotAllowedError" || err.name === "AbortError")
      ) {
        return;
      }
      setCallError(
        err instanceof Error && err.message
          ? `Unable to share screen: ${err.message}`
          : "Screen sharing was cancelled or unavailable."
      );
    }
  }

  function handleInviteUserToCall(targetUser) {
    const call = activeCallRef.current;
    if (!call || !targetUser?.id) return;

    const alreadyInvited = call.participants?.some(
      (p) => p.id === targetUser.id
    );
    if (alreadyInvited) return;

    const updatedParticipants = [...(call.participants || []), targetUser];
    const updatedCall = {
      ...call,
      isGroup: true,
      participants: updatedParticipants,
    };
    activeCallRef.current = updatedCall;
    setActiveCall(updatedCall);

    const inviteTitle = call.isGroup
      ? call.title
      : `${currentUser.displayName} & ${call.title}`;

    broadcastCallRecipients([targetUser.id], "call_invite", {
      callId: call.callId,
      conversationId: call.conversationId,
      caller: currentUser,
      calleeIds: [targetUser.id],
      participants: updatedParticipants,
      callType: call.callType,
      isGroup: true,
      title: inviteTitle,
      avatarUrl: call.isGroup ? call.avatarUrl : currentUser.avatarUrl || "",
    });
  }

  useEffect(() => {
    callSignalHandlersRef.current = {
      onInvite: (payload) => {
        if (!payload?.callId || !Array.isArray(payload.calleeIds)) return;
        if (!payload.calleeIds.includes(currentUser.id)) return;
        if (payload.caller?.id === currentUser.id) return;
        if (handledCallInvitesRef.current.has(payload.callId)) return;
        handledCallInvitesRef.current.add(payload.callId);

        if (activeCallRef.current || incomingCallRef.current) {
          if (payload.caller?.id) {
            broadcastCallRecipients([payload.caller.id], "call_busy", {
              callId: payload.callId,
              fromUserId: currentUser.id,
              targetUserId: payload.caller?.id,
            });
          }
          return;
        }

        const callerProfile = payload.caller?.id
          ? usersById.get(payload.caller.id) || payload.caller
          : payload.caller;
        const isGroupInvite = Boolean(payload.isGroup);
        const incomingTitle = isGroupInvite
          ? payload.title || callerProfile?.displayName || "Group Call"
          : callerProfile?.displayName || payload.title || "Incoming Call";
        const incomingAvatar = isGroupInvite
          ? payload.avatarUrl || callerProfile?.avatarUrl || ""
          : callerProfile?.avatarUrl || payload.avatarUrl || "";

        const localLog = {
          id: payload.callId,
          call_id: payload.callId,
          conversation_id: payload.conversationId || null,
          caller_id: payload.caller?.id,
          callee_ids: payload.calleeIds,
          call_type: payload.callType === "video" ? "video" : "audio",
          is_group: isGroupInvite,
          title: incomingTitle,
          status: "ringing",
          started_at: new Date().toISOString(),
          duration_seconds: 0,
        };

        setCallLogs((prev) => {
          if (prev.some((l) => l.call_id === payload.callId)) return prev;
          const next = [localLog, ...prev];
          persistLocalCallLogs(next);
          return next;
        });

        setIncomingCall({
          ...payload,
          caller: callerProfile,
          title: incomingTitle,
          avatarUrl: incomingAvatar,
        });
        stopRingtonePlayback();
        ringtoneStopRef.current = startRingtone("incoming");

        showBrowserDesktopNotification({
          title: incomingTitle,
          body:
            payload.callType === "video"
              ? "Incoming video call..."
              : "Incoming voice call...",
          icon: incomingAvatar,
          conversationId: payload.conversationId,
        });

        callRingTimeoutRef.current = window.setTimeout(() => {
          if (incomingCallRef.current?.callId === payload.callId) {
            stopRingtonePlayback();
            setIncomingCall(null);
            updateCallLogEntry(payload.callId, "missed", 0);
          }
        }, 35000);
      },

      onJoin: async (payload) => {
        const call = activeCallRef.current;
        if (!call || payload?.callId !== call.callId) return;
        const joiner = payload.user;
        if (!joiner?.id || joiner.id === currentUser.id) return;

        stopRingtonePlayback();
        startCallDurationClock();
        updateCallLogEntry(call.callId, "answered", 0);

        setActiveCall((prev) => {
          if (!prev || prev.callId !== call.callId) return prev;
          const hasMember = prev.participants?.some((p) => p.id === joiner.id);
          const next = {
            ...prev,
            status: "connected",
            participants: hasMember
              ? prev.participants
              : [...(prev.participants || []), joiner],
          };
          activeCallRef.current = next;
          return next;
        });

        setPeerCallStates((prev) => ({
          ...prev,
          [joiner.id]: {
            ...(prev[joiner.id] || {}),
            connected: true,
            isMuted: Boolean(payload.isMuted),
            isVideoOn: Boolean(payload.isVideoOn),
          },
        }));

        // Let the new participant know our current mute/video state too.
        broadcastMediaState(call.callId, {
          muted: isCallMuted,
          videoOn: isCallVideoOn,
          screenSharing: isScreenSharing,
        });

        createOrGetPeerConnection(call.callId, joiner.id);
        if (currentUser.id < joiner.id) {
          await sendOfferToPeer(call.callId, joiner.id);
        }
      },

      onSignal: async (payload) => {
        const call = activeCallRef.current;
        if (
          !call ||
          payload?.callId !== call.callId ||
          payload?.targetUserId !== currentUser.id ||
          !payload?.fromUserId
        ) {
          return;
        }

        const peerId = payload.fromUserId;
        const pc = createOrGetPeerConnection(call.callId, peerId);

        if (payload.description) {
          try {
            const desc = new RTCSessionDescription(payload.description);
            if (desc.type === "offer") {
              await pc.setRemoteDescription(desc);
              const queued = pendingIceCandidatesRef.current.get(peerId) || [];
              pendingIceCandidatesRef.current.delete(peerId);
              for (const cand of queued) {
                await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => { });
              }
              const answer = await pc.createAnswer();
              await pc.setLocalDescription(answer);
              broadcastCallRecipients([peerId], "call_signal", {
                callId: call.callId,
                fromUserId: currentUser.id,
                targetUserId: peerId,
                description: pc.localDescription?.toJSON?.() || answer,
              });
            } else if (desc.type === "answer") {
              if (pc.signalingState === "have-local-offer") {
                await pc.setRemoteDescription(desc);
                const queued =
                  pendingIceCandidatesRef.current.get(peerId) || [];
                pendingIceCandidatesRef.current.delete(peerId);
                for (const cand of queued) {
                  await pc
                    .addIceCandidate(new RTCIceCandidate(cand))
                    .catch(() => { });
                }
              }
            }
          } catch {
            // Ignore transient SDP race errors.
          }
        } else if (payload.candidate) {
          if (pc.remoteDescription) {
            await pc
              .addIceCandidate(new RTCIceCandidate(payload.candidate))
              .catch(() => { });
          } else {
            const list = pendingIceCandidatesRef.current.get(peerId) || [];
            list.push(payload.candidate);
            pendingIceCandidatesRef.current.set(peerId, list);
          }
        }
      },

      onMediaState: (payload) => {
        const call = activeCallRef.current;
        if (!call || payload?.callId !== call.callId || !payload?.userId) {
          return;
        }
        setPeerCallStates((prev) => ({
          ...prev,
          [payload.userId]: {
            ...(prev[payload.userId] || {}),
            isMuted: Boolean(payload.isMuted),
            isVideoOn: Boolean(payload.isVideoOn),
            isScreenSharing: Boolean(payload.isScreenSharing),
          },
        }));
      },

      onDecline: (payload) => {
        const call = activeCallRef.current;
        if (!call || payload?.callId !== call.callId) return;
        if (!call.isGroup) {
          updateCallLogEntry(call.callId, "rejected", 0);
          cleanupCallResources();
          setToastNotification({
            id: `decline-${call.callId}`,
            conversationId: call.conversationId,
            title: call.title,
            body: "Call declined",
            avatarUrl: call.avatarUrl,
          });
        }
      },

      onBusy: (payload) => {
        const call = activeCallRef.current;
        if (
          !call ||
          payload?.callId !== call.callId ||
          payload?.targetUserId !== currentUser.id
        ) {
          return;
        }
        if (!call.isGroup) {
          updateCallLogEntry(call.callId, "missed", 0);
          cleanupCallResources();
          setToastNotification({
            id: `busy-${call.callId}`,
            conversationId: call.conversationId,
            title: call.title,
            body: "User is on another call",
            avatarUrl: call.avatarUrl,
          });
        }
      },

      onEnd: (payload) => {
        if (incomingCallRef.current?.callId === payload?.callId) {
          stopRingtonePlayback();
          setIncomingCall(null);
          updateCallLogEntry(payload.callId, "missed", 0);
          return;
        }

        const call = activeCallRef.current;
        if (!call || payload?.callId !== call.callId) return;

        const leaverId = payload.fromUserId;
        const pc = peerConnectionsRef.current.get(leaverId);
        if (pc) {
          try {
            pc.close();
          } catch {
            // Ignore close errors.
          }
          peerConnectionsRef.current.delete(leaverId);
        }

        setRemoteCallStreams((prev) => {
          if (!prev[leaverId]) return prev;
          const next = { ...prev };
          delete next[leaverId];
          return next;
        });

        if (!call.isGroup || peerConnectionsRef.current.size === 0) {
          const duration = callDurationRef.current;
          const finalStatus = call.status === "connected" ? "ended" : "missed";
          updateCallLogEntry(call.callId, finalStatus, duration);
          cleanupCallResources();
        }
      },
    };
  });

  function emitTyping(conversationId, isTyping) {
    if (!conversationId) return;
    broadcastToConversation(conversationId, "typing", {
      conversationId,
      userId: currentUser.id,
      name: currentUser.displayName,
      isTyping,
    });
  }

  function handleDraftChange(value) {
    setDraftText(value);
    if (!activeConversationId) return;

    const now = Date.now();
    if (value.trim().length > 0 && now - lastTypingSentAtRef.current > 1000) {
      lastTypingSentAtRef.current = now;
      emitTyping(activeConversationId, true);
    }

    if (typingStopTimerRef.current) {
      window.clearTimeout(typingStopTimerRef.current);
    }

    if (value.trim().length === 0) {
      emitTyping(activeConversationId, false);
      return;
    }

    typingStopTimerRef.current = window.setTimeout(() => {
      emitTyping(activeConversationId, false);
    }, 2200);
  }

  async function handleWishHappyBirthday(birthdayUser) {
    if (!birthdayUser?.id) return;
    await handleStartDirectChat(birthdayUser.id);
    const wishText = formatBirthdayWishMessage(birthdayUser);
    setDraftText((prev) => (prev.trim() ? prev : wishText));
    window.requestAnimationFrame(() => {
      if (draftInputRef.current) {
        draftInputRef.current.focus();
      }
    });
  }

  async function handleStartDirectChat(targetUserId) {
    setChatError("");
    const existing = conversations.find(
      (conv) =>
        conv.type === "direct" &&
        conv.participants.some((p) => p.id === targetUserId)
    );

    if (existing) {
      setActiveConversationId(existing.id);
      if (
        !String(existing.id).startsWith("direct:") &&
        !messagesByConv[existing.id]
      ) {
        await loadMessages(existing.id);
      }
      return;
    }

    if (pendingDirectChatPeersRef.current.has(targetUserId)) {
      return;
    }
    pendingDirectChatPeersRef.current.add(targetUserId);

    try {
      const peer = usersById.get(targetUserId);
      const localConvId = `direct:${[currentUser.id, targetUserId].sort().join(":")}`;

      if (!chatTablesReady) {
        const localConv = {
          id: localConvId,
          type: "direct",
          name: null,
          avatarUrl: null,
          createdBy: currentUser.id,
          lastMessageAt: new Date().toISOString(),
          participants: [currentUser, peer].filter(Boolean),
          lastMessage: null,
        };
        setConversations((prev) =>
          dedupeDirectConversations(
            prev.some((c) => c.id === localConvId) ? prev : [localConv, ...prev],
            currentUser.id
          )
        );
        setActiveConversationId(localConvId);
        setMessagesByConv((prev) => ({
          ...prev,
          [localConvId]: prev[localConvId] || [],
        }));
        return;
      }

      const res = await fetch("/api/chat/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "direct", targetUserId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 503) {
          setChatTablesReady(false);
          const localConv = {
            id: localConvId,
            type: "direct",
            name: null,
            avatarUrl: null,
            createdBy: currentUser.id,
            lastMessageAt: new Date().toISOString(),
            participants: [currentUser, peer].filter(Boolean),
            lastMessage: null,
          };
          setConversations((prev) =>
            dedupeDirectConversations(
              prev.some((c) => c.id === localConvId) ? prev : [localConv, ...prev],
              currentUser.id
            )
          );
          setActiveConversationId(localConvId);
          setMessagesByConv((prev) => ({
            ...prev,
            [localConvId]: prev[localConvId] || [],
          }));
          return;
        }
        setChatError(data?.error || "Unable to open direct chat.");
        return;
      }

      const conv = data.conversation;
      persistCachedNewChat(conv);
      setConversations((prev) =>
        dedupeDirectConversations(
          prev.some((c) => c.id === conv.id) ? prev : [conv, ...prev],
          currentUser.id
        )
      );
      setActiveConversationId(conv.id);
      setMessagesByConv((prev) => ({ ...prev, [conv.id]: prev[conv.id] || [] }));

      const recipientIds = extractRecipientIds(conv, currentUser.id);
      broadcastToConversation(
        conv.id,
        "conversation_created",
        {
          conversationId: conv.id,
          conversation: conv,
          recipientIds,
        },
        recipientIds
      );
    } finally {
      pendingDirectChatPeersRef.current.delete(targetUserId);
    }
  }

  async function handleCreateGroup({ name, memberIds, avatarFile = null }) {
    if (!chatTablesReady) {
      const localGroupId = `group:${Date.now()}`;
      const localConv = {
        id: localGroupId,
        type: "group",
        name,
        avatarUrl: null,
        createdBy: currentUser.id,
        lastMessageAt: new Date().toISOString(),
        participants: [currentUser.id, ...memberIds]
          .map((id) => usersById.get(id))
          .filter(Boolean),
        lastMessage: null,
      };
      persistCachedNewChat(localConv);
      setConversations((prev) => [localConv, ...prev]);
      setActiveConversationId(localGroupId);
      setMessagesByConv((prev) => ({ ...prev, [localGroupId]: [] }));
      return;
    }

    let res;
    if (avatarFile) {
      const formData = new FormData();
      formData.append("type", "group");
      formData.append("name", name);
      formData.append("memberIds", JSON.stringify(memberIds));
      formData.append("avatar", avatarFile);
      res = await fetch("/api/chat/conversations", {
        method: "POST",
        body: formData,
      });
    } else {
      res = await fetch("/api/chat/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "group", name, memberIds }),
      });
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || "Unable to create group.");
    }

    const conv = data.conversation;
    persistCachedNewChat(conv);
    setConversations((prev) => [conv, ...prev]);
    setActiveConversationId(conv.id);
    setMessagesByConv((prev) => ({ ...prev, [conv.id]: [] }));

    const recipientIds = extractRecipientIds(conv, currentUser.id);
    broadcastToConversation(
      conv.id,
      "conversation_created",
      {
        conversationId: conv.id,
        conversation: conv,
        recipientIds,
      },
      recipientIds
    );
  }

  async function handleUpdateGroupAvatar(conversationId, file) {
    if (!conversationId || !file) return;
    if (String(conversationId).startsWith("group:")) {
      throw new Error("Send a message or set up database tables before uploading a group photo.");
    }

    const formData = new FormData();
    formData.append("conversationId", conversationId);
    formData.append("avatar", file);

    const res = await fetch("/api/chat/conversations", {
      method: "PATCH",
      body: formData,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || "Unable to update group photo.");
    }

    setConversations((prev) =>
      prev.map((c) =>
        c.id === conversationId
          ? { ...c, avatarUrl: data.avatarUrl, name: data.name || c.name }
          : c
      )
    );

    broadcastToConversation(conversationId, "conversation_updated", {
      conversationId,
      avatarUrl: data.avatarUrl,
      name: data.name,
    });
  }

  function handlePickAttachmentType(type) {
    setIsAttachmentOpen(false);
    setIsEmojiOpen(false);
    if (type === "image") photoInputRef.current?.click();
    else if (type === "video") videoInputRef.current?.click();
    else if (type === "document") docInputRef.current?.click();
  }

  function handleInsertEmoji(emoji) {
    if (!emoji) return;
    const input = draftInputRef.current;
    let nextDraft = `${draftText}${emoji}`;
    let nextCaret = nextDraft.length;

    if (
      input &&
      typeof input.selectionStart === "number" &&
      typeof input.selectionEnd === "number"
    ) {
      const start = input.selectionStart;
      const end = input.selectionEnd;
      nextDraft = `${draftText.slice(0, start)}${emoji}${draftText.slice(end)}`;
      nextCaret = start + emoji.length;
    }

    handleDraftChange(nextDraft);

    setRecentEmojis((prev) => {
      const next = [emoji, ...prev.filter((item) => item !== emoji)].slice(0, 18);
      try {
        window.localStorage.setItem(
          `pingme_recent_emojis_${currentUser.id}`,
          JSON.stringify(next)
        );
      } catch {
        // Ignore storage quota errors.
      }
      return next;
    });

    window.requestAnimationFrame(() => {
      if (draftInputRef.current) {
        draftInputRef.current.focus();
        draftInputRef.current.setSelectionRange(nextCaret, nextCaret);
      }
    });
  }

  function handleTogglePinChat(conversationId) {
    const current = Boolean(chatPrefs[conversationId]?.isPinned);
    updateConversationPreference(conversationId, { isPinned: !current });
  }

  function handleToggleFavouriteChat(conversationId) {
    const current = Boolean(chatPrefs[conversationId]?.isFavourite);
    updateConversationPreference(conversationId, { isFavourite: !current });
  }

  function handleToggleUnreadChat(conversationId) {
    const currentlyUnread =
      Boolean(chatPrefs[conversationId]?.isUnread) ||
      (unreadCountByConv[conversationId] || 0) > 0;
    if (currentlyUnread) {
      setUnreadCountByConv((prev) => {
        if (!prev[conversationId]) return prev;
        const next = { ...prev };
        delete next[conversationId];
        return next;
      });
    }
    updateConversationPreference(conversationId, { isUnread: !currentlyUnread });
  }

  function handleSetMuteChatUntil(conversationId, mutedUntil) {
    updateConversationPreference(conversationId, { mutedUntil });
  }

  function saveNotesToStorage(nextNotes) {
    try {
      window.localStorage.setItem(
        `pingme_calendar_notes_${currentUser.id}`,
        JSON.stringify(nextNotes)
      );
    } catch {
      // Ignore storage quota errors.
    }
  }

  async function handleAddCalendarNote(payload) {
    const res = await fetch("/api/calendar/notes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || "Unable to save calendar note.");
    }
    const created = data?.note || {
      id: `local-${Date.now()}`,
      ...payload,
      isCompleted: false,
      createdAt: new Date().toISOString(),
    };
    setCalendarNotes((prev) => {
      const next = [...prev, created];
      saveNotesToStorage(next);
      return next;
    });
  }

  async function handleToggleCalendarNoteComplete(note) {
    if (!note?.id) return;
    const nextCompleted = !note.isCompleted;
    setCalendarNotes((prev) => {
      const next = prev.map((n) =>
        n.id === note.id ? { ...n, isCompleted: nextCompleted } : n
      );
      saveNotesToStorage(next);
      return next;
    });
    try {
      await fetch("/api/calendar/notes", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: note.id, isCompleted: nextCompleted }),
      });
    } catch {
      // Optimistic localStorage state saved.
    }
  }

  async function handleToggleCalendarNoteImportant(note) {
    if (!note?.id) return;
    const nextImportant = !note.isImportant;
    setCalendarNotes((prev) => {
      const next = prev.map((n) =>
        n.id === note.id ? { ...n, isImportant: nextImportant } : n
      );
      saveNotesToStorage(next);
      return next;
    });
    try {
      await fetch("/api/calendar/notes", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: note.id, isImportant: nextImportant }),
      });
    } catch {
      // Optimistic localStorage state saved.
    }
  }

  async function handleDeleteCalendarNote(note) {
    if (!note?.id) return;
    setCalendarNotes((prev) => {
      const next = prev.filter((n) => n.id !== note.id);
      saveNotesToStorage(next);
      return next;
    });
    try {
      await fetch("/api/calendar/notes", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: note.id }),
      });
    } catch {
      // Optimistic localStorage state saved.
    }
  }

  function handleFileSelected(type, event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    if (file.size > 25 * 1024 * 1024) {
      setChatError("Attachment must be 25 MB or smaller.");
      return;
    }

    setChatError("");
    if (pendingAttachment?.previewUrl) {
      URL.revokeObjectURL(pendingAttachment.previewUrl);
    }

    const previewUrl =
      type === "image" || type === "video" ? URL.createObjectURL(file) : "";
    setPendingAttachment({ file, type, previewUrl });
  }

  async function sendConversationPayload(targetId, textToSend, attachmentToSend) {
    if (!targetId || isSending) return;
    if (!textToSend.trim() && !attachmentToSend) return;

    setChatError("");
    setIsSending(true);
    emitTyping(targetId, false);

    try {
      let targetConvId = targetId;
      let targetConv = conversations.find((c) => c.id === targetId) || activeConversation;

      // Auto-upgrade any local direct:/group: placeholder conversation to a real DB UUID
      // if the chat tables are now ready in Supabase.
      if (
        String(targetConvId).startsWith("direct:") ||
        String(targetConvId).startsWith("group:")
      ) {
        const upgradePayload =
          targetConv?.type === "group"
            ? {
              type: "group",
              name: targetConv.name,
              memberIds: (targetConv.participants || [])
                .map((p) => p.id)
                .filter((id) => id !== currentUser.id),
            }
            : {
              type: "direct",
              targetUserId: targetConv?.participants?.find(
                (p) => p.id !== currentUser.id
              )?.id,
            };

        if (
          (upgradePayload.type === "direct" && upgradePayload.targetUserId) ||
          (upgradePayload.type === "group" && upgradePayload.memberIds?.length > 0)
        ) {
          const convRes = await fetch("/api/chat/conversations", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(upgradePayload),
          });
          if (convRes.ok) {
            const convData = await convRes.json().catch(() => ({}));
            if (convData?.conversation?.id) {
              const upgraded = convData.conversation;
              const oldId = targetConvId;
              targetConvId = upgraded.id;
              targetConv = upgraded;
              setChatTablesReady(true);
              setActiveConversationId(upgraded.id);
              setConversations((prev) =>
                prev.map((c) => (c.id === oldId ? upgraded : c))
              );
              setMessagesByConv((prev) => {
                const oldMsgs = prev[oldId] || [];
                const next = { ...prev };
                delete next[oldId];
                next[upgraded.id] = next[upgraded.id] || oldMsgs;
                return next;
              });
            }
          }
        }
      }

      const recipientOnline = Boolean(
        targetConv?.participants?.some(
          (p) => p.id !== currentUser.id && onlineUserIds.has(p.id)
        )
      );

      const stillLocalOnly =
        String(targetConvId).startsWith("direct:") ||
        String(targetConvId).startsWith("group:");

      let savedMsg;
      let targetRecipientIds = extractRecipientIds(targetConv, currentUser.id);
      if (stillLocalOnly) {
        if (attachmentToSend) {
          setChatError(
            "Run 003_create_chat_tables.sql in Supabase SQL Editor, then click Send again."
          );
          return;
        }
        const nowIso = new Date().toISOString();
        savedMsg = {
          id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          conversation_id: targetConvId,
          sender_id: currentUser.id,
          content: textToSend.trim(),
          message_type: "text",
          media_url: null,
          media_name: null,
          media_size: null,
          media_mime: null,
          delivered_at: recipientOnline ? nowIso : null,
          read_at: null,
          created_at: nowIso,
        };
      } else {
        let res;
        if (attachmentToSend) {
          const formData = new FormData();
          formData.append("conversationId", targetConvId);
          formData.append("messageType", attachmentToSend.type);
          formData.append("recipientOnline", String(recipientOnline));
          if (textToSend.trim()) {
            formData.append("content", textToSend.trim());
          }
          formData.append("file", attachmentToSend.file);

          res = await fetch("/api/chat/messages", {
            method: "POST",
            body: formData,
          });
        } else {
          res = await fetch("/api/chat/messages", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              conversationId: targetConvId,
              content: textToSend.trim(),
              recipientOnline,
            }),
          });
        }

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setChatError(data?.error || "Failed to send message.");
          return;
        }

        savedMsg = data.message;
        if (Array.isArray(data.recipientIds)) {
          targetRecipientIds = data.recipientIds;
        }
        if (recipientOnline && !savedMsg.delivered_at) {
          savedMsg = { ...savedMsg, delivered_at: savedMsg.created_at };
        }
      }
      if (!attachmentToSend || attachmentToSend === pendingAttachment) {
        if (textToSend === draftText) {
          setDraftText("");
        }
        if (pendingAttachment?.previewUrl) {
          URL.revokeObjectURL(pendingAttachment.previewUrl);
        }
        setPendingAttachment(null);
      }

      setMessagesByConv((prev) => {
        const existing = prev[targetConvId] || [];
        if (existing.some((m) => m.id === savedMsg.id)) return prev;
        return { ...prev, [targetConvId]: [...existing, savedMsg] };
      });

      setConversations((prev) =>
        prev
          .map((c) =>
            c.id === targetConvId
              ? { ...c, lastMessage: savedMsg, lastMessageAt: savedMsg.created_at }
              : c
          )
          .sort(
            (a, b) =>
              new Date(b.lastMessageAt).getTime() -
              new Date(a.lastMessageAt).getTime()
          )
      );

      broadcastToConversation(
        targetConvId,
        "new_message",
        {
          message: savedMsg,
          recipientIds: targetRecipientIds,
          conversation: targetConv
            ? {
              ...targetConv,
              id: targetConvId,
              lastMessage: savedMsg,
              lastMessageAt: savedMsg.created_at,
            }
            : null,
        },
        targetRecipientIds
      );
    } catch (err) {
      setChatError(
        err instanceof Error ? err.message : "Failed to send message."
      );
    } finally {
      setIsSending(false);
    }
  }

  async function handleSendMessage(event) {
    event.preventDefault();
    setIsEmojiOpen(false);
    setIsAttachmentOpen(false);
    if (activeConversationId && chatPrefs[activeConversationId]?.isUnread) {
      updateConversationPreference(activeConversationId, { isUnread: false });
    }
    await sendConversationPayload(
      activeConversationId,
      draftText,
      pendingAttachment
    );
  }

  async function handleConfirmDeleteMessage(mode) {
    if (!deleteTargetMessage?.id || isDeletingMessage) return;

    const target = deleteTargetMessage;
    const convId = target.conversation_id;
    const isLocalOnly = String(target.id).startsWith("local-");

    setIsDeletingMessage(true);
    setDeleteMessageError("");

    try {
      if (isLocalOnly) {
        if (mode === "everyone") {
          const deletedLocal = {
            ...target,
            content: null,
            media_url: null,
            media_name: null,
            media_size: null,
            media_mime: null,
            deleted_for_everyone_at: new Date().toISOString(),
            deleted_by: currentUser.id,
          };
          setMessagesByConv((prev) => ({
            ...prev,
            [convId]: (prev[convId] || []).map((m) =>
              m.id === target.id ? deletedLocal : m
            ),
          }));
          setConversations((prev) =>
            prev.map((c) =>
              c.id === convId && c.lastMessage?.id === target.id
                ? { ...c, lastMessage: deletedLocal }
                : c
            )
          );
        } else {
          const remaining = (messagesByConv[convId] || []).filter(
            (m) => m.id !== target.id
          );
          setMessagesByConv((prev) => ({ ...prev, [convId]: remaining }));
          setConversations((prev) =>
            prev.map((c) =>
              c.id === convId && c.lastMessage?.id === target.id
                ? {
                  ...c,
                  lastMessage: remaining[remaining.length - 1] || null,
                }
                : c
            )
          );
        }
        setDeleteTargetMessage(null);
        return;
      }

      const res = await fetch("/api/chat/messages", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messageId: target.id,
          mode,
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setDeleteMessageError(data?.error || "Unable to delete message.");
        return;
      }

      if (mode === "everyone" && data?.message) {
        setMessagesByConv((prev) => ({
          ...prev,
          [convId]: (prev[convId] || []).map((m) =>
            m.id === target.id ? { ...m, ...data.message } : m
          ),
        }));
        setConversations((prev) =>
          prev.map((c) =>
            c.id === convId && c.lastMessage?.id === target.id
              ? { ...c, lastMessage: { ...c.lastMessage, ...data.message } }
              : c
          )
        );
      } else if (mode === "me") {
        setMessagesByConv((prev) => ({
          ...prev,
          [convId]: (prev[convId] || []).filter((m) => m.id !== target.id),
        }));
        setConversations((prev) =>
          prev.map((c) =>
            c.id === convId && c.lastMessage?.id === target.id
              ? { ...c, lastMessage: data?.nextLastMessage ?? null }
              : c
          )
        );
      }

      setDeleteTargetMessage(null);
    } catch (err) {
      setDeleteMessageError(
        err instanceof Error ? err.message : "Unable to delete message."
      );
    } finally {
      setIsDeletingMessage(false);
    }
  }

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const dedupedConversations = useMemo(
    () => dedupeDirectConversations(conversations, currentUser.id),
    [conversations, currentUser.id]
  );

  const unreadTabCount = useMemo(
    () =>
      countUnreadConversations(
        dedupedConversations,
        chatPrefs,
        unreadCountByConv
      ),
    [dedupedConversations, chatPrefs, unreadCountByConv]
  );

  const filteredConversations = filterConversationsWithPreferences(
    dedupedConversations,
    {
      filterTab,
      prefsByConvId: chatPrefs,
      unreadCountByConv,
      searchQuery: normalizedQuery,
      getDisplay: (conv) => getConversationDisplay(conv, currentUser.id),
    }
  );

  const directPeerIds = useMemo(() => {
    const ids = new Set();
    conversations.forEach((conv) => {
      if (conv.type === "direct") {
        conv.participants?.forEach((p) => {
          if (p.id !== currentUser.id) ids.add(p.id);
        });
      }
    });
    return ids;
  }, [conversations, currentUser.id]);

  const discoverableUsers = users.filter((u) => {
    if (
      filterTab === "group" ||
      filterTab === "unread" ||
      filterTab === "favourites"
    ) {
      return false;
    }
    if (directPeerIds.has(u.id)) return false;
    if (!normalizedQuery) return true;
    return (
      u.displayName.toLowerCase().includes(normalizedQuery) ||
      u.username.toLowerCase().includes(normalizedQuery) ||
      u.email.toLowerCase().includes(normalizedQuery)
    );
  });

  const activeInfo = getConversationDisplay(activeConversation, currentUser.id);
  const activeTypingMap = activeConversationId
    ? typingByConv[activeConversationId] || {}
    : {};
  const activeTypingNames = Object.values(activeTypingMap);

  let activeStatusText = "";
  let activeIsOnline = false;
  if (activeConversation) {
    if (activeTypingNames.length > 0) {
      activeStatusText = activeInfo.isGroup
        ? `${activeTypingNames[0]} is typing...`
        : "Typing...";
    } else if (activeInfo.isGroup) {
      const onlineCount = (activeConversation.participants || []).filter(
        (p) => p.id === currentUser.id || onlineUserIds.has(p.id)
      ).length;
      const totalCount = activeConversation.participants?.length || 1;
      activeStatusText = `${onlineCount} Online · ${totalCount} Members`;
      activeIsOnline = onlineCount > 1;
    } else if (activeInfo.peer) {
      activeIsOnline = onlineUserIds.has(activeInfo.peer.id);
      activeStatusText = activeIsOnline ? "Online" : "Offline";
    }
  }

  function getMessageReceiptStatus(msg) {
    if (!msg || msg.sender_id !== currentUser.id) return "sent";
    const convId = msg.conversation_id;
    const readTs = readConvAt[convId];
    if (
      msg.read_at ||
      (readTs && new Date(readTs).getTime() >= new Date(msg.created_at).getTime())
    ) {
      return "read";
    }
    const delivTs = deliveredConvAt[convId];
    if (
      msg.delivered_at ||
      (delivTs && new Date(delivTs).getTime() >= new Date(msg.created_at).getTime())
    ) {
      return "delivered";
    }
    return "sent";
  }

  return (
    <div className="h-screen w-full bg-[#f5f6f8] dark:bg-[#0b141a] text-[#111111] dark:text-neutral-100 flex overflow-hidden font-sans transition-colors">
      <NotificationToast
        toast={toastNotification}
        onOpen={(convId, toast) => {
          setToastNotification(null);
          if (toast?.openCalendar) {
            setIsCalendarOpen(true);
            return;
          }
          if (toast?.isBirthday && toast?.userId) {
            const bdayUser = usersById.get(toast.userId);
            if (bdayUser) {
              handleWishHappyBirthday(bdayUser);
              return;
            }
          }
          if (convId) {
            setActiveConversationId(convId);
            setUnreadCountByConv((prev) => {
              if (!prev[convId]) return prev;
              const next = { ...prev };
              delete next[convId];
              return next;
            });
            if (chatPrefs[convId]?.isUnread) {
              updateConversationPreference(convId, { isUnread: false });
            }
            if (
              !String(convId).startsWith("direct:") &&
              !String(convId).startsWith("group:")
            ) {
              loadMessages(convId);
            }
          }
        }}
        onDismiss={() => setToastNotification(null)}
      />

      {/* Left Sidebar: Chats & Registered Users */}
      <aside
        className={`${activeConversationId ? "hidden md:flex" : "flex"
          } w-full md:w-[360px] lg:w-[390px] shrink-0 flex-col border-r border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111b21]`}
      >
        {/* Top User Bar */}
        <div className="px-4 pt-4 pb-3 border-b border-neutral-100 dark:border-neutral-800/80 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3 min-w-0">
              <Link href="/profile-setup" title="Edit Profile">
                <AvatarBadge
                  src={currentUser.avatarUrl}
                  name={currentUser.displayName}
                  isOnline
                  showPresence
                  size="md"
                />
              </Link>
              <div className="min-w-0">
                <h1 className="text-lg font-bold tracking-tight text-neutral-900 dark:text-neutral-100 truncate">
                  Messages
                </h1>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                  {currentUser.username
                    ? `@${currentUser.username}`
                    : currentUser.email}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleEnableNotifications}
                title={
                  notifPermission === "granted"
                    ? "Desktop notifications enabled"
                    : "Enable desktop notifications"
                }
                aria-label="Desktop notifications"
                className={`h-8 w-8 rounded-full border flex items-center justify-center transition cursor-pointer ${notifPermission === "granted"
                  ? "border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400"
                  : notifPermission === "denied"
                    ? "border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-500"
                    : "border-neutral-200 dark:border-neutral-700 bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-200 dark:hover:bg-neutral-700"
                  }`}
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="h-4 w-4"
                  aria-hidden="true"
                >
                  <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                  <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
                </svg>
              </button>
              <button
                type="button"
                onClick={() => setIsCalendarOpen(true)}
                title={
                  todayDateKey
                    ? `Today: ${todayDateKey} — Open Calendar, Birthdays & Private Notes`
                    : "Calendar, Birthdays & Private Notes"
                }
                aria-label="Open calendar and notes"
                className={`relative h-8 rounded-full border px-2.5 flex items-center justify-center gap-1.5 transition cursor-pointer ${
                  isCalendarOpen || todayEventCount > 0
                    ? "border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400"
                    : "border-neutral-200 dark:border-neutral-700 bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-200 dark:hover:bg-neutral-700"
                }`}
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="h-4 w-4 shrink-0"
                  aria-hidden="true"
                >
                  <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                  <line x1="16" y1="2" x2="16" y2="6" />
                  <line x1="8" y1="2" x2="8" y2="6" />
                  <line x1="3" y1="10" x2="21" y2="10" />
                </svg>
                {todayDateKey && (
                  <span className="text-[11px] font-semibold whitespace-nowrap">
                    {Number(todayDateKey.slice(8, 10))}{" "}
                    {new Date(
                      Number(todayDateKey.slice(0, 4)),
                      Number(todayDateKey.slice(5, 7)) - 1,
                      Number(todayDateKey.slice(8, 10))
                    ).toLocaleDateString("en-US", { month: "short" })}
                  </span>
                )}
                {todayEventCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-blue-600 text-white text-[9px] font-bold flex items-center justify-center leading-none">
                    {todayEventCount > 9 ? "9+" : todayEventCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setIsGroupModalOpen(true)}
                title="Create Group Chat"
                className="h-8 rounded-full border border-neutral-200 dark:border-neutral-700 bg-neutral-100 dark:bg-neutral-800 px-3 text-xs font-medium text-neutral-800 dark:text-neutral-100 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition cursor-pointer"
              >
                + Group
              </button>

              <div className="relative" ref={moreMenuRef}>
                <button
                  type="button"
                  onClick={() => setIsMoreMenuOpen((prev) => !prev)}
                  aria-label="More options"
                  title="Menu"
                  aria-expanded={isMoreMenuOpen}
                  className={`h-8 w-8 rounded-full flex items-center justify-center transition cursor-pointer ${isMoreMenuOpen
                    ? "bg-neutral-200 dark:bg-neutral-700 text-neutral-900 dark:text-white"
                    : "text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                    }`}
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    className="h-4 w-4"
                    aria-hidden="true"
                  >
                    <circle cx="12" cy="5" r="1.8" />
                    <circle cx="12" cy="12" r="1.8" />
                    <circle cx="12" cy="19" r="1.8" />
                  </svg>
                </button>

                {isMoreMenuOpen && (
                  <div className="absolute right-0 mt-2 w-48 rounded-2xl border border-neutral-200 dark:border-neutral-700/80 bg-white dark:bg-[#233138] py-1.5 shadow-xl z-40">
                    <button
                      type="button"
                      onClick={() => {
                        setIsMoreMenuOpen(false);
                        setIsGroupModalOpen(true);
                      }}
                      className="w-full flex items-center gap-3 px-4 py-2.5 text-left text-[13.5px] font-medium text-neutral-800 dark:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-white/10 transition cursor-pointer"
                    >
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.9"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="h-4 w-4 text-neutral-500 dark:text-neutral-300"
                      >
                        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                        <circle cx="9" cy="7" r="4" />
                        <line x1="19" y1="8" x2="19" y2="14" />
                        <line x1="22" y1="11" x2="16" y2="11" />
                      </svg>
                      <span>New group</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setIsMoreMenuOpen(false);
                        setIsThemeModalOpen(true);
                      }}
                      className="w-full flex items-center gap-3 px-4 py-2.5 text-left text-[13.5px] font-medium text-neutral-800 dark:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-white/10 transition cursor-pointer"
                    >
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.9"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="h-4 w-4 text-neutral-500 dark:text-neutral-300"
                      >
                        <circle cx="12" cy="12" r="4" />
                        <path d="M12 2v2" />
                        <path d="M12 20v2" />
                        <path d="m4.93 4.93 1.41 1.41" />
                        <path d="m17.66 17.66 1.41 1.41" />
                        <path d="M2 12h2" />
                        <path d="M20 12h2" />
                      </svg>
                      <span>Themes</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setIsMoreMenuOpen(false);
                        setIsWallpaperModalOpen(true);
                      }}
                      className="w-full flex items-center gap-3 px-4 py-2.5 text-left text-[13.5px] font-medium text-neutral-800 dark:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-white/10 transition cursor-pointer"
                    >
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.9"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="h-4 w-4 text-neutral-500 dark:text-neutral-300"
                      >
                        <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                        <circle cx="8.5" cy="8.5" r="1.5" />
                        <polyline points="21 15 16 10 5 21" />
                      </svg>
                      <span>Wallpaper</span>
                    </button>

                    {currentUser.isAdmin && (
                      <Link
                        href="/admin"
                        onClick={() => setIsMoreMenuOpen(false)}
                        className="w-full flex items-center gap-3 px-4 py-2.5 text-left text-[13.5px] font-medium text-[#5b46e5] dark:text-[#818cf8] hover:bg-neutral-100 dark:hover:bg-white/10 transition border-t border-neutral-100 dark:border-neutral-700/60 mt-1"
                      >
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.9"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className="h-4 w-4 shrink-0"
                        >
                          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10" />
                          <path d="m9 12 2 2 4-4" />
                        </svg>
                        <span>Admin Panel</span>
                      </Link>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {notifPermission === "default" && (
            <div className="flex items-center justify-between gap-2 rounded-2xl border border-[#2b8c98]/25 bg-[#2b8c98]/10 px-3 py-2 text-xs">
              <span className="text-neutral-700 dark:text-neutral-200">
                Enable desktop popup alerts for new messages
              </span>
              <button
                type="button"
                onClick={handleEnableNotifications}
                className="shrink-0 rounded-full bg-[#2b8c98] px-3 py-1 text-[11px] font-medium text-white hover:bg-[#237782] transition cursor-pointer"
              >
                Allow
              </button>
            </div>
          )}

          {/* Search Bar */}
          <div className="relative">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-neutral-400"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search chats or people..."
              className="w-full h-10 rounded-full bg-neutral-100 dark:bg-[#0b141a] border border-transparent focus:border-[#2b8c98] pl-10 pr-4 text-sm text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 outline-none transition"
            />
          </div>

          {/* Filter Pills */}
          <div className="flex items-center gap-1.5 flex-wrap">
            {[
              { id: "all", label: "All" },
              { id: "unread", label: "Unread" },
              { id: "favourites", label: "Favourites" },
              { id: "direct", label: "Chats" },
              { id: "group", label: "Groups" },
              { id: "calls", label: "Calls" },
            ].map((tab) => {
              const active = filterTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition cursor-pointer ${active
                    ? "bg-[#111111] dark:bg-[#0b8457] text-white"
                    : "bg-neutral-100 dark:bg-[#202c33] text-neutral-600 dark:text-neutral-300 border border-transparent dark:border-neutral-700/60 hover:bg-neutral-200 dark:hover:bg-[#2a3942]"
                    }`}
                >
                  <span>{tab.label}</span>
                  {tab.id === "unread" && unreadTabCount > 0 && (
                    <span
                      className={`inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold leading-none ${
                        active
                          ? "bg-white text-[#0b8457]"
                          : "bg-[#00a884] text-white"
                      }`}
                    >
                      {unreadTabCount > 99 ? "99+" : unreadTabCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Chat List / Call History (10 per paginated retrieval + skeleton loading) */}
        <div
          onScroll={(e) => {
            if (filterTab === "calls" || !hasMoreConversations || isLoadingMoreConvs) {
              return;
            }
            const el = e.currentTarget;
            if (el.scrollHeight - el.scrollTop - el.clientHeight < 120) {
              loadMoreConversations();
            }
          }}
          className="flex-1 overflow-y-auto px-2 py-2 space-y-1"
        >
          {filterTab !== "calls" && birthdayUsersToday.length > 0 && (
            <div className="mb-2 rounded-2xl border border-blue-200/90 dark:border-blue-700/60 bg-gradient-to-r from-blue-50 via-sky-50 to-blue-50 dark:from-[#132033] dark:via-[#15243b] dark:to-[#132033] p-3 shadow-sm">
              <div className="flex items-center gap-2 text-xs font-semibold text-blue-700 dark:text-blue-300 mb-2">
                <span>🎂</span>
                <span>
                  {birthdayUsersToday.length === 1
                    ? "Birthday Today"
                    : `Birthdays Today (${birthdayUsersToday.length})`}
                </span>
              </div>
              <div className="space-y-2">
                {birthdayUsersToday.map((bdayUser) => (
                  <div
                    key={bdayUser.id}
                    className="flex items-center justify-between gap-2.5 rounded-xl bg-white/85 dark:bg-[#111b21]/85 px-2.5 py-2 border border-blue-100 dark:border-blue-900/40"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <AvatarBadge
                        src={bdayUser.avatarUrl}
                        name={bdayUser.displayName}
                        isOnline={onlineUserIds.has(bdayUser.id)}
                        showPresence
                        size="sm"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                          {bdayUser.displayName}
                        </p>
                        <p className="text-[11px] text-blue-700 dark:text-blue-300 truncate">
                          Wish them a happy birthday!
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleWishHappyBirthday(bdayUser)}
                      className="shrink-0 rounded-full bg-blue-600 hover:bg-blue-700 text-white px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer"
                    >
                      Wish 🎂
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {filterTab === "calls" ? (
            <div className="space-y-4">
              {(() => {
                const filteredCallLogs = callLogs.filter((log) => {
                  if (!isCallParticipant(log, currentUser.id)) return false;
                  if (!normalizedQuery) return true;
                  const titleText = String(log.title || "").toLowerCase();
                  const peerMatch = (log.callee_ids || [])
                    .concat(log.caller_id)
                    .some((uid) => {
                      const u = usersById.get(uid);
                      return (
                        (u?.displayName || "").toLowerCase().includes(normalizedQuery) ||
                        (u?.username || "").toLowerCase().includes(normalizedQuery)
                      );
                    });
                  return titleText.includes(normalizedQuery) || peerMatch;
                });

                const callableUsers = users.filter((u) => {
                  if (!normalizedQuery) return true;
                  return (
                    (u.displayName || "").toLowerCase().includes(normalizedQuery) ||
                    (u.username || "").toLowerCase().includes(normalizedQuery) ||
                    (u.email || "").toLowerCase().includes(normalizedQuery)
                  );
                });

                return (
                  <>
                    <div>
                      <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
                        Recent Calls ({filteredCallLogs.length})
                      </p>
                      {filteredCallLogs.length === 0 ? (
                        <p className="px-3 py-4 text-xs text-neutral-500 dark:text-neutral-400">
                          No call history yet. Start a voice or video call below.
                        </p>
                      ) : (
                        <div className="space-y-1">
                          {filteredCallLogs.map((log) => {
                            const isOutgoing = log.caller_id === currentUser.id;
                            const otherIds = isOutgoing
                              ? log.callee_ids || []
                              : [log.caller_id];
                            const primaryUser = usersById.get(otherIds[0]);
                            const matchedConv = log.conversation_id
                              ? conversations.find((c) => c.id === log.conversation_id)
                              : null;
                            const convInfo = matchedConv
                              ? getConversationDisplay(matchedConv, currentUser.id)
                              : null;

                            const displayName =
                              convInfo?.title ||
                              log.title ||
                              primaryUser?.displayName ||
                              "Call";
                            const displayAvatar = log.is_group
                              ? matchedConv?.avatarUrl || ""
                              : primaryUser?.avatarUrl || "";
                            const missedOrDeclined =
                              log.status === "missed" || log.status === "rejected";
                            const targetMembers = log.is_group
                              ? (matchedConv?.participants ||
                                otherIds.map((id) => usersById.get(id)).filter(Boolean))
                              : [primaryUser].filter(Boolean);

                            return (
                              <div
                                key={log.call_id}
                                className="flex items-center justify-between gap-2 rounded-2xl px-3 py-2.5 hover:bg-neutral-50 dark:hover:bg-[#1a242b] transition"
                              >
                                <div className="flex items-center gap-3 min-w-0 flex-1">
                                  <AvatarBadge
                                    src={displayAvatar}
                                    name={displayName}
                                    isGroup={Boolean(log.is_group)}
                                    isOnline={
                                      !log.is_group &&
                                      Boolean(primaryUser && onlineUserIds.has(primaryUser.id))
                                    }
                                    showPresence={!log.is_group}
                                  />
                                  <div className="min-w-0 flex-1">
                                    <p
                                      className={`text-sm font-semibold truncate ${missedOrDeclined && !isOutgoing
                                        ? "text-red-500 dark:text-red-400"
                                        : "text-neutral-900 dark:text-neutral-100"
                                        }`}
                                    >
                                      {displayName}
                                    </p>
                                    <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate flex items-center gap-1.5">
                                      <span
                                        className={
                                          missedOrDeclined
                                            ? "text-red-500"
                                            : isOutgoing
                                              ? "text-[#2b8c98]"
                                              : "text-emerald-500"
                                        }
                                      >
                                        {isOutgoing ? "↗" : "↙"}
                                      </span>
                                      <span>
                                        {isOutgoing
                                          ? "Outgoing"
                                          : log.status === "missed"
                                            ? "Missed"
                                            : log.status === "rejected"
                                              ? "Declined"
                                              : "Incoming"}
                                        {log.duration_seconds > 0
                                          ? ` · ${formatCallDuration(log.duration_seconds)}`
                                          : ""}
                                      </span>
                                      <span>· {formatRelativeTime(log.started_at)}</span>
                                    </p>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    disabled={targetMembers.length === 0}
                                    onClick={() =>
                                      handleStartCall({
                                        conversationId: log.conversation_id || null,
                                        targetParticipants: targetMembers,
                                        callType: "audio",
                                        isGroup: Boolean(log.is_group),
                                        title: displayName,
                                        avatarUrl: displayAvatar,
                                      })
                                    }
                                    title="Voice Call"
                                    aria-label={`Voice call ${displayName}`}
                                    className="h-8 w-8 rounded-full flex items-center justify-center text-[#2b8c98] hover:bg-[#2b8c98]/15 transition cursor-pointer disabled:opacity-40"
                                  >
                                    <svg
                                      xmlns="http://www.w3.org/2000/svg"
                                      viewBox="0 0 24 24"
                                      fill="none"
                                      stroke="currentColor"
                                      strokeWidth="2"
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                      className="h-4 w-4"
                                    >
                                      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
                                    </svg>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={targetMembers.length === 0}
                                    onClick={() =>
                                      handleStartCall({
                                        conversationId: log.conversation_id || null,
                                        targetParticipants: targetMembers,
                                        callType: "video",
                                        isGroup: Boolean(log.is_group),
                                        title: displayName,
                                        avatarUrl: displayAvatar,
                                      })
                                    }
                                    title="Video Call"
                                    aria-label={`Video call ${displayName}`}
                                    className="h-8 w-8 rounded-full flex items-center justify-center text-[#2b8c98] hover:bg-[#2b8c98]/15 transition cursor-pointer disabled:opacity-40"
                                  >
                                    <svg
                                      xmlns="http://www.w3.org/2000/svg"
                                      viewBox="0 0 24 24"
                                      fill="none"
                                      stroke="currentColor"
                                      strokeWidth="2"
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                      className="h-4 w-4"
                                    >
                                      <polygon points="23 7 16 12 23 17 23 7" />
                                      <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
                                    </svg>
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {callableUsers.length > 0 && (
                      <div>
                        <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
                          Start New Call ({callableUsers.length})
                        </p>
                        <div className="space-y-1">
                          {callableUsers.map((person) => {
                            const online = onlineUserIds.has(person.id);
                            const existingDirect = conversations.find(
                              (c) =>
                                c.type === "direct" &&
                                c.participants?.some((p) => p.id === person.id)
                            );
                            return (
                              <div
                                key={person.id}
                                className="flex items-center justify-between gap-2 rounded-2xl px-3 py-2 hover:bg-neutral-50 dark:hover:bg-[#1a242b] transition"
                              >
                                <div className="flex items-center gap-3 min-w-0 flex-1">
                                  <AvatarBadge
                                    src={person.avatarUrl}
                                    name={person.displayName}
                                    isOnline={online}
                                    showPresence
                                  />
                                  <div className="min-w-0">
                                    <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100 truncate">
                                      {person.displayName}
                                    </p>
                                    <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                                      {person.phone ||
                                        (person.username
                                          ? `@${person.username}`
                                          : person.email)}
                                    </p>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleStartCall({
                                        conversationId: existingDirect?.id || null,
                                        targetParticipants: [person],
                                        callType: "audio",
                                        isGroup: false,
                                        title: person.displayName,
                                        avatarUrl: person.avatarUrl || "",
                                      })
                                    }
                                    title={`Voice call ${person.displayName}`}
                                    aria-label={`Voice call ${person.displayName}`}
                                    className="h-8 w-8 rounded-full flex items-center justify-center text-neutral-600 dark:text-neutral-300 hover:text-[#2b8c98] hover:bg-neutral-100 dark:hover:bg-neutral-800 transition cursor-pointer"
                                  >
                                    <svg
                                      xmlns="http://www.w3.org/2000/svg"
                                      viewBox="0 0 24 24"
                                      fill="none"
                                      stroke="currentColor"
                                      strokeWidth="2"
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                      className="h-4 w-4"
                                    >
                                      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
                                    </svg>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleStartCall({
                                        conversationId: existingDirect?.id || null,
                                        targetParticipants: [person],
                                        callType: "video",
                                        isGroup: false,
                                        title: person.displayName,
                                        avatarUrl: person.avatarUrl || "",
                                      })
                                    }
                                    title={`Video call ${person.displayName}`}
                                    aria-label={`Video call ${person.displayName}`}
                                    className="h-8 w-8 rounded-full flex items-center justify-center text-neutral-600 dark:text-neutral-300 hover:text-[#2b8c98] hover:bg-neutral-100 dark:hover:bg-neutral-800 transition cursor-pointer"
                                  >
                                    <svg
                                      xmlns="http://www.w3.org/2000/svg"
                                      viewBox="0 0 24 24"
                                      fill="none"
                                      stroke="currentColor"
                                      strokeWidth="2"
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                      className="h-4 w-4"
                                    >
                                      <polygon points="23 7 16 12 23 17 23 7" />
                                      <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
                                    </svg>
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          ) : (
            <>
              {filteredConversations.length === 0 &&
                (filterTab === "unread" || filterTab === "favourites") && (
                  <div className="px-4 py-10 text-center">
                    <p className="text-sm font-medium text-neutral-700 dark:text-neutral-200">
                      {filterTab === "unread"
                        ? "No unread chats"
                        : "No favourite chats"}
                    </p>
                    <p className="mt-1 text-xs text-neutral-400">
                      Right-click any chat to{" "}
                      {filterTab === "unread"
                        ? "mark it as unread."
                        : "add it to favourites."}
                    </p>
                  </div>
                )}

              {filteredConversations.map((conv) => {
                const { title, peer, isGroup } = getConversationDisplay(
                  conv,
                  currentUser.id
                );
                const isSelected = conv.id === activeConversationId;
                const peerOnline = peer ? onlineUserIds.has(peer.id) : false;
                const typingNames = Object.values(typingByConv[conv.id] || {});
                const isTyping = typingNames.length > 0;
                const pref = chatPrefs[conv.id] || {};
                const isPinned = Boolean(pref.isPinned);
                const isFavourite = Boolean(pref.isFavourite);
                const rowUnreadCount = unreadCountByConv[conv.id] || 0;
                const isUnread = Boolean(pref.isUnread) || rowUnreadCount > 0;
                const isMuted = isConversationMuted(pref);

                const openThisConversation = () => {
                  setActiveConversationId(conv.id);
                  if (rowUnreadCount > 0) {
                    setUnreadCountByConv((prev) => {
                      if (!prev[conv.id]) return prev;
                      const next = { ...prev };
                      delete next[conv.id];
                      return next;
                    });
                  }
                  if (pref.isUnread) {
                    updateConversationPreference(conv.id, { isUnread: false });
                  }
                  if (
                    !String(conv.id).startsWith("direct:") &&
                    !String(conv.id).startsWith("group:")
                  ) {
                    if (!messagesByConv[conv.id]) {
                      loadMessages(conv.id);
                    } else {
                      acknowledgeReceipt(conv.id, "read");
                    }
                  }
                };

                return (
                  <div
                    key={conv.id}
                    role="button"
                    tabIndex={0}
                    onClick={openThisConversation}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        openThisConversation();
                      }
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setChatContextMenu({
                        conversation: conv,
                        x: e.clientX,
                        y: e.clientY,
                      });
                    }}
                    className={`group w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition cursor-pointer ${isSelected
                      ? "bg-neutral-100 dark:bg-[#202c33]"
                      : "hover:bg-neutral-50 dark:hover:bg-[#1a242b]"
                      }`}
                  >
                    <AvatarBadge
                      src={isGroup ? conv.avatarUrl : peer?.avatarUrl}
                      name={title}
                      isGroup={isGroup}
                      isOnline={peerOnline}
                      showPresence={!isGroup}
                    />

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                            {title}
                          </p>
                          {!isGroup && peer?.id && birthdayUserIdsToday.has(peer.id) && (
                            <span
                              title={`Today is ${title}'s birthday! Wish them a happy birthday`}
                              className="shrink-0 rounded-full bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300 px-1.5 py-0.5 text-[10px] font-semibold"
                            >
                              🎂 Birthday
                            </span>
                          )}
                        </div>
                        <span
                          className={`text-[11px] shrink-0 ${
                            isUnread
                              ? "text-[#00a884] font-semibold"
                              : "text-neutral-400"
                          }`}
                        >
                          {formatRelativeTime(conv.lastMessageAt)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <p
                          className={`text-xs truncate ${isTyping
                            ? "text-[#2b8c98] dark:text-emerald-400 font-medium"
                            : isUnread
                              ? "text-neutral-800 dark:text-neutral-200 font-medium"
                              : "text-neutral-500 dark:text-neutral-400"
                            }`}
                        >
                          {isTyping
                            ? isGroup
                              ? `${typingNames[0]} is typing...`
                              : "Typing..."
                            : formatMessagePreview(conv.lastMessage, currentUser.id)}
                        </p>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {isFavourite && (
                            <span title="Favourite chat" className="text-rose-400">
                              <svg className="w-3.5 h-3.5 fill-current" viewBox="0 0 24 24">
                                <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
                              </svg>
                            </span>
                          )}
                          {isMuted && (
                            <span title="Notifications muted" className="text-neutral-400">
                              <svg
                                className="w-3.5 h-3.5"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                viewBox="0 0 24 24"
                              >
                                <path
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  d="M9.143 17.082A24.248 24.248 0 003.844 17c1.43-.724 2.405-2.063 2.405-3.6V11a6 6 0 01.737-2.885M15 17v1a3 3 0 11-6 0v-1m6 0H9m8.75-3.6V11a6 6 0 00-8.11-5.61M3 3l18 18"
                                />
                              </svg>
                            </span>
                          )}
                          {isPinned && (
                            <span title="Pinned chat" className="text-neutral-400">
                              <svg
                                className="w-3.5 h-3.5"
                                fill="currentColor"
                                viewBox="0 0 24 24"
                              >
                                <path d="M16 3a1 1 0 01.707.293l4 4A1 1 0 0120 9h-1.382l-3.447 5.171.622 2.487a1 1 0 01-.263.95l-.707.707a1 1 0 01-1.414 0L10 14.906l-5.293 5.293a1 1 0 01-1.414-1.414L8.586 13.49 5.177 10.08a1 1 0 010-1.414l.707-.707a1 1 0 01.95-.263l2.487.622L14.492 4.77V3.38A1 1 0 0115.492 3H16z" />
                              </svg>
                            </span>
                          )}
                          {rowUnreadCount > 0 ? (
                            <span
                              title={`${rowUnreadCount} unread message${rowUnreadCount > 1 ? "s" : ""}`}
                              className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#00a884] text-white text-[11px] font-bold flex items-center justify-center leading-none"
                            >
                              {rowUnreadCount > 99 ? "99+" : rowUnreadCount}
                            </span>
                          ) : isUnread ? (
                            <span
                              title="Unread"
                              className="h-2.5 w-2.5 rounded-full bg-[#00a884]"
                            />
                          ) : null}
                          <button
                            type="button"
                            aria-label={`More options for ${title}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              const rect = e.currentTarget.getBoundingClientRect();
                              setChatContextMenu({
                                conversation: conv,
                                x: rect.left,
                                y: rect.bottom + 4,
                              });
                            }}
                            className="opacity-0 group-hover:opacity-100 focus:opacity-100 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 transition p-0.5 rounded cursor-pointer"
                          >
                            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                            </svg>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}

              {discoverableUsers.length > 0 && (
                <div className="pt-3">
                  <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
                    People ({discoverableUsers.length})
                  </p>
                  <div className="space-y-1">
                    {discoverableUsers.map((person) => {
                      const online = onlineUserIds.has(person.id);
                      return (
                        <button
                          key={person.id}
                          type="button"
                          onClick={() => handleStartDirectChat(person.id)}
                          className="w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 text-left hover:bg-neutral-50 dark:hover:bg-[#1a242b] transition cursor-pointer"
                        >
                          <AvatarBadge
                            src={person.avatarUrl}
                            name={person.displayName}
                            isOnline={online}
                            showPresence
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100 truncate">
                                  {person.displayName}
                                </p>
                                {birthdayUserIdsToday.has(person.id) && (
                                  <span
                                    title="Wish them a happy birthday!"
                                    className="shrink-0 rounded-full bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300 px-1.5 py-0.5 text-[10px] font-semibold"
                                  >
                                    🎂 Wish!
                                  </span>
                                )}
                              </div>
                              <span
                                className={`text-[11px] font-medium shrink-0 ${online
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : "text-neutral-400"
                                  }`}
                              >
                                {online ? "Online" : "Offline"}
                              </span>
                            </div>
                            <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                              {person.username
                                ? `@${person.username}`
                                : person.email}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {isLoadingMoreConvs && <ConversationListSkeleton count={4} />}

              {hasMoreConversations && !isLoadingMoreConvs && (
                <div className="pt-2 pb-1 flex justify-center">
                  <button
                    type="button"
                    onClick={loadMoreConversations}
                    className="rounded-full border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0b141a] px-4 py-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition cursor-pointer"
                  >
                    Load 10 more chats
                  </button>
                </div>
              )}

              {filteredConversations.length === 0 &&
                discoverableUsers.length === 0 && (
                  <p className="py-10 text-center text-xs text-neutral-500 dark:text-neutral-400">
                    No chats or people found yet.
                  </p>
                )}
            </>
          )}
        </div>

        {/* Sidebar Footer */}
        <div className="px-4 py-3 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between gap-2">
          <Link
            href="/profile-setup"
            aria-label="Settings"
            title="Settings"
            className="h-9 w-9 rounded-full flex items-center justify-center text-neutral-600 dark:text-neutral-300 hover:text-[#2b8c98] hover:bg-neutral-100 dark:hover:bg-neutral-800 transition"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-[18px] w-[18px]"
              aria-hidden="true"
            >
              <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
          </Link>
          <SignOutButton />
        </div>
      </aside>

      {/* Right Pane: Active Chat Window */}
      <section
        className={`${activeConversationId ? "flex" : "hidden md:flex"
          } flex-1 flex-col bg-[#f7f8fa] dark:bg-[#0b141a] min-w-0`}
      >
        {!chatTablesReady && (
          <div className="mx-4 mt-4 rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-xs text-amber-800 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
            <span>
              Run{" "}
              <code className="font-mono font-semibold">
                supabase/migrations/003_create_chat_tables.sql
              </code>{" "}
              in Supabase SQL Editor to save offline messages &amp; media.
            </span>
            {initialMigrationSql && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(initialMigrationSql);
                    setSqlCopied(true);
                    window.setTimeout(() => setSqlCopied(false), 2500);
                  } catch {
                    // Ignore clipboard errors.
                  }
                }}
                className="rounded-full bg-amber-900/15 dark:bg-amber-200/15 px-3 py-1 font-medium hover:bg-amber-900/25 dark:hover:bg-amber-200/25 transition cursor-pointer"
              >
                {sqlCopied ? "SQL Copied ✓" : "Copy SQL"}
              </button>
            )}
          </div>
        )}

        {activeConversation ? (
          <>
            {/* Conversation Header (click title/avatar to view Group / Contact Info & Media) */}
            <header className="h-[68px] shrink-0 px-4 sm:px-6 border-b border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111b21] flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => setActiveConversationId(null)}
                  aria-label="Back to chat list"
                  className="md:hidden h-9 w-9 rounded-full flex items-center justify-center text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
                >
                  ←
                </button>

                <button
                  type="button"
                  onClick={() => setIsInfoDrawerOpen((prev) => !prev)}
                  className="flex items-center gap-3 min-w-0 flex-1 text-left rounded-2xl py-1 pr-2 hover:bg-neutral-100/70 dark:hover:bg-neutral-800/60 transition cursor-pointer"
                  title={
                    activeInfo.isGroup
                      ? "Click to view group members & media"
                      : "Click to view contact info & media"
                  }
                >
                  <AvatarBadge
                    src={
                      activeInfo.isGroup
                        ? activeConversation.avatarUrl
                        : activeInfo.peer?.avatarUrl
                    }
                    name={activeInfo.title}
                    isGroup={activeInfo.isGroup}
                    isOnline={activeIsOnline}
                    showPresence={!activeInfo.isGroup}
                  />

                  <div className="min-w-0 flex-1">
                    <h2 className="text-[15px] font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                      {activeInfo.title}
                    </h2>
                    <p
                      className={`text-xs truncate flex items-center gap-1.5 ${activeTypingNames.length > 0
                        ? "text-[#2b8c98] dark:text-emerald-400 font-medium"
                        : activeIsOnline
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-neutral-500 dark:text-neutral-400"
                        }`}
                    >
                      {activeTypingNames.length === 0 && activeIsOnline && (
                        <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-500" />
                      )}
                      <span>{activeStatusText}</span>
                    </p>
                  </div>
                </button>
              </div>

              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleStartConversationCall("video")}
                  aria-label={activeInfo.isGroup ? "Group Video Call" : "Video Call"}
                  title={activeInfo.isGroup ? "Group Video Call" : "Video Call"}
                  className="h-9 w-9 rounded-full flex items-center justify-center text-neutral-600 dark:text-neutral-300 hover:text-[#2b8c98] hover:bg-neutral-100 dark:hover:bg-neutral-800 transition cursor-pointer"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="h-[18px] w-[18px]"
                  >
                    <polygon points="23 7 16 12 23 17 23 7" />
                    <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
                  </svg>
                </button>

                <button
                  type="button"
                  onClick={() => handleStartConversationCall("audio")}
                  aria-label={activeInfo.isGroup ? "Group Voice Call" : "Voice Call"}
                  title={activeInfo.isGroup ? "Group Voice Call" : "Voice Call"}
                  className="h-9 w-9 rounded-full flex items-center justify-center text-neutral-600 dark:text-neutral-300 hover:text-[#2b8c98] hover:bg-neutral-100 dark:hover:bg-neutral-800 transition cursor-pointer"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="h-[17px] w-[17px]"
                  >
                    <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
                  </svg>
                </button>

                <button
                  type="button"
                  onClick={() => setIsInfoDrawerOpen((prev) => !prev)}
                  aria-label={activeInfo.isGroup ? "Group info" : "Contact info"}
                  title={activeInfo.isGroup ? "Group info & media" : "Contact info & media"}
                  className={`h-9 w-9 rounded-full flex items-center justify-center transition cursor-pointer ${isInfoDrawerOpen
                    ? "bg-[#2b8c98]/15 text-[#2b8c98] dark:text-[#4eb8c7]"
                    : "text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                    }`}
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="h-4 w-4"
                  >
                    <circle cx="12" cy="12" r="10" />
                    <path d="M12 16v-4" />
                    <path d="M12 8h.01" />
                  </svg>
                </button>
              </div>
            </header>

            {!activeInfo.isGroup &&
              activeInfo.peer?.id &&
              birthdayUserIdsToday.has(activeInfo.peer.id) && (
                <div className="px-4 sm:px-6 py-2 bg-gradient-to-r from-blue-50 via-sky-50 to-blue-50 dark:from-[#132033] dark:via-[#15243b] dark:to-[#132033] border-b border-blue-200/80 dark:border-blue-800/50 flex items-center justify-between gap-3">
                  <p className="text-xs font-medium text-blue-900 dark:text-blue-200 truncate">
                    🎂 Today is <span className="font-semibold">{activeInfo.title}</span>&apos;s birthday — wish them a happy birthday!
                  </p>
                  <button
                    type="button"
                    onClick={() => handleWishHappyBirthday(activeInfo.peer)}
                    className="shrink-0 rounded-full bg-blue-600 hover:bg-blue-700 text-white px-3 py-1 text-xs font-semibold transition cursor-pointer"
                  >
                    Wish Happy Birthday 🎉
                  </button>
                </div>
              )}

            {/* Messages Timeline */}
            <div
              ref={messagesScrollRef}
              onScroll={(e) => {
                if (
                  e.currentTarget.scrollTop < 40 &&
                  hasMoreMsgsByConv[activeConversation.id] &&
                  !isLoadingOlderMessages &&
                  !isLoadingMessages
                ) {
                  loadOlderMessages(activeConversation.id);
                }
              }}
              className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-3 transition-[background] duration-300"
              style={{ background: activeWallpaper.background }}
            >
              {isLoadingMessages && activeMessages.length === 0 ? (
                <MessagesTimelineSkeleton />
              ) : activeMessages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center px-4">
                  <div className="rounded-3xl bg-white/80 dark:bg-[#111b21]/80 backdrop-blur-xs px-6 py-5 border border-black/5 dark:border-white/10">
                    <p className="text-sm font-medium text-neutral-800 dark:text-neutral-100">
                      Say hello to {activeInfo.title}
                    </p>
                    <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-400">
                      Send a message, photo, video, or document to start the conversation.
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  {isLoadingOlderMessages && (
                    <div className="py-2">
                      <MessagesTimelineSkeleton />
                    </div>
                  )}

                  {hasMoreMsgsByConv[activeConversation.id] &&
                    !isLoadingOlderMessages && (
                      <div className="flex justify-center pb-2">
                        <button
                          type="button"
                          onClick={() =>
                            loadOlderMessages(activeConversation.id)
                          }
                          className="rounded-full bg-white/85 dark:bg-[#111b21]/85 border border-black/10 dark:border-white/10 px-4 py-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-white dark:hover:bg-[#1a242b] shadow-2xs transition cursor-pointer"
                        >
                          Load previous 10 messages
                        </button>
                      </div>
                    )}

                  {activeMessages.map((msg) => (
                    <MessageBubble
                      key={msg.id}
                      message={msg}
                      isMine={msg.sender_id === currentUser.id}
                      isGroup={activeInfo.isGroup}
                      senderProfile={usersById.get(msg.sender_id)}
                      receiptStatus={getMessageReceiptStatus(msg)}
                      accentColor={activeWallpaper.bubbleColor}
                      onRequestDelete={(selectedMsg) => {
                        setDeleteMessageError("");
                        setDeleteTargetMessage(selectedMsg);
                      }}
                    />
                  ))}
                </>
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Composer & Attachments */}
            <div
              ref={emojiAreaRef}
              className="relative px-4 sm:px-6 py-3 bg-white dark:bg-[#111b21] border-t border-neutral-200 dark:border-neutral-800"
            >
              {isEmojiOpen && (
                <EmojiPickerPopover
                  isOpen
                  recentEmojis={recentEmojis}
                  onSelectEmoji={handleInsertEmoji}
                />
              )}
              {chatError && (
                <p
                  role="alert"
                  className="mb-2 rounded-2xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 px-3.5 py-2 text-xs text-red-700 dark:text-red-300"
                >
                  {chatError}
                </p>
              )}

              {pendingAttachment && (
                <div className="mb-2.5 flex items-center justify-between gap-3 rounded-2xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0b141a] px-3.5 py-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="text-xs font-semibold uppercase text-[#2b8c98]">
                      {pendingAttachment.type}
                    </span>
                    <span className="text-xs text-neutral-700 dark:text-neutral-200 truncate">
                      {pendingAttachment.file.name}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (pendingAttachment.previewUrl) {
                        URL.revokeObjectURL(pendingAttachment.previewUrl);
                      }
                      setPendingAttachment(null);
                    }}
                    className="text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-white cursor-pointer"
                  >
                    ✕
                  </button>
                </div>
              )}

              <ChatAttachmentMenu
                isOpen={isAttachmentOpen}
                onPickType={handlePickAttachmentType}
              />

              {/* Hidden file pickers for Photo, Video, Document */}
              <input
                ref={photoInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                onChange={(e) => handleFileSelected("image", e)}
                className="hidden"
              />
              <input
                ref={videoInputRef}
                type="file"
                accept="video/mp4,video/webm,video/quicktime"
                onChange={(e) => handleFileSelected("video", e)}
                className="hidden"
              />
              <input
                ref={docInputRef}
                type="file"
                accept=".pdf,.doc,.docx,.xls,.xlsx,.txt,.csv,.zip,.json"
                onChange={(e) => handleFileSelected("document", e)}
                className="hidden"
              />

              <form
                onSubmit={handleSendMessage}
                className="flex items-center gap-2"
              >
                <div className="flex-1 flex items-center gap-1.5 h-12 rounded-full bg-neutral-100 dark:bg-[#202c33] border border-neutral-200/80 dark:border-neutral-700 px-3">
                  <button
                    type="button"
                    onClick={() => {
                      setIsEmojiOpen(false);
                      setIsAttachmentOpen((prev) => !prev);
                    }}
                    aria-label="Attach photo, video, or document"
                    title="Attach Photo, Video, or Document"
                    className={`h-8 w-8 rounded-full flex items-center justify-center transition cursor-pointer ${isAttachmentOpen
                      ? "bg-[#2b8c98] text-white"
                      : "text-neutral-500 dark:text-neutral-300 hover:bg-neutral-200 dark:hover:bg-neutral-700"
                      }`}
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.9"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="h-4 w-4"
                    >
                      <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
                    </svg>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setIsAttachmentOpen(false);
                      setIsEmojiOpen((prev) => !prev);
                    }}
                    aria-label="Insert emoji"
                    title="Emoji"
                    className={`h-8 w-8 rounded-full flex items-center justify-center transition cursor-pointer ${isEmojiOpen
                      ? "bg-[#00a884] text-white"
                      : "text-neutral-500 dark:text-neutral-300 hover:bg-neutral-200 dark:hover:bg-neutral-700"
                      }`}
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.9"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="h-4 w-4"
                    >
                      <circle cx="12" cy="12" r="10" />
                      <path d="M8 14s1.5 2 4 2 4-2 4-2" />
                      <line x1="9" y1="9" x2="9.01" y2="9" />
                      <line x1="15" y1="9" x2="15.01" y2="9" />
                    </svg>
                  </button>

                  <button
                    type="button"
                    onClick={() => handlePickAttachmentType("image")}
                    aria-label="Send photo"
                    title="Send Photo"
                    className="h-8 w-8 rounded-full flex items-center justify-center text-neutral-500 dark:text-neutral-300 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition cursor-pointer"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.9"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="h-4 w-4"
                    >
                      <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                      <circle cx="12" cy="13" r="4" />
                    </svg>
                  </button>

                  <input
                    ref={draftInputRef}
                    type="text"
                    value={draftText}
                    onChange={(e) => handleDraftChange(e.target.value)}
                    placeholder="Enter message..."
                    className="flex-1 bg-transparent px-2 text-sm text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={
                    isSending || (!draftText.trim() && !pendingAttachment)
                  }
                  aria-label="Send message"
                  className="h-12 w-12 shrink-0 rounded-full bg-[#111111] dark:bg-[#2b8c98] text-white flex items-center justify-center hover:bg-[#262626] dark:hover:bg-[#237782] transition disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="h-4 w-4 translate-x-[1px]"
                  >
                    <line x1="22" y1="2" x2="11" y2="13" />
                    <polygon points="22 2 15 22 11 13 2 9 22 2" />
                  </svg>
                </button>
              </form>
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-6">
            <div className="h-16 w-16 rounded-3xl bg-[#2b8c98]/15 text-[#2b8c98] flex items-center justify-center mb-4">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-8 w-8"
              >
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
              </svg>
            </div>
            <h2 className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">
              Start chatting in real time
            </h2>
            <p className="mt-1.5 max-w-sm text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
              Select any registered user from the left list for 1-on-1 chat, or
              create a group chat to message multiple people together.
            </p>
            <button
              type="button"
              onClick={() => setIsGroupModalOpen(true)}
              className="mt-5 h-10 rounded-full bg-[#111111] dark:bg-[#2b8c98] px-5 text-xs font-medium text-white hover:bg-[#262626] dark:hover:bg-[#237782] transition cursor-pointer"
            >
              + Create Group Chat
            </button>
          </div>
        )}
      </section>

      <ChatInfoDrawer
        isOpen={isInfoDrawerOpen}
        onClose={() => setIsInfoDrawerOpen(false)}
        conversation={activeConversation}
        messages={activeMessages}
        currentUserId={currentUser.id}
        onlineUserIds={onlineUserIds}
        onSelectMember={(memberId) => {
          setIsInfoDrawerOpen(false);
          handleStartDirectChat(memberId);
        }}
        onUpdateGroupAvatar={handleUpdateGroupAvatar}
      />

      <NewGroupModal
        isOpen={isGroupModalOpen}
        users={users}
        onlineUserIds={onlineUserIds}
        onClose={() => setIsGroupModalOpen(false)}
        onCreateGroup={handleCreateGroup}
      />

      <ThemeModal
        key={`theme-${isThemeModalOpen ? "open" : "closed"}`}
        isOpen={isThemeModalOpen}
        onClose={() => setIsThemeModalOpen(false)}
      />

      <WallpaperModal
        key={`wallpaper-${isWallpaperModalOpen ? wallpaperId : "closed"}`}
        isOpen={isWallpaperModalOpen}
        currentWallpaper={wallpaperId}
        onSelectWallpaper={handleSelectWallpaper}
        onClose={() => setIsWallpaperModalOpen(false)}
      />

      <DeleteMessageModal
        message={deleteTargetMessage}
        currentUserId={currentUser.id}
        isDeleting={isDeletingMessage}
        error={deleteMessageError}
        onDeleteForEveryone={() => handleConfirmDeleteMessage("everyone")}
        onDeleteForMe={() => handleConfirmDeleteMessage("me")}
        onClose={() => {
          setDeleteMessageError("");
          setDeleteTargetMessage(null);
        }}
      />

      <ChatContextMenu
        menuState={chatContextMenu}
        preference={
          chatContextMenu?.conversation?.id
            ? {
                ...(chatPrefs[chatContextMenu.conversation.id] || {}),
                isUnread:
                  Boolean(chatPrefs[chatContextMenu.conversation.id]?.isUnread) ||
                  (unreadCountByConv[chatContextMenu.conversation.id] || 0) > 0,
              }
            : null
        }
        onClose={() => setChatContextMenu(null)}
        onTogglePin={handleTogglePinChat}
        onToggleUnread={handleToggleUnreadChat}
        onToggleFavourite={handleToggleFavouriteChat}
        onSetMuteUntil={handleSetMuteChatUntil}
      />

      <CalendarNotesModal
        key={`calendar-${isCalendarOpen ? todayDateKey : "closed"}`}
        isOpen={isCalendarOpen}
        todayDateKey={todayDateKey}
        notes={calendarNotes}
        allUsers={users}
        currentUser={currentUser}
        onClose={() => setIsCalendarOpen(false)}
        onAddNote={handleAddCalendarNote}
        onToggleNoteComplete={handleToggleCalendarNoteComplete}
        onToggleNoteImportant={handleToggleCalendarNoteImportant}
        onDeleteNote={handleDeleteCalendarNote}
        onWishBirthday={handleWishHappyBirthday}
      />

      <CallOverlay
        currentUser={currentUser}
        incomingCall={incomingCall}
        activeCall={activeCall}
        localStream={localCallStream}
        remoteStreams={remoteCallStreams}
        peerStates={peerCallStates}
        allUsers={users}
        callMessages={
          activeCall?.conversationId
            ? messagesByConv[activeCall.conversationId] || []
            : []
        }
        elapsedSeconds={callElapsedSeconds}
        isMuted={isCallMuted}
        isVideoOn={isCallVideoOn}
        isScreenSharing={isScreenSharing}
        isSpeakerOn={isSpeakerOn}
        callError={callError}
        onAcceptIncoming={handleAcceptIncomingCall}
        onDeclineIncoming={handleDeclineIncomingCall}
        onEndCall={handleEndActiveCall}
        onToggleMute={handleToggleCallMute}
        onToggleVideo={handleToggleCallVideo}
        onToggleScreenShare={handleToggleScreenShare}
        onToggleSpeaker={() => setIsSpeakerOn((prev) => !prev)}
        onInviteUser={handleInviteUserToCall}
        onSendCallMessage={(text) =>
          activeCall?.conversationId
            ? sendConversationPayload(activeCall.conversationId, text, null)
            : Promise.resolve()
        }
      />
    </div>
  );
}
