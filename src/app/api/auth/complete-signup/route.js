import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  VERIFIED_COOKIE_NAME,
  verifySignedSessionToken,
} from "@/lib/auth/otp";
import {
  createLocalAuthUser,
  findExistingUserByEmail,
} from "@/lib/supabase/users";
import {
  USER_SESSION_COOKIE,
  USER_SESSION_EXPIRY_SECONDS,
  createUserSessionToken,
  getUserSessionCookieOptions,
  hashUserPassword,
} from "@/lib/auth/user-session";
import { completeSignupSchema, getFirstZodError } from "@/lib/validation/schemas";

export async function POST(request) {
  try {
    const body = await request.json();
    const parsed = completeSignupSchema.safeParse({
      password: body?.password,
      confirmPassword: body?.confirmPassword,
    });

    if (!parsed.success) {
      return NextResponse.json(
        { error: getFirstZodError(parsed.error) },
        { status: 400 }
      );
    }

    const cookieStore = await cookies();
    const verifiedToken = cookieStore.get(VERIFIED_COOKIE_NAME)?.value;
    const verified = verifySignedSessionToken(verifiedToken);

    if (!verified || !verified.verified || !verified.email) {
      return NextResponse.json(
        {
          error:
            "Your email verification session expired. Please verify your Gmail OTP again.",
        },
        { status: 401 }
      );
    }

    if (verified.expiresAt && Date.now() > Number(verified.expiresAt)) {
      return NextResponse.json(
        {
          error:
            "Your email verification session expired. Please verify your Gmail OTP again.",
        },
        { status: 401 }
      );
    }

    const normalizedEmail = String(verified.email).trim().toLowerCase();
    const adminSupabase = createAdminClient();
    const existing = await findExistingUserByEmail(adminSupabase, normalizedEmail);

    if (existing.exists) {
      const response = NextResponse.json(
        {
          error:
            "This Gmail account is already registered. Please login instead.",
        },
        { status: 409 }
      );
      response.cookies.delete(VERIFIED_COOKIE_NAME);
      return response;
    }

    const passwordHash = hashUserPassword(parsed.data.password);
    const { user: createdUser, error: createError } = await createLocalAuthUser(
      adminSupabase,
      {
        email: normalizedEmail,
        passwordHash,
      }
    );

    if (createError || !createdUser?.id) {
      const isSchemaError =
        String(createError || "").toLowerCase().includes("password_hash") ||
        String(createError || "").toLowerCase().includes("column");
      return NextResponse.json(
        {
          error: isSchemaError
            ? "Database migration 014_switch_to_nextjs_user_auth.sql is required before signing up. Please run it in Supabase SQL Editor."
            : createError || "Failed to create account.",
        },
        { status: 500 }
      );
    }

    const sessionToken = createUserSessionToken({
      id: createdUser.id,
      email: createdUser.email,
    });

    const response = NextResponse.json({
      ok: true,
      token: sessionToken,
      tokenType: "Bearer",
      expiresIn: USER_SESSION_EXPIRY_SECONDS,
      redirectTo: "/profile-setup",
      user: {
        id: createdUser.id,
        email: createdUser.email,
      },
    });

    response.cookies.set(
      USER_SESSION_COOKIE,
      sessionToken,
      getUserSessionCookieOptions(request)
    );
    response.cookies.delete(VERIFIED_COOKIE_NAME);
    return response;
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to complete sign-up.",
      },
      { status: 500 }
    );
  }
}
