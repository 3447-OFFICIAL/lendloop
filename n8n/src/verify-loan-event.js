// Webhook "Loan event" -> verify the Convex signature over the raw body.
const LOAN_EVENT_SIGNING_PATH = '/loan-event';
const item = $input.first();
const headers = item.json.headers || {};

let raw;
try {
  const buf = await this.helpers.getBinaryDataBuffer(0, 'data');
  raw = buf.toString('utf8');
} catch (e) {
  // Raw body option off: fall back to re-serialising (works because Convex sends compact JSON).
  raw = JSON.stringify(item.json.body ?? {});
}

const check = lendloopVerify(
  $env.LENDLOOP_OUTBOUND_SECRET,
  'POST',
  LOAN_EVENT_SIGNING_PATH,
  raw,
  headers['x-lendloop-timestamp'],
  headers['x-lendloop-signature'],
);
if (!check.ok) {
  // Reason stays in the execution log only; the caller just gets 401.
  return [{ json: { valid: false, reason: check.reason } }];
}

let event;
try {
  event = JSON.parse(raw);
} catch (e) {
  return [{ json: { valid: false, reason: 'invalid JSON' } }];
}
const allowed = ['loan.requested', 'loan.approved', 'loan.declined', 'loan.cancelled', 'loan.returned'];
if (typeof event.eventId !== 'string' || !allowed.includes(event.type) || !event.loan || !event.recipient) {
  return [{ json: { valid: false, reason: 'unexpected payload shape' } }];
}
return [{ json: { valid: true, event } }];
