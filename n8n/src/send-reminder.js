// MOCK reminder, once per claimed loan. Swap for a Send Email node in production.
const { loan, idempotencyKey } = $('Split overdue loans').item.json;
let status = 'sent';
let detail = 'mock delivery';
try {
  if (!loan.borrower || !loan.borrower.email) throw new Error('borrower has no email on file');
  const message = {
    to: loan.borrower.email,
    subject: `Reminder: ${loan.toolName} was due back`,
    text: `Hi ${loan.borrower.name}, ${loan.toolName} was due back on ${loan.endDate} (${loan.daysOverdue} day(s) ago). Please return it or contact the lender.`,
  };
  void message;
} catch (e) {
  status = 'failed';
  detail = String(e.message || e).slice(0, 200);
}
return { json: { idempotencyKey, status, detail } };
