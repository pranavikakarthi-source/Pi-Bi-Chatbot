import {
  dedupeDirectConversations,
  dedupeUsersByIdentity,
  isMessageDeletedForUser,
} from "@/lib/chat/realtime";
import { createAdminClient } from "./admin";

const PENDING_SCHEMA_CODES = new Set(["PGRST205", "PGRST204", "42501"]);

export function isChatSchemaPendingError(error) {
  return Boolean(error?.code && PENDING_SCHEMA_CODES.has(error.code));
}

function mapAuthUserToProfile(authUser, dbRow) {
  const meta = authUser?.user_metadata || {};
  const email = (dbRow?.email || authUser?.email || "").toLowerCase();
  const fullName = dbRow?.full_name || meta.full_name || "";
  const username = dbRow?.username || meta.username || "";
  const displayName =
    fullName || username || (email ? email.split("@")[0] : "User");
  const profileCompleted = Boolean(
    dbRow?.profile_completed ?? meta.profile_completed
  );
  const hasApprovalColumn = Boolean(
    dbRow && Object.prototype.hasOwnProperty.call(dbRow, "approval_status")
  );
  const approvalStatus = hasApprovalColumn
    ? dbRow.approval_status || "pending"
    : profileCompleted
      ? "approved"
      : "pending";

  return {
    id: authUser.id,
    email,
    username,
    fullName,
    displayName,
    about: dbRow?.about || meta.about || "Hey there! I am using PingMe.",
    phone: dbRow?.phone || meta.phone || "",
    dateOfBirth: dbRow?.date_of_birth || meta.date_of_birth || "",
    avatarUrl: dbRow?.avatar_url || meta.avatar_url || "",
    isOnline: Boolean(dbRow?.is_online),
    isVerified: Boolean(dbRow?.is_verified ?? authUser?.email_confirmed_at),
    createdAt: dbRow?.created_at || authUser?.created_at || null,
    lastLoginAt: dbRow?.last_login_at || authUser?.last_sign_in_at || null,
    lastSeenAt: dbRow?.last_seen_at || authUser?.last_sign_in_at || null,
    profileCompleted,
    approvalStatus,
    approvedAt: dbRow?.approved_at || null,
    rejectionReason: dbRow?.rejection_reason || "",
  };
}

/**
 * Fetches registered users (merged from auth.users and public.users).
 * By default returns only approved users for chat contact lists.
 */
export async function listAllChatUsers(
  adminSupabase,
  { approvedOnly = true } = {}
) {
  const { data: authList, error: authErr } =
    await adminSupabase.auth.admin.listUsers({
      page: 1,
      perPage: 1000,
    });

  if (authErr) {
    throw new Error(authErr.message || "Failed to load users.");
  }

  const { data: dbRows, error: dbErr } = await adminSupabase
    .from("users")
    .select("*");

  const dbMap = new Map();
  if (!dbErr && Array.isArray(dbRows)) {
    dbRows.forEach((row) => dbMap.set(row.id, row));
  }

  const profiles = (authList?.users || [])
    .filter((u) => Boolean(u.email))
    .map((authUser) => mapAuthUserToProfile(authUser, dbMap.get(authUser.id)))
    .filter((u) =>
      !approvedOnly ? true : u.profileCompleted && u.approvalStatus === "approved"
    );

  const finalProfiles = approvedOnly ? dedupeUsersByIdentity(profiles) : profiles;
  return finalProfiles.sort((a, b) => a.displayName.localeCompare(b.displayName));
}

/**
 * Fetches paginated hydrated conversations (10 per retrieval by default) for a given user.
 */
