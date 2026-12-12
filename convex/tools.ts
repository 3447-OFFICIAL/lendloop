import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { forbid, isOwner, requireUser } from "./lib/auth";
import { enqueueLoanEvent } from "./lib/events";
import { cleanText } from "./lib/validate";
import { category, condition } from "./schema";
import { ConvexError } from "convex/values";

/**
 * Public, unauthenticated list for the landing page. Data minimization: only
 * name and category of tools that are available right now. No ids, no owners.
 */
export const listPublic = query({
  args: {},
  handler: async (ctx) => {
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_removed_category", (q) => q.eq("removed", false))
      .take(200);
    return tools.filter((t) => !t.onLoan).map((t) => ({ name: t.name, category: t.category }));
  },
});

/** Signed-in board: every active tool with availability, filterable by category. */
export const list = query({
  args: { category: v.optional(category) },
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_removed_category", (q) =>
        args.category ? q.eq("removed", false).eq("category", args.category) : q.eq("removed", false),
      )
      .take(500);
    return await Promise.all(
      tools.map(async (t) => {
        const owner = await ctx.db.get(t.ownerId);
        return {
          _id: t._id,
          name: t.name,
          category: t.category,
          condition: t.condition,
          description: t.description,
          available: !t.onLoan,
          owner: owner ? { name: owner.name, trustedLender: owner.trustedLender } : null,
          isMine: t.ownerId === me._id,
        };
      }),
    );
  },
});

export const myListings = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", me._id).eq("removed", false))
      .collect();
    return await Promise.all(
      tools.map(async (t) => {
        const pending = await ctx.db
          .query("loans")
          .withIndex("by_tool_status", (q) => q.eq("toolId", t._id).eq("status", "requested"))
          .collect();
        return {
          _id: t._id,
          name: t.name,
          category: t.category,
          condition: t.condition,
          description: t.description,
          available: !t.onLoan,
          pendingRequests: pending.length,
        };
      }),
    );
  },
});

const toolFields = {
  name: v.string(),
  category,
  condition,
  description: v.string(),
};

export const create = mutation({
  args: toolFields,
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    return await ctx.db.insert("tools", {
      ownerId: me._id,
      name: cleanText(args.name, "Name", 80),
      category: args.category,
      condition: args.condition,
      description: cleanText(args.description, "Description", 500, 0),
      onLoan: false,
      removed: false,
    });
  },
});

/** Owners edit their own listings. Admins can remove but not edit others' listings. */
export const update = mutation({
  args: { toolId: v.id("tools"), ...toolFields },
  handler: async (ctx, { toolId, ...args }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool || tool.removed) throw new ConvexError({ code: "NOT_FOUND", message: "Tool not found." });
    if (!isOwner(me, tool.ownerId)) forbid("You can only edit your own listings.");
    await ctx.db.patch(toolId, {
      name: cleanText(args.name, "Name", 80),
      category: args.category,
      condition: args.condition,
      description: cleanText(args.description, "Description", 500, 0),
    });
  },
});

/** Owner deletes their own listing; admin can remove any listing. */
export const remove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool || tool.removed) throw new ConvexError({ code: "NOT_FOUND", message: "Tool not found." });
    if (!isOwner(me, tool.ownerId) && me.role !== "admin") {
      forbid("You can only remove your own listings.");
    }
    if (tool.onLoan) {
      throw new ConvexError({ code: "CONFLICT", message: "This tool is on loan. Mark it returned first." });
    }
    // Soft delete keeps loan history intact; pending requests are cancelled
    // and each borrower is notified through the normal event flow.
    await ctx.db.patch(toolId, { removed: true });
    const pending = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "requested"))
      .collect();
    for (const loan of pending) {
      await ctx.db.patch(loan._id, { status: "cancelled", cancelledBy: "listing_removed", decidedAt: Date.now() });
      await enqueueLoanEvent(ctx, loan._id, "loan.cancelled");
    }
  },
});
