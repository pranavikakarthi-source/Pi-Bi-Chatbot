"use client";

export default function DeleteMessageModal({
  message,
  currentUserId,
  isDeleting = false,
  error = "",
  onDeleteForEveryone,
  onDeleteForMe,
  onClose,
}) {
  if (!message) return null;

  const canDeleteForEveryone =
    message.sender_id === currentUserId && !message.deleted_for_everyone_at;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-message-title"
      onClick={() => {
        if (!isDeleting) onClose();
      }}
    >
      <div
        className="w-full max-w-[330px] rounded-3xl bg-white dark:bg-[#1f2428] border border-neutral-200/80 dark:border-white/10 p-6 shadow-2xl text-center space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <h2
          id="delete-message-title"
          className="text-[19px] font-medium text-neutral-900 dark:text-neutral-100"
        >
          Delete message?
        </h2>

        {error && (
          <p className="rounded-xl bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-600 dark:text-rose-300">
            {error}
          </p>
        )}

        <div className="space-y-2.5 pt-1">
          {canDeleteForEveryone && (
            <button
              type="button"
              disabled={isDeleting}
              onClick={onDeleteForEveryone}
              className="w-full h-11 rounded-full border border-neutral-200 dark:border-white/15 bg-neutral-50/70 dark:bg-white/[0.03] hover:bg-rose-50/80 dark:hover:bg-white/[0.08] text-[14.5px] font-semibold text-rose-500 dark:text-[#f29aa2] disabled:opacity-50 transition cursor-pointer"
            >
              {isDeleting ? "Deleting..." : "Delete for everyone"}
            </button>
          )}

          <button
            type="button"
            disabled={isDeleting}
            onClick={onDeleteForMe}
            className="w-full h-11 rounded-full border border-neutral-200 dark:border-white/15 bg-neutral-50/70 dark:bg-white/[0.03] hover:bg-emerald-50/80 dark:hover:bg-white/[0.08] text-[14.5px] font-semibold text-emerald-600 dark:text-[#25d366] disabled:opacity-50 transition cursor-pointer"
          >
            Delete for me
          </button>

          <button
            type="button"
            disabled={isDeleting}
            onClick={onClose}
            className="w-full h-10 rounded-full hover:bg-neutral-100 dark:hover:bg-white/[0.06] text-[14.5px] font-semibold text-emerald-600 dark:text-[#25d366] disabled:opacity-50 transition cursor-pointer"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
