"use client";

import { RedirectToSignIn } from "@clerk/nextjs";
import { AuthLoading, Authenticated, Unauthenticated } from "convex/react";
import { EnsureUser } from "@/components/EnsureUser";
import { Nav } from "@/components/Nav";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <AuthLoading>
        <p className="p-6 text-sm text-neutral-500">Loading…</p>
      </AuthLoading>
      <Unauthenticated>
        <RedirectToSignIn />
      </Unauthenticated>
      <Authenticated>
        <Nav />
        <main className="mx-auto max-w-4xl space-y-6 px-4 py-8">
          <EnsureUser>{children}</EnsureUser>
        </main>
      </Authenticated>
    </>
  );
}
