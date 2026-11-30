import { NextResponse } from "next/server";
import { requireApprovedChatUser } from "@/lib/auth/chat-guard";
import { broadcastToRecipients } from "@/lib/chat/realtime";
import { sendPushToRecipients } from "@/lib/notifications/push";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  isChatSchemaPendingError,
  isUserParticipant,
  listUserCallLogs,
} from "@/lib/supabase/chat";

export async function GET() {
  try {
    const auth = await requireApprovedChatUser();
    if (!auth.ok) {
      return auth.response;
    }
    const { user } = auth;

    const adminSupabase = createAdminClient();
    const { callLogs, callTablesReady } = await listUserCallLogs(
      adminSupabase,
      user.id
    );

    return NextResponse.json({ ok: true, callLogs, callTablesReady });
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Failed to load call logs.",
      },
      { status: 500 }
    );
  }
}

export async function POST(request) {
  try {
    const auth = await requireApprovedChatUser();
    if (!auth.ok) {
      return auth.response;
    }
    const { user } = auth;

    const body = await request.json();
    const callId = String(body?.callId || "").trim();
    const conversationId = body?.conversationId ? String(body.conversationId) : null;
    const callType = body?.callType === "video" ? "video" : "audio";
    const isGroup = Boolean(body?.isGroup);
    const title = body?.title ? String(body.title).trim().slice(0, 120) : null;
    let calleeIds = Array.isArray(body?.calleeIds)
      ? Array.from(
          new Set(
            body.calleeIds
              .map((id) => String(id).trim())
              .filter((id) => id && id !== user.id)
          )
        )
      : [];

    if (!callId || calleeIds.length === 0) {
      return NextResponse.json(
        { error: "callId and calleeIds are required." },
        { status: 400 }
      );
    }

    const adminSupabase = createAdminClient();
    const isRealConv =
      Boolean(conversationId) &&
      !String(conversationId).startsWith("direct:") &&
      !String(conversationId).startsWith("group:");

    if (isRealConv) {
      const { isMember, chatTablesReady } = await isUserParticipant(
        adminSupabase,
        conversationId,
        user.id
      );
      if (chatTablesReady && !isMember) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      if (chatTablesReady) {
        const { data: memberRows } = await adminSupabase
          .from("conversation_participants")
          .select("user_id")
          .eq("conversation_id", conversationId);

        if (Array.isArray(memberRows) && memberRows.length > 0) {
          const memberSet = new Set(memberRows.map((m) => m.user_id));
          calleeIds = calleeIds.filter((id) => memberSet.has(id));
          if (calleeIds.length === 0) {
            return NextResponse.json(
              { error: "No valid conversation participants to call." },
              { status: 400 }
            );
          }
        }
      }
    }
    const now = new Date().toISOString();
    const fallbackLog = {
      id: callId,
      call_id: callId,
      conversation_id: conversationId,
      caller_id: user.id,
      callee_ids: calleeIds,
      call_type: callType,
      is_group: isGroup,
      title,
      status: "ringing",
      started_at: now,
      answered_at: null,
      ended_at: null,
      duration_seconds: 0,
    };

    const { data: inserted, error: insertErr } = await adminSupabase
      .from("call_logs")
      .upsert(
        {
          call_id: callId,
          conversation_id: conversationId,
          caller_id: user.id,
          callee_ids: calleeIds,
          call_type: callType,
          is_group: isGroup,
          title,
          status: "ringing",
          started_at: now,
        },
        { onConflict: "call_id" }
      )
      .select()
      .single();

    if (insertErr && !isChatSchemaPendingError(insertErr)) {
      return NextResponse.json({ error: insertErr.message }, { status: 500 });
    }

    const meta = user.user_metadata || {};
    const callerName =
      meta.full_name || meta.username || user.email?.split("@")[0] || "Someone";
    const pushTitle = isGroup && title ? `${title}` : callerName;
    const pushBody =
      callType === "video"
        ? isGroup
          ? `${callerName} started a group video call`
          : "Incoming video call..."
        : isGroup
          ? `${callerName} started a group voice call`
          : "Incoming voice call...";

    const callerProfile = {
      id: user.id,
      email: user.email,
      displayName: callerName,
      username: meta.username || "",
      avatarUrl: meta.avatar_url || "",
    };

    await broadcastToRecipients(
      adminSupabase,
      calleeIds,
      "call_invite",
      {
        callId,
        conversationId,
        caller: callerProfile,
        calleeIds,
        participants: Array.isArray(body?.participants)
          ? body.participants
          : [callerProfile],
        callType,
        isGroup,
        title: pushTitle,
        avatarUrl: isGroup ? body?.avatarUrl || "" : meta.avatar_url || "",
      },
      user.id
    ).catch(() => {});

    await sendPushToRecipients({
      adminSupabase,
      recipientIds: calleeIds,
      title: pushTitle,
      body: pushBody,
      icon: meta.avatar_url || "/favicon.ico",
      conversationId,
      url: conversationId ? `/?chat=${encodeURIComponent(conversationId)}` : "/",
    }).catch(() => {});

    return NextResponse.json({
      ok: true,
      callLog: inserted || fallbackLog,
      schemaPending: Boolean(insertErr && isChatSchemaPendingError(insertErr)),
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Failed to start call log.",
      },
      { status: 500 }
    );
  }
}

export async function PATCH(request) {
  try {
    const auth = await requireApprovedChatUser();
    if (!auth.ok) {
      return auth.response;
    }
    const { user } = auth;

    const body = await request.json();
    const callId = String(body?.callId || "").trim();
    const status = String(body?.status || "").trim();
    const durationSeconds = Math.max(0, Number(body?.durationSeconds || 0) || 0);

    if (
      !callId ||
      !["ringing", "answered", "ended", "missed", "rejected"].includes(status)
    ) {
      return NextResponse.json(
        { error: "Valid callId and status are required." },
        { status: 400 }
      );
    }

    const adminSupabase = createAdminClient();
    const now = new Date().toISOString();
    const patch = { status };
    if (status === "answered") {
      patch.answered_at = now;
    } else if (["ended", "missed", "rejected"].includes(status)) {
      patch.ended_at = now;
      patch.duration_seconds = Math.round(durationSeconds);
    }

    const { data: updated, error: updateErr } = await adminSupabase
      .from("call_logs")
      .update(patch)
      .eq("call_id", callId)
      .or(`caller_id.eq.${user.id},callee_ids.cs.{${user.id}}`)
      .select()
      .maybeSingle();

    if (updateErr && !isChatSchemaPendingError(updateErr)) {
      return NextResponse.json({ error: updateErr.message }, { status: 500 });
    }

    return NextResponse.json({
      ok: true,
      callLog: updated || null,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Failed to update call log.",
      },
      { status: 500 }
    );
  }
}
