"use client";

import { useState } from "react";
import { performClientLogout } from "@/lib/auth/client-logout";

export default function SignOutButton() {
  const [isLoading, setIsLoading] = useState(false);

  async function handleSignOut() {
    if (isLoading) return;
    setIsLoading(true);
    await performClientLogout("/api/auth/logout");
  }

  return (
    <button
      type="button"
      onClick={handleSignOut}
      disabled={isLoading}
      className="h-10 rounded-full bg-[#050505] dark:bg-white px-5 text-sm font-medium text-white dark:text-[#111111] hover:bg-[#1f1f1f] dark:hover:bg-neutral-200 transition disabled:opacity-60 cursor-pointer"
    >
      {isLoading ? "Signing out..." : "Sign out"}
    </button>
  );
}
