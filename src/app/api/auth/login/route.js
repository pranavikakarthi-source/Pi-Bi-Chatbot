import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSupabaseConfig } from "@/lib/supabase/config";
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
  hashUserPassword,
  verifyUserPassword,
} from "@/lib/auth/user-session";
import { getFirstZodError, loginSchema } from "@/lib/validation/schemas";

/**
 * Verifies a pre-migration account's password once via Supabase Auth password grant
 * and immediately stores its scrypt hash into `public.users.password_hash`.
 */
async function verifyLegacyPasswordAndMigrate(
  adminSupabase,
  userId,
  email,
  password
) {
  try {
    const { url, anonKey } = getSupabaseConfig();
    const res = await fetch(`${url}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: anonKey,
      },
      body: JSON.stringify({ email, password }),
      cache: "no-store",
    });

    if (!res.ok) {
      return false;
    }

    const migratedHash = hashUserPassword(password);
    try {
      await adminSupabase
        .from("users")
        .update({ password_hash: migratedHash })
        .eq("id", userId);
    } catch {
      // Ignore if migration 014 hasn't added `password_hash` yet.
    }

    return true;
  } catch {
    return false;
  }
}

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
    const { user, error } = await getUserByEmail(adminSupabase, email);

    if (error) {
      return NextResponse.json({ error }, { status: 500 });
    }

    if (!user) {
      return NextResponse.json(
        { error: "Invalid email or password." },
        { status: 401 }
      );
    }

    if (user.password_hash) {
      if (!verifyUserPassword(password, user.password_hash)) {
        return NextResponse.json(
          { error: "Invalid email or password." },
          { status: 401 }
        );
      }
    } else {
      const legacyValid = await verifyLegacyPasswordAndMigrate(
        adminSupabase,
        user.id,
        email,
        password
      );
      if (!legacyValid) {
        return NextResponse.json(
          { error: "Invalid email or password." },
          { status: 401 }
        );
      }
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
