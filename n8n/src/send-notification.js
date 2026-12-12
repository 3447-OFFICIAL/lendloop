// MOCK delivery. Swap this node for a Send Email / Slack node in production.
// Only the minimal payload fields are used, and nothing personal is logged.
const event = $('Verify signature').first().json.event;
const lines = {
  'loan.requested': `${event.tool.name}: someone asked to borrow it for ${event.loan.startDate} to ${event.loan.endDate}.`,
  'loan.approved': `${event.tool.name}: your request for ${event.loan.startDate} to ${event.loan.endDate} was approved.`,
  'loan.declined': `${event.tool.name}: your request was declined.`,
  'loan.cancelled': `${event.tool.name}: a request was cancelled.`,
  'loan.returned': `${event.tool.name}: marked returned. Thanks for borrowing.`,
};
let status = 'sent';
let detail = 'mock delivery';
try {
  if (!event.recipient.email) throw new Error('recipient has no email on file');
  const message = { to: event.recipient.email, subject: 'LendLoop update', text: `Hi ${event.recipient.name}, ${lines[event.type]}` };
  // A real channel would send `message` here.
  void message;
} catch (e) {
  status = 'failed';
  detail = String(e.message || e).slice(0, 200);
}
return [{ json: { status, detail } }];
