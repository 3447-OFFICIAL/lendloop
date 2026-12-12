import { httpRouter } from "convex/server";
import { ConvexError } from "convex/values";
import { env, httpAction, type ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verify } from "./lib/hmac";
import { todayUtc } from "./lib/validate";

const http = httpRouter();
const MAX_BODY_BYTES = 16 * 1024;

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * Every n8n -> Convex endpoint goes through here: size limit, HMAC check over
 * timestamp + method + path + raw body, JSON parse, then a typed handler.
 * Internal functions behind it validate arguments again.
 */
function signed(handler: (ctx: ActionCtx, body: Record<string, unknown>) => Promise<Response>) {
  return httpAction(async (ctx, request) => {
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) return json(413, { error: "body too large" });
    const path = new URL(request.url).pathname;
    const check = await verify(
      env.LENDLOOP_INBOUND_SECRET,
      request.method,
      path,
      raw,
      request.headers.get(TIMESTAMP_HEADER),
      request.headers.get(SIGNATURE_HEADER),
    );
    if (!check.ok) {
      // Don't tell the caller which check failed.
      console.warn(`Rejected ${request.method} ${path}: ${check.reason}`);
      return json(401, { error: "invalid signature" });
    }
    let body: Record<string, unknown> = {};
    if (raw) {
      try {
        const parsed: unknown = JSON.parse(raw);
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
          return json(400, { error: "body must be a JSON object" });
        }
        body = parsed as Record<string, unknown>;
      } catch {
        return json(400, { error: "invalid JSON" });
      }
    }
    try {
      return await handler(ctx, body);
    } catch (err) {
      if (err instanceof ConvexError) {
        const data = err.data as { code?: string; message?: string };
        const status = data.code === "NOT_FOUND" ? 404 : 400;
        return json(status, { error: data.message ?? "bad request" });
      }
      // Argument validation errors from internal functions land here too.
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes("ArgumentValidationError")) return json(400, { error: "invalid arguments" });
      console.error(err);
      return json(500, { error: "internal error" });
    }
  });
}

http.route({
  path: "/n8n/overdue-loans",
  method: "GET",
  handler: signed(async (ctx) => {
    const today = todayUtc();
    const loans = await ctx.runQuery(internal.automation.overdueLoans, { today });
    return json(200, { today, loans });
  }),
});

http.route({
  path: "/n8n/automation-events/claim",
  method: "POST",
  handler: signed(async (ctx, body) => {
    const result = await ctx.runMutation(internal.automation.claim, {
      idempotencyKey: body.idempotencyKey as string,
      loanId: body.loanId as string,
      kind: body.kind as "request_notification" | "overdue_reminder",
    });
    return json(200, result);
  }),
});

http.route({
  path: "/n8n/automation-events/complete",
  method: "POST",
  handler: signed(async (ctx, body) => {
    const result = await ctx.runMutation(internal.automation.complete, {
      idempotencyKey: body.idempotencyKey as string,
      status: body.status as "sent" | "failed",
      ...(typeof body.detail === "string" ? { detail: body.detail } : {}),
    });
    return json(200, result);
  }),
});

http.route({
  path: "/n8n/workflow-errors",
  method: "POST",
  handler: signed(async (ctx, body) => {
    await ctx.runMutation(internal.automation.reportError, {
      workflow: String(body.workflow ?? "unknown"),
      message: String(body.message ?? "unknown error"),
      ...(typeof body.reference === "string" ? { reference: body.reference } : {}),
    });
    return json(200, { recorded: true });
  }),
});

export default http;
