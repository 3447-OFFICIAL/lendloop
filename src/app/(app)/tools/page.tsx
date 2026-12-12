"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Empty, ErrorText, TrustedBadge, button, buttonQuiet, input } from "@/components/ui";
import { CATEGORIES, type Category, categoryLabel, conditionLabel, errorMessage, todayIso } from "@/lib/format";

export default function ToolsPage() {
  const [category, setCategory] = useState<Category | "">("");
  const tools = useQuery(api.tools.list, category ? { category } : {});
  const me = useQuery(api.users.me);
  const remove = useMutation(api.tools.remove);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">All tools</h1>
        <label className="flex items-center gap-2 text-sm">
          Category
          <select
            className="rounded border border-neutral-300 px-2 py-1"
            value={category}
            onChange={(e) => setCategory(e.target.value as Category | "")}
          >
            <option value="">All</option>
            {CATEGORIES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <ErrorText message={error} />
      {tools === undefined ? (
        <p className="text-sm text-neutral-500">Loading…</p>
      ) : tools.length === 0 ? (
        <Empty>No tools in this category yet.</Empty>
      ) : (
        <ul className="space-y-3">
          {tools.map((t) => (
            <li key={t._id} className="space-y-2 rounded border border-neutral-200 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{t.name}</span>
                <span className="text-xs text-neutral-500">
                  {categoryLabel(t.category)} · {conditionLabel(t.condition)}
                </span>
                <span className={`text-xs font-medium ${t.available ? "text-green-700" : "text-neutral-500"}`}>
                  {t.available ? "Available" : "On loan"}
                </span>
              </div>
              {t.description && <p className="text-sm text-neutral-700">{t.description}</p>}
              <p className="flex items-center gap-2 text-xs text-neutral-500">
                Lent by {t.isMine ? "you" : (t.owner?.name ?? "someone")}
                {t.owner?.trustedLender && <TrustedBadge />}
              </p>
              <div className="flex flex-wrap gap-2">
                {!t.isMine && <RequestForm toolId={t._id} />}
                {me?.role === "admin" && (
                  <button
                    className={buttonQuiet}
                    onClick={async () => {
                      setError(null);
                      if (!confirm(`Remove "${t.name}" for everyone?`)) return;
                      try {
                        await remove({ toolId: t._id });
                      } catch (e) {
                        setError(errorMessage(e));
                      }
                    }}
                  >
                    Remove listing
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RequestForm({ toolId }: { toolId: Id<"tools"> }) {
  const request = useMutation(api.loans.request);
  const [open, setOpen] = useState(false);
  const [startDate, setStart] = useState(todayIso());
  const [endDate, setEnd] = useState(todayIso());
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  if (sent) return <p className="text-sm text-green-700">Request sent. Track it under My requests.</p>;
  if (!open)
    return (
      <button className={button} onClick={() => setOpen(true)}>
        Request to borrow
      </button>
    );
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setError(null);
        setBusy(true);
        try {
          await request({ toolId, startDate, endDate });
          setSent(true);
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="text-xs">
        From
        <input className={input} type="date" required min={todayIso()} value={startDate} onChange={(e) => setStart(e.target.value)} />
      </label>
      <label className="text-xs">
        To
        <input className={input} type="date" required min={startDate} value={endDate} onChange={(e) => setEnd(e.target.value)} />
      </label>
      <button className={button} disabled={busy}>
        Send request
      </button>
      <button type="button" className={buttonQuiet} onClick={() => setOpen(false)}>
        Cancel
      </button>
      <ErrorText message={error} />
    </form>
  );
}
