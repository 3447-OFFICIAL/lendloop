/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { sign } from "./lib/hmac";

const modules = import.meta.glob(["./**/*.ts", "./**/*.js", "!./**/*.test.ts", "!./**/*.d.ts"]);

const INBOUND = "test-inbound-secret";
const OUTBOUND = "test-outbound-secret";

// Fake timers everywhere, and every backend drains its scheduled functions
// after each test, so no delivery leaks into a later test.
const backends: ReturnType<typeof convexTest>[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  process.env.CLERK_JWT_ISSUER_DOMAIN = "https://example.clerk.accounts.dev";
  process.env.LENDLOOP_INBOUND_SECRET = INBOUND;
  process.env.LENDLOOP_OUTBOUND_SECRET = OUTBOUND;
  // Only the webhook tests turn delivery on, so no other test makes network calls.
  delete process.env.N8N_LOAN_EVENT_WEBHOOK_URL;
});

function enableWebhook() {
  process.env.N8N_LOAN_EVENT_WEBHOOK_URL = "https://n8n.test/webhook/lendloop/loan-event";
}
afterEach(async () => {
  for (const t of backends.splice(0)) await t.finishAllScheduledFunctions(vi.runAllTimers);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function isoInDays(days: number) {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

async function setup() {
  const t = convexTest(schema, modules);
  backends.push(t);
  const alice = t.withIdentity({ subject: "alice", name: "Alice", email: "alice@example.com" });
  const bob = t.withIdentity({ subject: "bob", name: "Bob", email: "bob@example.com" });
  const admin = t.withIdentity({ subject: "admin", name: "Ada", email: "admin@example.com" });
  await alice.mutation(api.users.store, {});
  await bob.mutation(api.users.store, {});
  await admin.mutation(api.users.store, {});
  await t.mutation(internal.users.setRole, { email: "admin@example.com", role: "admin" });
  const drill = await alice.mutation(api.tools.create, {
    name: "Cordless drill",
    category: "power_tools",
    condition: "good",
    description: "18V, two batteries",
  });
  return { t, alice, bob, admin, drill };
}

describe("public page", () => {
  it("shows only name and category, without signing in", async () => {
    const { t } = await setup();
    const tools = await t.query(api.tools.listPublic, {});
    expect(tools).toEqual([{ name: "Cordless drill", category: "power_tools" }]);
  });

  it("rejects the full board for signed-out visitors", async () => {
    const { t } = await setup();
    await expect(t.query(api.tools.list, {})).rejects.toThrow(/Sign in first/);
  });
});

describe("role-based access in Convex functions", () => {
  it("users can't edit or delete someone else's listing", async () => {
    const { bob, drill } = await setup();
    await expect(
      bob.mutation(api.tools.update, {
        toolId: drill,
        name: "Mine now",
        category: "power_tools",
        condition: "good",
        description: "",
      }),
    ).rejects.toThrow(/own listings/);
    await expect(bob.mutation(api.tools.remove, { toolId: drill })).rejects.toThrow(/own listings/);
  });

  it("admins can remove any listing but not edit it", async () => {
    const { t, admin, drill } = await setup();
    await expect(
      admin.mutation(api.tools.update, {
        toolId: drill,
        name: "Edited",
        category: "power_tools",
        condition: "good",
        description: "",
      }),
    ).rejects.toThrow(/own listings/);
    await admin.mutation(api.tools.remove, { toolId: drill });
    expect(await t.query(api.tools.listPublic, {})).toEqual([]);
  });

  it("only admins see all loans and set the Trusted Lender flag", async () => {
    const { t, alice, admin } = await setup();
    await expect(alice.query(api.admin.allLoans, {})).rejects.toThrow(/Admins only/);
    const users = await admin.query(api.admin.users, {});
    const aliceRow = users.find((u) => u.name === "Alice")!;
    await expect(
      alice.mutation(api.admin.setTrustedLender, { userId: aliceRow._id, trusted: true }),
    ).rejects.toThrow(/Admins only/);
    await admin.mutation(api.admin.setTrustedLender, { userId: aliceRow._id, trusted: true });
    const me = await alice.query(api.users.me, {});
    expect(me?.trustedLender).toBe(true);
    void t;
  });

  it("users can't make themselves admin", async () => {
    const { alice } = await setup();
    await alice.mutation(api.users.store, {});
    expect((await alice.query(api.users.me, {}))?.role).toBe("user");
  });

  it("only the owner decides on a request, and owners can't borrow their own tool", async () => {
    const { alice, bob, admin, drill } = await setup();
    await expect(
      alice.mutation(api.loans.request, { toolId: drill, startDate: isoInDays(1), endDate: isoInDays(3) }),
    ).rejects.toThrow(/own tool/);
    const loanId = await bob.mutation(api.loans.request, {
      toolId: drill,
      startDate: isoInDays(1),
      endDate: isoInDays(3),
    });
    await expect(bob.mutation(api.loans.approve, { loanId })).rejects.toThrow(/owner/);
    await expect(admin.mutation(api.loans.approve, { loanId })).rejects.toThrow(/owner/);
    await expect(alice.mutation(api.loans.cancel, { loanId })).rejects.toThrow(/your own requests/);
  });
});

describe("loan lifecycle", () => {
  it("request, approve, return", async () => {
    const { t, alice, bob, drill } = await setup();
    const loanId = await bob.mutation(api.loans.request, {
      toolId: drill,
      startDate: isoInDays(0),
      endDate: isoInDays(2),
    });
    await expect(
      bob.mutation(api.loans.request, { toolId: drill, startDate: isoInDays(0), endDate: isoInDays(2) }),
    ).rejects.toThrow(/already have an open request/);
    expect((await alice.query(api.loans.incoming, {}))[0].status).toBe("requested");

    await alice.mutation(api.loans.approve, { loanId });
    expect(await t.query(api.tools.listPublic, {})).toEqual([]); // on loan, hidden
    await alice.mutation(api.loans.markReturned, { loanId });
    expect((await bob.query(api.loans.myRequests, {}))[0].status).toBe("returned");

    const outbox = await t.run((ctx) => ctx.db.query("outbox").collect());
    expect(outbox.map((e) => e.type).sort()).toEqual(["loan.approved", "loan.requested", "loan.returned"]);
  });

  it("rejects bad dates", async () => {
    const { bob, drill } = await setup();
    await expect(
      bob.mutation(api.loans.request, { toolId: drill, startDate: isoInDays(-2), endDate: isoInDays(1) }),
    ).rejects.toThrow(/past/);
    await expect(
      bob.mutation(api.loans.request, { toolId: drill, startDate: isoInDays(1), endDate: isoInDays(40) }),
    ).rejects.toThrow(/at most/);
  });
});

describe("Convex -> n8n webhook", () => {
  it("signs the payload, sends only needed fields, and retries failures", async () => {
    enableWebhook();
    const { t, bob, drill } = await setup();
    let calls: { headers: Record<string, string>; body: string }[] = [];
    let fail = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        calls.push({ headers: init.headers as Record<string, string>, body: init.body as string });
        return new Response(null, { status: fail ? 503 : 200 });
      }),
    );
    const loanId = await bob.mutation(api.loans.request, {
      toolId: drill,
      startDate: isoInDays(1),
      endDate: isoInDays(2),
    });
    const mine = () => calls.filter((c) => JSON.parse(c.body).loan.id === loanId);
    vi.runOnlyPendingTimers();
    await t.finishInProgressScheduledFunctions();
    expect(mine()).toHaveLength(1);
    let row = (await t.run((ctx) => ctx.db.query("outbox").collect()))[0];
    expect(row.state).toBe("pending");
    expect(row.attempts).toBe(1);

    fail = false;
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    calls = mine();
    expect(calls).toHaveLength(2);
    row = (await t.run((ctx) => ctx.db.query("outbox").collect()))[0];
    expect(row.state).toBe("delivered");

    const payload = JSON.parse(calls[1].body);
    expect(payload.recipient).toEqual({ role: "owner", name: "Alice", email: "alice@example.com" });
    expect(JSON.stringify(payload)).not.toContain("bob@example.com");
    expect(payload.tool).toEqual({ name: "Cordless drill" });
    const expected = await sign(
      OUTBOUND,
      "POST",
      "/loan-event",
      calls[1].body,
      Number(calls[1].headers["X-LendLoop-Timestamp"]),
    );
    expect(calls[1].headers["X-LendLoop-Signature"]).toBe(expected.signature);
  });

  it("gives up after the last attempt and shows the failure to admins", async () => {
    enableWebhook();
    const { t, bob, admin, drill } = await setup();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 500 })));
    await bob.mutation(api.loans.request, { toolId: drill, startDate: isoInDays(1), endDate: isoInDays(2) });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const row = (await t.run((ctx) => ctx.db.query("outbox").collect()))[0];
    expect(row.state).toBe("failed");
    expect(row.attempts).toBe(6);
    const errors = await admin.query(api.admin.automationErrors, {});
    expect(errors[0].message).toMatch(/failed after 6 attempt/);
  });
});

