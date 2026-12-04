import { NextResponse } from "next/server";
import { getAdminSessionFromRequest } from "@/lib/auth/admin";
import { getUserSessionFromRequest } from "@/lib/auth/user-session";

const PUBLIC_PATHS = [
  "/login",
  "/api/admin",
  "/signup",
  "/auth/callback",
  "/api/auth",
  "/api/health/supabase",
];

function isPublicPath(pathname) {
  return PUBLIC_PATHS.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`)
  );
}

/**
 * Enforces Next.js signed HTTP-only JWT session cookie route protection for both
 * regular users (`pingme_user_session`) and admins (`pingme_admin_session`).
 */
export async function updateSession(request) {
  const userSession = getUserSessionFromRequest(request);
  const adminSession = getAdminSessionFromRequest(request);
  const { pathname } = request.nextUrl;

  if (pathname === "/admin/login") {
    const targetUrl = request.nextUrl.clone();
    targetUrl.pathname = adminSession ? "/admin" : "/login";
    return NextResponse.redirect(targetUrl);
  }

  if (pathname === "/admin" || pathname.startsWith("/admin/")) {
    if (!adminSession) {
      const loginUrl = request.nextUrl.clone();
      loginUrl.pathname = "/login";
      return NextResponse.redirect(loginUrl);
    }
    return NextResponse.next({ request });
  }

  if (pathname === "/login") {
    if (adminSession) {
      const adminUrl = request.nextUrl.clone();
      adminUrl.pathname = "/admin";
      return NextResponse.redirect(adminUrl);
    }
    if (userSession) {
      const homeUrl = request.nextUrl.clone();
      homeUrl.pathname = "/";
      return NextResponse.redirect(homeUrl);
    }
    return NextResponse.next({ request });
  }

  if (pathname === "/signup" && userSession) {
    const homeUrl = request.nextUrl.clone();
    homeUrl.pathname = "/";
    return NextResponse.redirect(homeUrl);
  }

  if (!userSession && !isPublicPath(pathname)) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next({ request });
}
