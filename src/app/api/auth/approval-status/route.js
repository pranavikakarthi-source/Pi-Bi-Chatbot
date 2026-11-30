import { NextResponse } from "next/server";
import { getCurrentUserAccessState } from "@/lib/auth/chat-guard";

export async function GET() {
  try {
    const state = await getCurrentUserAccessState({ syncIfMissing: true });

    if (!state.authenticated || !state.user) {
      return NextResponse.json(
        { error: "Unauthorized" },
        {
          status: 401,
          headers: { "Cache-Control": "no-store, max-age=0" },
        }
      );
    }

    const meta = state.user.user_metadata || {};

    return NextResponse.json(
      {
        ok: true,
        email: state.user.email,
        fullName: state.dbUser?.full_name || meta.full_name || "",
        username: state.dbUser?.username || meta.username || "",
        avatarUrl: state.dbUser?.avatar_url || meta.avatar_url || "",
        profileCompleted: state.profileCompleted,
        approvalStatus: state.approvalStatus,
        isApproved: state.isApproved,
        rejectionReason: state.rejectionReason || "",
        approvedAt: state.approvedAt || null,
      },
      {
        headers: { "Cache-Control": "no-store, max-age=0" },
      }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Unable to check approval status.",
      },
      { status: 500 }
    );
  }
}
