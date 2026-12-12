"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { LoanList } from "@/components/LoanList";
import { ErrorText, button, buttonQuiet } from "@/components/ui";
import { errorMessage } from "@/lib/format";

export default function IncomingPage() {
  const loans = useQuery(api.loans.incoming);
  const approve = useMutation(api.loans.approve);
  const decline = useMutation(api.loans.decline);
  const markReturned = useMutation(api.loans.markReturned);
  const [error, setError] = useState<string | null>(null);

  const run = (fn: (a: { loanId: Id<"loans"> }) => Promise<unknown>, loanId: Id<"loans">) => async () => {
    setError(null);
    try {
      await fn({ loanId });
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Incoming requests</h1>
      <ErrorText message={error} />
      <LoanList
        loans={loans}
        empty="Nobody has asked to borrow your tools yet."
        showOwner={false}
        actions={(l) =>
          l.status === "requested" ? (
            <>
              <button className={button} onClick={run(approve, l._id)}>
                Approve
              </button>
              <button className={buttonQuiet} onClick={run(decline, l._id)}>
                Decline
              </button>
            </>
          ) : l.status === "approved" ? (
            <button className={buttonQuiet} onClick={run(markReturned, l._id)}>
              Mark returned
            </button>
          ) : null
        }
      />
    </div>
  );
}
