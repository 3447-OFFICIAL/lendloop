// Ask Convex for the idempotency claim before notifying anyone.
const event = $('Verify signature').first().json.event;
return [{
  json: lendloopRequest($env.CONVEX_SITE_URL, $env.LENDLOOP_INBOUND_SECRET, 'POST', '/n8n/automation-events/claim', {
    idempotencyKey: `notify:${event.eventId}`,
    loanId: event.loan.id,
    kind: 'request_notification',
  }),
}];
