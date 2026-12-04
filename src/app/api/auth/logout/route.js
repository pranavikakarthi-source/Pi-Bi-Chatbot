import { NextResponse } from "next/server";
import { ADMIN_SESSION_COOKIE } from "@/lib/auth/admin";
import { expireAuthCookies } from "@/lib/auth/otp";
import { markUserOffline } from "@/lib/supabase/users";
import {
  USER_SESSION_COOKIE,
  getSessionUserFromCookies,
  getUserSessionFromRequest,
} from "@/lib/auth/user-session";

export async function POST(request) {
  try {
    const session =
      getUserSessionFromRequest(request) || (await getSessionUserFromCookies());

    if (session?.userId) {
      await Promise.race([
        markUserOffline(session.userId).catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 1200)),
      ]);
    }

    const response = NextResponse.json(
      { ok: true },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
    expireAuthCookies(response, request, [
      USER_SESSION_COOKIE,
      ADMIN_SESSION_COOKIE,
    ]);
    return response;
  } catch (err) {
    const response = NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to log out." },
      { status: 500 }
    );
    expireAuthCookies(response, request, [
      USER_SESSION_COOKIE,
      ADMIN_SESSION_COOKIE,
    ]);
    return response;
  }
}
