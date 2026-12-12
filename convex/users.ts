import { ConvexError, v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { getCurrentUser } from "./lib/auth";
import { role } from "./schema";

/**
 * Called by the client right after sign-in. Creates or refreshes the user's
 * record from the verified JWT claims. Role and trusted flag are never taken
 * from the client.
 */
export const store = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError({ code: "UNAUTHENTICATED", message: "Sign in first." });
    const name = (identity.name ?? identity.nickname ?? identity.email ?? "Neighbor").slice(0, 80);
    const existing = await ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
      .unique();
    if (existing) {
      if (existing.name !== name || existing.email !== identity.email) {
        await ctx.db.patch(existing._id, { name, email: identity.email });
      }
      return existing._id;
    }
    return await ctx.db.insert("users", {
      tokenIdentifier: identity.tokenIdentifier,
      name,
      email: identity.email,
      role: "user",
      trustedLender: false,
    });
  },
});

/** What the UI needs to know about the signed-in user. No email echoed back. */
export const me = query({
  args: {},
  handler: async (ctx) => {
    const user = await getCurrentUser(ctx);
    if (!user) return null;
    return { _id: user._id, name: user.name, role: user.role, trustedLender: user.trustedLender };
  },
});

/**
 * Role changes are internal only: run from the Convex dashboard or CLI
 *   npx convex run users:setRole '{"email":"you@example.com","role":"admin"}'
 * so no client can promote itself.
 */
export const setRole = internalMutation({
  args: { email: v.string(), role },
  handler: async (ctx, { email, role }) => {
    const users = await ctx.db.query("users").collect();
    const matches = users.filter((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (matches.length !== 1) throw new Error(`Expected one user with that email, found ${matches.length}.`);
    await ctx.db.patch(matches[0]._id, { role });
    return matches[0]._id;
  },
});
