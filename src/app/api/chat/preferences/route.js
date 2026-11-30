import { NextResponse } from "next/server";
import { requireApprovedChatUser } from "@/lib/auth/chat-guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { isChatSchemaPendingError } from "@/lib/supabase/chat";
import { chatPreferenceSchema, getFirstZodError } from "@/lib/validation/schemas";

function formatPreferenceRow(row) {
  return {
    conversationId: row.conversation_id,
    isPinned: Boolean(row.is_pinned),
    pinnedAt: row.pinned_at || null,
    isFavourite: Boolean(row.is_favourite),
    isUnread: Boolean(row.is_unread),
    mutedUntil: row.muted_until || null,
    updatedAt: row.updated_at || null,
  };
}

export async function GET() {
  const guard = await requireApprovedChatUser();
  if (!guard.ok) return guard.response;

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("user_chat_preferences")
    .select("conversation_id, is_pinned, pinned_at, is_favourite, is_unread, muted_until, updated_at")
    .eq("user_id", guard.user.id);

  if (error) {
    if (isChatSchemaPendingError(error)) {
      return NextResponse.json({ ok: true, preferences: [], schemaPending: true });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    preferences: (data || []).map(formatPreferenceRow),
  });
}

export async function PATCH(request) {
  const guard = await requireApprovedChatUser();
  if (!guard.ok) return guard.response;

  let body = {};
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request payload." }, { status: 400 });
  }

  const parsed = chatPreferenceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: getFirstZodError(parsed, "Invalid chat preference payload.") },
      { status: 400 }
    );
  }

  const { conversationId, isPinned, isFavourite, isUnread, mutedUntil } = parsed.data;
  const admin = createAdminClient();

  const { data: membership, error: memberError } = await admin
    .from("conversation_members")
    .select("conversation_id")
    .eq("conversation_id", conversationId)
    .eq("user_id", guard.user.id)
    .maybeSingle();

  if (memberError) {
    if (isChatSchemaPendingError(memberError)) {
      return NextResponse.json({ ok: true, schemaPending: true });
    }
    return NextResponse.json({ error: memberError.message }, { status: 500 });
  }

  if (!membership) {
    return NextResponse.json({ error: "You do not have access to this conversation." }, { status: 403 });
  }

  const nowIso = new Date().toISOString();
  const upsertPayload = {
    user_id: guard.user.id,
    conversation_id: conversationId,
    updated_at: nowIso,
  };

  if (isPinned !== undefined) {
    upsertPayload.is_pinned = isPinned;
    upsertPayload.pinned_at = isPinned ? nowIso : null;
  }
  if (isFavourite !== undefined) {
    upsertPayload.is_favourite = isFavourite;
  }
  if (isUnread !== undefined) {
    upsertPayload.is_unread = isUnread;
  }
  if (mutedUntil !== undefined) {
    upsertPayload.muted_until = mutedUntil;
  }

  const { data, error } = await admin
    .from("user_chat_preferences")
    .upsert(upsertPayload, { onConflict: "user_id,conversation_id" })
    .select("conversation_id, is_pinned, pinned_at, is_favourite, is_unread, muted_until, updated_at")
    .single();

  if (error) {
    if (isChatSchemaPendingError(error)) {
      return NextResponse.json({
        ok: true,
        schemaPending: true,
        preference: {
          conversationId,
          isPinned: Boolean(isPinned),
          pinnedAt: isPinned ? nowIso : null,
          isFavourite: Boolean(isFavourite),
          isUnread: Boolean(isUnread),
          mutedUntil: mutedUntil ?? null,
          updatedAt: nowIso,
        },
      });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    preference: formatPreferenceRow(data),
  });
}