async function signedFetch(
  t: ReturnType<typeof convexTest>,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  secret = INBOUND,
) {
  const raw = body === undefined ? "" : JSON.stringify(body);
  const { timestamp, signature } = await sign(secret, method, path, raw);
  return await t.fetch(path, {
    method,
    headers: {
      "Content-Type": "application/json",
      "X-LendLoop-Timestamp": timestamp,
      "X-LendLoop-Signature": signature,
    },
    ...(method === "POST" ? { body: raw } : {}),
  });
}

describe("n8n -> Convex endpoints", () => {
  async function overdueLoan() {
    const ctx = await setup();
    const loanId = await ctx.bob.mutation(api.loans.request, {
      toolId: ctx.drill,
      startDate: isoInDays(0),
      endDate: isoInDays(1),
    });
    await ctx.alice.mutation(api.loans.approve, { loanId });
    // Pretend the loan ended two days ago.
    await ctx.t.run((c) => c.db.patch(loanId, { endDate: isoInDays(-2), startDate: isoInDays(-5) }));
    return { ...ctx, loanId };
  }

  it("rejects unsigned and wrongly signed requests", async () => {
    const { t } = await setup();
    expect((await t.fetch("/n8n/overdue-loans", { method: "GET" })).status).toBe(401);
    expect((await signedFetch(t, "GET", "/n8n/overdue-loans", undefined, "wrong")).status).toBe(401);
    // Outbound secret must not work inbound.
    expect((await signedFetch(t, "GET", "/n8n/overdue-loans", undefined, OUTBOUND)).status).toBe(401);
  });

  it("lists overdue loans with only what a reminder needs", async () => {
    const { t, loanId } = await overdueLoan();
    const res = await signedFetch(t, "GET", "/n8n/overdue-loans");
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.loans).toEqual([
      {
        loanId,
        toolName: "Cordless drill",
        endDate: isoInDays(-2),
        daysOverdue: 2,
        borrower: { name: "Bob", email: "bob@example.com" },
      },
    ]);
  });

  it("claims are idempotent so retries never send twice", async () => {
    const { t, bob, loanId } = await overdueLoan();
    const key = `reminder:${loanId}:${isoInDays(0)}`;
    const claim = { idempotencyKey: key, loanId, kind: "overdue_reminder" };
    expect(await (await signedFetch(t, "POST", "/n8n/automation-events/claim", claim)).json()).toEqual({
      claimed: true,
    });
    expect((await (await signedFetch(t, "POST", "/n8n/automation-events/claim", claim)).json()).claimed).toBe(
      false,
    );
    const done = { idempotencyKey: key, status: "sent" };
    expect(await (await signedFetch(t, "POST", "/n8n/automation-events/complete", done)).json()).toEqual({
      updated: true,
    });
    expect(await (await signedFetch(t, "POST", "/n8n/automation-events/complete", done)).json()).toEqual({
      updated: false,
    });
    const rows = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(rows).toHaveLength(1);
    const mine = await bob.query(api.loans.myRequests, {});
    expect(mine[0].activity).toMatchObject({ kind: "overdue_reminder", status: "sent" });
    expect(mine[0].overdue).toBe(true);
  });

  it("a failed send can be claimed again on the next run", async () => {
    const { t, loanId } = await overdueLoan();
    const key = `reminder:${loanId}:${isoInDays(0)}`;
    const claim = { idempotencyKey: key, loanId, kind: "overdue_reminder" };
    await signedFetch(t, "POST", "/n8n/automation-events/claim", claim);
    await signedFetch(t, "POST", "/n8n/automation-events/complete", { idempotencyKey: key, status: "failed" });
    expect((await (await signedFetch(t, "POST", "/n8n/automation-events/claim", claim)).json()).claimed).toBe(true);
  });

  it("rejects keys that don't match the loan", async () => {
    const { t, loanId } = await overdueLoan();
    const res = await signedFetch(t, "POST", "/n8n/automation-events/claim", {
      idempotencyKey: "reminder:someoneelse:2026-01-01",
      loanId,
      kind: "overdue_reminder",
    });
    expect(res.status).toBe(400);
  });

  it("records n8n workflow errors for admins", async () => {
    const { t, admin } = await setup();
    const res = await signedFetch(t, "POST", "/n8n/workflow-errors", {
      workflow: "LendLoop overdue reminders",
      message: "HTTP Request failed",
      reference: "exec-42",
    });
    expect(res.status).toBe(200);
    const errors = await admin.query(api.admin.automationErrors, {});
    expect(errors[0]).toMatchObject({ source: "n8n:LendLoop overdue reminders", reference: "exec-42" });
  });
});

// keep the Id import used for type-only checks
export type _LoanId = Id<"loans">;
