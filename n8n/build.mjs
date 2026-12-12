// Builds the importable n8n workflow JSON from the Code-node sources in src/.
// Run: node n8n/build.mjs   (output: n8n/workflows/*.json, deterministic)
// Secrets never appear here: Code nodes read them from $env at run time.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = (f) => readFileSync(join(here, "src", f), "utf8");
const lib = src("lib.js").split("// @end-lib")[0].trimEnd();

export const ERROR_WORKFLOW_ID = "LendLoopErrors01";
export const NOTIFY_WORKFLOW_ID = "LendLoopNotify01";
export const OVERDUE_WORKFLOW_ID = "LendLoopOverdue1";

const uuid = (seed) => {
  const h = createHash("sha256").update(seed).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

function code(wf, name, file, position, mode = "runOnceForAllItems") {
  return {
    id: uuid(`${wf}/${name}`),
    name,
    type: "n8n-nodes-base.code",
    typeVersion: 2,
    position,
    parameters: { mode, jsCode: `${lib}\n\n${src(file)}` },
  };
}

function signedHttp(wf, name, position, method) {
  const headers = [
    { name: "X-LendLoop-Timestamp", value: "={{ $json.timestamp }}" },
    { name: "X-LendLoop-Signature", value: "={{ $json.signature }}" },
  ];
  const parameters = {
    method,
    url: "={{ $json.url }}",
    sendHeaders: true,
    headerParameters: { parameters: headers },
    options: { timeout: 15000 },
  };
  if (method !== "GET") {
    Object.assign(parameters, {
      sendBody: true,
      contentType: "raw",
      rawContentType: "application/json",
      body: "={{ $json.body }}",
    });
  }
  return {
    id: uuid(`${wf}/${name}`),
    name,
    type: "n8n-nodes-base.httpRequest",
    typeVersion: 4.2,
    position,
    parameters,
    // Transient failures are retried here; anything left over fails the
    // execution, which runs the error workflow (and, for the webhook, returns
    // a 5xx so Convex retries the delivery too; claims make that safe).
    retryOnFail: true,
    maxTries: 3,
    waitBetweenTries: 2000,
  };
}

function ifTrue(wf, name, position, expression) {
  return {
    id: uuid(`${wf}/${name}`),
    name,
    type: "n8n-nodes-base.if",
    typeVersion: 2.2,
    position,
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: "", typeValidation: "loose", version: 2 },
        conditions: [
          {
            id: uuid(`${wf}/${name}/cond`),
            leftValue: expression,
            rightValue: "",
            operator: { type: "boolean", operation: "true", singleValue: true },
          },
        ],
        combinator: "and",
      },
      options: {},
    },
  };
}

function respond(wf, name, position, code, body) {
  return {
    id: uuid(`${wf}/${name}`),
    name,
    type: "n8n-nodes-base.respondToWebhook",
    typeVersion: 1.1,
    position,
    parameters: {
      respondWith: "json",
      responseBody: JSON.stringify(body),
      options: { responseCode: code },
    },
  };
}

const link = (...names) => {
  // link("A", "B") or link("If", ["True target"], ["False target"])
  const [from, ...outs] = names;
  return [from, outs.map((o) => (Array.isArray(o) ? o : [o]).map((node) => ({ node, type: "main", index: 0 })))];
};

function workflow(id, name, nodes, links, errorWorkflow) {
  return {
    id,
    name,
    active: false,
    nodes,
    connections: Object.fromEntries(links.map(([from, main]) => [from, { main }])),
    settings: {
      executionOrder: "v1",
      saveDataErrorExecution: "all",
      saveDataSuccessExecution: "none",
      ...(errorWorkflow ? { errorWorkflow } : {}),
    },
    pinData: {},
    meta: { templateCredsSetupCompleted: true },
    tags: [],
  };
}

