import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import PendingApprovalCard from "@/components/auth/PendingApprovalCard";
import { getCurrentUserAccessState } from "@/lib/auth/chat-guard";

export const metadata = {
  title: "Waiting for Admin Approval — PingMe",
  description: "Your account is awaiting administrator approval before entering chat.",
};

async function PendingApprovalContent() {
  await connection();
  const state = await getCurrentUserAccessState({ syncIfMissing: true });

  if (!state.authenticated || !state.user) {
    redirect("/login");
  }

  if (!state.profileCompleted) {
    redirect("/profile-setup");
  }

  if (state.isApproved) {
    redirect("/");
  }

  const meta = state.user.user_metadata || {};

  return (
    <PendingApprovalCard
      initialState={{
        email: state.user.email,
        fullName: state.dbUser?.full_name || meta.full_name || "",
        avatarUrl: state.dbUser?.avatar_url || meta.avatar_url || "",
        approvalStatus: state.approvalStatus,
        rejectionReason: state.rejectionReason || "",
      }}
    />
  );
}

export default function PendingApprovalPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen w-full bg-white dark:bg-[#0b141a] flex items-center justify-center text-sm text-neutral-500">
          Checking approval status...
        </main>
      }
    >
      <PendingApprovalContent />
    </Suspense>
  );
}
