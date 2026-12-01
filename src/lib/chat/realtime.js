/**
 * Per-user Supabase Realtime channel helpers so chat messages, typing,
 * receipts, and notifications are sent only to verified participants.
 */

export function getUserEventsChannelName(userId) {
  return `user-events:${String(userId || "").trim()}`;
}

export function extractRecipientIds(conversation, currentUserId) {
  if (!conversation || !Array.isArray(conversation.participants)) {
    return [];
  }
  const seen = new Set();
  for (const participant of conversation.participants) {
    const id = participant?.id;
    if (id && id !== currentUserId) {
      seen.add(id);
    }
  }
  return Array.from(seen);
}

export function isConversationMember(conversations, conversationId, userId) {
  if (!conversationId || !userId) return false;

  if (String(conversationId).startsWith("direct:")) {
    const parts = String(conversationId).split(":");
    return parts.slice(1).includes(userId);
  }

  const conv = (conversations || []).find((c) => c?.id === conversationId);
  if (!conv || !Array.isArray(conv.participants)) {
    return false;
  }
  return conv.participants.some((p) => p?.id === userId);
}

export function isCallParticipant(callLog, userId) {
  if (!callLog || !userId) return false;
  if (callLog.caller_id === userId) return true;
  if (Array.isArray(callLog.callee_ids) && callLog.callee_ids.includes(userId)) {
    return true;
  }
  return false;
}

export function filterUserCallLogs(logs, userId) {
  if (!Array.isArray(logs) || !userId) return [];
  return logs.filter((log) => isCallParticipant(log, userId));
}

export function isMessageDeletedForUser(message, userId) {
  if (!message || !userId) return false;
  return (
    Array.isArray(message.deleted_for_user_ids) &&
    message.deleted_for_user_ids.includes(userId)
  );
}

export function isMessageDeletedForEveryone(message) {
  return Boolean(message?.deleted_for_everyone_at);
}

/**
 * Deduplicates direct conversations per peer (keeping the active/newest chat with messages)
 * while keeping all group conversations intact.
 */
export function dedupeDirectConversations(conversations, currentUserId) {
  if (!Array.isArray(conversations) || conversations.length === 0) return [];

  const result = [];
  const bestDirectByPeerKey = new Map();

  const scoreConv = (conv) => {
    const isLocal =
      String(conv.id || "").startsWith("direct:") ||
      String(conv.id || "").startsWith("group:");
    const hasMsg = Boolean(conv.lastMessage);
    const ts = new Date(conv.lastMessageAt || 0).getTime() || 0;
    return { isLocal, hasMsg, ts };
  };

  const isBetter = (candidate, existing) => {
    const a = scoreConv(candidate);
    const b = scoreConv(existing);
    if (a.isLocal !== b.isLocal) return !a.isLocal;
    if (a.hasMsg !== b.hasMsg) return a.hasMsg;
    return a.ts > b.ts;
  };

  for (const conv of conversations) {
    if (!conv?.id) continue;
    if (conv.type !== "direct") {
      result.push(conv);
      continue;
    }

    const peer = (conv.participants || []).find((p) => p?.id !== currentUserId);
    const emailKey = String(peer?.email || "").trim().toLowerCase();
    const phoneKey = String(peer?.phone || "").trim();
    const nameKey = String(peer?.fullName || peer?.displayName || "")
      .trim()
      .toLowerCase();
    const peerKey =
      peer?.id ||
      (emailKey ? `email:${emailKey}` : "") ||
      (nameKey && phoneKey ? `np:${nameKey}|${phoneKey}` : conv.id);

    const prev = bestDirectByPeerKey.get(peerKey);
    if (!prev || isBetter(conv, prev)) {
      bestDirectByPeerKey.set(peerKey, conv);
    }
  }

  return [...result, ...bestDirectByPeerKey.values()].sort(
    (a, b) =>
      new Date(b.lastMessageAt || 0).getTime() -
      new Date(a.lastMessageAt || 0).getTime()
  );
}

/**
 * Deduplicates user directory entries with matching email or matching name + phone number.
 */
