import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  getUserRecordById,
  resolveUserApprovalState,
  syncUserRecord,
} from "@/lib/supabase/users";

/**
 * Verifies Supabase session + completed profile + Admin approval for `/api/chat/*` and SSR pages.
 */
export async function getCurrentUserAccessState({ syncIfMissing = false } = {}) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      authenticated: false,
      user: null,
      dbUser: null,
      profileCompleted: false,
      approvalStatus: "pending",
      isApproved: false,
      rejectionReason: "",
    };
  }

  let { user: dbUser, schemaPending } = await getUserRecordById(user.id);
  if (!dbUser && !schemaPending && syncIfMissing) {
    const syncResult = await syncUserRecord(user, { markOnline: false });
    dbUser = syncResult.user ?? null;
  }

  const state = resolveUserApprovalState(dbUser, user.user_metadata || {});

  return {
    authenticated: true,
    user,
    dbUser,
    ...state,
  };
}

/**
 * Reusable route handler guard enforcing login, profile setup, and admin approval (`401` / `403`).
 */
export async function requireApprovedChatUser() {
  const state = await getCurrentUserAccessState();

  if (!state.authenticated || !state.user) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }

  if (!state.profileCompleted) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: "Complete your profile setup first.",
          code: "PROFILE_INCOMPLETE",
        },
        { status: 403 }
      ),
    };
  }

  if (!state.isApproved) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error:
            state.approvalStatus === "rejected"
              ? "Your account access was not approved by an administrator."
              : "Your account is awaiting administrator approval.",
          code: "APPROVAL_REQUIRED",
          approvalStatus: state.approvalStatus,
        },
        { status: 403 }
      ),
    };
  }

  return {
    ok: true,
    user: state.user,
    dbUser: state.dbUser,
    approvalStatus: state.approvalStatus,
  };
}
