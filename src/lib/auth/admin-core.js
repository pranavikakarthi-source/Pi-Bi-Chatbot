import crypto from "node:crypto";

export const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

/**
 * Generates a salted scrypt password hash formatted as `saltHex:derivedHex`.
 */
export function hashAdminPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(String(password), salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

/**
 * Verifies a plaintext password against a stored `saltHex:derivedHex` scrypt hash.
 */
export function verifyAdminPassword(password, storedHash) {
  if (!storedHash || typeof storedHash !== "string") return false;
  const parts = storedHash.split(":");
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;

  const actualBuf = crypto.scryptSync(String(password), salt, 64);
  const expectedBuf = Buffer.from(expectedHex, "hex");
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

/**
 * Reads default admin credentials strictly from environment variables (never hardcoded).
 */
export function getEnvAdminCredentials() {
  const rawEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const rawPassword = process.env.ADMIN_PASSWORD;

  if (!rawEmail || !rawPassword) {
    return null;
  }

  const password = String(rawPassword);
  if (!EMAIL_REGEX.test(rawEmail) || password.length < 6) {
    return null;
  }

  return {
    email: rawEmail,
    password,
    fullName: process.env.ADMIN_NAME?.trim() || "Admin",
  };
}

/**
 * Idempotently seeds or syncs the `.env` default admin directly into `public.admin_users`
 * (using salted scrypt hashing, independent of Supabase Auth).
 */
export async function seedAdminFromEnv(
  adminSupabase,
  { throwOnMissingEnv = false, throwOnMissingTable = false } = {}
) {
  const creds = getEnvAdminCredentials();
  if (!creds) {
    if (throwOnMissingEnv) {
      throw new Error(
        "Missing or invalid ADMIN_EMAIL / ADMIN_PASSWORD in environment variables."
      );
    }
    return { seeded: false, reason: "missing_env" };
  }

  const { email, password, fullName } = creds;
  const passwordHash = hashAdminPassword(password);

  const { data, error } = await adminSupabase
    .from("admin_users")
    .upsert(
      {
        email,
        password_hash: passwordHash,
        full_name: fullName,
        role: "admin",
        is_active: true,
      },
      { onConflict: "email" }
    )
    .select("id, email, full_name, role")
    .single();

  if (error) {
    const isPending = ["PGRST205", "PGRST204", "42501"].includes(error.code);
    if (throwOnMissingTable || !isPending) {
      throw new Error(error.message);
    }
    return { seeded: false, schemaPending: true, email };
  }

  return {
    seeded: true,
    schemaPending: false,
    adminId: data.id,
    email: data.email,
    fullName: data.full_name,
  };
}
