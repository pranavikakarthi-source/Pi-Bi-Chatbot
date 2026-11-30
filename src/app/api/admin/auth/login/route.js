import { NextResponse } from "next/server";
import {
  ADMIN_SESSION_COOKIE,
  authenticateAdminCredentials,
  createAdminSessionToken,
  getAdminCookieOptions,
} from "@/lib/auth/admin";
import { adminLoginSchema, getFirstZodError } from "@/lib/validation/schemas";

export async function POST(request) {
  try {
    const body = await request.json();
    const parsed = adminLoginSchema.safeParse({
      email: body?.email,
      password: body?.password,
    });

    if (!parsed.success) {
      return NextResponse.json(
        { error: getFirstZodError(parsed, "Invalid admin email or password.") },
        { status: 400 }
      );
    }

    const { email, password } = parsed.data;
    const { valid, admin } = await authenticateAdminCredentials(email, password);

    if (!valid || !admin) {
      return NextResponse.json(
        { error: "Invalid admin email or password." },
        { status: 401 }
      );
    }

    const token = createAdminSessionToken(admin);
    const response = NextResponse.json(
      {
        ok: true,
        admin,
        redirectTo: "/admin",
      },
      {
        headers: {
          "Cache-Control": "no-store, max-age=0",
        },
      }
    );

    response.cookies.set(
      ADMIN_SESSION_COOKIE,
      token,
      getAdminCookieOptions(request)
    );

    return response;
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Unable to authenticate admin.",
      },
      { status: 500 }
    );
  }
}
