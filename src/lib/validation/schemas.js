import { z } from "zod";

export const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
export const GMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@gmail\.com$/i;
export const PHONE_REGEX = /^[6-9]\d{9}$/;
export const USERNAME_REGEX = /^[a-zA-Z0-9_.]{3,30}$/;
export const OTP_REGEX = /^\d{6}$/;
export const DOB_REGEX = /^(\d{2})-(\d{2})-(\d{4})$/;

export function isValidCalendarDob(value) {
  const match = DOB_REGEX.exec(String(value || "").trim());
  if (!match) return false;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const currentYear = new Date().getFullYear();

  if (year < 1900 || year > currentYear || month < 1 || month > 12 || day < 1) {
    return false;
  }

  const parsed = new Date(year, month - 1, day);
  return (
    parsed.getFullYear() === year &&
    parsed.getMonth() === month - 1 &&
    parsed.getDate() === day
  );
}

export const emailSchema = z
  .string({ error: "Please enter a valid @gmail.com email address." })
  .trim()
  .toLowerCase()
  .regex(GMAIL_REGEX, "Please enter a valid @gmail.com email address.");

export const adminEmailSchema = z
  .string({ error: "Please enter a valid email address." })
  .trim()
  .toLowerCase()
  .regex(EMAIL_REGEX, "Please enter a valid email address.");

export const phoneSchema = z
  .string({
    error:
      "Please enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9).",
  })
  .trim()
  .regex(
    PHONE_REGEX,
    "Please enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9)."
  )
  .refine(
    (val) => !/^(\d)\1{9}$/.test(val),
    "Please enter a valid Indian mobile number."
  );

export const usernameSchema = z
  .string({ error: "Username is required." })
  .trim()
  .regex(
    USERNAME_REGEX,
    "Username must be 3–30 characters using letters, numbers, underscores, or dots."
  );

export const otpSchema = z
  .string({ error: "Please enter a valid 6-digit OTP." })
  .trim()
  .regex(OTP_REGEX, "Please enter a valid 6-digit OTP.");

export const loginSchema = z.object({
  email: adminEmailSchema,
  password: z
    .string({ error: "Password is required." })
    .min(1, "Password is required."),
});

export const adminLoginSchema = z.object({
  email: adminEmailSchema,
  password: z
    .string({ error: "Password is required." })
    .min(1, "Password is required."),
});

export const sendOtpSchema = z.object({
  email: emailSchema,
});

export const verifyOtpSchema = z.object({
  email: emailSchema,
  otp: otpSchema,
});

export const completeSignupSchema = z
  .object({
    password: z
      .string({ error: "Password must contain at least 6 characters." })
      .min(6, "Password must contain at least 6 characters."),
    confirmPassword: z
      .string({ error: "Please confirm your password." })
      .min(1, "Please confirm your password."),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match.",
    path: ["confirmPassword"],
  });

export const profileSetupSchema = z.object({
  username: usernameSchema,
  fullName: z
    .string({ error: "Please enter your name (at least 2 characters)." })
    .trim()
    .min(2, "Please enter your name (at least 2 characters).")
    .max(80, "Name must be 80 characters or fewer."),
  phone: phoneSchema,
  about: z
    .string()
    .trim()
    .max(160, "About must be 160 characters or fewer.")
    .optional()
    .default(""),
  dateOfBirth: z
    .string({ error: "Please enter a valid Date of Birth in dd-mm-yyyy format." })
    .trim()
    .refine(
      isValidCalendarDob,
      "Please enter a valid Date of Birth in dd-mm-yyyy format."
    ),
});

export const userApprovalSchema = z.object({
  action: z.enum(["approve", "reject", "revoke"], {
    error: "Invalid approval action.",
  }),
  reason: z.string().trim().max(300).optional().default(""),
});

export const deleteMessageSchema = z.object({
  messageId: z.string().trim().min(1, "Message ID is required."),
  mode: z.enum(["me", "everyone"], {
    error: "Delete mode must be 'me' or 'everyone'.",
  }),
});

export const chatPreferenceSchema = z
  .object({
    conversationId: z.string().trim().min(1, "Conversation ID is required."),
    isPinned: z.boolean().optional(),
    isFavourite: z.boolean().optional(),
    isUnread: z.boolean().optional(),
    mutedUntil: z.string().datetime({ offset: true }).nullable().optional(),
  })
  .refine(
    (val) =>
      val.isPinned !== undefined ||
      val.isFavourite !== undefined ||
      val.isUnread !== undefined ||
      val.mutedUntil !== undefined,
    { message: "At least one preference field is required." }
  );

export const calendarDateKeySchema = z
  .string({ error: "Date is required." })
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be in YYYY-MM-DD format.");

export const createCalendarNoteSchema = z.object({
  noteDate: calendarDateKeySchema,
  title: z
    .string({ error: "Note title is required." })
    .trim()
    .min(1, "Please enter a title for your note.")
    .max(120, "Title cannot exceed 120 characters."),
  content: z.string().trim().max(1500, "Notes cannot exceed 1500 characters.").optional().default(""),
  timeLabel: z.string().trim().max(40, "Time label is too long.").optional().default(""),
  isImportant: z.boolean().optional().default(false),
});

export const updateCalendarNoteSchema = z
  .object({
    id: z.string().trim().min(1, "Note ID is required."),
    title: z.string().trim().min(1).max(120).optional(),
    content: z.string().trim().max(1500).optional(),
    timeLabel: z.string().trim().max(40).optional(),
    isCompleted: z.boolean().optional(),
    isImportant: z.boolean().optional(),
  })
  .refine(
    (val) =>
      val.title !== undefined ||
      val.content !== undefined ||
      val.timeLabel !== undefined ||
      val.isCompleted !== undefined ||
      val.isImportant !== undefined,
    { message: "At least one update field is required." }
  );

export const deleteCalendarNoteSchema = z.object({
  id: z.string().trim().min(1, "Note ID is required."),
});

export function getFirstZodError(result, fallback = "Invalid input provided.") {
  return result?.error?.issues?.[0]?.message || fallback;
}
