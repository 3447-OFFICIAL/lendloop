import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

/** Latest automation write-back for a loan, for the "Reminder sent 2 days ago" line. */
export async function latestActivity(ctx: QueryCtx, loanId: Id<"loans">) {
  const events = await ctx.db
    .query("automationEvents")
    .withIndex("by_loan", (q) => q.eq("loanId", loanId))
    .collect();
  if (events.length === 0) return null;
  const latest = events.reduce((a, b) => (b.updatedAt > a.updatedAt ? b : a));
  return { kind: latest.kind, status: latest.status, at: latest.updatedAt };
}
