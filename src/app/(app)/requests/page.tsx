"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../../../../convex/_generated/api";
import { LoanList } from "@/components/LoanList";
import { ErrorText, buttonQuiet } from "@/components/ui";
import { errorMessage } from "@/lib/format";

export default function RequestsPage() {
  const loans = useQuery(api.loans.myRequests);
  const cancel = useMutation(api.loans.cancel);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">My requests</h1>
      <ErrorText message={error} />
      <LoanList
        loans={loans}
        empty="You haven't asked to borrow anything yet."
        showBorrower={false}
        actions={(l) =>
          l.status === "requested" ? (
            <button
              className={buttonQuiet}
              onClick={async () => {
                setError(null);
                try {
                  await cancel({ loanId: l._id });
                } catch (e) {
                  setError(errorMessage(e));
                }
              }}
            >
              Cancel request
            </button>
          ) : null
        }
      />
    </div>
  );
}