export async function listUserConversations(
  adminSupabase,
  userId,
  usersById,
  { offset = 0, limit = 25 } = {}
) {
  const safeOffset = Math.max(0, Number(offset) || 0);
  const safeLimit = Math.max(1, Math.min(50, Number(limit) || 25));

  const { data: myMemberships, error: memErr } = await adminSupabase
    .from("conversation_participants")
    .select("conversation_id")
    .eq("user_id", userId);

  if (memErr) {
    if (isChatSchemaPendingError(memErr)) {
      return {
        conversations: [],
        chatTablesReady: false,
        hasMore: false,
        nextOffset: 0,
      };
    }
    throw new Error(memErr.message);
  }

  const conversationIds = (myMemberships || []).map((m) => m.conversation_id);
  if (conversationIds.length === 0) {
    return {
      conversations: [],
      chatTablesReady: true,
      hasMore: false,
      nextOffset: safeOffset,
    };
  }

  // Fetch bounded batch so duplicate direct rows can be merged cleanly before paginating.
  const fetchWindowEnd = Math.min(200, safeOffset + safeLimit * 3 + 10);
  const { data: rawConvs, error: convErr } = await adminSupabase
    .from("conversations")
    .select("*")
    .in("id", conversationIds)
    .order("last_message_at", { ascending: false })
    .range(0, fetchWindowEnd);

  if (convErr) {
    if (isChatSchemaPendingError(convErr)) {
      return {
        conversations: [],
        chatTablesReady: false,
        hasMore: false,
        nextOffset: 0,
      };
    }
    throw new Error(convErr.message);
  }

  const allFetched = rawConvs || [];
  const allFetchedIds = allFetched.map((c) => c.id);

  if (allFetchedIds.length === 0) {
    return {
      conversations: [],
      chatTablesReady: true,
      hasMore: false,
      nextOffset: safeOffset,
    };
  }

  const [partRes, msgRes, unreadRes] = await Promise.all([
    adminSupabase
      .from("conversation_participants")
      .select("*")
      .in("conversation_id", allFetchedIds),
    adminSupabase
      .from("messages")
      .select("*")
      .in("conversation_id", allFetchedIds)
      .order("created_at", { ascending: false })
      .limit(Math.max(200, allFetchedIds.length * 10)),
    adminSupabase
      .from("messages")
      .select("conversation_id, deleted_for_user_ids, deleted_for_everyone_at")
      .in("conversation_id", allFetchedIds)
      .neq("sender_id", userId)
      .is("read_at", null),
  ]);

  const participantsByConv = new Map();
  (partRes.data || []).forEach((row) => {
    const list = participantsByConv.get(row.conversation_id) || [];
    const profile = usersById.get(row.user_id);
    if (profile) {
      list.push({ ...profile, role: row.role });
    }
    participantsByConv.set(row.conversation_id, list);
  });

  const lastMessageByConv = new Map();
  (msgRes.data || []).forEach((msg) => {
    if (isMessageDeletedForUser(msg, userId)) return;
    if (!lastMessageByConv.has(msg.conversation_id)) {
      lastMessageByConv.set(msg.conversation_id, msg);
    }
  });

  const unreadCountByConv = new Map();
  (unreadRes.data || []).forEach((row) => {
    if (isMessageDeletedForUser(row, userId)) return;
    unreadCountByConv.set(
      row.conversation_id,
      (unreadCountByConv.get(row.conversation_id) || 0) + 1
    );
  });

  const hydratedAll = dedupeDirectConversations(
    allFetched.map((conv) => ({
      id: conv.id,
      type: conv.type,
      name: conv.name,
      avatarUrl: conv.avatar_url,
      createdBy: conv.created_by,
      lastMessageAt: conv.last_message_at,
      participants: participantsByConv.get(conv.id) || [],
      lastMessage: lastMessageByConv.get(conv.id) || null,
      unreadCount: unreadCountByConv.get(conv.id) || 0,
    })),
    userId
  );

  const conversations = hydratedAll.slice(safeOffset, safeOffset + safeLimit);
  const hasMore = hydratedAll.length > safeOffset + safeLimit;

  return {
    conversations,
    chatTablesReady: true,
    hasMore,
    nextOffset: safeOffset + conversations.length,
  };
}

/**
 * Checks whether a user belongs to a conversation.
 */
export async function isUserParticipant(adminSupabase, conversationId, userId) {
  const { data, error } = await adminSupabase
    .from("conversation_participants")
    .select("conversation_id")
    .eq("conversation_id", conversationId)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    if (isChatSchemaPendingError(error)) {
      return { isMember: false, chatTablesReady: false };
    }
    throw new Error(error.message);
  }

  return { isMember: Boolean(data), chatTablesReady: true };
}

