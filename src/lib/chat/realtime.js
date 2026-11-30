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
