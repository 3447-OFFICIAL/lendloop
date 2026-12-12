"use client";

import { UserButton } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { api } from "../../convex/_generated/api";

const links = [
  ["/tools", "All tools"],
  ["/listings", "My listings"],
  ["/requests", "My requests"],
  ["/incoming", "Incoming requests"],
] as const;

export function Nav() {
  const pathname = usePathname();
  const me = useQuery(api.users.me);
  const all = me?.role === "admin" ? [...links, ["/admin", "Admin"] as const] : links;
  return (
    <header className="border-b border-neutral-200">
      <nav className="mx-auto flex max-w-4xl flex-wrap items-center gap-4 px-4 py-3">
        <Link href="/" className="font-semibold">
          LendLoop
        </Link>
        {all.map(([href, label]) => (
          <Link
            key={href}
            href={href}
            aria-current={pathname === href ? "page" : undefined}
            className={`text-sm ${pathname === href ? "font-semibold" : "text-neutral-600 hover:text-neutral-900"}`}
          >
            {label}
          </Link>
        ))}
        <span className="ml-auto">
          <UserButton />
        </span>
      </nav>
    </header>
  );
}
