// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any -- the emulator handles untyped n8n item JSON */
/// <reference types="vite/client" />
// Runs the exported n8n workflows' Code nodes in a small emulator against a
// real convex-test backend, so the signing, idempotency and write-back are
// checked end to end without an n8n server.
import { convexTest } from "convex-test";
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../convex/_generated/api";
import schema from "../convex/schema";
import { buildAll } from "./build.mjs";
import notifyJson from "./workflows/loan-request-notifications.json";
import overdueJson from "./workflows/overdue-reminders.json";
import errorJson from "./workflows/error-handler.json";

const modules = import.meta.glob([
  "../convex/**/*.ts",
  "../convex/**/*.js",
  "!../convex/**/*.test.ts",
  "!../convex/**/*.d.ts",
]);
const nodeRequire = createRequire(import.meta.url);

const INBOUND = "test-inbound-secret";
const OUTBOUND = "test-outbound-secret";
const SITE = "https://lendloop-test.convex.site";

type Item = { json: Record<string, any>; binary?: Buffer; lineage: Record<string, number> };
type Node = { name: string; type: string; parameters: Record<string, any> };
type Workflow = { nodes: Node[]; connections: Record<string, { main: { node: string }[][] }>; settings: any };
type Backend = ReturnType<typeof convexTest>;

const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;

/** Minimal n8n runner: Code, HTTP Request, IF, Webhook, Respond, triggers. */
async function runWorkflow(wf: Workflow, t: Backend, firstItems: Item[], env: Record<string, string>) {
  const outputs: Record<string, Item[]> = {};
  const responses: { code: number; body: unknown }[] = [];
  const byName = new Map(wf.nodes.map((n) => [n.name, n]));
  const trigger = wf.nodes.find((n) => !Object.values(wf.connections).some((c) => c.main.flat().some((l) => l.node === n.name)))!;

  const queue: [string, Item[]][] = [[trigger.name, firstItems]];
  while (queue.length) {
    const [name, input] = queue.shift()!;
    const node = byName.get(name)!;
    const branches = await execute(node, input);
    branches.forEach((items) => (outputs[name] = [...(outputs[name] ?? []), ...items]));
    const next = wf.connections[name]?.main ?? [];
    next.forEach((targets, i) => {
      const items = branches[i] ?? [];
      if (items.length) for (const target of targets) queue.push([target.node, items]);
    });
  }
  return { outputs, responses };

  async function execute(node: Node, input: Item[]): Promise<Item[][]> {
    const tag = (items: Item[], from: Item[]) =>
      items.map((it, i) => ({ ...it, lineage: { ...(from[Math.min(i, from.length - 1)]?.lineage ?? {}), [node.name]: i } }));
    switch (node.type) {
      case "n8n-nodes-base.webhook":
      case "n8n-nodes-base.scheduleTrigger":
      case "n8n-nodes-base.errorTrigger":
        return [tag(input, input)];
      case "n8n-nodes-base.code": {
        const helpers = {
          getBinaryDataBuffer: async (i: number) => {
            if (!input[i]?.binary) throw new Error("no binary");
            return input[i].binary!;
          },
        };
        const ref = (current?: Item) => (other: string) => ({
          first: () => outputs[other][0],
          all: () => outputs[other],
          get item() {
            return outputs[other][current!.lineage[other]];
          },
        });
        const fn = new AsyncFunction("$input", "$", "$env", "$json", "require", node.parameters.jsCode);
        if (node.parameters.mode === "runOnceForEachItem") {
          const out: Item[] = [];
          for (const item of input) {
            const r = await fn.call({ helpers }, { first: () => item, all: () => input }, ref(item), env, item.json, nodeRequire);
            out.push({ json: r.json, lineage: { ...item.lineage, [node.name]: out.length } });
          }
          return [out];
        }
        const r = await fn.call({ helpers }, { first: () => input[0], all: () => input }, ref(input[0]), env, input[0]?.json, nodeRequire);
        return [r.map((x: { json: any }, i: number) => ({ json: x.json, lineage: { ...input[0].lineage, [node.name]: i } }))];
      }
      case "n8n-nodes-base.httpRequest": {
        const out: Item[] = [];
        for (const item of input) {
          const p = node.parameters;
          expect(p.url).toBe("={{ $json.url }}");
          const url = new URL(item.json.url);
          expect(url.origin).toBe(SITE);
          const res = await t.fetch(url.pathname, {
            method: p.method,
            headers: {
              "Content-Type": "application/json",
              "X-LendLoop-Timestamp": item.json.timestamp,
              "X-LendLoop-Signature": item.json.signature,
            },
            ...(p.sendBody ? { body: item.json.body } : {}),
          });
          if (!res.ok) throw new Error(`${node.name}: HTTP ${res.status} ${await res.text()}`);
          out.push({ json: await res.json(), lineage: { ...item.lineage, [node.name]: out.length } });
        }
        return [out];
      }
      case "n8n-nodes-base.if": {
        const expr: string = node.parameters.conditions.conditions[0].leftValue;
        const field = /\$json\.(\w+)/.exec(expr)![1];
        const yes = input.filter((i) => i.json[field] === true);
        const no = input.filter((i) => i.json[field] !== true);
        return [tag(yes, yes), tag(no, no)];
      }
      case "n8n-nodes-base.respondToWebhook":
        responses.push({ code: node.parameters.options.responseCode, body: JSON.parse(node.parameters.responseBody) });
        return [input];
      default:
        throw new Error(`emulator does not support ${node.type}`);
    }
  }
}