export function dedupeUsersByIdentity(users) {
  if (!Array.isArray(users) || users.length === 0) return [];
  const byEmail = new Map();
  const byNamePhone = new Map();

  const pickBetter = (a, b) => {
    const aScore =
      (a.isOnline ? 100 : 0) +
      (a.profileCompleted ? 10 : 0) +
      (new Date(a.lastLoginAt || a.createdAt || 0).getTime() || 0) / 1e13;
    const bScore =
      (b.isOnline ? 100 : 0) +
      (b.profileCompleted ? 10 : 0) +
      (new Date(b.lastLoginAt || b.createdAt || 0).getTime() || 0) / 1e13;
    return aScore >= bScore ? a : b;
  };

  for (const user of users) {
    if (!user?.id) continue;
    const emailKey = String(user.email || "").trim().toLowerCase();
    const phoneKey = String(user.phone || "").trim();
    const nameKey = String(user.fullName || user.displayName || "")
      .trim()
      .toLowerCase();

    if (emailKey && byEmail.has(emailKey)) {
      const winner = pickBetter(user, byEmail.get(emailKey));
      byEmail.set(emailKey, winner);
      if (nameKey && phoneKey) {
        byNamePhone.set(`${nameKey}|${phoneKey}`, winner);
      }
      continue;
    }

    if (nameKey && phoneKey && byNamePhone.has(`${nameKey}|${phoneKey}`)) {
      const existing = byNamePhone.get(`${nameKey}|${phoneKey}`);
      const winner = pickBetter(user, existing);
      byNamePhone.set(`${nameKey}|${phoneKey}`, winner);
      const oldEmail = String(existing.email || "").trim().toLowerCase();
      if (oldEmail) byEmail.delete(oldEmail);
      if (emailKey) byEmail.set(emailKey, winner);
      continue;
    }

    if (emailKey) byEmail.set(emailKey, user);
    if (nameKey && phoneKey) byNamePhone.set(`${nameKey}|${phoneKey}`, user);
  }

  const unique = new Map();
  for (const u of [...byEmail.values(), ...byNamePhone.values()]) {
    unique.set(u.id, u);
  }
  return Array.from(unique.values());
}

function resolveBroadcastConfig(supabase) {
  const rawEndpoint =
    supabase?.realtime?.socketAdapter?.endPointURL?.() ||
    supabase?.realtime?.endPoint;
  if (!rawEndpoint || typeof rawEndpoint !== "string") return null;

  try {
    const parsed = new URL(rawEndpoint);
    parsed.protocol = parsed.protocol === "ws:" ? "http:" : "https:";
    parsed.pathname = `${parsed.pathname.replace(/\/websocket\/?$/i, "").replace(/\/+$/, "")}/api/broadcast`;

    const apiKey =
      supabase?.realtime?.apiKey ||
      supabase?.supabaseKey ||
      parsed.searchParams.get("apikey") ||
      "";
    const token =
      supabase?.realtime?.accessTokenValue ||
      supabase?.realtime?.headers?.Authorization?.replace(/^Bearer\s+/i, "") ||
      apiKey;

    if (apiKey && !parsed.searchParams.has("apikey")) {
      parsed.searchParams.set("apikey", apiKey);
    }

    return {
      url: parsed.toString(),
      apiKey,
      token,
    };
  } catch {
    return null;
  }
}

/**
 * Broadcasts a chat or call event strictly to each recipient's private `user-events:{uid}` channel.
 * Uses Realtime's batch HTTP broadcast endpoint directly when available to avoid `channels[]` teardown races.
 */
export async function broadcastToRecipients(
  supabase,
  recipientIds,
  event,
  payload,
  excludeUserId = null
) {
  if (!supabase || !event) return;
  const targets = Array.from(
    new Set(
      (recipientIds || []).filter((id) => id && id !== excludeUserId)
    )
  );
  if (targets.length === 0) return;

  const httpConfig = resolveBroadcastConfig(supabase);
  if (httpConfig?.url && httpConfig.apiKey && typeof fetch === "function") {
    try {
      const res = await fetch(httpConfig.url, {
        method: "POST",
        headers: {
          apikey: httpConfig.apiKey,
          ...(httpConfig.token
            ? { Authorization: `Bearer ${httpConfig.token}` }
            : {}),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messages: targets.map((recipientId) => ({
            topic: getUserEventsChannelName(recipientId),
            event,
            payload,
            private: false,
          })),
        }),
      });
      if (res.ok) return;
    } catch {
      // Fall through to Supabase channel fallback cleanly.
    }
  }

  await Promise.allSettled(
    targets.map(async (recipientId) => {
      const channel = supabase.channel(getUserEventsChannelName(recipientId));
      try {
        await channel.send({
          type: "broadcast",
          event,
          payload,
        });
      } finally {
        supabase.removeChannel(channel);
      }
    })
  );
}

export function isConversationMuted(pref, nowMs = Date.now()) {
  if (!pref?.mutedUntil) return false;
  const mutedUntilMs = new Date(pref.mutedUntil).getTime();
  return Number.isFinite(mutedUntilMs) && mutedUntilMs > nowMs;
}

