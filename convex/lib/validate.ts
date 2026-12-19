import { ConvexError } from "convex/values";

export const CATEGORIES = [
  "Power tools",
  "Hand tools",
  "Garden",
  "Kitchen",
  "Camping",
  "Ladders",
  "Cleaning",
  "Other",
] as const;

export function cleanText(value: string, field: string, max: number, min = 1) {
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) {
    throw new ConvexError(`INVALID_${field.toUpperCase()}`);
  }
  return trimmed;
}

export function checkCategory(category: string) {
  if (!(CATEGORIES as readonly string[]).includes(category)) {
    throw new ConvexError("INVALID_CATEGORY");
  }
  return category;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(s: string) {
  if (!DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function todayUtc(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

export function checkLoanDates(startDate: string, endDate: string, now = Date.now()) {
  if (!isIsoDate(startDate) || !isIsoDate(endDate)) throw new ConvexError("INVALID_DATE");
  if (endDate < startDate) throw new ConvexError("END_BEFORE_START");
  if (startDate < todayUtc(now)) throw new ConvexError("START_IN_PAST");
  const days = (Date.parse(endDate) - Date.parse(startDate)) / 86_400_000;
  if (days > 60) throw new ConvexError("LOAN_TOO_LONG");
}

export function overlaps(aStart: string, aEnd: string, bStart: string, bEnd: string) {
  return aStart <= bEnd && bStart <= aEnd;
}

/** Last day an approved loan keeps the tool. A loan past its end date and
 *  not marked returned still has the tool, so it is busy until it is returned. */
export function busyUntil(loan: { endDate: string }, today: string) {
  return loan.endDate < today ? OPEN_ENDED : loan.endDate;
}
export const OPEN_ENDED = "9999-12-31";

/** Does this loan keep the tool busy on any day from start to end? */
export function blocksDates(loan: { status: string; startDate: string; endDate: string }, start: string, end: string, today: string) {
  return loan.status === "approved" && overlaps(loan.startDate, busyUntil(loan, today), start, end);
}
