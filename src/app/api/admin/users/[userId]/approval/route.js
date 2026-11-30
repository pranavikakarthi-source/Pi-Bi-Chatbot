
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminUser } from "@/lib/auth/admin";
import { createAdminClient } from "@/lib/supabase/admin";
import { updateUserApprovalStatus } from "@/lib/supabase/users";
import { getFirstZodError, userApprovalSchema } from "@/lib/validation/schemas";

const userIdParamSchema = z.string().uuid("Invalid user ID.");

export async function POST(request, context) {
  try {
    const authCheck = await requireAdminUser();
    if (!authCheck.authorized || !authCheck.admin) {
      return NextResponse.json(
        { error: authCheck.status === 403 ? "Forbidden" : "Unauthorized" },
        { status: authCheck.status || 401 }
      );
    }

    const params = await context?.params;
    const idCheck = userIdParamSchema.safeParse(params?.userId);
    if (!idCheck.success) {
      return NextResponse.json({ error: "Invalid user ID." }, { status: 400 });
    }

    const body = await request.json().catch(() => ({}));
    const parsed = userApprovalSchema.safeParse({
      action: body?.action,
      reason: body?.reason ?? "",
    });

    if (!parsed.success) {
      return NextResponse.json(
        { error: getFirstZodError(parsed, "Invalid approval action.") },
        { status: 400 }
      );
    }

    const adminSupabase = createAdminClient();
    const updatedUser = await updateUserApprovalStatus(
      adminSupabase,
      idCheck.data,
      {
        action: parsed.data.action,
        adminId: authCheck.admin.id,
        reason: parsed.data.reason,
      }
    );

    if (!updatedUser) {
      return NextResponse.json({ error: "User not found." }, { status: 404 });
    }

    return NextResponse.json(
      {
        ok: true,
        user: updatedUser,
      },
      {
        headers: { "Cache-Control": "no-store, max-age=0" },
      }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Unable to update user approval status.",
      },
      { status: 500 }
    );
  }
}
