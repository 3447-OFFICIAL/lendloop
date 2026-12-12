// Write the reminder outcome back to Convex (idempotent there).
const { idempotencyKey, status, detail } = $json;
return {
  json: lendloopRequest($env.CONVEX_SITE_URL, $env.LENDLOOP_INBOUND_SECRET, 'POST', '/n8n/automation-events/complete', {
    idempotencyKey,
    status,
    detail,
  }),
};
