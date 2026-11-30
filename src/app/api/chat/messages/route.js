import { NextResponse } from "next/server";
import { invalidateUserConversationCaches } from "@/lib/cache/redis";
import { requireApprovedChatUser } from "@/lib/auth/chat-guard";
import {
  broadcastToRecipients,
  isMessageDeletedForUser,
} from "@/lib/chat/realtime";
import { sendPushToConversationMembers } from "@/lib/notifications/push";
import { createAdminClient } from "@/lib/supabase/admin";
import { ensurePublicBucket } from "@/lib/supabase/storage";
import {
  isChatSchemaPendingError,
  isUserParticipant,
  listConversationMessages,
} from "@/lib/supabase/chat";
import {
  deleteMessageSchema,
  getFirstZodError,
} from "@/lib/validation/schemas";

const CHAT_MEDIA_BUCKET = "chat-media";
const MAX_MEDIA_BYTES = 25 * 1024 * 1024; // 25 MB

const IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);
const VIDEO_MIME_TYPES = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
]);

function inferMessageType(file, requestedType) {
  if (!file) return "text";
  if (IMAGE_MIME_TYPES.has(file.type) || requestedType === "image") {
    return "image";
  }
  if (VIDEO_MIME_TYPES.has(file.type) || requestedType === "video") {
    return "video";
  }
  return "document";
}

function sanitizeFileName(name) {
  return String(name || "attachment")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .slice(0, 80);
}

