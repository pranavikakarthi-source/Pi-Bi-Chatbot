"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import AuthBoxShell from "@/components/auth/AuthBoxShell";
import EyeIcon from "@/components/auth/EyeIcon";
import {
  adminLoginSchema,
  getFirstZodError,
} from "@/lib/validation/schemas";

export default function AdminLoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  async function handleSubmit(event) {
    event.preventDefault();
    setErrorMessage("");

    const parsed = adminLoginSchema.safeParse({ email, password });
    if (!parsed.success) {
      setErrorMessage(
        getFirstZodError(parsed, "Please enter a valid admin email and password.")
      );
      return;
    }

    setIsLoading(true);
    try {
      const response = await fetch("/api/admin/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setErrorMessage(data?.error || "Invalid admin credentials.");
        return;
      }

      router.push(data?.redirectTo || "/admin");
      router.refresh();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Unable to sign in right now."
      );
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <AuthBoxShell maxWidthClass="max-w-[430px]">
      <div>
        <div className="text-center mb-7">
          <span className="inline-flex items-center rounded-full bg-[#5b46e5]/12 text-[#5b46e5] dark:text-[#818cf8] px-3 py-1 text-[11px] font-semibold uppercase tracking-wider mb-3">
            Admin Console
          </span>
          <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-[#111111] dark:text-neutral-100 leading-tight">
            Admin Sign In
          </h1>
          <p className="mt-2 text-[13.5px] text-[#737373] dark:text-neutral-400">
            Sign in with your administrator credentials from{" "}
            <code className="font-mono text-xs">.env</code>
          </p>
        </div>

        <form noValidate onSubmit={handleSubmit} className="space-y-5">
          <div>
            <label
              htmlFor="admin-email"
              className="block text-[14px] font-medium text-[#1f1f1f] dark:text-neutral-200 mb-2"
            >
              Admin Email
            </label>
            <input
              id="admin-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@company.com"
              className="w-full h-[48px] rounded-full bg-[#f7f7f7] dark:bg-[#111b21] border border-[#e5e5e5] dark:border-neutral-700 px-5 text-[14px] text-[#111111] dark:text-neutral-100 placeholder:text-[#8c8c8c] outline-none transition focus:border-[#5b46e5] focus:bg-white dark:focus:bg-[#162229]"
            />
          </div>

          <div>
            <label
              htmlFor="admin-password"
              className="block text-[14px] font-medium text-[#1f1f1f] dark:text-neutral-200 mb-2"
            >
              Password
            </label>
            <div className="relative">
              <input
                id="admin-password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="********"
                className="w-full h-[48px] rounded-full bg-[#f7f7f7] dark:bg-[#111b21] border border-[#e5e5e5] dark:border-neutral-700 pl-5 pr-12 text-[14px] text-[#111111] dark:text-neutral-100 placeholder:text-[#8c8c8c] outline-none transition focus:border-[#5b46e5] focus:bg-white dark:focus:bg-[#162229]"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute right-4 top-1/2 -translate-y-1/2 text-[#333333] dark:text-neutral-400 hover:text-black dark:hover:text-white p-1 cursor-pointer"
              >
                <EyeIcon visible={showPassword} />
              </button>
            </div>
          </div>

          {errorMessage && (
            <p
              role="alert"
              className="rounded-2xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 px-4 py-2.5 text-[13px] text-red-700 dark:text-red-300 text-center"
            >
              {errorMessage}
            </p>
          )}

          <button
            type="submit"
            disabled={isLoading}
            className="w-full h-[50px] rounded-full bg-[#5b46e5] hover:bg-[#4c38d4] text-white text-[15px] font-medium transition cursor-pointer disabled:opacity-60"
          >
            {isLoading ? "Signing in..." : "Sign in to Admin Panel"}
          </button>

          <p className="text-center text-xs text-neutral-500 dark:text-neutral-400">
            <Link href="/login" className="hover:underline">
              ← Back to user login
            </Link>
          </p>
        </form>
      </div>
    </AuthBoxShell>
  );
}
