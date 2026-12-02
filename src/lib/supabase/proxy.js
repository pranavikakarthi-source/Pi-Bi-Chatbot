import { NextResponse } from "next/server";
import { getUserSessionFromRequest } from "@/lib/auth/user-session";

const PUBLIC_PATHS = [
  "/login",
  "/admin",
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
 * Enforces Next.js signed HTTP-only session cookie route protection on incoming requests.
 */
export async function updateSession(request) {
  const session = getUserSessionFromRequest(request);
  const isAuthenticated = Boolean(session);
  const { pathname } = request.nextUrl;

  if (!isAuthenticated && !isPublicPath(pathname)) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    return NextResponse.redirect(loginUrl);
  }

  if (isAuthenticated && (pathname === "/login" || pathname === "/signup")) {
    const homeUrl = request.nextUrl.clone();
    homeUrl.pathname = "/";
    return NextResponse.redirect(homeUrl);
  }

  return NextResponse.next({ request });
}
