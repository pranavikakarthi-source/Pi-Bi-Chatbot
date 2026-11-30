import { createClient } from "@supabase/supabase-js";
import { seedAdminFromEnv } from "../src/lib/auth/admin-core.js";

function readRequiredEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

async function main() {
  const supabaseUrl = readRequiredEnv("NEXT_PUBLIC_SUPABASE_URL");
  const serviceRoleKey = readRequiredEnv("SUPABASE_SERVICE_ROLE_KEY");

  const adminSupabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const result = await seedAdminFromEnv(adminSupabase, {
    throwOnMissingEnv: true,
    throwOnMissingTable: true,
  });

  console.log(
    `[seed-admin] Synced public.admin_users cleanly: ${result.email} (${result.adminId})`
  );
}

main().catch((err) => {
  console.error("[seed-admin] Error:", err.message || err);
  process.exit(1);
});
