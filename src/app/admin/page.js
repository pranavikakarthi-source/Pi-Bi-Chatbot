import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { requireAdminUser } from "@/lib/auth/admin";
import { createAdminClient } from "@/lib/supabase/admin";
import { listAdminUsersDirectory } from "@/lib/supabase/chat";
import AdminUsersTable from "@/components/admin/AdminUsersTable";

export const metadata = {
  title: "PingMe Admin",
  description: "Admin panel to inspect registered and signed-in PingMe users.",
};

async function AdminPanelContent() {
  await connection();
  const authCheck = await requireAdminUser();

  if (!authCheck.authorized) {
    redirect("/admin/login");
  }

  const adminSupabase = createAdminClient();
  const { users, counts } = await listAdminUsersDirectory(adminSupabase);

  return (
    <AdminUsersTable
      adminUser={{
        ...authCheck.admin,
        avatarUrl: "",
      }}
      initialUsers={users}
      initialCounts={counts}
    />
  );
}

export default function AdminPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen w-full bg-[#f3f4f7] dark:bg-[#0b141a] p-6 animate-pulse">
          <div className="h-full min-h-[85vh] rounded-2xl bg-white dark:bg-[#111b21] border border-neutral-200 dark:border-neutral-800" />
        </div>
      }
    >
      <AdminPanelContent />
    </Suspense>
  );
}