/**
 * Fetches recent voice/video call logs for a given user.
 */
export async function listUserCallLogs(adminSupabase, userId) {
  if (!userId) {
    return { callLogs: [], callTablesReady: true };
  }

  const { data, error } = await adminSupabase
    .from("call_logs")
    .select("*")
    .or(`caller_id.eq.${userId},callee_ids.cs.{${userId}}`)
    .order("started_at", { ascending: false })
    .limit(60);

  if (error) {
    if (isChatSchemaPendingError(error)) {
      return { callLogs: [], callTablesReady: false };
    }
    throw new Error(error.message);
  }

  const scopedLogs = (data || []).filter(
    (row) =>
      row?.caller_id === userId ||
      (Array.isArray(row?.callee_ids) && row.callee_ids.includes(userId))
  );

  return { callLogs: scopedLogs, callTablesReady: true };
}

/**
 * Fetches paginated messages (10 per retrieval by default) for a single conversation_id,
 * returning oldest-to-newest order plus whether older messages exist.
 */
export async function listConversationMessages(
  adminSupabase,
  conversationId,
  { limit = 10, before = null, userId = null } = {}
) {
  const safeLimit = Math.max(1, Math.min(25, Number(limit) || 10));
  const fetchLimit = Math.min(60, safeLimit * 3 + 1);

  let query = adminSupabase
    .from("messages")
    .select("*")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(fetchLimit);

  if (before) {
    query = query.lt("created_at", before);
  }

  const { data, error } = await query;
  if (error) {
    if (isChatSchemaPendingError(error)) {
      return { messages: [], hasMore: false, nextBefore: null };
    }
    throw new Error(error.message);
  }

  const visibleRows = (data || []).filter(
    (msg) => !isMessageDeletedForUser(msg, userId)
  );
  const hasMore = visibleRows.length > safeLimit;
  const pageMessages = visibleRows.slice(0, safeLimit).reverse();
  const nextBefore = pageMessages[0]?.created_at || null;

  return { messages: pageMessages, hasMore, nextBefore };
}

/**
 * Lists all users sorted by most recent sign-in / registration for the Admin Panel.
 */
export async function listAdminUsersDirectory(
  adminSupabase,
  { search = "", filter = "all" } = {}
) {
  const allUsers = await listAllChatUsers(adminSupabase, {
    approvedOnly: false,
  });

  const counts = {
    all: allUsers.length,
    pendingApproval: allUsers.filter(
      (u) => u.profileCompleted && u.approvalStatus === "pending"
    ).length,
    approved: allUsers.filter((u) => u.approvalStatus === "approved").length,
    rejected: allUsers.filter((u) => u.approvalStatus === "rejected").length,
    online: allUsers.filter((u) => u.isOnline).length,
    verified: allUsers.filter((u) => u.isVerified).length,
    pending: allUsers.filter((u) => !u.profileCompleted).length,
  };

  const query = String(search || "").trim().toLowerCase();

  const users = allUsers
    .filter((u) => {
      if (
        filter === "pending_approval" &&
        !(u.profileCompleted && u.approvalStatus === "pending")
      ) {
        return false;
      }
      if (filter === "approved" && u.approvalStatus !== "approved") return false;
      if (filter === "rejected" && u.approvalStatus !== "rejected") return false;
      if (filter === "online" && !u.isOnline) return false;
      if (filter === "verified" && !u.isVerified) return false;
      if (filter === "pending" && u.profileCompleted) return false;
      if (!query) return true;
      return (
        u.displayName.toLowerCase().includes(query) ||
        u.email.toLowerCase().includes(query) ||
        (u.username || "").toLowerCase().includes(query) ||
        (u.phone || "").toLowerCase().includes(query)
      );
    })
    .sort((a, b) => {
      const aTs = new Date(a.lastLoginAt || a.createdAt || 0).getTime();
      const bTs = new Date(b.lastLoginAt || b.createdAt || 0).getTime();
      return bTs - aTs;
    });

  return { users, counts };
}
