/**
 * Course doubt chat (5.2, SPEC-10): pure rules shared by the server and the browser.
 * No database access: unit-tested in tests/unit/doubts.test.ts.
 *
 * Who may read a conversation is decided on the server (src/lib/data/doubts.ts): the student who
 * started it and the course's staff with `chat.reply`. Administrators get no access (privacy).
 */

export type DoubtStatus = "open" | "answered" | "resolved";

/** Longest message text (characters), also a CHECK in the database. */
export const DOUBT_MAX_BODY = 4000;
/** Subject length (characters), also a CHECK in the database. */
export const DOUBT_SUBJECT_MIN = 3;
export const DOUBT_SUBJECT_MAX = 150;
/** Attachments per message, also enforced by the database (position 0..2, unique per message). */
export const DOUBT_MAX_ATTACHMENTS = 3;
/** A sender may delete their own message for this long (also enforced by the database). */
export const DOUBT_DELETE_WINDOW_MS = 5 * 60_000;
/** Rate limits per user (fixed windows, src/lib/auth/throttle.ts). */
export const DOUBT_MESSAGE_LIMIT = { count: 20, windowMs: 60_000 } as const;
export const DOUBT_NEW_LIMIT = { count: 10, windowMs: 60 * 60_000 } as const;

/** Attachment types: images and PDFs only (owner's decision), also a CHECK in the database. */
export const DOUBT_ATTACHMENT_TYPES: Record<string, readonly string[]> = {
  "image/png": ["png"],
  "image/jpeg": ["jpg", "jpeg"],
  "image/webp": ["webp"],
  "application/pdf": ["pdf"],
};
export const DOUBT_ACCEPT = Object.values(DOUBT_ATTACHMENT_TYPES)
  .flat()
  .map((e) => `.${e}`)
  .join(",");

/** True if the file name has an extension the chat accepts (checked before the magic-byte check). */
export function doubtAttachmentAllowed(fileName: string): boolean {
  const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
  return Object.values(DOUBT_ATTACHMENT_TYPES).some((list) => list.includes(ext));
}

export const DOUBT_STATUS_LABEL: Record<DoubtStatus, string> = {
  open: "Waiting for staff",
  answered: "Answered",
  resolved: "Resolved",
};

/** Inbox filters. "open" = not resolved (waiting for staff or answered). */
export const DOUBT_FILTERS = ["open", "waiting", "resolved", "all"] as const;
export type DoubtFilter = (typeof DOUBT_FILTERS)[number];
export const DOUBT_FILTER_LABEL: Record<DoubtFilter, string> = {
  open: "Open",
  waiting: "Waiting for staff",
  resolved: "Resolved",
  all: "All",
};

export function parseDoubtFilter(v: unknown, fallback: DoubtFilter = "open"): DoubtFilter {
  return typeof v === "string" && (DOUBT_FILTERS as readonly string[]).includes(v) ? (v as DoubtFilter) : fallback;
}

export function matchesDoubtFilter(status: DoubtStatus, filter: DoubtFilter): boolean {
  if (filter === "all") return true;
  if (filter === "open") return status !== "resolved";
  if (filter === "waiting") return status === "open";
  return status === "resolved";
}

/** May this user still delete this message? (Their own, not deleted, sent less than 5 minutes ago.) */
export function canDeleteDoubtMessage(msg: { authorId: string; createdAt: Date; deletedAt: Date | null }, userId: string, now: number): boolean {
  return msg.authorId === userId && msg.deletedAt == null && now - msg.createdAt.getTime() < DOUBT_DELETE_WINDOW_MS;
}

/**
 * Unread for a participant: the other side wrote after this user last read the conversation.
 * Students read staff messages; staff read student messages.
 */
export function doubtUnread(side: "student" | "staff", c: { lastStudentMessageAt: Date | null; lastStaffMessageAt: Date | null }, readAt: Date | null): boolean {
  const other = side === "student" ? c.lastStaffMessageAt : c.lastStudentMessageAt;
  return other != null && (readAt == null || other.getTime() > readAt.getTime());
}

/** Polling while a conversation is open: quick at first, slower while nothing changes, slow when hidden. */
export const DOUBT_POLL = { minMs: 4_000, maxMs: 20_000, hiddenMs: 60_000, factor: 1.5 } as const;
export function nextPollDelay(current: number, changed: boolean, hidden: boolean): number {
  if (hidden) return DOUBT_POLL.hiddenMs;
  if (changed) return DOUBT_POLL.minMs;
  return Math.min(DOUBT_POLL.maxMs, Math.round(Math.max(current, DOUBT_POLL.minMs) * DOUBT_POLL.factor));
}

/** Notification text: the course code only, never the message or the subject (shared phones). */
export function doubtNotificationTitle(kind: "new_doubt" | "student_message" | "staff_reply", courseCode: string): string {
  if (kind === "new_doubt") return `New doubt in ${courseCode}`;
  if (kind === "student_message") return `New message in a ${courseCode} doubt`;
  return `New reply in your ${courseCode} doubt`;
}

export const studentDoubtPath = (courseId: string, conversationId: string) => `/student/courses/${courseId}/doubts/${conversationId}`;
export const staffDoubtPath = (courseId: string, conversationId: string) => `/instructor/courses/${courseId}/doubts/${conversationId}`;
