import { createAdminClient } from "@/lib/supabase/admin";
import { getSessionUserFromCookies } from "@/lib/auth/user-session";

export async function GET() {
  try {
    const adminSupabase = createAdminClient();
    const [{ error }, session] = await Promise.all([
      adminSupabase.from("users").select("id", { count: "exact", head: true }),
      getSessionUserFromCookies(),
    ]);

    if (error) {
      return Response.json(
        { ok: false, connected: false, error: error.message },
        { status: 500 }
      );
    }

    return Response.json({
      ok: true,
      connected: true,
      authenticated: Boolean(session?.userId),
    });
  } catch (err) {
    return Response.json(
      {
        ok: false,
        connected: false,
        error: err instanceof Error ? err.message : "Unknown Supabase error",
      },
      { status: 500 }
    );
  }
}
