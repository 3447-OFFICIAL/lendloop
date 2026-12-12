"use client";

import { SignInButton } from "@clerk/nextjs";
import { Authenticated, Unauthenticated, useQuery } from "convex/react";
import Link from "next/link";
import { api } from "../../convex/_generated/api";
import { Empty, button } from "@/components/ui";
import { categoryLabel } from "@/lib/format";

export default function Home() {
  // Public query: only name and category of tools available right now.
  const tools = useQuery(api.tools.listPublic);
  return (
    <main className="mx-auto max-w-3xl space-y-8 px-4 py-12">
      <section className="space-y-3">
        <h1 className="text-3xl font-semibold">LendLoop</h1>
        <p className="text-lg text-neutral-600">Borrow what you need. Lend what you don&apos;t.</p>
        <Unauthenticated>
          <SignInButton mode="modal">
            <button className={button}>Sign in to lend or borrow</button>
          </SignInButton>
        </Unauthenticated>
        <Authenticated>
          <Link href="/tools" className={button}>
            Go to the tool board
          </Link>
        </Authenticated>
      </section>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Available now</h2>
        {tools === undefined ? (
          <p className="text-sm text-neutral-500">Loading…</p>
        ) : tools.length === 0 ? (
          <Empty>No tools listed yet.</Empty>
        ) : (
          <ul className="divide-y divide-neutral-200 rounded border border-neutral-200">
            {tools.map((t, i) => (
              <li key={`${t.name}-${i}`} className="flex justify-between p-3 text-sm">
                <span>{t.name}</span>
                <span className="text-neutral-500">{categoryLabel(t.category)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
