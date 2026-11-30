import { createAdminClient } from "./admin";

const PENDING_SCHEMA_ERROR_CODES = new Set([
  "PGRST205", // table missing in schema cache
  "PGRST204", // column missing in schema cache
  "42501", // insufficient privilege until GRANT is applied
]);

function isSchemaPendingError(error) {
  return Boolean(error?.code && PENDING_SCHEMA_ERROR_CODES.has(error.code));
}

/**
 * Upserts a Supabase Auth user into `public.users` on registration, login, or profile update.
 * Gracefully reports `schemaPending: true` if migrations/grants haven't been applied yet.
 */
export async function syncUserRecord(
  user,
  { markLogin = false, markOnline = true, profile = null } = {}
) {
  if (!user?.id || !user?.email) {
    return {
      synced: false,
      missingTable: false,
      schemaPending: false,
      error: "Invalid user payload",
    };
  }

  const metadata = user.user_metadata || {};
  const now = new Date().toISOString();

  const payload = {
    id: user.id,
    email: user.email.toLowerCase(),
    username: profile?.username ?? metadata.username ?? null,
    full_name: profile?.full_name ?? metadata.full_name ?? null,
    phone: profile?.phone ?? metadata.phone ?? null,
    about: profile?.about ?? metadata.about ?? null,
    date_of_birth: profile?.date_of_birth ?? metadata.date_of_birth ?? null,
    avatar_url: profile?.avatar_url ?? metadata.avatar_url ?? null,
    profile_completed: Boolean(
      profile?.profile_completed ?? metadata.profile_completed
    ),
    is_verified: Boolean(user.email_confirmed_at),
    is_online: markOnline,
    last_seen_at: now,
  };

  if (markLogin) {
    payload.last_login_at = now;
  }

  const adminSupabase = createAdminClient();
  const { data, error } = await adminSupabase
    .from("users")
    .upsert(payload, { onConflict: "id" })
    .select()
    .single();

  if (error) {
    if (isSchemaPendingError(error)) {
      console.warn(
        `[supabase/users] Database sync skipped (${error.code}: ${error.message}). Run supabase/migrations/002_add_profile_fields_to_users.sql in Supabase SQL Editor.`
      );
      return {
        synced: false,
        missingTable: error.code === "PGRST205",
        schemaPending: true,
        error: error.message,
      };
    }

    return {
      synced: false,
      missingTable: false,
      schemaPending: false,
      error: error.message,
    };
  }

  return { synced: true, missingTable: false, schemaPending: false, user: data };
}

/**
 * Marks a user offline in `public.users` when signing out.
 */
export async function markUserOffline(userId) {
  if (!userId) return;

  const adminSupabase = createAdminClient();
  const { error } = await adminSupabase
    .from("users")
    .update({
      is_online: false,
      last_seen_at: new Date().toISOString(),
    })
    .eq("id", userId);

  if (error && !isSchemaPendingError(error)) {
    console.warn("[supabase/users] Failed to mark user offline:", error.message);
  }
}

/**
 * Fetches a user's stored record from `public.users`.
 */
export async function getUserRecordById(userId) {
  if (!userId) {
    return { user: null, missingTable: false, schemaPending: false };
  }

  const adminSupabase = createAdminClient();
  const { data, error } = await adminSupabase
    .from("users")
    .select("*")
    .eq("id", userId)
    .maybeSingle();

  if (error) {
    if (isSchemaPendingError(error)) {
      return {
        user: null,
        missingTable: error.code === "PGRST205",
        schemaPending: true,
      };
    }
    return {
      user: null,
      missingTable: false,
      schemaPending: false,
      error: error.message,
    };
  }

  return { user: data, missingTable: false, schemaPending: false };
}

/**
 * Resolves profile completion and admin approval state cleanly for any user record.
 */
export function resolveUserApprovalState(dbUser, metadata = {}) {
  const profileCompleted = Boolean(
    dbUser?.profile_completed ?? metadata?.profile_completed
  );

  // Graceful fallback only if migration 008 columns are not yet applied in DB.
  const hasApprovalColumn = Boolean(
    dbUser && Object.prototype.hasOwnProperty.call(dbUser, "approval_status")
  );
  const approvalStatus = hasApprovalColumn
    ? dbUser.approval_status || "pending"
    : profileCompleted
      ? "approved"
      : "pending";

  return {
    profileCompleted,
    approvalStatus,
    isApproved: profileCompleted && approvalStatus === "approved",
    rejectionReason: dbUser?.rejection_reason || "",
    approvedAt: dbUser?.approved_at || null,
  };
}

/**
 * Updates a user's admin approval status in `public.users`.
 */
export async function updateUserApprovalStatus(
  adminSupabase,
  userId,
  { action, adminId = null, reason = "" }
) {
  const statusMap = {
    approve: "approved",
    reject: "rejected",
    revoke: "pending",
  };
  const nextStatus = statusMap[action];
  if (!nextStatus) {
    throw new Error("Invalid approval action.");
  }

  const now = new Date().toISOString();
  const patch = {
    approval_status: nextStatus,
    approved_by_admin_id: adminId || null,
    approved_at: nextStatus === "approved" ? now : null,
    rejection_reason: nextStatus === "rejected" ? reason || null : null,
    ...(nextStatus !== "approved" ? { is_online: false } : {}),
  };

  const { data, error } = await adminSupabase
    .from("users")
    .update(patch)
    .eq("id", userId)
    .select("id, email, approval_status, approved_at, approved_by_admin_id, rejection_reason")
    .maybeSingle();

  if (error) {
    if (isSchemaPendingError(error)) {
      throw new Error(
        "Approval columns missing. Run supabase/migrations/008_add_user_approval_status.sql in Supabase SQL Editor first."
      );
    }
    throw new Error(error.message);
  }

  if (!data) {
    return null;
  }

  return data;
}
