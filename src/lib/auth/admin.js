import { cookies, headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthCookieOptions } from "@/lib/auth/otp";
import { extractBearerToken, signJwt, verifyJwt } from "@/lib/auth/jwt";
import {
  getEnvAdminCredentials,
  seedAdminFromEnv,
  verifyAdminPassword,
} from "@/lib/auth/admin-core";

export const ADMIN_SESSION_COOKIE = "pingme_admin_session";
export const ADMIN_SESSION_EXPIRY_SECONDS = 12 * 60 * 60; // 12 hours
export const ADMIN_SESSION_EXPIRY_MS = ADMIN_SESSION_EXPIRY_SECONDS * 1000;

export {
  getEnvAdminCredentials,
  hashAdminPassword,
  verifyAdminPassword,
} from "@/lib/auth/admin-core";

export async function ensureDefaultAdminSeeded(options = {}) {
  const adminSupabase = options.adminSupabase || createAdminClient();
  return seedAdminFromEnv(adminSupabase, options);
}

export function createAdminSessionToken(adminRow) {
  const email = String(adminRow.email || "").trim().toLowerCase();
  const role = adminRow.role || "admin";
  return signJwt(
    {
      sub: String(adminRow.id),
      adminId: String(adminRow.id),
      email,
      role,
    },
    { expiresInSeconds: ADMIN_SESSION_EXPIRY_SECONDS }
  );
}

export function getAdminCookieOptions(request) {
  return getAuthCookieOptions(ADMIN_SESSION_EXPIRY_SECONDS, request);
}

export function getAdminSessionFromRequest(request) {
  const bearer = extractBearerToken(request?.headers?.get?.("authorization"));
  const cookieToken = request?.cookies?.get?.(ADMIN_SESSION_COOKIE)?.value;
  return parseAdminTokenClaims(bearer || cookieToken);
}

function parseAdminTokenClaims(token) {
  const payload = verifyJwt(token, { expectedRole: "admin" });
  const adminId = payload?.adminId || payload?.sub;
  if (!adminId || !payload?.email || payload.role !== "admin") {
    return null;
  }
  return {
    adminId: String(adminId),
    email: String(payload.email).trim().toLowerCase(),
    role: payload.role,
  };
}

/**
 * Authenticates an admin directly against `public.admin_users` (scrypt password verification).
 * Returns `matchedAdmin: true` whenever an active admin row exists for that email.
 */
export async function authenticateAdminCredentials(email, password) {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  const adminSupabase = createAdminClient();

  const envCreds = getEnvAdminCredentials();
  if (envCreds && normalizedEmail === envCreds.email) {
    await ensureDefaultAdminSeeded({ adminSupabase }).catch(() => {});
  }

  const { data: adminRow, error } = await adminSupabase
    .from("admin_users")
    .select("id, email, password_hash, full_name, role, is_active")
    .ilike("email", normalizedEmail)
    .limit(1)
    .maybeSingle();

  if (error) {
    const isPending = ["PGRST205", "PGRST204", "42501"].includes(error.code);
    if (isPending) {
      throw new Error(
        "Admin table not found. Run supabase/migrations/007_create_admin_users.sql in Supabase SQL Editor first."
      );
    }
    throw new Error(error.message);
  }

  if (!adminRow || !adminRow.is_active) {
    return { matchedAdmin: false, valid: false, admin: null };
  }

  const passwordValid = verifyAdminPassword(password, adminRow.password_hash);
  if (!passwordValid) {
    return { matchedAdmin: true, valid: false, admin: null };
  }

  await adminSupabase
    .from("admin_users")
    .update({ last_login_at: new Date().toISOString() })
    .eq("id", adminRow.id);

  return {
    matchedAdmin: true,
    valid: true,
    admin: {
      id: adminRow.id,
      email: adminRow.email,
      displayName: adminRow.full_name || "Admin",
      role: adminRow.role,
    },
  };
}

/**
 * Checks the Next.js HTTP-only JWT cookie (or Bearer JWT) against `public.admin_users`.
 */
export async function requireAdminUser() {
  let bearer = null;
  try {
    const headerStore = await headers();
    bearer = extractBearerToken(headerStore?.get?.("authorization"));
  } catch {
    bearer = null;
  }

  const cookieStore = await cookies();
  const claims = parseAdminTokenClaims(
    bearer || cookieStore.get(ADMIN_SESSION_COOKIE)?.value
  );

  if (!claims) {
    return { authorized: false, status: 401, admin: null };
  }

  const adminSupabase = createAdminClient();
  const { data: adminRow, error } = await adminSupabase
    .from("admin_users")
    .select("id, email, full_name, role, is_active")
    .eq("id", claims.adminId)
    .ilike("email", claims.email)
    .maybeSingle();

  if (error || !adminRow || !adminRow.is_active || adminRow.role !== "admin") {
    return { authorized: false, status: 403, admin: null };
  }

  return {
    authorized: true,
    status: 200,
    admin: {
      id: adminRow.id,
      email: adminRow.email,
      displayName: adminRow.full_name || "Admin",
      role: adminRow.role,
    },
  };
}

/**
 * Checks whether the current request either holds an active admin cookie
 * or matches an active `public.admin_users` email (for showing the Admin link in Chat).
 */
export async function hasAdminAccessForChatUser(authEmail) {
  const check = await requireAdminUser();
  if (check.authorized) return true;

  if (!authEmail) return false;
  const adminSupabase = createAdminClient();
  const { data } = await adminSupabase
    .from("admin_users")
    .select("id, is_active")
    .eq("email", authEmail.toLowerCase())
    .eq("is_active", true)
    .maybeSingle();

  return Boolean(data);
}
