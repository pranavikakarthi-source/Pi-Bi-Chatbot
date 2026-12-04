"use client";

const LOGOUT_TIMEOUT_MS = 2500;

/**
 * Signs out cleanly via API (bounded by a short timeout) and performs a hard
 * redirect to `/login` so React state and Realtime sockets tear down completely.
 */
export async function performClientLogout(endpoint = "/api/auth/logout") {
  const controller = new AbortController();
  const timerId = window.setTimeout(() => controller.abort(), LOGOUT_TIMEOUT_MS);

  try {
    await fetch(endpoint, {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal,
    });
  } catch {
    // Redirect even if network/abort fails so the user is never stuck in "Signing out...".
  } finally {
    window.clearTimeout(timerId);
    window.location.replace("/login");
  }
}
