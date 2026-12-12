"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { api } from "../../../../convex/_generated/api";
import { Empty, ErrorText, button, buttonQuiet, input } from "@/components/ui";
import {
  CATEGORIES,
  CONDITIONS,
  type Category,
  type Condition,
  categoryLabel,
  conditionLabel,
  errorMessage,
} from "@/lib/format";

type Listing = FunctionReturnType<typeof api.tools.myListings>[number];
type Fields = { name: string; category: Category; condition: Condition; description: string };
const blank: Fields = { name: "", category: "power_tools", condition: "good", description: "" };

export default function ListingsPage() {
  const listings = useQuery(api.tools.myListings);
  const create = useMutation(api.tools.create);
  const [adding, setAdding] = useState(false);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">My listings</h1>
        {!adding && (
          <button className={button} onClick={() => setAdding(true)}>
            List a tool
          </button>
        )}
      </div>
      {adding && (
        <ToolForm
          initial={blank}
          submitLabel="List tool"
          onSubmit={async (f) => {
            await create(f);
            setAdding(false);
          }}
          onCancel={() => setAdding(false)}
        />
      )}
      {listings === undefined ? (
        <p className="text-sm text-neutral-500">Loading…</p>
      ) : listings.length === 0 ? (
        <Empty>You haven&apos;t listed anything yet.</Empty>
      ) : (
        <ul className="space-y-3">
          {listings.map((t) => (
            <ListingRow key={t._id} tool={t} />
          ))}
        </ul>
      )}
    </div>
  );
}

function ListingRow({ tool }: { tool: Listing }) {
  const update = useMutation(api.tools.update);
  const remove = useMutation(api.tools.remove);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (editing) {
    return (
      <li>
        <ToolForm
          initial={{ name: tool.name, category: tool.category, condition: tool.condition, description: tool.description }}
          submitLabel="Save changes"
          onSubmit={async (f) => {
            await update({ toolId: tool._id, ...f });
            setEditing(false);
          }}
          onCancel={() => setEditing(false)}
        />
      </li>
    );
  }
  return (
    <li className="space-y-2 rounded border border-neutral-200 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{tool.name}</span>
        <span className="text-xs text-neutral-500">
          {categoryLabel(tool.category)} · {conditionLabel(tool.condition)}
        </span>
        <span className="text-xs text-neutral-600">{tool.available ? "Available" : "On loan"}</span>
        {tool.pendingRequests > 0 && (
          <span className="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-800">
            {tool.pendingRequests} pending request{tool.pendingRequests === 1 ? "" : "s"}
          </span>
        )}
      </div>
      {tool.description && <p className="text-sm text-neutral-700">{tool.description}</p>}
      <ErrorText message={error} />
      <div className="flex gap-2">
        <button className={buttonQuiet} onClick={() => setEditing(true)}>
          Edit
        </button>
        <button
          className={buttonQuiet}
          onClick={async () => {
            setError(null);
            if (!confirm(`Delete "${tool.name}"? Pending requests will be cancelled.`)) return;
            try {
              await remove({ toolId: tool._id });
            } catch (e) {
              setError(errorMessage(e));
            }
          }}
        >
          Delete
        </button>
      </div>
    </li>
  );
}

function ToolForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: Fields;
  submitLabel: string;
  onSubmit: (f: Fields) => Promise<void>;
  onCancel: () => void;
}) {
  const [f, setF] = useState<Fields>(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="space-y-3 rounded border border-neutral-300 p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setError(null);
        setBusy(true);
        try {
          await onSubmit(f);
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="block text-sm">
        Name
        <input className={input} required maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-sm">
          Category
          <select className={input} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value as Category })}>
            {CATEGORIES.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          Condition
          <select className={input} value={f.condition} onChange={(e) => setF({ ...f, condition: e.target.value as Condition })}>
            {CONDITIONS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="block text-sm">
        Description
        <textarea
          className={input}
          rows={3}
          maxLength={500}
          value={f.description}
          onChange={(e) => setF({ ...f, description: e.target.value })}
        />
      </label>
      <ErrorText message={error} />
      <div className="flex gap-2">
        <button className={button} disabled={busy}>
          {submitLabel}
        </button>
        <button type="button" className={buttonQuiet} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
