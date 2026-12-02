import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getCurrentUserAccessState } from "@/lib/auth/chat-guard";
import ProfileSetupForm from "@/components/profile/ProfileSetupForm";

export const metadata = {
  title: "Profile Setup",
  description: "Set up your profile photo and personal details.",
};

async function ProfileSetupContent() {
  await connection();
  const state = await getCurrentUserAccessState();

  if (!state.authenticated || !state.user) {
    redirect("/login");
  }

  const { user, dbUser } = state;
  const meta = user.user_metadata || {};

  const initialProfile = {
    username: dbUser?.username ?? meta.username ?? "",
    fullName: dbUser?.full_name ?? meta.full_name ?? "",
    phone: dbUser?.phone ?? meta.phone ?? "",
    about: dbUser?.about ?? meta.about ?? "",
    dateOfBirth: dbUser?.date_of_birth ?? meta.date_of_birth ?? "",
    avatarUrl: dbUser?.avatar_url ?? meta.avatar_url ?? "",
    profileCompleted: state.profileCompleted,
    approvalStatus: state.approvalStatus,
  };

  return <ProfileSetupForm initialProfile={initialProfile} />;
}

export default function ProfileSetupPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen w-full bg-white dark:bg-[#0b141a] flex items-center justify-center text-sm text-neutral-500">
          Loading profile setup...
        </main>
      }
    >
      <ProfileSetupContent />
    </Suspense>
  );
}
