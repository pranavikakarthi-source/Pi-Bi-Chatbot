"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import AvatarBadge from "@/components/chat/AvatarBadge";

function formatShortUserId(id) {
  return `USR-${String(id || "").replace(/-/g, "").slice(0, 5).toUpperCase()}`;
}

function formatDateTime(isoString) {
  if (!isoString) return "Never";
  try {
    return new Date(isoString).toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "—";
  }
}

function formatDateOnly(isoString) {
  if (!isoString) return "—";
  try {
    return new Date(isoString).toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
  } catch {
    return "—";
  }
}

export default function AdminUsersTable({
  adminUser,
  initialUsers = [],
  initialCounts = {
    all: 0,
    pendingApproval: 0,
    approved: 0,
    rejected: 0,
    online: 0,
    verified: 0,
    pending: 0,
  },
}) {
  const router = useRouter();
  const [users, setUsers] = useState(initialUsers);
  const [counts, setCounts] = useState(initialCounts);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState("all");
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [isAdminMenuExpanded, setIsAdminMenuExpanded] = useState(true);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);
  const [openActionUserId, setOpenActionUserId] = useState(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [actionLoadingId, setActionLoadingId] = useState(null);
  const [actionError, setActionError] = useState("");
  const [copiedId, setCopiedId] = useState(null);

  const profileMenuRef = useRef(null);

  const fetchAdminUsers = useCallback(async () => {
    setIsRefreshing(true);
    try {
      const res = await fetch("/api/admin/users?filter=all", {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.users)) setUsers(data.users);
      if (data.counts) setCounts(data.counts);
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  // Refresh live user sign-in data periodically via the Next.js admin API.
  useEffect(() => {
    const intervalId = window.setInterval(() => {
      fetchAdminUsers();
    }, 15000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [fetchAdminUsers]);

  useEffect(() => {
    if (!isProfileMenuOpen && !openActionUserId) return undefined;
    function handleOutsideClick(e) {
      if (
        profileMenuRef.current &&
        !profileMenuRef.current.contains(e.target)
      ) {
        setIsProfileMenuOpen(false);
      }
      if (!e.target?.closest?.("[data-action-menu]")) {
        setOpenActionUserId(null);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [isProfileMenuOpen, openActionUserId]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return users.filter((u) => {
      if (
        activeFilter === "pending_approval" &&
        !(u.profileCompleted && u.approvalStatus === "pending")
      ) {
        return false;
      }
      if (activeFilter === "approved" && u.approvalStatus !== "approved") {
        return false;
      }
      if (activeFilter === "rejected" && u.approvalStatus !== "rejected") {
        return false;
      }
      if (activeFilter === "online" && !u.isOnline) return false;
      if (activeFilter === "verified" && !u.isVerified) return false;
      if (activeFilter === "pending" && u.profileCompleted) return false;
      if (!q) return true;
      return (
        u.displayName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.username || "").toLowerCase().includes(q) ||
        (u.phone || "").toLowerCase().includes(q) ||
        formatShortUserId(u.id).toLowerCase().includes(q)
      );
    });
  }, [activeFilter, searchQuery, users]);

  const allVisibleSelected =
    filteredUsers.length > 0 &&
    filteredUsers.every((u) => selectedIds.has(u.id));

  function toggleSelectAll() {
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredUsers.map((u) => u.id)));
    }
  }

  function toggleSelectRow(userId) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  }

  async function handleApprovalAction(userId, action) {
    if (actionLoadingId) return;
    setActionLoadingId(userId);
    setActionError("");
    setOpenActionUserId(null);

    try {
      const res = await fetch(
        `/api/admin/users/${encodeURIComponent(userId)}/approval`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(data?.error || "Unable to update approval status.");
        return;
      }
      await fetchAdminUsers();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Unable to update approval status."
      );
    } finally {
      setActionLoadingId(null);
    }
  }

  async function handleSignOut() {
    await fetch("/api/admin/auth/logout", { method: "POST" }).catch(() => {});
    router.push("/admin/login");
    router.refresh();
  }

  const sidebarItems = [
    { id: "users-active", label: "Users", filterKey: "all", primary: true },
    {
      id: "pending_approval",
      label: "Pending Approval",
      badge: counts.pendingApproval || 0,
    },
    { id: "approved", label: "Approved", badge: counts.approved || 0 },
    { id: "rejected", label: "Rejected", badge: counts.rejected || 0 },
    { id: "online", label: "Online Now", badge: counts.online },
    { id: "pending", label: "Profile Pending", badge: counts.pending },
  ];

  const tabs = [
    { id: "all", label: `All (${counts.all})` },
    {
      id: "pending_approval",
      label: `Pending Approval (${counts.pendingApproval || 0})`,
    },
    { id: "approved", label: `Approved (${counts.approved || 0})` },
    { id: "rejected", label: `Rejected (${counts.rejected || 0})` },
    { id: "online", label: `Online (${counts.online})` },
    { id: "pending", label: `Profile Pending (${counts.pending})` },
  ];

  return (
    <div className="min-h-screen w-full bg-[#f3f4f7] dark:bg-[#0b141a] text-[#111827] dark:text-neutral-100 flex font-sans transition-colors">
      {/* Mobile Sidebar Backdrop */}
      {isMobileSidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/40 lg:hidden"
          onClick={() => setIsMobileSidebarOpen(false)}
        />
      )}

      {/* Left Sidebar (Expinova-inspired clean SaaS panel) */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-[236px] shrink-0 bg-white dark:bg-[#111b21] border-r border-neutral-200/80 dark:border-neutral-800 flex flex-col justify-between transition-transform lg:static lg:translate-x-0 ${
          isMobileSidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="p-5 space-y-6">
          {/* Brand Logo */}
          <div className="flex items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-2.5">
              <span className="h-8 w-8 rounded-xl bg-[#5b46e5] text-white flex items-center justify-center shadow-xs">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="h-4 w-4"
                  aria-hidden="true"
                >
                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                </svg>
              </span>
              <span className="text-[19px] font-bold tracking-tight text-[#5b46e5] dark:text-white">
                PingMe
              </span>
            </div>
            <button
              type="button"
              onClick={() => setIsMobileSidebarOpen(false)}
              className="lg:hidden h-7 w-7 rounded-lg text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 flex items-center justify-center"
              aria-label="Close navigation"
            >
              ✕
            </button>
          </div>

          <div className="space-y-1.5">
            <Link
              href="/"
              className="flex items-center justify-between px-3 py-2 rounded-xl text-[13.5px] font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-white/5 transition"
            >
              <span>My View</span>
              <span className="text-neutral-400">›</span>
            </Link>

            <button
              type="button"
              onClick={() => setIsAdminMenuExpanded((prev) => !prev)}
              className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13.5px] font-semibold text-[#5b46e5] dark:text-[#818cf8] hover:bg-[#5b46e5]/8 transition cursor-pointer"
            >
              <span>Admin View</span>
              <span
                className={`transition-transform ${
                  isAdminMenuExpanded ? "rotate-90" : ""
                }`}
              >
                ›
              </span>
            </button>

            {isAdminMenuExpanded && (
              <nav className="pt-1 space-y-1">
                {sidebarItems.map((item) => {
                  const targetFilter = item.filterKey || item.id;
                  const isHighlighted = item.primary
                    ? activeFilter === "all"
                    : activeFilter === targetFilter && !item.primary;

                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveFilter(targetFilter);
                        setIsMobileSidebarOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-xl text-[13.5px] font-medium transition cursor-pointer ${
                        isHighlighted
                          ? "bg-[#5b46e5] text-white shadow-sm shadow-[#5b46e5]/30"
                          : "text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-white/5"
                      }`}
                    >
                      <span className="flex items-center gap-2.5 truncate">
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.9"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className="h-4 w-4 shrink-0"
                          aria-hidden="true"
                        >
                          {item.primary ? (
                            <>
                              <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                              <circle cx="9" cy="7" r="4" />
                              <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
                              <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                            </>
                          ) : item.id === "online" ? (
                            <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
                          ) : item.id === "verified" ? (
                            <>
                              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10" />
                              <path d="m9 12 2 2 4-4" />
                            </>
                          ) : item.id === "pending" ? (
                            <>
                              <circle cx="12" cy="12" r="10" />
                              <polyline points="12 6 12 12 16 14" />
                            </>
                          ) : (
                            <>
                              <rect width="7" height="7" x="3" y="3" rx="1" />
                              <rect width="7" height="7" x="14" y="3" rx="1" />
                              <rect width="7" height="7" x="14" y="14" rx="1" />
                              <rect width="7" height="7" x="3" y="14" rx="1" />
                            </>
                          )}
                        </svg>
                        <span className="truncate">{item.label}</span>
                      </span>

                      {typeof item.badge === "number" && (
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                            isHighlighted
                              ? "bg-white/20 text-white"
                              : "bg-neutral-100 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-400"
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}

                <Link
                  href="/profile-setup"
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-[13.5px] font-medium text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-white/5 transition"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="h-4 w-4 shrink-0"
                    aria-hidden="true"
                  >
                    <circle cx="12" cy="12" r="3" />
                    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                  </svg>
                  <span>My Settings</span>
                </Link>
              </nav>
            )}
          </div>
        </div>

        <div className="p-4 border-t border-neutral-100 dark:border-neutral-800/80">
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full rounded-xl border border-neutral-200 dark:border-neutral-700 px-3 py-2 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition cursor-pointer"
          >
            Sign out
          </button>
        </div>
      </aside>

      {/* Main Content Container */}
      <main className="flex-1 min-w-0 flex flex-col bg-white dark:bg-[#111b21] lg:my-3 lg:mr-3 lg:rounded-2xl lg:border lg:border-neutral-200/80 lg:dark:border-neutral-800 shadow-2xs overflow-hidden">
        {/* Top Bar */}
        <header className="px-5 sm:px-8 py-5 flex flex-wrap items-center justify-between gap-4 border-b border-neutral-100 dark:border-neutral-800/80">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setIsMobileSidebarOpen(true)}
              aria-label="Open menu"
              className="lg:hidden h-9 w-9 rounded-xl border border-neutral-200 dark:border-neutral-700 flex items-center justify-center text-neutral-700 dark:text-neutral-200"
            >
              ☰
            </button>
            <div>
              <h1 className="text-[22px] sm:text-[26px] font-bold tracking-tight text-neutral-900 dark:text-white leading-none">
                Users
              </h1>
              <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                Registered &amp; signed-in PingMe users
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 sm:gap-3 flex-wrap">
            {/* Search Input */}
            <div className="relative w-52 sm:w-64">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-neutral-400"
                aria-hidden="true"
              >
                <circle cx="11" cy="11" r="8" />
                <path d="m21 21-4.3-4.3" />
              </svg>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search..."
                className="w-full h-10 rounded-xl bg-neutral-50 dark:bg-[#0b141a] border border-neutral-200 dark:border-neutral-700 pl-9 pr-3 text-sm text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 outline-none focus:border-[#5b46e5] transition"
              />
            </div>

            <Link
              href="/profile-setup"
              title="Settings"
              aria-label="Settings"
              className="h-10 w-10 rounded-xl border border-neutral-200/80 dark:border-neutral-700 flex items-center justify-center text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-4 w-4"
              >
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
            </Link>

            <button
              type="button"
              onClick={fetchAdminUsers}
              title="Refresh user sign-in data"
              aria-label="Refresh users"
              className="h-10 w-10 rounded-xl border border-neutral-200/80 dark:border-neutral-700 flex items-center justify-center text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition cursor-pointer"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                className={`h-4 w-4 ${isRefreshing ? "animate-spin text-[#5b46e5]" : ""}`}
              >
                <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
                <path d="M21 3v5h-5" />
              </svg>
            </button>

            {/* Admin Profile Dropdown Pill */}
            <div className="relative" ref={profileMenuRef}>
              <button
                type="button"
                onClick={() => setIsProfileMenuOpen((prev) => !prev)}
                className="flex items-center gap-2.5 rounded-xl pl-1.5 pr-2.5 py-1 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition cursor-pointer"
              >
                <AvatarBadge
                  src={adminUser?.avatarUrl}
                  name={adminUser?.displayName || "Admin"}
                  size="sm"
                />
                <span className="hidden sm:inline text-sm font-medium text-neutral-800 dark:text-neutral-100 max-w-[140px] truncate">
                  {adminUser?.displayName || "Admin"}
                </span>
                <span className="text-xs text-neutral-400">⌄</span>
              </button>

              {isProfileMenuOpen && (
                <div className="absolute right-0 mt-2 w-48 rounded-2xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#1a242b] py-1.5 shadow-xl z-40">
                  <Link
                    href="/"
                    className="block px-4 py-2 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-white/10"
                  >
                    Open PingMe Chat
                  </Link>
                  <Link
                    href="/profile-setup"
                    className="block px-4 py-2 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-white/10"
                  >
                    Profile Settings
                  </Link>
                  <button
                    type="button"
                    onClick={handleSignOut}
                    className="w-full text-left px-4 py-2 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-neutral-100 dark:hover:bg-white/10 cursor-pointer"
                  >
                    Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Filter Underline Tabs (Reference Image Style) */}
        <div className="px-5 sm:px-8 border-b border-neutral-200/80 dark:border-neutral-800 flex items-center gap-6 overflow-x-auto">
          {tabs.map((tab) => {
            const active = activeFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveFilter(tab.id)}
                className={`relative py-3.5 text-[13.5px] whitespace-nowrap transition cursor-pointer ${
                  active
                    ? "font-semibold text-[#5b46e5] dark:text-[#818cf8]"
                    : "font-medium text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200"
                }`}
              >
                {tab.label}
                {active && (
                  <span className="absolute inset-x-0 bottom-0 h-[2.5px] rounded-full bg-[#5b46e5] dark:bg-[#818cf8]" />
                )}
              </button>
            );
          })}
        </div>

        {/* Users Table (Floating Card Rows) */}
        <div className="flex-1 overflow-x-auto px-5 sm:px-8 py-5 bg-[#fafbfc] dark:bg-[#0b141a]">
          {actionError && (
            <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/40 px-4 py-2.5 text-xs text-rose-700 dark:text-rose-300">
              <span>{actionError}</span>
              <button
                type="button"
                onClick={() => setActionError("")}
                className="font-semibold hover:underline cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          <div className="min-w-[920px] space-y-2.5">
            {/* Header Row */}
            <div className="grid grid-cols-[40px_104px_1.25fr_1.4fr_112px_1.05fr_144px_98px_168px] items-center gap-3 px-4 py-2 text-xs font-medium text-neutral-500 dark:text-neutral-400">
              <div className="flex items-center justify-center">
                <button
                  type="button"
                  onClick={toggleSelectAll}
                  aria-label="Select all users"
                  className={`h-4 w-4 rounded-sm border flex items-center justify-center transition cursor-pointer ${
                    allVisibleSelected
                      ? "bg-[#22c55e] border-[#22c55e] text-white"
                      : "border-neutral-300 dark:border-neutral-600 bg-white dark:bg-[#111b21]"
                  }`}
                >
                  {allVisibleSelected && (
                    <span className="text-[10px] font-bold">✓</span>
                  )}
                </button>
              </div>
              <span>User ID</span>
              <span>User</span>
              <span>Email</span>
              <span>Phone</span>
              <span>Last Sign-In</span>
              <span>Approval</span>
              <span>Joined</span>
              <span className="text-right">Action</span>
            </div>

            {filteredUsers.length === 0 ? (
              <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#111b21] py-14 text-center text-sm text-neutral-500 dark:text-neutral-400">
                No matching users found.
              </div>
            ) : (
              filteredUsers.map((person) => {
                const isSelected = selectedIds.has(person.id);
                const isUpdating = actionLoadingId === person.id;
                const approvalStatus = person.approvalStatus || "pending";

                const statusLabel = !person.profileCompleted
                  ? "Setup Pending"
                  : approvalStatus === "approved"
                    ? person.isOnline
                      ? "Approved • Online"
                      : "Approved"
                    : approvalStatus === "rejected"
                      ? "Rejected"
                      : "Pending Approval";

                const statusClass = !person.profileCompleted
                  ? "bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300"
                  : approvalStatus === "approved"
                    ? "bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400"
                    : approvalStatus === "rejected"
                      ? "bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-400"
                      : "bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400";

                const dotClass = !person.profileCompleted
                  ? "bg-neutral-400"
                  : approvalStatus === "approved"
                    ? "bg-emerald-500"
                    : approvalStatus === "rejected"
                      ? "bg-rose-500"
                      : "bg-amber-500";

                return (
                  <div
                    key={person.id}
                    className={`grid grid-cols-[40px_104px_1.25fr_1.4fr_112px_1.05fr_144px_98px_168px] items-center gap-3 rounded-xl border px-4 py-3 text-[13px] transition ${
                      isSelected
                        ? "bg-white dark:bg-[#162229] border-neutral-300 dark:border-neutral-600 shadow-md"
                        : "bg-white dark:bg-[#111b21] border-neutral-200/75 dark:border-neutral-800 hover:shadow-sm"
                    }`}
                  >
                    <div className="flex items-center justify-center">
                      <button
                        type="button"
                        onClick={() => toggleSelectRow(person.id)}
                        aria-label={`Select ${person.displayName}`}
                        className={`h-4 w-4 rounded-sm border flex items-center justify-center transition cursor-pointer ${
                          isSelected
                            ? "bg-[#22c55e] border-[#22c55e] text-white"
                            : "border-neutral-300 dark:border-neutral-600 bg-white dark:bg-[#0b141a]"
                        }`}
                      >
                        {isSelected && (
                          <span className="text-[10px] font-bold">✓</span>
                        )}
                      </button>
                    </div>

                    <span className="font-mono text-xs text-neutral-600 dark:text-neutral-300">
                      {formatShortUserId(person.id)}
                    </span>

                    <div className="flex items-center gap-2.5 min-w-0">
                      <AvatarBadge
                        src={person.avatarUrl}
                        name={person.displayName}
                        isOnline={person.isOnline}
                        showPresence
                        size="sm"
                      />
                      <div className="min-w-0">
                        <p className="font-medium text-neutral-900 dark:text-neutral-100 truncate">
                          {person.displayName}
                        </p>
                        {person.username && (
                          <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                            @{person.username}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="min-w-0 flex items-center gap-1.5">
                      <span className="truncate text-neutral-700 dark:text-neutral-300">
                        {person.email}
                      </span>
                      {person.isVerified && (
                        <span
                          title="Email verified"
                          className="shrink-0 text-[10px] font-bold text-emerald-600 dark:text-emerald-400"
                        >
                          ✓
                        </span>
                      )}
                    </div>

                    <span className="font-mono text-xs text-neutral-600 dark:text-neutral-300">
                      {person.phone || "—"}
                    </span>

                    <span className="text-xs text-neutral-600 dark:text-neutral-300">
                      {formatDateTime(person.lastLoginAt)}
                    </span>

                    <div>
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium ${statusClass}`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${dotClass}`} />
                        <span>{statusLabel}</span>
                      </span>
                    </div>

                    <span className="text-xs text-neutral-600 dark:text-neutral-300">
                      {formatDateOnly(person.createdAt)}
                    </span>

                    <div
                      className="relative flex items-center justify-end gap-1.5"
                      data-action-menu
                    >
                      {approvalStatus !== "approved" && (
                        <button
                          type="button"
                          disabled={isUpdating}
                          onClick={() =>
                            handleApprovalAction(person.id, "approve")
                          }
                          className="rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 px-2.5 py-1 text-[11px] font-semibold text-white transition cursor-pointer"
                        >
                          {isUpdating ? "..." : "Approve"}
                        </button>
                      )}

                      {approvalStatus === "pending" && person.profileCompleted && (
                        <button
                          type="button"
                          disabled={isUpdating}
                          onClick={() =>
                            handleApprovalAction(person.id, "reject")
                          }
                          className="rounded-lg border border-rose-200 dark:border-rose-800 px-2 py-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50 transition cursor-pointer"
                        >
                          Reject
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          setOpenActionUserId((prev) =>
                            prev === person.id ? null : person.id
                          )
                        }
                        aria-label={`Actions for ${person.displayName}`}
                        className="h-8 w-8 rounded-lg flex items-center justify-center text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
                      >
                        ⋮
                      </button>

                      {openActionUserId === person.id && (
                        <div className="absolute right-0 top-9 w-44 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#1a242b] py-1 shadow-xl z-30">
                          {approvalStatus !== "approved" && (
                            <button
                              type="button"
                              disabled={isUpdating}
                              onClick={() =>
                                handleApprovalAction(person.id, "approve")
                              }
                              className="w-full text-left px-3.5 py-2 text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:bg-neutral-100 dark:hover:bg-white/10 cursor-pointer"
                            >
                              Approve User
                            </button>
                          )}
                          {approvalStatus !== "rejected" && (
                            <button
                              type="button"
                              disabled={isUpdating}
                              onClick={() =>
                                handleApprovalAction(person.id, "reject")
                              }
                              className="w-full text-left px-3.5 py-2 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-neutral-100 dark:hover:bg-white/10 cursor-pointer"
                            >
                              Reject User
                            </button>
                          )}
                          {approvalStatus !== "pending" && (
                            <button
                              type="button"
                              disabled={isUpdating}
                              onClick={() =>
                                handleApprovalAction(person.id, "revoke")
                              }
                              className="w-full text-left px-3.5 py-2 text-xs font-medium text-amber-600 dark:text-amber-400 hover:bg-neutral-100 dark:hover:bg-white/10 cursor-pointer"
                            >
                              Set to Pending
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(person.email);
                                setCopiedId(person.id);
                                window.setTimeout(() => setCopiedId(null), 1800);
                              } catch {
                                // Ignore clipboard errors.
                              }
                              setOpenActionUserId(null);
                            }}
                            className="w-full text-left px-3.5 py-2 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-white/10 cursor-pointer"
                          >
                            {copiedId === person.id ? "Copied ✓" : "Copy Email"}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
