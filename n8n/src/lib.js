// Shared helpers inlined at the top of every LendLoop Code node by n8n/build.mjs.
// Same wire format as convex/lib/hmac.ts:
//   X-LendLoop-Timestamp: <unix seconds>
//   X-LendLoop-Signature: v1=<hex HMAC-SHA256(secret, "<ts>.<METHOD>.<path>.<body>")>
// Needs NODE_FUNCTION_ALLOW_BUILTIN=crypto on the n8n instance.
const crypto = require('crypto');
const LENDLOOP_MAX_SKEW_SECONDS = 300;

function lendloopSign(secret, method, path, body, nowSeconds) {
  if (!secret) throw new Error('LendLoop signing secret is not configured');
  const timestamp = String(nowSeconds ?? Math.floor(Date.now() / 1000));
  const hex = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${method.toUpperCase()}.${path}.${body}`)
    .digest('hex');
  return { timestamp, signature: `v1=${hex}` };
}

function lendloopVerify(secret, method, path, body, timestamp, signature, nowSeconds) {
  if (!secret) return { ok: false, reason: 'secret not configured' };
  if (!timestamp || !signature) return { ok: false, reason: 'missing signature headers' };
  if (!/^\d{9,11}$/.test(timestamp)) return { ok: false, reason: 'bad timestamp' };
  const now = nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(timestamp)) > LENDLOOP_MAX_SKEW_SECONDS) {
    return { ok: false, reason: 'timestamp outside allowed window' };
  }
  const expected = lendloopSign(secret, method, path, body, Number(timestamp)).signature;
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signature));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, reason: 'signature mismatch' };
  }
  return { ok: true };
}

/** A signed request to Convex, shaped for the HTTP Request node that follows. */
function lendloopRequest(siteUrl, secret, method, path, payload) {
  if (!siteUrl) throw new Error('CONVEX_SITE_URL is not configured');
  const body = payload === undefined ? '' : JSON.stringify(payload);
  const { timestamp, signature } = lendloopSign(secret, method, path, body);
  return {
    url: siteUrl.replace(/\/+$/, '') + path,
    method,
    body,
    timestamp,
    signature,
  };
}
// @end-lib
