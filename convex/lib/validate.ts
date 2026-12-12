import { ConvexError } from "convex/values";

export function cleanText(value: string, field: string, max: number, min = 1): string {
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) {
    throw new ConvexError({
      code: "INVALID",
      message: `${field} must be between ${min} and ${max} characters.`,
    });
  }
  return trimmed;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function todayUtc(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000,
  );
}

export const MAX_LOAN_DAYS = 30;

export function assertLoanDates(startDate: string, endDate: string, now = Date.now()) {
  if (!isIsoDate(startDate) || !isIsoDate(endDate)) {
    throw new ConvexError({ code: "INVALID", message: "Dates must be YYYY-MM-DD." });
  }
  if (startDate < todayUtc(now)) {
    throw new ConvexError({ code: "INVALID", message: "Start date can't be in the past." });
  }
  if (endDate < startDate) {
    throw new ConvexError({ code: "INVALID", message: "End date must be on or after the start date." });
  }
  if (daysBetween(startDate, endDate) + 1 > MAX_LOAN_DAYS) {
    throw new ConvexError({ code: "INVALID", message: `Loans can last at most ${MAX_LOAN_DAYS} days.` });
  }
}
