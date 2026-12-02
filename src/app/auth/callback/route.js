import { NextResponse } from "next/server";
import { getUserSessionFromRequest } from "@/lib/auth/user-session";

export async function GET(request) {
  const { searchParams, origin } = new URL(request.url);
  const next = searchParams.get("next") ?? "/";
  const safeNext = next.startsWith("/") ? next : "/";

  const session = getUserSessionFromRequest(request);
  if (session) {
    return NextResponse.redirect(`${origin}${safeNext}`);
  }

  return NextResponse.redirect(`${origin}/login`);
}
