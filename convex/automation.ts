import { ConvexError, v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { daysBetween, isIsoDate } from "./lib/validate";
import { automationKind } from "./schema";

// A claim stuck in "sending" (n8n crashed mid-run) can be retaken after this.
export const STALE_CLAIM_MS = 15 * 60 * 1000;

/** Overdue = approved (on loan) and the inclusive end date is before today. */
export const overdueLoans = internalQuery({
  args: { today: v.string() },
  handler: async (ctx, { today }) => {
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_status_end", (q) => q.eq("status", "approved").lt("endDate", today))
      .take(200);
    return await Promise.all(
      loans.map(async (loan) => {
        const [tool, borrower] = await Promise.all([ctx.db.get(loan.toolId), ctx.db.get(loan.borrowerId)]);
        return {
          loanId: loan._id,
          toolName: tool?.name ?? "a tool",
          endDate: loan.endDate,
          daysOverdue: daysBetween(loan.endDate, today),
          borrower: { name: borrower?.name ?? "Neighbor", email: borrower?.email ?? null },
        };
      }),
    );
  },
});

function checkKey(kind: "request_notification" | "overdue_reminder", key: string, loanId: string) {
  const ok =
    kind === "request_notification"
      ? key.startsWith(`notify:${loanId}:loan.`)
      : key.startsWith(`reminder:${loanId}:`) && isIsoDate(key.slice(`reminder:${loanId}:`.length));
  if (!ok || key.length > 200) {
    throw new ConvexError({ code: "INVALID", message: "idempotencyKey does not match kind and loan." });
  }
}

/**
 * n8n claims a notification or reminder before sending it. Retries and
 * duplicate runs get claimed=false, so nobody is notified twice. A failed or
 * stale claim can be retaken so a crashed run does not block forever.
 */
export const claim = internalMutation({
  args: { idempotencyKey: v.string(), loanId: v.string(), kind: automationKind },
  handler: async (ctx, { idempotencyKey, loanId, kind }) => {
    const id = ctx.db.normalizeId("loans", loanId);
    const loan = id ? await ctx.db.get(id) : null;
    if (!id || !loan) throw new ConvexError({ code: "NOT_FOUND", message: "Loan not found." });
    checkKey(kind, idempotencyKey, id);
    if (kind === "overdue_reminder" && loan.status !== "approved") {
      return { claimed: false, reason: "loan is no longer on loan" };
    }
    const now = Date.now();
    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_key", (q) => q.eq("idempotencyKey", idempotencyKey))
      .unique();
    if (!existing) {
      await ctx.db.insert("automationEvents", {
        idempotencyKey,
        loanId: id,
        kind,
        status: "sending",
        updatedAt: now,
      });
      return { claimed: true };
    }
    if (existing.status === "sent") return { claimed: false, reason: "already sent" };
    if (existing.status === "sending" && now - existing.updatedAt < STALE_CLAIM_MS) {
      return { claimed: false, reason: "in progress" };
    }
    await ctx.db.patch(existing._id, { status: "sending", updatedAt: now, detail: undefined });
    return { claimed: true };
  },
});

/** n8n writes back the outcome. Completing an already-sent key is a no-op. */
export const complete = internalMutation({
  args: {
    idempotencyKey: v.string(),
    status: v.union(v.literal("sent"), v.literal("failed")),
    detail: v.optional(v.string()),
  },
  handler: async (ctx, { idempotencyKey, status, detail }) => {
    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_key", (q) => q.eq("idempotencyKey", idempotencyKey))
      .unique();
    if (!existing) throw new ConvexError({ code: "NOT_FOUND", message: "Unknown idempotencyKey; claim first." });
    if (existing.status === "sent") return { updated: false };
    await ctx.db.patch(existing._id, {
      status,
      detail: detail?.slice(0, 300),
      updatedAt: Date.now(),
    });
    return { updated: true };
  },
});

export const reportError = internalMutation({
  args: { workflow: v.string(), message: v.string(), reference: v.optional(v.string()) },
  handler: async (ctx, { workflow, message, reference }) => {
    await ctx.db.insert("automationErrors", {
      source: `n8n:${workflow.slice(0, 100)}`,
      message: message.slice(0, 1000),
      reference: reference?.slice(0, 200),
    });
  },
});
