import type { ReactNode } from "react";

export function StatusBadge({ status, overdue }: { status: string; overdue?: boolean }) {
  const tone = overdue
    ? "bg-red-100 text-red-800"
    : status === "approved"
      ? "bg-green-100 text-green-800"
      : status === "requested"
        ? "bg-amber-100 text-amber-800"
        : "bg-neutral-100 text-neutral-700";
  return (
    <span className={`rounded px-2 py-0.5 text-xs font-medium ${tone}`}>
      {overdue ? "overdue" : status === "approved" ? "on loan" : status}
    </span>
  );
}

export function TrustedBadge() {
  return <span className="rounded bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-800">Trusted Lender</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded border border-dashed border-neutral-300 p-6 text-center text-sm text-neutral-500">{children}</p>;
}

export function ErrorText({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="text-sm text-red-700">
      {message}
    </p>
  );
}

export const button =
  "rounded bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-50";
export const buttonQuiet =
  "rounded border border-neutral-300 px-3 py-1.5 text-sm font-medium hover:bg-neutral-100 disabled:opacity-50";
export const input = "w-full rounded border border-neutral-300 px-2 py-1.5 text-sm";
