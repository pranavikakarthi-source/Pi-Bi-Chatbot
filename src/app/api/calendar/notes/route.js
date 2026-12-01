import { NextResponse } from "next/server";
import { requireApprovedChatUser } from "@/lib/auth/chat-guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { isChatSchemaPendingError } from "@/lib/supabase/chat";
import {
  createCalendarNoteSchema,
  deleteCalendarNoteSchema,
  getFirstZodError,
  updateCalendarNoteSchema,
} from "@/lib/validation/schemas";

function formatNoteRow(row) {
  return {
    id: row.id,
    noteDate: row.note_date,
    title: row.title,
    content: row.content || "",
    timeLabel: row.time_label || "",
    isCompleted: Boolean(row.is_completed),
    isImportant: Boolean(row.is_important),
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
  };
}

export async function GET() {
  const guard = await requireApprovedChatUser();
  if (!guard.ok) return guard.response;

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("calendar_notes")
    .select("*")
    .eq("user_id", guard.user.id)
    .order("note_date", { ascending: true })
    .order("created_at", { ascending: true });

  if (error) {
    if (isChatSchemaPendingError(error)) {
      return NextResponse.json({ ok: true, notes: [], schemaPending: true });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    notes: (data || []).map(formatNoteRow),
  });
}

export async function POST(request) {
  const guard = await requireApprovedChatUser();
  if (!guard.ok) return guard.response;

  let body = {};
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request payload." }, { status: 400 });
  }

  const parsed = createCalendarNoteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: getFirstZodError(parsed, "Invalid calendar note.") },
      { status: 400 }
    );
  }

  const { noteDate, title, content, timeLabel, isImportant } = parsed.data;
  const admin = createAdminClient();
  const nowIso = new Date().toISOString();

  const { data, error } = await admin
    .from("calendar_notes")
    .insert({
      user_id: guard.user.id,
      note_date: noteDate,
      title,
      content,
      time_label: timeLabel,
      is_completed: false,
      is_important: isImportant,
      created_at: nowIso,
      updated_at: nowIso,
    })
    .select("*")
    .single();

  if (error) {
    if (isChatSchemaPendingError(error)) {
      return NextResponse.json({
        ok: true,
        schemaPending: true,
        note: {
          id: `local-${Date.now()}`,
          noteDate,
          title,
          content,
          timeLabel,
          isCompleted: false,
          isImportant,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true, note: formatNoteRow(data) });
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

  const parsed = updateCalendarNoteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: getFirstZodError(parsed, "Invalid update payload.") },
      { status: 400 }
    );
  }

  const { id, title, content, timeLabel, isCompleted, isImportant } = parsed.data;
  if (String(id).startsWith("local-")) {
    return NextResponse.json({ ok: true, localOnly: true });
  }

  const admin = createAdminClient();
  const updates = { updated_at: new Date().toISOString() };
  if (title !== undefined) updates.title = title;
  if (content !== undefined) updates.content = content;
  if (timeLabel !== undefined) updates.time_label = timeLabel;
  if (isCompleted !== undefined) updates.is_completed = isCompleted;
  if (isImportant !== undefined) updates.is_important = isImportant;

  const { data, error } = await admin
    .from("calendar_notes")
    .update(updates)
    .eq("id", id)
    .eq("user_id", guard.user.id)
    .select("*")
    .single();

  if (error) {
    if (isChatSchemaPendingError(error)) {
      return NextResponse.json({ ok: true, schemaPending: true });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true, note: formatNoteRow(data) });
}

export async function DELETE(request) {
  const guard = await requireApprovedChatUser();
  if (!guard.ok) return guard.response;

  let body = {};
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request payload." }, { status: 400 });
  }

  const parsed = deleteCalendarNoteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: getFirstZodError(parsed, "Note ID is required.") },
      { status: 400 }
    );
  }

  if (String(parsed.data.id).startsWith("local-")) {
    return NextResponse.json({ ok: true, localOnly: true });
  }

  const admin = createAdminClient();
  const { error } = await admin
    .from("calendar_notes")
    .delete()
    .eq("id", parsed.data.id)
    .eq("user_id", guard.user.id);

  if (error) {
    if (isChatSchemaPendingError(error)) {
      return NextResponse.json({ ok: true, schemaPending: true });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
