import { ConvexError, v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { latestActivity } from "./lib/activity";
import { forbid, requireUser } from "./lib/auth";
import { enqueueLoanEvent } from "./lib/events";
import { assertLoanDates, todayUtc } from "./lib/validate";

function notFound(): never {
  throw new ConvexError({ code: "NOT_FOUND", message: "Request not found." });
}

function conflict(message: string): never {
  throw new ConvexError({ code: "CONFLICT", message });
}

export const request = mutation({
  args: { toolId: v.id("tools"), startDate: v.string(), endDate: v.string() },
  handler: async (ctx, { toolId, startDate, endDate }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool || tool.removed) throw new ConvexError({ code: "NOT_FOUND", message: "Tool not found." });
    if (tool.ownerId === me._id) forbid("You can't borrow your own tool.");
    assertLoanDates(startDate, endDate);

    for (const status of ["requested", "approved"] as const) {
      const open = await ctx.db
        .query("loans")
        .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", status))
        .collect();
      if (open.some((l) => l.borrowerId === me._id)) {
        conflict("You already have an open request for this tool.");
      }
    }

    const loanId = await ctx.db.insert("loans", {
      toolId,
      ownerId: tool.ownerId,
      borrowerId: me._id,
      startDate,
      endDate,
      status: "requested",
    });
    await enqueueLoanEvent(ctx, loanId, "loan.requested");
    return loanId;
  },
});

/** Only the tool's owner may decide on a request. */
async function loadForOwner(ctx: Parameters<typeof requireUser>[0], loanId: Doc<"loans">["_id"]) {
  const me = await requireUser(ctx);
  const loan = await ctx.db.get(loanId);
  if (!loan) notFound();
  if (loan.ownerId !== me._id) forbid("Only the tool's owner can do that.");
  return loan;
}

export const approve = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const loan = await loadForOwner(ctx, loanId);
    if (loan.status !== "requested") conflict("This request is no longer pending.");
    const tool = await ctx.db.get(loan.toolId);
    if (!tool || tool.removed) conflict("This tool was removed.");
    if (tool.onLoan) conflict("This tool is already on loan. Mark it returned first.");
    await ctx.db.patch(loanId, { status: "approved", decidedAt: Date.now() });
    await ctx.db.patch(tool._id, { onLoan: true });
    await enqueueLoanEvent(ctx, loanId, "loan.approved");
  },
});

export const decline = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const loan = await loadForOwner(ctx, loanId);
    if (loan.status !== "requested") conflict("This request is no longer pending.");
    await ctx.db.patch(loanId, { status: "declined", decidedAt: Date.now() });
    await enqueueLoanEvent(ctx, loanId, "loan.declined");
  },
});

export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const loan = await loadForOwner(ctx, loanId);
    if (loan.status !== "approved") conflict("Only an active loan can be marked returned.");
    await ctx.db.patch(loanId, { status: "returned", returnedAt: Date.now() });
    await ctx.db.patch(loan.toolId, { onLoan: false });
    await enqueueLoanEvent(ctx, loanId, "loan.returned");
  },
});

/** Borrowers can withdraw their own pending request. */
export const cancel = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await ctx.db.get(loanId);
    if (!loan) notFound();
    if (loan.borrowerId !== me._id) forbid("You can only cancel your own requests.");
    if (loan.status !== "requested") conflict("Only a pending request can be cancelled.");
    await ctx.db.patch(loanId, { status: "cancelled", cancelledBy: "borrower", decidedAt: Date.now() });
    await enqueueLoanEvent(ctx, loanId, "loan.cancelled");
  },
});

export async function describeLoan(ctx: QueryCtx, loan: Doc<"loans">) {
  const [tool, owner, borrower, activity] = await Promise.all([
    ctx.db.get(loan.toolId),
    ctx.db.get(loan.ownerId),
    ctx.db.get(loan.borrowerId),
    latestActivity(ctx, loan._id),
  ]);
  return {
    _id: loan._id,
    toolName: tool?.name ?? "Removed tool",
    ownerName: owner?.name ?? "Unknown",
    borrowerName: borrower?.name ?? "Unknown",
    startDate: loan.startDate,
    endDate: loan.endDate,
    status: loan.status,
    overdue: loan.status === "approved" && loan.endDate < todayUtc(),
    activity,
  };
}

export const myRequests = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", me._id))
      .order("desc")
      .take(100);
    return await Promise.all(loans.map((l) => describeLoan(ctx, l)));
  },
});

export const incoming = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_owner", (q) => q.eq("ownerId", me._id))
      .order("desc")
      .take(100);
    return await Promise.all(loans.map((l) => describeLoan(ctx, l)));
  },
});
