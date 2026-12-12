import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { internal } from "../_generated/api";

export type LoanEventType =
  | "loan.requested"
  | "loan.approved"
  | "loan.declined"
  | "loan.cancelled"
  | "loan.returned";

/**
 * Queue a webhook for n8n in the same transaction as the state change, so an
 * event is sent if and only if the change committed. A loan reaches each
 * status at most once, so "<loanId>:<type>" is a natural, stable event id that
 * n8n also uses as its idempotency key.
 */
export async function enqueueLoanEvent(ctx: MutationCtx, loanId: Id<"loans">, type: LoanEventType) {
  const eventId = `${loanId}:${type}`;
  const existing = await ctx.db
    .query("outbox")
    .withIndex("by_event", (q) => q.eq("eventId", eventId))
    .unique();
  if (existing) return;
  await ctx.db.insert("outbox", { eventId, loanId, type, attempts: 0, state: "pending" });
  await ctx.scheduler.runAfter(0, internal.notifications.deliver, { eventId });
}
