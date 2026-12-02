import { NextResponse } from "next/server";
import { getCurrentUserAccessState } from "@/lib/auth/chat-guard";
import {
  getSessionUserFromCookies,
  getUserSessionFromRequest,
} from "@/lib/auth/user-session";

export async function GET(request) {
  try {
    const jwtClaims =
      getUserSessionFromRequest(request) || (await getSessionUserFromCookies());
    const state = await getCurrentUserAccessState();

    if (!jwtClaims || !state.authenticated || !state.user) {
      return NextResponse.json(
        { authenticated: false, error: "Invalid or expired JWT token." },
        { status: 401 }
      );
    }

    return NextResponse.json({
      authenticated: true,
      tokenType: "Bearer",
      session: {
        sub: jwtClaims.userId,
        email: jwtClaims.email,
        role: jwtClaims.role,
        iat: jwtClaims.iat,
        exp: jwtClaims.exp,
        jti: jwtClaims.jti,
      },
      profileCompleted: state.profileCompleted,
      approvalStatus: state.approvalStatus,
      isApproved: state.isApproved,
      user: {
        id: state.user.id,
        email: state.user.email,
        username: state.user.user_metadata?.username || "",
        fullName: state.user.user_metadata?.full_name || "",
        avatarUrl: state.user.user_metadata?.avatar_url || "",
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        authenticated: false,
        error: err instanceof Error ? err.message : "Failed to verify JWT.",
      },
      { status: 500 }
    );
  }
}