const n8nEnv = {
  CONVEX_SITE_URL: SITE,
  LENDLOOP_INBOUND_SECRET: INBOUND,
  LENDLOOP_OUTBOUND_SECRET: OUTBOUND,
};

const backends: Backend[] = [];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  process.env.CLERK_JWT_ISSUER_DOMAIN = "https://example.clerk.accounts.dev";
  process.env.LENDLOOP_INBOUND_SECRET = INBOUND;
  process.env.LENDLOOP_OUTBOUND_SECRET = OUTBOUND;
  process.env.N8N_LOAN_EVENT_WEBHOOK_URL = "https://n8n.test/webhook/lendloop/loan-event";
});
afterEach(async () => {
  for (const t of backends.splice(0)) await t.finishAllScheduledFunctions(vi.runAllTimers);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const isoInDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);

async function setup() {
  const t = convexTest(schema, modules);
  backends.push(t);
  const alice = t.withIdentity({ subject: "alice", name: "Alice", email: "alice@example.com" });
  const bob = t.withIdentity({ subject: "bob", name: "Bob", email: "bob@example.com" });
  await alice.mutation(api.users.store, {});
  await bob.mutation(api.users.store, {});
  const drill = await alice.mutation(api.tools.create, {
    name: "Cordless drill",
    category: "power_tools",
    condition: "good",
    description: "",
  });
  return { t, alice, bob, drill };
}

/** Captures what Convex POSTs to n8n, then returns 200. */
function captureWebhook() {
  const sent: { headers: Record<string, string>; body: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      sent.push({ headers: init.headers as Record<string, string>, body: init.body as string });
      return new Response(null, { status: 200 });
    }),
  );
  return sent;
}

function webhookItem(req: { headers: Record<string, string>; body: string }): Item {
  const headers = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k.toLowerCase(), v]));
  return { json: { headers, body: JSON.parse(req.body) }, binary: Buffer.from(req.body), lineage: {} };
}

describe("exported workflow files", () => {
  it("match the builder output", () => {
    const built = buildAll();
    expect(notifyJson).toEqual(built["loan-request-notifications.json"]);
    expect(overdueJson).toEqual(built["overdue-reminders.json"]);
    expect(errorJson).toEqual(built["error-handler.json"]);
  });

  it("hold no secrets and wire retries and the error workflow", () => {
    for (const wf of [notifyJson, overdueJson, errorJson] as unknown as Workflow[]) {
      const text = JSON.stringify(wf);
      expect(text).not.toMatch(/test-(in|out)bound-secret|sk_|pk_/);
      for (const node of wf.nodes.filter((n) => n.type === "n8n-nodes-base.httpRequest")) {
        expect(node).toMatchObject({ retryOnFail: true, maxTries: 3 });
      }
    }
    expect((notifyJson as any).settings.errorWorkflow).toBe((errorJson as any).id);
    expect((overdueJson as any).settings.errorWorkflow).toBe((errorJson as any).id);
  });
});

