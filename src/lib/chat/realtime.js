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

/**
 * Broadcasts a chat event strictly to each recipient's private `user-events:{uid}` channel.
 * Unsubscribed channels automatically use Realtime's REST broadcast endpoint cleanly.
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
