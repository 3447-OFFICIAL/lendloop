import { v } from "convex/values";
import { env, internalAction, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, sign } from "./lib/hmac";

export const MAX_ATTEMPTS = 6;
// The path is part of what gets signed; n8n checks the same constant.
export const LOAN_EVENT_SIGNING_PATH = "/loan-event";

/** Backoff between webhook attempts: 10s, 20s, 40s, 80s, 160s. */
export function retryDelayMs(attempt: number) {
  return 10_000 * 2 ** (attempt - 1);
}

/**
 * Build the smallest payload that lets n8n notify the right person: who to
 * tell (name + email), what happened, which tool and dates. No descriptions,
 * no other party's email, no internal ids beyond the loan and event ids.
 */
export const payloadFor = internalQuery({
  args: { eventId: v.string() },
  handler: async (ctx, { eventId }) => {
    const event = await ctx.db
      .query("outbox")
      .withIndex("by_event", (q) => q.eq("eventId", eventId))
      .unique();
    if (!event || event.state !== "pending") return null;
    const loan = await ctx.db.get(event.loanId);
    if (!loan) return null;
    const tool = await ctx.db.get(loan.toolId);

    const notifyOwner =
      event.type === "loan.requested" ||
      (event.type === "loan.cancelled" && loan.cancelledBy === "borrower");
    const recipient = await ctx.db.get(notifyOwner ? loan.ownerId : loan.borrowerId);
    if (!recipient) return null;

    return {
      eventId: event.eventId,
      type: event.type,
      loan: { id: loan._id, status: loan.status, startDate: loan.startDate, endDate: loan.endDate },
      tool: { name: tool?.name ?? "a tool" },
      recipient: {
        role: notifyOwner ? "owner" : "borrower",
        name: recipient.name,
        email: recipient.email ?? null,
      },
    };
  },
});

export const recordAttempt = internalMutation({
  args: { eventId: v.string(), ok: v.boolean(), error: v.optional(v.string()), retryable: v.boolean() },
  handler: async (ctx, { eventId, ok, error, retryable }) => {
    const event = await ctx.db
      .query("outbox")
      .withIndex("by_event", (q) => q.eq("eventId", eventId))
      .unique();
    if (!event || event.state !== "pending") return;
    const attempts = event.attempts + 1;
    if (ok) {
      await ctx.db.patch(event._id, { attempts, state: "delivered", lastError: undefined });
      return;
    }
    const lastError = (error ?? "unknown error").slice(0, 500);
    if (retryable && attempts < MAX_ATTEMPTS) {
      await ctx.db.patch(event._id, { attempts, lastError });
      await ctx.scheduler.runAfter(retryDelayMs(attempts), internal.notifications.deliver, { eventId });
      return;
    }
    // Out of retries (or not retryable): make the failure visible to admins.
    await ctx.db.patch(event._id, { attempts, state: "failed", lastError });
    await ctx.db.insert("automationErrors", {
      source: "convex:loan-event-webhook",
      message: `Delivery of ${event.type} failed after ${attempts} attempt(s): ${lastError}`,
      reference: eventId,
    });
  },
});

export const deliver = internalAction({
  args: { eventId: v.string() },
  handler: async (ctx, { eventId }) => {
    const url = env.N8N_LOAN_EVENT_WEBHOOK_URL;
    const secret = env.LENDLOOP_OUTBOUND_SECRET;
    if (!url || !secret) {
      await ctx.runMutation(internal.notifications.recordAttempt, {
        eventId,
        ok: false,
        retryable: false,
        error: "n8n webhook URL or outbound secret is not configured",
      });
      return;
    }
    const payload = await ctx.runQuery(internal.notifications.payloadFor, { eventId });
    if (!payload) return;

    const body = JSON.stringify(payload);
    const { timestamp, signature } = await sign(secret, "POST", LOAN_EVENT_SIGNING_PATH, body);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          [TIMESTAMP_HEADER]: timestamp,
          [SIGNATURE_HEADER]: signature,
        },
        body,
        signal: AbortSignal.timeout(15_000),
      });
      // 4xx other than 408/429 means n8n rejected the request; retrying won't help.
      const retryable = res.status >= 500 || res.status === 408 || res.status === 429;
      await ctx.runMutation(internal.notifications.recordAttempt, {
        eventId,
        ok: res.ok,
        retryable,
        error: res.ok ? undefined : `n8n answered HTTP ${res.status}`,
      });
    } catch (err) {
      await ctx.runMutation(internal.notifications.recordAttempt, {
        eventId,
        ok: false,
        retryable: true,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },
});
