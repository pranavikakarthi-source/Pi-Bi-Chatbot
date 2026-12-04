import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_EXPIRY_SECONDS,
  authenticateAdminCredentials,
  createAdminSessionToken,
  getAdminCookieOptions,
} from "@/lib/auth/admin";
import {
  getUserByEmail,
  markUserLoggedIn,
  resolveUserApprovalState,
} from "@/lib/supabase/users";
import {
  USER_SESSION_COOKIE,
  USER_SESSION_EXPIRY_SECONDS,
  createUserSessionToken,
  getUserSessionCookieOptions,
  verifyUserPassword,
} from "@/lib/auth/user-session";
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
        { error: getFirstZodError(parsed.error) },
        { status: 400 }
      );
    }

    const { email, password } = parsed.data;
    const adminSupabase = createAdminClient();

    // 1. Check `public.admin_users` first
    const adminCheck = await authenticateAdminCredentials(email, password);
    if (adminCheck.matchedAdmin) {
      if (!adminCheck.valid || !adminCheck.admin) {
        return NextResponse.json(
          { error: "Invalid email or password." },
          { status: 401 }
        );
      }

      const adminToken = createAdminSessionToken(adminCheck.admin);
      const response = NextResponse.json({
        ok: true,
        role: "admin",
        token: adminToken,
        tokenType: "Bearer",
        expiresIn: ADMIN_SESSION_EXPIRY_SECONDS,
        redirectTo: "/admin",
        admin: adminCheck.admin,
      });

      response.cookies.set(
        ADMIN_SESSION_COOKIE,
        adminToken,
        getAdminCookieOptions(request)
      );

      // If this admin also has an approved chat account in `public.users`, issue their chat cookie too.
      const { user: dualChatUser } = await getUserByEmail(adminSupabase, email);
      if (dualChatUser) {
        const chatState = resolveUserApprovalState(dualChatUser);
        if (chatState.profileCompleted && chatState.isApproved) {
          await markUserLoggedIn(adminSupabase, dualChatUser.id);
          const userToken = createUserSessionToken({
            id: dualChatUser.id,
            email: dualChatUser.email,
          });
          response.cookies.set(
            USER_SESSION_COOKIE,
            userToken,
            getUserSessionCookieOptions(request)
          );
        }
      }

      return response;
    }

    // 2. Otherwise check `public.users` directly
    const { user, error } = await getUserByEmail(adminSupabase, email);
    if (error) {
      return NextResponse.json({ error }, { status: 500 });
    }

    if (!user || !verifyUserPassword(password, user.password_hash)) {
      return NextResponse.json(
        { error: "Invalid email or password." },
        { status: 401 }
      );
    }

    const { user: updatedUser } = await markUserLoggedIn(adminSupabase, user.id);
    const activeUser = updatedUser ?? user;
    const accessState = resolveUserApprovalState(activeUser);
    const redirectTo = !accessState.profileCompleted
      ? "/profile-setup"
      : accessState.isApproved
        ? "/"
        : "/pending-approval";

    const sessionToken = createUserSessionToken({
      id: activeUser.id,
      email: activeUser.email,
    });

    const response = NextResponse.json({
      ok: true,
      role: "user",
      token: sessionToken,
      tokenType: "Bearer",
      expiresIn: USER_SESSION_EXPIRY_SECONDS,
      redirectTo,
      approvalStatus: accessState.approvalStatus,
      user: {
        id: activeUser.id,
        email: activeUser.email,
      },
    });

    response.cookies.set(
      USER_SESSION_COOKIE,
      sessionToken,
      getUserSessionCookieOptions(request)
    );

    return response;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to login." },
      { status: 500 }
    );
  }
}