export function computeMuteUntil(durationMs, nowMs = Date.now()) {
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs <= 0) {
    return null;
  }
  return new Date(nowMs + durationMs).toISOString();
}

export function sortConversationsWithPreferences(conversations, prefsByConvId = {}) {
  if (!Array.isArray(conversations)) return [];
  return [...conversations].sort((a, b) => {
    const aPinned = Boolean(prefsByConvId[a?.id]?.isPinned);
    const bPinned = Boolean(prefsByConvId[b?.id]?.isPinned);
    if (aPinned !== bPinned) return aPinned ? -1 : 1;

    if (aPinned && bPinned) {
      const aPinTime = new Date(prefsByConvId[a.id]?.pinnedAt || 0).getTime() || 0;
      const bPinTime = new Date(prefsByConvId[b.id]?.pinnedAt || 0).getTime() || 0;
      if (aPinTime !== bPinTime) return bPinTime - aPinTime;
    }

    const aMsgTime = new Date(a?.lastMessageAt || 0).getTime() || 0;
    const bMsgTime = new Date(b?.lastMessageAt || 0).getTime() || 0;
    return bMsgTime - aMsgTime;
  });
}

export function filterConversationsWithPreferences(
  conversations,
  {
    filterTab = "all",
    prefsByConvId = {},
    unreadCountByConv = {},
    searchQuery = "",
    getDisplay,
  }
) {
  const normalizedQuery = String(searchQuery || "").trim().toLowerCase();
  const filtered = (Array.isArray(conversations) ? conversations : []).filter((conv) => {
    const pref = prefsByConvId[conv?.id];
    const hasUnread =
      Boolean(pref?.isUnread) || (unreadCountByConv?.[conv?.id] || 0) > 0;
    if (filterTab === "direct" && conv.type !== "direct") return false;
    if (filterTab === "group" && conv.type !== "group") return false;
    if (filterTab === "unread" && !hasUnread) return false;
    if (filterTab === "favourites" && !pref?.isFavourite) return false;

    if (!normalizedQuery) return true;
    const display = typeof getDisplay === "function" ? getDisplay(conv) : null;
    const title = String(display?.title || conv?.name || "").toLowerCase();
    const peerEmail = String(display?.peer?.email || "").toLowerCase();
    const peerUsername = String(display?.peer?.username || "").toLowerCase();
    return (
      title.includes(normalizedQuery) ||
      peerEmail.includes(normalizedQuery) ||
      peerUsername.includes(normalizedQuery)
    );
  });

  return sortConversationsWithPreferences(filtered, prefsByConvId);
}

export function countUnreadConversations(
  conversations,
  prefsByConvId = {},
  unreadCountByConv = {}
) {
  if (!Array.isArray(conversations)) return 0;
  return conversations.reduce((count, conv) => {
    if (!conv?.id) return count;
    const isMarkedUnread = Boolean(prefsByConvId?.[conv.id]?.isUnread);
    const msgCount = unreadCountByConv?.[conv.id] ?? conv.unreadCount ?? 0;
    return isMarkedUnread || msgCount > 0 ? count + 1 : count;
  }, 0);
}

export function parseDobDayMonth(dobStr) {
  const raw = String(dobStr || "").trim();
  if (!raw) return null;

  // dd-mm-yyyy (standard PingMe DOB format)
  const dmy = /^(\d{2})-(\d{2})-(\d{4})$/.exec(raw);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { day, month };
    }
  }

  // yyyy-mm-dd fallback
  const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (ymd) {
    const month = Number(ymd[2]);
    const day = Number(ymd[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { day, month };
    }
  }

  return null;
}