export function buildAll() {
  const N = "notify";
  const notify = workflow(
    NOTIFY_WORKFLOW_ID,
    "LendLoop - Loan request notifications",
    [
      {
        id: uuid(`${N}/Loan event`),
        name: "Loan event",
        type: "n8n-nodes-base.webhook",
        typeVersion: 2,
        position: [0, 0],
        webhookId: uuid(`${N}/webhook`),
        parameters: {
          httpMethod: "POST",
          path: "lendloop/loan-event",
          responseMode: "responseNode",
          options: { rawBody: true },
        },
      },
      code(N, "Verify signature", "verify-loan-event.js", [220, 0]),
      ifTrue(N, "Signature valid?", [440, 0], "={{ $json.valid }}"),
      respond(N, "Reject (401)", [660, 200], 401, { error: "invalid signature" }),
      code(N, "Sign claim", "claim-notification.js", [660, -100]),
      signedHttp(N, "Claim event", [880, -100], "POST"),
      ifTrue(N, "Claimed?", [1100, -100], "={{ $json.claimed }}"),
      respond(N, "Already handled (200)", [1320, 100], 200, { ok: true, duplicate: true }),
      code(N, "Send notification (mock)", "send-notification.js", [1320, -200]),
      code(N, "Sign completion", "complete-notification.js", [1540, -200]),
      signedHttp(N, "Write back status", [1760, -200], "POST"),
      respond(N, "Done (200)", [1980, -200], 200, { ok: true }),
    ],
    [
      link("Loan event", "Verify signature"),
      link("Verify signature", "Signature valid?"),
      link("Signature valid?", ["Sign claim"], ["Reject (401)"]),
      link("Sign claim", "Claim event"),
      link("Claim event", "Claimed?"),
      link("Claimed?", ["Send notification (mock)"], ["Already handled (200)"]),
      link("Send notification (mock)", "Sign completion"),
      link("Sign completion", "Write back status"),
      link("Write back status", "Done (200)"),
    ],
    ERROR_WORKFLOW_ID,
  );

  const O = "overdue";
  const overdue = workflow(
    OVERDUE_WORKFLOW_ID,
    "LendLoop - Daily overdue reminders",
    [
      {
        id: uuid(`${O}/Every day 09:00`),
        name: "Every day 09:00",
        type: "n8n-nodes-base.scheduleTrigger",
        typeVersion: 1.2,
        position: [0, 0],
        parameters: { rule: { interval: [{ triggerAtHour: 9 }] } },
      },
      code(O, "Sign overdue fetch", "fetch-overdue.js", [220, 0]),
      signedHttp(O, "Fetch overdue loans", [440, 0], "GET"),
      code(O, "Split overdue loans", "split-overdue.js", [660, 0]),
      code(O, "Sign claim", "claim-reminder.js", [880, 0], "runOnceForEachItem"),
      signedHttp(O, "Claim reminder", [1100, 0], "POST"),
      ifTrue(O, "Claimed?", [1320, 0], "={{ $json.claimed }}"),
      code(O, "Send reminder (mock)", "send-reminder.js", [1540, -100], "runOnceForEachItem"),
      code(O, "Sign completion", "complete-reminder.js", [1760, -100], "runOnceForEachItem"),
      signedHttp(O, "Write back status", [1980, -100], "POST"),
    ],
    [
      link("Every day 09:00", "Sign overdue fetch"),
      link("Sign overdue fetch", "Fetch overdue loans"),
      link("Fetch overdue loans", "Split overdue loans"),
      link("Split overdue loans", "Sign claim"),
      link("Sign claim", "Claim reminder"),
      link("Claim reminder", "Claimed?"),
      link("Claimed?", ["Send reminder (mock)"], []),
      link("Send reminder (mock)", "Sign completion"),
      link("Sign completion", "Write back status"),
    ],
    ERROR_WORKFLOW_ID,
  );

  const E = "errors";
  const errors = workflow(
    ERROR_WORKFLOW_ID,
    "LendLoop - Error handler",
    [
      {
        id: uuid(`${E}/Error Trigger`),
        name: "Error Trigger",
        type: "n8n-nodes-base.errorTrigger",
        typeVersion: 1,
        position: [0, 0],
        parameters: {},
      },
      code(E, "Sign error report", "report-error.js", [220, 0]),
      signedHttp(E, "Record error in Convex", [440, 0], "POST"),
    ],
    [link("Error Trigger", "Sign error report"), link("Sign error report", "Record error in Convex")],
  );

  return {
    "loan-request-notifications.json": notify,
    "overdue-reminders.json": overdue,
    "error-handler.json": errors,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  for (const [file, wf] of Object.entries(buildAll())) {
    writeFileSync(join(here, "workflows", file), JSON.stringify(wf, null, 2) + "\n");
    console.log(`wrote n8n/workflows/${file}`);
  }
}
