import { NextResponse } from "next/server";
import { hasAdminAccessForChatUser } from "@/lib/auth/admin";
import { requireApprovedChatUser } from "@/lib/auth/chat-guard";
import { dedupeDirectConversations } from "@/lib/chat/realtime";
import {
  getCachedNewChats,
  getConvsPageCacheKey,
  setCachedJson,
} from "@/lib/cache/redis";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  listAllChatUsers,
  listUserCallLogs,
  listUserConversations,
} from "@/lib/supabase/chat";

export async function GET() {
  try {
    const auth = await requireApprovedChatUser();
    if (!auth.ok) {
      return auth.response;
    }
    const { user } = auth;

    const adminSupabase = createAdminClient();
    const allUsers = await listAllChatUsers(adminSupabase);
    const usersById = new Map(allUsers.map((u) => [u.id, u]));

    const baseCurrentUser = usersById.get(user.id) || {
      id: user.id,
      email: user.email,
      displayName: user.user_metadata?.full_name || user.email,
      username: user.user_metadata?.username || "",
      avatarUrl: user.user_metadata?.avatar_url || "",
    };

    const currentUser = {
      ...baseCurrentUser,
      isAdmin: await hasAdminAccessForChatUser(user.email),
    };

    const otherUsers = allUsers.filter((u) => u.id !== user.id);

    const [convPage, { callLogs }, cachedNewChats] = await Promise.all([
      listUserConversations(adminSupabase, user.id, usersById, {
        offset: 0,
        limit: 10,
      }),
      listUserCallLogs(adminSupabase, user.id),
      getCachedNewChats(user.id),
    ]);

    await setCachedJson(getConvsPageCacheKey(user.id, 0, 10), convPage, 45);

    const seenIds = new Set(convPage.conversations.map((c) => c.id));
    const mergedConversations = dedupeDirectConversations(
      [
        ...convPage.conversations,
        ...cachedNewChats.filter((c) => c?.id && !seenIds.has(c.id)),
      ],
      user.id
    ).slice(0, 10);

    return NextResponse.json({
      ok: true,
      currentUser,
      users: otherUsers,
      conversations: mergedConversations,
      chatTablesReady: convPage.chatTablesReady,
      hasMoreConversations: convPage.hasMore,
      nextConversationsOffset: convPage.nextOffset,
      callLogs,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to load chat workspace.",
      },
      { status: 500 }
    );
  }
}
