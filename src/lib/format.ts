export const CATEGORIES = [
  ["power_tools", "Power tools"],
  ["hand_tools", "Hand tools"],
  ["garden", "Garden"],
  ["kitchen", "Kitchen"],
  ["camping", "Camping"],
  ["cleaning", "Cleaning"],
  ["other", "Other"],
] as const;

export type Category = (typeof CATEGORIES)[number][0];

export const CONDITIONS = [
  ["new", "New"],
  ["good", "Good"],
  ["fair", "Fair"],
  ["worn", "Worn"],
] as const;

export type Condition = (typeof CONDITIONS)[number][0];

export function categoryLabel(c: string) {
  return CATEGORIES.find(([k]) => k === c)?.[1] ?? c;
}

export function conditionLabel(c: string) {
  return CONDITIONS.find(([k]) => k === c)?.[1] ?? c;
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

export function activityLine(a: { kind: string; status: string; at: number } | null) {
  if (!a) return null;
  const what = a.kind === "overdue_reminder" ? "Reminder" : "Notification";
  const verb = a.status === "sent" ? "sent" : a.status === "failed" ? "failed" : "sending";
  return `${what} ${verb} ${timeAgo(a.at)}`;
}

/** Pulls the user-facing message out of a ConvexError, without leaking internals. */
export function errorMessage(err: unknown) {
  const data = (err as { data?: unknown })?.data;
  if (data && typeof data === "object" && "message" in data) return String((data as { message: unknown }).message);
  if (typeof data === "string") return data;
  return "Something went wrong. Please try again.";
}

export function todayIso() {
  return new Date().toISOString().slice(0, 10);
}
