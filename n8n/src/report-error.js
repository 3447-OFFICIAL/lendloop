// Error workflow: record the failure in Convex so admins see it in the app.
const data = $input.first().json;
const workflow = (data.workflow && data.workflow.name) || 'unknown';
const message = (data.execution && data.execution.error && data.execution.error.message) || 'unknown error';
const reference = data.execution && data.execution.id ? `execution ${data.execution.id}` : undefined;
return [{
  json: lendloopRequest($env.CONVEX_SITE_URL, $env.LENDLOOP_INBOUND_SECRET, 'POST', '/n8n/workflow-errors', {
    workflow,
    message: String(message).slice(0, 500),
    ...(reference ? { reference } : {}),
  }),
}];