export function getLocalDateKey(nowDate = new Date()) {
  const yyyy = nowDate.getFullYear();
  const mm = String(nowDate.getMonth() + 1).padStart(2, "0");
  const dd = String(nowDate.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export function isBirthdayToday(dobStr, nowDateOrKey = new Date()) {
  const parsed = parseDobDayMonth(dobStr);
  if (!parsed) return false;

  if (typeof nowDateOrKey === "string") {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(nowDateOrKey.trim());
    if (!m) return false;
    return parsed.day === Number(m[3]) && parsed.month === Number(m[2]);
  }

  return (
    parsed.day === nowDateOrKey.getDate() &&
    parsed.month === nowDateOrKey.getMonth() + 1
  );
}

export function getBirthdayUsersToday(users, excludeUserId = "", nowDateOrKey = new Date()) {
  if (!Array.isArray(users) || users.length === 0) return [];
  if (typeof nowDateOrKey === "string" && !nowDateOrKey.trim()) return [];
  const seen = new Set();
  const result = [];
  for (const user of users) {
    if (!user?.id || user.id === excludeUserId) continue;
    if (seen.has(user.id)) continue;
    if (isBirthdayToday(user.dateOfBirth, nowDateOrKey)) {
      seen.add(user.id);
      result.push(user);
    }
  }
  return result;
}

export function formatBirthdayWishMessage(user) {
  const name = user?.displayName || user?.fullName || user?.username || "friend";
  return `Happy Birthday, ${name}! 🎂🎉🥳`;
}

export function getBirthdaysOnDateKey(users, dateKey) {
  if (!Array.isArray(users) || !dateKey) return [];
  const seen = new Set();
  const result = [];
  for (const user of users) {
    if (!user?.id || seen.has(user.id)) continue;
    if (isBirthdayToday(user.dateOfBirth, dateKey)) {
      seen.add(user.id);
      result.push(user);
    }
  }
  return result;
}

export function buildCalendarMonthGrid(year, monthIndex) {
  const firstDay = new Date(year, monthIndex, 1);
  const startDow = firstDay.getDay(); // 0 = Sun
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const prevMonthDays = new Date(year, monthIndex, 0).getDate();

  const cells = [];
  const totalCells = Math.ceil((startDow + daysInMonth) / 7) * 7;

  for (let i = 0; i < totalCells; i += 1) {
    const dayOffset = i - startDow + 1;
    let cellYear = year;
    let cellMonth = monthIndex;
    let dayNum = dayOffset;
    let inCurrentMonth = true;

    if (dayOffset <= 0) {
      inCurrentMonth = false;
      cellMonth -= 1;
      if (cellMonth < 0) {
        cellMonth = 11;
        cellYear -= 1;
      }
      dayNum = prevMonthDays + dayOffset;
    } else if (dayOffset > daysInMonth) {
      inCurrentMonth = false;
      cellMonth += 1;
      if (cellMonth > 11) {
        cellMonth = 0;
        cellYear += 1;
      }
      dayNum = dayOffset - daysInMonth;
    }

    const yyyy = cellYear;
    const mm = String(cellMonth + 1).padStart(2, "0");
    const dd = String(dayNum).padStart(2, "0");
    cells.push({
      dateKey: `${yyyy}-${mm}-${dd}`,
      day: dayNum,
      inCurrentMonth,
    });
  }

  return cells;
}

export function parseTimeLabelToMinutes(timeLabel) {
  const raw = String(timeLabel || "").trim();
  if (!raw) return null;

  // Match 12-hour format like "12:00 PM" or "9:30 am"
  const m12 = /^(\d{1,2}):(\d{2})\s*(am|pm)$/i.exec(raw);
  if (m12) {
    let hh = Number(m12[1]);
    const mm = Number(m12[2]);
    const period = m12[3].toLowerCase();
    if (hh < 1 || hh > 12 || mm < 0 || mm > 59) return null;
    if (period === "am") {
      hh = hh === 12 ? 0 : hh;
    } else {
      hh = hh === 12 ? 12 : hh + 12;
    }
    return hh * 60 + mm;
  }

  // Match 24-hour format like "14:30" or "09:05"
  const m24 = /^(\d{1,2}):(\d{2})$/.exec(raw);
  if (m24) {
    const hh = Number(m24[1]);
    const mm = Number(m24[2]);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
    return hh * 60 + mm;
  }

  return null;
}

export function getDueCalendarNotes(notes, nowDate = new Date()) {
  if (!Array.isArray(notes) || notes.length === 0) return [];
  const todayKey = getLocalDateKey(nowDate);
  const nowMinutes = nowDate.getHours() * 60 + nowDate.getMinutes();

  return notes.filter((note) => {
    if (!note || note.isCompleted) return false;
    if (note.noteDate !== todayKey) return false;

    const targetMinutes = parseTimeLabelToMinutes(note.timeLabel);
    if (targetMinutes === null) return false;
    if (nowMinutes < targetMinutes) return false;

    // Do not fire retroactively if the note was created on the same day after that time already passed.
    if (note.createdAt) {
      const created = new Date(note.createdAt);
      if (!Number.isNaN(created.getTime()) && getLocalDateKey(created) === todayKey) {
        const createdMinutes = created.getHours() * 60 + created.getMinutes();
        if (createdMinutes > targetMinutes) {
          return false;
        }
      }
    }

    return true;
  });
}
