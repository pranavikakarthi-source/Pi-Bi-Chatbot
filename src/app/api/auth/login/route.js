import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  resolveUserApprovalState,
  syncUserRecord,
} from "@/lib/supabase/users";
import { getFirstZodError, loginSchema } from "@/lib/validation/schemas";

export async function POST(request) {
  try {
    const body = await request.json();
    const parsed = loginSchema.safeParse({
      email: body?.email,
      password: body?.password,
    });

    if (!parsed.success) {
      return NextResponse.json(
        { error: getFirstZodError(parsed, "Email and password are required.") },
        { status: 400 }
      );
    }

    const { email, password } = parsed.data;

    const supabase = await createClient();
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 401 });
    }

    const syncResult = await syncUserRecord(data.user, {
      markLogin: true,
      markOnline: true,
    });

    const accessState = resolveUserApprovalState(
      syncResult.user,
      data.user.user_metadata || {}
    );
    const redirectTo = !accessState.profileCompleted
      ? "/profile-setup"
      : accessState.isApproved
        ? "/"
        : "/pending-approval";

    return NextResponse.json({
      ok: true,
      redirectTo,
      approvalStatus: accessState.approvalStatus,
      user: {
        id: data.user.id,
        email: data.user.email,
      },
      dbSynced: syncResult.synced,
      missingTable: syncResult.missingTable,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Unable to login right now.",
      },
      { status: 500 }
    );
  }
}