export async function GET(request) {
  try {
    const auth = await requireApprovedChatUser();
    if (!auth.ok) {
      return auth.response;
    }
    const { user } = auth;

    const { searchParams } = new URL(request.url);
    const conversationId = String(searchParams.get("conversationId") || "").trim();
    const before = searchParams.get("before")
      ? String(searchParams.get("before")).trim()
      : null;
    const limit = Math.max(
      1,
      Math.min(10, Number(searchParams.get("limit") || 10) || 10)
    );

    if (!conversationId) {
      return NextResponse.json(
        { error: "conversationId is required." },
        { status: 400 }
      );
    }

    const adminSupabase = createAdminClient();
    const { isMember, chatTablesReady } = await isUserParticipant(
      adminSupabase,
      conversationId,
      user.id
    );

    if (!chatTablesReady) {
      return NextResponse.json({
        ok: true,
        messages: [],
        hasMore: false,
        nextBefore: null,
        chatTablesReady: false,
      });
    }

    if (!isMember) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { messages, hasMore, nextBefore } = await listConversationMessages(
      adminSupabase,
      conversationId,
      { limit, before, userId: user.id }
    );

    return NextResponse.json({
      ok: true,
      messages,
      hasMore,
      nextBefore,
      chatTablesReady: true,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to load messages.",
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

    const contentType = request.headers.get("content-type") || "";
    let conversationId = "";
    let content = "";
    let requestedType = "";
    let recipientOnline = false;
    let file = null;

    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      conversationId = String(formData.get("conversationId") || "").trim();
      content = String(formData.get("content") || "").trim();
      requestedType = String(formData.get("messageType") || "").trim();
      recipientOnline = formData.get("recipientOnline") === "true";
      const uploaded = formData.get("file");
      if (uploaded && typeof uploaded === "object" && uploaded.size > 0) {
        file = uploaded;
      }
    } else {
      const body = await request.json();
      conversationId = String(body?.conversationId || "").trim();
      content = String(body?.content || "").trim();
      recipientOnline = Boolean(body?.recipientOnline);
    }

    if (!conversationId) {
      return NextResponse.json(
        { error: "conversationId is required." },
        { status: 400 }
      );
    }

    if (!content && !file) {
      return NextResponse.json(
        { error: "Message text or attachment is required." },
        { status: 400 }
      );
    }

    const adminSupabase = createAdminClient();
    const { isMember, chatTablesReady } = await isUserParticipant(
      adminSupabase,
      conversationId,
      user.id
    );

    if (!chatTablesReady) {
      return NextResponse.json(
        {
          error:
            "Chat database tables are not set up yet. Run supabase/migrations/003_create_chat_tables.sql in Supabase SQL Editor.",
        },
        { status: 503 }
      );
    }

    if (!isMember) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const messageType = inferMessageType(file, requestedType);
    let mediaUrl = null;
    let mediaName = null;
    let mediaSize = null;
    let mediaMime = null;

    if (file) {
      if (file.size > MAX_MEDIA_BYTES) {
        return NextResponse.json(
          { error: "Attachment must be 25 MB or smaller." },
          { status: 400 }
        );
      }

      if (messageType === "image" && !IMAGE_MIME_TYPES.has(file.type)) {
        return NextResponse.json(
          { error: "Photo must be JPG, PNG, WebP, or GIF." },
          { status: 400 }
        );
      }

      if (messageType === "video" && !VIDEO_MIME_TYPES.has(file.type)) {
        return NextResponse.json(
          { error: "Video must be MP4, WebM, or MOV." },
          { status: 400 }
        );
      }

      await ensurePublicBucket(adminSupabase, CHAT_MEDIA_BUCKET, {
        fileSizeLimit: MAX_MEDIA_BYTES,
      });

      const safeName = sanitizeFileName(file.name);
      const storagePath = `${conversationId}/${user.id}-${Date.now()}-${safeName}`;
      const buffer = Buffer.from(await file.arrayBuffer());

      const { error: uploadErr } = await adminSupabase.storage
        .from(CHAT_MEDIA_BUCKET)
        .upload(storagePath, buffer, {
          contentType: file.type || "application/octet-stream",
          upsert: false,
        });

      if (uploadErr) {
        return NextResponse.json(
          { error: uploadErr.message || "Failed to upload attachment." },
          { status: 500 }
        );
      }

      const { data: urlData } = adminSupabase.storage
        .from(CHAT_MEDIA_BUCKET)
        .getPublicUrl(storagePath);

      mediaUrl = urlData?.publicUrl || null;
      mediaName = file.name || safeName;
      mediaSize = file.size;
      mediaMime = file.type || "application/octet-stream";
    }

    const now = new Date().toISOString();
    const baseRow = {
      conversation_id: conversationId,
      sender_id: user.id,
      content: content || null,
      message_type: messageType,
      media_url: mediaUrl,
      media_name: mediaName,
      media_size: mediaSize,
      media_mime: mediaMime,
      created_at: now,
    };

    let insertResult = await adminSupabase
      .from("messages")
      .insert(
        recipientOnline ? { ...baseRow, delivered_at: now } : baseRow
      )
      .select()
      .single();

    // Gracefully fall back if 004_add_message_receipts.sql hasn't been applied yet.
    if (
      insertResult.error?.code === "PGRST204" &&
      recipientOnline
    ) {
      insertResult = await adminSupabase
        .from("messages")
        .insert(baseRow)
        .select()
        .single();
    }

    const { data: insertedMsg, error: insertErr } = insertResult;

    if (insertErr) {
      if (isChatSchemaPendingError(insertErr)) {
        return NextResponse.json(
          { error: "Run 003_create_chat_tables.sql in Supabase SQL Editor first." },
          { status: 503 }
        );
      }
      return NextResponse.json({ error: insertErr.message }, { status: 500 });
    }

    await adminSupabase
      .from("conversations")
      .update({
        last_message_at: now,
        updated_at: now,
      })
      .eq("id", conversationId);

    // Fire Web Push notifications for recipients whose browser tab is closed/backgrounded.
    const meta = user.user_metadata || {};
    const senderName =
      meta.full_name || meta.username || user.email?.split("@")[0] || "User";
    const previewText =
      messageType === "image"
        ? content
          ? `📷 ${content}`
          : "📷 Sent a photo"
        : messageType === "video"
          ? content
            ? `🎥 ${content}`
            : "🎥 Sent a video"
          : messageType === "document"
            ? `📄 ${mediaName || "Sent a document"}`
            : content;

    const [{ data: convInfo }, { data: convParticipants }] = await Promise.all([
      adminSupabase
        .from("conversations")
        .select("type, name")
        .eq("id", conversationId)
        .maybeSingle(),
      adminSupabase
        .from("conversation_participants")
        .select("user_id")
        .eq("conversation_id", conversationId),
    ]);

    const recipientIds = (convParticipants || [])
      .map((p) => p.user_id)
      .filter((id) => id && id !== user.id);

    await invalidateUserConversationCaches(
      (convParticipants || []).map((p) => p.user_id)
    ).catch(() => {});

    await sendPushToConversationMembers({
      adminSupabase,
      conversationId,
      senderId: user.id,
      senderName,
      senderAvatar: meta.avatar_url || null,
      groupName: convInfo?.type === "group" ? convInfo.name : null,
      previewText,
    }).catch(() => {});

    return NextResponse.json({
      ok: true,
      message: insertedMsg,
      recipientIds,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to send message.",
      },
      { status: 500 }
    );
  }
}

export async function DELETE(request) {
  try {
    const auth = await requireApprovedChatUser();
    if (!auth.ok) {
      return auth.response;
    }
    const { user } = auth;

    const body = await request.json().catch(() => ({}));
    const parsed = deleteMessageSchema.safeParse({
      messageId: body?.messageId,
      mode: body?.mode,
    });

    if (!parsed.success) {
      return NextResponse.json(
        { error: getFirstZodError(parsed, "Invalid message delete request.") },
        { status: 400 }
      );
    }

    const { messageId, mode } = parsed.data;
    const adminSupabase = createAdminClient();

    const { data: existingMsg, error: fetchErr } = await adminSupabase
      .from("messages")
      .select("*")
      .eq("id", messageId)
      .maybeSingle();

    if (fetchErr) {
      if (isChatSchemaPendingError(fetchErr)) {
        return NextResponse.json(
          { error: "Run 009_add_message_deletions.sql in Supabase SQL Editor first." },
          { status: 503 }
        );
      }
      return NextResponse.json({ error: fetchErr.message }, { status: 500 });
    }

    if (!existingMsg) {
      return NextResponse.json({ error: "Message not found." }, { status: 404 });
    }

    const { isMember, chatTablesReady } = await isUserParticipant(
      adminSupabase,
      existingMsg.conversation_id,
      user.id
    );

    if (!chatTablesReady) {
      return NextResponse.json(
        { error: "Chat database tables are not ready." },
        { status: 503 }
      );
    }

    if (!isMember) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { data: convParticipants } = await adminSupabase
      .from("conversation_participants")
      .select("user_id")
      .eq("conversation_id", existingMsg.conversation_id);

    const participantIds = (convParticipants || []).map((p) => p.user_id);
    const recipientIds = participantIds.filter((id) => id && id !== user.id);

    if (mode === "everyone") {
      if (existingMsg.sender_id !== user.id) {
        return NextResponse.json(
          { error: "You can only delete your own messages for everyone." },
          { status: 403 }
        );
      }

      const now = new Date().toISOString();
      const { data: updatedMsg, error: updateErr } = await adminSupabase
        .from("messages")
        .update({
          content: null,
          media_url: null,
          media_name: null,
          media_size: null,
          media_mime: null,
          deleted_for_everyone_at: now,
          deleted_by: user.id,
        })
        .eq("id", messageId)
        .select()
        .single();

      if (updateErr) {
        if (isChatSchemaPendingError(updateErr)) {
          return NextResponse.json(
            {
              error:
                "Run supabase/migrations/009_add_message_deletions.sql in Supabase SQL Editor first.",
            },
            { status: 503 }
          );
        }
        return NextResponse.json({ error: updateErr.message }, { status: 500 });
      }

      await invalidateUserConversationCaches(participantIds).catch(() => {});

      await broadcastToRecipients(
        adminSupabase,
        recipientIds,
        "message_deleted",
        {
          mode: "everyone",
          conversationId: existingMsg.conversation_id,
          message: updatedMsg,
        },
        user.id
      ).catch(() => {});

      return NextResponse.json({
        ok: true,
        mode: "everyone",
        conversationId: existingMsg.conversation_id,
        message: updatedMsg,
        recipientIds,
      });
    }

    // "Delete for me": hide only for the requesting user.
    const existingHidden = Array.isArray(existingMsg.deleted_for_user_ids)
      ? existingMsg.deleted_for_user_ids
      : [];
    const nextHidden = Array.from(new Set([...existingHidden, user.id]));

    const { error: hideErr } = await adminSupabase
      .from("messages")
      .update({ deleted_for_user_ids: nextHidden })
      .eq("id", messageId);

    if (hideErr) {
      if (isChatSchemaPendingError(hideErr)) {
        return NextResponse.json(
          {
            error:
              "Run supabase/migrations/009_add_message_deletions.sql in Supabase SQL Editor first.",
          },
          { status: 503 }
        );
      }
      return NextResponse.json({ error: hideErr.message }, { status: 500 });
    }

    await invalidateUserConversationCaches([user.id]).catch(() => {});

    const { data: recentRows } = await adminSupabase
      .from("messages")
      .select("*")
      .eq("conversation_id", existingMsg.conversation_id)
      .order("created_at", { ascending: false })
      .limit(20);

    const nextLastMessage =
      (recentRows || []).find((m) => !isMessageDeletedForUser(m, user.id)) ||
      null;

    return NextResponse.json({
      ok: true,
      mode: "me",
      messageId,
      conversationId: existingMsg.conversation_id,
      nextLastMessage,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to delete message.",
      },
      { status: 500 }
    );
  }
}
