"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../../../../convex/_generated/api";
import { LoanList } from "@/components/LoanList";
import { Empty, ErrorText, buttonQuiet } from "@/components/ui";
import { errorMessage, timeAgo } from "@/lib/format";

export default function AdminPage() {
  const me = useQuery(api.users.me);
  if (me === undefined) return <p className="text-sm text-neutral-500">Loading…</p>;
  if (me?.role !== "admin") return <Empty>This page is for admins.</Empty>;
  return <AdminView />;
}

function AdminView() {
  const loans = useQuery(api.admin.allLoans);
  const users = useQuery(api.admin.users);
  const errors = useQuery(api.admin.automationErrors);
  const setTrusted = useMutation(api.admin.setTrustedLender);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <h1 className="text-xl font-semibold">All loans</h1>
        <LoanList loans={loans} empty="No loans yet." />
      </section>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Lenders</h2>
        <ErrorText message={error} />
        {users === undefined ? (
          <p className="text-sm text-neutral-500">Loading…</p>
        ) : (
          <ul className="divide-y divide-neutral-200 rounded border border-neutral-200">
            {users.map((u) => (
              <li key={u._id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                <span>
                  {u.name} <span className="text-neutral-500">{u.email}</span>
                  {u.role === "admin" && <span className="ml-2 text-xs text-neutral-500">admin</span>}
                </span>
                <button
                  className={buttonQuiet}
                  onClick={async () => {
                    setError(null);
                    try {
                      await setTrusted({ userId: u._id, trusted: !u.trustedLender });
                    } catch (e) {
                      setError(errorMessage(e));
                    }
                  }}
                >
                  {u.trustedLender ? "Remove Trusted Lender" : "Mark Trusted Lender"}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Automation errors</h2>
        {errors === undefined ? (
          <p className="text-sm text-neutral-500">Loading…</p>
        ) : errors.length === 0 ? (
          <Empty>No automation errors.</Empty>
        ) : (
          <ul className="divide-y divide-neutral-200 rounded border border-neutral-200 text-sm">
            {errors.map((e) => (
              <li key={e._id} className="p-3">
                <p className="font-mono text-xs text-neutral-500">
                  {e.source} · {timeAgo(e.at)}
                </p>
                <p>{e.message}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
