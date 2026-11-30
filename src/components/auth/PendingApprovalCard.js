"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import AuthBoxShell from "@/components/auth/AuthBoxShell";
import AvatarBadge from "@/components/chat/AvatarBadge";

export default function PendingApprovalCard({ initialState }) {
  const router = useRouter();
  const [statusState, setStatusState] = useState(initialState);
  const [isChecking, setIsChecking] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [feedback, setFeedback] = useState("");

  const isRejected = statusState?.approvalStatus === "rejected";

  const checkApprovalStatus = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) {
        setIsChecking(true);
        setFeedback("");
      }

      try {
        const res = await fetch("/api/auth/approval-status", {
          cache: "no-store",
        });
        if (res.status === 401) {
          router.push("/login");
          router.refresh();
          return;
        }
        const data = await res.json().catch(() => null);
        if (!res.ok || !data) return;

        setStatusState((prev) => ({
          ...prev,
          approvalStatus: data.approvalStatus,
          rejectionReason: data.rejectionReason || "",
          fullName: data.fullName || prev.fullName,
          avatarUrl: data.avatarUrl || prev.avatarUrl,
        }));

        if (data.isApproved) {
          router.push("/");
          router.refresh();
          return;
        }

        if (!silent) {
          setFeedback(
            data.approvalStatus === "rejected"
              ? "Your account request was declined by the administrator."
              : "Still awaiting admin approval. This page checks automatically."
          );
        }
      } finally {
        if (!silent) {
          setIsChecking(false);
        }
      }
    },
    [router]
  );

  // Poll approval status automatically so users enter chat as soon as approved.
  useEffect(() => {
    if (isRejected) return undefined;
    const intervalId = window.setInterval(() => {
      checkApprovalStatus({ silent: true });
    }, 10000);

    return () => window.clearInterval(intervalId);
  }, [checkApprovalStatus, isRejected]);

  async function handleSignOut() {
    if (isSigningOut) return;
    setIsSigningOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      router.push("/login");
      router.refresh();
    } finally {
      setIsSigningOut(false);
    }
  }

  return (
    <AuthBoxShell maxWidthClass="max-w-[460px]">
      <div className="text-center space-y-5">
        <div className="flex justify-center">
          <AvatarBadge
            src={statusState?.avatarUrl}
            name={statusState?.fullName || statusState?.email || "User"}
            size="lg"
          />
        </div>

        <div className="space-y-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
              isRejected
                ? "bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400"
                : "bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                isRejected ? "bg-rose-500" : "bg-amber-500 animate-pulse"
              }`}
            />
            {isRejected ? "Access Not Approved" : "Pending Admin Approval"}
          </span>

          <h1 className="text-[24px] font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">
            {isRejected
              ? "Account Access Declined"
              : "Your Profile Is Under Review"}
          </h1>

          <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
            {isRejected ? (
              <>
                An administrator has not approved chat access for{" "}
                <span className="font-medium text-neutral-900 dark:text-neutral-200">
                  {statusState?.email}
                </span>
                .
              </>
            ) : (
              <>
                Thanks for completing your profile,{" "}
                <span className="font-medium text-neutral-900 dark:text-neutral-200">
                  {statusState?.fullName || statusState?.email}
                </span>
                . Once an administrator approves your account, you&rsquo;ll be
                redirected into PingMe automatically.
              </>
            )}
          </p>
        </div>

        {isRejected && statusState?.rejectionReason && (
          <div className="rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 px-4 py-3 text-left text-xs text-rose-700 dark:text-rose-300">
            <p className="font-semibold mb-0.5">Administrator Note</p>
            <p>{statusState.rejectionReason}</p>
          </div>
        )}

        {feedback && (
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            {feedback}
          </p>
        )}

        <div className="pt-2 space-y-2.5">
          {!isRejected && (
            <button
              type="button"
              onClick={() => checkApprovalStatus({ silent: false })}
              disabled={isChecking}
              className="w-full h-11 rounded-full bg-[#2b8c98] hover:bg-[#237782] disabled:opacity-60 text-white text-sm font-medium transition cursor-pointer"
            >
              {isChecking ? "Checking status..." : "Check Approval Status"}
            </button>
          )}

          <div className="flex items-center gap-2.5">
            <Link
              href="/profile-setup"
              className="flex-1 h-10 rounded-full border border-neutral-200 dark:border-neutral-700 flex items-center justify-center text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-white/5 transition"
            >
              Edit Profile
            </Link>
            <button
              type="button"
              onClick={handleSignOut}
              disabled={isSigningOut}
              className="flex-1 h-10 rounded-full border border-neutral-200 dark:border-neutral-700 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50/60 dark:hover:bg-red-950/30 transition cursor-pointer"
            >
              {isSigningOut ? "Signing out..." : "Sign out"}
            </button>
          </div>
        </div>
      </div>
    </AuthBoxShell>
  );
}
