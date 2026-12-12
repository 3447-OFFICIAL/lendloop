// Write the outcome back to Convex. Completing an already-sent key is a no-op there.
const event = $('Verify signature').first().json.event;
const outcome = $('Send notification (mock)').first().json;
return [{
  json: lendloopRequest($env.CONVEX_SITE_URL, $env.LENDLOOP_INBOUND_SECRET, 'POST', '/n8n/automation-events/complete', {
    idempotencyKey: `notify:${event.eventId}`,
    status: outcome.status,
    detail: outcome.detail,
  }),
}];
