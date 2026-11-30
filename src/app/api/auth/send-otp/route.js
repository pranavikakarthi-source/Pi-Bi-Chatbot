import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendSignupOtpEmail } from "@/lib/email/mailer";
import {
  generateOtpCode,
  getAuthCookieOptions,
  hashOtpCode,
  OTP_COOKIE_NAME,
  OTP_EXPIRY_MS,
  signSessionPayload,
} from "@/lib/auth/otp";
import { findExistingUserByEmail } from "@/lib/supabase/users";
import { getFirstZodError, sendOtpSchema } from "@/lib/validation/schemas";

export async function POST(request) {
  try {
    const body = await request.json();
    const parsed = sendOtpSchema.safeParse({ email: body?.email });

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: getFirstZodError(
            parsed,
            "Please enter a valid @gmail.com email address."
          ),
        },
        { status: 400 }
      );
    }

    const normalizedEmail = parsed.data.email;

    const adminSupabase = createAdminClient();
    const { exists: alreadyExists } = await findExistingUserByEmail(
      adminSupabase,
      normalizedEmail
    );

    if (alreadyExists) {
      return NextResponse.json(
        {
          error:
            "This Gmail account is already registered. Please login instead.",
        },
        { status: 409 }
      );
    }

    const otp = generateOtpCode();
    await sendSignupOtpEmail({ to: normalizedEmail, otp });

    const token = signSessionPayload({
      email: normalizedEmail,
      otpHash: hashOtpCode(normalizedEmail, otp),
      attempts: 0,
      expiresAt: Date.now() + OTP_EXPIRY_MS,
    });

    const response = NextResponse.json({
      ok: true,
      message: "OTP sent to your email.",
    });

    response.cookies.set(
      OTP_COOKIE_NAME,
      token,
      getAuthCookieOptions(Math.floor(OTP_EXPIRY_MS / 1000), request)
    );

    return response;
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to send OTP email. Check your SMTP settings.",
      },
      { status: 500 }
    );
  }
}
