// Runs once per item: claim today's reminder for this loan.
const { loan, idempotencyKey } = $json;
return {
  json: lendloopRequest($env.CONVEX_SITE_URL, $env.LENDLOOP_INBOUND_SECRET, 'POST', '/n8n/automation-events/claim', {
    idempotencyKey,
    loanId: loan.loanId,
    kind: 'overdue_reminder',
  }),
};
