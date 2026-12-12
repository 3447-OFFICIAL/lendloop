import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const role = v.union(v.literal("admin"), v.literal("user"));

export const category = v.union(
  v.literal("power_tools"),
  v.literal("hand_tools"),
  v.literal("garden"),
  v.literal("kitchen"),
  v.literal("camping"),
  v.literal("cleaning"),
  v.literal("other"),
);

export const condition = v.union(
  v.literal("new"),
  v.literal("good"),
  v.literal("fair"),
  v.literal("worn"),
);

// requested -> approved | declined | cancelled; approved -> returned
export const loanStatus = v.union(
  v.literal("requested"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("cancelled"),
  v.literal("returned"),
);

export const loanEventType = v.union(
  v.literal("loan.requested"),
  v.literal("loan.approved"),
  v.literal("loan.declined"),
  v.literal("loan.cancelled"),
  v.literal("loan.returned"),
);

export const automationKind = v.union(
  v.literal("request_notification"),
  v.literal("overdue_reminder"),
);

export const automationStatus = v.union(
  v.literal("sending"),
  v.literal("sent"),
  v.literal("failed"),
);

export default defineSchema({
  users: defineTable({
    tokenIdentifier: v.string(),
    name: v.string(),
    email: v.optional(v.string()),
    role,
    trustedLender: v.boolean(),
  }).index("by_token", ["tokenIdentifier"]),

  tools: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category,
    condition,
    description: v.string(),
    onLoan: v.boolean(),
    removed: v.boolean(),
  })
    .index("by_owner", ["ownerId", "removed"])
    .index("by_removed_category", ["removed", "category"]),

  loans: defineTable({
    toolId: v.id("tools"),
    ownerId: v.id("users"),
    borrowerId: v.id("users"),
    startDate: v.string(), // YYYY-MM-DD
    endDate: v.string(), // YYYY-MM-DD, inclusive
    status: loanStatus,
    decidedAt: v.optional(v.number()),
    returnedAt: v.optional(v.number()),
    // Who cancelled: the borrower withdrew, or the listing was removed.
    cancelledBy: v.optional(v.union(v.literal("borrower"), v.literal("listing_removed"))),
  })
    .index("by_borrower", ["borrowerId"])
    .index("by_owner", ["ownerId"])
    .index("by_tool_status", ["toolId", "status"])
    .index("by_status_end", ["status", "endDate"]),

  // Outbox for Convex -> n8n webhook deliveries. One row per loan event,
  // retried with backoff until n8n answers 2xx or attempts run out.
  outbox: defineTable({
    eventId: v.string(),
    loanId: v.id("loans"),
    type: loanEventType,
    attempts: v.number(),
    state: v.union(v.literal("pending"), v.literal("delivered"), v.literal("failed")),
    lastError: v.optional(v.string()),
  }).index("by_event", ["eventId"]),

  // Write-backs from n8n. idempotencyKey is unique per notification
  // (notify:<eventId>) or per reminder (reminder:<loanId>:<date>).
  automationEvents: defineTable({
    idempotencyKey: v.string(),
    loanId: v.id("loans"),
    kind: automationKind,
    status: automationStatus,
    detail: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_key", ["idempotencyKey"])
    .index("by_loan", ["loanId"]),

  // Failed n8n executions reported by the error workflow, plus webhook
  // deliveries that ran out of retries. Shown to admins.
  automationErrors: defineTable({
    source: v.string(),
    message: v.string(),
    reference: v.optional(v.string()),
  }),
});
