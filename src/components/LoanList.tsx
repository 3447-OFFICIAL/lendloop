"use client";

import type { FunctionReturnType } from "convex/server";
import type { ReactNode } from "react";
import type { api } from "../../convex/_generated/api";
import { activityLine } from "@/lib/format";
import { Empty, StatusBadge } from "./ui";

export type LoanRow = FunctionReturnType<typeof api.loans.myRequests>[number];

export function LoanList({
  loans,
  empty,
  showOwner = true,
  showBorrower = true,
  actions,
}: {
  loans: LoanRow[] | undefined;
  empty: string;
  showOwner?: boolean;
  showBorrower?: boolean;
  actions?: (loan: LoanRow) => ReactNode;
}) {
  if (loans === undefined) return <p className="text-sm text-neutral-500">Loading…</p>;
  if (loans.length === 0) return <Empty>{empty}</Empty>;
  return (
    <ul className="divide-y divide-neutral-200 rounded border border-neutral-200">
      {loans.map((l) => {
        const activity = activityLine(l.activity);
        return (
          <li key={l._id} className="flex flex-wrap items-center justify-between gap-3 p-3">
            <div className="space-y-0.5">
              <p className="font-medium">
                {l.toolName} <StatusBadge status={l.status} overdue={l.overdue} />
              </p>
              <p className="text-sm text-neutral-600">
                {l.startDate} to {l.endDate}
                {showOwner && <> · lender {l.ownerName}</>}
                {showBorrower && <> · borrower {l.borrowerName}</>}
              </p>
              {activity && <p className="text-xs text-neutral-500">{activity}</p>}
            </div>
            {actions && <div className="flex gap-2">{actions(l)}</div>}
          </li>
        );
      })}
    </ul>
  );
}
