import { cookies } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getAuthCookieOptions,
  signSessionPayload,
  verifySignedSessionToken,
} from "@/lib/auth/otp";
import {
  getEnvAdminCredentials,
  seedAdminFromEnv,
  verifyAdminPassword,
} from "@/lib/auth/admin-core";

export const ADMIN_SESSION_COOKIE = "pingme_admin_session";
export const ADMIN_SESSION_EXPIRY_MS = 12 * 60 * 60 * 1000; // 12 hours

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
  return signSessionPayload({
    adminId: adminRow.id,
    email: adminRow.email,
    role: adminRow.role || "admin",
    expiresAt: Date.now() + ADMIN_SESSION_EXPIRY_MS,
  });
}

export function getAdminCookieOptions(request) {
  return getAuthCookieOptions(
    Math.floor(ADMIN_SESSION_EXPIRY_MS / 1000),
    request
  );
}

/**
 * Authenticates an admin directly against `public.admin_users` (scrypt password verification).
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
    .eq("email", normalizedEmail)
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
    return { valid: false, admin: null };
  }

  const passwordValid = verifyAdminPassword(password, adminRow.password_hash);
  if (!passwordValid) {
    return { valid: false, admin: null };
  }

  await adminSupabase
    .from("admin_users")
    .update({ last_login_at: new Date().toISOString() })
    .eq("id", adminRow.id);

  return {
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
 * Checks the Next.js HTTP-only signed `pingme_admin_session` cookie against `public.admin_users`.
 */
export async function requireAdminUser() {
  const cookieStore = await cookies();
  const token = cookieStore.get(ADMIN_SESSION_COOKIE)?.value;
  const payload = verifySignedSessionToken(token);

  if (!payload?.adminId || !payload?.email || payload.role !== "admin") {
    return { authorized: false, status: 401, admin: null };
  }

  const adminSupabase = createAdminClient();
  const { data: adminRow, error } = await adminSupabase
    .from("admin_users")
    .select("id, email, full_name, role, is_active")
    .eq("id", payload.adminId)
    .eq("email", payload.email)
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
