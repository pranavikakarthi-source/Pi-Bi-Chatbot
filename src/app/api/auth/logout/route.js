import { NextResponse } from "next/server";
import { ADMIN_SESSION_COOKIE } from "@/lib/auth/admin";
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
      await markUserOffline(session.userId);
    }

    const response = NextResponse.json({ ok: true });
    response.cookies.delete(USER_SESSION_COOKIE);
    response.cookies.delete(ADMIN_SESSION_COOKIE);
    return response;
  } catch (err) {
    const response = NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to log out." },
      { status: 500 }
    );
    response.cookies.delete(USER_SESSION_COOKIE);
    response.cookies.delete(ADMIN_SESSION_COOKIE);
    return response;
  }
}