describe("request-notification workflow", () => {
  it("verifies Convex's signature, notifies once and writes the status back", async () => {
    const { t, bob, drill } = await setup();
    const sent = captureWebhook();
    const loanId = await bob.mutation(api.loans.request, { toolId: drill, startDate: isoInDays(1), endDate: isoInDays(2) });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(sent).toHaveLength(1);

    const first = await runWorkflow(notifyJson as unknown as Workflow, t, [webhookItem(sent[0])], n8nEnv);
    expect(first.responses).toEqual([{ code: 200, body: { ok: true } }]);
    expect(first.outputs["Send notification (mock)"][0].json.status).toBe("sent");

    const requests = await bob.query(api.loans.myRequests, {});
    expect(requests[0]._id).toBe(loanId);
    expect(requests[0].activity).toMatchObject({ kind: "request_notification", status: "sent" });

    // Convex retrying the same delivery is acknowledged without a second notification.
    const again = await runWorkflow(notifyJson as unknown as Workflow, t, [webhookItem(sent[0])], n8nEnv);
    expect(again.responses).toEqual([{ code: 200, body: { ok: true, duplicate: true } }]);
    expect(again.outputs["Send notification (mock)"]).toBeUndefined();
  });

  it("answers 401 to a forged or tampered event", async () => {
    const { t, bob, drill } = await setup();
    const sent = captureWebhook();
    await bob.mutation(api.loans.request, { toolId: drill, startDate: isoInDays(1), endDate: isoInDays(2) });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const tampered = { ...sent[0], body: sent[0].body.replace("Cordless drill", "Free money") };
    const res = await runWorkflow(notifyJson as unknown as Workflow, t, [webhookItem(tampered)], n8nEnv);
    expect(res.responses).toEqual([{ code: 401, body: { error: "invalid signature" } }]);
    expect(res.outputs["Claim event"]).toBeUndefined();

    const wrongSecret = await runWorkflow(notifyJson as unknown as Workflow, t, [webhookItem(sent[0])], {
      ...n8nEnv,
      LENDLOOP_OUTBOUND_SECRET: "something-else",
    });
    expect(wrongSecret.responses[0].code).toBe(401);
  });
});

describe("overdue-reminder workflow", () => {
  it("reminds each overdue borrower once a day and records it", async () => {
    const { t, alice, bob, drill } = await setup();
    captureWebhook();
    const loanId = await bob.mutation(api.loans.request, { toolId: drill, startDate: isoInDays(0), endDate: isoInDays(1) });
    await alice.mutation(api.loans.approve, { loanId });
    await t.run((c) => c.db.patch(loanId, { startDate: isoInDays(-5), endDate: isoInDays(-2) }));

    const start: Item[] = [{ json: {}, lineage: {} }];
    const run1 = await runWorkflow(overdueJson as unknown as Workflow, t, start, n8nEnv);
    expect(run1.outputs["Send reminder (mock)"]).toHaveLength(1);
    expect(run1.outputs["Write back status"][0].json).toEqual({ updated: true });

    const requests = await bob.query(api.loans.myRequests, {});
    expect(requests[0].activity).toMatchObject({ kind: "overdue_reminder", status: "sent" });

    // A second run the same day sends nothing.
    const run2 = await runWorkflow(overdueJson as unknown as Workflow, t, start, n8nEnv);
    expect(run2.outputs["Send reminder (mock)"]).toBeUndefined();
  });
});

describe("error workflow", () => {
  it("records a failed execution in Convex for admins", async () => {
    const { t } = await setup();
    const errorItem: Item = {
      json: { workflow: { name: "LendLoop - Daily overdue reminders" }, execution: { id: "42", error: { message: "boom" } } },
      lineage: {},
    };
    const res = await runWorkflow(errorJson as unknown as Workflow, t, [errorItem], n8nEnv);
    expect(res.outputs["Record error in Convex"][0].json).toEqual({ recorded: true });
    const rows = await t.run((c) => c.db.query("automationErrors").collect());
    expect(rows[0]).toMatchObject({ source: "n8n:LendLoop - Daily overdue reminders", message: "boom", reference: "execution 42" });
  });
});

it("Code-node signing matches Convex's signer", async () => {
  const { sign } = await import("../convex/lib/hmac");
  const lib = (await import("node:fs")).readFileSync(new URL("./src/lib.js", import.meta.url), "utf8");
  const { lendloopSign } = new Function("require", `${lib}; return { lendloopSign };`)(nodeRequire);
  const ours = lendloopSign("s3cret", "post", "/x", '{"a":1}', 1_800_000_000);
  const theirs = await sign("s3cret", "POST", "/x", '{"a":1}', 1_800_000_000);
  expect(ours).toEqual(theirs);
});

