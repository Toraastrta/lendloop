import { ConvexError } from "convex/values";

const MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: "Please sign in again.",
  FORBIDDEN: "You don't have permission to do that.",
  NOT_FOUND: "That item no longer exists.",
  ALREADY_REQUESTED: "You already have a pending request for this tool.",
  DATES_UNAVAILABLE: "The tool is already lent out for some of those dates.",
  CANNOT_BORROW_OWN_TOOL: "You can't borrow your own tool.",
  REQUEST_EXPIRED: "This request's start date has passed; it can only be declined.",
  INVALID_TRANSITION: "That action isn't available for this request anymore.",
  END_BEFORE_START: "The end date must be on or after the start date.",
  START_IN_PAST: "The start date can't be in the past.",
  LOAN_TOO_LONG: "Loans can be at most 60 days.",
  INVALID_DATE: "Please pick valid dates.",
  INVALID_NAME: "Name must be 1-80 characters.",
  INVALID_CONDITION: "Condition must be 1-40 characters.",
  INVALID_DESCRIPTION: "Description must be at most 500 characters.",
  INVALID_CATEGORY: "Please pick a category.",
  PHOTO_TOO_LARGE: "That photo is too large even after resizing. Please try another one.",
  PHOTO_NOT_JPEG: "That file couldn't be read as a photo.",
  PHOTO_HAS_METADATA: "The photo still contained location or camera data and was refused.",
  PHOTO_UNREADABLE: "That file couldn't be opened as an image.",
};

export function errorMessage(e: unknown) {
  if (e instanceof ConvexError && typeof e.data === "string") return MESSAGES[e.data] ?? e.data;
  return "Something went wrong. Please try again.";
}

export function timeAgo(ms: number, now = Date.now()) {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"} ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
}

export const AUTOMATION_LABELS: Record<string, string> = {
  notification_sent: "Notification sent",
  notification_failed: "Notification failed",
  reminder_sent: "Reminder sent",
  reminder_failed: "Reminder failed",
};
