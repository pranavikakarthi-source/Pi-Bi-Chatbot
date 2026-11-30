import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminUser } from "@/lib/auth/admin";
import { createAdminClient } from "@/lib/supabase/admin";
import { listAdminUsersDirectory } from "@/lib/supabase/chat";
import { getFirstZodError } from "@/lib/validation/schemas";

const querySchema = z.object({
  search: z.string().trim().max(120).optional().default(""),
  filter: z
    .enum(["all", "online", "verified", "pending"])
    .optional()
    .default("all"),
});

export async function GET(request) {
  try {
    const authCheck = await requireAdminUser();
    if (!authCheck.authorized) {
      return NextResponse.json(
        {
          error:
            authCheck.status === 401
              ? "Unauthorized"
              : "Forbidden: Admin privileges required.",
        },
        { status: authCheck.status }
      );
    }

    const { searchParams } = new URL(request.url);
    const parsed = querySchema.safeParse({
      search: searchParams.get("search") ?? "",
      filter: searchParams.get("filter") ?? "all",
    });

    if (!parsed.success) {
      return NextResponse.json(
        { error: getFirstZodError(parsed, "Invalid query parameters.") },
        { status: 400 }
      );
    }

    const adminSupabase = createAdminClient();
    const { users, counts } = await listAdminUsersDirectory(
      adminSupabase,
      parsed.data
    );

    return NextResponse.json(
      { ok: true, users, counts },
      {
        headers: {
          "Cache-Control": "no-store, max-age=0",
        },
      }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Unable to load admin users directory.",
      },
      { status: 500 }
    );
  }
}
