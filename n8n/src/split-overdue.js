// One item per overdue loan, each with its once-a-day idempotency key.
const { today, loans } = $input.first().json;
return (loans || []).map((loan) => ({
  json: { today, loan, idempotencyKey: `reminder:${loan.loanId}:${today}` },
}));
