import { NextResponse } from "next/server";
import {
  getUserRecordById,
  resolveUserApprovalState,
} from "@/lib/supabase/users";
import { getSessionUserFromCookies } from "@/lib/auth/user-session";

function buildUnauthenticatedState() {
  return {
    authenticated: false,
    user: null,
    dbUser: null,
    profileCompleted: false,
    approvalStatus: "pending",
    isApproved: false,
    rejectionReason: null,
  };
}

/**
 * Loads the authenticated Next.js session user alongside their `public.users` record
 * and resolved approval status.
 */
export async function getCurrentUserAccessState() {
  const session = await getSessionUserFromCookies();
  if (!session?.userId) {
    return buildUnauthenticatedState();
  }

  const { user: dbUser } = await getUserRecordById(session.userId);
  if (!dbUser) {
    return buildUnauthenticatedState();
  }

  const meta = {
    username: dbUser.username,
    full_name: dbUser.full_name,
    phone: dbUser.phone,
    about: dbUser.about,
    date_of_birth: dbUser.date_of_birth,
    avatar_url: dbUser.avatar_url,
    profile_completed: Boolean(dbUser.profile_completed),
    signup_completed: true,
  };

  const user = {
    id: dbUser.id,
    email: dbUser.email,
    user_metadata: meta,
  };

  const accessState = resolveUserApprovalState(dbUser, meta);

  return {
    authenticated: true,
    user,
    dbUser,
    ...accessState,
  };
}

/**
 * Ensures the request belongs to an authenticated, profile-completed, and admin-approved user.
 */
export async function requireApprovedChatUser() {
  const state = await getCurrentUserAccessState();

  if (!state.authenticated || !state.user) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Authentication required." },
        { status: 401 }
      ),
    };
  }

  if (!state.profileCompleted) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Please complete your profile first." },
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
              ? "Your account request was declined by an administrator."
              : "Your account is pending admin approval.",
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
    accessState: state,
  };
}
