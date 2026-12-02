import { cookies, headers } from "next/headers";
import { getAuthCookieOptions } from "@/lib/auth/otp";
import {
  hashAdminPassword,
  verifyAdminPassword,
} from "@/lib/auth/admin-core";
import { extractBearerToken, signJwt, verifyJwt } from "@/lib/auth/jwt";

export const USER_SESSION_COOKIE = "pingme_user_session";
export const USER_SESSION_EXPIRY_SECONDS = 7 * 24 * 60 * 60; // 7 days
export const USER_SESSION_EXPIRY_MS = USER_SESSION_EXPIRY_SECONDS * 1000;

/**
 * Generates a salted scrypt password hash (`saltHex:derivedHex`).
 */
export function hashUserPassword(password) {
  return hashAdminPassword(password);
}

/**
 * Verifies a plaintext password against a stored salted scrypt hash.
 */
export function verifyUserPassword(password, storedHash) {
  return verifyAdminPassword(password, storedHash);
}

/**
 * Signs a standard HS256 JWT (`header.payload.signature`) for an authenticated user.
 */
export function createUserSessionToken(user) {
  const userId = String(user?.id || "").trim();
  const email = String(user?.email || "").trim().toLowerCase();
  if (!userId || !email) {
    throw new Error("Cannot create JWT session without user id and email.");
  }

  return signJwt(
    {
      sub: userId,
      email,
      role: "user",
    },
    { expiresInSeconds: USER_SESSION_EXPIRY_SECONDS }
  );
}

/**
 * Verifies an HS256 user JWT and returns decoded claims (`userId`, `email`, `role`, `iat`, `exp`, `jti`).
 */
export function verifyUserSessionToken(token) {
  const payload = verifyJwt(token, { expectedRole: "user" });
  if (!payload?.sub || !payload?.email) {
    return null;
  }

  return {
    userId: String(payload.sub),
    email: String(payload.email).trim().toLowerCase(),
    role: payload.role,
    iat: payload.iat,
    exp: payload.exp,
    jti: payload.jti || null,
  };
}

/**
 * Cookie options for storing `USER_SESSION_COOKIE` across HTTP / HTTPS / Electron.
 */
export function getUserSessionCookieOptions(request) {
  return getAuthCookieOptions(USER_SESSION_EXPIRY_SECONDS, request);
}

/**
 * Reads and verifies a user JWT from either `Authorization: Bearer <jwt>` or the HTTP-only cookie.
 */
export function getUserSessionFromRequest(request) {
  const bearer = extractBearerToken(request?.headers?.get?.("authorization"));
  const cookieToken = request?.cookies?.get?.(USER_SESSION_COOKIE)?.value;
  return verifyUserSessionToken(bearer || cookieToken);
}

/**
 * Reads and verifies the current Next.js user JWT from request headers (`Bearer`) or `cookies()`.
 */
export async function getSessionUserFromCookies() {
  let bearer = null;
  try {
    const headerStore = await headers();
    bearer = extractBearerToken(headerStore?.get?.("authorization"));
  } catch {
    bearer = null;
  }

  if (bearer) {
    return verifyUserSessionToken(bearer);
  }

  const cookieStore = await cookies();
  const token = cookieStore.get(USER_SESSION_COOKIE)?.value;
  return verifyUserSessionToken(token);
}
